import { config, weaponKeys, type WeaponConfig } from '../config';
import { launchPitch } from '../tank/ballistics';
import type { TankIntent } from '../tank/intent';
import { angleDelta } from '../util/angles';
import { blocks } from '../world/blocks';
import { raycastVoxels } from '../world/raycast';
import { WADING_DEPTH } from '../world/world';

export const difficulties = ['easy', 'normal', 'hard'] as const;
export type Difficulty = (typeof difficulties)[number];

interface Blocks {
  getBlock(x: number, y: number, z: number): number;
  /** Height of the water's surface, in a world that has water. */
  waterLevel?: number;
}

/** What a bot knows about its own tank. */
export interface BotSelf {
  id: number;
  x: number;
  /** Height of the middle of the tank's underside. */
  y: number;
  z: number;
  yaw: number;
  /** Blocks per second along the way it faces; negative in reverse. */
  speed: number;
  /** How far the gun is from where it was last told to point, in radians. */
  aimOff: number;
  /** The selected weapon, and whether shells of a burst are still to leave the gun. */
  selected: number;
  bursting: boolean;
  /** Shots left, and how loaded each weapon is from 0 to 1, by its place in `weaponKeys`. */
  ammo: readonly number[];
  readiness(weapon: number): number;
  /** Its health, from 0 to 1. */
  health: number;
}

/** What a bot knows about another tank. */
export interface BotEnemy {
  id: number;
  x: number;
  y: number;
  z: number;
  velocityX: number;
  velocityZ: number;
  alive: boolean;
  /** Just respawned: nothing can hurt it yet. */
  shielded: boolean;
}

export interface Spot {
  x: number;
  z: number;
}

export interface Arena extends Spot {
  /** Height of the ground in the middle. */
  y: number;
  radius: number;
}

const CANNON = 0;
const MACHINE_GUN = 1;
const MORTAR = 2;
const ROCKETS = 3;
const MEGA_BOMB = 4;

/** Seconds between looks at the way ahead, and between checks of whether the target is in view. */
const STEER_INTERVAL = 0.1;
const SIGHT_INTERVAL = 0.25;
/** How far to either side of the wanted heading a bot looks for a way round, in radians, nearest first. */
const DETOURS = [0, 0.5, 1, 1.6, 2.4];
/** A bot keeps this far inside the arena's edge, and turns back for the middle this far from it. */
const EDGE_FEELER = 3;
const EDGE_MARGIN = 7;
/** Another tank this far to the side of the way ahead is in the way. */
const TANK_BERTH = 4.5;
/** Seconds spent backing out of a tight spot, and for how long after that walls are gone round, not through. */
const BACK_OUT = 1;
const CAREFUL = 5;
/** Height above a tank's underside of its eyes, of its gun and of the part of an enemy it aims for. */
const EYE_HEIGHT = 2.3;
const GUN_HEIGHT = 1.6;
const AIM_HEIGHT = 1.1;
/** A bot shoots at what it cannot see only this close, to break through to it. */
const BLIND_RANGE = 45;
/** Blocks this near the enemy do not hide it: it stands on some of them. */
const SIGHT_TOLERANCE = 1.5;
/** A shell has to go off this much further away than its blast reaches: the tank is hurt from its hull outwards, and drives on. */
const BLAST_MARGIN = 3;
/** Seconds between looks at whether the tank is down a hole. */
const HOLE_INTERVAL = 0.5;
/** Places on a ring round the tank where the height of the ground is taken, and how far up and down from the tank it is looked for. */
const RING_POINTS = 12;
const RING_UP = 16;
const RING_DOWN = 4;

function pick<T>(difficulty: Difficulty, easy: T, normal: T, hard: T): T {
  return difficulty === 'easy' ? easy : difficulty === 'normal' ? normal : hard;
}

function solid(world: Blocks, x: number, y: number, z: number): boolean {
  return blocks[world.getBlock(x, y, z)].obstructs;
}

/** Can a tank at speed smash through this block? */
function breaksWhenRammed(world: Blocks, x: number, y: number, z: number): boolean {
  const block = blocks[world.getBlock(x, y, z)];
  return !block.obstructs || (!block.ground && block.hardness <= config.ram.power);
}

/** How far away a weapon's shell has to go off for its blast to leave the tank that fired it alone. */
function safeDistance(weapon: WeaponConfig): number {
  return weapon.radius * config.arcade.splashScale + BLAST_MARGIN;
}

/**
 * Would a shell fired at a point go off against something so close to the gun
 * that its blast catches the tank that fired it too? Looks the way the barrel
 * points, which for a lobbed shell is up: into the tree it stands under, say.
 */
function hitsCloseBy(
  self: BotSelf,
  weapon: WeaponConfig,
  x: number,
  y: number,
  z: number,
  world: Blocks,
): boolean {
  const gun = self.y + GUN_HEIGHT;
  const dx = x - self.x;
  const dz = z - self.z;
  const flat = Math.hypot(dx, dz);
  const { shellSpeed, shellGravity, lob } = weapon;
  // Out of range, the gun is held at the angle that throws furthest.
  const pitch = launchPitch(flat, y - gun, shellSpeed, shellGravity, lob) ?? Math.PI / 4;
  const up = Math.tan(pitch) * flat;
  return raycastVoxels(world, self.x, gun, self.z, dx, up, dz, safeDistance(weapon)) !== null;
}

/**
 * The height of the ground round about a place: the middle one of the heights
 * on a ring `radius` blocks out. Only earth and rock count, so houses and
 * trees on the ring make no difference, and neither does the odd crater.
 */
function groundAround(world: Blocks, self: BotSelf, radius: number): number {
  const base = Math.floor(self.y);
  const heights: number[] = [];
  for (let i = 0; i < RING_POINTS; i++) {
    const angle = (i / RING_POINTS) * Math.PI * 2;
    const x = Math.floor(self.x + Math.sin(angle) * radius);
    const z = Math.floor(self.z + Math.cos(angle) * radius);
    let y = base + RING_UP;
    while (y > base - RING_DOWN && !blocks[world.getBlock(x, y - 1, z)].ground) y--;
    heights.push(y);
  }
  heights.sort((a, b) => a - b);
  return heights[RING_POINTS >> 1];
}

/**
 * The driver of one of the computer's tanks. Each step it looks at where it
 * is, where the others are and what is around it, and fills in what it wants
 * its tank to do: the same thing the player's keys and mouse fill in.
 *
 * It picks the nearest enemy, closes to a comfortable range and circles
 * there, feels its way round what it cannot drive through, leads its target,
 * and misses by an amount that depends on the difficulty.
 */
export class Bot {
  /** The enemy being fought: its id, or -1. */
  target = -1;
  /** How much nearer or further than usual this bot likes to fight. */
  private readonly rangeScale: number;
  /** A lasting like or dislike of each enemy, so the bots do not all pick the same one. */
  private readonly bias = new Map<number, number>();
  private retargetLeft = 0;
  private reactionLeft = 0;
  private holdLeft = 0;
  /** Seconds left of a run of machine-gun fire. */
  private sprayLeft = 0;
  private weapon = CANNON;
  private weaponLeft = 0;
  private canSee = false;
  /** What hides the enemy is the ground itself: a hillside, or the side of the hole the bot is in. */
  private groundInWay = false;
  private sightLeft = 0;
  /** Where the next shots will stray to, as a fraction of the distance, and for how long. */
  private readonly aimError = { x: 0, y: 0, z: 0 };
  private aimErrorLeft = 0;
  /** The heading last chosen, or null if every way was shut, and when to look again. */
  private heading: number | null = 0;
  private steerLeft = 0;
  /** Which side it goes round things, and circles its target: 1 is left. */
  private side: number;
  private circle: number;
  private circleLeft = 0;
  /** Where it was when it last checked that it was getting anywhere. */
  private checkX = 0;
  private checkZ = 0;
  private checkLeft = 0;
  private triedToDrive = 0;
  private strikes = 0;
  /** Where it went down a hole, and the seconds it has wanted to drive since without getting clear of there. */
  private roamX = 0;
  private roamZ = 0;
  private roamFor = 0;
  /** Whether it is well below the ground around it, and when to look again. */
  private inHole = false;
  private holeLeft = 0;
  private backLeft = 0;
  private carefulLeft = 0;
  /** Seconds it will go on trying for a crate, and seconds for which it has given up on them. */
  private cratePatience = 0;
  private crateSulk = 0;
  /** Seconds it has been in the water. */
  private soakedFor = 0;

  constructor(
    private readonly difficulty: Difficulty,
    private readonly random: () => number = Math.random,
  ) {
    this.rangeScale = 0.8 + random() * 0.4;
    this.side = random() < 0.5 ? 1 : -1;
    this.circle = random() < 0.5 ? 1 : -1;
    this.cratePatience = config.bots.cratePatience;
  }

  /** Start afresh, for a tank that is back in the fight after being destroyed. */
  reset(self: Spot): void {
    this.target = -1;
    this.retargetLeft = 0;
    this.holdLeft = 0;
    this.sprayLeft = 0;
    this.cratePatience = config.bots.cratePatience;
    this.crateSulk = 0;
    this.moved(self);
  }

  /**
   * The tank has been put down somewhere else, as it asked: forget the way it
   * was going and how long it had been getting nowhere. Who it is fighting,
   * and what it thinks of the crate it was after, stay as they were.
   */
  moved(self: Spot): void {
    this.heading = 0;
    this.steerLeft = 0;
    this.sightLeft = 0;
    this.checkX = self.x;
    this.checkZ = self.z;
    this.checkLeft = config.bots.stuckSeconds;
    this.triedToDrive = 0;
    this.strikes = 0;
    this.backLeft = 0;
    this.carefulLeft = 0;
    this.roamX = self.x;
    this.roamZ = self.z;
    this.roamFor = 0;
    this.holeLeft = 0;
    this.soakedFor = 0;
  }

  /**
   * One step of thought. What the bot wants its tank to do goes into `intent`.
   * `repairs` are the hearts lying about, left by destroyed tanks.
   */
  think(
    self: BotSelf,
    enemies: readonly BotEnemy[],
    crates: readonly Spot[],
    world: Blocks,
    arena: Arena,
    stepSeconds: number,
    intent: TankIntent,
    repairs: readonly Spot[] = [],
  ): void {
    intent.unstick = false;
    intent.fire = false;
    const enemy = this.chooseTarget(self, enemies, stepSeconds);
    const distance = enemy ? Math.hypot(enemy.x - self.x, enemy.y - self.y, enemy.z - self.z) : 0;

    if (enemy) this.look(self, enemy, world, stepSeconds);
    else this.canSee = this.groundInWay = false;
    this.chooseWeapon(self, enemy, distance, world, stepSeconds);
    intent.weapon = this.weapon;

    const goal = this.chooseGoal(self, enemy, distance, crates, repairs, arena, stepSeconds);
    this.drive(self, goal, enemies, world, arena, stepSeconds, intent);
    this.noteWater(self, world, stepSeconds, intent);

    if (!enemy) {
      intent.aimMode = 'none';
      return;
    }
    this.aim(self, enemy, distance, stepSeconds, intent);
    this.decideToFire(self, enemy, distance, world, stepSeconds, intent);
  }

  // --- Who to fight ----------------------------------------------------------

  private chooseTarget(
    self: BotSelf,
    enemies: readonly BotEnemy[],
    stepSeconds: number,
  ): BotEnemy | null {
    this.retargetLeft -= stepSeconds;
    let current = enemies.find((enemy) => enemy.id === this.target && enemy.alive) ?? null;
    if (current && this.retargetLeft > 0) return current;
    this.retargetLeft = 1.5 + this.random();

    let best: BotEnemy | null = null;
    let bestScore = Infinity;
    for (const enemy of enemies) {
      if (!enemy.alive || enemy.id === self.id) continue;
      let bias = this.bias.get(enemy.id);
      if (bias === undefined) this.bias.set(enemy.id, (bias = 0.75 + this.random() * 0.5));
      let score = Math.hypot(enemy.x - self.x, enemy.z - self.z) * bias;
      // Stay on the one already being fought unless another is clearly nearer.
      if (enemy.id === this.target) score *= 0.7;
      if (enemy.shielded) score *= 3;
      if (score < bestScore) {
        bestScore = score;
        best = enemy;
      }
    }
    if (best?.id !== this.target) {
      this.target = best?.id ?? -1;
      const b = config.bots;
      this.reactionLeft = pick(this.difficulty, b.reactionEasy, b.reactionNormal, b.reactionHard);
      this.sightLeft = 0;
    }
    current = best;
    return current;
  }

  private look(self: BotSelf, enemy: BotEnemy, world: Blocks, stepSeconds: number): void {
    this.sightLeft -= stepSeconds;
    if (this.sightLeft > 0) return;
    this.sightLeft = SIGHT_INTERVAL;
    const dx = enemy.x - self.x;
    const dy = enemy.y - self.y;
    const dz = enemy.z - self.z;
    const reach = Math.hypot(dx, dy, dz) - SIGHT_TOLERANCE;
    const eye = self.y + EYE_HEIGHT;
    const hit = reach > 0 ? raycastVoxels(world, self.x, eye, self.z, dx, dy, dz, reach) : null;
    this.canSee = hit === null;
    this.groundInWay = hit !== null && blocks[hit.block].ground;
  }

  // --- What to fire ----------------------------------------------------------

  private chooseWeapon(
    self: BotSelf,
    enemy: BotEnemy | null,
    distance: number,
    world: Blocks,
    stepSeconds: number,
  ): void {
    this.weaponLeft -= stepSeconds;
    // Changing weapon cuts a salvo short.
    if (self.bursting) return;
    const empty = self.ammo[this.weapon] <= 0;
    if (this.weaponLeft > 0 && !empty) return;
    this.weaponLeft = 0.5;
    this.weapon = enemy ? this.bestWeapon(self, enemy, distance, world) : CANNON;
  }

  private bestWeapon(self: BotSelf, enemy: BotEnemy, distance: number, world: Blocks): number {
    const { megaBomb } = config;
    if (
      self.ammo[MEGA_BOMB] > 0 &&
      distance > safeDistance(megaBomb) + 3 &&
      distance < 70 &&
      // Not behind a wall: the bomb would go off against it.
      !hitsCloseBy(self, megaBomb, enemy.x, enemy.y + AIM_HEIGHT, enemy.z, world)
    ) {
      return MEGA_BOMB;
    }
    if (self.ammo[ROCKETS] > 0 && this.canSee && distance > 10 && distance < 60) return ROCKETS;
    if (self.ammo[MORTAR] > 0 && distance > 22 && distance < 62) return MORTAR;
    if (self.ammo[MACHINE_GUN] > 0 && this.canSee && distance < 20) return MACHINE_GUN;
    return CANNON;
  }

  // --- Where to go -----------------------------------------------------------

  private readonly goal = { x: 0, z: 0 };

  private chooseGoal(
    self: BotSelf,
    enemy: BotEnemy | null,
    distance: number,
    crates: readonly Spot[],
    repairs: readonly Spot[],
    arena: Arena,
    stepSeconds: number,
  ): Spot {
    const b = config.bots;
    const { goal } = this;
    goal.x = arena.x;
    goal.z = arena.z;
    // Too near the edge: nothing matters more than getting back in.
    if (Math.hypot(self.x - arena.x, self.z - arena.z) > arena.radius - EDGE_MARGIN) return goal;

    // Badly hurt, with a heart lying near: that comes before weapons and before the fight.
    // It will not lie there long, so there is no need to give up on one that cannot be reached.
    if (self.health < b.repairBelow) {
      let nearest: Spot | null = null;
      let nearestDistance = b.repairRange;
      for (const repair of repairs) {
        const away = Math.hypot(repair.x - self.x, repair.z - self.z);
        if (away < nearestDistance) {
          nearestDistance = away;
          nearest = repair;
        }
      }
      if (nearest) {
        goal.x = nearest.x;
        goal.z = nearest.z;
        return goal;
      }
    }

    // Without a special weapon, a crate close by is worth the trip.
    const armed = self.ammo[MORTAR] > 0 || self.ammo[ROCKETS] > 0 || self.ammo[MEGA_BOMB] > 0;
    this.crateSulk -= stepSeconds;
    if (armed || this.crateSulk > 0) {
      this.cratePatience = b.cratePatience;
    } else {
      let nearest: Spot | null = null;
      let nearestDistance = Math.min(b.crateRange, enemy ? distance * 1.3 : Infinity);
      for (const crate of crates) {
        const away = Math.hypot(crate.x - self.x, crate.z - self.z);
        if (away < nearestDistance) {
          nearestDistance = away;
          nearest = crate;
        }
      }
      if (nearest) {
        // One it cannot get to, across the valley perhaps, is given up on after a while.
        this.cratePatience -= stepSeconds;
        if (this.cratePatience <= 0) this.crateSulk = b.crateSulk;
        goal.x = nearest.x;
        goal.z = nearest.z;
        return goal;
      }
      this.cratePatience = b.cratePatience;
    }
    if (!enemy) return goal;

    this.circleLeft -= stepSeconds;
    if (this.circleLeft <= 0) {
      this.circleLeft = 3 + this.random() * 4;
      if (this.random() < 0.5) this.circle = -this.circle;
    }
    const flat = Math.max(0.001, Math.hypot(enemy.x - self.x, enemy.z - self.z));
    const towardX = (enemy.x - self.x) / flat;
    const towardZ = (enemy.z - self.z) / flat;
    const near = b.nearRange * this.rangeScale;
    const far = b.farRange * this.rangeScale;
    // Closing in while it cannot be seen, backing off when too close, and circling in between.
    let along = 0;
    if (flat > far || !this.canSee) along = 1;
    else if (flat < near) along = -1;
    const around = along === 1 && flat > far ? 0 : this.circle;
    goal.x = self.x + (towardX * along + towardZ * around) * 12;
    goal.z = self.z + (towardZ * along - towardX * around) * 12;
    return goal;
  }

  private drive(
    self: BotSelf,
    goal: Spot,
    enemies: readonly BotEnemy[],
    world: Blocks,
    arena: Arena,
    stepSeconds: number,
    intent: TankIntent,
  ): void {
    const { controls } = intent;
    const toGoal = Math.hypot(goal.x - self.x, goal.z - self.z);
    this.carefulLeft -= stepSeconds;
    this.noteProgress(self, stepSeconds, intent);
    this.noteRoaming(self, this.backLeft > 0 || toGoal >= 1.5, world, stepSeconds, intent);

    if (this.backLeft > 0) {
      this.backLeft -= stepSeconds;
      controls.throttle = -1;
      controls.steer = this.side;
      controls.boost = false;
      this.triedToDrive += stepSeconds;
      return;
    }

    this.steerLeft -= stepSeconds;
    if (this.steerLeft <= 0) {
      this.steerLeft = STEER_INTERVAL;
      const wanted = Math.atan2(goal.x - self.x, goal.z - self.z);
      this.heading = toGoal < 1.5 ? null : this.findWay(self, wanted, enemies, world, arena);
    }
    if (this.heading === null) {
      // Arrived, or shut in on every side: back away a little if it is the second.
      controls.throttle = toGoal < 1.5 ? 0 : -0.6;
      controls.steer = toGoal < 1.5 ? 0 : this.side;
      controls.boost = false;
      if (toGoal >= 1.5) this.triedToDrive += stepSeconds;
      return;
    }
    const turn = angleDelta(self.yaw, this.heading);
    const off = Math.abs(turn);
    controls.steer = Math.max(-1, Math.min(1, turn * 2.5));
    // Turn on the spot when facing the wrong way, and take corners gently.
    controls.throttle = off < 0.5 ? 1 : off < 1.2 ? 0.5 : 0;
    controls.boost = off < 0.25 && toGoal > 25;
    if (controls.throttle > 0.3) this.triedToDrive += stepSeconds;
  }

  /** Every so often, see whether the tank has got anywhere; if not, back out, and in the end ask to be moved. */
  private noteProgress(self: BotSelf, stepSeconds: number, intent: TankIntent): void {
    const b = config.bots;
    this.checkLeft -= stepSeconds;
    if (this.checkLeft > 0) return;
    const moved = Math.hypot(self.x - this.checkX, self.z - this.checkZ);
    const trying = this.triedToDrive > b.stuckSeconds * 0.6;
    this.checkX = self.x;
    this.checkZ = self.z;
    this.checkLeft = b.stuckSeconds;
    this.triedToDrive = 0;
    if (!trying || moved >= b.stuckDistance) {
      if (moved >= b.stuckDistance) this.strikes = 0;
      return;
    }
    this.strikes++;
    if (this.strikes >= b.stuckLimit) {
      this.strikes = 0;
      intent.unstick = true;
      return;
    }
    this.backLeft = BACK_OUT;
    this.carefulLeft = CAREFUL;
    this.side = this.random() < 0.5 ? 1 : -1;
  }

  /**
   * A tank in a crater can move about, so it never counts as stuck, yet it gets
   * nowhere: the sides are too steep to climb. One that has been down a hole
   * for `trappedSeconds`, wanting to drive, without once getting
   * `trappedDistance` from where it began asks to be moved.
   */
  private noteRoaming(
    self: BotSelf,
    wantsToDrive: boolean,
    world: Blocks,
    stepSeconds: number,
    intent: TankIntent,
  ): void {
    const b = config.bots;
    this.holeLeft -= stepSeconds;
    if (this.holeLeft <= 0) {
      this.holeLeft = HOLE_INTERVAL;
      this.inHole = groundAround(world, self, b.trappedDistance) - self.y >= b.trappedDepth;
    }
    const away = Math.hypot(self.x - this.roamX, self.z - this.roamZ);
    // On open ground a bot may well fight on one spot for a while: that is not being trapped.
    if (!this.inHole || away >= b.trappedDistance) {
      this.roamX = self.x;
      this.roamZ = self.z;
      this.roamFor = 0;
      return;
    }
    if (wantsToDrive) this.roamFor += stepSeconds;
    if (this.roamFor < b.trappedSeconds) return;
    this.roamFor = 0;
    intent.unstick = true;
  }

  /**
   * A tank that has gone into the sea, off a quay or a pier that fell away under
   * it, has no way back up. After a moment in the water it asks to be moved.
   */
  private noteWater(self: BotSelf, world: Blocks, stepSeconds: number, intent: TankIntent): void {
    const water = world.waterLevel ?? 0;
    if (self.y > water - WADING_DEPTH) {
      this.soakedFor = 0;
      return;
    }
    this.soakedFor += stepSeconds;
    if (this.soakedFor < config.bots.soakedSeconds) return;
    this.soakedFor = 0;
    intent.unstick = true;
  }

  /** The clear heading nearest the wanted one, or null if there is none. */
  private findWay(
    self: BotSelf,
    wanted: number,
    enemies: readonly BotEnemy[],
    world: Blocks,
    arena: Arena,
  ): number | null {
    for (const detour of DETOURS) {
      for (const side of detour === 0 ? [1] : [this.side, -this.side]) {
        const heading = wanted + detour * side;
        if (!this.isClear(self, heading, enemies, world, arena)) continue;
        // Keep going round the same side, so as not to dither in front of a wall.
        if (detour !== 0) this.side = side;
        return heading;
      }
    }
    return null;
  }

  /** Could the tank drive a little way along a heading? Walls, drops, water, the arena's edge and other tanks say no. */
  isClear(
    self: BotSelf,
    heading: number,
    enemies: readonly BotEnemy[],
    world: Blocks,
    arena: Arena,
  ): boolean {
    const { lookAhead, maxDrop, maxDescent } = config.bots;
    const sin = Math.sin(heading);
    const cos = Math.cos(heading);
    for (const enemy of enemies) {
      if (!enemy.alive || enemy.id === self.id) continue;
      const dx = enemy.x - self.x;
      const dz = enemy.z - self.z;
      const ahead = dx * sin + dz * cos;
      const across = dx * cos - dz * sin;
      if (ahead > 0 && ahead < lookAhead + 3 && Math.abs(across) < TANK_BERTH) return false;
    }

    const inside = Math.hypot(self.x - arena.x, self.z - arena.z) <= arena.radius - EDGE_FEELER;
    const half = config.tank.width / 2 - 0.3;
    const careful = this.carefulLeft > 0;
    const base = Math.floor(self.y + 0.5);
    // Ground with water over a tank's tracks is not driven onto. A bot already in the water may go anywhere: that is its way out.
    const water = world.waterLevel ?? 0;
    const tooDeep = self.y > water - WADING_DEPTH ? water - WADING_DEPTH : -Infinity;
    // Feel along the middle and both edges of the tank, a block at a time, from just past its nose.
    const first = Math.ceil(config.tank.length / 2);
    for (const lateral of [0, -half, half]) {
      let floor = base;
      for (let ahead = first; ahead <= first + lookAhead; ahead++) {
        const x = Math.floor(self.x + sin * ahead + cos * lateral);
        const z = Math.floor(self.z + cos * ahead - sin * lateral);
        if (
          inside &&
          Math.hypot(x + 0.5 - arena.x, z + 0.5 - arena.z) > arena.radius - EDGE_FEELER
        ) {
          return false;
        }
        const low = solid(world, x, floor, z);
        const high = solid(world, x, floor + 1, z);
        if (!low && !high) {
          // Level ground or a drop: find how far down it goes.
          let ground = floor;
          while (ground > floor - maxDrop - 1 && !solid(world, x, ground - 1, z)) ground--;
          if (ground < floor - maxDrop) return false;
          floor = ground;
          // Step by step it would get down, but not back up.
          if (base - floor > maxDescent) return false;
          // Down a beach or into a flooded crater, a step at a time.
          if (floor <= tooDeep) return false;
        } else if (low && !high && !solid(world, x, floor + 2, z)) {
          // A step the tank climbs.
          floor++;
        } else {
          // A wall. Going fast enough, or with room to get going, the tank smashes through the weaker sorts.
          const canRam = !careful && (self.speed >= 6 || ahead - first >= 4);
          if (!canRam) return false;
          if (!breaksWhenRammed(world, x, floor, z) || !breaksWhenRammed(world, x, floor + 1, z)) {
            return false;
          }
        }
      }
    }
    return true;
  }

  // --- Aiming and firing -----------------------------------------------------

  private aim(
    self: BotSelf,
    enemy: BotEnemy,
    distance: number,
    stepSeconds: number,
    intent: TankIntent,
  ): void {
    const b = config.bots;
    this.aimErrorLeft -= stepSeconds;
    if (this.aimErrorLeft <= 0) {
      this.aimErrorLeft = 0.5 + this.random() * 0.6;
      const spread = pick(this.difficulty, b.aimErrorEasy, b.aimErrorNormal, b.aimErrorHard);
      this.aimError.x = (this.random() * 2 - 1) * spread;
      this.aimError.y = (this.random() * 2 - 1) * spread * 0.35;
      this.aimError.z = (this.random() * 2 - 1) * spread;
    }
    const weapon = config[weaponKeys[self.selected]];
    // Aim where the target will be when the shell gets there. A lobbed shell takes far longer.
    const flight = weapon.lob
      ? (1.8 * weapon.shellSpeed) / Math.max(1, weapon.shellGravity)
      : distance / Math.max(1, weapon.shellSpeed);
    const lead = flight * pick(this.difficulty, 0.4, 0.8, 1);
    intent.aimMode = 'point';
    intent.aimPoint.x = enemy.x + enemy.velocityX * lead + this.aimError.x * distance;
    intent.aimPoint.y = enemy.y + AIM_HEIGHT + this.aimError.y * distance;
    intent.aimPoint.z = enemy.z + enemy.velocityZ * lead + this.aimError.z * distance;
  }

  private decideToFire(
    self: BotSelf,
    enemy: BotEnemy,
    distance: number,
    world: Blocks,
    stepSeconds: number,
    intent: TankIntent,
  ): void {
    const b = config.bots;
    this.reactionLeft -= stepSeconds;
    this.holdLeft -= stepSeconds;
    this.sprayLeft -= stepSeconds;
    // Wait for the weapon it has asked for.
    if (self.selected !== this.weapon || enemy.shielded) return;
    if (this.reactionLeft > 0 || distance > b.maxRange) return;
    const weapon = config[weaponKeys[self.selected]];
    // Not so close that the blast would catch the bot too.
    if (distance < safeDistance(weapon)) return;
    const tolerance = b.aimTolerance * (Math.PI / 180) * (self.selected === MACHINE_GUN ? 2 : 1);
    if (self.aimOff > tolerance) return;
    // A wall in the way is shot at from close by, to get through it. The ground is not: that
    // only digs a hole, and from inside one it digs it deeper. A lobbed shell goes over either.
    if (!this.canSee && !weapon.lob && (this.groundInWay || distance > BLIND_RANGE)) return;
    // Nor at anything, wall or corner, that the shell would meet too close to the bot. Looked at
    // along the gun's own line, which leads the enemy and so may meet what the eyes see past.
    const { x, y, z } = intent.aimPoint;
    if (hitsCloseBy(self, weapon, x, y, z, world)) return;

    const hesitation = pick(
      this.difficulty,
      b.hesitationEasy,
      b.hesitationNormal,
      b.hesitationHard,
    );
    if (self.selected === MACHINE_GUN) {
      // In runs, with a pause between them.
      if (this.sprayLeft <= 0) {
        if (this.holdLeft > 0) return;
        this.sprayLeft = 0.5 + this.random() * 0.7;
        this.holdLeft = this.sprayLeft + 0.3 + this.random() * hesitation;
      }
      intent.fire = true;
      return;
    }
    if (this.holdLeft > 0 || self.readiness(self.selected) < 1) return;
    intent.fire = true;
    // Shooting at a wall to get through it is done at a slower pace.
    this.holdLeft = this.random() * hesitation + (this.canSee ? 0 : 0.8);
  }
}
