import { describe, expect, it } from 'vitest';
import { Repairs, restingHeight } from '../src/arcade/repairs';
import { config } from '../src/config';
import { Block } from '../src/world/blocks';

const a = config.arcade;
const STEP = 1 / 60;

/** Ground up to a height that can be changed, with whatever `extra` puts on top of it. */
function land(height: number, extra: (x: number, y: number, z: number) => boolean = () => false) {
  return {
    height,
    getBlock(x: number, y: number, z: number): number {
      return y < this.height || extra(x, y, z) ? Block.Stone : Block.Air;
    },
  };
}

describe('restingHeight', () => {
  it('is the top of the ground under the thing', () => {
    expect(restingHeight(land(16), 5.5, 16, 5.5)).toBe(16);
    expect(restingHeight(land(16), 5.5, 16.3, 5.5)).toBe(16);
    expect(restingHeight(land(12), 5.5, 16, 5.5)).toBe(12);
  });

  it('is the floor, not the roof over it', () => {
    const roofed = land(16, (_x, y) => y === 20);
    expect(restingHeight(roofed, 5.5, 16, 5.5)).toBe(16);
  });

  it('is on top of what has buried the thing', () => {
    const rubble = land(16, (_x, y) => y === 16 || y === 17);
    expect(restingHeight(rubble, 5.5, 16, 5.5)).toBe(18);
  });
});

describe('repairs', () => {
  it('lie where a tank was destroyed until their time is up', () => {
    const repairs = new Repairs();
    repairs.drop(10, 16, 20);
    expect(repairs.repairs).toEqual([{ x: 10, y: 16, z: 20, left: a.repairSeconds }]);
    repairs.update(a.repairSeconds - 0.5, land(16));
    expect(repairs.repairs).toHaveLength(1);
    repairs.update(1, land(16));
    expect(repairs.repairs).toHaveLength(0);
  });

  it('are taken by a tank that drives over one, once', () => {
    const repairs = new Repairs();
    repairs.drop(10, 16, 20);
    expect(repairs.take(10 + a.crateReach + 1, 16, 20)).toBeNull();
    // Not from the floor above.
    expect(repairs.take(10, 16 + a.hitHeight + 1, 20)).toBeNull();
    expect(repairs.take(10 + a.crateReach - 0.1, 16, 20)).toMatchObject({ x: 10, z: 20 });
    expect(repairs.take(10, 16, 20)).toBeNull();
    expect(repairs.repairs).toHaveLength(0);
  });

  it('drop into the crater when the ground under them is blown away', () => {
    const repairs = new Repairs();
    const ground = land(16);
    repairs.drop(10, 16, 20);
    repairs.update(STEP, ground);
    expect(repairs.repairs[0].y).toBe(16);
    ground.height = 13;
    repairs.update(STEP, ground);
    expect(repairs.repairs[0].y).toBe(13);
  });

  it('are cleared away for a new round', () => {
    const repairs = new Repairs();
    repairs.drop(1, 16, 1);
    repairs.drop(2, 16, 2);
    repairs.reset();
    expect(repairs.repairs).toHaveLength(0);
  });
});
