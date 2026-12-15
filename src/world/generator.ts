import { createNoise2D } from 'simplex-noise';
import type { Config } from '../config';
import { Block } from './blocks';
import { Rng, mixSeed } from './random';
import { World } from './world';

export type GeneratorConfig = Pick<Config, 'world' | 'terrain' | 'structures'>;

export interface GeneratedWorld {
  world: World;
  /** Ground level at the middle of the village: where the player starts. */
  spawn: { x: number; y: number; z: number };
}

/** A footprint on the ground. All four bounds are inclusive block coordinates. */
interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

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
  Towers: 5,
  Pyramids: 6,
  Trees: 7,
} as const;

/** Hermite blend from 0 at `edge0` to 1 at `edge1`. */
function smoothstep(edge0: number, edge1: number, value: number): number {
  if (edge1 <= edge0) return value < edge0 ? 0 : 1;
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Positions along a wall of `length` blocks that should be glass: evenly spaced
 * windows `width` wide with one block between them, centred, clear of the corners.
 */
function windowSlots(length: number, width: number): number[] {
  const period = width + 1;
  const count = Math.floor((length - 3) / period);
  if (count <= 0) return [];
  const span = count * period - 1;
  const start = Math.floor((length - span) / 2);
  const slots: number[] = [];
  for (let i = 0; i < count; i++) {
    for (let j = 0; j < width; j++) slots.push(start + i * period + j);
  }
  return slots;
}

/**
 * Build a world from a seed: terrain first, then structures placed on it. The same
 * config always produces the same blocks. Only seeded randomness and exactly
 * rounded arithmetic are used (no sin, cos or pow), so that holds across browsers.
 */
export function generateWorld(cfg: GeneratorConfig): GeneratedWorld {
  return new WorldBuilder(cfg).build();
}

class WorldBuilder {
  private readonly world: World;
  /** Height of the ground in each column: the y of the first air block above it. */
  private readonly heights: Int16Array;
  /** Footprints already taken; nothing else is placed on them. */
  private readonly reserved: Rect[] = [];
  private readonly centerX: number;
  private readonly centerZ: number;
  private readonly hills: (x: number, y: number) => number;
  private readonly detail: (x: number, y: number) => number;
  private readonly meander: (x: number, y: number) => number;

  constructor(private readonly cfg: GeneratorConfig) {
    const { chunksX, chunksY, chunksZ } = cfg.world;
    this.world = new World(chunksX, chunksY, chunksZ);
    this.heights = new Int16Array(this.world.sizeX * this.world.sizeZ);
    this.centerX = this.world.sizeX >> 1;
    this.centerZ = this.world.sizeZ >> 1;
    this.hills = createNoise2D(this.rng(Stream.Hills).next);
    this.detail = createNoise2D(this.rng(Stream.Detail).next);
    this.meander = createNoise2D(this.rng(Stream.Valley).next);
  }

  build(): GeneratedWorld {
    this.buildTerrain();

    const clear = this.cfg.structures.spawnClearRadius;
    this.reserved.push({
      x0: this.centerX - clear,
      z0: this.centerZ - clear,
      x1: this.centerX + clear,
      z1: this.centerZ + clear,
    });

    // Fixed landmarks claim their ground first; scattered structures fit around them.
    if (this.cfg.world.testScene) this.buildTestScene();
    this.buildBridge();
    this.buildWall();
    this.buildWaterTower();
    this.buildHouses();
    this.buildTowers();
    this.buildPyramids();
    this.plantTrees();

    this.world.markAllDirty();
    return {
      world: this.world,
      spawn: {
        x: this.centerX,
        y: this.heightAt(this.centerX, this.centerZ),
        z: this.centerZ,
      },
    };
  }

  private rng(stream: number): Rng {
    return new Rng(mixSeed(this.cfg.world.seed, stream));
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

  // --- Helpers -------------------------------------------------------------

  private heightAt(x: number, z: number): number {
    if (x < 0 || x >= this.world.sizeX || z < 0 || z >= this.world.sizeZ) return 0;
    return this.heights[x + z * this.world.sizeX];
  }

  private set(x: number, y: number, z: number, id: number): void {
    this.world.setBlock(x, y, z, id);
  }

  /** Fill a box; all bounds inclusive. */
  private box(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    id: number,
  ): void {
    for (let y = y0; y <= y1; y++) {
      for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) this.set(x, y, z, id);
      }
    }
  }

  /** One layer of blocks around the edge of a rectangle. */
  private ring(rect: Rect, y: number, id: number): void {
    for (let x = rect.x0; x <= rect.x1; x++) {
      this.set(x, y, rect.z0, id);
      this.set(x, y, rect.z1, id);
    }
    for (let z = rect.z0; z <= rect.z1; z++) {
      this.set(rect.x0, y, z, id);
      this.set(rect.x1, y, z, id);
    }
  }

  private isReserved(rect: Rect, margin: number): boolean {
    return this.reserved.some(
      (other) =>
        rect.x0 - margin <= other.x1 &&
        rect.x1 + margin >= other.x0 &&
        rect.z0 - margin <= other.z1 &&
        rect.z1 + margin >= other.z0,
    );
  }

  /** Lowest, highest and average ground height under a footprint. */
  private relief(rect: Rect): { min: number; max: number; mean: number } {
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    for (let z = rect.z0; z <= rect.z1; z++) {
      for (let x = rect.x0; x <= rect.x1; x++) {
        const height = this.heightAt(x, z);
        min = Math.min(min, height);
        max = Math.max(max, height);
        sum += height;
      }
    }
    const area = (rect.x1 - rect.x0 + 1) * (rect.z1 - rect.z0 + 1);
    return { min, max, mean: sum / area };
  }

  /**
   * Look for a free, reasonably level footprint whose centre lies between
   * `minDistance` and `maxDistance` from the world centre. Reserves and returns
   * it, or returns null if nothing fits after the configured number of tries.
   */
  private findSite(
    rng: Rng,
    sizeX: number,
    sizeZ: number,
    minDistance: number,
    maxDistance: number,
    maxRelief: number,
  ): Rect | null {
    const { edgeMargin, spacing, siteAttempts } = this.cfg.structures;
    const lowX = Math.max(edgeMargin, Math.ceil(this.centerX - maxDistance - sizeX / 2));
    const highX = Math.min(
      this.world.sizeX - edgeMargin - sizeX,
      Math.floor(this.centerX + maxDistance - sizeX / 2),
    );
    const lowZ = Math.max(edgeMargin, Math.ceil(this.centerZ - maxDistance - sizeZ / 2));
    const highZ = Math.min(
      this.world.sizeZ - edgeMargin - sizeZ,
      Math.floor(this.centerZ + maxDistance - sizeZ / 2),
    );
    if (lowX > highX || lowZ > highZ) return null;

    for (let attempt = 0; attempt < siteAttempts; attempt++) {
      const x0 = rng.int(lowX, highX);
      const z0 = rng.int(lowZ, highZ);
      const rect: Rect = { x0, z0, x1: x0 + sizeX - 1, z1: z0 + sizeZ - 1 };
      const dx = x0 + sizeX / 2 - this.centerX;
      const dz = z0 + sizeZ / 2 - this.centerZ;
      const distance = Math.sqrt(dx * dx + dz * dz);
      if (distance < minDistance || distance > maxDistance) continue;
      if (this.isReserved(rect, spacing)) continue;
      const { min, max } = this.relief(rect);
      if (max - min > maxRelief) continue;
      this.reserved.push(rect);
      return rect;
    }
    return null;
  }

  /** Raise or lower one column of ground to `level`, keeping a grass (or sand) surface. */
  private setGround(x: number, z: number, level: number): void {
    const height = this.heightAt(x, z);
    if (height > level) {
      for (let y = level; y < height; y++) this.set(x, y, z, Block.Air);
    } else if (height < level) {
      if (this.world.getBlock(x, height - 1, z) === Block.Grass) {
        this.set(x, height - 1, z, Block.Dirt);
      }
      for (let y = height; y < level; y++) this.set(x, y, z, Block.Dirt);
    }
    const surface = this.world.getBlock(x, level - 1, z);
    this.set(x, level - 1, z, surface === Block.Sand ? Block.Sand : Block.Grass);
    this.heights[x + z * this.world.sizeX] = level;
  }

  /** Level the ground under a footprint to its average height and return that height. */
  private flatten(rect: Rect): number {
    const level = Math.round(this.relief(rect).mean);
    for (let z = rect.z0; z <= rect.z1; z++) {
      for (let x = rect.x0; x <= rect.x1; x++) this.setGround(x, z, level);
    }
    return level;
  }

  /** Glass in all four walls of a rectangular building, for one row of blocks. */
  private windowRow(rect: Rect, y: number): void {
    const { windowWidth } = this.cfg.structures;
    for (const slot of windowSlots(rect.x1 - rect.x0 + 1, windowWidth)) {
      this.set(rect.x0 + slot, y, rect.z0, Block.Glass);
      this.set(rect.x0 + slot, y, rect.z1, Block.Glass);
    }
    for (const slot of windowSlots(rect.z1 - rect.z0 + 1, windowWidth)) {
      this.set(rect.x0, y, rect.z0 + slot, Block.Glass);
      this.set(rect.x1, y, rect.z0 + slot, Block.Glass);
    }
  }

  /** Cut a doorway in the middle of whichever wall faces the world centre. */
  private carveDoor(rect: Rect, base: number): void {
    const { doorWidth, doorHeight } = this.cfg.structures;
    const dx = this.centerX - (rect.x0 + rect.x1) / 2;
    const dz = this.centerZ - (rect.z0 + rect.z1) / 2;
    for (let i = 0; i < doorWidth; i++) {
      for (let y = base; y < base + doorHeight; y++) {
        if (Math.abs(dx) > Math.abs(dz)) {
          const start = rect.z0 + ((rect.z1 - rect.z0 + 1 - doorWidth) >> 1);
          this.set(dx > 0 ? rect.x1 : rect.x0, y, start + i, Block.Air);
        } else {
          const start = rect.x0 + ((rect.x1 - rect.x0 + 1 - doorWidth) >> 1);
          this.set(start + i, y, dz > 0 ? rect.z1 : rect.z0, Block.Air);
        }
      }
    }
  }

  // --- Structures ----------------------------------------------------------

  /**
   * A concrete deck across the valley on stone piers, level with the lower bank,
   * with a cutting dug into the higher bank so the road meets the deck.
   */
  private buildBridge(): void {
    const s = this.cfg.structures;
    const t = this.cfg.terrain;
    const half = (s.bridgeWidth - 1) >> 1;
    const x = Math.min(
      this.world.sizeX - 1 - s.edgeMargin - half,
      Math.max(s.edgeMargin + half, this.centerX + s.bridgeOffset),
    );
    const valleyZ = Math.round(this.valleyCenterZ(x));
    const reach = Math.ceil(t.valleyFloorWidth / 2 + t.valleyWallWidth) + 2;
    let startZ = valleyZ - reach;
    let endZ = valleyZ + reach;
    if (startZ < s.edgeMargin || endZ >= this.world.sizeZ - s.edgeMargin) return;

    const deck = Math.min(this.heightAt(x, startZ), this.heightAt(x, endZ));
    const slabBottom = deck - 2;
    if (slabBottom <= this.heightAt(x, valleyZ)) return; // Nothing to span.

    // Piers either side of the middle, leaving the centre span unsupported.
    for (let offset = s.bridgePierSpacing / 2; offset < reach; offset += s.bridgePierSpacing) {
      for (const side of [-1, 1]) {
        const pierZ = Math.round(valleyZ + side * offset);
        if (slabBottom - this.heightAt(x, pierZ) < 2) continue;
        for (let dz = 0; dz < 2; dz++) {
          for (let px = x - half + 1; px <= x + half - 1; px++) {
            const ground = this.heightAt(px, pierZ + dz);
            for (let y = ground; y < slabBottom; y++) this.set(px, y, pierZ + dz, Block.Stone);
          }
        }
      }
    }

    // Extend past either bank for as long as the ground is higher than the deck.
    for (let i = 0; i < s.bridgeMaxApproach && this.heightAt(x, startZ - 1) > deck; i++) startZ--;
    for (let i = 0; i < s.bridgeMaxApproach && this.heightAt(x, endZ + 1) > deck; i++) endZ++;

    for (let z = startZ; z <= endZ; z++) {
      for (let px = x - half; px <= x + half; px++) {
        const ground = this.heightAt(px, z);
        for (let y = deck; y < ground; y++) this.set(px, y, z, Block.Air);
        this.set(px, deck - 1, z, Block.Concrete);
        this.set(px, deck - 2, z, Block.Concrete);
        // A kerb along the edges wherever there is a drop beside the deck.
        const onEdge = px === x - half || px === x + half;
        if (onEdge && ground < slabBottom) this.set(px, deck, z, Block.Brick);
        this.heights[px + z * this.world.sizeX] = deck;
      }
    }

    this.reserved.push({ x0: x - half, z0: startZ, x1: x + half, z1: endZ });
  }

  /** A long brick wall with battlements, following the ground behind the village. */
  private buildWall(): void {
    const s = this.cfg.structures;
    const t = this.cfg.terrain;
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

    for (let x = x0; x <= x1; x++) {
      let ground = 0;
      for (let z = z0; z <= z1; z++) ground = Math.max(ground, this.heightAt(x, z));
      const top = ground + s.wallHeight;
      for (let z = z0; z <= z1; z++) {
        for (let y = this.heightAt(x, z); y < top; y++) this.set(x, y, z, Block.Brick);
      }
      // Battlements: two blocks up, two blocks down, along the outer face.
      if ((x - x0) % 4 < 2) this.set(x, top, outerZ, Block.Brick);
    }
    this.reserved.push({ x0, z0, x1, z1 });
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

    // Hollow cylinder with a lid.
    const middleX = (site.x0 + site.x1) >> 1;
    const middleZ = (site.z0 + site.z1) >> 1;
    const topY = platformY + s.waterTowerTankHeight;
    const outer = (radius + 0.5) ** 2;
    const inner = (radius - 0.5) ** 2;
    for (let y = platformY + 1; y <= topY; y++) {
      for (let dz = -radius; dz <= radius; dz++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const distance = dx * dx + dz * dz;
          if (distance > outer) continue;
          if (distance > inner || y === topY) this.set(middleX + dx, y, middleZ + dz, Block.Metal);
        }
      }
    }
  }

  private buildHouses(): void {
    const s = this.cfg.structures;
    const rng = this.rng(Stream.Houses);
    for (let i = 0; i < s.houses; i++) {
      const sizeX = rng.int(s.houseMinSize, Math.max(s.houseMinSize, s.houseMaxSize));
      const sizeZ = rng.int(s.houseMinSize, Math.max(s.houseMinSize, s.houseMaxSize));
      const wallHeight = rng.int(
        s.houseMinWallHeight,
        Math.max(s.houseMinWallHeight, s.houseMaxWallHeight),
      );
      const site = this.findSite(
        rng,
        sizeX,
        sizeZ,
        s.spawnClearRadius + s.houseMaxSize,
        this.cfg.terrain.villageRadius,
        s.maxSiteRelief,
      );
      if (site) this.buildHouse(site, this.flatten(site), wallHeight);
    }
  }

  /** Brick walls on a wooden floor, glass windows, a doorway and a stepped wooden roof. */
  private buildHouse(rect: Rect, base: number, wallHeight: number): void {
    const s = this.cfg.structures;
    this.box(rect.x0, base - 1, rect.z0, rect.x1, base - 1, rect.z1, Block.Wood);
    for (let row = 0; row < wallHeight; row++) {
      this.ring(rect, base + row, Block.Brick);
      if (row >= s.windowSill && row < s.windowSill + s.windowHeight && row < wallHeight - 1) {
        this.windowRow(rect, base + row);
      }
    }
    this.carveDoor(rect, base);

    // Each roof layer is a ring one block further in; the last one is filled to close the top.
    for (let layer = 0; ; layer++) {
      const roof: Rect = {
        x0: rect.x0 - 1 + layer,
        z0: rect.z0 - 1 + layer,
        x1: rect.x1 + 1 - layer,
        z1: rect.z1 + 1 - layer,
      };
      if (roof.x0 > roof.x1 || roof.z0 > roof.z1) break;
      const y = base + wallHeight + layer;
      if (roof.x1 - roof.x0 < 2 || roof.z1 - roof.z0 < 2) {
        this.box(roof.x0, y, roof.z0, roof.x1, y, roof.z1, Block.Wood);
      } else {
        this.ring(roof, y, Block.Wood);
      }
    }
  }

  private buildTowers(): void {
    const s = this.cfg.structures;
    const t = this.cfg.terrain;
    const rng = this.rng(Stream.Towers);
    for (let i = 0; i < s.towers; i++) {
      const size = rng.int(s.towerMinSize, Math.max(s.towerMinSize, s.towerMaxSize));
      const wanted = rng.int(s.towerMinHeight, Math.max(s.towerMinHeight, s.towerMaxHeight));
      const inVillage = i < s.villageTowers;
      const site = inVillage
        ? this.findSite(
            rng,
            size,
            size,
            s.spawnClearRadius + s.towerMaxSize,
            t.villageRadius,
            s.maxSiteRelief,
          )
        : this.findSite(rng, size, size, t.villageRadius, Infinity, s.maxSiteRelief);
      if (!site) continue;
      const base = this.flatten(site);
      // Leave room under the top of the world for the roof and parapet.
      const height = Math.min(wanted, this.world.sizeY - 2 - base);
      if (height >= s.towerFloorSpacing) this.buildTower(site, base, height);
    }
  }

  /** A hollow concrete tower with a floor slab per storey, window bands and a parapet. */
  private buildTower(rect: Rect, base: number, height: number): void {
    const s = this.cfg.structures;
    const roofY = base + height - 1;
    for (let y = base; y < roofY; y++) {
      const row = (y - base) % s.towerFloorSpacing;
      if (row === 0 && y > base) {
        this.box(rect.x0, y, rect.z0, rect.x1, y, rect.z1, Block.Concrete);
        continue;
      }
      this.ring(rect, y, Block.Concrete);
      if (row > s.windowSill && row <= s.windowSill + s.windowHeight) this.windowRow(rect, y);
    }
    this.box(rect.x0, roofY, rect.z0, rect.x1, roofY, rect.z1, Block.Concrete);
    this.ring(rect, roofY + 1, Block.Concrete);
    this.carveDoor(rect, base);
  }

  /**
   * Things to shoot at, in a row in front of the spawn point: as the tank sees
   * them, a short bridge on the left, a wall in the middle and a tower on the right.
   */
  private buildTestScene(): void {
    const s = this.cfg.structures;
    const near = this.centerZ + s.spawnClearRadius + 4;
    const site: Rect = {
      x0: this.centerX - 16,
      z0: near - 2,
      x1: this.centerX + 45,
      z1: near + s.bridgeWidth + 2,
    };
    if (site.x0 < s.edgeMargin || site.x1 >= this.world.sizeX - s.edgeMargin) return;
    if (site.z1 >= this.world.sizeZ - s.edgeMargin) return;
    const base = this.flatten(site);
    this.reserved.push(site);

    const towerHeight = Math.min(s.towerMinHeight, this.world.sizeY - 2 - base);
    const towerX = this.centerX - 14;
    this.buildTower(
      { x0: towerX, z0: near, x1: towerX + s.towerMinSize - 1, z1: near + s.towerMinSize - 1 },
      base,
      towerHeight,
    );

    this.box(
      this.centerX - 3,
      base,
      near + 2,
      this.centerX + 10,
      base + s.wallHeight - 1,
      near + 1 + s.wallThickness,
      Block.Brick,
    );

    // A deck on a pier at each end and one either side of the middle, like the real bridge.
    const bridgeX0 = this.centerX + 14;
    const bridgeX1 = bridgeX0 + 29;
    const deckY = base + 7;
    const z1 = near + s.bridgeWidth - 1;
    this.box(bridgeX0, deckY, near, bridgeX1, deckY + 1, z1, Block.Concrete);
    for (const x of [bridgeX0, bridgeX0 + 7, bridgeX1 - 8, bridgeX1 - 1]) {
      this.box(x, base, near + 1, x + 1, deckY - 1, z1 - 1, Block.Stone);
    }
    for (let x = bridgeX0; x <= bridgeX1; x++) {
      this.set(x, deckY + 2, near, Block.Brick);
      this.set(x, deckY + 2, z1, Block.Brick);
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

  private plantTrees(): void {
    const s = this.cfg.structures;
    const rng = this.rng(Stream.Trees);
    const reach = Math.ceil(s.treeLeafRadius);
    const lowX = s.edgeMargin;
    const highX = this.world.sizeX - 1 - s.edgeMargin;
    const lowZ = s.edgeMargin;
    const highZ = this.world.sizeZ - 1 - s.edgeMargin;
    if (lowX > highX || lowZ > highZ) return;

    for (let i = 0; i < s.trees; i++) {
      const x = rng.int(lowX, highX);
      const z = rng.int(lowZ, highZ);
      const trunk = rng.int(s.treeMinTrunk, Math.max(s.treeMinTrunk, s.treeMaxTrunk));
      const ground = this.heightAt(x, z);
      if (this.isReserved({ x0: x, z0: z, x1: x, z1: z }, reach + 1)) continue;
      if (this.world.getBlock(x, ground - 1, z) !== Block.Grass) continue;
      if (ground + trunk + reach >= this.world.sizeY) continue;

      // A rough ball of leaves around the top of the trunk, with some outer blocks missing.
      const crownY = ground + trunk;
      const radiusSquared = s.treeLeafRadius * s.treeLeafRadius;
      const coreSquared = (s.treeLeafRadius - 1) * (s.treeLeafRadius - 1);
      for (let dy = -reach; dy <= reach; dy++) {
        for (let dz = -reach; dz <= reach; dz++) {
          for (let dx = -reach; dx <= reach; dx++) {
            const distance = dx * dx + dy * dy + dz * dz;
            if (distance > radiusSquared) continue;
            if (distance > coreSquared && rng.chance(s.treeLeafGaps)) continue;
            if (this.world.getBlock(x + dx, crownY + dy, z + dz) !== Block.Air) continue;
            this.set(x + dx, crownY + dy, z + dz, Block.Leaves);
          }
        }
      }
      for (let y = ground; y < crownY; y++) this.set(x, y, z, Block.Wood);
    }
  }
}
