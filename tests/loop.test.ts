import { describe, expect, it } from 'vitest';
import { FixedTimestep } from '../src/loop';

const STEP = 1 / 60;
const MAX_FRAME = 0.25;

function run(timestep: FixedTimestep, frameSeconds: number) {
  const steps: number[] = [];
  const alpha = timestep.advance(frameSeconds, STEP, MAX_FRAME, (dt) => steps.push(dt));
  return { steps, alpha };
}

describe('FixedTimestep', () => {
  it('runs one step for a frame exactly one step long', () => {
    const { steps, alpha } = run(new FixedTimestep(), STEP);
    expect(steps).toEqual([STEP]);
    expect(alpha).toBe(0);
  });

  it('runs no step for a short frame and reports how far into the step it got', () => {
    const { steps, alpha } = run(new FixedTimestep(), STEP * 0.25);
    expect(steps).toHaveLength(0);
    expect(alpha).toBeCloseTo(0.25);
  });

  it('runs several steps for a long frame and keeps the remainder as alpha', () => {
    const { steps, alpha } = run(new FixedTimestep(), STEP * 2.5);
    expect(steps).toEqual([STEP, STEP]);
    expect(alpha).toBeCloseTo(0.5);
  });

  it('carries leftover time into the next frame', () => {
    const timestep = new FixedTimestep();
    expect(run(timestep, STEP * 0.6).steps).toHaveLength(0);
    const second = run(timestep, STEP * 0.6);
    expect(second.steps).toHaveLength(1);
    expect(second.alpha).toBeCloseTo(0.2);
  });

  it('runs the same number of steps however the time is sliced into frames', () => {
    const count = (frameSeconds: number, frames: number) => {
      const timestep = new FixedTimestep();
      let steps = 0;
      for (let i = 0; i < frames; i++) steps += run(timestep, frameSeconds).steps.length;
      return steps;
    };
    // Ten seconds at 144 Hz and at 30 Hz, each ending half a step short of the last tick.
    expect(count(1 / 144, 1440)).toBeGreaterThanOrEqual(599);
    expect(count(1 / 144, 1440)).toBeLessThanOrEqual(600);
    expect(count(1 / 30, 300)).toBeGreaterThanOrEqual(599);
    expect(count(1 / 30, 300)).toBeLessThanOrEqual(600);
  });

  it('caps the catch-up after a long stall', () => {
    const { steps, alpha } = run(new FixedTimestep(), 30);
    expect(steps.length).toBe(Math.floor(MAX_FRAME / STEP));
    expect(alpha).toBeLessThan(1);
  });

  it('ignores negative frame times', () => {
    const { steps, alpha } = run(new FixedTimestep(), -1);
    expect(steps).toHaveLength(0);
    expect(alpha).toBe(0);
  });

  it('always returns an alpha in [0, 1)', () => {
    const timestep = new FixedTimestep();
    for (let i = 1; i <= 500; i++) {
      const { alpha } = run(timestep, (i % 37) * 0.0013);
      expect(alpha).toBeGreaterThanOrEqual(0);
      expect(alpha).toBeLessThan(1);
    }
  });
});
