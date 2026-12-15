import { describe, expect, it } from 'vitest';
import { config } from '../src/config';
import { describeFall, milestoneAfter, Score } from '../src/score';

const first = config.score.firstMilestone;

describe('milestones', () => {
  it('come at 1, 2.5 and 5 times each power of ten', () => {
    const seen: number[] = [];
    let count = 0;
    for (let i = 0; i < 7; i++) {
      count = milestoneAfter(count);
      seen.push(count);
    }
    expect(seen).toEqual([1, 2.5, 5, 10, 25, 50, 100].map((factor) => factor * first));
    expect(milestoneAfter(first - 1)).toBe(first);
    expect(milestoneAfter(first)).toBe(first * 2.5);
  });
});

describe('score', () => {
  it('counts blocks and announces round numbers once', () => {
    const score = new Score();
    expect(score.add(first - 1)).toEqual([]);
    expect(score.add(1)).toEqual([`${first} blocks destroyed`]);
    expect(score.add(1)).toEqual([]);
    expect(score.destroyed).toBe(first + 1);
    expect(score.add(0)).toEqual([]);
  });

  it('announces only the highest of several milestones passed at once', () => {
    const score = new Score();
    expect(score.add(first * 12)).toEqual([
      `${(first * 10).toLocaleString('en')} blocks destroyed`,
    ]);
    expect(score.add(first * 13)).toEqual([
      `${(first * 25).toLocaleString('en')} blocks destroyed`,
    ]);
  });

  it('keeps the best count across worlds and says once when it is beaten', () => {
    const score = new Score(30);
    expect(score.best).toBe(30);
    expect(score.add(20)).toEqual([]);
    expect(score.best).toBe(30);
    expect(score.add(11)).toEqual(['New best!']);
    expect(score.best).toBe(31);
    expect(score.add(5)).toEqual([]);
    expect(score.best).toBe(36);

    score.reset();
    expect(score.destroyed).toBe(0);
    expect(score.best).toBe(36);
    expect(score.add(37)).toEqual(['New best!']);
  });

  it('does not call every block of a first visit a new best', () => {
    const score = new Score();
    expect(score.add(5)).toEqual([]);
    expect(score.best).toBe(5);
  });

  it('starts from nothing when the saved best is nonsense', () => {
    expect(new Score(Number.NaN).best).toBe(0);
    expect(new Score(-4).best).toBe(0);
  });
});

describe('falls', () => {
  const { towerHeight, spanWidth, minFall, toastRepeat } = config.score;
  const tower = { count: minFall * 4, sizeX: 7, sizeY: towerHeight + 6, sizeZ: 7 };
  const deck = { count: minFall * 3, sizeX: spanWidth + 8, sizeY: 3, sizeZ: 7 };

  it('are named by their shape', () => {
    expect(describeFall(tower)).toBe('Tower toppled!');
    expect(describeFall(deck)).toBe('Brought it down!');
    expect(describeFall({ count: minFall, sizeX: 6, sizeY: 5, sizeZ: 6 })).toBe('Collapse!');
    // A tree, or a few loose blocks.
    expect(describeFall({ count: minFall - 1, sizeX: 5, sizeY: towerHeight, sizeZ: 5 })).toBeNull();
  });

  it('are not announced again straight away', () => {
    const score = new Score();
    expect(score.fall(tower)).toBe('Tower toppled!');
    expect(score.fall(tower)).toBeNull();
    // Another kind is still news.
    expect(score.fall(deck)).toBe('Brought it down!');
    score.update(toastRepeat + 0.1);
    expect(score.fall(tower)).toBe('Tower toppled!');
  });
});
