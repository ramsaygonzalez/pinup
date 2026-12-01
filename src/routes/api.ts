// The JSON API the wizard talks to. The contract (request and response shapes)
// is in src/shared/api.ts; keep the two in step.
import { Hono, type MiddlewareHandler } from 'hono';
import { LIMITS, PLAN_ORDER, PLANS, type PlanId } from '../config.ts';
import { cleanContent } from '../content/clean.ts';
import { describeDesign, FONTS, generateDesign, LAYOUT, PAIRINGS, TYPE } from '../content/design.ts';
import { referencedAssets, siteContentSchema, type SiteContent } from '../content/schema.ts';
import { cannotShare } from '../community/access.ts';
import * as cdb from '../community/db.ts';
import { guessDiscipline, isDiscipline } from '../community/disciplines.ts';
import { displayName, isVerified, VERIFIED_FOR_MS } from '../community/schools.ts';
import { finishSchoolVerify, removeSchool, startSchoolVerify } from '../community/verify.ts';
import { appOrigin, isDev } from '../env.ts';
import { finishSignIn, isAdmin, signOut, startSignIn, type AppEnv, type Ctx } from '../lib/auth.ts';
import { newId } from '../lib/crypto.ts';
import * as db from '../lib/db.ts';
import { connectDomain, refreshDomain, removeDomain, requestRegistration } from '../lib/domains.ts';
import { alertAdmins, sendMail, siteDeletedMail } from '../lib/email.ts';
import { checkSlug } from '../lib/hosts.ts';
import { billingPortal, cancelAtPeriodEnd, createCheckout, stripeReady } from '../lib/stripe.ts';
import { mediaUrl } from '../render/media.ts';
import type { AssetInfo, ConfigResponse, JobInfo, Sharing, SharingRequest, SiteDetail, SiteSummary, UploadMeta, UserInfo } from '../shared/api.ts';
import { imageKey, resumeKey, serveResume } from './media.ts';
import { communityApi } from './community-api.ts';
import { isLive, siteUrl } from './sites.tsx';

type SiteEnv = AppEnv;

export const api = new Hono<SiteEnv>();

type Status = 400 | 401 | 403 | 404 | 409 | 413 | 422 | 429 | 500 | 502 | 503;
const fail = (c: Ctx, status: Status, error: string, errors?: Record<string, string>) =>
  c.json({ ok: false, error, ...(errors ? { errors } : {}) }, status);

// Requests that change something must come from the wizard: a custom header
// (which a cross-site form cannot send) and, when present, our own Origin.
api.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) {
    if (c.req.header('X-Wallspace') !== '1') return fail(c, 403, 'This request is missing a header the app adds.');
    const origin = c.req.header('Origin');
    if (origin) {
      let host = '';
      try { host = new URL(origin).host; } catch { /* not a URL */ }
      if (host !== new URL(c.req.url).host) return fail(c, 403, 'This request did not come from the app.');
    }
  }
  await next();
});

/* ---------- config ---------- */

api.get('/config', (c) => {
  const body: ConfigResponse = {
    brand: c.env.BRAND_NAME,
    sitesDomain: c.env.SITES_DOMAIN,
    supportEmail: c.env.SUPPORT_EMAIL,
    dev: isDev(c.env),
    plans: PLAN_ORDER.map((id) => {
      const p = PLANS[id];
      return { id, name: p.name, yearly: p.yearly, setup: p.setup, tagline: p.tagline, features: p.features, customDomain: p.customDomain, maxProjects: p.maxProjects };
    }),
    limits: { freeDrafts: LIMITS.freeDrafts, maxImages: LIMITS.maxImages, maxImageBytes: LIMITS.maxImageBytes, maxResumeBytes: LIMITS.maxResumeBytes, imageWidths: [...LIMITS.imageWidths] },
    fonts: FONTS.map((f) => ({ id: f.id, family: f.family, roles: f.roles, feel: f.feel })),
    designOptions: { layout: LAYOUT, type: TYPE, pairings: PAIRINGS },
  };
  return c.json(body, 200, { 'Cache-Control': 'public, max-age=300' });
});

/* ---------- sign-in ---------- */

async function readJson<T>(c: Ctx): Promise<T | null> {
  try {
    const body = await c.req.json();
    return body && typeof body === 'object' ? (body as T) : null;
  } catch {
    return null;
  }
}

api.post('/auth/start', async (c) => {
  const body = await readJson<{ email?: string }>(c);
  const result = await startSignIn(c, String(body?.email ?? ''));
  if (!result.ok) return fail(c, result.status, result.error, { email: result.error });
  return c.json({ ok: true, ...(result.devCode ? { devCode: result.devCode } : {}) });
});

api.post('/auth/verify', async (c) => {
  const body = await readJson<{ email?: string; code?: string; name?: string }>(c);
  const result = await finishSignIn(c, String(body?.email ?? ''), String(body?.code ?? ''), body?.name ? String(body.name) : undefined);
  if (!result.ok) return fail(c, 400, result.error, { code: result.error });
  return c.json({ ok: true, user: userInfo(c, result.user) });
});

api.post('/auth/logout', async (c) => {
  await signOut(c);
  return c.json({ ok: true });
});

const userInfo = (c: Ctx, u: db.UserRow): UserInfo => ({
  id: u.id,
  email: u.email,
  name: u.name,
  isAdmin: isAdmin(c.env, u),
  firstName: u.first_name,
  lastName: u.last_name,
  displayName: displayName(u.first_name, u.last_name),
  school: u.school_id && u.school_email && u.school_verified_at
    ? { id: u.school_id, name: u.school_name ?? '', email: u.school_email, verifiedAt: u.school_verified_at, renewBy: u.school_verified_at + VERIFIED_FOR_MS, lapsed: !isVerified(u) }
    : null,
  digest: u.digest !== 'off',
});

api.get('/me', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ user: null, sites: [] });
  const sites = await db.userSites(c.env.DB, user.id);
  const summaries: SiteSummary[] = sites.map((s) => ({
    id: s.id,
    name: db.parseContent(s.content).person.name,
    status: s.status,
    slug: s.slug,
    plan: s.plan,
    liveUrl: isLive(s) ? siteUrl(c.env, s) : null,
    updatedAt: s.updated_at,
  }));
  return c.json({ user: userInfo(c, user), sites: summaries });
});

/* ---------- sites ---------- */

const signedIn: MiddlewareHandler<SiteEnv> = async (c, next) => {
  if (!c.get('user')) return fail(c, 401, 'Please sign in again.');
  await next();
};

/** Loads :id and checks it belongs to the signed-in user (or an admin). */
const ownSite: MiddlewareHandler<SiteEnv> = async (c, next) => {
  const user = c.get('user');
  if (!user) return fail(c, 401, 'Please sign in again.');
  const site = await db.getSite(c.env.DB, c.req.param('id') ?? '');
  if (!site || (site.user_id !== user.id && !isAdmin(c.env, user))) return fail(c, 404, 'That site was not found.');
  c.set('site', site);
  await next();
};

function assetInfo(siteId: string, a: db.AssetRow): AssetInfo {
  if (a.kind === 'resume') return { id: a.id, kind: a.kind, filename: a.filename, width: null, height: null, thumb: null, url: `/api/sites/${siteId}/resume`, colors: [] };
  const widths = db.assetVariants(a);
  return {
    id: a.id,
    kind: a.kind,
    filename: a.filename,
    width: a.width,
    height: a.height,
    thumb: widths.length ? mediaUrl(a.id, widths[0]) : null,
    url: widths.length ? mediaUrl(a.id, widths[widths.length - 1]) : '',
    colors: db.assetColors(a),
  };
}

const jobInfo = (j: db.JobRow | null): JobInfo | null =>
  j ? { id: j.id, status: j.status, step: j.step, error: j.error, createdAt: j.created_at } : null;

const isPaid = (site: db.SiteRow) => !!site.plan && (site.paid_until ?? 0) > Date.now();

function draftsAllowed(site: db.SiteRow): number {
  return LIMITS.freeDrafts + (isPaid(site) ? PLANS[site.plan!].draftsPerYear : 0);
}

async function detail(c: Ctx, site: db.SiteRow): Promise<SiteDetail> {
  const [assets, job] = await Promise.all([db.siteAssets(c.env.DB, site.id), db.latestJob(c.env.DB, site.id)]);
  const content = db.parseContent(site.content);
  // Sites drafted before Community cards existed get theirs here.
  if (!site.card && content.projects.length) site = { ...site, card: await db.refreshCard(c.env.DB, site) };
  return {
    id: site.id,
    status: site.status,
    slug: site.slug,
    plan: site.plan,
    paidUntil: site.paid_until,
    content,
    assets: assets.map((a) => assetInfo(site.id, a)),
    job: jobInfo(job),
    draftsUsed: site.drafts_used,
    draftsAllowed: draftsAllowed(site),
    previewUrl: `/preview/${site.id}/`,
    liveUrl: isLive(site) ? siteUrl(c.env, site) : null,
    customDomain: site.custom_domain,
    domainStatus: site.domain_status,
    domainNote: site.domain_note,
    reviewStatus: site.review_status,
    publishedAt: site.published_at,
    unpublishedChanges: site.status === 'published' && site.published_content !== site.content,
    sharing: sharingInfo(c, site, content),
  };
}

function sharingInfo(c: Ctx, site: db.SiteRow, content: SiteContent): Sharing {
  const owner = cdb.viewerOf(c.env, c.get('user'))!;
  return {
    visibility: site.visibility,
    discipline: site.discipline,
    suggestedDiscipline: guessDiscipline(content.person.headline, ...content.groups.map((g) => g.label)),
    showContact: !!site.show_contact,
    commentsMode: site.comments_mode,
    sharedAt: site.shared_at,
    drafted: !!site.card,
    blocked: cannotShare(owner, site),
    joined: !!owner.community_joined_at,
    communityUrl: `/community/p/${site.id}`,
  };
}

api.post('/sites', signedIn, async (c) => {
  const user = c.get('user')!;
  const body = await readJson<{ name?: string }>(c);
  const existing = await db.userSites(c.env.DB, user.id);
  if (existing.length) return c.json({ ok: true, site: await detail(c, existing[0]) });
  const name = String(body?.name ?? user.name ?? '').trim().slice(0, 80);
  const site = await db.createSite(c.env.DB, user.id, name);
  return c.json({ ok: true, site: await detail(c, site) });
});

api.get('/sites/:id', ownSite, async (c) => c.json({ ok: true, site: await detail(c, c.get('site')) }));

export { cleanContent };

/** Claude is drafting this site right now. */
// Decided by the job, not the site status: a workflow that died must not lock the site forever.
const isBuilding = async (c: Ctx, site: db.SiteRow) => db.hasActiveJob(c.env.DB, site.id);

function zodErrors(issues: { path: PropertyKey[]; message: string }[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of issues.slice(0, 10)) out[i.path.map(String).join('.')] = i.message;
  return out;
}

api.put('/sites/:id/content', ownSite, async (c) => {
  const site = c.get('site');
  if (await isBuilding(c, site)) return fail(c, 409, 'Your site is being drafted. Try again when it is done.');
  const body = await readJson<{ content?: unknown }>(c);
  const parsed = siteContentSchema.safeParse(body?.content);
  if (!parsed.success) return fail(c, 422, 'Some of that could not be saved. Check the highlighted fields.', zodErrors(parsed.error.issues));
  const content = cleanContent(parsed.data, await db.siteAssets(c.env.DB, site.id));
  await db.saveContent(c.env.DB, site.id, content);
  return c.json({ ok: true, content });
});

/* ---------- school email (Wallspace Community) ---------- */

api.post('/school/start', signedIn, async (c) => {
  const user = c.get('user')!;
  const body = await readJson<{ email?: string; firstName?: string; lastName?: string }>(c);
  const result = await startSchoolVerify(c, user, body ?? {});
  if (!result.ok) return fail(c, result.status, result.error, result.field ? { [result.field]: result.error } : undefined);
  const fresh = result.verified ? await db.getUser(c.env.DB, user.id) : null;
  return c.json({ ok: true, verified: result.verified, ...(result.devCode ? { devCode: result.devCode } : {}), ...(fresh ? { user: userInfo(c, fresh) } : {}) });
});

api.post('/school/verify', signedIn, async (c) => {
  const user = c.get('user')!;
  const body = await readJson<{ code?: string }>(c);
  const result = await finishSchoolVerify(c, user, body?.code);
  if (!result.ok) return fail(c, result.status, result.error, result.field ? { [result.field]: result.error } : undefined);
  return c.json({ ok: true, user: userInfo(c, (await db.getUser(c.env.DB, user.id))!) });
});

api.delete('/school', signedIn, async (c) => {
  const user = c.get('user')!;
  await removeSchool(c.env.DB, user.id);
  // Without a school there is no Community: their portfolios stop being shared.
  await cdb.unshareAll(c.env.DB, user.id);
  return c.json({ ok: true, user: userInfo(c, (await db.getUser(c.env.DB, user.id))!) });
});

api.put('/me/digest', signedIn, async (c) => {
  const user = c.get('user')!;
  const body = await readJson<{ on?: boolean }>(c);
  await c.env.DB.prepare('UPDATE users SET digest = ? WHERE id = ?').bind(body?.on === false ? 'off' : 'daily', user.id).run();
  return c.json({ ok: true, user: userInfo(c, (await db.getUser(c.env.DB, user.id))!) });
});

/* ---------- sharing in Wallspace Community ---------- */

api.put('/sites/:id/sharing', ownSite, async (c) => {
  const site = c.get('site');
  const user = c.get('user')!;
  const body = await readJson<SharingRequest>(c);
  const visibility = body?.visibility;
  if (visibility !== 'private' && visibility !== 'school' && visibility !== 'everyone') return fail(c, 400, 'Choose who can see your portfolio.');
  const commentsMode = body?.commentsMode ?? site.comments_mode;
  if (!['open', 'approval', 'off'].includes(commentsMode)) return fail(c, 400, 'Choose how comments work.');
  const discipline = isDiscipline(body?.discipline) ? body.discipline : null;

  if (visibility !== 'private') {
    // Only the student themselves can put their work in front of other students.
    if (site.user_id !== user.id) return fail(c, 403, 'Only the owner can share a portfolio.');
    const viewer = cdb.viewerOf(c.env, user)!;
    const blocked = cannotShare(viewer, site);
    if (blocked) return fail(c, 409, blocked);
    if (!discipline) return fail(c, 400, 'Choose the field your work is in.', { discipline: 'Choose the field your work is in.' });
    if (!user.community_joined_at) {
      if (body?.agree !== true) return fail(c, 400, 'Please read and accept the Community guidelines.', { agree: 'Please read and accept the Community guidelines.' });
      await cdb.acceptGuidelines(c.env.DB, user.id);
      c.set('user', { ...user, community_joined_at: Date.now() });
    }
  }
  await cdb.setSharing(c.env.DB, site.id, { visibility, discipline: discipline ?? site.discipline, showContact: body?.showContact === true, commentsMode: commentsMode as Sharing['commentsMode'] });
  const fresh = (await db.getSite(c.env.DB, site.id))!;
  return c.json({ ok: true, sharing: sharingInfo(c, fresh, db.parseContent(fresh.content)) });
});

/* ---------- uploads ---------- */

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
const isWebp = (b: Uint8Array) => b.length > 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP';
// Safari cannot make WebP in the browser, so it sends JPEG instead.
const isJpeg = (b: Uint8Array) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
const isPdf = (b: Uint8Array) => b.length > 5 && ascii(b, 0, 5) === '%PDF-';

api.post('/sites/:id/assets', ownSite, async (c) => {
  const site = c.get('site');
  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    return fail(c, 400, 'That upload could not be read. Please try again.');
  }
  let meta: UploadMeta;
  try {
    meta = JSON.parse(String(form.get('meta') ?? '{}'));
  } catch {
    return fail(c, 400, 'That upload is missing its details.');
  }
  const kind = meta.kind;
  if (!['image', 'portrait', 'resume'].includes(kind)) return fail(c, 400, 'Unknown kind of upload.');
  const filename = String(meta.filename ?? '').slice(0, 200) || null;
  const id = newId('as');

  if (kind === 'resume') {
    const file = form.get('pdf');
    if (!(file instanceof File)) return fail(c, 400, 'Please choose a PDF.');
    if (file.size > LIMITS.maxResumeBytes) return fail(c, 413, `That PDF is too large. The limit is ${Math.round(LIMITS.maxResumeBytes / 1e6)} MB.`);
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!isPdf(bytes)) return fail(c, 400, 'That file is not a PDF. Export your résumé as a PDF and try again.');
    // One résumé per site: replace any earlier one.
    for (const old of (await db.siteAssets(c.env.DB, site.id)).filter((a) => a.kind === 'resume')) {
      await c.env.FILES.delete(resumeKey(old.id));
      await db.deleteAsset(c.env.DB, old.id);
    }
    await c.env.FILES.put(resumeKey(id), bytes, { httpMetadata: { contentType: 'application/pdf' } });
    const row: db.AssetRow = { id, site_id: site.id, kind, filename, width: null, height: null, variants: null, colors: null, bytes: bytes.length, created_at: Date.now() };
    await db.addAsset(c.env.DB, row);
    return c.json({ ok: true, asset: assetInfo(site.id, row) });
  }

  const count = (await db.countAssets(c.env.DB, site.id, 'image')) + (await db.countAssets(c.env.DB, site.id, 'portrait'));
  if (count >= LIMITS.maxImages) return fail(c, 413, `You have reached the limit of ${LIMITS.maxImages} images. Remove some to add more.`);
  const files: [number, Uint8Array, string][] = [];
  for (const w of LIMITS.imageWidths) {
    const file = form.get(`w${w}`);
    if (!(file instanceof File)) continue;
    if (file.size > LIMITS.maxImageBytes) return fail(c, 413, 'That image is too large even after resizing.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const type = isWebp(bytes) ? 'image/webp' : isJpeg(bytes) ? 'image/jpeg' : '';
    if (!type) return fail(c, 400, 'Images must be sent as WebP or JPEG. Please refresh the page and try again.');
    files.push([w, bytes, type]);
  }
  if (!files.length) return fail(c, 400, 'No image was received.');
  await Promise.all(files.map(([w, bytes, type]) => c.env.FILES.put(imageKey(id, w), bytes, { httpMetadata: { contentType: type } })));
  const largest = files[files.length - 1][0];
  const natW = Number(meta.width) || largest;
  const natH = Number(meta.height) || largest;
  const colors = (Array.isArray(meta.colors) ? meta.colors : []).filter((x) => typeof x === 'string' && /^#[0-9a-f]{6}$/i.test(x)).slice(0, 6);
  const row: db.AssetRow = {
    id, site_id: site.id, kind, filename,
    width: largest,
    height: Math.max(1, Math.round((natH * largest) / natW)),
    variants: JSON.stringify(files.map(([w]) => w)),
    colors: JSON.stringify(colors),
    bytes: files.reduce((n, [, b]) => n + b.length, 0),
    created_at: Date.now(),
  };
  await db.addAsset(c.env.DB, row);
  return c.json({ ok: true, asset: assetInfo(site.id, row) });
});

async function deleteFiles(c: Ctx, asset: db.AssetRow): Promise<void> {
  const keys = asset.kind === 'resume' ? [resumeKey(asset.id)] : db.assetVariants(asset).map((w) => imageKey(asset.id, w));
  if (keys.length) await c.env.FILES.delete(keys);
}

api.delete('/sites/:id/assets/:assetId', ownSite, async (c) => {
  const site = c.get('site');
  const asset = await db.getAsset(c.env.DB, c.req.param('assetId'));
  if (!asset || asset.site_id !== site.id) return fail(c, 404, 'That file was not found.');
  if (site.status === 'published' && site.published_content) {
    const live = db.parseContent(site.published_content);
    if (referencedAssets(live).has(asset.id) || live.about.resume === asset.id) {
      return fail(c, 409, 'That file is on your live site. Remove it from your projects and update the live site first.');
    }
  }
  await deleteFiles(c, asset);
  await db.deleteAsset(c.env.DB, asset.id);
  const content = cleanContent(db.parseContent(site.content), await db.siteAssets(c.env.DB, site.id));
  await db.saveContent(c.env.DB, site.id, content);
  return c.json({ ok: true, content });
});

api.get('/sites/:id/resume', ownSite, async (c) => {
  const resume = (await db.siteAssets(c.env.DB, c.get('site').id)).find((a) => a.kind === 'resume');
  if (!resume) return fail(c, 404, 'No résumé uploaded.');
  return serveResume(c.env, resume.id, resume.filename ?? 'resume.pdf');
});

/* ---------- drafting ---------- */

type DraftAbout = { school: string; major: string; gradYear: string; goal: string; notes: string };

async function startJob(c: Ctx, site: db.SiteRow, params: { kind: 'draft' | 'redesign'; about?: DraftAbout; direction?: string }) {
  if (await isBuilding(c, site)) return fail(c, 409, 'Your site is already being drafted.');
  if (site.drafts_used >= draftsAllowed(site)) {
    return fail(c, 429, site.plan
      ? 'You have used all your AI drafts for this year. You can still edit everything by hand.'
      : 'You have used your free drafts. Publish your site to get more, or keep editing by hand.');
  }
  if (c.env.DRAFT_LIMITER) {
    const { success } = await c.env.DRAFT_LIMITER.limit({ key: site.user_id });
    if (!success) return fail(c, 429, 'Please wait a minute before starting another draft.');
  }
  const images = (await db.siteAssets(c.env.DB, site.id)).filter((a) => a.kind === 'image');
  if (!images.length) return fail(c, 400, 'Add at least one image of your work first.');
  if (params.kind === 'redesign' && !db.parseContent(site.content).projects.length) return fail(c, 400, 'Draft your site first.');
  const job = await db.createJob(c.env.DB, site.id);
  // A published site stays live (and keeps its status) while Claude works on the draft copy.
  if (site.status !== 'published') await db.setSiteStatus(c.env.DB, site.id, 'building');
  await db.countDraft(c.env.DB, site.id);
  try {
    await c.env.DRAFT_SITE.create({ id: job.id, params: { jobId: job.id, siteId: site.id, ...params } });
  } catch (error) {
    console.error('Could not start the drafting workflow', (error as Error).message);
    await db.updateJob(c.env.DB, job.id, { status: 'error', error: 'Drafting could not start. Please try again.' });
    await db.setSiteStatus(c.env.DB, site.id, site.status);
    return fail(c, 502, 'Drafting could not start. Please try again.');
  }
  return c.json({ ok: true, job: jobInfo(job) });
}

api.post('/sites/:id/draft', ownSite, async (c) => {
  const body = await readJson<{ about?: Partial<DraftAbout> }>(c);
  const a = body?.about ?? {};
  const clip = (v: unknown, n: number) => String(v ?? '').trim().slice(0, n);
  const about: DraftAbout = { school: clip(a.school, 120), major: clip(a.major, 120), gradYear: clip(a.gradYear, 20), goal: clip(a.goal, 300), notes: clip(a.notes, 3000) };
  return startJob(c, c.get('site'), { kind: 'draft', about });
});

api.post('/sites/:id/redesign', ownSite, async (c) => {
  const body = await readJson<{ direction?: string }>(c);
  return startJob(c, c.get('site'), { kind: 'redesign', direction: String(body?.direction ?? '').trim().slice(0, 300) });
});

api.post('/sites/:id/shuffle', ownSite, async (c) => {
  const site = c.get('site');
  const content = db.parseContent(site.content);
  const colors = (await db.siteAssets(c.env.DB, site.id)).flatMap((a) => db.assetColors(a));
  const seed = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
  const design = generateDesign(seed, { colors, hasFeatureImage: !!(content.person.heroImage || content.person.portrait), projectCount: content.projects.length });
  design.rationale = describeDesign(design);
  return c.json({ ok: true, design });
});

api.get('/sites/:id/job', ownSite, async (c) => c.json({ ok: true, job: jobInfo(await db.latestJob(c.env.DB, c.get('site').id)) }));

/* ---------- addresses & publishing ---------- */

api.get('/slug', signedIn, async (c) => {
  const raw = c.req.query('slug') ?? '';
  const siteId = c.req.query('site');
  const check = checkSlug(raw);
  if (!check.ok) return c.json({ ok: true, slug: raw, available: false, reason: check.reason });
  if (!(await db.slugTaken(c.env.DB, check.slug, siteId))) return c.json({ ok: true, slug: check.slug, available: true });
  let suggestion = '';
  for (let n = 2; n < 50 && !suggestion; n++) {
    const s = `${check.slug.slice(0, 36)}${n}`;
    if (!(await db.slugTaken(c.env.DB, s, siteId))) suggestion = s;
  }
  return c.json({ ok: true, slug: check.slug, available: false, reason: 'That address is taken.', suggestion });
});

/** Why a site cannot go live yet, or null. */
function notReady(content: SiteContent, plan: PlanId): string | null {
  if (!content.person.name.trim()) return 'Add your name first.';
  const visible = content.projects.filter((p) => !p.hidden);
  if (!visible.length) return 'Add at least one project with an image.';
  if (visible.length > PLANS[plan].maxProjects) return `The ${PLANS[plan].name} plan shows up to ${PLANS[plan].maxProjects} projects. Hide some, or choose a bigger plan.`;
  return null;
}

async function goLive(c: Ctx, siteId: string): Promise<string> {
  await db.publishSite(c.env.DB, siteId);
  return siteUrl(c.env, (await db.getSite(c.env.DB, siteId))!)!;
}

api.post('/sites/:id/publish', ownSite, async (c) => {
  const site = c.get('site');
  const user = c.get('user')!;
  const body = await readJson<{ slug?: string; plan?: string }>(c);
  const plan = String(body?.plan ?? '') as PlanId;
  if (!PLANS[plan]) return fail(c, 400, 'Please choose a plan.');
  if (await isBuilding(c, site)) return fail(c, 409, 'Your site is being drafted. Publish it when that is done.');
  if (site.status === 'suspended') return fail(c, 403, `This site is on hold. Please email ${c.env.SUPPORT_EMAIL}.`);
  const check = checkSlug(String(body?.slug ?? ''));
  if (!check.ok) return fail(c, 400, check.reason, { slug: check.reason });
  if (await db.slugTaken(c.env.DB, check.slug, site.id)) return fail(c, 409, 'That address is taken.', { slug: 'That address is taken.' });
  const problem = notReady(db.parseContent(site.content), isPaid(site) ? site.plan! : plan);
  if (problem) return fail(c, 400, problem);
  if (!(await db.setSlug(c.env.DB, site.id, check.slug))) return fail(c, 409, 'That address is taken.', { slug: 'That address is taken.' });

  if (isPaid(site)) {
    if (site.review_status === 'flagged') return fail(c, 409, 'We are taking a quick look at your site before it goes live. We will email you, usually within a day.');
    return c.json({ ok: true, liveUrl: await goLive(c, site.id) });
  }
  if (stripeReady(c.env)) {
    const origin = appOrigin(c.env);
    try {
      const session = await createCheckout(c.env, {
        siteId: site.id,
        plan,
        email: user.email,
        customerId: site.stripe_customer_id,
        successUrl: `${origin}/app/sites/${site.id}?paid=1&session={CHECKOUT_SESSION_ID}`,
        cancelUrl: `${origin}/app/sites/${site.id}?tab=publish`,
      });
      await db.recordCheckout(c.env.DB, { id: session.id, siteId: site.id, plan, amount: session.amount, currency: 'usd' });
      return c.json({ ok: true, checkoutUrl: session.url });
    } catch (error) {
      console.error('Checkout failed', (error as Error).message);
      return fail(c, 502, 'We could not start checkout just now. Please try again in a minute.');
    }
  }
  if (isDev(c.env)) {
    // Local development without Stripe: act as if the student paid.
    await db.setPlan(c.env.DB, site.id, { plan, paidUntil: Date.now() + 365 * 86_400_000 });
    return c.json({ ok: true, liveUrl: await goLive(c, site.id) });
  }
  return fail(c, 503, `Payments are not switched on yet. Please email ${c.env.SUPPORT_EMAIL}.`);
});

api.post('/sites/:id/update-live', ownSite, async (c) => {
  const site = c.get('site');
  if (!isPaid(site)) return fail(c, 403, 'Your plan has ended. Renew it to update your site.');
  if (site.status === 'suspended') return fail(c, 403, `This site is on hold. Please email ${c.env.SUPPORT_EMAIL}.`);
  if (!site.slug) return fail(c, 400, 'Choose an address first.');
  if (await isBuilding(c, site)) return fail(c, 409, 'Your site is being drafted. Update it when that is done.');
  if (site.review_status === 'flagged') return fail(c, 409, 'We are taking a quick look at your site before it goes live. We will email you, usually within a day.');
  const problem = notReady(db.parseContent(site.content), site.plan!);
  if (problem) return fail(c, 400, problem);
  return c.json({ ok: true, liveUrl: await goLive(c, site.id) });
});

api.post('/sites/:id/unpublish', ownSite, async (c) => {
  const site = c.get('site');
  if (site.status === 'published') await db.unpublishSite(c.env.DB, site.id, 'ready');
  return c.json({ ok: true });
});

/* ---------- domains ---------- */

const hasDomainPlan = (site: db.SiteRow) => isPaid(site) && PLANS[site.plan!].customDomain;

api.post('/sites/:id/domain', ownSite, async (c) => {
  const site = c.get('site');
  if (!hasDomainPlan(site)) return fail(c, 403, 'Custom domains come with the Pro and Signature plans.');
  const body = await readJson<{ domain?: string; mode?: string }>(c);
  const result = body?.mode === 'register'
    ? await requestRegistration(c.env, site, c.get('user')!, String(body?.domain ?? ''))
    : await connectDomain(c.env, site, String(body?.domain ?? ''));
  if ('error' in result) return fail(c, 400, result.error, { domain: result.error });
  return c.json({ ok: true, ...result });
});

api.get('/sites/:id/domain', ownSite, async (c) => c.json({ ok: true, ...(await refreshDomain(c.env, c.get('site'))) }));

api.delete('/sites/:id/domain', ownSite, async (c) => {
  await removeDomain(c.env, c.get('site'));
  return c.json({ ok: true, domain: null, status: 'none', note: null, records: [] });
});

/* ---------- billing & deleting ---------- */

api.post('/sites/:id/billing', ownSite, async (c) => {
  const site = c.get('site');
  if (!site.stripe_customer_id || !stripeReady(c.env)) return fail(c, 404, 'There is no billing to manage for this site yet.');
  try {
    return c.json({ ok: true, url: await billingPortal(c.env, site.stripe_customer_id, `${appOrigin(c.env)}/app/sites/${site.id}?tab=publish`) });
  } catch (error) {
    console.error('Billing portal failed', (error as Error).message);
    return fail(c, 502, 'The billing page could not be opened just now. Please try again.');
  }
});

/** Everything a site leaves behind: its plan stops renewing, its domain is let go, its files and rows are deleted. */
async function removeSite(c: Ctx, site: db.SiteRow): Promise<void> {
  if (site.stripe_subscription_id && stripeReady(c.env)) {
    try { await cancelAtPeriodEnd(c.env, site.stripe_subscription_id); } catch (error) { console.error('Cancel failed', (error as Error).message); }
  }
  if (site.custom_domain) await removeDomain(c.env, site);
  for (const a of await db.siteAssets(c.env.DB, site.id)) await deleteFiles(c, a);
  await db.deleteSite(c.env.DB, site.id);
}

api.delete('/sites/:id', ownSite, async (c) => {
  const site = c.get('site');
  const user = c.get('user')!;
  // An admin can delete someone else's site: the email goes to its owner.
  const owner = site.user_id === user.id ? user : await db.getUser(c.env.DB, site.user_id);
  await removeSite(c, site);
  if (owner) await sendMail(c.env, siteDeletedMail(c.env, site, owner.email, owner.id !== user.id));
  if (site.plan) await alertAdmins(c.env, 'A paid site was deleted', `${user.email} deleted site ${site.id} (${site.slug ?? 'no address'}, ${site.plan})${owner && owner.id !== user.id ? `, which belonged to ${owner.email}` : ''}.`);
  return c.json({ ok: true });
});

/*
 * DELETE /api/me { confirm }   confirm must be the account's email address.
 * Deletes every site (files, plans, domains), then the account itself, and signs out.
 */
api.delete('/me', signedIn, async (c) => {
  const user = c.get('user')!;
  const body = await readJson<{ confirm?: string }>(c);
  if (String(body?.confirm ?? '').trim().toLowerCase() !== user.email.toLowerCase()) {
    return fail(c, 400, 'Type your email address exactly to confirm.', { confirm: 'Type your email address exactly to confirm.' });
  }
  const sites = await db.userSites(c.env.DB, user.id);
  for (const site of sites) await removeSite(c, site);
  await signOut(c);
  await db.deleteUser(c.env.DB, user);
  const paid = sites.filter((s) => s.plan);
  await sendMail(c.env, {
    to: user.email,
    subject: `Your ${c.env.BRAND_NAME} account was deleted`,
    text: `Your ${c.env.BRAND_NAME} account, your site${sites.length === 1 ? '' : 's'} and every file you uploaded have been deleted.${paid.some((s) => s.stripe_subscription_id) ? ' Your plan will not renew.' : ''}\n\nWe keep no copy, except payment records that Stripe holds for tax and accounting. If this was a mistake, reply to this email; we can't bring the files back, but you can start again any time.`,
  });
  if (paid.length) await alertAdmins(c.env, 'An account with a paid site was deleted', `A student deleted their account, including ${paid.length} paid site${paid.length === 1 ? '' : 's'} (${paid.map((s) => s.slug ?? s.id).join(', ')}).`);
  return c.json({ ok: true });
});

// Wallspace Community (stickers, blocking). Before the catch-all, so it inherits the checks at the top of this file.
api.route('/community', communityApi);

api.all('*', (c) => fail(c, 404, 'Not found.'));
