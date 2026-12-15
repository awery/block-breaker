import * as THREE from 'three';
import { config } from '../config';

export interface ParticleSpawn {
  x: number;
  y: number;
  z: number;
  velocityX: number;
  velocityY: number;
  velocityZ: number;
  color: THREE.Color;
  /** Edge length in blocks when spawned. */
  size: number;
  /** Seconds until it disappears. */
  life: number;
  /** Size gained over its life, as a multiple of `size`. */
  growth: number;
  /** Downward acceleration in blocks per second squared. */
  gravity: number;
  /** Fraction of velocity lost per second. */
  drag: number;
}

/** Share of a particle's life over which it shrinks away at the end. */
const FADE_PORTION = 0.4;

/**
 * Small cubes for dust, smoke and sparks, drawn in one call. A fixed pool: when
 * it is full, the oldest particle is reused. Particles shrink away instead of
 * fading, which keeps them opaque and cheap.
 */
export class Particles {
  private readonly capacity: number;
  private readonly mesh: THREE.InstancedMesh;
  private readonly position: Float32Array;
  private readonly velocity: Float32Array;
  private readonly age: Float32Array;
  /** Zero marks a free slot. */
  private readonly life: Float32Array;
  private readonly size: Float32Array;
  private readonly growth: Float32Array;
  private readonly gravity: Float32Array;
  private readonly drag: Float32Array;
  private next = 0;
  private readonly matrix = new THREE.Matrix4();

  /**
   * @param glow draw the particles at full brightness whatever the light, for fire and flashes
   */
  constructor(scene: THREE.Scene, capacity = config.fx.maxParticles, glow = false) {
    this.capacity = capacity;
    this.position = new Float32Array(capacity * 3);
    this.velocity = new Float32Array(capacity * 3);
    this.age = new Float32Array(capacity);
    this.life = new Float32Array(capacity);
    this.size = new Float32Array(capacity);
    this.growth = new Float32Array(capacity);
    this.gravity = new Float32Array(capacity);
    this.drag = new Float32Array(capacity);
    this.mesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      glow ? new THREE.MeshBasicMaterial({ fog: false }) : new THREE.MeshLambertMaterial(),
      this.capacity,
    );
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Particles are spread across the world, so the mesh has no useful bounds to cull by.
    this.mesh.frustumCulled = false;
    const hidden = this.matrix.makeScale(0, 0, 0);
    const white = new THREE.Color(1, 1, 1);
    for (let i = 0; i < this.capacity; i++) {
      this.mesh.setMatrixAt(i, hidden);
      this.mesh.setColorAt(i, white);
    }
    scene.add(this.mesh);
  }

  spawn(particle: ParticleSpawn): void {
    const i = this.next;
    this.next = (this.next + 1) % this.capacity;
    this.position[i * 3] = particle.x;
    this.position[i * 3 + 1] = particle.y;
    this.position[i * 3 + 2] = particle.z;
    this.velocity[i * 3] = particle.velocityX;
    this.velocity[i * 3 + 1] = particle.velocityY;
    this.velocity[i * 3 + 2] = particle.velocityZ;
    this.age[i] = 0;
    this.life[i] = particle.life;
    this.size[i] = particle.size;
    this.growth[i] = particle.growth;
    this.gravity[i] = particle.gravity;
    this.drag[i] = particle.drag;
    this.mesh.setColorAt(i, particle.color);
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  /** Move every live particle forward by `seconds` and refresh what is drawn. */
  update(seconds: number): void {
    const { position, velocity, matrix } = this;
    for (let i = 0; i < this.capacity; i++) {
      if (this.life[i] === 0) continue;
      this.age[i] += seconds;
      const progress = this.age[i] / this.life[i];
      if (progress >= 1) {
        this.life[i] = 0;
        this.mesh.setMatrixAt(i, matrix.makeScale(0, 0, 0));
        continue;
      }
      const keep = Math.max(0, 1 - this.drag[i] * seconds);
      velocity[i * 3] *= keep;
      velocity[i * 3 + 1] = velocity[i * 3 + 1] * keep - this.gravity[i] * seconds;
      velocity[i * 3 + 2] *= keep;
      position[i * 3] += velocity[i * 3] * seconds;
      position[i * 3 + 1] += velocity[i * 3 + 1] * seconds;
      position[i * 3 + 2] += velocity[i * 3 + 2] * seconds;

      const shrink = Math.min(1, (1 - progress) / FADE_PORTION);
      const scale = this.size[i] * (1 + this.growth[i] * progress) * shrink;
      matrix.makeScale(scale, scale, scale);
      matrix.setPosition(position[i * 3], position[i * 3 + 1], position[i * 3 + 2]);
      this.mesh.setMatrixAt(i, matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
