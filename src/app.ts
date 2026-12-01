// Everything served at the app address (APP_HOST): marketing pages, the
// wizard, the API, admin, previews and sample sites. src/worker.ts sends
// requests here or to a student's site, by address.
import { Hono } from 'hono';
import { isAdmin, loadUser, type AppEnv } from './lib/auth.ts';
import * as db from './lib/db.ts';
import { admin } from './routes/admin.tsx';
import { api } from './routes/api.ts';
import { community } from './routes/community.tsx';
import { marketing } from './routes/marketing.tsx';
import { serveMedia } from './routes/media.ts';
import { getSample, sampleVariant } from './content/samples.ts';
import { notice, pathSiteResponse, previewResponse, sampleResponse } from './routes/sites.tsx';
import { stripeWebhook } from './routes/stripe.ts';
import { wizardShell } from './routes/wizard.tsx';

export const app = new Hono<AppEnv>();

/** Files that are the same for everyone: no need to look up who is signed in. */
const STATIC = /^\/(fonts|site|brand|media|samples\/media)\/|^\/app\/.+\.(js|css|map)$/;

app.use('*', async (c, next) => {
  await next();
  // Responses from env.ASSETS (and fetch) have read-only headers: copy before changing them.
  c.res = new Response(c.res.body, c.res);
  const h = c.res.headers;
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (new URL(c.req.url).protocol === 'https:') h.set('Strict-Transport-Security', 'max-age=31536000');
  // Our pages may only be framed by our own pages (the editor's preview, the
  // Community view), never by another site.
  if ((h.get('Content-Type') ?? '').startsWith('text/html') && !h.has('Content-Security-Policy')) {
    h.set('Content-Security-Policy', "frame-ancestors 'self'");
  }
});
app.use('*', async (c, next) => {
  if (STATIC.test(c.req.path)) {
    c.set('user', null);
    return next();
  }
  return loadUser(c, next);
});

app.get('/media/:asset/:file', (c) => serveMedia(c.env, c.req.param('asset'), c.req.param('file'), c.req.raw));
app.get('/samples/media/*', (c) => c.env.ASSETS.fetch(c.req.raw));

app.get('/samples/', (c) => c.redirect('/samples', 301));
app.get('/samples/:id{[a-z0-9-]+}', (c) => c.redirect(`/samples/${c.req.param('id')}/`, 301));
app.get('/samples/:id{[a-z0-9-]+}/*', (c) => {
  const id = c.req.param('id');
  const sample = getSample(id);
  if (!sample) return notice(c.env, 'Not found', 'There is no sample site at this address.', 404);
  const url = new URL(c.req.url);
  return sampleResponse(c.env, sample, id, url.pathname.slice(`/samples/${id}`.length), url.origin, sampleVariant(sample, url.searchParams));
});

// The owner's draft preview. Only the owner (or an admin) can open it.
app.get('/preview/:siteId/*', async (c) => {
  const site = await db.getSite(c.env.DB, c.req.param('siteId'));
  const user = c.get('user');
  if (!site || !user || (site.user_id !== user.id && !isAdmin(c.env, user))) {
    return notice(c.env, 'Sign in to preview', 'This preview is only visible to the person who made it.', 404);
  }
  const url = new URL(c.req.url);
  const rest = url.pathname.slice(`/preview/${site.id}`.length);
  let design: unknown;
  const encoded = url.searchParams.get('design');
  if (encoded) {
    try { design = JSON.parse(decodeURIComponent(escape(atob(encoded)))); } catch { /* ignore a bad override */ }
  }
  return previewResponse(c.env, site, rest, url.origin, design);
});
app.get('/preview/:siteId', (c) => c.redirect(`/preview/${c.req.param('siteId')}/`, 302));

app.get('/s/:slug/*', (c) => {
  const slug = c.req.param('slug');
  const url = new URL(c.req.url);
  return pathSiteResponse(c.env, slug, url.pathname.slice(`/s/${slug}`.length), url.origin);
});

app.post('/stripe/webhook', (c) => stripeWebhook(c));
app.route('/api', api);
app.route('/admin', admin);
app.route('/community', community);
app.get('/start', wizardShell);
app.get('/start/*', wizardShell);
app.get('/app', wizardShell);
app.get('/app/*', (c, next) => (/\.(js|css|map)$/.test(c.req.path) ? next() : wizardShell(c)));
app.route('/', marketing);

// Fonts, site stylesheets, the wizard bundle and images.
app.all('*', async (c) => {
  const res = await c.env.ASSETS.fetch(c.req.raw);
  if (res.status === 404) return notice(c.env, 'Not found', 'There is nothing at this address.', 404);
  const cache = cacheFor(c.req.path, new URL(c.req.url).searchParams.has('v'));
  if (!cache || res.status !== 200) return res;
  const headers = new Headers(res.headers);
  headers.set('Cache-Control', cache);
  return new Response(res.body, { status: res.status, headers });
});

const FOREVER = 'public, max-age=31536000, immutable';

/** How long browsers may keep a static file. `versioned` means its address carries ?v=<deploy>. */
export function cacheFor(path: string, versioned: boolean): string | null {
  // Named by content (fonts come from packages; sample images and bundle chunks have a hash or random id).
  if (/^\/(fonts|samples\/media)\/|^\/app\/chunks\//.test(path)) return FOREVER;
  if (versioned && /\.(css|js)$/.test(path)) return FOREVER;
  // Brand images keep their names when they change, so only a day.
  if (/^\/brand\/.+\.(webp|png|svg|jpg)$/.test(path)) return 'public, max-age=86400';
  return null;
}
