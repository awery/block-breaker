import { describe, expect, it } from 'vitest';
import { config } from '../src/config';
import { Block, BLOCK_COUNT } from '../src/world/blocks';
import { generateWorld, type GeneratorConfig } from '../src/world/generator';
import { Rng, mixSeed, seedFromText } from '../src/world/random';
import type { World } from '../src/world/world';

function withSeed(seed: number): GeneratorConfig {
  return { ...config, world: { ...config.world, seed } };
}

/** FNV-1a over every block in the world. */
function fingerprint(world: World): number {
  let hash = 0x811c9dc5;
  for (const chunk of world.chunks) {
    const { data } = chunk;
    for (let i = 0; i < data.length; i++) hash = Math.imul(hash ^ data[i], 0x01000193);
  }
  return hash >>> 0;
}

/** The height of the first block of air over the highest block in a column. */
function top(world: World, x: number, z: number): number {
  let y = world.sizeY;
  while (y > 0 && world.getBlock(x, y - 1, z) === Block.Air) y--;
  return y;
}

function countBlocks(world: World): number[] {
  const counts = new Array<number>(BLOCK_COUNT).fill(0);
  for (const chunk of world.chunks) {
    for (let i = 0; i < chunk.data.length; i++) counts[chunk.data[i]]++;
  }
  return counts;
}

// Generating the full-size world takes a moment, so share the results between tests.
const first = generateWorld(withSeed(1234));
const again = generateWorld(withSeed(1234));
const other = generateWorld(withSeed(1235));

describe('generateWorld', () => {
  it('builds the same world from the same seed', () => {
    expect(fingerprint(again.world)).toBe(fingerprint(first.world));
    expect(again.spawn).toEqual(first.spawn);
    for (let i = 0; i < first.world.chunks.length; i++) {
      expect(again.world.chunks[i].data, `chunk ${i}`).toEqual(first.world.chunks[i].data);
    }
  });

  it('builds a different world from a different seed', () => {
    expect(fingerprint(other.world)).not.toBe(fingerprint(first.world));
  });

  it('has the size the config asks for', () => {
    const { world } = first;
    expect([world.sizeX, world.sizeY, world.sizeZ]).toEqual([512, 64, 512]);
  });

  it('lays bedrock under everything and nowhere else', () => {
    const { world } = first;
    let missing = 0;
    for (let z = 0; z < world.sizeZ; z++) {
      for (let x = 0; x < world.sizeX; x++) {
        if (world.getBlock(x, 0, z) !== Block.Bedrock) missing++;
      }
    }
    expect(missing).toBe(0);
    expect(countBlocks(world)[Block.Bedrock]).toBe(world.sizeX * world.sizeZ);
  });

  it('contains every kind of structure material', () => {
    const counts = countBlocks(first.world);
    for (const id of [
      Block.Grass,
      Block.Dirt,
      Block.Stone,
      Block.Sand,
      Block.Brick,
      Block.Concrete,
      Block.Wood,
      Block.Leaves,
      Block.Glass,
      Block.Metal,
      Block.Gravel,
      Block.Cobble,
      Block.Masonry,
      Block.Plaster,
      Block.Tile,
      Block.Slate,
      Block.Hay,
    ]) {
      expect(counts[id], `block ${id}`).toBeGreaterThan(50);
    }
  });

  it('spawns the player on the open square in the middle of the world', () => {
    const { world, spawn } = first;
    expect(spawn.x).toBe(world.sizeX / 2);
    expect(spawn.z).toBe(world.sizeZ / 2);
    expect(spawn.y).toBe(config.terrain.villageHeight);
    const clear = config.structures.spawnClearRadius;
    for (let dz = -clear; dz <= clear; dz++) {
      for (let dx = -clear; dx <= clear; dx++) {
        const x = spawn.x + dx;
        const z = spawn.z + dz;
        expect(world.getBlock(x, spawn.y - 1, z), `ground at ${x},${z}`).toBe(Block.Cobble);
        for (let y = spawn.y; y < spawn.y + 12; y++) {
          expect(world.getBlock(x, y, z), `air at ${x},${y},${z}`).toBe(Block.Air);
        }
      }
    }
  });

  it('has a road from the square to each edge of the world', () => {
    const { world, spawn } = first;
    const paved = (x: number, z: number): boolean =>
      world.getBlock(x, top(world, x, z) - 1, z) === Block.Gravel;
    const along = (fixed: number, alongX: boolean): number => {
      let count = 0;
      for (let i = 0; i < world.sizeX; i++) if (alongX ? paved(i, fixed) : paved(fixed, i)) count++;
      return count;
    };
    // Every line across the map, a few blocks in from each edge and at each side of the square, crosses one.
    for (const line of [4, spawn.x - 30, spawn.x + 30, world.sizeX - 5]) {
      expect(along(line, true), `row ${line}`).toBeGreaterThanOrEqual(config.village.roadWidth);
      expect(along(line, false), `column ${line}`).toBeGreaterThanOrEqual(config.village.roadWidth);
    }
  });

  it('keeps the roads clear, with room over them for a tank and no step it cannot climb', () => {
    const { world } = first;
    // The height of the road in a column, or 0 where there is none. Under the arch in the old wall the road is not the top of the column.
    const roadAt = (x: number, z: number): number => {
      let y = world.surfaceHeight(x, z);
      while (y > 1 && world.getBlock(x, y - 1, z) !== Block.Gravel) y--;
      return y > 1 ? y : 0;
    };
    const blocked: string[] = [];
    let road = 0;
    let steepest = 0;
    for (let z = 0; z < world.sizeZ - 1; z++) {
      for (let x = 0; x < world.sizeX - 1; x++) {
        const y = roadAt(x, z);
        if (y === 0) continue;
        road++;
        for (let up = 0; up < config.village.gateHeight; up++) {
          const above = world.getBlock(x, y + up, z);
          // Leaves hang over a road here and there, and a tank drives through them.
          if (above !== Block.Air && above !== Block.Leaves) blocked.push(`${x},${y + up},${z}`);
        }
        for (const next of [roadAt(x + 1, z), roadAt(x, z + 1)]) {
          if (next > 0) steepest = Math.max(steepest, Math.abs(next - y));
        }
      }
    }
    expect(road).toBeGreaterThan(8000);
    expect(blocked).toEqual([]);
    expect(steepest).toBe(1);
  });

  it('takes a road down into the valley and out again, no steeper than a tank climbs', () => {
    const { world, spawn } = first;
    const t = config.terrain;
    // The height of the road in each row south of the village, where it crosses that row.
    const heights: number[] = [];
    for (let z = spawn.z + config.village.laneRadius + 20; z < world.sizeZ - 4; z++) {
      const across: number[] = [];
      for (let x = spawn.x - 80; x <= spawn.x + 80; x++) {
        const y = top(world, x, z);
        if (world.getBlock(x, y - 1, z) === Block.Gravel) across.push(y);
      }
      expect(across.length, `road in row ${z}`).toBeGreaterThanOrEqual(
        config.village.roadWidth - 1,
      );
      heights.push(Math.min(...across));
    }
    for (let i = 1; i < heights.length; i++) {
      expect(Math.abs(heights[i] - heights[i - 1]), `step at ${i}`).toBeLessThanOrEqual(1);
    }
    const lowest = Math.min(...heights);
    const floorAt = heights.indexOf(lowest);
    expect(heights[0]).toBe(t.villageHeight);
    expect(lowest).toBe(t.valleyFloorHeight);
    expect(Math.max(...heights.slice(floorAt))).toBeGreaterThan(t.valleyFloorHeight + 8);
    // It takes its time over the climb: a block up for every few along.
    const down = floorAt - heights.lastIndexOf(t.villageHeight, floorAt);
    expect(down).toBeGreaterThanOrEqual(
      (t.villageHeight - lowest) * (config.village.roadGrade - 1),
    );
  });

  it('builds towers that reach the height the plan asks for', () => {
    const { world } = first;
    let highestConcrete = 0;
    for (let y = world.sizeY - 1; y > 0 && highestConcrete === 0; y--) {
      for (let z = 0; z < world.sizeZ && highestConcrete === 0; z++) {
        for (let x = 0; x < world.sizeX; x++) {
          if (world.getBlock(x, y, z) === Block.Concrete) {
            highestConcrete = y;
            break;
          }
        }
      }
    }
    expect(highestConcrete).toBeGreaterThan(config.terrain.villageHeight + 20);
  });

  it('leaves every chunk queued for meshing', () => {
    expect(first.world.dirtyChunks.size).toBe(first.world.chunks.length);
  });

  it('copes with a world too small for most structures', () => {
    const small = generateWorld({ ...config, world: { ...config.world, chunksX: 4, chunksZ: 4 } });
    expect(small.world.sizeX).toBe(128);
    expect(countBlocks(small.world)[Block.Grass]).toBeGreaterThan(0);
  });
});

describe('test scene', () => {
  const scene = generateWorld({ ...config, world: { ...config.world, testScene: true } });
  const { world, spawn } = scene;

  function count(block: number, x0: number, x1: number): number {
    let total = 0;
    // The strip of ground the scene is built on.
    const near = spawn.z + config.structures.spawnClearRadius + 2;
    for (let z = near; z <= near + config.structures.bridgeWidth + 4; z++) {
      for (let x = x0; x <= x1; x++) {
        for (let y = spawn.y; y < world.sizeY; y++) if (world.getBlock(x, y, z) === block) total++;
      }
    }
    return total;
  }

  it('puts a tower, a wall and a bridge in front of the spawn point', () => {
    const tower = count(Block.Concrete, spawn.x - 14, spawn.x - 8);
    const wall = count(Block.Brick, spawn.x - 3, spawn.x + 10);
    const deck = count(Block.Concrete, spawn.x + 14, spawn.x + 43);
    const piers = count(Block.Stone, spawn.x + 14, spawn.x + 43);
    expect(tower).toBeGreaterThan(300);
    expect(wall).toBe(14 * config.structures.wallHeight * config.structures.wallThickness);
    expect(deck).toBe(30 * 2 * config.structures.bridgeWidth);
    expect(piers).toBeGreaterThan(0);
  });

  it('leaves the spawn point where it was, on clear ground', () => {
    const plain = generateWorld(config);
    expect(spawn).toEqual(plain.spawn);
    expect(world.getBlock(spawn.x, spawn.y, spawn.z)).toBe(Block.Air);
  });
});

describe('seeded randomness', () => {
  it('repeats the same sequence for the same seed', () => {
    const a = new Rng(42);
    const b = new Rng(42);
    for (let i = 0; i < 100; i++) expect(a.next()).toBe(b.next());
  });

  it('stays within [0, 1) and within integer bounds', () => {
    const rng = new Rng(7);
    const seen = new Set<number>();
    for (let i = 0; i < 5000; i++) {
      const value = rng.next();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
      seen.add(rng.int(3, 8));
    }
    expect([...seen].sort()).toEqual([3, 4, 5, 6, 7, 8]);
  });

  it('gives each stream its own seed', () => {
    const seeds = new Set([0, 1, 2, 3, 4, 5, 6, 7].map((stream) => mixSeed(99, stream)));
    expect(seeds.size).toBe(8);
  });

  it('turns text into seeds, keeping plain numbers as they are', () => {
    expect(seedFromText('1234')).toBe(1234);
    expect(seedFromText(' 1234 ')).toBe(1234);
    expect(seedFromText('castle')).toBe(seedFromText('castle'));
    expect(seedFromText('castle')).not.toBe(seedFromText('castles'));
    expect(Number.isInteger(seedFromText('any text at all'))).toBe(true);
  });
});
