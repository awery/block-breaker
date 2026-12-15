import * as THREE from 'three';
import { config } from '../config';
import type { Input } from '../input/input';
import type { Pointer } from '../input/pointer';

const MAX_PITCH = Math.PI / 2 - 0.01;

/** Free-flying debug camera: mouse to look, movement keys to fly. */
export class FlyCamera {
  private yaw = 0;
  private pitch = 0;
  private readonly forward = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly move = new THREE.Vector3();

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly input: Input,
    private readonly pointer: Pointer,
  ) {
    camera.rotation.order = 'YXZ';
  }

  /** Put the camera at `position`, looking at `target`. */
  place(position: THREE.Vector3, target: THREE.Vector3): void {
    this.camera.position.copy(position);
    const direction = target.clone().sub(position).normalize();
    this.yaw = Math.atan2(-direction.x, -direction.z);
    this.pitch = Math.asin(THREE.MathUtils.clamp(direction.y, -1, 1));
    this.applyRotation();
  }

  /** Unit vector the camera is looking along. */
  getDirection(out: THREE.Vector3): THREE.Vector3 {
    return this.camera.getWorldDirection(out);
  }

  /** Runs once per rendered frame with real elapsed time, so flying stays smooth in slow motion. */
  update(frameSeconds: number): void {
    const { speed, fastMultiplier, sensitivity } = config.flyCamera;

    const mouse = this.pointer.consumeDelta();
    this.yaw -= mouse.x * sensitivity;
    this.pitch = THREE.MathUtils.clamp(this.pitch - mouse.y * sensitivity, -MAX_PITCH, MAX_PITCH);
    this.applyRotation();

    const { input } = this;
    const ahead = Number(input.isDown('forward')) - Number(input.isDown('back'));
    const sideways = Number(input.isDown('right')) - Number(input.isDown('left'));
    const climb = Number(input.isDown('up')) - Number(input.isDown('down'));
    if (ahead === 0 && sideways === 0 && climb === 0) return;

    this.camera.getWorldDirection(this.forward);
    this.right.crossVectors(this.forward, this.camera.up).normalize();
    this.move
      .set(0, climb, 0)
      .addScaledVector(this.forward, ahead)
      .addScaledVector(this.right, sideways)
      .normalize();
    const distance = speed * (input.isDown('fast') ? fastMultiplier : 1) * frameSeconds;
    this.camera.position.addScaledVector(this.move, distance);
  }

  private applyRotation(): void {
    this.camera.rotation.set(this.pitch, this.yaw, 0);
  }
}
