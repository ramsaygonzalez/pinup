// Reading and writing the D1 database. Every query lives here so the rest of
// the code never builds SQL by hand.
import type { PlanId } from '../config.ts';
import { buildCard } from '../community/card.ts';
import { emptyContent, siteContentSchema, type SiteContent } from '../content/schema.ts';
import { newId } from './crypto.ts';

export interface UserRow {
  id: string;
  /** The address they sign in with. Never shown to other students. */
  email: string;
  name: string | null;
  created_at: number;
  /* Wallspace Community (see src/community/). */
  first_name: string | null;
  last_name: string | null;
  school_id: string | null;
  school_email: string | null;
  school_verified_at: number | null;
  community_joined_at: number | null;
  banned_at: number | null;
  /** Community digest emails: 'daily' or 'off'. */
  digest: 'daily' | 'off';
  digest_sent_at: number | null;
  /** The school's name, joined in by the user lookups below. */
  school_name: string | null;
}

/** A user with their school's name. */
const USER = 'SELECT u.*, sc.name AS school_name FROM users u LEFT JOIN schools sc ON sc.id = u.school_id';

export type SiteStatus = 'draft' | 'building' | 'ready' | 'published' | 'suspended';
export type DomainStatus = 'none' | 'requested' | 'pending' | 'active' | 'error';
export type ReviewStatus = 'none' | 'flagged' | 'approved';

export interface SiteRow {
  id: string;
  user_id: string;
  slug: string | null;
  status: SiteStatus;
  content: string;
  published_content: string | null;
  plan: PlanId | null;
  paid_until: number | null;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  custom_domain: string | null;
  domain_status: DomainStatus;
  domain_hostname_id: string | null;
  domain_note: string | null;
  drafts_used: number;
  review_status: ReviewStatus;
  review_note: string | null;
  created_at: number;
  updated_at: number;
  published_at: number | null;
  /* Wallspace Community (see src/community/). */
  visibility: 'private' | 'school' | 'everyone';
  shared_at: number | null;
  discipline: string | null;
  show_contact: number;
  comments_mode: 'open' | 'approval' | 'off';
  /** What the Wall shows (src/community/card.ts), as JSON. NULL until something is drafted. */
  card: string | null;
  sticker_count: number;
  community_removed_at: number | null;
}

export type AssetKind = 'image' | 'portrait' | 'resume';

export interface AssetRow {
  id: string;
  site_id: string;
  kind: AssetKind;
  filename: string | null;
  width: number | null;
  height: number | null;
  variants: string | null;
  colors: string | null;
  bytes: number;
  created_at: number;
}

export type JobStatus = 'queued' | 'running' | 'done' | 'error';

export interface JobRow {
  id: string;
  site_id: string;
  status: JobStatus;
  step: string | null;
  error: string | null;
  created_at: number;
  updated_at: number;
}

const now = () => Date.now();

/* ---------- users ---------- */

export async function findUserByEmail(db: D1Database, email: string): Promise<UserRow | null> {
  return db.prepare(`${USER} WHERE u.email = ?`).bind(email).first<UserRow>();
}

export async function getUser(db: D1Database, id: string): Promise<UserRow | null> {
  return db.prepare(`${USER} WHERE u.id = ?`).bind(id).first<UserRow>();
}

/** Finds the person with this email, or creates them. One statement, so two sign-ins at once cannot collide. */
export async function upsertUser(db: D1Database, email: string, name?: string): Promise<UserRow> {
  const row = await db.prepare(
    `INSERT INTO users (id, email, name, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(email) DO UPDATE SET name = COALESCE(users.name, excluded.name)
     RETURNING id`,
  ).bind(newId('us'), email, name ?? null, now()).first<{ id: string }>();
  return (await getUser(db, row!.id))!;
}

/* ---------- sessions & sign-in codes ---------- */

export async function createSession(db: D1Database, tokenHash: string, userId: string, days: number): Promise<void> {
  const t = now();
  await db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(tokenHash, userId, t, t + days * 86_400_000).run();
}

export async function sessionUser(db: D1Database, tokenHash: string): Promise<UserRow | null> {
  return db.prepare(
    `SELECT u.*, sc.name AS school_name FROM sessions s JOIN users u ON u.id = s.user_id
     LEFT JOIN schools sc ON sc.id = u.school_id WHERE s.token_hash = ? AND s.expires_at > ?`,
  ).bind(tokenHash, now()).first<UserRow>();
}

export async function deleteSession(db: D1Database, tokenHash: string): Promise<void> {
  await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
}

export async function saveLoginCode(db: D1Database, email: string, codeHash: string, minutes: number): Promise<void> {
  const t = now();
  await db.batch([
    db.prepare('DELETE FROM login_codes WHERE email = ? OR expires_at < ?').bind(email, t),
    db.prepare('INSERT INTO login_codes (email, code_hash, attempts, expires_at, created_at) VALUES (?, ?, 0, ?, ?)')
      .bind(email, codeHash, t + minutes * 60_000, t),
  ]);
}

export interface LoginCodeRow { email: string; code_hash: string; attempts: number; expires_at: number }

export async function latestLoginCode(db: D1Database, email: string): Promise<LoginCodeRow | null> {
  return db.prepare('SELECT * FROM login_codes WHERE email = ? AND expires_at > ? ORDER BY created_at DESC LIMIT 1')
    .bind(email, now()).first<LoginCodeRow>();
}

/**
 * Uses up one try on the email's current code. False when the tries have run
 * out. Call this before comparing the code, so tries sent at the same moment
 * each count.
 */
export async function claimLoginAttempt(db: D1Database, email: string, maxAttempts: number): Promise<boolean> {
  const r = await db.prepare('UPDATE login_codes SET attempts = attempts + 1 WHERE email = ? AND expires_at > ? AND attempts < ?')
    .bind(email, now(), maxAttempts).run();
  return (r.meta.changes ?? 0) > 0;
}

export async function clearLoginCodes(db: D1Database, email: string): Promise<void> {
  await db.prepare('DELETE FROM login_codes WHERE email = ?').bind(email).run();
}

/* ---------- sites ---------- */

export async function createSite(db: D1Database, userId: string, name: string): Promise<SiteRow> {
  const t = now();
  const content = emptyContent(name);
  const site: SiteRow = {
    id: newId('st'), user_id: userId, slug: null, status: 'draft',
    content: JSON.stringify(content), published_content: null, plan: null, paid_until: null,
    stripe_customer_id: null, stripe_subscription_id: null, custom_domain: null, domain_status: 'none',
    domain_hostname_id: null, domain_note: null, drafts_used: 0, review_status: 'none', review_note: null,
    created_at: t, updated_at: t, published_at: null,
    visibility: 'private', shared_at: null, discipline: null, show_contact: 0, comments_mode: 'open', card: null, sticker_count: 0, community_removed_at: null,
  };
  await db.prepare('INSERT INTO sites (id, user_id, status, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(site.id, site.user_id, site.status, site.content, t, t).run();
  return site;
}

export async function getSite(db: D1Database, id: string): Promise<SiteRow | null> {
  return db.prepare('SELECT * FROM sites WHERE id = ?').bind(id).first<SiteRow>();
}

export async function userSites(db: D1Database, userId: string): Promise<SiteRow[]> {
  const { results } = await db.prepare('SELECT * FROM sites WHERE user_id = ? ORDER BY created_at').bind(userId).all<SiteRow>();
  return results;
}

export async function siteBySlug(db: D1Database, slug: string): Promise<SiteRow | null> {
  return db.prepare('SELECT * FROM sites WHERE slug = ?').bind(slug).first<SiteRow>();
}

export async function siteByDomain(db: D1Database, host: string): Promise<SiteRow | null> {
  const bare = host.replace(/^www\./, '');
  return db.prepare('SELECT * FROM sites WHERE custom_domain = ? OR custom_domain = ?').bind(host, bare).first<SiteRow>();
}

/** The site's working copy, checked against the schema. Falls back to an empty site if it is unreadable. */
export function parseContent(json: string | null): SiteContent {
  if (!json) return emptyContent();
  try {
    const parsed = siteContentSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : emptyContent();
  } catch {
    return emptyContent();
  }
}

/**
 * Saves the working copy, and with it the site's Community card (cover,
 * colours, font). This is the only place the card is written, so it always
 * matches what classmates see. Pass `assets` if you already have them.
 */
export async function saveContent(db: D1Database, siteId: string, content: SiteContent, assets?: AssetRow[]): Promise<void> {
  const card = buildCard(content, assets ?? await siteAssets(db, siteId));
  await db.prepare(
    `UPDATE sites SET content = ?1, card = ?2, updated_at = ?3,
       shared_at = CASE WHEN shared_at IS NULL AND visibility <> 'private' AND ?2 IS NOT NULL THEN ?3 ELSE shared_at END
     WHERE id = ?4`,
  ).bind(JSON.stringify(content), card ? JSON.stringify(card) : null, now(), siteId).run();
}

/** Builds the Community card for a site drafted before cards existed. Does not count as a change to the site. */
export async function refreshCard(db: D1Database, site: SiteRow): Promise<string | null> {
  const card = buildCard(parseContent(site.content), await siteAssets(db, site.id));
  const json = card ? JSON.stringify(card) : null;
  if (json !== site.card) await db.prepare('UPDATE sites SET card = ? WHERE id = ?').bind(json, site.id).run();
  return json;
}

export async function setSiteStatus(db: D1Database, siteId: string, status: SiteStatus): Promise<void> {
  await db.prepare('UPDATE sites SET status = ?, updated_at = ? WHERE id = ?').bind(status, now(), siteId).run();
}

export async function setSlug(db: D1Database, siteId: string, slug: string): Promise<boolean> {
  try {
    await db.prepare('UPDATE sites SET slug = ?, updated_at = ? WHERE id = ?').bind(slug, now(), siteId).run();
    return true;
  } catch {
    return false; // taken (UNIQUE constraint)
  }
}

export async function slugTaken(db: D1Database, slug: string, exceptSiteId?: string): Promise<boolean> {
  const row = await db.prepare('SELECT id FROM sites WHERE slug = ?').bind(slug).first<{ id: string }>();
  return !!row && row.id !== exceptSiteId;
}

/** Copies the working copy to what visitors see. */
export async function publishSite(db: D1Database, siteId: string): Promise<void> {
  const t = now();
  await db.prepare(
    `UPDATE sites SET published_content = content, status = 'published',
     published_at = COALESCE(published_at, ?), updated_at = ? WHERE id = ?`,
  ).bind(t, t, siteId).run();
}

export async function unpublishSite(db: D1Database, siteId: string, status: SiteStatus = 'ready'): Promise<void> {
  await db.prepare('UPDATE sites SET status = ?, updated_at = ? WHERE id = ?').bind(status, now(), siteId).run();
}

export async function setPlan(
  db: D1Database,
  siteId: string,
  fields: { plan: PlanId; paidUntil: number; customerId?: string | null; subscriptionId?: string | null },
): Promise<void> {
  await db.prepare(
    `UPDATE sites SET plan = ?, paid_until = ?, stripe_customer_id = COALESCE(?, stripe_customer_id),
     stripe_subscription_id = COALESCE(?, stripe_subscription_id), updated_at = ? WHERE id = ?`,
  ).bind(fields.plan, fields.paidUntil, fields.customerId ?? null, fields.subscriptionId ?? null, now(), siteId).run();
}

export async function siteBySubscription(db: D1Database, subscriptionId: string): Promise<SiteRow | null> {
  return db.prepare('SELECT * FROM sites WHERE stripe_subscription_id = ?').bind(subscriptionId).first<SiteRow>();
}

export async function setDomain(
  db: D1Database,
  siteId: string,
  fields: { domain: string | null; status: DomainStatus; hostnameId?: string | null; note?: string | null },
): Promise<void> {
  await db.prepare(
    'UPDATE sites SET custom_domain = ?, domain_status = ?, domain_hostname_id = ?, domain_note = ?, updated_at = ? WHERE id = ?',
  ).bind(fields.domain, fields.status, fields.hostnameId ?? null, fields.note ?? null, now(), siteId).run();
}

export async function setReview(db: D1Database, siteId: string, status: ReviewStatus, note: string | null): Promise<void> {
  await db.prepare('UPDATE sites SET review_status = ?, review_note = ?, updated_at = ? WHERE id = ?')
    .bind(status, note, now(), siteId).run();
}

export async function countDraft(db: D1Database, siteId: string): Promise<void> {
  await db.prepare('UPDATE sites SET drafts_used = drafts_used + 1 WHERE id = ?').bind(siteId).run();
}

/**
 * Removes a person: their sessions, any sign-in codes, and the user row.
 * Their sites must be removed first (files live in R2, which the database cannot reach).
 */
export async function deleteUser(db: D1Database, user: Pick<UserRow, 'id' | 'email'>): Promise<void> {
  await db.batch([
    // Their stickers come off other people's portfolios, so those counts are put right first.
    db.prepare(
      `UPDATE sites SET sticker_count = (SELECT COUNT(*) FROM reactions r WHERE r.site_id = sites.id AND r.user_id <> ?1)
       WHERE id IN (SELECT site_id FROM reactions WHERE user_id = ?1)`,
    ).bind(user.id),
    db.prepare('DELETE FROM reactions WHERE user_id = ?').bind(user.id),
    // Their comments go too. One that other people replied to stays as an empty marker, so the replies keep their place.
    db.prepare(
      `UPDATE comments SET status = 'deleted', body = '', owner_mark = NULL WHERE user_id = ?1
       AND id IN (SELECT parent_id FROM comments WHERE parent_id IS NOT NULL AND user_id IS NOT ?1)`,
    ).bind(user.id),
    db.prepare("DELETE FROM comments WHERE user_id = ? AND status <> 'deleted'").bind(user.id),
    db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
    db.prepare('DELETE FROM login_codes WHERE email = ?').bind(user.email),
    db.prepare('DELETE FROM sites WHERE user_id = ?').bind(user.id),
    db.prepare('DELETE FROM users WHERE id = ?').bind(user.id),
  ]);
}

/** Gives back a draft that failed, so it does not count against the student. */
export async function refundDraft(db: D1Database, siteId: string): Promise<void> {
  await db.prepare('UPDATE sites SET drafts_used = MAX(0, drafts_used - 1) WHERE id = ?').bind(siteId).run();
}

export async function deleteSite(db: D1Database, siteId: string): Promise<void> {
  await db.prepare('DELETE FROM sites WHERE id = ?').bind(siteId).run();
}

export async function allSites(db: D1Database, limit = 200): Promise<(SiteRow & { email: string })[]> {
  const { results } = await db.prepare(
    'SELECT s.*, u.email FROM sites s JOIN users u ON u.id = s.user_id ORDER BY s.updated_at DESC LIMIT ?',
  ).bind(limit).all<SiteRow & { email: string }>();
  return results;
}

/* ---------- assets ---------- */

export async function addAsset(db: D1Database, a: AssetRow): Promise<void> {
  await db.prepare(
    'INSERT INTO assets (id, site_id, kind, filename, width, height, variants, colors, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).bind(a.id, a.site_id, a.kind, a.filename, a.width, a.height, a.variants, a.colors, a.bytes, a.created_at).run();
}

export async function siteAssets(db: D1Database, siteId: string): Promise<AssetRow[]> {
  const { results } = await db.prepare('SELECT * FROM assets WHERE site_id = ? ORDER BY created_at').bind(siteId).all<AssetRow>();
  return results;
}

export async function getAsset(db: D1Database, id: string): Promise<AssetRow | null> {
  return db.prepare('SELECT * FROM assets WHERE id = ?').bind(id).first<AssetRow>();
}

export async function deleteAsset(db: D1Database, id: string): Promise<void> {
  await db.prepare('DELETE FROM assets WHERE id = ?').bind(id).run();
}

export async function countAssets(db: D1Database, siteId: string, kind: AssetKind): Promise<number> {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM assets WHERE site_id = ? AND kind = ?').bind(siteId, kind).first<{ n: number }>();
  return row?.n ?? 0;
}

export function assetVariants(a: Pick<AssetRow, 'variants'>): number[] {
  try {
    const v = JSON.parse(a.variants ?? '[]');
    return Array.isArray(v) ? v.filter((n) => typeof n === 'number').sort((x, y) => x - y) : [];
  } catch {
    return [];
  }
}

/* ---------- jobs ---------- */

export async function createJob(db: D1Database, siteId: string): Promise<JobRow> {
  const t = now();
  const job: JobRow = { id: newId('jb'), site_id: siteId, status: 'queued', step: 'Getting started', error: null, created_at: t, updated_at: t };
  await db.prepare('INSERT INTO jobs (id, site_id, status, step, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(job.id, siteId, job.status, job.step, t, t).run();
  return job;
}

export async function getJob(db: D1Database, id: string): Promise<JobRow | null> {
  return db.prepare('SELECT * FROM jobs WHERE id = ?').bind(id).first<JobRow>();
}

export async function latestJob(db: D1Database, siteId: string): Promise<JobRow | null> {
  return db.prepare('SELECT * FROM jobs WHERE site_id = ? ORDER BY created_at DESC LIMIT 1').bind(siteId).first<JobRow>();
}

/** Drafting is under way: the latest job is queued or running and not stale (a workflow that died). */
export async function hasActiveJob(db: D1Database, siteId: string, staleAfterMs = 45 * 60_000): Promise<boolean> {
  const job = await latestJob(db, siteId);
  return !!job && (job.status === 'queued' || job.status === 'running') && Date.now() - job.updated_at < staleAfterMs;
}

export async function updateJob(db: D1Database, id: string, fields: { status?: JobStatus; step?: string; error?: string | null }): Promise<void> {
  const job = await getJob(db, id);
  if (!job) return;
  await db.prepare('UPDATE jobs SET status = ?, step = ?, error = ?, updated_at = ? WHERE id = ?')
    .bind(fields.status ?? job.status, fields.step ?? job.step, fields.error === undefined ? job.error : fields.error, now(), id).run();
}

export function assetColors(a: Pick<AssetRow, 'colors'>): string[] {
  try {
    const v = JSON.parse(a.colors ?? '[]');
    return Array.isArray(v) ? v.filter((c) => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)) : [];
  } catch {
    return [];
  }
}

export async function recentJobs(db: D1Database, limit = 50): Promise<JobRow[]> {
  const { results } = await db.prepare('SELECT * FROM jobs ORDER BY created_at DESC LIMIT ?').bind(limit).all<JobRow>();
  return results;
}

/* ---------- AI usage ---------- */

export async function recordUsage(
  db: D1Database,
  u: { siteId: string | null; jobId: string | null; purpose: string; model: string; input: number; output: number },
): Promise<void> {
  await db.prepare(
    'INSERT INTO ai_usage (site_id, job_id, purpose, model, input_tokens, output_tokens, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).bind(u.siteId, u.jobId, u.purpose, u.model, u.input, u.output, now()).run();
}

export async function usageSince(db: D1Database, since: number): Promise<{ model: string; input: number; output: number; calls: number }[]> {
  const { results } = await db.prepare(
    'SELECT model, SUM(input_tokens) AS input, SUM(output_tokens) AS output, COUNT(*) AS calls FROM ai_usage WHERE created_at >= ? GROUP BY model',
  ).bind(since).all<{ model: string; input: number; output: number; calls: number }>();
  return results;
}

/* ---------- payments ---------- */

export async function recordCheckout(db: D1Database, p: { id: string; siteId: string; plan: PlanId; amount: number; currency: string }): Promise<void> {
  const t = now();
  await db.prepare('INSERT OR REPLACE INTO payments (id, site_id, plan, status, amount, currency, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(p.id, p.siteId, p.plan, 'open', p.amount, p.currency, t, t).run();
}

export async function markPayment(db: D1Database, id: string, status: 'paid' | 'expired'): Promise<void> {
  await db.prepare('UPDATE payments SET status = ?, updated_at = ? WHERE id = ?').bind(status, now(), id).run();
}

/** Records a Stripe event id. Returns false if it was already handled. */
export async function claimStripeEvent(db: D1Database, id: string): Promise<boolean> {
  const r = await db.prepare('INSERT OR IGNORE INTO stripe_events (id, created_at) VALUES (?, ?)').bind(id, now()).run();
  return (r.meta.changes ?? 0) > 0;
}

/* ---------- admin ---------- */

export interface AdminCounts {
  users: number;
  sites: number;
  byStatus: Record<SiteStatus, number>;
  /** Sites visitors can see right now (published, ignoring the grace period). */
  published: number;
  /** Sites with a paid year that has not ended. */
  paid: number;
  flagged: number;
}

export async function adminCounts(db: D1Database, at = now()): Promise<AdminCounts> {
  const [users, statuses, paid, flagged] = await db.batch([
    db.prepare('SELECT COUNT(*) AS n FROM users'),
    db.prepare('SELECT status, COUNT(*) AS n FROM sites GROUP BY status'),
    db.prepare('SELECT COUNT(*) AS n FROM sites WHERE plan IS NOT NULL AND paid_until > ?').bind(at),
    db.prepare("SELECT COUNT(*) AS n FROM sites WHERE review_status = 'flagged'"),
  ]);
  const byStatus: Record<SiteStatus, number> = { draft: 0, building: 0, ready: 0, published: 0, suspended: 0 };
  for (const row of (statuses.results as { status: SiteStatus; n: number }[])) byStatus[row.status] = row.n;
  const first = (r: D1Result) => ((r.results[0] as { n: number } | undefined)?.n ?? 0);
  return {
    users: first(users),
    sites: Object.values(byStatus).reduce((a, b) => a + b, 0),
    byStatus,
    published: byStatus.published,
    paid: first(paid),
    flagged: first(flagged),
  };
}

export type AdminSiteRow = SiteRow & { email: string; user_name: string | null };

/** Sites for the admin table, newest activity first, with the owner's email and name. */
export async function adminSites(db: D1Database, limit = 300): Promise<AdminSiteRow[]> {
  const { results } = await db.prepare(
    'SELECT s.*, u.email, u.name AS user_name FROM sites s JOIN users u ON u.id = s.user_id ORDER BY s.updated_at DESC LIMIT ?',
  ).bind(limit).all<AdminSiteRow>();
  return results;
}

/** Sites whose owner asked us to register a domain for them. */
export async function domainRequests(db: D1Database): Promise<AdminSiteRow[]> {
  const { results } = await db.prepare(
    "SELECT s.*, u.email, u.name AS user_name FROM sites s JOIN users u ON u.id = s.user_id WHERE s.domain_status = 'requested' ORDER BY s.updated_at",
  ).all<AdminSiteRow>();
  return results;
}

export type FailedJobRow = JobRow & { email: string | null; slug: string | null };

/** Drafting jobs that ended in an error, newest first. */
export async function failedJobs(db: D1Database, limit = 100): Promise<FailedJobRow[]> {
  const { results } = await db.prepare(
    `SELECT j.*, u.email, s.slug FROM jobs j LEFT JOIN sites s ON s.id = j.site_id LEFT JOIN users u ON u.id = s.user_id
     WHERE j.status = 'error' ORDER BY j.updated_at DESC LIMIT ?`,
  ).bind(limit).all<FailedJobRow>();
  return results;
}
