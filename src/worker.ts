// Wallspace's Worker. Every request comes here first and is sent on by address:
// the app (marketing, wizard, admin, API) or a student's site.
import { Hono } from 'hono';
import type { Env } from './env.ts';
import { isAdmin, loadUser, type AppEnv } from './lib/auth.ts';
import * as db from './lib/db.ts';
import { classifyHost } from './lib/hosts.ts';
import { admin } from './routes/admin.tsx';
import { api } from './routes/api.ts';
import { marketing } from './routes/marketing.tsx';
import { serveMedia } from './routes/media.ts';
import { getSample } from './content/samples.ts';
import { handleStudentSite, notice, pathSiteResponse, previewResponse, sampleResponse } from './routes/sites.tsx';
import { stripeWebhook } from './routes/stripe.ts';
import { wizardShell } from './routes/wizard.tsx';

export { DraftSiteWorkflow } from './workflows/draft-site.ts';

const app = new Hono<AppEnv>();

app.use('*', async (c, next) => {
  await next();
  // Responses from env.ASSETS (and fetch) have read-only headers: copy before changing them.
  c.res = new Response(c.res.body, c.res);
  c.res.headers.set('X-Content-Type-Options', 'nosniff');
  c.res.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (new URL(c.req.url).protocol === 'https:') c.res.headers.set('Strict-Transport-Security', 'max-age=31536000');
});
app.use('*', loadUser);

app.get('/media/:asset/:file', (c) => serveMedia(c.env, c.req.param('asset'), c.req.param('file'), c.req.raw));
app.get('/samples/media/*', (c) => c.env.ASSETS.fetch(c.req.raw));

app.get('/samples/', (c) => c.redirect('/samples', 301));
app.get('/samples/:id{[a-z0-9-]+}', (c) => c.redirect(`/samples/${c.req.param('id')}/`, 301));
app.get('/samples/:id{[a-z0-9-]+}/*', (c) => {
  const id = c.req.param('id');
  const sample = getSample(id);
  if (!sample) return notice(c.env, 'Not found', 'There is no sample site at this address.', 404);
  const url = new URL(c.req.url);
  return sampleResponse(c.env, sample, id, url.pathname.slice(`/samples/${id}`.length), url.origin);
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
app.get('/start', wizardShell);
app.get('/start/*', wizardShell);
app.get('/app', wizardShell);
app.get('/app/*', (c, next) => (/\.(js|css|map)$/.test(c.req.path) ? next() : wizardShell(c)));
app.route('/', marketing);

// Fonts, site stylesheets, the wizard bundle and images.
app.all('*', async (c) => {
  const res = await c.env.ASSETS.fetch(c.req.raw);
  if (res.status === 404) return notice(c.env, 'Not found', 'There is nothing at this address.', 404);
  if (/^\/(fonts|samples\/media)\//.test(c.req.path)) {
    const headers = new Headers(res.headers);
    headers.set('Cache-Control', 'public, max-age=31536000, immutable');
    return new Response(res.body, { status: res.status, headers });
  }
  return res;
});

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);
    const host = classifyHost(url.host, env.APP_HOST, env.SITES_DOMAIN);
    if (host.kind === 'redirect') return Response.redirect(`${url.protocol}//${host.to}${url.pathname}${url.search}`, 301);
    if (host.kind === 'app') return app.fetch(request, env, ctx);
    // Shared files (fonts, site stylesheets) are served on student addresses too.
    if (/^\/(fonts|site)\//.test(url.pathname)) return env.ASSETS.fetch(request);
    return handleStudentSite(request, env, host);
  },
} satisfies ExportedHandler<Env>;
