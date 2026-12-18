import { config } from '../config';
import { blocks } from '../world/blocks';
import type { World } from '../world/world';

const EPSILON = 1e-4;
/** A sideways slide along an obstacle must be at least this share of the intended move. */
const MIN_SLIDE_FRACTION = 0.02;
/** A stuck tank may not drive towards what it is stuck in if that is more than this far ahead of its middle, in blocks. */
const STUCK_SLACK = 0.5;
const DEG = Math.PI / 180;

export interface TankControls {
  /** -1 (full reverse) to 1 (full ahead). */
  throttle: number;
  /** -1 (turn right) to 1 (turn left). */
  steer: number;
  boost: boolean;
}

/** How the hull lies: the height of the middle of its underside, and its tilt as in `TankState`. */
export interface HullPlane {
  y: number;
  slopeX: number;
  slopeZ: number;
}

/**
 * Everything that changes as the tank drives. Position is the middle of the
 * tank's underside. The tank faces along (sin yaw, 0, cos yaw), so yaw 0 looks
 * down +Z and its left side is +X.
 */
export interface TankState extends HullPlane {
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Blocks per second along the facing direction; negative in reverse. */
  speed: number;
  /** Radians per second. */
  yawRate: number;
  /** Blocks per second upward; only non-zero while falling. */
  verticalSpeed: number;
  grounded: boolean;
  /** Tilt of the ground the tank rests on, as rise per block towards its left side and its front. */
  slopeX: number;
  slopeZ: number;
  /** Smoothed height and tilt, which is what gets drawn. */
  displayY: number;
  displaySlopeX: number;
  displaySlopeZ: number;
  /** Speed at which the tank drove into something this step, in blocks per second; 0 if it did not. */
  impact: number;
}

export function createTankState(): TankState {
  return {
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    speed: 0,
    yawRate: 0,
    verticalSpeed: 0,
    grounded: true,
    slopeX: 0,
    slopeZ: 0,
    displayY: 0,
    displaySlopeX: 0,
    displaySlopeZ: 0,
    impact: 0,
  };
}

/** Does this block stop the tank and hold it up? Foliage does neither. */
function isSolid(block: number): boolean {
  return blocks[block].obstructs;
}

function moveToward(value: number, target: number, maxDelta: number): number {
  if (Math.abs(target - value) <= maxDelta) return target;
  return value + Math.sign(target - value) * maxDelta;
}

/** Grid of ground probes covering the collision footprint, in the tank's own frame. */
export function probeGrid(): {
  halfWidth: number;
  halfLength: number;
  countX: number;
  countZ: number;
} {
  const { width, length, collisionInset, sampleSpacing } = config.tank;
  const halfWidth = Math.max(0.1, width / 2 - collisionInset);
  const halfLength = Math.max(0.1, length / 2 - collisionInset);
  return {
    halfWidth,
    halfLength,
    countX: Math.max(2, Math.ceil((halfWidth * 2) / sampleSpacing) + 1),
    countZ: Math.max(2, Math.ceil((halfLength * 2) / sampleSpacing) + 1),
  };
}

/** Height of the solid ground in a column, looking down from block `startY`. */
function groundBelow(world: World, x: number, z: number, startY: number): number {
  let y = Math.min(startY, world.sizeY - 1);
  while (y >= 0 && !isSolid(world.getBlock(x, y, z))) y--;
  return y + 1;
}

/** What the hull overlaps in some pose. */
interface Overlap {
  /** Solid blocks in the hull's way, counted once for each ground probe they are above; 0 if it is clear. */
  count: number;
  /** How far ahead of the middle of the hull they are on average, in blocks; negative is behind. */
  ahead: number;
}

/**
 * Find what the tank's body overlaps in a pose. Under each probe, ground up to
 * `maxStep` above the underside is a ledge the tank can climb; anything solid
 * between there and the top of the tank is in its way. The edge of the world
 * counts as a wall.
 */
function findOverlap(
  world: World,
  x: number,
  z: number,
  yaw: number,
  plane: Readonly<HullPlane>,
): Overlap {
  const { height, maxStep } = config.tank;
  const { halfWidth, halfLength, countX, countZ } = probeGrid();
  const sin = Math.sin(yaw);
  const cos = Math.cos(yaw);
  let count = 0;
  let sumZ = 0;
  for (let iz = 0; iz < countZ; iz++) {
    const localZ = -halfLength + (2 * halfLength * iz) / (countZ - 1);
    for (let ix = 0; ix < countX; ix++) {
      const localX = -halfWidth + (2 * halfWidth * ix) / (countX - 1);
      const blockX = Math.floor(x + localX * cos + localZ * sin);
      const blockZ = Math.floor(z - localX * sin + localZ * cos);
      if (blockX < 0 || blockX >= world.sizeX || blockZ < 0 || blockZ >= world.sizeZ) {
        count++;
        sumZ += localZ;
        continue;
      }
      const underside = plane.y + plane.slopeX * localX + plane.slopeZ * localZ;
      const top = Math.floor(underside + height - EPSILON);
      for (let blockY = Math.floor(underside + maxStep + EPSILON); blockY <= top; blockY++) {
        if (!isSolid(world.getBlock(blockX, blockY, blockZ))) continue;
        count++;
        sumZ += localZ;
      }
    }
  }
  return { count, ahead: count > 0 ? sumZ / count : 0 };
}

/**
 * Would the tank's body overlap anything solid in this pose? The underside is the
 * plane given by `y` and the two slopes.
 */
export function isBlocked(
  world: World,
  x: number,
  z: number,
  yaw: number,
  y: number,
  slopeX: number,
  slopeZ: number,
): boolean {
  return findOverlap(world, x, z, yaw, { y, slopeX, slopeZ }).count > 0;
}

/**
 * Work out how the tank would rest on the ground at a place: the pose a rigid hull
 * settles into under its own weight. Starting level on the highest ground under
 * it, the hull tips towards its centre about whatever it is resting on until more
 * ground stops it, and repeats until there is ground in contact on all sides of
 * the centre. So it lies along a slope, see-saws over a ridge, and bridges a hole.
 *
 * Where the ground falls away more steeply than `maxTilt` the hull stops tipping
 * there, hanging on the edge; as it drives on it slides off and then falls.
 *
 * `from` is how the hull lies before that, which says what it can climb onto and
 * what is overhead. The answer goes into `rest`, which may be the same object.
 */
export function settle(
  world: World,
  x: number,
  z: number,
  yaw: number,
  from: Readonly<HullPlane>,
  rest: HullPlane,
): void {
  const { maxStep, maxTilt } = config.tank;
  const { halfWidth, halfLength, countX, countZ } = probeGrid();
  const sin = Math.sin(yaw);
  const cos = Math.cos(yaw);

  const count = countX * countZ;
  if (probeGround.length < count) {
    probeGround = new Float64Array(count);
    probeX = new Float64Array(count);
    probeZ = new Float64Array(count);
    contact = new Int32Array(count);
  }

  // Ground under each probe. Only ground reachable from the current underside
  // counts, so a roof overhead is ignored.
  let highest = -Infinity;
  let i = 0;
  for (let iz = 0; iz < countZ; iz++) {
    const localZ = -halfLength + (2 * halfLength * iz) / (countZ - 1);
    for (let ix = 0; ix < countX; ix++, i++) {
      const localX = -halfWidth + (2 * halfWidth * ix) / (countX - 1);
      const blockX = Math.floor(x + localX * cos + localZ * sin);
      const blockZ = Math.floor(z - localX * sin + localZ * cos);
      const underside = from.y + from.slopeX * localX + from.slopeZ * localZ;
      const reachable = Math.floor(underside + maxStep + EPSILON) - 1;
      probeGround[i] = groundBelow(world, blockX, blockZ, reachable);
      probeX[i] = localX;
      probeZ[i] = localZ;
      highest = Math.max(highest, probeGround[i]);
    }
  }
  // Work relative to the highest ground, which keeps flat ground exactly flat.
  for (i = 0; i < count; i++) probeGround[i] -= highest;

  const steepest = Math.tan(maxTilt * DEG);
  let slopeX = 0;
  let slopeZ = 0;
  let height = 0;
  for (let pivots = 0; pivots < MAX_PIVOTS; pivots++) {
    let contacts = 0;
    for (i = 0; i < count; i++) {
      const gap = height + slopeX * probeX[i] + slopeZ * probeZ[i] - probeGround[i];
      if (gap < EPSILON) contact[contacts++] = i;
    }
    if (!findPivot(contacts)) break;

    // Tip about the pivot, towards the centre, until other ground comes up to meet the hull.
    const reach = Math.hypot(pivotX, pivotZ);
    const towardsX = -pivotX / reach;
    const towardsZ = -pivotZ / reach;
    let tip = Infinity;
    for (i = 0; i < count; i++) {
      const arm = towardsX * (probeX[i] - pivotX) + towardsZ * (probeZ[i] - pivotZ);
      if (arm <= EPSILON) continue;
      const gap = height + slopeX * probeX[i] + slopeZ * probeZ[i] - probeGround[i];
      tip = Math.min(tip, Math.max(0, gap) / arm);
    }
    // ...or until it is leaning as far as it will go.
    const along = slopeX * towardsX + slopeZ * towardsZ;
    const slopeSquared = slopeX * slopeX + slopeZ * slopeZ;
    const limit =
      along + Math.sqrt(Math.max(0, along * along - slopeSquared + steepest * steepest));
    const hanging = tip >= limit;
    if (hanging) tip = limit;
    slopeX -= tip * towardsX;
    slopeZ -= tip * towardsZ;
    height -= tip * reach;
    if (hanging) break;
  }

  rest.y = highest + height;
  rest.slopeX = slopeX;
  rest.slopeZ = slopeZ;
}

/**
 * Is the hull balanced on the ground it touches? It is when those contact points
 * surround its centre. If they do not, sets `pivotX`/`pivotZ` to the point of
 * the area they span that is nearest the centre, which is what the hull tips
 * about, and returns true.
 */
function findPivot(contacts: number): boolean {
  // Points surround the centre unless they all fit on one side of a line through it.
  let oneSided = false;
  for (let i = 0; i < contacts && !oneSided; i++) {
    const x = probeX[contact[i]];
    const z = probeZ[contact[i]];
    let left = false;
    let right = false;
    for (let j = 0; j < contacts && !(left && right); j++) {
      const cross = x * probeZ[contact[j]] - z * probeX[contact[j]];
      if (cross > EPSILON) left = true;
      else if (cross < -EPSILON) right = true;
    }
    oneSided = !(left && right);
  }
  if (!oneSided) return false;

  // The nearest point of that area lies on a line between two of the contacts.
  let nearest = Infinity;
  for (let i = 0; i < contacts; i++) {
    const ax = probeX[contact[i]];
    const az = probeZ[contact[i]];
    for (let j = i; j < contacts; j++) {
      const edgeX = probeX[contact[j]] - ax;
      const edgeZ = probeZ[contact[j]] - az;
      const lengthSquared = edgeX * edgeX + edgeZ * edgeZ;
      const along =
        lengthSquared === 0
          ? 0
          : Math.min(1, Math.max(0, -(ax * edgeX + az * edgeZ) / lengthSquared));
      const x = ax + edgeX * along;
      const z = az + edgeZ * along;
      const distance = x * x + z * z;
      if (distance < nearest) {
        nearest = distance;
        pivotX = x;
        pivotZ = z;
      }
    }
  }
  // Touching right under the centre, or along a line through it: balanced.
  return nearest > EPSILON * EPSILON;
}

/** Most times the hull tips onto new ground while settling; in practice it takes two or three. */
const MAX_PIVOTS = 24;

// Scratch space for `settle`, reused between calls.
let probeGround = new Float64Array(0);
let probeX = new Float64Array(0);
let probeZ = new Float64Array(0);
let contact = new Int32Array(0);
let pivotX = 0;
let pivotZ = 0;
const rest: HullPlane = { y: 0, slopeX: 0, slopeZ: 0 };

/** Directions to try shuffling in when a turn is blocked, in the tank's frame: back, forward, left, right. */
const NUDGES: readonly (readonly [x: number, z: number])[] = [
  [0, -1],
  [0, 1],
  [1, 0],
  [-1, 0],
];

/**
 * A long hull cannot turn with its nose against a wall: the corners swing into
 * it. Rather than refusing the turn, shift the tank a little to make room, the
 * way a real one shuffles as it pivots. Returns false if no small shift helps.
 */
function pivotWithNudge(
  state: TankState,
  yaw: number,
  blocked: (x: number, z: number, yaw: number) => boolean,
): boolean {
  const { turnNudge } = config.tank;
  if (turnNudge <= 0) return false;
  const sin = Math.sin(state.yaw);
  const cos = Math.cos(state.yaw);
  for (const [localX, localZ] of NUDGES) {
    const x = state.x + (localX * cos + localZ * sin) * turnNudge;
    const z = state.z + (-localX * sin + localZ * cos) * turnNudge;
    if (blocked(x, z, yaw)) continue;
    state.x = x;
    state.z = z;
    state.yaw = yaw;
    return true;
  }
  return false;
}

/** Advance the tank by one fixed step. */
export function stepTank(
  state: TankState,
  controls: TankControls,
  world: World,
  stepSeconds: number,
): void {
  const t = config.tank;
  const dt = stepSeconds;
  state.impact = 0;

  const fallSpeed = state.verticalSpeed - t.gravity * dt;
  /** Where the hull is after this step if the ground holds it at `ground`: there if that is within a step of it, else falling. */
  const heightOver = (ground: number): number =>
    ground >= state.y - t.maxStep - EPSILON ? ground : Math.max(ground, state.y + fallSpeed * dt);

  // Normally the hull overlaps nothing, and nothing the tank does may change that. If blocks
  // have turned up inside it all the same, it can drive out again but not on through them.
  const inside = findOverlap(world, state.x, state.z, state.yaw, state).count;
  const stuck = inside > 0;
  /** May the hull lie like this? Not if that puts it, or more of it, inside something. */
  const fits = (x: number, z: number, yaw: number, plane: Readonly<HullPlane>): boolean => {
    const overlap = findOverlap(world, x, z, yaw, plane).count;
    // What the hull is stuck in is not a ledge that it can be lifted up on.
    const lifted = plane.y > state.y + EPSILON;
    return stuck && lifted ? overlap < inside : overlap <= inside;
  };
  const blocked = (x: number, z: number, yaw: number): boolean => {
    if (!fits(x, z, yaw, state)) return true;
    // Rising ground lifts the hull, which can push it up into something overhead.
    settle(world, x, z, yaw, state, rest);
    rest.y = heightOver(rest.y);
    return !fits(x, z, yaw, rest);
  };

  // --- Throttle ---
  if (state.grounded) {
    const boost = controls.boost && controls.throttle > 0 ? t.boostMultiplier : 1;
    // Slope in the direction of travel; climbing lowers the top speed.
    const direction = Math.sign(controls.throttle) || Math.sign(state.speed);
    const climb = Math.max(0, state.slopeZ * direction);
    const limit =
      (controls.throttle >= 0 ? t.topSpeed * boost : t.reverseSpeed) /
      (1 + t.slopeSlowdown * climb);
    const target = controls.throttle * limit;
    let rate = t.acceleration * boost;
    if (controls.throttle === 0) rate = t.coastDeceleration;
    else if (state.speed !== 0 && Math.sign(target) !== Math.sign(state.speed)) {
      rate = t.brakeDeceleration;
    }
    state.speed = moveToward(state.speed, target, rate * dt);
  }

  // --- Steering ---
  const targetYawRate = state.grounded ? controls.steer * t.turnRate * DEG : 0;
  state.yawRate = moveToward(state.yawRate, targetYawRate, t.turnAcceleration * DEG * dt);
  if (state.yawRate !== 0) {
    const yaw = state.yaw + state.yawRate * dt;
    if (!blocked(state.x, state.z, yaw)) state.yaw = yaw;
    else if (!pivotWithNudge(state, yaw, blocked)) state.yawRate = 0;
  }

  // --- Driving ---
  const dx = Math.sin(state.yaw) * state.speed * dt;
  const dz = Math.cos(state.yaw) * state.speed * dt;
  if (dx !== 0 || dz !== 0) {
    // A stuck tank is only kept from going further in, so there is always a way it can go.
    const clear = stuck
      ? findOverlap(world, state.x, state.z, state.yaw, state).ahead * Math.sign(state.speed) <=
        STUCK_SLACK
      : !blocked(state.x + dx, state.z + dz, state.yaw);
    if (clear) {
      state.x += dx;
      state.z += dz;
    } else {
      // Slide along whichever axis is still free, losing speed to the scrape. A
      // slide has to cover real ground: heading straight along an axis leaves a
      // rounding-error-sized component on the other one, which must not count.
      const scrape = Math.max(0, 1 - t.scrapeFriction * dt);
      const minSlide = Math.abs(state.speed) * dt * MIN_SLIDE_FRACTION;
      if (Math.abs(dx) > minSlide && !blocked(state.x + dx, state.z, state.yaw)) {
        state.x += dx;
        state.speed *= scrape;
      } else if (Math.abs(dz) > minSlide && !blocked(state.x, state.z + dz, state.yaw)) {
        state.z += dz;
        state.speed *= scrape;
      } else {
        state.impact = Math.abs(state.speed);
        state.speed *= -t.bounce;
      }
    }
  }

  // --- Height ---
  settle(world, state.x, state.z, state.yaw, state, rest);
  const ground = rest.y;
  rest.y = heightOver(ground);
  let falling = rest.y > ground;
  if (!fits(state.x, state.z, state.yaw, rest)) {
    // The ground has gone from under part of the hull, but something overhead keeps it
    // from tipping over: it drops as it lies, or if it cannot do that either it is wedged.
    rest.slopeX = state.slopeX;
    rest.slopeZ = state.slopeZ;
    if (!falling || !fits(state.x, state.z, state.yaw, rest)) {
      rest.y = state.y;
      falling = false;
    }
  }
  state.grounded = !falling;
  state.verticalSpeed = falling ? fallSpeed : 0;
  state.y = rest.y;
  state.slopeX = rest.slopeX;
  state.slopeZ = rest.slopeZ;

  // --- Smoothed pose for drawing ---
  const heightBlend = 1 - Math.exp(-t.heightSmoothing * dt);
  const tiltBlend = 1 - Math.exp(-t.tiltSmoothing * dt);
  state.displayY += (state.y - state.displayY) * heightBlend;
  state.displaySlopeX += (state.slopeX - state.displaySlopeX) * tiltBlend;
  state.displaySlopeZ += (state.slopeZ - state.displaySlopeZ) * tiltBlend;
}

/** Put the tank down on top of whatever is at (x, z), at rest. */
export function placeTank(state: TankState, world: World, x: number, z: number, yaw: number): void {
  state.x = x;
  state.z = z;
  state.yaw = yaw;
  state.speed = 0;
  state.yawRate = 0;
  state.verticalSpeed = 0;
  state.grounded = true;
  state.slopeX = 0;
  state.slopeZ = 0;
  state.impact = 0;
  // Start level on the highest thing under the footprint, measured from the sky
  // down so the tank lands on the surface and not in a cave or a room, then settle.
  const { halfWidth, halfLength, countX, countZ } = probeGrid();
  const sin = Math.sin(yaw);
  const cos = Math.cos(yaw);
  let highest = 0;
  for (let iz = 0; iz < countZ; iz++) {
    const localZ = -halfLength + (2 * halfLength * iz) / (countZ - 1);
    for (let ix = 0; ix < countX; ix++) {
      const localX = -halfWidth + (2 * halfWidth * ix) / (countX - 1);
      highest = Math.max(
        highest,
        groundBelow(
          world,
          Math.floor(x + localX * cos + localZ * sin),
          Math.floor(z - localX * sin + localZ * cos),
          world.sizeY - 1,
        ),
      );
    }
  }
  state.y = highest;
  settle(world, x, z, yaw, state, state);
  state.displayY = state.y;
  state.displaySlopeX = state.slopeX;
  state.displaySlopeZ = state.slopeZ;
}

/** Number of points sampled on the ring around a candidate respawn spot. */
const RING_POINTS = 16;

/**
 * Is (x, z) somewhere a tank can sit and drive away from? The surface under a
 * tank-sized footprint has to be level, and about as high as the terrain around
 * it: the floor of a pit and the roof of a tower are both level, and both rejected.
 * It also has to be the land itself, earth or rock or paving, and dry: not the
 * top of a stack of containers, the roof of a hangar or the bed of the sea.
 */
function isOpenLevelSpot(world: World, x: number, z: number): boolean {
  const { maxStep, respawnRingRadius, respawnMaxRise } = config.tank;
  const { halfWidth, halfLength, countX, countZ } = probeGrid();
  // Facing is unknown, so check a square big enough for any heading.
  const reach = Math.max(halfWidth, halfLength);
  const count = Math.max(countX, countZ);
  let lowest = Infinity;
  let highest = -Infinity;
  for (let iz = 0; iz < count; iz++) {
    for (let ix = 0; ix < count; ix++) {
      const blockX = Math.floor(x - reach + (2 * reach * ix) / (count - 1));
      const blockZ = Math.floor(z - reach + (2 * reach * iz) / (count - 1));
      if (blockX < 1 || blockX >= world.sizeX - 1 || blockZ < 1 || blockZ >= world.sizeZ - 1) {
        return false;
      }
      const surface = groundBelow(world, blockX, blockZ, world.sizeY - 1);
      if (!blocks[world.getBlock(blockX, surface - 1, blockZ)].ground) return false;
      lowest = Math.min(lowest, surface);
      highest = Math.max(highest, surface);
    }
  }
  if (highest - lowest > maxStep || lowest < world.waterLevel) return false;

  // The median ignores the odd tree or tower on the ring.
  const ring: number[] = [];
  for (let i = 0; i < RING_POINTS; i++) {
    const angle = (i / RING_POINTS) * Math.PI * 2;
    const ringX = Math.floor(x + Math.sin(angle) * respawnRingRadius);
    const ringZ = Math.floor(z + Math.cos(angle) * respawnRingRadius);
    if (ringX < 0 || ringX >= world.sizeX || ringZ < 0 || ringZ >= world.sizeZ) continue;
    ring.push(groundBelow(world, ringX, ringZ, world.sizeY - 1));
  }
  if (ring.length === 0) return true;
  ring.sort((a, b) => a - b);
  const surroundings = ring[ring.length >> 1];
  return lowest >= surroundings - maxStep && highest <= surroundings + respawnMaxRise;
}

/**
 * Find level, open ground near a point for the tank to respawn on: the closest
 * such spot at least `respawnMinDistance` away that `allowed`, if given, has
 * nothing against. Returns null if there is none within the search radius.
 */
export function findRespawnSpot(
  world: World,
  nearX: number,
  nearZ: number,
  allowed: ((x: number, z: number) => boolean) | null = null,
): { x: number; z: number } | null {
  const { respawnMinDistance, respawnSearchRadius } = config.tank;
  const ringSpacing = 2;
  for (let radius = respawnMinDistance; radius <= respawnSearchRadius; radius += ringSpacing) {
    const steps = Math.max(8, Math.ceil((Math.PI * 2 * radius) / ringSpacing));
    for (let i = 0; i < steps; i++) {
      const angle = (i / steps) * Math.PI * 2;
      const x = Math.floor(nearX + Math.sin(angle) * radius) + 0.5;
      const z = Math.floor(nearZ + Math.cos(angle) * radius) + 0.5;
      if (allowed && !allowed(x, z)) continue;
      if (isOpenLevelSpot(world, x, z)) return { x, z };
    }
  }
  return null;
}
