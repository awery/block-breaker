import { describe, expect, it } from 'vitest';
import { bearing, clockText, placeText } from '../src/ui/arcadeHud';

describe('bearing', () => {
  // Looking along +z, the world's +x is to the left.
  it('is nothing for straight ahead, a quarter turn clockwise for the right', () => {
    expect(bearing(0, 10, 0, 1)).toBeCloseTo(0);
    expect(bearing(-10, 0, 0, 1)).toBeCloseTo(Math.PI / 2);
    expect(bearing(10, 0, 0, 1)).toBeCloseTo(-Math.PI / 2);
    expect(Math.abs(bearing(0, -10, 0, 1))).toBeCloseTo(Math.PI);
  });

  it('turns with the view', () => {
    // Looking along +x: what was to the left is now ahead, and what was ahead is to the right.
    expect(bearing(10, 0, 1, 0)).toBeCloseTo(0);
    expect(bearing(0, 10, 1, 0)).toBeCloseTo(Math.PI / 2);
    expect(bearing(0, -10, 1, 0)).toBeCloseTo(-Math.PI / 2);
  });

  it('does not depend on how far away the thing is', () => {
    expect(bearing(-3, 3, 0, 1)).toBeCloseTo(bearing(-90, 90, 0, 1));
    expect(bearing(-3, 3, 0, 1)).toBeCloseTo(Math.PI / 4);
  });
});

describe('clockText', () => {
  it('shows minutes and seconds, counting a started second as a whole one', () => {
    expect(clockText(180)).toBe('3:00');
    expect(clockText(61.2)).toBe('1:02');
    expect(clockText(9.4)).toBe('0:10');
    expect(clockText(0)).toBe('0:00');
  });

  it('never goes below nothing', () => {
    expect(clockText(-3)).toBe('0:00');
  });
});

describe('placeText', () => {
  it('names the first places', () => {
    expect([1, 2, 3, 4, 8].map(placeText)).toEqual(['1st', '2nd', '3rd', '4th', '8th']);
  });

  it('says 11th, 12th and 13th, but 21st, 22nd and 23rd', () => {
    expect([11, 12, 13].map(placeText)).toEqual(['11th', '12th', '13th']);
    expect([21, 22, 23, 101, 111].map(placeText)).toEqual([
      '21st',
      '22nd',
      '23rd',
      '101st',
      '111th',
    ]);
  });
});
