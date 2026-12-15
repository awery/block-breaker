import { describe, expect, it } from 'vitest';
import { wheelNotches } from '../src/input/pointer';

const PIXELS = 0;
const LINES = 1;
const PAGES = 2;

function wheel(deltaY: number, deltaMode = PIXELS, deltaX = 0, shiftKey = false): number {
  return wheelNotches({ deltaY, deltaMode, deltaX, shiftKey });
}

describe('mouse wheel', () => {
  it('counts one notch in whichever unit the browser reports', () => {
    expect(wheel(100)).toBe(1);
    expect(wheel(-100)).toBe(-1);
    expect(wheel(3, LINES)).toBe(1);
    expect(wheel(1, PAGES)).toBe(1);
  });

  it('counts the small steps of a trackpad as fractions that add up', () => {
    let notches = 0;
    for (let i = 0; i < 40; i++) notches += wheel(5);
    expect(notches).toBeCloseTo(2);
  });

  it('limits what a single event can count for', () => {
    expect(wheel(5000)).toBe(3);
    expect(wheel(-5000)).toBe(-3);
  });

  it('still works while Shift turns the movement sideways', () => {
    expect(wheel(0, PIXELS, 100, true)).toBe(1);
    // Scrolling sideways on its own is not zooming.
    expect(wheel(0, PIXELS, 100, false)).toBe(0);
  });
});
