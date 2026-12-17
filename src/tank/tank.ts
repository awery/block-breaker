import * as THREE from 'three';
import { config, weaponKeys, type WeaponConfig } from '../config';
import type { Particles } from '../fx/particles';
import { angleDelta, DEG, moveToward } from '../util/angles';
import { blocks } from '../world/blocks';
import type { World } from '../world/world';
import {
  createTankState,
  findRespawnSpot,
  placeTank,
  stepTank,
  type TankControls,
  type TankState,
} from './controller';
import { launchPitch } from './ballistics';
import { TankModel, type TankColors } from './model';

/** How many times the aim is corrected for where the muzzle ends up. */
const AIM_PASSES = 3;

/** A turret this close to straight ahead, in radians, counts as centred. */
const CENTERED = 1e-6;

/** Each dust puff's size, lifetime and rise vary by this fraction either side of the configured value. */
const DUST_VARIATION = 0.35;
/** How far in from the outer edge of the treads dust appears, in blocks. */
const DUST_TREAD_INSET = 0.4;

/** Which way each corner of the underside lies from its middle: across, then along. */
const CORNERS = [
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
] as const;

/**
 * How far the hull must rise so that rocking it does not push any corner of
 * the patch it stands on below where that corner rests. With this lift the
 * hull rocks on the end that digs in, not about its middle. Angles are the
 * hull's rotations in radians, at rest and rocked; the half sizes are those of
 * the patch.
 */
export function rockLift(
  restPitch: number,
  restRoll: number,
  pitch: number,
  roll: number,
  halfWidth: number,
  halfLength: number,
): number {
  // How high a point of the underside stands above its middle, for a hull turned about Z then X.
  const height = (x: number, z: number, p: number, r: number) =>
    x * Math.sin(r) * Math.cos(p) - z * Math.sin(p);
  let lift = 0;
  for (const [side, end] of CORNERS) {
    const x = side * halfWidth;
    const z = end * halfLength;
    lift = Math.max(lift, height(x, z, restPitch, restRoll) - height(x, z, pitch, roll));
  }
  return lift;
}

/** A random factor around 1, for making puffs differ. */
function vary(): number {
  return 1 + (Math.random() * 2 - 1) * DUST_VARIATION;
}

/** Aiming from the keyboard: each is -1, 0 or 1. Positive turns the turret left and raises the barrel. */
export interface TurretKeys {
  turn: number;
  raise: number;
}

/** What the model is drawn from: the driving state plus the turret and tracks. */
interface Pose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  slopeX: number;
  slopeZ: number;
  turretYaw: number;
  barrelPitch: number;
  /** How far each track has run round its loop, left then right, in blocks. */
  trackLeft: number;
  trackRight: number;
  /** Recoil: how far the barrel has slid back, and how far the hull is rocked, as slopes. */
  barrelKick: number;
  kickX: number;
  kickZ: number;
}

/**
 * The player's tank: driving state, turret aim, and a model built from simple
 * shapes. Logic advances in fixed steps; `render` draws a blend of the last two.
 */
export class Tank {
  readonly state: TankState = createTankState();
  /** Turret rotation relative to the hull, and barrel elevation, in radians. */
  turretYaw = 0;
  barrelPitch = 0;
  /** See `weapon`. */
  private fitted: WeaponConfig = config.cannon;

  /**
   * How far the gun is from where it was last told to point, in radians: the
   * larger of the turret's and the barrel's error. For knowing when to fire.
   */
  aimOff = Infinity;

  /** Positioned and tilted each frame; holds the model. */
  readonly group = new THREE.Group();
  private model: TankModel;

  /** Set by `centerTurret`: the turret is on its way back to straight ahead. */
  private centering = false;
  /** Distance each track has run, left then right. Forwards is positive. */
  private readonly trackTravel = [0, 0];
  /** Recoil still to recover from: barrel slide in blocks, and the hull's rock as slopes. */
  private barrelKick = 0;
  private kickX = 0;
  private kickZ = 0;

  private previous: Pose;
  private readonly aimFrame = new THREE.Object3D();
  private readonly bodyEuler = new THREE.Euler();
  private readonly hingeWorld = new THREE.Vector3();
  private readonly aimLocal = new THREE.Vector3();
  /** The turret and barrel angles last worked out by `solveAim`. */
  private wantedYaw = 0;
  private wantedPitch = 0;
  private dustDebt = 0;
  private readonly dustColor = new THREE.Color();
  private readonly dustTint = new THREE.Color();

  /** @param colors paints that differ from the config's, to tell this tank from the others */
  constructor(
    private readonly scene: THREE.Scene,
    private readonly colors: TankColors = {},
  ) {
    this.model = new TankModel(colors);
    this.group.rotation.order = 'YXZ';
    this.aimFrame.rotation.order = 'YXZ';
    this.group.add(this.model.root);
    scene.add(this.group);
    this.previous = this.pose();
  }

  /**
   * The weapon the tank carries: the gun on its turret is that weapon's, and
   * it is laid for that weapon's shell speed and drop, and whether it lobs.
   */
  get weapon(): WeaponConfig {
    return this.fitted;
  }

  set weapon(weapon: WeaponConfig) {
    if (weapon === this.fitted) return;
    this.fitted = weapon;
    this.model.setGun(this.gunIndex());
    // The new gun slides out into place.
    this.barrelKick = config.tank.recoilBarrel;
  }

  /** Which of the model's guns goes with the weapon carried. One that is no weapon of the game's gets the cannon. */
  private gunIndex(): number {
    return Math.max(
      0,
      weaponKeys.findIndex((key) => config[key] === this.fitted),
    );
  }

  /** Put the tank at rest on the ground at a point, facing along `yaw`. */
  place(world: World, x: number, z: number, yaw: number): void {
    placeTank(this.state, world, x, z, yaw);
    this.turretYaw = 0;
    this.barrelPitch = 0;
    this.centering = false;
    this.aimOff = Infinity;
    this.barrelKick = this.kickX = this.kickZ = 0;
    this.previous = this.pose();
  }

  /** Move to level ground near where the tank is now. Falls back to `fallback` if there is none. */
  respawn(world: World, fallback: { x: number; z: number }): void {
    const spot = findRespawnSpot(world, this.state.x, this.state.z) ?? fallback;
    this.place(world, spot.x, spot.z, this.state.yaw);
  }

  /**
   * One fixed step: drive, then move the turret and barrel. `aim` is a point in
   * the world to turn towards (mouse aim), the aiming keys that are held
   * (keyboard aim), or null to hold still. With the aiming keys, `range` is a
   * point the barrel raises itself to reach while it is not being raised by
   * hand; the turret is left to the keys.
   */
  update(
    controls: TankControls,
    aim: THREE.Vector3 | TurretKeys | null,
    world: World,
    stepSeconds: number,
    range: THREE.Vector3 | null = null,
  ): void {
    this.previous = this.pose();
    stepTank(this.state, controls, world, stepSeconds);
    // Turning runs one track faster than the other, and backwards when turning on the spot.
    const { speed, yawRate } = this.state;
    this.trackTravel[0] += (speed - yawRate * this.model.trackOffset) * stepSeconds;
    this.trackTravel[1] += (speed + yawRate * this.model.trackOffset) * stepSeconds;
    if (aim instanceof THREE.Vector3) this.aimAt(aim, stepSeconds);
    else {
      this.aimOff = Infinity;
      if (aim) this.aimWithKeys(aim, stepSeconds, range);
      else this.keepBarrelInRange(stepSeconds);
    }

    const settle = Math.exp(-config.tank.recoilRecovery * stepSeconds);
    this.barrelKick *= settle;
    this.kickX *= settle;
    this.kickZ *= settle;
  }

  /**
   * The gun has fired: slide the barrel back, rock the hull away from the shot
   * and shove the tank backwards along the line of fire. `scale` is how hard,
   * as a multiple of the cannon's kick.
   */
  recoil(scale = 1): void {
    const t = config.tank;
    const along = Math.cos(this.turretYaw);
    const across = Math.sin(this.turretYaw);
    // A gun pointing up pushes the hull down, not back.
    const level = Math.cos(this.barrelPitch);
    this.barrelKick = Math.max(this.barrelKick, t.recoilBarrel * Math.min(1, scale));
    this.model.nextTube();
    // The side facing the target lifts.
    this.kickZ += t.recoilHull * along * level * scale;
    this.kickX += t.recoilHull * across * level * scale;
    if (this.state.grounded) this.state.speed -= t.recoilSpeed * along * level * scale;
  }

  /** How far down and up the barrel swings with the present weapon, in radians. */
  private pitchLimits(): [min: number, max: number] {
    const t = config.tank;
    return this.weapon.lob
      ? [t.lobMinPitch * DEG, Math.max(t.lobMinPitch, t.lobMaxPitch) * DEG]
      : [t.barrelMinPitch * DEG, t.barrelMaxPitch * DEG];
  }

  /** After a change of weapon the barrel may be outside what the new one allows: swing it back in. */
  private keepBarrelInRange(stepSeconds: number): void {
    const [min, max] = this.pitchLimits();
    const wanted = THREE.MathUtils.clamp(this.barrelPitch, min, max);
    this.barrelPitch = moveToward(
      this.barrelPitch,
      wanted,
      config.tank.barrelPitchRate * DEG * stepSeconds,
    );
  }

  /**
   * Where the tank's collision box goes: the position of the middle of its
   * underside and its rotation, from the driving state (recoil does not move it).
   */
  getBodyPose(position: THREE.Vector3, rotation: THREE.Quaternion): void {
    const s = this.state;
    position.set(s.x, s.displayY, s.z);
    rotation.setFromEuler(
      this.bodyEuler.set(-Math.atan(s.displaySlopeZ), s.yaw, Math.atan(s.displaySlopeX), 'YXZ'),
    );
  }

  /** How far ahead of and behind the middle of the tank the tracks rest on the ground. */
  get groundReach(): number {
    return this.model.groundReach;
  }

  /** Start turning the turret back to straight ahead with the barrel level. Any aiming key stops it. */
  centerTurret(): void {
    this.centering = true;
  }

  /** Whether the turret is on its way back to straight ahead, after `centerTurret`. */
  get isCentering(): boolean {
    return this.centering;
  }

  /** Throw the model away and build it again from the current config. */
  rebuildModel(): void {
    this.group.remove(this.model.root);
    this.model.dispose();
    this.model = new TankModel(this.colors);
    this.model.setGun(this.gunIndex());
    this.group.add(this.model.root);
  }

  /** Take the tank out of the scene for good. */
  dispose(): void {
    this.scene.remove(this.group);
    this.model.dispose();
  }

  /** Draw the tank between its last two steps. */
  render(alpha: number): void {
    const from = this.previous;
    const to = this.pose();
    const mix = (a: number, b: number) => a + (b - a) * alpha;
    // Positive pitch is nose up, which is a negative rotation about the tank's left-pointing X axis.
    const restPitch = -Math.atan(mix(from.slopeZ, to.slopeZ));
    const restRoll = Math.atan(mix(from.slopeX, to.slopeX));
    const pitch = -Math.atan(mix(from.slopeZ + from.kickZ, to.slopeZ + to.kickZ));
    const roll = Math.atan(mix(from.slopeX + from.kickX, to.slopeX + to.kickX));
    // Recoil lifts the side facing the target; the tracks on the other side stay on the ground.
    const lift = rockLift(
      restPitch,
      restRoll,
      pitch,
      roll,
      config.tank.width / 2,
      this.groundReach,
    );
    this.group.position.set(mix(from.x, to.x), mix(from.y, to.y) + lift, mix(from.z, to.z));
    this.group.rotation.set(pitch, mix(from.yaw, to.yaw), roll);
    this.model.turret.rotation.y = mix(from.turretYaw, to.turretYaw);
    const barrelPitch = mix(from.barrelPitch, to.barrelPitch);
    const slide = mix(from.barrelKick, to.barrelKick);
    const hinge = this.model.barrelHinge;
    this.model.barrel.rotation.x = -barrelPitch;
    // Recoil slides the barrel back along its own length.
    this.model.barrel.position.set(
      hinge.x,
      hinge.y - slide * Math.sin(barrelPitch),
      hinge.z - slide * Math.cos(barrelPitch),
    );
    this.model.drawTrack(0, mix(from.trackLeft, to.trackLeft));
    this.model.drawTrack(1, mix(from.trackRight, to.trackRight));
    this.group.updateMatrixWorld(true);
  }

  /** Compass direction the gun points in, as last drawn: 0 looks down +Z, positive turns left. */
  getGunYaw(): number {
    return this.group.rotation.y + this.model.turret.rotation.y;
  }

  /** Where the tip of the barrel is, as last drawn. */
  getMuzzlePosition(out: THREE.Vector3): THREE.Vector3 {
    return this.model.muzzle.getWorldPosition(out);
  }

  /** Unit vector along the barrel, as last drawn. */
  getBarrelDirection(out: THREE.Vector3): THREE.Vector3 {
    return out.setFromMatrixColumn(this.model.barrel.matrixWorld, 2).normalize();
  }

  /** Spawn dust behind the treads in proportion to how far they moved this step. */
  emitDust(particles: Particles, world: World, stepSeconds: number): void {
    const { state } = this;
    const fx = config.fx;
    if (!state.grounded) return;
    const halfWidth = config.tank.width / 2;
    const halfLength = config.tank.length / 2;
    // Turning on the spot moves the treads too.
    const travelled = (Math.abs(state.speed) + Math.abs(state.yawRate) * halfWidth) * stepSeconds;
    this.dustDebt += travelled * fx.dustPerBlock;
    if (this.dustDebt < 1) return;
    this.dustDebt -= 1;

    const sin = Math.sin(state.yaw);
    const cos = Math.cos(state.yaw);
    // Dust comes off the end of the treads that trails the direction of travel.
    const localZ = state.speed >= 0 ? -halfLength : halfLength;
    this.dustTint.set(fx.dustTint);
    for (const side of [-1, 1]) {
      const localX = side * (halfWidth - DUST_TREAD_INSET);
      const x = state.x + localX * cos + localZ * sin;
      const z = state.z - localX * sin + localZ * cos;
      const y = state.y + state.slopeX * localX + state.slopeZ * localZ;
      const ground = world.getBlock(Math.floor(x), Math.floor(y - 0.5), Math.floor(z));
      if (ground === 0) continue;
      this.dustColor.set(blocks[ground].debrisColor).lerp(this.dustTint, fx.dustTintAmount);
      particles.spawn({
        x,
        y,
        z,
        velocityX: (Math.random() - 0.5) * fx.dustSpread,
        velocityY: fx.dustRise * vary(),
        velocityZ: (Math.random() - 0.5) * fx.dustSpread,
        color: this.dustColor,
        size: fx.dustSize * vary(),
        life: fx.dustLife * vary(),
        growth: fx.dustGrowth,
        gravity: 0,
        drag: fx.dustDrag,
      });
    }
  }

  private pose(): Pose {
    const s = this.state;
    return {
      x: s.x,
      y: s.displayY,
      z: s.z,
      yaw: s.yaw,
      slopeX: s.displaySlopeX,
      slopeZ: s.displaySlopeZ,
      turretYaw: this.turretYaw,
      barrelPitch: this.barrelPitch,
      trackLeft: this.trackTravel[0],
      trackRight: this.trackTravel[1],
      barrelKick: this.barrelKick,
      kickX: this.kickX,
      kickZ: this.kickZ,
    };
  }

  private aimWithKeys(keys: TurretKeys, stepSeconds: number, range: THREE.Vector3 | null): void {
    const t = config.tank;
    const c = config.controls;
    const [min, max] = this.pitchLimits();
    // Level, or as near level as the weapon allows.
    const rest = THREE.MathUtils.clamp(0, min, max);
    if (keys.turn !== 0 || keys.raise !== 0) {
      this.centering = false;
      this.turretYaw += keys.turn * c.keyAimTurnRate * DEG * stepSeconds;
    }
    if (this.centering) {
      const turn = angleDelta(this.turretYaw, 0);
      this.turretYaw += moveToward(0, turn, t.turretTurnRate * DEG * stepSeconds);
    }
    if (keys.raise !== 0 && this.barrelPitch >= min && this.barrelPitch <= max) {
      this.barrelPitch = THREE.MathUtils.clamp(
        this.barrelPitch + keys.raise * c.keyAimPitchRate * DEG * stepSeconds,
        min,
        max,
      );
    } else if (range && keys.raise === 0) {
      // The barrel sets itself for the range; which way the turret faces is the keys' business.
      this.solveAim(range);
      this.barrelPitch = moveToward(
        this.barrelPitch,
        this.wantedPitch,
        t.barrelPitchRate * DEG * stepSeconds,
      );
    } else if (this.centering) {
      this.barrelPitch = moveToward(this.barrelPitch, rest, t.barrelPitchRate * DEG * stepSeconds);
    } else {
      this.keepBarrelInRange(stepSeconds);
    }
    if (
      this.centering &&
      Math.abs(angleDelta(this.turretYaw, 0)) < CENTERED &&
      (range !== null || this.barrelPitch === rest)
    ) {
      this.centering = false;
    }
  }

  private aimAt(point: THREE.Vector3, stepSeconds: number): void {
    const t = config.tank;
    this.centering = false;
    this.solveAim(point);
    const turn = angleDelta(this.turretYaw, this.wantedYaw);
    this.turretYaw += moveToward(0, turn, t.turretTurnRate * DEG * stepSeconds);
    this.barrelPitch = moveToward(
      this.barrelPitch,
      this.wantedPitch,
      t.barrelPitchRate * DEG * stepSeconds,
    );
    this.aimOff = Math.max(
      Math.abs(angleDelta(this.turretYaw, this.wantedYaw)),
      Math.abs(this.barrelPitch - this.wantedPitch),
    );
  }

  /**
   * Where the tip of the barrel would be and which way it would point with the
   * gun laid on a point, however long the turret takes to get there. For
   * working out what a shot at that point would hit.
   */
  layOn(point: THREE.Vector3, muzzle: THREE.Vector3, direction: THREE.Vector3): void {
    this.solveAim(point);
    const { turret, barrelHinge } = this.model;
    const sinYaw = Math.sin(this.wantedYaw);
    const cosYaw = Math.cos(this.wantedYaw);
    const level = Math.cos(this.wantedPitch);
    direction.set(sinYaw * level, Math.sin(this.wantedPitch), cosYaw * level);
    muzzle
      .set(sinYaw * barrelHinge.z, barrelHinge.y, cosYaw * barrelHinge.z)
      .add(turret.position)
      .addScaledVector(direction, this.model.muzzle.position.z);
    this.aimFrame.localToWorld(muzzle);
    direction.transformDirection(this.aimFrame.matrixWorld);
  }

  /** Work out the turret and barrel angles that put a shell on a point, into `wantedYaw` and `wantedPitch`. */
  private solveAim(point: THREE.Vector3): void {
    const s = this.state;
    // The target as seen from the hull, tilt included, so aim stays true on slopes.
    this.aimFrame.position.set(s.x, s.displayY, s.z);
    this.aimFrame.rotation.set(-Math.atan(s.displaySlopeZ), s.yaw, Math.atan(s.displaySlopeX));
    this.aimFrame.updateMatrixWorld(true);
    const local = this.aimFrame.worldToLocal(this.aimLocal.copy(point));
    local.sub(this.model.turret.position);

    const wantedYaw = Math.atan2(local.x, local.z);
    this.wantedYaw = wantedYaw;
    const hinge = this.model.barrelHinge;
    const flat = Math.max(0.001, Math.hypot(local.x, local.z) - hinge.z);
    const straight = Math.atan2(local.y - hinge.y, flat);
    // Raise the gun above the straight line to the target by what the shell will drop
    // on the way. That depends on true distance and height, not on how the hull is
    // tilted, and the shell only starts to drop once it leaves the muzzle.
    const hingeWorld = this.aimFrame.localToWorld(
      this.hingeWorld.set(
        this.model.turret.position.x + Math.sin(wantedYaw) * hinge.z,
        this.model.turret.position.y + hinge.y,
        this.model.turret.position.z + Math.cos(wantedYaw) * hinge.z,
      ),
    );
    const toTarget = Math.hypot(point.x - hingeWorld.x, point.z - hingeWorld.z);
    const above = point.y - hingeWorld.y;
    const sightline = Math.atan2(above, toTarget);
    const barrelLength = this.model.muzzle.position.z;
    const { shellSpeed, shellGravity, lob } = this.weapon;
    // The shell starts at the muzzle, and where that is depends on the answer:
    // begin with the barrel on the sightline and correct it a few times. A flat
    // shot barely changes; a lob moves the muzzle by most of the barrel's length.
    let lobbed: number | null = sightline;
    for (let pass = 0; pass < AIM_PASSES; pass++) {
      const next = launchPitch(
        Math.max(0.001, toTarget - barrelLength * Math.cos(lobbed)),
        above - barrelLength * Math.sin(lobbed),
        shellSpeed,
        shellGravity,
        lob,
      );
      if (next === null) {
        if (pass === 0) lobbed = null;
        break;
      }
      lobbed = next;
    }
    // Out of range: the elevation that throws furthest, which is half way up,
    // or as near to it as the gun goes.
    const farthest = lob ? Math.PI / 4 - sightline : Infinity;
    const extra = lobbed === null ? farthest : lobbed - sightline;
    const [min, max] = this.pitchLimits();
    this.wantedPitch = THREE.MathUtils.clamp(straight + extra, min, max);
  }
}
