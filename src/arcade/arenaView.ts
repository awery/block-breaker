import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { config, weaponKeys } from '../config';
import { weaponColors } from '../tank/weapons';
import type { Arena } from './bot';
import type { Crate } from './crates';
import type { Repair } from './repairs';

/** Size of a crate, how high it floats, how far it bobs, and its turns per second. */
const CRATE_SIZE = 1.5;
const CRATE_FLOAT = 1.5;
const CRATE_BOB = 0.25;
const CRATE_SPIN = 0.25;
/** Height and width of the beam of light over a crate, so it can be found from across the arena. */
const BEAM_HEIGHT = 16;
const BEAM_WIDTH = 0.5;
/** Segments round the arena's wall. */
const WALL_SEGMENTS = 128;
/** The colour of a heart, here and on the radar. */
export const REPAIR_COLOR = '#ff3b5c';
/**
 * A heart, drawn in blocks: how many across each row is, from the top down
 * (the top row is two bumps), the size of a block of it, and how thick it is.
 */
const HEART_ROWS = [2, 7, 7, 5, 3, 1];
const HEART_BLOCK = 0.3;
const HEART_DEPTH = 0.7;
/** How high a heart floats, its turns per second, its beats per second and how much it swells with each. */
const HEART_FLOAT = 1.9;
const HEART_SPIN = 0.4;
const HEART_BEAT = 1.6;
const HEART_SWELL = 0.14;
/** A heart about to go blinks for its last seconds, this many times a second. */
const HEART_WARNING = 4;
const HEART_BLINK = 5;

function heartGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const row = (across: number, middle: number, down: number): void => {
    const part = new THREE.BoxGeometry(across * HEART_BLOCK, HEART_BLOCK, HEART_DEPTH);
    part.translate(middle * HEART_BLOCK, ((HEART_ROWS.length - 1) / 2 - down) * HEART_BLOCK, 0);
    parts.push(part);
  };
  HEART_ROWS.forEach((across, down) => {
    if (down > 0) return row(across, 0, down);
    // The top row: a bump on each side of the notch.
    row(across, -1.5, down);
    row(across, 1.5, down);
  });
  const merged = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return merged;
}

const WALL_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const WALL_FRAGMENT = /* glsl */ `
  uniform vec3 color;
  uniform float opacity;
  uniform float time;
  uniform float posts;
  uniform float rails;
  varying vec2 vUv;
  void main() {
    // A fence of light: thin posts that drift slowly round, rails across them, and a
    // faint sheet between. Full strength over the land, which rises and falls along the
    // wall, and fading out above it.
    float fade = 1.0 - smoothstep(0.45, 1.0, vUv.y);
    float post = step(0.86, fract(vUv.x * posts + time * 0.05));
    float rail = step(0.9, fract(vUv.y * rails));
    float lines = max(post, rail);
    gl_FragColor = vec4(color, opacity * fade * (0.16 + 0.84 * lines));
    #include <colorspace_fragment>
  }
`;

/** How far below the village's ground the wall starts, in blocks. */
const WALL_DEPTH = 14;
/** Blocks between the posts of the arena's wall, and between its rails. */
const POST_SPACING = 4;
const RAIL_SPACING = 5;

/**
 * What the arcade mode adds to the world: a wall of light round the arena,
 * the crates of special weapons lying in it, and the hearts that destroyed
 * tanks leave behind.
 */
export class ArenaView {
  private readonly group = new THREE.Group();
  private readonly wallMaterial = new THREE.ShaderMaterial({
    uniforms: {
      color: { value: new THREE.Color() },
      opacity: { value: 0 },
      time: { value: 0 },
      posts: { value: 1 },
      rails: { value: 1 },
    },
    vertexShader: WALL_VERTEX,
    fragmentShader: WALL_FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  private wall: THREE.Mesh | null = null;
  private wallRadius = 0;
  private wallHeight = 0;
  private readonly crateGeometry = new THREE.BoxGeometry(CRATE_SIZE, CRATE_SIZE, CRATE_SIZE);
  private readonly beamGeometry = new THREE.BoxGeometry(BEAM_WIDTH, BEAM_HEIGHT, BEAM_WIDTH);
  private readonly crateMaterials = new Map<number, [THREE.Material, THREE.Material]>();
  private readonly crates: { box: THREE.Mesh; beam: THREE.Mesh }[] = [];
  private readonly heartGeometry = heartGeometry();
  private readonly heartMaterial = new THREE.MeshLambertMaterial({
    color: REPAIR_COLOR,
    emissive: REPAIR_COLOR,
    emissiveIntensity: 0.5,
  });
  private readonly hearts: THREE.Mesh[] = [];
  private time = 0;

  constructor(private readonly scene: THREE.Scene) {
    this.group.visible = false;
    scene.add(this.group);
    // Slightly after everything solid, so the wall does not hide what stands in it.
    this.group.renderOrder = 1;
  }

  /** Show the arena, or put it away with null. */
  show(arena: Arena | null): void {
    this.group.visible = arena !== null;
    if (!arena) return;
    const { wallHeight } = config.arcade;
    if (!this.wall || this.wallRadius !== arena.radius || this.wallHeight !== wallHeight) {
      if (this.wall) {
        this.group.remove(this.wall);
        this.wall.geometry.dispose();
      }
      this.wallRadius = arena.radius;
      this.wallHeight = wallHeight;
      this.wall = new THREE.Mesh(
        new THREE.CylinderGeometry(arena.radius, arena.radius, wallHeight, WALL_SEGMENTS, 1, true),
        this.wallMaterial,
      );
      this.wall.frustumCulled = false;
      this.group.add(this.wall);
      this.wallMaterial.uniforms.posts.value = Math.round(
        (arena.radius * Math.PI * 2) / POST_SPACING,
      );
      this.wallMaterial.uniforms.rails.value = wallHeight / RAIL_SPACING;
    }
    // From well below the village's ground, so it meets the land where that dips towards the valley.
    this.wall.position.set(arena.x, arena.y - WALL_DEPTH + wallHeight / 2, arena.z);
  }

  /** Draw the crates and hearts there now are. Call every frame with the time since the last. */
  render(crates: readonly Crate[], repairs: readonly Repair[], frameSeconds: number): void {
    if (!this.group.visible) return;
    this.time += frameSeconds;
    const { uniforms } = this.wallMaterial;
    (uniforms.color.value as THREE.Color).set(config.arcade.wallColor);
    uniforms.opacity.value = config.arcade.wallOpacity;
    uniforms.time.value = this.time;

    while (this.crates.length < crates.length) {
      const box = new THREE.Mesh(this.crateGeometry);
      box.castShadow = true;
      const beam = new THREE.Mesh(this.beamGeometry);
      this.group.add(box, beam);
      this.crates.push({ box, beam });
    }
    this.crates.forEach(({ box, beam }, index) => {
      const crate = crates[index];
      box.visible = beam.visible = crate !== undefined;
      if (!crate) return;
      const [paint, glow] = this.materialsFor(crate.weapon);
      box.material = paint;
      beam.material = glow;
      // Each bobs and turns out of step with the others.
      const phase = crate.x * 0.7 + crate.z * 1.3;
      const lift = CRATE_FLOAT + Math.sin(this.time * 2 + phase) * CRATE_BOB;
      box.position.set(crate.x, crate.y + lift, crate.z);
      box.rotation.set(0.6, this.time * CRATE_SPIN * Math.PI * 2 + phase, 0.6);
      beam.position.set(crate.x, crate.y + lift + CRATE_SIZE + BEAM_HEIGHT / 2, crate.z);
    });

    while (this.hearts.length < repairs.length) {
      const heart = new THREE.Mesh(this.heartGeometry, this.heartMaterial);
      heart.castShadow = true;
      this.group.add(heart);
      this.hearts.push(heart);
    }
    this.hearts.forEach((heart, index) => {
      const repair = repairs[index];
      // One that is about to go blinks.
      heart.visible =
        repair !== undefined &&
        (repair.left > HEART_WARNING || Math.sin(this.time * HEART_BLINK * Math.PI * 2) > -0.2);
      if (!repair) return;
      const phase = repair.x * 0.7 + repair.z * 1.3;
      const lift = HEART_FLOAT + Math.sin(this.time * 2 + phase) * CRATE_BOB;
      heart.position.set(repair.x, repair.y + lift, repair.z);
      heart.rotation.y = this.time * HEART_SPIN * Math.PI * 2 + phase;
      // It beats: a quick swell, then rest.
      const beat = Math.max(0, Math.sin(this.time * HEART_BEAT * Math.PI * 2 + phase));
      heart.scale.setScalar(1 + HEART_SWELL * beat ** 4);
    });
  }

  dispose(): void {
    this.scene.remove(this.group);
    this.wall?.geometry.dispose();
    this.wallMaterial.dispose();
    this.crateGeometry.dispose();
    this.beamGeometry.dispose();
    this.heartGeometry.dispose();
    this.heartMaterial.dispose();
    for (const materials of this.crateMaterials.values()) {
      for (const material of materials) material.dispose();
    }
  }

  private materialsFor(weapon: number): [THREE.Material, THREE.Material] {
    let materials = this.crateMaterials.get(weapon);
    if (!materials) {
      const color = weaponColors[weaponKeys[weapon]];
      materials = [
        new THREE.MeshLambertMaterial({ color, emissive: color, emissiveIntensity: 0.35 }),
        new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity: 0.35,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      ];
      this.crateMaterials.set(weapon, materials);
    }
    return materials;
  }
}
