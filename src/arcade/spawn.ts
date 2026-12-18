import { config } from '../config';
import { findRespawnSpot } from '../tank/controller';
import { Block } from '../world/blocks';
import type { World } from '../world/world';
import type { Arena, Spot } from './bot';
import { landHeight } from './crates';

/** Places on the spawn ring that are looked at each time a tank comes back. */
const RING_CANDIDATES = 12;
/** Open ground has to be this far inside the arena's edge to be used. */
const EDGE_CLEARANCE = 8;
/** A tank is not put back on open ground closer than this to another tank. */
const TANK_CLEARANCE = 8;
/** Tries at finding somewhere for a crate before giving up until the next step. */
const CRATE_ATTEMPTS = 6;
/** Crates keep this far from each other and from tanks when they appear. */
const CRATE_SPACING = 12;

function distanceTo(spot: Spot, x: number, z: number): number {
  return Math.hypot(spot.x - x, spot.z - z);
}

/** Level, open ground near a point and inside the arena, or null. */
function openGroundNear(world: World, arena: Arena, x: number, z: number): Spot | null {
  const spot = findRespawnSpot(world, x, z);
  if (!spot || distanceTo(arena, spot.x, spot.z) > arena.radius - EDGE_CLEARANCE) return null;
  return spot;
}

/**
 * Is a place down in a valley, well below the middle of the arena? A tank gets out of
 * there only by a road, if there is one, and a bot does not know to look for it.
 */
function inValley(world: World, arena: Arena, x: number, z: number): boolean {
  return landHeight(world, x, z) < arena.y - config.arcade.unstickMaxDrop;
}

/** Is a place in a hedge or a bush, where a crate could not be seen? */
function inLeaves(world: World, x: number, z: number): boolean {
  const y = landHeight(world, x, z);
  return world.getBlock(Math.floor(x), y, Math.floor(z)) !== Block.Air;
}

/** The heading that faces the middle of the arena from a place. */
export function facingCentre(arena: Arena, x: number, z: number): number {
  return Math.atan2(arena.x - x, arena.z - z);
}

/**
 * Where everyone starts a round: evenly round a ring inside the arena, each
 * on the nearest open ground to its place on the ring.
 */
export function startSpots(
  world: World,
  arena: Arena,
  count: number,
  random: () => number = Math.random,
): Spot[] {
  const ring = arena.radius * config.arcade.spawnRing;
  const turn = random() * Math.PI * 2;
  const spots: Spot[] = [];
  for (let i = 0; i < count; i++) {
    const angle = turn + (i / count) * Math.PI * 2;
    const x = arena.x + Math.sin(angle) * ring;
    const z = arena.z + Math.cos(angle) * ring;
    spots.push(openGroundNear(world, arena, x, z) ?? { x, z });
  }
  return spots;
}

/**
 * Where a destroyed tank comes back: the place on the ring furthest from
 * every other tank that has open ground near it.
 */
export function respawnSpot(
  world: World,
  arena: Arena,
  others: readonly Spot[],
  random: () => number = Math.random,
): Spot {
  const ring = arena.radius * config.arcade.spawnRing;
  const turn = random() * Math.PI * 2;
  const candidates: { x: number; z: number; clear: number }[] = [];
  for (let i = 0; i < RING_CANDIDATES; i++) {
    const angle = turn + (i / RING_CANDIDATES) * Math.PI * 2;
    const x = arena.x + Math.sin(angle) * ring;
    const z = arena.z + Math.cos(angle) * ring;
    let clear = Infinity;
    for (const other of others) clear = Math.min(clear, distanceTo(other, x, z));
    candidates.push({ x, z, clear });
  }
  candidates.sort((a, b) => b.clear - a.clear);
  for (const candidate of candidates) {
    const spot = openGroundNear(world, arena, candidate.x, candidate.z);
    if (spot) return spot;
  }
  return candidates[0];
}

/**
 * Where a tank that cannot get out of where it is gets put: the nearest open
 * ground that is inside the arena, not down in the valley, and clear of the
 * other tanks. With none near by, as a tank that comes back after being destroyed.
 */
export function recoverySpot(
  world: World,
  arena: Arena,
  from: Spot,
  others: readonly Spot[],
  random: () => number = Math.random,
): Spot {
  const { spawnRing } = config.arcade;
  // Away from the village only as far as it already is, so never over to the valley's far bank.
  const reach = Math.min(
    arena.radius - EDGE_CLEARANCE,
    Math.max(arena.radius * spawnRing, distanceTo(arena, from.x, from.z)),
  );
  const spot = findRespawnSpot(
    world,
    from.x,
    from.z,
    (x, z) =>
      distanceTo(arena, x, z) <= reach &&
      others.every((other) => distanceTo(other, x, z) >= TANK_CLEARANCE) &&
      !inValley(world, arena, x, z),
  );
  return spot ?? respawnSpot(world, arena, others, random);
}

/**
 * Somewhere in the arena to put a crate, or null if none was found this time: away from
 * the others and from the tanks, not down in the valley, and not hidden in a hedge.
 */
export function crateSpot(
  world: World,
  arena: Arena,
  taken: readonly Spot[],
  random: () => number = Math.random,
): Spot | null {
  const reach = arena.radius - EDGE_CLEARANCE * 2;
  for (let attempt = 0; attempt < CRATE_ATTEMPTS; attempt++) {
    // Evenly over the area, not bunched in the middle.
    const distance = Math.sqrt(random()) * reach;
    const angle = random() * Math.PI * 2;
    const spot = openGroundNear(
      world,
      arena,
      arena.x + Math.sin(angle) * distance,
      arena.z + Math.cos(angle) * distance,
    );
    if (!spot || inValley(world, arena, spot.x, spot.z)) continue;
    if (inLeaves(world, spot.x, spot.z)) continue;
    if (taken.some((other) => distanceTo(other, spot.x, spot.z) < CRATE_SPACING)) continue;
    return spot;
  }
  return null;
}
