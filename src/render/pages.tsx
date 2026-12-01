// Maps an address on a student site to a page, and draws it.
import { SiteDocument } from './document.tsx';
import type { Page, SiteView } from './types.ts';

/** path is relative to the site's base, e.g. "/", "/work/x/", "/about/". */
export function resolvePage(view: SiteView, path: string): Page {
  const p = path.replace(/\/+$/, '') || '/';
  if (p === '/') return { kind: 'home' };
  if (p === '/about') return { kind: 'about' };
  if (p === '/contact/thanks') return { kind: 'thanks' };
  let m = p.match(/^\/work\/([a-z0-9-]+)$/);
  if (m) {
    const index = view.projects.findIndex((x) => x.id === m![1]);
    if (index >= 0) return { kind: 'project', project: view.projects[index], next: view.projects[(index + 1) % view.projects.length], index };
  }
  m = p.match(/^\/g\/([a-z0-9-]+)$/);
  if (m) {
    const group = view.groups.find((g) => g.id === m![1]);
    if (group) return { kind: 'home', group };
  }
  return { kind: 'notFound' };
}

/** Pages are addressed with a trailing slash; returns the canonical form when the request lacks one. */
export function canonicalSlash(path: string): string | null {
  if (path === '/' || path.endsWith('/') || /\.[a-z0-9]+$/i.test(path)) return null;
  return `${path}/`;
}

export function renderSitePage(view: SiteView, page: Page): string {
  return (<SiteDocument view={view} page={page} />).toString();
}

export function sitePageResponse(view: SiteView, path: string, headers: Record<string, string> = {}): Response {
  const page = resolvePage(view, path);
  return new Response(renderSitePage(view, page), {
    status: page.kind === 'notFound' ? 404 : 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', ...headers },
  });
}
