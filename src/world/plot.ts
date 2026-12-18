import type { Rect } from './builder';

/** The side of a footprint that its front wall is on. */
export type Side = 'z0' | 'x1' | 'z1' | 'x0';

/** The sides in turn, each a quarter turn on from the one before. */
const SIDES: readonly Side[] = ['z0', 'x1', 'z1', 'x0'];

/** Which way something on a plot faces, as seen by someone standing on the plot looking out of its front. */
export type Facing = 'front' | 'left' | 'back' | 'right';

/**
 * A footprint as seen from the road it faces, so that a building is described
 * once and stands whichever way round the road needs it: `u` runs along the
 * front and `v` back from it, both from 0.
 */
export class Plot {
  /** Blocks along the front, and from the front to the back. */
  readonly width: number;
  readonly depth: number;

  constructor(
    readonly rect: Rect,
    readonly front: Side,
  ) {
    const sizeX = rect.x1 - rect.x0 + 1;
    const sizeZ = rect.z1 - rect.z0 + 1;
    const alongX = front === 'z0' || front === 'z1';
    this.width = alongX ? sizeX : sizeZ;
    this.depth = alongX ? sizeZ : sizeX;
  }

  x(u: number, v: number): number {
    const { rect } = this;
    switch (this.front) {
      case 'z0':
        return rect.x0 + u;
      case 'z1':
        return rect.x1 - u;
      case 'x0':
        return rect.x0 + v;
      default:
        return rect.x1 - v;
    }
  }

  z(u: number, v: number): number {
    const { rect } = this;
    switch (this.front) {
      case 'z0':
        return rect.z0 + v;
      case 'z1':
        return rect.z1 - v;
      case 'x0':
        return rect.z1 - u;
      default:
        return rect.z0 + u;
    }
  }

  /**
   * The part of this plot between two of its corners, both included, as a plot
   * of its own. By default it faces the way this one does; `facing` turns its
   * front to this plot's left (the side `u` starts from), right or back.
   */
  part(u0: number, v0: number, u1: number, v1: number, facing: Facing = 'front'): Plot {
    const xa = this.x(u0, v0);
    const xb = this.x(u1, v1);
    const za = this.z(u0, v0);
    const zb = this.z(u1, v1);
    const rect: Rect = {
      x0: Math.min(xa, xb),
      z0: Math.min(za, zb),
      x1: Math.max(xa, xb),
      z1: Math.max(za, zb),
    };
    const turn = facing === 'front' ? 0 : facing === 'right' ? 1 : facing === 'back' ? 2 : 3;
    return new Plot(rect, SIDES[(SIDES.indexOf(this.front) + turn) % 4]);
  }
}
