import type { Config, MapName } from '../config';
import { Block } from './blocks';
import { Rng, mixSeed } from './random';
import { World } from './world';

export type GeneratorConfig = Pick<
  Config,
  'world' | 'terrain' | 'structures' | 'village' | 'harbour'
>;

export interface GeneratedWorld {
  world: World;
  /** Which map this is. */
  map: MapName;
  /** Ground level at the middle of the map: where the player starts. */
  spawn: { x: number; y: number; z: number };
}

/** A footprint on the ground. All four bounds are inclusive block coordinates. */
export interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/** Surfaces that stay what they are when the ground under them is levelled. */
const KEPT_SURFACES: ReadonlySet<number> = new Set([
  Block.Sand,
  Block.Asphalt,
  Block.Marking,
  Block.Gravel,
  Block.Cobble,
]);

/** How a tree differs from the usual: see `tree`. */
export interface TreeShape {
  /** Height of the crown as a share of its width: below 1 it is flatter than a ball. */
  squash?: number;
  /** A trunk two blocks by two. */
  thick?: boolean;
  /** Chance that a block on the outside of the crown is left out. */
  gaps?: number;
}

/** Hermite blend from 0 at `edge0` to 1 at `edge1`. */
export function smoothstep(edge0: number, edge1: number, value: number): number {
  if (edge1 <= edge0) return value < edge0 ? 0 : 1;
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Positions along a wall of `length` blocks that should be glass: evenly spaced
 * windows `width` wide with one block between them, centred, clear of the corners.
 */
export function windowSlots(length: number, width: number): number[] {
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
 * What every map is built with: the block grid, the height of the ground in
 * each column, the footprints already taken, and the tools for putting
 * structures on the land. A map is a subclass that shapes the terrain and
 * decides what stands where.
 *
 * Only seeded randomness and exactly rounded arithmetic are used (no sin, cos
 * or pow), so the same config builds the same blocks in every browser.
 */
export abstract class WorldBuilder {
  protected readonly world: World;
  /** Height of the ground in each column: the y of the first air block above it. */
  protected readonly heights: Int16Array;
  /** Footprints already taken; nothing else is placed on them. */
  protected readonly reserved: Rect[] = [];
  protected readonly centerX: number;
  protected readonly centerZ: number;

  constructor(protected readonly cfg: GeneratorConfig) {
    const { chunksX, chunksY, chunksZ } = cfg.world;
    this.world = new World(chunksX, chunksY, chunksZ);
    this.heights = new Int16Array(this.world.sizeX * this.world.sizeZ);
    this.centerX = this.world.sizeX >> 1;
    this.centerZ = this.world.sizeZ >> 1;
  }

  abstract build(): GeneratedWorld;

  /** What `build` returns once everything is in place: the player starts in the middle. */
  protected finish(map: MapName): GeneratedWorld {
    this.world.markAllDirty();
    return {
      world: this.world,
      map,
      spawn: {
        x: this.centerX,
        y: this.heightAt(this.centerX, this.centerZ),
        z: this.centerZ,
      },
    };
  }

  /**
   * Each stage draws from its own random stream, so changing how many houses there
   * are (say) does not reshuffle the trees.
   */
  protected rng(stream: number): Rng {
    return new Rng(mixSeed(this.cfg.world.seed, stream));
  }

  /** Keep the middle of the map empty: the player starts there. */
  protected reserveSpawn(): void {
    const clear = this.cfg.structures.spawnClearRadius;
    this.reserved.push({
      x0: this.centerX - clear,
      z0: this.centerZ - clear,
      x1: this.centerX + clear,
      z1: this.centerZ + clear,
    });
  }

  // --- Helpers -------------------------------------------------------------

  protected heightAt(x: number, z: number): number {
    if (x < 0 || x >= this.world.sizeX || z < 0 || z >= this.world.sizeZ) return 0;
    return this.heights[x + z * this.world.sizeX];
  }

  protected set(x: number, y: number, z: number, id: number): void {
    this.world.setBlock(x, y, z, id);
  }

  /** Fill a box; all bounds inclusive. */
  protected box(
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
  protected ring(rect: Rect, y: number, id: number): void {
    for (let x = rect.x0; x <= rect.x1; x++) {
      this.set(x, y, rect.z0, id);
      this.set(x, y, rect.z1, id);
    }
    for (let z = rect.z0; z <= rect.z1; z++) {
      this.set(rect.x0, y, z, id);
      this.set(rect.x1, y, z, id);
    }
  }

  protected isReserved(rect: Rect, margin: number): boolean {
    return this.reserved.some(
      (other) =>
        rect.x0 - margin <= other.x1 &&
        rect.x1 + margin >= other.x0 &&
        rect.z0 - margin <= other.z1 &&
        rect.z1 + margin >= other.z0,
    );
  }

  /** Lowest, highest and average ground height under a footprint. */
  protected relief(rect: Rect): { min: number; max: number; mean: number } {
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
  protected findSite(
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

  /**
   * Raise or lower one column of ground to `level`. The surface stays what it
   * was where it is sand or paving, and is grass anywhere else.
   */
  protected setGround(x: number, z: number, level: number): void {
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
    this.set(x, level - 1, z, KEPT_SURFACES.has(surface) ? surface : Block.Grass);
    this.heights[x + z * this.world.sizeX] = level;
  }

  /** Level the ground under a footprint to its average height and return that height. */
  protected flatten(rect: Rect): number {
    const level = Math.round(this.relief(rect).mean);
    for (let z = rect.z0; z <= rect.z1; z++) {
      for (let x = rect.x0; x <= rect.x1; x++) this.setGround(x, z, level);
    }
    return level;
  }

  /** Glass in all four walls of a rectangular building, for one row of blocks. */
  protected windowRow(rect: Rect, y: number): void {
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
  protected carveDoor(rect: Rect, base: number): void {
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

  // --- Structures every map can use ------------------------------------------

  /** A hollow concrete tower with a floor slab per storey, window bands and a parapet. */
  protected buildTower(rect: Rect, base: number, height: number): void {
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
  protected buildTestScene(): void {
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

  /** Scatter `count` trees over the grass, clear of everything that has been built. */
  protected plantTrees(rng: Rng, count: number): void {
    const s = this.cfg.structures;
    const reach = Math.ceil(s.treeLeafRadius);
    const lowX = s.edgeMargin;
    const highX = this.world.sizeX - 1 - s.edgeMargin;
    const lowZ = s.edgeMargin;
    const highZ = this.world.sizeZ - 1 - s.edgeMargin;
    if (lowX > highX || lowZ > highZ) return;

    for (let i = 0; i < count; i++) {
      const x = rng.int(lowX, highX);
      const z = rng.int(lowZ, highZ);
      const trunk = rng.int(s.treeMinTrunk, Math.max(s.treeMinTrunk, s.treeMaxTrunk));
      if (this.isReserved({ x0: x, z0: z, x1: x, z1: z }, reach + 1)) continue;
      this.tree(x, z, trunk, s.treeLeafRadius, rng);
    }
  }

  /**
   * One tree, if it stands on grass and fits under the top of the world: a trunk
   * `trunk` blocks high with a rough ball of leaves `radius` across round its top.
   * Returns whether it was planted.
   */
  protected tree(
    x: number,
    z: number,
    trunk: number,
    radius: number,
    rng: Rng,
    shape: TreeShape = {},
  ): boolean {
    const { squash = 1, thick = false, gaps = this.cfg.structures.treeLeafGaps } = shape;
    const reach = Math.ceil(radius);
    const ground = this.heightAt(x, z);
    if (this.world.getBlock(x, ground - 1, z) !== Block.Grass) return false;
    if (ground + trunk + reach >= this.world.sizeY) return false;

    // Some of the outer blocks of the crown are missing, so that no two trees are alike.
    const crownY = ground + trunk;
    const radiusSquared = radius * radius;
    const coreSquared = (radius - 1) * (radius - 1);
    const tall = 1 / (squash * squash);
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dz = -reach; dz <= reach; dz++) {
        for (let dx = -reach; dx <= reach; dx++) {
          const distance = dx * dx + dy * dy * tall + dz * dz;
          if (distance > radiusSquared) continue;
          if (distance > coreSquared && rng.chance(gaps)) continue;
          if (this.world.getBlock(x + dx, crownY + dy, z + dz) !== Block.Air) continue;
          this.set(x + dx, crownY + dy, z + dz, Block.Leaves);
        }
      }
    }
    const wide = thick ? 1 : 0;
    for (let dz = 0; dz <= wide; dz++) {
      for (let dx = 0; dx <= wide; dx++) {
        for (let y = this.heightAt(x + dx, z + dz); y < crownY; y++) {
          this.set(x + dx, y, z + dz, Block.Wood);
        }
      }
    }
    return true;
  }

  /**
   * A hollow, upright cylinder: `wall` round the outside from `y0` to `y1`, with a
   * lid of `lid` closing the top.
   */
  protected cylinder(
    middleX: number,
    middleZ: number,
    radius: number,
    y0: number,
    y1: number,
    wall: number,
    lid: number,
  ): void {
    const outer = (radius + 0.5) ** 2;
    const inner = (radius - 0.5) ** 2;
    for (let y = y0; y <= y1; y++) {
      for (let dz = -radius; dz <= radius; dz++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const distance = dx * dx + dz * dz;
          if (distance > outer) continue;
          if (y === y1) this.set(middleX + dx, y, middleZ + dz, lid);
          else if (distance > inner) this.set(middleX + dx, y, middleZ + dz, wall);
        }
      }
    }
  }
}
