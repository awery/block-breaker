/**
 * On-screen overlay drawn with HTML on top of the canvas: a crosshair, a marker
 * for where the gun points, the row of weapons, the count of blocks destroyed,
 * messages that pop up, a controls hint, and the loading message.
 */
/** Messages kept waiting while one is showing; older ones are dropped. */
const MAX_WAITING_TOASTS = 3;

export class Hud {
  private readonly crosshair = document.createElement('div');
  private readonly gunMarker = document.createElement('div');
  private readonly hint = document.createElement('div');
  private readonly loading = document.createElement('div');
  private readonly weapons = document.createElement('div');
  private readonly notice = document.createElement('div');
  private readonly score = document.createElement('div');
  private readonly scoreCount = document.createElement('b');
  private readonly scoreBest = document.createElement('span');
  private readonly toasts = document.createElement('div');
  /** Messages waiting their turn, and how long the one showing has left. */
  private readonly toastQueue: string[] = [];
  private toastLeft = 0;
  private shownScore = -1;
  private shownBest = -1;
  private weaponSlots: HTMLElement[] = [];
  /** What the weapon row last showed, so the page is only touched when something changes. */
  private shownSelected = -1;
  private shownLoaded: number[] = [];

  constructor() {
    this.crosshair.className = 'hud-crosshair';
    this.gunMarker.className = 'hud-gun-marker';
    document.body.append(this.gunMarker);
    this.hint.className = 'hud-hint';
    this.loading.className = 'hud-loading';
    this.weapons.className = 'hud-weapons';
    this.notice.className = 'hud-notice';
    this.score.className = 'hud-score';
    this.score.append(this.scoreCount, ' blocks destroyed', this.scoreBest);
    this.toasts.className = 'hud-toast';
    document.body.append(
      this.crosshair,
      this.score,
      this.weapons,
      this.notice,
      this.toasts,
      this.hint,
      this.loading,
    );
    this.setCrosshairVisible(false);
    this.setNotice(null);
  }

  /** Build the row of weapons: one slot per name, labelled with its key. */
  setWeapons(names: readonly string[]): void {
    this.weaponSlots = names.map((name, index) => {
      const slot = document.createElement('div');
      slot.className = 'hud-weapon';
      const key = document.createElement('b');
      key.textContent = String(index + 1);
      slot.append(key, name, document.createElement('i'));
      return slot;
    });
    this.weapons.replaceChildren(...this.weaponSlots);
    this.shownSelected = -1;
    this.shownLoaded = names.map(() => -1);
  }

  /** Mark the selected weapon and show how loaded each one is, from 0 to 1. */
  updateWeapons(selected: number, loaded: (weapon: number) => number): void {
    this.weaponSlots.forEach((slot, index) => {
      // Hundredths are finer than the strip can show.
      const amount = Math.round(loaded(index) * 100) / 100;
      if (amount !== this.shownLoaded[index]) {
        this.shownLoaded[index] = amount;
        slot.style.setProperty('--loaded', String(amount));
        slot.classList.toggle('reloading', amount < 1);
      }
      if (selected !== this.shownSelected) slot.classList.toggle('selected', index === selected);
    });
    this.shownSelected = selected;
  }

  setWeaponsVisible(visible: boolean): void {
    this.weapons.style.display = visible ? 'flex' : 'none';
  }

  /** A short message under the weapons, such as SLOW MOTION, or null for none. */
  setNotice(text: string | null): void {
    this.notice.textContent = text ?? '';
    this.notice.style.display = text === null ? 'none' : 'block';
  }

  /** The count of blocks destroyed in this world, and the best ever. */
  setScore(destroyed: number, best: number): void {
    if (destroyed !== this.shownScore) {
      this.shownScore = destroyed;
      this.scoreCount.textContent = destroyed.toLocaleString('en');
    }
    if (best !== this.shownBest) {
      this.shownBest = best;
      this.scoreBest.textContent = `best ${best.toLocaleString('en')}`;
    }
  }

  setScoreVisible(visible: boolean): void {
    this.score.style.display = visible ? 'block' : 'none';
  }

  /** Pop up a short message. Several at once take turns. */
  toast(message: string): void {
    // Something that old is no longer news.
    if (this.toastQueue.length >= MAX_WAITING_TOASTS) this.toastQueue.shift();
    this.toastQueue.push(message);
  }

  /** Drop any messages showing or waiting, for a new world. */
  clearToasts(): void {
    this.toastQueue.length = 0;
    this.toastLeft = 0;
    this.toasts.classList.remove('showing');
  }

  /** Run the messages: call every frame with the time since the last, and how long each stays up. */
  updateToasts(seconds: number, showFor: number): void {
    if (this.toastLeft > 0) {
      this.toastLeft -= seconds;
      if (this.toastLeft > 0) return;
      this.toasts.classList.remove('showing');
    }
    const next = this.toastQueue.shift();
    if (next === undefined) return;
    this.toasts.textContent = next;
    // Restart the pop-in animation even when one message follows another.
    void this.toasts.offsetWidth;
    this.toasts.classList.add('showing');
    this.toastLeft = showFor;
  }

  /** Lines of plain text for the controls hint. */
  setHint(lines: string[]): void {
    this.hint.replaceChildren(
      ...lines.map((line) => {
        const row = document.createElement('div');
        row.textContent = line;
        return row;
      }),
    );
  }

  setHintVisible(visible: boolean): void {
    this.hint.style.display = visible ? 'block' : 'none';
  }

  /** The dot in the middle of the screen that the mouse aims with. */
  setCrosshairVisible(visible: boolean): void {
    this.crosshair.style.display = visible ? 'block' : 'none';
  }

  /**
   * Place the ring that shows where a shell would land, in screen fractions from
   * the top-left corner, or pass null to hide it. `inView` is false when that
   * spot is behind something as seen from the camera; the ring is then drawn
   * small and grey, so it is not mistaken for a hit on whatever is in front.
   */
  setGunMarker(position: { x: number; y: number } | null, inView = true): void {
    if (!position) {
      this.gunMarker.style.display = 'none';
      return;
    }
    this.gunMarker.style.display = 'block';
    this.gunMarker.style.left = `${position.x * 100}%`;
    this.gunMarker.style.top = `${position.y * 100}%`;
    this.gunMarker.classList.toggle('out-of-view', !inView);
  }

  /** Fill the gun marker's ring as the gun reloads: 0 just fired, 1 ready. */
  setReload(readiness: number): void {
    this.gunMarker.style.setProperty('--loaded', `${Math.round(readiness * 360)}deg`);
    this.gunMarker.classList.toggle('reloading', readiness < 1);
  }

  /** Show a message over the whole screen, or pass null to clear it. */
  setLoading(message: string | null): void {
    this.loading.textContent = message ?? '';
    this.loading.style.display = message === null ? 'none' : 'flex';
  }
}
