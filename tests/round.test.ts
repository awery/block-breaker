import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { Arena, Bot } from '../src/arcade/bot';
import { NOBODY, Round, type Fighter, type RoundHandlers } from '../src/arcade/round';
import { config } from '../src/config';
import { createIntent } from '../src/tank/intent';
import { Tank } from '../src/tank/tank';
import { Weapons, type FlyingShell } from '../src/tank/weapons';
import { Block } from '../src/world/blocks';
import { World } from '../src/world/world';

const GROUND = 16;
const world = new World(4, 2, 4);
for (let z = 0; z < world.sizeZ; z++) {
  for (let x = 0; x < world.sizeX; x++) world.fillColumn(x, z, 0, GROUND, Block.Grass);
}
const arena: Arena = { x: 64, y: GROUND, z: 64, radius: 50 };

const handlers: RoundHandlers = {
  started() {},
  finished() {},
  hurt() {},
  killed() {},
  revived() {},
  collected() {},
  repaired() {},
};

/** A round that is under way, with a tank at each of these places facing +Z. */
function roundWith(...places: [x: number, z: number][]): Round {
  const fighters = places.map(([x, z], id): Fighter => {
    const tank = new Tank(new THREE.Scene());
    const weapons = new Weapons();
    weapons.owner = id;
    tank.place(world, x, z, 0);
    return {
      id,
      name: `Tank ${id}`,
      color: '#fff',
      tank,
      weapons,
      intent: createIntent(),
      bot: null,
      aim: new THREE.Vector3(),
    };
  });
  const round = new Round(fighters, 60, arena, handlers);
  round.match.update(config.arcade.countdownSeconds);
  return round;
}

describe('a line through the arena', () => {
  const y = GROUND + 1;

  it('meets the nearest tank on it', () => {
    const round = roundWith([64, 30], [64, 60], [64, 80]);
    const at = round.tankOnLine(64, y, 40, 64, y, 100);
    expect(at).toBeCloseTo((20 - config.tank.length / 2) / 60);
    expect(round.tankOnLine(50, y, 40, 50, y, 100)).toBeNull();
  });

  it('goes past the one left out, and past those destroyed', () => {
    const round = roundWith([64, 30], [64, 60], [64, 80]);
    expect(round.tankOnLine(64, y, 30, 64, y, 50)).toBe(0);
    expect(round.tankOnLine(64, y, 30, 64, y, 50, 0)).toBeNull();
    round.match.damage(1, 1000, 0);
    const at = round.tankOnLine(64, y, 40, 64, y, 100);
    expect(at).toBeCloseTo((40 - config.tank.length / 2) / 60);
  });

  it('stops a shell at the tank, but not at the one that has just fired it', () => {
    const round = roundWith([64, 30], [64, 60]);
    const shell = {
      previousX: 64,
      previousY: y,
      previousZ: 30,
      x: 64,
      y,
      z: 90,
      owner: 0,
      age: 0.1,
    } as FlyingShell;
    expect(round.shellHitsTank(shell)).toBe(true);
    expect(shell.z).toBeCloseTo(60 - config.tank.length / 2);
    // Once it has been on its way for a while it can come down on its own tank.
    const late = { ...shell, z: 90, age: 2 };
    expect(round.shellHitsTank(late)).toBe(true);
    expect(late.z).toBeCloseTo(30);
    const nobodys = { ...shell, z: 90, owner: NOBODY };
    expect(round.shellHitsTank(nobodys)).toBe(true);
    expect(nobodys.z).toBeCloseTo(30);
  });
});

describe('a tank in the water', () => {
  /** Land with a basin in one corner, deep enough to sink a tank once there is water in the world. */
  function coast(): World {
    const shore = new World(4, 2, 4);
    for (let z = 0; z < shore.sizeZ; z++) {
      for (let x = 0; x < shore.sizeX; x++) {
        shore.fillColumn(x, z, 0, x >= 80 && z >= 80 ? GROUND - 4 : GROUND, Block.Grass);
      }
    }
    return shore;
  }

  /** A round on the coast with one tank on land and one in the basin, after `seconds` of it. */
  function after(seconds: number, shore: World): Round {
    const round = roundWith([64, 64], [64, 90]);
    round.fighters[1].tank.place(shore, 90, 90, 0);
    for (let time = 0; time < seconds; time += 1 / 60) round.step(shore, 1 / 60);
    return round;
  }

  it('is out of bounds, though it is inside the ring', () => {
    const shore = coast();
    shore.waterLevel = GROUND - 1.4;
    const round = after(config.arcade.outsideGrace + 2, shore);
    const [dry, wet] = round.match.players;
    expect(dry.outside).toBe(false);
    expect(dry.health).toBe(config.arcade.health);
    expect(wet.outside).toBe(true);
    expect(wet.health).toBeLessThan(config.arcade.health);
  });

  it('is not, in a hollow in a world with no water', () => {
    const round = after(config.arcade.outsideGrace + 2, coast());
    const [, low] = round.match.players;
    expect(low.outside).toBe(false);
    expect(low.health).toBe(config.arcade.health);
  });
});

describe('putting a tank back', () => {
  it('moves it a little way, facing as it did, and tells its driver', () => {
    const round = roundWith([64, 64], [64, 90]);
    const [fighter] = round.fighters;
    const moved = vi.fn();
    fighter.bot = { moved } as unknown as Bot;
    fighter.tank.place(world, 64, 64, 1);
    round.putBack(fighter, world);
    const { state } = fighter.tank;
    const distance = Math.hypot(state.x - 64, state.z - 64);
    expect(distance).toBeGreaterThan(config.tank.respawnMinDistance - 2);
    expect(distance).toBeLessThan(20);
    expect(state.yaw).toBe(1);
    expect(moved).toHaveBeenCalledWith(state);
  });
});
