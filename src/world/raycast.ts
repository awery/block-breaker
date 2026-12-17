import { Block } from './blocks';

export interface VoxelHit {
  /** The block that was hit. */
  x: number;
  y: number;
  z: number;
  block: number;
  /** Unit normal of the face the ray entered through; all zero if the ray started inside a block. */
  normalX: number;
  normalY: number;
  normalZ: number;
  /** Distance from the origin to the point of entry. */
  distance: number;
}

/**
 * Says where a straight line first meets something that is not a block, such
 * as a tank: how far along it, from 0 at the start to 1 at the end, or null if
 * there is nothing on it.
 */
export type LineTest = (
  fromX: number,
  fromY: number,
  fromZ: number,
  toX: number,
  toY: number,
  toZ: number,
) => number | null;

function isNotAir(block: number): boolean {
  return block !== Block.Air;
}

/**
 * Walk a ray through the grid one block boundary at a time (Amanatides & Woo DDA)
 * and return the first block within `maxDistance` that stops it, or null. By
 * default every block except air stops the ray; pass `stopsRay` to let it through
 * some of them.
 */
export function raycastVoxels(
  world: { getBlock(x: number, y: number, z: number): number },
  originX: number,
  originY: number,
  originZ: number,
  directionX: number,
  directionY: number,
  directionZ: number,
  maxDistance: number,
  stopsRay: (block: number) => boolean = isNotAir,
): VoxelHit | null {
  const length = Math.sqrt(
    directionX * directionX + directionY * directionY + directionZ * directionZ,
  );
  if (length === 0) return null;
  const dx = directionX / length;
  const dy = directionY / length;
  const dz = directionZ / length;

  let x = Math.floor(originX);
  let y = Math.floor(originY);
  let z = Math.floor(originZ);

  const stepX = dx > 0 ? 1 : -1;
  const stepY = dy > 0 ? 1 : -1;
  const stepZ = dz > 0 ? 1 : -1;

  // Ray distance between successive boundaries on each axis.
  const deltaX = dx === 0 ? Infinity : Math.abs(1 / dx);
  const deltaY = dy === 0 ? Infinity : Math.abs(1 / dy);
  const deltaZ = dz === 0 ? Infinity : Math.abs(1 / dz);

  // Ray distance to the first boundary on each axis.
  let nextX = dx === 0 ? Infinity : (dx > 0 ? x + 1 - originX : originX - x) * deltaX;
  let nextY = dy === 0 ? Infinity : (dy > 0 ? y + 1 - originY : originY - y) * deltaY;
  let nextZ = dz === 0 ? Infinity : (dz > 0 ? z + 1 - originZ : originZ - z) * deltaZ;

  let distance = 0;
  let normalX = 0;
  let normalY = 0;
  let normalZ = 0;

  while (distance <= maxDistance) {
    const block = world.getBlock(x, y, z);
    if (stopsRay(block)) {
      return { x, y, z, block, normalX, normalY, normalZ, distance };
    }
    normalX = normalY = normalZ = 0;
    if (nextX <= nextY && nextX <= nextZ) {
      x += stepX;
      distance = nextX;
      nextX += deltaX;
      normalX = -stepX;
    } else if (nextY <= nextZ) {
      y += stepY;
      distance = nextY;
      nextY += deltaY;
      normalY = -stepY;
    } else {
      z += stepZ;
      distance = nextZ;
      nextZ += deltaZ;
      normalZ = -stepZ;
    }
  }
  return null;
}

/**
 * Can one point be seen from another, with no block in between? Blocks within
 * `tolerance` of the far point do not count, so a point on the surface of a
 * block is visible even though the line to it ends inside that block's space.
 */
export function hasLineOfSight(
  world: { getBlock(x: number, y: number, z: number): number },
  fromX: number,
  fromY: number,
  fromZ: number,
  toX: number,
  toY: number,
  toZ: number,
  tolerance: number,
): boolean {
  const dx = toX - fromX;
  const dy = toY - fromY;
  const dz = toZ - fromZ;
  const reach = Math.sqrt(dx * dx + dy * dy + dz * dz) - tolerance;
  if (reach <= 0) return true;
  return raycastVoxels(world, fromX, fromY, fromZ, dx, dy, dz, reach) === null;
}
