import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { segmentHitsTank, type TankPlace } from '../src/arcade/hits';
import { ChaseCamera } from '../src/camera/chaseCamera';
import { config, type WeaponConfig } from '../src/config';
import type { Pointer } from '../src/input/pointer';
import { aimThroughCrosshair } from '../src/tank/aim';
import { traceShell } from '../src/tank/ballistics';
import { Tank } from '../src/tank/tank';
import { Block } from '../src/world/blocks';
import type { LineTest } from '../src/world/raycast';
import { World } from '../src/world/world';

const GROUND = 16;
const FRAME = 1 / 60;
/** Flat stone, long enough in z to look a couple of hundred blocks ahead. */
const world = new World(3, 2, 7);
for (let z = 0; z < world.sizeZ; z++) {
  for (let x = 0; x < world.sizeX; x++) world.fillColumn(x, z, 0, GROUND, Block.Stone);
}

/** A mouse that has moved and scrolled by what is in it, once. */
class FakePointer {
  x = 0;
  y = 0;
  wheel = 0;
  isButtonDown(): boolean {
    return false;
  }
  consumeDelta(): { x: number; y: number } {
    const moved = { x: this.x, y: this.y };
    this.x = this.y = 0;
    return moved;
  }
  consumeWheel(): number {
    const { wheel } = this;
    this.wheel = 0;
    return wheel;
  }
}

/** The camera behind a tank that faces +Z, with the crosshair put on a point. */
function lookAt(tank: Tank, at: THREE.Vector3) {
  const c = config.chaseCamera;
  const mouse = new FakePointer();
  const camera = new THREE.PerspectiveCamera();
  const chase = new ChaseCamera(camera, mouse as unknown as Pointer);
  const { position } = tank.group;
  chase.reset(position, 0);
  // The line of sight goes through the point the camera turns about.
  const pivot = position.clone().setY(position.y + c.pivotHeight);
  const wanted = at.clone().sub(pivot).normalize();
  mouse.x = -Math.atan2(wanted.x, wanted.z) / c.sensitivity;
  mouse.y = -(Math.asin(wanted.y) + THREE.MathUtils.degToRad(c.startLookDown)) / c.sensitivity;
  chase.update(FRAME, position, world, false);
  camera.updateMatrixWorld();
  return { chase, camera, forward: camera.getWorldDirection(new THREE.Vector3()) };
}

function playerTank(weapon: WeaponConfig = config.cannon): Tank {
  const tank = new Tank(new THREE.Scene());
  tank.place(world, 48.5, 22, 0);
  tank.weapon = weapon;
  tank.render(1);
  return tank;
}

/** A tank standing side on, `distance` blocks ahead of the player's. */
const enemyAt = (distance: number): TankPlace => ({
  x: 48.5,
  y: GROUND,
  z: 22 + distance,
  yaw: 0.6,
});
const lineTo =
  (enemy: TankPlace): LineTest =>
  (...line) =>
    segmentHitsTank(...line, enemy);

describe('the crosshair on another tank', () => {
  it('is on that tank, not on the ground behind it', () => {
    const tank = playerTank();
    const enemy = enemyAt(50);
    const { chase } = lookAt(tank, new THREE.Vector3(enemy.x, enemy.y + 1.4, enemy.z));
    expect(chase.getAimPoint(world, tank.group.position).z).toBeGreaterThan(enemy.z + 10);
    const point = chase.getAimPoint(world, tank.group.position, lineTo(enemy));
    expect(Math.abs(point.z - enemy.z)).toBeLessThan(config.tank.length);
  });

  it('is on a tank seen against the sky, further off than the sky is taken to be', () => {
    const tank = playerTank();
    const enemy = { ...enemyAt(config.chaseCamera.skyAimDistance + 40), y: GROUND + 12 };
    const { chase } = lookAt(tank, new THREE.Vector3(enemy.x, enemy.y + 1.4, enemy.z));
    const point = chase.getAimPoint(world, tank.group.position, lineTo(enemy));
    expect(Math.abs(point.z - enemy.z)).toBeLessThan(config.tank.length);
  });

  it('stays on a wall in front of that tank', () => {
    const walled = new World(3, 2, 7);
    for (let z = 0; z < walled.sizeZ; z++) {
      for (let x = 0; x < walled.sizeX; x++) walled.fillColumn(x, z, 0, GROUND, Block.Stone);
    }
    for (let x = 40; x <= 56; x++) walled.fillColumn(x, 50, GROUND, GROUND + 10, Block.Brick);
    const tank = playerTank();
    const enemy = enemyAt(50);
    const { chase } = lookAt(tank, new THREE.Vector3(enemy.x, enemy.y + 1.4, enemy.z));
    const point = chase.getAimPoint(walled, tank.group.position, lineTo(enemy));
    expect(point.z).toBeCloseTo(50, 1);
  });

  it.each(['cannon', 'mortar', 'rockets', 'megaBomb'] as const)(
    'sends a shell of the %s into it at any range',
    (key) => {
      const weapon = config[key];
      const tank = playerTank(weapon);
      for (let distance = 15; distance <= 60; distance += 5) {
        const enemy = enemyAt(distance);
        const { chase, camera, forward } = lookAt(
          tank,
          new THREE.Vector3(enemy.x, enemy.y + 1.4, enemy.z),
        );
        const meets = lineTo(enemy);
        const point = chase.getAimPoint(world, tank.group.position, meets);
        const depth = forward.dot(tank.group.position.clone().sub(camera.position));
        aimThroughCrosshair(
          world,
          tank,
          weapon,
          camera.position,
          forward,
          depth + config.controls.aimNearest,
          point,
        );
        const muzzle = new THREE.Vector3();
        const direction = new THREE.Vector3();
        tank.layOn(point, muzzle, direction);
        const shell = {
          x: muzzle.x,
          y: muzzle.y,
          z: muzzle.z,
          velocityX: direction.x * weapon.shellSpeed,
          velocityY: direction.y * weapon.shellSpeed,
          velocityZ: direction.z * weapon.shellSpeed,
        };
        // Stopped by the tank itself, where the gun marker is then drawn too.
        traceShell(world, shell, weapon.shellGravity, 1 / 30, weapon.maxFlightTime, meets);
        expect(Math.hypot(shell.x - enemy.x, shell.z - enemy.z), `at ${distance}`).toBeLessThan(
          config.tank.length * 0.75,
        );
      }
    },
  );
});

describe('the distance chosen with the wheel', () => {
  /** How far back the camera sits once it has settled. */
  function settle(chase: ChaseCamera, camera: THREE.Camera, at: THREE.Vector3): number {
    for (let i = 0; i < 300; i++) chase.update(FRAME, at, world, false);
    return camera.position.distanceTo(at.clone().setY(at.y + config.chaseCamera.pivotHeight));
  }

  it('outlasts being destroyed, but not a new game', () => {
    const mouse = new FakePointer();
    const camera = new THREE.PerspectiveCamera();
    const chase = new ChaseCamera(camera, mouse as unknown as Pointer);
    const at = new THREE.Vector3(48.5, GROUND, 100);
    chase.reset(at, 0);
    const usual = settle(chase, camera, at);
    expect(usual).toBeCloseTo(config.chaseCamera.distance, 1);
    mouse.wheel = 3;
    const chosen = settle(chase, camera, at);
    expect(chosen).toBeGreaterThan(usual + 2);

    chase.reset(at, 1, true);
    expect(settle(chase, camera, at)).toBeCloseTo(chosen, 1);
    chase.reset(at, 1);
    expect(settle(chase, camera, at)).toBeCloseTo(usual, 1);
  });
});
