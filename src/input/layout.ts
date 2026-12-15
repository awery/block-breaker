import { bindings, type Action } from './input';

interface KeyboardLayoutApi {
  getLayoutMap(): Promise<Map<string, string>>;
}

const NAMED_KEYS: Record<string, string> = {
  Space: 'Space',
  Enter: 'Enter',
  Escape: 'Esc',
  F3: 'F3',
  ShiftLeft: 'Shift',
  ShiftRight: 'Shift',
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
};

export interface KeyLabels {
  /**
   * The label printed on a key bound to an action, e.g. "Z" for forward on
   * AZERTY: the first key, or the one at `index` when it has several.
   */
  (action: Action, index?: number): string;
  /** False when the browser cannot report the layout and labels assume QWERTY. */
  readonly exact: boolean;
}

/**
 * Work out what is printed on the player's keys, so on-screen hints match their
 * keyboard. Chromium browsers expose the layout; elsewhere this falls back to the
 * QWERTY names.
 */
export async function loadKeyLabels(): Promise<KeyLabels> {
  let layout: Map<string, string> | null = null;
  try {
    const keyboard = (navigator as Navigator & { keyboard?: KeyboardLayoutApi }).keyboard;
    layout = (await keyboard?.getLayoutMap()) ?? null;
  } catch {
    layout = null;
  }

  const label = (action: Action, index = 0): string => {
    const code = bindings[action][index] ?? bindings[action][0];
    return NAMED_KEYS[code] ?? layout?.get(code)?.toUpperCase() ?? code.replace(/^Key/, '');
  };
  return Object.assign(label, { exact: layout !== null });
}
