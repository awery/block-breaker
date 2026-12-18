import { describe, expect, it } from 'vitest';
import { config } from '../src/config';
import { findRespawnSpot } from '../src/tank/controller';
import { Block, blocks, BLOCK_COUNT } from '../src/world/blocks';
import { generateWorld, type GeneratorConfig } from '../src/world/generator';
import type { World } from '../src/world/world';

function harbour(seed: number, world: Partial<GeneratorConfig['world']> = {}): GeneratorConfig {
  return { ...config, world: { ...config.world, map: 'harbour', seed, ...world } };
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

/** The height of the first block of air over the highest block in a column. */
function top(world: World, x: number, z: number): number {
  let y = world.sizeY;
  while (y > 0 && world.getBlock(x, y - 1, z) === Block.Air) y--;
  return y;
}

// Generating the full-size world takes a moment, so share the results between tests.
const h = config.harbour;
const first = generateWorld(harbour(1234));
const again = generateWorld(harbour(1234));
const other = generateWorld(harbour(1235));

describe('the harbour', () => {
  it('is built when the config asks for it, and the village when it does not', () => {
    expect(first.map).toBe('harbour');
    const village = generateWorld({ ...config, world: { ...config.world, seed: 1234 } });
    expect(village.map).toBe('village');
    expect(village.world.waterLevel).toBe(0);
    expect(fingerprint(village.world)).not.toBe(fingerprint(first.world));
  });

  it('is the same from the same seed, and different from another', () => {
    expect(again.spawn).toEqual(first.spawn);
    for (let i = 0; i < first.world.chunks.length; i++) {
      expect(again.world.chunks[i].data, `chunk ${i}`).toEqual(first.world.chunks[i].data);
    }
    expect(fingerprint(other.world)).not.toBe(fingerprint(first.world));
  });

  it('has the size the config asks for, on bedrock', () => {
    const { world } = first;
    expect([world.sizeX, world.sizeY, world.sizeZ]).toEqual([512, 64, 512]);
    expect(countBlocks(world)[Block.Bedrock]).toBe(world.sizeX * world.sizeZ);
    expect(world.dirtyChunks.size).toBe(world.chunks.length);
  });

  it('starts the player on open paving in the middle of the yard', () => {
    const { world, spawn } = first;
    expect(spawn).toEqual({ x: world.sizeX / 2, y: h.quayHeight, z: world.sizeZ / 2 });
    const clear = config.structures.spawnClearRadius;
    for (let dz = -clear; dz <= clear; dz++) {
      for (let dx = -clear; dx <= clear; dx++) {
        const x = spawn.x + dx;
        const z = spawn.z + dz;
        const ground = world.getBlock(x, spawn.y - 1, z);
        expect([Block.Asphalt, Block.Marking], `ground at ${x},${z}`).toContain(ground);
        for (let y = spawn.y; y < spawn.y + 12; y++) {
          expect(world.getBlock(x, y, z), `air at ${x},${y},${z}`).toBe(Block.Air);
        }
      }
    }
  });

  it('has everything a port is made of', () => {
    const counts = countBlocks(first.world);
    for (const id of [
      Block.Asphalt,
      Block.Marking,
      Block.Sheet,
      Block.ContainerRed,
      Block.ContainerBlue,
      Block.ContainerTeal,
      Block.ContainerWhite,
      Block.Hull,
      Block.Metal,
      Block.Concrete,
      Block.Glass,
      Block.Sand,
      Block.Grass,
      Block.Leaves,
    ]) {
      expect(counts[id], `block ${id}`).toBeGreaterThan(50);
    }
  });

  it('has the sea in front of the quay and hills behind the yard', () => {
    const { world, spawn } = first;
    expect(world.waterLevel).toBe(h.quayHeight - h.waterDrop);
    // Clear of the piers and the ship, which are nearer the middle.
    const quay = spawn.z + h.quayOffset;
    for (const x of [8, 100, world.sizeX - 100, world.sizeX - 8]) {
      const bed = top(world, x, world.sizeZ - 4);
      expect(world.submerged(bed), `sea bed at x ${x}`).toBe(true);
    }
    // The quay drops straight into deep water.
    expect(top(world, spawn.x + 40, quay - 1)).toBeGreaterThanOrEqual(h.quayHeight);
    expect(world.submerged(top(world, spawn.x + 40, quay + 12))).toBe(true);
    // Far behind the yard the ground is well above it.
    let high = 0;
    for (let x = 8; x < world.sizeX; x += 16) {
      if (world.surfaceHeight(x, 8) > h.quayHeight + 2) high++;
    }
    expect(high).toBeGreaterThan(world.sizeX / 16 / 2);
  });

  it('has hangars a tank can drive into and sit under the roof of', () => {
    const { world } = first;
    const room = Math.ceil(config.tank.height) + 1;
    let under = 0;
    let doors = 0;
    for (let z = 0; z < world.sizeZ; z++) {
      for (let x = 0; x < world.sizeX; x++) {
        if (world.getBlock(x, h.quayHeight - 1, z) !== Block.Concrete) continue;
        let y = h.quayHeight;
        while (y < world.sizeY && world.getBlock(x, y, z) === Block.Air) y++;
        const roof = world.getBlock(x, y, z);
        if (y - h.quayHeight >= h.hangarWallHeight && roof === Block.Sheet) under++;
        // The lintel over a doorway, with the whole height of the door open under it.
        if (y - h.quayHeight === h.hangarDoorHeight && roof === Block.Metal) doors++;
      }
    }
    expect(h.hangarDoorHeight).toBeGreaterThanOrEqual(room);
    expect(h.hangarDoorWidth).toBeGreaterThan(config.tank.width + 2);
    // Each hangar covers most of a lot, and has a doorway in at least one end.
    expect(under).toBeGreaterThan(h.hangars * h.lotWidth * h.lotDepth * 0.4);
    expect(doors).toBeGreaterThanOrEqual(h.hangars * h.hangarDoorWidth);
  });

  it('stacks containers that are hollow, and no higher than it is told to', () => {
    const { world } = first;
    const isContainer = (id: number): boolean =>
      id >= Block.ContainerRed && id <= Block.ContainerWhite;
    let inside = 0;
    let tooHigh = 0;
    // The yard only: a crane holds one up over the quay, and the ship carries more.
    const quay = first.spawn.z + h.quayOffset;
    for (let z = 0; z < quay - h.apronWidth; z++) {
      for (let x = 0; x < world.sizeX; x++) {
        for (let y = h.quayHeight; y < world.sizeY; y++) {
          const id = world.getBlock(x, y, z);
          if (!isContainer(id)) continue;
          if (y >= h.quayHeight + h.maxStack * h.containerSize) tooHigh++;
          // Air with container over and under it is the inside of one.
          if (world.getBlock(x, y + 1, z) === Block.Air && isContainer(world.getBlock(x, y + 2, z)))
            inside++;
        }
      }
    }
    expect(tooHigh).toBe(0);
    expect(inside).toBeGreaterThan(1000);
  });

  it('is of blocks a tank can ram, apart from the ship and the steel', () => {
    const ramPower = config.ram.power;
    for (const id of [
      Block.Sheet,
      Block.ContainerRed,
      Block.ContainerBlue,
      Block.ContainerTeal,
      Block.ContainerWhite,
    ]) {
      expect(blocks[id].hardness, blocks[id].name).toBeLessThanOrEqual(ramPower);
      expect(blocks[id].ground, blocks[id].name).toBeFalsy();
    }
    expect(blocks[Block.Hull].hardness).toBeGreaterThan(ramPower);
    // Paving is the ground: it is dug by shells, not pushed over.
    expect(blocks[Block.Asphalt].ground).toBe(true);
    expect(blocks[Block.Marking].ground).toBe(true);
  });

  it('puts a tank back on dry land, never on a roof or a stack or in the sea', () => {
    const { world, spawn } = first;
    const quay = spawn.z + h.quayOffset;
    const from: [x: number, z: number][] = [
      [spawn.x, spawn.z],
      // In the sea off the quay, and well out.
      [spawn.x + 40, quay + 6],
      [spawn.x - 120, quay + 60],
      // In the lots to either side of the start, among containers or in a hangar.
      [spawn.x + h.lotWidth + h.laneWidth, spawn.z],
      [spawn.x - h.lotWidth - h.laneWidth, spawn.z - h.lotDepth - h.laneWidth],
      // On the beach past the end of the quay.
      [spawn.x + h.yardHalfWidth + 30, quay + 20],
    ];
    for (const [x, z] of from) {
      const spot = findRespawnSpot(world, x, z);
      expect(spot, `from ${x},${z}`).not.toBeNull();
      const blockX = Math.floor(spot!.x);
      const blockZ = Math.floor(spot!.z);
      const surface = top(world, blockX, blockZ);
      expect(surface, `height from ${x},${z}`).toBeGreaterThanOrEqual(world.waterLevel);
      expect(
        blocks[world.getBlock(blockX, surface - 1, blockZ)].ground,
        `ground from ${x},${z}`,
      ).toBe(true);
    }
  });

  it('builds the test scene on the paving in front of the start', () => {
    const scene = generateWorld(harbour(1234, { testScene: true }));
    expect(scene.spawn).toEqual(first.spawn);
    expect(fingerprint(scene.world)).not.toBe(fingerprint(first.world));
    expect(countBlocks(scene.world)[Block.Brick]).toBeGreaterThan(
      countBlocks(first.world)[Block.Brick],
    );
  });

  it('copes with a world too small for the whole port', () => {
    for (const [chunksX, chunksZ] of [
      [4, 4],
      [2, 6],
      [8, 3],
    ]) {
      const small = generateWorld(harbour(7, { chunksX, chunksZ }));
      expect(small.world.sizeX).toBe(chunksX * 32);
      expect(countBlocks(small.world)[Block.Asphalt]).toBeGreaterThan(0);
      expect(small.world.getBlock(small.spawn.x, small.spawn.y, small.spawn.z)).toBe(Block.Air);
    }
  });

  it('copes with a port that is asked to have nothing in it', () => {
    const bare = generateWorld({
      ...harbour(7),
      harbour: { ...h, hangars: 0, tankFarms: 0, offices: 0, piers: 0, cranes: 0, ship: false },
    });
    const counts = countBlocks(bare.world);
    expect(counts[Block.Hull]).toBe(0);
    expect(counts[Block.Sheet]).toBe(0);
    expect(counts[Block.Asphalt]).toBeGreaterThan(0);
  });
});
