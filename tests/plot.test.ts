import { describe, expect, it } from 'vitest';
import { Plot, type Side } from '../src/world/plot';

const rect = { x0: 10, z0: 20, x1: 15, z1: 23 };
const sides: Side[] = ['z0', 'x1', 'z1', 'x0'];

describe('a plot', () => {
  it('is as wide as its front is long', () => {
    expect([new Plot(rect, 'z0').width, new Plot(rect, 'z0').depth]).toEqual([6, 4]);
    expect([new Plot(rect, 'z1').width, new Plot(rect, 'z1').depth]).toEqual([6, 4]);
    expect([new Plot(rect, 'x0').width, new Plot(rect, 'x0').depth]).toEqual([4, 6]);
    expect([new Plot(rect, 'x1').width, new Plot(rect, 'x1').depth]).toEqual([4, 6]);
  });

  it('covers its whole footprint once, whichever way it faces', () => {
    for (const side of sides) {
      const plot = new Plot(rect, side);
      const seen = new Set<string>();
      for (let v = 0; v < plot.depth; v++) {
        for (let u = 0; u < plot.width; u++) {
          const x = plot.x(u, v);
          const z = plot.z(u, v);
          expect(x >= rect.x0 && x <= rect.x1 && z >= rect.z0 && z <= rect.z1, side).toBe(true);
          seen.add(`${x},${z}`);
        }
      }
      expect(seen.size, side).toBe(24);
    }
  });

  it('has its front row on the side it faces', () => {
    for (let u = 0; u < 4; u++) {
      expect(new Plot(rect, 'z0').z(u, 0)).toBe(rect.z0);
      expect(new Plot(rect, 'z1').z(u, 0)).toBe(rect.z1);
      expect(new Plot(rect, 'x0').x(u, 0)).toBe(rect.x0);
      expect(new Plot(rect, 'x1').x(u, 0)).toBe(rect.x1);
    }
  });

  it('is never a mirror image: left stays left', () => {
    // Going along the front and then back from it always turns the same way.
    for (const side of sides) {
      const plot = new Plot(rect, side);
      const alongX = plot.x(1, 0) - plot.x(0, 0);
      const alongZ = plot.z(1, 0) - plot.z(0, 0);
      const backX = plot.x(0, 1) - plot.x(0, 0);
      const backZ = plot.z(0, 1) - plot.z(0, 0);
      expect(alongX * backZ - alongZ * backX, side).toBe(1);
    }
  });

  it('gives a part of itself in its own terms', () => {
    for (const side of sides) {
      const plot = new Plot(rect, side);
      const part = plot.part(1, 1, 2, plot.depth - 1);
      expect([part.width, part.depth], side).toEqual([2, plot.depth - 1]);
      expect(part.front).toBe(side);
      for (let v = 0; v < part.depth; v++) {
        for (let u = 0; u < part.width; u++) {
          expect([part.x(u, v), part.z(u, v)], side).toEqual([
            plot.x(u + 1, v + 1),
            plot.z(u + 1, v + 1),
          ]);
        }
      }
    }
  });

  it('turns a part to face left, right or back', () => {
    for (const side of sides) {
      const plot = new Plot(rect, side);
      const last = plot.depth - 1;
      // The front row of a part that faces a side of the plot lies along that side.
      const left = plot.part(0, 0, 1, last, 'left');
      const right = plot.part(plot.width - 2, 0, plot.width - 1, last, 'right');
      const back = plot.part(0, last - 1, plot.width - 1, last, 'back');
      for (let u = 0; u < left.width; u++) {
        const v = plotV(plot, left.x(u, 0), left.z(u, 0));
        expect(plotU(plot, left.x(u, 0), left.z(u, 0)), `${side} left`).toBe(0);
        expect(v >= 0 && v <= last).toBe(true);
        expect(plotU(plot, right.x(u, 0), right.z(u, 0)), `${side} right`).toBe(plot.width - 1);
      }
      for (let u = 0; u < back.width; u++) {
        expect(plotV(plot, back.x(u, 0), back.z(u, 0)), `${side} back`).toBe(last);
      }
      expect([left.width, right.width, back.width]).toEqual([plot.depth, plot.depth, plot.width]);
    }
  });
});

/** Where a block is along the front of a plot, and back from it. */
function plotU(plot: Plot, x: number, z: number): number {
  for (let v = 0; v < plot.depth; v++) {
    for (let u = 0; u < plot.width; u++) if (plot.x(u, v) === x && plot.z(u, v) === z) return u;
  }
  return -1;
}

function plotV(plot: Plot, x: number, z: number): number {
  for (let v = 0; v < plot.depth; v++) {
    for (let u = 0; u < plot.width; u++) if (plot.x(u, v) === x && plot.z(u, v) === z) return v;
  }
  return -1;
}
