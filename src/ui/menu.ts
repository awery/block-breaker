import { config, qualityLevels, type Quality } from '../config';
import type { Settings } from '../settings';

/** What the menus ask the game to do. */
export interface MenuActions {
  /** Start playing from the start screen, in the world this seed gives. */
  play(seed: string): void;
  resume(): void;
  /** Build a new world from the pause menu and carry on in it. */
  newWorld(seed: string): void;
  /** Leave the game for the start screen. */
  toTitle(): void;
  /** A setting was changed; `settings` is already updated. */
  settingsChanged(): void;
  /** The keys and what they do, for the list on the start screen. */
  controls(keyboardAim: boolean): readonly (readonly [keys: string, action: string])[];
}

type Screen = 'start' | 'pause' | 'settings';

const QUALITY_NAMES: Record<Quality, string> = { low: 'Low', medium: 'Medium', high: 'High' };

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

/** A row of options of which one is chosen, such as Low / Medium / High. */
class Choice<T extends string> {
  readonly root = element('div', 'menu-choice');
  private readonly inputs = new Map<T, HTMLInputElement>();

  constructor(
    name: string,
    options: readonly (readonly [T, string])[],
    onPick: (value: T) => void,
  ) {
    this.root.setAttribute('role', 'radiogroup');
    for (const [value, text] of options) {
      const label = element('label');
      const input = element('input');
      input.type = 'radio';
      input.name = name;
      input.addEventListener('change', () => {
        if (input.checked) onPick(value);
      });
      label.append(input, element('span', '', text));
      this.root.append(label);
      this.inputs.set(value, input);
    }
  }

  set(value: T): void {
    for (const [option, input] of this.inputs) input.checked = option === value;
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
  private readonly controlsList = element('dl', 'menu-controls');
  private readonly pauseScore = element('p', 'menu-score');
  private readonly aimChoices: Choice<'mouse' | 'keys'>[] = [];
  private readonly qualityChoice: Choice<Quality>;
  private readonly volume = element('input');
  private readonly volumeValue = element('output');
  private readonly sensitivity = element('input');
  private readonly sensitivityValue = element('output');
  private readonly debug = element('input');
  private readonly playButton: HTMLButtonElement;
  private readonly resumeButton: HTMLButtonElement;
  private readonly settingsBack: HTMLButtonElement;

  constructor(
    private readonly settings: Settings,
    /** The settings as the game ships, which the mouse speed is shown as a multiple of. */
    private readonly defaults: Readonly<Settings>,
    private readonly actions: MenuActions,
  ) {
    this.playButton = button('Play', () => this.actions.play(this.startSeed.value), 'primary');
    this.resumeButton = button('Resume', () => this.actions.resume(), 'primary');
    this.settingsBack = button('Back', () => this.show(this.settingsFrom), 'primary');
    this.qualityChoice = new Choice(
      'quality',
      qualityLevels.map((level) => [level, QUALITY_NAMES[level]] as const),
      (quality) => {
        this.settings.quality = quality;
        this.settings.qualityChosen = true;
        this.actions.settingsChanged();
      },
    );
    this.screens = {
      start: this.buildStart(),
      pause: this.buildPause(),
      settings: this.buildSettings(),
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

  showPause(seed: string, destroyed: number, best: number): void {
    this.setSeed(seed);
    const count = (blocks: number) => blocks.toLocaleString('en');
    this.pauseScore.textContent = `${count(destroyed)} blocks destroyed · best ${count(best)}`;
    this.show('pause');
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
    this.qualityChoice.set(settings.quality);
    this.volume.value = String(Math.round(settings.volume * 100));
    this.volumeValue.textContent = `${Math.round(settings.volume * 100)}%`;
    this.sensitivity.value = String(settings.sensitivity);
    this.sensitivityValue.textContent = `×${(settings.sensitivity / this.defaults.sensitivity).toFixed(1)}`;
    this.debug.checked = settings.debug;
    this.controlsList.replaceChildren(
      ...this.actions
        .controls(settings.keyboardAim)
        .flatMap(([keys, action]) => [element('dt', '', keys), element('dd', '', action)]),
    );
  }

  private show(screen: Screen): void {
    this.screen = screen;
    this.root.style.display = 'flex';
    this.root.dataset.screen = screen;
    for (const [name, panel] of Object.entries(this.screens)) {
      panel.style.display = name === screen ? '' : 'none';
    }
    const first = { start: this.playButton, pause: this.resumeButton, settings: this.volume };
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
    row.append(
      label,
      input,
      button('Random', () => {
        input.value = randomSeed();
      }),
    );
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
    const panel = element('div', 'menu-panel menu-start');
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
    main.append(
      element('h1', '', 'Block Breaker Tank'),
      element('p', 'menu-tagline', 'One tank, one village, and nothing that has to stay standing.'),
      this.seedRow(this.startSeed, 'menu-start-seed'),
      element('p', 'menu-note', 'The same seed always builds the same world.'),
      this.aimRow('aim-start'),
      buttons,
    );
    const side = element('div', 'menu-side');
    side.append(element('h2', '', 'Controls'), this.controlsList);
    panel.append(main, side);
    return panel;
  }

  private buildPause(): HTMLElement {
    const panel = element('div', 'menu-panel menu-narrow');
    const form = element('form', 'menu-new-world');
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      this.actions.newWorld(this.pauseSeed.value);
    });
    const build = element('button', '', 'Build new world');
    build.type = 'submit';
    form.append(this.seedRow(this.pauseSeed, 'menu-pause-seed'), build);
    panel.append(
      element('h2', '', 'Paused'),
      this.pauseScore,
      this.resumeButton,
      button('Settings', () => this.openSettings('pause')),
      form,
      button('Back to the start screen', () => this.actions.toTitle()),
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
      element('h2', '', 'Settings'),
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
      debugLabel,
      this.settingsBack,
    );
    return panel;
  }

  /** The controls of the menu that is up, in order, counting a row of choices as one. */
  private focusable(): HTMLElement[] {
    if (!this.screen) return [];
    const all = this.screens[this.screen].querySelectorAll<HTMLElement>('button, input');
    return [...all].filter(
      (control) =>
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
