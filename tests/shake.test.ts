import { describe, expect, it } from 'vitest';
import { config } from '../src/config';
import { Shake } from '../src/fx/shake';

const { max, decay, range, roundRange, fullRadius } = config.shake;

describe('camera shake', () => {
  it('adds up and stops at the largest shake', () => {
    const shake = new Shake();
    shake.add(0.25);
    expect(shake.amount).toBeCloseTo(max * 0.25);
    shake.add(0.25);
    expect(shake.amount).toBeCloseTo(max * 0.5);
    shake.add(5);
    expect(shake.amount).toBe(max);
  });

  it('holds at the shake of a ram however long the ramming goes on', () => {
    const level = config.ram.shake;
    const ram = new Shake();
    ram.raiseTo(level);
    expect(ram.amount).toBeCloseTo(max * level);

    // Through a row of walls with the boost on: a ram on every step for three seconds.
    let largest = 0;
    for (let step = 0; step < 180; step++) {
      ram.raiseTo(level);
      largest = Math.max(largest, ram.amount);
      ram.update(1 / 60);
    }
    expect(largest).toBeCloseTo(max * level);

    // It does not quieten a bigger shake that is still dying away.
    const blast = new Shake();
    blast.add(0.9);
    blast.raiseTo(level);
    expect(blast.amount).toBeCloseTo(max * 0.9);
  });

  it('dies away in the configured time', () => {
    const shake = new Shake();
    shake.add(1);
    shake.update(decay / 2);
    expect(shake.amount).toBeCloseTo(max / 2);
    shake.update(decay / 2 + 0.001);
    expect(shake.amount).toBe(0);
  });

  it('is weaker for explosions further away, and nothing beyond its range', () => {
    const near = new Shake();
    near.addExplosion(5, fullRadius);
    const far = new Shake();
    far.addExplosion(range * 0.75, fullRadius);
    const beyond = new Shake();
    beyond.addExplosion(range + 1, fullRadius);
    expect(near.amount).toBeGreaterThan(far.amount);
    expect(far.amount).toBeGreaterThan(0);
    expect(beyond.amount).toBe(0);
  });

  it('carries further for a bigger blast', () => {
    const small = new Shake();
    small.addExplosion(range, fullRadius);
    const big = new Shake();
    big.addExplosion(range, fullRadius * 3);
    expect(small.amount).toBe(0);
    expect(big.amount).toBeGreaterThan(0);
  });

  it('is much weaker for a small blast, so a stream of them does not throw the view about', () => {
    const full = new Shake();
    full.addExplosion(0, fullRadius);
    expect(full.amount).toBe(max);
    const small = new Shake();
    small.addExplosion(0, fullRadius / 3);
    expect(small.amount).toBeCloseTo(max / 9);

    // A machine gun chewing at a wall a dozen blocks off, for two seconds.
    const { radius, reload } = config.machineGun;
    const stream = new Shake();
    let largest = 0;
    for (let time = 0; time < 2; time += reload) {
      stream.addExplosion(12, radius);
      largest = Math.max(largest, stream.amount);
      stream.update(reload);
    }
    expect(largest).toBeLessThan(max * 0.25);
  });

  it('feels only what is near in a round, where something is always going off', () => {
    expect(roundRange).toBeLessThan(range / 2);
    const near = new Shake();
    near.addExplosion(roundRange / 6, fullRadius, roundRange);
    expect(near.amount).toBeGreaterThan(max * 0.75);
    const off = new Shake();
    off.addExplosion(roundRange + 1, fullRadius, roundRange);
    expect(off.amount).toBe(0);
    // A big one still carries further than that.
    const big = new Shake();
    big.addExplosion(roundRange + 1, fullRadius * 3, roundRange);
    expect(big.amount).toBeGreaterThan(0);

    // Seven tanks trading cannon shells 35 to 80 blocks off, four a second for ten seconds.
    const fight = (reach: number): number => {
      const shake = new Shake();
      let shaking = 0;
      for (let shot = 0; shot < 40; shot++) {
        shake.addExplosion(35 + ((shot * 17) % 46), config.cannon.radius, reach);
        for (let frame = 0; frame < 15; frame++) {
          if (shake.amount > 0) shaking++;
          shake.update(1 / 60);
        }
      }
      return shaking / (40 * 15);
    };
    expect(fight(range)).toBeGreaterThan(0.3);
    expect(fight(roundRange)).toBe(0);
    // No range at all turns it off.
    const none = new Shake();
    none.addExplosion(0, fullRadius, 0);
    expect(none.amount).toBe(0);
  });

  it('never moves the camera further than the current amount', () => {
    const shake = new Shake();
    const offset = { x: 0, y: 0, z: 0 };
    shake.offset(offset);
    expect(Math.abs(offset.x) + Math.abs(offset.y) + Math.abs(offset.z)).toBe(0);
    shake.add(1);
    let largest = 0;
    for (let i = 0; i < 40; i++) {
      shake.update(0.004);
      shake.offset(offset);
      for (const value of [offset.x, offset.y, offset.z]) {
        expect(Math.abs(value)).toBeLessThanOrEqual(shake.amount + 1e-9);
        largest = Math.max(largest, Math.abs(value));
      }
    }
    expect(largest).toBeGreaterThan(max * 0.3);
  });
});
