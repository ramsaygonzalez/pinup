// Loading a shared portfolio for whoever is signed in: the one doorway every
// Community page and API route uses, so access is checked the same way everywhere.
import type { Ctx } from '../lib/auth.ts';
import * as db from '../lib/db.ts';
import { canView, type Viewer } from './access.ts';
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
