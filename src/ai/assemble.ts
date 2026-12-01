// Fits Claude's answers (or the offline stand-in's) into a SiteContent that
// passes the schema: strings trimmed to their limits, lists capped, image
// references checked against the site's own uploads, links limited to http(s).
import { cleanContent } from '../content/clean.ts';
import { generateDesign, normalizeDesign, type Design } from '../content/design.ts';
import { siteContentSchema, slugify, type ImageRef, type Project, type SiteContent } from '../content/schema.ts';
import type { AssetRow } from '../lib/db.ts';
import type { DesignDraft, ProfileDraft, WorkDraft } from './draft.ts';

/** Trims to `max` characters, at a word boundary when one is close. */
export function clip(value: unknown, max: number): string {
  const s = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return (space > max * 0.4 ? cut.slice(0, space) : cut).replace(/[\s,;:–-]+$/, '');
}

/** Like clip but keeps paragraph text as written (no newlines inside paragraphs anyway). */
const lines = (list: unknown, count: number, max: number) =>
  (Array.isArray(list) ? list : []).map((x) => clip(x, max)).filter(Boolean).slice(0, count);

const PRIVATE = /(\+?\d[\d\s().-]{7,}\d)|(\b\d{1,5}\s+\w+\s+(street|st|avenue|ave|road|rd|drive|dr|lane|ln|blvd|court|ct)\b)/i;
/** Drops a line that looks like a phone number or street address (Claude is told not to write them; this is a backstop). */
const noPrivate = (s: string) => (PRIVATE.test(s) ? '' : s);

export function safeLink(url: string): string {
  try {
    const u = new URL(url.trim());
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '';
  } catch {
    return '';
  }
}

const HEX = /^#[0-9a-f]{6}$/i;

/** Turns Claude's design answer into a guarded Design. */
export function fitDesign(draft: DesignDraft, colors: string[], seed: number): Design {
  const fallback = generateDesign(seed, { colors });
  const color = (value: string, key: keyof Design['colors']) => (HEX.test(value?.trim() ?? '') ? value.trim().toLowerCase() : fallback.colors[key]);
  return normalizeDesign({
    fonts: draft.fonts,
    type: draft.type,
    colors: {
      background: color(draft.colors.background, 'background'),
      surface: color(draft.colors.surface, 'surface'),
      text: color(draft.colors.text, 'text'),
      accent: color(draft.colors.accent, 'accent'),
    },
    layout: draft.layout,
    rationale: clip(draft.rationale, 900),
    seed,
  });
}

export function applyProfile(content: SiteContent, profile: ProfileDraft | null, portrait: string): SiteContent {
  const c = structuredClone(content);
  c.person.portrait = portrait;
  if (!profile) return c;
  c.person.name = clip(c.person.name || profile.name, 80);
  c.person.headline = clip(profile.headline, 140);
  c.person.location = noPrivate(clip(profile.location, 80));
  c.person.school = clip(profile.school, 120);
  c.person.intro = clip(profile.intro, 600);
  c.person.availability = clip(profile.availability, 240);
  c.person.links = (profile.links ?? [])
    .map((l) => ({ label: clip(l.label, 40), url: safeLink(l.url).slice(0, 400) }))
    .filter((l) => l.label && l.url)
    .slice(0, 8);
  c.about.greeting = clip(profile.greeting, 160) || c.about.greeting;
  c.about.bio = lines(profile.bio, 6, 2000).map(noPrivate).filter(Boolean);
  c.about.short = clip(profile.short, 800);
  c.about.experience = (profile.experience ?? []).slice(0, 16).map((j) => ({
    when: clip(j.when, 60), role: clip(j.role, 120), org: clip(j.org, 160), place: noPrivate(clip(j.place, 120)), text: noPrivate(clip(j.text, 1500)),
  })).filter((j) => j.role || j.org);
  c.about.education = (profile.education ?? []).slice(0, 8).map((e) => ({ what: clip(e.what, 200), where: clip(e.where, 160), when: clip(e.when, 60) })).filter((e) => e.what || e.where);
  c.about.skills = lines(profile.skills, 40, 80);
  c.about.strengths = lines(profile.strengths, 12, 120);
  c.about.languages = lines(profile.languages, 10, 60);
  c.seo.description = clip(profile.seoDescription, 300);
  return c;
}

export function applyWork(content: SiteContent, work: WorkDraft, assets: AssetRow[]): SiteContent {
  const c = structuredClone(content);
  const images = new Set(assets.filter((a) => a.kind === 'image').map((a) => a.id));
  const setAside = new Set((work.setAside ?? []).map((s) => s.asset));
  const used = new Set<string>();

  const groups = (work.groups ?? []).slice(0, 4).map((g) => ({ id: slugify(g.id || g.label, 'work').slice(0, 40).replace(/-+$/, ''), label: clip(g.label, 60), intro: clip(g.intro, 600) }));
  // Groups only help when there are at least two of them.
  c.groups = groups.length >= 2 ? groups.filter((g, i) => groups.findIndex((x) => x.id === g.id) === i) : [];
  const groupIds = new Set(c.groups.map((g) => g.id));

  const shots = (list: WorkDraft['projects'][number]['gallery'], max: number): ImageRef[] => {
    const out: ImageRef[] = [];
    for (const s of list ?? []) {
      if (!images.has(s.asset) || setAside.has(s.asset) || used.has(s.asset)) continue;
      used.add(s.asset);
      out.push({ asset: s.asset, alt: clip(s.alt, 400), caption: clip(s.caption, 300), kind: s.kind, width: s.width });
      if (out.length >= max) break;
    }
    return out;
  };

  const projects: Project[] = [];
  for (const p of (work.projects ?? []).slice(0, 60)) {
    const process = shots(p.process, 40);
    const gallery = shots(p.gallery, 60);
    const mine = new Set([...process, ...gallery].map((s) => s.asset));
    const cover = (p.cover ?? []).filter((id) => mine.has(id)).slice(0, 3);
    if (!mine.size) continue;
    const group = slugify(p.group ?? '', '');
    projects.push({
      id: slugify(p.title),
      title: clip(p.title, 120) || 'Untitled project',
      group: groupIds.has(group) ? group : '',
      kind: clip(p.kind, 80),
      summary: clip(p.summary, 400),
      tags: clip(p.tags, 200),
      description: lines(p.description, 12, 3000),
      facts: (p.facts ?? []).map((f) => ({ label: clip(f.label, 60), value: noPrivate(clip(f.value, 300)) })).filter((f) => f.label && f.value).slice(0, 12),
      note: clip(p.note, 300),
      cover: cover.length ? cover : [(gallery[0] ?? process[0]).asset],
      processIntro: process.length ? clip(p.processIntro, 1000) : '',
      process,
      gallery,
      palette: [],
      hidden: false,
    });
  }
  // Images Claude did not place (and did not set aside) are kept in one project so nothing silently disappears.
  const leftover = [...images].filter((id) => !used.has(id) && !setAside.has(id));
  if (leftover.length && projects.length < 60) {
    projects.push({
      id: 'more-work', title: 'More work', group: '', kind: '', summary: '', tags: '', description: [], facts: [], note: '',
      cover: [leftover[0]], processIntro: '', process: [],
      gallery: leftover.slice(0, 60).map((asset) => ({ asset, alt: '', caption: '', kind: 'drawing' as const, width: 'half' as const })),
      palette: [], hidden: true,
    });
  }
  c.projects = projects;
  c.person.heroImage = images.has(work.heroImage) && !setAside.has(work.heroImage) ? work.heroImage : '';
  return c;
}

/** Final pass: validate, clean and guard. Throws only if the content is badly broken. */
export function finish(content: SiteContent, assets: AssetRow[]): SiteContent {
  const parsed = siteContentSchema.parse(content);
  return cleanContent(parsed, assets);
}
