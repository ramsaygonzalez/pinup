// Student sites: published sites on their own address, the owner's draft
// preview, and Wallspace's sample sites. All three draw through the same renderer;
// only where the content and images come from differs.
import { raw } from 'hono/html';
import { PLANS } from '../config.ts';
import { normalizeDesign, type Design } from '../content/design.ts';
import type { SiteContent } from '../content/schema.ts';
import { appOrigin, scheme, type Env } from '../env.ts';
import { buildContactEmail, parseSubmission } from '../lib/contact.ts';
import * as db from '../lib/db.ts';
import { toBase64 } from '../lib/crypto.ts';
import { sendMail } from '../lib/email.ts';
import type { HostKind } from '../lib/hosts.ts';
import { makeMedia } from '../render/media.ts';
import { SCRIPT } from '../render/document.tsx';
import { canonicalSlash, sitePageResponse } from '../render/pages.tsx';
import { link, projectPath } from '../render/types.ts';
import { buildView } from '../render/view.ts';
import { serveMedia, serveResume } from './media.ts';

/** Days a site stays up after its paid year ends, so a late renewal does not take it down. */
const GRACE_DAYS = 14;

export function isLive(site: db.SiteRow, at = Date.now()): boolean {
  return site.status === 'published' && !!site.published_content && (site.paid_until ?? 0) + GRACE_DAYS * 86_400_000 > at;
}

/** The address visitors use for a site: its custom domain when active, else its subdomain. */
export function siteUrl(env: Env, site: Pick<db.SiteRow, 'slug' | 'custom_domain' | 'domain_status'>): string | null {
  if (site.custom_domain && site.domain_status === 'active') return `https://${site.custom_domain}`;
  if (!site.slug) return null;
  // Locally every request stays on localhost (wrangler.jsonc dev.host), so live sites are served by path.
  if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(env.SITES_DOMAIN)) return `http://${env.APP_HOST}/s/${site.slug}/`;
  const host = `${site.slug}.${env.SITES_DOMAIN}`;
  return `${scheme(env, host)}://${host}`;
}

interface ViewFor {
  content: SiteContent;
  assets: db.AssetRow[];
  base: string;
  origin: string;
  preview: boolean;
  plan: db.SiteRow['plan'];
  contactAction: string | null;
  mediaUrl?: (id: string, w: number) => string;
  resumeUrl?: string | null;
  /** Leave out the "Made with Wallspace" link whatever the plan. */
  noBadge?: boolean;
  newTabLinks?: boolean;
  embed?: boolean;
}

function viewFor(env: Env, o: ViewFor) {
  const plan = o.plan ? PLANS[o.plan] : null;
  return buildView({
    content: o.content,
    media: makeMedia(o.assets, o.mediaUrl),
    base: o.base,
    origin: o.origin,
    badge: !o.noBadge && (!plan || plan.badge),
    brand: { name: env.BRAND_NAME, url: appOrigin(env) },
    resumeUrl: o.resumeUrl ?? null,
    contactAction: o.contactAction,
    preview: o.preview,
    newTabLinks: o.newTabLinks,
    embed: o.embed,
  });
}

const html = (body: string, status = 200) =>
  new Response(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });

/** A plain Wallspace-branded page for addresses with no live site. */
export function notice(env: Env, title: string, text: string, status: number): Response {
  const page = (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex" />
        <title>{title}</title>
        <link rel="stylesheet" href={`${appOrigin(env)}/fonts/brand.css`} />
        <style>{raw(`body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f4f1ea;color:#141414;font:16px/1.5 'Inter Tight',system-ui,sans-serif;padding:24px}
main{max-width:520px}h1{font:700 clamp(38px,7vw,64px)/1 'Bricolage Grotesque',system-ui,sans-serif;letter-spacing:-.03em;margin:0 0 18px}
a{color:inherit}p{margin:0 0 14px;font-size:18px}.m{font:12px/1.4 'JetBrains Mono',monospace;letter-spacing:.08em;text-transform:uppercase;color:#666;margin-top:28px}`)}</style>
      </head>
      <body>
        <main>
          <h1>{title}</h1>
          <p>{text}</p>
          <p class="m">Portfolios made with <a href={appOrigin(env)}>{env.BRAND_NAME}</a></p>
        </main>
      </body>
    </html>
  );
  return html(`<!doctype html>${page.toString()}`, status);
}

/** Handles every request to a student's own address. */
export async function handleStudentSite(request: Request, env: Env, host: Extract<HostKind, { kind: 'subdomain' | 'custom' }>): Promise<Response> {
  const url = new URL(request.url);
  const site = host.kind === 'subdomain' ? await db.siteBySlug(env.DB, host.slug) : await db.siteByDomain(env.DB, host.host);

  // Send www.example.com to example.com (or the other way round, whichever the student set up).
  if (site && host.kind === 'custom' && site.custom_domain && url.hostname !== site.custom_domain) {
    return Response.redirect(`https://${site.custom_domain}${url.pathname}${url.search}`, 301);
  }
  if (url.pathname.startsWith('/media/')) {
    const [, , asset, file] = url.pathname.split('/');
    return serveMedia(env, asset ?? '', file ?? '', request);
  }
  if (!site) return notice(env, 'Nothing here yet', `No one has published a portfolio at this address. Make your own with ${env.BRAND_NAME}.`, 404);
  if (site.status === 'suspended') return notice(env, 'Site unavailable', 'This portfolio has been taken down.', 410);
  if (!isLive(site)) return notice(env, 'Coming soon', 'This portfolio is not published right now. Check back soon.', 404);

  const content = db.parseContent(site.published_content);
  const assets = await db.siteAssets(env.DB, site.id);
  const plan = site.plan ? PLANS[site.plan] : null;
  const resumeAsset = plan?.resumeDownload && content.about.resume ? assets.find((a) => a.id === content.about.resume && a.kind === 'resume') : undefined;

  if (url.pathname === '/robots.txt') {
    return new Response(`User-agent: *\nAllow: /\nSitemap: ${url.origin}/sitemap.xml\n`, { headers: { 'Content-Type': 'text/plain' } });
  }
  const view = viewFor(env, {
    content, assets, base: '', origin: url.origin, preview: false, plan: site.plan,
    contactAction: '/api/contact', resumeUrl: resumeAsset ? '/resume.pdf' : null,
  });
  if (url.pathname === '/sitemap.xml') {
    const paths = ['/', '/about/', ...view.groups.map((g) => `/g/${g.id}/`), ...view.projects.map(projectPath)];
    const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths.map((p) => `<url><loc>${url.origin}${p}</loc></url>`).join('')}</urlset>`;
    return new Response(body, { headers: { 'Content-Type': 'application/xml' } });
  }
  if (url.pathname === '/resume.pdf') {
    if (!resumeAsset) return notice(env, 'Not found', 'There is no résumé download on this site.', 404);
    return serveResume(env, resumeAsset.id, `${content.person.name || 'resume'}.pdf`);
  }
  if (url.pathname === '/api/contact') return contact(request, env, site, content, url);

  const slash = canonicalSlash(url.pathname);
  if (slash) return Response.redirect(`${url.origin}${slash}${url.search}`, 301);
  return sitePageResponse(view, url.pathname, { 'Cache-Control': 'public, max-age=60' });
}

async function contact(request: Request, env: Env, site: db.SiteRow, content: SiteContent, url: URL): Promise<Response> {
  const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
  if (request.method !== 'POST') return json({ ok: false, error: 'Method not allowed.' }, 405);
  const origin = request.headers.get('Origin');
  if (origin) {
    let host = '';
    try { host = new URL(origin).host; } catch { /* not a URL */ }
    if (host !== url.host) return json({ ok: false, error: 'This form can only be sent from the site.' }, 403);
  }
  if (!content.contact.enabled) return json({ ok: false, error: 'The contact form is switched off.' }, 404);

  const wantsPage = !(request.headers.get('Accept') ?? '').includes('application/json');
  const done = () => (wantsPage ? Response.redirect(`${url.origin}/contact/thanks/`, 303) : json({ ok: true }));
  const fail = (status: number, error: string, errors?: Record<string, string>) =>
    wantsPage ? new Response(`${error}\n\nGo back to try again.`, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }) : json({ ok: false, error, errors }, status);

  if (env.CONTACT_LIMITER) {
    const { success } = await env.CONTACT_LIMITER.limit({ key: `${site.id}:${request.headers.get('CF-Connecting-IP') ?? 'local'}` });
    if (!success) return fail(429, 'Too many messages in a short time. Please wait a minute and try again.');
  }
  const raw = await request.text();
  if (raw.length > 20_000) return fail(400, 'That message is too long.');
  let fields: Record<string, unknown> = {};
  const type = request.headers.get('Content-Type') ?? '';
  try {
    fields = type.includes('application/json') ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw));
  } catch {
    return fail(400, 'That message could not be read. Please try again.');
  }
  const first = content.person.name.split(' ')[0] || 'them';
  const parsed = parseSubmission(fields, content.contact.topics, first);
  if (!parsed.ok) {
    if (parsed.spam) return done(); // bots get a normal-looking success so they do not adapt
    return fail(400, Object.values(parsed.errors)[0], parsed.errors);
  }
  const owner = await db.getUser(env.DB, site.user_id);
  if (!owner) return fail(503, 'This site cannot receive messages right now.');
  const mail = buildContactEmail(parsed.value, url.host, env.BRAND_NAME);
  const sent = await sendMail(env, {
    to: owner.email,
    fromName: `${url.host} contact form`,
    replyTo: { email: parsed.value.email, name: parsed.value.name },
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
  });
  if (!sent) return fail(502, `Your message could not be sent just now. Please try again${content.person.publicEmail ? ', or email directly' : ''}.`);
  return done();
}

/**
 * The owner's draft preview at /preview/<siteId>/... on the app address.
 * `designOverride` lets the editor show a design before it is saved (?design=<base64 JSON>).
 */
export async function previewResponse(env: Env, site: db.SiteRow, rest: string, origin: string, designOverride?: unknown): Promise<Response> {
  const content = db.parseContent(site.content);
  if (designOverride) content.design = normalizeDesign(designOverride);
  const assets = await db.siteAssets(env.DB, site.id);
  const view = viewFor(env, {
    content, assets, base: `/preview/${site.id}`, origin, preview: true, plan: site.plan, contactAction: null,
    resumeUrl: content.about.resume ? `/api/sites/${site.id}/resume` : null,
  });
  return sitePageResponse(view, rest || '/', { 'Cache-Control': 'no-store', 'X-Frame-Options': 'SAMEORIGIN' });
}

/**
 * What other students see of a site: the Community view, at
 * /community/site/<siteId>/... on the app address, shown inside a frame.
 *
 * It draws the latest saved draft with the student's own design, minus the
 * ways to reach them: no contact form and no résumé, ever, and no email or
 * links unless they switched "show my contact details" on. The caller checks
 * who may see it (src/community/access.ts).
 */
export async function communityResponse(env: Env, site: db.SiteRow, rest: string, origin: string): Promise<Response> {
  const content = db.parseContent(site.content);
  content.contact = { ...content.contact, enabled: false };
  content.about = { ...content.about, resume: '' };
  if (!site.show_contact) content.person = { ...content.person, publicEmail: '', links: [] };
  const assets = await db.siteAssets(env.DB, site.id);
  const view = viewFor(env, {
    content, assets, base: `/community/site/${site.id}`, origin, preview: true, plan: site.plan,
    contactAction: null, resumeUrl: null, noBadge: true, newTabLinks: true,
  });
  return sitePageResponse(view, rest || '/', {
    'Cache-Control': 'private, no-store',
    'X-Frame-Options': 'SAMEORIGIN',
    'Content-Security-Policy': await communityCsp(),
  });
}

let scriptHash: Promise<string> | null = null;

/**
 * Student-written pages are shown here at the app address, where the session
 * cookie lives. Everything in them is escaped already; this policy is the
 * second lock: only our own stylesheets, fonts and images, and only the one
 * script the renderer itself writes.
 */
async function communityCsp(): Promise<string> {
  scriptHash ??= crypto.subtle.digest('SHA-256', new TextEncoder().encode(SCRIPT)).then((d) => toBase64(new Uint8Array(d)));
  return [
    "default-src 'none'", "img-src 'self' data:", "style-src 'self' 'unsafe-inline'", "font-src 'self'",
    `script-src 'sha256-${await scriptHash}'`, "connect-src 'none'", "form-action 'none'", "base-uri 'none'", "frame-ancestors 'self'",
  ].join('; ');
}

/** A published site through the app address, at /s/<slug>/... (handy before the domains are set up). */
export async function pathSiteResponse(env: Env, slug: string, rest: string, origin: string): Promise<Response> {
  const site = await db.siteBySlug(env.DB, slug);
  if (!site || !isLive(site)) return notice(env, 'Nothing here yet', 'No portfolio is published at this address.', 404);
  const content = db.parseContent(site.published_content);
  const assets = await db.siteAssets(env.DB, site.id);
  const view = viewFor(env, { content, assets, base: `/s/${slug}`, origin, preview: false, plan: site.plan, contactAction: null });
  return sitePageResponse(view, rest || '/', { 'Cache-Control': 'public, max-age=60' });
}

/**
 * How the home page's live demo asks for a sample: the same student's work
 * under another design, optionally with the visitor's own name on it.
 */
export interface SampleVariant {
  /** Use this design instead of the sample's own. */
  design?: Design;
  /** Shown in place of the sample student's name. */
  name?: string;
  /** No "sample site" bar: the page is being shown inside the home page's frame. */
  embed?: boolean;
}

/** A sample site (a made-up student), at /samples/<id>/... */
export function sampleResponse(env: Env, sample: { content: SiteContent; assets: db.AssetRow[]; mediaUrl: (id: string, w: number) => string }, id: string, rest: string, origin: string, variant: SampleVariant = {}): Response {
  let content = sample.content;
  if (variant.design || variant.name) {
    content = structuredClone(sample.content);
    if (variant.design) content.design = normalizeDesign(variant.design);
    if (variant.name) {
      const full = content.person.name;
      const was = full.split(' ')[0];
      content.person.name = variant.name;
      if (was) content.about.greeting = content.about.greeting.replace(was, variant.name.split(' ')[0]);
      if (full) content.seo.description = content.seo.description.replaceAll(full, variant.name);
    }
  }
  const view = viewFor(env, {
    content,
    assets: sample.assets,
    base: `/samples/${id}`,
    origin,
    preview: true,
    plan: 'pro',
    contactAction: null,
    mediaUrl: sample.mediaUrl,
    embed: variant.embed,
  });
  return sitePageResponse(view, rest || '/', { 'Cache-Control': 'public, max-age=300' });
}

export { link };
