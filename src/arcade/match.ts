import { config } from '../config';

/** Someone taking part in a round. */
export interface Contender {
  name: string;
  /** Driven by the computer. */
  bot: boolean;
}

/** How one tank is doing in the round. Its `id` is its place in `Match.players`. */
export interface Standing extends Contender {
  id: number;
  health: number;
  alive: boolean;
  kills: number;
  deaths: number;
  /** Blocks destroyed: settles a tie on kills. */
  blocks: number;
  /** Seconds until a destroyed tank comes back. */
  respawnLeft: number;
  /** Seconds for which nothing can hurt it, after coming back. */
  shieldLeft: number;
  /** Whether it is outside the arena, and for how long it has been. */
  outside: boolean;
  outsideFor: number;
}

/** A tank destroyed. `killer` is null when the arena's edge did it; it is the victim when its own blast did. */
export interface Kill {
  victim: number;
  killer: number | null;
}

/** What happened during one step of a round. */
export interface MatchEvents {
  /** The countdown ended on this step. */
  started: boolean;
  /** Time ran out on this step. */
  finished: boolean;
  /** Tanks that have just come back and need putting down somewhere. */
  revived: number[];
  /** Tanks destroyed by staying outside the arena. */
  kills: Kill[];
}

export function createEvents(): MatchEvents {
  return { started: false, finished: false, revived: [], kills: [] };
}

/** `countdown`: everyone waits. `running`: the fight. `over`: time is up and the result stands. */
export type Phase = 'countdown' | 'running' | 'over';

/** Best first: most kills, then most blocks destroyed, then fewest deaths. */
export function compareStandings(a: Standing, b: Standing): number {
  return b.kills - a.kills || b.blocks - a.blocks || a.deaths - b.deaths || a.id - b.id;
}

/**
 * The rules of an arcade round, apart from anything that is drawn or driven:
 * the clock, each tank's health, who destroyed whom, and who wins. Whoever
 * runs the round reports what happens (`damage`, `addBlocks`, `setOutside`)
 * and acts on what `update` says.
 */
export class Match {
  phase: Phase = 'countdown';
  countdownLeft: number;
  timeLeft: number;
  readonly players: Standing[];

  /** @param seconds how long the fight lasts, not counting the countdown */
  constructor(contenders: readonly Contender[], seconds: number) {
    const a = config.arcade;
    this.countdownLeft = a.countdownSeconds;
    this.timeLeft = seconds;
    this.players = contenders.map((contender, id) => ({
      ...contender,
      id,
      health: a.health,
      alive: true,
      kills: 0,
      deaths: 0,
      blocks: 0,
      respawnLeft: 0,
      shieldLeft: 0,
      outside: false,
      outsideFor: 0,
    }));
    if (this.countdownLeft <= 0) this.phase = 'running';
  }

  /** Let time pass. What came of it is written into `events`, which is also returned. */
  update(seconds: number, events: MatchEvents = createEvents()): MatchEvents {
    events.started = events.finished = false;
    events.revived.length = 0;
    events.kills.length = 0;
    if (this.phase === 'over') return events;
    if (this.phase === 'countdown') {
      this.countdownLeft -= seconds;
      if (this.countdownLeft > 0) return events;
      this.countdownLeft = 0;
      this.phase = 'running';
      events.started = true;
      return events;
    }

    const a = config.arcade;
    for (const player of this.players) {
      if (!player.alive) {
        player.respawnLeft -= seconds;
        if (player.respawnLeft <= 0) {
          player.alive = true;
          player.health = a.health;
          player.respawnLeft = 0;
          player.shieldLeft = a.shieldSeconds;
          player.outside = false;
          player.outsideFor = 0;
          events.revived.push(player.id);
        }
        continue;
      }
      player.shieldLeft = Math.max(0, player.shieldLeft - seconds);
      if (!player.outside) {
        player.outsideFor = 0;
        continue;
      }
      player.outsideFor += seconds;
      if (player.outsideFor <= a.outsideGrace) continue;
      // The edge hurts even a tank that has only just come back: its shield is for other tanks.
      player.health -= a.outsideDamage * seconds;
      if (player.health <= 0) events.kills.push(this.destroy(player, null));
    }

    this.timeLeft -= seconds;
    if (this.timeLeft <= 0) {
      this.timeLeft = 0;
      this.phase = 'over';
      events.finished = true;
    }
    return events;
  }

  /** Whether a tank can be hurt just now. */
  vulnerable(id: number): boolean {
    const player = this.players[id];
    return this.phase === 'running' && player.alive && player.shieldLeft <= 0;
  }

  /**
   * A blast from `attacker` has caught `victim`. Returns the kill if that
   * destroyed it. A tank can be its own victim; that earns it nothing.
   */
  damage(victim: number, amount: number, attacker: number): Kill | null {
    if (amount <= 0 || !this.vulnerable(victim)) return null;
    const player = this.players[victim];
    player.health -= amount;
    if (player.health > 0) return null;
    if (attacker !== victim) this.players[attacker].kills++;
    return this.destroy(player, attacker);
  }

  /**
   * Give a tank some of its health back, up to full. Returns how much it
   * took: nothing if it is destroyed or has all it can hold.
   */
  heal(id: number, amount: number): number {
    const player = this.players[id];
    if (this.phase !== 'running' || !player.alive) return 0;
    const taken = Math.min(amount, config.arcade.health - player.health);
    if (taken <= 0) return 0;
    player.health += taken;
    return taken;
  }

  /** Credit a tank with blocks destroyed. Only the fight itself counts. */
  addBlocks(id: number, count: number): void {
    if (this.phase === 'running' && count > 0) this.players[id].blocks += count;
  }

  /** Say whether a tank is outside the arena. Dead tanks are nowhere. */
  setOutside(id: number, outside: boolean): void {
    const player = this.players[id];
    player.outside = outside && player.alive;
  }

  /** Seconds a tank outside the arena has left before the edge starts to hurt it, or null if it is inside. */
  outsideCountdown(id: number): number | null {
    const player = this.players[id];
    if (!player.alive || !player.outside) return null;
    return Math.max(0, config.arcade.outsideGrace - player.outsideFor);
  }

  /** Everyone, best first. */
  ranking(): Standing[] {
    return [...this.players].sort(compareStandings);
  }

  /** Who is ahead, or null if the leaders are level on kills and on blocks. */
  leader(): Standing | null {
    const [first, second] = this.ranking();
    if (second && second.kills === first.kills && second.blocks === first.blocks) return null;
    return first;
  }

  private destroy(player: Standing, killer: number | null): Kill {
    player.health = 0;
    player.alive = false;
    player.deaths++;
    player.respawnLeft = config.arcade.respawnSeconds;
    player.outside = false;
    player.outsideFor = 0;
    return { victim: player.id, killer };
  }
}
