import { Block } from './blocks';

interface BlockSource {
  getBlock(x: number, y: number, z: number): number;
}

export interface BlockPosition {
  x: number;
  y: number;
  z: number;
}

/** A box of block positions. All six bounds are inclusive. */
export interface Region {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

/**
 * A group of blocks cut out of the world, on a small grid of its own that fits
 * it exactly.
 */
export interface Cluster {
  /** Where the grid's corner was in the world when the blocks were cut out. */
  originX: number;
  originY: number;
  originZ: number;
  sizeX: number;
  sizeY: number;
  sizeZ: number;
  /** Block ids, x first, then z, then y: index = x + sizeX * (z + sizeZ * y). */
  data: Uint8Array;
  /** Number of blocks that are not air. */
  count: number;
}

/** A box of whole blocks inside a cluster's grid: its corner and its size. */
export interface ClusterBox {
  x: number;
  y: number;
  z: number;
  sizeX: number;
  sizeY: number;
  sizeZ: number;
}

/**
 * The directions in which blocks count as joined: the six faces and the twelve
 * edges. Edges matter because stepped shapes such as roofs are built of rings
 * that only meet edge to edge. Straight down is last: the search takes the last
 * one first.
 */
const STEP_X: number[] = [];
const STEP_Y: number[] = [];
const STEP_Z: number[] = [];
for (const dy of [1, 0, -1]) {
  for (const dz of [-1, 0, 1]) {
    for (const dx of [-1, 0, 1]) {
      const steps = Math.abs(dx) + Math.abs(dy) + Math.abs(dz);
      if (steps === 0 || steps === 3 || (dy === -1 && steps === 1)) continue;
      STEP_X.push(dx);
      STEP_Y.push(dy);
      STEP_Z.push(dz);
    }
  }
}
STEP_X.push(0);
STEP_Y.push(-1);
STEP_Z.push(0);
const STEPS = STEP_X.length;
/** The same steps as offsets into the search's working space; set for each region. */
const stepOffset = new Int32Array(STEPS);

const UNSEEN = 0;
const GROUNDED = 1;
const SEARCHING = 2;
const FLOATING = 3;
const AIR = 4;

// Working space for the search, kept between calls and grown when a region needs more.
let state = new Uint8Array(0);
let pending = new Int32Array(0);
let found = new Int32Array(0);

/**
 * The region of `size` blocks a side around a point, cut down to the world. A
 * region as tall as the world covers its full height wherever it is centred.
 */
export function regionAround(
  world: { sizeX: number; sizeY: number; sizeZ: number },
  x: number,
  y: number,
  z: number,
  size: number,
): Region {
  const half = Math.floor(size / 2);
  const span = (centre: number, limit: number): [number, number] => {
    if (size >= limit) return [0, limit - 1];
    const min = Math.min(Math.max(Math.floor(centre) - half, 0), limit - size);
    return [min, min + size - 1];
  };
  const [minX, maxX] = span(x, world.sizeX);
  const [minY, maxY] = span(y, world.sizeY);
  const [minZ, maxZ] = span(z, world.sizeZ);
  return { minX, minY, minZ, maxX, maxY, maxZ };
}

/**
 * Find what has been left hanging in the air. `removed` are the blocks that have
 * just gone; the search starts from the blocks that touched them and follows
 * blocks joined by a face or an edge. A group that reaches bedrock, or carries on past
 * the edge of `region`, is held up. Any other group is returned as a cluster.
 *
 * The world is only read, not changed: the caller removes the clusters' blocks.
 */
export function findFloating(
  world: BlockSource,
  removed: readonly BlockPosition[],
  region: Region,
): Cluster[] {
  const sizeX = region.maxX - region.minX + 1;
  const sizeY = region.maxY - region.minY + 1;
  const sizeZ = region.maxZ - region.minZ + 1;
  const volume = sizeX * sizeY * sizeZ;
  if (state.length < volume) {
    state = new Uint8Array(volume);
    pending = new Int32Array(volume);
    found = new Int32Array(volume);
  } else {
    state.fill(UNSEEN, 0, volume);
  }
  const layer = sizeX * sizeZ;
  for (let n = 0; n < STEPS; n++) stepOffset[n] = STEP_X[n] + sizeX * STEP_Z[n] + layer * STEP_Y[n];
  const clusters: Cluster[] = [];

  for (const gone of removed) {
    for (let side = 0; side < STEPS; side++) {
      const startX = gone.x + STEP_X[side] - region.minX;
      const startY = gone.y + STEP_Y[side] - region.minY;
      const startZ = gone.z + STEP_Z[side] - region.minZ;
      if (startX < 0 || startX >= sizeX || startY < 0 || startY >= sizeY) continue;
      if (startZ < 0 || startZ >= sizeZ) continue;
      const start = startX + sizeX * (startZ + sizeZ * startY);
      if (state[start] !== UNSEEN) continue;
      const block = world.getBlock(
        startX + region.minX,
        startY + region.minY,
        startZ + region.minZ,
      );
      if (block === Block.Air) {
        state[start] = AIR;
        continue;
      }

      // Follow everything joined to this block, downwards first: ground is usually close below.
      let grounded = block === Block.Bedrock;
      let foundCount = 0;
      let pendingCount = 0;
      state[start] = SEARCHING;
      found[foundCount++] = start;
      pending[pendingCount++] = start;
      while (pendingCount > 0 && !grounded) {
        const cell = pending[--pendingCount];
        const y = Math.floor(cell / layer);
        const rest = cell - y * layer;
        const z = Math.floor(rest / sizeX);
        const x = rest - z * sizeX;
        const inside = x > 0 && x < sizeX - 1 && y > 0 && y < sizeY - 1 && z > 0 && z < sizeZ - 1;
        for (let n = 0; n < STEPS; n++) {
          let next: number;
          if (inside) {
            // Away from the region's faces every neighbour is a fixed offset away.
            next = cell + stepOffset[n];
          } else {
            const nextX = x + STEP_X[n];
            const nextY = y + STEP_Y[n];
            const nextZ = z + STEP_Z[n];
            if (
              nextX < 0 ||
              nextX >= sizeX ||
              nextY < 0 ||
              nextY >= sizeY ||
              nextZ < 0 ||
              nextZ >= sizeZ
            ) {
              // Joined to something beyond the region: bedrock below, or more than can be checked.
              const beyond = world.getBlock(
                nextX + region.minX,
                nextY + region.minY,
                nextZ + region.minZ,
              );
              if (beyond !== Block.Air) grounded = true;
              continue;
            }
            next = nextX + sizeX * nextZ + layer * nextY;
          }
          const seen = state[next];
          if (seen === GROUNDED) {
            grounded = true;
          } else if (seen === UNSEEN) {
            const id = world.getBlock(
              x + STEP_X[n] + region.minX,
              y + STEP_Y[n] + region.minY,
              z + STEP_Z[n] + region.minZ,
            );
            if (id === Block.Air) {
              state[next] = AIR;
            } else {
              if (id === Block.Bedrock) grounded = true;
              state[next] = SEARCHING;
              found[foundCount++] = next;
              pending[pendingCount++] = next;
            }
          }
        }
      }

      if (grounded) {
        // Everything reached so far is joined to the ground, so later searches can stop on meeting it.
        for (let i = 0; i < foundCount; i++) state[found[i]] = GROUNDED;
        continue;
      }
      clusters.push(collect(world, region, sizeX, sizeZ, foundCount));
    }
  }
  return clusters;
}

/** Turn the cells of a finished search into a cluster, and mark them as taken. */
function collect(
  world: BlockSource,
  region: Region,
  regionSizeX: number,
  regionSizeZ: number,
  cellCount: number,
): Cluster {
  const layer = regionSizeX * regionSizeZ;
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < cellCount; i++) {
    const cell = found[i];
    state[cell] = FLOATING;
    const y = Math.floor(cell / layer);
    const rest = cell - y * layer;
    const z = Math.floor(rest / regionSizeX);
    const x = rest - z * regionSizeX;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const sizeX = maxX - minX + 1;
  const sizeY = maxY - minY + 1;
  const sizeZ = maxZ - minZ + 1;
  const cluster: Cluster = {
    originX: region.minX + minX,
    originY: region.minY + minY,
    originZ: region.minZ + minZ,
    sizeX,
    sizeY,
    sizeZ,
    data: new Uint8Array(sizeX * sizeY * sizeZ),
    count: cellCount,
  };
  for (let i = 0; i < cellCount; i++) {
    const cell = found[i];
    const y = Math.floor(cell / layer);
    const rest = cell - y * layer;
    const z = Math.floor(rest / regionSizeX);
    const x = rest - z * regionSizeX;
    cluster.data[x - minX + sizeX * (z - minZ + sizeZ * (y - minY))] = world.getBlock(
      region.minX + x,
      region.minY + y,
      region.minZ + z,
    );
  }
  return cluster;
}

/**
 * Break a cluster into smaller ones along a grid of cubes `cellSize` blocks a
 * side. Blocks in the same cube stay together if they are joined by a face or
 * an edge, so every piece is in one part. The grid is shifted by the offsets, which lets
 * a caller vary where the cuts fall.
 */
export function splitCluster(
  cluster: Cluster,
  cellSize: number,
  offsetX = 0,
  offsetY = 0,
  offsetZ = 0,
): Cluster[] {
  const { sizeX, sizeY, sizeZ, data } = cluster;
  const layer = sizeX * sizeZ;
  const size = Math.max(1, Math.floor(cellSize));
  const taken = new Uint8Array(data.length);
  const stack = new Int32Array(cluster.count);
  const cells = new Int32Array(cluster.count);
  const offsets = STEP_X.map((stepX, n) => stepX + sizeX * STEP_Z[n] + layer * STEP_Y[n]);
  const pieces: Cluster[] = [];

  for (let first = 0; first < data.length; first++) {
    if (data[first] === Block.Air || taken[first]) continue;
    const firstY = Math.floor(first / layer);
    const firstRest = first - firstY * layer;
    const firstZ = Math.floor(firstRest / sizeX);
    const firstX = firstRest - firstZ * sizeX;
    // The cube of the cutting grid this piece belongs to, as bounds on the cluster's own grid.
    const lowX = Math.floor((firstX + offsetX) / size) * size - offsetX;
    const lowY = Math.floor((firstY + offsetY) / size) * size - offsetY;
    const lowZ = Math.floor((firstZ + offsetZ) / size) * size - offsetZ;
    const fromX = Math.max(0, lowX);
    const fromY = Math.max(0, lowY);
    const fromZ = Math.max(0, lowZ);
    const toX = Math.min(sizeX, lowX + size) - 1;
    const toY = Math.min(sizeY, lowY + size) - 1;
    const toZ = Math.min(sizeZ, lowZ + size) - 1;

    let cellCount = 0;
    let stackCount = 0;
    let minX = firstX;
    let minY = firstY;
    let minZ = firstZ;
    let maxX = firstX;
    let maxY = firstY;
    let maxZ = firstZ;
    taken[first] = 1;
    stack[stackCount++] = first;
    while (stackCount > 0) {
      const cell = stack[--stackCount];
      cells[cellCount++] = cell;
      const y = Math.floor(cell / layer);
      const rest = cell - y * layer;
      const z = Math.floor(rest / sizeX);
      const x = rest - z * sizeX;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
      const inside = x > fromX && x < toX && y > fromY && y < toY && z > fromZ && z < toZ;
      for (let n = 0; n < STEPS; n++) {
        if (!inside) {
          const nextX = x + STEP_X[n];
          const nextY = y + STEP_Y[n];
          const nextZ = z + STEP_Z[n];
          if (nextX < fromX || nextX > toX || nextY < fromY || nextY > toY) continue;
          if (nextZ < fromZ || nextZ > toZ) continue;
        }
        const next = cell + offsets[n];
        if (data[next] === Block.Air || taken[next]) continue;
        taken[next] = 1;
        stack[stackCount++] = next;
      }
    }

    const pieceSizeX = maxX - minX + 1;
    const pieceSizeY = maxY - minY + 1;
    const pieceSizeZ = maxZ - minZ + 1;
    const piece: Cluster = {
      originX: cluster.originX + minX,
      originY: cluster.originY + minY,
      originZ: cluster.originZ + minZ,
      sizeX: pieceSizeX,
      sizeY: pieceSizeY,
      sizeZ: pieceSizeZ,
      data: new Uint8Array(pieceSizeX * pieceSizeY * pieceSizeZ),
      count: cellCount,
    };
    for (let i = 0; i < cellCount; i++) {
      const cell = cells[i];
      const y = Math.floor(cell / layer);
      const rest = cell - y * layer;
      const z = Math.floor(rest / sizeX);
      const x = rest - z * sizeX;
      piece.data[x - minX + pieceSizeX * (z - minZ + pieceSizeZ * (y - minY))] = data[cell];
    }
    pieces.push(piece);
  }
  return pieces;
}

/**
 * Cover a cluster's blocks with as few boxes as a simple sweep finds: each box
 * grows along x, then z, then y for as long as it stays full. A flat wall comes
 * out as one box. Used for collision, where a few large shapes are much cheaper
 * than one per block.
 */
export function mergeBoxes(cluster: Cluster): ClusterBox[] {
  const { sizeX, sizeY, sizeZ, data } = cluster;
  const layer = sizeX * sizeZ;
  const used = new Uint8Array(data.length);
  const free = (index: number): boolean => data[index] !== Block.Air && used[index] === 0;
  const boxes: ClusterBox[] = [];

  for (let y = 0; y < sizeY; y++) {
    for (let z = 0; z < sizeZ; z++) {
      for (let x = 0; x < sizeX; x++) {
        const start = x + sizeX * z + layer * y;
        if (!free(start)) continue;
        let boxX = 1;
        while (x + boxX < sizeX && free(start + boxX)) boxX++;
        let boxZ = 1;
        grow: while (z + boxZ < sizeZ) {
          const row = start + boxZ * sizeX;
          for (let i = 0; i < boxX; i++) if (!free(row + i)) break grow;
          boxZ++;
        }
        let boxY = 1;
        rise: while (y + boxY < sizeY) {
          const base = start + boxY * layer;
          for (let k = 0; k < boxZ; k++) {
            for (let i = 0; i < boxX; i++) if (!free(base + k * sizeX + i)) break rise;
          }
          boxY++;
        }
        for (let j = 0; j < boxY; j++) {
          for (let k = 0; k < boxZ; k++) {
            used.fill(1, start + j * layer + k * sizeX, start + j * layer + k * sizeX + boxX);
          }
        }
        boxes.push({ x, y, z, sizeX: boxX, sizeY: boxY, sizeZ: boxZ });
      }
    }
  }
  return boxes;
}

/**
 * A cluster's blocks with one layer of air around them, in the layout the mesher
 * takes: (sizeX + 2) * (sizeY + 2) * (sizeZ + 2) values.
 */
export function padCluster(cluster: Cluster): Uint8Array {
  const { sizeX, sizeY, sizeZ, data } = cluster;
  const paddedX = sizeX + 2;
  const paddedZ = sizeZ + 2;
  const padded = new Uint8Array(paddedX * (sizeY + 2) * paddedZ);
  for (let y = 0; y < sizeY; y++) {
    for (let z = 0; z < sizeZ; z++) {
      const row = sizeX * (z + sizeZ * y);
      padded.set(data.subarray(row, row + sizeX), 1 + paddedX * (z + 1 + paddedZ * (y + 1)));
    }
  }
  return padded;
}
