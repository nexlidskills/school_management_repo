/**
 * A school's own colour, turned into colours that stay readable. Whatever the
 * school picks, text and buttons keep enough contrast (WCAG AA, 4.5:1) on
 * white in the light theme and on the dark background in the dark theme.
 * Pure functions, usable on the server and in the browser.
 */

export const DEFAULT_BRAND = "#0b5d63";
export const BRAND_PRESETS: { name: string; hex: string }[] = [
  { name: "Termly teal", hex: "#0b5d63" }, { name: "Royal blue", hex: "#1d4ed8" }, { name: "Navy", hex: "#1e3a5f" },
  { name: "Green", hex: "#15803d" }, { name: "Maroon", hex: "#7f1d1d" }, { name: "Red", hex: "#b91c1c" },
  { name: "Purple", hex: "#6b21a8" }, { name: "Orange", hex: "#c2410c" }, { name: "Gold", hex: "#a16207" },
  { name: "Wine", hex: "#831843" }, { name: "Sky blue", hex: "#0369a1" }, { name: "Black", hex: "#1f2937" },
];

export function isHex(s: unknown): s is string {
  return typeof s === "string" && /^#[0-9a-f]{6}$/.test(s);
}

type RGB = [number, number, number];
const toRgb = (hex: string): RGB => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as RGB;
const toHex = (c: RGB) => "#" + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");

function luminance([r, g, b]: RGB): number {
  const f = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(toRgb(a)), luminance(toRgb(b))];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const mix = (c: RGB, to: RGB, t: number): RGB => c.map((v, i) => v + (to[i] - v) * t) as RGB;

/** Moves the colour towards black (or white) only as far as needed to reach the contrast. */
function adjust(hex: string, against: string, min: number, towards: "dark" | "light"): string {
  const c = toRgb(hex);
  const target: RGB = towards === "dark" ? [0, 0, 0] : [255, 255, 255];
  for (let t = 0; t <= 1.0001; t += 0.02) {
    const out = toHex(mix(c, target, t));
    if (contrast(out, against) >= min) return out;
  }
  return toHex(target);
}

const LIGHT_BG = "#ffffff";
const DARK_BG = "#0d1416";

export type Palette = {
  /** Light theme: buttons, links, headings, and the colour on PDFs. */
  accent: string;
  /** Light theme: the side menu behind white text. */
  side: string;
  darkAccent: string;
  darkSide: string;
  /** Text on an accent-coloured button. */
  accentInk: string;
  darkAccentInk: string;
};

export function brandPalette(hex: string | null | undefined): Palette {
  const base = isHex(hex) ? hex : DEFAULT_BRAND;
  const accent = adjust(base, LIGHT_BG, 4.5, "dark");
  const side = adjust(base, "#ffffff", 7, "dark");
  // Light enough to read on the dark background, and to carry dark text on buttons.
  const darkAccent = adjust(adjust(base, DARK_BG, 4.5, "light"), "#062022", 4.5, "light");
  const darkSide = adjust(mix(toRgb(base), toRgb(DARK_BG), 0.55).map(Math.round).reduce((s, v) => s + v.toString(16).padStart(2, "0"), "#"), "#ffffff", 10, "dark");
  return { accent, side, darkAccent, darkSide, accentInk: "#ffffff", darkAccentInk: "#062022" };
}

/** CSS that replaces Termly's teal with the school's colour, in both themes. Empty for the default. */
export function brandCss(hex: string | null | undefined): string {
  if (!isHex(hex) || hex === DEFAULT_BRAND) return "";
  const p = brandPalette(hex);
  return `:root{--teal:${p.accent};--side:${p.side};--teal-ink:${p.accentInk};--brand-print:${p.accent}}` +
    `@media (prefers-color-scheme: dark){:root{--teal:${p.darkAccent};--side:${p.darkSide};--teal-ink:${p.darkAccentInk}}}`;
}
