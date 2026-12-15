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
    ]) {
      expect(counts[id], `block ${id}`).toBeGreaterThan(50);
    }
  });

  it('spawns the player on open, flat ground in the middle of the world', () => {
    const { world, spawn } = first;
    expect(spawn.x).toBe(world.sizeX / 2);
    expect(spawn.z).toBe(world.sizeZ / 2);
    expect(spawn.y).toBe(config.terrain.villageHeight);
    const clear = config.structures.spawnClearRadius;
    for (let dz = -clear; dz <= clear; dz++) {
      for (let dx = -clear; dx <= clear; dx++) {
        const x = spawn.x + dx;
        const z = spawn.z + dz;
        expect(world.getBlock(x, spawn.y - 1, z), `ground at ${x},${z}`).toBe(Block.Grass);
        for (let y = spawn.y; y < spawn.y + 12; y++) {
          expect(world.getBlock(x, y, z), `air at ${x},${y},${z}`).toBe(Block.Air);
        }
      }
    }
  });

  it('spans the valley with a bridge deck', () => {
    const { world } = first;
    const x = world.sizeX / 2 + config.structures.bridgeOffset;
    // Walk across the world along the bridge line looking for deck with air beneath it.
    let spanning = 0;
    for (let z = 0; z < world.sizeZ; z++) {
      for (let y = 3; y < world.sizeY; y++) {
        if (
          world.getBlock(x, y, z) === Block.Concrete &&
          world.getBlock(x, y - 2, z) === Block.Air
        ) {
          spanning++;
          break;
        }
      }
    }
    expect(spanning).toBeGreaterThan(config.terrain.valleyFloorWidth);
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
