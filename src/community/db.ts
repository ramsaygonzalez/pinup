// Database queries for Wallspace Community: the Wall, a shared portfolio and
// its owner, sharing settings, reports and bans.
import { isAdmin } from '../lib/auth.ts';
import { newId } from '../lib/crypto.ts';
import type { SiteRow, UserRow } from '../lib/db.ts';
import type { Env } from '../env.ts';
import type { Owner, Viewer } from './access.ts';
import { hideCommentsBy, removeCommentsBy } from './comments.ts';
import { VERIFIED_FOR_MS } from './schools.ts';
import { isStickerKind, noStickers, type StickerCounts, type StickerKind } from './stickers.ts';

export const viewerOf = (env: Env, user: UserRow | null): Viewer | null =>
  user ? { id: user.id, school_id: user.school_id, school_verified_at: user.school_verified_at, community_joined_at: user.community_joined_at, banned_at: user.banned_at, isAdmin: isAdmin(env, user) } : null;

/* ---------- the Wall ---------- */

export interface WallRow {
  id: string;
  card: string;
  discipline: string | null;
  visibility: 'school' | 'everyone';
  shared_at: number;
  sticker_count: number;
  first_name: string | null;
  last_name: string | null;
  school_id: string;
  school_name: string;
}

export interface WallQuery {
  /** 'school' shows only the viewer's own school. */
  scope: 'everyone' | 'school';
  discipline: string | null;
  sort: 'new' | 'top';
  /** Where the last page ended: "<shared_at or sticker_count>.<site id>". */
  after: string | null;
  limit: number;
}

/** What the WHERE clause needs to know about who is looking. */
export interface WallViewer { id: string; school_id: string | null; isAdmin: boolean }

/** The SQL for one page of the Wall, and its values. Exported so a test can check the query plan. */
export function wallSql(viewer: WallViewer, q: WallQuery, at = Date.now()): { sql: string; params: (string | number)[] } {
  const where = [
    "s.visibility <> 'private'", 's.card IS NOT NULL', "s.status <> 'suspended'", "s.review_status <> 'flagged'", 's.community_removed_at IS NULL',
    'u.banned_at IS NULL', 'u.school_id IS NOT NULL', 'u.school_verified_at > ?',
  ];
  const params: (string | number)[] = [at - VERIFIED_FOR_MS];
  if (q.scope === 'school' || !viewer.isAdmin) {
    // "Everyone" portfolios, plus "My school" ones from the viewer's own school.
    where.push(q.scope === 'school' ? 'u.school_id = ?' : "(s.visibility = 'everyone' OR u.school_id = ?)");
    params.push(viewer.school_id ?? '');
  }
  if (!viewer.isAdmin) {
    // Not the portfolios of people who have blocked the viewer.
    where.push('NOT EXISTS (SELECT 1 FROM blocks b WHERE b.owner_id = s.user_id AND b.blocked_id = ?)');
    params.push(viewer.id);
  }
  if (q.discipline) {
    where.push('s.discipline = ?');
    params.push(q.discipline);
  }
  const column = q.sort === 'top' ? 's.sticker_count' : 's.shared_at';
  const cursor = q.after?.match(/^(\d+)\.([a-z0-9_]+)$/);
  if (cursor) {
    where.push(`(${column}, s.id) < (?, ?)`);
    params.push(Number(cursor[1]), cursor[2]);
  }
  params.push(q.limit + 1);
  return {
    sql: `SELECT s.id, s.card, s.discipline, s.visibility, s.shared_at, s.sticker_count,
            u.first_name, u.last_name, u.school_id, sc.name AS school_name
          FROM sites s JOIN users u ON u.id = s.user_id JOIN schools sc ON sc.id = u.school_id
          WHERE ${where.join(' AND ')}
          ORDER BY ${column} DESC, s.id DESC LIMIT ?`,
    params,
  };
}

/** One page of the Wall for this viewer, and the cursor for the next page (null at the end). */
export async function wallPage(db: D1Database, viewer: WallViewer, q: WallQuery): Promise<{ rows: WallRow[]; next: string | null }> {
  const { sql, params } = wallSql(viewer, q);
  const { results } = await db.prepare(sql).bind(...params).all<WallRow>();
  const rows = results.slice(0, q.limit);
  const last = rows[rows.length - 1];
  const next = results.length > q.limit && last ? `${q.sort === 'top' ? last.sticker_count : last.shared_at}.${last.id}` : null;
  return { rows, next };
}

/* ---------- one shared portfolio ---------- */

export type OwnerRow = Owner & Pick<UserRow, 'first_name' | 'last_name' | 'email'> & { school_name: string | null };

/** A site with the person it belongs to. */
export async function siteWithOwner(db: D1Database, siteId: string): Promise<{ site: SiteRow; owner: OwnerRow } | null> {
  const site = await db.prepare('SELECT * FROM sites WHERE id = ?').bind(siteId).first<SiteRow>();
  if (!site) return null;
  const owner = await db.prepare(
    `SELECT u.id, u.email, u.first_name, u.last_name, u.school_id, u.school_verified_at, u.banned_at, sc.name AS school_name
     FROM users u LEFT JOIN schools sc ON sc.id = u.school_id WHERE u.id = ?`,
  ).bind(site.user_id).first<OwnerRow>();
  return owner ? { site, owner } : null;
}

export interface SharingChange {
  visibility: 'private' | 'school' | 'everyone';
  discipline: string | null;
  showContact: boolean;
  commentsMode: 'open' | 'approval' | 'off';
}

/** Saves the sharing settings. The first time a drafted site is shared, that moment becomes its place on the Wall. */
export async function setSharing(db: D1Database, siteId: string, s: SharingChange, at = Date.now()): Promise<void> {
  await db.prepare(
    `UPDATE sites SET visibility = ?1, discipline = ?2, show_contact = ?3, comments_mode = ?4,
       shared_at = CASE WHEN shared_at IS NULL AND ?1 <> 'private' AND card IS NOT NULL THEN ?5 ELSE shared_at END
     WHERE id = ?6`,
  ).bind(s.visibility, s.discipline, s.showContact ? 1 : 0, s.commentsMode, at, siteId).run();
}

export async function acceptGuidelines(db: D1Database, userId: string, at = Date.now()): Promise<void> {
  await db.prepare('UPDATE users SET community_joined_at = COALESCE(community_joined_at, ?) WHERE id = ?').bind(at, userId).run();
}

/** When someone's school is removed, their portfolios stop being shared. */
export async function unshareAll(db: D1Database, userId: string): Promise<void> {
  await db.prepare("UPDATE sites SET visibility = 'private' WHERE user_id = ?").bind(userId).run();
}

/* ---------- reports ---------- */

export const REPORT_REASONS = [
  { id: 'not-theirs', label: 'It is not their own work' },
  { id: 'offensive', label: 'It is offensive or inappropriate' },
  { id: 'personal', label: 'It shares someone’s personal information' },
  { id: 'harassment', label: 'It bullies or harasses someone' },
  { id: 'other', label: 'Something else' },
] as const;
export const isReportReason = (id: unknown): id is (typeof REPORT_REASONS)[number]['id'] => REPORT_REASONS.some((r) => r.id === id);

export interface ReportRow {
  id: string;
  reporter_id: string | null;
  target_type: 'site' | 'comment';
  target_id: string;
  site_id: string | null;
  reason: string;
  note: string | null;
  snapshot: string | null;
  status: 'open' | 'actioned' | 'dismissed';
  created_at: number;
  resolved_at: number | null;
  resolved_by: string | null;
}

/** Files a report. False when this person already reported this thing. */
export async function addReport(db: D1Database, r: Pick<ReportRow, 'reporter_id' | 'target_type' | 'target_id' | 'site_id' | 'reason' | 'note'> & { snapshot: unknown }): Promise<boolean> {
  const res = await db.prepare(
    `INSERT OR IGNORE INTO reports (id, reporter_id, target_type, target_id, site_id, reason, note, snapshot, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`,
  ).bind(newId('rp'), r.reporter_id, r.target_type, r.target_id, r.site_id, r.reason, r.note, JSON.stringify(r.snapshot), Date.now()).run();
  return (res.meta.changes ?? 0) > 0;
}

export type AdminReportRow = ReportRow & { reporter_email: string | null; reporter_first: string | null; reporter_last: string | null };

export async function openReports(db: D1Database, limit = 200): Promise<AdminReportRow[]> {
  const { results } = await db.prepare(
    `SELECT r.*, u.email AS reporter_email, u.first_name AS reporter_first, u.last_name AS reporter_last
     FROM reports r LEFT JOIN users u ON u.id = r.reporter_id WHERE r.status = 'open' ORDER BY r.created_at LIMIT ?`,
  ).bind(limit).all<AdminReportRow>();
  return results;
}

export async function getReport(db: D1Database, id: string): Promise<ReportRow | null> {
  return db.prepare('SELECT * FROM reports WHERE id = ?').bind(id).first<ReportRow>();
}

/** Closes a report, and every other open report about the same thing. */
export async function resolveReports(db: D1Database, r: Pick<ReportRow, 'target_type' | 'target_id'>, status: 'actioned' | 'dismissed', by: string): Promise<void> {
  await db.prepare("UPDATE reports SET status = ?, resolved_at = ?, resolved_by = ? WHERE target_type = ? AND target_id = ? AND status = 'open'")
    .bind(status, Date.now(), by, r.target_type, r.target_id).run();
}

/* ---------- admin: removing portfolios and banning people ---------- */

export async function setRemoved(db: D1Database, siteId: string, removed: boolean): Promise<void> {
  await db.prepare('UPDATE sites SET community_removed_at = ? WHERE id = ?').bind(removed ? Date.now() : null, siteId).run();
}

/** Bans a person from the Community. `emailHash` (of their school address) keeps the ban if they delete the account. */
export async function ban(db: D1Database, userId: string, emailHash: string | null): Promise<void> {
  const t = Date.now();
  await db.batch([
    db.prepare('UPDATE users SET banned_at = ? WHERE id = ?').bind(t, userId),
    ...(emailHash ? [db.prepare('INSERT OR IGNORE INTO community_bans (email_hash, created_at) VALUES (?, ?)').bind(emailHash, t)] : []),
    ...removeStickersBy(db, userId),
    removeCommentsBy(db, userId),
  ]);
}

export async function unban(db: D1Database, userId: string, emailHash: string | null): Promise<void> {
  await db.batch([
    db.prepare('UPDATE users SET banned_at = NULL WHERE id = ?').bind(userId),
    ...(emailHash ? [db.prepare('DELETE FROM community_bans WHERE email_hash = ?').bind(emailHash)] : []),
  ]);
}

export interface ModerationLists {
  removed: { id: string; email: string; first_name: string | null; last_name: string | null; community_removed_at: number }[];
  banned: { id: string; email: string; first_name: string | null; last_name: string | null; school_email: string | null; banned_at: number }[];
  shared: number;
  verified: number;
}

export async function moderationLists(db: D1Database): Promise<ModerationLists> {
  const [removed, banned, shared, verified] = await db.batch([
    db.prepare('SELECT s.id, u.email, u.first_name, u.last_name, s.community_removed_at FROM sites s JOIN users u ON u.id = s.user_id WHERE s.community_removed_at IS NOT NULL ORDER BY s.community_removed_at DESC LIMIT 200'),
    db.prepare('SELECT id, email, first_name, last_name, school_email, banned_at FROM users WHERE banned_at IS NOT NULL ORDER BY banned_at DESC LIMIT 200'),
    db.prepare("SELECT COUNT(*) AS n FROM sites WHERE visibility <> 'private' AND card IS NOT NULL"),
    db.prepare('SELECT COUNT(*) AS n FROM users WHERE school_id IS NOT NULL'),
  ]);
  const n = (r: D1Result) => ((r.results[0] as { n: number } | undefined)?.n ?? 0);
  return { removed: removed.results as ModerationLists['removed'], banned: banned.results as ModerationLists['banned'], shared: n(shared), verified: n(verified) };
}

/* ---------- stickers ---------- */

/** Stickers on each of these sites, by kind (everything on the site and its projects added up). */
export async function stickersForSites(db: D1Database, siteIds: string[]): Promise<Map<string, StickerCounts>> {
  const out = new Map<string, StickerCounts>();
  if (!siteIds.length) return out;
  const { results } = await db.prepare(
    `SELECT site_id, kind, COUNT(*) AS n FROM reactions WHERE site_id IN (${siteIds.map(() => '?').join(', ')}) GROUP BY site_id, kind`,
  ).bind(...siteIds).all<{ site_id: string; kind: string; n: number }>();
  for (const r of results) {
    if (!isStickerKind(r.kind)) continue;
    const counts = out.get(r.site_id) ?? noStickers();
    counts[r.kind] = r.n;
    out.set(r.site_id, counts);
  }
  return out;
}

export interface StickerSummary {
  /** Stickers by target: '' is the whole portfolio, otherwise a project id. */
  byTarget: Record<string, StickerCounts>;
  /** What the viewer has stuck: "<project id>:<kind>". */
  mine: string[];
  total: number;
}

/** Every sticker on a site, grouped by what it is stuck on, and which ones are the viewer's. */
export async function stickerSummary(db: D1Database, siteId: string, viewerId: string): Promise<StickerSummary> {
  const [counts, own] = await db.batch([
    db.prepare('SELECT project_id, kind, COUNT(*) AS n FROM reactions WHERE site_id = ? GROUP BY project_id, kind').bind(siteId),
    db.prepare('SELECT project_id, kind FROM reactions WHERE site_id = ? AND user_id = ?').bind(siteId, viewerId),
  ]);
  const byTarget: Record<string, StickerCounts> = {};
  let total = 0;
  for (const r of counts.results as { project_id: string; kind: string; n: number }[]) {
    if (!isStickerKind(r.kind)) continue;
    (byTarget[r.project_id] ??= noStickers())[r.kind] = r.n;
    total += r.n;
  }
  return { byTarget, mine: (own.results as { project_id: string; kind: string }[]).map((r) => `${r.project_id}:${r.kind}`), total };
}

// The site's count is always worked out again from the stickers themselves, in
// the same batch as the change, so it cannot drift. updated_at is left alone:
// a sticker is not an edit to the site.
const recount = (db: D1Database, siteId: string) =>
  db.prepare('UPDATE sites SET sticker_count = (SELECT COUNT(*) FROM reactions WHERE site_id = ?1) WHERE id = ?1').bind(siteId);

export async function addSticker(db: D1Database, siteId: string, projectId: string, userId: string, kind: StickerKind): Promise<void> {
  await db.batch([
    db.prepare('INSERT OR IGNORE INTO reactions (site_id, project_id, user_id, kind, created_at) VALUES (?, ?, ?, ?, ?)').bind(siteId, projectId, userId, kind, Date.now()),
    recount(db, siteId),
  ]);
}

export async function removeSticker(db: D1Database, siteId: string, projectId: string, userId: string, kind: StickerKind): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM reactions WHERE site_id = ? AND project_id = ? AND user_id = ? AND kind = ?').bind(siteId, projectId, userId, kind),
    recount(db, siteId),
  ]);
}

/** Takes every sticker a person stuck off everyone's work (they were banned, or are leaving), keeping the counts right. */
export function removeStickersBy(db: D1Database, userId: string): D1PreparedStatement[] {
  return [
    db.prepare(
      `UPDATE sites SET sticker_count = (SELECT COUNT(*) FROM reactions r WHERE r.site_id = sites.id AND r.user_id <> ?1)
       WHERE id IN (SELECT site_id FROM reactions WHERE user_id = ?1)`,
    ).bind(userId),
    db.prepare('DELETE FROM reactions WHERE user_id = ?').bind(userId),
  ];
}

/* ---------- blocking ---------- */

export async function isBlocked(db: D1Database, ownerId: string, viewerId: string): Promise<boolean> {
  return !!(await db.prepare('SELECT 1 AS x FROM blocks WHERE owner_id = ? AND blocked_id = ?').bind(ownerId, viewerId).first());
}

/** Whether this person has left a sticker or a comment on the owner's work (the people an owner can block). */
export async function hasInteracted(db: D1Database, ownerId: string, userId: string): Promise<boolean> {
  return !!(await db.prepare(
    `SELECT 1 AS x FROM reactions r JOIN sites s ON s.id = r.site_id WHERE s.user_id = ?1 AND r.user_id = ?2
     UNION ALL SELECT 1 FROM comments c JOIN sites s ON s.id = c.site_id WHERE s.user_id = ?1 AND c.user_id = ?2 LIMIT 1`,
  ).bind(ownerId, userId).first());
}

/** Blocks a person: their stickers come off the owner's work, their comments there are hidden, and they can no longer see it. */
export async function block(db: D1Database, ownerId: string, blockedId: string): Promise<void> {
  await db.batch([
    db.prepare('INSERT OR IGNORE INTO blocks (owner_id, blocked_id, created_at) VALUES (?, ?, ?)').bind(ownerId, blockedId, Date.now()),
    db.prepare('DELETE FROM reactions WHERE user_id = ?1 AND site_id IN (SELECT id FROM sites WHERE user_id = ?2)').bind(blockedId, ownerId),
    db.prepare('UPDATE sites SET sticker_count = (SELECT COUNT(*) FROM reactions r WHERE r.site_id = sites.id) WHERE user_id = ?').bind(ownerId),
    hideCommentsBy(db, blockedId, ownerId),
  ]);
}

export async function unblock(db: D1Database, ownerId: string, blockedId: string): Promise<void> {
  await db.prepare('DELETE FROM blocks WHERE owner_id = ? AND blocked_id = ?').bind(ownerId, blockedId).run();
}

export interface PersonRow { id: string; first_name: string | null; last_name: string | null; school_name: string | null }

/** For the owner: who stuck what on this site, and who they have blocked. */
export async function peopleFor(db: D1Database, siteId: string, ownerId: string): Promise<{ stuck: (PersonRow & { kinds: string })[]; blocked: PersonRow[] }> {
  const [stuck, blocked] = await db.batch([
    db.prepare(
      `SELECT u.id, u.first_name, u.last_name, sc.name AS school_name, GROUP_CONCAT(DISTINCT r.kind) AS kinds, MAX(r.created_at) AS latest
       FROM reactions r JOIN users u ON u.id = r.user_id LEFT JOIN schools sc ON sc.id = u.school_id
       WHERE r.site_id = ? GROUP BY u.id ORDER BY latest DESC LIMIT 200`,
    ).bind(siteId),
    db.prepare(
      `SELECT u.id, u.first_name, u.last_name, sc.name AS school_name FROM blocks b JOIN users u ON u.id = b.blocked_id
       LEFT JOIN schools sc ON sc.id = u.school_id WHERE b.owner_id = ? ORDER BY b.created_at DESC LIMIT 200`,
    ).bind(ownerId),
  ]);
  return { stuck: stuck.results as (PersonRow & { kinds: string })[], blocked: blocked.results as PersonRow[] };
}

/* ---------- admin: comments held by screening ---------- */

export interface HeldRow {
  id: string; site_id: string; body: string; held_reason: string | null; created_at: number; kind: string; topic: string | null;
  author_id: string | null; author_email: string | null; author_first: string | null; author_last: string | null;
  owner_first: string | null; owner_last: string | null;
}

export async function heldComments(db: D1Database, limit = 200): Promise<HeldRow[]> {
  const { results } = await db.prepare(
    `SELECT c.id, c.site_id, c.body, c.held_reason, c.created_at, c.kind, c.topic,
            a.id AS author_id, a.email AS author_email, a.first_name AS author_first, a.last_name AS author_last,
            o.first_name AS owner_first, o.last_name AS owner_last
     FROM comments c LEFT JOIN users a ON a.id = c.user_id JOIN sites s ON s.id = c.site_id JOIN users o ON o.id = s.user_id
     WHERE c.status = 'review' ORDER BY c.created_at LIMIT ?`,
  ).bind(limit).all<HeldRow>();
  return results;
}
