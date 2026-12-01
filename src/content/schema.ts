// The shape of a student's site. The wizard edits it, Claude drafts it, the
// renderer draws it. Stored as JSON in sites.content (draft) and
// sites.published_content (live). Images are referenced by asset id.
import { z } from 'zod';
import { defaultDesign, designSchema } from './design.ts';

/** What kind of image it is, so the design can present it well. */
export const IMAGE_KINDS = ['photo', 'drawing', 'cutout'] as const;
// photo   = a photograph, render or mock-up: can be cropped and shown edge to edge
// drawing = a drawing, diagram or flat artwork: never cropped, shown whole on a light mat
// cutout  = an object on a transparent or plain background: shown whole, with room around it
export const IMAGE_WIDTHS = ['full', 'half', 'third'] as const;

const text = (max: number) => z.string().max(max);
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const imageRefSchema = z.object({
  asset: z.string().min(1).max(64),
  alt: text(400),
  caption: text(300),
  kind: z.enum(IMAGE_KINDS),
  width: z.enum(IMAGE_WIDTHS),
});
export type ImageRef = z.infer<typeof imageRefSchema>;

export const factSchema = z.object({ label: text(60), value: text(300) });
export type Fact = z.infer<typeof factSchema>;

export const projectSchema = z.object({
  /** Address of the project page: /work/<id>/ */
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(80),
  title: text(120),
  /** Which group (discipline) it belongs to; '' when the site has no groups. */
  group: text(40),
  /** Short label for the facts panel, e.g. "Brand identity". */
  kind: text(80),
  /** One sentence saying what the project is. */
  summary: text(400),
  /** The small line under the title on the home page. */
  tags: text(200),
  /** Paragraphs shown on the project page. */
  description: z.array(text(3000)).max(12),
  facts: z.array(factSchema).max(12),
  /** Optional small print, e.g. "Concept work for a class, not a real client." */
  note: text(300),
  /** Asset ids for the home-page tile. More than one shows as a row. */
  cover: z.array(z.string().max(64)).min(1).max(4),
  processIntro: text(1000),
  process: z.array(imageRefSchema).max(40),
  gallery: z.array(imageRefSchema).max(60),
  palette: z.array(z.object({ hex, name: text(40) })).max(8),
  hidden: z.boolean(),
});
export type Project = z.infer<typeof projectSchema>;

export const groupSchema = z.object({
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(40),
  label: text(60),
  intro: text(600),
});
export type Group = z.infer<typeof groupSchema>;

export const linkSchema = z.object({ label: text(40), url: z.string().max(400) });
export type Link = z.infer<typeof linkSchema>;

export const jobSchema = z.object({ when: text(60), role: text(120), org: text(160), place: text(120), text: text(1500) });
export const schoolSchema = z.object({ what: text(200), where: text(160), when: text(60) });

export const siteContentSchema = z.object({
  version: z.literal(1),
  person: z.object({
    name: text(80),
    /** A few words, e.g. "Graphic designer + landscape architecture student". */
    headline: text(140),
    location: text(80),
    school: text(120),
    /** Two sentences at the top of the home page. */
    intro: text(600),
    /** One line in the contact section, e.g. "Open to summer 2027 internships." */
    availability: text(240),
    /** Shown publicly in the contact section. '' hides it (the form still works). */
    publicEmail: text(254),
    links: z.array(linkSchema).max(8),
    /** Asset id of a photo of the student, or ''. */
    portrait: text(64),
    /** Asset id of an image featured at the top of the home page, or ''. */
    heroImage: text(64),
  }),
  about: z.object({
    greeting: text(160),
    bio: z.array(text(2000)).max(6),
    /** A short paragraph for the home page. */
    short: text(800),
    experience: z.array(jobSchema).max(16),
    education: z.array(schoolSchema).max(8),
    skills: z.array(text(80)).max(40),
    strengths: z.array(text(120)).max(12),
    languages: z.array(text(60)).max(10),
    /** Asset id of a résumé PDF visitors can download (Pro plans), or ''. */
    resume: text(64),
  }),
  groups: z.array(groupSchema).max(4),
  projects: z.array(projectSchema).max(60),
  /** The student's personal design direction (see design.ts). */
  design: designSchema,
  contact: z.object({
    enabled: z.boolean(),
    topics: z.array(text(60)).min(1).max(6),
  }),
  seo: z.object({ description: text(300) }),
});
export type SiteContent = z.infer<typeof siteContentSchema>;

export const DEFAULT_TOPICS = ['A job or internship', 'A freelance project', 'Just saying hello'];

export function emptyContent(name = ''): SiteContent {
  return {
    version: 1,
    person: {
      name,
      headline: '',
      location: '',
      school: '',
      intro: '',
      availability: '',
      publicEmail: '',
      links: [],
      portrait: '',
      heroImage: '',
    },
    about: { greeting: name ? `Nice to meet you! I'm ${name.split(' ')[0]}.` : '', bio: [], short: '', experience: [], education: [], skills: [], strengths: [], languages: [], resume: '' },
    groups: [],
    projects: [],
    design: defaultDesign(),
    contact: { enabled: true, topics: [...DEFAULT_TOPICS] },
    seo: { description: '' },
  };
}

/** Every asset id a site's content points at. */
export function referencedAssets(c: SiteContent): Set<string> {
  const ids = new Set<string>();
  if (c.person.portrait) ids.add(c.person.portrait);
  if (c.person.heroImage) ids.add(c.person.heroImage);
  for (const p of c.projects) {
    p.cover.forEach((id) => ids.add(id));
    p.process.forEach((s) => ids.add(s.asset));
    p.gallery.forEach((s) => ids.add(s.asset));
  }
  return ids;
}

/** Turn any title into a project address: "The Golden Pathway" -> "the-golden-pathway". */
export function slugify(value: string, fallback = 'project'): string {
  const s = value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return s || fallback;
}

/** Make project ids unique within a site by adding -2, -3... */
export function uniqueIds<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.map((item) => {
    let id = item.id;
    let n = 2;
    while (seen.has(id)) id = `${item.id}-${n++}`;
    seen.add(id);
    return { ...item, id };
  });
}
