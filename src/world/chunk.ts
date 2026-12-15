/** Chunks are cubes of 2^CHUNK_BITS blocks per side, so coordinates split with shifts and masks. */
export const CHUNK_BITS = 5;
export const CHUNK_SIZE = 1 << CHUNK_BITS;
export const CHUNK_MASK = CHUNK_SIZE - 1;
export const CHUNK_VOLUME = CHUNK_SIZE ** 3;

/** Index of a block inside a chunk's data, from local coordinates in [0, CHUNK_SIZE). */
export function blockIndex(localX: number, localY: number, localZ: number): number {
  return (localY << (CHUNK_BITS * 2)) | (localZ << CHUNK_BITS) | localX;
}

export class Chunk {
  /** One block ID per cell, laid out x-fastest, then z, then y. */
  readonly data = new Uint8Array(CHUNK_VOLUME);

  constructor(
    readonly chunkX: number,
    readonly chunkY: number,
    readonly chunkZ: number,
  ) {}

  get(localX: number, localY: number, localZ: number): number {
    return this.data[blockIndex(localX, localY, localZ)];
  }

  set(localX: number, localY: number, localZ: number, id: number): void {
    this.data[blockIndex(localX, localY, localZ)] = id;
  }
}
