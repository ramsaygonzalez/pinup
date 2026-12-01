// What the site renderer works from. A SiteView is everything about a site,
// already resolved (images checked, hidden projects removed); a Page says which
// page to draw. render/site.tsx draws the inside of <body> from the student's
// design; render/document.tsx wraps it in <head>, fonts and scripts.
import type { Group, Project, SiteContent } from '../content/schema.ts';

export interface ImageSize {
  width: number;
  height: number;
}

export interface Media {
  /** URL of the stored variant closest to `width` (never smaller unless it is the largest). */
  src(assetId: string, width: number): string;
  /** A srcset string covering every stored width, e.g. "/media/a_x/480.webp 480w, ...". */
  srcset(assetId: string): string;
  /** URL of the largest stored variant, for the lightbox. */
  large(assetId: string): string;
  /** Natural size of the image, or null for an unknown asset. */
  size(assetId: string): ImageSize | null;
  /** Whether the asset exists and is an image. */
  has(assetId: string): boolean;
}

export interface SiteView {
  content: SiteContent;
  /** Projects to show, in order, hidden ones removed and image references checked. */
  projects: Project[];
  /** Groups that have at least one project. Filter links show only when there are 2 or more. */
  groups: Group[];
  media: Media;
  /**
   * Put in front of every internal link: '' on the student's own address,
   * '/preview/<siteId>' in the owner's draft preview, '/samples/<id>' on Wallspace's sample sites.
   * Always use link(view, path) rather than writing addresses by hand.
   */
  base: string;
  /** e.g. "https://maya.wallspace.site" — for canonical and social preview tags. */
  origin: string;
  /** Show the "Made with Wallspace" link in the footer. */
  badge: boolean;
  brand: { name: string; url: string };
  /** Address of the downloadable résumé, or null. */
  resumeUrl: string | null;
  /** Where the contact form posts. null hides the form (e.g. draft preview shows a note instead). */
  contactAction: string | null;
  /** True in the owner's draft preview and on examples: adds noindex. */
  preview: boolean;
  /** Leave out the bar that sample sites carry (the home page shows a sample inside its own frame). */
  embed?: boolean;
  /** Open links to other sites in a new tab (the Community view is shown inside a frame). */
  newTabLinks?: boolean;
  year: number;
}

export type Page =
  | { kind: 'home'; group?: Group }
  | { kind: 'project'; project: Project; next: Project; index: number }
  | { kind: 'about' }
  | { kind: 'thanks' }
  | { kind: 'notFound' };

/** An internal address with the view's base in front: link(view, '/work/x/'). */
export const link = (view: SiteView, path: string) => `${view.base}${path}` || '/';

export const projectPath = (p: Project) => `/work/${p.id}/`;
export const groupPath = (g: Group) => `/g/${g.id}/`;

export function pageTitle(view: SiteView, page: Page): string {
  const name = view.content.person.name || 'Portfolio';
  switch (page.kind) {
    case 'home':
      return page.group ? `${page.group.label} · ${name}` : view.content.person.headline ? `${name} · ${view.content.person.headline}` : name;
    case 'project':
      return `${page.project.title} · ${name}`;
    case 'about':
      return `About · ${name}`;
    case 'thanks':
      return `Thank you · ${name}`;
    case 'notFound':
      return `Page not found · ${name}`;
  }
}

export function pageDescription(view: SiteView, page: Page): string {
  const c = view.content;
  if (page.kind === 'project') return page.project.summary;
  if (page.kind === 'home' && page.group?.intro) return page.group.intro;
  if (page.kind === 'about' && c.about.short) return c.about.short;
  return c.seo.description || c.person.intro || `Portfolio of ${c.person.name}.`;
}

/** Initials for monograms: "Maya Torres" -> "MT". */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '·';
  const first = parts[0][0] ?? '';
  const last = parts.length > 1 ? parts[parts.length - 1][0] ?? '' : '';
  return (first + last).toUpperCase();
}
