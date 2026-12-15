import { describe, expect, it } from 'vitest';
import { TrackPath, type TrackPoint } from '../src/tank/trackPath';

/** A loop like the tank's: two wheels on the ground and one raised at each end. */
const WHEELS = [
  { z: 2, y: 0.3 },
  { z: -2, y: 0.3 },
  { z: -2.6, y: 0.7 },
  { z: 2.6, y: 0.7 },
];
const RADIUS = 0.3;
const point = (): TrackPoint => ({ z: 0, y: 0, tangentZ: 0, tangentY: 0 });

/** Distance from a point to the nearest edge of the shape the wheel centres make. */
function distanceToWheelOutline(p: { z: number; y: number }): number {
  let best = Infinity;
  for (let i = 0; i < WHEELS.length; i++) {
    const a = WHEELS[i];
    const b = WHEELS[(i + 1) % WHEELS.length];
    const edgeZ = b.z - a.z;
    const edgeY = b.y - a.y;
    const t = Math.max(
      0,
      Math.min(1, ((p.z - a.z) * edgeZ + (p.y - a.y) * edgeY) / (edgeZ * edgeZ + edgeY * edgeY)),
    );
    best = Math.min(best, Math.hypot(p.z - (a.z + edgeZ * t), p.y - (a.y + edgeY * t)));
  }
  return best;
}

describe('track path', () => {
  const path = new TrackPath(WHEELS, RADIUS);

  it('is as long as the straight runs plus one full turn round a wheel', () => {
    const slope = Math.hypot(0.6, 0.4);
    expect(path.length).toBeCloseTo(4 + 5.2 + slope * 2 + Math.PI * 2 * RADIUS);
  });

  it('starts under the front road wheel, running backwards along the ground', () => {
    const start = path.pointAt(0, point());
    expect(start.z).toBeCloseTo(2);
    expect(start.y).toBeCloseTo(0);
    expect(start.tangentZ).toBeCloseTo(-1);
    expect(start.tangentY).toBeCloseTo(0);
  });

  it('runs forwards along the top', () => {
    // Half way round is on the top run, by the symmetry of the loop.
    const top = path.pointAt(path.length / 2 + 2, point());
    expect(top.y).toBeCloseTo(1);
    expect(top.tangentZ).toBeCloseTo(1);
  });

  it('stays one radius outside the wheels all the way round, without jumps', () => {
    const samples = 400;
    const step = path.length / samples;
    let previous = path.pointAt(0, point());
    for (let i = 1; i <= samples; i++) {
      const current = path.pointAt(i * step, point());
      expect(distanceToWheelOutline(current)).toBeCloseTo(RADIUS, 6);
      expect(Math.hypot(current.tangentZ, current.tangentY)).toBeCloseTo(1, 6);
      // Each sample is one step of travel from the last, in the direction the track runs.
      const moved = Math.hypot(current.z - previous.z, current.y - previous.y);
      expect(moved).toBeGreaterThan(step * 0.99);
      expect(moved).toBeLessThanOrEqual(step + 1e-9);
      const along =
        (current.z - previous.z) * previous.tangentZ + (current.y - previous.y) * previous.tangentY;
      expect(along).toBeGreaterThan(step * 0.95);
      previous = current;
    }
  });

  it('wraps round for distances beyond one lap or behind the start', () => {
    const a = path.pointAt(1.25, point());
    const b = path.pointAt(1.25 + path.length * 3, point());
    const c = path.pointAt(1.25 - path.length, point());
    for (const other of [b, c]) {
      expect(other.z).toBeCloseTo(a.z);
      expect(other.y).toBeCloseTo(a.y);
    }
  });
});
