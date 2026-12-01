// Makes Pinup's sample sites: three made-up students with original artwork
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
