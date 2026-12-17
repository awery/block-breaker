import type { WeaponKey } from '../config';

/**
 * The pictures drawn on the screen and in the menus, as SVG. The weapons are
 * small cartoons with a dark outline, in a square of 48; `var(--accent)` in
 * them is the weapon's own colour, set by whatever holds the picture. The
 * signs are flat shapes in a square of 24, in the colour of the text around
 * them.
 */

const INK = '#141824';
const BRASS = '#f2b33d';
const BRASS_DARK = '#c98a1c';
const STEEL = '#dfe6f2';
const STEEL_DARK = '#5a6680';
const RED = '#ef4350';
const FLAME = '#ffb627';

/** Everything inside is outlined in ink, with round corners. */
const outlined = (inside: string, turn = 0, line = 3): string =>
  `<g stroke="${INK}" stroke-width="${line}" stroke-linejoin="round" stroke-linecap="round"` +
  (turn ? ` transform="rotate(${turn} 24 24)"` : '') +
  `>${inside}</g>`;

/** A streak of light down the side of something round. */
const shine = (path: string, width = 2.4): string =>
  `<path d="${path}" fill="none" stroke="#fff" stroke-opacity="0.65" stroke-width="${width}"/>`;

/** A cartridge standing on its base: `x` is its left side, `top` the tip, `wide` its width. */
function round(x: number, top: number, wide: number, tall: number, tip: string): string {
  const right = x + wide;
  const middle = x + wide / 2;
  const shoulder = top + tall * 0.42;
  const base = top + tall;
  return (
    `<path d="M${x} ${shoulder}H${right}V${base - 2}a2 2 0 0 1-2 2H${x + 2}a2 2 0 0 1-2-2Z" fill="${BRASS}"/>` +
    `<path d="M${x} ${shoulder}C${x} ${top + tall * 0.2} ${middle - wide * 0.2} ${top + tall * 0.08} ${middle} ${top}` +
    `C${middle + wide * 0.2} ${top + tall * 0.08} ${right} ${top + tall * 0.2} ${right} ${shoulder}Z" fill="${tip}"/>` +
    `<path d="M${x - 1} ${base - tall * 0.14}H${right + 1}V${base}H${x - 1}Z" fill="${BRASS_DARK}"/>`
  );
}

/** A rocket standing on its tail, with its middle at `x` and its nose at `top`. */
function rocket(x: number, top: number, scale: number): string {
  const s = (value: number) => +(value * scale).toFixed(2);
  const left = x - s(4.5);
  const right = x + s(4.5);
  const neck = top + s(10);
  const tail = top + s(30);
  return (
    `<path d="M${x - s(3)} ${tail}L${x} ${tail + s(9)}L${x + s(3)} ${tail}Z" fill="${FLAME}"/>` +
    `<path d="M${left} ${tail - s(10)}L${left - s(6)} ${tail}H${left}Z" fill="${RED}"/>` +
    `<path d="M${right} ${tail - s(10)}L${right + s(6)} ${tail}H${right}Z" fill="${RED}"/>` +
    `<path d="M${left} ${neck}H${right}V${tail}H${left}Z" fill="${STEEL}"/>` +
    `<path d="M${left} ${neck}C${left} ${top + s(4)} ${x - s(2)} ${top + s(1)} ${x} ${top}` +
    `C${x + s(2)} ${top + s(1)} ${right} ${top + s(4)} ${right} ${neck}Z" fill="var(--accent)"/>`
  );
}

/** A picture of each weapon, for its place in the row of weapons. */
export const weaponIcons: Record<WeaponKey, string> = {
  // One large shell.
  cannon: outlined(round(14, 2, 20, 43, 'var(--accent)') + shine('M19.5 24V38'), 40),
  // A burst of small rounds.
  machineGun: outlined(
    round(7, 16, 9, 25, 'var(--accent)') +
      round(19.5, 9, 9, 25, 'var(--accent)') +
      round(32, 16, 9, 25, 'var(--accent)'),
    40,
    2.6,
  ),
  // A finned bomb on its way down, and the arc it came by.
  mortar:
    `<path d="M5 30C9 14 20 6 33 5" fill="none" stroke="${INK}" stroke-width="6" stroke-linecap="round" stroke-dasharray="0.1 7.5"/>` +
    `<path d="M5 30C9 14 20 6 33 5" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-dasharray="0.1 7.5"/>` +
    outlined(
      `<path d="M21 17L13 6V15L21 23Z" fill="${RED}"/>` +
        `<path d="M27 17L35 6V15L27 23Z" fill="${RED}"/>` +
        `<path d="M21 9H27V23H21Z" fill="${STEEL_DARK}"/>` +
        `<path d="M24 46C13 41 11 29 16 21H32C37 29 35 41 24 46Z" fill="var(--accent)"/>` +
        shine('M19 28C18 33 19 37 22 40'),
      -38,
    ),
  // Three rockets away together.
  rockets: outlined(rocket(11, 13, 0.8) + rocket(37, 13, 0.8) + rocket(24, 1, 0.98), 40, 2.4),
  // A round bomb with its fuse alight.
  megaBomb:
    outlined(
      `<path d="M27 11C27 4 34 3 36 8" fill="none" stroke-width="6"/>` +
        `<path d="M19 8H31V15H19Z" fill="${STEEL_DARK}"/>` +
        `<circle cx="24" cy="29" r="15.5" fill="var(--accent)"/>`,
    ) +
    `<path d="M27 11C27 4 34 3 36 8" fill="none" stroke="#d9b98a" stroke-width="2.6" stroke-linecap="round"/>` +
    shine('M13.5 27A11 11 0 0 1 21 18.5', 3) +
    `<path d="M38 2l1.6 4 4.2-1.2-2.4 3.6 3.4 2.8-4.3.4.2 4.3-3.1-3-3.4 2.7.8-4.3-4-1.6 4-1.6z" fill="#ffe066" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>`,
};

/** A star of sharp points, for a hit. */
function burst(points: number, outer: number, inner: number): string {
  const corners: string[] = [];
  for (let i = 0; i < points * 2; i++) {
    const angle = (i / (points * 2)) * Math.PI * 2 - Math.PI / 2;
    const reach = i % 2 === 0 ? outer : inner;
    corners.push(
      `${(12 + Math.cos(angle) * reach).toFixed(1)} ${(12 + Math.sin(angle) * reach).toFixed(1)}`,
    );
  }
  return `<path d="M${corners.join('L')}Z"/>`;
}

/** Signs in one colour: that of the text they stand in. */
export const signs = {
  /** A block, for the count of blocks destroyed. */
  block:
    '<path d="M12 2l9 5-9 5-9-5z"/><path d="M3 9l8 4.4V23l-8-4.5z" opacity=".72"/><path d="M21 9l-8 4.4V23l8-4.5z" opacity=".48"/>',
  /** A hit, for kills. */
  hit: burst(8, 11, 5.2),
  heart:
    '<path d="M12 21.5C3.5 14.6 1.5 10.8 1.5 7.6A5.4 5.4 0 0 1 12 5.8a5.4 5.4 0 0 1 10.5 1.8c0 3.2-2 7-10.5 13.9z"/>',
  shield: '<path d="M12 1.5l9 3.2v6.6c0 5.6-3.8 9.6-9 11.2-5.2-1.6-9-5.6-9-11.2V4.700z"/>',
  crown:
    '<path d="M2 8l5.2 3.6L12 4l4.800 7.600L22 8l-1.600 10H3.600z"/><path d="M3.600 19.500h16.800V22H3.600z"/>',
  play: '<path d="M6 3.500l15 8.500-15 8.500z"/>',
  /** A tank seen from the side. */
  tank:
    '<path d="M13 5h5v1.800h5V9h-5v1h-5z"/><path d="M8 7h6v4H8z"/><path d="M4 11h15l2 3H2z"/>' +
    '<path d="M4.500 15h15a3 3 0 0 1 0 6h-15a3 3 0 0 1 0-6zm.5 1.800a1.200 1.200 0 1 0 0 2.400 1.200 1.200 0 0 0 0-2.400zm4.700 0a1.200 1.200 0 1 0 0 2.400 1.200 1.200 0 0 0 0-2.400zm4.600 0a1.200 1.200 0 1 0 0 2.400 1.200 1.200 0 0 0 0-2.400zm4.700 0a1.200 1.200 0 1 0 0 2.400 1.200 1.200 0 0 0 0-2.400z" fill-rule="evenodd"/>',
  /** A cup, for the arcade mode. */
  cup: '<path d="M6 2h12v2h4v3.500c0 2.600-1.800 4.500-4.300 4.900A6 6 0 0 1 13.500 15v3H17v3H7v-3h3.500v-3a6 6 0 0 1-4.200-2.600C3.800 12 2 10.100 2 7.500V4h4zm-2 4v1.500c0 1.300.8 2.300 2 2.700V6zm14 0v4.200c1.200-.4 2-1.400 2-2.700V6z" fill-rule="evenodd"/>',
  /** A die, for a seed picked at random. */
  die: '<path d="M6 2h12a4 4 0 0 1 4 4v12a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V6a4 4 0 0 1 4-4zm2 4.200a1.800 1.800 0 1 0 0 3.600 1.800 1.800 0 0 0 0-3.600zm8 0a1.800 1.800 0 1 0 0 3.600 1.800 1.800 0 0 0 0-3.600zm-4 4a1.800 1.800 0 1 0 0 3.600 1.800 1.800 0 0 0 0-3.600zm-4 4a1.800 1.800 0 1 0 0 3.600 1.800 1.800 0 0 0 0-3.600zm8 0a1.800 1.800 0 1 0 0 3.600 1.800 1.800 0 0 0 0-3.600z" fill-rule="evenodd"/>',
} as const;

export type Sign = keyof typeof signs;

const SVG = 'http://www.w3.org/2000/svg';

function picture(size: number, inside: string, className: string): SVGSVGElement {
  const made = document.createElementNS(SVG, 'svg');
  made.setAttribute('viewBox', `0 0 ${size} ${size}`);
  made.setAttribute('aria-hidden', 'true');
  if (className) made.setAttribute('class', className);
  // Only ever the fixed drawings above: nothing from outside is put in here.
  made.innerHTML = inside;
  return made;
}

/**
 * An arc at the top of a circle of 200 across. Turned about the middle of the
 * screen, it shows which way a shot came from.
 */
export function hitArc(className: string): SVGSVGElement {
  const arc = 'd="M69.9 17.3A88 88 0 0 1 130.1 17.3" fill="none" stroke-linecap="round"';
  return picture(
    200,
    `<path ${arc} stroke="${INK}" stroke-width="15"/><path ${arc} stroke="${RED}" stroke-width="8.5"/>`,
    className,
  );
}

/** The picture of a weapon, as an element. */
export function weaponIcon(key: WeaponKey, className = ''): SVGSVGElement {
  return picture(48, weaponIcons[key], className);
}

/** One of the signs, as an element that takes the colour of the text around it. */
export function sign(name: Sign, className = 'sign'): SVGSVGElement {
  const made = picture(24, signs[name], className);
  made.setAttribute('fill', 'currentColor');
  return made;
}
