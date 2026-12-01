// A student's personal design direction. There are no fixed themes: Claude
// looks at the student's work and writes a DesignSpec for them (fonts, colours
// drawn from their work, layouts, framing, a motif and a note explaining why).
// The renderer turns it into a site. normalizeDesign() keeps any spec, from
// Claude or from the student's own tweaks, readable and well-formed.
//
// Kept free of other project imports so build tools can import it directly.
import { z } from 'zod';

/* ---------------- Fonts ---------------- */

export type FontRole = 'display' | 'body' | 'label';

export interface Font {
  id: string;
  family: string;
  /** What it can be used for. */
  roles: FontRole[];
  /** For Claude: what it looks and feels like. */
  feel: string;
  /** Average character width in ems (mixed case, regular weight), used to keep long names on screen. */
  width: number;
  /** [lightest, heaviest] available weight. */
  weights: [number, number];
  /** Upright and italic files, relative to node_modules (copied to /fonts/ by tools/copy-fonts.mjs). */
  files: { normal: string; italic?: string };
  fallback: string;
}

const serif = "Georgia, 'Times New Roman', serif";
const sans = "system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const mono = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";
const v = (pkg: string, base: string, italic = false) => ({
  normal: `@fontsource-variable/${pkg}/files/${base}-latin-wght-normal.woff2`,
  ...(italic ? { italic: `@fontsource-variable/${pkg}/files/${base}-latin-wght-italic.woff2` } : {}),
});
const s = (pkg: string, base: string, weight: number, italic = false) => ({
  normal: `@fontsource/${pkg}/files/${base}-latin-${weight}-normal.woff2`,
  ...(italic ? { italic: `@fontsource/${pkg}/files/${base}-latin-${weight}-italic.woff2` } : {}),
});

export const FONTS: Font[] = [
  { id: 'fraunces', width: 0.55, family: 'Fraunces', roles: ['display', 'body'], feel: 'soft, characterful old-style serif; warm, literary, a little playful', weights: [100, 900], files: v('fraunces', 'fraunces', true), fallback: serif },
  { id: 'instrument-serif', width: 0.42, family: 'Instrument Serif', roles: ['display'], feel: 'tall, elegant condensed serif; refined, fashion and editorial', weights: [400, 400], files: s('instrument-serif', 'instrument-serif', 400, true), fallback: serif },
  { id: 'playfair', width: 0.52, family: 'Playfair Display', roles: ['display'], feel: 'high-contrast Didone serif; dramatic, classic, luxurious', weights: [400, 900], files: v('playfair-display', 'playfair-display', true), fallback: serif },
  { id: 'newsreader', width: 0.5, family: 'Newsreader', roles: ['display', 'body'], feel: 'crisp newspaper serif; thoughtful, journalistic, calm', weights: [200, 800], files: v('newsreader', 'newsreader', true), fallback: serif },
  { id: 'young-serif', width: 0.6, family: 'Young Serif', roles: ['display'], feel: 'chunky, friendly serif; vintage, approachable, crafty', weights: [400, 400], files: s('young-serif', 'young-serif', 400), fallback: serif },
  { id: 'eb-garamond', width: 0.47, family: 'EB Garamond', roles: ['display', 'body'], feel: 'classical Garamond; scholarly, timeless, quiet', weights: [400, 800], files: v('eb-garamond', 'eb-garamond', true), fallback: serif },
  { id: 'source-serif', width: 0.52, family: 'Source Serif 4', roles: ['body'], feel: 'sturdy, very readable text serif', weights: [200, 900], files: v('source-serif-4', 'source-serif-4', true), fallback: serif },
  { id: 'bricolage', width: 0.56, family: 'Bricolage Grotesque', roles: ['display'], feel: 'quirky grotesque with ink traps; bold, contemporary, expressive', weights: [200, 800], files: v('bricolage-grotesque', 'bricolage-grotesque'), fallback: sans },
  { id: 'space-grotesk', width: 0.58, family: 'Space Grotesk', roles: ['display', 'body'], feel: 'geometric grotesque with odd details; technical, digital, inventive', weights: [300, 700], files: v('space-grotesk', 'space-grotesk'), fallback: sans },
  { id: 'inter-tight', width: 0.52, family: 'Inter Tight', roles: ['display', 'body', 'label'], feel: 'neutral, tightly spaced sans; Swiss, precise, modern', weights: [100, 900], files: v('inter-tight', 'inter-tight', true), fallback: sans },
  { id: 'archivo', width: 0.56, family: 'Archivo', roles: ['display', 'body', 'label'], feel: 'robust grotesque; industrial, confident, straightforward', weights: [100, 900], files: v('archivo', 'archivo', true), fallback: sans },
  { id: 'familjen', width: 0.53, family: 'Familjen Grotesk', roles: ['display', 'body'], feel: 'grotesque with calligraphic hints; human, Scandinavian, warm', weights: [400, 700], files: v('familjen-grotesk', 'familjen-grotesk', true), fallback: sans },
  { id: 'syne', width: 0.64, family: 'Syne', roles: ['display'], feel: 'wide, artsy display face that gets wilder when heavy; gallery, art-school', weights: [400, 800], files: v('syne', 'syne'), fallback: sans },
  { id: 'unbounded', width: 0.8, family: 'Unbounded', roles: ['display'], feel: 'wide, rounded geometric; futuristic, bold, youthful', weights: [200, 900], files: v('unbounded', 'unbounded'), fallback: sans },
  { id: 'big-shoulders', width: 0.38, family: 'Big Shoulders Display', roles: ['display'], feel: 'narrow, tall, Chicago-industrial; signage, architecture, sport', weights: [100, 900], files: v('big-shoulders-display', 'big-shoulders-display'), fallback: sans },
  { id: 'anton', width: 0.44, family: 'Anton', roles: ['display'], feel: 'heavy condensed poster sans; loud, punchy, headline', weights: [400, 400], files: s('anton', 'anton', 400), fallback: sans },
  { id: 'dela-gothic', width: 0.82, family: 'Dela Gothic One', roles: ['display'], feel: 'ultra-heavy rounded gothic; graphic, street, sticker-like', weights: [400, 400], files: s('dela-gothic-one', 'dela-gothic-one', 400), fallback: sans },
  { id: 'outfit', width: 0.54, family: 'Outfit', roles: ['display', 'body'], feel: 'clean geometric sans; friendly, product-design, approachable', weights: [100, 900], files: v('outfit', 'outfit'), fallback: sans },
  { id: 'manrope', width: 0.57, family: 'Manrope', roles: ['body', 'label'], feel: 'modern semi-rounded sans; clear, calm', weights: [200, 800], files: v('manrope', 'manrope'), fallback: sans },
  { id: 'work-sans', width: 0.58, family: 'Work Sans', roles: ['body', 'label'], feel: 'open grotesque; practical, honest', weights: [100, 900], files: v('work-sans', 'work-sans', true), fallback: sans },
  { id: 'ibm-plex-sans', width: 0.55, family: 'IBM Plex Sans', roles: ['body', 'label'], feel: 'engineered sans; systematic, technical', weights: [100, 700], files: v('ibm-plex-sans', 'ibm-plex-sans', true), fallback: sans },
  { id: 'ibm-plex-mono', width: 0.6, family: 'IBM Plex Mono', roles: ['label', 'display'], feel: 'engineered monospace; drafting labels, specs', weights: [400, 400], files: s('ibm-plex-mono', 'ibm-plex-mono', 400, true), fallback: mono },
  { id: 'space-mono', width: 0.62, family: 'Space Mono', roles: ['label', 'display'], feel: 'retro-futurist monospace; zine, terminal, quirky', weights: [400, 700], files: { normal: '@fontsource/space-mono/files/space-mono-latin-400-normal.woff2', italic: '@fontsource/space-mono/files/space-mono-latin-400-italic.woff2' }, fallback: mono },
  { id: 'jetbrains-mono', width: 0.6, family: 'JetBrains Mono', roles: ['label'], feel: 'clean coding monospace; precise, technical', weights: [100, 800], files: v('jetbrains-mono', 'jetbrains-mono', true), fallback: mono },
];

export const FONT_IDS = FONTS.map((f) => f.id) as [string, ...string[]];
const fontById = new Map(FONTS.map((f) => [f.id, f]));
export const getFont = (id: string) => fontById.get(id);
export const fontsFor = (role: FontRole) => FONTS.filter((f) => f.roles.includes(role));

/* ---------------- The spec ---------------- */

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const LAYOUT = {
  /** Top of the home page. */
  hero: ['name', 'statement', 'feature', 'split', 'minimal'],
  /** How the projects are listed on the home page. */
  work: ['grid', 'masonry', 'index', 'stack', 'rows'],
  /** How a project page is arranged. */
  project: ['classic', 'sidebar', 'magazine'],
  nav: ['bar', 'side', 'centered'],
  density: ['compact', 'balanced', 'airy'],
  corners: ['sharp', 'soft', 'round'],
  frame: ['none', 'border', 'mat', 'shadow'],
  motif: ['none', 'rules', 'grid', 'numbers', 'dots', 'marks'],
} as const;

export const TYPE = {
  weight: ['light', 'regular', 'medium', 'bold', 'black'],
  case: ['as-typed', 'upper', 'lower'],
  tracking: ['tight', 'normal', 'wide'],
  scale: ['modest', 'large', 'huge'],
} as const;

export const designSchema = z.object({
  fonts: z.object({ display: z.string().max(40), body: z.string().max(40), label: z.string().max(40) }),
  type: z.object({
    weight: z.enum(TYPE.weight),
    italic: z.boolean(),
    case: z.enum(TYPE.case),
    tracking: z.enum(TYPE.tracking),
    scale: z.enum(TYPE.scale),
  }),
  colors: z.object({
    background: hex,
    surface: hex,
    text: hex,
    accent: hex,
  }),
  layout: z.object({
    hero: z.enum(LAYOUT.hero),
    work: z.enum(LAYOUT.work),
    project: z.enum(LAYOUT.project),
    nav: z.enum(LAYOUT.nav),
    density: z.enum(LAYOUT.density),
    corners: z.enum(LAYOUT.corners),
    frame: z.enum(LAYOUT.frame),
    motif: z.enum(LAYOUT.motif),
  }),
  /** Two or three sentences to the student about why their site looks the way it does. */
  rationale: z.string().max(900),
  /** Drives small generated details (e.g. where marks sit) so they stay put between visits. */
  seed: z.number().int().min(0).max(1_000_000),
});
export type Design = z.infer<typeof designSchema>;

/* ---------------- Colour ---------------- */

type RGB = [number, number, number];

export function parseHex(h: string): RGB {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function toHex([r, g, b]: RGB): string {
  return `#${[r, g, b].map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('')}`;
}
function channel(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}
export function luminance(h: string): number {
  const [r, g, b] = parseHex(h);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
export function mix(a: string, b: string, t: number): string {
  const [p, q] = [parseHex(a), parseHex(b)];
  return toHex([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t]);
}
export const isDark = (h: string) => luminance(h) < 0.18;

/** Moves `fg` toward black or white (whichever contrasts with bg) until it reaches `min` contrast. */
export function ensureContrast(fg: string, bg: string, min: number): string {
  if (contrast(fg, bg) >= min) return fg;
  const target = isDark(bg) ? '#ffffff' : '#000000';
  for (let t = 0.05; t <= 1.0001; t += 0.05) {
    const c = mix(fg, target, t);
    if (contrast(c, bg) >= min) return c;
  }
  return target;
}

/* ---------------- Guarding a spec ---------------- */

const WEIGHT: Record<Design['type']['weight'], number> = { light: 300, regular: 400, medium: 500, bold: 700, black: 900 };

function pickFont(id: string, role: FontRole, fallback: string): string {
  const f = getFont(id);
  return f && f.roles.includes(role) ? f.id : fallback;
}

/** Makes any spec safe to render: known fonts, readable colours. Never throws. */
export function normalizeDesign(input: unknown): Design {
  const parsed = designSchema.safeParse(input);
  const d: Design = parsed.success ? structuredClone(parsed.data) : defaultDesign();
  d.fonts.display = pickFont(d.fonts.display, 'display', 'inter-tight');
  d.fonts.body = pickFont(d.fonts.body, 'body', 'inter-tight');
  d.fonts.label = pickFont(d.fonts.label, 'label', 'ibm-plex-mono');
  if (!getFont(d.fonts.display)?.files.italic) d.type.italic = false;

  const c = d.colors;
  c.text = ensureContrast(c.text, c.background, 7);
  // Cards and image mats sit slightly apart from the page, and body text must stay readable on them.
  if (contrast(c.surface, c.background) > 1.6) c.surface = mix(c.background, c.surface, 0.5);
  c.surface = contrast(c.text, c.surface) >= 4.5 ? c.surface : mix(c.surface, c.background, 0.7);
  return d;
}

/** CSS custom properties for a spec, including colours derived from it. */
export function designTokens(input: Design): Record<string, string> {
  const d = normalizeDesign(input);
  const display = getFont(d.fonts.display)!;
  const body = getFont(d.fonts.body)!;
  const label = getFont(d.fonts.label)!;
  const { background: bg, surface, text, accent } = d.colors;
  const weight = Math.min(display.weights[1], Math.max(display.weights[0], WEIGHT[d.type.weight]));
  const dark = isDark(bg);
  return {
    '--bg': bg,
    '--surface': surface,
    '--text': text,
    '--muted': ensureContrast(mix(text, bg, 0.38), bg, 4.6),
    '--line': mix(text, bg, dark ? 0.78 : 0.82),
    '--accent': ensureContrast(accent, bg, 1.6),
    // The accent when it is used for small text or links.
    '--accent-text': ensureContrast(accent, bg, 4.6),
    // Text placed on an accent-coloured block.
    '--on-accent': contrast('#ffffff', accent) >= contrast('#111111', accent) ? '#ffffff' : '#111111',
    '--f-display': `'${display.family}', ${display.fallback}`,
    '--f-body': `'${body.family}', ${body.fallback}`,
    '--f-label': `'${label.family}', ${label.fallback}`,
    '--display-weight': String(weight),
    '--display-style': d.type.italic ? 'italic' : 'normal',
    '--display-case': d.type.case === 'upper' ? 'uppercase' : d.type.case === 'lower' ? 'lowercase' : 'none',
    '--display-tracking': d.type.tracking === 'tight' ? '-0.035em' : d.type.tracking === 'wide' ? '0.06em' : '-0.01em',
    '--display-scale': d.type.scale === 'huge' ? '1.35' : d.type.scale === 'modest' ? '0.78' : '1',
    '--space': d.layout.density === 'airy' ? '1.35' : d.layout.density === 'compact' ? '0.72' : '1',
    '--radius': d.layout.corners === 'round' ? '18px' : d.layout.corners === 'soft' ? '6px' : '0px',
    'color-scheme': dark ? 'dark' : 'light',
  };
}

/** @font-face rules for these fonts (by id; unknown ids are skipped). */
export function fontFaces(ids: string[], base = '/fonts/'): string {
  return [...new Set(ids)]
    .map((id) => {
      const f = getFont(id);
      if (!f) return '';
      const w = f.weights[0] === f.weights[1] ? `${f.weights[0]}` : `${f.weights[0]} ${f.weights[1]}`;
      const face = (file: string, style: string) =>
        `@font-face{font-family:'${f.family}';font-style:${style};font-weight:${w};font-display:swap;src:url(${base}${file.split('/').pop()}) format('woff2')}`;
      return face(f.files.normal, 'normal') + (f.files.italic ? face(f.files.italic, 'italic') : '');
    })
    .join('');
}

/** @font-face rules for just the fonts a spec uses. */
export function fontFaceCss(input: Design, base = '/fonts/'): string {
  const d = normalizeDesign(input);
  return fontFaces([d.fonts.display, d.fonts.body, d.fonts.label], base);
}

/* ---------------- Starting points ---------------- */

export function defaultDesign(): Design {
  return {
    fonts: { display: 'inter-tight', body: 'inter-tight', label: 'ibm-plex-mono' },
    type: { weight: 'medium', italic: false, case: 'as-typed', tracking: 'tight', scale: 'large' },
    colors: { background: '#f6f5f1', surface: '#ecebe5', text: '#151515', accent: '#2f5bff' },
    layout: { hero: 'statement', work: 'grid', project: 'classic', nav: 'bar', density: 'balanced', corners: 'sharp', frame: 'none', motif: 'rules' },
    rationale: '',
    seed: 1,
  };
}

/** Font pairings that are known to work, for the generator and the tweak panel. */
export const PAIRINGS: { display: string; body: string; label: string }[] = [
  { display: 'fraunces', body: 'work-sans', label: 'ibm-plex-mono' },
  { display: 'instrument-serif', body: 'inter-tight', label: 'inter-tight' },
  { display: 'playfair', body: 'source-serif', label: 'manrope' },
  { display: 'newsreader', body: 'newsreader', label: 'jetbrains-mono' },
  { display: 'young-serif', body: 'familjen', label: 'space-mono' },
  { display: 'eb-garamond', body: 'eb-garamond', label: 'ibm-plex-mono' },
  { display: 'bricolage', body: 'manrope', label: 'jetbrains-mono' },
  { display: 'space-grotesk', body: 'space-grotesk', label: 'space-mono' },
  { display: 'inter-tight', body: 'inter-tight', label: 'ibm-plex-mono' },
  { display: 'archivo', body: 'archivo', label: 'jetbrains-mono' },
  { display: 'familjen', body: 'source-serif', label: 'work-sans' },
  { display: 'syne', body: 'work-sans', label: 'space-mono' },
  { display: 'unbounded', body: 'outfit', label: 'jetbrains-mono' },
  { display: 'big-shoulders', body: 'ibm-plex-sans', label: 'ibm-plex-mono' },
  { display: 'anton', body: 'archivo', label: 'ibm-plex-mono' },
  { display: 'dela-gothic', body: 'manrope', label: 'space-mono' },
  { display: 'outfit', body: 'outfit', label: 'manrope' },
  { display: 'space-mono', body: 'ibm-plex-sans', label: 'space-mono' },
];

/** A small seeded random number generator, so a seed always gives the same design. */
export function rng(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T>(r: () => number, list: readonly T[]): T => list[Math.floor(r() * list.length)];

/**
 * A design made without Claude: seeded, using colours sampled from the
 * student's images when there are any. Used when no API key is set, and as a
 * free "shuffle" in the editor.
 */
export function generateDesign(seed: number, hints: { colors?: string[]; hasFeatureImage?: boolean; projectCount?: number } = {}): Design {
  const r = rng(seed);
  const pair = pick(r, PAIRINGS);
  const dark = r() < 0.32;
  const sampled = (hints.colors ?? []).filter((c) => /^#[0-9a-f]{6}$/i.test(c));
  // The most colourful sampled colour makes the best accent.
  const vivid = sampled.sort((a, b) => chroma(b) - chroma(a))[0];
  const accent = vivid ?? pick(r, ['#ff4f1a', '#2f5bff', '#00a37a', '#d6336c', '#7048e8', '#f2b705', '#0b7285', '#c2410c']);
  const tint = (base: string, amount: number) => mix(base, accent, amount);
  const background = dark ? tint(pick(r, ['#101010', '#14161a', '#17130f', '#0f1412']), 0.04) : tint(pick(r, ['#ffffff', '#f7f5f0', '#f3f1ec', '#f5f6f7', '#faf7f2']), 0.03);
  const text = dark ? '#f2f0ea' : '#141414';
  const surface = dark ? mix(background, '#ffffff', 0.06) : mix(background, '#000000', 0.04);
  const heroes = hints.hasFeatureImage ? LAYOUT.hero : LAYOUT.hero.filter((h) => h !== 'feature' && h !== 'split');
  const works = (hints.projectCount ?? 6) < 4 ? (['stack', 'rows', 'grid'] as const) : LAYOUT.work;
  const display = getFont(pair.display)!;
  return normalizeDesign({
    fonts: pair,
    type: {
      weight: display.weights[0] === display.weights[1] ? 'regular' : pick(r, ['regular', 'medium', 'bold', 'black'] as const),
      italic: !!display.files.italic && r() < 0.25,
      case: pick(r, ['as-typed', 'as-typed', 'upper', 'lower'] as const),
      tracking: pick(r, ['tight', 'normal', 'tight'] as const),
      scale: pick(r, TYPE.scale),
    },
    colors: { background, surface, text, accent },
    layout: {
      hero: pick(r, heroes),
      work: pick(r, works),
      project: pick(r, LAYOUT.project),
      nav: pick(r, LAYOUT.nav),
      density: pick(r, LAYOUT.density),
      corners: pick(r, LAYOUT.corners),
      frame: pick(r, LAYOUT.frame),
      motif: pick(r, LAYOUT.motif),
    },
    rationale: '',
    seed,
  });
}

const FEEL_WORDS: Record<string, string> = {
  hero: '', name: 'your name set large', statement: 'your intro as the headline', feature: 'a big featured image', split: 'your name beside an image', minimal: 'a quiet header that gets straight to the work',
};

/** A plain description of a design, used as the note for designs made without Claude. */
export function describeDesign(d: Design): string {
  const display = getFont(d.fonts.display);
  const body = getFont(d.fonts.body);
  const ground = isDark(d.colors.background) ? 'a dark ground' : 'a light ground';
  const work = { grid: 'an even grid', masonry: 'columns that keep each image its natural shape', index: 'a numbered index', stack: 'one big project at a time', rows: 'rows that pair each image with its story' }[d.layout.work];
  const pair = display && body && display.id !== body.id ? `${display.family} for headlines and ${body.family} for reading` : `${display?.family ?? 'One typeface'} throughout`;
  return `A quick shuffle: ${pair}, on ${ground} with your accent colour, opening with ${FEEL_WORDS[d.layout.hero]}, and your projects in ${work}.`;
}

function chroma(h: string): number {
  const [r, g, b] = parseHex(h);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const light = (max + min) / 2 / 255;
  // Prefer saturated mid-tones over near-black or near-white colours.
  return (max - min) * (1 - Math.abs(light - 0.5) * 1.4);
}
