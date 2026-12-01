// Admin pages at /admin/*, for people listed in ADMIN_EMAILS. Everyone else
// gets a plain 404, so the pages do not reveal that they exist.
//
// Every change is a POST form. A post must carry our own Origin header and a
// hidden token tied to the signed-in admin; anything else is refused.
import { Hono } from 'hono';
import { PLANS } from '../config.ts';
import type { Env } from '../env.ts';
import { isAdmin, type AppEnv, type Ctx } from '../lib/auth.ts';
import * as db from '../lib/db.ts';
import { attachRegisteredDomain, removeDomain } from '../lib/domains.ts';
import { sendMail, siteDeletedMail } from '../lib/email.ts';
import { cancelAtPeriodEnd, stripeReady } from '../lib/stripe.ts';
import { Action, back, checkPost, csrfToken, date, dateTime, int, money, returnTo, Shell } from './admin-kit.tsx';
import { communityAdmin } from './admin-community.tsx';
import { schoolsAdmin } from './admin-schools.tsx';
import { pageResponse } from './brand.tsx';
import { imageKey, resumeKey } from './media.ts';
import { isLive, notice, siteUrl } from './sites.tsx';

export const admin = new Hono<AppEnv>();

/**
 * Approximate Claude prices, in US dollars per million tokens, for the cost
 * estimate on the overview. Models not listed use DEFAULT_PRICE.
 */
export const AI_PRICES: Record<string, { input: number; output: number }> = {
  // US dollars per million tokens (https://platform.claude.com/docs/en/about-claude/pricing).
  'claude-opus-5-5': { input: 4, output: 20 },
  // Screens Community comments (src/ai/screen.ts). Prompts there are far below the 100K-token threshold.
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
};
const DEFAULT_PRICE = AI_PRICES['claude-opus-5-5'];

export function aiCost(rows: { model: string; input: number; output: number }[]): number {
  return rows.reduce((sum, r) => {
    const p = AI_PRICES[r.model] ?? DEFAULT_PRICE;
    return sum + ((r.input ?? 0) / 1e6) * p.input + ((r.output ?? 0) / 1e6) * p.output;
  }, 0);
}

const DAY = 86_400_000;

/* ---------------- Access and CSRF ---------------- */

admin.use('*', async (c, next) => {
  if (!isAdmin(c.env, c.get('user'))) return notice(c.env, 'Not found', 'There is nothing at this address.', 404);
  c.header('Cache-Control', 'no-store');
  c.header('X-Frame-Options', 'DENY');
  await next();
});

function SitesTable({ c, sites, token }: { c: Ctx; sites: db.AdminSiteRow[]; token: string }) {
  if (!sites.length) return <p class="empty">No sites yet.</p>;
  return (
    <div class="table-wrap">
      <table class="data">
        <thead>
          <tr><th>Email</th><th>Name</th><th>Address</th><th>Status</th><th>Plan</th><th>Paid until</th><th>Review</th><th>Links</th><th>Actions</th></tr>
        </thead>
        <tbody>
          {sites.map((s) => {
            const live = isLive(s) ? siteUrl(c.env, s) : null;
            const base = `/admin/sites/${encodeURIComponent(s.id)}`;
            return (
              <tr>
                <td>{s.email}<div class="mono muted">{s.id}</div></td>
                <td>{s.user_name ?? '—'}</td>
                <td class="mono">{s.slug ?? '—'}{s.custom_domain && <div class="muted">{s.custom_domain} ({s.domain_status})</div>}</td>
                <td><span class={`tag ${s.status}`}>{s.status}</span></td>
                <td>{s.plan ? PLANS[s.plan]?.name ?? s.plan : '—'}</td>
                <td class="mono">{date(s.paid_until)}</td>
                <td><span class={`tag ${s.review_status}`}>{s.review_status}</span>{s.review_note && <div class="muted">{s.review_note}</div>}</td>
                <td>
                  <a href={`/preview/${encodeURIComponent(s.id)}/`}>Preview</a>
                  {live && <><br /><a href={live} rel="noopener">Live</a></>}
                </td>
                <td>
                  <div class="actions">
                    {s.status === 'suspended'
                      ? <Action action={`${base}/restore`} label="Restore" token={token} />
                      : <Action action={`${base}/suspend`} label="Suspend" token={token} confirm={`Suspend ${s.slug ?? s.id}? Visitors will see "Site unavailable".`} />}
                    {s.review_status === 'flagged' && <Action action={`${base}/approve`} label="Approve" token={token} />}
                    <Action action={`${base}/delete`} label="Delete" token={token} danger confirm={`Delete ${s.slug ?? s.id} and all its files for good? This cannot be undone.`} />
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function DomainTable({ sites, token }: { sites: db.AdminSiteRow[]; token: string }) {
  if (!sites.length) return <p class="empty">No domains waiting to be registered.</p>;
  return (
    <div class="table-wrap">
      <table class="data">
        <thead><tr><th>Domain</th><th>Email</th><th>Site</th><th>Plan</th><th>Asked</th><th></th></tr></thead>
        <tbody>
          {sites.map((s) => (
            <tr>
              <td class="mono">{(s.custom_domain ?? '').replace(/^www\./, '')}<div class="muted">connects as {s.custom_domain}</div></td>
              <td>{s.email}</td>
              <td class="mono">{s.slug ?? s.id}</td>
              <td>{s.plan ? PLANS[s.plan]?.name ?? s.plan : 'not paid'}</td>
              <td class="mono">{dateTime(s.updated_at)}</td>
              <td><Action action={`/admin/domains/${encodeURIComponent(s.id)}/connect`} label="Registered — connect it" token={token} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function JobsTable({ jobs }: { jobs: db.FailedJobRow[] }) {
  if (!jobs.length) return <p class="empty">No failed jobs.</p>;
  return (
    <div class="table-wrap">
      <table class="data">
        <thead><tr><th>When</th><th>Site</th><th>Email</th><th>Step</th><th>Error</th></tr></thead>
        <tbody>
          {jobs.map((j) => (
            <tr>
              <td class="mono">{dateTime(j.updated_at)}</td>
              <td class="mono"><a href={`/preview/${encodeURIComponent(j.site_id)}/`}>{j.slug ?? j.site_id}</a><div class="muted">{j.id}</div></td>
              <td>{j.email ?? '—'}</td>
              <td>{j.step ?? '—'}</td>
              <td>{j.error ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ---------------- Pages ---------------- */

admin.route('/schools', schoolsAdmin);
admin.route('/community', communityAdmin);

admin.get('/', async (c) => {
  const [counts, usage, domains, jobs] = await Promise.all([
    db.adminCounts(c.env.DB),
    db.usageSince(c.env.DB, Date.now() - 30 * DAY),
    db.domainRequests(c.env.DB),
    db.failedJobs(c.env.DB, 5),
  ]);
  const token = await csrfToken(c);
  const totals = usage.reduce((t, r) => ({ input: t.input + (r.input ?? 0), output: t.output + (r.output ?? 0), calls: t.calls + (r.calls ?? 0) }), { input: 0, output: 0, calls: 0 });
  const stat = (label: string, value: string | number) => <div class="stat"><p class="label">{label}</p><b>{value}</b></div>;
  return pageResponse(
    <Shell c={c} title="Overview" current="/admin">
      <h2>People and sites</h2>
      <div class="stats">
        {stat('Users', int(counts.users))}
        {stat('Sites', int(counts.sites))}
        {stat('Published', int(counts.published))}
        {stat('Paid', int(counts.paid))}
        {stat('Flagged for review', int(counts.flagged))}
        {stat('Suspended', int(counts.byStatus.suspended))}
      </div>
      <p class="muted" style="margin-top:12px">By status: {Object.entries(counts.byStatus).map(([k, v]) => `${k} ${v}`).join(' · ')}</p>

      <h2>AI usage, last 30 days</h2>
      <div class="stats">
        {stat('Claude calls', int(totals.calls))}
        {stat('Input tokens', int(totals.input))}
        {stat('Output tokens', int(totals.output))}
        {stat('Approx. cost', money(aiCost(usage)))}
      </div>
      {usage.length > 0 && (
        <table class="data" style="margin-top:14px">
          <thead><tr><th>Model</th><th class="num">Calls</th><th class="num">Input</th><th class="num">Output</th><th class="num">Approx. cost</th></tr></thead>
          <tbody>
            {usage.map((r) => <tr><td class="mono">{r.model}</td><td class="num">{int(r.calls)}</td><td class="num">{int(r.input)}</td><td class="num">{int(r.output)}</td><td class="num">{money(aiCost([r]))}</td></tr>)}
          </tbody>
        </table>
      )}
      <p class="muted" style="margin-top:10px">Cost assumes {Object.entries(AI_PRICES).map(([m, p]) => `${m}: $${p.input} per million input tokens, $${p.output} per million output tokens`).join('; ')}.</p>

      <h2>Domain requests ({domains.length})</h2>
      <DomainTable sites={domains} token={token} />

      <h2>Latest failed jobs</h2>
      <JobsTable jobs={jobs} />
      <p style="margin-top:12px"><a href="/admin/jobs">All failed jobs</a> · <a href="/admin/sites">All sites</a></p>
    </Shell>,
    200,
    { 'Cache-Control': 'no-store' },
  );
});

admin.get('/sites', async (c) => {
  const [sites, token] = await Promise.all([db.adminSites(c.env.DB), csrfToken(c)]);
  return pageResponse(
    <Shell c={c} title={`Sites (${sites.length})`} current="/admin/sites">
      <SitesTable c={c} sites={sites} token={token} />
    </Shell>,
    200,
    { 'Cache-Control': 'no-store' },
  );
});

admin.get('/domains', async (c) => {
  const [sites, token] = await Promise.all([db.domainRequests(c.env.DB), csrfToken(c)]);
  return pageResponse(
    <Shell c={c} title="Domain requests" current="/admin/domains">
      <p class="muted" style="margin-bottom:16px">Register the domain (for example with Cloudflare Registrar), then press the button to connect it to the student’s site.</p>
      <DomainTable sites={sites} token={token} />
    </Shell>,
    200,
    { 'Cache-Control': 'no-store' },
  );
});

admin.get('/jobs', async (c) => {
  const jobs = await db.failedJobs(c.env.DB);
  return pageResponse(
    <Shell c={c} title="Failed jobs" current="/admin/jobs">
      <JobsTable jobs={jobs} />
    </Shell>,
    200,
    { 'Cache-Control': 'no-store' },
  );
});

/* ---------------- Actions ---------------- */

/** Deletes a site's stored files in R2 (mirrors deleteFiles in routes/api.ts). */
async function deleteAssetFiles(env: Env, asset: db.AssetRow): Promise<void> {
  const keys = asset.kind === 'resume' ? [resumeKey(asset.id)] : db.assetVariants(asset).map((w) => imageKey(asset.id, w));
  if (keys.length) await env.FILES.delete(keys);
}

admin.post('/sites/:id/:action{suspend|restore|approve|delete}', async (c) => {
  const to = returnTo(c);
  const form = await c.req.parseBody();
  if (!(await checkPost(c, form))) return back(c, to, 'err=refused');
  const site = await db.getSite(c.env.DB, c.req.param('id'));
  if (!site) return back(c, to, 'err=missing');
  const action = c.req.param('action');
  try {
    if (action === 'suspend') {
      await db.setSiteStatus(c.env.DB, site.id, 'suspended');
      return back(c, to, 'done=suspended');
    }
    if (action === 'restore') {
      const paid = (site.paid_until ?? 0) > Date.now();
      await db.setSiteStatus(c.env.DB, site.id, site.published_content && paid ? 'published' : 'ready');
      return back(c, to, 'done=restored');
    }
    if (action === 'approve') {
      await db.setReview(c.env.DB, site.id, 'approved', null);
      return back(c, to, 'done=approved');
    }
    // delete: the same clean-up as when a student deletes their own site.
    if (site.stripe_subscription_id && stripeReady(c.env)) {
      try { await cancelAtPeriodEnd(c.env, site.stripe_subscription_id); } catch (error) { console.error('Admin delete: cancel failed', (error as Error).message); }
    }
    if (site.custom_domain) await removeDomain(c.env, site);
    for (const a of await db.siteAssets(c.env.DB, site.id)) await deleteAssetFiles(c.env, a);
    const owner = await db.getUser(c.env.DB, site.user_id);
    await db.deleteSite(c.env.DB, site.id);
    console.log(`Admin ${c.get('user')?.email} deleted site ${site.id}`);
    if (owner) await sendMail(c.env, siteDeletedMail(c.env, site, owner.email, true));
    return back(c, to, 'done=deleted');
  } catch (error) {
    console.error(`Admin ${action} failed`, site.id, (error as Error).message);
    return back(c, to, 'err=failed');
  }
});

admin.post('/domains/:id/connect', async (c) => {
  const to = returnTo(c) === '/admin' ? '/admin' : '/admin/domains';
  const form = await c.req.parseBody();
  if (!(await checkPost(c, form))) return back(c, to, 'err=refused');
  const result = await attachRegisteredDomain(c.env, c.req.param('id'));
  if (!result.ok) return back(c, to, `err=failed&detail=${encodeURIComponent(result.error ?? '')}`);
  return back(c, to, 'done=connected');
});
