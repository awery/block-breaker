import { describe, expect, it } from 'vitest';
import type { Arena, Spot } from '../src/arcade/bot';
import { crateSpot, recoverySpot } from '../src/arcade/spawn';
import { config } from '../src/config';
import { Block } from '../src/world/blocks';
import { generateWorld } from '../src/world/generator';
import { World } from '../src/world/world';

const GROUND = 16;
const a = config.arcade;

function away(from: Spot, to: Spot): number {
  return Math.hypot(from.x - to.x, from.z - to.z);
}

// These search the valley for open ground hundreds of times over, which takes seconds on a slow machine.
describe('putting a stuck tank back on open ground', { timeout: 30_000 }, () => {
  const { world, spawn } = generateWorld(config);
  const arena: Arena = { ...spawn, radius: a.arenaRadius };
  const heightAt = (spot: Spot) => world.surfaceHeight(Math.floor(spot.x), Math.floor(spot.z));

  it('gets it out of the valley at the first go, onto the near bank', () => {
    const floor: Spot[] = [];
    for (let x = spawn.x - 130; x <= spawn.x + 130; x += 8) {
      for (let z = spawn.z; z <= spawn.z + 150; z += 4) {
        const spot = { x, z };
        if (away(arena, spot) < arena.radius + 10 && heightAt(spot) <= 6) floor.push(spot);
      }
    }
    expect(floor.length).toBeGreaterThan(20);
    for (const from of floor) {
      const spot = recoverySpot(world, arena, from, []);
      expect(heightAt(spot)).toBeGreaterThanOrEqual(spawn.y - a.unstickMaxDrop);
      expect(away(arena, spot)).toBeLessThan(arena.radius);
      expect(away(arena, spot)).toBeLessThanOrEqual(away(arena, from));
    }
  });

  it('leaves no crate down in the valley, where a bot that went for it would be stuck', () => {
    // Every throw of the dice lands on the valley side of the arena, most of them in the valley.
    let throws = 0;
    const towardsValley = () =>
      throws++ % 2 === 0 ? 0.6 + (throws % 40) / 100 : (throws % 9) / 60;
    let found = 0;
    for (let i = 0; i < 60; i++) {
      const spot = crateSpot(world, arena, [], towardsValley);
      if (!spot) continue;
      found++;
      expect(heightAt(spot)).toBeGreaterThanOrEqual(spawn.y - a.unstickMaxDrop);
    }
    expect(found).toBeGreaterThan(15);
  });

  it('never puts it outside the arena, from anywhere near the edge', () => {
    for (let degrees = 0; degrees < 360; degrees += 10) {
      for (const inside of [14, 4, -20]) {
        const angle = (degrees * Math.PI) / 180;
        const distance = arena.radius - inside;
        const from = {
          x: arena.x + Math.sin(angle) * distance,
          z: arena.z + Math.cos(angle) * distance,
        };
        expect(away(arena, recoverySpot(world, arena, from, []))).toBeLessThan(arena.radius - 3);
      }
    }
  });
});

describe('putting a tank back on flat ground', () => {
  const world = new World(4, 2, 4);
  for (let z = 0; z < world.sizeZ; z++) {
    for (let x = 0; x < world.sizeX; x++) world.fillColumn(x, z, 0, GROUND, Block.Grass);
  }
  const arena: Arena = { x: 64, y: GROUND, z: 64, radius: 50 };

  it('finds a place close by, even from the very middle', () => {
    const spot = recoverySpot(world, arena, arena, []);
    expect(away(arena, spot)).toBeLessThan(config.tank.respawnMinDistance + 3);
  });

  it('keeps clear of the other tanks', () => {
    const from = { x: 64, z: 64 };
    const first = recoverySpot(world, arena, from, []);
    const second = recoverySpot(world, arena, from, [first]);
    expect(away(first, second)).toBeGreaterThan(config.arcade.tankSpacing);
  });

  it('leaves no crate hidden in a hedge', () => {
    // Hedges three high over half the land, in stripes.
    const hedged = new World(4, 2, 4);
    for (let z = 0; z < hedged.sizeZ; z++) {
      for (let x = 0; x < hedged.sizeX; x++) {
        hedged.fillColumn(x, z, 0, GROUND, Block.Grass);
        if (x % 12 < 6) hedged.fillColumn(x, z, GROUND, GROUND + 3, Block.Leaves);
      }
    }
    let seed = 1;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let found = 0;
    for (let i = 0; i < 100; i++) {
      const spot = crateSpot(hedged, arena, [], random);
      if (!spot) continue;
      found++;
      expect(hedged.getBlock(Math.floor(spot.x), GROUND, Math.floor(spot.z))).toBe(Block.Air);
    }
    expect(found).toBeGreaterThan(50);
  });

  it('uses a place on the spawn ring when there is nothing near by', () => {
    // Far outside, beyond the reach of the search.
    const wide = { ...arena, x: 30, z: 30, radius: 24 };
    const spot = recoverySpot(world, wide, { x: 120, z: 120 }, []);
    expect(away(wide, spot)).toBeLessThan(wide.radius);
  });
});
