import { difficulties, type Difficulty } from '../arcade/bot';
import { config, mapNames, qualityLevels, type MapName, type Quality } from '../config';
import { botCounts, roundLengths, type GameMode, type Settings } from '../settings';
import { keyCaps, keyRows, logo, type KeyRow } from './dom';
import { sign, type Sign } from './icons';

/** What the menus ask the game to do. */
export interface MenuActions {
  /** Start playing from the start screen, in the world this seed gives. */
  play(seed: string): void;
  resume(): void;
  /** Build a new world from the pause menu and carry on in it. */
  newWorld(seed: string): void;
  /** Start the arcade round again, in a fresh copy of the same world. */
  again(): void;
  /** Leave the game for the start screen. */
  toTitle(): void;
  /** A setting was changed; `settings` is already updated. */
  settingsChanged(): void;
  /** The keys and what they do with one way of aiming, for the list on the start screen. */
  controls(keyboardAim: boolean, aimHelp: boolean): readonly KeyRow[];
}

type Screen = 'start' | 'pause' | 'settings' | 'results';

/**
 * The buttons under the results stay off for this long, in milliseconds. Firing
 * is tapping Space or clicking, and the round ends in the middle of that: it must
 * not press a button before the player has seen who won.
 */
const RESULTS_HOLD_MS = 1200;

const QUALITY_NAMES: Record<Quality, string> = { low: 'Low', medium: 'Medium', high: 'High' };
const DIFFICULTY_NAMES: Record<Difficulty, string> = {
  easy: 'Easy',
  normal: 'Normal',
  hard: 'Hard',
};
export const MAP_NAMES: Record<MapName, string> = { village: 'Village', harbour: 'Harbour' };
/**
 * The ways of aiming that have a list of controls of their own: the mouse, the keys with
 * the aim help, and the keys without.
 */
const AIMS: readonly (readonly [keyboardAim: boolean, aimHelp: boolean])[] = [
  [false, false],
  [true, true],
  [true, false],
];
/** The two ways to play, as the start screen offers them. */
const MODES: readonly (readonly [GameMode, Sign, string, string])[] = [
  ['free', 'block', 'Free play', 'Smash everything'],
  ['arcade', 'cup', 'Arcade', 'Battle the bots'],
];

/** A line of the table shown when an arcade round ends. */
export interface ResultRow {
  name: string;
  color: string;
  kills: number;
  deaths: number;
  blocks: number;
  you: boolean;
  /** Came first outright; nobody did in a draw. */
  winner: boolean;
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text = '',
): HTMLElementTagNameMap[K] {
  const made = document.createElement(tag);
  if (className) made.className = className;
  if (text) made.textContent = text;
  return made;
}

function button(text: string, onClick: () => void, className = ''): HTMLButtonElement {
  const made = element('button', className, text);
  made.type = 'button';
  made.addEventListener('click', onClick);
  return made;
}

/** The heading of a menu, on a slanted strip. */
function heading(text: string): HTMLElement {
  const made = element('h2');
  made.append(element('span', '', text));
  return made;
}

/** A row of options of which one is chosen, such as Low / Medium / High. */
class Choice<T extends string> {
  readonly root = element('div', 'menu-choice');
  private readonly inputs = new Map<T, HTMLInputElement>();

  /** @param options each a value and what to show for it: a word or two, or something built for it */
  constructor(
    name: string,
    options: readonly (readonly [T, string | readonly Node[]])[],
    onPick: (value: T) => void,
    className = '',
  ) {
    this.root.setAttribute('role', 'radiogroup');
    if (className) this.root.classList.add(className);
    for (const [value, shown] of options) {
      const label = element('label');
      const input = element('input');
      input.type = 'radio';
      input.name = name;
      input.addEventListener('change', () => {
        if (input.checked) onPick(value);
      });
      const face = element('span');
      face.append(...(typeof shown === 'string' ? [shown] : shown));
      label.append(input, face);
      this.root.append(label);
      this.inputs.set(value, input);
    }
  }

  set(value: T): void {
    for (const [option, input] of this.inputs) input.checked = option === value;
  }

  /** Whether it can be changed just now. Off, it is greyed out and passed over. */
  setEnabled(on: boolean): void {
    for (const input of this.inputs.values()) input.disabled = !on;
  }
}

/** A random seed that is easy to read out to someone else. */
function randomSeed(): string {
  return String(100000 + Math.floor(Math.random() * 900000));
}

/**
 * The start screen, the pause menu and the settings, drawn with HTML over the
 * game. Everything works from the keyboard: Tab or the up and down arrows move
 * between controls, left and right change a slider or a choice, Enter presses
 * a button and Esc goes back.
 */
export class Menu {
  private readonly root = element('div', 'menu');
  private readonly screens: Record<Screen, HTMLElement>;
  private screen: Screen | null = null;
  /** Where the settings were opened from, to go back to. */
  private settingsFrom: 'start' | 'pause' = 'start';

  private readonly startSeed = element('input');
  private readonly pauseSeed = element('input');
  /**
   * The controls with each way of aiming, as lists on top of each other. Only the one in
   * use shows; the tallest sets the height, so the panel is the same size for all of them.
   */
  private readonly controlLists = AIMS.map(() => element('div', 'key-list'));
  private readonly pauseScore = element('p', 'menu-score');
  private readonly modeChoice: Choice<GameMode>;
  private readonly lengthChoice: Choice<string>;
  private readonly botsChoice: Choice<string>;
  private readonly difficultyChoice: Choice<Difficulty>;
  private readonly arcadeRows = element('div', 'menu-arcade');
  private readonly newWorldForm = element('form', 'menu-new-world');
  private readonly restartButton: HTMLButtonElement;
  private readonly againButton: HTMLButtonElement;
  private readonly leaveButton: HTMLButtonElement;
  private resultsHold = 0;
  private readonly resultsHeadline = element('p', 'results-headline');
  private readonly resultsNote = element('p', 'menu-note');
  private readonly resultsBody = element('tbody');
  private readonly aimChoices: Choice<'mouse' | 'keys'>[] = [];
  private readonly mapChoices: Choice<MapName>[] = [];
  private readonly assistChoice: Choice<'on' | 'off'>;
  private readonly assistRow = element('div', 'menu-group');
  private readonly qualityChoice: Choice<Quality>;
  private readonly volume = element('input');
  private readonly volumeValue = element('output');
  private readonly sensitivity = element('input');
  private readonly sensitivityValue = element('output');
  private readonly debug = element('input');
  private readonly playButton: HTMLButtonElement;
  private readonly playText = element('span');
  private readonly resumeButton: HTMLButtonElement;
  private readonly settingsBack: HTMLButtonElement;

  constructor(
    private readonly settings: Settings,
    /** The settings as the game ships, which the mouse speed is shown as a multiple of. */
    private readonly defaults: Readonly<Settings>,
    private readonly actions: MenuActions,
  ) {
    this.playButton = button('', () => this.actions.play(this.startSeed.value), 'primary big');
    this.playButton.append(sign('play'), this.playText, keyCaps(['Enter']));
    this.resumeButton = button('Resume', () => this.actions.resume(), 'primary');
    this.settingsBack = button('Back', () => this.show(this.settingsFrom), 'primary');
    this.restartButton = button('Restart the round', () => this.actions.again());
    this.againButton = button('Play again', () => this.actions.again(), 'primary');
    this.leaveButton = button('Back to the start screen', () => this.actions.toTitle());
    /** A choice that is saved as soon as it is made. */
    const saved = <T extends string>(
      name: string,
      options: readonly (readonly [T, string | readonly Node[]])[],
      pick: (value: T) => void,
      className = '',
    ) =>
      new Choice<T>(
        name,
        options,
        (value) => {
          pick(value);
          this.actions.settingsChanged();
          this.refresh();
        },
        className,
      );
    this.modeChoice = saved<GameMode>(
      'mode',
      MODES.map(
        ([mode, picture, name, line]) =>
          [mode, [sign(picture), element('b', '', name), element('small', '', line)]] as const,
      ),
      (mode) => (this.settings.mode = mode),
      'menu-cards',
    );
    this.lengthChoice = saved(
      'round-length',
      roundLengths.map((minutes) => [String(minutes), `${minutes} min`] as const),
      (minutes) => (this.settings.roundMinutes = Number(minutes)),
    );
    this.botsChoice = saved(
      'bots',
      botCounts.map((count) => [String(count), String(count)] as const),
      (count) => (this.settings.bots = Number(count)),
    );
    this.difficultyChoice = saved(
      'difficulty',
      difficulties.map((level) => [level, DIFFICULTY_NAMES[level]] as const),
      (level) => (this.settings.difficulty = level),
    );
    this.qualityChoice = new Choice(
      'quality',
      qualityLevels.map((level) => [level, QUALITY_NAMES[level]] as const),
      (quality) => {
        this.settings.quality = quality;
        this.settings.qualityChosen = true;
        this.actions.settingsChanged();
      },
    );
    this.assistChoice = new Choice(
      'aim-assist',
      [
        ['on', 'On'],
        ['off', 'Off'],
      ],
      (value) => {
        this.settings.aimAssist = value === 'on';
        this.actions.settingsChanged();
      },
    );
    const assist = element('div', 'menu-row');
    assist.append(element('span', 'menu-label', 'Aim help'), this.assistChoice.root);
    this.assistRow.append(
      assist,
      element(
        'p',
        'menu-note',
        'The gun follows the enemy in front of it and sets its own height. Left and right pick another.',
      ),
    );
    this.screens = {
      start: this.buildStart(),
      pause: this.buildPause(),
      settings: this.buildSettings(),
      results: this.buildResults(),
    };
    this.root.append(...Object.values(this.screens));
    // Before the game's own key handling, and wherever the focus happens to be.
    window.addEventListener('keydown', this.onKeyDown, true);
    document.body.append(this.root);
    this.hide();
    this.refresh();
  }

  /** Whether a menu is up. */
  get open(): boolean {
    return this.screen !== null;
  }

  /** Which menu is up, or null. */
  get current(): Screen | null {
    return this.screen;
  }

  /** Show the seed of the world there now is, in place of whatever was typed. */
  setSeed(seed: string): void {
    this.startSeed.value = seed;
    this.pauseSeed.value = seed;
  }

  showStart(seed: string): void {
    this.setSeed(seed);
    this.show('start');
  }

  /**
   * The pause menu, with a line on how the game stands. In an arcade round it
   * offers to start the round again in place of building a new world.
   */
  showPause(seed: string, standing: string, arcade = false): void {
    this.setSeed(seed);
    this.pauseScore.textContent = standing;
    this.newWorldForm.style.display = arcade ? 'none' : '';
    this.restartButton.style.display = arcade ? '' : 'none';
    this.show('pause');
  }

  /**
   * The end of an arcade round: who won, and everyone's score, best first. The
   * buttons under it come on after a moment.
   */
  showResults(headline: string, note: string, rows: readonly ResultRow[]): void {
    this.resultsHeadline.textContent = headline;
    this.resultsNote.textContent = note;
    this.resultsBody.replaceChildren(
      ...rows.map((row, index) => {
        const line = element('tr', row.you ? 'you' : '');
        const name = element('td', '', row.name);
        name.style.setProperty('--tank', row.color);
        // The winner wears a crown in place of a number.
        const place = element('td', 'place', row.winner ? '' : String(index + 1));
        if (row.winner) place.append(sign('crown'));
        line.append(
          place,
          name,
          element('td', '', String(row.kills)),
          element('td', '', String(row.deaths)),
          element('td', '', row.blocks.toLocaleString('en')),
        );
        return line;
      }),
    );
    this.setResultsButtons(false);
    this.show('results');
    clearTimeout(this.resultsHold);
    this.resultsHold = window.setTimeout(() => {
      this.setResultsButtons(true);
      if (this.screen === 'results') this.againButton.focus();
    }, RESULTS_HOLD_MS);
  }

  private setResultsButtons(on: boolean): void {
    this.againButton.disabled = this.leaveButton.disabled = !on;
  }

  hide(): void {
    this.screen = null;
    this.root.style.display = 'none';
    // Give the keys back to the game.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }

  /** Show the settings as they now are, after something other than the menu changed them. */
  refresh(): void {
    const { settings } = this;
    for (const choice of this.aimChoices) choice.set(settings.keyboardAim ? 'keys' : 'mouse');
    this.assistChoice.set(settings.aimAssist ? 'on' : 'off');
    // The help is for keyboard aim only. With the mouse it is listed all the same, greyed
    // out, so that the settings keep their shape.
    this.assistChoice.setEnabled(settings.keyboardAim);
    for (const part of this.assistRow.children) {
      part.classList.toggle('menu-off', !settings.keyboardAim);
    }
    this.qualityChoice.set(settings.quality);
    this.modeChoice.set(settings.mode);
    for (const choice of this.mapChoices) choice.set(settings.map);
    this.lengthChoice.set(String(settings.roundMinutes));
    this.botsChoice.set(String(settings.bots));
    this.difficultyChoice.set(settings.difficulty);
    const arcade = settings.mode === 'arcade';
    // Out of sight in free play, but still taking up its room: the panel keeps its size, and
    // nothing on it moves when the other way to play is picked.
    this.arcadeRows.style.visibility = arcade ? '' : 'hidden';
    this.playText.textContent = arcade ? 'Fight!' : 'Play';
    this.volume.value = String(Math.round(settings.volume * 100));
    this.volumeValue.textContent = `${Math.round(settings.volume * 100)}%`;
    this.sensitivity.value = String(settings.sensitivity);
    // How far along its track each slider is, for the part of the track that is filled in.
    for (const slider of [this.volume, this.sensitivity]) {
      const min = Number(slider.min);
      const share = (Number(slider.value) - min) / (Number(slider.max) - min || 1);
      slider.style.setProperty('--fill', `${(share * 100).toFixed(1)}%`);
    }
    this.sensitivityValue.textContent = `×${(settings.sensitivity / this.defaults.sensitivity).toFixed(1)}`;
    this.debug.checked = settings.debug;
    this.controlLists.forEach((list, index) => {
      const [keyboardAim, aimHelp] = AIMS[index];
      list.replaceChildren(...keyRows(this.actions.controls(keyboardAim, aimHelp)));
      const shown =
        keyboardAim === settings.keyboardAim && (!keyboardAim || aimHelp === settings.aimAssist);
      list.classList.toggle('shown', shown);
      list.setAttribute('aria-hidden', String(!shown));
    });
  }

  private show(screen: Screen): void {
    this.screen = screen;
    this.root.style.display = 'flex';
    this.root.dataset.screen = screen;
    for (const [name, panel] of Object.entries(this.screens)) {
      panel.style.display = name === screen ? '' : 'none';
    }
    const first = {
      start: this.playButton,
      pause: this.resumeButton,
      settings: this.volume,
      results: this.againButton,
    };
    first[screen].focus();
  }

  private openSettings(from: 'start' | 'pause'): void {
    this.settingsFrom = from;
    this.show('settings');
  }

  /** A field for the world's seed with a button that fills in a random one. */
  private seedRow(input: HTMLInputElement, id: string): HTMLElement {
    input.type = 'text';
    input.id = id;
    input.maxLength = 40;
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.placeholder = 'any word or number';
    const row = element('div', 'menu-row');
    const label = element('label', '', 'World seed');
    label.htmlFor = id;
    const random = button('', () => {
      input.value = randomSeed();
    });
    random.append(sign('die'), 'Random');
    row.append(label, input, random);
    return row;
  }

  /** The choice of map. It is built when the game is next started, or a new world asked for. */
  private mapRow(name: string): HTMLElement {
    const choice = new Choice<MapName>(
      name,
      mapNames.map((map) => [map, MAP_NAMES[map]] as const),
      (map) => {
        this.settings.map = map;
        this.actions.settingsChanged();
        this.refresh();
      },
    );
    this.mapChoices.push(choice);
    const row = element('div', 'menu-row');
    row.append(element('span', 'menu-label', 'Map'), choice.root);
    return row;
  }

  private aimRow(name: string): HTMLElement {
    const choice = new Choice<'mouse' | 'keys'>(
      name,
      [
        ['mouse', 'Mouse'],
        ['keys', 'Keyboard only'],
      ],
      (value) => {
        this.settings.keyboardAim = value === 'keys';
        this.actions.settingsChanged();
        this.refresh();
      },
    );
    this.aimChoices.push(choice);
    const row = element('div', 'menu-row');
    row.append(element('span', 'menu-label', 'Aim with'), choice.root);
    return row;
  }

  private buildStart(): HTMLElement {
    const panel = element('div', 'menu-start');
    const card = element('div', 'menu-panel menu-wide');
    const main = element('form', 'menu-main');
    main.addEventListener('submit', (event) => {
      event.preventDefault();
      this.actions.play(this.startSeed.value);
    });
    const buttons = element('div', 'menu-buttons');
    buttons.append(
      this.playButton,
      button('Settings', () => this.openSettings('start')),
    );
    const row = (text: string, choice: { root: HTMLElement }): HTMLElement => {
      const made = element('div', 'menu-row');
      made.append(element('span', 'menu-label', text), choice.root);
      return made;
    };
    this.arcadeRows.append(
      row('Round', this.lengthChoice),
      row('Opponents', this.botsChoice),
      row('They fight', this.difficultyChoice),
    );
    // What both ways to play ask first, the map at the top; then what only the arcade asks.
    main.append(
      this.modeChoice.root,
      this.mapRow('map-start'),
      this.seedRow(this.startSeed, 'menu-start-seed'),
      this.arcadeRows,
      buttons,
    );
    const side = element('div', 'menu-side');
    const lists = element('div', 'key-stack');
    lists.append(...this.controlLists);
    // How to aim stands over the controls it changes.
    side.append(element('h3', '', 'Controls'), this.aimRow('aim-start'), lists);
    card.append(main, side);
    const title = element('h1');
    title.append(logo());
    panel.append(title, card);
    return panel;
  }

  private buildPause(): HTMLElement {
    const panel = element('div', 'menu-panel menu-narrow');
    const form = this.newWorldForm;
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      this.actions.newWorld(this.pauseSeed.value);
    });
    const build = element('button', '', 'Build new world');
    build.type = 'submit';
    form.append(this.mapRow('map-pause'), this.seedRow(this.pauseSeed, 'menu-pause-seed'), build);
    panel.append(
      heading('Paused'),
      this.pauseScore,
      this.resumeButton,
      button('Settings', () => this.openSettings('pause')),
      form,
      this.restartButton,
      button('Back to the start screen', () => this.actions.toTitle()),
    );
    return panel;
  }

  private buildResults(): HTMLElement {
    const panel = element('div', 'menu-panel menu-narrow');
    const table = element('table', 'results-table');
    const head = element('tr');
    head.append(
      element('th'),
      element('th', '', 'Tank'),
      element('th', '', 'Kills'),
      element('th', '', 'Deaths'),
      element('th', '', 'Blocks'),
    );
    const top = element('thead');
    top.append(head);
    table.append(top, this.resultsBody);
    panel.append(
      heading('Time up!'),
      this.resultsHeadline,
      table,
      this.resultsNote,
      this.againButton,
      this.leaveButton,
    );
    return panel;
  }

  private sliderRow(
    text: string,
    input: HTMLInputElement,
    output: HTMLOutputElement,
    id: string,
    min: number,
    max: number,
    step: number,
    onInput: (value: number) => void,
  ): HTMLElement {
    input.type = 'range';
    input.id = id;
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.addEventListener('input', () => {
      onInput(Number(input.value));
      this.actions.settingsChanged();
      this.refresh();
    });
    const label = element('label', '', text);
    label.htmlFor = id;
    const row = element('div', 'menu-row');
    row.append(label, input, output);
    return row;
  }

  private buildSettings(): HTMLElement {
    const panel = element('div', 'menu-panel menu-narrow');
    const { minSensitivity, maxSensitivity } = config.menu;

    const quality = element('div', 'menu-row');
    quality.append(element('span', 'menu-label', 'Graphics'), this.qualityChoice.root);

    this.debug.type = 'checkbox';
    this.debug.addEventListener('change', () => {
      this.settings.debug = this.debug.checked;
      this.actions.settingsChanged();
    });
    const debugLabel = element('label', 'menu-check');
    debugLabel.append(
      this.debug,
      element('span', '', 'Debug tools (F3): tuning panel, readout, free camera'),
    );

    panel.append(
      heading('Settings'),
      this.sliderRow('Volume', this.volume, this.volumeValue, 'menu-volume', 0, 100, 5, (value) => {
        this.settings.volume = value / 100;
      }),
      this.sliderRow(
        'Mouse speed',
        this.sensitivity,
        this.sensitivityValue,
        'menu-sensitivity',
        minSensitivity,
        maxSensitivity,
        (maxSensitivity - minSensitivity) / 27,
        (value) => {
          this.settings.sensitivity = value;
        },
      ),
      quality,
      element('p', 'menu-note', 'Lower the graphics if the game does not run smoothly.'),
      this.aimRow('aim-settings'),
      this.assistRow,
      debugLabel,
      this.settingsBack,
    );
    return panel;
  }

  /** The controls of the menu that is up, in order, counting a row of choices as one. */
  private focusable(): HTMLElement[] {
    if (!this.screen) return [];
    const all = this.screens[this.screen].querySelectorAll<HTMLElement>(
      'button:enabled, input:enabled',
    );
    return [...all].filter(
      (control) =>
        // Not what is hidden just now, such as the arcade's choices in free play.
        control.getClientRects().length > 0 &&
        getComputedStyle(control).visibility !== 'hidden' &&
        !(control instanceof HTMLInputElement && control.type === 'radio' && !control.checked),
    );
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (!this.screen || event.ctrlKey || event.metaKey || event.altKey) return;
    const typing = event.target instanceof HTMLInputElement && event.target.type === 'text';
    if (event.repeat && !typing && (event.code === 'Space' || event.code === 'Enter')) {
      // Still held from the game, where Space fires: that must not press a button here.
      event.preventDefault();
      return;
    }
    // The key that pauses also resumes, unless it is being typed into the seed. It has to be
    // pressed again for that: held down, it repeats, and would close the menu it just opened.
    const back = !event.repeat && (event.code === 'Escape' || (event.code === 'KeyP' && !typing));
    if (back) {
      // Not on to the game, which would take it as the key to pause.
      event.stopPropagation();
      event.preventDefault();
      if (this.screen === 'settings') this.show(this.settingsFrom);
      else if (this.screen === 'pause') this.actions.resume();
      return;
    }
    if (event.code !== 'ArrowDown' && event.code !== 'ArrowUp') return;
    event.preventDefault();
    const controls = this.focusable();
    if (controls.length === 0) return;
    const at = controls.indexOf(document.activeElement as HTMLElement);
    const step = event.code === 'ArrowDown' ? 1 : -1;
    const next = at < 0 ? 0 : (at + step + controls.length) % controls.length;
    controls[next].focus();
  };
}
