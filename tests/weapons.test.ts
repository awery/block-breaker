import { describe, expect, it } from 'vitest';
import { config, weaponKeys } from '../src/config';
import { launchPitch, stepShell, traceShell, type Shell } from '../src/tank/ballistics';
import { Weapons, WEAPON_COUNT, weaponConfig, weaponNames } from '../src/tank/weapons';
import { Block } from '../src/world/blocks';
import type { VoxelHit } from '../src/world/raycast';
import { World } from '../src/world/world';

const STEP = 1 / 60;
const GROUND = 16;
const SPEED = 80;
const GRAVITY = 20;

/** A 192 x 64 x 192 world with flat ground, plus whatever `build` adds. */
function flatWorld(build?: (world: World) => void): World {
  const world = new World(6, 2, 6);
  for (let z = 0; z < world.sizeZ; z++) {
    for (let x = 0; x < world.sizeX; x++) world.fillColumn(x, z, 0, GROUND, Block.Stone);
  }
  build?.(world);
  return world;
}

/** A shell at a point, fired along +Z at an elevation. */
function shellAt(x: number, y: number, z: number, pitch: number, speed = SPEED): Shell {
  return {
    x,
    y,
    z,
    velocityX: 0,
    velocityY: Math.sin(pitch) * speed,
    velocityZ: Math.cos(pitch) * speed,
  };
}

describe('ballistics', () => {
  it('finds the elevation that lands a shell on a target at any height', () => {
    const world = flatWorld();
    for (const [distance, height] of [
      [20, 0],
      [60, 0],
      [120, 0],
      [80, 12],
      [80, -10],
      [150, 20],
    ]) {
      const pitch = launchPitch(distance, height, SPEED, GRAVITY);
      expect(pitch, `${distance}, ${height}`).not.toBeNull();
      const shell = shellAt(96, 30, 10, pitch ?? 0);
      // Fly it until it has covered the distance, and see how high it is there.
      let previousY = shell.y;
      let previousZ = shell.z;
      while (shell.z < 10 + distance) {
        previousY = shell.y;
        previousZ = shell.z;
        expect(stepShell(world, shell, GRAVITY, STEP)).toBeNull();
      }
      const along = (10 + distance - previousZ) / (shell.z - previousZ);
      const heightThere = previousY + (shell.y - previousY) * along;
      expect(heightThere - 30, `${distance}, ${height}`).toBeCloseTo(height, 1);
    }
  });

  it('aims higher for targets further away, and takes the flatter of the two arcs', () => {
    const near = launchPitch(40, 0, SPEED, GRAVITY) ?? NaN;
    const far = launchPitch(200, 0, SPEED, GRAVITY) ?? NaN;
    expect(near).toBeGreaterThan(0);
    expect(far).toBeGreaterThan(near);
    expect(far).toBeLessThan(Math.PI / 4);
  });

  it('reports targets beyond its range', () => {
    // The furthest a shell can go on the level is speed squared over gravity: 320 blocks.
    expect(launchPitch(319, 0, SPEED, GRAVITY)).not.toBeNull();
    expect(launchPitch(321, 0, SPEED, GRAVITY)).toBeNull();
    expect(launchPitch(100, 400, SPEED, GRAVITY)).toBeNull();
  });

  it('aims straight at the target when there is no gravity', () => {
    expect(launchPitch(10, 10, SPEED, 0)).toBeCloseTo(Math.PI / 4);
  });

  it('follows the same path whatever the step length', () => {
    const world = flatWorld();
    const fine = shellAt(96, 20, 10, 0.2);
    const coarse = shellAt(96, 20, 10, 0.2);
    for (let i = 0; i < 60; i++) stepShell(world, fine, GRAVITY, 1 / 60);
    for (let i = 0; i < 10; i++) stepShell(world, coarse, GRAVITY, 1 / 10);
    expect(coarse.y).toBeCloseTo(fine.y, 6);
    expect(coarse.z).toBeCloseTo(fine.z, 6);
    expect(coarse.velocityY).toBeCloseTo(fine.velocityY, 6);
  });

  it('stops on the face of the first block in the way', () => {
    const world = flatWorld((w) => {
      for (let y = GROUND; y < GROUND + 10; y++) {
        for (let x = 90; x < 102; x++) w.setBlock(x, y, 60, Block.Brick);
      }
    });
    const shell = shellAt(96.5, GROUND + 4.5, 10.5, 0);
    let hit: VoxelHit | null = null;
    for (let i = 0; i < 120 && !hit; i++) hit = stepShell(world, shell, 0, STEP);
    expect(hit).toMatchObject({ x: 96, y: GROUND + 4, z: 60, block: Block.Brick, normalZ: -1 });
    expect(shell.z).toBeCloseTo(60);
    expect(shell.y).toBeCloseTo(GROUND + 4.5);
  });

  it('does not skip a thin wall even at high speed', () => {
    const world = flatWorld((w) => {
      for (let y = GROUND; y < GROUND + 10; y++) w.setBlock(96, y, 100, Block.Glass);
    });
    const shell = shellAt(96.5, GROUND + 2.5, 10.5, 0, 900);
    expect(traceShell(world, shell, 0, STEP, 2)).toBe(true);
    expect(shell.z).toBeCloseTo(100);
  });

  it('traces a lobbed shell to where it comes down', () => {
    const world = flatWorld();
    const pitch = launchPitch(100, 0, SPEED, GRAVITY) ?? 0;
    const shell = shellAt(96, GROUND + 2, 20, pitch);
    expect(traceShell(world, shell, GRAVITY, STEP, 10)).toBe(true);
    expect(shell.y).toBeCloseTo(GROUND);
    // It started 2 blocks up, so it carries a little past 100 blocks.
    expect(shell.z).toBeGreaterThan(120);
    expect(shell.z).toBeLessThan(135);
  });

  it('gives up on a shell that hits nothing', () => {
    const world = flatWorld();
    const shell = shellAt(96, 40, 20, Math.PI / 2 - 0.01);
    expect(traceShell(world, shell, 0, STEP, 1)).toBe(false);
  });
});

describe('high arc', () => {
  it('finds the steep arc that comes down on the target', () => {
    for (const [distance, height] of [
      [30, 0],
      [55, -4],
      [40, 9],
    ]) {
      const pitch = launchPitch(distance, height, 46, 30, true);
      expect(pitch).not.toBeNull();
      const flat = launchPitch(distance, height, 46, 30) as number;
      expect(pitch as number).toBeGreaterThan(Math.PI / 4);
      expect(pitch as number).toBeGreaterThan(flat);
      // Follow the shell: it passes through the target on the way down.
      const shell = shellAt(96.5, GROUND + 30, 20.5, pitch as number, 46);
      const empty = new World(6, 2, 6);
      let nearest = Infinity;
      let fallingAtNearest = false;
      for (let i = 0; i < 6000; i++) {
        stepShell(empty, shell, 30, STEP / 8);
        const miss = Math.hypot(shell.z - 20.5 - distance, shell.y - (GROUND + 30) - height);
        if (miss < nearest) {
          nearest = miss;
          fallingAtNearest = shell.velocityY < 0;
        }
      }
      expect(nearest).toBeLessThan(0.1);
      expect(fallingAtNearest).toBe(true);
    }
  });

  it('agrees with the flat arc at the limit of range, and gives up beyond it', () => {
    const range = (46 * 46) / 30;
    const high = launchPitch(range - 0.001, 0, 46, 30, true) as number;
    const flat = launchPitch(range - 0.001, 0, 46, 30) as number;
    expect(high).toBeCloseTo(Math.PI / 4, 1);
    expect(flat).toBeCloseTo(Math.PI / 4, 1);
    expect(launchPitch(range + 1, 0, 46, 30, true)).toBeNull();
  });
});

describe('weapons', () => {
  const world = flatWorld();
  const fire = (weapons: Weapons) => weapons.fire(96.5, GROUND + 3.5, 20.5, 0, 0, 1);

  it('has a name and settings for each of the five', () => {
    expect(WEAPON_COUNT).toBe(5);
    weaponKeys.forEach((key, index) => {
      expect(weaponNames[key]).toBeTruthy();
      expect(weaponConfig(index)).toBe(config[key]);
    });
  });

  it('fires the selected weapon at its own speed', () => {
    const weapons = new Weapons();
    weapons.select(4);
    expect(weapons.current).toBe(config.megaBomb);
    expect(fire(weapons)).toBe(true);
    expect(weapons.shells[0].weapon).toBe(4);
    expect(weapons.shells[0].velocityZ).toBe(config.megaBomb.shellSpeed);
  });

  it('ignores a weapon that does not exist', () => {
    const weapons = new Weapons();
    weapons.select(7);
    weapons.select(-1);
    expect(weapons.selected).toBe(0);
  });

  it('reloads each weapon by itself, selected or not', () => {
    const weapons = new Weapons();
    weapons.select(4);
    fire(weapons);
    expect(weapons.readinessOf(4)).toBe(0);
    // The cannon is still loaded, and firing it does not hurry the bomb along.
    weapons.select(0);
    expect(weapons.readiness).toBe(1);
    expect(fire(weapons)).toBe(true);
    const half = Math.round(config.megaBomb.reload / 2 / STEP);
    for (let i = 0; i < half; i++) weapons.update(world, STEP, () => {});
    expect(weapons.readinessOf(4)).toBeCloseTo(0.5, 1);
    expect(weapons.readinessOf(0)).toBe(1);
    weapons.select(4);
    expect(fire(weapons)).toBe(false);
  });

  it('fires the machine gun many times a second', () => {
    const weapons = new Weapons();
    weapons.select(1);
    let shots = 0;
    for (let i = 0; i < 60; i++) {
      if (fire(weapons)) shots++;
      weapons.update(world, STEP, () => {});
    }
    expect(shots).toBeGreaterThanOrEqual(8);
    expect(shots).toBeLessThanOrEqual(Math.ceil(1 / config.machineGun.reload) + 1);
  });

  it('sends the rest of a burst over the following steps', () => {
    const weapons = new Weapons();
    weapons.select(3);
    const { burst, burstInterval } = config.rockets;
    expect(fire(weapons)).toBe(true);
    expect(weapons.shells).toHaveLength(1);
    let launched = 1;
    let steps = 0;
    while (launched < burst && steps < 600) {
      // Holding the trigger does not start a second burst inside the first.
      expect(fire(weapons)).toBe(false);
      for (let due = weapons.burstShots(STEP); due > 0; due--) {
        weapons.launch(96.5, GROUND + 3.5, 20.5, 0, 0, 1);
        launched++;
      }
      steps++;
    }
    expect(launched).toBe(burst);
    expect(steps * STEP).toBeCloseTo((burst - 1) * burstInterval, 1);
    expect(weapons.burstShots(STEP)).toBe(0);
    expect(weapons.shells.every((shell) => shell.weapon === 3)).toBe(true);
  });

  it('stops a burst when another weapon is selected', () => {
    const weapons = new Weapons();
    weapons.select(3);
    fire(weapons);
    weapons.select(0);
    let due = 0;
    for (let i = 0; i < 120; i++) due += weapons.burstShots(STEP);
    expect(due).toBe(0);
  });

  it('fires a weapon with limited shots only while it has some, and marks its shells', () => {
    const weapons = new Weapons();
    weapons.owner = 3;
    weapons.select(4);
    weapons.ammo[4] = 1;
    expect(weapons.fire(0, 20, 0, 0, 0, 1)).toBe(true);
    expect(weapons.ammo[4]).toBe(0);
    expect(weapons.shells[0].owner).toBe(3);
    // Loaded again, but nothing left to fire.
    weapons.update(
      { getBlock: () => 0, sizeX: 192, sizeZ: 192 },
      config.megaBomb.reload + 1,
      () => {},
    );
    expect(weapons.readiness).toBe(1);
    expect(weapons.fire(0, 20, 0, 0, 0, 1)).toBe(false);
    // The others are not limited unless told to be.
    weapons.select(0);
    expect(weapons.fire(0, 20, 0, 0, 0, 1)).toBe(true);
    expect(weapons.ammo[0]).toBe(Infinity);
  });

  it('says while a burst is still leaving the gun', () => {
    const weapons = new Weapons();
    weapons.select(3);
    expect(weapons.bursting).toBe(false);
    weapons.fire(0, 20, 0, 0, 0, 1);
    expect(weapons.bursting).toBe(true);
    weapons.select(0);
    expect(weapons.bursting).toBe(false);
  });

  it('scatters shots within the spread of the weapon and keeps their speed', () => {
    const weapons = new Weapons();
    const { spread, shellSpeed } = config.rockets;
    const limit = Math.tan((spread * Math.PI) / 180);
    let widest = 0;
    for (const [dx, dy, dz] of [
      [0, 0, 1],
      [0.6, 0.64, 0.48],
      [0, 1, 0],
    ]) {
      for (let i = 0; i < 200; i++) {
        weapons.launch(96.5, 40, 96.5, dx, dy, dz, 3);
        const shell = weapons.shells[weapons.shells.length - 1];
        const speed = Math.hypot(shell.velocityX, shell.velocityY, shell.velocityZ);
        expect(speed).toBeCloseTo(shellSpeed, 6);
        const along = (shell.velocityX * dx + shell.velocityY * dy + shell.velocityZ * dz) / speed;
        const off = Math.sqrt(Math.max(0, 1 - along * along)) / along;
        expect(off).toBeLessThanOrEqual(limit + 1e-9);
        widest = Math.max(widest, off);
      }
    }
    // Not all down the middle either.
    expect(widest).toBeGreaterThan(limit * 0.5);
  });

  it('pulls each shell down by the gravity of its own weapon', () => {
    const weapons = new Weapons();
    weapons.launch(96.5, 50, 20.5, 0, 0, 1, 0);
    weapons.launch(96.5, 50, 20.5, 0, 0, 1, 2);
    weapons.update(world, STEP, () => {});
    const [cannon, mortar] = weapons.shells;
    expect(cannon.velocityY).toBeCloseTo(-config.cannon.shellGravity * STEP, 6);
    expect(mortar.velocityY).toBeCloseTo(-config.mortar.shellGravity * STEP, 6);
  });
});

describe('cannon', () => {
  const fireAlongZ = (weapons: Weapons) => weapons.fire(96.5, GROUND + 3.5, 20.5, 0, 0, 1);

  it('fires a shell at the configured speed and then has to reload', () => {
    const world = flatWorld();
    const weapons = new Weapons();
    expect(weapons.readiness).toBe(1);
    expect(fireAlongZ(weapons)).toBe(true);
    expect(weapons.shells).toHaveLength(1);
    expect(weapons.shells[0].velocityZ).toBe(config.cannon.shellSpeed);
    expect(weapons.readiness).toBe(0);
    expect(fireAlongZ(weapons)).toBe(false);

    const steps = Math.round(config.cannon.reload / STEP);
    for (let i = 0; i < steps / 2; i++) weapons.update(world, STEP, () => {});
    expect(weapons.readiness).toBeCloseTo(0.5, 1);
    expect(fireAlongZ(weapons)).toBe(false);
    for (let i = 0; i < steps / 2 + 1; i++) weapons.update(world, STEP, () => {});
    expect(weapons.readiness).toBe(1);
    expect(fireAlongZ(weapons)).toBe(true);
  });

  it('reports the impact once, at the block that was hit, and forgets the shell', () => {
    const world = flatWorld((w) => {
      for (let y = GROUND; y < GROUND + 10; y++) {
        for (let x = 90; x < 102; x++) w.setBlock(x, y, 45, Block.Concrete);
      }
    });
    const weapons = new Weapons();
    fireAlongZ(weapons);
    const impacts: { z: number; block: number; shellZ: number }[] = [];
    for (let i = 0; i < 120; i++) {
      weapons.update(world, STEP, (shell, hit) =>
        impacts.push({ z: hit?.z ?? NaN, block: hit?.block ?? NaN, shellZ: shell.z }),
      );
    }
    expect(impacts).toHaveLength(1);
    expect(impacts[0].z).toBe(45);
    expect(impacts[0].block).toBe(Block.Concrete);
    expect(impacts[0].shellZ).toBeCloseTo(45);
    expect(weapons.shells).toHaveLength(0);
  });

  it('goes off at something loose in front of the block it would have reached', () => {
    const world = flatWorld((w) => {
      for (let y = GROUND; y < GROUND + 10; y++) {
        for (let x = 90; x < 102; x++) w.setBlock(x, y, 45, Block.Concrete);
      }
    });
    const weapons = new Weapons();
    fireAlongZ(weapons);
    // Less than one step's flight in front of the wall, so both are met in the same step.
    const looseZ = 44.8;
    const impacts: { z: number; hit: boolean }[] = [];
    for (let i = 0; i < 120; i++) {
      weapons.update(
        world,
        STEP,
        (shell, hit) => impacts.push({ z: shell.z, hit: hit !== undefined }),
        (shell) => {
          if (shell.previousZ > looseZ || shell.z < looseZ) return false;
          shell.z = looseZ;
          return true;
        },
      );
    }
    expect(impacts).toEqual([{ z: looseZ, hit: false }]);
    expect(weapons.shells).toHaveLength(0);
  });

  it('starts afresh in a new world: no shells, no burst, everything loaded', () => {
    const weapons = new Weapons();
    weapons.select(weaponKeys.indexOf('rockets'));
    fireAlongZ(weapons);
    expect(weapons.shells).toHaveLength(1);
    expect(weapons.readiness).toBeLessThan(1);
    weapons.reset();
    expect(weapons.shells).toHaveLength(0);
    expect(weapons.readiness).toBe(1);
    for (let i = 0; i < 120; i++) expect(weapons.burstShots(STEP)).toBe(0);
    // The weapon in hand stays.
    expect(weapons.selected).toBe(weaponKeys.indexOf('rockets'));
  });

  it('drops under gravity and lands on the ground', () => {
    const world = flatWorld();
    const weapons = new Weapons();
    fireAlongZ(weapons);
    let landedAt = NaN;
    for (let i = 0; i < 240; i++) weapons.update(world, STEP, (shell) => (landedAt = shell.z));
    // From 3.5 blocks up, a level shot at 80 with gravity 20 comes down about 47 blocks on.
    expect(landedAt).toBeGreaterThan(20.5 + 44);
    expect(landedAt).toBeLessThan(20.5 + 50);
  });

  it('forgets a shell that leaves the world without hitting anything', () => {
    const world = flatWorld();
    const weapons = new Weapons();
    // Straight up with no end in sight; it times out.
    weapons.fire(96.5, 60, 96.5, 0, 1, 0);
    const saved = config.cannon.shellGravity;
    config.cannon.shellGravity = 0;
    try {
      let impacts = 0;
      const steps = Math.round(config.cannon.maxFlightTime / STEP) + 2;
      for (let i = 0; i < steps; i++) weapons.update(world, STEP, () => impacts++);
      expect(impacts).toBe(0);
      expect(weapons.shells).toHaveLength(0);
    } finally {
      config.cannon.shellGravity = saved;
    }
  });
});
