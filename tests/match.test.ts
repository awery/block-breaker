import { describe, expect, it } from 'vitest';
import { Match } from '../src/arcade/match';
import { config } from '../src/config';

const a = config.arcade;
const contenders = [
  { name: 'You', bot: false },
  { name: 'Rex', bot: true },
  { name: 'Bolt', bot: true },
];

/** A match with the countdown already over. */
function running(seconds = 120): Match {
  const match = new Match(contenders, seconds);
  match.update(a.countdownSeconds);
  expect(match.phase).toBe('running');
  return match;
}

describe('match', () => {
  it('waits out the countdown, during which nothing can be hurt', () => {
    const match = new Match(contenders, 60);
    expect(match.phase).toBe('countdown');
    expect(match.damage(1, 1000, 0)).toBeNull();
    expect(match.players[1].health).toBe(a.health);
    expect(match.update(a.countdownSeconds / 2).started).toBe(false);
    expect(match.update(a.countdownSeconds / 2).started).toBe(true);
    expect(match.phase).toBe('running');
    // The clock only starts with the fight.
    expect(match.timeLeft).toBe(60);
  });

  it('credits a kill to the attacker and brings the victim back shielded', () => {
    const match = running();
    expect(match.damage(1, a.health - 1, 0)).toBeNull();
    expect(match.players[1].health).toBe(1);
    expect(match.damage(1, 5, 0)).toEqual({ victim: 1, killer: 0 });
    expect(match.players[0].kills).toBe(1);
    expect(match.players[1]).toMatchObject({ alive: false, deaths: 1, health: 0 });
    // Nothing more can happen to a wreck.
    expect(match.damage(1, 50, 2)).toBeNull();
    expect(match.players[2].kills).toBe(0);

    expect(match.update(a.respawnSeconds / 2).revived).toEqual([]);
    expect(match.update(a.respawnSeconds / 2).revived).toEqual([1]);
    expect(match.players[1]).toMatchObject({ alive: true, health: a.health });
    expect(match.vulnerable(1)).toBe(false);
    expect(match.damage(1, 50, 0)).toBeNull();
    match.update(a.shieldSeconds);
    expect(match.vulnerable(1)).toBe(true);
    expect(match.damage(1, 50, 0)).toBeNull();
    expect(match.players[1].health).toBe(a.health - 50);
  });

  it('gives nothing for destroying yourself', () => {
    const match = running();
    expect(match.damage(0, a.health, 0)).toEqual({ victim: 0, killer: 0 });
    expect(match.players[0]).toMatchObject({ kills: 0, deaths: 1 });
  });

  it('gives a hurt tank health back, but never more than full', () => {
    const match = running();
    expect(match.heal(1, 40)).toBe(0);
    match.damage(1, 70, 0);
    expect(match.heal(1, 40)).toBe(40);
    expect(match.players[1].health).toBe(a.health - 30);
    // Only what it is short of.
    expect(match.heal(1, 40)).toBe(30);
    expect(match.players[1].health).toBe(a.health);
  });

  it('gives no health to a destroyed tank, nor before or after the fight', () => {
    const waiting = new Match(contenders, 60);
    waiting.players[1].health = 50;
    expect(waiting.heal(1, 40)).toBe(0);

    const match = running(1);
    match.damage(1, 1000, 0);
    expect(match.heal(1, 40)).toBe(0);
    expect(match.players[1].health).toBe(0);
    match.damage(2, 50, 0);
    match.update(2);
    expect(match.phase).toBe('over');
    expect(match.heal(2, 40)).toBe(0);
  });

  it('hurts a tank that stays outside the arena, after a grace period', () => {
    const match = running();
    match.setOutside(2, true);
    match.update(a.outsideGrace);
    expect(match.players[2].health).toBe(a.health);
    expect(match.outsideCountdown(2)).toBe(0);
    expect(match.outsideCountdown(0)).toBeNull();
    match.update(1);
    expect(match.players[2].health).toBeCloseTo(a.health - a.outsideDamage);
    // Coming back in resets the grace.
    match.setOutside(2, false);
    match.update(0.1);
    match.setOutside(2, true);
    expect(match.outsideCountdown(2)).toBe(a.outsideGrace);
    const events = match.update(a.outsideGrace + a.health / a.outsideDamage);
    expect(events.kills).toEqual([{ victim: 2, killer: null }]);
    expect(match.players[2].alive).toBe(false);
  });

  it('ranks by kills, then by blocks destroyed', () => {
    const match = running();
    match.addBlocks(0, 10);
    match.addBlocks(2, 300);
    expect(match.ranking().map((player) => player.name)).toEqual(['Bolt', 'You', 'Rex']);
    match.damage(2, a.health, 1);
    expect(match.ranking().map((player) => player.name)).toEqual(['Rex', 'Bolt', 'You']);
    expect(match.leader()?.name).toBe('Rex');
  });

  it('calls it a draw when the leaders are level on kills and blocks', () => {
    const match = running();
    expect(match.leader()).toBeNull();
    match.addBlocks(1, 5);
    expect(match.leader()?.name).toBe('Rex');
  });

  it('ends when time runs out, once, and then stands still', () => {
    const match = running(10);
    expect(match.update(9).finished).toBe(false);
    expect(match.update(2).finished).toBe(true);
    expect(match.phase).toBe('over');
    expect(match.timeLeft).toBe(0);
    expect(match.update(5).finished).toBe(false);
    expect(match.damage(1, a.health, 0)).toBeNull();
    match.addBlocks(0, 50);
    expect(match.players[0].blocks).toBe(0);
  });
});
