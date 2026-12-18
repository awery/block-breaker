import { describe, expect, it } from 'vitest';
import { Bot, type BotEnemy, type BotSelf } from '../src/arcade/bot';
import { config } from '../src/config';
import { createIntent } from '../src/tank/intent';
import { Block } from '../src/world/blocks';

const GROUND = 16;
const STEP = 1 / 60;
const arena = { x: 0, y: GROUND, z: 0, radius: 90 };

/** Flat grass up to `GROUND`, with whatever `extra` puts on or takes out of it. */
function land(extra: (x: number, y: number, z: number) => number | undefined = () => undefined) {
  return {
    getBlock(x: number, y: number, z: number): number {
      return extra(x, y, z) ?? (y < GROUND ? Block.Grass : Block.Air);
    },
  };
}

function self(over: Partial<BotSelf> = {}): BotSelf {
  return {
    id: 1,
    x: 0,
    y: GROUND,
    z: 0,
    yaw: 0,
    speed: 0,
    aimOff: 0,
    selected: 0,
    bursting: false,
    ammo: [Infinity, Infinity, 0, 0, 0],
    readiness: () => 1,
    health: 1,
    ...over,
  };
}

function enemy(over: Partial<BotEnemy> = {}): BotEnemy {
  return {
    id: 0,
    x: 0,
    y: GROUND,
    z: 30,
    velocityX: 0,
    velocityZ: 0,
    alive: true,
    shielded: false,
    ...over,
  };
}

/** A bot whose dice always come up the same, so what it does can be predicted. */
function bot(roll = 0.5): Bot {
  return new Bot('hard', () => roll);
}

/** Let a bot think for a while with nothing changing, and return what it last wanted. */
function thinkFor(
  driver: Bot,
  seconds: number,
  me: BotSelf,
  enemies: BotEnemy[],
  world = land(),
  crates: { x: number; z: number }[] = [],
) {
  const intent = createIntent();
  for (let time = 0; time < seconds; time += STEP) {
    driver.think(me, enemies, crates, world, arena, STEP, intent);
  }
  return intent;
}

/** Whether a bot asks to fire at any time in a while of thinking with nothing changing. */
function everFires(
  driver: Bot,
  seconds: number,
  me: BotSelf,
  enemies: BotEnemy[],
  world = land(),
): boolean {
  const intent = createIntent();
  let fired = false;
  for (let time = 0; time < seconds; time += STEP) {
    driver.think(me, enemies, [], world, arena, STEP, intent);
    fired ||= intent.fire;
  }
  return fired;
}

describe('bot', () => {
  it('drives at an enemy that is far off, and turns to face it first', () => {
    const ahead = thinkFor(bot(), 0.5, self(), [enemy({ z: 70 })]);
    expect(ahead.controls.throttle).toBe(1);
    expect(ahead.controls.steer).toBeCloseTo(0);

    // The enemy is to the left (+X): turn left, on the spot.
    const beside = thinkFor(bot(), 0.5, self(), [enemy({ x: 70, z: 0 })]);
    expect(beside.controls.steer).toBe(1);
    expect(beside.controls.throttle).toBe(0);
  });

  it('lays its gun on the enemy, ahead of one that is moving', () => {
    const still = thinkFor(bot(), 0.5, self(), [enemy()]);
    expect(still.aimMode).toBe('point');
    expect(still.aimPoint.x).toBeCloseTo(0);
    expect(still.aimPoint.z).toBeCloseTo(30);
    expect(still.aimPoint.y).toBeGreaterThan(GROUND);

    const moving = thinkFor(bot(), 0.5, self(), [enemy({ velocityX: 10 })]);
    expect(moving.aimPoint.x).toBeCloseTo((10 * 30) / config.cannon.shellSpeed);
  });

  it('fires once it has had time to react and the gun is on target', () => {
    const me = self();
    const driver = bot();
    const intent = createIntent();
    const shots: number[] = [];
    for (let time = 0; time < config.bots.reactionHard + 2; time += STEP) {
      driver.think(me, [enemy()], [], land(), arena, STEP, intent);
      if (intent.fire) shots.push(time);
    }
    expect(shots.length).toBeGreaterThan(1);
    expect(shots[0]).toBeGreaterThanOrEqual(config.bots.reactionHard - STEP);
    expect(shots[0]).toBeLessThan(config.bots.reactionHard + 0.5);
  });

  it('holds its fire while the gun is off target, at a tank that cannot be hurt, and when too close', () => {
    const wait = config.bots.reactionHard + 2;
    expect(everFires(bot(), wait, self(), [enemy()])).toBe(true);
    expect(everFires(bot(), wait, self({ aimOff: 1 }), [enemy()])).toBe(false);
    expect(everFires(bot(), wait, self(), [enemy({ shielded: true })])).toBe(false);
    // An enemy this close would catch the bot in the blast of its own cannon.
    expect(everFires(bot(), wait, self({ ammo: [Infinity, 0, 0, 0, 0] }), [enemy({ z: 5 })])).toBe(
      false,
    );
  });

  it('picks the nearer enemy, and nothing when all are destroyed', () => {
    const driver = bot();
    thinkFor(driver, 0.2, self(), [enemy({ id: 0, z: 60 }), enemy({ id: 2, z: 25 })]);
    expect(driver.target).toBe(2);
    const alone = bot();
    const intent = thinkFor(alone, 0.2, self(), [enemy({ alive: false })]);
    expect(alone.target).toBe(-1);
    expect(intent.aimMode).toBe('none');
    expect(intent.fire).toBe(false);
  });

  it('asks for a special weapon it has shots for, and for the cannon when they are gone', () => {
    const armed = thinkFor(bot(), 1, self({ ammo: [Infinity, Infinity, 0, 0, 1] }), [
      enemy({ z: 40 }),
    ]);
    expect(armed.weapon).toBe(4);
    const empty = thinkFor(bot(), 1, self({ selected: 4 }), [enemy({ z: 40 })]);
    expect(empty.weapon).toBe(0);
  });

  it('goes for a crate nearby when it has no special weapon', () => {
    const crates = [{ x: -20, z: 0 }];
    // The crate is to the right (-X), the enemy far ahead.
    const unarmed = thinkFor(bot(), 0.5, self(), [enemy({ z: 80 })], land(), crates);
    expect(unarmed.controls.steer).toBe(-1);
    const armed = thinkFor(
      bot(),
      0.5,
      self({ ammo: [Infinity, Infinity, 3, 0, 0] }),
      [enemy({ z: 80 })],
      land(),
      crates,
    );
    expect(armed.controls.steer).toBeCloseTo(0);
  });

  it('turns back for the middle near the edge of the arena', () => {
    const intent = thinkFor(bot(), 0.5, self({ z: 88 }), [enemy({ z: 150 })]);
    // Facing outwards with the middle behind: turn round before driving.
    expect(Math.abs(intent.controls.steer)).toBe(1);
    expect(intent.controls.throttle).toBe(0);
  });
});

describe('a bot with something between it and its enemy', () => {
  const wait = config.bots.reactionHard + 4;
  /** Something 6 high across the way, 12 blocks off, between the bot and an enemy 30 blocks off. */
  const across = (block: number) =>
    land((_x, y, z) => (z === 12 && y >= GROUND && y < GROUND + 6 ? block : undefined));
  const foe = () => [enemy({ z: 30 })];

  it('shoots at a wall, to get through it', () => {
    expect(everFires(bot(), wait, self(), foe(), across(Block.Brick))).toBe(true);
  });

  it('does not shoot at the ground: a hillside, or the side of a hole it is in', () => {
    expect(everFires(bot(), wait, self(), foe(), across(Block.Grass))).toBe(false);
    expect(everFires(bot(), wait, self(), foe(), across(Block.Stone))).toBe(false);
    // At the bottom of a pit 5 deep and 13 across, the enemy up on the ground beside it.
    const pit = land((x, y, z) =>
      Math.abs(x) <= 6 && Math.abs(z) <= 6 && y >= GROUND - 5 && y < GROUND ? Block.Air : undefined,
    );
    expect(everFires(bot(), wait, self({ y: GROUND - 5 }), foe(), pit)).toBe(false);
    // The same enemy with nothing in the way.
    expect(everFires(bot(), wait, self(), foe())).toBe(true);
  });

  it('does not fire at a wall so near that the blast would catch it too', () => {
    /** A wall `near` blocks off, 6 high. */
    const wallAt = (near: number) =>
      land((_x, y, z) => (z === near && y >= GROUND && y < GROUND + 6 ? Block.Brick : undefined));
    const armed = self({ ammo: [Infinity, 0, 0, 0, 1], selected: 4 });
    expect(everFires(bot(), wait, armed, foe())).toBe(true);
    expect(everFires(bot(), wait, armed, foe(), wallAt(4))).toBe(false);
    // The cannon's blast is smaller, but not so small that the wall can be against the hull.
    const plain = self({ ammo: [Infinity, 0, 0, 0, 0] });
    expect(everFires(bot(), wait, plain, foe(), wallAt(4))).toBe(false);
    expect(everFires(bot(), wait, plain, foe(), wallAt(9))).toBe(true);
  });

  it('takes the cannon to a wall that is too near for a mega bomb', () => {
    const me = self({ ammo: [Infinity, 0, 0, 0, 1] });
    const near = land((_x, y, z) =>
      z === 9 && y >= GROUND && y < GROUND + 6 ? Block.Brick : undefined,
    );
    expect(thinkFor(bot(), 1, me, foe(), near).weapon).toBe(0);
    expect(thinkFor(bot(), 1, me, foe()).weapon).toBe(4);
  });

  it('does not fire into a corner close by while leading an enemy it can see', () => {
    // The enemy is in plain sight straight ahead, driving to the left behind a wall on that side.
    const runner = [enemy({ z: 30, velocityX: 16 })];
    const me = self({ ammo: [Infinity, 0, 0, 0, 0] });
    const corner = land((x, y, z) =>
      x >= 1 && x < 4 && z === 6 && y >= GROUND && y < GROUND + 6 ? Block.Brick : undefined,
    );
    expect(everFires(bot(), wait, me, runner)).toBe(true);
    expect(everFires(bot(), wait, me, runner, corner)).toBe(false);
  });

  it('still lobs a mortar bomb over the ground', () => {
    const me = self({ ammo: [Infinity, Infinity, 3, 0, 0], selected: 2 });
    expect(everFires(bot(), wait, me, foe(), across(Block.Grass))).toBe(true);
  });

  it('does not lob one into the tree it stands under', () => {
    const me = self({ ammo: [Infinity, Infinity, 3, 0, 0], selected: 2 });
    const under = land((x, y, z) =>
      Math.abs(x) <= 3 && Math.abs(z) <= 3 && y >= GROUND + 5 && y < GROUND + 8
        ? Block.Leaves
        : undefined,
    );
    expect(everFires(bot(), wait, me, foe(), under)).toBe(false);
  });
});

describe('a bot that gets nowhere', () => {
  const { trappedSeconds, trappedDistance } = config.bots;
  /** A pit 4 deep and 13 across, as a few shells leave. */
  const DEPTH = 4;
  const pit = land((x, y, z) =>
    Math.abs(x) <= 6 && Math.abs(z) <= 6 && y >= GROUND - DEPTH && y < GROUND
      ? Block.Air
      : undefined,
  );

  /**
   * Let a bot think while its tank is moved about by `place`, which is given
   * the time. Returns the times at which it asked to be put somewhere else.
   */
  function askedAt(
    seconds: number,
    place: (time: number, me: BotSelf) => void,
    world = land(),
    foes = [enemy({ z: 70 })],
  ) {
    const driver = bot();
    const me = self();
    const intent = createIntent();
    const asked: number[] = [];
    for (let time = 0; time < seconds; time += STEP) {
      place(time, me);
      driver.think(me, foes, [], world, arena, STEP, intent);
      if (intent.unstick) {
        asked.push(time);
        driver.moved(me);
      }
    }
    return asked;
  }

  /** Back and forth over a few blocks: always moving, so never stuck fast. */
  const pacing = (time: number, me: BotSelf) => {
    me.x = Math.sin(time * 2.5) * 4;
    me.z = Math.cos(time * 1.7) * 3;
  };
  const pacingInPit = (time: number, me: BotSelf) => {
    pacing(time, me);
    me.y = GROUND - DEPTH;
  };

  it('asks to be moved when it has gone round and round the bottom of a pit', () => {
    const asked = askedAt(trappedSeconds + 1, pacingInPit, pit);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toBeGreaterThan(trappedSeconds - 0.1);
    expect(asked[0]).toBeLessThan(trappedSeconds + 0.6);
  });

  it('asks again if it is no better off where it was put', () => {
    expect(askedAt(trappedSeconds * 3 + 2, pacingInPit, pit)).toHaveLength(3);
  });

  it('does not ask for going round and round on open ground, as in a fight at close quarters', () => {
    expect(askedAt(30, pacing)).toEqual([]);
  });

  it('does not ask in a dip shallow enough to drive out of', () => {
    const dip = land((x, y, z) =>
      Math.abs(x) <= 6 && Math.abs(z) <= 6 && y === GROUND - 1 ? Block.Air : undefined,
    );
    const inDip = (time: number, me: BotSelf) => {
      pacing(time, me);
      me.y = GROUND - 1;
    };
    expect(askedAt(30, inDip, dip)).toEqual([]);
  });

  it('does not count houses and trees round about as the sides of a hole', () => {
    // Brick 6 high everywhere beyond 8 blocks out: a yard, not a pit.
    const yard = land((x, y, z) =>
      Math.max(Math.abs(x), Math.abs(z)) > 8 && y >= GROUND && y < GROUND + 6
        ? Block.Brick
        : undefined,
    );
    expect(askedAt(30, pacing, yard)).toEqual([]);
  });

  it('does not ask while it is getting somewhere, however slowly', () => {
    // Along the bottom of a trench 4 deep, at three blocks a second.
    const trench = land((x, y) =>
      Math.abs(x) <= 3 && y >= GROUND - DEPTH && y < GROUND ? Block.Air : undefined,
    );
    expect(trappedDistance / 3).toBeLessThan(trappedSeconds);
    const along = (time: number, me: BotSelf) => {
      me.y = GROUND - DEPTH;
      me.z = -80 + time * 3;
    };
    expect(askedAt(30, along, trench)).toEqual([]);
  });

  it('does not ask when it is where it wants to be', () => {
    // Nobody left to fight: it makes for the middle of the arena, and here it is, pit or no pit.
    const still = (_time: number, me: BotSelf) => (me.y = GROUND - DEPTH);
    expect(askedAt(30, still, pit, [])).toEqual([]);
  });

  it('keeps its enemy when it is moved, and forgets it when it is back from being destroyed', () => {
    const driver = bot();
    const me = self();
    thinkFor(driver, 1, me, [enemy({ id: 4, z: 30 })]);
    expect(driver.target).toBe(4);
    driver.moved(me);
    expect(driver.target).toBe(4);
    driver.reset(me);
    expect(driver.target).toBe(-1);
  });
});

describe('a bot feeling its way', () => {
  const wall = (block: number) =>
    land((_x, y, z) => (z === 8 && y >= GROUND && y < GROUND + 4 ? block : undefined));
  const nobody: BotEnemy[] = [];

  it('sees open ground as clear', () => {
    expect(bot().isClear(self(), 0, nobody, land(), arena)).toBe(true);
  });

  it('is stopped by a wall it cannot break', () => {
    expect(bot().isClear(self(), 0, nobody, wall(Block.Concrete), arena)).toBe(false);
    // But not when heading the other way.
    expect(bot().isClear(self(), Math.PI, nobody, wall(Block.Concrete), arena)).toBe(true);
  });

  it('goes through a brick wall when it has the speed or the room to ram it', () => {
    expect(bot().isClear(self({ speed: 10 }), 0, nobody, wall(Block.Brick), arena)).toBe(true);
    const near = land((_x, y, z) =>
      z === 4 && y >= GROUND && y < GROUND + 4 ? Block.Brick : undefined,
    );
    expect(bot().isClear(self({ speed: 0 }), 0, nobody, near, arena)).toBe(false);
  });

  it('climbs a step but not a ledge', () => {
    const step = land((_x, y, z) => (z >= 6 && y === GROUND ? Block.Grass : undefined));
    expect(bot().isClear(self(), 0, nobody, step, arena)).toBe(true);
    const ledge = land((_x, y, z) =>
      z >= 6 && y >= GROUND && y < GROUND + 2 ? Block.Stone : undefined,
    );
    expect(bot().isClear(self(), 0, nobody, ledge, arena)).toBe(false);
  });

  it('keeps out of deep holes but drives down shallow ones', () => {
    const hole = (depth: number) =>
      land((_x, y, z) =>
        z >= 6 && z < 12 && y >= GROUND - depth && y < GROUND ? Block.Air : undefined,
      );
    expect(bot().isClear(self(), 0, nobody, hole(config.bots.maxDrop + 3), arena)).toBe(false);
    expect(bot().isClear(self(), 0, nobody, hole(1), arena)).toBe(true);
  });

  it('keeps off a long way down that it could not climb back up', () => {
    // Stairs going down a block at a time from just past the tank's nose, for `steps` blocks, then level.
    const stairs = (steps: number) =>
      land((_x, y, z) => {
        const down = Math.min(steps, Math.max(0, z - 3));
        return y >= GROUND - down && y < GROUND ? Block.Air : undefined;
      });
    expect(bot().isClear(self(), 0, nobody, stairs(config.bots.maxDescent + 3), arena)).toBe(false);
    expect(bot().isClear(self(), 0, nobody, stairs(config.bots.maxDescent - 2), arena)).toBe(true);
  });

  it('gives up on a crate it cannot reach, for a while', () => {
    const driver = bot();
    const intent = createIntent();
    // The crate is to the right, the enemy straight ahead, and the tank never gets anywhere.
    const headsForEnemy = (seconds: number): boolean => {
      let ahead = false;
      for (let time = 0; time < seconds; time += STEP) {
        driver.think(self(), [enemy({ z: 80 })], [{ x: -20, z: 0 }], land(), arena, STEP, intent);
        ahead ||= intent.controls.throttle === 1 && Math.abs(intent.controls.steer) < 0.01;
      }
      return ahead;
    };
    expect(headsForEnemy(config.bots.cratePatience - 1)).toBe(false);
    expect(headsForEnemy(4)).toBe(true);
  });

  it('goes for a heart when it is hurt, and leaves it when it is not', () => {
    // The heart is to the left (+x), the enemy straight ahead and far off.
    const heart = [{ x: 20, z: 0 }];
    const turnsTo = (health: number, hearts: { x: number; z: number }[]): number => {
      const driver = bot();
      const intent = createIntent();
      for (let time = 0; time < 0.5; time += STEP) {
        driver.think(self({ health }), [enemy({ z: 80 })], [], land(), arena, STEP, intent, hearts);
      }
      return intent.controls.steer;
    };
    expect(turnsTo(config.bots.repairBelow - 0.1, heart)).toBeGreaterThan(0);
    expect(turnsTo(1, heart)).toBeCloseTo(0);
    expect(turnsTo(config.bots.repairBelow - 0.1, [])).toBeCloseTo(0);
    // Too far to be worth it.
    const far = [{ x: config.bots.repairRange + 5, z: 0 }];
    expect(turnsTo(config.bots.repairBelow - 0.1, far)).toBeCloseTo(0);
  });

  it('will not drive out of the arena, or into another tank', () => {
    expect(bot().isClear(self({ z: 82 }), 0, nobody, land(), arena)).toBe(false);
    expect(bot().isClear(self({ z: 82 }), Math.PI, nobody, land(), arena)).toBe(true);
    expect(bot().isClear(self(), 0, [enemy({ z: 7 })], land(), arena)).toBe(false);
    expect(bot().isClear(self(), 0, [enemy({ z: 7, alive: false })], land(), arena)).toBe(true);
  });

  it('steers round a wall it cannot break', () => {
    const intent = thinkFor(bot(), 0.5, self(), [enemy({ z: 70 })], wall(Block.Concrete));
    expect(intent.controls.steer).not.toBe(0);
  });

  it('backs out when it gets nowhere, and in the end asks to be moved', () => {
    const driver = bot();
    const me = self();
    const intent = createIntent();
    let backedOut = false;
    let asked = false;
    // It wants to drive at the enemy, but the tank never moves.
    const seconds = config.bots.stuckSeconds * (config.bots.stuckLimit + 1) + 2;
    for (let time = 0; time < seconds; time += STEP) {
      driver.think(me, [enemy({ z: 70 })], [], land(), arena, STEP, intent);
      backedOut ||= intent.controls.throttle < 0;
      asked ||= intent.unstick;
    }
    expect(backedOut).toBe(true);
    expect(asked).toBe(true);
  });
});

describe('a bot and the sea', () => {
  /** Water to just below the level ground, as against a quay. */
  const WATER = GROUND - 0.4;
  const nobody: BotEnemy[] = [];
  /** The ground going down a block at a time from just past the tank's nose, for `steps` blocks, then level. */
  const beach = (steps: number, waterLevel = 0) => ({
    ...land((_x, y, z) => {
      const down = Math.min(steps, Math.max(0, z - 3));
      return y >= GROUND - down && y < GROUND ? Block.Air : undefined;
    }),
    waterLevel,
  });

  it('will not drive down into water over its tracks', () => {
    expect(bot().isClear(self(), 0, nobody, beach(2), arena)).toBe(true);
    expect(bot().isClear(self(), 0, nobody, beach(2, WATER), arena)).toBe(false);
    // Nor off the edge of a quay, though the drop is one it would take on land.
    const quay = (waterLevel: number) => ({
      ...land((_x, y, z) => (z >= 6 && y >= GROUND - 2 && y < GROUND ? Block.Air : undefined)),
      waterLevel,
    });
    expect(bot().isClear(self(), 0, nobody, quay(0), arena)).toBe(true);
    expect(bot().isClear(self(), 0, nobody, quay(WATER), arena)).toBe(false);
  });

  it('drives through water it can wade', () => {
    expect(bot().isClear(self(), 0, nobody, beach(1, WATER), arena)).toBe(true);
  });

  it('goes any way it can once it is in the water', () => {
    const bed = { ...land(), waterLevel: GROUND + 3 };
    expect(bot().isClear(self(), 0, nobody, bed, arena)).toBe(true);
  });

  /** The times at which a bot at this height asks to be put somewhere else, in a while of thinking. */
  function askedAt(seconds: number, y: number, waterLevel: number): number[] {
    const driver = bot();
    const me = self({ y });
    const world = {
      ...land((_x, at) => (at >= y && at < GROUND ? Block.Air : undefined)),
      waterLevel,
    };
    const intent = createIntent();
    const asked: number[] = [];
    for (let time = 0; time < seconds; time += STEP) {
      // Going round in a circle, so it is not taken for stuck fast.
      me.x = Math.sin(time * 2.5) * 4;
      me.z = Math.cos(time * 2.5) * 4;
      driver.think(me, [enemy({ z: 70 })], [], world, arena, STEP, intent);
      if (intent.unstick) {
        asked.push(time);
        driver.moved(me);
      }
    }
    return asked;
  }

  it('asks to be put back on land after a moment in it, and again if it is still there', () => {
    const { soakedSeconds } = config.bots;
    const asked = askedAt(soakedSeconds * 2 + 1, GROUND - 3, WATER);
    expect(asked).toHaveLength(2);
    expect(asked[0]).toBeGreaterThan(soakedSeconds - 0.1);
    expect(asked[0]).toBeLessThan(soakedSeconds + 0.1);
  });

  it('does not ask on the quay, in the shallows, or where there is no sea', () => {
    const { soakedSeconds } = config.bots;
    expect(askedAt(soakedSeconds + 2, GROUND, WATER)).toEqual([]);
    expect(askedAt(soakedSeconds + 2, GROUND - 1, WATER)).toEqual([]);
    expect(askedAt(soakedSeconds + 2, GROUND - 3, 0)).toEqual([]);
  });
});
