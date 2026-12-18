import { describe, expect, it } from 'vitest';
import { comesInCrates, crateAmmo, Crates } from '../src/arcade/crates';
import { config } from '../src/config';
import { Block } from '../src/world/blocks';

const a = config.arcade;

/** Flat ground at a height that can be changed, with leaves over it if asked for. */
function flat(height: number, leaves = 0) {
  return {
    height,
    leaves,
    surfaceHeight(): number {
      return this.height + this.leaves;
    },
    getBlock(_x: number, y: number): number {
      if (y < this.height) return Block.Grass;
      return y < this.height + this.leaves ? Block.Leaves : Block.Air;
    },
  };
}

describe('crates', () => {
  it('fills the arena one crate a step, where it is told to', () => {
    const crates = new Crates(() => 0);
    crates.reset();
    let next = 0;
    const place = () => ({ x: 10 * ++next, z: 5 });
    for (let step = 0; step < a.crates + 3; step++) crates.update(1 / 60, flat(16), place);
    expect(crates.crates).toHaveLength(a.crates);
    expect(crates.crates[0]).toMatchObject({ x: 10, z: 5, y: 16 });
    expect(crates.crates.every((crate) => comesInCrates(crate.weapon))).toBe(true);
  });

  it('waits for a place when none is found', () => {
    const crates = new Crates();
    crates.reset();
    crates.update(1 / 60, flat(16), () => null);
    expect(crates.crates).toHaveLength(0);
    crates.update(1 / 60, flat(16), () => ({ x: 1, z: 1 }));
    expect(crates.crates).toHaveLength(1);
  });

  it('is taken by a tank that drives onto it, and replaced after a while', () => {
    const crates = new Crates();
    crates.reset();
    let next = 0;
    const place = () => ({ x: 20 * ++next, z: 0 });
    for (let step = 0; step < a.crates; step++) crates.update(1 / 60, flat(16), place);

    expect(crates.take(20 + a.crateReach + 1, 16, 0)).toBeNull();
    // Not from the roof above it.
    expect(crates.take(20, 16 + a.hitHeight + 1, 0)).toBeNull();
    const taken = crates.take(20 + a.crateReach - 0.1, 16, 0);
    expect(taken).toMatchObject({ x: 20, z: 0 });
    expect(crates.crates).toHaveLength(a.crates - 1);
    expect(crates.take(20, 16, 0)).toBeNull();

    crates.update(a.crateRespawn - 0.1, flat(16), place);
    expect(crates.crates).toHaveLength(a.crates - 1);
    crates.update(0.2, flat(16), place);
    expect(crates.crates).toHaveLength(a.crates);
  });

  it('drops when the ground under it is blown away', () => {
    const crates = new Crates();
    crates.reset();
    const land = flat(16);
    crates.update(1 / 60, land, () => ({ x: 3, z: 3 }));
    expect(crates.crates[0].y).toBe(16);
    land.height = 11;
    crates.update(1 / 60, land, () => null);
    expect(crates.crates[0].y).toBe(11);
  });

  it('lies under a tree or in a hedge, not on top of it', () => {
    const crates = new Crates();
    crates.reset();
    const land = flat(16, 9);
    crates.update(1 / 60, land, () => ({ x: 3, z: 3 }));
    expect(crates.crates[0].y).toBe(16);
    expect(crates.take(3, 16, 3)).not.toBeNull();
  });

  it('holds the shots the config says, and only special weapons', () => {
    expect(comesInCrates(0)).toBe(false);
    expect(comesInCrates(1)).toBe(false);
    expect(crateAmmo(0)).toBe(0);
    expect(crateAmmo(2)).toBe(a.ammoMortar);
    expect(crateAmmo(3)).toBe(a.ammoRockets);
    expect(crateAmmo(4)).toBe(a.ammoMegaBomb);
  });

  it('hands out each kind in its share', () => {
    const rolls = [0.05, 0.5, 0.95];
    const kinds = rolls.map((roll) => {
      const crates = new Crates(() => roll);
      crates.reset();
      crates.update(1 / 60, flat(16), () => ({ x: 0, z: 0 }));
      return crates.crates[0].weapon;
    });
    expect(kinds).toEqual([2, 3, 4]);
  });
});
