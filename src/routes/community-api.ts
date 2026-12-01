// The JSON API behind the crit panel on a shared portfolio: stickers, and (for
// the owner) who stuck them and blocking. Mounted inside routes/api.ts, so it
// gets the same header and Origin checks as the rest of the API.
//
// Every route first asks whether the viewer may see the portfolio at all
// (visibleSite), then whether they may take part (cannotReact).
import { Hono } from 'hono';
import { cannotComment, cannotReact } from '../community/access.ts';
import * as cm from '../community/comments.ts';
import * as cdb from '../community/db.ts';
import { critFor, visibleSite, type Visible } from '../community/load.ts';
import { displayName } from '../community/schools.ts';
import { isStickerKind, STICKER_KINDS } from '../community/stickers.ts';
import type { AppEnv, Ctx } from '../lib/auth.ts';
import * as db from '../lib/db.ts';
import { DAY, withinLimit } from '../lib/limits.ts';
import type { CritPeople } from '../shared/api.ts';
import { HOLD_LABELS, screenComment } from '../ai/screen.ts';
import { LIMITS } from '../config.ts';
import { alertAdmins } from '../lib/email.ts';

export const communityApi = new Hono<AppEnv>();

type Status = 400 | 401 | 403 | 404 | 409 | 429;
const fail = (c: Ctx, status: Status, error: string) => c.json({ ok: false, error }, status);
const missing = (c: Ctx) => fail(c, 404, 'That portfolio was not found.');

async function readJson<T>(c: Ctx): Promise<T | null> {
  try {
    const body = await c.req.json();
    return body && typeof body === 'object' ? (body as T) : null;
  } catch {
    return null;
  }
}

/** Projects a sticker can go on: the ones the portfolio shows right now. */
const projectIds = (site: db.SiteRow) => new Set(db.parseContent(site.content).projects.filter((p) => !p.hidden).map((p) => p.id));

const crit = critFor;

communityApi.get('/sites/:id/crit', async (c) => {
  const v = await visibleSite(c, c.req.param('id'));
  if (!v) return missing(c);
  return c.json({ ok: true, crit: await crit(c, v) });
});

async function changeSticker(c: Ctx, add: boolean) {
  const v = await visibleSite(c, c.req.param('id') ?? '');
  if (!v) return missing(c);
  const why = cannotReact(v.viewer, v.owner);
  if (why) return fail(c, 403, why);
  const body = await readJson<{ project?: string; kind?: string }>(c);
  const project = String(body?.project ?? '');
  if (!isStickerKind(body?.kind)) return fail(c, 400, `Choose one of: ${STICKER_KINDS.join(', ')}.`);
  if (add) {
    // Taking a sticker off is always allowed; putting one on needs a real target and is limited.
    if (project && !projectIds(v.site).has(project)) return fail(c, 400, 'That project is no longer on this portfolio.');
    if (c.env.STICKER_LIMITER && !(await c.env.STICKER_LIMITER.limit({ key: v.viewer.id })).success) return fail(c, 429, 'That is a lot of stickers. Give it a minute.');
    if (!(await withinLimit(c.env.DB, `sticker:${v.viewer.id}`, 400, DAY))) return fail(c, 429, 'You have reached today’s sticker limit. Come back tomorrow.');
    await cdb.addSticker(c.env.DB, v.site.id, project, v.viewer.id, body.kind);
  } else {
    await cdb.removeSticker(c.env.DB, v.site.id, project, v.viewer.id, body.kind);
  }
  return c.json({ ok: true, crit: await crit(c, v) });
}

communityApi.put('/sites/:id/stickers', (c) => changeSticker(c, true));
communityApi.delete('/sites/:id/stickers', (c) => changeSticker(c, false));

/* ---------- comments ---------- */

communityApi.post('/sites/:id/comments', async (c) => {
  const v = await visibleSite(c, c.req.param('id'));
  if (!v) return missing(c);
  const parsed = cm.parseComment(await readJson<Record<string, unknown>>(c));
  if (!parsed.ok) return fail(c, 400, parsed.error);
  const comment = parsed.value;
  const why = cannotComment(v.viewer, v.owner, v.site.comments_mode, !!comment.parent);
  if (why) return fail(c, 403, why);

  if (comment.parent) {
    // One level of replies, and only to something everyone can see.
    const parent = await cm.getComment(c.env.DB, comment.parent);
    if (!parent || parent.site_id !== v.site.id || parent.parent_id || parent.status !== 'visible') return fail(c, 404, 'That comment is no longer there.');
    comment.project = parent.project_id;
  } else if (comment.project && !projectIds(v.site).has(comment.project)) {
    return fail(c, 400, 'That project is no longer on this portfolio.');
  }

  const userId = v.viewer.id;
  if (c.env.COMMENT_LIMITER && !(await c.env.COMMENT_LIMITER.limit({ key: userId })).success) return fail(c, 429, 'That is a lot of comments at once. Give it a minute.');
  if (await cm.isRepeat(c.env.DB, v.site.id, userId, comment.body)) return fail(c, 409, 'You have already posted that here.');

  // Stored as "pending" first, then counted, so comments sent at the same moment cannot slip past the daily limit.
  const row = await cm.insertPending(c.env.DB, v.site.id, userId, comment);
  const isNew = Date.now() - (v.viewer.school_verified_at ?? 0) < DAY;
  const cap = isNew ? LIMITS.commentsFirstDay : LIMITS.commentsPerDay;
  if ((await cm.countSince(c.env.DB, userId, Date.now() - DAY)) > cap) {
    await c.env.DB.prepare('DELETE FROM comments WHERE id = ?').bind(row.id).run();
    return fail(c, 429, isNew ? 'You have reached today’s limit for a new account. You can post more tomorrow.' : 'You have reached today’s comment limit. Come back tomorrow.');
  }

  const screening = await screenComment(c.env, comment.body, v.site.id);
  const isOwner = userId === v.owner.id;
  const status: cm.CommentStatus = !screening.ok ? 'review' : v.site.comments_mode === 'approval' && !isOwner ? 'approval' : 'visible';
  await cm.setStatus(c.env.DB, row.id, status, screening.ok ? null : screening.reason);
  if (!screening.ok && (await withinLimit(c.env.DB, 'held-alert', 20, DAY))) {
    await alertAdmins(c.env, 'A comment is waiting for you to check', `Wallspace AI held a comment (${HOLD_LABELS[screening.reason]}). Nobody but its author can see it until you approve or remove it.\n\nOpen /admin/community.`);
  }
  return c.json({ ok: true, crit: await crit(c, v), status });
});

/** Loads a comment and the portfolio it is on, for someone allowed to see that portfolio. */
async function commentFor(c: Ctx) {
  const id = c.req.param('id') ?? '';
  const row = /^cm_[a-z0-9]{8,32}$/.test(id) ? await cm.getComment(c.env.DB, id) : null;
  const v = row ? await visibleSite(c, row.site_id) : null;
  return row && v ? { row, v, isOwner: v.viewer.id === v.owner.id, mine: row.user_id === v.viewer.id } : null;
}

communityApi.delete('/comments/:id', async (c) => {
  const f = await commentFor(c);
  if (!f) return missing(c);
  // Its author, the owner of the portfolio, or an admin. An owner cannot reach into a comment that is still being checked.
  const ownerMay = f.isOwner && ['visible', 'approval', 'hidden'].includes(f.row.status);
  if (!f.mine && !ownerMay && !f.v.viewer.isAdmin) return missing(c);
  await cm.deleteComment(c.env.DB, f.row.id);
  return c.json({ ok: true, crit: await crit(c, f.v) });
});

communityApi.post('/comments/:id/:action{hide|show|approve}', async (c) => {
  const f = await commentFor(c);
  if (!f || !f.isOwner) return missing(c);
  const action = c.req.param('action');
  const from: Record<string, cm.CommentStatus[]> = { hide: ['visible', 'approval'], show: ['hidden'], approve: ['approval'] };
  if (!from[action].includes(f.row.status)) return fail(c, 409, 'That comment has changed. Reload the page.');
  await cm.setStatus(c.env.DB, f.row.id, action === 'hide' ? 'hidden' : 'visible');
  return c.json({ ok: true, crit: await crit(c, f.v) });
});

communityApi.post('/comments/:id/mark', async (c) => {
  const f = await commentFor(c);
  if (!f || !f.isOwner) return missing(c);
  if (f.row.kind !== 'feedback' || f.row.status !== 'visible') return fail(c, 400, 'Only feedback notes can be marked.');
  const body = await readJson<{ mark?: string | null }>(c);
  const mark = body?.mark === 'helpful' || body?.mark === 'done' ? body.mark : null;
  await cm.setMark(c.env.DB, f.row.id, mark);
  return c.json({ ok: true, crit: await crit(c, f.v) });
});

communityApi.post('/comments/:id/report', async (c) => {
  const f = await commentFor(c);
  if (!f || f.mine || f.row.status !== 'visible') return missing(c);
  if (c.env.COMMENT_LIMITER && !(await c.env.COMMENT_LIMITER.limit({ key: `report:${f.v.viewer.id}` })).success) return fail(c, 429, 'Please wait a minute before reporting again.');
  if (!(await withinLimit(c.env.DB, `report:${f.v.viewer.id}`, 10, DAY))) return c.json({ ok: true });
  const body = await readJson<{ reason?: string; note?: string }>(c);
  const reason = cdb.isReportReason(body?.reason) ? body.reason : 'other';
  const note = String(body?.note ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, 500) || null;
  const author = f.row.user_id ? await db.getUser(c.env.DB, f.row.user_id) : null;
  const added = await cdb.addReport(c.env.DB, {
    reporter_id: f.v.viewer.id, target_type: 'comment', target_id: f.row.id, site_id: f.row.site_id, reason, note,
    // Kept with the report, so it still makes sense if the comment is later deleted.
    snapshot: { ownerId: author?.id, ownerEmail: author?.email, ownerName: displayName(author?.first_name, author?.last_name), school: author?.school_name, body: f.row.body },
  });
  if (added && (await withinLimit(c.env.DB, 'report-alert', 20, DAY))) {
    await alertAdmins(c.env, 'A comment was reported', `Reason: ${cdb.REPORT_REASONS.find((r) => r.id === reason)?.label}\n${note ? `Note: ${note}\n` : ''}\nOpen /admin/community to look at it.`);
  }
  return c.json({ ok: true });
});

communityApi.put('/sites/:id/comments-mode', async (c) => {
  const v = await visibleSite(c, c.req.param('id'));
  if (!v || v.viewer.id !== v.owner.id) return missing(c);
  const body = await readJson<{ mode?: string }>(c);
  if (body?.mode !== 'open' && body?.mode !== 'approval' && body?.mode !== 'off') return fail(c, 400, 'Choose how comments work.');
  await c.env.DB.prepare('UPDATE sites SET comments_mode = ? WHERE id = ?').bind(body.mode, v.site.id).run();
  return c.json({ ok: true, crit: await crit(c, { ...v, site: { ...v.site, comments_mode: body.mode } }) });
});

/* ---------- for the owner ---------- */

const person = (p: cdb.PersonRow) => ({ id: p.id, name: displayName(p.first_name, p.last_name), school: p.school_name ?? '' });

communityApi.get('/sites/:id/people', async (c) => {
  const v = await visibleSite(c, c.req.param('id'));
  if (!v || v.viewer.id !== v.owner.id) return missing(c);
  const { stuck, blocked } = await cdb.peopleFor(c.env.DB, v.site.id, v.owner.id);
  const people: CritPeople = {
    stuck: stuck.map((p) => ({ ...person(p), kinds: p.kinds.split(',').filter(isStickerKind) })),
    blocked: blocked.map(person),
  };
  return c.json({ ok: true, people });
});

communityApi.post('/blocks', async (c) => {
  const user = c.get('user');
  if (!user) return fail(c, 401, 'Please sign in again.');
  const body = await readJson<{ userId?: string }>(c);
  const target = String(body?.userId ?? '');
  // Only someone who has left something on your work can be blocked, so this cannot be used to look people up.
  if (!target || target === user.id || !(await cdb.hasInteracted(c.env.DB, user.id, target))) return fail(c, 404, 'That person was not found.');
  await cdb.block(c.env.DB, user.id, target);
  return c.json({ ok: true });
});

communityApi.delete('/blocks/:userId', async (c) => {
  const user = c.get('user');
  if (!user) return fail(c, 401, 'Please sign in again.');
  await cdb.unblock(c.env.DB, user.id, c.req.param('userId'));
  return c.json({ ok: true });
});
