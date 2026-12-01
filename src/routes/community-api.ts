// The JSON API behind the crit panel on a shared portfolio: stickers, and (for
// the owner) who stuck them and blocking. Mounted inside routes/api.ts, so it
// gets the same header and Origin checks as the rest of the API.
//
// Every route first asks whether the viewer may see the portfolio at all
// (visibleSite), then whether they may take part (cannotReact).
import { Hono } from 'hono';
import { cannotReact } from '../community/access.ts';
import * as cdb from '../community/db.ts';
import { visibleSite, type Visible } from '../community/load.ts';
import { displayName } from '../community/schools.ts';
import { isStickerKind, STICKER_KINDS } from '../community/stickers.ts';
import type { AppEnv, Ctx } from '../lib/auth.ts';
import * as db from '../lib/db.ts';
import { DAY, withinLimit } from '../lib/limits.ts';
import type { CritPeople, CritState } from '../shared/api.ts';

export const communityApi = new Hono<AppEnv>();

type Status = 400 | 401 | 403 | 404 | 429;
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

async function crit(c: Ctx, v: Visible): Promise<CritState> {
  const why = cannotReact(v.viewer, v.owner);
  return { stickers: await cdb.stickerSummary(c.env.DB, v.site.id, v.viewer.id), canReact: !why, why, isOwner: v.viewer.id === v.owner.id };
}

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
