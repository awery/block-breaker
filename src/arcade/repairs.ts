import { config } from '../config';
import { blocks } from '../world/blocks';
import type { Spot } from './bot';

/** A heart lying where a tank was destroyed: health for whoever gets to it first. */
export interface Repair extends Spot {
  /** Height of the ground it rests on. */
  y: number;
  /** Seconds before it is gone. */
  left: number;
}

interface Blocks {
  getBlock(x: number, y: number, z: number): number;
}

/** How far up a heart is looked for a way out from under what has fallen on it, in blocks. */
const DIG_OUT = 6;

/**
 * The height at which something at (x, y, z) comes to rest: on the ground
 * under it if that has been blown away, on top of what covers it if it has
 * been buried. Unlike the height of the land, this keeps a heart that fell
 * inside a house on the floor, not on the roof.
 */
export function restingHeight(world: Blocks, x: number, y: number, z: number): number {
  const column = Math.floor(x);
  const row = Math.floor(z);
  const solid = (level: number): boolean => blocks[world.getBlock(column, level, row)].obstructs;
  let level = Math.floor(y + 0.5);
  for (let up = 0; up < DIG_OUT && solid(level); up++) level++;
  while (level > 0 && !solid(level - 1)) level--;
  return level;
}

/**
 * The hearts left behind by destroyed tanks. Each lies where its tank went
 * up until a tank that needs it drives over it, or its time runs out.
 */
export class Repairs {
  readonly repairs: Repair[] = [];

  /** Clear the arena, for a new round. */
  reset(): void {
    this.repairs.length = 0;
  }

  /** Leave a heart where a tank at (x, y, z) was destroyed. */
  drop(x: number, y: number, z: number): void {
    this.repairs.push({ x, y, z, left: config.arcade.repairSeconds });
  }

  /** One step: hearts grow old and go, and the rest settle on whatever ground is left under them. */
  update(stepSeconds: number, world: Blocks): void {
    for (let i = this.repairs.length - 1; i >= 0; i--) {
      const repair = this.repairs[i];
      repair.left -= stepSeconds;
      if (repair.left <= 0) this.repairs.splice(i, 1);
      else repair.y = restingHeight(world, repair.x, repair.y, repair.z);
    }
  }

  /** Take the heart a tank at (x, y, z) has driven onto, if there is one. */
  take(x: number, y: number, z: number): Repair | null {
    const { crateReach, hitHeight } = config.arcade;
    const index = this.repairs.findIndex(
      (repair) =>
        Math.hypot(repair.x - x, repair.z - z) <= crateReach && Math.abs(repair.y - y) <= hitHeight,
    );
    return index < 0 ? null : this.repairs.splice(index, 1)[0];
  }
}
