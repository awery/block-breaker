import { Block, BLOCK_COUNT } from './blocks';

/**
 * The surface of each kind of block: brick courses, the grain of planks, the ribs of
 * sheet metal, the mottling of grass. A block's own colour stays what the block table
 * says; a pattern only makes it a little lighter or darker from texel to texel, and
 * its average is exactly 1, so from far off a wall is the colour it always was.
 *
 * The patterns are drawn here, by rule, when the game starts: there are no image files.
 */

/** Texels along one block. */
export const DETAIL_TEXELS = 16;
/** Blocks along a pattern before it repeats, so that open ground does not show a grid. */
export const DETAIL_BLOCKS = 4;
/** Texels along a pattern. */
export const DETAIL_SIZE = DETAIL_TEXELS * DETAIL_BLOCKS;

const SIZE = DETAIL_SIZE;
/** The byte that leaves a colour as it is. The drawing multiplies by texel / NEUTRAL. */
export const DETAIL_NEUTRAL = 128;

/** How much lighter (above 1) or darker a texel is, for red, green and blue. */
type Shade = [red: number, green: number, blue: number];
/** A pattern: the shade at a texel, counted from the left and from the bottom. */
type Pattern = (x: number, y: number, shade: Shade) => void;

function wrap(value: number, period: number): number {
  return ((value % period) + period) % period;
}

/** A repeatable value from -1 to 1 for a pair of whole numbers. */
function hash(i: number, j: number, seed: number): number {
  let h = Math.imul(i, 0x165667b1) ^ Math.imul(j, 0x27d4eb2f) ^ Math.imul(seed, 0x4bf0a8cd);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 2147483648 - 1;
}

/**
 * A value from -1 to 1 that is the same over a patch `width` by `height` texels, and
 * repeats where the pattern does. Both have to divide the size of the pattern.
 */
function patch(x: number, y: number, seed: number, width = 1, height = width): number {
  return hash(
    wrap(Math.floor(x / width), SIZE / width),
    wrap(Math.floor(y / height), SIZE / height),
    seed,
  );
}

/** As `patch`, but changing smoothly from one patch to the next: clouds, not squares. */
function cloud(x: number, y: number, seed: number, size: number): number {
  const fx = x / size;
  const fy = y / size;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const period = SIZE / size;
  const at = (i: number, j: number): number => hash(wrap(i, period), wrap(j, period), seed);
  const low = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
  const high = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
  return low + (high - low) * sy;
}

function grey(shade: Shade, value: number): void {
  shade[0] = shade[1] = shade[2] = value;
}

/**
 * Stones laid in courses, each course shifted half a stone from the one below: bricks,
 * dressed stone, roof slates. Gives the stone a texel is in, or null in a joint.
 */
function course(
  x: number,
  y: number,
  length: number,
  height: number,
): { column: number; row: number; along: number; up: number } | null {
  const row = Math.floor(y / height);
  const shifted = x + (row % 2 === 0 ? 0 : length / 2);
  const along = wrap(shifted, length);
  const up = wrap(y, height);
  if (along === 0 || up === 0) return null;
  return { column: wrap(Math.floor(shifted / length), SIZE / length), row, along, up };
}

const flat: Pattern = (_x, _y, shade) => grey(shade, 1);

const grass: Pattern = (x, y, shade) => {
  const tuft = 0.09 * cloud(x, y, 1, 8) + 0.07 * cloud(x, y, 2, 4) + 0.08 * patch(x, y, 3);
  grey(shade, 1 + tuft);
  // Patches that have dried a little: yellower.
  shade[0] += 0.1 * Math.max(0, cloud(x, y, 4, 16));
  // A blade in shadow here and there, and one that catches the light.
  const blade = patch(x, y, 5);
  if (blade > 0.8) grey(shade, shade[1] - 0.16);
  else if (blade < -0.88) shade[1] += 0.14;
};

const grassSide: Pattern = (x, y, shade) => {
  grass(x, y, shade);
  // Blades hang down the side.
  const blade = 0.05 * patch(x, y, 6, 1, 4);
  shade[0] += blade;
  shade[1] += blade;
  shade[2] += blade;
};

const dirt: Pattern = (x, y, shade) => {
  let value = 1 + 0.08 * cloud(x, y, 11, 8) + 0.06 * patch(x, y, 12);
  if (patch(x, y, 13, 2) > 0.8) value += 0.13; // a pebble
  if (patch(x, y, 14) < -0.88) value -= 0.16; // a hole
  grey(shade, value);
};

const stone: Pattern = (x, y, shade) => {
  let value = 1 + 0.07 * cloud(x, y, 21, 16) + 0.05 * cloud(x, y, 22, 4) + 0.03 * patch(x, y, 23);
  // Veins: where a slow cloud passes through nothing.
  if (Math.abs(cloud(x, y, 24, 16)) < 0.045) value -= 0.13;
  grey(shade, value);
};

const sand: Pattern = (x, y, shade) => {
  const ripple = Math.sin(((y + 3 * cloud(x, y, 31, 16)) * Math.PI * 2) / 8);
  grey(shade, 1 + 0.04 * patch(x, y, 32) + 0.03 * cloud(x, y, 33, 8) + 0.02 * ripple);
};

const brick: Pattern = (x, y, shade) => {
  const at = course(x, y, 8, 4);
  if (!at) {
    // Mortar: lighter and greyer than the brick.
    shade[0] = 1.12;
    shade[1] = 1.5;
    shade[2] = 1.7;
    return;
  }
  // No two bricks came out of the kiln alike; each catches the light on its upper edge.
  const fired = 0.09 * hash(at.column, at.row, 41);
  const edge = at.up === 3 ? 0.04 : at.up === 1 ? -0.05 : 0;
  grey(shade, 1 + fired + edge + 0.03 * patch(x, y, 42));
};

const concrete: Pattern = (x, y, shade) => {
  let value = 1 + 0.03 * cloud(x, y, 51, 16) + 0.025 * cloud(x, y, 52, 4) + 0.015 * patch(x, y, 53);
  if (patch(x, y, 54) > 0.96) value -= 0.13; // a pore
  // Where one pour ended and the next began.
  if (y % 32 === 0) value -= 0.05;
  grey(shade, value);
};

/** Boards, or bark: the grain runs up and down. */
const woodSide: Pattern = (x, y, shade) => {
  if (x % 8 === 0) {
    grey(shade, 0.74);
    return;
  }
  const board = 0.06 * patch(x, 0, 61, 8, SIZE);
  const grain = 0.06 * patch(x, 0, 62, 1, SIZE) + 0.05 * patch(x, y, 63, 1, 8);
  grey(shade, 1 + board + grain);
  // A knot.
  if (patch(x, y, 64, 2, 2) > 0.97) grey(shade, 0.78);
};

/** Floor boards, seen from above: the grain runs along them. */
const woodTop: Pattern = (x, y, shade) => woodSide(y, x, shade);

const leaves: Pattern = (x, y, shade) => {
  const clump = cloud(x, y, 71, 4) + 0.5 * patch(x, y, 72);
  // Gaps between the leaves, and leaves that catch the sun.
  if (clump < -0.5) grey(shade, 0.7);
  else if (clump > 0.55) {
    shade[0] = 1.22;
    shade[1] = 1.16;
    shade[2] = 1.05;
  } else grey(shade, 1 + 0.07 * clump);
};

const glass: Pattern = (x, y, shade) => {
  // A streak of reflected sky across each pane.
  const across = wrap(x + y, 32);
  grey(shade, across >= 9 && across <= 12 ? 1.1 : across === 15 ? 1.05 : 1);
};

const metal: Pattern = (x, y, shade) => {
  let value = 1 + 0.03 * patch(0, y, 81, SIZE, 1) + 0.02 * patch(x, y, 82);
  const u = x % 16;
  const v = y % 16;
  // Plates a block across, riveted at the corners.
  if (u === 0 || v === 0) value = 0.8;
  else if ((u === 2 || u === 14) && (v === 2 || v === 14)) value = 1.16;
  grey(shade, value);
};

const bedrock: Pattern = (x, y, shade) => {
  grey(shade, 1 + 0.14 * cloud(x, y, 91, 8) + 0.09 * patch(x, y, 92));
};

const asphalt: Pattern = (x, y, shade) => {
  let value = 1 + 0.05 * patch(x, y, 101) + 0.03 * cloud(x, y, 102, 16);
  if (patch(x, y, 103) > 0.88) value += 0.2; // a chip of stone in the tar
  grey(shade, value);
};

const marking: Pattern = (x, y, shade) => {
  // Paint, worn through in places.
  const worn = cloud(x, y, 111, 8) + 0.4 * patch(x, y, 112);
  grey(shade, worn > 0.6 ? 0.84 : 1 + 0.03 * patch(x, y, 113));
};

/** Corrugated sheet: ridges four texels apart, lit on one side and shaded on the other. */
function ribs(x: number, y: number, seed: number, depth: number): number {
  const ridge = [-1, 0.15, 0.7, 0.15][x % 4];
  return 1 + depth * ridge + 0.035 * cloud(x, y, seed, 16) + 0.015 * patch(x, y, seed + 1);
}

const sheet: Pattern = (x, y, shade) => grey(shade, ribs(x, y, 121, 0.1));

const container: Pattern = (x, y, shade) => {
  grey(shade, ribs(x, y, 131, 0.12));
  // Scuffed here and there.
  if (cloud(x, y, 133, 8) > 0.7) grey(shade, shade[0] - 0.08);
};

const hull: Pattern = (x, y, shade) => {
  const strake = Math.floor(y / 16);
  let value = 1 + 0.03 * patch(x, y, 141) + 0.05 * patch(0, y, 142, SIZE, 16);
  // Plates two blocks long, the joints of one strake between those of the next.
  if (y % 16 === 0 || wrap(x + (strake % 2) * 16, 32) === 0) value = 0.78;
  grey(shade, value);
  // Rust.
  if (cloud(x, y, 143, 8) > 0.55) {
    shade[0] += 0.3;
    shade[1] += 0.06;
  }
};

const gravel: Pattern = (x, y, shade) => {
  let value = 1 + 0.1 * patch(x, y, 151, 2) + 0.05 * patch(x, y, 152);
  if (patch(x, y, 153) < -0.84) value -= 0.16; // the gap between two stones
  grey(shade, value + 0.03 * cloud(x, y, 154, 16));
};

const cobble: Pattern = (x, y, shade) => {
  const at = course(x, y, 8, 8);
  // Joints, and the corners of each stone rounded off.
  const corner = at && (at.along === 1 || at.along === 7) && (at.up === 1 || at.up === 7);
  if (!at || corner) {
    grey(shade, 0.68);
    return;
  }
  // Each stone a different grey, domed, and lit from above.
  const worn = 0.11 * hash(at.column, at.row, 161);
  const dome = at.along >= 3 && at.along <= 5 && at.up >= 3 && at.up <= 5 ? 0.04 : 0;
  const lit = at.up >= 6 ? 0.04 : at.up <= 2 ? -0.04 : 0;
  grey(shade, 1 + worn + dome + lit + 0.03 * patch(x, y, 162));
};

const masonry: Pattern = (x, y, shade) => {
  const at = course(x, y, 16, 8);
  if (!at) {
    grey(shade, 0.76);
    return;
  }
  const quarried = 0.08 * hash(at.column, at.row, 171);
  const lit = at.up === 7 ? 0.04 : at.up === 1 ? -0.04 : 0;
  grey(shade, 1 + quarried + lit + 0.04 * cloud(x, y, 172, 4) + 0.02 * patch(x, y, 173));
};

const plaster: Pattern = (x, y, shade) => {
  let value =
    1 + 0.03 * cloud(x, y, 181, 16) + 0.02 * cloud(x, y, 182, 4) + 0.012 * patch(x, y, 183);
  // A hairline crack.
  if (Math.abs(cloud(x, y, 184, 32)) < 0.012) value -= 0.07;
  grey(shade, value);
};

/** Roof tiles: each row laps over the one below and throws a shadow on it. */
const tile: Pattern = (x, y, shade) => {
  const row = Math.floor(y / 8);
  const up = y % 8;
  const along = wrap(x + (row % 2) * 4, 8);
  if (up === 7) {
    grey(shade, 0.7);
    return;
  }
  const fired = 0.07 * hash(wrap(Math.floor((x + (row % 2) * 4) / 8), SIZE / 8), row, 191);
  // Brightest at its lower edge, which sticks out furthest.
  const lip = 0.08 - 0.022 * up;
  grey(shade, along === 0 ? 0.82 : 1 + fired + lip + 0.02 * patch(x, y, 192));
};

const slate: Pattern = (x, y, shade) => {
  const at = course(x, y, 8, 8);
  if (!at) {
    grey(shade, 0.72);
    return;
  }
  // Slates differ more than tiles do, and a few have a bluer cast.
  const split = hash(at.column, at.row, 201);
  grey(shade, 1 + 0.1 * split + (at.up === 1 ? 0.05 : 0) + 0.02 * patch(x, y, 202));
  if (split > 0.5) shade[2] += 0.08;
};

/** Straw: strands lying side by side, light and dark, with gaps between them. */
const hay: Pattern = (x, y, shade) => {
  const strand = 0.11 * patch(x, y + 16 * (x % 3), 211, 1, 16) + 0.05 * patch(x, y, 212, 1, 2);
  grey(shade, patch(x, y, 213, 1, 4) < -0.82 ? 0.72 : 1 + strand);
};

/**
 * Every pattern, in the order they are stored. The first is plain: it is what a mesh
 * gets that does not say otherwise.
 */
const PATTERNS: readonly Pattern[] = [
  flat,
  grass,
  grassSide,
  dirt,
  stone,
  sand,
  brick,
  concrete,
  woodSide,
  woodTop,
  leaves,
  glass,
  metal,
  bedrock,
  asphalt,
  marking,
  sheet,
  container,
  hull,
  gravel,
  cobble,
  masonry,
  plaster,
  tile,
  slate,
  hay,
];

/** How many patterns there are. */
export const DETAIL_LAYERS = PATTERNS.length;

/** The pattern on the sides of each kind of block, and on its top and bottom if that differs. */
const SURFACES: Record<number, Pattern | readonly [side: Pattern, top: Pattern]> = {
  [Block.Grass]: [grassSide, grass],
  [Block.Dirt]: dirt,
  [Block.Stone]: stone,
  [Block.Sand]: sand,
  [Block.Brick]: brick,
  [Block.Concrete]: concrete,
  [Block.Wood]: [woodSide, woodTop],
  [Block.Leaves]: leaves,
  [Block.Glass]: glass,
  [Block.Metal]: metal,
  [Block.Bedrock]: bedrock,
  [Block.Asphalt]: asphalt,
  [Block.Marking]: marking,
  [Block.Sheet]: sheet,
  [Block.ContainerRed]: container,
  [Block.ContainerBlue]: container,
  [Block.ContainerTeal]: container,
  [Block.ContainerWhite]: container,
  [Block.Hull]: hull,
  [Block.Gravel]: gravel,
  [Block.Cobble]: cobble,
  [Block.Masonry]: masonry,
  [Block.Plaster]: plaster,
  [Block.Tile]: tile,
  [Block.Slate]: slate,
  [Block.Hay]: hay,
};

/**
 * Which pattern each block wears: two for every block ID, the one on its sides and then
 * the one on its top and bottom. A block that has none is plain.
 */
export function detailLayers(): Uint8Array {
  const layers = new Uint8Array(BLOCK_COUNT * 2);
  for (let id = 0; id < BLOCK_COUNT; id++) {
    const surface = SURFACES[id] ?? flat;
    const [side, top] = typeof surface === 'function' ? [surface, surface] : surface;
    layers[id * 2] = PATTERNS.indexOf(side);
    layers[id * 2 + 1] = PATTERNS.indexOf(top);
  }
  return layers;
}

/**
 * Draw every pattern: `DETAIL_LAYERS` squares of `DETAIL_SIZE` texels, one after the
 * other, four bytes a texel (red, green, blue and a spare), rows from the bottom up.
 * A byte of `DETAIL_NEUTRAL` leaves the colour under it as it is.
 *
 * `strength` is how strongly the patterns show: 0 is none at all, 1 as they were drawn.
 */
export function drawDetail(strength: number): Uint8Array {
  const texels = SIZE * SIZE;
  const data = new Uint8Array(DETAIL_LAYERS * texels * 4);
  const shades = new Float32Array(texels * 3);
  const shade: Shade = [1, 1, 1];
  PATTERNS.forEach((pattern, layer) => {
    const sum = [0, 0, 0];
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        pattern(x, y, shade);
        for (let channel = 0; channel < 3; channel++) {
          shades[(x + y * SIZE) * 3 + channel] = shade[channel];
          sum[channel] += shade[channel];
        }
      }
    }
    // Brought to an average of 1, so the pattern does not change the colour of the block.
    const start = layer * texels * 4;
    for (let texel = 0; texel < texels; texel++) {
      for (let channel = 0; channel < 3; channel++) {
        const value = shades[texel * 3 + channel] / (sum[channel] / texels);
        const shown = 1 + (value - 1) * strength;
        data[start + texel * 4 + channel] = Math.max(
          0,
          Math.min(255, Math.round(shown * DETAIL_NEUTRAL)),
        );
      }
      data[start + texel * 4 + 3] = 255;
    }
  });
  return data;
}
