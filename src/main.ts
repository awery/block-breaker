import * as THREE from 'three';
import { ChaseCamera, type GunHeading } from './camera/chaseCamera';
import { FlyCamera } from './camera/flyCamera';
import { config, weaponKeys } from './config';
import { Sound } from './fx/audio';
import { Blasts } from './fx/blast';
import { Debris } from './fx/debris';
import { Particles } from './fx/particles';
import { Shake } from './fx/shake';
import { ShellTracers } from './fx/shells';
import { Wreckage } from './fx/wreckage';
import { Input } from './input/input';
import { loadKeyLabels, type KeyLabels } from './input/layout';
import { Pointer } from './input/pointer';
import { FixedTimestep } from './loop';
import { Physics } from './physics/rapier';
import { GameScene } from './scene';
import { BEST_KEY, Score } from './score';
import {
  applySettings,
  browserStore,
  defaultSettings,
  loadSettings,
  lowerQuality,
  QualityProbe,
  saveSettings,
} from './settings';
import { aimThroughCrosshair } from './tank/aim';
import { traceShell, type Shell } from './tank/ballistics';
import type { TankControls } from './tank/controller';
import { Tank, type TurretKeys } from './tank/tank';
import { ramBlocks } from './tank/ram';
import { Weapons, weaponConfig, weaponNames, type FlyingShell } from './tank/weapons';
import { DebugPanel } from './ui/debug';
import { Hud } from './ui/hud';
import { Menu } from './ui/menu';
import { Block, blocks } from './world/blocks';
import { explode, type RemovedBlock } from './world/explosion';
import { generateWorld, type GeneratedWorld } from './world/generator';
import { seedFromText } from './world/random';
import { hasLineOfSight, raycastVoxels, type VoxelHit } from './world/raycast';
import { WorldRenderer } from './world/worldRenderer';

const canvas = document.querySelector<HTMLCanvasElement>('#game');
if (!canvas) throw new Error('Missing <canvas id="game">');

const urlParams = new URLSearchParams(location.search);
const urlSeed = urlParams.get('seed');
if (urlSeed) config.world.seed = seedFromText(urlSeed);
// ?debug adds a tower, a wall and a bridge in front of the tank to try things out on.
if (urlParams.has('debug')) config.world.testScene = true;

/** What the world's seed was typed as, for showing in the menus. */
let seedText = urlSeed?.trim() || String(config.world.seed);

// Made before the saved settings go into the config, so it can reset to the values the game ships with.
const debug = new DebugPanel();
const shippedSettings = defaultSettings();

// Volume, mouse speed, graphics quality and aim mode, as left on the last visit.
const store = browserStore();
const settings = loadSettings(store);
applySettings(settings);
/** ?debug also opens the debug tools and goes straight into the game, without saving that as a setting. */
const debugFromUrl = urlParams.has('debug');

const hud = new Hud();
setDebugVisible(settings.debug || debugFromUrl);
const gameScene = openScene(canvas);
const input = new Input(window);
const pointer = new Pointer(canvas);
const score = new Score(readBest());

/** Say on the loading screen why the game cannot go on, and stop what was being done. */
function failLoading(message: string, error: unknown): never {
  hud.setLoading(message);
  throw error;
}

function openScene(target: HTMLCanvasElement): GameScene {
  try {
    return new GameScene(target);
  } catch (error) {
    return failLoading(
      'This game needs WebGL 2, which this browser could not start. Check that hardware acceleration is switched on, or try another browser.',
      error,
    );
  }
}

function readBest(): number {
  try {
    return Number(store?.getItem(BEST_KEY) ?? 0);
  } catch {
    return 0;
  }
}

function saveBest(): void {
  try {
    store?.setItem(BEST_KEY, String(score.best));
  } catch {
    // Storage full or blocked: the best count then lasts for this visit only.
  }
}

/**
 * Show or hide the debug tools: the tuning panel, the readout and the frame
 * meter. Hidden unless asked for, with F3, the settings menu or ?debug.
 */
function setDebugVisible(visible: boolean): void {
  debug.setVisible(visible);
  document.body.classList.toggle('debug-on', visible);
}
window.addEventListener('resize', () => gameScene.resize());

/** Resolves once the browser has had a chance to paint, so a loading message is visible. */
function nextPaint(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
}

// --- World -------------------------------------------------------------------

let generateMs = 0;
let meshMs = 0;

function generate(): GeneratedWorld {
  const start = performance.now();
  const result = generateWorld(config);
  generateMs = performance.now() - start;
  return result;
}

hud.setLoading('Building world…');
await nextPaint();
// The physics engine is a large download; fetch it while the world is built.
const physicsLoading = Physics.create();
let generated = generate();
const worldRenderer = new WorldRenderer(gameScene.scene, generated.world);

/** Mesh the whole world before showing it, and time how long that takes. */
async function meshWorld(): Promise<void> {
  const start = performance.now();
  try {
    await worldRenderer.flush();
  } catch (error) {
    failLoading('Part of the game did not load. Check your connection and reload the page.', error);
  }
  worldRenderer.warmUp(() => gameScene.render());
  meshMs = performance.now() - start;
  hud.setLoading(null);
}

/** Throw the world away and build a new one from the current config. */
async function regenerate(): Promise<void> {
  // The debug panel changes the seed itself, not the text it was typed as.
  if (seedFromText(seedText) !== config.world.seed) {
    useSeed(String(config.world.seed));
    menu.setSeed(seedText);
  }
  hud.setLoading('Building world…');
  await nextPaint();
  generated = generate();
  worldRenderer.setWorld(generated.world);
  debris.clear();
  wreckage.clear();
  pendingCollapses.length = 0;
  blasts.clear();
  physics.clearBlocks();
  weapons.reset();
  saveBest();
  score.reset();
  hud.clearToasts();
  worldUsed = false;
  spawnTank();
  await meshWorld();
}

// --- Tank and cameras --------------------------------------------------------

const physics = await physicsLoading.catch((error: unknown) =>
  failLoading('The physics engine did not load. Check your connection and reload the page.', error),
);
const particles = new Particles(gameScene.scene);
const glowParticles = new Particles(gameScene.scene, config.fx.maxGlowParticles, true);
const blasts = new Blasts(gameScene.scene, particles, glowParticles);
const debris = new Debris(gameScene.scene, physics);
const wreckage = new Wreckage(gameScene.scene, physics, debris, particles, worldRenderer.materials);
const tracers = new ShellTracers(gameScene.scene);
const shake = new Shake();
const sound = new Sound();
const weapons = new Weapons();
hud.setWeapons(weaponKeys.map((key) => weaponNames[key]));
const tank = new Tank(gameScene.scene);
// Browsers allow sound only once the player has clicked or pressed a key.
window.addEventListener('pointerdown', () => sound.unlock());
window.addEventListener('keydown', () => sound.unlock());
const chaseCamera = new ChaseCamera(gameScene.camera, pointer);
const flyCamera = new FlyCamera(gameScene.camera, input, pointer);
/** While true the free-fly debug camera is in charge and the tank ignores the keys. */
let flying = false;
/** What the crosshair is on; the turret turns towards it. Null while flying or aiming with the keys. */
let aimPoint: THREE.Vector3 | null = null;
const controls: TankControls = { throttle: 0, steer: 0, boost: false };
const turretKeys: TurretKeys = { turn: 0, raise: 0 };
/** The aim mode in effect; follows `config.controls.keyboardAim`. */
let keyboardAim = config.controls.keyboardAim;
/** With keyboard aim there is no click to dismiss the hint, so driving off dismisses it. */
let hintDismissed = false;

function spawnTank(): void {
  const { world, spawn } = generated;
  tank.place(world, spawn.x, spawn.z, 0);
  tank.render(1);
  chaseCamera.reset(tank.group.position, tank.state.yaw);
}
spawnTank();

function setFlying(on: boolean): void {
  flying = on;
  if (on) {
    // Carry on from where the chase camera is, at the normal field of view.
    const eye = gameScene.camera.position.clone();
    flyCamera.place(eye, eye.clone().add(gameScene.camera.getWorldDirection(new THREE.Vector3())));
    gameScene.resize();
  }
  hintDismissed = false;
  showHint();
}

/** Act on a change of `config.controls.keyboardAim`, whether from the T key, a menu or the debug panel. */
function syncAimMode(): void {
  if (keyboardAim === config.controls.keyboardAim) return;
  keyboardAim = config.controls.keyboardAim;
  settings.keyboardAim = keyboardAim;
  saveSettings(store, settings);
  menu.refresh();
  if (keyboardAim) {
    // Start from a known position: gun straight ahead. The mouse is no longer needed.
    tank.centerTurret();
    if (pointer.locked && !flying) document.exitPointerLock();
  }
  hintDismissed = false;
  showHint();
}

input.onPress('toggleFlyCamera', () => {
  // One of the debug tools: without them the key does nothing.
  if (flying || debug.isVisible) setFlying(!flying);
});
input.onPress('respawn', () => {
  if (!flying) tank.respawn(generated.world, generated.spawn);
});
input.onPress('toggleAimMode', () => {
  config.controls.keyboardAim = !config.controls.keyboardAim;
  debug.refresh();
  syncAimMode();
});
input.onPress('centerTurret', () => {
  if (!flying && keyboardAim) tank.centerTurret();
});
(['weapon1', 'weapon2', 'weapon3', 'weapon4', 'weapon5'] as const).forEach((action, index) => {
  input.onPress(action, () => {
    if (!flying) selectWeapon(index);
  });
});
input.onPress('slowMotion', () => {
  config.sim.timeScale = config.sim.timeScale === 1 ? config.sim.slowMotion : 1;
  debug.refresh();
});

// --- Shooting ----------------------------------------------------------------

const muzzle = new THREE.Vector3();
const barrelDirection = new THREE.Vector3();
const removedBlocks: RemovedBlock[] = [];
const blastPoint = new THREE.Vector3();

/** Everything that goes with a shell leaving the gun: recoil, flash, shake and noise. */
function shotEffects(): void {
  const { kick } = weapons.current;
  tank.recoil(kick);
  blasts.muzzle(muzzle, barrelDirection, kick);
  shake.add(config.shake.fire * kick);
  sound.fire(weaponKeys[weapons.selected]);
}

/** Fire the selected weapon if it is loaded. */
function fire(): void {
  tank.getMuzzlePosition(muzzle);
  tank.getBarrelDirection(barrelDirection);
  const fired = weapons.fire(
    muzzle.x,
    muzzle.y,
    muzzle.z,
    barrelDirection.x,
    barrelDirection.y,
    barrelDirection.z,
  );
  if (fired) shotEffects();
}

/** Send off the shells of a burst that are due this step, from wherever the gun now points. */
function continueBurst(stepSeconds: number): void {
  for (let due = weapons.burstShots(stepSeconds); due > 0; due--) {
    tank.getMuzzlePosition(muzzle);
    tank.getBarrelDirection(barrelDirection);
    weapons.launch(
      muzzle.x,
      muzzle.y,
      muzzle.z,
      barrelDirection.x,
      barrelDirection.y,
      barrelDirection.z,
    );
    shotEffects();
  }
}

/** Switch to a weapon, by its place in the row: 0 is the cannon. */
function selectWeapon(index: number): void {
  weapons.select(index);
  tank.weapon = weapons.current;
}

/**
 * Longest any one piece of explosion work has held up a step, in milliseconds:
 * either taking the blocks out or working out what falls.
 */
let slowestBlastMs = 0;
let lastBlastMs = 0;

function noteBlastTime(start: number): void {
  lastBlastMs = performance.now() - start;
  slowestBlastMs = Math.max(slowestBlastMs, lastBlastMs);
}

/** Add to the count of blocks destroyed, and pop up a message for any round number it passes. */
function countDestroyed(blockCount: number): void {
  for (const message of score.add(blockCount)) hud.toast(message);
}

// What comes loose counts as destroyed too, and a big fall gets a message of its own.
wreckage.onFall = (cluster) => {
  countDestroyed(cluster.count);
  const message = score.fall(cluster);
  if (message) hud.toast(message);
};

/** A blast whose blocks are gone but whose surroundings have yet to be checked for what now hangs in the air. */
interface PendingCollapse {
  blocks: RemovedBlock[];
  x: number;
  y: number;
  z: number;
}

const pendingCollapses: PendingCollapse[] = [];

/**
 * Take blocks out of the world with a blast. What that leaves hanging comes
 * down on the next step, see `settleCollapses`. Returns the number of blocks
 * destroyed.
 */
function breakBlocks(x: number, y: number, z: number, radius: number, power: number): number {
  const start = performance.now();
  const { world } = generated;
  removedBlocks.length = 0;
  explode(
    world,
    x,
    y,
    z,
    { radius, power, glassRadiusScale: config.explosion.glassRadiusScale },
    removedBlocks,
  );
  // Anything loose that was resting on these blocks must fall now, not when it next looks.
  for (const block of removedBlocks) physics.forgetBlock(world, block.x, block.y, block.z);
  if (removedBlocks.length > 0) pendingCollapses.push({ blocks: removedBlocks.slice(), x, y, z });
  countDestroyed(removedBlocks.length);
  noteBlastTime(start);
  return removedBlocks.length;
}

/**
 * Bring down what earlier blasts left hanging. This runs a step after the
 * blast, so a big explosion's work is spread over two frames instead of
 * landing in one, and with several blasts waiting it stops when it has used
 * its share of the step.
 */
function settleCollapses(): void {
  const start = performance.now();
  for (let done = 0; done < pendingCollapses.length; done++) {
    if (done > 0 && performance.now() - start >= config.collapse.stepBudgetMs) {
      pendingCollapses.splice(0, done);
      return;
    }
    const { blocks: gone, x, y, z } = pendingCollapses[done];
    const began = performance.now();
    wreckage.collapse(generated.world, gone, x, y, z);
    noteBlastTime(began);
  }
  pendingCollapses.length = 0;
}

/** Blow a hole in the world at a point, with rubble, fire, smoke, shake and noise. */
function detonate(x: number, y: number, z: number, radius: number, power: number): void {
  wreckage.blast(x, y, z, radius, power);
  breakBlocks(x, y, z, radius, power);
  debris.burst(removedBlocks, x, y, z);
  blasts.explosion(x, y, z, radius);
  blasts.shards(removedBlocks, Block.Glass, blocks[Block.Glass].debrisColor, x, y, z);
  const distance = gameScene.camera.position.distanceTo(blastPoint.set(x, y, z));
  shake.addExplosion(distance, radius);
  sound.explosion(distance, radius);
}

const dustColor = new THREE.Color();

/** A falling piece of structure has struck here: dust, a crunch, and it knocks out what it landed on. */
function punch(at: THREE.Vector3): void {
  const c = config.collapse;
  const distance = gameScene.camera.position.distanceTo(at);
  blasts.dustCloud(
    at.x,
    at.y,
    at.z,
    dustColor.set(config.fx.dustTint),
    c.landingPuffs,
    c.landingSpeed,
    c.dustSize,
    c.dustLife,
    c.dustGrowth,
  );
  sound.crunch(distance);
  shake.addExplosion(distance, c.punchRadius);
  if (breakBlocks(at.x, at.y, at.z, c.punchRadius, c.punchPower) === 0) return;
  debris.burst(removedBlocks, at.x, at.y, at.z, c.maxRubble);
}

const rammed: RemovedBlock[] = [];

/** The tank has smashed through some blocks: throw them ahead of it and bring down what they held up. */
function onRam(): void {
  const { world } = generated;
  const { state } = tank;
  for (const block of rammed) physics.forgetBlock(world, block.x, block.y, block.z);
  // Thrown from the middle of the tank, so the pieces fly on the way it is going.
  const middle = state.y + config.tank.height / 2;
  debris.burst(rammed, state.x, middle, state.z);
  blasts.shards(rammed, Block.Glass, blocks[Block.Glass].debrisColor, state.x, middle, state.z);
  wreckage.collapse(world, rammed, state.x, middle, state.z);
  countDestroyed(rammed.length);
  shake.add(config.ram.shake);
  sound.crunch(0);
}

const shellFrom = new THREE.Vector3();
const shellPath = new THREE.Vector3();

/**
 * Shells fly through the block world; this stops one that met a falling piece on
 * its way this step, before whatever block it reached. Returns whether it did.
 */
function meetsWreckage(shell: FlyingShell): boolean {
  if (wreckage.count === 0) return false;
  shellFrom.set(shell.previousX, shell.previousY, shell.previousZ);
  shellPath.set(shell.x, shell.y, shell.z).sub(shellFrom);
  const length = shellPath.length();
  if (length === 0) return false;
  const distance = physics.castPieces(shellFrom, shellPath.divideScalar(length), length);
  if (distance === null) return false;
  shell.x = shellFrom.x + shellPath.x * distance;
  shell.y = shellFrom.y + shellPath.y * distance;
  shell.z = shellFrom.z + shellPath.z * distance;
  return true;
}

/**
 * A shell has hit something: it goes off a little way in, along its line of
 * flight. `hit` is the block it struck, when it was a block of the world.
 */
function onShellImpact(shell: FlyingShell, hit?: VoxelHit): void {
  const weapon = weaponConfig(shell.weapon);
  const speed = Math.hypot(shell.velocityX, shell.velocityY, shell.velocityZ) || 1;
  const dig = weapon.penetration / speed;
  detonate(
    shell.x + shell.velocityX * dig,
    shell.y + shell.velocityY * dig,
    shell.z + shell.velocityZ * dig,
    weapon.radius,
    weapon.power,
  );
  // Metal that outlasts the shot throws sparks and rings.
  if (hit?.block === Block.Metal && generated.world.getBlock(hit.x, hit.y, hit.z) === Block.Metal) {
    blasts.sparks(shell.x, shell.y, shell.z, hit.normalX, hit.normalY, hit.normalZ);
    sound.ricochet(gameScene.camera.position.distanceTo(blastPoint.set(shell.x, shell.y, shell.z)));
  }
}

const lookDirection = new THREE.Vector3();

/** The block in the middle of the screen, for the readout and the debug editing clicks. */
function lookedAtBlock(): VoxelHit | null {
  const eye = gameScene.camera.position;
  gameScene.camera.getWorldDirection(lookDirection);
  return raycastVoxels(
    generated.world,
    eye.x,
    eye.y,
    eye.z,
    lookDirection.x,
    lookDirection.y,
    lookDirection.z,
    config.flyCamera.reach,
  );
}

// Debug editing while flying: left click removes a block, right click builds one.
pointer.onButton(0, () => {
  if (!flying) return;
  const hit = lookedAtBlock();
  if (!hit || hit.block === Block.Bedrock) return;
  const { world } = generated;
  world.setBlock(hit.x, hit.y, hit.z, Block.Air);
  physics.forgetBlock(world, hit.x, hit.y, hit.z);
  wreckage.collapse(world, [hit], hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
});
pointer.onButton(2, () => {
  if (!flying) return;
  const hit = lookedAtBlock();
  if (!hit) return;
  generated.world.setBlock(
    hit.x + hit.normalX,
    hit.y + hit.normalY,
    hit.z + hit.normalZ,
    Block.Brick,
  );
});

// --- Overlay -----------------------------------------------------------------

let keyLabel: KeyLabels | null = null;

function showHint(): void {
  const key = keyLabel;
  if (!key) return;
  const move = `${key('forward')} ${key('left')} ${key('back')} ${key('right')}`;
  const drive = `${move} drive · ${key('boost')} boost · ${key('respawn')} respawn`;
  const arrows = `${key('aimLeft')} ${key('aimRight')} ${key('aimUp')} ${key('aimDown')}`;
  let lines: string[];
  const pauseKeys = `Esc or ${key('pause', 1)} pauses`;
  if (flying) {
    lines = [
      'Free camera · click to look around · Esc releases the mouse',
      `${move} fly · ${key('up')} up · ${key('down')} down · ${key('fast')} faster`,
      `Left click removes a block · Right click places a brick · ${key('toggleFlyCamera')} back to the tank`,
    ];
  } else if (keyboardAim) {
    lines = [
      `Keyboard aim · ${key('toggleAimMode')} switches to mouse aim`,
      drive,
      `${arrows} turn the turret and raise the gun · ${key('centerTurret')} centres it · ${key('fire')} fires`,
      `1–5 weapons · ${key('slowMotion')} slow motion · wheel zooms · ${pauseKeys}`,
    ];
  } else {
    lines = [
      `Click to aim with the mouse · ${key('toggleAimMode')} switches to keyboard aim`,
      `${drive} · Left click or ${key('fire')} fires`,
      `1–5 weapons · ${key('slowMotion')} slow motion · wheel zooms · hold right click to zoom the aim`,
      pauseKeys,
    ];
  }
  if (debug.isVisible && !flying) {
    lines.push(`${key('toggleFlyCamera')} free camera · F3 hides the debug tools`);
  }
  // Browsers that cannot report the layout show QWERTY names; keys go by position.
  if (!key.exact) lines.push('On AZERTY the driving keys are Z Q S D');
  hud.setHint(lines);
  updateOverlay();
}

/** Show the hint until the player is under way, and the crosshair only when the mouse aims. */
function updateOverlay(): void {
  const playing = mode === 'playing';
  const keysOnly = keyboardAim && !flying;
  hud.setCrosshairVisible(playing && pointer.locked && !keysOnly);
  hud.setHintVisible(playing && !pointer.locked && !(keysOnly && hintDismissed));
}

pointer.onLockChange((locked) => {
  // Esc lets go of the mouse without the page hearing the key, so losing the mouse
  // is what pauses. Not with the debug tools up: there it is let go to use the panel.
  if (!locked && mode === 'playing' && !keyboardAim && !flying && !debug.isVisible) pause();
  updateOverlay();
});
void loadKeyLabels().then((labels) => {
  keyLabel = labels;
  showHint();
  menu.refresh();
});

// --- Start screen and pause menu -----------------------------------------------

/**
 * `start`: the start screen, over a view circling the tank. `playing`: the
 * game. `paused`: the pause menu, with the world standing still behind it.
 */
let mode: 'start' | 'playing' | 'paused' = 'paused';
/** Whether the present world has been played in, so that Play on the start screen should build it afresh. */
let worldUsed = false;

/** The keys and what they do, as printed on this keyboard, for the start screen. */
function controlList(withKeys: boolean): [string, string][] {
  const key = keyLabel;
  if (!key) return [];
  const rows: [string, string][] = [
    [`${key('forward')} ${key('left')} ${key('back')} ${key('right')}`, 'Drive and turn'],
    [key('boost'), 'Boost: ram through walls at speed'],
  ];
  if (withKeys) {
    rows.push(
      [`${key('aimLeft')} ${key('aimRight')}`, 'Turn the turret'],
      [`${key('aimUp')} ${key('aimDown')}`, 'Raise and lower the gun'],
      [key('centerTurret'), 'Centre the turret'],
      [key('fire'), 'Fire (hold to keep firing)'],
    );
  } else {
    rows.push(
      ['Mouse', 'Aim'],
      [`Left click / ${key('fire')}`, 'Fire (hold to keep firing)'],
      ['Right click', 'Hold to zoom the aim'],
    );
  }
  rows.push(
    ['1 2 3 4 5', 'Cannon, machine gun, mortar, rockets, mega bomb'],
    ['Mouse wheel', 'Camera nearer or further'],
    [key('slowMotion'), 'Slow motion'],
    [key('respawn'), 'Put the tank back on its tracks'],
    [key('toggleAimMode'), withKeys ? 'Switch to mouse aim' : 'Switch to keyboard aim'],
    [`Esc / ${key('pause', 1)}`, 'Pause'],
  );
  return rows;
}

/** Take a seed as typed, or make one up if nothing was. */
function useSeed(text: string): void {
  seedText = text.trim() || String(100000 + Math.floor(Math.random() * 900000));
  config.world.seed = seedFromText(seedText);
}

/** Put a menu in charge: the game stops, falls silent and lets go of the keys and the mouse. */
function stopForMenu(): void {
  input.setEnabled(false);
  sound.setMuted(true);
  if (pointer.locked) document.exitPointerLock();
  saveBest();
  updateOverlay();
}

function showStartScreen(): void {
  mode = 'start';
  stopForMenu();
  if (flying) setFlying(false);
  menu.showStart(seedText);
}

function pause(): void {
  if (mode !== 'playing') return;
  mode = 'paused';
  stopForMenu();
  menu.showPause(seedText, score.destroyed, score.best);
}

/** Close the menus and play. */
function play(): void {
  const fromStart = mode === 'start';
  mode = 'playing';
  worldUsed = true;
  menu.hide();
  input.setEnabled(true);
  sound.setMuted(false);
  // Only once the player has clicked or pressed something; browsers refuse sound before that.
  if (navigator.userActivation?.hasBeenActive ?? true) sound.unlock();
  // From the circling view, back to behind the tank.
  if (fromStart) chaseCamera.reset(tank.group.position, tank.state.yaw);
  if (!keyboardAim && !flying) pointer.capture();
  hintDismissed = false;
  showHint();
}

/** Build the world for a seed, unless it is the untouched one already there, then play in it. */
async function playSeed(text: string, always: boolean): Promise<void> {
  const before = config.world.seed;
  useSeed(text);
  if (always || worldUsed || config.world.seed !== before) {
    // Capture the mouse now, while the click or key press that asked for this still counts.
    if (!keyboardAim) pointer.capture();
    menu.hide();
    mode = 'paused';
    await regenerate();
  }
  play();
}

/** `settings.debug` as last acted on. The tools can be open without it, through ?debug. */
let debugSetting = settings.debug;

/** Open or close the debug tools because the player asked for it, and remember that. */
function chooseDebug(on: boolean): void {
  settings.debug = debugSetting = on;
  saveSettings(store, settings);
  setDebugVisible(on);
  // The free camera is one of the debug tools.
  if (!on && flying) setFlying(false);
  menu.refresh();
  showHint();
}

/** Save the settings and put them into effect, after a menu changed one. */
function settingsChanged(): void {
  saveSettings(store, settings);
  applySettings(settings);
  gameScene.applyConfig();
  debug.refresh();
  syncAimMode();
  if (settings.debug !== debugSetting) chooseDebug(settings.debug);
}

const menu = new Menu(settings, shippedSettings, {
  play: (seed) => void playSeed(seed, false),
  resume: play,
  newWorld: (seed) => void playSeed(seed, true),
  toTitle: showStartScreen,
  settingsChanged,
  controls: controlList,
});

input.onPress('toggleDebug', () => chooseDebug(!debug.isVisible));
input.onPress('pause', pause);
// Leaving the tab pauses, so nothing happens while the player is not looking.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause();
});
window.addEventListener('pagehide', saveBest);

const gunTarget = new THREE.Vector3();
const predicted: Shell = { x: 0, y: 0, z: 0, velocityX: 0, velocityY: 0, velocityZ: 0 };
const sightline = new THREE.Vector3();
const toTank = new THREE.Vector3();

/** What the gun should be laid on for the shot to go where the crosshair is. */
function crosshairAim(tankPosition: THREE.Vector3): THREE.Vector3 {
  const { world } = generated;
  const { camera } = gameScene;
  const point = chaseCamera.getAimPoint(world, tankPosition);
  camera.getWorldDirection(sightline);
  const tankDepth = sightline.dot(toTank.copy(tankPosition).sub(camera.position));
  return aimThroughCrosshair(
    world,
    tank,
    weapons.current,
    camera.position,
    sightline,
    tankDepth + config.controls.aimNearest,
    point,
  );
}

/** Step used to predict where a shell will land. Coarser than the game's own step, as it runs every frame. */
const PREDICTION_STEP = 1 / 30;
/** A landing point counts as in view if nothing blocks the camera's line to it until this close, in blocks. */
const MARKER_SIGHT_TOLERANCE = 1;

/** Put the gun marker where a shell fired now would land, and show how loaded the gun is. */
function updateGunMarker(): void {
  // With keyboard aim the marker is the only sight, so it shows without the mouse captured.
  if (flying || !(pointer.locked || keyboardAim)) {
    hud.setGunMarker(null);
    return;
  }
  const c = weapons.current;
  tank.getMuzzlePosition(muzzle);
  tank.getBarrelDirection(barrelDirection);
  predicted.x = muzzle.x;
  predicted.y = muzzle.y;
  predicted.z = muzzle.z;
  predicted.velocityX = barrelDirection.x * c.shellSpeed;
  predicted.velocityY = barrelDirection.y * c.shellSpeed;
  predicted.velocityZ = barrelDirection.z * c.shellSpeed;
  if (!traceShell(generated.world, predicted, c.shellGravity, PREDICTION_STEP, c.maxFlightTime)) {
    hud.setGunMarker(null);
    return;
  }
  // The marker is drawn over everything, so say when the landing point is really
  // behind what it appears to be on, such as the far side of a house.
  const eye = gameScene.camera.position;
  const inView = hasLineOfSight(
    generated.world,
    eye.x,
    eye.y,
    eye.z,
    predicted.x,
    predicted.y,
    predicted.z,
    MARKER_SIGHT_TOLERANCE,
  );
  gunTarget.set(predicted.x, predicted.y, predicted.z);
  gameScene.camera.updateMatrixWorld();
  gunTarget.project(gameScene.camera);
  const onScreen = gunTarget.z < 1 && Math.abs(gunTarget.x) <= 1 && Math.abs(gunTarget.y) <= 1;
  hud.setGunMarker(
    onScreen ? { x: (gunTarget.x + 1) / 2, y: (1 - gunTarget.y) / 2 } : null,
    inView,
  );
  hud.setReload(weapons.readiness);
}

debug.onChange(() => {
  gameScene.applyConfig();
  syncAimMode();
});
debug.onFinishChange((change) => {
  // Colours and shading are baked into the chunk meshes.
  const isBlock = (blocks as object[]).includes(change.object);
  if (change.object === config.mesh || isBlock) worldRenderer.remeshAll();
  // The tank's size and colours are baked into its model and its collision box.
  if (change.object === config.tank) tank.rebuildModel();
  if (change.object === config.tank || change.object === config.debris) physics.rebuildTank();
});
debug.addAction('Reset to defaults', () => {
  // Everything as the game ships, with the player's own settings on top, as on opening the page.
  const own = { ...settings };
  debug.reset();
  Object.assign(settings, own);
  settingsChanged();
});
debug.addAction('Regenerate world', () => void regenerate());
debug.addAction('Reset best count', () => {
  score.best = 0;
  saveBest();
});

let readoutTime = 0;

function updateReadout(time: number): void {
  if (!debug.isVisible || time - readoutTime < 1000 / config.debug.readoutRate) return;
  readoutTime = time;
  const { world } = generated;
  const eye = gameScene.camera.position;
  const hit = lookedAtBlock();
  const { render } = gameScene.renderer.info;
  const { state } = tank;
  debug.setReadout([
    `seed ${config.world.seed} · world ${world.sizeX} x ${world.sizeY} x ${world.sizeZ}`,
    `generated in ${generateMs.toFixed(0)} ms · meshed in ${meshMs.toFixed(0)} ms`,
    `tank ${state.x.toFixed(1)}, ${state.y.toFixed(1)}, ${state.z.toFixed(1)} · speed ${state.speed.toFixed(1)} · ${state.grounded ? 'on the ground' : 'falling'}`,
    `camera ${eye.x.toFixed(1)}, ${eye.y.toFixed(1)}, ${eye.z.toFixed(1)}${flying ? ' (free)' : ''}`,
    hit
      ? `looking at ${blocks[hit.block].name} (${hit.x}, ${hit.y}, ${hit.z})`
      : 'looking at nothing',
    `rubble ${debris.count} · falling pieces ${wreckage.count} · blocks with collision ${physics.blockColliderCount} · shells ${weapons.shells.length}`,
    `explosion work: last ${lastBlastMs.toFixed(1)} ms · slowest in one step ${slowestBlastMs.toFixed(1)} ms`,
    `chunks to mesh ${worldRenderer.pendingCount} · world triangles ${worldRenderer.triangleCount.toLocaleString()}`,
    `drawn this frame: ${render.calls} calls, ${render.triangles.toLocaleString()} triangles (shadows included)`,
  ]);
}

// For poking at the game from the browser console, e.g.
//   game.world.setBlock(256, 20, 256, game.Block.Metal)
Object.assign(window, {
  game: {
    get world() {
      return generated.world;
    },
    config,
    Block,
    blocks,
    tank,
    weapons,
    debris,
    wreckage,
    physics,
    sound,
    shake,
    score,
    settings,
    menu,
    /** 'start', 'playing' or 'paused'. */
    get mode() {
      return mode;
    },
    /** Start playing in the world a seed gives: game.play('castle') */
    play: (seed = seedText) => playSeed(seed, false),
    pause,
    /** After changing game.settings by hand: save them and put them into effect. */
    settingsChanged,
    scene: gameScene,
    renderer: worldRenderer,
    regenerate,
    /** Switch to the free camera at a point: game.view(x, y, z, lookAtX, lookAtY, lookAtZ) */
    view(x: number, y: number, z: number, tx: number, ty: number, tz: number) {
      setFlying(true);
      flyCamera.place(new THREE.Vector3(x, y, z), new THREE.Vector3(tx, ty, tz));
    },
    /** Fire the selected weapon, if it is loaded. */
    fire,
    /** Switch weapon: game.selectWeapon(0) is the cannon, 4 the mega bomb. */
    selectWeapon,
    /** Set off an explosion: game.explode(x, y, z, radius, power) */
    explode(
      x: number,
      y: number,
      z: number,
      radius = config.cannon.radius,
      power = config.cannon.power,
    ) {
      detonate(x, y, z, radius, power);
    },
    /** Put the tank down somewhere: game.placeTank(x, z, yawInDegrees) */
    placeTank(x: number, z: number, yawDegrees = 0) {
      tank.place(generated.world, x, z, THREE.MathUtils.degToRad(yawDegrees));
      setFlying(false);
    },
  },
});

// --- Loop --------------------------------------------------------------------

/**
 * One fixed step of game logic, in the order the plan lays out: input, tank,
 * projectiles, explosions and what they bring down, then physics.
 */
function update(stepSeconds: number): void {
  if (flying) {
    controls.throttle = controls.steer = 0;
    controls.boost = false;
    turretKeys.turn = turretKeys.raise = 0;
  } else {
    controls.throttle = Number(input.isDown('forward')) - Number(input.isDown('back'));
    controls.steer = Number(input.isDown('left')) - Number(input.isDown('right'));
    controls.boost = input.isDown('boost');
    turretKeys.turn = Number(input.isDown('aimLeft')) - Number(input.isDown('aimRight'));
    turretKeys.raise = Number(input.isDown('aimUp')) - Number(input.isDown('aimDown'));
    if (keyboardAim && !hintDismissed && (controls.throttle !== 0 || controls.steer !== 0)) {
      hintDismissed = true;
      updateOverlay();
    }
  }
  settleCollapses();
  const aim = flying ? null : keyboardAim ? turretKeys : aimPoint;
  // At speed the tank goes through what it would otherwise stop against.
  rammed.length = 0;
  ramBlocks(generated.world, tank.state, stepSeconds, rammed);
  if (rammed.length > 0) onRam();
  tank.update(controls, aim, generated.world, stepSeconds);
  tank.emitDust(particles, generated.world, stepSeconds);

  // Holding the button or key keeps firing as fast as the gun reloads.
  if (!flying && (input.isDown('fire') || pointer.isButtonDown(0))) fire();
  continueBurst(stepSeconds);
  weapons.update(generated.world, stepSeconds, onShellImpact, meetsWreckage);
  for (const shell of weapons.shells) {
    for (let puffs = weaponConfig(shell.weapon).trail; puffs >= 1; puffs--) {
      blasts.trail(shell.x, shell.y, shell.z);
    }
  }

  tank.getBodyPose(bodyPosition, bodyRotation);
  physics.setTank(bodyPosition, bodyRotation);
  debris.beforeStep(generated.world, stepSeconds);
  wreckage.beforeStep(generated.world, stepSeconds);
  physics.step(stepSeconds);
  debris.afterStep();
  wreckage.afterStep(stepSeconds);
  // Pieces that broke on landing knock blocks out of what they hit, which may bring down more.
  for (const at of wreckage.punches) punch(at);
  wreckage.punches.length = 0;
}

const bodyPosition = new THREE.Vector3();
const bodyRotation = new THREE.Quaternion();
const shakeOffset = new THREE.Vector3();

const unshaken = new THREE.Vector3();

/** Whether there is something solid at a point `below` blocks under the camera. */
function solidUnderCamera(position: THREE.Vector3, below: number): boolean {
  const block = generated.world.getBlock(
    Math.floor(position.x),
    Math.floor(position.y - below),
    Math.floor(position.z),
  );
  return blocks[block].obstructs;
}

/**
 * Rattle the camera, but never into the ground or a wall: the chase camera
 * keeps only a small gap from what is around it, and a big shake is larger.
 */
function shakeCamera(): void {
  const { position } = gameScene.camera;
  unshaken.copy(position);
  position.add(shake.offset(shakeOffset));
  // Close to the ground it shakes sideways and upwards only.
  if (solidUnderCamera(position, config.chaseCamera.collisionMargin)) {
    position.y = Math.max(position.y, unshaken.y);
  }
  if (solidUnderCamera(position, 0)) position.copy(unshaken);
}

const timestep = new FixedTimestep();
const readinessOf = (weapon: number): number => weapons.readinessOf(weapon);
/** Whether the slow-motion notice is up. */
let slowShown = false;
const gunHeading: GunHeading = { yaw: 0, pitch: 0 };

const orbitTarget = new THREE.Vector3();
let orbitAngle = 0;

/** The view behind the start screen: circling the tank from above. */
function orbitCamera(frameSeconds: number, around: THREE.Vector3): void {
  const m = config.menu;
  const { camera } = gameScene;
  orbitAngle += THREE.MathUtils.degToRad(m.orbitSpeed) * frameSeconds;
  camera.position.set(
    around.x + Math.sin(orbitAngle) * m.orbitRadius,
    around.y + m.orbitHeight,
    around.z + Math.cos(orbitAngle) * m.orbitRadius,
  );
  camera.lookAt(orbitTarget.copy(around).setY(around.y + m.orbitLookUp));
  if (camera.fov !== config.render.fov) {
    camera.fov = config.render.fov;
    camera.updateProjectionMatrix();
  }
}

const qualityProbe = new QualityProbe();
/** True until the frame rate has been judged, or the player has picked a quality. */
let probingQuality = !settings.qualityChosen;
let qualityLowered = false;

/** On a machine that has not been given a graphics quality, lower it if the game runs slowly. */
function probeQuality(frameSeconds: number): void {
  if (!probingQuality) return;
  if (settings.qualityChosen) {
    probingQuality = false;
    return;
  }
  const tooSlow = qualityProbe.frame(frameSeconds);
  if (tooSlow === null) return;
  const lower = tooSlow ? lowerQuality(settings.quality) : null;
  if (lower === null) {
    probingQuality = false;
    // One message for the whole adjustment, however many steps it took.
    if (qualityLowered) hud.toast(`Graphics set to ${settings.quality} for a smoother game`);
    return;
  }
  settings.quality = lower;
  qualityLowered = true;
  applySettings(settings);
  gameScene.applyConfig();
  debug.refresh();
  menu.refresh();
  // Measure again at the new quality.
  qualityProbe.restart();
}

await meshWorld();
if (debugFromUrl) play();
else showStartScreen();
let previousTime = performance.now();
/** How far between two steps the last frame was drawn; kept while the game stands still. */
let alpha = 1;

function frame(time: number): void {
  debug.frameStart();

  const frameSeconds = Math.min((time - previousTime) / 1000, config.sim.maxFrameTime);
  previousTime = time;
  const playing = mode === 'playing';
  if (playing) {
    alpha = timestep.advance(
      frameSeconds * config.sim.timeScale,
      1 / config.sim.tickRate,
      config.sim.maxFrameTime,
      update,
    );
  }

  // Cameras run per frame on real time, so looking around stays smooth in slow motion.
  tank.render(alpha);
  const tankPosition = tank.group.position;
  if (mode === 'start') {
    orbitCamera(frameSeconds, tankPosition);
    aimPoint = null;
    gameScene.setShadowFocus(tankPosition);
  } else if (!playing) {
    // Paused: the view stays as it was.
  } else if (flying) {
    flyCamera.update(frameSeconds);
    aimPoint = null;
    gameScene.setShadowFocus(gameScene.camera.position);
  } else {
    const boosting = controls.boost && controls.throttle > 0;
    if (keyboardAim) {
      gunHeading.yaw = tank.getGunYaw();
      // A lobbing weapon points at the sky; the camera stays on the ground ahead.
      gunHeading.pitch = weapons.current.lob ? 0 : tank.barrelPitch;
    }
    chaseCamera.update(
      frameSeconds,
      tankPosition,
      generated.world,
      boosting,
      keyboardAim ? gunHeading : null,
    );
    aimPoint = keyboardAim ? null : crosshairAim(tankPosition);
    gameScene.setShadowFocus(tankPosition);
  }
  const inGame = mode !== 'start';
  if (playing) updateGunMarker();
  else hud.setGunMarker(null);
  hud.setWeaponsVisible(inGame && !flying);
  hud.setScoreVisible(inGame);
  hud.setScore(score.destroyed, score.best);
  hud.updateWeapons(weapons.selected, readinessOf);
  const slow = inGame && config.sim.timeScale < 1;
  if (slow !== slowShown) {
    slowShown = slow;
    hud.setNotice(slow ? 'SLOW MOTION' : null);
  }
  probeQuality(frameSeconds);

  if (playing) {
    sound.engine(tank.state.speed / config.tank.topSpeed, Math.abs(controls.throttle));
    score.update(frameSeconds);
    hud.updateToasts(frameSeconds, config.score.toastSeconds);
    // Shake after aiming, so it rattles the view without rattling the gun.
    shake.update(frameSeconds);
    if (!flying) shakeCamera();

    const effectSeconds = frameSeconds * config.sim.timeScale;
    particles.update(effectSeconds);
    glowParticles.update(effectSeconds);
    blasts.update(effectSeconds);
  }
  debris.render(alpha);
  wreckage.render(alpha);
  tracers.render(weapons.shells, alpha);

  worldRenderer.update();
  gameScene.render();
  updateReadout(time);

  debug.frameEnd();
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
