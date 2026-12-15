import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { config, type WeaponConfig } from '../src/config';
import { aimThroughCrosshair } from '../src/tank/aim';
import { traceShell } from '../src/tank/ballistics';
import { Tank } from '../src/tank/tank';
import { Block } from '../src/world/blocks';
import { raycastVoxels } from '../src/world/raycast';
import { World } from '../src/world/world';

const GROUND = 16;
const NEAREST = 6;

/** Flat stone, long enough in z to look a couple of hundred blocks ahead. */
function longWorld(): World {
  const world = new World(3, 2, 7);
  for (let z = 0; z < world.sizeZ; z++) {
    for (let x = 0; x < world.sizeX; x++) world.fillColumn(x, z, 0, GROUND, Block.Stone);
  }
  return world;
}

function tankAt(world: World, z: number, weapon: WeaponConfig = config.cannon): Tank {
  const tank = new Tank(new THREE.Scene());
  tank.place(world, 48.5, z, 0);
  tank.weapon = weapon;
  return tank;
}

/** What the crosshair is on, looking from `eye` towards `through`: the first block on that line. */
function lookAt(world: World, eye: THREE.Vector3, through: THREE.Vector3) {
  const forward = through.clone().sub(eye).normalize();
  const hit = raycastVoxels(world, eye.x, eye.y, eye.z, forward.x, forward.y, forward.z, 400);
  if (!hit) throw new Error('the test looks at nothing');
  return { forward, point: eye.clone().addScaledVector(forward, hit.distance) };
}

/** Where a shell ends up with the gun laid on a point. */
function shoot(world: World, tank: Tank, point: THREE.Vector3): THREE.Vector3 {
  const muzzle = new THREE.Vector3();
  const direction = new THREE.Vector3();
  tank.layOn(point, muzzle, direction);
  const { shellSpeed, shellGravity, maxFlightTime } = tank.weapon;
  const shell = {
    x: muzzle.x,
    y: muzzle.y,
    z: muzzle.z,
    velocityX: direction.x * shellSpeed,
    velocityY: direction.y * shellSpeed,
    velocityZ: direction.z * shellSpeed,
  };
  traceShell(world, shell, shellGravity, 1 / 120, maxFlightTime);
  return new THREE.Vector3(shell.x, shell.y, shell.z);
}

function refine(
  world: World,
  tank: Tank,
  eye: THREE.Vector3,
  forward: THREE.Vector3,
  point: THREE.Vector3,
): THREE.Vector3 {
  const tankDepth = forward.dot(tank.group.position.clone().sub(eye));
  return aimThroughCrosshair(
    world,
    tank,
    tank.weapon,
    eye,
    forward,
    tankDepth + NEAREST,
    point.clone(),
  );
}

describe('aiming through the crosshair', () => {
  /** A wall across the way at z 50 with a one-block window in it at the height of the sightline. */
  function wallWithWindow(): World {
    const world = longWorld();
    for (let x = 40; x <= 56; x++) world.fillColumn(x, 50, GROUND, GROUND + 14, Block.Brick);
    world.setBlock(48, GROUND + 5, 50, Block.Air);
    return world;
  }
  const eye = new THREE.Vector3(48.5, GROUND + 7, 8);
  const window = new THREE.Vector3(48.5, GROUND + 5.5, 50.5);

  it('sends the shell through a window the player looks through', () => {
    const world = wallWithWindow();
    const tank = tankAt(world, 22);
    const { forward, point } = lookAt(world, eye, window);
    // The crosshair is on the ground far beyond the wall.
    expect(point.z).toBeGreaterThan(150);
    // Laid on that, the shell rises on its way there and strikes the wall above the window.
    const plain = shoot(world, tank, point);
    expect(plain.z).toBeCloseTo(50, 0);
    expect(plain.y).toBeGreaterThan(GROUND + 6);

    const aim = refine(world, tank, eye, forward, point);
    // The aim has come in to the wall, still on the line of sight.
    expect(aim.z).toBeGreaterThan(49);
    expect(aim.z).toBeLessThan(52);
    expect(aim.clone().sub(eye).cross(forward).length()).toBeLessThan(1e-6);
    // And the shell goes through.
    expect(shoot(world, tank, aim).z).toBeGreaterThan(52);
  });

  it('gets the shell over a kerb the player looks over', () => {
    const world = longWorld();
    for (let x = 40; x <= 56; x++) world.setBlock(x, GROUND, 40, Block.Brick);
    const tank = tankAt(world, 22);
    const high = new THREE.Vector3(48.5, GROUND + 10, 8);
    const { forward, point } = lookAt(world, high, new THREE.Vector3(48.5, GROUND, 48));
    expect(point.z).toBeCloseTo(48, 0);
    // From the gun, lower down, the kerb is in the way of that spot.
    expect(shoot(world, tank, point).z).toBeLessThan(41.01);
    const aim = refine(world, tank, high, forward, point);
    expect(shoot(world, tank, aim).z).toBeGreaterThan(41.01);
  });

  it('leaves alone an aim the shell can reach', () => {
    const world = wallWithWindow();
    const tank = tankAt(world, 22);
    for (const target of [
      new THREE.Vector3(48.5, GROUND + 9.5, 50),
      new THREE.Vector3(44.5, GROUND + 2.5, 50),
      new THREE.Vector3(48.5, GROUND, 40),
    ]) {
      const { forward, point } = lookAt(world, eye, target);
      const aim = refine(world, tank, eye, forward, point);
      expect(aim.distanceTo(point)).toBe(0);
      expect(shoot(world, tank, aim).distanceTo(point)).toBeLessThan(1);
    }
  });

  it('never brings the aim in closer than just beyond the tank', () => {
    const world = longWorld();
    // A wall right in front of the gun, and a look over it from high up.
    for (let x = 40; x <= 56; x++) world.fillColumn(x, 26, GROUND, GROUND + 4, Block.Brick);
    const tank = tankAt(world, 22);
    const high = new THREE.Vector3(48.5, GROUND + 14, 8);
    const { forward, point } = lookAt(world, high, new THREE.Vector3(48.5, GROUND, 60));
    const aim = refine(world, tank, high, forward, point);
    const tankDepth = forward.dot(tank.group.position.clone().sub(high));
    expect(forward.dot(aim.clone().sub(high))).toBeGreaterThanOrEqual(tankDepth + NEAREST - 1e-9);
  });

  it('leaves a lobbing weapon to go over things', () => {
    const world = wallWithWindow();
    const tank = tankAt(world, 22, config.mortar);
    const { forward, point } = lookAt(world, eye, window);
    expect(refine(world, tank, eye, forward, point).distanceTo(point)).toBe(0);
  });
});
