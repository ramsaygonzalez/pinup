// Crit stickers: the four things a student can stick on a portfolio or a
// project, the way a class dot-votes at a crit. Each has its own colour AND
// its own outline, so they can be told apart without seeing colour.
//
// Free of other imports: the server pages and the browser panel both use it.
// The drawings are fixed strings written here, never built from anyone's text.

export const STICKER_KINDS = ['clap', 'fire', 'idea', 'pin'] as const;
export type StickerKind = (typeof STICKER_KINDS)[number];
export type StickerCounts = Record<StickerKind, number>;

export const STICKERS: Record<StickerKind, { label: string; means: string }> = {
  clap: { label: 'Applause', means: 'Well done' },
  fire: { label: 'Fire', means: 'This is strong work' },
  idea: { label: 'Idea', means: 'This made me think' },
  pin: { label: 'Pin it', means: 'I want to remember this' },
};

export const isStickerKind = (v: unknown): v is StickerKind => typeof v === 'string' && (STICKER_KINDS as readonly string[]).includes(v);
export const noStickers = (): StickerCounts => ({ clap: 0, fire: 0, idea: 0, pin: 0 });
export const totalStickers = (c: StickerCounts) => STICKER_KINDS.reduce((n, k) => n + (c[k] ?? 0), 0);

const star = (cx: number, cy: number, outer: number, inner: number, points: number) =>
  Array.from({ length: points * 2 }, (_, i) => {
    const r = i % 2 ? inner : outer;
    const a = (Math.PI * i) / points - Math.PI / 2;
    return `${(cx + r * Math.cos(a)).toFixed(2)},${(cy + r * Math.sin(a)).toFixed(2)}`;
  }).join(' ');

// Each sticker: a white die-cut edge, the coloured face, then its mark.
const edge = 'fill="#fff" stroke="#fff" stroke-width="5" stroke-linejoin="round"';
const ART: Record<StickerKind, string> = {
  // A green burst with a star.
  clap:
    `<polygon points="${star(24, 24, 19.5, 15.2, 12)}" ${edge}/><polygon points="${star(24, 24, 19.5, 15.2, 12)}" fill="#12a36e"/>` +
    `<polygon points="${star(24, 24.6, 9.6, 4, 5)}" fill="#fff"/>`,
  // A red disc with a flame.
  fire:
    `<circle cx="24" cy="24" r="18" ${edge}/><circle cx="24" cy="24" r="18" fill="#ff4a1c"/>` +
    '<path transform="translate(12 12.6)" fill="#fff" d="M12 1.5c.9 3.2-.8 4.9-2.3 6.9C8.3 10.3 7 12.2 7 14.6a5 5 0 0 0 10 0c0-2.1-1-3.5-1.7-5-.4 1.1-1 1.8-1.8 2.1.5-3.2-.4-6.9-1.5-10.2z"/>',
  // A yellow square with a light bulb.
  idea:
    `<rect x="7.5" y="7.5" width="33" height="33" rx="8" ${edge}/><rect x="7.5" y="7.5" width="33" height="33" rx="8" fill="#ffc928"/>` +
    '<g transform="translate(12 11.6)" fill="#141414"><path d="M12 3.2a5.8 5.8 0 0 0-3.4 10.5c.6.5.9 1.1.9 1.8v.7h5v-.7c0-.7.3-1.3.9-1.8A5.8 5.8 0 0 0 12 3.2z"/><path d="M9.7 17.6h4.6v1.5H9.7zM10.6 20.1h2.8v1.2h-2.8z"/></g>',
  // A cobalt diamond with a pushpin.
  pin:
    `<rect x="10" y="10" width="28" height="28" rx="6.5" transform="rotate(45 24 24)" ${edge}/><rect x="10" y="10" width="28" height="28" rx="6.5" transform="rotate(45 24 24)" fill="#2f5bff"/>` +
    '<g transform="translate(12 11.4)" fill="#fff"><path d="M8 3.5h8v1.6l-1.2 1v4.2l2.7 2.6v1.6h-11v-1.6l2.7-2.6V6.1L8 5.1z"/><path d="M11.3 14.5h1.4v5l-.7 1.8-.7-1.8z"/></g>',
};

/** The sticker as an SVG string. Decorative: put the name next to it or on the button. */
export function stickerSvg(kind: StickerKind, size = 40): string {
  return `<svg class="stk stk-${kind}" viewBox="0 0 48 48" width="${size}" height="${size}" aria-hidden="true" focusable="false">${ART[kind]}</svg>`;
}

/** "3 stickers", "1 sticker". */
export const stickerWord = (n: number) => `${n} ${n === 1 ? 'sticker' : 'stickers'}`;
