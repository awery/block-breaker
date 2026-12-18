import { describe, expect, it } from 'vitest';
import { Block, BLOCK_COUNT, blocks } from '../src/world/blocks';
import { detailLayers } from '../src/world/detail';
import { meshChunk, type ChunkMeshData, type MeshSettings } from '../src/world/mesher';
import { PADDED_VOLUME, World } from '../src/world/world';

const settings: MeshSettings = {
  // Mid-grey for every block, so colour differences come only from shading.
  palette: new Float32Array(BLOCK_COUNT * 3).fill(0.5),
  opaque: Uint8Array.from(blocks, (block) => (block.opaque ? 1 : 0)),
  aoStrength: 0.6,
  colorNoise: 0,
  layers: detailLayers(),
};

/** Mesh chunk (0,0,0) of a 2x2x2 world after placing the given blocks. */
function meshOf(
  placed: [x: number, y: number, z: number, id: number][],
  overrides: Partial<MeshSettings> = {},
): ChunkMeshData {
  const world = new World(2, 2, 2);
  for (const [x, y, z, id] of placed) world.setBlock(x, y, z, id);
  const padded = world.copyPadded(0, new Uint8Array(PADDED_VOLUME));
  return meshChunk(padded, 0, 0, 0, { ...settings, ...overrides });
}

const faceCount = (mesh: ChunkMeshData) => mesh.indices.length / 6;

describe('meshChunk', () => {
  it('produces nothing for an empty chunk', () => {
    const mesh = meshOf([]);
    expect(mesh.positions).toHaveLength(0);
    expect(mesh.indices).toHaveLength(0);
  });

  it('gives a lone block six faces', () => {
    const mesh = meshOf([[5, 5, 5, Block.Stone]]);
    expect(faceCount(mesh)).toBe(6);
    expect(mesh.positions).toHaveLength(6 * 4 * 3);
    expect(mesh.normals).toHaveLength(6 * 4 * 3);
    expect(mesh.colors).toHaveLength(6 * 4 * 3);
    expect(mesh.opaqueIndexCount).toBe(36);
  });

  it('marks each face with the pattern of its block: one for the sides, one for top and bottom', () => {
    const layers = detailLayers();
    const mesh = meshOf([[5, 5, 5, Block.Wood]]);
    expect(mesh.layers).toHaveLength(6 * 4);
    for (let vertex = 0; vertex < mesh.layers.length; vertex++) {
      const flat = mesh.normals[vertex * 3 + 1] !== 0;
      expect(mesh.layers[vertex]).toBe(layers[Block.Wood * 2 + (flat ? 1 : 0)]);
    }
    expect(new Set(mesh.layers).size).toBe(2);
  });

  it('hides the faces between touching blocks', () => {
    const mesh = meshOf([
      [5, 5, 5, Block.Stone],
      [6, 5, 5, Block.Dirt],
    ]);
    expect(faceCount(mesh)).toBe(10);
  });

  it('hides a face against a block in the neighbouring chunk', () => {
    const alone = meshOf([[31, 5, 5, Block.Stone]]);
    const withNeighbour = meshOf([
      [31, 5, 5, Block.Stone],
      [32, 5, 5, Block.Stone],
    ]);
    expect(faceCount(alone)).toBe(6);
    expect(faceCount(withNeighbour)).toBe(5);
  });

  it('hides the bottom face of blocks resting on the bedrock below the world', () => {
    expect(faceCount(meshOf([[5, 0, 5, Block.Stone]]))).toBe(5);
  });

  it('keeps solid faces visible through glass, and puts glass faces last', () => {
    const mesh = meshOf([
      [5, 5, 5, Block.Stone],
      [6, 5, 5, Block.Glass],
    ]);
    // Stone shows all six faces; the glass face against the stone is hidden.
    expect(mesh.opaqueIndexCount).toBe(6 * 6);
    expect(mesh.indices.length - mesh.opaqueIndexCount).toBe(5 * 6);
  });

  it('merges touching glass blocks into one pane', () => {
    const mesh = meshOf([
      [5, 5, 5, Block.Glass],
      [6, 5, 5, Block.Glass],
    ]);
    expect(mesh.opaqueIndexCount).toBe(0);
    expect(faceCount(mesh)).toBe(10);
  });

  it('winds every triangle counter-clockwise around its normal', () => {
    const mesh = meshOf([
      [5, 5, 5, Block.Stone],
      [6, 6, 5, Block.Brick],
      [7, 5, 6, Block.Glass],
      [0, 0, 0, Block.Dirt],
      [31, 31, 31, Block.Wood],
    ]);
    const { positions, normals, indices } = mesh;
    const corner = (index: number) => [
      positions[index * 3],
      positions[index * 3 + 1],
      positions[index * 3 + 2],
    ];
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = [corner(indices[i]), corner(indices[i + 1]), corner(indices[i + 2])];
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const cross = [
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0],
      ];
      const n = indices[i] * 3;
      const facing = cross[0] * normals[n] + cross[1] * normals[n + 1] + cross[2] * normals[n + 2];
      expect(facing, `triangle ${i / 3}`).toBeGreaterThan(0);
    }
  });

  it('places vertices on the block corners', () => {
    const { positions } = meshOf([[5, 6, 7, Block.Stone]]);
    const xs = new Set<number>();
    const ys = new Set<number>();
    const zs = new Set<number>();
    for (let i = 0; i < positions.length; i += 3) {
      xs.add(positions[i]);
      ys.add(positions[i + 1]);
      zs.add(positions[i + 2]);
    }
    expect([...xs].sort()).toEqual([5, 6]);
    expect([...ys].sort()).toEqual([6, 7]);
    expect([...zs].sort()).toEqual([7, 8]);
  });

  it('darkens vertices in corners (ambient occlusion)', () => {
    const lone = meshOf([[5, 5, 5, Block.Stone]]);
    expect(new Set(lone.colors).size).toBe(1);

    // A block on a floor: the foot of each side face sits in a crease.
    const floor: [number, number, number, number][] = [];
    for (let x = 3; x <= 7; x++) for (let z = 3; z <= 7; z++) floor.push([x, 4, z, Block.Stone]);
    const { positions, normals, colors } = meshOf([...floor, [5, 5, 5, Block.Stone]]);
    let footBrightness = -1;
    let headBrightness = -1;
    for (let v = 0; v < positions.length / 3; v++) {
      const onBlock = positions[v * 3] >= 5 && positions[v * 3] <= 6;
      const sideFace = normals[v * 3] === 127;
      if (!onBlock || !sideFace) continue;
      if (positions[v * 3 + 1] === 5) footBrightness = colors[v * 3];
      if (positions[v * 3 + 1] === 6) headBrightness = colors[v * 3];
    }
    expect(headBrightness).toBeGreaterThan(0);
    expect(footBrightness).toBeGreaterThan(0);
    expect(footBrightness).toBeLessThan(headBrightness);
  });

  it('applies no corner shading when the strength is zero', () => {
    const floor: [number, number, number, number][] = [];
    for (let x = 3; x <= 7; x++) for (let z = 3; z <= 7; z++) floor.push([x, 4, z, Block.Stone]);
    const mesh = meshOf([...floor, [5, 5, 5, Block.Stone]], { aoStrength: 0 });
    expect(new Set(mesh.colors).size).toBe(1);
  });

  it('varies brightness per block, the same way every time', () => {
    const placed: [number, number, number, number][] = [
      [2, 2, 2, Block.Stone],
      [10, 2, 2, Block.Stone],
      [20, 2, 2, Block.Stone],
    ];
    const first = meshOf(placed, { colorNoise: 0.3 });
    const second = meshOf(placed, { colorNoise: 0.3 });
    expect(new Set(first.colors).size).toBeGreaterThan(1);
    expect(first.colors).toEqual(second.colors);
  });

  it('switches to 32-bit indices when a chunk has too many vertices for 16-bit', () => {
    // A 3D checkerboard: no block touches another, so every face is drawn.
    const placed: [number, number, number, number][] = [];
    for (let y = 0; y < 32; y++) {
      for (let z = 0; z < 32; z++) {
        for (let x = (y + z) % 2; x < 32; x += 2) placed.push([x, y, z, Block.Stone]);
      }
    }
    const mesh = meshOf(placed);
    expect(mesh.indices).toBeInstanceOf(Uint32Array);
    // 16,384 blocks, six faces each, minus the 512 bottom faces resting on bedrock.
    expect(faceCount(mesh)).toBe(16384 * 6 - 512);
    expect(Math.max(...mesh.indices.subarray(mesh.indices.length - 6))).toBe(
      faceCount(mesh) * 4 - 1,
    );
  });
});
