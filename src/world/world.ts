import { Block } from './blocks';
import { Chunk, CHUNK_BITS, CHUNK_MASK, CHUNK_SIZE, blockIndex } from './chunk';

/** Side length of the block of data handed to the mesher: one chunk plus a 1-block border. */
export const PADDED_SIZE = CHUNK_SIZE + 2;
export const PADDED_VOLUME = PADDED_SIZE ** 3;

/**
 * How far under water something has to be to count as in it, in blocks. A tank
 * this deep has the water over its tracks; less than that is wading at the edge.
 */
export const WADING_DEPTH = 1.5;

/**
 * The block grid. All coordinates are integer block positions, y up. Blocks
 * outside the world read as air, except below y = 0, which reads as bedrock so the
 * underside of the world is never meshed.
 */
export class World {
  readonly sizeX: number;
  readonly sizeY: number;
  readonly sizeZ: number;
  readonly chunks: Chunk[] = [];
  /** Indices of chunks whose mesh is out of date. Drained by the renderer. */
  readonly dirtyChunks = new Set<number>();
  /**
   * Height of the water's surface, or 0 in a world without any. The water is not
   * made of blocks: it lies wherever the land is lower than this, a crater dug
   * below it included.
   */
  waterLevel = 0;

  constructor(
    readonly chunksX: number,
    readonly chunksY: number,
    readonly chunksZ: number,
  ) {
    this.sizeX = chunksX * CHUNK_SIZE;
    this.sizeY = chunksY * CHUNK_SIZE;
    this.sizeZ = chunksZ * CHUNK_SIZE;
    for (let cy = 0; cy < chunksY; cy++) {
      for (let cz = 0; cz < chunksZ; cz++) {
        for (let cx = 0; cx < chunksX; cx++) this.chunks.push(new Chunk(cx, cy, cz));
      }
    }
  }

  chunkIndex(chunkX: number, chunkY: number, chunkZ: number): number {
    return chunkX + chunkZ * this.chunksX + chunkY * this.chunksX * this.chunksZ;
  }

  inBounds(x: number, y: number, z: number): boolean {
    return x >= 0 && x < this.sizeX && y >= 0 && y < this.sizeY && z >= 0 && z < this.sizeZ;
  }

  getBlock(x: number, y: number, z: number): number {
    if (y < 0) return Block.Bedrock;
    if (x < 0 || x >= this.sizeX || y >= this.sizeY || z < 0 || z >= this.sizeZ) return Block.Air;
    const chunk = this.chunks[this.chunkIndex(x >> CHUNK_BITS, y >> CHUNK_BITS, z >> CHUNK_BITS)];
    return chunk.data[blockIndex(x & CHUNK_MASK, y & CHUNK_MASK, z & CHUNK_MASK)];
  }

  /**
   * Height of the highest solid block in a column: the y of the first air block
   * above everything. 0 outside the world.
   */
  surfaceHeight(x: number, z: number): number {
    if (x < 0 || x >= this.sizeX || z < 0 || z >= this.sizeZ) return 0;
    let y = this.sizeY - 1;
    while (y >= 0 && this.getBlock(x, y, z) === Block.Air) y--;
    return y + 1;
  }

  /** Is something whose underside is at height `y` in the water, and not just at its edge? */
  submerged(y: number): boolean {
    return y <= this.waterLevel - WADING_DEPTH;
  }

  /**
   * Change one block and queue the affected chunk meshes for rebuilding.
   * @returns true if the block changed; false if it was out of bounds or already `id`
   */
  setBlock(x: number, y: number, z: number, id: number): boolean {
    if (!this.inBounds(x, y, z)) return false;
    const chunk = this.chunks[this.chunkIndex(x >> CHUNK_BITS, y >> CHUNK_BITS, z >> CHUNK_BITS)];
    const index = blockIndex(x & CHUNK_MASK, y & CHUNK_MASK, z & CHUNK_MASK);
    if (chunk.data[index] === id) return false;
    chunk.data[index] = id;
    this.markDirtyAround(x, y, z);
    return true;
  }

  /**
   * Fast fill of blocks y0 (inclusive) to y1 (exclusive) in one column, for world
   * generation. Does not queue any re-meshing; call `markAllDirty` when done.
   */
  fillColumn(x: number, z: number, y0: number, y1: number, id: number): void {
    const chunkX = x >> CHUNK_BITS;
    const chunkZ = z >> CHUNK_BITS;
    const localX = x & CHUNK_MASK;
    const localZ = z & CHUNK_MASK;
    for (let y = Math.max(y0, 0); y < Math.min(y1, this.sizeY); y++) {
      const chunk = this.chunks[this.chunkIndex(chunkX, y >> CHUNK_BITS, chunkZ)];
      chunk.data[blockIndex(localX, y & CHUNK_MASK, localZ)] = id;
    }
  }

  markAllDirty(): void {
    for (let i = 0; i < this.chunks.length; i++) this.dirtyChunks.add(i);
  }

  /**
   * Copy a chunk and the single layer of blocks surrounding it into `out`, laid
   * out like chunk data but PADDED_SIZE wide. The mesher needs the border to cull
   * faces and shade corners at chunk edges.
   */
  copyPadded(chunkIndex: number, out: Uint8Array): Uint8Array {
    const chunk = this.chunks[chunkIndex];
    const originX = chunk.chunkX << CHUNK_BITS;
    const originY = chunk.chunkY << CHUNK_BITS;
    const originZ = chunk.chunkZ << CHUNK_BITS;
    let write = 0;
    for (let py = 0; py < PADDED_SIZE; py++) {
      const y = originY + py - 1;
      for (let pz = 0; pz < PADDED_SIZE; pz++) {
        const z = originZ + pz - 1;
        const interiorRow = py >= 1 && py <= CHUNK_SIZE && pz >= 1 && pz <= CHUNK_SIZE;
        if (interiorRow) {
          // The 32 blocks that belong to this chunk are one contiguous run of its data.
          const row = blockIndex(0, py - 1, pz - 1);
          out[write] = this.getBlock(originX - 1, y, z);
          out.set(chunk.data.subarray(row, row + CHUNK_SIZE), write + 1);
          out[write + PADDED_SIZE - 1] = this.getBlock(originX + CHUNK_SIZE, y, z);
        } else {
          for (let px = 0; px < PADDED_SIZE; px++) {
            out[write + px] = this.getBlock(originX + px - 1, y, z);
          }
        }
        write += PADDED_SIZE;
      }
    }
    return out;
  }

  /**
   * A block's faces and corner shading can show in any chunk that touches it,
   * including diagonally, so queue every chunk overlapping the 3x3x3 blocks around it.
   */
  private markDirtyAround(x: number, y: number, z: number): void {
    const minX = Math.max(x - 1, 0) >> CHUNK_BITS;
    const maxX = Math.min(x + 1, this.sizeX - 1) >> CHUNK_BITS;
    const minY = Math.max(y - 1, 0) >> CHUNK_BITS;
    const maxY = Math.min(y + 1, this.sizeY - 1) >> CHUNK_BITS;
    const minZ = Math.max(z - 1, 0) >> CHUNK_BITS;
    const maxZ = Math.min(z + 1, this.sizeZ - 1) >> CHUNK_BITS;
    for (let cy = minY; cy <= maxY; cy++) {
      for (let cz = minZ; cz <= maxZ; cz++) {
        for (let cx = minX; cx <= maxX; cx++) this.dirtyChunks.add(this.chunkIndex(cx, cy, cz));
      }
    }
  }
}
