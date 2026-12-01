// Cleaning a site's content before it is saved, whether it came from the
// wizard or from Claude: project addresses made unique, image references
// limited to the site's own uploads, and the design guarded.
import type { AssetRow } from '../lib/db.ts';
import { normalizeDesign } from './design.ts';
import { slugify, uniqueIds, type SiteContent } from './schema.ts';

export function cleanContent(content: SiteContent, assets: Pick<AssetRow, 'id' | 'kind'>[]): SiteContent {
  const images = new Set(assets.filter((a) => a.kind !== 'resume').map((a) => a.id));
  const resumes = new Set(assets.filter((a) => a.kind === 'resume').map((a) => a.id));
  const keep = (id: string) => (images.has(id) ? id : '');
  const groupIds = new Set(content.groups.map((g) => g.id));
  const projects = uniqueIds(
    content.projects.map((p) => {
      const gallery = p.gallery.filter((s) => images.has(s.asset));
      const process = p.process.filter((s) => images.has(s.asset));
      let cover = p.cover.filter((id) => images.has(id));
      if (!cover.length) cover = [gallery[0]?.asset ?? process[0]?.asset].filter((x): x is string => !!x);
      return { ...p, id: slugify(p.id || p.title), group: groupIds.has(p.group) ? p.group : '', gallery, process, cover };
    }),
  ).filter((p) => p.cover.length > 0);
  return {
    ...content,
    person: { ...content.person, portrait: keep(content.person.portrait), heroImage: keep(content.person.heroImage) },
    about: { ...content.about, resume: resumes.has(content.about.resume) ? content.about.resume : '' },
    projects,
    design: normalizeDesign(content.design),
  };
}
