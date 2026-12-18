import { config } from '../config';
import { blocks } from '../world/blocks';
import type { Spot } from './bot';

/** The weapons that come in crates, by their place in `weaponKeys`, with the config values that go with each. */
export const crateWeapons = [
  { weapon: 2, ammo: 'ammoMortar', share: 'shareMortar' },
  { weapon: 3, ammo: 'ammoRockets', share: 'shareRockets' },
  { weapon: 4, ammo: 'ammoMegaBomb', share: 'shareMegaBomb' },
] as const;

/** Whether a weapon has to be found in a crate before it can be fired. */
export function comesInCrates(weapon: number): boolean {
  return crateWeapons.some((kind) => kind.weapon === weapon);
}

/** How many shots a crate of a weapon holds. */
export function crateAmmo(weapon: number): number {
  const kind = crateWeapons.find((entry) => entry.weapon === weapon);
  return kind ? Math.max(1, Math.round(config.arcade[kind.ammo])) : 0;
}

/** A crate lying in the arena. */
export interface Crate extends Spot {
  /** Height of the ground it rests on. */
  y: number;
  /** The weapon inside: an index into `weaponKeys`. */
  weapon: number;
}

interface Ground {
  surfaceHeight(x: number, z: number): number;
  getBlock(x: number, y: number, z: number): number;
}

/**
 * The height of the land in a column: the top of the highest thing there that a tank
 * cannot drive through. A crate rests on that: under the leaves of a tree, where a tank
 * can get to it, and not on top of them.
 */
export function landHeight(ground: Ground, x: number, z: number): number {
  const column = Math.floor(x);
  const row = Math.floor(z);
  let y = ground.surfaceHeight(column, row);
  while (y > 0 && !blocks[ground.getBlock(column, y - 1, row)].obstructs) y--;
  return y;
}

/**
 * The crates of special weapons lying around the arena. There are always
 * `config.arcade.crates` of them, give or take the ones that were taken a
 * moment ago and have not been replaced yet.
 */
export class Crates {
  readonly crates: Crate[] = [];
  /** Seconds until each missing crate is replaced. */
  private readonly waits: number[] = [];

  constructor(private readonly random: () => number = Math.random) {}

  /** Clear the arena and have a full set of crates appear at once. */
  reset(): void {
    this.crates.length = 0;
    this.waits.length = 0;
    const count = Math.max(0, Math.round(config.arcade.crates));
    for (let i = 0; i < count; i++) this.waits.push(0);
  }

  /**
   * One step: replace crates whose wait is over, and let those whose ground
   * has been blown away drop. `place` picks somewhere for a new crate, or
   * returns null to try again on the next step.
   */
  update(stepSeconds: number, ground: Ground, place: () => Spot | null): void {
    for (const crate of this.crates) {
      crate.y = landHeight(ground, crate.x, crate.z);
    }
    for (let i = this.waits.length - 1; i >= 0; i--) {
      this.waits[i] -= stepSeconds;
      if (this.waits[i] > 0) continue;
      const spot = place();
      // One search a step is plenty; the rest can wait their turn.
      if (!spot) return;
      this.waits.splice(i, 1);
      this.crates.push({
        x: spot.x,
        z: spot.z,
        y: landHeight(ground, spot.x, spot.z),
        weapon: this.pickWeapon(),
      });
      return;
    }
  }

  /** Take the crate a tank at (x, y, z) has driven onto, if there is one. Another appears later. */
  take(x: number, y: number, z: number): Crate | null {
    const { crateReach, hitHeight, crateRespawn } = config.arcade;
    const index = this.crates.findIndex(
      (crate) =>
        Math.hypot(crate.x - x, crate.z - z) <= crateReach && Math.abs(crate.y - y) <= hitHeight,
    );
    if (index < 0) return null;
    const [crate] = this.crates.splice(index, 1);
    this.waits.push(crateRespawn);
    return crate;
  }

  private pickWeapon(): number {
    const total = crateWeapons.reduce(
      (sum, kind) => sum + Math.max(0, config.arcade[kind.share]),
      0,
    );
    let roll = this.random() * total;
    for (const kind of crateWeapons) {
      roll -= Math.max(0, config.arcade[kind.share]);
      if (roll < 0) return kind.weapon;
    }
    return crateWeapons[0].weapon;
  }
}
