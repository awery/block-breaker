import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { config } from '../src/config';
import {
  createTankState,
  findRespawnSpot,
  isBlocked,
  placeTank,
  stepTank,
  type TankControls,
  type TankState,
} from '../src/tank/controller';
import { stepShell } from '../src/tank/ballistics';
import { rockLift, Tank } from '../src/tank/tank';
import { Block } from '../src/world/blocks';
import { generateWorld } from '../src/world/generator';
import { World } from '../src/world/world';

const STEP = 1 / 60;
const GROUND = 16;
const DEG = Math.PI / 180;
const AHEAD: TankControls = { throttle: 1, steer: 0, boost: false };
const IDLE: TankControls = { throttle: 0, steer: 0, boost: false };

/** A 96 x 64 x 96 world with flat ground, plus whatever `build` adds. */
function flatWorld(build?: (world: World) => void): World {
  const world = new World(3, 2, 3);
  for (let z = 0; z < world.sizeZ; z++) {
    for (let x = 0; x < world.sizeX; x++) world.fillColumn(x, z, 0, GROUND, Block.Stone);
  }
  build?.(world);
  return world;
}

/** Stack blocks from the ground up over a rectangle of columns (bounds inclusive). */
function raise(world: World, x0: number, z0: number, x1: number, z1: number, height: number): void {
  for (let z = z0; z <= z1; z++) {
    for (let x = x0; x <= x1; x++) world.fillColumn(x, z, GROUND, GROUND + height, Block.Brick);
  }
}

/** A tank at rest in the middle of the world, facing +Z. */
function tankOn(world: World, x = 48, z = 30, yaw = 0): TankState {
  const state = createTankState();
  placeTank(state, world, x, z, yaw);
  return state;
}

function drive(
  state: TankState,
  world: World,
  controls: TankControls,
  seconds: number,
  each?: () => void,
): void {
  for (let i = 0; i < Math.round(seconds / STEP); i++) {
    stepTank(state, controls, world, STEP);
    each?.();
  }
}

describe('tank driving', () => {
  it('rests on the ground where it is placed', () => {
    const state = tankOn(flatWorld());
    expect(state.y).toBe(GROUND);
    expect(state.grounded).toBe(true);
    expect([state.slopeX, state.slopeZ]).toEqual([0, 0]);
  });

  it('accelerates to top speed and no further', () => {
    const world = flatWorld();
    const state = tankOn(world);
    drive(state, world, AHEAD, 0.25);
    expect(state.speed).toBeGreaterThan(1);
    expect(state.speed).toBeLessThan(config.tank.topSpeed);
    drive(state, world, AHEAD, 3);
    expect(state.speed).toBeCloseTo(config.tank.topSpeed);
    expect(state.z).toBeGreaterThan(50);
    expect(state.x).toBeCloseTo(48);
  });

  it('reverses more slowly than it drives forward', () => {
    const world = flatWorld();
    const state = tankOn(world, 48, 60);
    drive(state, world, { ...IDLE, throttle: -1 }, 3);
    expect(state.speed).toBeCloseTo(-config.tank.reverseSpeed);
    expect(state.z).toBeLessThan(60);
  });

  it('goes faster with boost, but not in reverse', () => {
    const world = flatWorld();
    const forward = tankOn(world, 48, 10);
    drive(forward, world, { ...AHEAD, boost: true }, 3);
    expect(forward.speed).toBeCloseTo(config.tank.topSpeed * config.tank.boostMultiplier);

    const backward = tankOn(world, 48, 80);
    drive(backward, world, { throttle: -1, steer: 0, boost: true }, 3);
    expect(backward.speed).toBeCloseTo(-config.tank.reverseSpeed);
  });

  it('rolls to a stop when the throttle is released', () => {
    const world = flatWorld();
    const state = tankOn(world);
    drive(state, world, AHEAD, 2);
    drive(state, world, IDLE, 2);
    expect(state.speed).toBe(0);
  });

  it('brakes harder than it coasts', () => {
    const world = flatWorld();
    const coasting = tankOn(world);
    const braking = tankOn(world);
    drive(coasting, world, AHEAD, 2);
    drive(braking, world, AHEAD, 2);
    drive(coasting, world, IDLE, 0.2);
    drive(braking, world, { ...IDLE, throttle: -1 }, 0.2);
    expect(braking.speed).toBeLessThan(coasting.speed);
  });

  it('turns on the spot at the configured rate, left for positive steer', () => {
    const world = flatWorld();
    const state = tankOn(world);
    drive(state, world, { ...IDLE, steer: 1 }, 2);
    // A little short of 180 degrees because the turn takes a moment to spin up.
    expect(state.yaw / DEG).toBeGreaterThan(config.tank.turnRate * 2 - 10);
    expect(state.yaw / DEG).toBeLessThanOrEqual(config.tank.turnRate * 2);
    expect(state.x).toBeCloseTo(48);
    expect(state.z).toBeCloseTo(30);
  });

  it('drives where it is facing', () => {
    const world = flatWorld();
    // Yaw +90 degrees faces +X, the tank's left when it faced +Z.
    const state = tankOn(world, 30, 48, 90 * DEG);
    drive(state, world, AHEAD, 2);
    expect(state.x).toBeGreaterThan(40);
    expect(state.z).toBeCloseTo(48);
  });
});

describe('tank and terrain', () => {
  it('climbs a one-block ledge', () => {
    const world = flatWorld((w) => raise(w, 0, 40, 95, 95, 1));
    const state = tankOn(world);
    drive(state, world, AHEAD, 4);
    expect(state.z).toBeGreaterThan(50);
    expect(state.y).toBe(GROUND + 1);
    expect(state.slopeZ).toBeCloseTo(0);
  });

  it('tilts nose up while it climbs', () => {
    const world = flatWorld((w) => raise(w, 0, 40, 95, 95, 1));
    const state = tankOn(world);
    let steepest = 0;
    drive(state, world, AHEAD, 4, () => (steepest = Math.max(steepest, state.displaySlopeZ)));
    expect(steepest).toBeGreaterThan(0.05);
    expect(state.displaySlopeZ).toBeCloseTo(0, 1);
  });

  it('is stopped by a two-block wall', () => {
    const world = flatWorld((w) => raise(w, 0, 40, 95, 42, 2));
    const state = tankOn(world);
    let hardestImpact = 0;
    drive(state, world, AHEAD, 4, () => (hardestImpact = Math.max(hardestImpact, state.impact)));
    // Nose (3 blocks ahead of centre, less the collision inset) stops at the wall face.
    expect(state.z).toBeLessThan(40 - config.tank.length / 2 + config.tank.collisionInset + 0.01);
    expect(state.z).toBeGreaterThan(36);
    expect(state.y).toBe(GROUND);
    // Hit the wall at close to full speed, once; after that it is only leaning on it.
    expect(hardestImpact).toBeGreaterThan(config.tank.topSpeed * 0.8);
    expect(Math.abs(state.speed)).toBeLessThan(2);
  });

  it('is stopped by a single block-wide post, wherever it meets the hull', () => {
    for (const postX of [46.2, 47, 48, 49, 49.8]) {
      const world = flatWorld((w) => raise(w, Math.floor(postX), 40, Math.floor(postX), 40, 4));
      const state = tankOn(world);
      drive(state, world, AHEAD, 4);
      expect(state.z, `post at x=${postX}`).toBeLessThan(40);
    }
  });

  it('is stopped by a post when approaching at any angle', () => {
    for (let degrees = 0; degrees < 360; degrees += 15) {
      const world = flatWorld((w) => raise(w, 48, 48, 48, 48, 4));
      const yaw = degrees * DEG;
      // Start 14 blocks away, aimed straight at the post.
      const state = tankOn(world, 48.5 - Math.sin(yaw) * 14, 48.5 - Math.cos(yaw) * 14, yaw);
      drive(state, world, AHEAD, 4);
      const distance = Math.hypot(state.x - 48.5, state.z - 48.5);
      expect(distance, `heading ${degrees}`).toBeGreaterThan(2.5);
      expect(
        isBlocked(world, state.x, state.z, state.yaw, state.y, state.slopeX, state.slopeZ),
      ).toBe(false);
    }
  });

  it('slides along a wall it meets at an angle instead of sticking', () => {
    const world = flatWorld((w) => raise(w, 0, 50, 95, 52, 3));
    const state = tankOn(world, 30, 30, 35 * DEG);
    drive(state, world, AHEAD, 5);
    expect(state.z).toBeLessThan(50);
    // Kept moving sideways along the wall after reaching it.
    expect(state.x).toBeGreaterThan(50);
  });

  it('can turn away from a wall its nose is pressed against', () => {
    const world = flatWorld((w) => raise(w, 0, 40, 95, 42, 3));
    const state = tankOn(world);
    drive(state, world, AHEAD, 3);
    expect(state.z).toBeLessThan(40);
    // Keep the throttle down and steer: it should come round and drive off along the wall.
    drive(state, world, { ...AHEAD, steer: 1 }, 1.5);
    drive(state, world, AHEAD, 2);
    expect(state.yaw / DEG).toBeGreaterThan(60);
    expect(Math.hypot(state.x - 48, 0)).toBeGreaterThan(8);
    expect(isBlocked(world, state.x, state.z, state.yaw, state.y, state.slopeX, state.slopeZ)).toBe(
      false,
    );
  });

  it('passes under an overhang higher than itself, and is stopped by a lower one', () => {
    const beam = (bottom: number) => (w: World) => {
      for (let x = 0; x < 96; x++) w.setBlock(x, GROUND + bottom, 42, Block.Concrete);
    };
    const high = flatWorld(beam(config.tank.height));
    const passing = tankOn(high);
    drive(passing, high, AHEAD, 4);
    expect(passing.z).toBeGreaterThan(50);

    const low = flatWorld(beam(config.tank.height - 1));
    const stopped = tankOn(low);
    drive(stopped, low, AHEAD, 4);
    expect(stopped.z).toBeLessThan(42);
  });

  it('climbs a staircase of one-block steps', () => {
    const world = flatWorld((w) => {
      for (let step = 0; step < 10; step++) raise(w, 0, 40 + step * 2, 95, 95, step + 1);
    });
    const state = tankOn(world);
    drive(state, world, AHEAD, 8);
    expect(state.y).toBe(GROUND + 10);
    expect(state.z).toBeGreaterThan(62);
  });

  it('climbs more slowly than it drives on the flat', () => {
    const world = flatWorld((w) => {
      for (let step = 0; step < 30; step++) raise(w, 0, 20 + step * 2, 95, 95, step + 1);
    });
    const state = tankOn(world, 48, 10);
    let slowestOnSlope = Infinity;
    drive(state, world, AHEAD, 3, () => {
      if (state.z > 30) slowestOnSlope = Math.min(slowestOnSlope, state.speed);
    });
    expect(slowestOnSlope).toBeLessThan(config.tank.topSpeed * 0.9);
    expect(slowestOnSlope).toBeGreaterThan(config.tank.topSpeed * 0.4);
  });

  it('follows steps down without leaving the ground', () => {
    const world = flatWorld((w) => {
      for (let step = 0; step < 6; step++) raise(w, 0, 0, 95, 40 - step * 2, step + 1);
    });
    // Starts on the top of the stairs (z < 30) and drives down them.
    const state = tankOn(world, 48, 20);
    expect(state.y).toBe(GROUND + 6);
    let leftGround = false;
    drive(state, world, AHEAD, 5, () => (leftGround ||= !state.grounded));
    expect(state.y).toBe(GROUND);
    expect(leftGround).toBe(false);
  });

  it('falls off a ledge under gravity and lands', () => {
    const world = flatWorld((w) => raise(w, 0, 0, 95, 40, 8));
    const state = tankOn(world, 48, 30);
    expect(state.y).toBe(GROUND + 8);
    let airborneSteps = 0;
    let lowest = Infinity;
    drive(state, world, AHEAD, 4, () => {
      if (!state.grounded) airborneSteps++;
      lowest = Math.min(lowest, state.y);
    });
    expect(airborneSteps).toBeGreaterThan(10);
    expect(state.grounded).toBe(true);
    expect(state.y).toBe(GROUND);
    expect(lowest).toBe(GROUND);
    expect(state.verticalSpeed).toBe(0);
  });

  it('barely tilts when only one corner hangs over a hole', () => {
    const world = flatWorld((w) => {
      for (let x = 50; x < 60; x++) for (let z = 33; z < 43; z++) w.fillColumn(x, z, 1, GROUND, 0);
    });
    // The front-left corner (+X, +Z) is over the pit; the rest is on solid ground.
    const state = tankOn(world, 48.5, 30.5);
    expect(state.y).toBeGreaterThanOrEqual(GROUND);
    expect(state.y).toBeLessThan(GROUND + 0.25);
    expect(Math.abs(state.slopeX)).toBeLessThan(0.1);
    expect(Math.abs(state.slopeZ)).toBeLessThan(0.1);
  });

  it('tips over a cliff edge no further than its tilt limit, then falls', () => {
    const world = flatWorld((w) => raise(w, 0, 0, 95, 40, 8));
    const state = tankOn(world, 48, 30);
    const limit = Math.tan(config.tank.maxTilt * DEG);
    let levelWithCentreOnTop = true;
    let steepestWhileGrounded = 0;
    drive(state, world, AHEAD, 4, () => {
      // Until the middle of the hull nears the edge (z = 41) it stays flat on top. The
      // ground is sampled every 0.6 blocks or so, so it may start to tip that much early.
      if (state.z < 40.3 && (state.slopeZ !== 0 || state.y !== GROUND + 8)) {
        levelWithCentreOnTop = false;
      }
      if (state.grounded && state.y > GROUND + 4) {
        steepestWhileGrounded = Math.min(steepestWhileGrounded, state.slopeZ);
      }
    });
    expect(levelWithCentreOnTop).toBe(true);
    expect(steepestWhileGrounded).toBeLessThan(-0.5);
    expect(steepestWhileGrounded).toBeGreaterThanOrEqual(-limit - 1e-9);
    expect(state.y).toBe(GROUND);
    expect(state.slopeZ).toBe(0);
  });

  /** A stepped pyramid like the generator's: each layer one block in from the one below. */
  function pyramid(world: World, x0: number, z0: number, size: number): void {
    for (let layer = 0; layer * 2 < size; layer++) {
      for (let z = z0 + layer; z < z0 + size - layer; z++) {
        for (let x = x0 + layer; x < x0 + size - layer; x++) {
          world.setBlock(x, GROUND + layer, z, Block.Sand);
        }
      }
    }
  }

  /** Smallest gap between the underside and the ground, along the centre line of each half of the hull. */
  function clearance(state: TankState, world: World): { front: number; rear: number } {
    const gapAt = (localZ: number): number => {
      const x = Math.floor(state.x + localZ * Math.sin(state.yaw));
      const z = Math.floor(state.z + localZ * Math.cos(state.yaw));
      return state.y + state.slopeZ * localZ - world.surfaceHeight(x, z);
    };
    let front = Infinity;
    let rear = Infinity;
    for (let localZ = 0.1; localZ <= 2.8; localZ += 0.1) {
      front = Math.min(front, gapAt(localZ));
      rear = Math.min(rear, gapAt(-localZ));
    }
    return { front, rear };
  }

  it('lies along the face of a pyramid with both ends on the steps', () => {
    const world = flatWorld((w) => pyramid(w, 33, 40, 31));
    const state = tankOn(world, 48, 30);
    let samples = 0;
    drive(state, world, AHEAD, 6, () => {
      // Well onto the face, and short of the top (z = 55.5, at GROUND + 16).
      if (state.z < 44 || state.z > 51) return;
      samples++;
      expect(state.grounded).toBe(true);
      // The face rises one block per block.
      expect(state.slopeZ).toBeGreaterThan(0.9);
      expect(state.slopeZ).toBeLessThan(1.15);
      const { front, rear } = clearance(state, world);
      // Resting on the step edges at both ends: not floating, and not sunk in.
      expect(front).toBeLessThan(0.4);
      expect(rear).toBeLessThan(0.4);
      expect(Math.min(front, rear)).toBeGreaterThan(-0.4);
    });
    expect(samples).toBeGreaterThan(30);
    // Over the top and down the far side, back onto the flat.
    expect(state.z).toBeGreaterThan(72);
    expect(state.y).toBe(GROUND);
  });

  it('see-saws over the top of a pyramid instead of hovering', () => {
    const world = flatWorld((w) => pyramid(w, 33, 40, 31));
    const state = tankOn(world, 48, 30);
    let noseUp = false;
    let noseDown = false;
    let highest = 0;
    drive(state, world, AHEAD, 6, () => {
      if (Math.abs(state.z - 55.5) > 3) return;
      highest = Math.max(highest, state.y);
      if (state.slopeZ > 0.5) noseUp = true;
      if (state.slopeZ < -0.5) noseDown = true;
      // Whichever way it leans, the end that is down is on the pyramid.
      const { front, rear } = clearance(state, world);
      expect(Math.min(front, rear)).toBeLessThan(0.6);
    });
    expect(noseUp).toBe(true);
    expect(noseDown).toBe(true);
    // The top block is at GROUND + 16; the hull never rises clear of it.
    expect(highest).toBeLessThanOrEqual(GROUND + 16);
  });

  it('crosses a pyramid diagonally without floating', () => {
    const world = flatWorld((w) => pyramid(w, 33, 33, 31));
    const state = tankOn(world, 28, 28, 45 * DEG);
    let samples = 0;
    drive(state, world, AHEAD, 3, () => {
      if (state.x < 38 || state.x > 45) return;
      samples++;
      const { front, rear } = clearance(state, world);
      expect(front).toBeLessThan(0.6);
      expect(rear).toBeLessThan(0.6);
    });
    expect(samples).toBeGreaterThan(20);
  });

  it('stays level with its tail over a drop while its middle is on solid ground', () => {
    const world = flatWorld((w) => raise(w, 0, 40, 95, 95, 6));
    // On the raised ground, backed up so the rear 2.5 blocks hang over the edge at z = 40.
    const state = tankOn(world, 48, 40.5);
    expect(state.y).toBe(GROUND + 6);
    expect(state.slopeZ).toBe(0);
    expect(state.slopeX).toBe(0);
  });

  it('rides up over a bump under the middle of the hull', () => {
    const world = flatWorld((w) => raise(w, 47, 40, 48, 41, 1));
    const state = tankOn(world);
    let highest = 0;
    drive(state, world, AHEAD, 3, () => (highest = Math.max(highest, state.y)));
    // Lifted onto the bump (tilting a little as it crosses), then back down.
    expect(highest).toBeGreaterThanOrEqual(GROUND + 1);
    expect(highest).toBeLessThan(GROUND + 1.3);
    expect(state.y).toBe(GROUND);
    expect(state.z).toBeGreaterThan(50);
  });

  it('cannot leave the world', () => {
    const world = flatWorld();
    const state = tankOn(world, 48, 80);
    drive(state, world, { ...AHEAD, boost: true }, 4);
    expect(state.z).toBeLessThan(world.sizeZ - config.tank.length / 2 + config.tank.collisionInset);
    expect(state.z).toBeGreaterThan(world.sizeZ - 5);
  });

  it('can drive out if blocks appear on top of it', () => {
    const world = flatWorld();
    const state = tankOn(world);
    raise(world, 47, 29, 49, 31, 3);
    expect(isBlocked(world, state.x, state.z, state.yaw, state.y, 0, 0)).toBe(true);
    drive(state, world, AHEAD, 2);
    expect(state.z).toBeGreaterThan(35);
  });

  /** A bank rising one block every two, with a two-block slab of concrete over it that it runs up into. */
  function bankUnderSlab(world: World): void {
    for (let step = 0; step < 8; step++) raise(world, 0, 40 + step * 2, 95, 95, step + 1);
    for (let z = 44; z < 90; z++) {
      for (let x = 30; x < 66; x++) {
        world.setBlock(x, GROUND + 6, z, Block.Concrete);
        world.setBlock(x, GROUND + 7, z, Block.Concrete);
      }
    }
  }

  function overlaps(state: TankState, world: World): boolean {
    const { x, z, yaw, y, slopeX, slopeZ } = state;
    return isBlocked(world, x, z, yaw, y, slopeX, slopeZ);
  }

  it('is stopped by a ceiling that rising ground lifts it into, and can back out', () => {
    for (const boost of [false, true]) {
      const world = flatWorld(bankUnderSlab);
      const state = tankOn(world, 48, 30);
      drive(state, world, { ...AHEAD, boost }, 4, () => {
        expect(overlaps(state, world)).toBe(false);
      });
      expect(state.z).toBeGreaterThan(42);
      expect(state.y).toBeLessThan(GROUND + 6);
      drive(state, world, { ...IDLE, throttle: -1 }, 3);
      expect(state.z).toBeLessThan(38);
    }
  });

  it('can only leave the way it came when its nose ends up inside something solid', () => {
    const world = flatWorld();
    const state = tankOn(world);
    // A thick block of concrete over the front of the hull.
    raise(world, 30, 32, 66, 60, 6);
    expect(overlaps(state, world)).toBe(true);
    drive(state, world, AHEAD, 3);
    expect(state.z).toBeLessThan(30.5);
    drive(state, world, { ...IDLE, throttle: -1 }, 2);
    expect(overlaps(state, world)).toBe(false);
    expect(state.z).toBeLessThan(28);
  });

  it('is not tipped up into a ceiling when the ground goes from under one end', () => {
    const world = flatWorld((w) => {
      for (let z = 20; z < 45; z++) {
        for (let x = 40; x < 57; x++) w.setBlock(x, GROUND + 2, z, Block.Concrete);
      }
    });
    const state = tankOn(flatWorld());
    const crater = (bottom: number) => {
      for (let z = 20; z < 31; z++) {
        for (let x = 40; x < 57; x++) world.fillColumn(x, z, bottom, GROUND, Block.Air);
      }
    };
    crater(GROUND - 5);
    drive(state, world, IDLE, 2, () => expect(overlaps(state, world)).toBe(false));
    // With the rest of the ground gone too there is nothing left to hold it up.
    for (let z = 31; z < 45; z++) {
      for (let x = 40; x < 57; x++) world.fillColumn(x, z, GROUND - 5, GROUND, Block.Air);
    }
    drive(state, world, IDLE, 2, () => expect(overlaps(state, world)).toBe(false));
    expect(state.y).toBe(GROUND - 5);
    expect(state.grounded).toBe(true);
  });

  it('lands on top of a building rather than inside it when placed there', () => {
    const world = flatWorld((w) => {
      // A hollow box with a roof.
      for (let x = 40; x <= 56; x++) {
        for (let z = 40; z <= 56; z++) {
          const edge = x === 40 || x === 56 || z === 40 || z === 56;
          for (let y = GROUND; y < GROUND + 6; y++) {
            if (edge || y === GROUND + 5) w.setBlock(x, y, z, Block.Brick);
          }
        }
      }
    });
    expect(tankOn(world, 48, 48).y).toBe(GROUND + 6);
  });

  it('never sinks into the generated terrain on a long drive', () => {
    const { world, spawn } = generateWorld(config);
    const state = tankOn(world, spawn.x, spawn.z, 200 * DEG);
    let worstSink = 0;
    let moved = 0;
    // Wander for a minute: mostly forward, with long slow turns.
    for (let i = 0; i < 3600; i++) {
      const before = { x: state.x, z: state.z };
      const steer = Math.floor(i / 240) % 3 === 0 ? 1 : 0;
      stepTank(state, { throttle: 1, steer, boost: false }, world, STEP);
      moved += Math.hypot(state.x - before.x, state.z - before.z);
      const groundUnderCentre = world.surfaceHeight(Math.floor(state.x), Math.floor(state.z));
      // Under a tree or a roof the surface is above the tank; only count solid ground below it.
      if (groundUnderCentre <= state.y + config.tank.maxStep) {
        worstSink = Math.max(worstSink, groundUnderCentre - state.y);
      }
      expect(Number.isFinite(state.x + state.y + state.z + state.yaw)).toBe(true);
    }
    // The hull lies on the ground under its probes. Going up a flight of steps, as a road up a
    // hill is, the lip of a step between two probes stands a little proud of it for a moment.
    expect(worstSink).toBeLessThan(0.25);
    expect(moved).toBeGreaterThan(150);
  });
});

describe('respawn', () => {
  it('finds level ground away from a pit the tank is in', () => {
    const world = flatWorld((w) => {
      for (let x = 40; x < 56; x++) for (let z = 40; z < 56; z++) w.fillColumn(x, z, 4, GROUND, 0);
    });
    const spot = findRespawnSpot(world, 48, 48);
    expect(spot).not.toBeNull();
    const state = tankOn(world, spot!.x, spot!.z);
    expect(state.y).toBe(GROUND);
    expect(Math.hypot(spot!.x - 48, spot!.z - 48)).toBeGreaterThanOrEqual(
      config.tank.respawnMinDistance - 1,
    );
  });

  it('gives up when nothing is level', () => {
    // A field of alternating tall and short columns: nowhere flat enough.
    const world = flatWorld((w) => {
      for (let z = 0; z < 96; z++)
        for (let x = (z % 2) * 2; x < 96; x += 4) raise(w, x, z, x, z, 5);
    });
    expect(findRespawnSpot(world, 48, 48)).toBeNull();
  });

  it('takes the land itself, not a roof or the top of a stack', () => {
    // Sheet roofing a block thick over everything but one corner: level, open, and not ground.
    const world = flatWorld((w) => {
      for (let z = 0; z < w.sizeZ; z++) {
        for (let x = 0; x < w.sizeX; x++) {
          if (x < 64 || z < 64) w.setBlock(x, GROUND, z, Block.Sheet);
        }
      }
    });
    const spot = findRespawnSpot(world, 30, 30);
    expect(spot).not.toBeNull();
    expect(Math.min(spot!.x, spot!.z)).toBeGreaterThan(64);
    expect(tankOn(world, spot!.x, spot!.z).y).toBe(GROUND);
    // Paving is ground as much as earth and rock are.
    const paved = flatWorld((w) => {
      for (let z = 0; z < w.sizeZ; z++) {
        for (let x = 0; x < w.sizeX; x++) w.setBlock(x, GROUND - 1, z, Block.Asphalt);
      }
    });
    const near = findRespawnSpot(paved, 30, 30);
    expect(Math.hypot(near!.x - 30, near!.z - 30)).toBeLessThan(config.tank.respawnMinDistance + 2);
  });

  it('takes dry land, not the bed of the sea', () => {
    // Sea over the near half of the world, its bed as level as the land.
    const world = flatWorld((w) => {
      for (let z = 0; z < 48; z++) {
        for (let x = 0; x < w.sizeX; x++) w.fillColumn(x, z, GROUND - 6, GROUND, Block.Air);
      }
    });
    const onTheBed = findRespawnSpot(world, 48, 20);
    expect(onTheBed!.z).toBeLessThan(40);
    world.waterLevel = GROUND - 2;
    const spot = findRespawnSpot(world, 48, 20);
    expect(spot).not.toBeNull();
    expect(spot!.z).toBeGreaterThan(48);
    expect(tankOn(world, spot!.x, spot!.z).y).toBe(GROUND);
  });
});

describe('recoil', () => {
  /** The corners of the patch of ground the tracks rest on, as drawn, in the world. */
  function underside(tank: Tank): THREE.Vector3[] {
    const across = config.tank.width / 2;
    tank.render(1);
    return [-1, 1].flatMap((side) =>
      [-1, 1].map((end) =>
        tank.group.localToWorld(new THREE.Vector3(side * across, 0, end * tank.groundReach)),
      ),
    );
  }

  it('rocks the hull without pushing the tracks into the ground', () => {
    const world = flatWorld();
    // Straight ahead, off to one side, and several shots on top of each other.
    for (const [turretYaw, shots] of [
      [0, 1],
      [70 * DEG, 1],
      [180 * DEG, 4],
    ]) {
      const tank = new Tank(new THREE.Scene());
      tank.place(world, 48, 48, 30 * DEG);
      tank.turretYaw = turretYaw;
      const rest = underside(tank);
      for (let i = 0; i < shots; i++) tank.recoil(config.megaBomb.kick);
      const rocked = underside(tank);
      const drops = rocked.map((corner, i) => rest[i].y - corner.y);
      // No corner sinks, one stays where it was, and the far side lifts.
      expect(Math.max(...drops)).toBeCloseTo(0, 6);
      expect(Math.min(...drops)).toBeLessThan(-0.2);
    }
  });

  it('needs no lift when the hull is not rocked', () => {
    expect(rockLift(0.2, -0.1, 0.2, -0.1, 2, 3)).toBe(0);
  });
});

describe('turret', () => {
  const scene = () => new THREE.Scene();
  const world = flatWorld();

  function aimFor(tank: Tank, point: THREE.Vector3, seconds: number, on = world): void {
    for (let i = 0; i < Math.round(seconds / STEP); i++) tank.update(IDLE, point, on, STEP);
    tank.render(1);
  }

  it('turns towards the aim point at a limited rate', () => {
    const tank = new Tank(scene());
    tank.place(world, 48, 48, 0);
    // Directly to the tank's left (+X), level with the turret.
    const target = new THREE.Vector3(88, GROUND + 1.5, 48);
    aimFor(tank, target, 0.25);
    expect(tank.turretYaw / DEG).toBeCloseTo(config.tank.turretTurnRate * 0.25, 0);
    aimFor(tank, target, 2);
    expect(tank.turretYaw / DEG).toBeCloseTo(90, 0);
  });

  it('takes the short way round', () => {
    const tank = new Tank(scene());
    tank.place(world, 48, 48, 0);
    aimFor(tank, new THREE.Vector3(8, GROUND + 1.5, 47), 0.2);
    expect(tank.turretYaw).toBeLessThan(0);
  });

  it('lays the gun so that a shell passes through the target', () => {
    const tank = new Tank(scene());
    tank.place(world, 48, 48, 30 * DEG);
    for (const target of [
      new THREE.Vector3(20, GROUND + 14, 75),
      new THREE.Vector3(70, GROUND + 3, 10),
    ]) {
      aimFor(tank, target, 4);
      const muzzle = tank.getMuzzlePosition(new THREE.Vector3());
      const direction = tank.getBarrelDirection(new THREE.Vector3());
      // The gun points above the straight line to the target, to allow for the drop.
      const straight = target.clone().sub(muzzle).normalize();
      expect(direction.y).toBeGreaterThan(straight.y);

      const { shellSpeed, shellGravity } = config.cannon;
      const shell = {
        x: muzzle.x,
        y: muzzle.y,
        z: muzzle.z,
        velocityX: direction.x * shellSpeed,
        velocityY: direction.y * shellSpeed,
        velocityZ: direction.z * shellSpeed,
      };
      const range = Math.hypot(target.x - muzzle.x, target.z - muzzle.z);
      let nearest = Infinity;
      for (let i = 0; i < 2000; i++) {
        stepShell(world, shell, shellGravity, STEP / 16);
        nearest = Math.min(
          nearest,
          target.distanceTo(new THREE.Vector3(shell.x, shell.y, shell.z)),
        );
        if (Math.hypot(shell.x - muzzle.x, shell.z - muzzle.z) > range + 1) break;
      }
      // Within a third of a block; the blast is ten times that.
      expect(nearest).toBeLessThan(0.35);
    }
  });

  it('lobs a mortar bomb high so that it comes down on the target', () => {
    const tank = new Tank(scene());
    tank.place(world, 48, 48, 30 * DEG);
    tank.weapon = config.mortar;
    const { shellSpeed, shellGravity } = config.mortar;
    for (const target of [
      new THREE.Vector3(48, GROUND, 90),
      new THREE.Vector3(80, GROUND + 6, 30),
    ]) {
      aimFor(tank, target, 4);
      expect(tank.barrelPitch / DEG).toBeGreaterThan(config.tank.lobMinPitch);
      expect(tank.barrelPitch / DEG).toBeLessThan(config.tank.lobMaxPitch);
      const muzzle = tank.getMuzzlePosition(new THREE.Vector3());
      const direction = tank.getBarrelDirection(new THREE.Vector3());
      const shell = {
        x: muzzle.x,
        y: muzzle.y,
        z: muzzle.z,
        velocityX: direction.x * shellSpeed,
        velocityY: direction.y * shellSpeed,
        velocityZ: direction.z * shellSpeed,
      };
      let nearest = Infinity;
      let highest = 0;
      for (let i = 0; i < 8000 && shell.y > 0; i++) {
        shell.x += shell.velocityX * (STEP / 16);
        shell.y += shell.velocityY * (STEP / 16);
        shell.z += shell.velocityZ * (STEP / 16);
        shell.velocityY -= shellGravity * (STEP / 16);
        highest = Math.max(highest, shell.y);
        nearest = Math.min(
          nearest,
          target.distanceTo(new THREE.Vector3(shell.x, shell.y, shell.z)),
        );
      }
      // A real lob: well above the target on the way.
      expect(highest).toBeGreaterThan(target.y + 15);
      // Within a block; the crater is five across.
      expect(nearest).toBeLessThan(1);
    }
  });

  it('holds the mortar at the angle that throws furthest when the target is out of range', () => {
    const tank = new Tank(scene());
    tank.place(world, 48, 48, 0);
    tank.weapon = config.mortar;
    aimFor(tank, new THREE.Vector3(48, GROUND, 180), 4);
    expect(tank.barrelPitch / DEG).toBeGreaterThanOrEqual(config.tank.lobMinPitch);
    expect(tank.barrelPitch / DEG).toBeLessThan(config.tank.lobMinPitch + 4);
  });

  it('swings the barrel into the range of a newly selected weapon', () => {
    const tank = new Tank(scene());
    tank.place(world, 48, 48, 0);
    const idle = { throttle: 0, steer: 0, boost: false };
    const keys = { turn: 0, raise: 0 };
    tank.weapon = config.mortar;
    for (let i = 0; i < 120; i++) tank.update(idle, keys, world, STEP);
    expect(tank.barrelPitch / DEG).toBeCloseTo(config.tank.lobMinPitch);
    // The keys move it within the mortar's limits only.
    keys.raise = -1;
    for (let i = 0; i < 60; i++) tank.update(idle, keys, world, STEP);
    expect(tank.barrelPitch / DEG).toBeCloseTo(config.tank.lobMinPitch);
    keys.raise = 1;
    for (let i = 0; i < 600; i++) tank.update(idle, keys, world, STEP);
    expect(tank.barrelPitch / DEG).toBeCloseTo(config.tank.lobMaxPitch);
    // Back to the cannon: down to what it allows, with no key held.
    keys.raise = 0;
    tank.weapon = config.cannon;
    for (let i = 0; i < 120; i++) tank.update(idle, keys, world, STEP);
    expect(tank.barrelPitch / DEG).toBeCloseTo(config.tank.barrelMaxPitch);
  });

  it('can say where the gun will point before it has swung round', () => {
    // On a slope, across it, so the hull is tilted both ways.
    const slope = flatWorld((w) => {
      for (let z = 30; z < 90; z++) raise(w, 20, z, 76, z, Math.floor((z - 30) / 3));
    });
    for (const weapon of [config.cannon, config.mortar]) {
      const tank = new Tank(scene());
      tank.place(slope, 48, 48, 40 * DEG);
      tank.weapon = weapon;
      for (let i = 0; i < 120; i++) tank.update(IDLE, null, slope, STEP);
      expect(Math.abs(tank.state.displaySlopeZ)).toBeGreaterThan(0.1);
      const target = new THREE.Vector3(70, tank.state.y + 9, 80);
      const muzzle = new THREE.Vector3();
      const direction = new THREE.Vector3();
      const yawBefore = tank.turretYaw;
      tank.layOn(target, muzzle, direction);
      // Nothing has moved yet.
      expect(tank.turretYaw).toBe(yawBefore);
      aimFor(tank, target, 10, slope);
      expect(muzzle.distanceTo(tank.getMuzzlePosition(new THREE.Vector3()))).toBeLessThan(1e-3);
      expect(direction.angleTo(tank.getBarrelDirection(new THREE.Vector3()))).toBeLessThan(1e-3);
    }
  });

  it('keeps the barrel within its elevation limits', () => {
    const tank = new Tank(scene());
    tank.place(world, 48, 48, 0);
    aimFor(tank, new THREE.Vector3(48, GROUND + 80, 52), 4);
    expect(tank.barrelPitch / DEG).toBeCloseTo(config.tank.barrelMaxPitch);
    aimFor(tank, new THREE.Vector3(48, GROUND - 40, 52), 4);
    expect(tank.barrelPitch / DEG).toBeCloseTo(config.tank.barrelMinPitch);
  });

  it('holds its aim on a target while the hull turns underneath it', () => {
    const tank = new Tank(scene());
    tank.place(world, 48, 48, 0);
    const target = new THREE.Vector3(48, GROUND + 1.5, 90);
    aimFor(tank, target, 1);
    for (let i = 0; i < 120; i++) tank.update({ ...IDLE, steer: 1 }, target, world, STEP);
    tank.render(1);
    const muzzle = tank.getMuzzlePosition(new THREE.Vector3());
    const direction = tank.getBarrelDirection(new THREE.Vector3());
    expect(direction.dot(target.clone().sub(muzzle).normalize())).toBeGreaterThan(0.995);
  });

  it('draws the hull facing along its yaw', () => {
    const tank = new Tank(scene());
    tank.place(world, 48, 48, 90 * DEG);
    tank.render(1);
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(tank.group.quaternion);
    expect(forward.x).toBeCloseTo(1);
    expect(forward.z).toBeCloseTo(0);
  });
});

describe('keyboard aim', () => {
  const scene = () => new THREE.Scene();
  const world = flatWorld();

  function hold(tank: Tank, controls: typeof IDLE, turn: number, raise: number, seconds: number) {
    for (let i = 0; i < Math.round(seconds / STEP); i++) {
      tank.update(controls, { turn, raise }, world, STEP);
    }
    tank.render(1);
  }

  it('turns the turret and raises the barrel while keys are held', () => {
    const tank = new Tank(scene());
    tank.place(world, 48, 48, 0);
    hold(tank, IDLE, 1, 1, 0.5);
    expect(tank.turretYaw / DEG).toBeCloseTo(config.controls.keyAimTurnRate * 0.5);
    expect(tank.barrelPitch / DEG).toBeCloseTo(config.controls.keyAimPitchRate * 0.5);
    hold(tank, IDLE, -1, -1, 0.5);
    expect(tank.turretYaw / DEG).toBeCloseTo(0);
    expect(tank.barrelPitch / DEG).toBeCloseTo(0);
  });

  it('stops the barrel at its elevation limits', () => {
    const tank = new Tank(scene());
    tank.place(world, 48, 48, 0);
    hold(tank, IDLE, 0, 1, 5);
    expect(tank.barrelPitch / DEG).toBeCloseTo(config.tank.barrelMaxPitch);
    hold(tank, IDLE, 0, -1, 5);
    expect(tank.barrelPitch / DEG).toBeCloseTo(config.tank.barrelMinPitch);
  });

  it('keeps the turret fixed on the hull, so the gun turns with the tank', () => {
    const tank = new Tank(scene());
    tank.place(world, 48, 48, 0);
    hold(tank, IDLE, 1, 0, 0.5);
    const turret = tank.turretYaw;
    hold(tank, { ...IDLE, steer: 1 }, 0, 0, 1);
    expect(tank.turretYaw).toBe(turret);
    expect(tank.getGunYaw()).toBeCloseTo(tank.state.yaw + turret);
    const direction = tank.getBarrelDirection(new THREE.Vector3());
    expect(Math.atan2(direction.x, direction.z)).toBeCloseTo(tank.getGunYaw());
  });

  it('centres the turret on request, the short way round, until a key interrupts', () => {
    const tank = new Tank(scene());
    tank.place(world, 48, 48, 0);
    hold(tank, IDLE, -1, 1, 4);
    expect(tank.turretYaw / DEG).toBeCloseTo(-240);
    tank.centerTurret();
    hold(tank, IDLE, 0, 0, 0.1);
    // -240 degrees is 120 degrees to the left of straight ahead, so it carries on round.
    expect(tank.turretYaw / DEG).toBeLessThan(-240);
    hold(tank, IDLE, 0, 0, 3);
    expect(Math.cos(tank.turretYaw)).toBeCloseTo(1);
    expect(tank.barrelPitch).toBe(0);

    hold(tank, IDLE, 1, 0, 1);
    tank.centerTurret();
    hold(tank, IDLE, 0, 0, 0.1);
    const interruptedAt = tank.turretYaw;
    hold(tank, IDLE, 1, 0, STEP);
    hold(tank, IDLE, 0, 0, 1);
    expect(tank.turretYaw).toBeGreaterThan(interruptedAt);
  });

  it('raises the barrel by itself for a range it is given, and leaves the turret to the keys', () => {
    const tank = new Tank(scene());
    tank.place(world, 48, 48, 0);
    const far = new THREE.Vector3(48, tank.state.y + 14, 48 + 30);
    for (let i = 0; i < Math.round(2 / STEP); i++)
      tank.update(IDLE, { turn: 1, raise: 0 }, world, STEP, far);
    // Up towards the point, which is well above the tank...
    expect(tank.barrelPitch / DEG).toBeGreaterThan(15);
    // ...while the turret went where the key sent it, not round to the point.
    expect(tank.turretYaw / DEG).toBeCloseTo(config.controls.keyAimTurnRate * 2);

    // Raising by hand takes the barrel over while the key is down.
    const before = tank.barrelPitch;
    for (let i = 0; i < Math.round(0.2 / STEP); i++)
      tank.update(IDLE, { turn: 0, raise: -1 }, world, STEP, far);
    expect(tank.barrelPitch / DEG).toBeCloseTo(
      before / DEG - config.controls.keyAimPitchRate * 0.2,
    );
  });

  it('centres the turret but not the barrel while the barrel is setting itself', () => {
    const tank = new Tank(scene());
    tank.place(world, 48, 48, 0);
    hold(tank, IDLE, 1, 0, 1);
    const high = new THREE.Vector3(48, tank.state.y + 14, 48 + 30);
    tank.centerTurret();
    for (let i = 0; i < Math.round(3 / STEP); i++)
      tank.update(IDLE, { turn: 0, raise: 0 }, world, STEP, high);
    expect(Math.cos(tank.turretYaw)).toBeCloseTo(1);
    expect(tank.barrelPitch / DEG).toBeGreaterThan(15);
  });
});

describe('tracks', () => {
  /** How far forward each link of the left and right track is drawn. */
  function linkPositions(tank: Tank): { left: number[]; right: number[] } {
    // The links are the first instanced part of the model.
    const instanced: THREE.InstancedMesh[] = [];
    tank.group.traverse((part) => {
      if (part instanceof THREE.InstancedMesh) instanced.push(part);
    });
    const links = instanced[0];
    if (!links) throw new Error('no track links');
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const left: number[] = [];
    const right: number[] = [];
    for (let i = 0; i < links.count; i++) {
      links.getMatrixAt(i, matrix);
      position.setFromMatrixPosition(matrix);
      (position.x > 0 ? left : right).push(position.z);
    }
    return { left, right };
  }

  it('run backwards along the ground when the tank drives forwards', () => {
    const world = flatWorld();
    const tank = new Tank(new THREE.Scene());
    tank.place(world, 48, 48, 0);
    tank.render(1);
    const before = linkPositions(tank);
    expect(before.left.length).toBe(before.right.length);
    expect(before.left.length).toBeGreaterThan(16);
    // A short step, so no link moves further than the gap to its neighbour.
    for (let i = 0; i < 3; i++) tank.update({ ...IDLE, throttle: 1 }, null, world, STEP);
    tank.render(1);
    const after = linkPositions(tank);
    // The first link of each track starts on the ground run, under the front road wheel.
    expect(after.left[0]).toBeLessThan(before.left[0]);
    expect(after.right[0]).toBeLessThan(before.right[0]);
  });

  it('run in opposite directions when the tank turns on the spot', () => {
    const world = flatWorld();
    const tank = new Tank(new THREE.Scene());
    tank.place(world, 48, 48, 0);
    tank.render(1);
    const before = linkPositions(tank);
    for (let i = 0; i < 3; i++) tank.update({ ...IDLE, steer: 1 }, null, world, STEP);
    tank.render(1);
    const after = linkPositions(tank);
    // Turning left: the left track runs backwards, so its ground links move forwards.
    expect(after.left[0]).toBeGreaterThan(before.left[0]);
    expect(after.right[0]).toBeLessThan(before.right[0]);
  });
});
