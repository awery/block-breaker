import type { WeaponKey } from '../config';
import { keyRows, logo, type KeyRow } from './dom';
import { sign, weaponIcon } from './icons';

/**
 * On-screen overlay drawn with HTML on top of the canvas: a crosshair, a marker
 * for where the gun points, the row of weapons, the count of blocks destroyed,
 * messages that pop up, a list of the controls, and the loading screen.
 */
/** Messages kept waiting while one is showing; older ones are dropped. */
const MAX_WAITING_TOASTS = 3;

/** A weapon as the row of weapons shows it. */
export interface WeaponSlot {
  key: WeaponKey;
  name: string;
  /** The weapon's own colour. */
  color: string;
  /** It fires too fast for its reloading to be worth showing. */
  rapid: boolean;
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  parent?: HTMLElement,
): HTMLElementTagNameMap[K] {
  const made = document.createElement(tag);
  made.className = className;
  parent?.append(made);
  return made;
}

/** Start an element's animation again, as if its class had just been given to it. */
function replay(target: HTMLElement, className: string): void {
  target.classList.remove(className);
  void target.offsetWidth;
  target.classList.add(className);
}

export class Hud {
  private readonly crosshair = element('div', 'hud-crosshair');
  private readonly gunMarker = element('div', 'hud-gun-marker');
  private readonly hint = element('div', 'hud-hint');
  private readonly hintTitle = element('b', '', this.hint);
  private readonly hintRows = element('div', 'key-list', this.hint);
  private readonly loading = element('div', 'hud-loading');
  private readonly loadingText = element('p', '');
  private readonly weapons = element('div', 'hud-weapons');
  private readonly notice = element('div', 'hud-notice');
  private readonly score = element('div', 'hud-score');
  private readonly scoreCount = element('b', '');
  private readonly scoreBest = element('span', '');
  private readonly toasts = element('div', 'hud-toast');
  /** Messages waiting their turn, and how long the one showing has left. */
  private readonly toastQueue: string[] = [];
  private toastLeft = 0;
  private shownScore = -1;
  private shownBest = -1;
  private weaponSlots: { root: HTMLElement; ammo: HTMLElement }[] = [];
  /** What the weapon row last showed, so the page is only touched when something changes. */
  private shownSelected = -1;
  private shownLoaded: number[] = [];
  private shownAmmo: number[] = [];

  constructor() {
    const label = element('em', '');
    label.textContent = 'Blocks destroyed';
    const figures = element('div', '');
    figures.append(label, this.scoreCount, this.scoreBest);
    this.score.append(sign('block'), figures);
    const bar = element('div', 'loading-bar');
    for (let i = 0; i < 5; i++) element('i', '', bar);
    this.loading.append(logo(), bar, this.loadingText);
    document.body.append(
      this.gunMarker,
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

  /** Build the row of weapons: a slot for each, with its picture, its key and its name. */
  setWeapons(weapons: readonly WeaponSlot[]): void {
    this.weaponSlots = weapons.map((weapon, index) => {
      const root = element('div', weapon.rapid ? 'hud-weapon rapid' : 'hud-weapon');
      root.style.setProperty('--accent', weapon.color);
      root.append(weaponIcon(weapon.key));
      // A shutter over the picture that draws back as the weapon reloads.
      element('i', '', root);
      element('b', '', root).textContent = String(index + 1);
      const ammo = element('em', '', root);
      element('span', '', root).textContent = weapon.name;
      return { root, ammo };
    });
    this.weapons.replaceChildren(...this.weaponSlots.map((slot) => slot.root));
    this.shownSelected = -1;
    this.shownLoaded = weapons.map(() => -1);
    this.shownAmmo = weapons.map(() => Infinity);
  }

  /**
   * Mark the selected weapon and show how loaded each one is, from 0 to 1.
   * `ammo` gives the shots each has left, where that is limited: the number
   * is shown, and a weapon with none is greyed out.
   */
  updateWeapons(
    selected: number,
    loaded: (weapon: number) => number,
    ammo?: readonly number[],
  ): void {
    this.weaponSlots.forEach((slot, index) => {
      const shots = ammo?.[index] ?? Infinity;
      if (shots !== this.shownAmmo[index]) {
        // More than before: a crate was picked up.
        if (shots > this.shownAmmo[index]) replay(slot.root, 'gained');
        this.shownAmmo[index] = shots;
        slot.ammo.textContent = Number.isFinite(shots) && shots > 0 ? `×${shots}` : '';
        slot.root.classList.toggle('empty', shots <= 0);
      }
      // Hundredths are finer than the shutter can show.
      const amount = Math.round(loaded(index) * 100) / 100;
      if (amount !== this.shownLoaded[index]) {
        this.shownLoaded[index] = amount;
        slot.root.style.setProperty('--loaded', String(amount));
        slot.root.classList.toggle('reloading', amount < 1);
      }
      if (selected !== this.shownSelected)
        slot.root.classList.toggle('selected', index === selected);
    });
    this.shownSelected = selected;
  }

  setWeaponsVisible(visible: boolean): void {
    this.weapons.style.display = visible ? 'flex' : 'none';
  }

  /** A short message at the top of the screen, such as SLOW MOTION, or null for none. */
  setNotice(text: string | null): void {
    this.notice.textContent = text ?? '';
    this.notice.style.display = text === null ? 'none' : 'block';
  }

  /** The count of blocks destroyed in this world, and the best ever. */
  setScore(destroyed: number, best: number): void {
    if (destroyed !== this.shownScore) {
      // Counting up gives the number a kick; a new world starting from nothing does not.
      if (destroyed > this.shownScore && this.shownScore >= 0) replay(this.scoreCount, 'bump');
      this.shownScore = destroyed;
      this.scoreCount.textContent = destroyed.toLocaleString('en');
    }
    if (best !== this.shownBest) {
      this.shownBest = best;
      this.scoreBest.textContent = `Best ${best.toLocaleString('en')}`;
    }
  }

  setScoreVisible(visible: boolean): void {
    this.score.style.display = visible ? 'flex' : 'none';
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
    replay(this.toasts, 'showing');
    this.toastLeft = showFor;
  }

  /** The card that lists the controls: a heading, then keys and what each does. */
  setHint(title: string, rows: readonly KeyRow[]): void {
    this.hintTitle.textContent = title;
    this.hintRows.replaceChildren(...keyRows(rows));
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

  /** Show a message over the whole screen, under the game's name, or pass null to clear it. */
  setLoading(message: string | null): void {
    this.loadingText.textContent = message ?? '';
    this.loading.style.display = message === null ? 'none' : 'flex';
  }
}
