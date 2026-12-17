import { describe, expect, it } from 'vitest';
import { config } from '../src/config';
import { AimAssist, type AssistSelf, type AssistTarget } from '../src/tank/aimAssist';
import { Block } from '../src/world/blocks';

const GROUND = 16;
const STEP = 1 / 60;
const DEG = Math.PI / 180;

/** Flat grass up to `GROUND`, with whatever `extra` puts on or takes out of it. */
function land(extra: (x: number, y: number, z: number) => number | undefined = () => undefined) {
  return {
    getBlock(x: number, y: number, z: number): number {
      return extra(x, y, z) ?? (y < GROUND ? Block.Grass : Block.Air);
    },
  };
}

/** A brick wall across the way at `z`, 21 blocks wide and 8 high. */
const wallAt = (z: number) =>
  land((x, y, wz) =>
    wz === z && Math.abs(x) <= 10 && y >= GROUND && y < GROUND + 8 ? Block.Brick : undefined,
  );

/** The tank being helped: at the origin, gun pointing down +Z, unless told otherwise. */
const me = (over: Partial<AssistSelf> = {}): AssistSelf => ({
  x: 0.5,
  y: GROUND,
  z: 0.5,
  gunYaw: 0,
  centring: false,
  ...over,
});

/** An enemy `distance` blocks away, `degrees` to the left of the +Z direction. */
function enemy(id: number, degrees: number, distance: number, alive = true): AssistTarget {
  return {
    id,
    x: 0.5 + Math.sin(degrees * DEG) * distance,
    y: GROUND,
    z: 0.5 + Math.cos(degrees * DEG) * distance,
    alive,
  };
}

/** Run the help for a while with the same keys held; what it said on the last step. */
function run(
  assist: AimAssist,
  self: AssistSelf,
  targets: AssistTarget[],
  seconds = STEP,
  turn = 0,
  raise = 0,
  world = land(),
) {
  let result = assist.update(self, turn, raise, targets, world, STEP);
  for (let i = 1; i < Math.round(seconds / STEP); i++) {
    result = assist.update(self, turn, raise, targets, world, STEP);
  }
  return result;
}

describe('picking up an enemy', () => {
  it('follows one near the line of the gun, aiming at its hull', () => {
    const assist = new AimAssist();
    const target = enemy(3, 8, 40);
    const result = run(assist, me(), [target]);
    expect(result.locked).toBe(3);
    expect(assist.locked).toBe(3);
    expect(result.point.x).toBeCloseTo(target.x);
    expect(result.point.z).toBeCloseTo(target.z);
    expect(result.point.y).toBeGreaterThan(GROUND + 0.5);
    expect(result.point.y).toBeLessThan(GROUND + 2.5);
  });

  it('measures from where the gun points, not from where the hull does', () => {
    const assist = new AimAssist();
    expect(run(assist, me({ gunYaw: 90 * DEG }), [enemy(1, 0, 40)]).locked).toBe(-1);
    expect(run(assist, me({ gunYaw: 90 * DEG }), [enemy(1, 85, 40)], 0.5).locked).toBe(1);
  });

  it('leaves alone one that is off to the side, too far, destroyed or behind a wall', () => {
    const { lockCone, lockRange } = config.controls;
    expect(run(new AimAssist(), me(), [enemy(1, lockCone + 6, 40)], 0.5).locked).toBe(-1);
    expect(run(new AimAssist(), me(), [enemy(1, -(lockCone + 6), 40)], 0.5).locked).toBe(-1);
    expect(run(new AimAssist(), me(), [enemy(1, 0, lockRange + 5)], 0.5).locked).toBe(-1);
    expect(run(new AimAssist(), me(), [enemy(1, 0, 40, false)], 0.5).locked).toBe(-1);
    expect(run(new AimAssist(), me(), [enemy(1, 0, 40)], 0.5, 0, 0, wallAt(20)).locked).toBe(-1);
    // The same tank with nothing in the way.
    expect(run(new AimAssist(), me(), [enemy(1, 0, 40)], 0.5).locked).toBe(1);
  });

  it('takes the one nearest the line of the gun, not the nearest tank', () => {
    const targets = [enemy(1, 12, 15), enemy(2, -4, 60), enemy(3, 9, 30)];
    expect(run(new AimAssist(), me(), targets).locked).toBe(2);
  });
});

describe('following an enemy', () => {
  it('stays with it wherever it goes, and reports where it is now', () => {
    const assist = new AimAssist();
    const target = enemy(1, 5, 40);
    run(assist, me(), [target]);
    // Round behind the tank: far outside what it would be picked up in.
    Object.assign(target, enemy(1, 150, 30));
    const result = run(assist, me(), [target], 2);
    expect(result.locked).toBe(1);
    expect(result.point.x).toBeCloseTo(target.x);
    expect(result.point.z).toBeCloseTo(target.z);
  });

  it('does not jump to another that comes nearer the line', () => {
    const assist = new AimAssist();
    const targets = [enemy(1, 10, 40)];
    run(assist, me(), targets);
    targets.push(enemy(2, 0, 20));
    expect(run(assist, me(), targets, 1).locked).toBe(1);
  });

  it('hands the keys nothing to do: the gun is laid on the enemy', () => {
    const assist = new AimAssist();
    run(assist, me(), [enemy(1, 5, 40)]);
    const result = run(assist, me(), [enemy(1, 5, 40)], 0.5, 0, 1);
    expect(result.locked).toBe(1);
    expect(result.turn).toBe(0);
    expect(result.raise).toBe(0);
    expect(result.elevate).toBe(false);
  });

  it('lets go of one that is destroyed, and takes the next in front of the gun', () => {
    const assist = new AimAssist();
    const targets = [enemy(1, 3, 40), enemy(2, -10, 40)];
    expect(run(assist, me(), targets).locked).toBe(1);
    targets[0].alive = false;
    expect(run(assist, me(), targets, 0.5).locked).toBe(2);
  });

  it('lets go of one that drives out of range', () => {
    const assist = new AimAssist();
    const target = enemy(1, 3, 40);
    run(assist, me(), [target]);
    Object.assign(target, enemy(1, 3, config.controls.lockRange * 1.1 + 2));
    expect(run(assist, me(), [target], 0.5).locked).toBe(-1);
  });

  it('keeps one that goes out of view for a moment, and lets go if it stays out', () => {
    const { lockGrace } = config.controls;
    const assist = new AimAssist();
    const target = enemy(1, 0, 40);
    run(assist, me(), [target]);
    const hidden = wallAt(20);
    expect(run(assist, me(), [target], lockGrace * 0.5, 0, 0, hidden).locked).toBe(1);
    // Back in view: the time out of view starts again from nothing.
    expect(run(assist, me(), [target], 0.5).locked).toBe(1);
    expect(run(assist, me(), [target], lockGrace * 0.5, 0, 0, hidden).locked).toBe(1);
    expect(run(assist, me(), [target], lockGrace + 0.5, 0, 0, hidden).locked).toBe(-1);
  });

  it('follows nothing after a reset until it has looked again', () => {
    const assist = new AimAssist();
    run(assist, me(), [enemy(1, 0, 40)]);
    assist.reset();
    expect(assist.locked).toBe(-1);
    expect(run(assist, me(), [enemy(1, 0, 40)]).locked).toBe(1);
  });
});

describe('the turning keys', () => {
  it('move on to the next enemy on that side with a tap', () => {
    const assist = new AimAssist();
    const targets = [enemy(1, 0, 40), enemy(2, 50, 40), enemy(3, 80, 40), enemy(4, -30, 40)];
    expect(run(assist, me(), targets).locked).toBe(1);
    // Left: the nearer of the two on the left.
    expect(run(assist, me(), targets, STEP, 1).locked).toBe(2);
    run(assist, me(), targets, 0.2);
    expect(assist.locked).toBe(2);
    // Right.
    expect(run(assist, me(), targets, STEP, -1).locked).toBe(4);
  });

  it('do not also turn the turret while the key that picked an enemy is still down', () => {
    const assist = new AimAssist();
    const targets = [enemy(1, 0, 40), enemy(2, 50, 40)];
    run(assist, me(), targets);
    const result = run(assist, me(), targets, 1, 1);
    expect(result.locked).toBe(2);
    expect(result.turn).toBe(0);
  });

  it('pick up an enemy to the side when the gun follows no one', () => {
    const assist = new AimAssist();
    const targets = [enemy(1, 70, 40)];
    expect(run(assist, me(), targets, 0.5).locked).toBe(-1);
    expect(run(assist, me(), targets, STEP, 1).locked).toBe(1);
  });

  it('leave alone what is behind the tank', () => {
    const assist = new AimAssist();
    const targets = [enemy(1, config.controls.lockSwitchArc + 20, 40)];
    const result = run(assist, me(), targets, STEP, 1);
    expect(result.locked).toBe(-1);
    expect(result.turn).toBe(1);
  });

  it('turn the turret by hand, letting go of the enemy, when there is no one that way', () => {
    const assist = new AimAssist();
    const targets = [enemy(1, 0, 40)];
    run(assist, me(), targets);
    const result = run(assist, me(), targets, 1, -1);
    // Still in front of the gun, and still not followed: the key is down.
    expect(result.locked).toBe(-1);
    expect(result.turn).toBe(-1);
    // Let go: whoever is in front of the gun is picked up again.
    expect(run(assist, me(), targets, 0.5).locked).toBe(1);
  });

  it('turn the turret as ever with no enemies about', () => {
    const assist = new AimAssist();
    expect(run(assist, me(), [], 0.5, 1).turn).toBe(1);
    expect(run(assist, me(), [], 0.5, -1).turn).toBe(-1);
    expect(run(assist, me(), [], 0.5).turn).toBe(0);
  });
});

describe('setting the barrel with no enemy followed', () => {
  it('goes by level ground some way ahead when nothing is in the way', () => {
    const { assistRange } = config.controls;
    const result = run(new AimAssist(), me(), []);
    expect(result.elevate).toBe(true);
    expect(result.point.z - 0.5).toBeGreaterThan(assistRange - 2);
    expect(result.point.z - 0.5).toBeLessThan(assistRange + 2);
    expect(result.point.x).toBeCloseTo(0.5);
    expect(result.point.y).toBeCloseTo(GROUND, 0);
  });

  it('looks the way the gun points', () => {
    const result = run(new AimAssist(), me({ gunYaw: 90 * DEG }), []);
    expect(result.point.x - 0.5).toBeGreaterThan(config.controls.assistRange - 2);
    expect(result.point.z).toBeCloseTo(0.5);
  });

  it('goes by a wall that is nearer than that', () => {
    const result = run(new AimAssist(), me(), [], STEP, 0, 0, wallAt(15));
    expect(result.elevate).toBe(true);
    expect(result.point.z).toBeGreaterThan(14);
    expect(result.point.z).toBeLessThan(15.01);
    expect(result.point.y).toBeGreaterThan(GROUND);
  });

  it('goes by the hillside when the ground rises ahead', () => {
    // A slope of one in two starting ten blocks out.
    const hill = land((_x, y, z) =>
      z >= 10 && y < GROUND + (z - 10) / 2 ? Block.Grass : undefined,
    );
    const result = run(new AimAssist(), me(), [], STEP, 0, 0, hill);
    expect(result.point.z).toBeLessThan(20);
    expect(result.point.y).toBeGreaterThan(GROUND);
  });

  it('carries on as if the ground were level at the top of a cliff', () => {
    // Nothing at all beyond five blocks out.
    const cliff = land((_x, _y, z) => (z > 5 ? Block.Air : undefined));
    const result = run(new AimAssist(), me(), [], STEP, 0, 0, cliff);
    expect(result.point.z - 0.5).toBeCloseTo(config.controls.assistRange, 0);
    expect(result.point.y).toBeCloseTo(GROUND, 0);
  });

  it('never goes by something nearer than the least range', () => {
    const result = run(new AimAssist(), me(), [], STEP, 0, 0, wallAt(2));
    expect(result.point.z - 0.5).toBeGreaterThan(config.controls.assistNearest - 1);
  });

  it('leaves the barrel to the keys once they have moved it, until the turret is centred', () => {
    const assist = new AimAssist();
    expect(run(assist, me(), [], 0.2, 0, 1)).toMatchObject({ raise: 1, elevate: false });
    // Still by hand after the key is let go, and while the turret is turned.
    expect(run(assist, me(), [], 1).elevate).toBe(false);
    expect(run(assist, me(), [], 1, 1).elevate).toBe(false);
    assist.centre();
    expect(run(assist, me(), []).elevate).toBe(true);
  });

  it('takes the barrel back when the gun picks up an enemy', () => {
    const assist = new AimAssist();
    run(assist, me(), [], 0.2, 0, 1);
    const targets = [enemy(1, 0, 40)];
    expect(run(assist, me(), targets, 0.5).locked).toBe(1);
    targets[0].alive = false;
    expect(run(assist, me(), targets, 0.5)).toMatchObject({ locked: -1, elevate: true });
  });
});

describe('centring the turret', () => {
  /** Off to the side, the gun laid on an enemy there, and another gone by the way back to the middle. */
  const aside = 70 * DEG;
  const targets = [enemy(1, 70, 40), enemy(2, 40, 40), enemy(3, 5, 40)];

  function following(): AimAssist {
    const assist = new AimAssist();
    expect(run(assist, me({ gunYaw: aside }), targets).locked).toBe(1);
    return assist;
  }

  it('lets go of the enemy, and follows no other on the way', () => {
    const assist = following();
    assist.centre();
    expect(assist.locked).toBe(-1);
    for (const degrees of [70, 40, 10]) {
      const self = me({ gunYaw: degrees * DEG, centring: true });
      expect(run(assist, self, targets, 0.5)).toMatchObject({ locked: -1, turn: 0, elevate: true });
    }
    // Straight ahead again: whoever is there.
    expect(run(assist, me(), targets).locked).toBe(3);
  });

  it('is broken off by a tap that picks an enemy', () => {
    const assist = following();
    assist.centre();
    const self = me({ gunYaw: 60 * DEG, centring: true });
    run(assist, self, targets, 0.1);
    expect(run(assist, self, targets, STEP, -1).locked).toBe(2);
  });
});
