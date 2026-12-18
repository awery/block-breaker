import type * as THREE from 'three';
import { config } from '../config';
import { clearIntent, type TankIntent } from '../tank/intent';
import type { Tank } from '../tank/tank';
import type { FlyingShell, Weapons } from '../tank/weapons';
import type { World } from '../world/world';
import type { Arena, Bot, BotEnemy, BotSelf, Spot } from './bot';
import { comesInCrates, crateAmmo, Crates, type Crate } from './crates';
import { blastDamage, distanceToTank, segmentHitsTank, tankInWay, weaponDamage } from './hits';
import { createEvents, Match, type Kill } from './match';
import { Repairs } from './repairs';
import { crateSpot, facingCentre, recoverySpot, respawnSpot, startSpots } from './spawn';

/** Standing in for "nobody" where a tank's id is expected: the blast was no one's doing. */
export const NOBODY = -1;

/** A shell cannot hit the tank that fired it until it has flown for this long, in seconds. */
const OWN_SHELL_GRACE = 0.5;

/**
 * A tank in the game with everything that goes with it. The player's is one
 * of these and so is each bot's: the game steps them all the same way, from
 * `intent`, and only differs in who fills that in.
 */
export interface Fighter {
  /** Its place in the list of fighters, and in `Match.players`. */
  id: number;
  name: string;
  /** Its colour on labels and the radar. */
  color: string;
  tank: Tank;
  weapons: Weapons;
  intent: TankIntent;
  /** The computer's driver, or null for a tank someone else drives. */
  bot: Bot | null;
  /** Where the gun is being laid, when it is aimed at a point. */
  aim: THREE.Vector3;
}

/** What a round tells the game about, so it can show it. */
export interface RoundHandlers {
  /** The countdown is over. */
  started(): void;
  /** Time is up. */
  finished(): void;
  /** A tank took damage from a blast. `attacker` may be the victim, or `NOBODY`. */
  hurt(victim: Fighter, amount: number, attacker: number): void;
  /** A tank was destroyed. It is still where it died. */
  killed(kill: Kill): void;
  /** A destroyed tank is back, at a new place. */
  revived(fighter: Fighter): void;
  collected(fighter: Fighter, crate: Crate): void;
  /** A tank drove over a heart and got `amount` of its health back. */
  repaired(fighter: Fighter, amount: number): void;
}

/**
 * One arcade round: the rules (`Match`), the crates, the hearts that destroyed
 * tanks leave behind, and the bots' thinking, applied to the tanks in the game. It moves tanks only to put them down at
 * the start and when they come back; driving, firing and drawing stay with
 * the game.
 */
export class Round {
  readonly match: Match;
  readonly crates: Crates;
  readonly repairs = new Repairs();
  private readonly events = createEvents();
  /** Every tank as the bots see it, refreshed each step. */
  private readonly seen: BotEnemy[];
  private readonly selves: BotSelf[];
  private readonly taken: Spot[] = [];

  /** @param seconds how long the fight lasts */
  constructor(
    readonly fighters: readonly Fighter[],
    seconds: number,
    readonly arena: Arena,
    private readonly handlers: RoundHandlers,
    private readonly random: () => number = Math.random,
  ) {
    this.match = new Match(
      fighters.map(({ name, bot }) => ({ name, bot: bot !== null })),
      seconds,
    );
    this.crates = new Crates(random);
    this.seen = fighters.map(({ id }) => ({
      id,
      x: 0,
      y: 0,
      z: 0,
      velocityX: 0,
      velocityZ: 0,
      alive: true,
      shielded: false,
    }));
    this.selves = fighters.map(({ id, weapons }) => ({
      id,
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
      speed: 0,
      aimOff: Infinity,
      selected: 0,
      bursting: false,
      ammo: weapons.ammo,
      readiness: (weapon: number) => weapons.readinessOf(weapon),
      health: 1,
    }));
  }

  /** Put everyone at their starting places, with the weapons a round starts with. */
  begin(world: World): void {
    const spots = startSpots(world, this.arena, this.fighters.length, this.random);
    this.fighters.forEach((fighter, index) => {
      const { x, z } = spots[index];
      fighter.weapons.reset();
      fighter.weapons.owner = fighter.id;
      this.putDown(fighter, world, x, z);
    });
    this.crates.reset();
    this.repairs.reset();
  }

  isAlive(id: number): boolean {
    return this.match.players[id].alive;
  }

  /** Whether a tank has just come back and cannot be hurt yet. */
  isShielded(id: number): boolean {
    const player = this.match.players[id];
    return player.alive && player.shieldLeft > 0;
  }

  /** Whether tanks may drive and fire: not during the countdown, nor once time is up. */
  get running(): boolean {
    return this.match.phase === 'running';
  }

  /** Have every bot decide what its tank does on this step. Tanks that may not act let go of everything. */
  think(world: World, stepSeconds: number): void {
    this.refreshSeen();
    for (const fighter of this.fighters) {
      const active = this.running && this.isAlive(fighter.id);
      if (!active) clearIntent(fighter.intent);
      if (!active || !fighter.bot) continue;
      const { state } = fighter.tank;
      const self = this.selves[fighter.id];
      self.x = state.x;
      self.y = state.y;
      self.z = state.z;
      self.yaw = state.yaw;
      self.speed = state.speed;
      self.aimOff = fighter.tank.aimOff;
      self.selected = fighter.weapons.selected;
      self.bursting = fighter.weapons.bursting;
      self.health = this.match.players[fighter.id].health / config.arcade.health;
      fighter.bot.think(
        self,
        this.seen,
        this.crates.crates,
        world,
        this.arena,
        stepSeconds,
        fighter.intent,
        this.repairs.repairs,
      );
    }
  }

  /**
   * One step of the round, after the tanks have moved: the clock, tanks coming
   * back, the arena's edge, and crates and hearts being taken. A tank in the
   * water is out of bounds just as one beyond the edge is.
   */
  step(world: World, stepSeconds: number): void {
    const { match, events, handlers, arena } = this;
    const full = config.arcade.health;
    if (match.phase === 'running') {
      for (const fighter of this.fighters) {
        const { state } = fighter.tank;
        match.setOutside(
          fighter.id,
          Math.hypot(state.x - arena.x, state.z - arena.z) > arena.radius ||
            world.submerged(state.y),
        );
      }
    }
    match.update(stepSeconds, events);
    if (events.started) handlers.started();
    for (const kill of events.kills) this.destroyed(kill);
    for (const id of events.revived) {
      const fighter = this.fighters[id];
      const spot = respawnSpot(world, arena, this.othersThan(fighter), this.random);
      this.putDown(fighter, world, spot.x, spot.z);
      handlers.revived(fighter);
    }

    if (match.phase === 'running') {
      for (const fighter of this.fighters) {
        if (!this.isAlive(fighter.id)) continue;
        const { state } = fighter.tank;
        const crate = this.crates.take(state.x, state.y, state.z);
        if (!crate) continue;
        const { ammo } = fighter.weapons;
        ammo[crate.weapon] =
          (Number.isFinite(ammo[crate.weapon]) ? ammo[crate.weapon] : 0) + crateAmmo(crate.weapon);
        handlers.collected(fighter, crate);
      }
      for (const fighter of this.fighters) {
        // A heart is left lying for a tank that needs it.
        if (!this.isAlive(fighter.id) || match.players[fighter.id].health >= full) continue;
        const { state } = fighter.tank;
        if (!this.repairs.take(state.x, state.y, state.z)) continue;
        handlers.repaired(fighter, match.heal(fighter.id, config.arcade.repairHealth));
      }
    }
    this.repairs.update(stepSeconds, world);
    this.crates.update(stepSeconds, world, () => {
      this.taken.length = 0;
      this.taken.push(...this.crates.crates);
      for (const fighter of this.fighters) this.taken.push(fighter.tank.state);
      return crateSpot(world, arena, this.taken, this.random);
    });
    if (events.finished) handlers.finished();
  }

  /**
   * Where a straight line first meets a tank: how far along it, from 0 at the
   * start to 1 at the end, or null if it meets none. Destroyed tanks do not
   * count, nor does the one whose id is `except`.
   */
  tankOnLine(
    fromX: number,
    fromY: number,
    fromZ: number,
    toX: number,
    toY: number,
    toZ: number,
    except = NOBODY,
  ): number | null {
    let nearest: number | null = null;
    for (const fighter of this.fighters) {
      if (fighter.id === except || !this.isAlive(fighter.id)) continue;
      const at = segmentHitsTank(fromX, fromY, fromZ, toX, toY, toZ, fighter.tank.state);
      if (at !== null && (nearest === null || at < nearest)) nearest = at;
    }
    return nearest;
  }

  /**
   * Has a shell met a tank on its way this step, from its previous place to
   * where it now is? If so it is moved back to where it struck, and true is returned.
   */
  shellHitsTank(shell: FlyingShell): boolean {
    const { previousX, previousY, previousZ } = shell;
    const at = this.tankOnLine(
      previousX,
      previousY,
      previousZ,
      shell.x,
      shell.y,
      shell.z,
      shell.age < OWN_SHELL_GRACE ? shell.owner : NOBODY,
    );
    if (at === null) return false;
    shell.x = previousX + (shell.x - previousX) * at;
    shell.y = previousY + (shell.y - previousY) * at;
    shell.z = previousZ + (shell.z - previousZ) * at;
    return true;
  }

  /** A weapon's shell has gone off: hurt every tank its blast reaches, the one that fired it included. */
  blast(x: number, y: number, z: number, radius: number, weapon: number, owner: number): void {
    if (!this.running || owner === NOBODY) return;
    const damage = weaponDamage(weapon);
    for (const fighter of this.fighters) {
      if (!this.match.vulnerable(fighter.id)) continue;
      const distance = distanceToTank(x, y, z, fighter.tank.state);
      const amount = blastDamage(distance, radius, damage);
      if (amount <= 0) continue;
      const kill = this.match.damage(fighter.id, amount, owner);
      this.handlers.hurt(fighter, amount, owner);
      if (kill) this.destroyed(kill);
    }
  }

  /**
   * Put a tank that cannot get out of where it is back on open ground: near
   * by, but inside the arena, out of the valley or the water and clear of the
   * other tanks.
   */
  putBack(fighter: Fighter, world: World): void {
    const { tank, bot } = fighter;
    const { state } = tank;
    const spot = recoverySpot(world, this.arena, state, this.othersThan(fighter), this.random);
    tank.place(world, spot.x, spot.z, state.yaw);
    bot?.moved(state);
  }

  /** Is another tank in the way of this one driving forwards (1) or backwards (-1)? */
  inWay(fighter: Fighter, direction: number): boolean {
    for (const other of this.fighters) {
      if (other === fighter || !this.isAlive(other.id)) continue;
      if (tankInWay(fighter.tank.state, direction, other.tank.state)) return true;
    }
    return false;
  }

  /** Give a fighter back every weapon without limit, as outside a round. */
  static freeWeapons(fighter: Fighter): void {
    fighter.weapons.ammo.fill(Infinity);
  }

  private destroyed(kill: Kill): void {
    const victim = this.fighters[kill.victim];
    // What it had picked up is lost with it.
    this.standardWeapons(victim);
    // Destroyed by another tank, it leaves a heart behind: not when it did for itself.
    if (kill.killer !== null && kill.killer !== kill.victim) {
      const { state } = victim.tank;
      this.repairs.drop(state.x, state.y, state.z);
    }
    this.handlers.killed(kill);
  }

  /** The cannon and the machine gun only; the rest come in crates. */
  private standardWeapons(fighter: Fighter): void {
    const { weapons } = fighter;
    weapons.ammo.forEach((_, weapon) => {
      weapons.ammo[weapon] = comesInCrates(weapon) ? 0 : Infinity;
    });
    weapons.select(0);
    fighter.intent.weapon = 0;
    fighter.tank.weapon = weapons.current;
  }

  private putDown(fighter: Fighter, world: World, x: number, z: number): void {
    fighter.tank.place(world, x, z, facingCentre(this.arena, x, z));
    this.standardWeapons(fighter);
    clearIntent(fighter.intent);
    fighter.bot?.reset(fighter.tank.state);
  }

  /** Where every other tank in one piece is. */
  private othersThan(fighter: Fighter): Spot[] {
    return this.fighters
      .filter((other) => other !== fighter && this.isAlive(other.id))
      .map((other) => other.tank.state);
  }

  private refreshSeen(): void {
    for (const fighter of this.fighters) {
      const { state } = fighter.tank;
      const seen = this.seen[fighter.id];
      seen.x = state.x;
      seen.y = state.y;
      seen.z = state.z;
      seen.velocityX = Math.sin(state.yaw) * state.speed;
      seen.velocityZ = Math.cos(state.yaw) * state.speed;
      seen.alive = this.isAlive(fighter.id);
      seen.shielded = this.isShielded(fighter.id);
    }
  }
}
