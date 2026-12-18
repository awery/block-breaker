import { describe, expect, it } from 'vitest';
import { Block } from '../src/world/blocks';
import { meshVolume, type MeshSettings } from '../src/world/mesher';
import {
  findFloating,
  mergeBoxes,
  padCluster,
  regionAround,
  splitCluster,
  type BlockPosition,
  type Cluster,
  type Region,
} from '../src/world/structure';
import { World } from '../src/world/world';

/** A 64-block cube of air over flat stone ground `ground` blocks deep. */
function flatWorld(ground = 4): World {
  const world = new World(2, 2, 2);
  for (let z = 0; z < world.sizeZ; z++) {
    for (let x = 0; x < world.sizeX; x++) world.fillColumn(x, z, 0, ground, Block.Stone);
  }
  return world;
}

function fill(
  world: World,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  block: number,
): void {
  for (let y = y0; y <= y1; y++) {
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) world.setBlock(x, y, z, block);
    }
  }
}

/** Remove a box of blocks and return their positions, as an explosion would report them. */
function cut(
  world: World,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
): BlockPosition[] {
  const removed: BlockPosition[] = [];
  for (let y = y0; y <= y1; y++) {
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        if (world.getBlock(x, y, z) === Block.Air) continue;
        world.setBlock(x, y, z, Block.Air);
        removed.push({ x, y, z });
      }
    }
  }
  return removed;
}

function wholeWorld(world: World): Region {
  return {
    minX: 0,
    minY: 0,
    minZ: 0,
    maxX: world.sizeX - 1,
    maxY: world.sizeY - 1,
    maxZ: world.sizeZ - 1,
  };
}

function blockAt(cluster: Cluster, worldX: number, worldY: number, worldZ: number): number {
  const x = worldX - cluster.originX;
  const y = worldY - cluster.originY;
  const z = worldZ - cluster.originZ;
  if (x < 0 || x >= cluster.sizeX || y < 0 || y >= cluster.sizeY) return Block.Air;
  if (z < 0 || z >= cluster.sizeZ) return Block.Air;
  return cluster.data[x + cluster.sizeX * (z + cluster.sizeZ * y)];
}

function clusterOf(sizeX: number, sizeY: number, sizeZ: number, block: number): Cluster {
  return {
    originX: 10,
    originY: 20,
    originZ: 30,
    sizeX,
    sizeY,
    sizeZ,
    data: new Uint8Array(sizeX * sizeY * sizeZ).fill(block),
    count: block === Block.Air ? 0 : sizeX * sizeY * sizeZ,
  };
}

function clear(cluster: Cluster, x: number, y: number, z: number): void {
  const index = x + cluster.sizeX * (z + cluster.sizeZ * y);
  if (cluster.data[index] !== Block.Air) cluster.count--;
  cluster.data[index] = Block.Air;
}

describe('findFloating', () => {
  it('detaches a floating cluster and keeps a grounded one', () => {
    const world = flatWorld();
    // Two brick pillars; a slice is cut out of the first only.
    fill(world, 20, 4, 20, 21, 15, 21, Block.Brick);
    fill(world, 30, 4, 20, 31, 15, 21, Block.Brick);
    const removed = cut(world, 20, 6, 20, 21, 7, 21);
    const clusters = findFloating(world, removed, wholeWorld(world));

    expect(clusters).toHaveLength(1);
    const [top] = clusters;
    expect(top.count).toBe(2 * 2 * 8);
    expect([top.originX, top.originY, top.originZ]).toEqual([20, 8, 20]);
    expect([top.sizeX, top.sizeY, top.sizeZ]).toEqual([2, 8, 2]);
    expect(top.data.every((block) => block === Block.Brick)).toBe(true);
    // The search only reads the world.
    expect(world.getBlock(20, 10, 20)).toBe(Block.Brick);
  });

  it('keeps a cluster that is still joined by a single block', () => {
    const world = flatWorld();
    fill(world, 20, 4, 20, 21, 15, 21, Block.Brick);
    const removed = cut(world, 20, 6, 20, 21, 6, 21);
    world.setBlock(21, 6, 21, Block.Brick);
    expect(findFloating(world, removed, wholeWorld(world))).toHaveLength(0);
  });

  it('treats blocks that touch along an edge as joined, but not at a corner only', () => {
    const world = flatWorld();
    fill(world, 20, 4, 20, 20, 8, 20, Block.Wood);
    // One block edge to edge with the top of the post, and one corner to corner.
    world.setBlock(21, 9, 20, Block.Leaves);
    world.setBlock(19, 9, 19, Block.Leaves);
    world.setBlock(21, 8, 20, Block.Leaves);
    world.setBlock(19, 8, 19, Block.Leaves);
    const removed = [...cut(world, 21, 8, 20, 21, 8, 20), ...cut(world, 19, 8, 19, 19, 8, 19)];
    const clusters = findFloating(world, removed, wholeWorld(world));
    expect(clusters).toHaveLength(1);
    expect(clusters[0].count).toBe(1);
    expect(blockAt(clusters[0], 19, 9, 19)).toBe(Block.Leaves);
  });

  it('brings down a stepped roof in one piece when its walls go', () => {
    const world = flatWorld();
    // Walls, then rings that step in by one block each layer, as the houses have.
    for (let y = 4; y <= 7; y++) {
      fill(world, 20, y, 20, 28, y, 20, Block.Brick);
      fill(world, 20, y, 28, 28, y, 28, Block.Brick);
      fill(world, 20, y, 20, 20, y, 28, Block.Brick);
      fill(world, 28, y, 20, 28, y, 28, Block.Brick);
    }
    let roofBlocks = 0;
    for (let step = 0; step <= 4; step++) {
      const y = 8 + step;
      for (let z = 20 + step; z <= 28 - step; z++) {
        for (let x = 20 + step; x <= 28 - step; x++) {
          const edge = x === 20 + step || x === 28 - step || z === 20 + step || z === 28 - step;
          if (!edge) continue;
          world.setBlock(x, y, z, Block.Wood);
          roofBlocks++;
        }
      }
    }
    const removed = cut(world, 20, 6, 20, 28, 7, 28);
    const clusters = findFloating(world, removed, wholeWorld(world));
    expect(clusters).toHaveLength(1);
    expect(clusters[0].count).toBe(roofBlocks);
    expect(splitCluster(clusters[0], 1024)).toHaveLength(1);
  });

  it('keeps the block ids and the shape of what it detaches', () => {
    const world = flatWorld();
    fill(world, 20, 4, 20, 20, 9, 20, Block.Wood);
    fill(world, 19, 10, 19, 21, 11, 21, Block.Leaves);
    world.setBlock(22, 10, 20, Block.Glass);
    const removed = cut(world, 20, 5, 20, 20, 5, 20);
    const [tree] = findFloating(world, removed, wholeWorld(world));
    expect(tree.count).toBe(4 + 18 + 1);
    expect([tree.originX, tree.originY, tree.originZ]).toEqual([19, 6, 19]);
    expect([tree.sizeX, tree.sizeY, tree.sizeZ]).toEqual([4, 6, 3]);
    expect(blockAt(tree, 20, 6, 20)).toBe(Block.Wood);
    expect(blockAt(tree, 19, 6, 19)).toBe(Block.Air);
    expect(blockAt(tree, 19, 11, 21)).toBe(Block.Leaves);
    expect(blockAt(tree, 22, 10, 20)).toBe(Block.Glass);
    expect(tree.data.filter((block) => block !== Block.Air)).toHaveLength(tree.count);
  });

  it('returns each floating group once, however many removed blocks touched it', () => {
    const world = flatWorld();
    fill(world, 20, 4, 20, 25, 6, 25, Block.Brick);
    fill(world, 20, 9, 20, 22, 10, 25, Block.Brick);
    fill(world, 24, 9, 20, 25, 10, 25, Block.Concrete);
    // The layer between is destroyed, leaving two separate slabs in the air.
    fill(world, 20, 7, 20, 25, 8, 25, Block.Brick);
    const removed = cut(world, 20, 7, 20, 25, 8, 25);
    const clusters = findFloating(world, removed, wholeWorld(world));
    expect(clusters.map((cluster) => cluster.count).sort((a, b) => a - b)).toEqual([24, 36]);
  });

  it('counts whatever reaches past the edge of the region as held up', () => {
    const world = flatWorld();
    // A long beam in the air, cut near one end.
    fill(world, 5, 20, 30, 60, 20, 30, Block.Metal);
    const removed = cut(world, 10, 20, 30, 10, 20, 30);
    const small: Region = { minX: 0, minY: 0, minZ: 20, maxX: 31, maxY: 63, maxZ: 40 };
    const clusters = findFloating(world, removed, small);
    // The short end is wholly inside the region; the long end leaves it.
    expect(clusters).toHaveLength(1);
    expect(clusters[0].count).toBe(5);
    expect(findFloating(world, removed, wholeWorld(world))).toHaveLength(2);
  });

  it('treats a group that ends exactly at the edge of the region as floating', () => {
    const world = flatWorld();
    fill(world, 5, 20, 30, 31, 20, 30, Block.Metal);
    const removed = cut(world, 10, 20, 30, 10, 20, 30);
    const region: Region = { minX: 0, minY: 0, minZ: 20, maxX: 31, maxY: 63, maxZ: 40 };
    expect(findFloating(world, removed, region)).toHaveLength(2);
  });

  it('finds nothing after a crater in open ground', () => {
    const world = flatWorld(20);
    const removed = cut(world, 28, 15, 28, 34, 19, 34);
    expect(findFloating(world, removed, wholeWorld(world))).toHaveLength(0);
  });

  it('detaches an overhang cut from a cliff but not the cliff', () => {
    const world = flatWorld();
    fill(world, 20, 4, 20, 24, 20, 24, Block.Stone);
    fill(world, 25, 18, 20, 32, 20, 24, Block.Stone);
    const removed = cut(world, 26, 18, 20, 26, 20, 24);
    const clusters = findFloating(world, removed, wholeWorld(world));
    expect(clusters).toHaveLength(1);
    expect(clusters[0].count).toBe(6 * 3 * 5);
    expect(clusters[0].originX).toBe(27);
  });

  it('gives the same answer on a second call with a smaller region', () => {
    const world = flatWorld();
    fill(world, 20, 4, 20, 21, 15, 21, Block.Brick);
    const removed = cut(world, 20, 6, 20, 21, 7, 21);
    expect(findFloating(world, removed, wholeWorld(world))).toHaveLength(1);
    const region = regionAround(world, 20, 7, 20, 24);
    const clusters = findFloating(world, removed, region);
    expect(clusters).toHaveLength(1);
    expect(clusters[0].count).toBe(32);
  });
});

describe('regionAround', () => {
  const world = { sizeX: 512, sizeY: 64, sizeZ: 512 };

  it('centres the region on the point', () => {
    expect(regionAround(world, 100.5, 20, 200.5, 32)).toEqual({
      minX: 84,
      maxX: 115,
      minY: 4,
      maxY: 35,
      minZ: 184,
      maxZ: 215,
    });
  });

  it('slides the region inside the world instead of shrinking it', () => {
    const region = regionAround(world, 3, 60, 510, 32);
    expect([region.minX, region.maxX]).toEqual([0, 31]);
    expect([region.minY, region.maxY]).toEqual([32, 63]);
    expect([region.minZ, region.maxZ]).toEqual([480, 511]);
  });

  it('covers the full height of the world when it is as tall', () => {
    const region = regionAround(world, 256, 5, 256, 64);
    expect([region.minY, region.maxY]).toEqual([0, 63]);
    expect(region.maxX - region.minX + 1).toBe(64);
  });
});

describe('splitCluster', () => {
  it('cuts along the grid and keeps every block', () => {
    const cluster = clusterOf(8, 4, 4, Block.Brick);
    const pieces = splitCluster(cluster, 4);
    expect(pieces).toHaveLength(2);
    expect(pieces.map((piece) => piece.count)).toEqual([64, 64]);
    expect(pieces.map((piece) => piece.originX).sort((a, b) => a - b)).toEqual([10, 14]);
    for (const piece of pieces) {
      expect([piece.sizeX, piece.sizeY, piece.sizeZ]).toEqual([4, 4, 4]);
      expect([piece.originY, piece.originZ]).toEqual([20, 30]);
    }
  });

  it('shifts the cuts by the offset', () => {
    const cluster = clusterOf(8, 1, 1, Block.Brick);
    const pieces = splitCluster(cluster, 4, 1);
    expect(pieces.map((piece) => piece.sizeX).sort((a, b) => a - b)).toEqual([1, 3, 4]);
  });

  it('separates blocks in one grid cube that are not joined', () => {
    const cluster = clusterOf(5, 1, 1, Block.Wood);
    clear(cluster, 2, 0, 0);
    const pieces = splitCluster(cluster, 16);
    expect(pieces).toHaveLength(2);
    expect(pieces.map((piece) => piece.count)).toEqual([2, 2]);
    expect(pieces.map((piece) => piece.originX)).toEqual([10, 13]);
  });

  it('keeps block ids in place', () => {
    const cluster = clusterOf(4, 2, 2, Block.Brick);
    cluster.data[3 + 4 * (1 + 2 * 1)] = Block.Glass;
    const pieces = splitCluster(cluster, 2);
    const total = pieces.reduce((sum, piece) => sum + piece.count, 0);
    expect(total).toBe(16);
    const glass = pieces.filter((piece) => piece.data.includes(Block.Glass));
    expect(glass).toHaveLength(1);
    expect(blockAt(glass[0], 13, 21, 31)).toBe(Block.Glass);
  });

  it('returns a cluster smaller than the grid whole', () => {
    const cluster = clusterOf(3, 3, 3, Block.Stone);
    const pieces = splitCluster(cluster, 16);
    expect(pieces).toHaveLength(1);
    expect(pieces[0].count).toBe(27);
  });
});

describe('mergeBoxes', () => {
  function volume(cluster: Cluster): number {
    return mergeBoxes(cluster).reduce((sum, box) => sum + box.sizeX * box.sizeY * box.sizeZ, 0);
  }

  it('covers a solid block with one box', () => {
    const boxes = mergeBoxes(clusterOf(6, 5, 4, Block.Brick));
    expect(boxes).toEqual([{ x: 0, y: 0, z: 0, sizeX: 6, sizeY: 5, sizeZ: 4 }]);
  });

  it('covers every block exactly once', () => {
    // A hollow box with a window: the shape of a piece of tower.
    const cluster = clusterOf(6, 6, 6, Block.Concrete);
    for (let y = 1; y < 5; y++) {
      for (let z = 1; z < 5; z++) {
        for (let x = 1; x < 5; x++) clear(cluster, x, y, z);
      }
    }
    clear(cluster, 0, 2, 2);
    clear(cluster, 0, 3, 2);
    const boxes = mergeBoxes(cluster);
    expect(volume(cluster)).toBe(cluster.count);
    const covered = new Uint8Array(cluster.data.length);
    for (const box of boxes) {
      for (let y = box.y; y < box.y + box.sizeY; y++) {
        for (let z = box.z; z < box.z + box.sizeZ; z++) {
          for (let x = box.x; x < box.x + box.sizeX; x++) covered[x + 6 * (z + 6 * y)]++;
        }
      }
    }
    cluster.data.forEach((block, index) => {
      expect(covered[index], `cell ${index}`).toBe(block === Block.Air ? 0 : 1);
    });
    // Far fewer boxes than blocks.
    expect(boxes.length).toBeLessThan(cluster.count / 6);
  });

  it('merges different materials into one box', () => {
    const cluster = clusterOf(4, 1, 1, Block.Brick);
    cluster.data[2] = Block.Glass;
    expect(mergeBoxes(cluster)).toHaveLength(1);
  });
});

describe('padCluster', () => {
  const opaque = new Uint8Array(16).fill(1);
  opaque[Block.Air] = 0;
  const settings: MeshSettings = {
    palette: new Float32Array(16 * 3).fill(0.5),
    opaque,
    aoStrength: 0.5,
    colorNoise: 0.4,
    layers: new Uint8Array(16 * 2),
  };

  it('surrounds the blocks with air so that the mesher draws every outside face', () => {
    const cluster = clusterOf(3, 2, 5, Block.Brick);
    const padded = padCluster(cluster);
    expect(padded.length).toBe(5 * 4 * 7);
    expect(padded.filter((block) => block !== Block.Air)).toHaveLength(30);
    const mesh = meshVolume(padded, 3, 2, 5, 10, 20, 30, settings);
    const faces = 2 * (3 * 2 + 3 * 5 + 2 * 5);
    expect(mesh.indices.length).toBe(faces * 6);
    // Corners reach the far side of the box on each axis.
    let maxX = 0;
    let maxY = 0;
    let maxZ = 0;
    for (let i = 0; i < mesh.positions.length; i += 3) {
      maxX = Math.max(maxX, mesh.positions[i]);
      maxY = Math.max(maxY, mesh.positions[i + 1]);
      maxZ = Math.max(maxZ, mesh.positions[i + 2]);
    }
    expect([maxX, maxY, maxZ]).toEqual([3, 2, 5]);
  });

  it('gives a detached piece the colours it had in the world', () => {
    // The same blocks meshed as part of a larger box and on their own, at the same world position.
    const whole = clusterOf(2, 1, 1, Block.Brick);
    const alone = { ...clusterOf(1, 1, 1, Block.Brick), originX: 11 };
    const noAo = { ...settings, aoStrength: 0 };
    const a = meshVolume(padCluster(whole), 2, 1, 1, whole.originX, 20, 30, noAo);
    const b = meshVolume(padCluster(alone), 1, 1, 1, alone.originX, 20, 30, noAo);
    // The +x face of the second block is the first face written for it in both.
    const lastBlockOfWhole = a.colors.slice(a.colors.length - 5 * 12, a.colors.length - 5 * 12 + 3);
    expect(b.colors.length).toBe(6 * 12);
    expect([...b.colors.slice(0, 3)]).toEqual([...lastBlockOfWhole]);
    // And the noise does differ from block to block, so the match means something.
    expect([...a.colors.slice(0, 3)]).not.toEqual([...lastBlockOfWhole]);
  });
});
