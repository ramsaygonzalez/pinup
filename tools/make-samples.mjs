// Makes Wallspace's sample sites: four made-up students with original artwork
// drawn here in code. Writes
//   public/samples/media/<assetId>/<width>.webp   (480, 960 and 1600 wide, capped at the source width)
//   src/content/samples/<id>.json                 ({ id, title, blurb, content, assets })
// and checks every site against siteContentSchema before writing it.
//
//   node tools/make-samples.mjs                 # everything
//   node tools/make-samples.mjs --preview DIR   # also write a PNG of every image to DIR, for looking at
//   node tools/make-samples.mjs --only ID       # one student
//
// Everything is deterministic: the same script always gives the same files.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { siteContentSchema } from '../src/content/schema.ts';
import { normalizeDesign, rng } from '../src/content/design.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const MEDIA_DIR = path.join(ROOT, 'public/samples/media');
const JSON_DIR = path.join(ROOT, 'src/content/samples');
const WIDTHS = [480, 960, 1600];

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const PREVIEW = opt('--preview');
const ONLY = opt('--only');

/* =====================================================================
   Small helpers
   ===================================================================== */

const f1 = (n) => (Math.round(n * 10) / 10).toString();
const pts = (list) => list.map(([x, y]) => `${f1(x)},${f1(y)}`).join(' ');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const SANS = "Inter, 'DejaVu Sans', Arial, sans-serif";
const MONO = "'JetBrains Mono', 'DejaVu Sans Mono', monospace";

function svgDoc(w, h, body, defs = '') {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs>${defs}</defs>${body}</svg>`;
}
const text = (x, y, s, { size = 14, fill = '#1d1d1b', weight = 400, family = SANS, anchor = 'start', spacing = 0, opacity = 1, rotate = 0 } = {}) =>
  `<text x="${f1(x)}" y="${f1(y)}" font-family="${family}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}" letter-spacing="${spacing}"${opacity < 1 ? ` opacity="${opacity}"` : ''}${rotate ? ` transform="rotate(${rotate} ${f1(x)} ${f1(y)})"` : ''}>${esc(s)}</text>`;
const rect = (x, y, w, h, attrs = '') => `<rect x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(h)}" ${attrs}/>`;
const line = (x1, y1, x2, y2, attrs = '') => `<line x1="${f1(x1)}" y1="${f1(y1)}" x2="${f1(x2)}" y2="${f1(y2)}" ${attrs}/>`;
const circle = (cx, cy, r, attrs = '') => `<circle cx="${f1(cx)}" cy="${f1(cy)}" r="${f1(r)}" ${attrs}/>`;
const poly = (list, attrs = '') => `<polygon points="${pts(list)}" ${attrs}/>`;
const polyline = (list, attrs = '') => `<polyline points="${pts(list)}" fill="none" ${attrs}/>`;

/** A soft shadow filter. */
const blurFilter = (id, sd) => `<filter id="${id}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${sd}"/></filter>`;
/** Film grain, for things that should feel photographed. */
const grainFilter = (id, amount = 0.06) =>
  `<filter id="${id}" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" stitchTiles="stitch" seed="3"/><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncA type="linear" slope="${amount}"/></feComponentTransfer></filter>`;
const grain = (w, h, id = 'grain') => `<rect width="${w}" height="${h}" filter="url(#${id})" style="mix-blend-mode:multiply"/>`;
const vignette = (id, strength = 0.28) =>
  `<radialGradient id="${id}" cx="50%" cy="45%" r="75%"><stop offset="0.55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="${strength}"/></radialGradient>`;

function hexToRgb(h) { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function rgbToHex(c) { return `#${c.map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('')}`; }
const shade = (hex, k) => rgbToHex(hexToRgb(hex).map((c) => c * k));
const tint = (hex, t, to = '#ffffff') => { const a = hexToRgb(hex), b = hexToRgb(to); return rgbToHex(a.map((c, i) => c + (b[i] - c) * t)); };

function hull(points) {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  const upper = [];
  for (const q of p.reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/* =====================================================================
   A tiny 3D engine: boxes and extruded shapes, drawn back to front.
   Used for axonometric drawings (orthographic, line art) and for model
   photographs and product renders (perspective, shaded).
   ===================================================================== */

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale3 = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const crossV = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

function camera({ W, H, pos, target, f = 1000, ortho = false, scale = 1, shift = [0, 0] }) {
  const forward = norm(sub(target, pos));
  const right = norm(crossV(forward, [0, 0, 1]));
  const up = crossV(right, forward);
  const cx = W / 2 + shift[0], cy = H / 2 + shift[1];
  return {
    pos, forward, ortho,
    project(p) {
      const d = sub(p, pos);
      const x = dot(d, right), y = dot(d, up), z = dot(d, forward);
      return ortho ? [cx + x * scale, cy - y * scale, z] : [cx + (f * x) / z, cy - (f * y) / z, z];
    },
    depth(p) { return ortho ? dot(sub(p, pos), forward) : Math.hypot(...sub(p, pos)); },
    /** Size on screen of something `r` across at point p. */
    size(p, r) { return ortho ? r * scale : (f * r) / dot(sub(p, pos), forward); },
    sees(center, normal) { return ortho ? dot(normal, forward) < 0 : dot(normal, sub(pos, center)) > 0; },
  };
}

/** Faces of a solid made by extruding a footprint polygon (counter-clockwise, seen from above) from z0 to z1. */
function prism(footprint, z0, z1, style) {
  const faces = [{ pts: footprint.map(([x, y]) => [x, y, z1]), n: [0, 0, 1], style, part: 'top' }];
  for (let i = 0; i < footprint.length; i++) {
    const [ax, ay] = footprint[i];
    const [bx, by] = footprint[(i + 1) % footprint.length];
    const n = norm([by - ay, -(bx - ax), 0]);
    faces.push({ pts: [[ax, ay, z0], [bx, by, z0], [bx, by, z1], [ax, ay, z1]], n, style, part: 'side' });
  }
  return { faces, base: footprint.map(([x, y]) => [x, y, z0]), z0, z1, style };
}
const box = (x0, y0, z0, x1, y1, z1, style) => prism([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], z0, z1, style);

/** Lambert shading of a base colour for a face normal. */
function lit(color, n, light, ambient = 0.55) {
  const k = ambient + (1 - ambient) * Math.max(0, dot(n, light));
  return shade(color, k);
}

/**
 * Draws solids back to front. style: { fill, stroke, width, shade (bool), top (override colour for top faces) }.
 * Optional ground shadows (light = direction towards the light).
 */
function drawSolids(cam, solids, { light = norm([-0.5, -0.8, 1.2]), shadow = null, extra = [] } = {}) {
  let out = '';
  if (shadow) {
    for (const s of solids) {
      if (s.style.noShadow) continue;
      const g = s.z0;
      const ptsAll = [];
      for (const f of s.faces) for (const p of f.pts) {
        const t = (p[2] - g) / shadow.dir[2];
        const q = [p[0] - shadow.dir[0] * t, p[1] - shadow.dir[1] * t, g];
        ptsAll.push(cam.project(q));
      }
      out += poly(hull(ptsAll.map(([x, y]) => [x, y])), `fill="${shadow.color ?? '#000'}" opacity="${shadow.opacity ?? 0.3}" filter="url(#${shadow.filter})"`);
    }
  }
  const items = [];
  for (const s of solids) {
    for (const f of s.faces) {
      const c = f.pts.reduce((a, p) => add(a, p), [0, 0, 0]).map((v) => v / f.pts.length);
      if (!cam.sees(c, f.n)) continue;
      items.push({ depth: cam.depth(c) + (s.style.bias ?? 0), f, s });
    }
  }
  for (const e of extra) items.push(e);
  items.sort((a, b) => b.depth - a.depth);
  for (const it of items) {
    if (it.svg) { out += it.svg; continue; }
    const { f, s } = it;
    const st = s.style;
    const base = f.part === 'top' && st.top ? st.top : st.fill;
    const fill = st.shade ? lit(base, f.n, light, st.ambient) : base;
    const p2 = f.pts.map((p) => cam.project(p)).map(([x, y]) => [x, y]);
    out += poly(p2, `fill="${fill}"${st.stroke ? ` stroke="${st.stroke}" stroke-width="${st.width ?? 1.4}" stroke-linejoin="round"` : ` stroke="${fill}" stroke-width="0.6"`}`);
  }
  return out;
}

/* =====================================================================
   "Grotto": a modular display alphabet, drawn from squares and quarter
   circles. Felix's typeface in the samples, and the lettering on posters,
   so no artwork depends on fonts installed on this machine.
   Cells: # full, . empty, 1-4 quarter discs rounded at TL TR BR BL,
   a-d squares with a concave bite at TL TR BR BL.
   ===================================================================== */

const GLYPHS = {
  A: ['1##2', '#..#', '####', '#..#', '#..#'],
  B: ['###2', '#..#', '###b', '#..#', '###3'],
  C: ['1###', '#...', '#...', '#...', '4###'],
  D: ['###2', '#..#', '#..#', '#..#', '###3'],
  E: ['####', '#...', '###.', '#...', '####'],
  F: ['####', '#...', '###.', '#...', '#...'],
  G: ['1###', '#...', '#.##', '#..#', '4##3'],
  H: ['#..#', '#..#', '####', '#..#', '#..#'],
  I: ['#', '#', '#', '#', '#'],
  J: ['...#', '...#', '...#', '#..#', '4##3'],
  K: ['#..#', '#.#.', '##..', '#.#.', '#..#'],
  L: ['#...', '#...', '#...', '#...', '####'],
  M: ['1#2#2', '#.#.#', '#.#.#', '#.#.#', '#.#.#'],
  N: ['1##2', '#..#', '#..#', '#..#', '#..#'],
  O: ['1##2', '#..#', '#..#', '#..#', '4##3'],
  P: ['###2', '#..#', '###3', '#...', '#...'],
  Q: ['1##2', '#..#', '#..#', '#.##', '4###'],
  R: ['###2', '#..#', '###3', '#.#.', '#..#'],
  S: ['1###', '#...', '4##2', '...#', '###3'],
  T: ['###', '.#.', '.#.', '.#.', '.#.'],
  U: ['#..#', '#..#', '#..#', '#..#', '4##3'],
  V: ['#...#', '#...#', '.#.#.', '.#.#.', '..#..'],
  W: ['#.#.#', '#.#.#', '#.#.#', '#.#.#', '4#3#3'],
  X: ['#...#', '.#.#.', '..#..', '.#.#.', '#...#'],
  Y: ['#.#', '#.#', '4#3', '.#.', '.#.'],
  Z: ['####', '...#', '.##.', '#...', '####'],
  0: ['1##2', '#..#', '#..#', '#..#', '4##3'],
  1: ['1#', '.#', '.#', '.#', '.#'],
  2: ['1##2', '...#', '1##3', '#...', '####'],
  3: ['###2', '...#', '.##b', '...#', '###3'],
  4: ['#..#', '#..#', '####', '...#', '...#'],
  5: ['####', '#...', '###2', '...#', '###3'],
  6: ['1###', '#...', '###2', '#..#', '4##3'],
  7: ['####', '...#', '..#.', '.#..', '.#..'],
  8: ['1##2', '#..#', 'a##b', '#..#', '4##3'],
  9: ['1##2', '#..#', '4###', '...#', '###3'],
  '-': ['..', '..', '##', '..', '..'],
  '.': ['.', '.', '.', '.', '#'],
  '·': ['.', '.', '#', '.', '.'],
  '/': ['...#', '..#.', '.#..', '#...', '#...'],
  '&': ['1#2.', '#.#.', '1#3#', '#..#', '4###'],
};

function cellPath(ch, x, y, s) {
  const r = s;
  switch (ch) {
    case '#': return `M${f1(x)} ${f1(y)}h${f1(s)}v${f1(s)}h${f1(-s)}z`;
    case '1': return `M${f1(x)} ${f1(y + s)}A${f1(r)} ${f1(r)} 0 0 1 ${f1(x + s)} ${f1(y)}V${f1(y + s)}z`;
    case '2': return `M${f1(x)} ${f1(y)}A${f1(r)} ${f1(r)} 0 0 1 ${f1(x + s)} ${f1(y + s)}H${f1(x)}z`;
    case '3': return `M${f1(x + s)} ${f1(y)}A${f1(r)} ${f1(r)} 0 0 1 ${f1(x)} ${f1(y + s)}V${f1(y)}z`;
    case '4': return `M${f1(x + s)} ${f1(y + s)}A${f1(r)} ${f1(r)} 0 0 1 ${f1(x)} ${f1(y)}H${f1(x + s)}z`;
    case 'a': return `M${f1(x + s)} ${f1(y)}V${f1(y + s)}H${f1(x)}A${f1(r)} ${f1(r)} 0 0 0 ${f1(x + s)} ${f1(y)}z`;
    case 'b': return `M${f1(x)} ${f1(y)}A${f1(r)} ${f1(r)} 0 0 0 ${f1(x + s)} ${f1(y + s)}H${f1(x)}z`;
    case 'c': return `M${f1(x)} ${f1(y)}H${f1(x + s)}A${f1(r)} ${f1(r)} 0 0 0 ${f1(x)} ${f1(y + s)}z`;
    case 'd': return `M${f1(x)} ${f1(y)}H${f1(x + s)}V${f1(y + s)}A${f1(r)} ${f1(r)} 0 0 0 ${f1(x)} ${f1(y)}z`;
    default: return '';
  }
}

/** Width in cells of a word set in Grotto (1 cell between letters, 2 for a space). */
function grottoWidth(word, gap = 1) {
  let w = 0;
  for (const ch of word.toUpperCase()) w += (ch === ' ' ? 2 : (GLYPHS[ch]?.[0].length ?? 2)) + gap;
  return w - gap;
}
/** A word in Grotto as one SVG path. `s` is the cell size; the letters are 5 cells tall. */
function grotto(word, x, y, s, fill, { gap = 1, attrs = '' } = {}) {
  let d = '';
  let cx = x;
  for (const ch of word.toUpperCase()) {
    if (ch === ' ') { cx += (2 + gap) * s; continue; }
    const g = GLYPHS[ch];
    if (!g) { cx += (2 + gap) * s; continue; }
    g.forEach((row, r) => [...row].forEach((c, k) => { d += cellPath(c, cx + k * s, y + r * s, s * 1.002); }));
    cx += (g[0].length + gap) * s;
  }
  return `<path d="${d}" fill="${fill}" ${attrs}/>`;
}

/* =====================================================================
   Assets: every image gets a stable id, an SVG and a kind.
   ===================================================================== */

function assetId(sample, key) {
  const h = crypto.createHash('sha256').update(`${sample}/${key}`).digest();
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < 12; i++) s += alphabet[h[i] % alphabet.length];
  return `sm_${s}`;
}

function makeImages(sample) {
  const list = [];
  const byKey = new Map();
  return {
    list,
    /** Adds an image and returns its asset id. */
    add(key, width, height, svg, kind = 'image') {
      if (byKey.has(key)) throw new Error(`Duplicate image ${sample}/${key}`);
      const id = assetId(sample, key);
      byKey.set(key, id);
      list.push({ key, id, width, height, svg, kind });
      return id;
    },
    id(key) {
      const id = byKey.get(key);
      if (!id) throw new Error(`No image ${sample}/${key}`);
      return id;
    },
  };
}

/* =====================================================================
   Drawing kit for architectural sheets: walls, hatches, grids, labels.
   ===================================================================== */

const INK = '#22252a';
const PAPER = '#fbfaf7';

/** Diagonal hatch pattern. */
const hatch = (id, color = INK, gap = 8, width = 1, angle = 45) =>
  `<pattern id="${id}" width="${gap}" height="${gap}" patternUnits="userSpaceOnUse" patternTransform="rotate(${angle})"><line x1="0" y1="0" x2="0" y2="${gap}" stroke="${color}" stroke-width="${width}"/></pattern>`;
const dotsPattern = (id, color, gap = 10, r = 1.2) =>
  `<pattern id="${id}" width="${gap}" height="${gap}" patternUnits="userSpaceOnUse"><circle cx="${gap / 2}" cy="${gap / 2}" r="${r}" fill="${color}"/></pattern>`;

/** Title block along the bottom of a drawing sheet. */
function titleBlock(W, H, left, right, { ink = INK, family = MONO } = {}) {
  return line(60, H - 70, W - 60, H - 70, `stroke="${ink}" stroke-width="1.2"`) +
    text(60, H - 40, left, { size: 17, fill: ink, family, spacing: 1.5, weight: 500 }) +
    text(W - 60, H - 40, right, { size: 15, fill: ink, family, spacing: 1.2, anchor: 'end', opacity: 0.75 });
}
function northArrow(x, y, r = 26, ink = INK) {
  return circle(x, y, r, `fill="none" stroke="${ink}" stroke-width="1.4"`) +
    poly([[x, y - r - 10], [x + 9, y + 6], [x, y], [x - 9, y + 6]], `fill="${ink}"`) +
    text(x, y + r + 24, 'N', { size: 15, fill: ink, family: MONO, anchor: 'middle', weight: 600 });
}
function scaleBar(x, y, unitPx, units = [0, 1, 2, 5, 10], label = 'm', ink = INK) {
  let out = '';
  for (let i = 0; i < units.length - 1; i++) {
    const a = x + units[i] * unitPx, b = x + units[i + 1] * unitPx;
    out += rect(a, y, b - a, 8, `fill="${i % 2 ? PAPER : ink}" stroke="${ink}" stroke-width="1.2"`);
  }
  for (const u of units) out += text(x + u * unitPx, y + 28, `${u}`, { size: 13, fill: ink, family: MONO, anchor: 'middle' });
  out += text(x + units[units.length - 1] * unitPx + 16, y + 9, label, { size: 13, fill: ink, family: MONO });
  return out;
}
/** A grid bubble: circle with a letter, at the end of a dashed grid line. */
const bubble = (x, y, label, ink = INK) =>
  circle(x, y, 15, `fill="${PAPER}" stroke="${ink}" stroke-width="1.3"`) + text(x, y + 5, label, { size: 14, fill: ink, family: MONO, anchor: 'middle', weight: 500 });
/** A door: leaf line and swing arc. hinge at (x,y), leaf length r, angles in degrees. */
function door(x, y, r, a0, a1, ink = INK) {
  const p0 = [x + r * Math.cos((a0 * Math.PI) / 180), y + r * Math.sin((a0 * Math.PI) / 180)];
  const p1 = [x + r * Math.cos((a1 * Math.PI) / 180), y + r * Math.sin((a1 * Math.PI) / 180)];
  const sweep = a1 > a0 ? 1 : 0;
  return `<path d="M${f1(x)} ${f1(y)}L${f1(p1[0])} ${f1(p1[1])}" stroke="${ink}" stroke-width="2"/>` +
    `<path d="M${f1(p0[0])} ${f1(p0[1])}A${f1(r)} ${f1(r)} 0 0 ${sweep} ${f1(p1[0])} ${f1(p1[1])}" fill="none" stroke="${ink}" stroke-width="0.9" stroke-dasharray="4 3"/>`;
}
/** A tree in plan: a soft circle with a few branch strokes. */
function planTree(x, y, r, color = '#8a9a7b', ink = INK) {
  let out = circle(x, y, r, `fill="${color}" fill-opacity="0.35" stroke="${ink}" stroke-width="0.9"`);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3;
    out += line(x, y, x + Math.cos(a) * r * 0.7, y + Math.sin(a) * r * 0.7, `stroke="${ink}" stroke-width="0.7" opacity="0.6"`);
  }
  return out + circle(x, y, 1.8, `fill="${ink}"`);
}
/** A person in elevation or section, about 1.75 units tall at scale k (px per metre). */
function person(x, ground, k, fill = INK, variant = 0) {
  const h = (1.62 + (variant % 3) * 0.08) * k;
  const head = 0.12 * k;
  const w = (0.42 + (variant % 2) * 0.06) * k;
  const top = ground - h;
  return `<g fill="${fill}">` +
    circle(x, top + head, head) +
    `<path d="M${f1(x - w / 2)} ${f1(top + head * 2.3)}h${f1(w)}l${f1(-0.04 * k)} ${f1(h * 0.42)}h${f1(-0.05 * k)}l${f1(-0.02 * k)} ${f1(h - head * 2.3 - h * 0.42)}h${f1(-0.1 * k)}l${f1(-0.03 * k)} ${f1(-(h - head * 2.3 - h * 0.42) * 0.9)}l${f1(-0.03 * k)} ${f1((h - head * 2.3 - h * 0.42) * 0.9)}h${f1(-0.1 * k)}l${f1(-0.02 * k)} ${f1(-(h - head * 2.3 - h * 0.42))}h${f1(-0.05 * k)}z"/>` +
    `</g>`;
}
/** A tree in elevation: trunk and a loose crown of circles. */
function elevTree(x, ground, k, color = '#8a9a7b', ink = INK, seed = 1) {
  const r = rng(seed);
  const h = (6 + r() * 3) * k;
  let out = line(x, ground, x, ground - h * 0.55, `stroke="${ink}" stroke-width="${f1(0.18 * k)}"`);
  for (let i = 0; i < 9; i++) {
    const cx = x + (r() - 0.5) * 3.2 * k, cy = ground - h * (0.55 + r() * 0.4), rr = (1 + r() * 1.1) * k;
    out += circle(cx, cy, rr, `fill="${color}" fill-opacity="0.28" stroke="${ink}" stroke-width="0.8"`);
  }
  return out;
}

/* =====================================================================
   Maya Torres: architecture
   ===================================================================== */

const M = { paper: '#fbfaf7', ink: '#22252a', clay: '#c4552d', sage: '#8a9a7b', water: '#9fb4bf', card: '#f1eee6', chip: '#b89c70', ply: '#d9c59d' };

/** Studio backdrop for model photographs. */
function backdrop(W, H, top = '#3b3a37', bottom = '#5d5a53') {
  return `<linearGradient id="bd" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/></linearGradient>` +
    `<radialGradient id="spot" cx="45%" cy="55%" r="60%"><stop offset="0" stop-color="#fff" stop-opacity="0.22"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>`;
}

function mayaModel() {
  const W = 1600, H = 1067;
  const cam = camera({ W, H, pos: [-92, 128, 84], target: [0, -4, 2], f: 1750, shift: [0, 30] });
  const light = norm([-0.45, 0.75, 1.1]);
  const sh = { dir: [-0.45, 0.75, 1.1], color: '#1d1a14', opacity: 0.28, filter: 'soft' };
  const base = [box(-62, -42, -3, 62, 42, 0, { fill: M.ply, shade: true, ambient: 0.62 })];
  // The river, cut in acrylic, and the levee as stacked chipboard contours.
  const ground = [box(-62, 16, 0, 62, 42, 0.4, { fill: M.water, shade: true, ambient: 0.8, noShadow: true })];
  const layers = [];
  for (let k = 0; k < 5; k++) {
    const y0 = -42 + k * 4.5, y1 = 16 - k * 2.4;
    layers.push(box(-62, y0, k * 1.1, 62, y1, (k + 1) * 1.1, { fill: shade(M.chip, 1 - k * 0.03), shade: true, ambient: 0.6, noShadow: true }));
  }
  const top = 5.5;
  const card = (x0, y0, z0, x1, y1, z1, extra = {}) => box(x0, y0, z0, x1, y1, z1, { fill: M.card, shade: true, ambient: 0.58, ...extra });
  const solids = [
    card(-40, -9, top, 6, 1, top + 7),
    card(6, -12, top, 30, 3, top + 15),
    card(-14, -16, top + 7, 2, -9, top + 9.5),
    // terraces stepping down to the water
    card(-6, 1, 3.3, 18, 6, 4.4), card(-6, 6, 2.2, 18, 9, 3.3), card(-6, 9, 1.1, 18, 11.5, 2.2),
    // glazing strips
    box(-39, -9.15, top + 2.2, 4, -9.05, top + 5, { fill: '#3d4248', bias: -2 }),
    box(8, -12.15, top + 4, 28, -12.05, top + 12.5, { fill: '#3d4248', bias: -2 }),
    box(-39, 0.95, top + 2.2, 4, 1.05, top + 5, { fill: '#3d4248', bias: -2 }),
    box(8, 2.95, top + 4, 28, 3.05, top + 12.5, { fill: '#3d4248', bias: -2 }),
    // a small boathouse
    card(34, 8, 0.4, 44, 15, 4),
  ];
  // Trees: little dyed-sponge balls on pins.
  const r = rng(11);
  const extra = [];
  for (let i = 0; i < 16; i++) {
    const x = -55 + r() * 110, y = -36 + r() * 40;
    if (x > -44 && x < 34 && y > -20) continue;
    const z = Math.min(5, Math.floor((y + 42) / 4.5) * 1.1 + 1.1);
    const c = [x, y, z + 2.6];
    const [sx, sy] = cam.project(c);
    const rad = cam.size(c, 2.3 + r() * 0.8);
    const tone = ['#7f8f62', '#90a070', '#6f8057'][i % 3];
    extra.push({ depth: cam.depth(c), svg: circle(sx + rad * 0.5, sy + rad * 0.6, rad, 'fill="#1d1a14" opacity="0.22" filter="url(#soft)"') + circle(sx, sy, rad, `fill="${tone}"`) + circle(sx - rad * 0.3, sy - rad * 0.35, rad * 0.45, 'fill="#fff" opacity="0.18"') });
  }
  const defs = backdrop(W, H) + blurFilter('soft', 6) + vignette('vig', 0.4);
  const body = rect(0, 0, W, H, 'fill="url(#bd)"') + rect(0, 0, W, H, 'fill="url(#spot)"') +
    drawSolids(cam, base, { light }) + drawSolids(cam, ground, { light }) + drawSolids(cam, layers, { light }) +
    drawSolids(cam, solids, { light, shadow: sh, extra }) + rect(0, 0, W, H, 'fill="url(#vig)"');
  return { w: W, h: H, svg: svgDoc(W, H, body, defs) };
}

function mayaPlan() {
  const W = 1600, H = 1100, s = 21, ox = 170, oy = 300;
  const X = (m) => ox + m * s, Y = (m) => oy + m * s;
  let b = rect(0, 0, W, H, `fill="${M.paper}"`);
  b += text(60, 90, 'LIBRARY ON THE LEVEE', { size: 30, family: SANS, weight: 700, fill: INK, spacing: 1 });
  b += text(60, 124, 'Ground floor plan', { size: 18, family: SANS, fill: INK, opacity: 0.7 });
  // Levee path and river edge.
  b += `<path d="M60 ${Y(24)} C 500 ${Y(26)}, 1000 ${Y(23)}, ${W - 60} ${Y(25)}" fill="none" stroke="${INK}" stroke-width="1" stroke-dasharray="10 6"/>`;
  b += `<path d="M60 ${Y(28)} C 500 ${Y(30)}, 1000 ${Y(27)}, ${W - 60} ${Y(29)} L ${W - 60} ${Y(33)} L 60 ${Y(33)} Z" fill="url(#water)"/>`;
  b += text(X(48), Y(31.4), 'RIVER', { size: 13, family: MONO, fill: INK, spacing: 4, opacity: 0.6 });
  b += text(X(2), Y(25.6), 'LEVEE PATH', { size: 12, family: MONO, fill: INK, spacing: 3, opacity: 0.7 });
  // Grid.
  const gx = [0, 7.5, 15, 22.5, 30, 37.5, 45, 52.5, 60], gy = [0, 9, 18];
  gx.forEach((g, i) => { b += line(X(g), Y(-3), X(g), Y(20.5), `stroke="${INK}" stroke-width="0.6" stroke-dasharray="12 4 2 4" opacity="0.55"`) + bubble(X(g), Y(-4.2), String(i + 1)); });
  gy.forEach((g, i) => { b += line(X(-3), Y(g), X(62.5), Y(g), `stroke="${INK}" stroke-width="0.6" stroke-dasharray="12 4 2 4" opacity="0.55"`) + bubble(X(-4.2), Y(g), 'ABC'[i]); });
  // Shelving in the stacks.
  for (let x = 8.6; x < 21.8; x += 1.6) b += rect(X(x), Y(1.2), 0.45 * s, 6.6 * s, `fill="none" stroke="${INK}" stroke-width="0.8"`);
  // Reading room tables.
  for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) {
    const tx = 40 + i * 6.5, ty = 3 + j * 7;
    b += rect(X(tx), Y(ty), 4.2 * s, 1.6 * s, `fill="none" stroke="${INK}" stroke-width="0.9"`);
    for (let k = 0; k < 3; k++) b += circle(X(tx + 0.7 + k * 1.4), Y(ty - 0.45), 0.32 * s, `fill="none" stroke="${INK}" stroke-width="0.7"`) + circle(X(tx + 0.7 + k * 1.4), Y(ty + 2.05), 0.32 * s, `fill="none" stroke="${INK}" stroke-width="0.7"`);
  }
  // Café counter and tables.
  b += rect(X(30.6), Y(10), 1 * s, 6 * s, `fill="none" stroke="${INK}" stroke-width="0.9"`);
  for (let k = 0; k < 3; k++) b += circle(X(34.5), Y(11.2 + k * 2.4), 0.6 * s, `fill="none" stroke="${INK}" stroke-width="0.9"`);
  // Stair in the core.
  b += rect(X(23), Y(1), 3 * s, 5.5 * s, `fill="none" stroke="${INK}" stroke-width="0.9"`);
  for (let k = 0; k <= 12; k++) b += line(X(23), Y(1 + k * 0.45), X(26), Y(1 + k * 0.45), `stroke="${INK}" stroke-width="0.6"`);
  b += `<path d="M${X(24.5)} ${Y(6)} V ${Y(1.6)}" stroke="${INK}" stroke-width="1.2" marker-end="url(#arr)"/>`;
  // Walls (poché).
  const wall = (pts, w = 0.35) => polyline(pts.map(([x, y]) => [X(x), Y(y)]), `stroke="${INK}" stroke-width="${f1(w * s)}" stroke-linecap="square" stroke-linejoin="miter"`);
  b += wall([[3, 0], [0, 0], [0, 18], [3, 18]]);
  b += wall([[7.5, 0], [37.5, 0]]) + wall([[7.5, 18], [30, 18]]) + wall([[37.5, 18], [60, 18], [60, 0], [44, 0]]);
  b += wall([[22.5, 0], [22.5, 7.5], [27, 7.5]], 0.22) + wall([[30, 0], [30, 7.5], [28.6, 7.5]], 0.22);
  b += wall([[37.5, 0], [37.5, 5.5]], 0.22) + wall([[37.5, 7.2], [37.5, 18]], 0.22);
  b += wall([[7.5, 0], [7.5, 6]], 0.22) + wall([[7.5, 9], [22.5, 9]], 0.14);
  // Glazing: thin double lines.
  const glass = (x0, y0, x1, y1) => line(X(x0), Y(y0), X(x1), Y(y1), `stroke="${INK}" stroke-width="5"`) + line(X(x0), Y(y0), X(x1), Y(y1), `stroke="${M.paper}" stroke-width="2.6"`);
  b += glass(3, 0, 7.5, 0) + glass(3, 18, 7.5, 18) + glass(30, 18, 37.5, 18) + glass(37.5, 0, 44, 0);
  // Columns.
  for (const g of gx) for (const h of gy) b += rect(X(g) - 5, Y(h) - 5, 10, 10, `fill="${INK}"`);
  // Doors.
  b += door(X(4), Y(18), 1.4 * s, 180, 270) + door(X(27), Y(7.5), 1.4 * s, 0, 90) + door(X(37.5), Y(5.5), 1.6 * s, 90, 180);
  // Room labels.
  const lab = (x, y, t, a = '') => text(X(x), Y(y), t, { size: 13, family: MONO, fill: INK, spacing: 2, anchor: 'middle', weight: 500 }) + (a ? text(X(x), Y(y) + 18, a, { size: 11, family: MONO, fill: INK, anchor: 'middle', opacity: 0.6 }) : '');
  b += lab(3.8, 9.5, 'ENTRY', '48 m²') + lab(15, 13.8, 'OPEN STACKS', '210 m²') + lab(26, 13.8, 'COMMONS') + lab(34, 9, 'CAFÉ') + lab(49, 7.4, 'READING ROOM', '320 m²') + lab(26.2, 4, 'CORE');
  // Trees along the path.
  [[-2, 22], [10, 21.5], [21, 22.4], [33, 21.8], [44, 22.3], [56, 21.7], [64, 22.4]].forEach(([x, y], i) => { b += planTree(X(x), Y(y), (1.4 + (i % 2) * 0.4) * s); });
  b += northArrow(W - 120, 140) + scaleBar(W - 520, 140, s, [0, 1, 2, 5, 10]);
  b += titleBlock(W, H, 'LIBRARY ON THE LEVEE — PLAN 01 — 1:200', 'M. TORRES · ARCH 401 STUDIO');
  const defs = hatch('water', INK, 9, 0.6, 30) + `<marker id="arr" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${INK}"/></marker>`;
  return { w: W, h: H, svg: svgDoc(W, H, b, defs) };
}

function mayaSection() {
  const W = 1600, H = 900, s = 19, ox = 120, g = 600;
  const X = (m) => ox + m * s, Z = (m) => g - m * s;
  let b = rect(0, 0, W, H, `fill="${M.paper}"`);
  b += text(60, 90, 'SECTION A–A', { size: 28, family: SANS, weight: 700, fill: INK, spacing: 1 });
  b += text(60, 122, 'Through the reading room, terraces and river', { size: 17, family: SANS, fill: INK, opacity: 0.7 });
  // Sun angles.
  b += line(X(4), Z(19.7), X(30), Z(8), `stroke="${M.clay}" stroke-width="1" stroke-dasharray="6 5"`) + text(X(2), Z(20.4), 'WINTER SUN 28°', { size: 12, family: MONO, fill: M.clay, spacing: 1.5 });
  b += line(X(24), Z(26.5), X(30), Z(8), `stroke="${M.clay}" stroke-width="1" stroke-dasharray="6 5"`) + text(X(20), Z(27.2), 'SUMMER SUN 72°', { size: 12, family: MONO, fill: M.clay, spacing: 1.5 });
  // Ground: the levee profile, cut (poché with hatch).
  const groundPts = [[-6, 0], [6, 0], [14, 4.4], [44, 4.4], [50, 3.3], [53, 2.2], [56, 1.1], [60, 0], [64, -1.6], [76, -1.6], [76, -6], [-6, -6]];
  b += poly(groundPts.map(([x, z]) => [X(x), Z(z)]), `fill="url(#earth)" stroke="${INK}" stroke-width="2.4"`);
  // Water.
  b += rect(X(60.5), Z(-0.4), 15.5 * s, 1.2 * s, `fill="${M.water}" opacity="0.55"`);
  b += line(X(58), Z(-0.4), X(76), Z(-0.4), `stroke="${INK}" stroke-width="1"`) + text(X(70), Z(0.2), 'NORMAL WATER', { size: 11, family: MONO, fill: INK, anchor: 'middle', opacity: 0.7 });
  b += line(X(40), Z(3.2), X(76), Z(3.2), `stroke="#2f5b7a" stroke-width="1" stroke-dasharray="8 5"`) + text(X(74), Z(3.6), '100-YEAR FLOOD', { size: 11, family: MONO, fill: '#2f5b7a', anchor: 'end' });
  // Building cut: slabs, roof, walls in solid black; elevation beyond in light lines.
  const solid = (pts) => poly(pts.map(([x, z]) => [X(x), Z(z)]), `fill="${INK}"`);
  b += solid([[14, 4.4], [44, 4.4], [44, 4.0], [14, 4.0]]);
  b += solid([[14, 4.4], [14.4, 4.4], [14.4, 12.4], [14, 12.4]]);
  b += solid([[13.4, 12.4], [30, 12.4], [30, 13], [13.4, 13]]);
  b += solid([[30, 4.4], [30.35, 4.4], [30.35, 20.5], [30, 20.5]]);
  b += solid([[29.4, 20.5], [44.6, 20.5], [44.6, 21.3], [29.4, 21.3]]);
  b += solid([[44, 4.4], [44.35, 4.4], [44.35, 8], [44, 8]]);
  // Tall glazing to the river.
  b += line(X(44.2), Z(8), X(44.2), Z(20.5), `stroke="${INK}" stroke-width="1.2"`);
  for (let z = 8; z < 20.5; z += 2.5) b += line(X(43.9), Z(z), X(44.5), Z(z), `stroke="${INK}" stroke-width="1.6"`);
  // Mezzanine and clerestory.
  b += solid([[30.35, 12.4], [37, 12.4], [37, 12.05], [30.35, 12.05]]);
  b += line(X(37), Z(12.4), X(37), Z(13.4), `stroke="${INK}" stroke-width="1"`) + line(X(30.35), Z(13.4), X(37), Z(13.4), `stroke="${INK}" stroke-width="1"`);
  // Elevation beyond: windows and shelves.
  for (let x = 16; x < 29; x += 1.5) b += rect(X(x), Z(10.2), 0.9 * s, 5.8 * s, `fill="none" stroke="${INK}" stroke-width="0.5" opacity="0.5"`);
  for (let k = 0; k < 4; k++) b += line(X(16), Z(5.8 + k * 1.45), X(29), Z(5.8 + k * 1.45), `stroke="${INK}" stroke-width="0.4" opacity="0.4"`);
  // Light scoop.
  b += `<path d="M${X(30)} ${Z(21.3)} Q ${X(34)} ${Z(25)} ${X(37)} ${Z(21.3)}" fill="none" stroke="${INK}" stroke-width="2"/>`;
  // Furniture and people.
  b += rect(X(34), Z(5.2), 5 * s, 0.25 * s, `fill="${INK}"`) + line(X(34.4), Z(5.2), X(34.4), Z(4.4), `stroke="${INK}" stroke-width="1.5"`) + line(X(38.6), Z(5.2), X(38.6), Z(4.4), `stroke="${INK}" stroke-width="1.5"`);
  [[18, 4.4, 0], [24, 4.4, 1], [33, 4.4, 2], [40.5, 4.4, 3], [51, 3.3, 4], [3, 0, 5], [32, 12.4, 1]].forEach(([x, z, v]) => { b += person(X(x), Z(z), s, INK, v); });
  b += elevTree(X(2), Z(0), s, M.sage, INK, 3) + elevTree(X(9), Z(2.2), s * 0.9, M.sage, INK, 5) + elevTree(X(56), Z(1.1), s * 0.8, M.sage, INK, 8);
  // Levels.
  const lvl = (z, t) => line(X(-5), Z(z), X(-1.5), Z(z), `stroke="${INK}" stroke-width="1"`) + poly([[X(-1.5), Z(z)], [X(-1.5) - 7, Z(z) - 9], [X(-1.5) + 7, Z(z) - 9]], `fill="none" stroke="${INK}" stroke-width="1"`) + text(X(-5), Z(z) - 8, t, { size: 11, family: MONO, fill: INK });
  b += lvl(4.4, '+4.40') + lvl(12.4, '+12.40') + lvl(20.5, '+20.50');
  b += titleBlock(W, H, 'LIBRARY ON THE LEVEE — SECTION A–A — 1:200', 'M. TORRES · ARCH 401 STUDIO');
  const defs = hatch('earth', INK, 7, 0.7, 45);
  return { w: W, h: H, svg: svgDoc(W, H, b, defs) };
}

function mayaAxo() {
  const W = 1600, H = 1200;
  const cam = camera({ W, H, pos: [-120, 150, 130], target: [4, -4, 4], ortho: true, scale: 12.5, shift: [-140, 50] });
  const line1 = { fill: '#ffffff', stroke: INK, width: 1.3 };
  const solids = [];
  for (let k = 0; k < 5; k++) solids.push(box(-48, -30 + k * 4, k * 1.1, 52, 16 - k * 2.2, (k + 1) * 1.1, { ...line1, fill: k % 2 ? '#f4f2ec' : '#ffffff' }));
  const top = 5.5;
  solids.push(box(-34, -8, top, 6, 2, top + 7, line1));
  solids.push(box(6, -11, top, 30, 4, top + 15, { ...line1, top: M.clay, fill: '#f6e3d9' }));
  solids.push(box(-14, -15, top + 7, 2, -8, top + 9.5, line1));
  solids.push(box(-4, 2, 3.3, 20, 7, 4.4, line1), box(-4, 7, 2.2, 20, 10, 3.3, line1), box(-4, 10, 1.1, 20, 12.5, 2.2, line1));
  let b = rect(0, 0, W, H, `fill="${M.paper}"`) + drawSolids(cam, solids, {});
  // Labels with leader lines.
  const tag = (p, dx, dy, t) => { const [x, y] = cam.project(p); return line(x, y, x + dx, y + dy, `stroke="${INK}" stroke-width="0.9"`) + circle(x, y, 3, `fill="${INK}"`) + text(x + dx + (dx > 0 ? 8 : -8), y + dy + 5, t, { size: 14, family: MONO, fill: INK, anchor: dx > 0 ? 'start' : 'end', spacing: 1.5 }); };
  b += tag([18, -3, top + 15], 150, -110, 'READING ROOM LANTERN');
  b += tag([-20, -3, top + 7], 260, -190, 'STACKS BAR');
  b += tag([8, 8.5, 3.3], -200, 170, 'TERRACES TO THE WATER');
  b += tag([-40, 8, 5.5], -120, 60, 'LEVEE (EXISTING)');
  b += text(60, 90, 'MASSING AXONOMETRIC', { size: 28, family: SANS, weight: 700, fill: INK, spacing: 1 });
  b += text(60, 122, 'Two volumes ride the levee; the public edge steps down to the river.', { size: 17, family: SANS, fill: INK, opacity: 0.7 });
  b += titleBlock(W, H, 'LIBRARY ON THE LEVEE — AXONOMETRIC', 'M. TORRES · ARCH 401 STUDIO');
  return { w: W, h: H, svg: svgDoc(W, H, b) };
}

function mayaSitePlan() {
  const W = 1600, H = 1100;
  let b = rect(0, 0, W, H, `fill="${M.paper}"`);
  const streetY = [260, 620], streetX = [140, 760, 1380];
  // Streets.
  for (const y of streetY) b += rect(0, y - 26, W, 52, `fill="#e7e4dc"`) + line(0, y, W, y, `stroke="${INK}" stroke-width="0.8" stroke-dasharray="14 10" opacity="0.5"`);
  for (const x of streetX) b += rect(x - 22, 0, 44, H - 90, `fill="#e7e4dc"`);
  // Housing blocks: units in black around courtyards.
  const unit = (x, y, w, d, cw, cd, cx, cy) => `<path d="M${x} ${y}h${w}v${d}h${-w}z M${x + cx} ${y + cy}v${cd}h${cw}v${-cd}z" fill="${INK}" fill-rule="evenodd"/>`;
  const r = rng(4);
  const block = (bx, by, cols, rows, highlight = false) => {
    let out = '';
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      const x = bx + i * 96, y = by + j * 150;
      out += unit(x, y, 88, 140, 52, 60, 18, j % 2 ? 62 : 18);
      const ty = y + (j % 2 ? 62 : 18) + 30;
      out += planTree(x + 44, ty, 13 + r() * 5);
    }
    if (highlight) out += rect(bx - 9, by - 9, cols * 96 + 10, rows * 150 + 8, `fill="none" stroke="${M.clay}" stroke-width="3" stroke-dasharray="10 6"`);
    return out;
  };
  b += block(190, 310, 6, 2, true) + block(810, 310, 6, 2) + block(190, 40, 6, 1) + block(190, 670, 6, 2) + block(810, 670, 6, 2);
  b += text(195, 291, 'MAPLE ROW · 12 HOMES', { size: 14, family: MONO, fill: M.clay, spacing: 2, weight: 600 });
  b += text(W / 2, 266, 'ELM STREET', { size: 12, family: MONO, fill: INK, anchor: 'middle', spacing: 4, opacity: 0.7 });
  b += text(W / 2, 626, 'BIRCH STREET', { size: 12, family: MONO, fill: INK, anchor: 'middle', spacing: 4, opacity: 0.7 });
  b += rect(W - 470, 70, 270, 120, `fill="${M.paper}" stroke="${INK}" stroke-width="1"`) + text(W - 450, 106, 'SITE PLAN', { size: 20, family: SANS, weight: 700, fill: INK }) + text(W - 450, 134, 'Figure-ground, 1:1000', { size: 14, family: SANS, fill: INK, opacity: 0.7 }) + text(W - 450, 162, 'Courtyard housing study', { size: 14, family: SANS, fill: INK, opacity: 0.7 });
  b += northArrow(W - 110, H - 200);
  b += titleBlock(W, H, 'COURTYARD HOUSING — SITE PLAN', 'M. TORRES · ARCH 302 STUDIO');
  return { w: W, h: H, svg: svgDoc(W, H, b) };
}

function mayaHousingAxo() {
  const W = 1600, H = 1100;
  const cam = camera({ W, H, pos: [-140, -110, 120], target: [0, 0, 0], ortho: true, scale: 11.2, shift: [0, 40] });
  const light = norm([-0.6, -0.4, 1]);
  const brick = { fill: '#c98a64', top: '#ece5d8', shade: true, ambient: 0.55, stroke: '#4a2f22', width: 0.9 };
  const green = { fill: '#9bab84', shade: true, ambient: 0.8, stroke: '#4a2f22', width: 0.6, noShadow: true };
  const ground = [box(-60, -26, -1, 60, 26, 0, { fill: '#e8e3d8', shade: true, ambient: 0.85, stroke: '#4a2f22', width: 0.8, noShadow: true })];
  const solids = [];
  const extra = [];
  for (let i = 0; i < 6; i++) for (let j = 0; j < 2; j++) {
    const x = -57 + i * 19.5, y = -24 + j * 25;
    const h = [6, 9, 6, 9, 6, 9][i] + (j ? 0 : 3);
    // Each home wraps its courtyard on three sides.
    solids.push(box(x, y, 0, x + 18, y + 6, h, brick));
    solids.push(box(x, y + 6, 0, x + 5, y + 22, h - 3, brick));
    solids.push(box(x + 13, y + 6, 0, x + 18, y + 22, h - 3, brick));
    solids.push(box(x + 5, y + 6, 0, x + 13, y + 22, 0.3, green));
    const c = [x + 9, y + 14, 4];
    const [sx, sy] = cam.project(c);
    extra.push({ depth: cam.depth(c) - 2, svg: circle(sx, sy, cam.size(c, 2.6), 'fill="#6f8057" stroke="#3b4a2c" stroke-width="0.8"') });
  }
  let b = rect(0, 0, W, H, `fill="#f6f3ec"`) + drawSolids(cam, ground, { light }) + drawSolids(cam, solids, { light, extra });
  b += text(60, 90, 'MAPLE ROW', { size: 28, family: SANS, weight: 700, fill: INK, spacing: 1 });
  b += text(60, 122, 'Twelve homes, each wrapped around its own courtyard', { size: 17, family: SANS, fill: INK, opacity: 0.7 });
  b += titleBlock(W, H, 'COURTYARD HOUSING — AXONOMETRIC', 'M. TORRES · ARCH 302 STUDIO');
  return { w: W, h: H, svg: svgDoc(W, H, b) };
}

function mayaElevation() {
  const W = 1600, H = 800, s = 22, g = 600;
  let b = rect(0, 0, W, H, `fill="${M.paper}"`);
  b += line(40, g, W - 40, g, `stroke="${INK}" stroke-width="3"`);
  const r = rng(9);
  let x = 70;
  for (let i = 0; i < 6; i++) {
    const w = 8.6 * s, h = ([9, 12, 9, 12, 9, 12][i]) * s;
    b += rect(x, g - h, w, h, `fill="url(#brick)" stroke="${INK}" stroke-width="1.6"`);
    b += rect(x - 4, g - h - 10, w + 8, 10, `fill="${INK}"`);
    const floors = Math.round(h / (3 * s));
    for (let f = 0; f < floors; f++) {
      const fy = g - (f + 1) * 3 * s + 0.7 * s;
      if (f === 0) {
        b += rect(x + 1 * s, g - 2.4 * s, 1.2 * s, 2.4 * s, `fill="${M.clay}" stroke="${INK}" stroke-width="1.2"`);
        b += rect(x + 3.4 * s, fy, 4.2 * s, 1.8 * s, `fill="#dfe6e8" stroke="${INK}" stroke-width="1.2"`);
      } else {
        for (let k = 0; k < 3; k++) b += rect(x + (0.9 + k * 2.6) * s, fy, 1.6 * s, 2 * s, `fill="#dfe6e8" stroke="${INK}" stroke-width="1.2"`) + line(x + (0.9 + k * 2.6) * s, fy + 1 * s, x + (2.5 + k * 2.6) * s, fy + 1 * s, `stroke="${INK}" stroke-width="0.6"`);
      }
    }
    x += w + 0.8 * s;
    if (i % 2 === 1) b += elevTree(x - 0.4 * s, g, s * 0.75, M.sage, INK, 20 + i);
  }
  [[150, 0], [430, 1], [700, 2], [980, 3], [1200, 4], [1450, 5]].forEach(([px, v]) => { b += person(px + r() * 30, g, s, INK, v); });
  b += text(60, 80, 'STREET ELEVATION', { size: 28, family: SANS, weight: 700, fill: INK, spacing: 1 });
  b += text(60, 112, 'Brick fronts with deep window reveals; front doors in one colour along the row', { size: 17, family: SANS, fill: INK, opacity: 0.7 });
  b += titleBlock(W, H, 'COURTYARD HOUSING — ELEVATION — 1:100', 'M. TORRES · ARCH 302 STUDIO');
  const defs = `<pattern id="brick" width="24" height="12" patternUnits="userSpaceOnUse"><rect width="24" height="12" fill="#e9c9b4"/><path d="M0 0H24M0 6H24M6 0V6M18 6V12" stroke="#b07a5c" stroke-width="0.7"/></pattern>`;
  return { w: W, h: H, svg: svgDoc(W, H, b, defs) };
}

function mayaPavilion() {
  const W = 1600, H = 1000;
  const cam = camera({ W, H, pos: [-14, -22, 4.2], target: [3, 4, 2.2], f: 1050 });
  const light = norm([0.5, -0.9, 0.9]);
  const wood = { fill: '#d6a670', shade: true, ambient: 0.6 };
  const solids = [];
  const N = 30;
  for (let i = 0; i < N; i++) {
    const t = i / (N - 1);
    const x = -14 + 30 * t, y = 5 * Math.sin(t * Math.PI * 1.1);
    const dx = 30, dy = 5 * Math.PI * 1.1 * Math.cos(t * Math.PI * 1.1);
    const [tx, ty] = norm([dx, dy, 0]);
    const nx = -ty, ny = tx;
    const len = 2.2, th = 0.14;
    const hgt = 2.4 + 2.2 * Math.sin(t * Math.PI) + 0.4 * Math.sin(t * 9);
    const c = [[x - nx * len - tx * th, y - ny * len - ty * th], [x - nx * len + tx * th, y - ny * len + ty * th], [x + nx * len + tx * th, y + ny * len + ty * th], [x + nx * len - tx * th, y + ny * len - ty * th]];
    solids.push(prism(c, 0, hgt, wood));
  }
  const defs = `<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b9cbd6"/><stop offset="1" stop-color="#eee8dc"/></linearGradient>` +
    `<linearGradient id="grass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a9b48a"/><stop offset="1" stop-color="#7b8a5c"/></linearGradient>` + blurFilter('soft', 5);
  const horizon = cam.project([0, 2000, 0])[1];
  let b = rect(0, 0, W, H, 'fill="url(#sky)"') + rect(0, horizon, W, H - horizon, 'fill="url(#grass)"');
  // Distant tree line.
  const r = rng(21);
  for (let x = -40; x < W + 40; x += 26) b += circle(x, horizon - 8 - r() * 16, 22 + r() * 18, `fill="#7f8f6e" opacity="${0.55 + r() * 0.2}"`);
  b += rect(0, horizon, W, 3, 'fill="#6d7a55" opacity="0.6"');
  // Path.
  const p0 = cam.project([-30, -8, 0]), p1 = cam.project([30, 14, 0]), p2 = cam.project([30, 18, 0]), p3 = cam.project([-30, -4, 0]);
  b += poly([p0, p1, p2, p3].map(([x, y]) => [x, y]), 'fill="#d9cfbb" opacity="0.8"');
  b += drawSolids(cam, solids, { light, shadow: { dir: [-0.5, 0.9, 0.9], color: '#2c3320', opacity: 0.35, filter: 'soft' } });
  // People for scale.
  const fig = (pos, v) => { const [sx, sy] = cam.project(pos); const k = cam.size(pos, 1); return person(sx, sy, k, '#3a3530', v); };
  b += fig([-6, -4, 0], 1) + fig([9, -1.5, 0], 2) + fig([10, -1.2, 0], 4);
  return { w: W, h: H, svg: svgDoc(W, H, b, defs) };
}

function mayaJoint() {
  const W = 1600, H = 1000;
  let b = rect(0, 0, W, H, `fill="${M.paper}"`);
  // Two fins meeting a steel shoe on a concrete footing.
  const woodGrain = (x, y, w, h) => { let o = rect(x, y, w, h, `fill="#f2e3cc" stroke="${INK}" stroke-width="2"`); for (let k = 1; k < 7; k++) o += `<path d="M${x + (w * k) / 7} ${y} q 6 ${h / 3} 0 ${h / 1.6} t 0 ${h - h / 1.6}" fill="none" stroke="#b6926a" stroke-width="0.8"/>`; return o; };
  b += '<g transform="translate(0 60)">';
  b += woodGrain(560, 140, 120, 520) + woodGrain(860, 200, 120, 460);
  b += rect(480, 660, 580, 50, `fill="#9aa3aa" stroke="${INK}" stroke-width="2"`);
  b += rect(400, 710, 740, 110, `fill="url(#conc)" stroke="${INK}" stroke-width="2"`);
  b += rect(600, 470, 40, 190, `fill="#9aa3aa" stroke="${INK}" stroke-width="1.6"`) + rect(900, 470, 40, 190, `fill="#9aa3aa" stroke="${INK}" stroke-width="1.6"`);
  for (const y of [510, 560, 610]) for (const x of [620, 920]) b += circle(x, y, 9, `fill="${PAPER}" stroke="${INK}" stroke-width="1.6"`) + line(x - 6, y, x + 6, y, `stroke="${INK}" stroke-width="1.2"`);
  // Dimensions.
  const dim = (x1, y, x2, t) => line(x1, y, x2, y, `stroke="${INK}" stroke-width="0.9"`) + line(x1, y - 8, x1, y + 8, `stroke="${INK}" stroke-width="0.9"`) + line(x2, y - 8, x2, y + 8, `stroke="${INK}" stroke-width="0.9"`) + text((x1 + x2) / 2, y - 10, t, { size: 13, family: MONO, fill: INK, anchor: 'middle' });
  b += dim(560, 110, 680, '120') + dim(680, 110, 860, '180') + dim(860, 110, 980, '120');
  const note = (x, y, tx, ty, t) => line(x, y, tx, ty, `stroke="${INK}" stroke-width="0.9"`) + circle(x, y, 3, `fill="${INK}"`) + text(tx + 10, ty + 5, t, { size: 14, family: MONO, fill: INK, spacing: 1 });
  b += note(980, 360, 1130, 300, 'GLULAM FIN 120 × 2200, SPRUCE');
  b += note(940, 560, 1130, 520, 'STEEL KNIFE PLATE 10 MM');
  b += note(920, 610, 1130, 600, 'M16 BOLTS, 3 PER FIN');
  b += note(1060, 690, 1130, 680, 'GALVANIZED SHOE ON GROUT');
  b += note(1100, 780, 1130, 760, 'PRECAST FOOTING (REUSED)');
  b += '</g>';
  b += text(60, 90, 'DETAIL 3: FIN TO FOOTING', { size: 28, family: SANS, weight: 700, fill: INK, spacing: 1 });
  b += text(60, 122, 'Every fin bolts to a reused precast block, so the pavilion can be taken down and moved.', { size: 17, family: SANS, fill: INK, opacity: 0.7 });
  b += titleBlock(W, H, 'TIMBER PAVILION — DETAIL 3 — 1:5', 'M. TORRES · DESIGN-BUILD STUDIO');
  const defs = dotsPattern('conc', '#7b8086', 9, 1.1);
  return { w: W, h: H, svg: svgDoc(W, H, b, defs) };
}

/* =====================================================================
   Felix Osei: graphic design. All lettering is set in Grotto (above),
   the modular alphabet Felix "designed" for one of the projects.
   ===================================================================== */

const F = { indigo: '#1f2160', orange: '#ff6b2c', pink: '#ff9fc6', cream: '#f6efe2', ink: '#161616', lime: '#c6ff3d', green: '#1f6b4a', sky: '#8fc8ff', red: '#e8402a' };

/** Grotto text centred on x, with cell size picked to fill `width`. */
function grottoFit(word, cx, y, width, fill, maxCell = 999) {
  const cell = Math.min(maxCell, width / grottoWidth(word));
  return { svg: grotto(word, cx - (grottoWidth(word) * cell) / 2, y, cell, fill), cell, height: cell * 5 };
}
const grottoLeft = (word, x, y, cell, fill) => grotto(word, x, y, cell, fill);

/** The Night Market mark: a moon with three lanterns hanging from it. */
function nmMark(cx, cy, r, fg, bg, accent) {
  let out = circle(cx, cy, r, `fill="${fg}"`) + circle(cx + r * 0.42, cy - r * 0.28, r * 0.78, `fill="${bg}"`);
  [-0.5, 0, 0.5].forEach((k, i) => {
    const x = cx + k * r * 0.9, top = cy + r * 0.55 + (i === 1 ? 0 : -r * 0.12), len = r * (0.55 + (i === 1 ? 0.25 : 0));
    out += line(x, top, x, top + len, `stroke="${fg}" stroke-width="${f1(r * 0.05)}"`) + `<rect x="${f1(x - r * 0.13)}" y="${f1(top + len)}" width="${f1(r * 0.26)}" height="${f1(r * 0.34)}" rx="${f1(r * 0.13)}" fill="${accent}"/>`;
  });
  return out;
}

/** A Night Market poster (1600 × 2263, A-series proportions). Returns the inside of the SVG. */
function nightPosterBody(pal, variant = 0) {
  const W = 1600, H = 2263;
  let b = rect(0, 0, W, H, `fill="${pal.bg}"`);
  const r = rng(30 + variant);
  // Lantern field.
  for (let row = 0; row < 6; row++) for (let col = 0; col < 9; col++) {
    const x = 120 + col * 170 + (row % 2) * 85, y = 160 + row * 150;
    if (variant === 0 && Math.hypot(x - 1120, y - 520) < 470) continue;
    if (variant === 1 && Math.hypot(x - 480, y - 560) < 470) continue;
    if (variant === 2 && y > 700) continue;
    const rr = 20 + r() * 24;
    b += line(x, y - 60, x, y - rr, `stroke="${pal.fg}" stroke-width="3" opacity="0.5"`) + circle(x, y, rr, `fill="${r() < 0.3 ? pal.a : pal.b}"`);
  }
  if (variant === 0) b += circle(1120, 520, 360, `fill="${pal.a}"`) + circle(1260, 420, 290, `fill="${pal.bg}"`);
  if (variant === 1) b += circle(480, 560, 360, `fill="${pal.a}"`) + circle(620, 460, 290, `fill="${pal.bg}"`);
  if (variant === 2) b += rect(0, 820, W, 360, `fill="${pal.a}"`) + nmMark(W / 2, 960, 120, pal.bg, pal.a, pal.b);
  const night = grottoFit('NIGHT', W / 2, 1240, W - 220, pal.fg);
  b += night.svg;
  const market = grottoFit('MARKET', W / 2, 1240 + night.height + 50, W - 220, pal.fg);
  b += market.svg;
  const y0 = 1240 + night.height + 50 + market.height + 120;
  b += line(110, y0 - 50, W - 110, y0 - 50, `stroke="${pal.fg}" stroke-width="4"`);
  b += text(110, y0 + 20, 'FRIDAYS IN JUNE', { size: 64, weight: 800, fill: pal.fg, spacing: 2 });
  b += text(110, y0 + 100, '6 PM – MIDNIGHT', { size: 64, weight: 800, fill: pal.fg, spacing: 2 });
  b += text(W - 110, y0 + 20, 'HARBOR ST. LOT', { size: 40, weight: 600, fill: pal.fg, anchor: 'end', spacing: 2 });
  b += text(W - 110, y0 + 76, 'FOOD · MUSIC · MAKERS', { size: 40, weight: 600, fill: pal.fg, anchor: 'end', spacing: 2 });
  b += text(W - 110, y0 + 132, 'FREE ENTRY', { size: 40, weight: 600, fill: pal.b, anchor: 'end', spacing: 2 });
  return b;
}
const POSTER_PALETTES = [
  { bg: F.indigo, fg: F.cream, a: F.orange, b: F.pink },
  { bg: F.orange, fg: F.indigo, a: F.cream, b: F.pink },
  { bg: F.pink, fg: F.indigo, a: F.indigo, b: F.orange },
];
function nightPoster(i) {
  return { w: 1600, h: 2263, svg: svgDoc(1600, 2263, nightPosterBody(POSTER_PALETTES[i], i)) };
}

function nightWall() {
  const W = 1600, H = 1000;
  const defs = `<linearGradient id="wall" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#cfcac0"/><stop offset="1" stop-color="#a9a399"/></linearGradient>` + blurFilter('ps', 10) +
    `<radialGradient id="lamp" cx="50%" cy="20%" r="70%"><stop offset="0" stop-color="#fff" stop-opacity="0.25"/><stop offset="1" stop-color="#000" stop-opacity="0.25"/></radialGradient>`;
  let b = rect(0, 0, W, H, 'fill="url(#wall)"');
  const r = rng(5);
  for (let i = 0; i < 400; i++) b += circle(r() * W, r() * H, 0.8 + r() * 1.6, `fill="#000" opacity="${0.04 + r() * 0.05}"`);
  const pw = 420, ph = pw * 2263 / 1600;
  [0, 1, 2].forEach((i) => {
    const x = 130 + i * 470, y = 150 + (i === 1 ? -20 : 10);
    const rot = [-1.2, 0.6, -0.4][i];
    b += `<g transform="rotate(${rot} ${x + pw / 2} ${y + ph / 2})">` +
      rect(x + 12, y + 18, pw, ph, 'fill="#000" opacity="0.35" filter="url(#ps)"') +
      `<svg x="${x}" y="${y}" width="${pw}" height="${f1(ph)}" viewBox="0 0 1600 2263">${nightPosterBody(POSTER_PALETTES[i], i)}</svg>` +
      rect(x + pw / 2 - 40, y - 14, 80, 28, 'fill="#efe9d8" opacity="0.85" transform="rotate(-3)"') + `</g>`;
  });
  b += rect(0, 0, W, H, 'fill="url(#lamp)"');
  return { w: W, h: H, svg: svgDoc(W, H, b, defs) };
}

function nightMarks() {
  const W = 1600, H = 1100;
  let b = rect(0, 0, W, H, `fill="${F.cream}"`);
  const tiles = [[F.indigo, F.cream, F.orange], [F.orange, F.indigo, F.pink], [F.pink, F.indigo, F.orange], [F.cream, F.indigo, F.orange], [F.ink, F.cream, F.pink], [F.indigo, F.pink, F.orange]];
  tiles.forEach(([bg, fg, acc], i) => {
    const x = 80 + (i % 3) * 490, y = 140 + Math.floor(i / 3) * 430;
    b += rect(x, y, 460, 400, `fill="${bg}"`) + nmMark(x + 230, y + 170, 95, fg, bg, acc);
    if (i < 3) b += grottoFit('NIGHT MARKET', x + 230, y + 330, 340, fg).svg;
  });
  b += text(80, 90, 'NIGHT MARKET — MARK AND COLOURS', { size: 26, weight: 700, fill: F.ink, family: SANS, spacing: 1.5 });
  b += text(W - 80, 90, 'F. OSEI · GD 310', { size: 20, fill: F.ink, family: MONO, anchor: 'end' });
  return { w: W, h: H, svg: svgDoc(W, H, b) };
}

function nightTote() {
  const W = 1600, H = 1400;
  const defs = blurFilter('ts', 18);
  let b = rect(0, 0, W, H, 'fill="#ebe8e1"');
  const x = 430, y = 360, w = 740, h = 860;
  b += `<path d="M${x + 170} ${y + 10} C ${x + 170} ${y - 300}, ${x + 330} ${y - 300}, ${x + 330} ${y + 10}" fill="none" stroke="#d9cdb4" stroke-width="34"/>`;
  b += `<path d="M${x + w - 330} ${y + 10} C ${x + w - 330} ${y - 300}, ${x + w - 170} ${y - 300}, ${x + w - 170} ${y + 10}" fill="none" stroke="#d9cdb4" stroke-width="34"/>`;
  b += rect(x + 24, y + 40, w, h, 'fill="#000" opacity="0.25" filter="url(#ts)"');
  b += rect(x, y, w, h, `fill="#efe4cc"`) + rect(x, y, w, 26, 'fill="#e3d6b8"');
  b += nmMark(x + w / 2, y + 330, 170, F.indigo, '#efe4cc', F.orange);
  b += grottoFit('NIGHT MARKET', x + w / 2, y + 640, w - 160, F.indigo).svg;
  b += text(x + w / 2, y + 800, 'HARBOR ST. · FRIDAYS IN JUNE', { size: 26, weight: 700, fill: F.indigo, anchor: 'middle', spacing: 3 });
  return { w: W, h: H, svg: svgDoc(W, H, b, defs) };
}

function grottoSpecimen() {
  const W = 1600, H = 2263;
  let b = rect(0, 0, W, H, `fill="${F.cream}"`);
  for (let x = 100; x < W; x += 50) b += line(x, 0, x, H, 'stroke="#000" stroke-width="0.6" opacity="0.06"');
  b += rect(0, 0, W, 760, `fill="${F.lime}"`);
  b += grottoFit('GROTTO', W / 2, 180, W - 200, F.ink).svg;
  b += text(100, 700, 'A MODULAR DISPLAY FACE · SQUARES AND QUARTER CIRCLES · 2026', { size: 26, weight: 700, fill: F.ink, family: SANS, spacing: 2 });
  const rows = ['ABCDEFG', 'HIJKLMN', 'OPQRSTU', 'VWXYZ&', '0123456789'];
  rows.forEach((row, i) => { b += grottoLeft(row, 100, 860 + i * 230, i === 4 ? 26 : 32, F.ink); });
  b += line(100, 2030, W - 100, 2030, `stroke="${F.ink}" stroke-width="3"`);
  b += text(100, 2090, 'Grotto is built on a 5-cell grid. Every letter uses only nine shapes.', { size: 30, fill: F.ink, family: SANS });
  b += text(100, 2140, 'Made for posters, stickers and signs, and drawn so it can be cut from vinyl.', { size: 30, fill: F.ink, family: SANS });
  b += text(W - 100, 2200, 'F. OSEI — TYPE DESIGN — GD 320', { size: 22, fill: F.ink, family: MONO, anchor: 'end' });
  return { w: W, h: H, svg: svgDoc(W, H, b) };
}

function grottoConstruction() {
  const W = 1600, H = 1050;
  let b = rect(0, 0, W, H, `fill="${F.ink}"`);
  const cell = 64, y0 = 170;
  let x = 110;
  for (const ch of 'GRO8') {
    const g = GLYPHS[ch];
    g.forEach((row, r) => [...row].forEach((c, k) => {
      const cx = x + k * cell, cy = y0 + r * cell;
      b += rect(cx, cy, cell, cell, 'fill="none" stroke="#ffffff" stroke-opacity="0.18" stroke-width="1"');
      const fill = '1234'.includes(c) ? F.lime : 'abcd'.includes(c) ? F.sky : F.cream;
      const d = cellPath(c, cx, cy, cell);
      if (d) b += `<path d="${d}" fill="${fill}"/>`;
    }));
    x += (g[0].length + 1) * cell;
  }
  // Legend: the nine shapes.
  const shapes = ['#', '1', '2', '3', '4', 'a', 'b', 'c', 'd'];
  shapes.forEach((c, i) => {
    const lx = 110 + i * 150, ly = 640;
    b += rect(lx, ly, 90, 90, 'fill="none" stroke="#ffffff" stroke-opacity="0.3"');
    b += `<path d="${cellPath(c, lx, ly, 90)}" fill="${'1234'.includes(c) ? F.lime : 'abcd'.includes(c) ? F.sky : F.cream}"/>`;
  });
  b += text(110, 790, 'SQUARE', { size: 18, fill: F.cream, family: MONO, spacing: 2 });
  b += text(260, 790, 'QUARTER CIRCLE × 4', { size: 18, fill: F.lime, family: MONO, spacing: 2 });
  b += text(860, 790, 'BITE × 4', { size: 18, fill: F.sky, family: MONO, spacing: 2 });
  b += text(110, 100, 'HOW GROTTO IS BUILT', { size: 30, weight: 700, fill: F.cream, family: SANS, spacing: 2 });
  b += text(110, 900, 'Each letter sits on a grid five cells tall. Curves only happen inside a cell, so', { size: 26, fill: F.cream, family: SANS, opacity: 0.85 });
  b += text(110, 942, 'the whole alphabet can be drawn, cut or painted with a ruler and a compass.', { size: 26, fill: F.cream, family: SANS, opacity: 0.85 });
  return { w: W, h: H, svg: svgDoc(W, H, b) };
}

function grottoInUse() {
  const W = 1600, H = 1600;
  let b = rect(0, 0, W, H, `fill="${F.cream}"`);
  const tiles = [['OPEN', F.orange, F.ink], ['LOUD', F.ink, F.lime], ['SOUP', F.lime, F.ink], ['ZINE', F.indigo, F.pink]];
  tiles.forEach(([word, bg, fg], i) => {
    const x = 40 + (i % 2) * 780, y = 40 + Math.floor(i / 2) * 780;
    b += rect(x, y, 740, 740, `fill="${bg}"`);
    const g = grottoFit(word, x + 370, 0, 560, fg);
    b += grotto(word, x + 370 - (grottoWidth(word) * g.cell) / 2, y + 370 - g.height / 2, g.cell, fg);
  });
  return { w: W, h: H, svg: svgDoc(W, H, b) };
}

/** The bike co-op mark: a wheel whose hub is a gear. */
function wheelMark(cx, cy, r, fg, bg) {
  let out = circle(cx, cy, r, `fill="none" stroke="${fg}" stroke-width="${f1(r * 0.13)}"`);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    out += line(cx + Math.cos(a) * r * 0.3, cy + Math.sin(a) * r * 0.3, cx + Math.cos(a) * r * 0.9, cy + Math.sin(a) * r * 0.9, `stroke="${fg}" stroke-width="${f1(r * 0.035)}"`);
  }
  const teeth = [];
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2, rr = i % 2 ? r * 0.26 : r * 0.34;
    teeth.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  return out + poly(teeth, `fill="${fg}"`) + circle(cx, cy, r * 0.11, `fill="${bg}"`);
}

function coopLogo() {
  const W = 1600, H = 1100;
  let b = rect(0, 0, W, H, `fill="${F.cream}"`);
  b += rect(80, 120, 900, 860, `fill="${F.green}"`);
  b += wheelMark(530, 440, 230, F.cream, F.green);
  const l1 = grottoFit('RIVERSIDE', 530, 720, 700, F.cream);
  b += l1.svg + grottoFit('BIKE CO-OP', 530, 720 + l1.height + 36, 700, F.lime).svg;
  b += rect(1020, 120, 500, 410, `fill="${F.lime}"`) + wheelMark(1270, 325, 140, F.green, F.lime);
  b += rect(1020, 570, 500, 410, `fill="${F.ink}"`) + grottoFit('FIX IT', 1270, 660, 380, F.cream).svg + grottoFit('RIDE ON', 1270, 800, 380, F.lime).svg;
  b += text(80, 80, 'RIVERSIDE BIKE CO-OP — IDENTITY', { size: 26, weight: 700, fill: F.ink, family: SANS, spacing: 1.5 });
  b += text(W - 80, 80, 'F. OSEI · VOLUNTEER PROJECT', { size: 20, fill: F.ink, family: MONO, anchor: 'end' });
  return { w: W, h: H, svg: svgDoc(W, H, b) };
}

function coopStickers() {
  const W = 1600, H = 1100;
  const defs = blurFilter('ss', 8);
  let b = rect(0, 0, W, H, 'fill="#e9e6df"');
  const sticker = (shape, inner) => `<g>${shape.replace('/>', ' fill="#000" opacity="0.22" filter="url(#ss)" transform="translate(8 12)"/>')}${shape.replace('/>', ' fill="#ffffff"/>')}${inner}</g>`;
  b += sticker(`<circle cx="360" cy="360" r="250"/>`, circle(360, 360, 230, `fill="${F.green}"`) + wheelMark(360, 360, 150, F.cream, F.green));
  b += sticker(`<rect x="700" y="150" width="760" height="300" rx="150"/>`, `<rect x="718" y="168" width="724" height="264" rx="132" fill="${F.lime}"/>` + grottoFit('RIDE ON', 1080, 240, 520, F.ink).svg);
  const star = [];
  for (let i = 0; i < 24; i++) { const a = (i / 24) * Math.PI * 2, rr = i % 2 ? 190 : 240; star.push([600 + Math.cos(a) * rr, 830 + Math.sin(a) * rr]); }
  const star2 = star.map(([x, y]) => [600 + (x - 600) * 0.9, 830 + (y - 830) * 0.9]);
  b += sticker(`<polygon points="${pts(star)}"/>`, poly(star2, `fill="${F.orange}"`) + grottoFit('FIX IT', 600, 785, 250, F.ink).svg);
  b += sticker(`<rect x="930" y="580" width="520" height="380" rx="40"/>`, `<rect x="948" y="598" width="484" height="344" rx="26" fill="${F.ink}"/>` + grottoFit('CO-OP', 1190, 690, 360, F.cream).svg + text(1190, 900, 'TOOLS · PARTS · FRIENDS', { size: 24, weight: 700, fill: F.lime, anchor: 'middle', spacing: 3 }));
  return { w: W, h: H, svg: svgDoc(W, H, b, defs) };
}

function zineCover(n) {
  const W = 1600, H = 2400;
  const pal = [
    { bg: '#f3d34a', fg: F.ink, a: F.red, b: '#ffffff' },
    { bg: F.sky, fg: F.indigo, a: '#ffffff', b: F.indigo },
    { bg: '#26303a', fg: F.cream, a: F.cream, b: F.pink },
  ][n];
  let b = rect(0, 0, W, H, `fill="${pal.bg}"`);
  if (n === 0) {
    b += `<path d="M200 1500 A 600 600 0 0 1 1400 1500 Z" fill="${pal.a}"/>`;
    for (let i = 0; i < 9; i++) b += rect(200, 1560 + i * 60, 1200, 22, `fill="${pal.fg}"`);
  } else if (n === 1) {
    for (let i = 0; i < 7; i++) b += `<path d="M${-200 + i * 40} ${900 + i * 150} C 300 ${700 + i * 150}, 900 ${1100 + i * 150}, ${1800} ${850 + i * 150}" fill="none" stroke="${i % 2 ? pal.a : pal.b}" stroke-width="46" stroke-linecap="round"/>`;
  } else {
    const r = rng(77);
    for (let y = 820; y < 2050; y += 110) for (let x = 180; x < 1440; x += 110) b += circle(x + (r() - 0.5) * 30, y + (r() - 0.5) * 30, 10 + r() * 22, `fill="${r() < 0.15 ? pal.b : pal.a}"`);
  }
  b += grottoLeft('SMALL', 160, 200, 38, pal.fg) + grottoLeft('WEATHER', 160, 200 + 250, 38, pal.fg);
  b += text(160, 2250, `NO. ${n + 1} — ${['SUN', 'WIND', 'SNOW'][n]}`, { size: 54, weight: 800, fill: pal.fg, spacing: 3 });
  b += text(W - 160, 2250, 'POEMS', { size: 40, weight: 600, fill: pal.fg, anchor: 'end', spacing: 4 });
  return { w: W, h: H, svg: svgDoc(W, H, b) };
}

/* =====================================================================
   Priya Nair: UX / product design. App screens drawn as vector UI.
   ===================================================================== */

const U = { teal: '#0e7c66', mint: '#d8f1e8', ink: '#1d1b26', grey: '#6b6f76', line: '#e3e4e8', bg: '#f6f7f9', coral: '#ff7a59', gold: '#f2b705', night: '#4b3fb3', yellow: '#ffe27a', pink: '#ffc8d6', blue: '#c4e2ff', green: '#c8ecc0' };
let clipN = 0;
const t = (x, y, s, size, o = {}) => text(x, y, s, { size, family: SANS, fill: U.ink, ...o });

function statusBar(w, dark = false) {
  const c = dark ? '#fff' : U.ink;
  return t(28, 34, '9:41', 15, { weight: 600, fill: c }) + rect(w - 70, 24, 24, 11, `rx="3" fill="none" stroke="${c}" stroke-width="1.4"`) + rect(w - 68, 26, 17, 7, `rx="1.5" fill="${c}"`) + circle(w - 92, 30, 4, `fill="${c}"`) + circle(w - 104, 30, 4, `fill="${c}"`);
}
const pill = (x, y, w, h, fill, label, color = '#fff', size = 13) => rect(x, y, w, h, `rx="${h / 2}" fill="${fill}"`) + t(x + w / 2, y + h / 2 + size * 0.36, label, size, { weight: 700, fill: color, anchor: 'middle' });
const card = (x, y, w, h, extra = '') => rect(x, y, w, h, `rx="18" fill="#fff" ${extra}`);

/** Phone screens, 390 × 844. */
function phoneScreen(kind) {
  const W = 390, H = 844;
  let b = '';
  if (kind === 'map') {
    b += rect(0, 0, W, H, 'fill="#eceee8"');
    b += rect(-20, 300, 220, 160, 'rx="10" fill="#cfe5c3"') + rect(250, 120, 180, 120, 'rx="10" fill="#cfe5c3"') + `<path d="M0 640 C 120 600, 260 690, 390 630 L390 844 L0 844Z" fill="#bcdcef"/>`;
    for (let i = 0; i < 7; i++) b += rect(20 + (i % 3) * 120, 80 + Math.floor(i / 3) * 190, 70, 60, 'rx="6" fill="#dcdfd8"');
    for (const y of [70, 250, 470]) b += rect(0, y, W, 16, 'fill="#fff"');
    for (const x of [110, 230]) b += rect(x, 0, 16, H, 'fill="#fff"');
    const route = [[118, 860], [118, 478], [238, 478], [238, 258], [118, 258], [118, 78], [300, 78]];
    b += polyline(route, `stroke="${U.teal}" stroke-width="7" stroke-linejoin="round" stroke-linecap="round"`);
    for (const [x, y] of [[118, 478], [238, 258], [118, 78]]) b += circle(x, y, 9, `fill="#fff" stroke="${U.teal}" stroke-width="4"`);
    b += rect(220, 330, 36, 36, `rx="10" fill="${U.teal}"`) + rect(229, 338, 18, 14, 'rx="3" fill="#fff"') + circle(232, 357, 2.5, 'fill="#fff"') + circle(244, 357, 2.5, 'fill="#fff"');
    b += circle(160, 500, 10, 'fill="#2f6bff" stroke="#fff" stroke-width="4"') + circle(160, 500, 26, 'fill="#2f6bff" opacity="0.15"');
    b += card(20, 56, 350, 52, 'filter="url(#ui-sh)"') + t(56, 88, 'Where to?', 17, { fill: U.grey }) + circle(36, 82, 6, `fill="none" stroke="${U.grey}" stroke-width="2"`);
    b += `<path d="M0 560 Q0 536 24 536 H366 Q390 536 390 560 V844 H0Z" fill="#fff" filter="url(#ui-sh)"/>` + rect(175, 548, 40, 5, 'rx="2.5" fill="#d0d2d6"');
    b += pill(24, 574, 92, 28, U.teal, 'Blue Loop') + t(128, 594, 'Library stop', 17, { weight: 600 });
    b += t(24, 660, '3 min', 46, { weight: 700, fill: U.teal }) + t(26, 690, 'Bus 12 · on time · 2 stops away', 15, { fill: U.grey });
    b += line(24, 716, 366, 716, `stroke="${U.line}" stroke-width="1.5"`);
    b += t(24, 752, 'Science Hall', 16) + t(366, 752, '6 min', 16, { anchor: 'end', weight: 600 }) + t(24, 792, 'Rec Center', 16) + t(366, 792, '11 min', 16, { anchor: 'end', weight: 600 });
  } else if (kind === 'list') {
    b += rect(0, 0, W, H, `fill="${U.bg}"`);
    b += t(24, 106, 'Stops near you', 30, { weight: 700 });
    b += rect(24, 128, 342, 40, 'rx="12" fill="#e7e8ec"') + rect(28, 132, 168, 32, 'rx="9" fill="#fff"') + t(112, 154, 'Nearby', 15, { anchor: 'middle', weight: 600 }) + t(282, 154, 'Saved', 15, { anchor: 'middle', fill: U.grey });
    const rows = [['Blue Loop', U.teal, 'Library', '2 min walk', '3'], ['Gold Line', U.gold, 'Union North', '4 min walk', '7'], ['Night Owl', U.night, 'Library', '2 min walk', '22'], ['Blue Loop', U.teal, 'Science Hall', '6 min walk', '9']];
    rows.forEach(([route, col, stop, walk, min], i) => {
      const y = 192 + i * 118;
      b += card(24, y, 342, 102) + pill(42, y + 18, 96, 26, col, route, col === U.gold ? U.ink : '#fff') + t(42, y + 70, stop, 19, { weight: 600 }) + t(42, y + 90, walk, 14, { fill: U.grey });
      b += t(340, y + 66, min, 38, { weight: 700, anchor: 'end', fill: i === 0 ? U.teal : U.ink }) + t(340, y + 88, 'min', 13, { anchor: 'end', fill: U.grey });
    });
    b += rect(0, 764, W, 80, 'fill="#fff"') + line(0, 764, W, 764, `stroke="${U.line}"`);
    ['Map', 'Stops', 'Alerts'].forEach((l, i) => { b += circle(78 + i * 117, 790, 9, `fill="${i === 1 ? U.teal : '#c4c6cc'}"`) + t(78 + i * 117, 820, l, 12, { anchor: 'middle', fill: i === 1 ? U.teal : U.grey, weight: 600 }); });
  } else if (kind === 'detail') {
    b += rect(0, 0, W, H, 'fill="#fff"');
    b += rect(0, 0, W, 330, `fill="${U.teal}"`);
    b += t(24, 92, '‹  Stops', 16, { fill: '#fff', weight: 600 });
    b += t(24, 150, 'Library stop', 22, { fill: '#fff', weight: 600 }) + t(24, 240, '4 min', 72, { fill: '#fff', weight: 700 }) + t(26, 280, 'Blue Loop · bus 12 · on time', 16, { fill: '#fff', opacity: 0.85 });
    const stops = [['Engineering Quad', 'Bus is here'], ['Student Union', '2 min'], ['Library', 'You · 4 min']];
    b += line(46, 380, 46, 560, `stroke="${U.teal}" stroke-width="5"`);
    stops.forEach(([n, w], i) => { const y = 380 + i * 90; b += circle(46, y, i === 2 ? 12 : 9, `fill="${i === 2 ? U.teal : '#fff'}" stroke="${U.teal}" stroke-width="4"`) + t(76, y + 6, n, 18, { weight: i === 2 ? 700 : 500 }) + t(366, y + 6, w, 15, { anchor: 'end', fill: U.grey }); });
    b += card(24, 610, 342, 74, `stroke="${U.line}" stroke-width="1.5"`) + t(44, 643, 'Tell me when it is', 16) + t(44, 665, '2 stops away', 16) + rect(298, 632, 52, 30, `rx="15" fill="${U.teal}"`) + circle(335, 647, 12, 'fill="#fff"');
    b += rect(24, 708, 342, 56, `rx="16" fill="${U.ink}"`) + t(195, 742, 'Walking directions', 17, { anchor: 'middle', fill: '#fff', weight: 600 });
  } else if (kind.startsWith('wire')) {
    b += rect(0, 0, W, H, 'fill="#fff"');
    const g = '#d9d9d9', gd = '#9a9a9a';
    const box = (x, y, w, h) => rect(x, y, w, h, `fill="none" stroke="${gd}" stroke-width="2"`) + line(x, y, x + w, y + h, `stroke="${g}" stroke-width="1.5"`) + line(x + w, y, x, y + h, `stroke="${g}" stroke-width="1.5"`);
    const bar = (x, y, w, h = 12) => rect(x, y, w, h, `rx="${h / 2}" fill="${g}"`);
    if (kind === 'wire-map') {
      b += box(0, 0, W, 560) + rect(20, 56, 350, 48, `rx="8" fill="#fff" stroke="${gd}" stroke-width="2"`) + bar(40, 74, 120);
      b += bar(24, 600, 90, 24) + bar(130, 604, 140) + bar(24, 650, 160, 40) + bar(24, 710, 240) + bar(24, 760, 300) + bar(24, 790, 260);
    } else if (kind === 'wire-list') {
      b += bar(24, 90, 220, 24);
      for (let i = 0; i < 5; i++) { const y = 150 + i * 120; b += rect(24, y, 342, 100, `rx="8" fill="none" stroke="${gd}" stroke-width="2"`) + bar(42, y + 20, 80, 20) + bar(42, y + 58, 160) + rect(300, y + 30, 46, 40, `fill="${g}"`); }
    } else {
      b += rect(0, 0, W, 300, `fill="${g}"`) + bar(24, 140, 140, 18) + rect(24, 190, 160, 60, `fill="#bdbdbd"`);
      b += line(46, 360, 46, 540, `stroke="${gd}" stroke-width="3"`);
      for (let i = 0; i < 3; i++) b += circle(46, 360 + i * 90, 10, `fill="#fff" stroke="${gd}" stroke-width="3"`) + bar(76, 354 + i * 90, 180);
      b += rect(24, 610, 342, 70, `rx="8" fill="none" stroke="${gd}" stroke-width="2"`) + bar(44, 638, 180) + rect(296, 630, 52, 30, `rx="15" fill="${g}"`);
      b += rect(24, 708, 342, 56, `rx="8" fill="${gd}"`);
    }
  }
  return b + statusBar(W, kind === 'detail');
}

const UI_DEFS = `<filter id="ui-sh" x="-20%" y="-20%" width="140%" height="160%"><feDropShadow dx="0" dy="4" stdDeviation="8" flood-color="#000" flood-opacity="0.12"/></filter>`;

/** A phone with a screen, `w` wide, top-left at x, y. */
function phone(x, y, w, kind, { frame = '#16161a', rot = 0, shadow = true } = {}) {
  const k = w / 430, h = 900 * k, id = `clip${++clipN}`;
  const sw = 390 * k, sh = 844 * k, sx = x + 20 * k, sy = y + 28 * k;
  let out = `<g transform="rotate(${rot} ${f1(x + w / 2)} ${f1(y + h / 2)})">`;
  if (shadow) out += rect(x + 10 * k, y + 30 * k, w, h, `rx="${f1(62 * k)}" fill="#000" opacity="0.28" filter="url(#ph-sh)"`);
  out += rect(x, y, w, h, `rx="${f1(62 * k)}" fill="${frame}"`);
  out += `<clipPath id="${id}"><rect x="${f1(sx)}" y="${f1(sy)}" width="${f1(sw)}" height="${f1(sh)}" rx="${f1(44 * k)}"/></clipPath>`;
  out += `<g clip-path="url(#${id})"><svg x="${f1(sx)}" y="${f1(sy)}" width="${f1(sw)}" height="${f1(sh)}" viewBox="0 0 390 844">${phoneScreen(kind)}</svg></g>`;
  out += rect(x + w / 2 - 50 * k, y + 40 * k, 100 * k, 28 * k, `rx="${f1(14 * k)}" fill="${frame}"`);
  return out + '</g>';
}

function shuttleHero() {
  const W = 1600, H = 1100;
  const defs = UI_DEFS + blurFilter('ph-sh', 22) + `<linearGradient id="hbg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#bfe6d8"/><stop offset="1" stop-color="#7cc4ad"/></linearGradient>`;
  let b = rect(0, 0, W, H, 'fill="url(#hbg)"') + circle(1300, 200, 300, 'fill="#fff" opacity="0.18"') + circle(200, 1000, 260, 'fill="#fff" opacity="0.14"');
  b += phone(230, 230, 360, 'list', { rot: -6 }) + phone(1010, 230, 360, 'detail', { rot: 6 }) + phone(610, 120, 380, 'map');
  return { w: W, h: H, svg: svgDoc(W, H, b, defs) };
}

function shuttleScreens() {
  const W = 1600, H = 1000;
  const defs = UI_DEFS + blurFilter('ph-sh', 14);
  let b = rect(0, 0, W, H, `fill="${U.bg}"`);
  ['map', 'list', 'detail'].forEach((k, i) => { b += phone(170 + i * 450, 90, 360, k, { shadow: true }); });
  ['1  See your bus on the map', '2  Every stop near you', '3  Know when to leave'].forEach((l, i) => { b += t(170 + i * 450, 935, l, 24, { weight: 600 }); });
  return { w: W, h: H, svg: svgDoc(W, H, b, defs) };
}

function shuttleWire() {
  const W = 1600, H = 1150;
  const defs = UI_DEFS + blurFilter('ph-sh', 10) + `<marker id="ar" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0L10 5L0 10z" fill="${U.coral}"/></marker>`;
  let b = rect(0, 0, W, H, 'fill="#fbfaf6"');
  for (let y = 40; y < H; y += 36) b += line(0, y, W, y, 'stroke="#9ec5e8" stroke-width="1" opacity="0.35"');
  ['wire-map', 'wire-list', 'wire-detail'].forEach((k, i) => { b += phone(150 + i * 470, 130, 330, k, { frame: '#2a2a2a', shadow: false }); });
  const note = (x, y, lines, tx, ty) => lines.map((l, i) => t(x, y + i * 28, l, 22, { fill: U.coral, weight: 500 })).join('') + `<path d="M${tx[0]} ${tx[1]} Q ${(tx[0] + ty[0]) / 2} ${tx[1] - 40} ${ty[0]} ${ty[1]}" fill="none" stroke="${U.coral}" stroke-width="2.5" marker-end="url(#ar)"/>`;
  b += note(40, 90, ['map first: people', 'look for the bus'], [250, 110], [300, 180]);
  b += note(1180, 1050, ['big minutes, small words'], [1270, 1020], [1250, 900]);
  b += note(620, 1050, ['saved stops?', 'test with users'], [700, 1015], [760, 840]);
  b += t(40, 1110, 'Round 2 wireframes · tested with 6 students', 20, { fill: U.grey });
  return { w: W, h: H, svg: svgDoc(W, H, b, defs) };
}

function shuttleFlow() {
  const W = 1600, H = 900;
  const defs = `<marker id="fa" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0L10 5L0 10z" fill="${U.ink}"/></marker>`;
  let b = rect(0, 0, W, H, 'fill="#ffffff"');
  const node = (x, y, w, label, fill = '#fff', stroke = U.ink) => rect(x, y, w, 70, `rx="14" fill="${fill}" stroke="${stroke}" stroke-width="2"`) + t(x + w / 2, y + 42, label, 19, { anchor: 'middle', weight: 600 });
  const diamond = (cx, cy, label) => poly([[cx, cy - 70], [cx + 110, cy], [cx, cy + 70], [cx - 110, cy]], `fill="${U.yellow}" stroke="${U.ink}" stroke-width="2"`) + t(cx, cy + 6, label, 17, { anchor: 'middle', weight: 600 });
  const arrow = (pts, label = '', lx = 0, ly = 0) => polyline(pts, `stroke="${U.ink}" stroke-width="2" marker-end="url(#fa)"`) + (label ? t(lx, ly, label, 15, { fill: U.grey }) : '');
  b += node(60, 300, 200, 'Open the app', U.mint, U.teal);
  b += diamond(450, 335, 'Location on?');
  b += node(640, 160, 260, 'Map with nearby stops');
  b += node(640, 460, 260, 'Search for a stop');
  b += node(1000, 300, 220, 'Stop detail');
  b += diamond(1380, 335, 'Leave now?');
  b += node(1290, 560, 180, 'Set an alert');
  b += node(1290, 90, 180, 'Directions', U.mint, U.teal);
  b += arrow([[260, 335], [338, 335]]) + arrow([[450, 265], [450, 195], [636, 195]], 'yes', 462, 245) + arrow([[450, 405], [450, 495], [636, 495]], 'no', 462, 445);
  b += arrow([[900, 195], [960, 195], [960, 320], [996, 320]]) + arrow([[900, 495], [960, 495], [960, 350], [996, 350]]);
  b += arrow([[1220, 335], [1268, 335]]) + arrow([[1380, 265], [1380, 164]], 'yes', 1392, 220) + arrow([[1380, 405], [1380, 556]], 'not yet', 1392, 480);
  b += t(60, 80, 'Task flow: catching the next bus', 30, { weight: 700 }) + t(60, 116, 'Most people opened the app at a door, already late. Two taps to the answer.', 19, { fill: U.grey });
  b += t(60, 840, 'P. NAIR · HCI 340', 15, { family: MONO, fill: U.grey });
  return { w: W, h: H, svg: svgDoc(W, H, b, defs) };
}

function shuttleAffinity() {
  const W = 1600, H = 1100;
  const defs = `<filter id="ns" x="-10%" y="-10%" width="130%" height="140%"><feDropShadow dx="2" dy="5" stdDeviation="4" flood-color="#000" flood-opacity="0.18"/></filter>`;
  let b = rect(0, 0, W, H, 'fill="#e9e4da"');
  const r = rng(12);
  const groups = [
    ['Not sure which bus', U.yellow, [['Gold or Blue?', 'they look the same'], ['I just get on', 'and hope'], ['the map at the', 'stop is from 2019']]],
    ['Waiting in the cold', U.pink, [['I leave 15 min', 'early just in case'], ['waited 25 min', 'in the snow'], ['I wait inside', 'and miss it']]],
    ['The schedule lies', U.blue, [['the PDF times', 'are never right'], ['night bus skips', 'my stop'], ['I check 3 apps']]],
    ['What would help', U.green, [['just tell me', 'when to go out'], ['buzz me 2 stops', 'before'], ['show me where', 'it is now']]],
  ];
  groups.forEach(([title, col, notes], gi) => {
    const gx = 50 + gi * 385;
    b += t(gx, 110, title, 24, { weight: 700 });
    notes.forEach((lines, i) => {
      const x = gx + (i % 2) * 175 + (r() - 0.5) * 12, y = 150 + Math.floor(i / 2) * 200 + (i % 2) * 40, rot = (r() - 0.5) * 6;
      b += `<g transform="rotate(${f1(rot)} ${f1(x + 80)} ${f1(y + 80)})">` + rect(x, y, 165, 165, `fill="${col}" filter="url(#ns)"`) + lines.map((l, k) => t(x + 14, y + 40 + k * 24, l, 16, { fill: '#2a2a2a' })).join('') + '</g>';
    });
  });
  b += rect(50, 700, 1500, 300, 'fill="#fff" opacity="0.6" rx="10"');
  b += t(80, 760, 'What I heard from 14 interviews', 26, { weight: 700 });
  [['9 of 14', 'leave early because they', 'do not trust the times'], ['11 of 14', 'only want one number:', 'minutes until the bus'], ['6 of 14', 'have missed a bus while', 'waiting indoors']].forEach(([n, l1, l2], i) => {
    b += t(80 + i * 490, 850, n, 44, { weight: 700, fill: U.teal }) + t(80 + i * 490, 890, l1, 18, { fill: U.ink }) + t(80 + i * 490, 916, l2, 18, { fill: U.ink });
  });
  return { w: W, h: H, svg: svgDoc(W, H, b, defs) };
}

/** Tablet kiosk screens, 1180 × 820. */
function kioskScreen(kind) {
  const W = 1180, H = 820, P = '#7a3e9d', Pl = '#f1e8f7';
  let b = rect(0, 0, W, H, `fill="${kind === 'welcome' ? P : '#fff'}"`);
  if (kind === 'welcome') {
    b += t(80, 150, 'Campus Pantry', 28, { fill: '#fff', weight: 600, opacity: 0.85 });
    b += t(80, 300, 'Welcome!', 96, { fill: '#fff', weight: 700 }) + t(80, 370, 'Take what you need. No questions asked.', 32, { fill: '#fff' });
    b += rect(80, 470, 420, 110, `rx="55" fill="#fff"`) + t(290, 538, 'Check in', 38, { anchor: 'middle', weight: 700, fill: P });
    b += t(80, 720, 'English', 24, { fill: '#fff', weight: 700 }) + t(210, 720, 'Español', 24, { fill: '#fff', opacity: 0.75 }) + t(345, 720, '中文', 24, { fill: '#fff', opacity: 0.75 });
    b += circle(950, 360, 190, `fill="#fff" opacity="0.12"`) + circle(950, 360, 120, `fill="#fff" opacity="0.18"`) + rect(890, 300, 120, 110, 'rx="14" fill="#fff"') + rect(870, 290, 160, 26, 'rx="8" fill="#ffd38a"');
  } else if (kind === 'id') {
    b += t(80, 120, 'Step 1 of 2', 22, { fill: U.grey, weight: 600 }) + t(80, 190, 'Tap your student card', 56, { weight: 700 });
    b += rect(80, 250, 480, 300, `rx="28" fill="${Pl}"`) + rect(210, 320, 220, 140, 'rx="14" fill="#fff" stroke="#c9b5d8" stroke-width="3"') + rect(230, 340, 60, 60, 'rx="8" fill="#e2d4ec"');
    for (let i = 0; i < 3; i++) b += `<path d="M${470 + i * 22} 340 q 26 50 0 100" fill="none" stroke="${P}" stroke-width="6" stroke-linecap="round" opacity="${1 - i * 0.28}"/>`;
    b += t(640, 330, 'or type your ID', 26, { fill: U.grey });
    b += rect(640, 360, 460, 80, 'rx="16" fill="#fff" stroke="#d0d2d6" stroke-width="3"') + t(668, 412, '9 0 3 1 _ _ _', 34, { fill: U.ink, family: MONO });
    for (let i = 0; i < 12; i++) { const x = 640 + (i % 3) * 156, y = 470 + Math.floor(i / 3) * 76; b += rect(x, y, 144, 64, 'rx="12" fill="#f2f2f4"') + t(x + 72, y + 42, ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'OK'][i], 26, { anchor: 'middle', weight: 600, fill: i === 11 ? P : U.ink }); }
  } else {
    b += rect(0, 0, W, H, `fill="${Pl}"`);
    b += t(590, 200, "You're checked in", 40, { anchor: 'middle', fill: U.grey, weight: 600 });
    b += circle(590, 390, 140, `fill="#fff" stroke="${P}" stroke-width="10"`) + t(590, 340, 'Number', 26, { anchor: 'middle', fill: U.grey }) + t(590, 462, '4', 110, { anchor: 'middle', weight: 700, fill: P });
    b += t(590, 610, 'About 6 minutes. Grab a basket while you wait.', 32, { anchor: 'middle' });
    b += t(590, 680, 'We will text you when it is your turn.', 26, { anchor: 'middle', fill: U.grey });
  }
  return b;
}
function tablet(x, y, w, kind, { shadow = true } = {}) {
  const k = w / 1260, h = 900 * k, id = `clip${++clipN}`;
  let out = shadow ? rect(x + 12 * k, y + 30 * k, w, h, `rx="${f1(50 * k)}" fill="#000" opacity="0.26" filter="url(#ph-sh)"`) : '';
  out += rect(x, y, w, h, `rx="${f1(50 * k)}" fill="#1c1c20"`);
  out += `<clipPath id="${id}"><rect x="${f1(x + 40 * k)}" y="${f1(y + 40 * k)}" width="${f1(1180 * k)}" height="${f1(820 * k)}" rx="${f1(18 * k)}"/></clipPath>`;
  out += `<g clip-path="url(#${id})"><svg x="${f1(x + 40 * k)}" y="${f1(y + 40 * k)}" width="${f1(1180 * k)}" height="${f1(820 * k)}" viewBox="0 0 1180 820">${kioskScreen(kind)}</svg></g>`;
  return out;
}

function pantryKiosk() {
  const W = 1600, H = 1100;
  const defs = blurFilter('ph-sh', 20) + `<linearGradient id="kw" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#efe6da"/><stop offset="1" stop-color="#e2d5c3"/></linearGradient><linearGradient id="kc" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b98a5e"/><stop offset="1" stop-color="#9a6f48"/></linearGradient>`;
  let b = rect(0, 0, W, H, 'fill="url(#kw)"');
  // Shelves with produce behind.
  for (let s = 0; s < 3; s++) {
    const y = 170 + s * 190;
    b += rect(60, y + 120, 380, 14, 'fill="#cdbba3"') + rect(1160, y + 120, 380, 14, 'fill="#cdbba3"');
    for (let i = 0; i < 6; i++) {
      const c = ['#f2a65a', '#e05d4b', '#9dc183', '#f7d470', '#c9a27e', '#7fb7d9'][(i + s) % 6];
      b += rect(80 + i * 60, y + 50, 46, 70, `rx="6" fill="${c}"`) + rect(1180 + i * 60, y + 40 + (i % 2) * 20, 46, 80 - (i % 2) * 20, `rx="6" fill="${c}"`);
    }
  }
  b += rect(0, 860, W, 240, 'fill="url(#kc)"') + rect(0, 860, W, 12, 'fill="#c99d72"');
  // Stand.
  b += poly([[760, 860], [840, 860], [820, 700], [780, 700]], 'fill="#3a3a40"') + rect(690, 850, 220, 16, 'rx="8" fill="#2c2c31"');
  b += tablet(470, 230, 660, 'welcome');
  return { w: W, h: H, svg: svgDoc(W, H, b, defs) };
}

function pantryScreens() {
  const W = 1600, H = 700;
  const defs = blurFilter('ph-sh', 12);
  let b = rect(0, 0, W, H, `fill="${U.bg}"`);
  ['welcome', 'id', 'queue'].forEach((k, i) => { b += tablet(60 + i * 510, 160, 460, k); });
  ['Welcome', 'Check in', 'Your number'].forEach((l, i) => { b += t(60 + i * 510, 120, `${i + 1}  ${l}`, 26, { weight: 600 }); });
  return { w: W, h: H, svg: svgDoc(W, H, b, defs) };
}

function pantryJourney() {
  const W = 1600, H = 1000;
  let b = rect(0, 0, W, H, 'fill="#fff"');
  const stages = ['Hears about it', 'Walks over', 'Checks in', 'Shops', 'Leaves'];
  const cw = 280, x0 = 160;
  stages.forEach((s, i) => { b += rect(x0 + i * cw, 150, cw - 12, 60, `rx="10" fill="${i === 2 ? '#7a3e9d' : '#f1e8f7'}"`) + t(x0 + i * cw + (cw - 12) / 2, 188, s, 20, { anchor: 'middle', weight: 600, fill: i === 2 ? '#fff' : U.ink }); });
  const rows = [['Doing', ['Friend mentions it', 'Finds the basement door', 'Fills a paper form', 'Picks food', 'Carries bags home']], ['Thinking', ['"Is it for me?"', '"Where is it?"', '"Everyone can see"', '"Can I take this?"', '"I can come back"']]];
  rows.forEach(([label, cells], r) => {
    const y = 250 + r * 120;
    b += t(40, y + 50, label, 18, { weight: 700, fill: U.grey });
    cells.forEach((c, i) => { b += rect(x0 + i * cw, y, cw - 12, 100, 'rx="10" fill="#f7f7f8"') + t(x0 + i * cw + 16, y + 56, c, 18); });
  });
  // Feelings curve.
  const yF = 560;
  b += t(40, yF + 110, 'Feeling', 18, { weight: 700, fill: U.grey }) + line(x0, yF + 110, x0 + 5 * cw - 12, yF + 110, `stroke="${U.line}" stroke-width="2" stroke-dasharray="6 6"`);
  const fv = [0.2, -0.3, -0.9, 0.3, 0.8];
  const P2 = fv.map((v, i) => [x0 + i * cw + (cw - 12) / 2, yF + 110 - v * 90]);
  b += `<path d="M${P2.map(([x, y]) => `${f1(x)} ${f1(y)}`).join(' L ')}" fill="none" stroke="#7a3e9d" stroke-width="4" stroke-linejoin="round"/>`;
  P2.forEach(([x, y], i) => { b += circle(x, y, 12, `fill="${fv[i] < 0 ? U.coral : '#7a3e9d'}"`); });
  b += rect(x0 + 2 * cw, 830, cw - 12, 100, `rx="10" fill="${U.coral}" opacity="0.15"`) + t(x0 + 2 * cw + 16, 870, 'Biggest drop: the paper', 17, { weight: 700 }) + t(x0 + 2 * cw + 16, 898, 'form in front of a line', 17);
  b += t(40, 80, 'Journey map: a first visit to the campus pantry', 30, { weight: 700 });
  return { w: W, h: H, svg: svgDoc(W, H, b) };
}

/** Study room booking, desktop 1440 × 900. */
function roomsScreen(kind) {
  const W = 1440, H = 900;
  let b = rect(0, 0, W, H, 'fill="#fff"');
  if (kind === 'before') {
    b += rect(0, 0, W, 70, 'fill="#5a6270"') + t(30, 44, 'LIBRARY ROOM RESERVATION SYSTEM v2.3', 20, { fill: '#fff', weight: 700 });
    b += t(30, 120, 'Select building:', 16) + rect(170, 100, 220, 30, 'fill="#fff" stroke="#999"') + t(180, 121, 'Main Library ▾', 15);
    b += t(420, 120, 'Date:', 16) + rect(470, 100, 160, 30, 'fill="#fff" stroke="#999"') + t(480, 121, '11/04/2026', 15);
    b += rect(660, 100, 100, 30, 'fill="#ddd" stroke="#999"') + t(710, 121, 'Search', 15, { anchor: 'middle' });
    const cols = ['Room', 'Cap.', '8:00', '8:30', '9:00', '9:30', '10:00', '10:30', '11:00', '11:30', '12:00', '12:30', '1:00', '1:30', '2:00'];
    cols.forEach((c, i) => { b += rect(30 + i * 92, 160, 92, 34, 'fill="#e4e4e4" stroke="#bbb"') + t(36 + i * 92, 183, c, 13, { weight: 700 }); });
    const r = rng(3);
    for (let row = 0; row < 18; row++) {
      for (let i = 0; i < cols.length; i++) {
        const busy = i > 1 && r() < 0.55;
        b += rect(30 + i * 92, 194 + row * 36, 92, 36, `fill="${busy ? '#f4c7c3' : '#fff'}" stroke="#ccc"`);
        b += t(36 + i * 92, 217 + row * 36, i === 0 ? `L${100 + row * 3}-${'ABC'[row % 3]}` : i === 1 ? `${2 + (row % 4) * 2}` : busy ? 'RESERVED' : 'open', 12, { fill: busy ? '#a33' : '#333' });
      }
    }
  } else {
    b += rect(0, 0, 240, H, `fill="${U.bg}"`) + t(30, 60, 'Book a room', 22, { weight: 700 });
    ['Today', 'My bookings', 'Quiet rooms', 'Group rooms'].forEach((l, i) => { b += rect(16, 100 + i * 48, 208, 40, `rx="10" fill="${i === 0 ? '#fff' : 'none'}"`) + t(32, 126 + i * 48, l, 16, { weight: i === 0 ? 600 : 400, fill: i === 0 ? U.ink : U.grey }); });
    b += t(280, 70, 'Wednesday, Nov 4', 30, { weight: 700 }) + pill(280, 92, 118, 32, U.teal, '4 people') + pill(408, 92, 118, 32, '#eef0f2', 'Whiteboard', U.ink) + pill(536, 92, 104, 32, '#eef0f2', 'Quiet', U.ink);
    const hours = ['9', '10', '11', '12', '1', '2', '3', '4', '5'];
    hours.forEach((h, i) => { b += t(420 + i * 110, 168, `${h}:00`, 13, { fill: U.grey }); b += line(420 + i * 110, 176, 420 + i * 110, 860, `stroke="${U.line}"`); });
    const rooms = ['Room 101 · 4 seats', 'Room 104 · 6 seats', 'Room 210 · 4 seats', 'Room 212 · 8 seats', 'Room 305 · 2 seats', 'Room 307 · 4 seats', 'Room 310 · 6 seats'];
    const r = rng(8);
    rooms.forEach((n, i) => {
      const y = 196 + i * 92;
      b += t(280, y + 40, n.split(' · ')[0], 16, { weight: 600 }) + t(280, y + 62, n.split(' · ')[1], 13, { fill: U.grey });
      let x = 420;
      while (x < 1400) {
        const w = 110 * (1 + Math.floor(r() * 3)), busy = r() < 0.45;
        const ww = Math.min(w, 1410 - x) - 6;
        if (ww > 20) b += rect(x + 3, y + 14, ww, 60, `rx="10" fill="${busy ? '#eef0f2' : U.mint}"`) + (busy ? '' : t(x + 16, y + 50, 'Free', 14, { fill: U.teal, weight: 700 }));
        x += w;
      }
    });
    b += rect(750, 288, 214, 60, `rx="10" fill="${U.teal}"`) + t(766, 324, 'Your pick · 11–1', 15, { fill: '#fff', weight: 700 });
  }
  return b;
}
function desktop(x, y, w, kind) {
  const k = w / 1440, id = `clip${++clipN}`;
  return rect(x - 2, y - 32, w + 4, 900 * k + 34, 'rx="10" fill="#dcdde1"') + circle(x + 16, y - 16, 5, 'fill="#ff6159"') + circle(x + 34, y - 16, 5, 'fill="#ffbd2e"') + circle(x + 52, y - 16, 5, 'fill="#28c941"') +
    `<clipPath id="${id}"><rect x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(900 * k)}"/></clipPath><g clip-path="url(#${id})"><svg x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="${f1(900 * k)}" viewBox="0 0 1440 900">${roomsScreen(kind)}</svg></g>`;
}

function roomsBeforeAfter() {
  const W = 1600, H = 760;
  let b = rect(0, 0, W, H, `fill="${U.bg}"`);
  b += desktop(60, 200, 700, 'before') + desktop(840, 200, 700, 'after');
  b += t(60, 100, 'Before', 30, { weight: 700, fill: U.grey }) + t(840, 100, 'After', 30, { weight: 700, fill: U.teal });
  b += t(60, 136, '18 rows, 15 columns, red means taken', 18, { fill: U.grey }) + t(840, 136, 'Only rooms that fit you, free time in green', 18, { fill: U.grey });
  return { w: W, h: H, svg: svgDoc(W, H, b) };
}

function roomsLaptop() {
  const W = 1600, H = 1050;
  const defs = blurFilter('ph-sh', 24) + `<linearGradient id="lb" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f3efe8"/><stop offset="1" stop-color="#ddd5c8"/></linearGradient>`;
  let b = rect(0, 0, W, H, 'fill="url(#lb)"');
  const x = 260, y = 150, w = 1080, k = w / 1440, h = 900 * k, id = `clip${++clipN}`;
  b += rect(x - 40, y + h + 40, w + 80, 40, 'fill="#000" opacity="0.25" filter="url(#ph-sh)"');
  b += rect(x - 26, y - 26, w + 52, h + 52, 'rx="26" fill="#1d1d21"');
  b += `<clipPath id="${id}"><rect x="${x}" y="${y}" width="${w}" height="${f1(h)}"/></clipPath><g clip-path="url(#${id})"><svg x="${x}" y="${y}" width="${w}" height="${f1(h)}" viewBox="0 0 1440 900">${roomsScreen('after')}</svg></g>`;
  b += `<path d="M${x - 140} ${f1(y + h + 26)} H ${x + w + 140} L ${x + w + 100} ${f1(y + h + 70)} H ${x - 100} Z" fill="#c9cbd0"/>` + rect(x + w / 2 - 90, y + h + 26, 180, 12, 'rx="6" fill="#a9abb1"');
  return { w: W, h: H, svg: svgDoc(W, H, b, defs) };
}

/* =====================================================================
   Content helpers
   ===================================================================== */

/** Said on every sample's About page, so nobody mistakes a sample for a real person. */
const SAMPLE_NOTE = (first) => `About this sample: ${first} is a made-up student, and every image here was drawn in code for Wallspace. Real sites are written and designed from a real student's own résumé and work.`;
const shot = (asset, kind, width, alt, caption) => ({ asset, alt, caption, kind, width });
const project = (p) => ({ group: '', kind: '', summary: '', tags: '', description: [], facts: [], note: '', processIntro: '', process: [], gallery: [], palette: [], hidden: false, ...p });
const base = (person, about) => ({
  version: 1,
  person: { location: '', school: '', intro: '', availability: '', publicEmail: '', links: [], portrait: '', heroImage: '', ...person },
  about: { greeting: '', bio: [], short: '', experience: [], education: [], skills: [], strengths: [], languages: [], resume: '', ...about },
  groups: [],
  projects: [],
  contact: { enabled: true, topics: ['A job or internship', 'A freelance project', 'Just saying hello'] },
  seo: { description: '' },
});

function maya() {
  const id = 'maya-torres';
  const img = makeImages(id);
  const model = img.add('levee-model', 0, 0, mayaModel(), 'photo');
  const plan = img.add('levee-plan', 0, 0, mayaPlan(), 'drawing');
  const section = img.add('levee-section', 0, 0, mayaSection(), 'drawing');
  const axo = img.add('levee-axo', 0, 0, mayaAxo(), 'drawing');
  const site = img.add('housing-site', 0, 0, mayaSitePlan(), 'drawing');
  const hAxo = img.add('housing-axo', 0, 0, mayaHousingAxo(), 'drawing');
  const elev = img.add('housing-elevation', 0, 0, mayaElevation(), 'drawing');
  const pav = img.add('pavilion', 0, 0, mayaPavilion(), 'photo');
  const joint = img.add('pavilion-joint', 0, 0, mayaJoint(), 'drawing');

  const c = base(
    {
      name: 'Maya Torres',
      headline: 'Architecture student',
      location: 'Sacramento, CA',
      school: 'Riverside State University (made-up)',
      intro: 'I design public buildings that sit lightly on their sites and make room for people to linger. Fourth-year architecture student, looking for a summer 2027 internship.',
      availability: 'Open to summer 2027 internships in architecture or landscape.',
      publicEmail: 'maya@example.com',
      links: [{ label: 'LinkedIn', url: 'https://www.linkedin.com/in/example' }, { label: 'Issuu', url: 'https://issuu.com/example' }],
      heroImage: model,
    },
    {
      greeting: "Hi, I'm Maya.",
      short: 'Fourth-year architecture student. I care about the edges of buildings, where the inside meets a street, a park or a river, and I like making models by hand before going to the computer.',
      bio: [
        'Fourth-year architecture student. I care about the edges of buildings, where the inside meets a street, a park or a river.',
        'I grew up near the delta, so a lot of my work deals with water and flooding. I like making chipboard models by hand before I go to the computer, and I draw a lot of sections.',
        'Outside studio I tutor first-years in the model shop and volunteer with a neighborhood tree-planting group.',
        SAMPLE_NOTE('Maya'),
      ],
      experience: [
        { when: 'Aug 2025 – Present', role: 'Model shop assistant', org: 'School of Architecture', place: 'Sacramento, CA', text: 'Run the laser cutter queue and teach first-years how to build site models safely.' },
        { when: 'Jun – Aug 2025', role: 'Summer intern', org: 'A small residential practice', place: 'Davis, CA', text: 'Drew permit sets for two house additions and built a presentation model.' },
      ],
      education: [{ what: 'B.Arch (5-year program)', where: 'Riverside State University', when: 'Expected 2028' }],
      skills: ['Rhino', 'Revit', 'Enscape', 'Illustrator', 'InDesign', 'Physical models', 'Hand drafting'],
      strengths: ['Sections', 'Site analysis'],
      languages: ['English', 'Spanish'],
    },
  );
  c.projects = [
    project({
      id: 'library-on-the-levee', title: 'Library on the Levee', kind: 'Public library',
      summary: 'A neighborhood library that rides the top of a flood levee and steps down to the river in a series of public terraces.',
      tags: 'Studio · 4th year · Civic',
      description: [
        'The brief asked for a branch library for a riverside neighborhood that is cut off from the water by a tall levee. Instead of building behind it, I put the library on top of it.',
        'Two volumes sit on the crest: a low bar for the open stacks and a taller reading room that catches north light through a scoop in the roof. Between them, the ground floor stays open so the levee path runs straight through the building.',
        'On the river side the building steps down in wide terraces that people can sit on. When the river floods, the lowest terraces go under water and the library stays dry.',
      ],
      facts: [{ label: 'Course', value: 'ARCH 401, comprehensive studio' }, { label: 'Year', value: 'Fall 2026' }, { label: 'Size', value: '1,900 m²' }, { label: 'Tools', value: 'Rhino, Revit, chipboard and basswood model' }],
      note: 'Student project for a studio course. The site is real; the library is not being built.',
      cover: [model],
      gallery: [
        shot(model, 'photo', 'full', 'A chipboard and white card model of a long library building sitting on a stepped levee beside a blue acrylic river, photographed from above.', 'Site model, 1:500, chipboard and card.'),
        shot(plan, 'drawing', 'full', 'Ground floor plan of the library showing the open stacks, café, core and a large reading room, with the levee path and river below.', 'Ground floor plan. The levee path runs through the commons.'),
        shot(section, 'drawing', 'full', 'Section drawing through the levee and the library, showing floor levels, the reading room roof scoop, terraces and flood levels.', 'Section A–A, with the 100-year flood line.'),
        shot(axo, 'drawing', 'half', 'Axonometric line drawing of the two building volumes on the levee, the reading room highlighted in terracotta.', 'Massing axonometric.'),
      ],
      palette: [{ hex: '#c4552d', name: 'Terracotta' }, { hex: '#9fb4bf', name: 'River' }, { hex: '#b89c70', name: 'Chipboard' }],
    }),
    project({
      id: 'maple-row', title: 'Maple Row Courtyard Housing', kind: 'Housing',
      summary: 'Twelve narrow family homes, each wrapped around its own small courtyard, on an ordinary suburban block.',
      tags: 'Studio · 3rd year · Housing',
      description: [
        'How many homes can fit on a block without anyone losing light or privacy? I tested a courtyard type: each home is U-shaped around a garden the size of a living room.',
        'Taller homes alternate with shorter ones so every courtyard gets afternoon sun. From the street the row reads as one brick wall with a rhythm of front doors.',
      ],
      facts: [{ label: 'Course', value: 'ARCH 302, housing studio' }, { label: 'Year', value: 'Spring 2026' }, { label: 'Homes', value: '12, two and three bedrooms' }, { label: 'Tools', value: 'Rhino, Illustrator' }],
      note: 'Student project.',
      cover: [hAxo],
      gallery: [
        shot(hAxo, 'drawing', 'full', 'Axonometric of twelve brick homes in two rows, each with a green courtyard and a tree.', 'The row from above.'),
        shot(site, 'drawing', 'half', 'Black and white figure-ground site plan showing the housing blocks and their courtyards between streets.', 'Figure-ground site plan.'),
        shot(elev, 'drawing', 'half', 'Street elevation of brick row houses with terracotta front doors, trees and people.', 'Street elevation.'),
      ],
      palette: [{ hex: '#c98a64', name: 'Brick' }, { hex: '#9bab84', name: 'Garden' }],
    }),
    project({
      id: 'timber-pavilion', title: 'Fin Pavilion', kind: 'Design-build',
      summary: 'A small timber pavilion of thirty fins, designed and built by our studio for a park, and made to be taken apart and moved.',
      tags: 'Design-build · Team of 9',
      description: [
        'Our design-build studio had one semester and a small budget to make a shade structure for a community garden. We designed thirty glulam fins that follow a curve and rise in the middle.',
        'I led the footing and connection details. Each fin bolts to a steel shoe on a reused precast block, so nothing is cast in place and the whole pavilion can move to a new site.',
      ],
      facts: [{ label: 'Course', value: 'Design-build studio' }, { label: 'Year', value: 'Summer 2026' }, { label: 'My role', value: 'Connection details, footing layout, build crew' }, { label: 'Team', value: '9 students and 2 faculty' }],
      cover: [pav],
      gallery: [
        shot(pav, 'photo', 'full', 'A curving row of tall timber fins standing on grass in a park, with people walking past.', 'Visualization of the pavilion in the garden.'),
        shot(joint, 'drawing', 'full', 'Construction detail of two timber fins bolted to steel plates on a concrete footing, with labels.', 'Detail 3: fin to footing.'),
      ],
      palette: [{ hex: '#c99560', name: 'Spruce' }],
    }),
  ];
  c.seo.description = 'Maya Torres, architecture student: a riverside library, courtyard housing and a timber pavilion.';
  c.design = {
    fonts: { display: 'big-shoulders', body: 'ibm-plex-sans', label: 'ibm-plex-mono' },
    type: { weight: 'bold', italic: false, case: 'upper', tracking: 'normal', scale: 'huge' },
    colors: { background: '#eceae4', surface: '#e3e0d8', text: '#1f2226', accent: '#c4552d' },
    layout: { hero: 'feature', work: 'rows', project: 'sidebar', nav: 'side', density: 'airy', corners: 'sharp', frame: 'mat', motif: 'grid' },
    rationale: 'Your work is drawn, so the site is set like a drawing sheet: a faint grid, tall condensed capitals that feel like signage, and plain mono labels like a title block. The terracotta comes from your library model. Each project gets a row so your sections can sit next to the story.',
    seed: 401,
  };
  return { id, title: 'Maya Torres · Architecture', blurb: 'Plans, sections and models, set like a drawing sheet.', images: img.list, content: c };
}


function felix() {
  const id = 'felix-osei';
  const img = makeImages(id);
  const poster = [0, 1, 2].map((i) => img.add(`night-poster-${i + 1}`, 0, 0, nightPoster(i), 'drawing'));
  const wall = img.add('night-wall', 0, 0, nightWall(), 'photo');
  const marks = img.add('night-marks', 0, 0, nightMarks(), 'drawing');
  const tote = img.add('night-tote', 0, 0, nightTote(), 'cutout');
  const spec = img.add('grotto-specimen', 0, 0, grottoSpecimen(), 'drawing');
  const cons = img.add('grotto-construction', 0, 0, grottoConstruction(), 'drawing');
  const use = img.add('grotto-in-use', 0, 0, grottoInUse(), 'drawing');
  const logo = img.add('coop-logo', 0, 0, coopLogo(), 'drawing');
  const stickers = img.add('coop-stickers', 0, 0, coopStickers(), 'cutout');
  const zine = [0, 1, 2].map((i) => img.add(`zine-${i + 1}`, 0, 0, zineCover(i), 'drawing'));

  const c = base(
    {
      name: 'Felix Osei',
      headline: 'Graphic designer, type nerd',
      location: 'Chicago, IL',
      school: 'Lakeshore College of Art & Design',
      intro: 'I make loud posters, small zines and identities for community projects. Third-year graphic design student. I drew my own typeface this year and now I see letters everywhere.',
      availability: 'Looking for a design internship for summer 2027. Also happy to make posters for your event.',
      publicEmail: 'felix@example.com',
      links: [{ label: 'Instagram', url: 'https://www.instagram.com/example' }, { label: 'Are.na', url: 'https://www.are.na/example' }],
      heroImage: wall,
    },
    {
      greeting: 'Hey! Felix here.',
      short: 'Third-year graphic design student. I like bold colour, simple shapes and design that works on a street corner. Most of my projects start as pencil drawings on grid paper.',
      bio: [
        'Third-year graphic design student. I like bold colour, simple shapes and design that works on a street corner.',
        'Most of my projects start as pencil drawings on grid paper, which is how my typeface Grotto happened. I volunteer at a bike co-op and run a small zine table at local markets.',
        SAMPLE_NOTE('Felix'),
      ],
      experience: [
        { when: 'Sep 2025 – Present', role: 'Volunteer designer', org: 'A community bike co-op', place: 'Chicago, IL', text: 'Designed the co-op identity, signs, stickers and a repair guide.' },
        { when: 'Summer 2025', role: 'Print shop assistant', org: 'Campus print studio', place: 'Chicago, IL', text: 'Ran the Risograph and helped students prepare files for print.' },
      ],
      education: [{ what: 'BFA Graphic Design', where: 'Lakeshore College of Art & Design', when: 'Expected 2028' }],
      skills: ['Illustrator', 'InDesign', 'Glyphs', 'Risograph', 'Screen printing', 'Figma'],
      strengths: ['Lettering', 'Colour'],
      languages: ['English', 'Twi'],
    },
  );
  c.groups = [
    { id: 'identity', label: 'Identity', intro: 'Logos and the systems around them, for events and community groups.' },
    { id: 'type', label: 'Type', intro: 'Letters I drew, and what they can do.' },
    { id: 'print', label: 'Print', intro: 'Posters, covers and things made on paper.' },
  ];
  c.projects = [
    project({
      id: 'night-market', title: 'Night Market', group: 'identity', kind: 'Event identity',
      summary: 'A bright identity for a summer night market: a moon with lanterns, three colourways and posters you can read from across the street.',
      tags: 'Identity · Posters · Merch',
      description: [
        'The brief was a made-up summer night market in a parking lot by the harbor. It needed to feel warm and a bit festive, and work on posters, a tote and social posts.',
        'The mark is a crescent moon with three lanterns hanging from it. Every poster swaps the same four colours around, so the series looks related but each week feels new.',
        'All of the lettering is set in Grotto, the typeface I drew in my type class, so the whole thing can be cut from vinyl for the market signs.',
      ],
      facts: [{ label: 'Course', value: 'GD 310, identity systems' }, { label: 'Year', value: 'Fall 2026' }, { label: 'Tools', value: 'Illustrator, Grotto' }],
      note: 'Class project for a made-up event.',
      cover: [poster[0]],
      gallery: [
        shot(wall, 'photo', 'full', 'Three Night Market posters in indigo, orange and pink taped to a concrete wall.', 'The poster series, in three colourways.'),
        shot(poster[0], 'drawing', 'half', 'Indigo poster with an orange crescent moon, pink lanterns and the words Night Market in blocky rounded letters.', 'Week one.'),
        shot(poster[1], 'drawing', 'half', 'Orange poster with a cream crescent moon and indigo lettering.', 'Week two.'),
        shot(marks, 'drawing', 'full', 'Six tiles showing the moon and lanterns mark in different colour combinations.', 'Mark and colours.'),
        shot(tote, 'cutout', 'half', 'A cream canvas tote bag printed with the Night Market mark in indigo and orange.', 'Tote bag.'),
        shot(poster[2], 'drawing', 'half', 'Pink poster with an indigo band holding the mark.', 'Week three.'),
      ],
      palette: [{ hex: F.indigo, name: 'Night' }, { hex: F.orange, name: 'Lantern' }, { hex: F.pink, name: 'Paper' }, { hex: F.cream, name: 'Moon' }],
    }),
    project({
      id: 'grotto', title: 'Grotto, a modular typeface', group: 'type', kind: 'Type design',
      summary: 'A display alphabet built from only nine shapes: a square, four quarter circles and four squares with a bite taken out.',
      tags: 'Type design · Specimen',
      description: [
        'Grotto started as a constraint in my type class: draw a full alphabet using only a grid and a compass. Every letter is five cells tall and every curve happens inside a single cell.',
        'The rules make it chunky and friendly, and very easy to reproduce: you can paint it on a wall with a stencil or cut it from vinyl. It has capitals, numbers and a few symbols.',
      ],
      facts: [{ label: 'Course', value: 'GD 320, type design' }, { label: 'Year', value: 'Spring 2026' }, { label: 'Characters', value: '40 so far' }, { label: 'Tools', value: 'Glyphs, grid paper' }],
      cover: [spec],
      gallery: [
        shot(spec, 'drawing', 'full', 'Type specimen poster with the word Grotto in large blocky letters on lime green, and the full alphabet and numbers below.', 'Specimen poster.'),
        shot(cons, 'drawing', 'full', 'Letters G, R, O and 8 on a visible grid, with quarter-circle cells in lime and bitten cells in blue, and a legend of the nine shapes.', 'Construction: the nine shapes.'),
        shot(use, 'drawing', 'full', 'Four coloured squares with the words Open, Loud, Soup and Zine set in Grotto.', 'Grotto in use.'),
      ],
      palette: [{ hex: F.lime, name: 'Lime' }, { hex: F.ink, name: 'Ink' }],
    }),
    project({
      id: 'bike-co-op', title: 'Riverside Bike Co-op', group: 'identity', kind: 'Identity',
      summary: 'A friendly identity for a volunteer-run bike repair shop: a wheel with a gear for a hub, stickers and shop signs.',
      tags: 'Identity · Volunteer',
      description: [
        'The co-op I volunteer at needed a logo that could be stamped, stickered and painted by volunteers without breaking. The wheel mark works in one colour at any size.',
        'The stickers paid for themselves: we sell them at the counter and they ended up on half the bikes in the neighborhood.',
      ],
      facts: [{ label: 'Type', value: 'Volunteer project' }, { label: 'Year', value: '2025–2026' }, { label: 'Tools', value: 'Illustrator, screen printing' }],
      note: 'The co-op in this sample is made up.',
      cover: [logo],
      gallery: [
        shot(logo, 'drawing', 'full', 'Green logo panel with a wheel whose hub is a gear, and the words Riverside Bike Co-op, plus two smaller lockups.', 'Logo and lockups.'),
        shot(stickers, 'cutout', 'full', 'Four die-cut stickers: a green wheel, a lime Ride On pill, an orange Fix It starburst and a black Co-op label.', 'Sticker sheet.'),
      ],
      palette: [{ hex: F.green, name: 'Co-op green' }, { hex: F.lime, name: 'Hi-vis' }],
    }),
    project({
      id: 'small-weather', title: 'Small Weather', group: 'print', kind: 'Book covers',
      summary: 'Covers for a series of three small poetry zines about weather, each built from one simple shape.',
      tags: 'Print · Risograph',
      description: [
        'Three pocket-size poetry zines that I printed on the Risograph. Each cover uses a single idea: a setting sun, lines of wind, a field of snow.',
        'The title stays in the same place on every cover so they read as a set on a table.',
      ],
      facts: [{ label: 'Course', value: 'Independent project' }, { label: 'Year', value: '2026' }, { label: 'Print', value: 'Risograph, 2 colours each' }],
      cover: zine,
      gallery: [
        shot(zine[0], 'drawing', 'third', 'Yellow cover with a red half sun above black stripes and the title Small Weather.', 'No. 1, Sun.'),
        shot(zine[1], 'drawing', 'third', 'Light blue cover with white and indigo wavy lines.', 'No. 2, Wind.'),
        shot(zine[2], 'drawing', 'third', 'Dark slate cover with a field of cream and pink dots.', 'No. 3, Snow.'),
      ],
    }),
  ];
  c.seo.description = 'Felix Osei, graphic design student: posters, identities and a modular typeface.';
  c.design = {
    fonts: { display: 'dela-gothic', body: 'manrope', label: 'space-mono' },
    type: { weight: 'regular', italic: false, case: 'upper', tracking: 'tight', scale: 'huge' },
    colors: { background: '#131313', surface: '#1d1d1d', text: '#f3efe6', accent: '#c6ff3d' },
    layout: { hero: 'name', work: 'masonry', project: 'magazine', nav: 'bar', density: 'compact', corners: 'sharp', frame: 'none', motif: 'numbers' },
    rationale: 'Your work is loud and colourful, so the site steps back to a near-black wall and lets the posters glow. Your name is set huge in a heavy, rounded face that echoes Grotto, with a hi-vis lime borrowed from your co-op stickers. Projects sit in loose columns at their natural shapes, like prints pinned up after a crit.',
    seed: 310,
  };
  return { id, title: 'Felix Osei · Graphic design', blurb: 'Posters, marks and a typeface, glowing on a dark wall.', images: img.list, content: c };
}


function priya() {
  const id = 'priya-nair';
  const img = makeImages(id);
  const hero = img.add('loop-hero', 0, 0, shuttleHero(), 'photo');
  const screens = img.add('loop-screens', 0, 0, shuttleScreens(), 'drawing');
  const wire = img.add('loop-wireframes', 0, 0, shuttleWire(), 'drawing');
  const flow = img.add('loop-flow', 0, 0, shuttleFlow(), 'drawing');
  const affinity = img.add('loop-research', 0, 0, shuttleAffinity(), 'drawing');
  const kiosk = img.add('pantry-kiosk', 0, 0, pantryKiosk(), 'photo');
  const kScreens = img.add('pantry-screens', 0, 0, pantryScreens(), 'drawing');
  const journey = img.add('pantry-journey', 0, 0, pantryJourney(), 'drawing');
  const ba = img.add('rooms-before-after', 0, 0, roomsBeforeAfter(), 'drawing');
  const laptop = img.add('rooms-laptop', 0, 0, roomsLaptop(), 'photo');

  const c = base(
    {
      name: 'Priya Nair',
      headline: 'UX and product design student',
      location: 'Minneapolis, MN',
      school: 'Northfield University',
      intro: 'I design apps and services for the small, annoying moments of student life: waiting for a bus, finding a room, asking for help. I start by listening and I test early.',
      availability: 'Looking for a product design internship for summer 2027.',
      publicEmail: 'priya@example.com',
      links: [{ label: 'LinkedIn', url: 'https://www.linkedin.com/in/example' }, { label: 'Read.cv', url: 'https://read.cv/example' }],
      heroImage: hero,
    },
    {
      greeting: "Hi, I'm Priya.",
      short: 'Third-year student in human-computer interaction with a minor in psychology. I like research that changes the design, and designs simple enough that nobody notices them.',
      bio: [
        'Third-year student in human-computer interaction with a minor in psychology. I like research that changes the design, and designs simple enough that nobody notices them.',
        'I have run interviews and usability tests for class projects and for two campus offices. I prototype in Figma and sometimes in code.',
        SAMPLE_NOTE('Priya'),
      ],
      experience: [
        { when: 'Jan 2026 – Present', role: 'UX research assistant', org: 'Campus HCI lab', place: 'Minneapolis, MN', text: 'Recruit participants, run usability sessions and write up findings for a study on accessible maps.' },
        { when: 'Summer 2025', role: 'Design volunteer', org: 'Campus food pantry', place: 'Minneapolis, MN', text: 'Redesigned the check-in process and built a kiosk prototype that the pantry now uses.' },
      ],
      education: [{ what: 'BS Human-Computer Interaction, minor in Psychology', where: 'Northfield University', when: 'Expected 2028' }],
      skills: ['Figma', 'User interviews', 'Usability testing', 'Prototyping', 'HTML and CSS', 'Miro'],
      strengths: ['Research synthesis', 'Accessible design'],
      languages: ['English', 'Malayalam', 'Hindi'],
    },
  );
  c.projects = [
    project({
      id: 'loop-shuttle-app', title: 'Loop: knowing when the bus will come', kind: 'Mobile app',
      summary: 'A campus shuttle app that answers one question fast: how many minutes until my bus, and when should I walk out the door?',
      tags: 'Research · Mobile · Class project',
      description: [
        'I interviewed 14 students who ride the campus shuttle. Almost everyone left early because they did not trust the posted times, and many had missed a bus while waiting inside to stay warm.',
        'So the app leads with one big number, the minutes until the next bus, and a live map. A stop page shows where the bus is right now, and you can ask to be buzzed when it is two stops away.',
        'I tested two rounds of wireframes and a clickable prototype with six students each. The biggest change from testing: I dropped a schedule screen that nobody opened.',
      ],
      facts: [{ label: 'Course', value: 'HCI 340, interaction design' }, { label: 'Year', value: 'Fall 2026' }, { label: 'My role', value: 'Research, design, prototype (solo)' }, { label: 'Tools', value: 'Figma, Miro' }],
      note: 'Class project. The shuttle routes are made up.',
      cover: [hero],
      gallery: [
        shot(hero, 'photo', 'full', 'Three phones on a mint green background showing a stop list, a live map and a stop detail screen of a shuttle app.', 'The three main screens.'),
        shot(screens, 'drawing', 'full', 'Three phone screens side by side: a map with the bus route, a list of nearby stops with minutes, and a stop page saying 4 min.', 'Map, stops and stop detail.'),
        shot(flow, 'drawing', 'full', 'A task flow diagram from opening the app to setting an alert, with two decision points.', 'Task flow.'),
      ],
      processIntro: 'Research first, then two rounds of wireframes tested with students at real bus stops.',
      process: [
        shot(affinity, 'drawing', 'full', 'Sticky notes grouped under four headings with quotes from interviews, and three key numbers below.', 'Affinity map from 14 interviews.'),
        shot(wire, 'drawing', 'full', 'Three grey wireframe phone screens on grid paper with handwritten notes in coral.', 'Round 2 wireframes.'),
      ],
      palette: [{ hex: U.teal, name: 'Loop teal' }, { hex: U.mint, name: 'Mint' }, { hex: U.gold, name: 'Gold Line' }],
    }),
    project({
      id: 'pantry-check-in', title: 'Pantry check-in kiosk', kind: 'Service design',
      summary: 'Replacing a paper sign-in sheet at the campus food pantry with a quick, private kiosk check-in.',
      tags: 'Service design · Tablet',
      description: [
        'The pantry asked students to write their name and ID on a clipboard at the door, in front of everyone in line. Volunteers told me people turned around and left.',
        'I mapped a first visit from start to finish, then designed a kiosk: tap your student card, get a number, and wait for a text. No names on paper, and it works in three languages.',
      ],
      facts: [{ label: 'Type', value: 'Volunteer project' }, { label: 'Year', value: 'Summer 2025' }, { label: 'My role', value: 'Research, journey map, kiosk design' }, { label: 'Tools', value: 'Figma, paper prototypes' }],
      cover: [kiosk],
      gallery: [
        shot(kiosk, 'photo', 'full', 'A tablet on a stand on a wooden counter showing a purple welcome screen with a Check in button, shelves of food behind.', 'The kiosk at the door.'),
        shot(kScreens, 'drawing', 'full', 'Three tablet screens: welcome, tap your student card, and your number is 4.', 'Check-in in three steps.'),
        shot(journey, 'drawing', 'full', 'A journey map with five stages of a first visit, what the student does and thinks, and a feeling curve that dips at check-in.', 'Journey map of a first visit.'),
      ],
      palette: [{ hex: '#7a3e9d', name: 'Pantry purple' }, { hex: '#f1e8f7', name: 'Lilac' }],
    }),
    project({
      id: 'study-room-booking', title: 'Study room booking, redesigned', kind: 'Web app redesign',
      summary: 'A clearer way to book a library study room: filter by group size and see free time at a glance.',
      tags: 'Redesign · Desktop',
      description: [
        'The old booking page showed every room and every half hour in one huge table. Students told me they gave up and just walked around looking for an empty room.',
        'My redesign starts from what you need (how many people, a whiteboard, quiet) and shows only rooms that fit, as a timeline with free time in green.',
      ],
      facts: [{ label: 'Course', value: 'HCI 220, usability' }, { label: 'Year', value: 'Spring 2026' }, { label: 'Team', value: '3 students' }, { label: 'My role', value: 'Usability tests, visual design' }],
      note: 'Concept work for a class. The library system shown is made up.',
      cover: [laptop],
      gallery: [
        shot(laptop, 'photo', 'full', 'A laptop showing a room booking timeline with free slots in mint green.', 'The new booking view.'),
        shot(ba, 'drawing', 'full', 'Side-by-side comparison of a dense red and white table and a clean timeline with green free slots.', 'Before and after.'),
      ],
    }),
  ];
  c.seo.description = 'Priya Nair, UX and product design student: a shuttle app, a food pantry kiosk and a room booking redesign.';
  c.design = {
    fonts: { display: 'instrument-serif', body: 'inter-tight', label: 'inter-tight' },
    type: { weight: 'regular', italic: true, case: 'as-typed', tracking: 'normal', scale: 'large' },
    colors: { background: '#f7f5f0', surface: '#efece4', text: '#1d1b26', accent: '#0e7c66' },
    layout: { hero: 'split', work: 'stack', project: 'classic', nav: 'centered', density: 'balanced', corners: 'round', frame: 'shadow', motif: 'dots' },
    rationale: 'Your projects are about calm, clear moments, so the site is calm too: warm off-white, soft rounded corners, and one project at a time with room to read. A tall italic serif gives your headings a human voice next to crisp interface text, and the teal comes from your Loop app.',
    seed: 340,
  };
  return { id, title: 'Priya Nair · UX and product', blurb: 'App screens and research, one calm project at a time.', images: img.list, content: c };
}

/* =====================================================================
   Daniel Okafor: mechanical engineering. CAD renders, a drawing, test
   data, a stress plot and a research poster.
   ===================================================================== */

const E = { paper: '#f3f5f8', ink: '#1b2230', blue: '#2546c9', steel: '#5d6672', alu: '#c3c8ce', dark: '#2b3038', rubber: '#1c1f24', orange: '#ff6a13', grid: '#d9dee6', mute: '#6b7380' };

/** A circle lying in a plane, as projected points: in the x–z plane (normal y) or the x–y plane (normal z). */
function ringPts(cam, c, r, plane = 'xz', n = 28) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const p = plane === 'xz' ? [c[0] + r * Math.cos(a), c[1], c[2] + r * Math.sin(a)] : [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a), c[2]];
    const [x, y] = cam.project(p);
    out.push([x, y]);
  }
  return out;
}

/** A dimension line with arrowheads and a label. */
function dimH(x1, x2, y, label, ink = E.ink) {
  const a = 9;
  return line(x1, y, x2, y, `stroke="${ink}" stroke-width="1.1"`) +
    poly([[x1, y], [x1 + a, y - 3.5], [x1 + a, y + 3.5]], `fill="${ink}"`) + poly([[x2, y], [x2 - a, y - 3.5], [x2 - a, y + 3.5]], `fill="${ink}"`) +
    text((x1 + x2) / 2, y - 9, label, { size: 15, fill: ink, family: MONO, anchor: 'middle' });
}
function dimV(x, y1, y2, label, ink = E.ink) {
  const a = 9;
  return line(x, y1, x, y2, `stroke="${ink}" stroke-width="1.1"`) +
    poly([[x, y1], [x - 3.5, y1 + a], [x + 3.5, y1 + a]], `fill="${ink}"`) + poly([[x, y2], [x - 3.5, y2 - a], [x + 3.5, y2 - a]], `fill="${ink}"`) +
    text(x - 12, (y1 + y2) / 2, label, { size: 15, fill: ink, family: MONO, anchor: 'middle', rotate: -90 });
}

/** The cart, in world units of centimetres. Wheel clusters are three wheels on a turning arm. */
const CART = { len: [-40, 40], width: 22, deckZ: [18, 22], bin: [-34, 30, 22, 52], handleX: [34, 37], handleTop: 82, clusters: [-26, 26], hub: 11, arm: 7, wheel: 4 };

function cartRender() {
  const W = 1600, H = 1067;
  const cam = camera({ W, H, pos: [-150, 125, 95], target: [2, 0, 30], f: 1650, shift: [0, 40] });
  const light = norm([-0.4, 0.7, 1.2]);
  const sh = { dir: [-0.4, 0.7, 1.2], color: '#20242b', opacity: 0.25, filter: 'soft' };
  const C = CART, w = C.width;
  const solids = [
    box(C.len[0], -w, C.deckZ[0], C.len[1], w, C.deckZ[1], { fill: E.dark, shade: true, ambient: 0.5 }),
    box(C.bin[0], -w + 4, C.bin[2], C.bin[1], w - 4, C.bin[3], { fill: E.blue, shade: true, ambient: 0.55 }),
    box(C.bin[0] - 1, -w + 3, C.bin[3], C.bin[1] + 1, w - 3, C.bin[3] + 2, { fill: E.dark, shade: true, ambient: 0.5 }),
    box(C.handleX[0], -16, C.deckZ[1], C.handleX[1], -13, C.handleTop, { fill: E.alu, shade: true }),
    box(C.handleX[0], 13, C.deckZ[1], C.handleX[1], 16, C.handleTop, { fill: E.alu, shade: true }),
    box(C.handleX[0] - 0.5, -17, C.handleTop - 4, C.handleX[1] + 0.5, 17, C.handleTop, { fill: E.rubber, shade: true, ambient: 0.6 }),
    box(C.len[0] + 6, -w - 2, 6, C.len[1] - 6, -w, C.deckZ[0], { fill: E.steel, shade: true }),
    box(C.len[0] + 6, w, 6, C.len[1] - 6, w + 2, C.deckZ[0], { fill: E.steel, shade: true }),
  ];
  // Wheel clusters on both sides, drawn as flat discs in the side planes, sorted with the solids.
  const extra = [];
  for (const side of [-1, 1]) for (const cx of C.clusters) {
    const y = side * (w + 4);
    const hub = [cx, y, C.hub];
    const wheels = [-90, 30, 150].map((deg) => [cx + C.arm * Math.cos((deg * Math.PI) / 180), y, C.hub + C.arm * Math.sin((deg * Math.PI) / 180)]);
    let svg = poly(wheels.map((p) => cam.project(p)).map(([x, yy]) => [x, yy]), `fill="${E.steel}" stroke="${E.dark}" stroke-width="2" stroke-linejoin="round"`);
    for (const wc of wheels) {
      svg += poly(ringPts(cam, wc, C.wheel), `fill="${E.rubber}"`) + poly(ringPts(cam, wc, C.wheel * 0.45), `fill="${E.alu}"`);
    }
    svg += poly(ringPts(cam, hub, 1.6), `fill="${E.orange}"`);
    extra.push({ depth: cam.depth(hub) - (side > 0 ? 6 : -6), svg });
  }
  // A plain studio floor with a step behind the cart, so it reads as a stair machine.
  const step = [box(55, -60, 0, 120, 60, 18, { fill: '#d4d9e0', shade: true, ambient: 0.75, noShadow: true }), box(90, -60, 18, 120, 60, 36, { fill: '#d4d9e0', shade: true, ambient: 0.75, noShadow: true })];
  const defs = backdrop(W, H, '#e6e9ee', '#c9ced6') + blurFilter('soft', 7) + vignette('vig', 0.22) + grainFilter('grain', 0.05);
  const body = rect(0, 0, W, H, 'fill="url(#bd)"') + rect(0, 0, W, H, 'fill="url(#spot)"') +
    drawSolids(cam, step, { light }) + drawSolids(cam, solids, { light, shadow: sh, extra }) +
    rect(0, 0, W, H, 'fill="url(#vig)"') + grain(W, H);
  return { w: W, h: H, svg: svgDoc(W, H, body, defs) };
}

function cartDrawing() {
  const W = 1600, H = 1000, s = 7;
  const X = (x) => 330 + (x - CART.len[0]) * s, Z = (z) => 780 - z * s;
  const C = CART;
  let b = rect(0, 0, W, H, `fill="#fbfcfd"`);
  for (let gx = 40; gx < W; gx += 40) b += line(gx, 0, gx, H, `stroke="${E.grid}" stroke-width="0.6"`);
  for (let gy = 40; gy < H; gy += 40) b += line(0, gy, W, gy, `stroke="${E.grid}" stroke-width="0.6"`);
  const ink = E.ink, st = `stroke="${ink}" stroke-width="2.2" fill="#fbfcfd"`;
  // Stairs it climbs, dashed, to the right.
  let sx = X(C.len[1]) + 60, sz = Z(0);
  const stairs = [[sx, sz]];
  for (let k = 0; k < 3; k++) { stairs.push([sx, sz - 18 * s]); sx += 28 * s; sz -= 18 * s; stairs.push([sx, sz]); }
  b += polyline(stairs, `stroke="${E.mute}" stroke-width="1.6" stroke-dasharray="8 6"`);
  b += line(X(C.len[0]) - 60, Z(0), X(C.len[1]) + 60, Z(0), `stroke="${ink}" stroke-width="1.4"`);
  // Body.
  b += rect(X(C.len[0]), Z(C.deckZ[1]), (C.len[1] - C.len[0]) * s, (C.deckZ[1] - C.deckZ[0]) * s, st);
  b += rect(X(C.bin[0]), Z(C.bin[3]), (C.bin[1] - C.bin[0]) * s, (C.bin[3] - C.bin[2]) * s, st);
  b += rect(X(C.handleX[0]), Z(C.handleTop), (C.handleX[1] - C.handleX[0]) * s, (C.handleTop - C.deckZ[1]) * s, st);
  b += rect(X(C.len[0] + 6), Z(C.deckZ[0]), (C.len[1] - C.len[0] - 12) * s, (C.deckZ[0] - 6) * s, `stroke="${ink}" stroke-width="1.4" fill="none"`);
  for (const cx of C.clusters) {
    const pts3 = [-90, 30, 150].map((deg) => [X(cx + C.arm * Math.cos((deg * Math.PI) / 180)), Z(C.hub + C.arm * Math.sin((deg * Math.PI) / 180))]);
    b += poly(pts3, `stroke="${ink}" stroke-width="1.6" fill="none"`);
    for (const [px, py] of pts3) b += circle(px, py, C.wheel * s, `stroke="${ink}" stroke-width="2.2" fill="#fbfcfd"`) + circle(px, py, 1.6 * s, `stroke="${ink}" stroke-width="1.2" fill="none"`);
    b += circle(X(cx), Z(C.hub), 1.3 * s, `fill="${ink}"`);
    b += line(X(cx), Z(C.hub) - 16, X(cx), Z(C.hub) + 16, `stroke="${E.blue}" stroke-width="0.9" stroke-dasharray="10 4 2 4"`) + line(X(cx) - 16, Z(C.hub), X(cx) + 16, Z(C.hub), `stroke="${E.blue}" stroke-width="0.9" stroke-dasharray="10 4 2 4"`);
  }
  // Dimensions (mm).
  b += dimH(X(C.len[0]), X(C.len[1]), Z(0) + 70, '800');
  b += dimH(X(C.clusters[0]), X(C.clusters[1]), Z(0) + 36, '520');
  b += dimV(X(C.len[0]) - 50, Z(C.handleTop), Z(0), '820');
  b += dimV(X(C.len[1]) + 60 + 28 * s + 30, Z(18), Z(0), '180 MAX');
  // Callouts.
  const call = (x, y, tx, ty, n) => line(x, y, tx, ty, `stroke="${E.blue}" stroke-width="1.2"`) + circle(tx, ty, 15, `fill="#fbfcfd" stroke="${E.blue}" stroke-width="1.6"`) + text(tx, ty + 5, n, { size: 15, fill: E.blue, family: MONO, anchor: 'middle', weight: 600 });
  b += call(X(-10), Z(40), X(-10) - 40, Z(70), '1') + call(X(C.clusters[1]), Z(C.hub), X(C.clusters[1]) + 30, Z(-8) + 40, '2') + call(X(C.handleX[1]), Z(70), X(C.handleX[1]) + 70, Z(86), '3');
  const parts = [['1', 'CARGO BIN, HDPE, 40 L'], ['2', 'TRI-WHEEL CLUSTER ×4, 6061-T6'], ['3', 'HANDLE, 25 × 25 AL TUBE'], ['4', 'DRIVE: 2 × 24 V GEARMOTOR, 90 RPM']];
  parts.forEach(([n, label], i) => { b += text(1130, 150 + i * 34, `${n}  ${label}`, { size: 16, fill: ink, family: MONO }); });
  b += rect(1110, 112, 430, 4 * 34 + 26, `fill="none" stroke="${ink}" stroke-width="1.2"`);
  b += text(60, 80, 'GENERAL ARRANGEMENT — SIDE VIEW', { size: 28, family: SANS, weight: 700, fill: ink, spacing: 0.5 });
  b += text(60, 112, 'Dimensions in mm. Climbs steps up to 180 mm with a 25 kg load.', { size: 17, family: SANS, fill: ink, opacity: 0.7 });
  b += titleBlock(W, H, 'STAIRCART — GA-001 — SCALE 1:10 — REV C', 'D. OKAFOR · ME 495 SENIOR DESIGN', { ink });
  return { w: W, h: H, svg: svgDoc(W, H, b) };
}

/** A line chart on a white sheet. series: [{ label, color, pts: [[x, y]], dash? }] */
function chart(W, H, { title, sub, xLabel, yLabel, xMax, yMax, xStep, yStep, series, notes = [] }) {
  const L = 140, R = W - 60, T = 170, B = H - 120;
  const px = (x) => L + (x / xMax) * (R - L), py = (y) => B - (y / yMax) * (B - T);
  let b = rect(0, 0, W, H, 'fill="#ffffff"');
  b += text(60, 72, title, { size: 30, family: SANS, weight: 700, fill: E.ink });
  b += text(60, 106, sub, { size: 17, family: SANS, fill: E.ink, opacity: 0.65 });
  for (let x = 0; x <= xMax + 1e-9; x += xStep) {
    b += line(px(x), T, px(x), B, `stroke="${E.grid}" stroke-width="1"`) + text(px(x), B + 28, `${Math.round(x * 10) / 10}`, { size: 15, family: MONO, fill: E.mute, anchor: 'middle' });
  }
  for (let y = 0; y <= yMax + 1e-9; y += yStep) {
    b += line(L, py(y), R, py(y), `stroke="${E.grid}" stroke-width="1"`) + text(L - 14, py(y) + 5, `${Math.round(y * 100) / 100}`, { size: 15, family: MONO, fill: E.mute, anchor: 'end' });
  }
  b += line(L, B, R, B, `stroke="${E.ink}" stroke-width="1.6"`) + line(L, T, L, B, `stroke="${E.ink}" stroke-width="1.6"`);
  b += text((L + R) / 2, H - 50, xLabel, { size: 17, family: SANS, fill: E.ink, anchor: 'middle' });
  b += text(58, (T + B) / 2, yLabel, { size: 17, family: SANS, fill: E.ink, anchor: 'middle', rotate: -90 });
  series.forEach((s, i) => {
    b += polyline(s.pts.map(([x, y]) => [px(x), py(y)]), `stroke="${s.color}" stroke-width="${s.width ?? 3}" stroke-linejoin="round"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}`);
    if (s.dots) for (const [x, y] of s.pts) b += circle(px(x), py(y), 6, `fill="#fff" stroke="${s.color}" stroke-width="3"`);
    const ly = T - 34 + i * 0;
    const lx = R - 360 + i * 190;
    b += line(lx, ly, lx + 36, ly, `stroke="${s.color}" stroke-width="4"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}`) + text(lx + 46, ly + 6, s.label, { size: 16, family: SANS, fill: E.ink });
  });
  for (const n of notes) b += text(px(n.x), py(n.y), n.text, { size: 15, family: SANS, fill: n.color ?? E.ink, anchor: n.anchor ?? 'start', weight: 600 });
  return b;
}

function cartTest() {
  const W = 1600, H = 900;
  const r = rng(495);
  const series = [{ label: 'Prototype v1', color: E.orange, k: 1, base: 6 }, { label: 'v2 (new gearing)', color: E.blue, k: 0.62, base: 5 }].map((s) => {
    const pts = [];
    for (let t = 0; t <= 40; t += 0.25) {
      const phase = (t % 3.3) / 3.3;
      const peak = phase < 0.35 ? Math.sin((phase / 0.35) * Math.PI) : 0;
      pts.push([t, s.base + peak * 22 * s.k + (r() - 0.5) * 1.4]);
    }
    return { label: s.label, color: s.color, pts, width: 2.4 };
  });
  const body = chart(W, H, {
    title: 'Motor current while climbing 12 steps', sub: 'Bench test, 25 kg load, 24 V supply. Each spike is one step.',
    xLabel: 'Time (s)', yLabel: 'Current per motor (A)', xMax: 40, yMax: 32, xStep: 5, yStep: 8, series,
    notes: [{ x: 26.5, y: 30, text: 'v1 peak 28 A: driver cut out twice', color: E.orange }, { x: 26.5, y: 21.5, text: 'v2 peak 18 A, no cut-outs', color: E.blue }],
  });
  return { w: W, h: H, svg: svgDoc(W, H, body) };
}

/** The front upright's outline, in centimetres, counter-clockwise seen from above. */
const UPRIGHT = [[-6, -24], [6, -24], [9, -7], [17, -3], [17, 5], [9, 9], [6, 26], [-6, 26], [-9, 9], [-15, 5], [-15, -3], [-9, -7]];

function uprightRender() {
  const W = 1600, H = 1067;
  const cam = camera({ W, H, pos: [-55, -78, 92], target: [0, 1, 3], f: 2500, shift: [0, 10] });
  const light = norm([-0.3, -0.6, 1.2]);
  const sh = { dir: [-0.3, -0.6, 1.2], color: '#0c0d10', opacity: 0.45, filter: 'soft' };
  const style = { fill: '#b9bfc7', shade: true, ambient: 0.5 };
  const plate = prism(UPRIGHT, 0, 4, style);
  const ring = (r, n = 24) => Array.from({ length: n }, (_, i) => [r * Math.cos((i / n) * Math.PI * 2), r * Math.sin((i / n) * Math.PI * 2)]);
  const boss = prism(ring(7.5), 4, 9, style);
  let body = rect(0, 0, W, H, 'fill="url(#bd)"') + rect(0, 0, W, H, 'fill="url(#spot)"');
  body += drawSolids(cam, [plate], { light, shadow: sh });
  for (const [x, y, r] of [[0, -20, 1.6], [0, 22, 1.6], [-12.5, 1, 1.4], [14.5, 1, 1.4]]) body += poly(ringPts(cam, [x, y, 4.01], r, 'xy'), 'fill="#15171b"');
  body += drawSolids(cam, [boss], { light });
  body += poly(ringPts(cam, [0, 0, 9.01], 4.2, 'xy'), 'fill="#15171b"') + polyline([...ringPts(cam, [0, 0, 9.01], 7.5, 'xy'), ringPts(cam, [0, 0, 9.01], 7.5, 'xy')[0]], 'stroke="#eef1f4" stroke-width="2" opacity="0.6"');
  // Machining marks on the top face: faint concentric passes.
  for (let k = 1; k < 6; k++) body += polyline([...ringPts(cam, [0, 0, 4.01], 8 + k * 2.2, 'xy', 40)], `stroke="#ffffff" stroke-width="0.8" opacity="0.12"`);
  const defs = backdrop(W, H, '#23262c', '#3a3e46') + blurFilter('soft', 8) + vignette('vig', 0.45) + grainFilter('grain', 0.06);
  body += rect(0, 0, W, H, 'fill="url(#vig)"') + grain(W, H);
  return { w: W, h: H, svg: svgDoc(W, H, body, defs) };
}

function uprightFea() {
  const W = 1600, H = 1000, s = 13, cx = 600, cy = 540;
  const P = (x, y) => [cx + x * s, cy - y * s];
  const outline = UPRIGHT.map(([x, y]) => P(x, y));
  let b = rect(0, 0, W, H, 'fill="#ffffff"');
  const defs = `<clipPath id="part"><polygon points="${pts(outline)}"/></clipPath>` + blurFilter('fea', 34) +
    `<linearGradient id="scale" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#1d3fd6"/><stop offset="0.25" stop-color="#18b7d9"/><stop offset="0.5" stop-color="#3fcf58"/><stop offset="0.75" stop-color="#f2d22e"/><stop offset="1" stop-color="#e5321f"/></linearGradient>`;
  let field = rect(0, 0, W, H, 'fill="#1d3fd6"');
  const blobs = [[[0, 0], 9, '#18b7d9'], [[-12, 1], 5, '#3fcf58'], [[14, 1], 5.5, '#3fcf58'], [[8.6, -6], 3.8, '#f2d22e'], [[8.4, 8.2], 3.5, '#f2d22e'], [[9.2, -6.6], 2.6, '#e5321f'], [[0, -21], 4, '#18b7d9'], [[0, 23], 4, '#18b7d9']];
  for (const [[x, y], r, c] of blobs) { const [X, Y] = P(x, y); field += circle(X, Y, r * s, `fill="${c}"`); }
  b += `<g clip-path="url(#part)"><g filter="url(#fea)">${field}</g>`;
  // The mesh: thin white lines in two directions.
  for (let k = -60; k < 60; k++) b += line(cx + k * 14 - 600, 0, cx + k * 14 + 600, H, 'stroke="#ffffff" stroke-width="0.6" opacity="0.35"') + line(0, cy + k * 14, W, cy + k * 14, 'stroke="#ffffff" stroke-width="0.6" opacity="0.35"');
  b += '</g>';
  b += poly(outline, `fill="none" stroke="${E.ink}" stroke-width="2.2"`);
  for (const [x, y, r] of [[0, 0, 4.2], [0, -20, 1.6], [0, 22, 1.6], [-12.5, 1, 1.4], [14.5, 1, 1.4]]) { const [X, Y] = P(x, y); b += circle(X, Y, r * s, `fill="#ffffff" stroke="${E.ink}" stroke-width="1.8"`); }
  // Loads and supports.
  const arrow = (x, y, dx, dy, label) => { const [X, Y] = P(x, y); const X2 = X + dx, Y2 = Y + dy; return line(X2, Y2, X, Y, `stroke="${E.ink}" stroke-width="3"`) + poly([[X, Y], [X - Math.sign(dx || 1) * 0 - dy * 0.12 + (dx ? -Math.sign(dx) * 16 : -7), Y + (dy ? -Math.sign(dy) * 16 : -7)], [X + (dx ? -Math.sign(dx) * 16 : 7), Y + (dy ? -Math.sign(dy) * 16 : 7)]], `fill="${E.ink}"`) + text(X2 + (dx > 0 ? 10 : dx < 0 ? -10 : 0), Y2 + (dy > 0 ? 24 : -12), label, { size: 16, fill: E.ink, family: MONO, anchor: dx > 0 ? 'start' : dx < 0 ? 'end' : 'middle' }); };
  b += arrow(14.5, 1, 110, 0, 'CALIPER 4.1 kN') + arrow(0, 22, 0, -90, 'UPPER BALL JOINT 2.6 kN') + arrow(0, -20, 0, 58, 'LOWER 3.4 kN');
  // Legend.
  b += rect(1220, 260, 34, 460, 'fill="url(#scale)" stroke="#1b2230" stroke-width="1"');
  [0, 50, 100, 150, 200].forEach((v, i) => { const y = 720 - (i / 4) * 460; b += line(1254, y, 1264, y, `stroke="${E.ink}" stroke-width="1.2"`) + text(1272, y + 5, `${v}`, { size: 15, family: MONO, fill: E.ink }); });
  b += text(1220, 238, 'VON MISES STRESS (MPa)', { size: 15, family: MONO, fill: E.ink, spacing: 0.5 });
  b += text(60, 80, 'FEA: COMBINED BRAKING + CORNERING', { size: 28, family: SANS, weight: 700, fill: E.ink, spacing: 0.5 });
  b += text(60, 112, 'Peak 186 MPa at the caliper mount. Safety factor 1.6 against yield (7075-T6).', { size: 17, family: SANS, fill: E.ink, opacity: 0.7 });
  b += titleBlock(W, H, 'FRONT UPRIGHT — FEA LOAD CASE 3 — MESH 2 mm TET', 'D. OKAFOR · WESTBROOK RACING', { ink: E.ink });
  return { w: W, h: H, svg: svgDoc(W, H, b, defs) };
}

function finsRender() {
  const W = 1600, H = 1067;
  const cam = camera({ W, H, pos: [-70, -95, 70], target: [0, 0, 10], f: 1900, shift: [0, 30] });
  const light = norm([-0.5, -0.4, 1.1]);
  const sh = { dir: [-0.5, -0.4, 1.1], color: '#2a2d33', opacity: 0.3, filter: 'soft' };
  const alu = { fill: '#c8cdd3', shade: true, ambient: 0.48 };
  const solids = [box(-26, -18, 0, 26, 18, 4, alu)];
  for (let k = 0; k < 9; k++) { const x = -25 + k * 6.1; solids.push(box(x, -18, 4, x + 1.3, 18, 24, alu)); }
  // A thermocouple wire taped to the top of one fin.
  const defs = backdrop(W, H, '#eef0f3', '#cfd4db') + blurFilter('soft', 6) + vignette('vig', 0.2) + grainFilter('grain', 0.05);
  let body = rect(0, 0, W, H, 'fill="url(#bd)"') + rect(0, 0, W, H, 'fill="url(#spot)"');
  body += drawSolids(cam, solids, { light, shadow: sh });
  const t0 = cam.project([20, 10, 24.2]);
  body += `<path d="M${f1(t0[0])} ${f1(t0[1])} C ${f1(t0[0] + 140)} ${f1(t0[1] - 160)}, ${f1(t0[0] + 320)} ${f1(t0[1] - 40)}, ${W + 20} ${f1(t0[1] - 120)}" fill="none" stroke="#c8402a" stroke-width="5"/>` + circle(t0[0], t0[1], 7, 'fill="#c8402a"');
  body += rect(0, 0, W, H, 'fill="url(#vig)"') + grain(W, H);
  return { w: W, h: H, svg: svgDoc(W, H, body, defs) };
}

function finsPoster() {
  const W = 1200, H = 1600;
  let b = rect(0, 0, W, H, 'fill="#ffffff"');
  b += rect(0, 0, W, 210, `fill="${E.blue}"`);
  b += text(60, 92, 'Plate fins or pin fins?', { size: 54, family: SANS, weight: 800, fill: '#ffffff' });
  b += text(60, 140, 'Cooling a small heat sink when there is almost no airflow', { size: 26, family: SANS, fill: '#ffffff', opacity: 0.9 });
  b += text(60, 182, 'D. OKAFOR · R. PATEL · PROF. L. MORENO   —   THERMAL SYSTEMS LAB, WESTBROOK INSTITUTE OF TECHNOLOGY', { size: 15, family: MONO, fill: '#ffffff', opacity: 0.85, spacing: 0.4 });
  const col = (x, y, w, title, lines) => {
    let o = text(x, y, title.toUpperCase(), { size: 18, family: MONO, weight: 600, fill: E.blue, spacing: 1 }) + line(x, y + 12, x + w, y + 12, `stroke="${E.blue}" stroke-width="2"`);
    lines.forEach((l, i) => { o += text(x, y + 46 + i * 27, l, { size: 18, family: SANS, fill: E.ink }); });
    return o;
  };
  b += col(60, 280, 520, 'Question', ['Small sealed electronics boxes get very little', 'airflow. Which fin shape keeps a 20 W part', 'coolest at 0.2 to 1.5 m/s?']);
  b += col(620, 280, 520, 'Method', ['Two aluminium heat sinks, same base and mass.', 'Wind tunnel at 5 speeds, 20 W heater,', '4 thermocouples. 3 runs each, plus CFD.']);
  // Set-up sketch.
  b += rect(60, 440, 1080, 300, `fill="${E.paper}" stroke="${E.grid}"`);
  b += text(80, 470, 'TEST SET-UP', { size: 15, family: MONO, fill: E.mute, spacing: 1 });
  b += rect(160, 540, 700, 150, `fill="none" stroke="${E.ink}" stroke-width="2"`) + text(510, 720, 'wind tunnel section, 150 × 150 mm', { size: 15, family: MONO, fill: E.mute, anchor: 'middle' });
  for (let k = 0; k < 5; k++) b += line(180, 570 + k * 25, 300, 570 + k * 25, `stroke="${E.blue}" stroke-width="2"`) + poly([[300, 570 + k * 25], [290, 565 + k * 25], [290, 575 + k * 25]], `fill="${E.blue}"`);
  b += rect(450, 640, 160, 16, `fill="${E.steel}"`);
  for (let k = 0; k < 8; k++) b += rect(456 + k * 19, 590, 6, 50, `fill="${E.steel}"`);
  b += rect(450, 656, 160, 12, `fill="${E.orange}"`) + text(630, 668, '20 W heater', { size: 15, family: SANS, fill: E.ink });
  b += text(940, 600, 'T1–T4', { size: 18, family: MONO, fill: '#c8402a' }) + line(930, 595, 600, 650, 'stroke="#c8402a" stroke-width="1.5"');
  // Results chart.
  const speeds = [0.2, 0.5, 0.8, 1.1, 1.5];
  const plate = [3.9, 2.6, 2.0, 1.7, 1.45], pin = [4.4, 2.7, 1.9, 1.5, 1.25];
  const chartSvg = chart(1080, 520, {
    title: 'Results', sub: 'Thermal resistance, lower is better. Mean of 3 runs.', xLabel: 'Air speed (m/s)', yLabel: 'R (K/W)',
    xMax: 1.6, yMax: 5, xStep: 0.4, yStep: 1,
    series: [{ label: 'Plate fins', color: E.blue, pts: speeds.map((v, i) => [v, plate[i]]), dots: true }, { label: 'Pin fins', color: E.orange, pts: speeds.map((v, i) => [v, pin[i]]), dots: true, dash: '10 6' }],
    notes: [{ x: 0.62, y: 4.2, text: 'Below 0.6 m/s plate fins win', color: E.ink }],
  });
  b += `<g transform="translate(60 780)">${chartSvg}</g>`;
  b += col(60, 1360, 520, 'Takeaway', ['Below about 0.6 m/s, plate fins run up to 11%', 'cooler: pins block the little air there is.', 'Above 0.8 m/s, pin fins win by up to 14%.']);
  b += col(620, 1360, 520, 'Next', ['Test a hybrid: plates at the inlet,', 'pins at the outlet. CFD says 6% better', 'than either at 0.5 m/s.']);
  b += text(60, 1560, 'Undergraduate Research Day, 2026 (made-up)', { size: 15, family: MONO, fill: E.mute });
  return { w: W, h: H, svg: svgDoc(W, H, b) };
}

function daniel() {
  const id = 'daniel-okafor';
  const img = makeImages(id);
  const cart = img.add('staircart-render', 0, 0, cartRender(), 'photo');
  const ga = img.add('staircart-drawing', 0, 0, cartDrawing(), 'drawing');
  const test = img.add('staircart-test', 0, 0, cartTest(), 'drawing');
  const upright = img.add('upright-render', 0, 0, uprightRender(), 'photo');
  const fea = img.add('upright-fea', 0, 0, uprightFea(), 'drawing');
  const fins = img.add('fins-render', 0, 0, finsRender(), 'photo');
  const poster = img.add('fins-poster', 0, 0, finsPoster(), 'drawing');

  const c = base(
    {
      name: 'Daniel Okafor',
      headline: 'Mechanical engineering student',
      location: 'Columbus, OH',
      school: 'Westbrook Institute of Technology',
      intro: 'I design machines that have to work outside the lab, then test them until the numbers agree.',
      availability: 'Looking for a mechanical design co-op or internship for summer 2027.',
      publicEmail: 'daniel@example.com',
      links: [{ label: 'LinkedIn', url: 'https://www.linkedin.com/in/example' }, { label: 'GitHub', url: 'https://github.com/example' }],
      heroImage: cart,
    },
    {
      greeting: "Hi, I'm Daniel.",
      short: 'Fourth-year mechanical engineering student. I like design problems with a test at the end: a cart that climbs stairs, a race car part that survives hard braking, anything that gets hot.',
      bio: [
        'Fourth-year mechanical engineering student. I like design problems with a test at the end: mechanisms, structures and anything that gets hot.',
        'I lead the suspension group on our Formula SAE team, spent a summer on a heat transfer research project, and machine most of my own prototypes.',
        SAMPLE_NOTE('Daniel'),
      ],
      experience: [
        { when: 'Aug 2025 – Present', role: 'Suspension lead', org: 'Westbrook Racing (Formula SAE)', place: 'Columbus, OH', text: 'Lead a group of five designing the front suspension. Own the uprights from CAD and FEA to machining drawings.' },
        { when: 'Summer 2026', role: 'Undergraduate researcher', org: 'Thermal Systems Lab', place: 'Columbus, OH', text: 'Compared heat sink fin shapes at low airflow in a wind tunnel and in CFD. Presented a poster at Undergraduate Research Day.' },
        { when: 'Summer 2025', role: 'Manufacturing engineering co-op', org: 'Hartline Fabrication', place: 'Dayton, OH', text: 'Redesigned a welding fixture that cut setup time on one line from 20 to 8 minutes.' },
      ],
      education: [{ what: 'BS Mechanical Engineering', where: 'Westbrook Institute of Technology', when: 'Expected May 2027' }],
      skills: ['SolidWorks', 'Ansys Mechanical', 'MATLAB', 'GD&T', 'CNC machining', 'Arduino', 'Python'],
      strengths: ['Testing and data analysis', 'Design for manufacture'],
      languages: ['English', 'Yoruba'],
    },
  );
  c.projects = [
    project({
      id: 'staircart', title: 'StairCart: a delivery cart that climbs stairs', kind: 'Senior design project',
      summary: 'A powered cart that carries 25 kg up ordinary stairs on two pairs of three-wheel clusters, for couriers in buildings without lifts.',
      tags: 'Capstone · Mechanism design · Testing',
      description: [
        'Our sponsor delivers to old apartment buildings with no lifts. Couriers carry everything up by hand. We were asked for a cart one person can steer that climbs the stairs on its own.',
        'I designed the drivetrain: two gearmotors turning three-wheel clusters that roll on flat ground and tumble over each step. I also built the test rig, a set of plywood steps with load cells.',
        'The first prototype pulled 28 A per motor on each step and tripped its motor drivers. New gearing and a softer start brought the peak down to 18 A, and v2 climbed 12 steps with a full load without a stop.',
      ],
      facts: [{ label: 'Course', value: 'ME 495, senior design' }, { label: 'Year', value: '2026–27' }, { label: 'Team', value: '4 students' }, { label: 'My role', value: 'Drivetrain design, test rig, data analysis' }, { label: 'Tools', value: 'SolidWorks, MATLAB, Arduino' }],
      note: 'Senior design project. The sponsor is made up.',
      cover: [cart],
      gallery: [
        shot(cart, 'photo', 'full', 'A render of a blue cargo cart on a dark frame with a tall handle and two three-wheel clusters on each side, in front of two steps.', 'StairCart v2, rendered in SolidWorks.'),
        shot(ga, 'drawing', 'full', 'A side-view engineering drawing of the cart with dimensions of 800 by 820 mm, the wheel clusters, the stairs it climbs dashed in, and a parts list.', 'General arrangement drawing.'),
        shot(test, 'drawing', 'full', 'A line chart of motor current over 40 seconds of climbing: the orange v1 line spikes to 28 amps on every step, the blue v2 line peaks at 18.', 'Motor current, v1 against v2.'),
      ],
      palette: [{ hex: E.blue, name: 'Cart blue' }, { hex: E.orange, name: 'Safety orange' }],
    }),
    project({
      id: 'fsae-front-upright', title: 'Front upright for a Formula SAE car', kind: 'Race car part',
      summary: 'A lighter machined aluminium upright that holds the front wheel, brake caliper and suspension joints.',
      tags: 'Structures · FEA · Machining',
      description: [
        'The upright connects the wheel to the suspension and takes every braking and cornering load. Last year’s was steel and heavy, and it was hard to machine.',
        'I redesigned it in 7075 aluminium, ran it through three load cases in Ansys, and took material out wherever the stress stayed low. It went from 1.9 kg to 1.3 kg per corner with a safety factor of 1.6.',
      ],
      facts: [{ label: 'Team', value: 'Westbrook Racing (made-up)' }, { label: 'Year', value: '2025–26 season' }, { label: 'My role', value: 'Design, FEA, machining drawings' }, { label: 'Material', value: '7075-T6 aluminium' }, { label: 'Tools', value: 'SolidWorks, Ansys Mechanical' }],
      cover: [upright],
      gallery: [
        shot(upright, 'photo', 'full', 'A render of a machined aluminium suspension upright with a round bearing boss in the middle, lying on a dark surface.', 'The new upright.'),
        shot(fea, 'drawing', 'full', 'A stress plot of the upright, mostly blue, turning yellow and red near the caliper mount, with load arrows and a colour scale up to 200 MPa.', 'Stress under braking and cornering together.'),
      ],
      palette: [{ hex: '#b9bfc7', name: 'Aluminium' }],
    }),
    project({
      id: 'heat-sink-research', title: 'Cooling a heat sink with almost no airflow', kind: 'Undergraduate research',
      summary: 'Wind tunnel tests and CFD comparing plate fins and pin fins for small electronics at low air speeds.',
      tags: 'Research · Heat transfer · Poster',
      description: [
        'Small sealed boxes, like outdoor sensors, get very little airflow. Pin fins are often said to be better, but most data is for fast air.',
        'I tested two heat sinks of the same mass at five air speeds. Below about 0.6 m/s, plate fins ran up to 11% cooler. I presented the results as a poster at the university’s research day.',
      ],
      facts: [{ label: 'Lab', value: 'Thermal Systems Lab' }, { label: 'Year', value: 'Summer 2026' }, { label: 'Advisor', value: 'Prof. L. Moreno' }, { label: 'Tools', value: 'Wind tunnel, thermocouples, Ansys Fluent' }],
      note: 'The lab, people and results are made up for this sample.',
      cover: [fins],
      gallery: [
        shot(fins, 'photo', 'full', 'A render of an aluminium plate-fin heat sink with nine thin fins and a red thermocouple wire taped to the top.', 'The plate-fin heat sink.'),
        shot(poster, 'drawing', 'half', 'A research poster with a blue title bar, the question and method, a sketch of the wind tunnel set-up, a results chart and two short conclusions.', 'Poster for Undergraduate Research Day.'),
      ],
    }),
  ];
  c.seo.description = 'Daniel Okafor, mechanical engineering student: a stair-climbing cart, a Formula SAE upright and heat sink research.';
  c.design = {
    fonts: { display: 'archivo', body: 'archivo', label: 'jetbrains-mono' },
    type: { weight: 'bold', italic: false, case: 'upper', tracking: 'tight', scale: 'modest' },
    colors: { background: '#f3f5f8', surface: '#e8ecf1', text: '#1b2230', accent: '#2546c9' },
    layout: { hero: 'statement', work: 'index', project: 'sidebar', nav: 'bar', density: 'compact', corners: 'soft', frame: 'border', motif: 'marks' },
    rationale: 'Your work is measured and precise, so the site reads like a good drawing set: a sturdy grotesque in capitals for headings, a monospace for labels and facts, a thin border around every image and small registration marks at the corners. Projects are listed as a numbered index, like a drawing register, and the blue is the blue of your test charts.',
    seed: 495,
  };
  return { id, title: 'Daniel Okafor · Engineering', blurb: 'CAD renders, test data and a research poster, listed like a drawing set.', images: img.list, content: c };
}

/* ===================================================================== STUDENTS-END */

/* =====================================================================
   Build: render every image, check every site, write the files.
   ===================================================================== */

/** The most common colours of an image, roughly, like the browser samples them for real uploads. */
async function sampleColors(png) {
  const { data, info } = await sharp(png).resize(32, 32, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const counts = new Map();
  for (let i = 0; i < data.length; i += info.channels) {
    const key = [data[i], data[i + 1], data[i + 2]].map((c) => Math.min(255, Math.round(c / 32) * 32)).join(',');
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k]) => rgbToHex(k.split(',').map(Number)));
}

async function build(student) {
  const assets = [];
  const known = new Set(student.images.map((im) => im.id));
  let bytes = 0;
  for (const im of student.images) {
    const art = typeof im.svg === 'object' ? im.svg : { w: im.width, h: im.height, svg: im.svg };
    const png = await sharp(Buffer.from(art.svg)).png().toBuffer();
    const meta = await sharp(png).metadata();
    const widths = WIDTHS.filter((w) => w <= meta.width);
    const dir = path.join(MEDIA_DIR, im.id);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    let size = 0;
    for (const w of widths) {
      const file = path.join(dir, `${w}.webp`);
      const quality = im.kind === 'photo' ? 76 : 82;
      await sharp(png).resize(w).webp({ quality, effort: 6, smartSubsample: true }).toFile(file);
      size += fs.statSync(file).size;
    }
    bytes += size;
    if (PREVIEW) {
      fs.mkdirSync(PREVIEW, { recursive: true });
      await sharp(png).resize(1000).png().toFile(path.join(PREVIEW, `${student.id}-${im.key}.png`));
    }
    assets.push({
      id: im.id, site_id: `sample_${student.id}`, kind: 'image', filename: `${im.key}.png`,
      width: meta.width, height: meta.height, variants: JSON.stringify(widths), colors: JSON.stringify(await sampleColors(png)),
      bytes: size, created_at: 0,
    });
  }
  const content = siteContentSchema.parse(student.content);
  content.design = normalizeDesign(content.design);
  // Every image the site points at must exist.
  const refs = [content.person.heroImage, content.person.portrait, ...content.projects.flatMap((p) => [...p.cover, ...p.gallery.map((s) => s.asset), ...p.process.map((s) => s.asset)])].filter(Boolean);
  for (const r of refs) if (!known.has(r)) throw new Error(`${student.id}: unknown image ${r}`);
  fs.mkdirSync(JSON_DIR, { recursive: true });
  const out = { id: student.id, title: student.title, blurb: student.blurb, content, assets };
  fs.writeFileSync(path.join(JSON_DIR, `${student.id}.json`), JSON.stringify(out, null, 2) + '\n');
  console.log(`${student.id}: ${assets.length} images, ${(bytes / 1024).toFixed(0)} KB`);
  return bytes;
}

const STUDENTS = [maya, felix, priya, daniel];
// A full run starts from an empty media folder, so images that were dropped do not linger.
if (!ONLY) fs.rmSync(MEDIA_DIR, { recursive: true, force: true });
let total = 0;
for (const make of STUDENTS) {
  const student = make();
  if (ONLY && student.id !== ONLY) continue;
  total += await build(student);
}
console.log(`Done: ${(total / 1024 / 1024).toFixed(2)} MB of images`);
