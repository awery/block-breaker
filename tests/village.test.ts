import { describe, expect, it } from 'vitest';
import { config } from '../src/config';
import { findRespawnSpot } from '../src/tank/controller';
import { Block, blocks, BLOCK_COUNT } from '../src/world/blocks';
import { generateWorld, type GeneratorConfig } from '../src/world/generator';
import type { World } from '../src/world/world';

const v = config.village;
const ground = config.terrain.villageHeight;

function village(
  seed: number,
  over: Partial<GeneratorConfig['village']> = {},
  structures: Partial<GeneratorConfig['structures']> = {},
): GeneratorConfig {
  return {
    ...config,
    world: { ...config.world, map: 'village', seed },
    village: { ...v, ...over },
    structures: { ...config.structures, ...structures },
  };
}

function countBlocks(world: World): number[] {
  const counts = new Array<number>(BLOCK_COUNT).fill(0);
  for (const chunk of world.chunks) {
    for (let i = 0; i < chunk.data.length; i++) counts[chunk.data[i]]++;
  }
  return counts;
}

/** Whether a tank has room over the ground of a column: nothing in its way for the height of a doorway. */
function clearOver(world: World, x: number, y: number, z: number): boolean {
  for (let up = 0; up < v.gateHeight; up++) {
    if (blocks[world.getBlock(x, y + up, z)].obstructs) return false;
  }
  return true;
}

/** The footprint of a tank with a little to spare, as blocks either side of its middle. */
const REACH = 2;
/** How far from the middle of the map to look. */
const AROUND = 130;

interface Shelter {
  /** Places a whole tank fits under the roof. */
  room: number;
  /** How many of those are next to a place that is not under it: the ways in and out. */
  ways: number;
  /** Whether the floor is bare earth, as in a barn. */
  earth: boolean;
}

/**
 * Every place where a whole tank can stand under a roof, and can get to from the
 * square over level ground without breaking anything.
 */
function shelters(world: World, spawn: { x: number; z: number }): Shelter[] {
  const size = AROUND * 2 + 1;
  const x0 = spawn.x - AROUND;
  const z0 = spawn.z - AROUND;
  // For each column: whether a tank has room there, and whether there is a roof over it.
  const free = new Uint8Array(size * size);
  const roofed = new Uint8Array(size * size);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = x0 + i;
      const z = z0 + j;
      if (!blocks[world.getBlock(x, ground - 1, z)].ground) continue;
      if (!clearOver(world, x, ground, z)) continue;
      free[i + j * size] = 1;
      for (let y = ground + v.gateHeight; y < world.sizeY; y++) {
        const block = world.getBlock(x, y, z);
        if (block !== Block.Air && block !== Block.Leaves) roofed[i + j * size] = 1;
      }
    }
  }
  const all = (cells: Uint8Array, i: number, j: number): boolean => {
    for (let dj = -REACH; dj <= REACH; dj++) {
      for (let di = -REACH; di <= REACH; di++) {
        if (cells[i + di + (j + dj) * size] === 0) return false;
      }
    }
    return true;
  };
  // 1 where the tank fits, 2 where it fits and is wholly under a roof.
  const fits = new Uint8Array(size * size);
  for (let j = REACH; j < size - REACH; j++) {
    for (let i = REACH; i < size - REACH; i++) {
      if (all(free, i, j)) fits[i + j * size] = all(roofed, i, j) ? 2 : 1;
    }
  }
  const near = [1, -1, size, -size];
  const reached = new Uint8Array(size * size);
  const queue = [AROUND + AROUND * size];
  reached[queue[0]] = 1;
  while (queue.length > 0) {
    const at = queue.pop()!;
    for (const step of near) {
      const next = at + step;
      if (fits[next] === 0 || reached[next] !== 0) continue;
      reached[next] = 1;
      queue.push(next);
    }
  }

  const found: Shelter[] = [];
  for (let start = 0; start < fits.length; start++) {
    if (fits[start] !== 2 || reached[start] !== 1) continue;
    const i = start % size;
    const j = (start - i) / size;
    const floor = world.getBlock(x0 + i, ground - 1, z0 + j);
    const shelter: Shelter = { room: 0, ways: 0, earth: floor === Block.Dirt };
    const inside = [start];
    reached[start] = 2;
    while (inside.length > 0) {
      const at = inside.pop()!;
      shelter.room++;
      if (near.some((step) => fits[at + step] === 1)) shelter.ways++;
      for (const step of near) {
        const next = at + step;
        if (fits[next] !== 2 || reached[next] !== 1) continue;
        reached[next] = 2;
        inside.push(next);
      }
    }
    found.push(shelter);
  }
  return found;
}

/** Columns where leaves stand on the ground itself, as a hedge does and the crown of a tree does not. */
function hedgerow(world: World): number {
  let count = 0;
  for (let z = 0; z < world.sizeZ; z++) {
    for (let x = 0; x < world.sizeX; x++) {
      let y = world.surfaceHeight(x, z);
      while (y > 1 && world.getBlock(x, y - 1, z) === Block.Leaves) y--;
      if (y < world.surfaceHeight(x, z) && blocks[world.getBlock(x, y - 1, z)].ground) count++;
    }
  }
  return count;
}

/** Trunks of trees at least `height` blocks tall: columns of wood standing on grass with leaves over them. */
function trunks(world: World, height: number): number {
  let count = 0;
  for (let z = 1; z < world.sizeZ - 1; z++) {
    for (let x = 1; x < world.sizeX - 1; x++) {
      let y = world.surfaceHeight(x, z);
      if (world.getBlock(x, y - 1, z) !== Block.Leaves) continue;
      while (y > 1 && world.getBlock(x, y - 1, z) === Block.Leaves) y--;
      let wood = 0;
      while (y > 1 && world.getBlock(x, y - 1, z) === Block.Wood) {
        wood++;
        y--;
      }
      if (wood >= height && world.getBlock(x, y - 1, z) === Block.Grass) count++;
    }
  }
  return count;
}

const first = generateWorld(village(1234));

// Each of these builds a whole world or three, which takes a second or two apiece on a slow machine.
describe('the village', { timeout: 30_000 }, () => {
  it('has a dozen places a tank can drive into and stand under a roof', () => {
    // Barns, the barns of the farms, workshops, the church, the market hall and the archway of the inn.
    const found = shelters(first.world, first.spawn).filter((shelter) => shelter.room >= 6);
    expect(found.length).toBeGreaterThanOrEqual(12);
    for (const shelter of found) expect(shelter.ways).toBeGreaterThan(0);
    // A doorway leaves a tank room to spare.
    expect(v.gateWidth).toBeGreaterThanOrEqual(config.tank.width + 2);
    expect(v.gateHeight).toBeGreaterThan(config.tank.height + 1);
  });

  it('has only the church and the market hall of those when it is asked for nothing more', () => {
    const plain = generateWorld(
      village(1234, { barns: 0, workshops: 0, inns: 0, farms: 0 }, { waterTowerLegHeight: 4 }),
    );
    const found = shelters(plain.world, plain.spawn).filter((shelter) => shelter.room >= 6);
    expect(found).toHaveLength(2);
    expect(countBlocks(plain.world)[Block.Plaster]).toBeGreaterThan(500);
  });

  it('builds a barn with a doorway in one end, or in both', () => {
    const only = { workshops: 0, inns: 0, farms: 0, fields: 0 };
    const none = { houses: 0, towers: 0, trees: 0 };
    const ways = [0, 1].map((barnThrough) => {
      const built = generateWorld(village(7, { ...only, barns: 1, barnThrough }, none));
      const barns = shelters(built.world, built.spawn).filter((shelter) => shelter.earth);
      expect(barns).toHaveLength(1);
      // Hay along the walls leaves the way between the doors, and that is most of its length.
      expect(barns[0].room).toBeGreaterThanOrEqual(v.barnMinLength - 2 * REACH - 2);
      return barns[0].ways;
    });
    // Across a doorway there are this many places for the middle of a tank.
    const across = v.gateWidth - 2 * REACH;
    expect(ways).toEqual([across, across * 2]);
  });

  it('has walls of stone round its yards, and hedges round its fields and gardens', () => {
    const without = { farms: 0, inns: 0, workshops: 0, fields: 0, gardens: 0, bushes: 0 };
    const bare = generateWorld(village(1234, without, { wallLength: 0 })).world;
    const hedged = generateWorld(village(1234, { ...without, fields: v.fields })).world;
    const counts = countBlocks(first.world);
    // A yard wall is four high and well over a hundred long.
    expect(counts[Block.Masonry] - countBlocks(bare)[Block.Masonry]).toBeGreaterThan(v.farms * 400);
    // On a steep hillside the crown of a tree touches the slope above it here and there.
    const stray = hedgerow(bare);
    expect(stray).toBeLessThan(40);
    expect(hedgerow(hedged) - stray).toBeGreaterThan(v.fields * 100);
    expect(counts[Block.Hay]).toBeGreaterThan(countBlocks(bare)[Block.Hay]);
    // A hedge hides a tank without stopping it; a yard wall stops it.
    expect(blocks[Block.Leaves].obstructs).toBe(false);
    expect(blocks[Block.Masonry].hardness).toBeGreaterThan(config.ram.power);
    for (const soft of [
      Block.Plaster,
      Block.Tile,
      Block.Slate,
      Block.Hay,
      Block.Wood,
      Block.Brick,
    ]) {
      expect(blocks[soft].hardness, blocks[soft].name).toBeLessThanOrEqual(config.ram.power);
    }
  });

  it('has big trees among the usual ones, and none when it is told so', () => {
    const tall = v.bigTreeMinTrunk;
    expect(tall).toBeGreaterThan(config.structures.treeMaxTrunk);
    expect(trunks(first.world, tall)).toBeGreaterThan(20);
    const small = generateWorld(village(1234, { bigTrees: 0 }));
    expect(trunks(small.world, tall)).toBe(0);
    expect(trunks(small.world, config.structures.treeMinTrunk)).toBeGreaterThan(100);
  });

  it('puts a tank back on open ground and never on a roof', () => {
    const { world, spawn } = first;
    for (const [dx, dz] of [
      [0, 0],
      [30, 0],
      [-30, 25],
      [50, -50],
      [-60, 10],
      [10, 70],
    ]) {
      const spot = findRespawnSpot(world, spawn.x + dx, spawn.z + dz);
      expect(spot, `from ${dx},${dz}`).not.toBeNull();
      const x = Math.floor(spot!.x);
      const z = Math.floor(spot!.z);
      // Leaves may hang over it; nothing else.
      let surface = world.surfaceHeight(x, z);
      while (world.getBlock(x, surface - 1, z) === Block.Leaves) surface--;
      while (world.getBlock(x, surface - 1, z) === Block.Air) surface--;
      expect(blocks[world.getBlock(x, surface - 1, z)].ground, `from ${dx},${dz}`).toBe(true);
      expect(Math.abs(surface - ground)).toBeLessThanOrEqual(2);
    }
  });

  it('copes with a world too small for it, and with being asked for nothing at all', () => {
    for (const [chunksX, chunksZ] of [
      [4, 4],
      [2, 6],
      [8, 3],
    ]) {
      const cfg = village(7);
      const small = generateWorld({ ...cfg, world: { ...cfg.world, chunksX, chunksZ } });
      expect(small.world.sizeX).toBe(chunksX * 32);
      expect(small.world.getBlock(small.spawn.x, small.spawn.y, small.spawn.z)).toBe(Block.Air);
      expect(countBlocks(small.world)[Block.Cobble]).toBeGreaterThan(0);
    }
    const nothing = generateWorld(
      village(
        7,
        { barns: 0, workshops: 0, inns: 0, farms: 0, fields: 0, bigTrees: 0, bushes: 0 },
        { houses: 0, towers: 0, pyramids: 0, trees: 0, wallLength: 0 },
      ),
    );
    const counts = countBlocks(nothing.world);
    expect(counts[Block.Gravel]).toBeGreaterThan(8000);
    expect(counts[Block.Brick]).toBe(0);
    expect(counts[Block.Hay]).toBe(0);
  });
});
