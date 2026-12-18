import * as THREE from 'three';
import { ArenaView, REPAIR_COLOR } from './arcade/arenaView';
import { Bot } from './arcade/bot';
import { crateAmmo } from './arcade/crates';
import type { Kill } from './arcade/match';
import { botLooks } from './arcade/roster';
import { NOBODY, Round, type Fighter, type RoundHandlers } from './arcade/round';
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
  isMapName,
  loadSettings,
  lowerQuality,
  QualityProbe,
  saveSettings,
  type GameMode,
} from './settings';
import { aimThroughCrosshair } from './tank/aim';
import { AIM_HEIGHT, AimAssist, type AssistTarget } from './tank/aimAssist';
import { traceShell, type Shell } from './tank/ballistics';
import { clearIntent, createIntent } from './tank/intent';
import { Tank } from './tank/tank';
import { ramBlocks } from './tank/ram';
import { Weapons, weaponColors, weaponConfig, weaponNames, type FlyingShell } from './tank/weapons';
import {
  ArcadeHud,
  clockText,
  type BoardRow,
  type FeedEntry,
  type FeedName,
  type RadarDot,
} from './ui/arcadeHud';
import type { KeyRow } from './ui/dom';
import { DebugPanel } from './ui/debug';
import { Hud } from './ui/hud';
import { MAP_NAMES, Menu, type ResultRow } from './ui/menu';
import { Block, blocks } from './world/blocks';
import { explode, type RemovedBlock } from './world/explosion';
import { generateWorld, type GeneratedWorld } from './world/generator';
import { seedFromText } from './world/random';
import { Sea } from './world/sea';
import { hasLineOfSight, raycastVoxels, type LineTest, type VoxelHit } from './world/raycast';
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
// ?map=harbour picks the map, as choosing it on the start screen does.
const urlMap = urlParams.get('map')?.trim().toLowerCase();
if (isMapName(urlMap)) settings.map = urlMap;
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

/**
 * Tell the stylesheet how large one pixel of the screen is. What has to be
 * drawn sharp is sized in whole ones. It changes with the zoom of the page and
 * from one screen to the next, and then the question asked here stops being
 * true, which is the moment to measure again.
 */
function measurePixel(): void {
  const density = window.devicePixelRatio;
  document.documentElement.style.setProperty('--pixel', `${1 / density}px`);
  window
    .matchMedia(`(resolution: ${density}dppx)`)
    .addEventListener('change', measurePixel, { once: true });
}
measurePixel();

/** Resolves once the browser has had a chance to paint, so a loading message is visible. */
function nextPaint(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
}

// --- World -------------------------------------------------------------------

let generateMs = 0;
let meshMs = 0;
/** Whether the player's tank was in the water on the last step, so as to say so once as it goes in. */
let wet = false;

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
const sea = new Sea(gameScene.scene);
sea.setWorld(generated.world);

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
  // Asked for from the debug panel in the middle of a game: that stands still until there is something to see.
  const wasPlaying = mode === 'playing';
  if (wasPlaying) {
    mode = 'paused';
    sound.setMuted(true);
  }
  // The debug panel changes the seed itself, not the text it was typed as.
  if (seedFromText(seedText) !== config.world.seed) {
    useSeed(String(config.world.seed));
    menu.setSeed(seedText);
  }
  // It changes the map there too, and that is then the map the menus show.
  if (isMapName(config.world.map) && settings.map !== config.world.map) {
    settings.map = config.world.map;
    saveSettings(store, settings);
    menu.refresh();
  }
  hud.setLoading('Building world…');
  await nextPaint();
  generated = generate();
  worldRenderer.setWorld(generated.world);
  sea.setWorld(generated.world);
  wet = false;
  debris.clear();
  wreckage.clear();
  pendingCollapses.length = 0;
  blasts.clear();
  physics.clearBlocks();
  for (const fighter of fighters) fighter.weapons.reset();
  saveBest();
  score.reset();
  hud.clearToasts();
  worldUsed = false;
  spawnTank();
  applyGameMode();
  await meshWorld();
  if (wasPlaying) {
    mode = 'playing';
    sound.setMuted(false);
    updateOverlay();
  }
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
hud.setWeapons(
  weaponKeys.map((key) => ({
    key,
    name: weaponNames[key],
    color: weaponColors[key],
    // A gun that is loaded again in an instant has nothing worth showing.
    rapid: config[key].reload < 0.3,
  })),
);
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
/**
 * The player's tank and what goes with it. Every tank in the game is stepped
 * from its `intent`; for this one the keys and the mouse fill that in.
 */
const player: Fighter = {
  id: 0,
  name: 'You',
  color: config.tank.hullColor,
  tank,
  weapons,
  intent: createIntent(),
  bot: null,
  aim: new THREE.Vector3(),
};
/** Every tank in the game: the player's, then in an arcade round the bots'. */
let fighters: Fighter[] = [player];
/** The arcade round being played, or null in free play. */
let round: Round | null = null;
/** How the present world is being played. */
let gameMode: GameMode = 'free';
const arenaView = new ArenaView(gameScene.scene);
const arcadeHud = new ArcadeHud();
const controls = player.intent.controls;
const turretKeys = player.intent.aimKeys;
/** The aim mode in effect; follows `config.controls.keyboardAim`. */
let keyboardAim = config.controls.keyboardAim;
/** With keyboard aim there is no click to dismiss the hint, so driving off dismisses it. */
let hintDismissed = false;
/** Keyboard aim: the gun follows enemies and raises itself. Follows `config.controls.aimAssist`. */
let aimHelp = config.controls.aimAssist;
const aimAssist = new AimAssist();
const assistSelf = { x: 0, y: 0, z: 0, gunYaw: 0, centring: false };
/** The other tanks, for the gun to follow: one entry each, reused from step to step. */
const assistTargets: AssistTarget[] = [];
/**
 * A turning key went down since the last step: 1 for left, -1 for right. A
 * quick tap can be over before a step sees the key held, and a tap is what
 * moves the gun on to the next enemy.
 */
let aimTap = 0;

function spawnTank(): void {
  const { world, spawn } = generated;
  tank.place(world, spawn.x, spawn.z, 0);
  tank.render(1);
  aimAssist.reset();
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
  // Whoever the gun followed when it was last aimed with the keys is forgotten.
  aimAssist.reset();
  if (keyboardAim) {
    // Start from a known position: gun straight ahead. The mouse is no longer needed.
    tank.centerTurret();
    if (pointer.locked && !flying) document.exitPointerLock();
  }
  hintDismissed = false;
  showHint();
}

/** Act on a change of `config.controls.aimAssist`, whether from the L key, a menu or the debug panel. */
function syncAimAssist(): void {
  if (aimHelp === config.controls.aimAssist) return;
  aimHelp = config.controls.aimAssist;
  settings.aimAssist = aimHelp;
  saveSettings(store, settings);
  menu.refresh();
  aimAssist.reset();
  if (mode === 'playing') hud.toast(aimHelp ? 'Aim help on' : 'Aim help off: the gun is yours');
  showHint();
}

input.onPress('toggleFlyCamera', () => {
  // One of the debug tools: without them the key does nothing.
  if (flying || debug.isVisible) setFlying(!flying);
});
input.onPress('respawn', () => {
  if (flying) return;
  if (round) {
    // In a round it is for getting out of a hole, not out of a fight.
    if (!round.running || !round.isAlive(player.id) || unstickWait > 0) return;
    unstickWait = config.arcade.unstickCooldown;
    round.putBack(player, generated.world);
  } else {
    tank.respawn(generated.world, generated.spawn);
  }
  aimAssist.reset();
});
input.onPress('toggleAimMode', () => {
  config.controls.keyboardAim = !config.controls.keyboardAim;
  debug.refresh();
  syncAimMode();
});
input.onPress('toggleAimAssist', () => {
  // The help is for keyboard aim: with the mouse the key does nothing.
  if (flying || !keyboardAim) return;
  config.controls.aimAssist = !config.controls.aimAssist;
  debug.refresh();
  syncAimAssist();
});
input.onPress('aimLeft', () => (aimTap = 1));
input.onPress('aimRight', () => (aimTap = -1));
input.onPress('centerTurret', () => {
  if (flying || !keyboardAim) return;
  tank.centerTurret();
  aimAssist.centre();
});
(['weapon1', 'weapon2', 'weapon3', 'weapon4', 'weapon5'] as const).forEach((action, index) => {
  input.onPress(action, () => {
    if (!flying) selectWeapon(index);
  });
});
input.onPress('slowMotion', () => {
  // Not while others are fighting at full speed.
  if (round) return;
  config.sim.timeScale = config.sim.timeScale === 1 ? config.sim.slowMotion : 1;
  debug.refresh();
});

// --- Shooting ----------------------------------------------------------------

const muzzle = new THREE.Vector3();
const barrelDirection = new THREE.Vector3();
const removedBlocks: RemovedBlock[] = [];
const blastPoint = new THREE.Vector3();

/**
 * Everything that goes with a shell leaving a gun: recoil, flash, shake and
 * noise. Another tank's gun is heard from where it is, and does not shake the view.
 */
function shotEffects(fighter: Fighter): void {
  const { kick } = fighter.weapons.current;
  const key = weaponKeys[fighter.weapons.selected];
  fighter.tank.recoil(kick);
  blasts.muzzle(muzzle, barrelDirection, kick);
  if (fighter === player) {
    shake.add(config.shake.fire * kick);
    sound.fire(key);
  } else {
    sound.fire(key, gameScene.camera.position.distanceTo(muzzle));
  }
}

/** Fire a tank's selected weapon if it is loaded: the player's, unless another is given. */
function fire(fighter: Fighter = player): void {
  fighter.tank.getMuzzlePosition(muzzle);
  fighter.tank.getBarrelDirection(barrelDirection);
  const fired = fighter.weapons.fire(
    muzzle.x,
    muzzle.y,
    muzzle.z,
    barrelDirection.x,
    barrelDirection.y,
    barrelDirection.z,
  );
  if (fired) shotEffects(fighter);
}

/** Send off the shells of a burst that are due this step, from wherever the gun now points. */
function continueBurst(fighter: Fighter, stepSeconds: number): void {
  for (let due = fighter.weapons.burstShots(stepSeconds); due > 0; due--) {
    fighter.tank.getMuzzlePosition(muzzle);
    fighter.tank.getBarrelDirection(barrelDirection);
    fighter.weapons.launch(
      muzzle.x,
      muzzle.y,
      muzzle.z,
      barrelDirection.x,
      barrelDirection.y,
      barrelDirection.z,
    );
    shotEffects(fighter);
  }
}

/**
 * Switch a tank to a weapon, by its place in the row: 0 is the cannon. The
 * player's tank, unless another is given. A weapon with no shots left stays put away.
 */
function selectWeapon(index: number, fighter: Fighter = player): void {
  if (fighter.weapons.ammo[index] <= 0) return;
  fighter.weapons.select(index);
  fighter.tank.weapon = fighter.weapons.current;
  fighter.intent.weapon = fighter.weapons.selected;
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

/**
 * Add to the count of blocks destroyed, and pop up a message for any round
 * number it passes. In an arcade round the blocks go to the tank that broke
 * them instead, to settle a tie on kills; `owner` is that tank, or `NOBODY`.
 */
function countDestroyed(blockCount: number, owner: number): void {
  if (round) {
    if (owner !== NOBODY) round.match.addBlocks(owner, blockCount);
    return;
  }
  for (const message of score.add(blockCount)) hud.toast(message);
}

/** Whose doing it is when something comes loose: set before the world is asked what now hangs in the air. */
let fallOwner = NOBODY;

// What comes loose counts as destroyed too, and a big fall gets a message of its own.
wreckage.onFall = (cluster) => {
  countDestroyed(cluster.count, fallOwner);
  // In a round, only for what the player brought down.
  if (round && fallOwner !== player.id) return;
  const message = score.fall(cluster);
  if (message) hud.toast(message);
};

/** A blast whose blocks are gone but whose surroundings have yet to be checked for what now hangs in the air. */
interface PendingCollapse {
  blocks: RemovedBlock[];
  x: number;
  y: number;
  z: number;
  /** The tank whose blast it was, or `NOBODY`. */
  owner: number;
}

const pendingCollapses: PendingCollapse[] = [];

/**
 * Take blocks out of the world with a blast. What that leaves hanging comes
 * down on the next step, see `settleCollapses`. Returns the number of blocks
 * destroyed. `owner` is the tank to credit with them in an arcade round.
 */
function breakBlocks(
  x: number,
  y: number,
  z: number,
  radius: number,
  power: number,
  owner = NOBODY,
): number {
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
  if (removedBlocks.length > 0) {
    pendingCollapses.push({ blocks: removedBlocks.slice(), x, y, z, owner });
  }
  countDestroyed(removedBlocks.length, owner);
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
    const { blocks: gone, x, y, z, owner } = pendingCollapses[done];
    const began = performance.now();
    fallOwner = owner;
    wreckage.collapse(generated.world, gone, x, y, z);
    noteBlastTime(began);
  }
  pendingCollapses.length = 0;
}

/**
 * Shake the view for a blast of a size, so far from the camera. In a round every tank is
 * firing and something goes off several times a second: there only what is near is felt.
 */
function blastShake(distance: number, radius: number): void {
  shake.addExplosion(distance, radius, round ? config.shake.roundRange : config.shake.range);
}

/**
 * Blow a hole in the world at a point, with rubble, fire, smoke, shake and
 * noise. When it is a shell going off, `owner` is the tank that fired it and
 * `weapon` what it fired: in an arcade round the blast then hurts the tanks it reaches.
 */
function detonate(
  x: number,
  y: number,
  z: number,
  radius: number,
  power: number,
  owner = NOBODY,
  weapon = -1,
): void {
  wreckage.blast(x, y, z, radius, power);
  breakBlocks(x, y, z, radius, power, owner);
  debris.burst(removedBlocks, x, y, z);
  blasts.explosion(x, y, z, radius);
  blasts.shards(removedBlocks, Block.Glass, blocks[Block.Glass].debrisColor, x, y, z);
  const distance = gameScene.camera.position.distanceTo(blastPoint.set(x, y, z));
  blastShake(distance, radius);
  sound.explosion(distance, radius);
  if (weapon >= 0) round?.blast(x, y, z, radius, weapon, owner);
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
  blastShake(distance, c.punchRadius);
  if (breakBlocks(at.x, at.y, at.z, c.punchRadius, c.punchPower) === 0) return;
  debris.burst(removedBlocks, at.x, at.y, at.z, c.maxRubble);
}

const rammed: RemovedBlock[] = [];

/** A tank has smashed through some blocks: throw them ahead of it and bring down what they held up. */
function onRam(fighter: Fighter): void {
  const { world } = generated;
  const { state } = fighter.tank;
  for (const block of rammed) physics.forgetBlock(world, block.x, block.y, block.z);
  // Thrown from the middle of the tank, so the pieces fly on the way it is going.
  const middle = state.y + config.tank.height / 2;
  debris.burst(rammed, state.x, middle, state.z);
  blasts.shards(rammed, Block.Glass, blocks[Block.Glass].debrisColor, state.x, middle, state.z);
  fallOwner = fighter.id;
  wreckage.collapse(world, rammed, state.x, middle, state.z);
  countDestroyed(rammed.length, fighter.id);
  if (fighter === player) {
    // Not added: going through a row of walls is a ram on every step.
    shake.raiseTo(config.ram.shake);
    sound.crunch(0);
  } else {
    sound.crunch(gameScene.camera.position.distanceTo(blastPoint.set(state.x, middle, state.z)));
  }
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

/** Has a shell met something that is not a block on its way this step: a falling piece, or in a round a tank? */
function meetsSomething(shell: FlyingShell): boolean {
  // Both are asked, in turn: each moves the shell back to what it met, so the nearer of the two is what it hits.
  const piece = meetsWreckage(shell);
  const struck = round ? round.shellHitsTank(shell) : false;
  return piece || struck;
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
    shell.owner,
    shell.weapon,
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
  const drive = [key('forward'), key('left'), key('back'), key('right')];
  const sides = [key('aimLeft'), key('aimRight')];
  const rows: KeyRow[] = [];
  let title = 'Free camera';
  if (flying) {
    rows.push(
      [['Click'], 'Look around'],
      [drive, 'Fly'],
      [[key('up'), key('down')], 'Up and down'],
      [[key('fast')], 'Faster'],
      [['Left click'], 'Remove a block'],
      [['Right click'], 'Place a brick'],
      [[key('toggleFlyCamera')], 'Back to the tank'],
      [['Esc'], 'Let go of the mouse'],
    );
  } else {
    title = keyboardAim ? 'Keyboard aim' : 'Mouse aim';
    if (!keyboardAim) rows.push([['Click'], 'Aim with the mouse']);
    rows.push([drive, 'Drive'], [[key('boost')], 'Boost']);
    if (!keyboardAim) {
      rows.push(
        [['Left click', key('fire')], 'Fire'],
        [['Right click'], 'Zoom the aim'],
        [['Wheel'], 'Camera nearer or further'],
      );
    } else {
      if (aimHelp) {
        rows.push([sides, round ? 'Next enemy · hold to turn the turret' : 'Turn the turret']);
      } else {
        rows.push([[...sides, key('aimUp'), key('aimDown')], 'Turn the turret, raise the gun']);
      }
      rows.push(
        [[key('fire')], 'Fire'],
        [[key('centerTurret')], 'Centre the turret'],
        [[key('toggleAimAssist')], aimHelp ? 'Aim help off' : 'Aim help on'],
      );
    }
    rows.push([['1', '2', '3', '4', '5'], 'Weapons']);
    if (!round) rows.push([[key('slowMotion')], 'Slow motion']);
    rows.push(
      [[key('respawn')], round ? 'Out of a hole' : 'Back on open ground'],
      [[key('toggleAimMode')], keyboardAim ? 'Switch to mouse aim' : 'Switch to keyboard aim'],
    );
    if (debug.isVisible) {
      rows.push([[key('toggleFlyCamera')], 'Free camera'], [['F3'], 'Hide the debug tools']);
    }
  }
  // Browsers that cannot report the layout show QWERTY names; keys go by position.
  if (!key.exact) rows.push([[], 'On AZERTY the driving keys are Z Q S D']);
  hud.setHint(title, rows);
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

/**
 * The keys and what they do, as printed on this keyboard, for the start screen, with one
 * way of aiming: the mouse, or the keys with or without the aim help.
 *
 * Nothing in the list moves when another way to play or to aim is picked. A control that
 * free play or the arcade lacks is listed all the same, greyed out. What is the same
 * however the gun is aimed comes first, in the same order, and the aiming itself last.
 */
function controlList(withKeys: boolean, helped: boolean): KeyRow[] {
  const key = keyLabel;
  if (!key) return [];
  const arcade = settings.mode === 'arcade';
  const rows: KeyRow[] = [
    [[key('forward'), key('left'), key('back'), key('right')], 'Drive and turn'],
    [[key('boost')], 'Boost: ram through walls at speed'],
    [withKeys ? [key('fire')] : ['Left click', key('fire')], 'Fire (hold to keep firing)'],
    [['1', '2', '3', '4', '5'], 'Weapons'],
    [['Wheel'], 'Camera nearer or further'],
    // Time runs at one speed for everyone in a round.
    [[key('slowMotion')], 'Slow motion', arcade],
    [[key('respawn')], 'Put the tank back on open ground'],
    [[key('toggleAimMode')], withKeys ? 'Switch to mouse aim' : 'Switch to keyboard aim'],
  ];
  if (withKeys) {
    const sides = [key('aimLeft'), key('aimRight')];
    rows.push([sides, 'Turn the turret']);
    // Only a round has enemies for the gun to follow.
    if (helped) rows.push([sides, 'Tap: the gun follows the next enemy that way', !arcade]);
    rows.push(
      [
        [key('aimUp'), key('aimDown')],
        helped
          ? 'Raise and lower the gun by hand: it sets itself otherwise'
          : 'Raise and lower the gun',
      ],
      [[key('centerTurret')], 'Centre the turret'],
      [
        [key('toggleAimAssist')],
        helped ? 'Aim help off: the gun is all yours' : 'Aim help on: the gun follows enemies',
      ],
    );
  } else {
    rows.push([['Mouse'], 'Aim'], [['Right click'], 'Hold to zoom the aim']);
  }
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
  // A round that was under way is over; what it did to the world stays until the next game.
  gameMode = 'free';
  endRound();
  menu.showStart(seedText);
  // The map may have been changed in the pause menu without a world being built for it.
  previewMap();
}

/** The world being rebuilt behind the start screen, and whether it still is. */
let preview: Promise<void> = Promise.resolve();
let previewing = false;

/**
 * On the start screen, build the map that has just been chosen, so that what
 * is behind the menu is what Play will start in. One at a time: a second
 * change of mind waits for the first world to be finished.
 */
function previewMap(): void {
  if (mode !== 'start' || config.world.map === generated.map) return;
  const built = preview.then(async () => {
    if (mode === 'start' && config.world.map !== generated.map) await regenerate();
  });
  // A world that could not be built has said so on the loading screen: nothing more to do here.
  const settled = built.catch(() => {});
  preview = settled;
  previewing = true;
  void settled.then(() => {
    if (preview === settled) previewing = false;
  });
}

function pause(): void {
  if (mode !== 'playing') return;
  mode = 'paused';
  stopForMenu();
  menu.showPause(seedText, standingText(), round !== null);
}

/** How the game stands, in a line for the pause menu. */
function standingText(): string {
  const count = (blockCount: number) => blockCount.toLocaleString('en');
  if (!round) return `${count(score.destroyed)} blocks destroyed · best ${count(score.best)}`;
  const ranking = round.match.ranking();
  const place = ranking.findIndex((standing) => standing.id === player.id) + 1;
  const { kills } = round.match.players[player.id];
  return `${clockText(round.match.timeLeft)} left · ${kills} ${kills === 1 ? 'kill' : 'kills'} · place ${place} of ${ranking.length}`;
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

/**
 * Build the world for a seed on the map that has been chosen, unless it is the
 * untouched one already there, then play in it: free play or an arcade round,
 * as the settings say unless `playAs` does.
 */
async function playSeed(text: string, always: boolean, playAs = settings.mode): Promise<void> {
  // Not into a world that is half built. Only then is there a wait: the click or key press
  // that asked to play has to still count when the mouse is captured below.
  if (previewing) await preview;
  const before = config.world.seed;
  useSeed(text);
  gameMode = playAs;
  const stale = config.world.seed !== before || config.world.map !== generated.map;
  if (always || worldUsed || stale) {
    // Capture the mouse now, while the click or key press that asked for this still counts.
    if (!keyboardAim) pointer.capture();
    menu.hide();
    mode = 'paused';
    await regenerate();
  } else {
    applyGameMode();
  }
  play();
}

// --- Arcade round ----------------------------------------------------------------

/** Seconds before the respawn key works again in a round. */
let unstickWait = 0;
/** Set when the clock runs out; the results go up once the step that noticed is over. */
let roundFinished = false;
/** Tanks destroyed on this step, to blow up once the step's own blasts are done with. */
const wrecks: number[] = [];
/** What last destroyed the player, for the message while they wait to come back. */
let destroyedBy = '';
/** Seconds left of the "GO!" at the start of a round, and the last second of the countdown that was sounded. */
let goLeft = 0;
let countdownShown = 0;
/** Seconds until the scoreboard is next brought up to date. */
let boardWait = 0;

/** A line for the list of who destroyed whom. */
function describeKill(kill: Kill): FeedEntry {
  const named = (id: number): FeedName => ({
    name: id === player.id ? 'You' : fighters[id].name,
    color: fighters[id].color,
  });
  const victim = named(kill.victim);
  if (kill.killer === null) return { killer: null, victim, note: 'left the arena' };
  if (kill.killer === kill.victim) {
    const note = kill.victim === player.id ? 'blew yourself up' : 'blew itself up';
    return { killer: null, victim, note };
  }
  return { killer: named(kill.killer), victim, note: '' };
}

const roundHandlers: RoundHandlers = {
  started() {
    goLeft = 1;
    sound.chime();
  },
  finished() {
    roundFinished = true;
  },
  hurt(victim, amount, attacker) {
    if (victim === player) {
      // Where the tank that fired is: the red glow shows the way. The player's own blast has none.
      arcadeHud.flashHurt(attacker === player.id ? null : fighters[attacker].tank.state);
      shake.add(Math.min(0.5, amount / config.arcade.health));
    } else if (attacker === player.id) {
      // The ring of a hit on armour tells the player a shot went home.
      sound.ricochet(0);
    }
  },
  killed(kill) {
    wrecks.push(kill.victim);
    const mine = kill.victim === player.id || kill.killer === player.id;
    arcadeHud.feed(describeKill(kill), config.arcade.feedSeconds, mine);
    if (kill.victim === player.id) {
      if (kill.killer === null) destroyedBy = 'by the edge of the arena';
      else if (kill.killer === player.id) destroyedBy = 'by your own blast';
      else destroyedBy = `by ${fighters[kill.killer].name}`;
    } else if (kill.killer === player.id) {
      hud.toast(`${fighters[kill.victim].name} destroyed!`);
    }
  },
  revived(fighter) {
    fighter.tank.render(1);
    // As near or as far as the player has set it.
    if (fighter === player) chaseCamera.reset(tank.group.position, tank.state.yaw, true);
  },
  collected(fighter, crate) {
    if (fighter !== player) return;
    sound.chime();
    hud.toast(`${weaponNames[weaponKeys[crate.weapon]]} ×${crateAmmo(crate.weapon)}`);
  },
  repaired(fighter, amount) {
    if (fighter !== player) return;
    sound.chime();
    arcadeHud.flashHeal();
    hud.toast(`+${Math.round(amount)} health`);
  },
};

/** Start an arcade round in the present world: bring in the bots and put everyone at their places. */
function beginRound(): void {
  const arena = {
    ...generated.spawn,
    radius: config.arcade.arenaRadius,
  };
  const bots = botLooks.slice(0, settings.bots).map((look, index): Fighter => ({
    id: index + 1,
    name: look.name,
    color: look.colors.hullColor,
    tank: new Tank(gameScene.scene, look.colors),
    weapons: new Weapons(),
    intent: createIntent(),
    bot: new Bot(settings.difficulty),
    aim: new THREE.Vector3(),
  }));
  fighters = [player, ...bots];
  round = new Round(fighters, settings.roundMinutes * 60, arena, roundHandlers);
  round.begin(generated.world);
  for (const fighter of fighters) fighter.tank.render(1);
  chaseCamera.reset(tank.group.position, tank.state.yaw);
  arenaView.show(arena);
  arcadeHud.reset();
  // A round is always fought at full speed.
  config.sim.timeScale = 1;
  debug.refresh();
  unstickWait = 0;
  roundFinished = false;
  wrecks.length = 0;
  goLeft = 0;
  countdownShown = 0;
  boardWait = 0;
}

/** Leave the arcade round, if there is one: the bots go, and the player has every weapon again. */
function endRound(): void {
  if (!round) return;
  for (const fighter of fighters) {
    if (fighter === player) continue;
    fighter.tank.dispose();
    physics.parkTank(fighter.id);
  }
  fighters = [player];
  round = null;
  roundFinished = false;
  wrecks.length = 0;
  Round.freeWeapons(player);
  tank.group.visible = true;
  arenaView.show(null);
  arcadeHud.setVisible(false);
  arcadeHud.hideLabelsFrom(0);
  showHint();
}

/** Set the world up for the way it is to be played: with a round, or without. */
function applyGameMode(): void {
  endRound();
  if (gameMode === 'arcade') beginRound();
  showHint();
}

/** Time is up: stop the game and show how everyone did. */
function showResults(): void {
  roundFinished = false;
  if (!round) return;
  mode = 'paused';
  stopForMenu();
  const leader = round.match.leader();
  let headline = 'A draw!';
  if (leader) headline = leader.id === player.id ? 'You win!' : `${leader.name} wins`;
  const rows = round.match.ranking().map((standing): ResultRow => ({
    name: standing.name,
    color: fighters[standing.id].color,
    kills: standing.kills,
    deaths: standing.deaths,
    blocks: standing.blocks,
    you: standing.id === player.id,
    winner: standing === leader,
  }));
  const note = `${MAP_NAMES[generated.map]} · ${settings.roundMinutes} minute round · ${settings.bots} opponents · ${settings.difficulty} difficulty`;
  menu.showResults(headline, note, rows);
}

const labelPoint = new THREE.Vector3();
const radarDots: RadarDot[] = [];
/** Height above a tank's underside at which its name is shown. */
const LABEL_HEIGHT = 4.4;
/** The corners round a tank the gun follows: how far above its underside their middle is, and their size in blocks. */
const LOCK_HEIGHT = 1.5;
const LOCK_SIZE = 7;
/** The corners brighten once the gun is within this many radians of the tank it follows. */
const LOCK_ON_TARGET = (2.5 * Math.PI) / 180;

/** Bring what the arcade mode shows on screen up to date. Call every frame, after the camera is placed. */
function updateArcadeHud(frameSeconds: number, show: boolean): void {
  arcadeHud.setVisible(show && round !== null);
  if (!round || !show) return;
  const { match, arena } = round;
  const a = config.arcade;
  const me = match.players[player.id];
  arcadeHud.setTime(match.timeLeft);
  arcadeHud.setHealth(me.health / a.health, round.isShielded(player.id));
  // What points at places in the world turns with the view: what is ahead on screen is at the top.
  const { camera } = gameScene;
  camera.getWorldDirection(lookDirection);
  const flat = Math.hypot(lookDirection.x, lookDirection.z) || 1;
  const aheadX = lookDirection.x / flat;
  const aheadZ = lookDirection.z / flat;
  const { state } = tank;
  arcadeHud.update(frameSeconds, state.x, state.z, aheadX, aheadZ);

  boardWait -= frameSeconds;
  if (boardWait <= 0) {
    boardWait = 0.2;
    arcadeHud.setBoard(
      match.ranking().map((standing): BoardRow => ({
        name: standing.name,
        color: fighters[standing.id].color,
        kills: standing.kills,
        blocks: standing.blocks,
        you: standing.id === player.id,
        alive: standing.alive,
      })),
    );
  }

  // One line of large text at a time: the most pressing first.
  goLeft = Math.max(0, goLeft - frameSeconds);
  const outside = match.outsideCountdown(player.id);
  if (match.phase === 'countdown') {
    const second = Math.ceil(match.countdownLeft);
    if (second !== countdownShown) {
      countdownShown = second;
      sound.beep();
    }
    arcadeHud.setBanner(String(second), 'Most kills wins. Stay inside the ring.', 'count');
  } else if (match.phase === 'running' && !me.alive) {
    arcadeHud.setBanner(
      'Destroyed',
      `${destroyedBy} · back in ${Math.ceil(me.respawnLeft)}`,
      'down',
    );
  } else if (match.phase === 'running' && outside !== null) {
    // In the water there is no turning back: only the key that puts the tank on dry land.
    const sunk = generated.world.submerged(state.y);
    const way = sunk ? `Press ${keyLabel?.('respawn') ?? 'R'}` : 'Turn back';
    arcadeHud.setBanner(
      sunk ? 'In the water' : 'Outside the arena',
      outside > 0 ? `${way}: ${Math.ceil(outside)}` : `${way}: taking damage`,
    );
  } else if (goLeft > 0) {
    arcadeHud.setBanner('GO!', '', 'go');
  } else {
    arcadeHud.setBanner(null);
  }

  // A name and a health bar over every other tank that is in view.
  camera.updateMatrixWorld();
  let label = 0;
  for (const fighter of fighters) {
    if (fighter === player) continue;
    const index = label++;
    if (!round.isAlive(fighter.id)) {
      arcadeHud.setLabel(index, null);
      continue;
    }
    labelPoint.copy(fighter.tank.group.position);
    labelPoint.y += LABEL_HEIGHT;
    labelPoint.project(camera);
    const inView = labelPoint.z < 1 && Math.abs(labelPoint.x) <= 1 && Math.abs(labelPoint.y) <= 1;
    arcadeHud.setLabel(
      index,
      inView ? { x: (labelPoint.x + 1) / 2, y: (1 - labelPoint.y) / 2 } : null,
      fighter.name,
      fighter.color,
      match.players[fighter.id].health / a.health,
    );
  }
  arcadeHud.hideLabelsFrom(label);

  // Corners round the tank the gun is following.
  const followed =
    keyboardAim && aimHelp && aimAssist.locked >= 0 ? fighters[aimAssist.locked] : null;
  if (followed && round.isAlive(followed.id)) {
    const middle = followed.tank.group.position;
    labelPoint.set(middle.x, middle.y + LOCK_HEIGHT, middle.z);
    const distance = labelPoint.distanceTo(camera.position);
    labelPoint.project(camera);
    const inView = labelPoint.z < 1 && Math.abs(labelPoint.x) <= 1 && Math.abs(labelPoint.y) <= 1;
    // Pixels a block covers at that distance.
    const scale =
      window.innerHeight / (2 * Math.tan((camera.fov * Math.PI) / 360) * Math.max(1, distance));
    arcadeHud.setLock(
      inView ? { x: (labelPoint.x + 1) / 2, y: (1 - labelPoint.y) / 2 } : null,
      THREE.MathUtils.clamp(LOCK_SIZE * scale, 30, 260),
      tank.aimOff < LOCK_ON_TARGET,
    );
  } else {
    arcadeHud.setLock(null);
  }

  // The radar turns with the view too.
  radarDots.length = 0;
  const dot = (x: number, z: number, color: string, kind: RadarDot['kind']): void => {
    const dx = x - state.x;
    const dz = z - state.z;
    radarDots.push({
      right: dz * aheadX - dx * aheadZ,
      ahead: dx * aheadX + dz * aheadZ,
      color,
      kind,
    });
  };
  for (const crate of round.crates.crates) {
    dot(crate.x, crate.z, weaponColors[weaponKeys[crate.weapon]], 'crate');
  }
  for (const fighter of fighters) {
    if (fighter === player || !round.isAlive(fighter.id)) continue;
    dot(fighter.tank.state.x, fighter.tank.state.z, fighter.color, 'tank');
  }
  // Last, so they are drawn over everything else.
  for (const repair of round.repairs.repairs) dot(repair.x, repair.z, REPAIR_COLOR, 'repair');
  const centreX = arena.x - state.x;
  const centreZ = arena.z - state.z;
  const sin = Math.sin(state.yaw);
  const cos = Math.cos(state.yaw);
  arcadeHud.drawRadar(
    frameSeconds,
    a.radarRange,
    radarDots,
    {
      right: centreZ * aheadX - centreX * aheadZ,
      ahead: centreX * aheadX + centreZ * aheadZ,
      radius: arena.radius,
    },
    Math.atan2(cos * aheadX - sin * aheadZ, sin * aheadX + cos * aheadZ),
  );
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
  sea.applyConfig();
  debug.refresh();
  syncAimMode();
  syncAimAssist();
  if (settings.debug !== debugSetting) chooseDebug(settings.debug);
  if (mode === 'start') previewMap();
}

const menu = new Menu(settings, shippedSettings, {
  play: (seed) => void playSeed(seed, false),
  resume: play,
  // Both carry on with what is being played, which ?debug may have started without asking the settings.
  newWorld: (seed) => void playSeed(seed, true, gameMode),
  again: () => void playSeed(seedText, true, gameMode),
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

/** Where a line meets another tank, for aiming at them. Outside a round there are none. */
const otherTankOnLine: LineTest = (fromX, fromY, fromZ, toX, toY, toZ) =>
  round ? round.tankOnLine(fromX, fromY, fromZ, toX, toY, toZ, player.id) : null;

/** What the gun should be laid on for the shot to go where the crosshair is. */
function crosshairAim(tankPosition: THREE.Vector3): THREE.Vector3 {
  const { world } = generated;
  const { camera } = gameScene;
  const point = chaseCamera.getAimPoint(world, tankPosition, otherTankOnLine);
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
  const lands = traceShell(
    generated.world,
    predicted,
    c.shellGravity,
    PREDICTION_STEP,
    c.maxFlightTime,
    otherTankOnLine,
  );
  if (!lands) {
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
  sea.applyConfig();
  syncAimMode();
  syncAimAssist();
});
debug.onFinishChange((change) => {
  // Colours and shading are baked into the chunk meshes.
  const isBlock = (blocks as object[]).includes(change.object);
  if (change.object === config.mesh || isBlock) worldRenderer.remeshAll();
  // The tank's size and colours are baked into its model and its collision box.
  if (change.object === config.tank) for (const fighter of fighters) fighter.tank.rebuildModel();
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
    `rubble ${debris.count} · falling pieces ${wreckage.count} · blocks with collision ${physics.blockColliderCount} · shells ${fighters.reduce((sum, fighter) => sum + fighter.weapons.shells.length, 0)}`,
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
    /** Which map the world is: 'village' or 'harbour'. To change it, set game.settings.map and play. */
    get map() {
      return generated.map;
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
    /** Start an arcade round: game.arcade(). Free play again: game.freePlay(). */
    arcade(seed = seedText) {
      settings.mode = 'arcade';
      return playSeed(seed, true);
    },
    freePlay(seed = seedText) {
      settings.mode = 'free';
      return playSeed(seed, true);
    },
    /** The arcade round being played, or null, and every tank in the game. */
    get round() {
      return round;
    },
    get fighters() {
      return fighters;
    },
    /** Keyboard aim's help: `locked` is the id of the tank the gun follows, or -1. */
    aimAssist,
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
  unstickWait = Math.max(0, unstickWait - stepSeconds);
  // In free play nothing forces a tank out of the water, so say how to get out. A round has its own warning.
  const nowWet = !flying && generated.world.submerged(tank.state.y);
  if (nowWet && !wet && !round) {
    hud.toast(`In the water: ${keyLabel?.('respawn') ?? 'R'} puts you back on dry land`);
  }
  wet = nowWet;
  const { intent } = player;
  // In a round the player's tank answers only while the fight is on and it is in one piece.
  const mayAct = !flying && (!round || (round.running && round.isAlive(player.id)));
  if (!mayAct) {
    clearIntent(intent);
    aimAssist.reset();
  } else {
    controls.throttle = Number(input.isDown('forward')) - Number(input.isDown('back'));
    controls.steer = Number(input.isDown('left')) - Number(input.isDown('right'));
    controls.boost = input.isDown('boost');
    turretKeys.turn = Number(input.isDown('aimLeft')) - Number(input.isDown('aimRight'));
    turretKeys.raise = Number(input.isDown('aimUp')) - Number(input.isDown('aimDown'));
    intent.elevate = false;
    if (keyboardAim) {
      intent.aimMode = 'keys';
      if (aimHelp) helpAim(stepSeconds);
    } else if (aimPoint) {
      intent.aimMode = 'point';
      intent.aimPoint.x = aimPoint.x;
      intent.aimPoint.y = aimPoint.y;
      intent.aimPoint.z = aimPoint.z;
    } else {
      intent.aimMode = 'none';
    }
    // Holding the button or key keeps firing as fast as the gun reloads.
    intent.fire = input.isDown('fire') || pointer.isButtonDown(0);
    // The number keys switch weapon the moment they are pressed; the intent only says what is out.
    intent.weapon = weapons.selected;
    if (keyboardAim && !hintDismissed && (controls.throttle !== 0 || controls.steer !== 0)) {
      hintDismissed = true;
      updateOverlay();
    }
  }
  aimTap = 0;
  round?.think(generated.world, stepSeconds);

  settleCollapses();
  for (const fighter of fighters) stepFighter(fighter, stepSeconds);
  for (const fighter of fighters) {
    fighter.weapons.update(generated.world, stepSeconds, onShellImpact, meetsSomething);
    for (const shell of fighter.weapons.shells) {
      for (let puffs = weaponConfig(shell.weapon).trail; puffs >= 1; puffs--) {
        blasts.trail(shell.x, shell.y, shell.z);
      }
    }
  }
  round?.step(generated.world, stepSeconds);
  // A destroyed tank goes up where it stood. Done here, after the blasts that destroyed it are over.
  for (const id of wrecks) {
    const { state } = fighters[id].tank;
    const middle = state.y + config.tank.height / 2;
    detonate(state.x, middle, state.z, config.arcade.wreckRadius, config.arcade.wreckPower);
  }
  wrecks.length = 0;

  for (const fighter of fighters) {
    if (round && !round.isAlive(fighter.id)) {
      physics.parkTank(fighter.id);
      continue;
    }
    fighter.tank.getBodyPose(bodyPosition, bodyRotation);
    physics.setTank(bodyPosition, bodyRotation, fighter.id);
  }
  debris.beforeStep(generated.world, stepSeconds);
  wreckage.beforeStep(generated.world, stepSeconds);
  physics.step(stepSeconds);
  debris.afterStep();
  wreckage.afterStep(stepSeconds);
  // Pieces that broke on landing knock blocks out of what they hit, which may bring down more.
  for (const at of wreckage.punches) punch(at);
  wreckage.punches.length = 0;
}

/** Keyboard aim: how far the camera behind the gun tips up, in radians, to keep what the gun is on in view. */
function gunViewPitch(): number {
  // A lobbing weapon points at the sky; the camera stays on the ground ahead.
  if (weapons.current.lob) return 0;
  const { intent } = player;
  if (aimHelp && intent.aimMode === 'point') {
    // Following a tank: towards it. The barrel's own angle also takes up the hull's tilt.
    const { state } = tank;
    const away = Math.hypot(intent.aimPoint.x - state.x, intent.aimPoint.z - state.z);
    return Math.atan2(intent.aimPoint.y - AIM_HEIGHT - state.y, away);
  }
  // A barrel that sets itself is keeping level over the bumps: the view stays level with it.
  if (intent.elevate) return 0;
  return tank.barrelPitch;
}

/**
 * Keyboard aim with the help on: the gun follows an enemy near its line, and
 * with none it raises itself for whatever it points at. Fills in the player's
 * intent from the aiming keys.
 */
function helpAim(stepSeconds: number): void {
  const { intent } = player;
  const { state } = tank;
  assistSelf.x = state.x;
  assistSelf.y = state.y;
  assistSelf.z = state.z;
  assistSelf.gunYaw = state.yaw + tank.turretYaw;
  assistSelf.centring = tank.isCentering;
  // Only a round has anyone to follow.
  assistTargets.length = round ? fighters.length - 1 : 0;
  if (round) {
    for (let i = 1; i < fighters.length; i++) {
      const other = fighters[i];
      const target = (assistTargets[i - 1] ??= { id: 0, x: 0, y: 0, z: 0, alive: false });
      target.id = other.id;
      target.x = other.tank.state.x;
      target.y = other.tank.state.y;
      target.z = other.tank.state.z;
      target.alive = round.isAlive(other.id);
    }
  }
  const help = aimAssist.update(
    assistSelf,
    // A tap that was over before this step counts as the key held for the one step.
    turretKeys.turn || aimTap,
    turretKeys.raise,
    assistTargets,
    generated.world,
    stepSeconds,
  );
  if (help.locked < 0) {
    turretKeys.turn = help.turn;
    turretKeys.raise = help.raise;
    intent.elevate = help.elevate;
  } else {
    intent.aimMode = 'point';
  }
  intent.aimPoint.x = help.point.x;
  intent.aimPoint.y = help.point.y;
  intent.aimPoint.z = help.point.z;
}

/** One step of one tank, from what its driver wants: weapon, driving, aiming and firing. */
function stepFighter(fighter: Fighter, stepSeconds: number): void {
  const { world } = generated;
  const { tank: body, weapons: guns, intent } = fighter;
  // A destroyed tank does nothing; shells it fired fly on.
  if (round && !round.isAlive(fighter.id)) return;
  // Only the bots ask in this way, and they are there only in a round.
  if (intent.unstick) round?.putBack(fighter, world);
  if (intent.weapon !== guns.selected) selectWeapon(intent.weapon, fighter);

  // Another tank in the way stops this one, as a wall would.
  if (round) {
    const { state } = body;
    const heading = Math.sign(state.speed) || Math.sign(intent.controls.throttle);
    if (heading !== 0 && round.inWay(fighter, heading)) {
      state.speed = 0;
      if (Math.sign(intent.controls.throttle) === heading) intent.controls.throttle = 0;
    }
  }
  // At speed the tank goes through what it would otherwise stop against.
  rammed.length = 0;
  ramBlocks(world, body.state, stepSeconds, rammed);
  if (rammed.length > 0) onRam(fighter);

  let aim: THREE.Vector3 | typeof intent.aimKeys | null = null;
  let range: THREE.Vector3 | null = null;
  if (intent.aimMode === 'keys') {
    aim = intent.aimKeys;
    if (intent.elevate) {
      range = fighter.aim.set(intent.aimPoint.x, intent.aimPoint.y, intent.aimPoint.z);
    }
  } else if (intent.aimMode === 'point') {
    aim = fighter.aim.set(intent.aimPoint.x, intent.aimPoint.y, intent.aimPoint.z);
  }
  body.update(intent.controls, aim, world, stepSeconds, range);
  body.emitDust(particles, world, stepSeconds);

  if (intent.fire) fire(fighter);
  continueBurst(fighter, stepSeconds);
  // The last shot from a crate is gone: back to the cannon.
  if (guns.ammo[guns.selected] <= 0 && !guns.bursting) selectWeapon(0, fighter);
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

/** A tank that has just come back is drawn and hidden in turn, each for this many milliseconds. */
const SHIELD_FLICKER_MS = 90;
const allShells: FlyingShell[] = [];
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
    if (roundFinished) showResults();
  }

  // Cameras run per frame on real time, so looking around stays smooth in slow motion.
  for (const fighter of fighters) {
    fighter.tank.render(alpha);
    // A destroyed tank is gone until it comes back, and then flickers while nothing can hurt it.
    fighter.tank.group.visible =
      !round ||
      (round.isAlive(fighter.id) &&
        !(round.isShielded(fighter.id) && Math.floor(time / SHIELD_FLICKER_MS) % 2 === 1));
  }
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
      gunHeading.pitch = gunViewPitch();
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
  const inOnePiece = !round || round.isAlive(player.id);
  if (playing && inOnePiece) updateGunMarker();
  else hud.setGunMarker(null);
  hud.setWeaponsVisible(inGame && !flying);
  hud.setScoreVisible(inGame && !round);
  hud.setScore(score.destroyed, score.best);
  hud.updateWeapons(weapons.selected, readinessOf, round ? weapons.ammo : undefined);
  const slow = inGame && config.sim.timeScale < 1;
  if (slow !== slowShown) {
    slowShown = slow;
    hud.setNotice(slow ? 'SLOW MOTION' : null);
  }
  probeQuality(frameSeconds);

  if (playing) {
    if (inOnePiece) {
      sound.engine(tank.state.speed / config.tank.topSpeed, Math.abs(controls.throttle));
    } else {
      sound.engine(0, 0);
    }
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
  allShells.length = 0;
  for (const fighter of fighters) allShells.push(...fighter.weapons.shells);
  tracers.render(allShells, alpha);
  arenaView.render(
    round ? round.crates.crates : [],
    round ? round.repairs.repairs : [],
    playing ? frameSeconds : 0,
  );
  // Asked afresh: the results are up once time has run out, with nothing more to show behind them.
  // Nor is there behind the loading screen, where the first beep of the countdown would go unheard.
  updateArcadeHud(frameSeconds, mode === 'playing');

  worldRenderer.update();
  gameScene.render();
  updateReadout(time);

  debug.frameEnd();
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
