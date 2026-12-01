// Builds the SiteView the renderer draws from: the content, with hidden
// projects removed and any image the student has since deleted dropped, so
// the renderer never has to check.
import type { Project, SiteContent } from '../content/schema.ts';
import type { Media, SiteView } from './types.ts';

export interface ViewOptions {
  content: SiteContent;
  media: Media;
  base: string;
  origin: string;
  badge: boolean;
  brand: { name: string; url: string };
  resumeUrl: string | null;
  contactAction: string | null;
  preview: boolean;
  newTabLinks?: boolean;
  embed?: boolean;
}

export function buildView(o: ViewOptions): SiteView {
  const { media } = o;
  const projects: Project[] = [];
  for (const p of o.content.projects) {
    if (p.hidden) continue;
    const cover = p.cover.filter((id) => media.has(id));
    const process = p.process.filter((s) => media.has(s.asset));
    const gallery = p.gallery.filter((s) => media.has(s.asset));
    const fallback = cover.length ? cover : gallery.length ? [gallery[0].asset] : process.length ? [process[0].asset] : [];
    if (!fallback.length) continue; // a project with no images left is not shown
    projects.push({ ...p, cover: fallback, process, gallery });
  }
  const used = new Set(projects.map((p) => p.group));
  const groups = o.content.groups.filter((g) => used.has(g.id));
  const person = { ...o.content.person };
  if (person.portrait && !media.has(person.portrait)) person.portrait = '';
  if (person.heroImage && !media.has(person.heroImage)) person.heroImage = '';
  return {
    content: { ...o.content, person },
    projects,
    groups,
    media,
    base: o.base,
    origin: o.origin,
    badge: o.badge,
    brand: o.brand,
    resumeUrl: o.resumeUrl,
    contactAction: o.contactAction,
    preview: o.preview,
    newTabLinks: o.newTabLinks,
    embed: o.embed,
    year: new Date().getFullYear(),
  };
}
