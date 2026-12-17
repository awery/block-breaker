import { config } from '../config';
import { angleDelta, DEG } from '../util/angles';
import { hasLineOfSight, raycastVoxels } from '../world/raycast';

interface Blocks {
  getBlock(x: number, y: number, z: number): number;
}

/** The tank being helped: the middle of its underside, and the compass direction its gun points in. */
export interface AssistSelf {
  x: number;
  y: number;
  z: number;
  gunYaw: number;
  /** Whether the turret is on its way back to straight ahead, as it was asked to be. */
  centring: boolean;
}

/** A tank the gun could follow. */
export interface AssistTarget {
  id: number;
  x: number;
  y: number;
  z: number;
  alive: boolean;
}

/** What the help makes of the aiming keys on one step. */
export interface AssistResult {
  /** The tank the gun is following: its id, or -1. The gun is then laid on `point`. */
  locked: number;
  /** With nothing followed: the aiming keys as they should reach the tank. */
  turn: number;
  raise: number;
  /** With nothing followed: whether the barrel is raised by itself for the range to `point`. */
  elevate: boolean;
  point: { x: number; y: number; z: number };
}

/** Height above a tank's underside of the eye that looks for targets. */
const EYE_HEIGHT = 2.6;
/** Height above a tank's underside of the part of it the gun is laid on. */
export const AIM_HEIGHT = 1.1;
/** Seconds between looks for a new target, and between checks that the one followed is still in view. */
const LOOK_INTERVAL = 0.15;
/** How close to a target the line of sight has to get to count as reaching it, in blocks. */
const SIGHT_TOLERANCE = 2;

/**
 * Help with aiming from the keyboard, where turning the turret and raising
 * the gun by hand while driving is a lot to do at once.
 *
 * - With an enemy near the line of the gun and in view, the gun follows it
 *   by itself: turret and barrel both. It aims at where the enemy is, not
 *   where it will be, and turns no faster than the turret does.
 * - Tapping a turning key moves on to the next enemy on that side. With none
 *   there, the key turns the turret by hand as long as it is held, and the gun
 *   picks up whoever is in front of it when the key is let go.
 * - With no enemy followed, the turret is turned by hand and the barrel sets
 *   itself for the range to whatever is in the gun's line. Raising or lowering
 *   it by hand takes that over, until `centre` or the next enemy followed.
 * - Centring the turret lets go of the enemy, and the gun picks up no other
 *   until it points straight ahead, unless a turning key is tapped.
 *
 * This holds no tank and draws nothing: it turns keys into what the tank is
 * asked to do.
 */
export class AimAssist {
  /** The tank being followed: its id, or -1. */
  locked = -1;
  /** Whether the barrel has been taken over by hand. */
  private manualPitch = false;
  private lastTurn = 0;
  /** A tap has just moved the gun on to another tank: the key does not also turn the turret until it is let go. */
  private switching = false;
  private lookLeft = 0;
  /** Seconds the tank followed has been out of view. */
  private hiddenFor = 0;
  private readonly result: AssistResult = {
    locked: -1,
    turn: 0,
    raise: 0,
    elevate: false,
    point: { x: 0, y: 0, z: 0 },
  };

  /** Let go of everything, for a tank that has been put down somewhere new. */
  reset(): void {
    this.locked = -1;
    this.manualPitch = false;
    this.lastTurn = 0;
    this.switching = false;
    this.lookLeft = 0;
    this.hiddenFor = 0;
  }

  /** The turret is being centred: let go of the tank followed, and the barrel goes back to setting itself. */
  centre(): void {
    this.locked = -1;
    this.manualPitch = false;
    this.lookLeft = 0;
  }

  /**
   * One step. `turn` and `raise` are the aiming keys, each -1, 0 or 1;
   * positive turns left and raises. The result is reused between calls.
   */
  update(
    self: AssistSelf,
    turn: number,
    raise: number,
    targets: readonly AssistTarget[],
    world: Blocks,
    stepSeconds: number,
  ): AssistResult {
    const c = config.controls;
    const pressed = turn !== 0 && turn !== this.lastTurn;
    this.lastTurn = turn;
    if (turn === 0) this.switching = false;

    let target = this.locked < 0 ? null : (targets.find((t) => t.id === this.locked) ?? null);
    if (target && !this.stillThere(self, target, world, stepSeconds)) target = null;

    if (pressed) {
      // On to the next tank that way, if there is one; otherwise the key turns the turret.
      const next = this.nearest(self, targets, world, c.lockSwitchArc * DEG, turn, target);
      this.switching = next !== null;
      target = next;
      this.hiddenFor = 0;
    } else if (turn !== 0 && !this.switching) {
      // Turning by hand: the gun follows no one while the key is down.
      target = null;
    } else if (!target && turn === 0 && !self.centring) {
      this.lookLeft -= stepSeconds;
      if (this.lookLeft <= 0) {
        this.lookLeft = LOOK_INTERVAL;
        target = this.nearest(self, targets, world, c.lockCone * DEG, 0, null);
        this.hiddenFor = 0;
      }
    }

    const { result } = this;
    this.locked = result.locked = target ? target.id : -1;
    if (target) {
      // The barrel is the gun's business again from here on.
      this.manualPitch = false;
      result.turn = result.raise = 0;
      result.elevate = false;
      result.point.x = target.x;
      result.point.y = target.y + AIM_HEIGHT;
      result.point.z = target.z;
      return result;
    }

    if (raise !== 0) this.manualPitch = true;
    result.turn = this.switching ? 0 : turn;
    result.raise = raise;
    result.elevate = !this.manualPitch;
    if (result.elevate) this.sight(self, world, result.point);
    return result;
  }

  /** Is the tank followed still one to follow? Out of view it is kept for a moment, in case it comes back. */
  private stillThere(
    self: AssistSelf,
    target: AssistTarget,
    world: Blocks,
    stepSeconds: number,
  ): boolean {
    const c = config.controls;
    if (!target.alive) return false;
    // A little further than it can be picked up at, so one at the limit does not come and go.
    if (Math.hypot(target.x - self.x, target.z - self.z) > c.lockRange * 1.1) return false;
    this.lookLeft -= stepSeconds;
    if (this.lookLeft <= 0) {
      this.lookLeft = LOOK_INTERVAL;
      if (this.sees(self, target, world)) this.hiddenFor = 0;
      else this.hiddenFor += LOOK_INTERVAL;
    }
    return this.hiddenFor <= c.lockGrace;
  }

  private sees(self: AssistSelf, target: AssistTarget, world: Blocks): boolean {
    return hasLineOfSight(
      world,
      self.x,
      self.y + EYE_HEIGHT,
      self.z,
      target.x,
      target.y + EYE_HEIGHT,
      target.z,
      SIGHT_TOLERANCE,
    );
  }

  /**
   * The tank in range and in view that is nearest the line of the gun, within
   * `arc` radians of it. With `side` 1 or -1, only those to the left or the
   * right of the line count. `except` is left out.
   */
  private nearest(
    self: AssistSelf,
    targets: readonly AssistTarget[],
    world: Blocks,
    arc: number,
    side: number,
    except: AssistTarget | null,
  ): AssistTarget | null {
    const { lockRange } = config.controls;
    let best: AssistTarget | null = null;
    let bestOff = arc;
    for (const target of targets) {
      if (!target.alive || target === except) continue;
      const dx = target.x - self.x;
      const dz = target.z - self.z;
      if (Math.hypot(dx, dz) > lockRange) continue;
      const off = angleDelta(self.gunYaw, Math.atan2(dx, dz));
      if (side !== 0 && off * side <= 0) continue;
      if (Math.abs(off) > bestOff || !this.sees(self, target, world)) continue;
      bestOff = Math.abs(off);
      best = target;
    }
    return best;
  }

  /**
   * What the gun is pointing towards, for setting the barrel by: the first
   * thing met by a line from above the turret that slopes down to reach level
   * ground `assistRange` blocks out. A wall in the way is met sooner, a
   * hillside as it rises, the far side of a dip further off.
   */
  private sight(self: AssistSelf, world: Blocks, out: AssistResult['point']): void {
    const { assistRange, assistNearest, assistFarthest } = config.controls;
    const sin = Math.sin(self.gunYaw);
    const cos = Math.cos(self.gunYaw);
    const length = Math.hypot(assistRange, EYE_HEIGHT);
    const dx = (sin * assistRange) / length;
    const dy = -EYE_HEIGHT / length;
    const dz = (cos * assistRange) / length;
    const eyeY = self.y + EYE_HEIGHT;
    const hit = raycastVoxels(world, self.x, eyeY, self.z, dx, dy, dz, assistFarthest);
    // Nothing there, as at the top of a cliff: as if the ground carried on level.
    const distance = Math.max(assistNearest, hit ? hit.distance : length);
    out.x = self.x + dx * distance;
    out.y = eyeY + dy * distance;
    out.z = self.z + dz * distance;
  }
}
