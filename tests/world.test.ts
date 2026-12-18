import { describe, expect, it } from 'vitest';
import { Block } from '../src/world/blocks';
import { CHUNK_SIZE } from '../src/world/chunk';
import { PADDED_SIZE, PADDED_VOLUME, WADING_DEPTH, World } from '../src/world/world';

const LAST = CHUNK_SIZE - 1;

describe('World block access', () => {
  it('reports its size in blocks', () => {
    const world = new World(3, 2, 4);
    expect([world.sizeX, world.sizeY, world.sizeZ]).toEqual([96, 64, 128]);
    expect(world.chunks).toHaveLength(24);
  });

  it('starts empty', () => {
    const world = new World(2, 2, 2);
    expect(world.getBlock(0, 0, 0)).toBe(Block.Air);
    expect(world.getBlock(63, 63, 63)).toBe(Block.Air);
  });

  it('stores blocks on both sides of every chunk boundary without bleeding', () => {
    const world = new World(2, 2, 2);
    const edges = [0, 1, LAST - 1, LAST, CHUNK_SIZE, CHUNK_SIZE + 1, CHUNK_SIZE * 2 - 1];
    let id = 1;
    const written = new Map<string, number>();
    for (const x of edges) {
      for (const y of edges) {
        for (const z of edges) {
          const value = (id++ % 11) + 1;
          world.setBlock(x, y, z, value);
          written.set(`${x},${y},${z}`, value);
        }
      }
    }
    for (const [key, value] of written) {
      const [x, y, z] = key.split(',').map(Number);
      expect(world.getBlock(x, y, z), key).toBe(value);
    }
    // A cell that was never written, next to ones that were.
    expect(world.getBlock(2, 2, 2)).toBe(Block.Air);
  });

  it('puts each block in the right chunk', () => {
    const world = new World(2, 2, 2);
    world.setBlock(CHUNK_SIZE, LAST, CHUNK_SIZE + 5, Block.Stone);
    const chunk = world.chunks[world.chunkIndex(1, 0, 1)];
    expect(chunk.get(0, LAST, 5)).toBe(Block.Stone);
    expect(chunk.data.filter((id) => id !== 0)).toHaveLength(1);
  });

  it('reads air outside the world and bedrock below it', () => {
    const world = new World(1, 1, 1);
    expect(world.getBlock(-1, 5, 5)).toBe(Block.Air);
    expect(world.getBlock(CHUNK_SIZE, 5, 5)).toBe(Block.Air);
    expect(world.getBlock(5, CHUNK_SIZE, 5)).toBe(Block.Air);
    expect(world.getBlock(5, 5, -1)).toBe(Block.Air);
    expect(world.getBlock(5, -1, 5)).toBe(Block.Bedrock);
  });

  it('refuses writes outside the world', () => {
    const world = new World(1, 1, 1);
    expect(world.setBlock(-1, 0, 0, Block.Stone)).toBe(false);
    expect(world.setBlock(0, CHUNK_SIZE, 0, Block.Stone)).toBe(false);
    expect(world.setBlock(0, -1, 0, Block.Stone)).toBe(false);
    expect(world.dirtyChunks.size).toBe(0);
  });

  it('reports whether a write changed anything', () => {
    const world = new World(1, 1, 1);
    expect(world.setBlock(3, 3, 3, Block.Brick)).toBe(true);
    world.dirtyChunks.clear();
    expect(world.setBlock(3, 3, 3, Block.Brick)).toBe(false);
    expect(world.dirtyChunks.size).toBe(0);
  });

  it('fills columns across chunk boundaries', () => {
    const world = new World(1, 2, 1);
    world.fillColumn(4, 7, 30, 35, Block.Dirt);
    for (let y = 28; y < 38; y++) {
      expect(world.getBlock(4, y, 7), `y=${y}`).toBe(y >= 30 && y < 35 ? Block.Dirt : Block.Air);
    }
    expect(world.dirtyChunks.size).toBe(0);
  });
});

describe('water', () => {
  it('is nowhere until a world is given a water level', () => {
    const world = new World(1, 2, 1);
    expect(world.waterLevel).toBe(0);
    expect(world.submerged(0)).toBe(false);
    expect(world.submerged(1)).toBe(false);
  });

  it('is over a tank that stands deeper in it than it can wade', () => {
    const world = new World(1, 2, 1);
    world.waterLevel = 13.6;
    expect(world.submerged(16)).toBe(false);
    expect(world.submerged(13)).toBe(false);
    expect(world.submerged(13.6 - WADING_DEPTH + 0.01)).toBe(false);
    expect(world.submerged(13.6 - WADING_DEPTH)).toBe(true);
    expect(world.submerged(8)).toBe(true);
  });
});

describe('World dirty-chunk queue', () => {
  const dirtyAfter = (x: number, y: number, z: number) => {
    const world = new World(3, 3, 3);
    world.setBlock(x, y, z, Block.Stone);
    return [...world.dirtyChunks].sort((a, b) => a - b);
  };
  const middle = CHUNK_SIZE + 10;

  it('marks one chunk for a block in the interior', () => {
    const world = new World(3, 3, 3);
    expect(dirtyAfter(middle, middle, middle)).toEqual([world.chunkIndex(1, 1, 1)]);
  });

  it('marks the neighbour too when the block is on a chunk face', () => {
    const world = new World(3, 3, 3);
    expect(dirtyAfter(CHUNK_SIZE, middle, middle)).toEqual(
      [world.chunkIndex(0, 1, 1), world.chunkIndex(1, 1, 1)].sort((a, b) => a - b),
    );
    expect(dirtyAfter(middle, CHUNK_SIZE * 2 - 1, middle)).toEqual(
      [world.chunkIndex(1, 1, 1), world.chunkIndex(1, 2, 1)].sort((a, b) => a - b),
    );
  });

  it('marks all eight chunks that meet at a corner', () => {
    expect(dirtyAfter(CHUNK_SIZE, CHUNK_SIZE, CHUNK_SIZE)).toHaveLength(8);
  });

  it('does not look for neighbours past the edge of the world', () => {
    const world = new World(3, 3, 3);
    expect(dirtyAfter(0, 0, 0)).toEqual([world.chunkIndex(0, 0, 0)]);
  });

  it('marks every chunk on markAllDirty', () => {
    const world = new World(2, 2, 2);
    world.markAllDirty();
    expect(world.dirtyChunks.size).toBe(8);
  });
});

describe('World.copyPadded', () => {
  it('matches getBlock for the chunk and the layer around it', () => {
    const world = new World(3, 2, 3);
    // Repeatable scatter of blocks across the whole world, including chunk edges.
    let state = 12345;
    const random = () => {
      state = (Math.imul(state, 1103515245) + 12345) >>> 0;
      return state / 4294967296;
    };
    for (let i = 0; i < 60000; i++) {
      world.setBlock(
        Math.floor(random() * world.sizeX),
        Math.floor(random() * world.sizeY),
        Math.floor(random() * world.sizeZ),
        1 + Math.floor(random() * 11),
      );
    }

    // The centre chunk has real neighbours on all sides; the corner one touches
    // the world edges, the bedrock below and the open sky above.
    for (const [cx, cy, cz] of [
      [1, 0, 1],
      [1, 1, 1],
      [0, 0, 0],
      [2, 1, 2],
    ]) {
      const padded = world.copyPadded(world.chunkIndex(cx, cy, cz), new Uint8Array(PADDED_VOLUME));
      let mismatches = 0;
      for (let py = 0; py < PADDED_SIZE; py++) {
        for (let pz = 0; pz < PADDED_SIZE; pz++) {
          for (let px = 0; px < PADDED_SIZE; px++) {
            const expected = world.getBlock(
              cx * CHUNK_SIZE + px - 1,
              cy * CHUNK_SIZE + py - 1,
              cz * CHUNK_SIZE + pz - 1,
            );
            const actual = padded[px + pz * PADDED_SIZE + py * PADDED_SIZE * PADDED_SIZE];
            if (actual !== expected) mismatches++;
          }
        }
      }
      expect(mismatches, `chunk ${cx},${cy},${cz}`).toBe(0);
    }
  });
});
