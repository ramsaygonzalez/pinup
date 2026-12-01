// Decides what a request is for, from the address it was sent to.
//
//   APP_HOST                 -> the Wallspace app (marketing, wizard, admin, API)
//   <slug>.SITES_DOMAIN      -> a student's published site
//   www.APP_HOST             -> redirect to APP_HOST
//   anything else            -> maybe a student's custom domain (looked up in the database)

export type HostKind =
  | { kind: 'app' }
  | { kind: 'redirect'; to: string }
  | { kind: 'subdomain'; slug: string }
  | { kind: 'custom'; host: string };

export function classifyHost(rawHost: string, appHost: string, sitesDomain: string): HostKind {
  const host = rawHost.toLowerCase().replace(/\.$/, '');
  const app = appHost.toLowerCase();
  const sites = sitesDomain.toLowerCase();

  if (host === app) return { kind: 'app' };
  // Local development: 127.0.0.1 and localhost are the same machine.
  if (sameLocal(host, app)) return { kind: 'app' };
  if (host === `www.${app}`) return { kind: 'redirect', to: app };

  if (host.endsWith(`.${sites}`)) {
    const label = host.slice(0, -(sites.length + 1));
    if (label === 'www') return { kind: 'redirect', to: app };
    if (/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(label)) return { kind: 'subdomain', slug: label };
  }
  return { kind: 'custom', host };
}

function sameLocal(host: string, app: string): boolean {
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/;
  if (!local.test(host) || !local.test(app)) return false;
  return (host.split(':')[1] ?? '') === (app.split(':')[1] ?? '');
}

/** Addresses students cannot take, because Wallspace uses them or they would confuse visitors. */
export const RESERVED_SLUGS = new Set([
  'www', 'app', 'api', 'admin', 'mail', 'email', 'smtp', 'imap', 'ftp', 'ns1', 'ns2', 'cdn', 'static', 'assets',
  'media', 'files', 'img', 'images', 'help', 'support', 'docs', 'blog', 'status', 'about', 'pricing', 'login',
  'signin', 'signup', 'account', 'billing', 'dashboard', 'start', 'pinup', 'wallspace', 'team', 'staff', 'security', 'abuse',
  'postmaster', 'webmaster', 'hostmaster', 'root', 'test', 'demo', 'example', 'examples', 'preview', 'customers',
  'community', 'wall', 'school', 'schools', 'samples', 'terms', 'privacy', 'faq',
]);

export type SlugCheck = { ok: true; slug: string } | { ok: false; reason: string };

export function checkSlug(raw: string): SlugCheck {
  const slug = raw.trim().toLowerCase();
  if (slug.length < 3) return { ok: false, reason: 'Use at least 3 characters.' };
  if (slug.length > 40) return { ok: false, reason: 'Use 40 characters or fewer.' };
  if (!/^[a-z0-9-]+$/.test(slug)) return { ok: false, reason: 'Use only lowercase letters, numbers and hyphens.' };
  if (slug.startsWith('-') || slug.endsWith('-')) return { ok: false, reason: 'It cannot start or end with a hyphen.' };
  if (slug.includes('--')) return { ok: false, reason: 'Use single hyphens only.' };
  if (RESERVED_SLUGS.has(slug)) return { ok: false, reason: 'That address is reserved. Try another.' };
  return { ok: true, slug };
}

/** Suggests an address from a name: "Maya Torres" -> "mayatorres". */
export function suggestSlug(name: string): string {
  const s = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 30);
  return s.length >= 3 ? s : `${s}portfolio`.slice(0, 30);
}

/** Checks a domain a student types, e.g. "mayatorres.com". Returns it cleaned, or null. */
export function cleanDomain(raw: string): string | null {
  let d = raw.trim().toLowerCase();
  d = d.replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/\.$/, '');
  if (d.length > 253) return null;
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(d)) return null;
  return d;
}
