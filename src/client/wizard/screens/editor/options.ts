// Plain-language names for every design setting, for the tweak panel.
// Unknown values (if the server adds options) fall back to a tidy version of the value.

export const LAYOUT_LABELS: Record<string, { label: string; hint?: string; options: Record<string, string> }> = {
  hero: {
    label: 'Top of the home page',
    options: { name: 'Your name, set large', statement: 'Your intro as the headline', feature: 'A big featured image', split: 'Your name beside an image', minimal: 'Quiet, straight to the work' },
  },
  work: {
    label: 'How projects are listed',
    options: { grid: 'Even grid', masonry: 'Columns, natural shapes', index: 'Numbered index', stack: 'One big project at a time', rows: 'Rows with a short story' },
  },
  project: {
    label: 'Project page',
    options: { classic: 'Classic: text, then images', sidebar: 'Facts in a sidebar', magazine: 'Magazine spreads' },
  },
  nav: { label: 'Menu', options: { bar: 'Bar across the top', side: 'Down the side', centered: 'Centered' } },
  density: { label: 'Spacing', options: { compact: 'Compact', balanced: 'Balanced', airy: 'Airy' } },
  corners: { label: 'Corners', options: { sharp: 'Sharp', soft: 'Slightly rounded', round: 'Round' } },
  frame: { label: 'Image framing', options: { none: 'No frame', border: 'Thin border', mat: 'Mat, like a print', shadow: 'Soft shadow' } },
  motif: { label: 'Small details', options: { none: 'None', rules: 'Fine lines', grid: 'Grid paper', numbers: 'Numbers', dots: 'Dots', marks: 'Little marks' } },
};

export const TYPE_LABELS: Record<string, { label: string; options: Record<string, string> }> = {
  weight: { label: 'Headline weight', options: { light: 'Light', regular: 'Regular', medium: 'Medium', bold: 'Bold', black: 'Extra bold' } },
  case: { label: 'Headline letters', options: { 'as-typed': 'As typed', upper: 'ALL CAPS', lower: 'all lowercase' } },
  tracking: { label: 'Letter spacing', options: { tight: 'Tight', normal: 'Normal', wide: 'Wide' } },
  scale: { label: 'Headline size', options: { modest: 'Modest', large: 'Large', huge: 'Huge' } },
};

export const COLOR_LABELS = {
  background: { label: 'Background', hint: 'The page itself.' },
  surface: { label: 'Panels', hint: 'Cards and image mats.' },
  text: { label: 'Text', hint: 'We keep it readable on your background.' },
  accent: { label: 'Accent', hint: 'Links, buttons and small details.' },
} as const;

export const tidy = (v: string) => (v.charAt(0).toUpperCase() + v.slice(1)).replace(/-/g, ' ');

export function optionsFor(labels: Record<string, string>, values: readonly string[]) {
  return values.map((v) => ({ value: v, label: labels[v] ?? tidy(v) }));
}
