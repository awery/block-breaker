import { CHUNK_SIZE } from './chunk';

export interface MeshSettings {
  /** Linear RGB for each block ID, three floats per block. */
  palette: Float32Array;
  /** 1 for each block ID that hides the faces behind it. */
  opaque: Uint8Array;
  /** How much corners and creases darken, 0 to 1. */
  aoStrength: number;
  /** Random brightness variation per block, 0 to 1. */
  colorNoise: number;
  /**
   * Which surface pattern each block wears, two per block ID: on its sides, then on its
   * top and bottom. See `detailLayers`.
   */
  layers: Uint8Array;
}

export interface ChunkMeshData {
  /** Vertex positions in blocks, relative to the chunk origin. Three per vertex. */
  positions: Uint8Array;
  /** Face normals as -127, 0 or 127. Three per vertex. */
  normals: Int8Array;
  /** Linear RGB, 0 to 255. Three per vertex. */
  colors: Uint8Array;
  /** The surface pattern of the face each vertex belongs to. One per vertex. */
  layers: Uint8Array;
  indices: Uint16Array | Uint32Array;
  /** Indices before this draw opaque faces; the rest are see-through (glass). */
  opaqueIndexCount: number;
}

export interface MeshJob {
  /** Identifies which world the job belongs to, so results for a replaced world are dropped. */
  generation: number;
  chunkIndex: number;
  originX: number;
  originY: number;
  originZ: number;
  /** Chunk data with a 1-block border, from `World.copyPadded`. */
  padded: Uint8Array;
  settings: MeshSettings;
}

export interface MeshResult {
  generation: number;
  chunkIndex: number;
  mesh: ChunkMeshData;
}

interface FaceCorner {
  x: number;
  y: number;
  z: number;
  /** Offsets in padded data to the two blocks beside this corner, in the layer the face looks into. */
  side1: number;
  side2: number;
}

interface Face {
  /** Offset in padded data to the block this face looks at. */
  neighbor: number;
  normal: [number, number, number];
  /** Counter-clockwise seen from outside. */
  corners: FaceCorner[];
}

/**
 * The six faces of a block, for block data laid out with the given offsets for
 * one step along z and along y (one step along x is always 1).
 */
function buildFaces(zStride: number, yStride: number): Face[] {
  const stride = [1, yStride, zStride];
  const faces: Face[] = [];
  for (let axis = 0; axis < 3; axis++) {
    // u and v span the face; chosen so that u x v points along +axis.
    const u = (axis + 1) % 3;
    const v = (axis + 2) % 3;
    for (const sign of [1, -1]) {
      const cornerOrder =
        sign > 0
          ? [
              [0, 0],
              [1, 0],
              [1, 1],
              [0, 1],
            ]
          : [
              [0, 0],
              [0, 1],
              [1, 1],
              [1, 0],
            ];
      const normal: [number, number, number] = [0, 0, 0];
      normal[axis] = sign;
      faces.push({
        neighbor: sign * stride[axis],
        normal,
        corners: cornerOrder.map(([cu, cv]) => {
          const offset = [0, 0, 0];
          offset[axis] = sign > 0 ? 1 : 0;
          offset[u] = cu;
          offset[v] = cv;
          return {
            x: offset[0],
            y: offset[1],
            z: offset[2],
            side1: (cu ? 1 : -1) * stride[u],
            side2: (cv ? 1 : -1) * stride[v],
          };
        }),
      });
    }
  }
  return faces;
}

/** Face tables already built, by layout. Chunks all share one; loose pieces come in many sizes. */
const faceTables = new Map<number, Face[]>();

function facesFor(zStride: number, yStride: number): Face[] {
  const key = yStride * 1024 + zStride;
  let faces = faceTables.get(key);
  if (!faces) {
    if (faceTables.size > 512) faceTables.clear();
    faces = buildFaces(zStride, yStride);
    faceTables.set(key, faces);
  }
  return faces;
}

/** Repeatable pseudo-random value in [0, 1) for a block position. */
function hashPosition(x: number, y: number, z: number): number {
  let h = Math.imul(x, 0x165667b1) ^ Math.imul(y, 0x27d4eb2f) ^ Math.imul(z, 0x4bf0a8cd);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

/**
 * Build the mesh for one chunk: a quad for every block face that touches air or
 * glass, coloured per block with a little noise and darkened in corners (ambient
 * occlusion), and marked with the surface pattern it is drawn with. Pure function,
 * so it runs in a worker and in tests alike.
 */
export function meshChunk(
  padded: Uint8Array,
  originX: number,
  originY: number,
  originZ: number,
  settings: MeshSettings,
): ChunkMeshData {
  return meshVolume(
    padded,
    CHUNK_SIZE,
    CHUNK_SIZE,
    CHUNK_SIZE,
    originX,
    originY,
    originZ,
    settings,
  );
}

/**
 * Build the mesh for a box of blocks of any size up to 254 a side, the same way
 * as for a chunk. `padded` holds the blocks and one layer around them, x first,
 * then z, then y: (sizeX + 2) * (sizeY + 2) * (sizeZ + 2) values. The origin is
 * where the box sits in the world; it only sets the colour noise.
 */
export function meshVolume(
  padded: Uint8Array,
  sizeX: number,
  sizeY: number,
  sizeZ: number,
  originX: number,
  originY: number,
  originZ: number,
  settings: MeshSettings,
): ChunkMeshData {
  const { palette, opaque, aoStrength, colorNoise, layers: layerOf } = settings;
  const zStride = sizeX + 2;
  const yStride = zStride * (sizeZ + 2);
  const faces = facesFor(zStride, yStride);

  // First pass: count faces so the buffers can be allocated at their exact size.
  let opaqueFaces = 0;
  let clearFaces = 0;
  for (let y = 0; y < sizeY; y++) {
    for (let z = 0; z < sizeZ; z++) {
      let cell = (y + 1) * yStride + (z + 1) * zStride + 1;
      for (let x = 0; x < sizeX; x++, cell++) {
        const id = padded[cell];
        if (id === 0) continue;
        for (let f = 0; f < 6; f++) {
          const neighbor = padded[cell + faces[f].neighbor];
          if (neighbor === id || opaque[neighbor]) continue;
          if (opaque[id]) opaqueFaces++;
          else clearFaces++;
        }
      }
    }
  }

  const faceCount = opaqueFaces + clearFaces;
  const vertexCount = faceCount * 4;
  const positions = new Uint8Array(vertexCount * 3);
  const normals = new Int8Array(vertexCount * 3);
  const colors = new Uint8Array(vertexCount * 3);
  const layers = new Uint8Array(vertexCount);
  const indices =
    vertexCount > 0xffff ? new Uint32Array(faceCount * 6) : new Uint16Array(faceCount * 6);
  const result: ChunkMeshData = {
    positions,
    normals,
    colors,
    layers,
    indices,
    opaqueIndexCount: opaqueFaces * 6,
  };
  if (faceCount === 0) return result;

  // Second pass: write quads. Opaque faces fill the front of each buffer, glass the back.
  let opaqueFace = 0;
  let clearFace = opaqueFaces;
  const shade = [0, 0, 0, 0];
  for (let y = 0; y < sizeY; y++) {
    for (let z = 0; z < sizeZ; z++) {
      let cell = (y + 1) * yStride + (z + 1) * zStride + 1;
      for (let x = 0; x < sizeX; x++, cell++) {
        const id = padded[cell];
        if (id === 0) continue;

        let tint = -1;
        for (let f = 0; f < 6; f++) {
          const face = faces[f];
          const front = cell + face.neighbor;
          const neighbor = padded[front];
          if (neighbor === id || opaque[neighbor]) continue;

          if (tint < 0) {
            const noise = hashPosition(originX + x, originY + y, originZ + z);
            tint = 1 + (noise * 2 - 1) * colorNoise;
          }
          const red = palette[id * 3] * tint * 255;
          const green = palette[id * 3 + 1] * tint * 255;
          const blue = palette[id * 3 + 2] * tint * 255;

          const faceIndex = opaque[id] ? opaqueFace++ : clearFace++;
          const vertex = faceIndex * 4;
          layers.fill(layerOf[id * 2 + (face.normal[1] === 0 ? 0 : 1)], vertex, vertex + 4);
          let write = vertex * 3;
          for (let c = 0; c < 4; c++) {
            const corner = face.corners[c];
            // Ambient occlusion: a corner is darker the more of the three blocks around it are solid.
            const side1 = opaque[padded[front + corner.side1]];
            const side2 = opaque[padded[front + corner.side2]];
            const diagonal = opaque[padded[front + corner.side1 + corner.side2]];
            const occluders = side1 && side2 ? 3 : side1 + side2 + diagonal;
            const light = 1 - (aoStrength * occluders) / 3;
            shade[c] = light;

            positions[write] = x + corner.x;
            positions[write + 1] = y + corner.y;
            positions[write + 2] = z + corner.z;
            normals[write] = face.normal[0] * 127;
            normals[write + 1] = face.normal[1] * 127;
            normals[write + 2] = face.normal[2] * 127;
            // Uint8Array assignment wraps instead of clamping, so clamp by hand.
            colors[write] = Math.min(255, red * light);
            colors[write + 1] = Math.min(255, green * light);
            colors[write + 2] = Math.min(255, blue * light);
            write += 3;
          }

          // Split the quad along whichever diagonal keeps the corner shading symmetric.
          // Corners 0-2 or 1-3: start the two triangles one corner later to switch.
          const index = faceIndex * 6;
          const first = shade[0] + shade[2] >= shade[1] + shade[3] ? 0 : 1;
          indices[index] = vertex + first;
          indices[index + 1] = vertex + first + 1;
          indices[index + 2] = vertex + first + 2;
          indices[index + 3] = vertex + first;
          indices[index + 4] = vertex + first + 2;
          indices[index + 5] = vertex + ((first + 3) & 3);
        }
      }
    }
  }
  return result;
}
