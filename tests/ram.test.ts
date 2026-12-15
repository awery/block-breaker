import { beforeEach, describe, expect, it } from 'vitest';
import { config } from '../src/config';
import { createTankState, placeTank, stepTank, type TankState } from '../src/tank/controller';
import { ramBlocks } from '../src/tank/ram';
import { Block } from '../src/world/blocks';
import { World } from '../src/world/world';

const STEP = 1 / 60;
const GROUND = 16;

/** Flat ground with a wall of `block` across the tank's path at z = 60, `thick` blocks deep. */
function worldWithWall(block: number, thick = 1, height = 5): World {
  const world = new World(3, 2, 3);
  for (let z = 0; z < world.sizeZ; z++) {
    for (let x = 0; x < world.sizeX; x++) world.fillColumn(x, z, 0, GROUND, Block.Dirt);
  }
  for (let x = 30; x <= 66; x++) {
    for (let z = 60; z < 60 + thick; z++) world.fillColumn(x, z, GROUND, GROUND + height, block);
  }
  return world;
}

/** A tank on the ground at (48, 40), facing the wall, moving at `speed`. */
function tankAt(world: World, speed: number): TankState {
  const state = createTankState();
  placeTank(state, world, 48, 40, 0);
  state.speed = speed;
  return state;
}

/** Drive at the wall with the throttle held, ramming as the game does, and report how it went. */
function driveAt(world: World, state: TankState, boost: boolean, seconds = 4) {
  let broken = 0;
  for (let i = 0; i < seconds / STEP; i++) {
    broken += ramBlocks(world, state, STEP).length;
    stepTank(state, { throttle: 1, steer: 0, boost }, world, STEP);
  }
  return { broken, z: state.z };
}

describe('ramming', () => {
  let front: number;
  beforeEach(() => {
    front = 60 - config.tank.length / 2;
  });

  it('smashes through a brick wall at speed, leaving a hole the size of the hull', () => {
    const world = worldWithWall(Block.Brick);
    const state = tankAt(world, config.tank.topSpeed);
    const { broken, z } = driveAt(world, state, false);
    expect(z).toBeGreaterThan(70);
    // Two blocks high, and about as wide as the tank.
    expect(broken).toBeGreaterThanOrEqual(2 * (config.tank.width - 1));
    expect(broken).toBeLessThanOrEqual(2 * (config.tank.width + 1));
    expect(world.getBlock(48, GROUND, 60)).toBe(Block.Air);
    expect(world.getBlock(48, GROUND + 1, 60)).toBe(Block.Air);
    // What is above the hull, and beside it, is untouched.
    expect(world.getBlock(48, GROUND + 2, 60)).toBe(Block.Brick);
    expect(world.getBlock(48 + config.tank.width, GROUND, 60)).toBe(Block.Brick);
  });

  it('loses speed for every block it breaks', () => {
    const world = worldWithWall(Block.Brick);
    const state = tankAt(world, config.tank.topSpeed);
    state.z = front - 0.2;
    const removed = ramBlocks(world, state, STEP);
    expect(removed.length).toBeGreaterThan(0);
    expect(removed.every((block) => block.block === Block.Brick)).toBe(true);
    expect(state.speed).toBeCloseTo(
      config.tank.topSpeed - removed.length * config.ram.speedLoss,
      6,
    );
  });

  it('is stopped by the same wall when going slowly', () => {
    const world = worldWithWall(Block.Brick);
    const state = tankAt(world, 0);
    state.z = front - 1;
    const { broken, z } = driveAt(world, state, false, 2);
    expect(broken).toBe(0);
    expect(z).toBeLessThan(front + 0.2);
    expect(world.getBlock(48, GROUND, 60)).toBe(Block.Brick);
  });

  it('is stopped by a wall too thick to get through, part of the way in', () => {
    const world = worldWithWall(Block.Brick, 12);
    const state = tankAt(world, config.tank.topSpeed);
    const { broken, z } = driveAt(world, state, false, 3);
    expect(broken).toBeGreaterThan(0);
    expect(z).toBeLessThan(60 + 12);
    expect(world.getBlock(48, GROUND, 60 + 11)).toBe(Block.Brick);
  });

  it('gets further through a thick wall with the boost on', () => {
    const worldA = worldWithWall(Block.Brick, 12);
    const worldB = worldWithWall(Block.Brick, 12);
    const slow = driveAt(worldA, tankAt(worldA, config.tank.topSpeed), false, 3);
    const fast = driveAt(worldB, tankAt(worldB, config.tank.topSpeed), true, 3);
    expect(fast.broken).toBeGreaterThan(slow.broken);
  });

  it('does not break concrete, however fast', () => {
    const world = worldWithWall(Block.Concrete);
    const state = tankAt(world, config.tank.topSpeed * config.tank.boostMultiplier);
    const { broken, z } = driveAt(world, state, true, 3);
    expect(broken).toBe(0);
    expect(z).toBeLessThan(front + 0.2);
  });

  it('does not dig into the ground, soft as it is', () => {
    // A bank of dirt two blocks high: too tall to climb, and softer than brick.
    const world = worldWithWall(Block.Dirt, 20, 2);
    const state = tankAt(world, config.tank.topSpeed);
    const { broken } = driveAt(world, state, true, 3);
    expect(broken).toBe(0);
    expect(world.getBlock(48, GROUND, 60)).toBe(Block.Dirt);
  });

  it('breaks nothing while the tank is in the air', () => {
    const world = worldWithWall(Block.Brick);
    const state = tankAt(world, config.tank.topSpeed);
    state.z = front - 0.2;
    state.grounded = false;
    expect(ramBlocks(world, state, STEP)).toHaveLength(0);
  });

  it('breaks what rising ground lifts the hull up against', () => {
    const world = new World(3, 2, 3);
    for (let z = 0; z < world.sizeZ; z++) {
      for (let x = 0; x < world.sizeX; x++) {
        // A one-block step up at z = 50, under a brick beam that only clears the lower ground.
        world.fillColumn(x, z, 0, z < 50 ? GROUND : GROUND + 1, Block.Dirt);
        if (z >= 49 && z <= 52) world.setBlock(x, GROUND + 2, z, Block.Brick);
      }
    }
    const state = createTankState();
    placeTank(state, world, 48, 30, 0);
    state.speed = config.tank.topSpeed;
    const { broken, z } = driveAt(world, state, true, 2);
    expect(broken).toBeGreaterThan(0);
    expect(z).toBeGreaterThan(55);
    expect(world.getBlock(48, GROUND + 2, 52)).toBe(Block.Air);
  });

  it('rams backwards as well', () => {
    const world = worldWithWall(Block.Glass);
    const state = tankAt(world, 0);
    placeTank(state, world, 48, 80, 0);
    state.speed = -config.ram.minSpeed - 1;
    state.z = 60 + 1 + config.tank.length / 2 + 0.1;
    expect(ramBlocks(world, state, STEP).length).toBeGreaterThan(0);
    expect(world.getBlock(48, GROUND, 60)).toBe(Block.Air);
  });
});
