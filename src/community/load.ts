// Loading a shared portfolio for whoever is signed in: the one doorway every
// Community page and API route uses, so access is checked the same way everywhere.
import type { Ctx } from '../lib/auth.ts';
import * as db from '../lib/db.ts';
import type { CritState } from '../shared/api.ts';
import { cannotComment, cannotReact, canView, type Viewer } from './access.ts';
import { threadFor, threadRows } from './comments.ts';
import * as cdb from './db.ts';

export interface Visible { site: db.SiteRow; owner: cdb.OwnerRow; viewer: Viewer }

/** The portfolio, its owner and the viewer; or null if the viewer may not see it, or it is not there. */
export async function visibleSite(c: Ctx, siteId: string): Promise<Visible | null> {
  const viewer = cdb.viewerOf(c.env, c.get('user'));
  if (!viewer || !/^st_[a-z0-9]{8,32}$/.test(siteId)) return null;
  let found = await cdb.siteWithOwner(c.env.DB, siteId);
  if (!found) return null;
  // Sites drafted before cards existed get theirs the first time their owner looks.
  if (!found.site.card && found.owner.id === viewer.id) found = { ...found, site: { ...found.site, card: await db.refreshCard(c.env.DB, found.site) } };
  const blocked = viewer.id !== found.owner.id && !viewer.isAdmin && (await cdb.isBlocked(c.env.DB, found.owner.id, viewer.id));
  return canView(viewer, found.site, found.owner, blocked) ? { ...found, viewer } : null;
}

/** Everything the crit panel shows this viewer: stickers, the comments they may see, and what they may do. */
export async function critFor(c: Ctx, v: Visible): Promise<CritState> {
  const isOwner = v.viewer.id === v.owner.id;
  const [stickers, rows] = await Promise.all([cdb.stickerSummary(c.env.DB, v.site.id, v.viewer.id), threadRows(c.env.DB, v.site.id)]);
  const why = cannotReact(v.viewer, v.owner);
  const whyNoComment = cannotComment(v.viewer, v.owner, v.site.comments_mode, false);
  const { comments, beingChecked } = threadFor(rows, { id: v.viewer.id, isOwner, isAdmin: v.viewer.isAdmin }, v.owner.id);
  return {
    stickers, canReact: !why, why, isOwner, comments, commentsMode: v.site.comments_mode,
    canComment: !whyNoComment, whyNoComment, beingChecked,
  };
}
