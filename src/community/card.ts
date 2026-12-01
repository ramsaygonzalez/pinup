// What the Wall shows for one portfolio: its cover image, the student's own
// colours and their display font. Built from the site's content whenever it
// is saved (sites.card), so the Wall never has to read whole sites.
import { designTokens, getFont, normalizeDesign } from '../content/design.ts';
import type { SiteContent } from '../content/schema.ts';
import type { AssetRow } from '../lib/db.ts';

// (Kept here rather than imported, so this file and lib/db.ts do not import each other.)
function assetVariants(a: Pick<AssetRow, 'variants'>): number[] {
  try {
    const v = JSON.parse(a.variants ?? '[]');
    return Array.isArray(v) ? v.filter((n) => typeof n === 'number').sort((x, y) => x - y) : [];
  } catch {
    return [];
  }
}

export interface SiteCard {
  headline: string;
  cover: { id: string; width: number; height: number; widths: number[] };
  /** How many projects the portfolio shows. */
  projects: number;
  colors: { bg: string; surface: string; text: string; muted: string; line: string; accent: string; accentText: string };
  font: { id: string; family: string; fallback: string; weight: string; style: string; case: string; tracking: string };
}

/** The card for a site, or null when there is nothing drafted to show yet. */
export function buildCard(content: SiteContent, assets: AssetRow[]): SiteCard | null {
  const images = new Map(assets.filter((a) => a.kind !== 'resume' && a.width && a.height).map((a) => [a.id, a]));
  const usable = (id: string) => (images.has(id) && assetVariants(images.get(id)!).length > 0 ? id : null);
  const visible = content.projects.filter((p) => !p.hidden);
  let cover: string | null = null;
  let shown = 0;
  for (const p of visible) {
    const first = [...p.cover, ...p.gallery.map((s) => s.asset), ...p.process.map((s) => s.asset)].map(usable).find(Boolean) ?? null;
    if (!first) continue; // a project with no images left is not shown on the site either
    shown++;
    cover ??= first;
  }
  if (!cover) return null;
  const row = images.get(cover)!;
  const design = normalizeDesign(content.design);
  const t = designTokens(design);
  const font = getFont(design.fonts.display)!;
  return {
    headline: content.person.headline.slice(0, 140),
    cover: { id: cover, width: row.width!, height: row.height!, widths: assetVariants(row) },
    projects: shown,
    colors: { bg: t['--bg'], surface: t['--surface'], text: t['--text'], muted: t['--muted'], line: t['--line'], accent: t['--accent'], accentText: t['--accent-text'] },
    font: { id: font.id, family: font.family, fallback: font.fallback, weight: t['--display-weight'], style: t['--display-style'], case: t['--display-case'], tracking: t['--display-tracking'] },
  };
}

const HEX = /^#[0-9a-fA-F]{6}$/;

/** Reads a stored card. Null if it is missing or not in the shape above (it is drawn into CSS, so be strict). */
export function parseCard(json: string | null): SiteCard | null {
  if (!json) return null;
  try {
    const c = JSON.parse(json) as SiteCard;
    const colours = Object.values(c.colors ?? {});
    const font = getFont(c.font?.id);
    if (!font || colours.length !== 7 || !colours.every((v) => typeof v === 'string' && HEX.test(v))) return null;
    if (!c.cover || !/^[a-z]{2}_[a-z0-9]{8,32}$/.test(c.cover.id) || !Array.isArray(c.cover.widths) || !c.cover.widths.every((w) => Number.isInteger(w))) return null;
    if (!/^\d{3}$/.test(c.font.weight) || !['normal', 'italic'].includes(c.font.style) || !['none', 'uppercase', 'lowercase'].includes(c.font.case) || !/^-?0(\.\d+)?em$/.test(c.font.tracking)) return null;
    // Family and fallback come from our own font list, never from the stored text.
    return { ...c, font: { ...c.font, family: font.family, fallback: font.fallback } };
  } catch {
    return null;
  }
}
