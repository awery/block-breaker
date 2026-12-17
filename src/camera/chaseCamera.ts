import * as THREE from 'three';
import { config } from '../config';
import type { Pointer } from '../input/pointer';
import { angleDelta, DEG } from '../util/angles';
import { blocks } from '../world/blocks';
import { raycastVoxels, type LineTest } from '../world/raycast';
import type { World } from '../world/world';

/** The camera never comes closer to its pivot than this, even when squeezed against a wall. */
const MIN_CAMERA_DISTANCE = 1;

/** The camera passes through foliage instead of jumping forward every time a tree is behind the tank. */
function blocksCamera(block: number): boolean {
  return blocks[block].obstructs;
}

/** Where the gun points, for a camera that stays behind it. */
export interface GunHeading {
  /** Compass direction of the barrel, tank convention: 0 looks down +Z. */
  yaw: number;
  /** Barrel elevation above the hull, in radians. */
  pitch: number;
}

/**
 * Third-person camera. It orbits a point above the tank: the mouse turns the
 * view, the wheel changes the distance, and terrain between the tank and the
 * camera pulls the camera in. The crosshair in the middle of the screen is what
 * the tank aims at. With keyboard aim it is the other way round: the camera
 * settles behind wherever the gun points.
 */
export class ChaseCamera {
  /** Direction the view looks along; same convention as a three.js camera (yaw 0 looks down -Z). */
  private yaw = 0;
  private pitch = 0;
  private wantedDistance = config.chaseCamera.distance;
  private distance = config.chaseCamera.distance;
  private fov = config.render.fov;
  private readonly pivot = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();
  private readonly aim = new THREE.Vector3();
  private readonly toTarget = new THREE.Vector3();

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly pointer: Pointer,
  ) {}

  /**
   * Jump straight behind something at `target` that faces along `facingYaw` (tank
   * convention: 0 looks down +Z). The distance chosen with the wheel goes back to
   * the usual one, unless `keepDistance` is set.
   */
  reset(target: THREE.Vector3, facingYaw: number, keepDistance = false): void {
    const c = config.chaseCamera;
    this.yaw = facingYaw + Math.PI;
    this.pitch = -c.startLookDown * DEG;
    if (!keepDistance) this.wantedDistance = c.distance;
    this.distance = this.wantedDistance;
    this.fov = config.render.fov;
    this.pivot.copy(target).setY(target.y + c.pivotHeight);
  }

  /**
   * Runs once per rendered frame.
   * @param target the tank's drawn position (middle of its underside)
   * @param boosting widens the view a little for a sense of speed
   * @param gun keyboard aim: look along the gun instead of following the mouse
   */
  update(
    frameSeconds: number,
    target: THREE.Vector3,
    world: World,
    boosting: boolean,
    gun: GunHeading | null = null,
  ): void {
    const c = config.chaseCamera;
    const aiming = this.pointer.isButtonDown(2);

    const mouse = this.pointer.consumeDelta();
    if (gun) {
      // Swing round behind the gun, and tip up with the barrel so its target stays in view.
      const ease = 1 - Math.exp(-config.controls.keyAimCameraSharpness * frameSeconds);
      this.yaw += angleDelta(this.yaw, gun.yaw + Math.PI) * ease;
      const wantedPitch = THREE.MathUtils.clamp(
        gun.pitch - c.startLookDown * DEG,
        -c.maxLookDown * DEG,
        c.maxLookUp * DEG,
      );
      this.pitch += (wantedPitch - this.pitch) * ease;
    } else {
      // Look direction from the mouse.
      const sensitivity = c.sensitivity * (aiming ? c.aimSensitivityScale : 1);
      this.yaw -= mouse.x * sensitivity;
      this.pitch = THREE.MathUtils.clamp(
        this.pitch - mouse.y * sensitivity,
        -c.maxLookDown * DEG,
        c.maxLookUp * DEG,
      );
    }

    // Distance from the wheel.
    this.wantedDistance = THREE.MathUtils.clamp(
      this.wantedDistance * (1 + c.zoomStep * this.pointer.consumeWheel()),
      c.minDistance,
      c.maxDistance,
    );

    // Follow the tank, smoothing out its small bumps.
    const follow = 1 - Math.exp(-c.followSharpness * frameSeconds);
    this.pivot.x += (target.x - this.pivot.x) * follow;
    this.pivot.y += (target.y + c.pivotHeight - this.pivot.y) * follow;
    this.pivot.z += (target.z - this.pivot.z) * follow;

    const cosPitch = Math.cos(this.pitch);
    this.forward.set(
      -Math.sin(this.yaw) * cosPitch,
      Math.sin(this.pitch),
      -Math.cos(this.yaw) * cosPitch,
    );

    // Pull in at once if something is in the way; ease back out when it clears.
    const hit = raycastVoxels(
      world,
      this.pivot.x,
      this.pivot.y,
      this.pivot.z,
      -this.forward.x,
      -this.forward.y,
      -this.forward.z,
      this.wantedDistance + c.collisionMargin,
      blocksCamera,
    );
    const allowed = hit
      ? Math.max(MIN_CAMERA_DISTANCE, hit.distance - c.collisionMargin)
      : this.wantedDistance;
    if (allowed < this.distance) this.distance = allowed;
    else {
      this.distance +=
        (allowed - this.distance) * (1 - Math.exp(-c.distanceSharpness * frameSeconds));
    }

    this.camera.position.copy(this.pivot).addScaledVector(this.forward, -this.distance);
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');

    const wantedFov = aiming ? c.aimFov : config.render.fov + (boosting ? c.boostFov : 0);
    this.fov += (wantedFov - this.fov) * (1 - Math.exp(-c.fovSharpness * frameSeconds));
    if (Math.abs(this.camera.fov - this.fov) > 0.01) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
  }

  /**
   * The point in the world under the crosshair. The search starts level with
   * `from` (the tank), so things between the camera and the tank are ignored.
   * With nothing under the crosshair it is a point on the line of sight
   * `skyAimDistance` beyond the tank. `meets` says what there is to aim at
   * besides blocks: other tanks.
   */
  getAimPoint(world: World, from: THREE.Vector3, meets: LineTest | null = null): THREE.Vector3 {
    const c = config.chaseCamera;
    const eye = this.camera.position;
    const skip = Math.max(0, this.toTarget.copy(from).sub(eye).dot(this.forward));
    const startX = eye.x + this.forward.x * skip;
    const startY = eye.y + this.forward.y * skip;
    const startZ = eye.z + this.forward.z * skip;
    const hit = raycastVoxels(
      world,
      startX,
      startY,
      startZ,
      this.forward.x,
      this.forward.y,
      this.forward.z,
      c.maxAimDistance,
    );
    const reach = hit ? hit.distance : c.maxAimDistance;
    const met = meets
      ? meets(
          startX,
          startY,
          startZ,
          startX + this.forward.x * reach,
          startY + this.forward.y * reach,
          startZ + this.forward.z * reach,
        )
      : null;
    // Looking at the sky: somewhere on the line of sight for the gun to be laid on.
    let distance = hit ? hit.distance : c.skyAimDistance;
    if (met !== null) distance = met * reach;
    return this.aim.set(
      startX + this.forward.x * distance,
      startY + this.forward.y * distance,
      startZ + this.forward.z * distance,
    );
  }
}
