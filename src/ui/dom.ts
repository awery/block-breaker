/**
 * Keys and what they do: one line of a list of controls. No keys makes it a plain note.
 * `off` greys the line out: the control is there, but not in the game about to be played.
 */
export type KeyRow = readonly [keys: readonly string[], text: string, off?: boolean];

/** Arrow keys are drawn as solid arrowheads, which stay readable at the size of a key. */
const ARROWS: Record<string, string> = { '←': '◀', '→': '▶', '↑': '▲', '↓': '▼' };

/** A row of keys, each drawn as the cap of a key. */
export function keyCaps(keys: readonly string[]): HTMLElement {
  const row = document.createElement('span');
  row.className = 'keys';
  for (const key of keys) {
    const cap = document.createElement('kbd');
    cap.textContent = ARROWS[key] ?? key;
    row.append(cap);
  }
  return row;
}

/** A list of controls, as the children of a grid of two columns: keys, then what they do. */
export function keyRows(rows: readonly KeyRow[]): HTMLElement[] {
  return rows.flatMap(([keys, text, off]) => {
    const what = document.createElement('span');
    what.textContent = text;
    if (keys.length === 0) {
      what.className = 'keys-note';
      return [what];
    }
    const caps = keyCaps(keys);
    if (off) {
      for (const part of [caps, what]) {
        part.classList.add('key-off');
        part.setAttribute('aria-disabled', 'true');
      }
    }
    return [caps, what];
  });
}

/**
 * The game's name as it is shown on the start screen and while a world is
 * being built: two lines of large letters, with a few blocks knocked loose.
 */
export function logo(): HTMLElement {
  const made = document.createElement('div');
  made.className = 'logo';
  made.setAttribute('role', 'img');
  made.setAttribute('aria-label', 'Block Breaker Tank');
  const line = (className: string, text: string): HTMLElement => {
    const words = document.createElement('span');
    words.className = className;
    // The same words twice: a dark outline behind, and the painted letters on top.
    words.dataset.text = text;
    words.textContent = text;
    return words;
  };
  made.append(line('logo-top', 'Block Breaker'), line('logo-main', 'Tank'));
  for (let i = 0; i < 6; i++) {
    const block = document.createElement('i');
    block.className = `logo-block logo-block-${i + 1}`;
    made.append(block);
  }
  return made;
}
