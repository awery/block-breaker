import { config } from '../config';

/** A point with x, y and z, such as a THREE.Vector3. */
interface Offset {
  x: number;
  y: number;
  z: number;
}

/**
 * Camera shake. Things that happen add to a single amount, capped at
 * `config.shake.max`, which drains away at a steady rate; the camera is
 * displaced by that amount in a direction that wobbles smoothly.
 */
export class Shake {
  /** Current size of the shake, in blocks. */
  amount = 0;
  private time = 0;

  /** Add shake as a fraction (0 to 1) of the largest. */
  add(fraction: number): void {
    const { max } = config.shake;
    this.amount = Math.min(max, this.amount + Math.max(0, fraction) * max);
  }

  /**
   * Shake at least this hard, as a fraction (0 to 1) of the largest, without adding to
   * the shake there is. For what happens step after step, such as a tank ploughing
   * through a row of walls: added up, those would be the largest shake there is for as
   * long as it lasts.
   */
  raiseTo(fraction: number): void {
    const { max } = config.shake;
    this.amount = Math.max(this.amount, Math.min(1, Math.max(0, fraction)) * max);
  }

  /**
   * Add the shake of an explosion `distance` blocks from the camera, with a
   * blast of the given radius. A blast of `config.shake.fullRadius` right at
   * the camera shakes as hard as anything can. Bigger ones are felt from
   * further off; smaller ones shake less by the square of their size, so a
   * stream of small hits rattles the view without throwing it about.
   *
   * `range` is how far off a blast of that size is still felt: less in a round,
   * where there is always one going off somewhere.
   */
  addExplosion(distance: number, radius: number, range = config.shake.range): void {
    if (range <= 0) return;
    const size = radius / config.shake.fullRadius;
    const reach = range * Math.max(1, size);
    this.add(Math.min(1, size * size) * Math.max(0, 1 - distance / reach));
  }

  update(seconds: number): void {
    const { max, decay } = config.shake;
    this.time += seconds;
    this.amount = decay <= 0 ? 0 : Math.max(0, this.amount - (max / decay) * seconds);
  }

  /** Where to move the camera to this frame, relative to where it would be. */
  offset(out: Offset): Offset {
    const phase = this.time * config.shake.frequency * Math.PI * 2;
    // Three wobbles at unrelated rates, so the path never visibly repeats.
    out.x = Math.sin(phase) * this.amount;
    out.y = Math.sin(phase * 1.31 + 1.7) * this.amount;
    out.z = Math.sin(phase * 0.73 + 4.1) * this.amount * 0.5;
    return out;
  }
}
