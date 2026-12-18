import { createNoise2D } from 'simplex-noise';
import { Block } from './blocks';
import {
  WorldBuilder,
  lerp,
  smoothstep,
  type GeneratedWorld,
  type GeneratorConfig,
  type Rect,
} from './builder';
import type { Rng } from './random';

/** Random streams, clear of the village's so that the two maps never share a draw. */
const Stream = {
  Hills: 16,
  Coast: 17,
  SeaBed: 18,
  Lots: 19,
  Piers: 20,
  Cranes: 21,
  Ship: 22,
  Trees: 23,
  /** Each lot of the yard has a stream of its own, counted from here. */
  Lot: 64,
} as const;

const CONTAINER_COLOURS = [
  Block.ContainerRed,
  Block.ContainerBlue,
  Block.ContainerTeal,
  Block.ContainerWhite,
] as const;

/** How far the sea bed rises and falls, and over what distance. */
const BED_ROUGHNESS = 1.2;
const BED_SCALE = 40;
/** Past the ends of the quay: the run over which the shore swings out to sea and the quay's sheer drop becomes a beach. */
const BAY_RUN = 90;
const BEACH_RUN = 24;
/** The hills start coming down to the shore this many beach widths inland. */
const SHORE_RUN = 2.5;
/** How far the natural shore wanders from a smooth line, and over what distance. */
const COAST_WANDER = 9;
const COAST_SCALE = 70;
/** Sand reaches this far above the water. */
const SAND_ABOVE_WATER = 2;
/** Thickness of the stone and concrete round the edge of the port: the face of the quay. */
const KERB = 2;
/** Lots keep this far from the edge of the port, leaving room for the wall and a way round behind them. */
const YARD_MARGIN = 6;
/** A hangar stands this far inside its lot. */
const HANGAR_INSET = 2;
/** How far in from the quay's edge its yellow line runs, and the radius of the ring painted round the start. */
const QUAY_LINE = 4;
const PAD_RADIUS = 10;
/** Storage tanks: their radius, the gap between two, and their lowest and highest. */
const TANK_RADIUS = 6;
const TANK_GAP = 3;
const TANK_MIN_HEIGHT = 7;
const TANK_MAX_HEIGHT = 11;
/** The office tower's lowest and highest, and the clear ground kept round each thing scattered about it. */
const OFFICE_MIN_HEIGHT = 16;
const OFFICE_MAX_HEIGHT = 28;
const COVER_SPACING = 5;
/** A crane: the distance between its legs along the quay, and how far its boom reaches back over the yard. */
const CRANE_GAUGE = 12;
const CRANE_BACK_REACH = 5;
/** Height of the girders that join a crane's legs half way up, and of the mast its boom hangs from. */
const CRANE_PORTAL = 8;
const CRANE_MAST = 7;
/** The ship: how far along the pier its stern lies, the length of its bow, and how deep it sits. */
const SHIP_ASTERN = 4;
const SHIP_BOW = 12;
const SHIP_DRAUGHT = 3;
/** The lane kept free along the ship's deck, on the side of the pier. */
const SHIP_LANE = 6;

/**
 * The harbour map: a container port. A paved yard laid out in lots with lanes
 * between them, some holding stacks of containers and some a hangar to get
 * under; a quay with cranes along the water; piers on piles reaching out to
 * sea, with a ship moored at one of them; and hills with trees behind.
 *
 * The sea is not blocks: it lies wherever the land is below `world.waterLevel`.
 */
export class HarbourBuilder extends WorldBuilder {
  private readonly hills: (x: number, y: number) => number;
  private readonly coast: (x: number, y: number) => number;
  private readonly bed: (x: number, y: number) => number;
  /** The paved ground: the yard, and the quay along its seaward side. */
  private readonly port: Rect;
  /** The first row of water in front of the quay. */
  private readonly quayZ: number;
  /** Height of the quay. Everything in the port stands on this. */
  private readonly base: number;
  private readonly piers: Rect[] = [];

  constructor(cfg: GeneratorConfig) {
    super(cfg);
    const h = cfg.harbour;
    const { edgeMargin } = cfg.structures;
    const { sizeX, sizeZ } = this.world;
    this.hills = createNoise2D(this.rng(Stream.Hills).next);
    this.coast = createNoise2D(this.rng(Stream.Coast).next);
    this.bed = createNoise2D(this.rng(Stream.SeaBed).next);
    this.base = Math.min(h.quayHeight, this.world.sizeY - 2);
    // In a world too small for the whole port, as much of it as fits.
    this.quayZ = Math.min(sizeZ - edgeMargin, this.centerZ + h.quayOffset);
    this.port = {
      x0: Math.max(edgeMargin, this.centerX - h.yardHalfWidth),
      x1: Math.min(sizeX - 1 - edgeMargin, this.centerX + h.yardHalfWidth - 1),
      z0: Math.max(edgeMargin, this.centerZ - h.yardDepth),
      z1: this.quayZ - 1,
    };
  }

  build(): GeneratedWorld {
    const h = this.cfg.harbour;
    this.world.waterLevel = Math.max(0, this.base - h.waterDrop);
    this.buildTerrain();
    this.reserveSpawn();

    if (this.cfg.world.testScene) this.buildTestScene();
    this.paintYard();
    this.buildPiers();
    this.buildLots();
    this.buildCranes();
    this.buildShip();
    this.buildWall();

    // Trees on the hills only, and not against the wall.
    const { port } = this;
    this.reserved.push({ x0: port.x0 - 2, z0: port.z0 - 2, x1: port.x1 + 2, z1: port.z1 });
    this.plantTrees(this.rng(Stream.Trees), h.trees);

    return this.finish('harbour');
  }

  // --- Terrain -------------------------------------------------------------

  /** Where the sea begins for a given x: at the quay, and further out past its ends, where the land closes round the bay. */
  private coastZ(x: number): number {
    const beyond = Math.max(this.port.x0 - x, x - this.port.x1, 0);
    if (beyond === 0) return this.quayZ;
    const out = smoothstep(0, BAY_RUN, beyond);
    return (
      this.quayZ +
      this.cfg.harbour.bayDepth * out +
      COAST_WANDER * out * this.coast(x / COAST_SCALE, 0)
    );
  }

  private terrainHeight(x: number, z: number): number {
    const h = this.cfg.harbour;
    const { port } = this;
    const pastX = Math.max(port.x0 - x, x - port.x1, 0);
    const pastZ = Math.max(port.z0 - z, z - port.z1, 0);
    if (pastX === 0 && pastZ === 0) return this.base;

    // Hills, easing down to the level of the yard beside it.
    const hx = x / h.hillScale;
    const hz = z / h.hillScale;
    const rolling = (this.hills(hx, hz) + 0.5 * this.hills(hx * 2 + 100, hz * 2 + 100)) / 1.5;
    const fromPort = Math.sqrt(pastX * pastX + pastZ * pastZ);
    const land = lerp(
      this.base,
      h.hillHeight + h.hillAmplitude * rolling,
      smoothstep(0, h.landBlend, fromPort),
    );

    // The shore: straight down in front of the quay, a beach past its ends. The hills
    // come down to a strip of low ground behind the beach before they reach it.
    const offshore = z - this.coastZ(x);
    const lowland = smoothstep(-SHORE_RUN * h.beachWidth, -0.3 * h.beachWidth, offshore);
    const beach = smoothstep(-0.3 * h.beachWidth, 0.7 * h.beachWidth, offshore);
    const sheer = offshore >= 0 ? 1 : 0;
    const sea = lerp(sheer, beach, smoothstep(0, BEACH_RUN, pastX));
    const bed = h.seaBedHeight + BED_ROUGHNESS * this.bed(x / BED_SCALE, z / BED_SCALE);
    const height = lerp(lerp(land, this.base - 0.5, lowland), bed, sea);

    return Math.min(this.world.sizeY - 1, Math.max(2, Math.round(height)));
  }

  private buildTerrain(): void {
    const { world, heights, port } = this;
    const { dirtDepth } = this.cfg.terrain;
    const sandLevel = Math.floor(world.waterLevel) + SAND_ABOVE_WATER;
    for (let z = 0; z < world.sizeZ; z++) {
      for (let x = 0; x < world.sizeX; x++) {
        const height = this.terrainHeight(x, z);
        heights[x + z * world.sizeX] = height;
        world.fillColumn(x, z, 0, 1, Block.Bedrock);

        const fromEdge = Math.min(x - port.x0, port.x1 - x, z - port.z0, port.z1 - z);
        if (fromEdge >= 0 && fromEdge < KERB) {
          // The face of the quay, and the kerb along the top of it.
          world.fillColumn(x, z, 1, height - 2, Block.Stone);
          world.fillColumn(x, z, height - 2, height, Block.Concrete);
          continue;
        }
        const paved = fromEdge >= 0;
        const sandy = !paved && height <= sandLevel;
        const stoneTop = Math.max(1, height - 1 - dirtDepth);
        world.fillColumn(x, z, 1, stoneTop, Block.Stone);
        world.fillColumn(x, z, stoneTop, height - 1, sandy ? Block.Sand : Block.Dirt);
        const top = paved ? Block.Asphalt : sandy ? Block.Sand : Block.Grass;
        world.fillColumn(x, z, height - 1, height, top);
      }
    }
  }

  // --- Helpers -------------------------------------------------------------

  /** Paint one block of the paving yellow. What is not paving is left as it is. */
  private paint(x: number, z: number): void {
    if (this.world.getBlock(x, this.base - 1, z) === Block.Asphalt) {
      this.set(x, this.base - 1, z, Block.Marking);
    }
  }

  private paintRing(rect: Rect): void {
    for (let x = rect.x0; x <= rect.x1; x++) {
      this.paint(x, rect.z0);
      this.paint(x, rect.z1);
    }
    for (let z = rect.z0; z <= rect.z1; z++) {
      this.paint(rect.x0, z);
      this.paint(rect.x1, z);
    }
  }

  private randomColour(rng: Rng): number {
    return CONTAINER_COLOURS[rng.int(0, CONTAINER_COLOURS.length - 1)];
  }

  /**
   * One container: a hollow steel box with its corner at (x0, y0, z0), lying
   * along x or along z. Returns false, and builds nothing, if it would stick
   * out of the top of the world.
   */
  private container(
    x0: number,
    y0: number,
    z0: number,
    alongX: boolean,
    length: number,
    colour: number,
  ): boolean {
    const size = this.cfg.harbour.containerSize;
    const x1 = x0 + (alongX ? length : size) - 1;
    const z1 = z0 + (alongX ? size : length) - 1;
    const y1 = y0 + size - 1;
    if (y1 >= this.world.sizeY - 1) return false;
    this.box(x0, y0, z0, x1, y1, z1, colour);
    this.box(x0 + 1, y0 + 1, z0 + 1, x1 - 1, y1 - 1, z1 - 1, Block.Air);
    return true;
  }

  /**
   * A stack of containers `count` high on one place. Now and then a level is
   * two short containers end to end in place of a long one.
   */
  private stack(
    x0: number,
    y0: number,
    z0: number,
    alongX: boolean,
    count: number,
    rng: Rng,
  ): void {
    const { containerLength: length, containerSize: size } = this.cfg.harbour;
    const half = length >> 1;
    for (let level = 0; level < count; level++) {
      const y = y0 + level * size;
      if (half >= 3 && half * 2 === length && rng.chance(0.25)) {
        this.container(x0, y, z0, alongX, half, this.randomColour(rng));
        const x = alongX ? x0 + half : x0;
        const z = alongX ? z0 : z0 + half;
        this.container(x, y, z, alongX, half, this.randomColour(rng));
      } else {
        this.container(x0, y, z0, alongX, length, this.randomColour(rng));
      }
    }
  }

  /**
   * Fill a footprint with containers standing on `y0`: end to end in rows, the
   * rows side by side in groups with aisles between the groups, each place
   * stacked to its own height or left empty.
   */
  private stackRows(rect: Rect, y0: number, alongX: boolean, maxStack: number, rng: Rng): void {
    const h = this.cfg.harbour;
    const { containerLength: length, containerSize: size } = h;
    const sizeX = rect.x1 - rect.x0 + 1;
    const sizeZ = rect.z1 - rect.z0 + 1;
    const run = alongX ? sizeX : sizeZ;
    const across = alongX ? sizeZ : sizeX;
    // A block's gap between one container's end and the next.
    const perRow = Math.floor((run + 1) / (length + 1));
    const mostRows = Math.floor(across / size);
    if (perRow < 1 || mostRows < 1 || maxStack < 1) return;

    const rowsPerGroup = Math.min(mostRows, rng.int(2, 4));
    const groupWidth = rowsPerGroup * size;
    const groups = Math.max(1, Math.floor((across + h.aisleWidth) / (groupWidth + h.aisleWidth)));
    const runStart = (run - (perRow * (length + 1) - 1)) >> 1;
    const acrossStart = (across - (groups * groupWidth + (groups - 1) * h.aisleWidth)) >> 1;

    for (let group = 0; group < groups; group++) {
      for (let row = 0; row < rowsPerGroup; row++) {
        const offset = acrossStart + group * (groupWidth + h.aisleWidth) + row * size;
        for (let place = 0; place < perRow; place++) {
          const count = rng.chance(h.containerGaps) ? 0 : rng.int(1, maxStack);
          const along = runStart + place * (length + 1);
          const x = rect.x0 + (alongX ? along : offset);
          const z = rect.z0 + (alongX ? offset : along);
          this.stack(x, y0, z, alongX, count, rng);
        }
      }
    }
  }

  // --- The yard ------------------------------------------------------------

  /** Yellow lines: one along the quay, and a ring with an H in it round the start. */
  private paintYard(): void {
    const { port, centerX, centerZ } = this;
    const lineZ = this.quayZ - QUAY_LINE;
    if (lineZ > port.z0) {
      for (let x = port.x0 + KERB + 1; x <= port.x1 - KERB - 1; x++) this.paint(x, lineZ);
    }
    for (let dz = -PAD_RADIUS; dz <= PAD_RADIUS; dz++) {
      for (let dx = -PAD_RADIUS; dx <= PAD_RADIUS; dx++) {
        const distance = Math.round(Math.sqrt(dx * dx + dz * dz));
        const bar = Math.abs(dz) <= 4 && (Math.abs(dx) === 3 || (dz === 0 && Math.abs(dx) < 3));
        if (distance === PAD_RADIUS || bar) this.paint(centerX + dx, centerZ + dz);
      }
    }
  }

  /**
   * The lots of the yard: a grid centred on the middle of the world, as many
   * as fit between the wall round the yard and the open strip along the quay.
   */
  private lots(): { rect: Rect; column: number; row: number }[] {
    const h = this.cfg.harbour;
    const { port } = this;
    const pitchX = h.lotWidth + h.laneWidth;
    const pitchZ = h.lotDepth + h.laneWidth;
    const lowZ = port.z0 + YARD_MARGIN;
    const highZ = this.quayZ - h.apronWidth - 1;
    const lots: { rect: Rect; column: number; row: number }[] = [];
    const reachX = Math.ceil(this.world.sizeX / pitchX);
    const reachZ = Math.ceil(this.world.sizeZ / pitchZ);
    for (let row = -reachZ; row <= reachZ; row++) {
      for (let column = -reachX; column <= reachX; column++) {
        const x0 = this.centerX + column * pitchX - (h.lotWidth >> 1);
        const z0 = this.centerZ + row * pitchZ - (h.lotDepth >> 1);
        const rect: Rect = { x0, z0, x1: x0 + h.lotWidth - 1, z1: z0 + h.lotDepth - 1 };
        if (rect.x0 < port.x0 + YARD_MARGIN || rect.x1 > port.x1 - YARD_MARGIN) continue;
        if (rect.z0 < lowZ || rect.z1 > highZ) continue;
        lots.push({ rect, column, row });
      }
    }
    return lots;
  }

  /**
   * Decide what goes on each lot and build it. The middle lot stays open: the
   * player starts there. Hangars, storage tanks and offices go on lots away
   * from the ends of the yard, where the fight is; containers fill the rest.
   */
  private buildLots(): void {
    const h = this.cfg.harbour;
    const lots = this.lots().filter(({ column, row }) => column !== 0 || row !== 0);
    const widest = lots.reduce((most, lot) => Math.max(most, Math.abs(lot.column)), 0);
    const central = lots.filter((lot) => widest < 2 || Math.abs(lot.column) < widest);

    // Shuffle the central lots, then deal the special uses off the top.
    const rng = this.rng(Stream.Lots);
    for (let i = central.length - 1; i > 0; i--) {
      const j = rng.int(0, i);
      [central[i], central[j]] = [central[j], central[i]];
    }
    const uses = new Map<Rect, 'hangar' | 'tanks' | 'office'>();
    let dealt = 0;
    const deal = (use: 'hangar' | 'tanks' | 'office', count: number): void => {
      for (let i = 0; i < count && dealt < central.length; i++)
        uses.set(central[dealt++].rect, use);
    };
    deal('hangar', h.hangars);
    deal('tanks', h.tankFarms);
    deal('office', h.offices);

    for (const { rect, column, row } of lots) {
      // The ground of the test scene is taken.
      if (this.isReserved(rect, 0)) continue;
      const lotRng = this.rng(Stream.Lot + (row + 16) * 32 + column + 16);
      const use = uses.get(rect);
      if (use === 'hangar') this.buildHangar(rect, lotRng);
      else if (use === 'tanks') this.buildTankFarm(rect, lotRng);
      else if (use === 'office') this.buildOffice(rect, lotRng);
      else this.buildContainerLot(rect, lotRng);
    }
  }

  private buildContainerLot(lot: Rect, rng: Rng): void {
    this.paintRing(lot);
    const inside: Rect = { x0: lot.x0 + 1, z0: lot.z0 + 1, x1: lot.x1 - 1, z1: lot.z1 - 1 };
    this.stackRows(inside, this.base, rng.chance(0.5), this.cfg.harbour.maxStack, rng);
  }

  /**
   * A hangar the length of its lot: steel frames carrying walls and an arched
   * roof of thin sheet, a strip of windows under the eaves, and a doorway a
   * tank drives through in one end or both. A few containers stand inside
   * along the walls.
   */
  private buildHangar(lot: Rect, rng: Rng): void {
    const h = this.cfg.harbour;
    const { base } = this;
    const rect: Rect = {
      x0: lot.x0 + HANGAR_INSET,
      z0: lot.z0 + HANGAR_INSET,
      x1: lot.x1 - HANGAR_INSET,
      z1: lot.z1 - HANGAR_INSET,
    };
    const sizeX = rect.x1 - rect.x0 + 1;
    const sizeZ = rect.z1 - rect.z0 + 1;
    // `u` runs the length of the hangar and `v` across it, whichever way it lies.
    const alongX = sizeX >= sizeZ;
    const length = alongX ? sizeX : sizeZ;
    const span = alongX ? sizeZ : sizeX;
    const eaves = Math.min(base + h.hangarWallHeight, this.world.sizeY - 3 - h.hangarRoofRise);
    if (length < 8 || span < 8 || eaves - base < 3) return;
    const put = (u: number, y: number, v: number, id: number): void => {
      if (alongX) this.set(rect.x0 + u, y, rect.z0 + v, id);
      else this.set(rect.x0 + v, y, rect.z0 + u, id);
    };
    const bay = Math.max(2, h.hangarBaySpacing);
    const framed = (u: number): boolean => u === 0 || u === length - 1 || u % bay === 0;
    const rise = (v: number): number => Math.min(h.hangarRoofRise, Math.min(v, span - 1 - v) >> 1);

    for (let u = 0; u < length; u++) {
      const steel = framed(u);
      // Glass between the frames, clear of them by a block.
      const glazed = !steel && !framed(u - 1) && !framed(u + 1);
      for (let v = 0; v < span; v++) {
        put(u, base - 1, v, Block.Concrete);
        put(u, eaves + rise(v), v, steel ? Block.Metal : Block.Sheet);
      }
      for (const v of [0, span - 1]) {
        for (let y = base; y < eaves; y++) {
          const window = glazed && y >= eaves - 4 && y < eaves - 2;
          put(u, y, v, steel ? Block.Metal : window ? Block.Glass : Block.Sheet);
        }
      }
    }

    // The ends, closed up to the roof, with a doorway in one or both.
    const doorWidth = Math.min(h.hangarDoorWidth, span - 4);
    const doorHeight = Math.min(h.hangarDoorHeight, eaves - base - 1);
    const doorStart = (span - doorWidth) >> 1;
    const doors = rng.int(0, 4);
    [0, length - 1].forEach((u, end) => {
      for (let v = 1; v < span - 1; v++) {
        for (let y = base; y < eaves + rise(v); y++) put(u, y, v, Block.Sheet);
      }
      // Two ends in five have no doorway: such a hangar has one way in.
      if (doors === end) return;
      for (let v = doorStart - 1; v <= doorStart + doorWidth; v++) {
        const post = v < doorStart || v >= doorStart + doorWidth;
        for (let y = base; y < base + doorHeight; y++) put(u, y, v, post ? Block.Metal : Block.Air);
        put(u, base + doorHeight, v, Block.Metal);
      }
    });

    // Containers along both walls, leaving the way between the doors clear.
    const { containerLength, containerSize } = h;
    for (const v of [2, span - 2 - containerSize]) {
      for (let u = 4; u + containerLength <= length - 4; u += containerLength + 2) {
        if (!rng.chance(0.45)) continue;
        const x = alongX ? rect.x0 + u : rect.x0 + v;
        const z = alongX ? rect.z0 + v : rect.z0 + u;
        this.stack(x, base, z, alongX, rng.chance(0.3) ? 2 : 1, rng);
      }
    }
  }

  /** Rows of round storage tanks, white with a band of colour, each with a steel lid. */
  private buildTankFarm(lot: Rect, rng: Rng): void {
    const { base } = this;
    const pitch = TANK_RADIUS * 2 + 1 + TANK_GAP;
    const sizeX = lot.x1 - lot.x0 + 1;
    const sizeZ = lot.z1 - lot.z0 + 1;
    const countX = Math.floor((sizeX + TANK_GAP) / pitch);
    const countZ = Math.floor((sizeZ + TANK_GAP) / pitch);
    const startX = lot.x0 + ((sizeX - (countX * pitch - TANK_GAP)) >> 1) + TANK_RADIUS;
    const startZ = lot.z0 + ((sizeZ - (countZ * pitch - TANK_GAP)) >> 1) + TANK_RADIUS;
    const outer = (TANK_RADIUS + 0.5) ** 2;
    const inner = (TANK_RADIUS - 0.5) ** 2;
    for (let j = 0; j < countZ; j++) {
      for (let i = 0; i < countX; i++) {
        const height = rng.int(TANK_MIN_HEIGHT, TANK_MAX_HEIGHT);
        const band = this.randomColour(rng);
        if (rng.chance(0.12)) continue;
        const middleX = startX + i * pitch;
        const middleZ = startZ + j * pitch;
        const top = base + height - 1;
        this.cylinder(middleX, middleZ, TANK_RADIUS, base, top, Block.ContainerWhite, Block.Metal);
        if (band === Block.ContainerWhite) continue;
        for (let dz = -TANK_RADIUS; dz <= TANK_RADIUS; dz++) {
          for (let dx = -TANK_RADIUS; dx <= TANK_RADIUS; dx++) {
            const distance = dx * dx + dz * dz;
            if (distance <= outer && distance > inner) {
              this.set(middleX + dx, top - 2, middleZ + dz, band);
            }
          }
        }
      }
    }
  }

  /** An office tower in one corner of a lot, and the rest of it open ground with cover scattered about. */
  private buildOffice(lot: Rect, rng: Rng): void {
    const s = this.cfg.structures;
    const h = this.cfg.harbour;
    const { base } = this;
    const size = rng.int(s.towerMinSize, Math.max(s.towerMinSize, s.towerMaxSize));
    const height = Math.min(
      rng.int(OFFICE_MIN_HEIGHT, OFFICE_MAX_HEIGHT),
      this.world.sizeY - 2 - base,
    );
    const x0 = rng.chance(0.5) ? lot.x0 + 2 : lot.x1 - 1 - size;
    const z0 = rng.chance(0.5) ? lot.z0 + 2 : lot.z1 - 1 - size;
    const tower: Rect = { x0, z0, x1: x0 + size - 1, z1: z0 + size - 1 };
    if (height >= s.towerFloorSpacing) this.buildTower(tower, base, height);

    // Single containers and low concrete barriers, with room for a tank between them.
    const taken: Rect[] = [tower];
    for (let i = 0; i < 9; i++) {
      const barrier = rng.chance(0.4);
      const long = barrier ? rng.int(6, 10) : h.containerLength;
      const wide = barrier ? 1 : h.containerSize;
      const alongX = rng.chance(0.5);
      const sizeX = alongX ? long : wide;
      const sizeZ = alongX ? wide : long;
      if (lot.x1 - lot.x0 < sizeX + 2 || lot.z1 - lot.z0 < sizeZ + 2) continue;
      const x = rng.int(lot.x0 + 1, lot.x1 - sizeX);
      const z = rng.int(lot.z0 + 1, lot.z1 - sizeZ);
      const spot: Rect = { x0: x, z0: z, x1: x + sizeX - 1, z1: z + sizeZ - 1 };
      const crowded = taken.some(
        (other) =>
          spot.x0 - COVER_SPACING <= other.x1 &&
          spot.x1 + COVER_SPACING >= other.x0 &&
          spot.z0 - COVER_SPACING <= other.z1 &&
          spot.z1 + COVER_SPACING >= other.z0,
      );
      if (crowded) continue;
      taken.push(spot);
      if (barrier) this.box(spot.x0, base, spot.z0, spot.x1, base + 1, spot.z1, Block.Concrete);
      else this.stack(x, base, z, alongX, rng.chance(0.25) ? 2 : 1, rng);
    }
  }

  /** A concrete wall round the landward sides of the yard, with a gate where each lane meets it. */
  private buildWall(): void {
    const h = this.cfg.harbour;
    const { port, base } = this;
    if (h.wallHeight <= 0) return;
    const top = base + h.wallHeight - 1;
    const pitchX = h.lotWidth + h.laneWidth;
    const pitchZ = h.lotDepth + h.laneWidth;
    const halfGate = h.gateWidth / 2;
    /** Is this far along a wall in a gate? Lanes lie half way between the lots. */
    const gate = (along: number, centre: number, pitch: number): boolean => {
      const fromLane = along - centre - pitch / 2;
      const nearest = fromLane - Math.round(fromLane / pitch) * pitch;
      return Math.abs(nearest) < halfGate;
    };
    const backZ = port.z0 + 1;
    const endZ = this.quayZ - h.apronWidth - 1;
    if (backZ >= endZ) return;
    for (let x = port.x0 + 1; x <= port.x1 - 1; x++) {
      if (!gate(x, this.centerX, pitchX)) this.box(x, base, backZ, x, top, backZ, Block.Concrete);
    }
    for (const x of [port.x0 + 1, port.x1 - 1]) {
      for (let z = backZ; z <= endZ; z++) {
        if (!gate(z, this.centerZ, pitchZ)) this.box(x, base, z, x, top, z, Block.Concrete);
      }
    }
  }

  // --- The waterfront ------------------------------------------------------

  /** Piers: decks level with the quay, reaching out over the water on concrete piles, with containers along one side. */
  private buildPiers(): void {
    const h = this.cfg.harbour;
    const { port, base, world } = this;
    const rng = this.rng(Stream.Piers);
    const spacing = Math.max(2, h.pileSpacing);
    for (let i = 0; i < h.piers; i++) {
      const middle =
        this.centerX + Math.round((i - (h.piers - 1) / 2) * h.pierSpacing) + rng.int(-6, 6);
      const length = h.pierLength - rng.int(0, 10);
      const stacksOnLeft = rng.chance(0.5);
      const x0 = middle - (h.pierWidth >> 1);
      const pier: Rect = {
        x0,
        z0: this.quayZ,
        x1: x0 + h.pierWidth - 1,
        z1: this.quayZ + length - 1,
      };
      if (pier.x0 < port.x0 + KERB || pier.x1 > port.x1 - KERB) continue;
      if (length < 4 || pier.z1 >= world.sizeZ - this.cfg.structures.edgeMargin) continue;

      for (let z = pier.z0; z <= pier.z1; z++) {
        for (let x = pier.x0; x <= pier.x1; x++) {
          const edge = x === pier.x0 || x === pier.x1 || z === pier.z1;
          const piled = (x - pier.x0 - 1) % spacing < 2 && (z - pier.z0 - 1) % spacing < 2;
          if (piled && !edge) {
            for (let y = this.heightAt(x, z); y < base - 2; y++) this.set(x, y, z, Block.Concrete);
          }
          this.set(x, base - 2, z, Block.Concrete);
          this.set(x, base - 1, z, edge ? Block.Concrete : Block.Asphalt);
          this.heights[x + z * world.sizeX] = base;
        }
      }
      this.piers.push(pier);

      // Two rows of containers down one side, leaving the other clear to drive along.
      const rows = h.containerSize * 2;
      const stacks: Rect = {
        x0: stacksOnLeft ? pier.x1 - 1 - rows : pier.x0 + 2,
        z0: pier.z0 + 6,
        x1: stacksOnLeft ? pier.x1 - 2 : pier.x0 + 1 + rows,
        z1: pier.z1 - 6,
      };
      if (stacks.x1 - stacks.x0 + 1 < h.pierWidth - 8) {
        this.stackRows(stacks, base, false, Math.min(2, h.maxStack), rng);
      }
    }
  }

  /**
   * Gantry cranes on the quay, between the piers: four legs a tank drives
   * between, a boom out over the water hung from a mast, a machinery house at
   * the back, a cab under the boom and a container hanging from two cables.
   */
  private buildCranes(): void {
    const h = this.cfg.harbour;
    const { port, base, quayZ } = this;
    if (h.cranes <= 0 || quayZ - h.apronWidth <= port.z0) return;
    const rng = this.rng(Stream.Cranes);
    const half = CRANE_GAUGE >> 1;

    // Half way between each pier and the next, and the same distance beyond the outer two.
    const middles = this.piers.map((pier) => (pier.x0 + pier.x1) >> 1).sort((a, b) => a - b);
    const places: number[] = [];
    if (middles.length === 0) {
      places.push(this.centerX - 40, this.centerX + 40);
    } else {
      const step = h.pierSpacing >> 1;
      places.push(middles[0] - step);
      for (let i = 1; i < middles.length; i++) places.push((middles[i - 1] + middles[i]) >> 1);
      places.push(middles[middles.length - 1] + step);
    }
    for (let i = places.length - 1; i > 0; i--) {
      const j = rng.int(0, i);
      [places[i], places[j]] = [places[j], places[i]];
    }

    const top = Math.min(base + h.craneHeight, this.world.sizeY - CRANE_MAST - 4);
    const backZ = quayZ - h.apronWidth + 2;
    const frontZ = quayZ - KERB - 2;
    if (top - base < CRANE_PORTAL + 3 || frontZ - backZ < 6) return;
    let built = 0;
    for (const middle of places) {
      if (built >= h.cranes) break;
      if (middle - half - 4 < port.x0 || middle + half + 4 > port.x1) continue;
      built++;
      const x0 = middle - half;
      const x1 = middle + half;
      const tipZ = Math.min(quayZ + h.craneBoom, this.world.sizeZ - 2);
      const overWater = rng.chance(0.5);
      const hangs = base + rng.int(9, 12);
      const colour = this.randomColour(rng);

      // Legs, and girders joining them half way up and at the top.
      for (const x of [x0, x1 - 1]) {
        for (const z of [backZ, frontZ]) this.box(x, base, z, x + 1, top, z + 1, Block.Metal);
      }
      for (const y of [base + CRANE_PORTAL, top]) {
        for (const x of [x0, x1 - 1]) this.box(x, y, backZ, x + 1, y, frontZ + 1, Block.Metal);
        for (const z of [backZ, frontZ]) this.box(x0, y, z, x1, y, z + 1, Block.Metal);
      }

      // The boom, with a rail along each side.
      const boomBack = backZ - CRANE_BACK_REACH;
      this.box(middle - 1, top + 1, boomBack, middle + 1, top + 1, tipZ, Block.Metal);
      for (const x of [middle - 1, middle + 1]) {
        this.box(x, top + 2, boomBack, x, top + 2, tipZ, Block.Metal);
      }
      // A mast over the seaward legs, and stays from its top down to both ends of the boom.
      const mastTop = top + 2 + CRANE_MAST;
      for (const x of [middle - 1, middle + 1]) {
        this.box(x, top + 3, frontZ, x, mastTop, frontZ, Block.Metal);
      }
      this.box(middle - 1, mastTop, frontZ, middle + 1, mastTop, frontZ, Block.Metal);
      for (const end of [tipZ - 1, boomBack + 1]) {
        const steps = Math.abs(end - frontZ);
        for (let i = 1; i <= steps; i++) {
          const z = frontZ + Math.sign(end - frontZ) * i;
          const y = mastTop - Math.floor((i * (CRANE_MAST - 1)) / steps);
          this.set(middle, y, z, Block.Metal);
        }
      }

      // The machinery house at the back, and the driver's cab under the boom.
      this.box(middle - 3, top + 2, boomBack, middle + 3, top + 5, backZ + 2, Block.Sheet);
      this.box(middle - 3, top + 6, boomBack, middle + 3, top + 6, backZ + 2, Block.Metal);
      const cabZ = Math.min(quayZ + 2, tipZ - 4);
      this.box(middle - 1, top - 2, cabZ, middle + 1, top, cabZ + 2, Block.ContainerWhite);
      this.box(middle - 1, top - 1, cabZ + 2, middle + 1, top - 1, cabZ + 2, Block.Glass);

      // A container on its way: over the quay between the legs, or out over the water.
      const { containerLength, containerSize } = h;
      const loadZ = overWater
        ? Math.min(cabZ + 5, tipZ - containerLength)
        : backZ + 2 + ((frontZ - backZ - 2 - containerLength) >> 1);
      if (loadZ > boomBack && hangs + containerSize < top - 3) {
        this.container(middle - (containerSize >> 1), hangs, loadZ, false, containerLength, colour);
        for (const z of [loadZ + 1, loadZ + containerLength - 2]) {
          this.box(middle, hangs + containerSize, z, middle, top, z, Block.Metal);
        }
      }
    }
  }

  /**
   * A freighter moored alongside one of the piers, its deck level with it so
   * a tank can drive aboard: a hollow hull, a bridge and funnel at the stern,
   * and containers down the far side of the deck.
   */
  private buildShip(): void {
    const h = this.cfg.harbour;
    const { base, world } = this;
    if (!h.ship || this.piers.length === 0) return;
    const rng = this.rng(Stream.Ship);
    const pier = this.piers[rng.int(0, this.piers.length - 1)];
    const onRight = rng.chance(0.5);
    const beam = h.shipBeam;
    const length = Math.min(h.shipLength, world.sizeZ - this.cfg.structures.edgeMargin - pier.z0);
    const x0 = onRight ? pier.x1 + 1 : pier.x0 - beam;
    const x1 = x0 + beam - 1;
    const z0 = pier.z0 + SHIP_ASTERN;
    if (length < SHIP_BOW * 2 || beam < 8 || x0 < this.port.x0 || x1 > this.port.x1) return;
    // Not where another pier is.
    if (this.piers.some((other) => other !== pier && x0 <= other.x1 + 2 && x1 >= other.x0 - 2)) {
      return;
    }
    /** The side against the pier, where there is no rail in the way. */
    const quaySide = onRight ? x0 : x1;
    const deck = base - 1;
    const keel = Math.floor(world.waterLevel) - SHIP_DRAUGHT;

    /** How far the hull is drawn in from full width at a place along its length: rounded at the stern, pointed at the bow. */
    const inset = (along: number): number => {
      if (along < 2) return 2 - along;
      const intoBow = along - (length - SHIP_BOW);
      if (intoBow < 0) return 0;
      return Math.min((beam >> 1) - 1, Math.floor(((intoBow + 1) * ((beam >> 1) - 1)) / SHIP_BOW));
    };
    const inside = (along: number, x: number): boolean =>
      along >= 0 && along < length && x >= x0 + inset(along) && x <= x1 - inset(along);

    for (let along = 0; along < length; along++) {
      const z = z0 + along;
      for (let x = x0; x <= x1; x++) {
        if (!inside(along, x)) continue;
        const side =
          !inside(along - 1, x) ||
          !inside(along + 1, x) ||
          !inside(along, x - 1) ||
          !inside(along, x + 1);
        this.set(x, keel, z, Block.Hull);
        if (side) {
          this.box(x, keel + 1, z, x, deck, z, Block.Hull);
          // A rail round the deck, but for the straight of the side that lies against the pier.
          const boarding = x === quaySide && inset(along) === 0 && along >= 2;
          if (!boarding) this.box(x, deck + 1, z, x, deck + 2, z, Block.Hull);
        } else {
          this.set(x, deck, z, Block.Wood);
        }
        this.heights[x + z * world.sizeX] = base;
      }
    }

    // The bridge: three decks with a band of windows each, and a funnel on top.
    const house: Rect = { x0: x0 + 2, z0: z0 + 3, x1: x1 - 2, z1: z0 + 12 };
    const roof = deck + 10;
    for (let y = deck + 1; y < roof; y++) {
      this.ring(house, y, Block.ContainerWhite);
      if ((y - deck) % 3 === 2) this.windowRow(house, y);
      if ((y - deck) % 3 === 0) {
        this.box(house.x0, y, house.z0, house.x1, y, house.z1, Block.ContainerWhite);
      }
    }
    this.box(house.x0, roof, house.z0, house.x1, roof, house.z1, Block.ContainerWhite);
    const funnelX = (x0 + x1) >> 1;
    this.box(
      funnelX - 1,
      roof + 1,
      house.z0 + 2,
      funnelX + 1,
      roof + 5,
      house.z0 + 4,
      Block.ContainerRed,
    );
    this.box(funnelX - 1, roof + 5, house.z0 + 2, funnelX + 1, roof + 5, house.z0 + 4, Block.Hull);

    // Containers along the far side of the deck, and a mast at the bow.
    const rows =
      Math.max(0, Math.floor((beam - 2 - SHIP_LANE) / h.containerSize)) * h.containerSize;
    const cargo: Rect = {
      x0: onRight ? x1 - rows : x0 + 1,
      z0: house.z1 + 4,
      x1: onRight ? x1 - 1 : x0 + rows,
      z1: z0 + length - SHIP_BOW - 2,
    };
    if (rows > 0) this.stackRows(cargo, base, false, Math.min(2, h.maxStack), rng);
    const mastZ = z0 + length - 4;
    this.box(funnelX, base, mastZ, funnelX, base + 6, mastZ, Block.Metal);
  }
}
