import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { config } from '../config';
import type { Physics } from '../physics/rapier';
import { blocks } from '../world/blocks';
import type { RemovedBlock } from '../world/explosion';
import type { World } from '../world/world';

/** Numbers stored per piece for drawing: position (3) then rotation as a quaternion (4). */
const POSE = 7;
/** A sleeping piece checks the ground under it this often, in steps. */
const ASLEEP_TOUCH_INTERVAL = 8;
/** Each piece's colour is lightened or darkened by up to this fraction. */
const COLOR_VARIATION = 0.12;
/** A piece starts within this distance of the middle of the block it came from. */
const START_JITTER = 0.2;
/** How far a piece's launch direction can stray from straight out of the blast. */
const DIRECTION_SPREAD = 0.45;

function between(low: number, high: number): number {
  return low + Math.random() * (high - low);
}

/**
 * Loose rubble: small cubes thrown out by explosions. Each is a rigid body in
 * the physics engine, so they bounce, pile up and get pushed by the tank; all
 * are drawn in one call. There is a fixed number of slots, and when they are
 * all in use the oldest piece makes way.
 */
export class Debris {
  private readonly capacity = config.debris.maxBodies;
  private readonly mesh: THREE.InstancedMesh;
  private readonly bodies: (RAPIER.RigidBody | null)[];
  private readonly size = new Float32Array(this.capacity);
  private readonly age = new Float32Array(this.capacity);
  private readonly life = new Float32Array(this.capacity);
  /** Where each piece was before the last physics step, and after it. */
  private readonly previous = new Float32Array(this.capacity * POSE);
  private readonly current = new Float32Array(this.capacity * POSE);
  private next = 0;
  private live = 0;

  private readonly matrix = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly rotation = new THREE.Quaternion();
  private readonly scale = new THREE.Vector3();
  private readonly color = new THREE.Color();
  private readonly pose = [0, 0, 0, 0];

  constructor(
    scene: THREE.Scene,
    private readonly physics: Physics,
  ) {
    this.bodies = new Array<RAPIER.RigidBody | null>(this.capacity).fill(null);
    this.mesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshLambertMaterial(),
      this.capacity,
    );
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    // Pieces are spread across the world, so the mesh has no useful bounds to cull by.
    this.mesh.frustumCulled = false;
    const hidden = this.matrix.makeScale(0, 0, 0);
    const white = new THREE.Color(1, 1, 1);
    for (let i = 0; i < this.capacity; i++) {
      this.mesh.setMatrixAt(i, hidden);
      this.mesh.setColorAt(i, white);
    }
    scene.add(this.mesh);
  }

  /** Number of pieces in the world now. */
  get count(): number {
    return this.live;
  }

  /**
   * Throw rubble out from an explosion: a share of the blocks it removed, at
   * most `most` of them, each becoming one piece that flies away from the centre.
   */
  burst(
    removed: readonly RemovedBlock[],
    centreX: number,
    centreY: number,
    centreZ: number,
    most = config.debris.perExplosion,
  ): void {
    const d = config.debris;
    const pieces = Math.min(removed.length, Math.round(most));
    if (pieces <= 0) return;
    // Evenly spaced picks through the list, from a random start, so all parts of the hole give some.
    const stride = removed.length / pieces;
    const start = Math.random() * stride;
    for (let i = 0; i < pieces; i++) {
      const block = removed[Math.floor(start + i * stride)];
      const x = block.x + 0.5 + between(-START_JITTER, START_JITTER);
      const y = block.y + 0.5 + between(-START_JITTER, START_JITTER);
      const z = block.z + 0.5 + between(-START_JITTER, START_JITTER);
      let outX = x - centreX;
      let outY = y - centreY;
      let outZ = z - centreZ;
      const distance = Math.hypot(outX, outY, outZ) || 1;
      outX = outX / distance + between(-DIRECTION_SPREAD, DIRECTION_SPREAD);
      outY = outY / distance + between(-DIRECTION_SPREAD, DIRECTION_SPREAD);
      outZ = outZ / distance + between(-DIRECTION_SPREAD, DIRECTION_SPREAD);
      const speed = between(d.minSpeed, d.maxSpeed);
      this.color
        .set(blocks[block.block].debrisColor)
        .multiplyScalar(1 + between(-COLOR_VARIATION, COLOR_VARIATION));
      this.spawn(
        x,
        y,
        z,
        outX * speed,
        outY * speed + d.lift * Math.random(),
        outZ * speed,
        between(d.minSize, Math.max(d.minSize, d.maxSize)),
        this.color,
        between(d.minLife, Math.max(d.minLife, d.maxLife)),
      );
    }
  }

  /** Add one piece. `size` is its edge length and `life` the seconds it lasts. */
  spawn(
    x: number,
    y: number,
    z: number,
    velocityX: number,
    velocityY: number,
    velocityZ: number,
    size: number,
    color: THREE.Color,
    life: number,
  ): void {
    const i = this.next;
    this.next = (this.next + 1) % this.capacity;
    const { spin } = config.debris;
    const spinX = between(-spin, spin);
    const spinY = between(-spin, spin);
    const spinZ = between(-spin, spin);
    const half = size / 2;
    const old = this.bodies[i];
    if (old) {
      // Every slot is in use: the oldest piece becomes the new one.
      this.physics.reuseDebris(
        old,
        x,
        y,
        z,
        half,
        velocityX,
        velocityY,
        velocityZ,
        spinX,
        spinY,
        spinZ,
      );
    } else {
      this.bodies[i] = this.physics.createDebris(
        x,
        y,
        z,
        half,
        velocityX,
        velocityY,
        velocityZ,
        spinX,
        spinY,
        spinZ,
      );
      this.live++;
    }
    this.size[i] = size;
    this.age[i] = 0;
    this.life[i] = life;
    this.mesh.setColorAt(i, color);
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.read(i);
    for (let k = 0; k < POSE; k++) this.previous[i * POSE + k] = this.current[i * POSE + k];
  }

  /**
   * Before each physics step: age the pieces, drop the expired ones, and make
   * sure the blocks around the rest are solid to the physics engine.
   */
  beforeStep(voxels: World, stepSeconds: number): void {
    const { bodies, previous, current } = this;
    for (let i = 0; i < this.capacity; i++) {
      const body = bodies[i];
      if (!body) continue;
      this.age[i] += stepSeconds;
      if (this.age[i] >= this.life[i]) {
        this.remove(i);
        continue;
      }
      const at = i * POSE;
      for (let k = 0; k < POSE; k++) previous[at + k] = current[at + k];
      // A piece at rest only needs to notice if the ground under it goes.
      if (!body.isSleeping() || (this.physics.tick + i) % ASLEEP_TOUCH_INTERVAL === 0) {
        this.physics.touch(voxels, current[at], current[at + 1], current[at + 2]);
      }
    }
  }

  /** After each physics step: note where every piece has got to. */
  afterStep(): void {
    for (let i = 0; i < this.capacity; i++) {
      if (this.bodies[i]) this.read(i);
    }
  }

  /** Draw every piece part way between its last two positions. */
  render(alpha: number): void {
    if (this.live === 0 && !this.dirty) return;
    const { previous, current, matrix, position, rotation, scale, pose } = this;
    const { fadeTime } = config.debris;
    for (let i = 0; i < this.capacity; i++) {
      if (!this.bodies[i]) continue;
      const at = i * POSE;
      position.set(
        previous[at] + (current[at] - previous[at]) * alpha,
        previous[at + 1] + (current[at + 1] - previous[at + 1]) * alpha,
        previous[at + 2] + (current[at + 2] - previous[at + 2]) * alpha,
      );
      THREE.Quaternion.slerpFlat(
        pose,
        0,
        previous as unknown as number[],
        at + 3,
        current as unknown as number[],
        at + 3,
        alpha,
      );
      rotation.set(pose[0], pose[1], pose[2], pose[3]);
      // Shrink away over the last moments instead of popping out.
      const left = this.life[i] - this.age[i];
      const size = this.size[i] * Math.min(1, fadeTime > 0 ? left / fadeTime : 1);
      matrix.compose(position, rotation, scale.set(size, size, size));
      this.mesh.setMatrixAt(i, matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.dirty = false;
  }

  /** Remove every piece, for when the world is replaced. */
  clear(): void {
    for (let i = 0; i < this.capacity; i++) this.remove(i);
  }

  /** True when a piece has been removed since the last draw, so its slot still needs hiding. */
  private dirty = false;

  private remove(i: number): void {
    const body = this.bodies[i];
    if (!body) return;
    this.physics.removeBody(body);
    this.bodies[i] = null;
    this.live--;
    this.mesh.setMatrixAt(i, this.matrix.makeScale(0, 0, 0));
    this.dirty = true;
  }

  /** Copy a piece's position and rotation out of the physics engine. */
  private read(i: number): void {
    const body = this.bodies[i];
    if (!body) return;
    const at = i * POSE;
    const translation = body.translation();
    const rotation = body.rotation();
    this.current[at] = translation.x;
    this.current[at + 1] = translation.y;
    this.current[at + 2] = translation.z;
    this.current[at + 3] = rotation.x;
    this.current[at + 4] = rotation.y;
    this.current[at + 5] = rotation.z;
    this.current[at + 6] = rotation.w;
  }
}
