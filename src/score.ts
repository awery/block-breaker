import { config } from './config';

/** Where the best count is kept between visits. */
export const BEST_KEY = 'block-breaker-tank.best';

/** The size of something that has come loose, in blocks. */
export interface Fall {
  count: number;
  sizeX: number;
  sizeY: number;
  sizeZ: number;
}

/** The counts that earn a message: the first, then 2.5, 5 and 10 times it, and on by tens. */
export function milestoneAfter(count: number): number {
  let step = config.score.firstMilestone;
  for (;;) {
    for (const factor of [1, 2.5, 5]) {
      if (step * factor > count) return step * factor;
    }
    step *= 10;
  }
}

/** A name for a fall big enough to be worth a message, or null. */
export function describeFall(fall: Fall): string | null {
  const { towerHeight, spanWidth, minFall } = config.score;
  if (fall.count < minFall) return null;
  const across = Math.max(fall.sizeX, fall.sizeZ);
  if (fall.sizeY >= towerHeight && fall.sizeY >= across) return 'Tower toppled!';
  if (across >= spanWidth) return 'Brought it down!';
  return 'Collapse!';
}

/**
 * Counts blocks destroyed in the current world, remembers the best count ever,
 * and decides which feats are worth telling the player about.
 */
export class Score {
  destroyed = 0;
  best: number;
  private nextMilestone = milestoneAfter(0);
  /** The best count when this world began: the one to beat. */
  private bestToBeat: number;
  private bestBeaten = false;
  /** When each kind of message was last shown, in seconds of play. */
  private readonly lastShown = new Map<string, number>();
  private clock = 0;

  /** @param best the best count from earlier visits */
  constructor(best = 0) {
    this.best = Number.isFinite(best) && best > 0 ? Math.floor(best) : 0;
    this.bestToBeat = this.best;
  }

  /** A new world: the count starts again. The best stays. */
  reset(): void {
    this.destroyed = 0;
    this.nextMilestone = milestoneAfter(0);
    this.bestToBeat = this.best;
    this.bestBeaten = false;
    this.lastShown.clear();
  }

  /** Let time pass, for spacing out repeated messages. */
  update(seconds: number): void {
    this.clock += seconds;
  }

  /**
   * Count some destroyed blocks. Returns messages to show: round numbers
   * reached and, once per world, the old best being beaten.
   */
  add(blocks: number): string[] {
    if (blocks <= 0) return [];
    const messages: string[] = [];
    this.destroyed += blocks;
    let reached = 0;
    while (this.destroyed >= this.nextMilestone) {
      reached = this.nextMilestone;
      this.nextMilestone = milestoneAfter(reached);
    }
    if (reached > 0) messages.push(`${reached.toLocaleString('en')} blocks destroyed`);
    this.best = Math.max(this.best, this.destroyed);
    // Not on a first visit, when every block is a new best.
    if (this.bestToBeat > 0 && this.destroyed > this.bestToBeat && !this.bestBeaten) {
      this.bestBeaten = true;
      messages.push('New best!');
    }
    return messages;
  }

  /** Something has come loose. Returns a message for it, unless it is small or one was shown just now. */
  fall(fall: Fall): string | null {
    const message = describeFall(fall);
    if (message === null) return null;
    const last = this.lastShown.get(message);
    if (last !== undefined && this.clock - last < config.score.toastRepeat) return null;
    this.lastShown.set(message, this.clock);
    return message;
  }
}
