// Comments and feedback on shared portfolios: checking what was typed, the
// database queries, and what each viewer is allowed to see of a thread.
import { newId } from '../lib/crypto.ts';
import type { CommentView } from '../shared/api.ts';
import { displayName } from './schools.ts';

export const TOPICS = ['layout', 'writing', 'images', 'overall'] as const;
export type Topic = (typeof TOPICS)[number];
export const BODY_MAX = 1200;
export const BODY_MIN = 2;

export type CommentStatus = 'pending' | 'visible' | 'review' | 'approval' | 'hidden' | 'removed' | 'deleted';

export interface CommentRow {
  id: string;
  site_id: string;
  project_id: string;
  user_id: string | null;
  parent_id: string | null;
  kind: 'comment' | 'feedback';
  topic: Topic | null;
  body: string;
  status: CommentStatus;
  held_reason: string | null;
  owner_mark: 'helpful' | 'done' | null;
  created_at: number;
  visible_at: number | null;
  updated_at: number;
}

/* ---------- what was typed ---------- */

export interface NewComment { project: string; kind: 'comment' | 'feedback'; topic: Topic | null; body: string; parent: string | null }
export type ParsedComment = { ok: true; value: NewComment } | { ok: false; error: string };

/** Checks and tidies a comment as it arrives. Pure: no database, no network. */
export function parseComment(input: Record<string, unknown> | null): ParsedComment {
  const raw = typeof input?.body === 'string' ? input.body : '';
  const body = raw
    .normalize('NFC')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f​-‏‪-‮⁠-⁤﻿]/g, '') // control and invisible characters
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (body.length < BODY_MIN) return { ok: false, error: 'Write something first.' };
  if (body.length > BODY_MAX) return { ok: false, error: `That is too long. Keep it under ${BODY_MAX} characters.` };
  const parent = typeof input?.parent === 'string' && /^cm_[a-z0-9]{8,32}$/.test(input.parent) ? input.parent : null;
  // A reply is always a plain comment.
  const kind = !parent && input?.kind === 'feedback' ? 'feedback' : 'comment';
  let topic: Topic | null = null;
  if (kind === 'feedback') {
    if (!(TOPICS as readonly string[]).includes(String(input?.topic))) return { ok: false, error: 'Choose what your feedback is about.' };
    topic = input!.topic as Topic;
  }
  const project = typeof input?.project === 'string' ? input.project : '';
  if (project && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(project)) return { ok: false, error: 'That project was not found.' };
  return { ok: true, value: { project, kind, topic, body, parent } };
}

/* ---------- queries ---------- */

export async function getComment(db: D1Database, id: string): Promise<CommentRow | null> {
  return db.prepare('SELECT * FROM comments WHERE id = ?').bind(id).first<CommentRow>();
}

/** Stores a new comment as "pending": it exists (so limits count it) but nobody else sees it yet. */
export async function insertPending(db: D1Database, siteId: string, userId: string, c: NewComment, at = Date.now()): Promise<CommentRow> {
  const row: CommentRow = {
    id: newId('cm'), site_id: siteId, project_id: c.project, user_id: userId, parent_id: c.parent, kind: c.kind, topic: c.topic, body: c.body,
    status: 'pending', held_reason: null, owner_mark: null, created_at: at, visible_at: null, updated_at: at,
  };
  await db.prepare(
    'INSERT INTO comments (id, site_id, project_id, user_id, parent_id, kind, topic, body, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).bind(row.id, row.site_id, row.project_id, row.user_id, row.parent_id, row.kind, row.topic, row.body, row.status, at, at).run();
  return row;
}

export async function setStatus(db: D1Database, id: string, status: CommentStatus, heldReason: string | null = null, at = Date.now()): Promise<void> {
  await db.prepare(
    `UPDATE comments SET status = ?1, held_reason = ?2, updated_at = ?3,
       visible_at = CASE WHEN ?1 = 'visible' THEN COALESCE(visible_at, ?3) ELSE visible_at END
     WHERE id = ?4`,
  ).bind(status, heldReason, at, id).run();
}

export async function setMark(db: D1Database, id: string, mark: 'helpful' | 'done' | null): Promise<void> {
  await db.prepare('UPDATE comments SET owner_mark = ?, updated_at = ? WHERE id = ?').bind(mark, Date.now(), id).run();
}

/** Deletes a comment. If people replied to it, it stays as an empty "removed" marker so their replies keep their place. */
export async function deleteComment(db: D1Database, id: string): Promise<void> {
  const replies = await db.prepare("SELECT 1 AS x FROM comments WHERE parent_id = ? AND status NOT IN ('deleted', 'removed') LIMIT 1").bind(id).first();
  if (replies) await db.prepare("UPDATE comments SET status = 'deleted', body = '', owner_mark = NULL, updated_at = ? WHERE id = ?").bind(Date.now(), id).run();
  else await db.prepare('DELETE FROM comments WHERE id = ?').bind(id).run();
}

/** How many comments this person posted since `since` (whatever became of them). */
export async function countSince(db: D1Database, userId: string, since: number): Promise<number> {
  return (await db.prepare('SELECT COUNT(*) AS n FROM comments WHERE user_id = ? AND created_at > ?').bind(userId, since).first<{ n: number }>())?.n ?? 0;
}

/** The same words from the same person on the same portfolio in the last ten minutes. */
export async function isRepeat(db: D1Database, siteId: string, userId: string, body: string, at = Date.now()): Promise<boolean> {
  return !!(await db.prepare('SELECT 1 AS x FROM comments WHERE site_id = ? AND user_id = ? AND body = ? AND created_at > ? LIMIT 1').bind(siteId, userId, body, at - 600_000).first());
}

type ThreadRow = CommentRow & { first_name: string | null; last_name: string | null; school_name: string | null };

/** Every comment on a site, oldest first, with who wrote it. */
export async function threadRows(db: D1Database, siteId: string): Promise<ThreadRow[]> {
  const { results } = await db.prepare(
    `SELECT c.*, u.first_name, u.last_name, sc.name AS school_name
     FROM comments c LEFT JOIN users u ON u.id = c.user_id LEFT JOIN schools sc ON sc.id = u.school_id
     WHERE c.site_id = ? ORDER BY c.created_at LIMIT 500`,
  ).bind(siteId).all<ThreadRow>();
  return results;
}

/** Visible comments on each of these sites, for the Wall. */
export async function countsForSites(db: D1Database, siteIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!siteIds.length) return out;
  const { results } = await db.prepare(
    `SELECT site_id, COUNT(*) AS n FROM comments WHERE status = 'visible' AND site_id IN (${siteIds.map(() => '?').join(', ')}) GROUP BY site_id`,
  ).bind(...siteIds).all<{ site_id: string; n: number }>();
  for (const r of results) out.set(r.site_id, r.n);
  return out;
}

/** When a person is blocked by an owner: their comments on the owner's portfolios are hidden. */
export const hideCommentsBy = (db: D1Database, userId: string, ownerId: string) =>
  db.prepare("UPDATE comments SET status = 'hidden', updated_at = ?1 WHERE user_id = ?2 AND status IN ('visible', 'approval', 'pending') AND site_id IN (SELECT id FROM sites WHERE user_id = ?3)")
    .bind(Date.now(), userId, ownerId);

/** When a person is banned: everything they wrote is removed. */
export const removeCommentsBy = (db: D1Database, userId: string) =>
  db.prepare("UPDATE comments SET status = 'removed', updated_at = ? WHERE user_id = ? AND status NOT IN ('deleted', 'removed')").bind(Date.now(), userId);

/* ---------- what a viewer sees ---------- */

export interface ThreadViewer { id: string; isOwner: boolean; isAdmin: boolean }

/**
 * Turns the rows into what this viewer may see.
 * - Everyone: visible comments, and empty markers where a comment with replies was taken away.
 * - The author: also their own comments that are waiting or were held, with the state.
 * - The owner: also comments waiting for their approval and ones they hid. Never the text of a comment
 *   screening held: that goes to an admin, so a student is not shown abuse aimed at them.
 */
export function threadFor(rows: ThreadRow[], viewer: ThreadViewer, ownerId: string): { comments: CommentView[]; beingChecked: number } {
  const comments: CommentView[] = [];
  let beingChecked = 0;
  for (const r of rows) {
    const mine = !!r.user_id && r.user_id === viewer.id;
    if (viewer.isOwner && !mine && (r.status === 'review' || r.status === 'pending')) beingChecked++;
    const gone = r.status === 'deleted' || r.status === 'removed';
    const canSee =
      r.status === 'visible' ||
      (gone && rows.some((x) => x.parent_id === r.id && x.status === 'visible')) ||
      (mine && !gone) ||
      (viewer.isOwner && (r.status === 'approval' || r.status === 'hidden'));
    if (!canSee) continue;
    comments.push({
      id: r.id,
      project: r.project_id,
      parent: r.parent_id,
      kind: r.kind,
      topic: r.topic,
      body: gone ? '' : r.body,
      status: r.status === 'removed' ? 'deleted' : r.status,
      mark: gone ? null : r.owner_mark,
      at: r.created_at,
      author: gone || !r.user_id ? null : { name: displayName(r.first_name, r.last_name), school: r.school_name ?? '', isOwner: r.user_id === ownerId },
      // Only the owner learns who to block; nobody else gets ids.
      authorId: viewer.isOwner && !mine && !gone ? r.user_id : null,
      mine,
    });
  }
  return { comments, beingChecked };
}
