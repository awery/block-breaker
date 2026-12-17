import { config, weaponKeys, type WeaponConfig, type WeaponKey } from '../config';
import type { VoxelHit } from '../world/raycast';
import { stepShell, type Shell } from './ballistics';

interface Blocks {
  getBlock(x: number, y: number, z: number): number;
  readonly sizeX: number;
  readonly sizeZ: number;
}

/** A shell in the air, with what is needed to draw it smoothly between steps. */
export interface FlyingShell extends Shell {
  previousX: number;
  previousY: number;
  previousZ: number;
  /** Seconds since it was fired. */
  age: number;
  /** Which weapon fired it: an index into `weaponKeys`. */
  weapon: number;
  /** Whose gun it came from: the `owner` of the `Weapons` that launched it. */
  owner: number;
}

/** The weapons' names as shown to the player, in the order of their keys. */
export const weaponNames: Record<WeaponKey, string> = {
  cannon: 'Cannon',
  machineGun: 'Machine gun',
  mortar: 'Mortar',
  rockets: 'Rockets',
  megaBomb: 'Mega bomb',
};

/**
 * A colour for each weapon: of the crates it comes in, of its picture on the
 * screen and of the trim on its gun, so that one can be told from the other.
 */
export const weaponColors: Record<WeaponKey, string> = {
  cannon: '#e8edf5',
  machineGun: '#a8e05f',
  mortar: '#ffb020',
  rockets: '#35c9ff',
  megaBomb: '#ff4d6d',
};

export const WEAPON_COUNT = weaponKeys.length;

/** The settings of a weapon, by its place in `weaponKeys`. */
export function weaponConfig(index: number): WeaponConfig {
  return config[weaponKeys[index]];
}

/** How far outside the world a shell may fly before it is forgotten, in blocks. */
const WORLD_MARGIN = 64;
const DEG = Math.PI / 180;

/**
 * The tank's weapons: which one is selected, how loaded each is, and the shells
 * in the air. Every weapon reloads by itself, selected or not.
 */
export class Weapons {
  readonly shells: FlyingShell[] = [];
  /** The selected weapon: an index into `weaponKeys`. */
  selected = 0;
  /** Whose weapons these are; stamped on every shell they launch. */
  owner = 0;
  /** Shots left for each weapon. Infinity, as everything starts, is no limit. */
  readonly ammo = new Array<number>(WEAPON_COUNT).fill(Infinity);
  private readonly reloadLeft = new Array<number>(WEAPON_COUNT).fill(0);
  /** Shells still to come from the burst being fired, the weapon firing it, and the wait for the next. */
  private burstLeft = 0;
  private burstWeapon = 0;
  private burstWait = 0;

  /** The settings of the selected weapon. */
  get current(): WeaponConfig {
    return weaponConfig(this.selected);
  }

  /** Of the selected weapon: 0 just after firing, rising to 1 when it is ready again. */
  get readiness(): number {
    return this.readinessOf(this.selected);
  }

  readinessOf(weapon: number): number {
    const { reload } = weaponConfig(weapon);
    return reload <= 0 ? 1 : 1 - Math.min(1, this.reloadLeft[weapon] / reload);
  }

  /** Whether shells of a burst are still to leave the gun. */
  get bursting(): boolean {
    return this.burstLeft > 0;
  }

  /** Switch weapon. A burst already under way stops. */
  select(weapon: number): void {
    if (weapon < 0 || weapon >= WEAPON_COUNT || weapon === this.selected) return;
    this.selected = weapon;
    this.burstLeft = 0;
  }

  /**
   * Fire the selected weapon from a point along a direction (a unit vector),
   * if it is loaded. Returns whether it fired. A weapon that fires a burst
   * sends the first shell now; ask `burstShots` each step for the rest.
   */
  fire(
    x: number,
    y: number,
    z: number,
    directionX: number,
    directionY: number,
    directionZ: number,
  ): boolean {
    if (this.reloadLeft[this.selected] > 0 || this.burstLeft > 0) return false;
    if (this.ammo[this.selected] <= 0) return false;
    this.ammo[this.selected]--;
    const weapon = this.current;
    this.reloadLeft[this.selected] = weapon.reload;
    this.burstWeapon = this.selected;
    this.burstLeft = Math.max(0, Math.round(weapon.burst) - 1);
    this.burstWait = weapon.burstInterval;
    this.launch(x, y, z, directionX, directionY, directionZ, this.selected);
    return true;
  }

  /**
   * How many more shells of a burst are due to leave the gun this step. Call
   * `launch` for each, from wherever the muzzle is by then.
   */
  burstShots(stepSeconds: number): number {
    if (this.burstLeft <= 0) return 0;
    const interval = weaponConfig(this.burstWeapon).burstInterval;
    this.burstWait -= stepSeconds;
    let due = 0;
    while (this.burstLeft > 0 && this.burstWait <= 0) {
      due++;
      this.burstLeft--;
      this.burstWait += Math.max(interval, stepSeconds);
    }
    return due;
  }

  /**
   * Put a shell in the air, whatever the state of the gun. The direction is a
   * unit vector; the weapon's spread is added to it.
   */
  launch(
    x: number,
    y: number,
    z: number,
    directionX: number,
    directionY: number,
    directionZ: number,
    weapon = this.burstWeapon,
  ): void {
    const { shellSpeed, spread } = weaponConfig(weapon);
    if (spread > 0) {
      // Nudge the direction sideways by a random amount within the cone, then make it a unit again.
      const reach = Math.tan(spread * DEG) * Math.sqrt(Math.random());
      const angle = Math.random() * Math.PI * 2;
      // Two directions across the line of fire: level, and at right angles to that.
      const flat = Math.hypot(directionX, directionZ);
      const sideX = flat > 1e-6 ? directionZ / flat : 1;
      const sideZ = flat > 1e-6 ? -directionX / flat : 0;
      const upX = -directionY * sideZ;
      const upY = directionX * sideZ - directionZ * sideX;
      const upZ = directionY * sideX;
      const across = Math.cos(angle) * reach;
      const up = Math.sin(angle) * reach;
      directionX += sideX * across + upX * up;
      directionY += upY * up;
      directionZ += sideZ * across + upZ * up;
      const length = Math.hypot(directionX, directionY, directionZ);
      directionX /= length;
      directionY /= length;
      directionZ /= length;
    }
    this.shells.push({
      x,
      y,
      z,
      velocityX: directionX * shellSpeed,
      velocityY: directionY * shellSpeed,
      velocityZ: directionZ * shellSpeed,
      previousX: x,
      previousY: y,
      previousZ: z,
      age: 0,
      weapon,
      owner: this.owner,
    });
  }

  /** Forget the shells in the air and any burst under way, and have every weapon loaded: for a new world. */
  reset(): void {
    this.shells.length = 0;
    this.burstLeft = 0;
    this.reloadLeft.fill(0);
  }

  /**
   * One fixed step: reload, and move every shell. `onImpact` is called for each
   * shell that hits something, with the shell stopped at the point of impact and
   * the block it hit, if it was one.
   *
   * `meetsLoose` looks for things that are not blocks of the world on the way
   * from a shell's previous place to where it now is. If there is one it moves
   * the shell back to it and returns true. A shell that hit a block this step
   * stands at that block, so whichever was nearer is what it hits.
   */
  update(
    world: Blocks,
    stepSeconds: number,
    onImpact: (shell: FlyingShell, hit?: VoxelHit) => void,
    meetsLoose: (shell: FlyingShell) => boolean = () => false,
  ): void {
    for (let i = 0; i < WEAPON_COUNT; i++) {
      this.reloadLeft[i] = Math.max(0, this.reloadLeft[i] - stepSeconds);
    }
    const { shells } = this;
    for (let i = shells.length - 1; i >= 0; i--) {
      const shell = shells[i];
      const { shellGravity, maxFlightTime } = weaponConfig(shell.weapon);
      shell.previousX = shell.x;
      shell.previousY = shell.y;
      shell.previousZ = shell.z;
      shell.age += stepSeconds;
      const hit = stepShell(world, shell, shellGravity, stepSeconds);
      const loose = meetsLoose(shell);
      if (loose) onImpact(shell);
      else if (hit) onImpact(shell, hit);
      const gone =
        shell.age > maxFlightTime ||
        shell.x < -WORLD_MARGIN ||
        shell.z < -WORLD_MARGIN ||
        shell.x > world.sizeX + WORLD_MARGIN ||
        shell.z > world.sizeZ + WORLD_MARGIN;
      if (loose || hit || gone) shells.splice(i, 1);
    }
  }
}
