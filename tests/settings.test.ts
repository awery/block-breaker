import { afterEach, describe, expect, it } from 'vitest';
import { config, mapNames, qualityPresets } from '../src/config';
import {
  applySettings,
  defaultSettings,
  isMapName,
  loadSettings,
  lowerQuality,
  QualityProbe,
  saveSettings,
  SETTINGS_KEY,
  type Store,
} from '../src/settings';

function memoryStore(initial: Record<string, string> = {}): Store & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
  };
}

const original = structuredClone(config);
afterEach(() => {
  Object.assign(config.render, original.render);
  Object.assign(config.audio, original.audio);
  Object.assign(config.chaseCamera, original.chaseCamera);
  Object.assign(config.controls, original.controls);
  Object.assign(config.world, original.world);
});

describe('settings', () => {
  it('start as the config has them when nothing is saved', () => {
    expect(loadSettings(memoryStore())).toEqual(defaultSettings());
    expect(loadSettings(null)).toEqual(defaultSettings());
    expect(defaultSettings().debug).toBe(false);
  });

  it('come back as they were saved', () => {
    const store = memoryStore();
    const settings = {
      ...defaultSettings(),
      volume: 0.2,
      sensitivity: 0.004,
      quality: 'low' as const,
      qualityChosen: true,
      keyboardAim: true,
      aimAssist: false,
      debug: true,
    };
    saveSettings(store, settings);
    expect(loadSettings(store)).toEqual(settings);
  });

  it('ignore what is damaged, of the wrong kind or out of range', () => {
    expect(loadSettings(memoryStore({ [SETTINGS_KEY]: 'not json {' }))).toEqual(defaultSettings());
    expect(loadSettings(memoryStore({ [SETTINGS_KEY]: '[1, 2]' }))).toEqual(defaultSettings());
    const odd = loadSettings(
      memoryStore({
        [SETTINGS_KEY]: JSON.stringify({
          volume: 7,
          sensitivity: -1,
          quality: 'ultra',
          keyboardAim: 'yes',
          debug: 1,
        }),
      }),
    );
    expect(odd.volume).toBe(1);
    expect(odd.sensitivity).toBe(config.menu.minSensitivity);
    expect(odd.quality).toBe('high');
    expect(odd.keyboardAim).toBe(defaultSettings().keyboardAim);
    expect(odd.debug).toBe(false);
  });

  it('keep the map that was picked, and the usual one if the save names none that exists', () => {
    expect(defaultSettings().map).toBe('village');
    const store = memoryStore();
    saveSettings(store, { ...defaultSettings(), map: 'harbour' });
    expect(loadSettings(store).map).toBe('harbour');
    for (const map of ['moon', 7, null, ['harbour']]) {
      const odd = memoryStore({ [SETTINGS_KEY]: JSON.stringify({ map }) });
      expect(loadSettings(odd).map, String(map)).toBe('village');
    }
    for (const name of mapNames) expect(isMapName(name)).toBe(true);
    expect(isMapName('Harbour')).toBe(false);
    applySettings({ ...defaultSettings(), map: 'harbour' });
    expect(config.world.map).toBe('harbour');
  });

  it('start from the default quality again if the game had lowered it by itself', () => {
    const store = memoryStore();
    saveSettings(store, { ...defaultSettings(), volume: 0.2, quality: 'low' });
    expect(loadSettings(store)).toEqual({ ...defaultSettings(), volume: 0.2 });
    saveSettings(store, { ...defaultSettings(), quality: 'low', qualityChosen: true });
    expect(loadSettings(store).quality).toBe('low');
  });

  it('take the aim mode from the older save, unless a newer one says otherwise', () => {
    const old = memoryStore({ 'block-breaker-tank.keyboardAim': 'true' });
    expect(loadSettings(old).keyboardAim).toBe(true);
    old.data.set(SETTINGS_KEY, JSON.stringify({ keyboardAim: false }));
    expect(loadSettings(old).keyboardAim).toBe(false);
  });

  it('survive storage that throws', () => {
    const broken: Store = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('full');
      },
    };
    expect(loadSettings(broken)).toEqual(defaultSettings());
    expect(() => saveSettings(broken, defaultSettings())).not.toThrow();
  });

  it('are put into effect through the config', () => {
    applySettings({
      ...defaultSettings(),
      volume: 0.1,
      sensitivity: 0.005,
      quality: 'low',
      keyboardAim: true,
      aimAssist: false,
    });
    expect(config.controls.aimAssist).toBe(false);
    expect(config.audio.volume).toBe(0.1);
    expect(config.chaseCamera.sensitivity).toBe(0.005);
    expect(config.controls.keyboardAim).toBe(true);
    expect(config.render.shadows).toBe(false);
    expect(config.render.fogFar).toBe(qualityPresets.low.fogFar);
  });
});

describe('graphics quality', () => {
  it('is what the config starts as at the high level', () => {
    for (const [key, value] of Object.entries(qualityPresets.high)) {
      expect(original.render[key as keyof typeof original.render], key).toBe(value);
    }
  });

  it('keeps the far plane just past the fog at every level', () => {
    for (const preset of Object.values(qualityPresets)) {
      expect(preset.far).toBeGreaterThan(preset.fogFar);
      expect(preset.fogFar).toBeGreaterThan(preset.fogNear);
    }
  });

  it('steps down one level at a time and stops at low', () => {
    expect(lowerQuality('high')).toBe('medium');
    expect(lowerQuality('medium')).toBe('low');
    expect(lowerQuality('low')).toBeNull();
  });

  it('is judged too slow only after measuring for long enough', () => {
    const { probeSeconds, minFps } = config.quality;
    const slow = new QualityProbe();
    const frame = 1 / (minFps - 10);
    let verdict: boolean | null = null;
    let frames = 0;
    while (verdict === null) {
      verdict = slow.frame(frame);
      frames++;
    }
    expect(verdict).toBe(true);
    expect(Math.abs(frames * frame - probeSeconds)).toBeLessThan(frame * 1.5);
    // It speaks once.
    expect(slow.frame(frame)).toBeNull();

    const fast = new QualityProbe();
    verdict = null;
    while (verdict === null) verdict = fast.frame(1 / 60);
    expect(verdict).toBe(false);

    // One long hitch among smooth frames does not condemn the machine.
    const hitch = new QualityProbe();
    verdict = hitch.frame(0.25);
    while (verdict === null) verdict = hitch.frame(1 / 60);
    expect(verdict).toBe(false);

    fast.restart();
    expect(fast.frame(1 / 60)).toBeNull();
  });
});
