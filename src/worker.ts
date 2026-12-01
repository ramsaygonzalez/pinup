// Wallspace's Worker. Every request comes here first and is sent on by address:
// the app (marketing, wizard, admin, API; see src/app.ts) or a student's site.
import { app } from './app.ts';
import { runDaily } from './community/digest.ts';
import type { Env } from './env.ts';
import { classifyHost } from './lib/hosts.ts';
import { handleStudentSite } from './routes/sites.tsx';

export { DraftSiteWorkflow } from './workflows/draft-site.ts';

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

  // Once a day (see "triggers" in wrangler.jsonc): digest emails and clearing out what has expired.
  async scheduled(_controller, env, ctx): Promise<void> {
    ctx.waitUntil(runDaily(env));
  },
} satisfies ExportedHandler<Env>;
