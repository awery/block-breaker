import { describe, expect, it } from 'vitest';
import { Block } from '../src/world/blocks';
import { hasLineOfSight, raycastVoxels } from '../src/world/raycast';
import { World } from '../src/world/world';

function worldWith(...placed: [x: number, y: number, z: number, id: number][]): World {
  const world = new World(2, 2, 2);
  for (const [x, y, z, id] of placed) world.setBlock(x, y, z, id);
  return world;
}

describe('raycastVoxels', () => {
  it('hits the block straight ahead and reports the face it entered', () => {
    const world = worldWith([10, 5, 5, Block.Brick]);
    const hit = raycastVoxels(world, 2.5, 5.5, 5.5, 1, 0, 0, 100);
    expect(hit).toMatchObject({ x: 10, y: 5, z: 5, block: Block.Brick });
    expect([hit!.normalX, hit!.normalY, hit!.normalZ]).toEqual([-1, 0, 0]);
    expect(hit!.distance).toBeCloseTo(7.5);
  });

  it('works along every axis in both directions', () => {
    const center: [number, number, number] = [20.5, 20.5, 20.5];
    const cases: [direction: [number, number, number], block: [number, number, number]][] = [
      [
        [1, 0, 0],
        [25, 20, 20],
      ],
      [
        [-1, 0, 0],
        [15, 20, 20],
      ],
      [
        [0, 1, 0],
        [20, 25, 20],
      ],
      [
        [0, -1, 0],
        [20, 15, 20],
      ],
      [
        [0, 0, 1],
        [20, 20, 25],
      ],
      [
        [0, 0, -1],
        [20, 20, 15],
      ],
    ];
    for (const [direction, block] of cases) {
      const world = worldWith([...block, Block.Stone]);
      const hit = raycastVoxels(world, ...center, ...direction, 50);
      expect(hit, `direction ${direction}`).toMatchObject({
        x: block[0],
        y: block[1],
        z: block[2],
      });
      expect([hit!.normalX, hit!.normalY, hit!.normalZ]).toEqual(direction.map((d) => -d || 0));
      expect(hit!.distance).toBeCloseTo(4.5);
    }
  });

  it('returns the nearest of several blocks on the ray', () => {
    const world = worldWith(
      [12, 5, 5, Block.Stone],
      [8, 5, 5, Block.Glass],
      [20, 5, 5, Block.Dirt],
    );
    expect(raycastVoxels(world, 0.5, 5.5, 5.5, 1, 0, 0, 100)).toMatchObject({
      x: 8,
      block: Block.Glass,
    });
  });

  it('follows a diagonal ray to the right block', () => {
    const world = worldWith([13, 13, 13, Block.Metal]);
    const hit = raycastVoxels(world, 3.5, 3.5, 3.5, 1, 1, 1, 100);
    expect(hit).toMatchObject({ x: 13, y: 13, z: 13 });
    expect(hit!.distance).toBeCloseTo(Math.sqrt(3) * 9.5);
  });

  it('does not tunnel through a wall at a shallow angle', () => {
    const wall: [number, number, number, number][] = [];
    for (let y = 0; y < 40; y++) for (let z = 0; z < 40; z++) wall.push([30, y, z, Block.Brick]);
    const world = worldWith(...wall);
    // Sweep a fan of rays across the wall; every one must stop at x = 30.
    for (let i = 0; i < 200; i++) {
      const dy = (i % 20) / 20 - 0.3;
      const dz = Math.floor(i / 20) / 12 - 0.2;
      const hit = raycastVoxels(world, 5.3, 12.7, 9.1, 1, dy, dz, 200);
      expect(hit?.x, `ray ${i}`).toBe(30);
      expect(hit?.normalX).toBe(-1);
    }
  });

  it('picks the face matching the side the ray came from', () => {
    const world = worldWith([10, 10, 10, Block.Stone]);
    // From above and slightly to the side: enters through the top face.
    const hit = raycastVoxels(world, 10.4, 20, 10.6, 0.01, -1, 0.01, 100);
    expect(hit).toMatchObject({ x: 10, y: 10, z: 10, normalX: 0, normalY: 1, normalZ: 0 });
  });

  it('accepts directions that are not unit length', () => {
    const world = worldWith([10, 5, 5, Block.Brick]);
    const hit = raycastVoxels(world, 2.5, 5.5, 5.5, 40, 0, 0, 100);
    expect(hit!.distance).toBeCloseTo(7.5);
  });

  it('gives up beyond the maximum distance', () => {
    const world = worldWith([30, 5, 5, Block.Brick]);
    expect(raycastVoxels(world, 2.5, 5.5, 5.5, 1, 0, 0, 20)).toBeNull();
    expect(raycastVoxels(world, 2.5, 5.5, 5.5, 1, 0, 0, 28)).not.toBeNull();
  });

  it('returns null for a ray into empty sky', () => {
    expect(raycastVoxels(worldWith(), 5.5, 5.5, 5.5, 0, 1, 0, 500)).toBeNull();
  });

  it('reports a zero normal when it starts inside a block', () => {
    const world = worldWith([5, 5, 5, Block.Stone]);
    const hit = raycastVoxels(world, 5.5, 5.5, 5.5, 1, 0, 0, 10);
    expect(hit).toMatchObject({ x: 5, y: 5, z: 5, distance: 0 });
    expect([hit!.normalX, hit!.normalY, hit!.normalZ]).toEqual([0, 0, 0]);
  });

  it('stops on the bedrock below the world', () => {
    const hit = raycastVoxels(worldWith(), 5.5, 3.5, 5.5, 0, -1, 0, 100);
    expect(hit).toMatchObject({ y: -1, block: Block.Bedrock, normalY: 1 });
  });

  it('returns null for a zero direction', () => {
    expect(raycastVoxels(worldWith(), 5, 5, 5, 0, 0, 0, 100)).toBeNull();
  });
});

describe('hasLineOfSight', () => {
  // A wall across x = 20, from the ground up to y = 9, and a floor at y = 0.
  const world = new World(2, 2, 2);
  for (let z = 0; z < 64; z++) {
    for (let x = 0; x < 64; x++) world.setBlock(x, 0, z, Block.Stone);
    for (let y = 1; y < 10; y++) world.setBlock(20, y, z, Block.Brick);
  }

  it('sees a point on the near face of a wall', () => {
    // The point is on the surface of the wall, as a shell's point of impact would be.
    expect(hasLineOfSight(world, 5.5, 5.5, 30.5, 20, 4.5, 30.5, 1)).toBe(true);
  });

  it('does not see a point on the ground behind the wall', () => {
    expect(hasLineOfSight(world, 5.5, 5.5, 30.5, 30.5, 1, 30.5, 1)).toBe(false);
  });

  it('sees over the wall from high enough', () => {
    expect(hasLineOfSight(world, 5.5, 40.5, 30.5, 30.5, 1, 30.5, 1)).toBe(true);
  });

  it('sees a point on open ground at a shallow angle', () => {
    expect(hasLineOfSight(world, 2.5, 3.5, 30.5, 17.5, 1, 30.5, 1)).toBe(true);
  });

  it('sees a point closer than the tolerance', () => {
    expect(hasLineOfSight(world, 19.5, 5.5, 30.5, 20.2, 5.5, 30.5, 1)).toBe(true);
  });
});
