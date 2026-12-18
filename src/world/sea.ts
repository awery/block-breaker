import * as THREE from 'three';
import { config } from '../config';
import type { World } from './world';

/** Side of the sheet of water, in blocks: far past the edge of any world, to where the fog hides it. */
const SIZE = 6000;

/**
 * The sea: one flat, see-through sheet at the height of the world's water
 * level, hidden wherever the land stands above it. It reaches well beyond the
 * world's edge, so from the shore the water runs to the horizon.
 */
export class Sea {
  private readonly material = new THREE.MeshLambertMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  private readonly mesh: THREE.Mesh;

  constructor(scene: THREE.Scene) {
    const geometry = new THREE.PlaneGeometry(SIZE, SIZE);
    geometry.rotateX(-Math.PI / 2);
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.receiveShadow = true;
    this.mesh.visible = false;
    // Before glass, smoke and everything else see-through, all of which is above it.
    this.mesh.renderOrder = -1;
    this.mesh.matrixAutoUpdate = false;
    scene.add(this.mesh);
    this.applyConfig();
  }

  /** Lay the water over a world, or put it away for a world that has none. */
  setWorld(world: World): void {
    this.mesh.visible = world.waterLevel > 0;
    this.mesh.position.set(world.sizeX / 2, world.waterLevel, world.sizeZ / 2);
    this.mesh.updateMatrix();
  }

  /** Take the colour and opacity from the config, after a change there. */
  applyConfig(): void {
    this.material.color.set(config.render.waterColor);
    this.material.opacity = config.render.waterOpacity;
  }
}
