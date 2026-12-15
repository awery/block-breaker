import * as THREE from 'three';
import { config, type WeaponConfig } from '../config';
import { traceShell, type Shell } from './ballistics';

/** Step used to follow a shell while working out the aim. Coarse, as it runs every frame. */
const TRACE_STEP = 1 / 30;
/** How many times the aim is moved nearer before settling for what it has. */
const PASSES = 3;

interface Blocks {
  getBlock(x: number, y: number, z: number): number;
}

/** Something that can say where its shot would start from with the gun laid on a point: the tank. */
interface Gun {
  layOn(point: THREE.Vector3, muzzle: THREE.Vector3, direction: THREE.Vector3): void;
}

const muzzle = new THREE.Vector3();
const direction = new THREE.Vector3();
const shell: Shell = { x: 0, y: 0, z: 0, velocityX: 0, velocityY: 0, velocityZ: 0 };

/**
 * Make the shot go where the crosshair is, not only at what the crosshair is on.
 *
 * `point` is what the player is looking at, along the line from `eye` in the
 * direction `forward`. The gun sits lower than the camera and its shells fly
 * in an arc, so a shot laid on that point can be stopped on the way by
 * something the player is looking past: the wall above a window when looking
 * through it at the hills behind, or the foot of a wall when looking over it
 * at the floor inside. When that happens the aim is moved along the line of
 * sight to the distance of whatever was in the way, so the shell passes through
 * the crosshair there and carries on. `point` is changed in place and returned.
 *
 * Weapons that lob are left alone: going over things is what they are for.
 */
export function aimThroughCrosshair(
  world: Blocks,
  gun: Gun,
  weapon: WeaponConfig,
  eye: THREE.Vector3,
  forward: THREE.Vector3,
  nearest: number,
  point: THREE.Vector3,
): THREE.Vector3 {
  if (weapon.lob) return point;
  const clearance = config.controls.aimClearance;
  for (let pass = 0; pass < PASSES; pass++) {
    gun.layOn(point, muzzle, direction);
    shell.x = muzzle.x;
    shell.y = muzzle.y;
    shell.z = muzzle.z;
    shell.velocityX = direction.x * weapon.shellSpeed;
    shell.velocityY = direction.y * weapon.shellSpeed;
    shell.velocityZ = direction.z * weapon.shellSpeed;
    // A shell that flies off into the sky was not stopped by anything.
    if (!traceShell(world, shell, weapon.shellGravity, TRACE_STEP, weapon.maxFlightTime)) break;
    // How far along the line of sight the shell got, against how far the aim point is.
    const reached =
      (shell.x - eye.x) * forward.x + (shell.y - eye.y) * forward.y + (shell.z - eye.z) * forward.z;
    const wanted =
      (point.x - eye.x) * forward.x + (point.y - eye.y) * forward.y + (point.z - eye.z) * forward.z;
    if (reached >= wanted - clearance || wanted <= nearest) break;
    point.copy(eye).addScaledVector(forward, Math.max(reached, nearest));
  }
  return point;
}
