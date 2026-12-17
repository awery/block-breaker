import { config, type WeaponKey } from '../config';

/** Seconds of noise generated once and reused for every bang. */
const NOISE_SECONDS = 2;
/** Quietest level an envelope fades to before it is cut; exponential fades cannot reach zero. */
const SILENCE = 0.0001;
/** How quickly the engine note follows the tank, in seconds. */
const ENGINE_LAG = 0.12;
/** The engine's second voice sits this far below the first, and both pass through a filter this many times their pitch. */
const ENGINE_SUB = 0.5;
const ENGINE_BRIGHTNESS = 5;

/** A sliding sine tone or a burst of filtered noise: pitch from and to in Hz, seconds, loudness, and seconds of delay. */
type Voice = readonly [
  kind: 'tone' | 'roar',
  fromHz: number,
  toHz: number,
  seconds: number,
  level: number,
  delay?: number,
];

/** What each weapon sounds like when it fires. */
const FIRE_SOUNDS: Record<WeaponKey, readonly Voice[]> = {
  // A short crack over a low thump.
  cannon: [
    ['tone', 170, 42, 0.2, 0.9],
    ['roar', 2600, 500, 0.12, 0.55],
  ],
  // A dry tick, quiet because it repeats so fast.
  machineGun: [
    ['tone', 300, 110, 0.045, 0.3],
    ['roar', 4200, 1400, 0.04, 0.3],
  ],
  // A hollow thump from a short tube.
  mortar: [
    ['tone', 125, 38, 0.3, 0.9],
    ['roar', 700, 180, 0.16, 0.4],
  ],
  // A rising hiss as the motor lights.
  rockets: [
    ['roar', 500, 3200, 0.3, 0.3],
    ['tone', 240, 420, 0.25, 0.12],
  ],
  // Deep and long.
  megaBomb: [
    ['tone', 95, 24, 0.7, 1],
    ['roar', 1400, 160, 0.45, 0.8],
    ['tone', 48, 30, 0.9, 0.6, 0.05],
  ],
};

/**
 * Sound effects made from scratch with the Web Audio API: filtered noise for
 * the roar of a blast, a sliding sine tone for its thump, and two rough voices
 * for the engine. No sound files.
 *
 * Browsers only let a page make sound after the player has clicked or pressed
 * a key, so call `unlock` from such an event; until then everything is silent.
 */
export class Sound {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private engineVoices: OscillatorNode[] = [];
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;

  private muted = false;

  /** Silence everything, for a menu, or let it sound again. */
  setMuted(muted: boolean): void {
    this.muted = muted;
    if (!this.context) return;
    this.applyVolume();
    if (muted) void this.context.suspend();
    else void this.context.resume();
  }

  /** Start the audio system, or wake it if the browser suspended it. */
  unlock(): void {
    if (!this.context) {
      if (typeof AudioContext === 'undefined') return;
      const context = new AudioContext();
      // A limiter, so several explosions at once do not distort.
      const limiter = context.createDynamicsCompressor();
      limiter.connect(context.destination);
      this.master = context.createGain();
      this.master.connect(limiter);
      this.applyVolume();
      const samples = Math.floor(context.sampleRate * NOISE_SECONDS);
      this.noise = context.createBuffer(1, samples, context.sampleRate);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < samples; i++) data[i] = Math.random() * 2 - 1;
      this.context = context;
      this.startEngine(context, this.master);
    }
    if (this.muted) void this.context.suspend();
    else if (this.context.state === 'suspended') void this.context.resume();
  }

  /** A weapon firing, `distance` blocks away: 0 for the player's own gun. */
  fire(weapon: WeaponKey, distance = 0): void {
    const now = this.begin();
    if (now === null) return;
    const { halfDistance, soundSpeed } = config.audio;
    const start = now + (soundSpeed > 0 ? distance / soundSpeed : 0);
    const loudness = 1 / (1 + distance / Math.max(1, halfDistance));
    for (const [kind, fromHz, toHz, seconds, level, delay = 0] of FIRE_SOUNDS[weapon]) {
      if (kind === 'tone') this.tone(start + delay, fromHz, toHz, seconds, level * loudness);
      else this.roar(start + delay, fromHz, toHz, seconds, level * loudness);
    }
  }

  /** A short rising chime, for picking something up or a round starting. */
  chime(): void {
    const start = this.begin();
    if (start === null) return;
    this.tone(start, 520, 780, 0.09, 0.22);
    this.tone(start + 0.09, 780, 1040, 0.14, 0.22);
  }

  /** A short low beep, for each second of a countdown. */
  beep(): void {
    const start = this.begin();
    if (start === null) return;
    this.tone(start, 440, 440, 0.12, 0.2);
  }

  /**
   * The engine. Call every frame with how fast the tank is going as a fraction
   * of its top speed, and how hard it is being driven from 0 to 1.
   */
  engine(speed: number, effort: number): void {
    const { context, engineFilter, engineGain } = this;
    if (!context || !engineFilter || !engineGain || context.state !== 'running') return;
    // The engine runs on without anything starting it, so it has to follow the setting itself.
    this.applyVolume();
    const { engineVolume, engineIdleHz, engineTopHz } = config.audio;
    const pitch = engineIdleHz + (engineTopHz - engineIdleHz) * Math.min(1.5, Math.abs(speed));
    const now = context.currentTime;
    this.engineVoices.forEach((voice, i) => {
      voice.frequency.setTargetAtTime(pitch * (i === 0 ? 1 : ENGINE_SUB), now, ENGINE_LAG);
    });
    engineFilter.frequency.setTargetAtTime(pitch * ENGINE_BRIGHTNESS, now, ENGINE_LAG);
    // Ticking over quietly, louder under load.
    const level = engineVolume * (0.45 + 0.55 * Math.min(1, Math.max(Math.abs(speed), effort)));
    engineGain.gain.setTargetAtTime(level, now, ENGINE_LAG);
  }

  /**
   * Masonry breaking up as it lands, `distance` blocks away: a few short
   * bursts of noise close together. `size` is 1 for an ordinary piece.
   */
  crunch(distance: number, size = 1): void {
    const now = this.begin();
    if (now === null) return;
    const { halfDistance, soundSpeed } = config.audio;
    const start = now + (soundSpeed > 0 ? distance / soundSpeed : 0);
    const loudness = Math.min(1, size) / (1 + distance / Math.max(1, halfDistance));
    this.tone(start, 70, 32, 0.25, loudness * 0.8);
    for (let i = 0; i < 4; i++) {
      const delay = i * 0.05 + Math.random() * 0.04;
      this.roar(start + delay, 900 + Math.random() * 1400, 250, 0.09, loudness * 0.5);
    }
  }

  /** A shot bouncing off metal, `distance` blocks away: a short ringing ping. */
  ricochet(distance: number): void {
    const now = this.begin();
    if (now === null) return;
    const { halfDistance, soundSpeed } = config.audio;
    const start = now + (soundSpeed > 0 ? distance / soundSpeed : 0);
    const loudness = 1 / (1 + distance / Math.max(1, halfDistance));
    const pitch = 1500 + Math.random() * 1400;
    this.tone(start, pitch, pitch * 0.82, 0.22, loudness * 0.22);
    this.roar(start, 5000, 2500, 0.03, loudness * 0.2);
  }

  /**
   * An explosion `distance` blocks away with a blast of the given radius. Far
   * ones are quieter, duller and arrive late.
   */
  explosion(distance: number, radius: number): void {
    const now = this.begin();
    if (now === null) return;
    const { halfDistance, soundSpeed } = config.audio;
    const start = now + (soundSpeed > 0 ? distance / soundSpeed : 0);
    const loudness = 1 / (1 + distance / Math.max(1, halfDistance));
    const size = radius / config.cannon.radius;
    // Small blasts are short and light, so a stream of them does not turn into one long rumble.
    const weight = Math.min(1, size);
    const level = loudness * (0.35 + 0.65 * weight);
    // Distance takes the top end off.
    this.roar(start, 300 + 1500 * loudness, 60, (0.8 + 0.35 * size) * weight, level);
    this.tone(start, 90 / Math.sqrt(size), 30, (0.55 + 0.2 * size) * weight, level * 0.9);
  }

  /** Two rough voices an octave apart through a filter, running for as long as the page is open. */
  private startEngine(context: AudioContext, master: GainNode): void {
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = config.audio.engineIdleHz * ENGINE_BRIGHTNESS;
    const gain = context.createGain();
    gain.gain.value = 0;
    filter.connect(gain).connect(master);
    this.engineVoices = [1, ENGINE_SUB].map((ratio) => {
      const voice = context.createOscillator();
      voice.type = 'sawtooth';
      voice.frequency.value = config.audio.engineIdleHz * ratio;
      voice.connect(filter);
      voice.start();
      return voice;
    });
    this.engineFilter = filter;
    this.engineGain = gain;
  }

  /** Bring the loudness of everything into line with the volume setting. */
  private applyVolume(): void {
    if (this.master) this.master.gain.value = config.audio.volume;
  }

  /** The current time on the audio clock, or null if sound is not available. */
  private begin(): number | null {
    if (!this.context || !this.master || this.context.state !== 'running') return null;
    this.applyVolume();
    return this.context.currentTime;
  }

  /** A sine tone sliding from one pitch down to another while it fades. */
  private tone(start: number, fromHz: number, toHz: number, seconds: number, level: number): void {
    const { context, master } = this;
    if (!context || !master) return;
    const oscillator = context.createOscillator();
    oscillator.frequency.setValueAtTime(fromHz, start);
    oscillator.frequency.exponentialRampToValueAtTime(toHz, start + seconds);
    const gain = context.createGain();
    gain.gain.setValueAtTime(Math.max(SILENCE, level), start);
    gain.gain.exponentialRampToValueAtTime(SILENCE, start + seconds);
    oscillator.connect(gain).connect(master);
    oscillator.start(start);
    oscillator.stop(start + seconds);
  }

  /** Noise through a low-pass filter that closes as the sound fades. */
  private roar(start: number, fromHz: number, toHz: number, seconds: number, level: number): void {
    const { context, master, noise } = this;
    if (!context || !master || !noise) return;
    const source = context.createBufferSource();
    source.buffer = noise;
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(fromHz, start);
    filter.frequency.exponentialRampToValueAtTime(toHz, start + seconds);
    const gain = context.createGain();
    gain.gain.setValueAtTime(Math.max(SILENCE, level), start);
    gain.gain.exponentialRampToValueAtTime(SILENCE, start + seconds);
    source.connect(filter).connect(gain).connect(master);
    // Start somewhere different in the noise each time, so no two bangs are identical.
    // Looping lets a long rumble outlast the noise recording.
    source.loop = true;
    source.start(start, Math.random() * NOISE_SECONDS, seconds);
  }
}
