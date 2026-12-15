import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { config } from '../config';
import type { Physics } from '../physics/rapier';
import { Block, blocks } from '../world/blocks';
import { explode, type RemovedBlock } from '../world/explosion';
import { meshVolume, type MeshSettings } from '../world/mesher';
import {
  findFloating,
  mergeBoxes,
  padCluster,
  regionAround,
  splitCluster,
  type BlockPosition,
  type Cluster,
  type ClusterBox,
} from '../world/structure';
import type { World } from '../world/world';
import { buildGeometry, currentMeshSettings } from '../world/worldRenderer';
import type { Debris } from './debris';
import type { Particles } from './particles';

/** A resting piece checks the ground under it this often, in steps. */
const ASLEEP_TOUCH_INTERVAL = 8;
/** Blocks are made solid this far around a piece, plus the distance it can move in two steps. */
const TOUCH_MARGIN = 0.6;
/** A piece that has fallen this far below the world is gone. */
const FLOOR = -24;
/** Cell size that never cuts: used to separate a damaged piece into its joined parts. */
const NO_CUT = 1 << 20;
/** Each bit of rubble is lightened or darkened by up to this fraction. */
const COLOR_VARIATION = 0.12;
/** How much the life of one piece can differ from the next, as a fraction either way. */
const LIFE_VARIATION = 0.25;
/** Dust drifts and thins out like smoke: fraction of speed lost per second, and upward pull. */
const DUST_DRAG = 1.6;
const DUST_LIFT = 0.8;

interface Piece {
  cluster: Cluster;
  boxes: ClusterBox[];
  body: RAPIER.RigidBody;
  mesh: THREE.Mesh;
  /** Centre of mass on the cluster's own grid. */
  centre: THREE.Vector3;
  /** Distance from the centre of mass to the furthest corner of the grid. */
  reach: number;
  age: number;
  /** This piece's life as a multiple of the usual, so that a heap of them does not vanish at once. */
  lifeScale: number;
  /** Seconds until it can break on impact again. */
  quiet: number;
  /** A part broken off a larger piece. It no longer breaks on landing, and ends as rubble. */
  fragment: boolean;
  /** Where the corner of the grid was before the last physics step, and after it. */
  previousPosition: THREE.Vector3;
  previousRotation: THREE.Quaternion;
  position: THREE.Vector3;
  rotation: THREE.Quaternion;
  /** Speed going into the last physics step, to tell how hard it hit something. */
  velocityBefore: THREE.Vector3;
}

function between(low: number, high: number): number {
  return low + Math.random() * (high - low);
}

/**
 * Structures that have been cut loose. After an explosion, `collapse` finds what
 * is no longer joined to the ground, takes it out of the world and hands it to
 * the physics engine as a rigid piece that looks the same. A piece that lands
 * hard is crushed where it struck: that side breaks off as smaller parts, and
 * knocks blocks out of whatever it landed on, which may bring down more. The
 * parts lie where they fall for a while and then go to rubble.
 */
export class Wreckage {
  /**
   * Places where a breaking piece struck. The game empties this each step and
   * sets off a small blast at each.
   */
  readonly punches: THREE.Vector3[] = [];

  private readonly pieces: Piece[] = [];
  private readonly group = new THREE.Group();
  /** Mesh colours and shading for this batch of new pieces; read again for each batch. */
  private settings: MeshSettings | null = null;

  private readonly matrix = new THREE.Matrix4();
  private readonly inverse = new THREE.Quaternion();
  private readonly point = new THREE.Vector3();
  private readonly offset = new THREE.Vector3();
  private readonly velocity = new THREE.Vector3();
  private readonly spin = new THREE.Vector3();
  private readonly partVelocity = new THREE.Vector3();
  private readonly centreWorld = new THREE.Vector3();
  private readonly partPosition = new THREE.Vector3();
  private readonly heading = new THREE.Vector3();
  private readonly color = new THREE.Color();
  private readonly dustColor = new THREE.Color();
  private readonly identity = new THREE.Quaternion();
  private readonly removed: RemovedBlock[] = [];

  constructor(
    scene: THREE.Scene,
    private readonly physics: Physics,
    private readonly debris: Debris,
    private readonly dust: Particles,
    private readonly materials: THREE.Material[],
  ) {
    scene.add(this.group);
  }

  /** Called with each group of blocks that comes loose, before it starts to fall. */
  onFall: ((cluster: Cluster) => void) | null = null;

  /** Number of falling or fallen pieces in the world now. */
  get count(): number {
    return this.pieces.length;
  }

  /**
   * Blocks have just been destroyed around a point: cut loose whatever they
   * were holding up. Returns the number of blocks that came away.
   */
  collapse(
    world: World,
    removed: readonly BlockPosition[],
    centreX: number,
    centreY: number,
    centreZ: number,
  ): number {
    if (removed.length === 0) return 0;
    const c = config.collapse;
    const region = regionAround(world, centreX, centreY, centreZ, c.regionSize);
    const clusters = findFloating(world, removed, region);
    if (clusters.length === 0) return 0;

    this.settings = null;
    let total = 0;
    for (const cluster of clusters) {
      total += cluster.count;
      this.onFall?.(cluster);
      this.cutOut(world, cluster);
      const parts = cluster.count > c.maxBlocks ? splitCluster(cluster, c.splitSize) : [cluster];
      for (const part of parts) {
        const position = this.partPosition.set(part.originX, part.originY, part.originZ);
        const centre = centreOfMass(part, this.centreWorld).add(position);
        // Away from the blast along the ground, or any way at all if it was right underneath.
        const away = this.heading.set(centre.x - centreX, 0, centre.z - centreZ);
        if (away.lengthSq() < 0.25) {
          const angle = Math.random() * Math.PI * 2;
          away.set(Math.cos(angle), 0, Math.sin(angle));
        }
        away.normalize();
        // Spinning about the level line across `away` tips the top over in that direction.
        this.spin.set(away.z, 0, -away.x).multiplyScalar(c.topple);
        this.velocity.copy(away).multiplyScalar(c.push);
        this.add(part, position, this.identity, this.velocity, this.spin, false, 0);
      }
    }
    this.trim();
    return total;
  }

  /**
   * An explosion among the pieces: it breaks blocks off those in reach, as it
   * does to the world, and throws the rest outwards.
   */
  blast(centreX: number, centreY: number, centreZ: number, radius: number, power: number): void {
    const c = config.collapse;
    const glassRadiusScale = config.explosion.glassRadiusScale;
    const damageReach = radius * Math.max(1, glassRadiusScale);
    const pushReach = radius * c.blastReach;
    this.settings = null;
    for (let i = this.pieces.length - 1; i >= 0; i--) {
      const piece = this.pieces[i];
      const centre = this.worldCentre(piece, this.centreWorld);
      const distance = Math.hypot(centre.x - centreX, centre.y - centreY, centre.z - centreZ);
      if (distance > Math.max(damageReach, pushReach) + piece.reach) continue;

      // Throw it outwards, harder the nearer the blast is to its middle.
      const strength = c.blastPush * Math.max(0, 1 - distance / (pushReach + piece.reach));
      const linear = piece.body.linvel();
      this.velocity.set(linear.x, linear.y, linear.z);
      if (strength > 0 && distance > 1e-3) {
        this.velocity.x += ((centre.x - centreX) / distance) * strength;
        this.velocity.y += ((centre.y - centreY) / distance) * strength;
        this.velocity.z += ((centre.z - centreZ) / distance) * strength;
      }

      // The blast in the piece's own block grid, where it is just another small world.
      const local = this.point
        .set(centreX, centreY, centreZ)
        .sub(piece.position)
        .applyQuaternion(this.inverse.copy(piece.rotation).invert());
      const { cluster } = piece;
      this.removed.length = 0;
      if (distance <= damageReach + piece.reach) {
        explode(
          {
            getBlock: (x, y, z) =>
              x >= 0 && x < cluster.sizeX && y < cluster.sizeY && z >= 0 && z < cluster.sizeZ
                ? cluster.data[x + cluster.sizeX * (z + cluster.sizeZ * y)]
                : Block.Air,
            setBlock: (x, y, z, block) => {
              cluster.data[x + cluster.sizeX * (z + cluster.sizeZ * y)] = block;
            },
          },
          local.x,
          local.y,
          local.z,
          { radius, power, glassRadiusScale },
          this.removed,
        );
      }
      if (this.removed.length === 0) {
        piece.body.setLinvel(this.velocity, true);
        continue;
      }

      // Rubble from where the blocks really are, then what is left as new pieces.
      for (const block of this.removed) {
        this.point
          .set(block.x + 0.5, block.y + 0.5, block.z + 0.5)
          .applyQuaternion(piece.rotation)
          .add(piece.position);
        block.x = this.point.x - 0.5;
        block.y = this.point.y - 0.5;
        block.z = this.point.z - 0.5;
      }
      this.debris.burst(this.removed, centreX, centreY, centreZ, c.maxRubble);
      cluster.count -= this.removed.length;
      const angular = piece.body.angvel();
      this.spin.set(angular.x, angular.y, angular.z);
      const { position, rotation, fragment, age } = piece;
      this.remove(i);
      if (cluster.count <= 0) continue;
      for (const part of splitCluster(cluster, NO_CUT)) {
        this.offset
          .set(
            part.originX - cluster.originX,
            part.originY - cluster.originY,
            part.originZ - cluster.originZ,
          )
          .applyQuaternion(rotation)
          .add(position);
        this.add(part, this.offset, rotation, this.velocity, this.spin, fragment, age);
      }
    }
  }

  /**
   * Before each physics step: age the pieces, break up the expired ones, and
   * make sure the blocks around the rest are solid to the physics engine.
   */
  beforeStep(world: World, stepSeconds: number): void {
    const { life } = config.collapse;
    this.settings = null;
    for (let i = this.pieces.length - 1; i >= 0; i--) {
      const piece = this.pieces[i];
      piece.age += stepSeconds;
      piece.quiet -= stepSeconds;
      if (piece.position.y < FLOOR) {
        this.remove(i);
        continue;
      }
      if (piece.age >= life * piece.lifeScale) {
        this.shatter(i, null);
        continue;
      }
      piece.previousPosition.copy(piece.position);
      piece.previousRotation.copy(piece.rotation);
      const linear = piece.body.linvel();
      piece.velocityBefore.set(linear.x, linear.y, linear.z);
      // A piece at rest only needs to keep the ground it lies on.
      if (piece.body.isSleeping() && (this.physics.tick + i) % ASLEEP_TOUCH_INTERVAL !== 0)
        continue;
      this.touch(world, piece, stepSeconds);
    }
    this.trim();
  }

  /** After each physics step: note where every piece has got to, and break those that hit hard. */
  afterStep(stepSeconds: number): void {
    const { breakSpeed } = config.collapse;
    const fall = config.physics.gravity * stepSeconds;
    this.settings = null;
    for (let i = this.pieces.length - 1; i >= 0; i--) {
      const piece = this.pieces[i];
      const translation = piece.body.translation();
      const rotation = piece.body.rotation();
      piece.position.set(translation.x, translation.y, translation.z);
      piece.rotation.set(rotation.x, rotation.y, rotation.z, rotation.w);
      if (piece.fragment || piece.quiet > 0) continue;
      // Gravity's own share of the change is not an impact.
      const linear = piece.body.linvel();
      const before = piece.velocityBefore;
      const jolt = Math.hypot(linear.x - before.x, linear.y - before.y + fall, linear.z - before.z);
      if (jolt > breakSpeed) this.shatter(i, before);
    }
    this.trim();
  }

  /** Draw every piece part way between its last two positions. */
  render(alpha: number): void {
    for (const piece of this.pieces) {
      piece.mesh.position.lerpVectors(piece.previousPosition, piece.position, alpha);
      piece.mesh.quaternion.slerpQuaternions(piece.previousRotation, piece.rotation, alpha);
    }
  }

  /** Remove every piece, for when the world is replaced. */
  clear(): void {
    for (let i = this.pieces.length - 1; i >= 0; i--) this.remove(i);
    this.punches.length = 0;
  }

  /** Take a cluster's blocks out of the world. */
  private cutOut(world: World, cluster: Cluster): void {
    const { sizeX, sizeY, sizeZ, data } = cluster;
    let index = 0;
    for (let y = 0; y < sizeY; y++) {
      for (let z = 0; z < sizeZ; z++) {
        for (let x = 0; x < sizeX; x++, index++) {
          if (data[index] === Block.Air) continue;
          const worldX = cluster.originX + x;
          const worldY = cluster.originY + y;
          const worldZ = cluster.originZ + z;
          world.setBlock(worldX, worldY, worldZ, Block.Air);
          this.physics.forgetBlock(world, worldX, worldY, worldZ);
        }
      }
    }
  }

  /**
   * Put a cluster into the world as a piece, or as rubble if it is too small to
   * be worth a body. `position` and `rotation` place the corner of its grid;
   * `velocity` is that of its centre of mass.
   */
  private add(
    cluster: Cluster,
    position: THREE.Vector3,
    rotation: THREE.Quaternion,
    velocity: THREE.Vector3,
    spin: THREE.Vector3,
    fragment: boolean,
    age: number,
  ): void {
    if (cluster.count < config.collapse.minBlocks) {
      this.crumble(cluster, position, rotation, velocity);
      return;
    }
    const boxes = mergeBoxes(cluster);
    const body = this.physics.createPiece(position, rotation, boxes, velocity, spin);

    this.settings ??= currentMeshSettings();
    const { sizeX, sizeY, sizeZ } = cluster;
    const data = meshVolume(
      padCluster(cluster),
      sizeX,
      sizeY,
      sizeZ,
      cluster.originX,
      cluster.originY,
      cluster.originZ,
      this.settings,
    );
    const middle = new THREE.Vector3(sizeX / 2, sizeY / 2, sizeZ / 2);
    const mesh = new THREE.Mesh(
      buildGeometry(data, new THREE.Sphere(middle, middle.length())),
      this.materials,
    );
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.position.copy(position);
    mesh.quaternion.copy(rotation);
    this.group.add(mesh);

    const centre = centreOfMass(cluster, new THREE.Vector3());
    const reach = Math.hypot(
      Math.max(centre.x, sizeX - centre.x),
      Math.max(centre.y, sizeY - centre.y),
      Math.max(centre.z, sizeZ - centre.z),
    );
    this.pieces.push({
      cluster,
      boxes,
      body,
      mesh,
      centre,
      reach,
      age,
      lifeScale: 1 + between(-LIFE_VARIATION, LIFE_VARIATION),
      quiet: config.collapse.breakGrace,
      fragment,
      previousPosition: position.clone(),
      previousRotation: rotation.clone(),
      position: position.clone(),
      rotation: rotation.clone(),
      velocityBefore: velocity.clone(),
    });
  }

  private remove(index: number): void {
    const [piece] = this.pieces.splice(index, 1);
    this.physics.removeBody(piece.body);
    this.group.remove(piece.mesh);
    piece.mesh.geometry.dispose();
  }

  /** When there are more pieces than allowed, the oldest go to rubble. */
  private trim(): void {
    const most = Math.max(1, Math.round(config.collapse.maxPieces));
    while (this.pieces.length > most) {
      let oldest = 0;
      for (let i = 1; i < this.pieces.length; i++) {
        if (this.pieces[i].age > this.pieces[oldest].age) oldest = i;
      }
      const piece = this.pieces[oldest];
      const linear = piece.body.linvel();
      this.velocity.set(linear.x, linear.y, linear.z);
      this.remove(oldest);
      this.crumble(piece.cluster, piece.position, piece.rotation, this.velocity);
    }
  }

  /**
   * Break a piece. `impact` is the speed it was moving at when it struck
   * something: the side that struck is crushed into parts, which knock blocks
   * out of what they hit, and the rest carries on in one piece. With no impact
   * the piece is breaking up of old age, and all of it goes: a whole piece into
   * parts, a part into rubble.
   */
  private shatter(index: number, impact: THREE.Vector3 | null): void {
    const c = config.collapse;
    const piece = this.pieces[index];
    const { cluster, position, rotation, age } = piece;
    const linear = piece.body.linvel();
    const angular = piece.body.angvel();
    const velocity = this.velocity.set(linear.x, linear.y, linear.z);
    const spin = this.spin.set(angular.x, angular.y, angular.z);
    const centre = this.worldCentre(piece, new THREE.Vector3());
    this.remove(index);

    const size = Math.max(2, Math.round(c.pieceSize));
    const parts = piece.fragment
      ? []
      : splitCluster(
          cluster,
          size,
          Math.floor(Math.random() * size),
          Math.floor(Math.random() * size),
          Math.floor(Math.random() * size),
        );
    if (parts.length < 2) {
      this.crumble(cluster, position, rotation, velocity);
      return;
    }

    /** Put part of this piece into the world, moving as it did when it was part of the whole. */
    const release = (part: Cluster, fragment: boolean, partAge: number): void => {
      const partPosition = this.partPosition
        .set(
          part.originX - cluster.originX,
          part.originY - cluster.originY,
          part.originZ - cluster.originZ,
        )
        .applyQuaternion(rotation)
        .add(position);
      const partCentre = centreOfMass(part, this.point).applyQuaternion(rotation).add(partPosition);
      const arm = this.offset.copy(partCentre).sub(centre);
      const partVelocity = this.partVelocity.copy(spin).cross(arm).add(velocity);
      // Broken parts drift away from the middle.
      const spread = arm.length();
      if (fragment && spread > 1e-3) {
        partVelocity.addScaledVector(arm, (c.scatter * Math.random()) / spread);
      }
      this.add(part, partPosition, rotation, partVelocity, spin, fragment, partAge);
    };

    const heading = impact && impact.lengthSq() > 0 ? this.heading.copy(impact).normalize() : null;
    if (!heading) {
      for (const part of parts) release(part, true, 0);
      return;
    }

    // How far along the way it was going each part is: the furthest are the ones that struck.
    const depths = parts.map((part) =>
      centreOfMass(part, this.point)
        .add(
          this.offset.set(
            part.originX - cluster.originX,
            part.originY - cluster.originY,
            part.originZ - cluster.originZ,
          ),
        )
        .applyQuaternion(rotation)
        .add(position)
        .dot(heading),
    );
    const front = Math.max(...depths);
    const struck: { depth: number; part: Cluster }[] = [];
    parts.forEach((part, i) => {
      if (depths[i] <= front - size) return;
      struck.push({ depth: depths[i], part });
      // Take the crushed part out of the piece it came from.
      const dx = part.originX - cluster.originX;
      const dy = part.originY - cluster.originY;
      const dz = part.originZ - cluster.originZ;
      let cell = 0;
      for (let y = 0; y < part.sizeY; y++) {
        for (let z = 0; z < part.sizeZ; z++) {
          for (let x = 0; x < part.sizeX; x++, cell++) {
            if (part.data[cell] === Block.Air) continue;
            cluster.data[x + dx + cluster.sizeX * (z + dz + cluster.sizeZ * (y + dy))] = Block.Air;
          }
        }
      }
      cluster.count -= part.count;
    });

    // Knock blocks out of whatever the leading parts landed on.
    struck.sort((a, b) => b.depth - a.depth);
    const punches = c.punchRadius > 0 ? Math.max(0, Math.round(c.maxPunches)) : 0;
    for (const { part } of struck.slice(0, punches)) {
      if (part.count < c.minBlocks) continue;
      const at = centreOfMass(part, new THREE.Vector3())
        .add(
          this.offset.set(
            part.originX - cluster.originX,
            part.originY - cluster.originY,
            part.originZ - cluster.originZ,
          ),
        )
        .applyQuaternion(rotation)
        .add(position)
        .addScaledVector(heading, size * 0.5);
      this.punches.push(at);
    }
    for (const { part } of struck) release(part, true, 0);
    // What is left stays whole, wherever it is still joined up.
    if (cluster.count > 0) {
      for (const rest of splitCluster(cluster, NO_CUT)) release(rest, false, age);
    }
  }

  /** Replace a cluster with loose rubble: some of its blocks, each as one bit. */
  private crumble(
    cluster: Cluster,
    position: THREE.Vector3,
    rotation: THREE.Quaternion,
    velocity: THREE.Vector3,
  ): void {
    const c = config.collapse;
    const d = config.debris;
    const bits = Math.min(
      cluster.count,
      Math.round(c.maxRubble),
      Math.max(Math.round(c.minBlocks), Math.ceil(cluster.count * c.rubbleShare)),
    );
    if (bits <= 0) return;
    // A puff of dust for every few bits covers the change from blocks to rubble.
    const puffEvery = c.dustPuffs > 0 ? Math.max(1, Math.round(bits / c.dustPuffs)) : Infinity;
    let made = 0;
    // Evenly spaced picks through the blocks, from a random start.
    const stride = cluster.count / bits;
    let next = Math.random() * stride;
    let seen = 0;
    const { sizeX, sizeY, sizeZ, data } = cluster;
    let index = 0;
    for (let y = 0; y < sizeY; y++) {
      for (let z = 0; z < sizeZ; z++) {
        for (let x = 0; x < sizeX; x++, index++) {
          const block = data[index];
          if (block === Block.Air) continue;
          if (seen++ < next) continue;
          next += stride;
          const at = this.point
            .set(x + 0.5, y + 0.5, z + 0.5)
            .applyQuaternion(rotation)
            .add(position);
          this.color
            .set(blocks[block].debrisColor)
            .multiplyScalar(1 + between(-COLOR_VARIATION, COLOR_VARIATION));
          this.debris.spawn(
            at.x,
            at.y,
            at.z,
            velocity.x + between(-c.scatter, c.scatter),
            velocity.y + between(0, c.scatter),
            velocity.z + between(-c.scatter, c.scatter),
            between(d.minSize, Math.max(d.minSize, d.maxSize)),
            this.color,
            between(d.minLife, Math.max(d.minLife, d.maxLife)),
          );
          if (made++ % puffEvery !== 0) continue;
          this.dust.spawn({
            x: at.x,
            y: at.y,
            z: at.z,
            velocityX: velocity.x * 0.3 + between(-c.scatter, c.scatter),
            velocityY: between(0, c.scatter),
            velocityZ: velocity.z * 0.3 + between(-c.scatter, c.scatter),
            color: this.dustColor
              .set(config.fx.dustTint)
              .lerp(this.color, 1 - config.fx.dustTintAmount),
            size: c.dustSize * between(0.7, 1.3),
            life: c.dustLife * between(0.7, 1.3),
            growth: c.dustGrowth,
            gravity: -DUST_LIFT,
            drag: DUST_DRAG,
          });
        }
      }
    }
  }

  /** Where a piece's centre of mass is in the world. */
  private worldCentre(piece: Piece, out: THREE.Vector3): THREE.Vector3 {
    return out.copy(piece.centre).applyQuaternion(piece.rotation).add(piece.position);
  }

  /** Make the world's blocks solid wherever a piece is, or is about to be. */
  private touch(world: World, piece: Piece, stepSeconds: number): void {
    const angular = piece.body.angvel();
    const speed =
      piece.velocityBefore.length() + Math.hypot(angular.x, angular.y, angular.z) * piece.reach;
    const margin = TOUCH_MARGIN + speed * stepSeconds * 2;
    const e = this.matrix.makeRotationFromQuaternion(piece.rotation).elements;
    const { x: baseX, y: baseY, z: baseZ } = piece.position;
    for (const box of piece.boxes) {
      const halfX = box.sizeX / 2;
      const halfY = box.sizeY / 2;
      const halfZ = box.sizeZ / 2;
      const localX = box.x + halfX;
      const localY = box.y + halfY;
      const localZ = box.z + halfZ;
      // The box, turned with the piece, fits inside this upright one.
      const centreX = baseX + e[0] * localX + e[4] * localY + e[8] * localZ;
      const centreY = baseY + e[1] * localX + e[5] * localY + e[9] * localZ;
      const centreZ = baseZ + e[2] * localX + e[6] * localY + e[10] * localZ;
      const reachX = Math.abs(e[0]) * halfX + Math.abs(e[4]) * halfY + Math.abs(e[8]) * halfZ;
      const reachY = Math.abs(e[1]) * halfX + Math.abs(e[5]) * halfY + Math.abs(e[9]) * halfZ;
      const reachZ = Math.abs(e[2]) * halfX + Math.abs(e[6]) * halfY + Math.abs(e[10]) * halfZ;
      this.physics.touchBox(
        world,
        centreX - reachX - margin,
        centreY - reachY - margin,
        centreZ - reachZ - margin,
        centreX + reachX + margin,
        centreY + reachY + margin,
        centreZ + reachZ + margin,
      );
    }
  }
}

/** The centre of a cluster's blocks, counting each the same, on the cluster's own grid. */
function centreOfMass(cluster: Cluster, out: THREE.Vector3): THREE.Vector3 {
  const { sizeX, sizeY, sizeZ, data } = cluster;
  let sumX = 0;
  let sumY = 0;
  let sumZ = 0;
  let count = 0;
  let index = 0;
  for (let y = 0; y < sizeY; y++) {
    for (let z = 0; z < sizeZ; z++) {
      for (let x = 0; x < sizeX; x++, index++) {
        if (data[index] === Block.Air) continue;
        sumX += x;
        sumY += y;
        sumZ += z;
        count++;
      }
    }
  }
  const scale = count > 0 ? 1 / count : 0;
  return out.set(sumX * scale + 0.5, sumY * scale + 0.5, sumZ * scale + 0.5);
}
