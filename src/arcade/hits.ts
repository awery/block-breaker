import { config, weaponKeys, type WeaponKey } from '../config';

/** Where a tank is: the middle of its underside, and which way it faces. */
export interface TankPlace {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

const DAMAGE: Record<
  WeaponKey,
  'damageCannon' | 'damageMachineGun' | 'damageMortar' | 'damageRockets' | 'damageMegaBomb'
> = {
  cannon: 'damageCannon',
  machineGun: 'damageMachineGun',
  mortar: 'damageMortar',
  rockets: 'damageRockets',
  megaBomb: 'damageMegaBomb',
};

/** The damage a weapon does to a tank at the centre of its blast, by its place in `weaponKeys`. */
export function weaponDamage(weapon: number): number {
  return config.arcade[DAMAGE[weaponKeys[weapon]]];
}

/** Half the size of what a shell can hit, across and along, and its height. */
function hitBox(): { halfWidth: number; halfLength: number; height: number } {
  return {
    halfWidth: config.tank.width / 2,
    halfLength: config.tank.length / 2,
    height: config.arcade.hitHeight,
  };
}

/**
 * Does the straight line from one point to another pass through a tank? Returns
 * how far along the line it first touches it, from 0 at the start to 1 at the
 * end, or null. The tank is taken as an upright box turned to face its way.
 */
export function segmentHitsTank(
  fromX: number,
  fromY: number,
  fromZ: number,
  toX: number,
  toY: number,
  toZ: number,
  tank: TankPlace,
): number | null {
  const { halfWidth, halfLength, height } = hitBox();
  const sin = Math.sin(tank.yaw);
  const cos = Math.cos(tank.yaw);
  // Into the tank's own frame: X to its left, Z ahead, Y up from its underside.
  const startX = (fromX - tank.x) * cos - (fromZ - tank.z) * sin;
  const startZ = (fromX - tank.x) * sin + (fromZ - tank.z) * cos;
  const startY = fromY - tank.y;
  const moveX = (toX - fromX) * cos - (toZ - fromZ) * sin;
  const moveZ = (toX - fromX) * sin + (toZ - fromZ) * cos;
  const moveY = toY - fromY;

  let enter = 0;
  let leave = 1;
  const slabs: [start: number, move: number, min: number, max: number][] = [
    [startX, moveX, -halfWidth, halfWidth],
    [startY, moveY, 0, height],
    [startZ, moveZ, -halfLength, halfLength],
  ];
  for (const [start, move, min, max] of slabs) {
    if (Math.abs(move) < 1e-9) {
      if (start < min || start > max) return null;
      continue;
    }
    const a = (min - start) / move;
    const b = (max - start) / move;
    enter = Math.max(enter, Math.min(a, b));
    leave = Math.min(leave, Math.max(a, b));
    if (enter > leave) return null;
  }
  return enter;
}

/** Distance from a point to the nearest part of a tank; 0 inside it. */
export function distanceToTank(x: number, y: number, z: number, tank: TankPlace): number {
  const { halfWidth, halfLength, height } = hitBox();
  const sin = Math.sin(tank.yaw);
  const cos = Math.cos(tank.yaw);
  const localX = (x - tank.x) * cos - (z - tank.z) * sin;
  const localZ = (x - tank.x) * sin + (z - tank.z) * cos;
  const localY = y - tank.y;
  const outX = Math.max(0, Math.abs(localX) - halfWidth);
  const outZ = Math.max(0, Math.abs(localZ) - halfLength);
  const outY = Math.max(0, -localY, localY - height);
  return Math.hypot(outX, outY, outZ);
}

/**
 * The damage a blast does to a tank `distance` blocks from its centre: all of
 * `damage` at the centre, falling away evenly to nothing at the blast's reach.
 */
export function blastDamage(distance: number, radius: number, damage: number): number {
  const reach = radius * config.arcade.splashScale;
  if (reach <= 0 || distance >= reach) return 0;
  return damage * (1 - Math.max(0, distance) / reach);
}

/**
 * Is another tank in the way of this one? `direction` is 1 for driving
 * forwards and -1 for backwards. A tank that is already touching another may
 * always drive away from it.
 */
export function tankInWay(
  place: TankPlace,
  direction: number,
  other: TankPlace,
  spacing = config.arcade.tankSpacing,
): boolean {
  if (other === place) return false;
  if (Math.abs(other.y - place.y) > config.arcade.hitHeight) return false;
  const dx = other.x - place.x;
  const dz = other.z - place.z;
  if (Math.hypot(dx, dz) >= spacing) return false;
  return (dx * Math.sin(place.yaw) + dz * Math.cos(place.yaw)) * direction > 0;
}
