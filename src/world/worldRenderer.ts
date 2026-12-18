import * as THREE from 'three';
import { config } from '../config';
import { BLOCK_COUNT, blocks } from './blocks';
import { CHUNK_BITS, CHUNK_SIZE } from './chunk';
import {
  DETAIL_BLOCKS,
  DETAIL_LAYERS,
  DETAIL_NEUTRAL,
  DETAIL_SIZE,
  detailLayers,
  drawDetail,
} from './detail';
import type { ChunkMeshData, MeshJob, MeshResult, MeshSettings } from './mesher';
import { PADDED_VOLUME, type World } from './world';

const CHUNK_CENTER = new THREE.Vector3(CHUNK_SIZE / 2, CHUNK_SIZE / 2, CHUNK_SIZE / 2);
const CHUNK_BOUNDS = new THREE.Sphere(CHUNK_CENTER, (CHUNK_SIZE / 2) * Math.sqrt(3));

/** Snapshot of everything in the block table and config that affects how meshes look. */
export function currentMeshSettings(): MeshSettings {
  const palette = new Float32Array(BLOCK_COUNT * 3);
  const opaque = new Uint8Array(BLOCK_COUNT);
  const color = new THREE.Color();
  blocks.forEach((block, id) => {
    color.set(block.color).toArray(palette, id * 3);
    opaque[id] = block.opaque ? 1 : 0;
  });
  return {
    palette,
    opaque,
    aoStrength: config.mesh.aoStrength,
    colorNoise: config.mesh.colorNoise,
    layers: detailLayers(),
  };
}

/**
 * Turn mesher output into geometry. `bounds` is the sphere used to tell whether
 * the mesh is in view: by default that of a chunk.
 */
export function buildGeometry(data: ChunkMeshData, bounds = CHUNK_BOUNDS): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3, true));
  geometry.setAttribute('color', new THREE.BufferAttribute(data.colors, 3, true));
  geometry.setAttribute('layer', new THREE.BufferAttribute(data.layers, 1));
  geometry.setIndex(new THREE.BufferAttribute(data.indices, 1));
  // Material 0 draws the opaque faces, material 1 the glass.
  if (data.opaqueIndexCount > 0) geometry.addGroup(0, data.opaqueIndexCount, 0);
  if (data.indices.length > data.opaqueIndexCount) {
    geometry.addGroup(data.opaqueIndexCount, data.indices.length - data.opaqueIndexCount, 1);
  }
  // The bounds are known from the size of the box, so skip the per-vertex computation.
  geometry.boundingSphere = bounds.clone();
  return geometry;
}

/**
 * Have a material draw the surface pattern of each block over its colour. The pattern
 * is laid over each face by where the face is in its mesh, a block to `DETAIL_TEXELS`
 * texels, so it runs on unbroken from one block to the next and stays on a piece that
 * has broken off and is turning as it falls.
 */
function wearDetail(material: THREE.Material, detail: THREE.DataArrayTexture): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.detailMap = { value: detail };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float layer;\nvarying vec3 vDetail;',
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        // Across the face and, on a side, up it; then which pattern.
        vec2 onFace = abs(normal.y) > 0.5 ? position.xz : abs(normal.x) > 0.5 ? position.zy : position.xy;
        vDetail = vec3(onFace * ${(1 / DETAIL_BLOCKS).toFixed(4)}, layer);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform sampler2DArray detailMap;\nvarying vec3 vDetail;',
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        diffuseColor.rgb *= texture(detailMap, vDetail).rgb * ${(255 / DETAIL_NEUTRAL).toFixed(7)};`,
      );
  };
  material.customProgramCacheKey = () => 'block-detail';
}

/**
 * Keeps one mesh per chunk in step with the world. Each frame it takes a bounded
 * number of chunks off the world's dirty queue and sends them to worker threads;
 * the finished meshes are swapped in as they come back.
 */
export class WorldRenderer {
  /** Triangles across all chunk meshes, for the debug readout. */
  triangleCount = 0;

  private readonly group = new THREE.Group();
  private readonly opaqueMaterial = new THREE.MeshLambertMaterial({ vertexColors: true });
  private readonly glassMaterial = new THREE.MeshLambertMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
  });
  /** What every mesh of blocks is drawn with, loose pieces included: opaque faces, then glass. */
  readonly materials = [this.opaqueMaterial, this.glassMaterial];
  /** The surface patterns of the blocks, one layer each, and how strongly they were last drawn. */
  private readonly detail = new THREE.DataArrayTexture(
    null,
    DETAIL_SIZE,
    DETAIL_SIZE,
    DETAIL_LAYERS,
  );
  private detailStrength = NaN;
  private readonly workers: Worker[] = [];
  private nextWorker = 0;
  private meshes: (THREE.Mesh | undefined)[] = [];
  /** Chunks sent to a worker and not yet returned. */
  private readonly inFlight = new Set<number>();
  private generation = 0;
  private flushWaiters: { resolve: () => void; reject: (error: Error) => void }[] = [];
  /** What went wrong in a worker, if anything did. Its chunks never come back, so no flush can finish. */
  private failure: Error | null = null;

  constructor(
    scene: THREE.Scene,
    private world: World,
  ) {
    scene.add(this.group);
    const { detail } = this;
    detail.wrapS = detail.wrapT = THREE.RepeatWrapping;
    // Texels stay crisp close to; far off they blend into the colour of the block.
    detail.magFilter = THREE.NearestFilter;
    detail.minFilter = THREE.LinearMipmapLinearFilter;
    detail.generateMipmaps = true;
    detail.anisotropy = 4;
    this.drawDetail();
    for (const material of this.materials) wearDetail(material, detail);
    const cores = navigator.hardwareConcurrency || 2;
    const workerCount = Math.max(1, Math.min(config.mesh.maxWorkers, cores - 1));
    for (let i = 0; i < workerCount; i++) {
      const worker = new Worker(new URL('./mesher.worker.ts', import.meta.url), {
        type: 'module',
      });
      worker.onmessage = (event: MessageEvent<MeshResult>) => this.applyResult(event.data);
      worker.onerror = (event) => this.fail(event.message);
      this.workers.push(worker);
    }
  }

  /** Chunks still waiting for a fresh mesh. */
  get pendingCount(): number {
    return this.world.dirtyChunks.size + this.inFlight.size;
  }

  /** Swap in a different world and drop every mesh of the old one. */
  setWorld(world: World): void {
    this.generation++;
    this.inFlight.clear();
    for (const mesh of this.meshes) {
      if (!mesh) continue;
      this.group.remove(mesh);
      mesh.geometry.dispose();
    }
    this.meshes = [];
    this.triangleCount = 0;
    this.world = world;
  }

  /** Rebuild every mesh, e.g. after a colour or shading setting changed. */
  remeshAll(): void {
    this.world.markAllDirty();
  }

  /** Call once per frame: sends this frame's share of dirty chunks to the workers. */
  update(): void {
    this.glassMaterial.opacity = config.render.glassOpacity;
    this.drawDetail();
    this.dispatch(config.mesh.maxChunksPerFrame);
  }

  /**
   * Mesh everything that is dirty as fast as the workers can go, ignoring the
   * per-frame limit. Resolves when the queue is empty, and rejects if a worker
   * has failed. Used while loading.
   */
  flush(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.failure) {
        reject(this.failure);
        return;
      }
      this.flushWaiters.push({ resolve, reject });
      this.pumpFlush();
    });
  }

  /**
   * Draw every chunk once, in view or not. Mesh data only reaches the GPU when a
   * mesh is first drawn; doing it all behind the loading screen avoids a stutter
   * the first time the camera turns towards chunks it has not shown yet.
   */
  warmUp(render: () => void): void {
    const meshes = this.meshes.filter((mesh) => mesh !== undefined);
    for (const mesh of meshes) mesh.frustumCulled = false;
    render();
    for (const mesh of meshes) mesh.frustumCulled = true;
  }

  /** Draw the surface patterns again if how strongly they show has been changed. */
  private drawDetail(): void {
    const strength = config.render.detail;
    if (strength === this.detailStrength) return;
    this.detailStrength = strength;
    this.detail.image.data = drawDetail(strength);
    this.detail.needsUpdate = true;
  }

  private pumpFlush(): void {
    if (this.flushWaiters.length === 0) return;
    this.dispatch(Infinity);
    if (this.pendingCount === 0) {
      const waiters = this.flushWaiters;
      this.flushWaiters = [];
      for (const { resolve } of waiters) resolve();
    }
  }

  /** A worker has stopped with an error, or its script did not load; then there is no message. */
  private fail(message: string | undefined): void {
    this.failure = new Error(`Mesh worker failed: ${message || 'its script did not load'}`);
    const waiters = this.flushWaiters;
    this.flushWaiters = [];
    for (const { reject } of waiters) reject(this.failure);
  }

  private dispatch(budget: number): void {
    const dirty = this.world.dirtyChunks;
    if (dirty.size === 0) return;
    const settings = currentMeshSettings();
    for (const chunkIndex of dirty) {
      if (budget <= 0 || this.inFlight.size >= config.mesh.maxInFlight) break;
      // Wait for the pending mesh first, so an older result can never replace a newer one.
      if (this.inFlight.has(chunkIndex)) continue;
      dirty.delete(chunkIndex);
      this.inFlight.add(chunkIndex);
      budget--;

      const chunk = this.world.chunks[chunkIndex];
      const padded = this.world.copyPadded(chunkIndex, new Uint8Array(PADDED_VOLUME));
      const job: MeshJob = {
        generation: this.generation,
        chunkIndex,
        originX: chunk.chunkX << CHUNK_BITS,
        originY: chunk.chunkY << CHUNK_BITS,
        originZ: chunk.chunkZ << CHUNK_BITS,
        padded,
        settings,
      };
      this.workers[this.nextWorker].postMessage(job, [padded.buffer]);
      this.nextWorker = (this.nextWorker + 1) % this.workers.length;
    }
  }

  private applyResult(result: MeshResult): void {
    if (result.generation !== this.generation) return;
    const { chunkIndex, mesh: data } = result;
    this.inFlight.delete(chunkIndex);

    let mesh = this.meshes[chunkIndex];
    if (mesh) {
      this.triangleCount -= (mesh.geometry.index?.count ?? 0) / 3;
      mesh.geometry.dispose();
    }

    if (data.indices.length === 0) {
      if (mesh) this.group.remove(mesh);
      this.meshes[chunkIndex] = undefined;
    } else {
      const geometry = buildGeometry(data);
      if (mesh) {
        mesh.geometry = geometry;
      } else {
        const chunk = this.world.chunks[chunkIndex];
        mesh = new THREE.Mesh(geometry, this.materials);
        mesh.position.set(
          chunk.chunkX << CHUNK_BITS,
          chunk.chunkY << CHUNK_BITS,
          chunk.chunkZ << CHUNK_BITS,
        );
        mesh.matrixAutoUpdate = false;
        mesh.updateMatrix();
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.group.add(mesh);
        this.meshes[chunkIndex] = mesh;
      }
      this.triangleCount += data.indices.length / 3;
    }

    this.pumpFlush();
  }
}
