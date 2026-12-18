import { describe, expect, it } from 'vitest';
import { Block, BLOCK_COUNT, blocks } from '../src/world/blocks';
import {
  DETAIL_LAYERS,
  DETAIL_NEUTRAL,
  DETAIL_SIZE,
  detailLayers,
  drawDetail,
} from '../src/world/detail';
import { configRanges } from '../src/config';

const TEXELS = DETAIL_SIZE * DETAIL_SIZE;

/** The red, green or blue of every texel of one pattern. */
function channel(data: Uint8Array, layer: number, which: number): number[] {
  const values: number[] = [];
  for (let texel = 0; texel < TEXELS; texel++)
    values.push(data[(layer * TEXELS + texel) * 4 + which]);
  return values;
}

const mean = (values: number[]): number =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

/** How far the texels of a pattern stray from plain, on average. */
function contrast(data: Uint8Array, layer: number): number {
  const green = channel(data, layer, 1);
  return mean(green.map((value) => Math.abs(value - DETAIL_NEUTRAL)));
}

describe('the surface of the blocks', () => {
  const layers = detailLayers();
  const drawn = drawDetail(1);

  it('gives every block a pattern of its own kind, and air none', () => {
    expect(layers).toHaveLength(BLOCK_COUNT * 2);
    expect(layers[Block.Air * 2]).toBe(0);
    for (let id = 1; id < BLOCK_COUNT; id++) {
      for (const face of [0, 1]) {
        expect(layers[id * 2 + face], blocks[id].name).toBeGreaterThan(0);
        expect(layers[id * 2 + face], blocks[id].name).toBeLessThan(DETAIL_LAYERS);
      }
    }
    // Boards are seen from the side on a wall and from above on a floor.
    expect(layers[Block.Wood * 2]).not.toBe(layers[Block.Wood * 2 + 1]);
    expect(layers[Block.Grass * 2]).not.toBe(layers[Block.Grass * 2 + 1]);
    // The four colours of container are one make of box.
    expect(layers[Block.ContainerBlue * 2]).toBe(layers[Block.ContainerRed * 2]);
    expect(layers[Block.Brick * 2]).not.toBe(layers[Block.Masonry * 2]);
  });

  it('draws a square of texels for each pattern, the first of them plain', () => {
    expect(drawn).toHaveLength(DETAIL_LAYERS * TEXELS * 4);
    for (const which of [0, 1, 2]) {
      expect(new Set(channel(drawn, 0, which))).toEqual(new Set([DETAIL_NEUTRAL]));
    }
  });

  it('leaves the colour of a block what it was, taken over the whole pattern', () => {
    for (let layer = 0; layer < DETAIL_LAYERS; layer++) {
      for (const which of [0, 1, 2]) {
        expect(mean(channel(drawn, layer, which)), `pattern ${layer}`).toBeCloseTo(
          DETAIL_NEUTRAL,
          0,
        );
      }
    }
  });

  it('shows on every pattern but the plain one, and never so much that a texel is lost', () => {
    const [, strongest] = configRanges['render.detail']!;
    const strong = drawDetail(strongest);
    for (let layer = 1; layer < DETAIL_LAYERS; layer++) {
      expect(contrast(drawn, layer), `pattern ${layer}`).toBeGreaterThan(1);
      for (const which of [0, 1, 2]) {
        const values = channel(strong, layer, which);
        expect(Math.min(...values), `pattern ${layer}`).toBeGreaterThan(0);
        expect(Math.max(...values), `pattern ${layer}`).toBeLessThan(255);
      }
    }
  });

  it('is weaker when it is asked to be, and gone at nothing', () => {
    const half = drawDetail(0.5);
    const none = drawDetail(0);
    for (let layer = 1; layer < DETAIL_LAYERS; layer++) {
      expect(contrast(half, layer)).toBeLessThan(contrast(drawn, layer));
      expect(contrast(half, layer)).toBeGreaterThan(0);
      expect(contrast(none, layer)).toBe(0);
    }
  });

  it('lays bricks in courses, each shifted half a brick from the one below', () => {
    const brick = layers[Block.Brick * 2];
    const green = channel(drawn, brick, 1);
    const at = (x: number, y: number): number => green[x + y * DETAIL_SIZE];
    // Mortar is the lightest thing in the wall. A bed of it every four texels up...
    const mortar = Math.max(...green);
    for (let x = 0; x < DETAIL_SIZE; x++) {
      expect(at(x, 0)).toBe(mortar);
      expect(at(x, 4)).toBe(mortar);
    }
    // ...and a joint every eight along, half a brick over in the next course.
    for (const [course, shift] of [
      [1, 0],
      [5, 4],
      [9, 0],
    ]) {
      for (let x = 0; x < DETAIL_SIZE; x++) {
        expect(at(x, course) === mortar, `${x},${course}`).toBe((x + shift) % 8 === 0);
      }
    }
  });

  it('runs on from one edge of a pattern to the other, where it repeats', () => {
    // Corrugated sheet has a ridge every four texels: one too many or too few would show as a seam.
    const sheet = channel(drawn, layers[Block.Sheet * 2], 1);
    const ridge = (x: number): number => {
      let sum = 0;
      for (let y = 0; y < DETAIL_SIZE; y++) sum += sheet[x + y * DETAIL_SIZE];
      return sum / DETAIL_SIZE;
    };
    expect(DETAIL_SIZE % 4).toBe(0);
    for (let x = 0; x < 4; x++) expect(ridge(x)).toBeCloseTo(ridge(DETAIL_SIZE - 4 + x), 0);
    expect(ridge(0)).toBeLessThan(ridge(2) - 5);
  });
});
