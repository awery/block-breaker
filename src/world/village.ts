import { createNoise2D } from 'simplex-noise';
import { Block } from './blocks';
import {
  WorldBuilder,
  lerp,
  smoothstep,
  windowSlots,
  type GeneratedWorld,
  type GeneratorConfig,
  type Rect,
} from './builder';
import { Plot, type Side } from './plot';
import type { Rng } from './random';

/**
 * Each stage draws from its own random stream, so changing how many houses there
 * are (say) does not reshuffle the trees.
 */
const Stream = {
  Hills: 0,
  Detail: 1,
  Valley: 2,
  WaterTower: 3,
  Houses: 4,
  Pyramids: 6,
  Trees: 7,
  Bends: 8,
  Lane: 9,
  Square: 10,
  Landmarks: 11,
  Fields: 12,
  Avenues: 13,
  HillTowers: 14,
  AlongRoads: 15,
  /** One for each building along the roads, so that a change to one leaves the next as it was. */
  Building: 64,
} as const;

/** Points along the middle of a road are this far apart, or a little less. */
const SAMPLE = 0.5;
/** A road's height is the ground's, evened out over this many points either way. */
const SMOOTHING = 10;
/** How far towards the corner the lane's four diagonal points lie: 0.71 would make it a circle, 1 a square. */
const LANE_DIAGONAL = 0.9;
/** How much further back than usual a building may stand to clear a road that is not square to it. */
const SLANT_ROOM = 6;
/** Room kept clear behind a doorway that leads out of the back of a plot, for a tank to drive out and turn. */
const BACK_ROOM = 7;
/** A market hall stands on pillars this far apart, which leaves room for a tank between them. */
const HALL_BAY = 6;
/** The church: its tower is this many blocks square, its nave this wide and long, with walls this high. */
const CHURCH_TOWER = 10;
const CHURCH_WIDTH = 14;
const CHURCH_NAVE = 18;
const CHURCH_WALL = 9;
/** An inn: from its front to its back, the rows of wall in its upper storey, and the depth of the yard behind. */
const INN_DEPTH = 9;
const INN_UPPER = 4;
const INN_YARD = 14;
/** A farmhouse in the corner of its yard. */
const FARMHOUSE_WIDTH = 9;
const FARMHOUSE_DEPTH = 8;
/** A bale of hay: this long, and two blocks wide and high. */
const BALE = 3;

interface HouseStyle {
  wall: number;
  roof: number;
  /** Wooden posts at the corners. */
  framed: boolean;
}

const HOUSE_STYLES: readonly HouseStyle[] = [
  { wall: Block.Brick, roof: Block.Slate, framed: false },
  { wall: Block.Brick, roof: Block.Wood, framed: false },
  { wall: Block.Plaster, roof: Block.Tile, framed: true },
  { wall: Block.Plaster, roof: Block.Tile, framed: false },
  { wall: Block.Plaster, roof: Block.Hay, framed: true },
];

/**
 * A road as a line of points along its middle, each with the height of the
 * road there (-1 where the line is outside the world).
 */
interface Road {
  x: number[];
  z: number[];
  level: number[];
  /** Half the road's width. */
  half: number;
}

/** A stretch of roadside to build along: points `from` to `to` of a road, on these sides of it (1 and -1). */
interface Frontage {
  road: Road;
  from: number;
  to: number;
  sides: readonly number[];
  /** Whether a building has to stand wholly between the two ends, and may not reach past them. */
  contained: boolean;
}

/** A plot that has been taken, and the height of the ground on it. */
interface Site {
  plot: Plot;
  base: number;
}

/** One coordinate of a curve through `p1` and `p2` that also heads for the points before and after (Catmull-Rom). */
function spline(p0: number, p1: number, p2: number, p3: number, t: number): number {
  return (
    0.5 *
    (2 * p1 +
      (p2 - p0) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t +
      (3 * p1 - p0 - 3 * p2 + p3) * t * t * t)
  );
}

/**
 * The village map. In the middle is a square, where the player starts. Two
 * roads cross at it and run out through the hills to the edges of the world,
 * one of them down into the valley and up the far side; a lane goes round the
 * back of the village. Houses face the roads, and among them are the places
 * a tank can get into: barns, workshops, a church, a market hall, an inn with
 * an archway, and farms with a wall round the yard.
 */
export class VillageBuilder extends WorldBuilder {
  private readonly hills: (x: number, y: number) => number;
  private readonly detail: (x: number, y: number) => number;
  private readonly meander: (x: number, y: number) => number;
  private readonly bends: (x: number, y: number) => number;

  /** For each column, how far it is from the edge of the nearest road (negative on the road) and how high that road is. */
  private readonly roadEdge: Float32Array;
  private readonly roadLevel: Int16Array;
  /** Columns that are road or square. */
  private readonly paved: Uint8Array;

  /** The two roads through the square, and the lane. */
  private readonly mainRoads: Road[] = [];
  private lane: Road | null = null;
  /** The roadsides round the square, along the roads inside the village, and where the farms go. */
  private readonly onSquare: Frontage[] = [];
  private readonly inVillage: Frontage[] = [];
  private readonly outskirts: Frontage[] = [];
  private buildings = 0;

  constructor(cfg: GeneratorConfig) {
    super(cfg);
    this.hills = createNoise2D(this.rng(Stream.Hills).next);
    this.detail = createNoise2D(this.rng(Stream.Detail).next);
    this.meander = createNoise2D(this.rng(Stream.Valley).next);
    this.bends = createNoise2D(this.rng(Stream.Bends).next);
    const columns = this.world.sizeX * this.world.sizeZ;
    this.roadEdge = new Float32Array(columns).fill(Infinity);
    this.roadLevel = new Int16Array(columns);
    this.paved = new Uint8Array(columns);
  }

  build(): GeneratedWorld {
    this.buildTerrain();
    this.buildRoads();
    this.buildSquare();
    this.reserveSpawn();

    // What has one place it can go comes first; the rest fits round it.
    if (this.cfg.world.testScene) this.buildTestScene();
    this.buildWall();
    this.buildLandmarks();
    this.buildAlongRoads();
    this.buildWaterTower();
    this.buildHouses();
    this.buildTowers();
    this.buildPyramids();
    this.buildFields();
    this.plantAvenues();
    this.plantWoods();

    return this.finish('village');
  }

  // --- Terrain -------------------------------------------------------------

  /** Where the middle of the valley is for a given x. */
  private valleyCenterZ(x: number): number {
    const t = this.cfg.terrain;
    return (
      this.centerZ + t.valleyOffset + t.valleyMeander * this.meander(x / t.valleyMeanderScale, 0)
    );
  }

  private terrainHeight(x: number, z: number): number {
    const t = this.cfg.terrain;

    // Rolling hills: two octaves of noise, plus smaller bumps.
    const hx = x / t.hillScale;
    const hz = z / t.hillScale;
    const rolling = (this.hills(hx, hz) + 0.5 * this.hills(hx * 2 + 100, hz * 2 + 100)) / 1.5;
    let height =
      t.baseHeight +
      t.hillAmplitude * rolling +
      t.detailAmplitude * this.detail(x / t.detailScale, z / t.detailScale);

    // Flat village around the centre, easing into the hills.
    const dx = x - this.centerX;
    const dz = z - this.centerZ;
    const fromCenter = Math.sqrt(dx * dx + dz * dz);
    const hilliness = smoothstep(t.villageRadius, t.villageRadius + t.villageBlend, fromCenter);
    height = lerp(t.villageHeight, height, hilliness);

    // The valley: a flat floor with sloping sides, cut across the whole world.
    const fromValley = Math.abs(z - this.valleyCenterZ(x));
    const floorEdge = t.valleyFloorWidth / 2;
    const depth = 1 - smoothstep(floorEdge, floorEdge + t.valleyWallWidth, fromValley);
    height = lerp(height, t.valleyFloorHeight, depth);

    return Math.min(this.world.sizeY - 1, Math.max(2, Math.round(height)));
  }

  private buildTerrain(): void {
    const { world, heights } = this;
    const { dirtDepth, sandLevel } = this.cfg.terrain;
    for (let z = 0; z < world.sizeZ; z++) {
      for (let x = 0; x < world.sizeX; x++) {
        const height = this.terrainHeight(x, z);
        heights[x + z * world.sizeX] = height;
        const sandy = height <= sandLevel;
        const stoneTop = Math.max(1, height - 1 - dirtDepth);
        world.fillColumn(x, z, 0, 1, Block.Bedrock);
        world.fillColumn(x, z, 1, stoneTop, Block.Stone);
        world.fillColumn(x, z, stoneTop, height - 1, sandy ? Block.Sand : Block.Dirt);
        world.fillColumn(x, z, height - 1, height, sandy ? Block.Sand : Block.Grass);
      }
    }
  }

  private inWorld(x: number, z: number): boolean {
    return x >= 0 && x < this.world.sizeX && z >= 0 && z < this.world.sizeZ;
  }

  private fromCentre(x: number, z: number): number {
    const dx = x - this.centerX;
    const dz = z - this.centerZ;
    return Math.sqrt(dx * dx + dz * dz);
  }

  // --- Roads ---------------------------------------------------------------

  /**
   * How far to one side of a straight line a main road is, `along` blocks from
   * the edge of the world: nothing in the square, and more the further out.
   */
  private sway(alongX: boolean, along: number): number {
    const v = this.cfg.village;
    const t = this.cfg.terrain;
    const out = Math.abs(along - (alongX ? this.centerX : this.centerZ));
    const freedom = smoothstep(v.squareSize / 2, t.villageRadius + t.villageBlend, out);
    return v.roadWander * freedom * this.bends(along / v.roadWanderScale, alongX ? 0 : 64);
  }

  /** A road from one edge of the world to the other through the middle of the square. */
  private mainRoad(alongX: boolean): Road {
    const size = alongX ? this.world.sizeX : this.world.sizeZ;
    const middle = alongX ? this.centerZ : this.centerX;
    const road: Road = { x: [], z: [], level: [], half: this.cfg.village.roadWidth / 2 };
    for (let i = 0; i <= size / SAMPLE; i++) {
      const along = i * SAMPLE;
      const across = middle + this.sway(alongX, along);
      road.x.push(alongX ? along : across);
      road.z.push(alongX ? across : along);
    }
    return road;
  }

  /**
   * The lane round the village: a closed curve through eight points, four of
   * them on the main roads, each at its own distance from the square.
   */
  private laneRoad(): Road {
    const v = this.cfg.village;
    const rng = this.rng(Stream.Lane);
    const d = LANE_DIAGONAL;
    const ways = [
      [1, 0],
      [d, d],
      [0, 1],
      [-d, d],
      [-1, 0],
      [-d, -d],
      [0, -1],
      [d, -d],
    ];
    const px: number[] = [];
    const pz: number[] = [];
    for (const [wayX, wayZ] of ways) {
      const reach = v.laneRadius * (1 + v.laneWobble * (rng.next() * 2 - 1));
      let x = this.centerX + wayX * reach;
      let z = this.centerZ + wayZ * reach;
      if (wayZ === 0) z = this.centerZ + this.sway(true, x);
      if (wayX === 0) x = this.centerX + this.sway(false, z);
      px.push(x);
      pz.push(z);
    }

    const road: Road = { x: [], z: [], level: [], half: v.laneWidth / 2 };
    const count = ways.length;
    for (let i = 0; i < count; i++) {
      const before = (i + count - 1) % count;
      const next = (i + 1) % count;
      const after = (i + 2) % count;
      const dx = px[next] - px[i];
      const dz = pz[next] - pz[i];
      // The curve is a little longer than the straight line between two points.
      const steps = Math.max(1, Math.ceil((Math.sqrt(dx * dx + dz * dz) * 1.2) / SAMPLE));
      for (let step = 0; step < steps; step++) {
        const t = step / steps;
        road.x.push(spline(px[before], px[i], px[next], px[after], t));
        road.z.push(spline(pz[before], pz[i], pz[next], pz[after], t));
      }
    }
    road.x.push(road.x[0]);
    road.z.push(road.z[0]);
    return road;
  }

  /**
   * Give a road its heights. It follows the ground with the bumps evened out,
   * and where that would be too steep it is taken down, never up: so it stays
   * on the floor of the valley and climbs out through a cutting in each bank.
   */
  private grade(road: Road): void {
    const count = road.x.length;
    const ground = new Float64Array(count);
    for (let i = 0; i < count; i++) {
      const x = Math.floor(road.x[i]);
      const z = Math.floor(road.z[i]);
      ground[i] = this.inWorld(x, z) ? this.heightAt(x, z) : NaN;
    }
    const height = new Float64Array(count);
    for (let i = 0; i < count; i++) {
      let sum = 0;
      let known = 0;
      const last = Math.min(count - 1, i + SMOOTHING);
      for (let j = Math.max(0, i - SMOOTHING); j <= last; j++) {
        if (Number.isNaN(ground[j])) continue;
        sum += ground[j];
        known++;
      }
      height[i] = known > 0 && !Number.isNaN(ground[i]) ? sum / known : Infinity;
    }
    const rise = SAMPLE / Math.max(0.5, this.cfg.village.roadGrade);
    for (let i = 1; i < count; i++) height[i] = Math.min(height[i], height[i - 1] + rise);
    for (let i = count - 2; i >= 0; i--) height[i] = Math.min(height[i], height[i + 1] + rise);
    for (let i = 0; i < count; i++) {
      road.level.push(Number.isNaN(ground[i]) ? -1 : Math.max(2, Math.round(height[i])));
    }
  }

  /** Note, for every column near a road, how far it is from the road's edge and how high the road is there. */
  private stamp(road: Road): void {
    const { sizeX } = this.world;
    const reach = Math.ceil(road.half + this.cfg.village.roadBank);
    for (let i = 0; i < road.x.length; i++) {
      const level = road.level[i];
      if (level < 0) continue;
      const pointX = road.x[i];
      const pointZ = road.z[i];
      const middleX = Math.floor(pointX);
      const middleZ = Math.floor(pointZ);
      for (let z = middleZ - reach; z <= middleZ + reach; z++) {
        for (let x = middleX - reach; x <= middleX + reach; x++) {
          if (!this.inWorld(x, z)) continue;
          const dx = x + 0.5 - pointX;
          const dz = z + 0.5 - pointZ;
          const edge = Math.sqrt(dx * dx + dz * dz) - road.half;
          const index = x + z * sizeX;
          if (edge >= this.roadEdge[index]) continue;
          this.roadEdge[index] = edge;
          this.roadLevel[index] = level;
        }
      }
    }
  }

  /**
   * Lay out the roads, level the ground under them and surface them, and
   * slope the ground beside them up or down to meet what is there.
   */
  private buildRoads(): void {
    const v = this.cfg.village;
    const { sizeX, sizeZ } = this.world;
    this.mainRoads.push(this.mainRoad(true), this.mainRoad(false));
    this.lane = this.laneRoad();
    for (const road of [...this.mainRoads, this.lane]) {
      this.grade(road);
      this.stamp(road);
    }

    for (let z = 0; z < sizeZ; z++) {
      for (let x = 0; x < sizeX; x++) {
        const index = x + z * sizeX;
        const edge = this.roadEdge[index];
        if (edge > v.roadBank) continue;
        const level = this.roadLevel[index];
        if (edge <= 0) {
          this.setGround(x, z, level);
          this.set(x, level - 1, z, Block.Gravel);
          this.paved[index] = 1;
          continue;
        }
        // A bank no steeper than a tank climbs.
        const slack = Math.ceil(edge);
        const height = this.heightAt(x, z);
        if (height > level + slack) this.setGround(x, z, level + slack);
        else if (height < level - slack) this.setGround(x, z, level - slack);
      }
    }
    this.planFrontages();
  }

  /** Work out which stretches of roadside there are to build along. */
  private planFrontages(): void {
    const v = this.cfg.village;
    const t = this.cfg.terrain;
    const half = v.squareSize / 2;
    const both = [1, -1] as const;

    this.mainRoads.forEach((road, which) => {
      // The sides of the square, as the sides of a road as wide as the square is.
      const centre = which === 0 ? this.centerX : this.centerZ;
      const level = this.heightAt(this.centerX, this.centerZ);
      // What faces the square stands wholly along it: a doorway round the corner would open on nothing.
      const edge: Road = { x: [], z: [], level: [], half };
      for (let along = centre - half; along <= centre + half; along += SAMPLE) {
        edge.x.push(which === 0 ? along : this.centerX);
        edge.z.push(which === 0 ? this.centerZ : along);
        edge.level.push(level);
      }
      this.onSquare.push({
        road: edge,
        from: 0,
        to: edge.x.length - 1,
        sides: both,
        contained: true,
      });

      // Each road has an arm either side of the square: in the village as far as its edge, and a little further for the farms.
      const middle = Math.round(centre / SAMPLE);
      const last = road.x.length - 1;
      const steps = (blocks: number): number => Math.round(blocks / SAMPLE);
      for (const way of [-1, 1]) {
        const stretch = (near: number, far: number): Frontage => {
          const a = Math.min(last, Math.max(0, middle + way * steps(near)));
          const b = Math.min(last, Math.max(0, middle + way * steps(far)));
          return { road, from: Math.min(a, b), to: Math.max(a, b), sides: both, contained: false };
        };
        this.inVillage.push(stretch(half, t.villageRadius));
        this.outskirts.push(stretch(v.laneRadius, t.villageRadius + t.villageBlend / 2));
      }
    });
    if (this.lane) {
      const whole: Frontage = {
        road: this.lane,
        from: 0,
        to: this.lane.x.length - 1,
        sides: both,
        contained: false,
      };
      this.inVillage.push(whole);
      this.outskirts.push(whole);
    }
  }

  private isPaved(rect: Rect, margin: number): boolean {
    const { sizeX, sizeZ } = this.world;
    const x0 = Math.max(0, rect.x0 - margin);
    const x1 = Math.min(sizeX - 1, rect.x1 + margin);
    const z0 = Math.max(0, rect.z0 - margin);
    const z1 = Math.min(sizeZ - 1, rect.z1 + margin);
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        if (this.paved[x + z * sizeX] !== 0) return true;
      }
    }
    return false;
  }

  /** Roads are taken ground too: nothing is built on them and no tree grows in them. */
  protected override isReserved(rect: Rect, margin: number): boolean {
    return super.isReserved(rect, margin) || this.isPaved(rect, margin);
  }

  /** The square: cobbles round the place where the player starts, with a well in one corner and a tree in each of the others. */
  private buildSquare(): void {
    const { sizeX } = this.world;
    const half = this.cfg.village.squareSize >> 1;
    const level = this.heightAt(this.centerX, this.centerZ);
    const square: Rect = {
      x0: this.centerX - half,
      z0: this.centerZ - half,
      x1: this.centerX + half - 1,
      z1: this.centerZ + half - 1,
    };
    for (let z = square.z0; z <= square.z1; z++) {
      for (let x = square.x0; x <= square.x1; x++) {
        if (!this.inWorld(x, z)) continue;
        this.setGround(x, z, level);
        this.set(x, level - 1, z, Block.Cobble);
        this.paved[x + z * sizeX] = 1;
      }
    }
    this.reserved.push(square);

    // They stand clear of the middle, where nothing may be in the way.
    const s = this.cfg.structures;
    const room = half - s.spawnClearRadius;
    if (room < 5 || !this.inWorld(square.x0, square.z0) || !this.inWorld(square.x1, square.z1)) {
      return;
    }
    const rng = this.rng(Stream.Square);
    const wellCorner = rng.int(0, 3);
    for (let corner = 0; corner < 4; corner++) {
      const east = corner % 2 === 1;
      const south = corner >= 2;
      if (corner !== wellCorner) {
        const x = east ? square.x1 - 2 : square.x0 + 2;
        const z = south ? square.z1 - 2 : square.z0 + 2;
        this.set(x, level - 1, z, Block.Grass);
        this.tree(x, z, rng.int(5, 6), Math.min(s.treeLeafRadius, room - 3), rng);
        continue;
      }
      const x = east ? square.x1 - 4 : square.x0 + 2;
      const z = south ? square.z1 - 4 : square.z0 + 2;
      this.ring({ x0: x, z0: z, x1: x + 2, z1: z + 2 }, level, Block.Masonry);
      for (const post of [x, x + 2]) {
        for (let y = level + 1; y < level + 4; y++) this.set(post, y, z + 1, Block.Wood);
      }
      this.box(x, level + 4, z, x + 2, level + 4, z + 2, Block.Tile);
    }
  }

  // --- Plots ---------------------------------------------------------------

  /**
   * The plot for something `width` along a road and `depth` back from it, at a
   * point of the road and on one side of it (1 or -1), if the ground there is
   * free and near enough level. The front is turned to the road, square to the map.
   */
  private plotAt(
    road: Road,
    point: number,
    side: number,
    width: number,
    depth: number,
  ): Site | null {
    const { setback } = this.cfg.village;
    const level = road.level[point];
    if (level < 0) return null;
    const last = road.x.length - 1;
    const ahead = Math.min(last, point + 2);
    const behind = Math.max(0, point - 2);
    // The way out from the road on this side, to the nearest of the four directions.
    const outX = -(road.z[ahead] - road.z[behind]) * side;
    const outZ = (road.x[ahead] - road.x[behind]) * side;
    const x = Math.round(road.x[point]);
    const z = Math.round(road.z[point]);
    const left = width >> 1;

    // Further back where the road bends towards the plot, or runs at a slant to it.
    for (let back = setback; back <= setback + SLANT_ROOM; back++) {
      const near = Math.ceil(road.half) + back;
      let rect: Rect;
      let front: Side;
      if (Math.abs(outZ) >= Math.abs(outX)) {
        const x0 = x - left;
        const z0 = outZ > 0 ? z + near : z - near - depth + 1;
        rect = { x0, z0, x1: x0 + width - 1, z1: z0 + depth - 1 };
        front = outZ > 0 ? 'z0' : 'z1';
      } else {
        const z0 = z - left;
        const x0 = outX > 0 ? x + near : x - near - depth + 1;
        rect = { x0, z0, x1: x0 + depth - 1, z1: z0 + width - 1 };
        front = outX > 0 ? 'x0' : 'x1';
      }
      if (this.fits(rect, level)) return { plot: new Plot(rect, front), base: level };
    }
    return null;
  }

  /** As `plotAt`, for a point of a stretch of roadside. */
  private plotOn(
    frontage: Frontage,
    point: number,
    side: number,
    width: number,
    depth: number,
  ): Site | null {
    if (frontage.contained) {
      const half = Math.ceil(width / 2 / SAMPLE);
      if (point - half < frontage.from || point + half > frontage.to) return null;
    }
    return this.plotAt(frontage.road, point, side, width, depth);
  }

  private fits(rect: Rect, level: number): boolean {
    const { edgeMargin, maxSiteRelief } = this.cfg.structures;
    const { sizeX, sizeZ } = this.world;
    if (rect.x0 < edgeMargin || rect.z0 < edgeMargin) return false;
    if (rect.x1 >= sizeX - edgeMargin || rect.z1 >= sizeZ - edgeMargin) return false;
    if (super.isReserved(rect, this.cfg.village.plotGap) || this.isPaved(rect, 1)) return false;
    const { min, max } = this.relief(rect);
    return max - min <= maxSiteRelief && Math.abs((min + max) / 2 - level) <= 2;
  }

  /** Take a plot: nothing else is built on it, and its ground is made level with the road. */
  private claim(site: Site): void {
    const { rect } = site.plot;
    this.reserved.push(rect);
    for (let z = rect.z0; z <= rect.z1; z++) {
      for (let x = rect.x0; x <= rect.x1; x++) this.setGround(x, z, site.base);
    }
  }

  /** Try places picked at random along some roadsides until there is room at one, and take it. */
  private place(
    rng: Rng,
    frontages: readonly Frontage[],
    width: number,
    depth: number,
  ): Site | null {
    let total = 0;
    for (const frontage of frontages) total += frontage.to - frontage.from + 1;
    if (total <= 0) return null;
    for (let attempt = 0; attempt < this.cfg.structures.siteAttempts; attempt++) {
      let pick = rng.int(0, total - 1);
      let chosen = frontages[0];
      for (const frontage of frontages) {
        chosen = frontage;
        const length = frontage.to - frontage.from + 1;
        if (pick < length) break;
        pick -= length;
      }
      const side = chosen.sides[rng.int(0, chosen.sides.length - 1)];
      const site = this.plotOn(chosen, chosen.from + pick, side, width, depth);
      if (!site) continue;
      this.claim(site);
      return site;
    }
    return null;
  }

  /** The random stream for the next building. */
  private nextBuilding(): Rng {
    return this.rng(Stream.Building + this.buildings++);
  }

  // --- Building in a plot's own terms ----------------------------------------

  private put(plot: Plot, u: number, y: number, v: number, id: number): void {
    this.set(plot.x(u, v), y, plot.z(u, v), id);
  }

  /** Fill a box given by two of its corners, both included. */
  private fill(
    plot: Plot,
    u0: number,
    y0: number,
    v0: number,
    u1: number,
    y1: number,
    v1: number,
    id: number,
  ): void {
    for (let y = y0; y <= y1; y++) {
      for (let v = v0; v <= v1; v++) {
        for (let u = u0; u <= u1; u++) this.put(plot, u, y, v, id);
      }
    }
  }

  /** The surface of the ground over a whole plot. */
  private floor(plot: Plot, base: number, id: number): void {
    this.fill(plot, 0, base - 1, 0, plot.width - 1, base - 1, plot.depth - 1, id);
  }

  /** Walls round the edge of a plot, from row `y0` up to row `y1`. */
  private walls(plot: Plot, y0: number, y1: number, id: number): void {
    const u1 = plot.width - 1;
    const v1 = plot.depth - 1;
    this.fill(plot, 0, y0, 0, u1, y1, 0, id);
    this.fill(plot, 0, y0, v1, u1, y1, v1, id);
    this.fill(plot, 0, y0, 0, 0, y1, v1, id);
    this.fill(plot, u1, y0, 0, u1, y1, v1, id);
  }

  /** A post up each corner of a plot. */
  private posts(plot: Plot, y0: number, y1: number, id: number): void {
    for (const u of [0, plot.width - 1]) {
      for (const v of [0, plot.depth - 1]) this.fill(plot, u, y0, v, u, y1, v, id);
    }
  }

  /** Windows in all four walls, in rows `y0` to `y1`. */
  private glaze(plot: Plot, y0: number, y1: number): void {
    const { windowWidth } = this.cfg.structures;
    for (let y = y0; y <= y1; y++) {
      for (const u of windowSlots(plot.width, windowWidth)) {
        this.put(plot, u, y, 0, Block.Glass);
        this.put(plot, u, y, plot.depth - 1, Block.Glass);
      }
      for (const v of windowSlots(plot.depth, windowWidth)) {
        this.put(plot, 0, y, v, Block.Glass);
        this.put(plot, plot.width - 1, y, v, Block.Glass);
      }
    }
  }

  /**
   * A pitched roof, its eaves a block out from the walls all round. `top` is the
   * first row above the walls. The ridge runs along the front, or from front to
   * back, and the triangle of wall under each end of it is filled with `wall`.
   * Returns the row the ridge is in.
   */
  private gable(plot: Plot, top: number, roof: number, wall: number, alongFront: boolean): number {
    const length = alongFront ? plot.width : plot.depth;
    const span = alongFront ? plot.depth : plot.width;
    const at = (along: number, y: number, across: number, id: number): void => {
      if (alongFront) this.put(plot, along, y, across, id);
      else this.put(plot, across, y, along, id);
    };
    let ridge = top;
    for (let layer = 0; layer - 1 <= span - layer; layer++) {
      ridge = top + layer;
      for (let along = -1; along <= length; along++) {
        at(along, ridge, layer - 1, roof);
        at(along, ridge, span - layer, roof);
      }
      for (let across = layer; across <= span - 1 - layer; across++) {
        at(0, ridge, across, wall);
        at(length - 1, ridge, across, wall);
      }
    }
    return ridge;
  }

  /** A doorway for a tank in the front wall of a plot, or in the wall at `v`, starting `u0` along it. */
  private gateway(plot: Plot, base: number, u0: number, v: number, width: number): void {
    const height = this.cfg.village.gateHeight;
    this.fill(plot, u0, base, v, u0 + width - 1, base + height - 1, v, Block.Air);
  }

  /** A bale of hay lying along the front of a plot, or from front to back. */
  private bale(plot: Plot, base: number, u: number, v: number, alongFront: boolean): void {
    if (alongFront) this.fill(plot, u, base, v, u + BALE - 1, base + 1, v + 1, Block.Hay);
    else this.fill(plot, u, base, v, u + 1, base + 1, v + BALE - 1, Block.Hay);
  }

  // --- Buildings -------------------------------------------------------------

  /**
   * A house: a small door and windows to the road, a pitched roof and a chimney.
   * A tank does not fit through the door, but it comes through the wall at speed.
   */
  private house(plot: Plot, base: number, rng: Rng): void {
    const s = this.cfg.structures;
    const style = HOUSE_STYLES[rng.int(0, HOUSE_STYLES.length - 1)];
    const height = rng.int(
      s.houseMinWallHeight,
      Math.max(s.houseMinWallHeight, s.houseMaxWallHeight),
    );
    const top = base + height;
    this.floor(plot, base, Block.Wood);
    this.walls(plot, base, top - 1, style.wall);
    const sill = base + s.windowSill;
    this.glaze(plot, sill, Math.min(sill + s.windowHeight - 1, top - 2));
    if (style.framed) this.posts(plot, base, top - 1, Block.Wood);

    const door = (plot.width - s.doorWidth) >> 1;
    const lintel = base + Math.min(s.doorHeight, height - 1) - 1;
    this.fill(plot, door, base, 0, door + s.doorWidth - 1, lintel, 0, Block.Air);

    const ridge = this.gable(plot, top, style.roof, style.wall, plot.width >= plot.depth);
    const chimney = rng.chance(0.5) ? 1 : plot.width - 2;
    const middle = plot.depth >> 1;
    this.fill(plot, chimney, base, middle, chimney, ridge + 1, middle, Block.Brick);
  }

  /** A hedge or a low wall round the garden behind a house, with now and then a tree in it. */
  private garden(plot: Plot, base: number, rng: Rng): void {
    const fence = this.cfg.village.gardenFence;
    const hedge = rng.chance(0.65);
    const id = hedge ? Block.Leaves : Block.Brick;
    const top = base + (hedge ? fence : Math.max(1, fence - 1)) - 1;
    const u1 = plot.width - 1;
    const v1 = plot.depth - 1;
    this.fill(plot, 0, base, 0, 0, top, v1, id);
    this.fill(plot, u1, base, 0, u1, top, v1, id);
    this.fill(plot, 0, base, v1, u1, top, v1, id);
    // A way out at the back.
    if (plot.width >= 7) {
      const gap = rng.int(2, plot.width - 5);
      this.fill(plot, gap, base, v1, gap + 2, top, v1, Block.Air);
    }
    if (plot.width >= 7 && plot.depth >= 6 && rng.chance(0.5)) {
      const u = rng.int(3, plot.width - 4);
      const v = rng.int(2, plot.depth - 4);
      this.tree(plot.x(u, v), plot.z(u, v), 3, 2.2, rng);
    }
  }

  /**
   * A barn: wooden walls on a course of stone, a doorway for a tank in the end
   * that faces the road, and in the far end too if it is `through`. Hay is
   * stacked along both walls, which leaves the way between the doors clear.
   */
  private barn(plot: Plot, base: number, rng: Rng, through: boolean): void {
    const v = this.cfg.village;
    const top = base + v.barnWallHeight;
    const roof = rng.chance(0.5) ? Block.Hay : rng.chance(0.5) ? Block.Slate : Block.Tile;
    this.floor(plot, base, Block.Dirt);
    this.walls(plot, base, base, Block.Masonry);
    this.walls(plot, base + 1, top - 1, Block.Wood);
    this.gable(plot, top, roof, Block.Wood, false);

    const width = Math.min(v.gateWidth, plot.width - 4);
    const u0 = (plot.width - width) >> 1;
    this.gateway(plot, base, u0, 0, width);
    if (through) this.gateway(plot, base, u0, plot.depth - 1, width);

    for (const u of [1, plot.width - 3]) {
      if (u + 1 >= u0 && u < u0 + width) continue;
      for (let at = 2; at + BALE <= plot.depth - 2; at += BALE + 1) {
        if (!rng.chance(0.55)) continue;
        this.fill(plot, u, base, at, u + 1, base + rng.int(0, 2), at + BALE - 1, Block.Hay);
      }
    }
  }

  /**
   * A workshop: brick or stone, with one doorway a tank fits through and no
   * other way in or out. Its forge has a chimney in a back corner.
   */
  private workshop(plot: Plot, base: number, rng: Rng): void {
    const v = this.cfg.village;
    const wall = rng.chance(0.5) ? Block.Brick : Block.Masonry;
    const top = base + v.gateHeight + 1;
    this.floor(plot, base, Block.Cobble);
    this.walls(plot, base, top - 1, wall);
    this.glaze(plot, base + 2, Math.min(base + 3, top - 2));

    const width = Math.min(v.gateWidth, plot.width - 4);
    const onLeft = rng.chance(0.5);
    const u0 = onLeft ? 2 : plot.width - 2 - width;
    // No window is left cut in half beside the doorway.
    this.fill(plot, 1, base, 0, plot.width - 2, top - 1, 0, wall);
    this.gateway(plot, base, u0, 0, width);

    const alongFront = plot.width >= plot.depth;
    const ridge = this.gable(
      plot,
      top,
      rng.chance(0.5) ? Block.Slate : Block.Tile,
      wall,
      alongFront,
    );
    const chimney = onLeft ? plot.width - 3 : 1;
    const back = plot.depth - 3;
    this.fill(plot, chimney, base, back, chimney + 1, ridge + 2, back + 1, Block.Masonry);
    // A stack of crates against the back wall.
    const crates = onLeft ? 1 : plot.width - 4;
    this.fill(plot, crates, base, back - 1, crates + 2, base + 1, back + 1, Block.Wood);
    this.fill(plot, crates, base + 2, back, crates + 1, base + 2, back + 1, Block.Wood);
  }

  /**
   * An inn: two storeys with an archway through the ground floor that a tank
   * drives under, into a walled yard with a way out at the back.
   */
  private inn(plot: Plot, base: number, rng: Rng): void {
    const v = this.cfg.village;
    const house = plot.part(0, 0, plot.width - 1, INN_DEPTH - 1);
    const yardEnd = INN_DEPTH + INN_YARD - 1;
    const yard = plot.part(0, INN_DEPTH, plot.width - 1, yardEnd);
    const ceiling = base + v.gateHeight;
    const top = ceiling + 1 + INN_UPPER;
    const u1 = house.width - 1;
    const v1 = house.depth - 1;

    this.floor(house, base, Block.Wood);
    this.walls(house, base, top - 1, Block.Plaster);
    this.glaze(house, base + 1, base + 2);
    this.glaze(house, ceiling + 2, ceiling + 3);
    // Timbers: a post up each corner, and a beam at the level of the upper floor.
    this.walls(house, ceiling, ceiling, Block.Wood);
    this.posts(house, base, top - 1, Block.Wood);
    this.fill(house, 1, ceiling, 1, u1 - 1, ceiling, v1 - 1, Block.Wood);

    // The archway, walled off from the rooms either side of it.
    const width = Math.min(v.gateWidth, house.width - 8);
    const u0 = rng.int(4, house.width - 4 - width);
    for (const u of [u0 - 1, u0 + width]) {
      this.fill(house, u, base, 0, u, ceiling - 1, v1, Block.Wood);
    }
    this.fill(house, u0, base, 0, u0 + width - 1, ceiling - 1, v1, Block.Air);
    this.fill(house, u0, base - 1, 0, u0 + width - 1, base - 1, v1, Block.Cobble);

    const ridge = this.gable(house, top, Block.Tile, Block.Plaster, true);
    const middle = house.depth >> 1;
    for (const u of [1, u1 - 1])
      this.fill(house, u, base, middle, u, ridge + 1, middle, Block.Brick);

    // The yard: a wall on the three sides away from the inn, and a gateway in the back of it.
    const wallTop = base + v.yardWallHeight - 1;
    const back = yard.depth - 1;
    this.floor(yard, base, Block.Cobble);
    this.fill(yard, 0, base, 0, 0, wallTop, back, Block.Masonry);
    this.fill(yard, u1, base, 0, u1, wallTop, back, Block.Masonry);
    this.fill(yard, 0, base, back, u1, wallTop, back, Block.Masonry);
    const gate = rng.int(2, yard.width - 2 - width);
    this.fill(yard, gate, base, back, gate + width - 1, wallTop, back, Block.Air);
    for (const post of [gate - 1, gate + width])
      this.put(yard, post, wallTop + 1, back, Block.Masonry);
    for (const u of [2, u1 - 1 - BALE]) {
      if (rng.chance(0.6)) this.bale(yard, base, u, back - 3, true);
    }
  }

  /** A market hall: a roof on stone pillars, open on every side, that a tank drives in under. */
  private hall(plot: Plot, base: number): void {
    const beam = base + this.cfg.village.gateHeight;
    this.floor(plot, base, Block.Cobble);
    for (let v = 0; v < plot.depth; v += HALL_BAY) {
      for (let u = 0; u < plot.width; u += HALL_BAY) {
        const inside = u > 0 && u < plot.width - 1 && v > 0 && v < plot.depth - 1;
        if (!inside) this.fill(plot, u, base, v, u, beam - 1, v, Block.Masonry);
      }
    }
    this.walls(plot, beam, beam, Block.Wood);
    this.gable(plot, beam + 1, Block.Tile, Block.Wood, plot.width >= plot.depth);
  }

  /**
   * The church: a tower over the door, with an arch right through its foot
   * into the nave behind, so that a tank drives in and stands under the roof.
   */
  private church(plot: Plot, base: number): void {
    const v = this.cfg.village;
    const inset = (plot.width - CHURCH_TOWER) >> 1;
    const tower = plot.part(inset, 0, inset + CHURCH_TOWER - 1, CHURCH_TOWER - 1);
    const nave = plot.part(0, CHURCH_TOWER - 1, plot.width - 1, plot.depth - 1);
    const eaves = base + CHURCH_WALL;

    this.floor(nave, base, Block.Cobble);
    this.floor(tower, base, Block.Cobble);
    this.walls(nave, base, eaves - 1, Block.Masonry);
    // Tall windows down both sides, and one in the end wall.
    for (let at = 3; at + 1 < nave.depth - 2; at += 5) {
      for (const u of [0, nave.width - 1]) {
        this.fill(nave, u, base + 3, at, u, base + 6, at + 1, Block.Glass);
      }
    }
    const middle = nave.width >> 1;
    const end = nave.depth - 1;
    this.fill(nave, middle - 1, base + 3, end, middle, base + 7, end, Block.Glass);
    this.gable(nave, eaves, Block.Slate, Block.Masonry, false);

    const last = CHURCH_TOWER - 1;
    const height = Math.min(v.churchTowerHeight, this.world.sizeY - 2 - CHURCH_TOWER - base);
    const roof = base + height - 1;
    this.walls(tower, base, roof, Block.Masonry);
    this.fill(tower, 0, roof, 0, last, roof, last, Block.Masonry);
    // A floor over the arch and one for the bells, with openings round it for the sound.
    const arch = v.gateHeight + 1;
    for (const slab of [base + arch + 2, roof - 6]) {
      if (slab > base + arch) this.fill(tower, 1, slab, 1, last - 1, slab, last - 1, Block.Wood);
    }
    const bell = (CHURCH_TOWER >> 1) - 1;
    if (roof - 5 > base + arch + 2) {
      for (const wall of [0, last]) {
        this.fill(tower, bell, roof - 5, wall, bell + 1, roof - 3, wall, Block.Air);
        this.fill(tower, wall, roof - 5, bell, wall, roof - 3, bell + 1, Block.Air);
      }
    }
    // The spire: two rows to each step in.
    for (let row = 0; row < CHURCH_TOWER; row++) {
      const step = row >> 1;
      this.fill(
        tower,
        step,
        roof + 1 + row,
        step,
        last - step,
        roof + 1 + row,
        last - step,
        Block.Slate,
      );
    }

    const width = CHURCH_TOWER - 4;
    for (const wall of [0, last]) {
      this.fill(tower, 2, base, wall, 2 + width - 1, base + arch - 1, wall, Block.Air);
    }
  }

  /**
   * A farm: a yard with a stone wall round it and a gateway to the road, a
   * barn and the farmhouse at the back, and between those two a second
   * gateway out behind.
   */
  private farm(plot: Plot, base: number, rng: Rng): void {
    const v = this.cfg.village;
    const wallTop = base + v.yardWallHeight - 1;
    const back = plot.depth - 1;
    const gate = v.gateWidth;
    this.floor(plot, base, Block.Dirt);
    this.walls(plot, base, wallTop, Block.Masonry);
    const cut = (u0: number, wall: number): void => {
      this.fill(plot, u0, base, wall, u0 + gate - 1, wallTop, wall, Block.Air);
      for (const post of [u0 - 1, u0 + gate])
        this.put(plot, post, wallTop + 1, wall, Block.Masonry);
    };

    const barnOnLeft = rng.chance(0.5);
    const longest = Math.max(v.barnMinLength, v.barnMaxLength);
    const length = Math.min(rng.int(v.barnMinLength, longest), plot.depth - 14);
    const barnU = barnOnLeft ? 2 : plot.width - 2 - v.barnWidth;
    const houseU = barnOnLeft ? plot.width - 2 - FARMHOUSE_WIDTH : 2;
    if (length >= 8) {
      const barn = plot.part(barnU, back - 1 - length, barnU + v.barnWidth - 1, back - 2);
      this.barn(barn, base, rng, false);
    }
    const house = plot.part(
      houseU,
      back - 1 - FARMHOUSE_DEPTH,
      houseU + FARMHOUSE_WIDTH - 1,
      back - 2,
    );
    this.house(house, base, rng);

    const front = (plot.width - gate) >> 1;
    cut(front, 0);
    const between0 = (barnOnLeft ? barnU + v.barnWidth : houseU + FARMHOUSE_WIDTH) + 2;
    const between1 = (barnOnLeft ? houseU : barnU) - 3;
    if (between1 - between0 + 1 >= gate)
      cut(between0 + ((between1 - between0 + 1 - gate) >> 1), back);

    // Hay in the front of the yard, clear of the way in.
    const deepest = back - 6 - Math.max(length, FARMHOUSE_DEPTH);
    for (let i = 0; i < 4; i++) {
      const u = rng.int(2, plot.width - 3 - BALE);
      const at = rng.int(2, Math.max(2, deepest));
      const alongFront = rng.chance(0.5);
      if (u + BALE >= front - 1 && u <= front + gate) continue;
      this.bale(plot, base, u, at, alongFront);
    }
  }

  // --- What stands where -----------------------------------------------------

  /**
   * A long stone wall with battlements across the road behind the village.
   * The road goes through under an arch between two piers, and there is a
   * gap in the wall further along each way.
   */
  private buildWall(): void {
    const s = this.cfg.structures;
    const t = this.cfg.terrain;
    const v = this.cfg.village;
    if (s.wallLength <= 0) return;
    // On the side of the village away from the valley.
    const direction = t.valleyOffset >= 0 ? -1 : 1;
    const nearZ = Math.round(this.centerZ + direction * (t.villageRadius + s.wallOffset));
    const z0 = Math.min(nearZ, nearZ + direction * (s.wallThickness - 1));
    const z1 = z0 + s.wallThickness - 1;
    const outerZ = direction < 0 ? z0 : z1;
    const x0 = Math.max(s.edgeMargin, this.centerX - (s.wallLength >> 1));
    const x1 = Math.min(this.world.sizeX - 1 - s.edgeMargin, x0 + s.wallLength - 1);
    if (z0 < s.edgeMargin || z1 >= this.world.sizeZ - s.edgeMargin || x0 > x1) return;

    const { sizeX } = this.world;
    const onRoad = (x: number): boolean => {
      if (x < x0 || x > x1) return false;
      for (let z = z0; z <= z1; z++) {
        if (this.roadEdge[x + z * sizeX] <= 0.5) return true;
      }
      return false;
    };
    const quarter = (x1 - x0 + 1) >> 2;
    const inGap = (x: number): boolean =>
      Math.abs(x - x0 - quarter) * 2 < v.gateWidth || Math.abs(x1 - quarter - x) * 2 < v.gateWidth;

    for (let x = x0; x <= x1; x++) {
      if (inGap(x)) continue;
      let ground = 0;
      for (let z = z0; z <= z1; z++) ground = Math.max(ground, this.heightAt(x, z));
      const top = ground + s.wallHeight;
      const arch = onRoad(x);
      const pier = !arch && (onRoad(x - 1) || onRoad(x - 2) || onRoad(x + 1) || onRoad(x + 2));
      for (let z = z0; z <= z1; z++) {
        const from = arch ? ground + Math.min(v.gateHeight, s.wallHeight - 1) : this.heightAt(x, z);
        for (let y = from; y < top; y++) this.set(x, y, z, Block.Masonry);
      }
      if (pier) {
        for (let z = z0 - 1; z <= z1 + 1; z++) {
          for (let y = this.heightAt(x, z); y < top + 3; y++) this.set(x, y, z, Block.Masonry);
        }
      } else if ((x - x0) % 4 < 2) {
        // Battlements: two blocks up, two blocks down, along the outer face.
        this.set(x, top, outerZ, Block.Masonry);
      }
    }
    this.reserved.push({ x0, z0: z0 - 1, x1, z1: z1 + 1 });
  }

  /** The church and the market hall, which face the square. */
  private buildLandmarks(): void {
    const rng = this.rng(Stream.Landmarks);
    const church = this.place(rng, this.onSquare, CHURCH_WIDTH, CHURCH_TOWER - 1 + CHURCH_NAVE);
    if (church) this.church(church.plot, church.base);
    const bays = rng.chance(0.5) ? 2 : 3;
    const hall = this.place(rng, this.onSquare, HALL_BAY * 2 + 1, HALL_BAY * bays + 1);
    if (hall) this.hall(hall.plot, hall.base);
  }

  /** The bigger buildings along the roads: the biggest first, while there is most room. */
  private buildAlongRoads(): void {
    const v = this.cfg.village;
    const s = this.cfg.structures;
    const rng = this.rng(Stream.AlongRoads);
    const longestBarn = Math.max(v.barnMinLength, v.barnMaxLength);

    for (let i = 0; i < v.farms; i++) {
      const site = this.place(rng, this.outskirts, v.farmWidth, v.farmDepth + BACK_ROOM);
      if (!site) continue;
      const { plot } = site;
      this.farm(plot.part(0, 0, plot.width - 1, v.farmDepth - 1), site.base, this.nextBuilding());
    }
    for (let i = 0; i < v.inns; i++) {
      const width = rng.int(18, 22);
      const site = this.place(rng, this.inVillage, width, INN_DEPTH + INN_YARD + BACK_ROOM);
      if (site) this.inn(site.plot, site.base, this.nextBuilding());
    }
    for (let i = 0; i < v.barns; i++) {
      const length = rng.int(v.barnMinLength, longestBarn);
      const through = rng.chance(v.barnThrough);
      const depth = length + (through ? BACK_ROOM : 0);
      const site = this.place(rng, this.inVillage, v.barnWidth, depth);
      if (!site) continue;
      const { plot } = site;
      this.barn(
        plot.part(0, 0, plot.width - 1, length - 1),
        site.base,
        this.nextBuilding(),
        through,
      );
    }
    for (let i = 0; i < v.workshops; i++) {
      const site = this.place(rng, this.inVillage, rng.int(11, 13), rng.int(10, 12));
      if (site) this.workshop(site.plot, site.base, this.nextBuilding());
    }
    for (let i = 0; i < Math.min(s.villageTowers, s.towers); i++) {
      const size = rng.int(s.towerMinSize, Math.max(s.towerMinSize, s.towerMaxSize));
      const wanted = rng.int(s.towerMinHeight, Math.max(s.towerMinHeight, s.towerMaxHeight));
      const site = this.place(rng, this.inVillage, size, size);
      if (!site) continue;
      const height = Math.min(wanted, this.world.sizeY - 2 - site.base);
      if (height >= s.towerFloorSpacing) this.buildTower(site.plot.rect, site.base, height);
    }
  }

  /** A round metal tank on four braced legs, somewhere in the village. */
  private buildWaterTower(): void {
    const s = this.cfg.structures;
    const t = this.cfg.terrain;
    const radius = s.waterTowerTankRadius;
    const size = radius * 2 + 3;
    const rng = this.rng(Stream.WaterTower);
    const site = this.findSite(
      rng,
      size,
      size,
      s.spawnClearRadius + size,
      t.villageRadius,
      s.maxSiteRelief,
    );
    if (!site) return;
    const base = this.flatten(site);
    const legs: Rect = { x0: site.x0 + 1, z0: site.z0 + 1, x1: site.x1 - 1, z1: site.z1 - 1 };
    const platformY = base + s.waterTowerLegHeight;

    for (let y = base; y < platformY; y++) {
      this.set(legs.x0, y, legs.z0, Block.Metal);
      this.set(legs.x1, y, legs.z0, Block.Metal);
      this.set(legs.x0, y, legs.z1, Block.Metal);
      this.set(legs.x1, y, legs.z1, Block.Metal);
    }
    // Two rings of bracing, a third and two thirds of the way up.
    this.ring(legs, base + Math.floor(s.waterTowerLegHeight / 3), Block.Metal);
    this.ring(legs, base + Math.floor((s.waterTowerLegHeight * 2) / 3), Block.Metal);
    this.box(site.x0, platformY, site.z0, site.x1, platformY, site.z1, Block.Metal);
    this.cylinder(
      (site.x0 + site.x1) >> 1,
      (site.z0 + site.z1) >> 1,
      radius,
      platformY + 1,
      platformY + s.waterTowerTankHeight,
      Block.Metal,
      Block.Metal,
    );
  }

  /**
   * Houses along every roadside that is still free: round the square first,
   * then out along the roads, then round the lane. Some stand close together
   * and some have an alley between them, and many have a garden behind.
   */
  private buildHouses(): void {
    const s = this.cfg.structures;
    const v = this.cfg.village;
    const rng = this.rng(Stream.Houses);
    const largest = Math.max(s.houseMinSize, s.houseMaxSize);
    const steps = (blocks: number): number => Math.round(blocks / SAMPLE);
    let left = s.houses;

    for (const frontage of [...this.onSquare, ...this.inVillage]) {
      for (const side of frontage.sides) {
        let point = frontage.from + steps(rng.int(0, 6));
        while (left > 0 && point <= frontage.to) {
          const width = rng.int(s.houseMinSize, largest);
          const depth = rng.int(s.houseMinSize, Math.max(s.houseMinSize, largest - 2));
          const yard = rng.chance(v.gardens) ? v.gardenDepth + 1 : 0;
          const middle = Math.min(frontage.to, point + steps(width / 2));
          // Close together in the middle of the village, and fewer further out.
          const { road } = frontage;
          const far = this.fromCentre(road.x[middle], road.z[middle]) > v.laneRadius + v.laneWidth;
          if (far && !rng.chance(v.outlying)) {
            point += steps(width + rng.int(6, 16));
            continue;
          }
          const site =
            (yard > 0 ? this.plotOn(frontage, middle, side, width, depth + yard) : null) ??
            this.plotOn(frontage, middle, side, width, depth);
          if (!site) {
            point += steps(2);
            continue;
          }
          this.claim(site);
          const { plot } = site;
          const building = this.nextBuilding();
          this.house(plot.part(0, 0, width - 1, depth - 1), site.base, building);
          if (plot.depth > depth) {
            this.garden(plot.part(0, depth + 1, width - 1, plot.depth - 1), site.base, building);
          }
          left--;
          const alley = rng.chance(v.alleys) ? rng.int(6, 9) : v.plotGap;
          point += steps(width + alley);
        }
      }
    }
  }

  /** The towers that stand out in the hills; those of the village are along its roads. */
  private buildTowers(): void {
    const s = this.cfg.structures;
    const t = this.cfg.terrain;
    const rng = this.rng(Stream.HillTowers);
    for (let i = s.villageTowers; i < s.towers; i++) {
      const size = rng.int(s.towerMinSize, Math.max(s.towerMinSize, s.towerMaxSize));
      const wanted = rng.int(s.towerMinHeight, Math.max(s.towerMinHeight, s.towerMaxHeight));
      const site = this.findSite(rng, size, size, t.villageRadius, Infinity, s.maxSiteRelief);
      if (!site) continue;
      const base = this.flatten(site);
      // Leave room under the top of the world for the roof and parapet.
      const height = Math.min(wanted, this.world.sizeY - 2 - base);
      if (height >= s.towerFloorSpacing) this.buildTower(site, base, height);
    }
  }

  /** Solid stepped pyramids out in the hills. */
  private buildPyramids(): void {
    const s = this.cfg.structures;
    const t = this.cfg.terrain;
    const rng = this.rng(Stream.Pyramids);
    const materials = [Block.Sand, Block.Stone];
    for (let i = 0; i < s.pyramids; i++) {
      // Odd sizes, so the pyramid comes to a single block at the top.
      const size = rng.int(s.pyramidMinSize, Math.max(s.pyramidMinSize, s.pyramidMaxSize)) | 1;
      const site = this.findSite(
        rng,
        size,
        size,
        t.villageRadius + t.villageBlend / 2 + size / 2,
        Infinity,
        s.pyramidMaxRelief,
      );
      if (!site) continue;
      // Sit at the average ground height: dug into the slope on the high side,
      // standing on a plinth of its own material on the low side.
      const base = Math.round(this.relief(site).mean);
      const material = materials[i % materials.length];
      for (let z = site.z0; z <= site.z1; z++) {
        for (let x = site.x0; x <= site.x1; x++) {
          for (let y = this.heightAt(x, z); y < base; y++) this.set(x, y, z, material);
        }
      }
      for (let layer = 0; layer * 2 < size; layer++) {
        this.box(
          site.x0 + layer,
          base + layer,
          site.z0 + layer,
          site.x1 - layer,
          base + layer,
          site.z1 - layer,
          material,
        );
      }
    }
  }

  /**
   * Fields round the village, each with a hedge about it that follows the
   * ground. In one there is hay lying, in another an orchard, and a third
   * has been ploughed.
   */
  private buildFields(): void {
    const v = this.cfg.village;
    const s = this.cfg.structures;
    const t = this.cfg.terrain;
    const rng = this.rng(Stream.Fields);
    const largest = Math.max(v.fieldMinSize, v.fieldMaxSize);
    for (let i = 0; i < v.fields; i++) {
      const sizeX = rng.int(v.fieldMinSize, largest);
      const sizeZ = rng.int(v.fieldMinSize, largest);
      const kind = rng.int(0, 2);
      const field = this.findSite(
        rng,
        sizeX,
        sizeZ,
        v.laneRadius + largest / 2,
        t.villageRadius + t.villageBlend + largest,
        s.pyramidMaxRelief,
      );
      if (!field) continue;

      // The hedge: two blocks thick, with a gap in the middle of two of its sides.
      const gapX = (field.x0 + field.x1) >> 1;
      const gapZ = (field.z0 + field.z1) >> 1;
      for (let z = field.z0; z <= field.z1; z++) {
        for (let x = field.x0; x <= field.x1; x++) {
          const fromEdge = Math.min(x - field.x0, field.x1 - x, z - field.z0, field.z1 - z);
          if (fromEdge > 1) continue;
          if (z < field.z0 + 2 && Math.abs(x - gapX) <= 3) continue;
          if (x < field.x0 + 2 && Math.abs(z - gapZ) <= 3) continue;
          const ground = this.heightAt(x, z);
          if (this.world.getBlock(x, ground - 1, z) !== Block.Grass) continue;
          for (let y = ground; y < ground + v.hedgeHeight; y++) this.set(x, y, z, Block.Leaves);
        }
      }

      const inner: Rect = {
        x0: field.x0 + 4,
        z0: field.z0 + 4,
        x1: field.x1 - 4,
        z1: field.z1 - 4,
      };
      if (inner.x1 - inner.x0 < BALE + 2 || inner.z1 - inner.z0 < BALE + 2) continue;
      if (kind === 1) {
        // An orchard: small trees in rows.
        for (let z = inner.z0 + 1; z <= inner.z1 - 1; z += 7) {
          for (let x = inner.x0 + 1; x <= inner.x1 - 1; x += 7) this.tree(x, z, 3, 2.2, rng);
        }
        continue;
      }
      if (kind === 2) {
        // Furrows of bare earth.
        for (let z = inner.z0 - 1; z <= inner.z1 + 1; z++) {
          for (let x = inner.x0 - 1; x <= inner.x1 + 1; x += 2) {
            this.set(x, this.heightAt(x, z) - 1, z, Block.Dirt);
          }
        }
      }
      const bales = Math.floor(
        (sizeX * sizeZ) / Math.max(1, v.fieldPerBale) / (kind === 2 ? 3 : 1),
      );
      for (let bale = 0; bale < bales; bale++) {
        const alongX = rng.chance(0.5);
        const x = rng.int(inner.x0, inner.x1 - BALE);
        const z = rng.int(inner.z0, inner.z1 - BALE);
        const x1 = x + (alongX ? BALE : 2) - 1;
        const z1 = z + (alongX ? 2 : BALE) - 1;
        // It lies level on the highest ground under it.
        const { max } = this.relief({ x0: x, z0: z, x1, z1 });
        for (let bz = z; bz <= z1; bz++) {
          for (let bx = x; bx <= x1; bx++) {
            for (let y = this.heightAt(bx, bz); y < max + 2; y++) this.set(bx, y, bz, Block.Hay);
          }
        }
      }
    }
  }

  /** Trees in a row down both sides of the two roads, from where they leave the village. */
  private plantAvenues(): void {
    const v = this.cfg.village;
    const t = this.cfg.terrain;
    const rng = this.rng(Stream.Avenues);
    const every = Math.max(2, Math.round(v.avenueSpacing / SAMPLE));
    for (const road of this.mainRoads) {
      for (let i = every; i < road.x.length - 2; i += every) {
        const out = this.fromCentre(road.x[i], road.z[i]);
        if (out < v.laneRadius + 6 || out > t.villageRadius + t.villageBlend + 40) continue;
        const dx = road.x[i + 2] - road.x[i - 2];
        const dz = road.z[i + 2] - road.z[i - 2];
        const length = Math.sqrt(dx * dx + dz * dz);
        if (length === 0 || road.level[i] < 0) continue;
        for (const side of [-1, 1]) {
          const reach = (side * (road.half + 3)) / length;
          const x = Math.floor(road.x[i] - dz * reach);
          const z = Math.floor(road.z[i] + dx * reach);
          if (!this.inWorld(x, z) || Math.abs(this.heightAt(x, z) - road.level[i]) > 1) continue;
          if (super.isReserved({ x0: x, z0: z, x1: x, z1: z }, 3)) continue;
          this.tree(x, z, rng.int(5, 7), 3.5, rng, { squash: 0.85 });
        }
      }
    }
  }

  /**
   * Trees over the rest of the grass: most of the usual size, some big ones
   * with a broad crown to stand under, and some bushes, which a tank drives
   * into and is hidden by.
   */
  private plantWoods(): void {
    const s = this.cfg.structures;
    const v = this.cfg.village;
    const rng = this.rng(Stream.Trees);
    const lowX = s.edgeMargin;
    const highX = this.world.sizeX - 1 - s.edgeMargin;
    const lowZ = s.edgeMargin;
    const highZ = this.world.sizeZ - 1 - s.edgeMargin;
    if (lowX > highX || lowZ > highZ) return;

    for (let i = 0; i < s.trees; i++) {
      const x = rng.int(lowX, highX);
      const z = rng.int(lowZ, highZ);
      const kind = rng.next();
      const here: Rect = { x0: x, z0: z, x1: x, z1: z };
      if (kind < v.bigTrees) {
        const radius = Math.max(3, v.bigTreeRadius - rng.int(0, 2) * 0.5);
        const trunk = rng.int(v.bigTreeMinTrunk, Math.max(v.bigTreeMinTrunk, v.bigTreeMaxTrunk));
        if (this.isReserved(here, Math.ceil(radius) + 1)) continue;
        const shape = { squash: 0.8, thick: radius >= 4.5, gaps: s.treeLeafGaps * 0.6 };
        this.tree(x, z, trunk, radius, rng, shape);
      } else if (kind < v.bigTrees + v.bushes) {
        const radius = 2.5 + rng.int(0, 2) * 0.5;
        if (this.isReserved(here, Math.ceil(radius) + 1)) continue;
        this.tree(x, z, 1, radius, rng, { squash: 0.7 });
      } else {
        const trunk = rng.int(s.treeMinTrunk, Math.max(s.treeMinTrunk, s.treeMaxTrunk));
        if (this.isReserved(here, Math.ceil(s.treeLeafRadius) + 1)) continue;
        this.tree(x, z, trunk, s.treeLeafRadius, rng);
      }
    }
  }
}
