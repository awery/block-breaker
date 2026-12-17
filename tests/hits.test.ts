import { describe, expect, it } from 'vitest';
import {
  blastDamage,
  distanceToTank,
  segmentHitsTank,
  tankInWay,
  weaponDamage,
} from '../src/arcade/hits';
import { config, weaponKeys } from '../src/config';

const { width, length } = config.tank;
const { hitHeight, splashScale, tankSpacing } = config.arcade;
/** A tank at the origin facing +Z. */
const tank = { x: 0, y: 10, z: 0, yaw: 0 };

describe('shells against tanks', () => {
  it('finds where a shell flying at the nose strikes it', () => {
    const at = segmentHitsTank(0, 11, 20, 0, 11, 0, tank);
    // From 20 ahead to the middle: the nose is half a tank's length short of that.
    expect(at).toBeCloseTo((20 - length / 2) / 20);
  });

  it('misses to the side, over the top and when it stops short', () => {
    expect(segmentHitsTank(width, 11, 20, width, 11, -20, tank)).toBeNull();
    expect(
      segmentHitsTank(0, 10 + hitHeight + 0.5, 20, 0, 10 + hitHeight + 0.5, -20, tank),
    ).toBeNull();
    expect(segmentHitsTank(0, 11, 20, 0, 11, 10, tank)).toBeNull();
  });

  it('turns the box with the tank', () => {
    // Facing +X, the tank is long in X and narrow in Z.
    const turned = { ...tank, yaw: Math.PI / 2 };
    const beside = length / 2 - 0.3;
    expect(segmentHitsTank(beside, 11, 20, beside, 11, -20, tank)).toBeNull();
    expect(segmentHitsTank(beside, 11, 20, beside, 11, -20, turned)).not.toBeNull();
  });

  it('hits a shell that starts inside at once', () => {
    expect(segmentHitsTank(0, 11, 0, 0, 11, 5, tank)).toBe(0);
  });

  it('comes down on the roof', () => {
    const at = segmentHitsTank(0, 30, 0, 0, 0, 0, tank);
    expect(at).toBeCloseTo((30 - (10 + hitHeight)) / 30);
  });
});

describe('blasts against tanks', () => {
  it('measures to the nearest part of the tank', () => {
    expect(distanceToTank(0, 11, 0, tank)).toBe(0);
    expect(distanceToTank(0, 11, length / 2 + 3, tank)).toBeCloseTo(3);
    expect(distanceToTank(width / 2 + 4, 11, 0, tank)).toBeCloseTo(4);
    expect(distanceToTank(0, 8, 0, tank)).toBeCloseTo(2);
    expect(distanceToTank(width / 2 + 3, 11, length / 2 + 4, tank)).toBeCloseTo(5);
  });

  it('does full damage at the centre, less further out and none past its reach', () => {
    expect(blastDamage(0, 4, 40)).toBe(40);
    expect(blastDamage(2 * splashScale, 4, 40)).toBeCloseTo(20);
    expect(blastDamage(4 * splashScale, 4, 40)).toBe(0);
    expect(blastDamage(100, 4, 40)).toBe(0);
  });

  it('has a damage for every weapon, the mega bomb the most', () => {
    const all = weaponKeys.map((_, index) => weaponDamage(index));
    expect(all.every((damage) => damage > 0)).toBe(true);
    expect(Math.max(...all)).toBe(weaponDamage(weaponKeys.indexOf('megaBomb')));
    // One cannon shell does not destroy a tank; one mega bomb does.
    expect(weaponDamage(0)).toBeLessThan(config.arcade.health);
    expect(weaponDamage(4)).toBeGreaterThan(config.arcade.health);
  });
});

describe('tanks in the way', () => {
  const ahead = { x: 0, y: 10, z: tankSpacing - 0.5, yaw: 0 };

  it('stops a tank driving into another, but not away from it', () => {
    expect(tankInWay(tank, 1, ahead)).toBe(true);
    expect(tankInWay(tank, -1, ahead)).toBe(false);
    expect(tankInWay(ahead, -1, tank)).toBe(true);
  });

  it('leaves alone tanks that are far enough off, or on another level', () => {
    expect(tankInWay(tank, 1, { ...ahead, z: tankSpacing + 0.5 })).toBe(false);
    expect(tankInWay(tank, 1, { ...ahead, y: 10 + hitHeight + 1 })).toBe(false);
    expect(tankInWay(tank, 1, tank)).toBe(false);
  });
});
