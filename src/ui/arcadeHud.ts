import { hitArc, sign } from './icons';

/** One line of the scoreboard. */
export interface BoardRow {
  name: string;
  color: string;
  kills: number;
  blocks: number;
  /** The player's own line. */
  you: boolean;
  alive: boolean;
}

/** A tank or crate on the radar, as blocks to the right of and ahead of the player's view. */
export interface RadarDot {
  right: number;
  ahead: number;
  color: string;
  /** Tanks are drawn as dots, crates as diamonds, and the hearts that destroyed tanks leave as hearts. */
  kind: 'tank' | 'crate' | 'repair';
}

/** A tank as the list of who destroyed whom names it. */
export interface FeedName {
  name: string;
  color: string;
}

/** A line of the list of who destroyed whom. */
export interface FeedEntry {
  /** Whose shot it was, or null when the tank came to grief by itself. */
  killer: FeedName | null;
  victim: FeedName;
  /** With no killer, what happened to the victim: "left the arena". */
  note: string;
}

/** What the large text in the middle of the screen is for, which decides its look. */
export type BannerKind = 'count' | 'go' | 'down' | 'warn';

/** Lines kept in the list of who destroyed whom. */
const FEED_LINES = 5;
/** Seconds the red glow for taking damage lasts, and how far from the middle of the screen it comes from, in hundredths of the screen. */
const HURT_SECONDS = 0.45;
const HURT_REACH = 68;
/**
 * The arcs that point at where a hit came from: how many can show at once,
 * seconds each stays, the seconds it takes to fade at the end and to shrink to
 * size at the start, and how much larger it starts.
 */
const HURT_MARKS = 4;
const HURT_MARK_SECONDS = 1.6;
const HURT_MARK_FADE = 0.6;
const HURT_MARK_POP = 0.12;
const HURT_MARK_SWELL = 0.25;
/** A hit from within this many blocks of an earlier one is the same gun again, and keeps its arc. */
const HURT_SAME_GUN = 8;
/** Size the radar is drawn at, how many pixels of its canvas go to each of those, and seconds between redraws. */
const RADAR_SIZE = 132;
const RADAR_DETAIL = 2;
const RADAR_INTERVAL = 1 / 15;
const INK = '#141824';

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

/** A place in the ranking as it is said: 1st, 2nd, 3rd, 4th. */
export function placeText(place: number): string {
  const tens = place % 100;
  if (tens >= 11 && tens <= 13) return `${place}th`;
  return `${place}${['th', 'st', 'nd', 'rd'][place % 10] ?? 'th'}`;
}

/**
 * The way to something as the screen shows it, in radians clockwise from
 * straight ahead: a quarter turn is to the right, a half turn behind. `dx`
 * and `dz` are how far it is from the viewer, `aheadX` and `aheadZ` the way
 * the view looks along the ground.
 */
export function bearing(dx: number, dz: number, aheadX: number, aheadZ: number): number {
  return Math.atan2(dz * aheadX - dx * aheadZ, dx * aheadX + dz * aheadZ);
}

/** Minutes and seconds, as on a match clock. */
export function clockText(seconds: number): string {
  const whole = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/**
 * What the arcade mode adds to the screen: the clock, the scoreboard, the
 * player's health, a line of large text for the countdown and for being
 * destroyed, a list of who destroyed whom, the player's own place, a name
 * and health bar over every other tank, a radar, and a red glow that shows
 * where a hit came from.
 */
export class ArcadeHud {
  private readonly root = element('div', 'arcade');
  private readonly time = element('div', 'arcade-time', this.root);
  private readonly board = element('ol', 'arcade-board', this.root);
  private readonly health = element('div', 'arcade-health', this.root);
  private readonly healthBar: HTMLElement;
  private readonly healthText: HTMLElement;
  /** The player's own place and score, beside the weapons. */
  private readonly mine = element('div', 'arcade-mine', this.root);
  private readonly minePlace = element('b', '', this.mine);
  private readonly mineKills = element('span', '');
  private readonly mineBlocks = element('span', '');
  private readonly banner = element('div', 'arcade-banner', this.root);
  private readonly bannerText = element('b', '', this.banner);
  private readonly bannerNote = element('span', '', this.banner);
  private readonly feedList = element('div', 'arcade-feed', this.root);
  private readonly hurt = element('div', 'arcade-hurt', this.root);
  /** The part of the glow that comes from one side: moved about, never redrawn. */
  private readonly hurtSide = element('i', '', this.hurt);
  /** Arcs round the middle of the screen, each pointing at where a hit came from in the world. */
  private readonly hurtMarks: { root: SVGSVGElement; left: number; x: number; z: number }[] = [];
  /** Where the hit the glow is for came from, or null when it came from nowhere in particular. */
  private hurtFrom: { x: number; z: number } | null = null;
  private readonly radar = element('canvas', 'arcade-radar', this.root);
  private readonly lock = element('div', 'arcade-lock', this.root);
  private lockShown = false;
  private lockOnTarget = false;
  private readonly labels: { root: HTMLElement; bar: HTMLElement; shown: string }[] = [];
  private readonly feedLines: { line: HTMLElement; left: number }[] = [];
  private shownTime = '';
  private shownBoard = '';
  private shownHealth = '';
  private shownBanner = '';
  private hurtLeft = 0;
  private radarWait = 0;

  constructor() {
    document.body.append(this.root);
    this.health.append(sign('heart', 'sign heart'), sign('shield', 'sign shield'));
    this.healthBar = element('i', '', element('div', '', this.health));
    this.healthText = element('b', '', this.health);
    const figures = element('div', '', this.mine);
    const kills = element('p', '', figures);
    kills.append(sign('hit'), this.mineKills);
    const blocks = element('p', '', figures);
    blocks.append(sign('block'), this.mineBlocks);
    this.radar.width = this.radar.height = RADAR_SIZE * RADAR_DETAIL;
    for (let i = 0; i < HURT_MARKS; i++) {
      const root = hitArc('arcade-hurt-mark');
      this.hurt.after(root);
      this.hurtMarks.push({ root, left: 0, x: 0, z: 0 });
    }
    this.setVisible(false);
  }

  setVisible(visible: boolean): void {
    this.root.style.display = visible ? 'block' : 'none';
  }

  /** Start a round with a clean screen. */
  reset(): void {
    for (const { line } of this.feedLines) line.remove();
    this.feedLines.length = 0;
    this.hurtLeft = 0;
    this.hurt.style.opacity = '0';
    for (const mark of this.hurtMarks) {
      mark.left = 0;
      mark.root.style.opacity = '0';
    }
    this.setBanner(null);
    this.setLock(null);
  }

  /** The time left, which turns red for the last ten seconds. */
  setTime(seconds: number): void {
    const text = clockText(seconds);
    if (text === this.shownTime) return;
    this.shownTime = text;
    // A place for each figure, so the clock does not shuffle sideways as they change.
    this.time.replaceChildren(
      ...[...text].map((figure) => {
        const place = element('span', figure === ':' ? 'colon' : '');
        place.textContent = figure;
        return place;
      }),
    );
    this.time.classList.toggle('ending', seconds <= 10);
  }

  /** The scoreboard, best first, and from it the player's own place beside the weapons. */
  setBoard(rows: readonly BoardRow[]): void {
    const key = rows
      .map((row) => `${row.name}|${row.kills}|${row.blocks}|${Number(row.alive)}`)
      .join(';');
    if (key === this.shownBoard) return;
    this.shownBoard = key;
    const place = rows.findIndex((row) => row.you);
    if (place >= 0) {
      this.minePlace.textContent = placeText(place + 1);
      this.mine.classList.toggle('leading', place === 0);
      this.mineKills.textContent = String(rows[place].kills);
      this.mineBlocks.textContent = rows[place].blocks.toLocaleString('en');
    }
    const head = element('li', 'head');
    element('span', '', head).textContent = 'Scoreboard';
    head.append(sign('hit'), sign('block'));
    this.board.replaceChildren(
      head,
      ...rows.map((row) => {
        const line = document.createElement('li');
        line.classList.toggle('you', row.you);
        line.classList.toggle('down', !row.alive);
        const name = document.createElement('span');
        name.textContent = row.name;
        name.style.setProperty('--tank', row.color);
        const kills = document.createElement('b');
        kills.textContent = String(row.kills);
        const blocks = document.createElement('i');
        blocks.textContent = row.blocks.toLocaleString('en');
        line.append(name, kills, blocks);
        return line;
      }),
    );
  }

  /** The player's health from 0 to 1, and whether nothing can hurt them just now. */
  setHealth(fraction: number, shielded: boolean): void {
    const percent = Math.max(0, Math.ceil(fraction * 100));
    const key = `${percent}|${Number(shielded)}`;
    if (key === this.shownHealth) return;
    this.shownHealth = key;
    this.healthBar.style.transform = `scaleX(${Math.max(0, Math.min(1, fraction))})`;
    this.healthText.textContent = String(percent);
    this.health.classList.toggle('low', fraction <= 0.3);
    this.health.classList.toggle('shielded', shielded);
  }

  /**
   * Large text in the upper middle of the screen with a smaller line under
   * it, or null for none. New words come in with a punch; the line under them
   * may change without one.
   */
  setBanner(text: string | null, note = '', kind: BannerKind = 'warn'): void {
    const key = text === null ? '' : `${kind}|${text}|${note}`;
    if (key === this.shownBanner) return;
    const words = `${kind}|${text}`;
    const sameWords = this.shownBanner.startsWith(`${words}|`);
    this.shownBanner = key;
    this.banner.style.display = text === null ? 'none' : 'block';
    this.bannerNote.textContent = note;
    if (text === null || sameWords) return;
    this.bannerText.textContent = text;
    this.banner.className = `arcade-banner ${kind}`;
    // Start the animation again.
    void this.banner.offsetWidth;
    this.banner.classList.add('in');
  }

  /** Add a line to the list of who destroyed whom. `mine` marks one the player had a part in. */
  feed(entry: FeedEntry, seconds: number, mine = false): void {
    const line = element('div', mine ? 'mine' : '');
    const named = (who: FeedName): HTMLElement => {
      const name = element('span', '');
      name.textContent = who.name;
      name.style.setProperty('--tank', who.color);
      return name;
    };
    if (entry.killer) line.append(named(entry.killer), sign('hit'), named(entry.victim));
    else line.append(named(entry.victim), entry.note);
    this.feedList.append(line);
    this.feedLines.push({ line, left: seconds });
    while (this.feedLines.length > FEED_LINES) this.feedLines.shift()?.line.remove();
  }

  /** The player's health jumps for a moment when a heart is picked up. */
  flashHeal(): void {
    this.health.classList.remove('healed');
    // Start the animation again.
    void this.health.offsetWidth;
    this.health.classList.add('healed');
  }

  /**
   * The screen glows red when the player is hit. `from` is where in the world
   * the shot came from: the glow is on that side of the screen, and an arc
   * round the middle of the screen points that way for a while. With null,
   * for the player's own blast, the glow is all round.
   */
  flashHurt(from: { x: number; z: number } | null = null): void {
    this.hurtLeft = HURT_SECONDS;
    this.hurt.classList.toggle('all', from === null);
    this.hurtFrom = null;
    if (!from) return;
    // More from the same gun keeps its arc up; another gun takes a free arc, or the oldest.
    const same = this.hurtMarks.find(
      (mark) => mark.left > 0 && Math.hypot(mark.x - from.x, mark.z - from.z) <= HURT_SAME_GUN,
    );
    const mark = same ?? this.hurtMarks.reduce((old, next) => (next.left < old.left ? next : old));
    mark.x = from.x;
    mark.z = from.z;
    // Only a new arc comes in large.
    mark.left = same ? HURT_MARK_SECONDS - HURT_MARK_POP : HURT_MARK_SECONDS;
    this.hurtFrom = mark;
  }

  /**
   * Run what fades, and keep what points at places in the world pointing at
   * them: call every frame with the time since the last, where the player is,
   * and the way the view looks along the ground.
   */
  update(frameSeconds: number, x = 0, z = 0, aheadX = 0, aheadZ = 1): void {
    for (let i = this.feedLines.length - 1; i >= 0; i--) {
      const entry = this.feedLines[i];
      entry.left -= frameSeconds;
      if (entry.left > 0) continue;
      entry.line.remove();
      this.feedLines.splice(i, 1);
    }
    for (const mark of this.hurtMarks) {
      if (mark.left <= 0) continue;
      mark.left = Math.max(0, mark.left - frameSeconds);
      const { style } = mark.root;
      style.opacity = Math.min(1, mark.left / HURT_MARK_FADE).toFixed(2);
      const turn = bearing(mark.x - x, mark.z - z, aheadX, aheadZ);
      const pop = Math.max(0, 1 - (HURT_MARK_SECONDS - mark.left) / HURT_MARK_POP);
      style.transform = `rotate(${turn.toFixed(3)}rad) scale(${(1 + HURT_MARK_SWELL * pop).toFixed(3)})`;
    }
    if (this.hurtLeft > 0) {
      this.hurtLeft = Math.max(0, this.hurtLeft - frameSeconds);
      this.hurt.style.opacity = String(this.hurtLeft / HURT_SECONDS);
      if (this.hurtFrom) {
        const turn = bearing(this.hurtFrom.x - x, this.hurtFrom.z - z, aheadX, aheadZ);
        const across = (Math.sin(turn) * HURT_REACH).toFixed(1);
        const down = (-Math.cos(turn) * HURT_REACH).toFixed(1);
        this.hurtSide.style.transform = `translate(${across}vw, ${down}vh) scale(2)`;
      }
    }
  }

  /**
   * Place the name and health bar of another tank, by its number among them.
   * The position is in screen fractions from the top-left corner; pass null
   * for a tank that is destroyed or out of view.
   */
  setLabel(
    index: number,
    position: { x: number; y: number } | null,
    name = '',
    color = '#fff',
    health = 1,
  ): void {
    while (this.labels.length <= index) {
      const root = element('div', 'arcade-label', this.root);
      element('span', '', root);
      const bar = element('i', '', element('u', '', root));
      this.labels.push({ root, bar, shown: '' });
    }
    const label = this.labels[index];
    if (!position) {
      if (label.shown !== '') {
        label.shown = '';
        label.root.style.display = 'none';
      }
      return;
    }
    const key = `${name}|${color}|${Math.ceil(health * 20)}`;
    if (key !== label.shown) {
      label.shown = key;
      label.root.style.display = 'block';
      label.root.style.setProperty('--tank', color);
      (label.root.firstChild as HTMLElement).textContent = name;
      label.bar.style.transform = `scaleX(${Math.max(0, Math.min(1, health))})`;
    }
    label.root.style.left = `${(position.x * 100).toFixed(2)}%`;
    label.root.style.top = `${(position.y * 100).toFixed(2)}%`;
  }

  /**
   * Put the corners round the tank the gun is following, or pass null for
   * none. The position is in screen fractions from the top-left corner, the
   * size in pixels. `onTarget` is whether the gun has come round to it yet.
   */
  setLock(position: { x: number; y: number } | null, size = 0, onTarget = false): void {
    const shown = position !== null;
    if (shown !== this.lockShown) {
      this.lockShown = shown;
      this.lock.style.display = shown ? 'block' : 'none';
    }
    if (!position) return;
    if (onTarget !== this.lockOnTarget) {
      this.lockOnTarget = onTarget;
      this.lock.classList.toggle('on-target', onTarget);
    }
    this.lock.style.left = `${(position.x * 100).toFixed(2)}%`;
    this.lock.style.top = `${(position.y * 100).toFixed(2)}%`;
    this.lock.style.width = this.lock.style.height = `${Math.round(size)}px`;
  }

  /** Hide every label from a given number on, for when there are fewer tanks than before. */
  hideLabelsFrom(index: number): void {
    for (let i = index; i < this.labels.length; i++) this.setLabel(i, null);
  }

  /**
   * Draw the radar: the player in the middle, the way they are looking at the
   * top. `range` is how many blocks the edge of the radar is from the middle;
   * `edge` is the arena's wall, as its centre in the same terms as the dots,
   * and its radius.
   */
  drawRadar(
    frameSeconds: number,
    range: number,
    dots: readonly RadarDot[],
    edge: { right: number; ahead: number; radius: number },
    hullTurn: number,
  ): void {
    this.radarWait -= frameSeconds;
    if (this.radarWait > 0) return;
    this.radarWait = RADAR_INTERVAL;
    const context = this.radar.getContext('2d');
    if (!context) return;
    const half = RADAR_SIZE / 2;
    const scale = (half - 5) / range;
    context.setTransform(RADAR_DETAIL, 0, 0, RADAR_DETAIL, 0, 0);
    context.clearRect(0, 0, RADAR_SIZE, RADAR_SIZE);
    context.save();
    context.beginPath();
    context.arc(half, half, half, 0, Math.PI * 2);
    const glass = context.createRadialGradient(half, half, 0, half, half, half);
    glass.addColorStop(0, 'rgba(46, 58, 86, 0.88)');
    glass.addColorStop(1, 'rgba(22, 27, 41, 0.9)');
    context.fillStyle = glass;
    context.fill();
    context.clip();

    // Rings and a cross to judge distance and direction by.
    context.strokeStyle = 'rgba(255, 255, 255, 0.13)';
    context.lineWidth = 1;
    context.beginPath();
    for (const ring of [1 / 3, 2 / 3]) {
      context.moveTo(half + half * ring, half);
      context.arc(half, half, half * ring, 0, Math.PI * 2);
    }
    context.moveTo(half, 0);
    context.lineTo(half, RADAR_SIZE);
    context.moveTo(0, half);
    context.lineTo(RADAR_SIZE, half);
    context.stroke();

    context.beginPath();
    context.arc(
      half + edge.right * scale,
      half - edge.ahead * scale,
      edge.radius * scale,
      0,
      Math.PI * 2,
    );
    context.strokeStyle = 'rgba(255, 106, 76, 0.95)';
    context.lineWidth = 2;
    context.stroke();

    context.strokeStyle = INK;
    context.lineWidth = 1.5;
    for (const dot of dots) {
      // Whatever is beyond the radar's range sits on its rim, to show the way.
      const distance = Math.hypot(dot.right, dot.ahead);
      const pull = distance > range ? range / distance : 1;
      const x = half + dot.right * pull * scale;
      const y = half - dot.ahead * pull * scale;
      context.fillStyle = dot.color;
      context.beginPath();
      if (dot.kind === 'crate') {
        // A diamond.
        context.moveTo(x, y - 4);
        context.lineTo(x + 4, y);
        context.lineTo(x, y + 4);
        context.lineTo(x - 4, y);
        context.closePath();
      } else if (dot.kind === 'repair') {
        // A heart, outlined in white to stand out from the crates.
        context.moveTo(x, y + 5.5);
        context.bezierCurveTo(x - 9, y - 0.5, x - 4.5, y - 7.5, x, y - 2.5);
        context.bezierCurveTo(x + 4.5, y - 7.5, x + 9, y - 0.5, x, y + 5.5);
        context.closePath();
      } else {
        context.arc(x, y, 4.5, 0, Math.PI * 2);
      }
      context.fill();
      context.strokeStyle = dot.kind === 'repair' ? '#fff' : INK;
      context.stroke();
    }
    context.strokeStyle = INK;

    // The player: an arrow pointing the way the hull faces.
    context.translate(half, half);
    context.rotate(hullTurn);
    context.beginPath();
    context.moveTo(0, -8);
    context.lineTo(6, 6);
    context.lineTo(0, 2.5);
    context.lineTo(-6, 6);
    context.closePath();
    context.fillStyle = '#ffd666';
    context.fill();
    context.stroke();
    context.restore();
  }
}
