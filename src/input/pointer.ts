/** How far one notch of a mouse wheel scrolls in each of the units a browser may report: pixels, lines, pages. */
const NOTCH = [100, 3, 1] as const;
/** Most notches a single wheel event counts for, so a wild reading cannot throw the camera across its whole range. */
const MAX_NOTCHES = 3;

/**
 * How far a wheel event turned the wheel, in notches of a mouse wheel; positive
 * is scrolling down. A trackpad sends many events of a small fraction each.
 */
export function wheelNotches(
  event: Pick<WheelEvent, 'deltaMode' | 'deltaX' | 'deltaY' | 'shiftKey'>,
): number {
  // First, as Firefox reports lines only to pages that ask for the unit before the distance.
  const notch = NOTCH[event.deltaMode] ?? NOTCH[0];
  // With Shift held, which is the boost key, browsers turn the wheel's movement sideways.
  const delta = event.deltaY || (event.shiftKey ? event.deltaX : 0);
  return Math.min(MAX_NOTCHES, Math.max(-MAX_NOTCHES, delta / notch));
}

/**
 * Mouse look and mouse buttons. Clicking the element captures the pointer (the
 * browser hides the cursor and reports raw movement); Esc releases it. Movement
 * and button presses only count while the pointer is captured; the wheel always
 * counts, so zooming works for someone playing on the keyboard alone.
 */
export class Pointer {
  private deltaX = 0;
  private deltaY = 0;
  private wheel = 0;
  private readonly heldButtons = new Set<number>();
  private readonly buttonListeners = new Map<number, (() => void)[]>();
  private readonly lockListeners: ((locked: boolean) => void)[] = [];

  constructor(private readonly element: HTMLElement) {
    element.addEventListener('mousedown', this.onMouseDown);
    element.addEventListener('contextmenu', (event) => event.preventDefault());
    element.addEventListener('wheel', this.onWheel, { passive: false });
    document.addEventListener('mouseup', (event) => this.heldButtons.delete(event.button));
    document.addEventListener('mousemove', this.onMouseMove);
    document.addEventListener('pointerlockchange', () => {
      this.deltaX = this.deltaY = this.wheel = 0;
      this.heldButtons.clear();
      for (const listener of this.lockListeners) listener(this.locked);
    });
  }

  get locked(): boolean {
    return document.pointerLockElement === this.element;
  }

  /**
   * Capture the pointer without waiting for a click on the game. Browsers only
   * allow it straight after a click or key press, and not just after Esc; if
   * refused, the next click on the game captures it as usual.
   */
  capture(): void {
    if (!this.locked) void Promise.resolve(this.element.requestPointerLock()).catch(() => {});
  }

  /** Mouse movement in pixels since the last call. */
  consumeDelta(): { x: number; y: number } {
    const delta = { x: this.deltaX, y: this.deltaY };
    this.deltaX = this.deltaY = 0;
    return delta;
  }

  /** Wheel movement since the last call, in notches and fractions of one; positive is scrolling down (towards you). */
  consumeWheel(): number {
    const wheel = this.wheel;
    this.wheel = 0;
    return wheel;
  }

  /** True while a mouse button (0 left, 1 middle, 2 right) is held with the pointer captured. */
  isButtonDown(button: number): boolean {
    return this.heldButtons.has(button);
  }

  /** Call `listener` when a mouse button (0 left, 1 middle, 2 right) goes down while captured. */
  onButton(button: number, listener: () => void): void {
    const listeners = this.buttonListeners.get(button) ?? [];
    listeners.push(listener);
    this.buttonListeners.set(button, listeners);
  }

  onLockChange(listener: (locked: boolean) => void): void {
    this.lockListeners.push(listener);
  }

  private readonly onMouseDown = (event: MouseEvent): void => {
    if (!this.locked) {
      // The click that captures the pointer does nothing else. The request can be
      // refused (e.g. straight after Esc); the next click simply tries again.
      void Promise.resolve(this.element.requestPointerLock()).catch(() => {});
      return;
    }
    this.heldButtons.add(event.button);
    for (const listener of this.buttonListeners.get(event.button) ?? []) listener();
  };

  private readonly onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    this.wheel += wheelNotches(event);
  };

  private readonly onMouseMove = (event: MouseEvent): void => {
    if (!this.locked) return;
    this.deltaX += event.movementX;
    this.deltaY += event.movementY;
  };
}
