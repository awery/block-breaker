import { describe, expect, it } from 'vitest';
import { Block, blocks } from '../src/world/blocks';
import { explode, type Blast } from '../src/world/explosion';
import { World } from '../src/world/world';

const CANNON: Blast = { radius: 3.5, power: 3, glassRadiusScale: 1.8 };
/** Centre of the blast in the tests: the middle of block (32, 32, 32). */
const C = 32.5;

/** A 64-block cube of one material. */
function solidWorld(block: number): World {
  const world = new World(2, 2, 2);
  for (let z = 0; z < world.sizeZ; z++) {
    for (let x = 0; x < world.sizeX; x++) world.fillColumn(x, z, 0, world.sizeY, block);
  }
  return world;
}

/** Distance from the blast centre to the middle of a block. */
function distanceTo(x: number, y: number, z: number): number {
  return Math.hypot(x + 0.5 - C, y + 0.5 - C, z + 0.5 - C);
}

describe('explosion', () => {
  it('removes exactly the blocks whose hardness the blast still exceeds at their distance', () => {
    const world = solidWorld(Block.Brick);
    const removed = explode(world, C, C, C, CANNON);
    // Brick has hardness 1, so it breaks where 3 * (1 - d / 3.5) >= 1.
    const reach = CANNON.radius * (1 - blocks[Block.Brick].hardness / CANNON.power);
    let expected = 0;
    for (let y = 24; y < 41; y++) {
      for (let z = 24; z < 41; z++) {
        for (let x = 24; x < 41; x++) {
          const gone = distanceTo(x, y, z) <= reach;
          if (gone) expected++;
          expect(world.getBlock(x, y, z), `${x},${y},${z}`).toBe(gone ? Block.Air : Block.Brick);
        }
      }
    }
    expect(expected).toBeGreaterThan(30);
    expect(removed).toHaveLength(expected);
    expect(removed.every((entry) => entry.block === Block.Brick)).toBe(true);
    expect(removed).toContainEqual({ x: 32, y: 32, z: 32, block: Block.Brick });
  });

  it('digs a wider hole in softer material', () => {
    const count = (block: number) => explode(solidWorld(block), C, C, C, CANNON).length;
    const dirt = count(Block.Dirt);
    const brick = count(Block.Brick);
    const concrete = count(Block.Concrete);
    expect(dirt).toBeGreaterThan(brick);
    expect(brick).toBeGreaterThan(concrete);
    expect(concrete).toBeGreaterThan(0);
  });

  it('leaves blocks harder than its full power untouched', () => {
    expect(explode(solidWorld(Block.Metal), C, C, C, CANNON)).toHaveLength(0);
    expect(explode(solidWorld(Block.Bedrock), C, C, C, { ...CANNON, power: 1000 })).toHaveLength(0);
  });

  it('breaks more as power rises', () => {
    const weak = explode(solidWorld(Block.Metal), C, C, C, { ...CANNON, power: 5 }).length;
    const strong = explode(solidWorld(Block.Metal), C, C, C, { ...CANNON, power: 9 }).length;
    expect(weak).toBeGreaterThan(0);
    expect(strong).toBeGreaterThan(weak);
  });

  it('shatters glass well beyond the crater', () => {
    const world = solidWorld(Block.Air);
    // A pane of glass and a brick, both 5 blocks from the centre: outside the 3.5 radius.
    world.setBlock(37, 32, 32, Block.Glass);
    world.setBlock(27, 32, 32, Block.Brick);
    // And glass beyond even the glass radius (6.3).
    world.setBlock(40, 32, 32, Block.Glass);
    const removed = explode(world, C, C, C, CANNON);
    expect(removed).toEqual([{ x: 37, y: 32, z: 32, block: Block.Glass }]);
    expect(world.getBlock(27, 32, 32)).toBe(Block.Brick);
    expect(world.getBlock(40, 32, 32)).toBe(Block.Glass);
  });

  it('does not reach below the world or report air', () => {
    const world = solidWorld(Block.Air);
    world.fillColumn(10, 10, 0, 2, Block.Dirt);
    const removed = explode(world, 10.5, 0.5, 10.5, CANNON);
    expect(removed.map((entry) => entry.y).sort()).toEqual([0, 1]);
    expect(removed.every((entry) => entry.y >= 0)).toBe(true);
  });

  it('marks the chunks it changed for re-meshing', () => {
    const world = solidWorld(Block.Dirt);
    world.dirtyChunks.clear();
    explode(world, C, C, C, CANNON);
    expect(world.dirtyChunks.size).toBeGreaterThan(0);
  });
});
