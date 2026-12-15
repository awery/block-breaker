import * as THREE from 'three';
import { config } from '../config';
import type { Particles } from './particles';

/** Fireballs that can be on screen at once; a new one beyond that replaces the oldest. */
const FLASH_POOL = 8;
/** A fireball starts at this fraction of its full size and swells from there. */
const FLASH_START = 0.35;
const FLASH_OPACITY = 0.85;
/** Sizes, speeds and lifetimes of sparks and smoke vary by this fraction either side. */
const VARIATION = 0.4;
/** How far muzzle sparks stray from the line of the barrel. */
const MUZZLE_SPREAD = 0.35;
/** Fraction of its speed a spark or puff of smoke loses per second. */
const FIRE_DRAG = 3.5;
const SMOKE_DRAG = 1.3;
/** Smoke keeps drifting upwards: an upward pull in blocks per second squared. */
const SMOKE_BUOYANCY = 0.8;
/** Sparks and glass fall like solid things, and sparks fly off within this much of the surface's facing. */
const SPARK_GRAVITY = 26;
const SPARK_SPREAD = 0.9;
/** Craters that can smoke at once; a new one beyond that replaces the oldest. */
const SMOLDER_POOL = 10;
/** Dust rolls outwards along the ground and slows quickly. */
const DUST_DRAG = 2.2;

/** Thrown things leave at between this fraction of their top speed and all of it. */
const SLOWEST = 0.3;
/** Smoke from a blast starts within this fraction of its radius, and a crater smokes over this much of it. */
const SMOKE_START = 0.4;
const SMOLDER_SPREAD = 0.5;
/** Smoke from a smoking crater hangs about this many times longer than the smoke of the blast. */
const SMOLDER_SMOKE_LIFE = 1.5;
/** The puff from the muzzle against the smoke of an explosion: its size, life and rise. */
const MUZZLE_SMOKE = 0.55;
/** Extra upward speed of glass splinters, as a fraction of their speed outwards. */
const SHARD_LIFT = 0.3;
/** Landing dust starts within this height of the ground and rises at up to this fraction of its speed outwards. */
const DUST_HEIGHT = 0.6;
const DUST_LIFT = 0.15;
/** How fast a rocket's smoke drifts apart, as a fraction of the speed of blast smoke. */
const TRAIL_DRIFT = 0.3;

function anySpeed(): number {
  return SLOWEST + (1 - SLOWEST) * Math.random();
}

function vary(): number {
  return 1 + (Math.random() * 2 - 1) * VARIATION;
}

/** A random direction, evenly spread over the sphere. */
function randomDirection(out: THREE.Vector3): THREE.Vector3 {
  const y = Math.random() * 2 - 1;
  const angle = Math.random() * Math.PI * 2;
  const flat = Math.sqrt(1 - y * y);
  return out.set(Math.cos(angle) * flat, y, Math.sin(angle) * flat);
}

/** A crater that is still smoking. */
interface Smolder {
  x: number;
  y: number;
  z: number;
  radius: number;
  left: number;
  rate: number;
  /** Fraction of a puff carried over between frames. */
  debt: number;
}

interface Flash {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  age: number;
  life: number;
  size: number;
}

/**
 * What explosions, gunshots and impacts look like: a fireball that swells and
 * fades, bright sparks, smoke, dust and splinters. The light is faked with unlit, additive shapes, so
 * no real lights are switched on and the frame rate does not notice.
 */
export class Blasts {
  private readonly flashes: Flash[] = [];
  private nextFlash = 0;
  private readonly smolders: Smolder[] = [];
  private readonly direction = new THREE.Vector3();
  private readonly color = new THREE.Color();
  private readonly fireColor = new THREE.Color();
  private readonly flashColor = new THREE.Color();

  /**
   * @param smoke lit particles, for smoke
   * @param glow unlit particles, for fire
   */
  constructor(
    scene: THREE.Scene,
    private readonly smoke: Particles,
    private readonly glow: Particles,
  ) {
    const geometry = new THREE.IcosahedronGeometry(1, 1);
    for (let i = 0; i < FLASH_POOL; i++) {
      const mesh = new THREE.Mesh(
        geometry,
        new THREE.MeshBasicMaterial({
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          fog: false,
        }),
      );
      mesh.visible = false;
      scene.add(mesh);
      this.flashes.push({ mesh, age: 0, life: 0, size: 1 });
    }
  }

  /** An explosion at a point, with a blast of the given radius in blocks. */
  explosion(x: number, y: number, z: number, radius: number): void {
    const e = config.explosion;
    this.fireColor.set(e.fireColor);
    this.flashColor.set(e.flashColor);
    this.flash(x, y, z, radius * e.flashScale, e.flashTime);
    // Bigger blasts throw more, and further.
    const scale = radius / config.cannon.radius;

    for (let i = 0; i < Math.round(e.fireCount * scale); i++) {
      const direction = randomDirection(this.direction);
      const speed = e.fireSpeed * scale * Math.random();
      this.glow.spawn({
        x,
        y,
        z,
        velocityX: direction.x * speed,
        velocityY: direction.y * speed,
        velocityZ: direction.z * speed,
        color: this.color.copy(this.fireColor).lerp(this.flashColor, Math.random()),
        size: e.fireSize * vary(),
        life: e.fireLife * vary(),
        growth: 0,
        gravity: 0,
        drag: FIRE_DRAG,
      });
    }

    this.color.set(e.smokeColor);
    for (let i = 0; i < Math.round(e.smokeCount * scale); i++) {
      const direction = randomDirection(this.direction);
      const speed = e.smokeSpeed * Math.random();
      const start = radius * SMOKE_START * Math.random();
      this.smoke.spawn({
        x: x + direction.x * start,
        y: y + direction.y * start,
        z: z + direction.z * start,
        velocityX: direction.x * speed,
        velocityY: direction.y * speed + e.smokeRise * vary(),
        velocityZ: direction.z * speed,
        color: this.color,
        size: e.smokeSize * vary(),
        life: e.smokeLife * vary(),
        growth: e.smokeGrowth,
        gravity: -SMOKE_BUOYANCY,
        drag: SMOKE_DRAG,
      });
    }

    // Big craters go on smoking for a while.
    if (radius >= e.smolderMinRadius && e.smolderTime > 0 && e.smolderRate > 0) {
      if (this.smolders.length >= SMOLDER_POOL) this.smolders.shift();
      this.smolders.push({
        x,
        y,
        z,
        radius,
        left: e.smolderTime * Math.sqrt(scale),
        rate: e.smolderRate * scale,
        debt: 0,
      });
    }
  }

  /** A shot glancing off something it cannot break: a spray of sparks away from the surface. */
  sparks(x: number, y: number, z: number, normalX: number, normalY: number, normalZ: number): void {
    const e = config.explosion;
    this.color.set(e.sparkColor);
    for (let i = 0; i < Math.round(e.sparkCount); i++) {
      const direction = randomDirection(this.direction).multiplyScalar(SPARK_SPREAD);
      direction.x += normalX;
      direction.y += normalY;
      direction.z += normalZ;
      const speed = e.sparkSpeed * anySpeed();
      this.glow.spawn({
        x,
        y,
        z,
        velocityX: direction.x * speed,
        velocityY: direction.y * speed,
        velocityZ: direction.z * speed,
        color: this.color,
        size: e.sparkSize * vary(),
        life: e.sparkLife * vary(),
        growth: 0,
        gravity: SPARK_GRAVITY,
        drag: 0,
      });
    }
  }

  /**
   * Splinters of glass from the panes among some destroyed blocks, flying away
   * from the blast. `glass` and `shardColor` say which blocks are panes and
   * what colour their splinters are.
   */
  shards(
    removed: readonly { x: number; y: number; z: number; block: number }[],
    glass: number,
    shardColor: string,
    centreX: number,
    centreY: number,
    centreZ: number,
  ): void {
    const e = config.explosion;
    let left = Math.round(e.maxShards);
    this.color.set(shardColor);
    for (const block of removed) {
      if (block.block !== glass) continue;
      for (let i = 0; i < Math.round(e.shardsPerBlock); i++) {
        if (left-- <= 0) return;
        const x = block.x + Math.random();
        const y = block.y + Math.random();
        const z = block.z + Math.random();
        const away = this.direction.set(x - centreX, y - centreY, z - centreZ);
        const speed = (e.shardSpeed * anySpeed()) / (away.length() || 1);
        this.smoke.spawn({
          x,
          y,
          z,
          velocityX: away.x * speed,
          velocityY: away.y * speed + e.shardSpeed * SHARD_LIFT * Math.random(),
          velocityZ: away.z * speed,
          color: this.color,
          size: e.shardSize * vary(),
          life: e.shardLife * vary(),
          growth: 0,
          gravity: SPARK_GRAVITY,
          drag: 0,
        });
      }
    }
  }

  /**
   * The cloud thrown up where something heavy lands: `puffs` puffs of the
   * given colour rolling outwards along the ground at up to `speed`.
   */
  dustCloud(
    x: number,
    y: number,
    z: number,
    color: THREE.Color,
    puffs: number,
    speed: number,
    size: number,
    life: number,
    growth: number,
  ): void {
    for (let i = 0; i < Math.round(puffs); i++) {
      const angle = Math.random() * Math.PI * 2;
      const out = speed * anySpeed();
      this.smoke.spawn({
        x,
        y: y + Math.random() * DUST_HEIGHT,
        z,
        velocityX: Math.cos(angle) * out,
        velocityY: speed * DUST_LIFT * Math.random(),
        velocityZ: Math.sin(angle) * out,
        color,
        size: size * vary(),
        life: life * vary(),
        growth,
        gravity: -SMOKE_BUOYANCY,
        drag: DUST_DRAG,
      });
    }
  }

  /** One puff of the smoke a rocket leaves behind it. */
  trail(x: number, y: number, z: number): void {
    const e = config.explosion;
    this.smoke.spawn({
      x,
      y,
      z,
      velocityX: (Math.random() - 0.5) * e.smokeSpeed * TRAIL_DRIFT,
      velocityY: (Math.random() - 0.5) * e.smokeSpeed * TRAIL_DRIFT,
      velocityZ: (Math.random() - 0.5) * e.smokeSpeed * TRAIL_DRIFT,
      color: this.color.set(e.smokeColor),
      size: e.trailSize * vary(),
      life: e.trailLife * vary(),
      growth: e.smokeGrowth,
      gravity: -SMOKE_BUOYANCY,
      drag: SMOKE_DRAG,
    });
  }

  /**
   * The gun firing: a flash at the tip of the barrel, sparks along it and a
   * puff of smoke. `scale` sizes it against the cannon's.
   */
  muzzle(position: THREE.Vector3, direction: THREE.Vector3, scale = 1): void {
    const e = config.explosion;
    this.fireColor.set(e.fireColor);
    this.flashColor.set(e.flashColor);
    const size = Math.sqrt(scale);
    this.flash(position.x, position.y, position.z, e.muzzleFlashSize * size, e.muzzleFlashTime);
    for (let i = 0; i < Math.round(e.muzzleCount * scale); i++) {
      const spread = randomDirection(this.direction).multiplyScalar(MUZZLE_SPREAD).add(direction);
      const speed = e.muzzleSpeed * anySpeed();
      this.glow.spawn({
        x: position.x,
        y: position.y,
        z: position.z,
        velocityX: spread.x * speed,
        velocityY: spread.y * speed,
        velocityZ: spread.z * speed,
        color: this.color.copy(this.fireColor).lerp(this.flashColor, Math.random()),
        size: e.muzzleSize * size * vary(),
        life: e.muzzleLife * vary(),
        growth: 0,
        gravity: 0,
        drag: FIRE_DRAG,
      });
    }
    this.smoke.spawn({
      x: position.x,
      y: position.y,
      z: position.z,
      velocityX: direction.x * e.smokeSpeed,
      velocityY: direction.y * e.smokeSpeed + e.smokeRise * MUZZLE_SMOKE,
      velocityZ: direction.z * e.smokeSpeed,
      color: this.color.set(e.smokeColor),
      size: e.smokeSize * MUZZLE_SMOKE * size,
      life: e.smokeLife * MUZZLE_SMOKE,
      growth: e.smokeGrowth,
      gravity: -SMOKE_BUOYANCY,
      drag: SMOKE_DRAG,
    });
  }

  /** Stop every crater smoking, for when the world is replaced. */
  clear(): void {
    this.smolders.length = 0;
  }

  /** Swell and fade the fireballs, and keep the craters smoking. Call once per rendered frame. */
  update(seconds: number): void {
    const e = config.explosion;
    for (let i = this.smolders.length - 1; i >= 0; i--) {
      const smolder = this.smolders[i];
      smolder.left -= seconds;
      if (smolder.left <= 0) {
        this.smolders.splice(i, 1);
        continue;
      }
      // Thinning out as the fire dies down.
      smolder.debt += smolder.rate * seconds * Math.min(1, smolder.left / e.smolderTime);
      while (smolder.debt >= 1) {
        smolder.debt--;
        const angle = Math.random() * Math.PI * 2;
        const out = smolder.radius * SMOLDER_SPREAD * Math.sqrt(Math.random());
        this.smoke.spawn({
          x: smolder.x + Math.cos(angle) * out,
          y: smolder.y,
          z: smolder.z + Math.sin(angle) * out,
          velocityX: 0,
          velocityY: e.smokeRise * vary(),
          velocityZ: 0,
          color: this.color.set(e.smokeColor),
          size: e.smokeSize * vary(),
          life: e.smokeLife * SMOLDER_SMOKE_LIFE * vary(),
          growth: e.smokeGrowth,
          gravity: -SMOKE_BUOYANCY,
          drag: SMOKE_DRAG,
        });
      }
    }

    for (const flash of this.flashes) {
      if (!flash.mesh.visible) continue;
      flash.age += seconds;
      const progress = flash.age / flash.life;
      if (progress >= 1) {
        flash.mesh.visible = false;
        continue;
      }
      flash.mesh.scale.setScalar(flash.size * (FLASH_START + (1 - FLASH_START) * progress));
      flash.mesh.material.opacity = FLASH_OPACITY * (1 - progress);
    }
  }

  private flash(x: number, y: number, z: number, size: number, life: number): void {
    if (size <= 0 || life <= 0) return;
    const flash = this.flashes[this.nextFlash];
    this.nextFlash = (this.nextFlash + 1) % FLASH_POOL;
    flash.age = 0;
    flash.life = life;
    flash.size = size;
    flash.mesh.position.set(x, y, z);
    flash.mesh.scale.setScalar(size * FLASH_START);
    flash.mesh.material.color.copy(this.flashColor);
    flash.mesh.material.opacity = FLASH_OPACITY;
    flash.mesh.visible = true;
  }
}
