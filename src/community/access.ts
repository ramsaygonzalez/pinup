// Who may see what in Wallspace Community. Every page and every API route
// asks these functions; nothing else decides access.
//
// The Community is for verified students: an account must have a confirmed
// school address (within the last year) and have accepted the guidelines
// before it can see any shared portfolio. Admins are let in so they can moderate.
import { isVerified } from './schools.ts';

export interface Viewer {
  id: string;
  school_id: string | null;
  school_verified_at: number | null;
  community_joined_at: number | null;
  banned_at: number | null;
  isAdmin: boolean;
}

export type Entry = 'ok' | 'signin' | 'verify' | 'join' | 'banned';

/** Whether this person can come in, and if not, what stands in the way. */
export function entry(viewer: Viewer | null, at = Date.now()): Entry {
  if (!viewer) return 'signin';
  if (viewer.isAdmin) return 'ok';
  if (viewer.banned_at) return 'banned';
  if (!isVerified(viewer, at)) return 'verify';
  if (!viewer.community_joined_at) return 'join';
  return 'ok';
}

export interface SharedSite {
  user_id: string;
  visibility: 'private' | 'school' | 'everyone';
  /** NULL until something is drafted. */
  card: string | null;
  status: string;
  review_status: string;
  community_removed_at: number | null;
}

export interface Owner {
  id: string;
  school_id: string | null;
  school_verified_at: number | null;
  banned_at: number | null;
}

/** The site itself is fit to be in the Community (whatever its visibility). */
export function shareable(site: SharedSite): boolean {
  return !!site.card && site.status !== 'suspended' && site.review_status !== 'flagged' && !site.community_removed_at;
}

/**
 * Can this viewer see this portfolio in the Community?
 * `blocked` is true when the owner has blocked the viewer.
 */
export function canView(viewer: Viewer | null, site: SharedSite, owner: Owner, blocked = false, at = Date.now()): boolean {
  if (entry(viewer, at) !== 'ok' || !viewer) return false;
  if (!site.card || site.user_id !== owner.id) return false;
  // Owners can always look at their own (to see what classmates would see); admins can look at anything.
  if (viewer.id === owner.id || viewer.isAdmin) return true;
  if (blocked || !shareable(site) || site.visibility === 'private') return false;
  if (owner.banned_at || !isVerified(owner, at)) return false;
  if (site.visibility === 'everyone') return true;
  // "My school": the same school, and never two people who both have none.
  return !!viewer.school_id && viewer.school_id === owner.school_id;
}

/** Why a site cannot be shared right now, in words for its owner. Null when it can. */
export function cannotShare(owner: Viewer, site: SharedSite, at = Date.now()): string | null {
  if (owner.banned_at) return 'This account can’t use Wallspace Community.';
  if (!isVerified(owner, at)) return 'Confirm your school email first.';
  if (site.status === 'suspended') return 'This site is on hold, so it can’t be shared.';
  if (site.review_status === 'flagged') return 'We are taking a quick look at your site. You can share it once that is done.';
  if (site.community_removed_at) return 'This portfolio was taken out of Community by the Wallspace team. Email us if you think that is a mistake.';
  return null;
}

/**
 * Why this viewer cannot stick stickers or comment on this owner's work, in
 * words for the viewer. Null when they can. (Seeing it is checked separately.)
 */
export function cannotReact(viewer: Viewer, owner: Owner, at = Date.now()): string | null {
  if (viewer.id === owner.id) return 'This is your own portfolio.';
  if (viewer.banned_at) return 'This account can’t use Wallspace Community.';
  // Admins can look at everything, but only verified students take part.
  if (!isVerified(viewer, at)) return 'Confirm your school email to take part.';
  if (!viewer.community_joined_at) return 'Accept the Community guidelines to take part.';
  return null;
}

/** Why this viewer cannot write here, in words for the viewer. Null when they can. The owner may only reply. */
export function cannotComment(viewer: Viewer, owner: Owner, mode: 'open' | 'approval' | 'off', isReply: boolean, at = Date.now()): string | null {
  if (viewer.id === owner.id) return isReply ? null : 'This is your own portfolio. You can reply to notes other students leave.';
  const why = cannotReact(viewer, owner, at);
  if (why) return why;
  if (mode === 'off') return 'Comments are turned off on this portfolio.';
  return null;
}
