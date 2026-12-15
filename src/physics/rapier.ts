import type RAPIER from '@dimforge/rapier3d-compat';
import { config } from '../config';
import { blocks } from '../world/blocks';
import type { World } from '../world/world';

type Rapier = typeof RAPIER;

/** Collision groups: what a collider is, and what it collides with. */
const WORLD = 1;
const DEBRIS = 2;
const TANK = 4;
const PIECE = 8;
function groups(is: number, hits: number): number {
  return (is << 16) | hits;
}

/** How often stale block colliders are looked for, in steps. */
const SWEEP_INTERVAL = 15;
/** Reach, in blocks either side, of the blocks given colliders around a loose body. */
const TOUCH_REACH = 1;
/** A tank that moves further than this in one step was teleported, not driven. */
const TELEPORT_DISTANCE = 4;

interface BlockCollider {
  collider: RAPIER.Collider;
  /** Step on which something loose was last near this block. */
  touched: number;
}

/** A box that is part of a falling piece: its corner and size, in the piece's own block grid. */
export interface PieceBox {
  x: number;
  y: number;
  z: number;
  sizeX: number;
  sizeY: number;
  sizeZ: number;
}

interface Vector {
  x: number;
  y: number;
  z: number;
}

/**
 * The rigid-body world, for loose things only: rubble and falling pieces of
 * structure. The voxel world itself is not in it. Blocks get a collision box only
 * while something loose is next to them (see `touch`), so the engine never
 * holds more than a few thousand of the world's millions of blocks.
 */
export class Physics {
  /** Load the physics engine. It is a large download, so this is done while the world builds. */
  static async create(): Promise<Physics> {
    const rapier = (await import('@dimforge/rapier3d-compat')).default;
    await rapier.init();
    return new Physics(rapier);
  }

  readonly world: RAPIER.World;
  /** Steps taken so far. */
  tick = 0;
  private readonly blockColliders = new Map<number, BlockCollider>();
  private readonly tankBody: RAPIER.RigidBody;
  private tankCollider: RAPIER.Collider | null = null;
  private readonly ray: RAPIER.Ray;

  private constructor(readonly rapier: Rapier) {
    this.world = new rapier.World({ x: 0, y: -config.physics.gravity, z: 0 });
    this.tankBody = this.world.createRigidBody(rapier.RigidBodyDesc.kinematicPositionBased());
    this.ray = new rapier.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
    this.rebuildTank();
  }

  /** Number of blocks that currently have a collision box. */
  get blockColliderCount(): number {
    return this.blockColliders.size;
  }

  /** A loose cube. `halfSize` is half its edge length. */
  createDebris(
    x: number,
    y: number,
    z: number,
    halfSize: number,
    velocityX: number,
    velocityY: number,
    velocityZ: number,
    spinX: number,
    spinY: number,
    spinZ: number,
  ): RAPIER.RigidBody {
    const { rapier } = this;
    const d = config.debris;
    const body = this.world.createRigidBody(
      rapier.RigidBodyDesc.dynamic()
        .setTranslation(x, y, z)
        .setLinvel(velocityX, velocityY, velocityZ)
        .setAngvel({ x: spinX, y: spinY, z: spinZ }),
    );
    this.world.createCollider(
      rapier.ColliderDesc.cuboid(halfSize, halfSize, halfSize)
        .setRestitution(d.restitution)
        .setFriction(d.friction)
        .setCollisionGroups(
          groups(DEBRIS, WORLD | TANK | PIECE | (d.collideWithEachOther ? DEBRIS : 0)),
        ),
      body,
    );
    return body;
  }

  /**
   * Turn an old piece of rubble into a new one, somewhere else. Much cheaper
   * than removing its body and making another.
   */
  reuseDebris(
    body: RAPIER.RigidBody,
    x: number,
    y: number,
    z: number,
    halfSize: number,
    velocityX: number,
    velocityY: number,
    velocityZ: number,
    spinX: number,
    spinY: number,
    spinZ: number,
  ): void {
    const d = config.debris;
    const collider = body.collider(0);
    collider.setHalfExtents({ x: halfSize, y: halfSize, z: halfSize });
    collider.setRestitution(d.restitution);
    collider.setFriction(d.friction);
    collider.setCollisionGroups(
      groups(DEBRIS, WORLD | TANK | PIECE | (d.collideWithEachOther ? DEBRIS : 0)),
    );
    body.setTranslation({ x, y, z }, true);
    body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
    body.setLinvel({ x: velocityX, y: velocityY, z: velocityZ }, true);
    body.setAngvel({ x: spinX, y: spinY, z: spinZ }, true);
  }

  /**
   * A falling piece of structure: one body made of boxes. `position` and
   * `rotation` place the corner of the piece's block grid; the boxes are given
   * on that grid.
   */
  createPiece(
    position: Vector,
    rotation: { x: number; y: number; z: number; w: number },
    boxes: readonly PieceBox[],
    velocity: Vector,
    spin: Vector,
  ): RAPIER.RigidBody {
    const { rapier } = this;
    const c = config.collapse;
    const body = this.world.createRigidBody(
      rapier.RigidBodyDesc.dynamic()
        .setTranslation(position.x, position.y, position.z)
        .setRotation(rotation),
    );
    const collisionGroups = groups(PIECE, WORLD | TANK | PIECE | DEBRIS);
    for (const box of boxes) {
      this.world.createCollider(
        rapier.ColliderDesc.cuboid(box.sizeX / 2, box.sizeY / 2, box.sizeZ / 2)
          .setTranslation(box.x + box.sizeX / 2, box.y + box.sizeY / 2, box.z + box.sizeZ / 2)
          .setRestitution(c.restitution)
          .setFriction(c.friction)
          .setCollisionGroups(collisionGroups),
        body,
      );
    }
    // Set once the boxes are on: the speed is that of the centre of mass, which they decide.
    body.setLinvel(velocity, true);
    body.setAngvel(spin, true);
    return body;
  }

  /**
   * How far along a line the first falling piece is, or null if there is none
   * within `distance`. The direction must be a unit vector.
   */
  castPieces(from: Vector, direction: Vector, distance: number): number | null {
    const { origin, dir } = this.ray;
    origin.x = from.x;
    origin.y = from.y;
    origin.z = from.z;
    dir.x = direction.x;
    dir.y = direction.y;
    dir.z = direction.z;
    const hit = this.world.castRay(this.ray, distance, true, undefined, groups(WORLD, PIECE));
    return hit ? hit.timeOfImpact : null;
  }

  removeBody(body: RAPIER.RigidBody): void {
    this.world.removeRigidBody(body);
  }

  /**
   * Give the solid blocks around a point collision boxes, and take them away
   * from any that have since been destroyed. Call this every step or so for each
   * piece of rubble, with its position; blocks nothing has touched for a while
   * lose their boxes again.
   */
  touch(voxels: World, x: number, y: number, z: number): void {
    const centreX = Math.floor(x);
    const centreY = Math.floor(y);
    const centreZ = Math.floor(z);
    for (let blockY = centreY - TOUCH_REACH; blockY <= centreY + TOUCH_REACH; blockY++) {
      // One layer of the bedrock below the world is enough of a floor.
      if (blockY < -1 || blockY >= voxels.sizeY) continue;
      for (let blockZ = centreZ - TOUCH_REACH; blockZ <= centreZ + TOUCH_REACH; blockZ++) {
        if (blockZ < 0 || blockZ >= voxels.sizeZ) continue;
        for (let blockX = centreX - TOUCH_REACH; blockX <= centreX + TOUCH_REACH; blockX++) {
          if (blockX < 0 || blockX >= voxels.sizeX) continue;
          const key = ((blockY + 1) * voxels.sizeZ + blockZ) * voxels.sizeX + blockX;
          const existing = this.blockColliders.get(key);
          // Rubble falls through foliage, as the tank drives through it.
          const solid = blocks[voxels.getBlock(blockX, blockY, blockZ)].obstructs;
          if (solid) {
            if (existing) existing.touched = this.tick;
            else this.addBlock(key, blockX, blockY, blockZ);
          } else if (existing) {
            this.world.removeCollider(existing.collider, true);
            this.blockColliders.delete(key);
          }
        }
      }
    }
  }

  /**
   * Give every solid block that overlaps a box collision boxes, for the larger
   * falling pieces. Unlike `touch` this does not look for destroyed blocks, as
   * most of a large box is air; report those with `forgetBlock`.
   */
  touchBox(
    voxels: World,
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
  ): void {
    const fromX = Math.max(0, Math.floor(minX));
    const fromY = Math.max(-1, Math.floor(minY));
    const fromZ = Math.max(0, Math.floor(minZ));
    const toX = Math.min(voxels.sizeX - 1, Math.floor(maxX));
    const toY = Math.min(voxels.sizeY - 1, Math.floor(maxY));
    const toZ = Math.min(voxels.sizeZ - 1, Math.floor(maxZ));
    for (let blockY = fromY; blockY <= toY; blockY++) {
      for (let blockZ = fromZ; blockZ <= toZ; blockZ++) {
        for (let blockX = fromX; blockX <= toX; blockX++) {
          const block = voxels.getBlock(blockX, blockY, blockZ);
          if (block === 0 || !blocks[block].obstructs) continue;
          const key = ((blockY + 1) * voxels.sizeZ + blockZ) * voxels.sizeX + blockX;
          const existing = this.blockColliders.get(key);
          if (existing) existing.touched = this.tick;
          else this.addBlock(key, blockX, blockY, blockZ);
        }
      }
    }
  }

  /** A block has been destroyed: drop its collision box, and wake whatever rested on it. */
  forgetBlock(voxels: World, x: number, y: number, z: number): void {
    const key = ((y + 1) * voxels.sizeZ + z) * voxels.sizeX + x;
    const existing = this.blockColliders.get(key);
    if (!existing) return;
    this.world.removeCollider(existing.collider, true);
    this.blockColliders.delete(key);
  }

  /** Move the tank's collision box to where the tank is. */
  setTank(
    position: { x: number; y: number; z: number },
    rotation: { x: number; y: number; z: number; w: number },
  ): void {
    const at = this.tankBody.translation();
    const jump = Math.hypot(position.x - at.x, position.y - at.y, position.z - at.z);
    if (jump > TELEPORT_DISTANCE) {
      // Respawned or placed: appear there, without sweeping rubble along the way.
      this.tankBody.setTranslation(position, true);
      this.tankBody.setRotation(rotation, true);
    } else {
      this.tankBody.setNextKinematicTranslation(position);
      this.tankBody.setNextKinematicRotation(rotation);
    }
  }

  /** Size the tank's collision box from the config. Call again if the tank's size changes. */
  rebuildTank(): void {
    const { width, height, length } = config.tank;
    const clearance = Math.min(config.debris.tankClearance, height * 0.5);
    if (this.tankCollider) this.world.removeCollider(this.tankCollider, true);
    this.tankCollider = this.world.createCollider(
      this.rapier.ColliderDesc.cuboid(width / 2, (height - clearance) / 2, length / 2)
        .setTranslation(0, clearance + (height - clearance) / 2, 0)
        .setCollisionGroups(groups(TANK, DEBRIS | PIECE)),
      this.tankBody,
    );
  }

  /** Advance the simulation by one fixed step. */
  step(stepSeconds: number): void {
    this.world.gravity.y = -config.physics.gravity;
    this.world.timestep = stepSeconds;
    this.world.step();
    this.tick++;
    if (this.tick % SWEEP_INTERVAL === 0) this.sweep();
  }

  /** Forget every block's collision box, for when the world is replaced. */
  clearBlocks(): void {
    for (const { collider } of this.blockColliders.values()) {
      this.world.removeCollider(collider, true);
    }
    this.blockColliders.clear();
  }

  private addBlock(key: number, x: number, y: number, z: number): void {
    const collider = this.world.createCollider(
      this.rapier.ColliderDesc.cuboid(0.5, 0.5, 0.5)
        .setTranslation(x + 0.5, y + 0.5, z + 0.5)
        .setFriction(config.debris.friction)
        .setCollisionGroups(groups(WORLD, DEBRIS | PIECE)),
    );
    this.blockColliders.set(key, { collider, touched: this.tick });
  }

  private sweep(): void {
    const oldest = this.tick - config.physics.colliderIdleSteps;
    for (const [key, entry] of this.blockColliders) {
      if (entry.touched >= oldest) continue;
      this.world.removeCollider(entry.collider, true);
      this.blockColliders.delete(key);
    }
  }
}
