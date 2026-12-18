import { difficulties, type Difficulty } from './arcade/bot';
import {
  config,
  mapNames,
  qualityLevels,
  qualityPresets,
  type MapName,
  type Quality,
} from './config';

/** What Play starts: the open world with nothing to do but break it, or a timed fight against other tanks. */
export const gameModes = ['free', 'arcade'] as const;
export type GameMode = (typeof gameModes)[number];
/** The lengths of an arcade round on offer, in minutes, and the numbers of tanks to fight. */
export const roundLengths = [2, 3, 5] as const;
export const botCounts = [3, 5, 7] as const;

/** What the player can change in the settings menu. Kept between visits. */
export interface Settings {
  /** 0 is silent, 1 is full. */
  volume: number;
  /** Mouse-look speed, in radians per pixel. */
  sensitivity: number;
  quality: Quality;
  /**
   * Whether the player picked the quality. If not, the game may lower it on a slow
   * machine, for that visit only: the next one starts from the default again.
   */
  qualityChosen: boolean;
  keyboardAim: boolean;
  /** Keyboard aim: whether the gun follows enemies and raises itself. */
  aimAssist: boolean;
  /** Whether the debug panel and readout are showing. */
  debug: boolean;
  mode: GameMode;
  /** Which map the world is built as. */
  map: MapName;
  /** An arcade round: its length in minutes, the number of bots, and how well they fight. */
  roundMinutes: number;
  bots: number;
  difficulty: Difficulty;
}

export const SETTINGS_KEY = 'block-breaker-tank.settings';
/** Where the aim mode alone was kept before there was a settings menu. */
const OLD_AIM_KEY = 'block-breaker-tank.keyboardAim';

/** The little of `localStorage` that is used, so tests can stand in for it. */
export interface Store {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** The browser's storage, or null where it is blocked (private windows, some embedded pages). */
export function browserStore(): Store | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** Settings as the game ships: whatever `config` says, at high quality. */
export function defaultSettings(): Settings {
  return {
    volume: config.audio.volume,
    sensitivity: config.chaseCamera.sensitivity,
    quality: 'high',
    qualityChosen: false,
    keyboardAim: config.controls.keyboardAim,
    aimAssist: config.controls.aimAssist,
    debug: false,
    mode: 'free',
    map: config.world.map,
    roundMinutes: 3,
    bots: 5,
    difficulty: 'normal',
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Read saved settings. Anything missing, of the wrong kind or out of range
 * falls back to the default, so a damaged or older save never breaks the game.
 */
export function loadSettings(store: Store | null): Settings {
  const settings = defaultSettings();
  if (!store) return settings;
  let saved: Partial<Record<keyof Settings, unknown>> = {};
  try {
    if (store.getItem(OLD_AIM_KEY) !== null) {
      settings.keyboardAim = store.getItem(OLD_AIM_KEY) === 'true';
    }
    const parsed: unknown = JSON.parse(store.getItem(SETTINGS_KEY) ?? '{}');
    if (typeof parsed === 'object' && parsed !== null) saved = parsed;
  } catch {
    return settings;
  }
  const { minSensitivity, maxSensitivity } = config.menu;
  if (typeof saved.volume === 'number' && Number.isFinite(saved.volume)) {
    settings.volume = clamp(saved.volume, 0, 1);
  }
  if (typeof saved.sensitivity === 'number' && Number.isFinite(saved.sensitivity)) {
    settings.sensitivity = clamp(saved.sensitivity, minSensitivity, maxSensitivity);
  }
  // A quality the game lowered by itself is not kept: the machine may only have been busy that day.
  if (saved.qualityChosen === true && qualityLevels.includes(saved.quality as Quality)) {
    settings.quality = saved.quality as Quality;
    settings.qualityChosen = true;
  }
  if (typeof saved.keyboardAim === 'boolean') settings.keyboardAim = saved.keyboardAim;
  if (typeof saved.aimAssist === 'boolean') settings.aimAssist = saved.aimAssist;
  if (typeof saved.debug === 'boolean') settings.debug = saved.debug;
  if (gameModes.includes(saved.mode as GameMode)) settings.mode = saved.mode as GameMode;
  if (isMapName(saved.map)) settings.map = saved.map;
  if ((roundLengths as readonly unknown[]).includes(saved.roundMinutes)) {
    settings.roundMinutes = saved.roundMinutes as number;
  }
  if ((botCounts as readonly unknown[]).includes(saved.bots)) settings.bots = saved.bots as number;
  if (difficulties.includes(saved.difficulty as Difficulty)) {
    settings.difficulty = saved.difficulty as Difficulty;
  }
  return settings;
}

/** Is this the name of a map? For what comes from storage or from the page's address. */
export function isMapName(value: unknown): value is MapName {
  return (mapNames as readonly unknown[]).includes(value);
}

export function saveSettings(store: Store | null, settings: Settings): void {
  try {
    store?.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Storage full or blocked: the settings then last for this visit only.
  }
}

/** Put settings into effect by writing them into `config`, which the game reads live. */
export function applySettings(settings: Settings): void {
  config.audio.volume = settings.volume;
  config.chaseCamera.sensitivity = settings.sensitivity;
  config.controls.keyboardAim = settings.keyboardAim;
  config.controls.aimAssist = settings.aimAssist;
  // The world is built from this the next time one is.
  config.world.map = settings.map;
  Object.assign(config.render, qualityPresets[settings.quality]);
}

/** The next quality down, or null if there is none. */
export function lowerQuality(quality: Quality): Quality | null {
  const index = qualityLevels.indexOf(quality);
  return index > 0 ? qualityLevels[index - 1] : null;
}

/**
 * Watches the frame rate for the first few seconds on a machine whose owner
 * has not chosen a graphics quality, and says when it is too low to play well.
 */
export class QualityProbe {
  private seconds = 0;
  private frames = 0;

  /** Forget what has been measured, to start again after a change of quality. */
  restart(): void {
    this.seconds = 0;
    this.frames = 0;
  }

  /**
   * Count a frame that took `frameSeconds`. Returns null while still measuring,
   * then once the verdict: true if the frame rate was too low.
   */
  frame(frameSeconds: number): boolean | null {
    const { probeSeconds, minFps } = config.quality;
    if (this.seconds >= probeSeconds) return null;
    this.seconds += frameSeconds;
    this.frames++;
    if (this.seconds < probeSeconds) return null;
    return this.frames / this.seconds < minFps;
  }
}
