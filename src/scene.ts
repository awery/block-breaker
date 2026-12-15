import * as THREE from 'three';
import { config } from './config';

/** Renderer, camera and the sky, fog and lights shared by everything in the world. */
export class GameScene {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly sun = new THREE.DirectionalLight();
  readonly hemisphere = new THREE.HemisphereLight();

  private readonly fog = new THREE.Fog(0xffffff);
  private readonly sky = new THREE.Color();
  private readonly shadowFocus = new THREE.Vector3();
  private readonly sunDirection = new THREE.Vector3();
  private readonly lightRight = new THREE.Vector3();
  private readonly lightUp = new THREE.Vector3();

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: config.render.antialias });
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.camera = new THREE.PerspectiveCamera();
    this.scene.background = this.sky;
    this.scene.fog = this.fog;

    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.05;
    this.scene.add(this.sun, this.sun.target, this.hemisphere);

    this.applyConfig();
  }

  /** Push current config values into the renderer, camera, fog and lights. */
  applyConfig(): void {
    const { render, light } = config;

    this.sky.set(render.skyColor);
    this.fog.color.copy(this.sky);
    this.fog.near = render.fogNear;
    this.fog.far = render.fogFar;

    this.sun.color.set(light.sunColor);
    this.sun.intensity = light.sunIntensity;
    this.hemisphere.color.set(light.hemiSkyColor);
    this.hemisphere.groundColor.set(light.hemiGroundColor);
    this.hemisphere.intensity = light.hemiIntensity;

    this.renderer.shadowMap.enabled = render.shadows;
    // Materials have shadows compiled in or out, and only notice a change in the lights.
    this.sun.castShadow = render.shadows;
    const shadow = this.sun.shadow;
    if (shadow.mapSize.x !== render.shadowMapSize) {
      shadow.mapSize.setScalar(render.shadowMapSize);
      shadow.map?.dispose();
      shadow.map = null;
    }
    const range = render.shadowRange;
    shadow.camera.left = -range;
    shadow.camera.right = range;
    shadow.camera.top = range;
    shadow.camera.bottom = -range;
    shadow.camera.near = 1;
    shadow.camera.far = range * 4;
    shadow.camera.updateProjectionMatrix();
    this.placeSun();

    this.resize();
  }

  /** Match the canvas's displayed size. Cheap to call when nothing changed. */
  resize(): void {
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    const { render } = config;

    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, render.maxPixelRatio));
    this.renderer.setSize(width, height, false);

    this.camera.fov = render.fov;
    this.camera.near = render.near;
    this.camera.far = render.far;
    this.camera.aspect = width / Math.max(height, 1);
    this.camera.updateProjectionMatrix();
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  /** Centre the area that receives shadows on a point, normally where the player is. */
  setShadowFocus(position: THREE.Vector3): void {
    this.shadowFocus.copy(position);
    this.placeSun();
  }

  /** Keep the sun at its configured angle relative to the point its shadows centre on. */
  private placeSun(): void {
    const azimuth = THREE.MathUtils.degToRad(config.light.sunAzimuth);
    const elevation = THREE.MathUtils.degToRad(config.light.sunElevation);
    const range = config.render.shadowRange;
    const direction = this.sunDirection.set(
      Math.sin(azimuth) * Math.cos(elevation),
      Math.sin(elevation),
      Math.cos(azimuth) * Math.cos(elevation),
    );

    // Move the shadow area in whole shadow-map pixels only. Sliding it by fractions
    // of a pixel makes every shadow edge shimmer as the camera moves.
    const right = this.lightRight.crossVectors(THREE.Object3D.DEFAULT_UP, direction).normalize();
    const up = this.lightUp.crossVectors(direction, right);
    const pixel = (range * 2) / config.render.shadowMapSize;
    const snap = (value: number) => Math.round(value / pixel) * pixel;
    const focus = this.shadowFocus;
    this.sun.target.position
      .set(0, 0, 0)
      .addScaledVector(right, snap(focus.dot(right)))
      .addScaledVector(up, snap(focus.dot(up)))
      .addScaledVector(direction, focus.dot(direction));
    this.sun.position.copy(this.sun.target.position).addScaledVector(direction, range * 2);
  }
}
