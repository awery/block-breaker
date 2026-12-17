export type Action =
  | 'forward'
  | 'back'
  | 'left'
  | 'right'
  | 'up'
  | 'down'
  | 'fast'
  | 'boost'
  | 'fire'
  | 'aimLeft'
  | 'aimRight'
  | 'aimUp'
  | 'aimDown'
  | 'centerTurret'
  | 'toggleAimMode'
  | 'toggleAimAssist'
  | 'weapon1'
  | 'weapon2'
  | 'weapon3'
  | 'weapon4'
  | 'weapon5'
  | 'slowMotion'
  | 'respawn'
  | 'toggleFlyCamera'
  | 'toggleDebug'
  | 'pause';

/**
 * Bindings use `KeyboardEvent.code`, which names the physical key position after
 * the US QWERTY layout, whatever the keyboard actually prints on it. 'KeyW' is the
 * key above 'KeyS': W on QWERTY, Z on AZERTY. Binding by position keeps the
 * movement cluster in the same place on every layout, so AZERTY players get ZQSD
 * without a setting. Never bind movement by `KeyboardEvent.key`.
 */
export const bindings: Record<Action, readonly string[]> = {
  forward: ['KeyW'],
  back: ['KeyS'],
  left: ['KeyA'],
  right: ['KeyD'],
  up: ['Space', 'KeyE'],
  down: ['KeyQ'],
  fast: ['ShiftLeft', 'ShiftRight'],
  boost: ['ShiftLeft', 'ShiftRight'],
  // Left click fires too; this is for playing without a mouse.
  fire: ['Space'],
  // Aiming without a mouse: the arrow keys turn the turret and raise the barrel.
  aimLeft: ['ArrowLeft'],
  aimRight: ['ArrowRight'],
  aimUp: ['ArrowUp'],
  aimDown: ['ArrowDown'],
  centerTurret: ['KeyC'],
  toggleAimMode: ['KeyT'],
  // Keyboard aim: whether the gun follows enemies and raises itself.
  toggleAimAssist: ['KeyL'],
  // The number row by position, so no Shift is needed on AZERTY, where it prints & é " ' (.
  weapon1: ['Digit1', 'Numpad1'],
  weapon2: ['Digit2', 'Numpad2'],
  weapon3: ['Digit3', 'Numpad3'],
  weapon4: ['Digit4', 'Numpad4'],
  weapon5: ['Digit5', 'Numpad5'],
  slowMotion: ['KeyG'],
  respawn: ['KeyR'],
  toggleFlyCamera: ['KeyF'],
  toggleDebug: ['F3'],
  // Esc does not reach the page while it holds the mouse, so P pauses too.
  pause: ['Escape', 'KeyP'],
};

/** Actions that still work while a menu is open and the rest of the keys are left to it. */
const MENU_ACTIONS: ReadonlySet<Action> = new Set(['toggleDebug']);

type KeyEvent = Pick<
  KeyboardEvent,
  'code' | 'repeat' | 'ctrlKey' | 'metaKey' | 'altKey' | 'target' | 'preventDefault'
>;

const actionsByCode = new Map<string, Action[]>();
for (const [action, codes] of Object.entries(bindings) as [Action, readonly string[]][]) {
  for (const code of codes) {
    const actions = actionsByCode.get(code) ?? [];
    actions.push(action);
    actionsByCode.set(code, actions);
  }
}

const FUNCTION_KEY = /^F\d+$/;

function isTypingInField(target: EventTarget | null): boolean {
  const tagName = (target as { tagName?: string } | null)?.tagName;
  return tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT';
}

export class Input {
  /**
   * False while a menu is open: the keys then belong to its buttons and fields,
   * nothing counts as held, and only the debug key is acted on.
   */
  private enabled = true;
  private readonly heldCodes = new Set<string>();
  private readonly pressListeners = new Map<Action, (() => void)[]>();

  constructor(private readonly target: EventTarget) {
    target.addEventListener('keydown', this.onKeyDown);
    target.addEventListener('keyup', this.onKeyUp);
    target.addEventListener('blur', this.onBlur);
  }

  /** True while any key bound to the action is held. */
  isDown(action: Action): boolean {
    return bindings[action].some((code) => this.heldCodes.has(code));
  }

  /** Call `listener` once each time the action's key goes down (not on auto-repeat). */
  onPress(action: Action, listener: () => void): void {
    const listeners = this.pressListeners.get(action) ?? [];
    listeners.push(listener);
    this.pressListeners.set(action, listeners);
  }

  /** Hand the keys to a menu, or take them back. Keys held at that moment are forgotten. */
  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.heldCodes.clear();
  }

  dispose(): void {
    this.target.removeEventListener('keydown', this.onKeyDown);
    this.target.removeEventListener('keyup', this.onKeyUp);
    this.target.removeEventListener('blur', this.onBlur);
  }

  private readonly onKeyDown = (event: Event): void => {
    const key = event as unknown as KeyEvent;
    // Leave browser shortcuts (Ctrl+W, Cmd+R...) alone, and typing in the debug panel
    // or a menu. Function keys are never typing.
    if (key.ctrlKey || key.metaKey || key.altKey) return;
    if (isTypingInField(key.target) && !FUNCTION_KEY.test(key.code)) return;
    let actions = actionsByCode.get(key.code);
    if (!this.enabled) actions = actions?.filter((action) => MENU_ACTIONS.has(action));
    if (!actions || actions.length === 0) return;
    // Stops F3 opening the browser's find bar and the arrow keys scrolling the page.
    key.preventDefault();
    if (key.repeat) return;
    if (this.enabled) this.heldCodes.add(key.code);
    for (const action of actions) {
      for (const listener of this.pressListeners.get(action) ?? []) listener();
    }
  };

  private readonly onKeyUp = (event: Event): void => {
    this.heldCodes.delete((event as unknown as KeyEvent).code);
  };

  /** Keys released while the window is unfocused never send keyup, so drop them all. */
  private readonly onBlur = (): void => {
    this.heldCodes.clear();
  };
}
