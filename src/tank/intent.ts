import type { TankControls } from './controller';

/**
 * What whoever is in charge of a tank wants it to do on one step: the
 * player's keys and mouse, a bot, or one day a player on another machine.
 * Every tank is driven from one of these and nothing else, so it makes no
 * difference to the game who fills it in. It holds plain numbers only.
 */
export interface TankIntent {
  controls: TankControls;
  /**
   * How the gun is aimed: at `aimPoint`, a place in the world; by `aimKeys`,
   * which turn the turret and raise the barrel at a steady rate; or left alone.
   */
  aimMode: 'point' | 'keys' | 'none';
  aimPoint: { x: number; y: number; z: number };
  /** Each is -1, 0 or 1. Positive turns the turret left and raises the barrel. */
  aimKeys: { turn: number; raise: number };
  /**
   * With `aimKeys`: the barrel raises itself for the range to `aimPoint` while
   * it is not being raised by hand. The turret is still turned by the keys.
   */
  elevate: boolean;
  /** Fire the selected weapon as soon as it is loaded. */
  fire: boolean;
  /** The weapon to have selected: an index into `weaponKeys`. */
  weapon: number;
  /** Ask to be put back on open ground nearby, as the respawn key does. */
  unstick: boolean;
}

export function createIntent(): TankIntent {
  return {
    controls: { throttle: 0, steer: 0, boost: false },
    aimMode: 'none',
    aimPoint: { x: 0, y: 0, z: 0 },
    aimKeys: { turn: 0, raise: 0 },
    elevate: false,
    fire: false,
    weapon: 0,
    unstick: false,
  };
}

/** Let go of everything: the tank rolls to a stop and holds its fire. The selected weapon stays. */
export function clearIntent(intent: TankIntent): void {
  intent.controls.throttle = 0;
  intent.controls.steer = 0;
  intent.controls.boost = false;
  intent.aimMode = 'none';
  intent.aimKeys.turn = 0;
  intent.aimKeys.raise = 0;
  intent.elevate = false;
  intent.fire = false;
  intent.unstick = false;
}
