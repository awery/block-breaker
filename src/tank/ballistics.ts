import { raycastVoxels, type VoxelHit } from '../world/raycast';

interface Blocks {
  getBlock(x: number, y: number, z: number): number;
}

/** A shell in flight: where it is and how fast it is going, in blocks and blocks per second. */
export interface Shell {
  x: number;
  y: number;
  z: number;
  velocityX: number;
  velocityY: number;
  velocityZ: number;
}

/**
 * The elevation, in radians, at which to fire so the shell passes through a
 * point `distance` away along the ground and `height` above the gun. Two arcs
 * get there: this gives the flatter one, or with `high` the one that goes up
 * steeply and comes down on the target. Null if the point is out of range.
 */
export function launchPitch(
  distance: number,
  height: number,
  speed: number,
  gravity: number,
  high = false,
): number | null {
  if (gravity <= 0) return Math.atan2(height, distance);
  const speedSquared = speed * speed;
  const reach =
    speedSquared * speedSquared -
    gravity * (gravity * distance * distance + 2 * height * speedSquared);
  if (reach < 0) return null;
  const root = Math.sqrt(reach);
  return Math.atan2(high ? speedSquared + root : speedSquared - root, gravity * distance);
}

/**
 * Move a shell forward by `seconds` under gravity. If it meets a block on the
 * way it stops at the point of impact and the hit is returned.
 */
export function stepShell(
  world: Blocks,
  shell: Shell,
  gravity: number,
  seconds: number,
): VoxelHit | null {
  // Exact for constant gravity, so the path does not depend on the step length.
  const moveX = shell.velocityX * seconds;
  const moveY = shell.velocityY * seconds - 0.5 * gravity * seconds * seconds;
  const moveZ = shell.velocityZ * seconds;
  shell.velocityY -= gravity * seconds;
  const length = Math.hypot(moveX, moveY, moveZ);
  const hit =
    length > 0
      ? raycastVoxels(world, shell.x, shell.y, shell.z, moveX, moveY, moveZ, length)
      : null;
  const travelled = hit ? hit.distance / length : 1;
  shell.x += moveX * travelled;
  shell.y += moveY * travelled;
  shell.z += moveZ * travelled;
  return hit;
}

/**
 * Follow a shell until it hits something or `maxSeconds` pass. The shell is
 * left where it ended up; returns whether that is an impact.
 */
export function traceShell(
  world: Blocks,
  shell: Shell,
  gravity: number,
  stepSeconds: number,
  maxSeconds: number,
): boolean {
  for (let time = 0; time < maxSeconds; time += stepSeconds) {
    if (stepShell(world, shell, gravity, stepSeconds)) return true;
  }
  return false;
}
