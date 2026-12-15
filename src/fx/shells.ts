import * as THREE from 'three';
import { weaponConfig, type FlyingShell } from '../tank/weapons';

/** Most shells drawn at once. Even the machine gun has only a handful in the air. */
const CAPACITY = 96;
const FORWARD = new THREE.Vector3(0, 0, 1);

/** Draws the shells in flight as bright streaks pointing the way they are going. */
export class ShellTracers {
  private readonly material = new THREE.MeshBasicMaterial({ fog: false });
  private readonly mesh = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    this.material,
    CAPACITY,
  );
  private readonly matrix = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly direction = new THREE.Vector3();
  private readonly rotation = new THREE.Quaternion();
  private readonly scale = new THREE.Vector3();
  private readonly color = new THREE.Color();

  constructor(scene: THREE.Scene) {
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    scene.add(this.mesh);
  }

  /** Draw each shell part way between its last two positions. */
  render(shells: readonly FlyingShell[], alpha: number): void {
    const count = Math.min(shells.length, CAPACITY);
    this.mesh.count = count;
    if (count === 0) return;
    for (let i = 0; i < count; i++) {
      const shell = shells[i];
      const { shellWidth, shellLength, shellColor } = weaponConfig(shell.weapon);
      this.scale.set(shellWidth, shellWidth, shellLength);
      this.mesh.setColorAt(i, this.color.set(shellColor));
      this.position.set(
        shell.previousX + (shell.x - shell.previousX) * alpha,
        shell.previousY + (shell.y - shell.previousY) * alpha,
        shell.previousZ + (shell.z - shell.previousZ) * alpha,
      );
      this.direction.set(shell.velocityX, shell.velocityY, shell.velocityZ).normalize();
      this.rotation.setFromUnitVectors(FORWARD, this.direction);
      this.mesh.setMatrixAt(i, this.matrix.compose(this.position, this.rotation, this.scale));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}
