// Request and response shapes for the JSON API between the wizard (browser)
// and the Worker. Types only: imported by both sides.
//
// Conventions
// - Every request is JSON (except uploads, which are multipart/form-data).
// - Every request that changes something must send the header  X-Wallspace: 1
//   (blocks cross-site form posts). The wizard's fetch helper adds it.
// - Errors come back as { ok: false, error: "Message a student can read", errors?: {field: msg} }
//   with a 4xx/5xx status.
import type { Design } from '../content/design.ts';
import type { SiteContent } from '../content/schema.ts';
import type { PlanId } from '../config.ts';

export interface ApiError { ok: false; error: string; errors?: Record<string, string> }

/* GET /api/config — public, no sign-in */
export interface ConfigResponse {
  brand: string;
  sitesDomain: string;
  supportEmail: string;
  dev: boolean;
  plans: {
    id: PlanId; name: string; yearly: number; setup: number; tagline: string; features: string[];
    customDomain: boolean; maxProjects: number;
  }[];
  limits: { freeDrafts: number; maxImages: number; maxImageBytes: number; maxResumeBytes: number; imageWidths: number[] };
  fonts: { id: string; family: string; roles: ('display' | 'body' | 'label')[]; feel: string }[];
  /** Options for each design setting, for the tweak panel. */
  designOptions: {
    layout: Record<'hero' | 'work' | 'project' | 'nav' | 'density' | 'corners' | 'frame' | 'motif', readonly string[]>;
    type: Record<'weight' | 'case' | 'tracking' | 'scale', readonly string[]>;
    pairings: { display: string; body: string; label: string }[];
  };
}

/* POST /api/auth/start  { email } -> { ok, devCode? }   (devCode only when DEV_MODE, so it can be typed without email) */
export interface AuthStartRequest { email: string }
export interface AuthStartResponse { ok: true; devCode?: string }

/* POST /api/auth/verify { email, code, name? } -> { ok, user } (sets the session cookie) */
export interface AuthVerifyRequest { email: string; code: string; name?: string }
export interface AuthVerifyResponse { ok: true; user: UserInfo }

/* POST /api/auth/logout -> { ok } */

/* DELETE /api/me { confirm } -> { ok }   confirm is the account's email. Deletes every site and the account, and signs out. */
export interface DeleteAccountRequest { confirm: string }

/* GET /api/me -> who is signed in, and their sites */
export interface UserInfo {
  id: string;
  email: string;
  name: string | null;
  isAdmin: boolean;
  firstName: string | null;
  lastName: string | null;
  /** What other students see in the Community, e.g. "Maya T." */
  displayName: string;
  /** Their confirmed school, or null. `renewBy` is when they must confirm the address again. */
  school: { id: string; name: string; email: string; verifiedAt: number; renewBy: number; lapsed: boolean } | null;
  /** Whether they get the Community email (once a day at most) about new stickers and notes. */
  digest: boolean;
}

/* PUT /api/me/digest { on } -> { ok, user }   Switches the Community digest email on or off. */

/*
 * School email verification (Wallspace Community).
 * POST /api/school/start  { email, firstName, lastName } -> { ok, verified, devCode?, user? }
 *   `verified: true` when the address is the one they signed in with (no code needed).
 * POST /api/school/verify { code } -> { ok, user }
 * DELETE /api/school -> { ok, user }   removes the school from the account
 */
export interface SchoolStartRequest { email: string; firstName: string; lastName: string }
export interface SchoolStartResponse { ok: true; verified: boolean; devCode?: string; user?: UserInfo }
export interface SchoolVerifyRequest { code: string }
export interface SchoolResponse { ok: true; user: UserInfo }
export interface MeResponse { user: UserInfo | null; sites: SiteSummary[] }

export type SiteStatus = 'draft' | 'building' | 'ready' | 'published' | 'suspended';
export type DomainStatus = 'none' | 'requested' | 'pending' | 'active' | 'error';

export interface SiteSummary {
  id: string;
  name: string;
  status: SiteStatus;
  slug: string | null;
  plan: PlanId | null;
  liveUrl: string | null;
  updatedAt: number;
}

export interface AssetInfo {
  id: string;
  kind: 'image' | 'portrait' | 'resume';
  filename: string | null;
  width: number | null;
  height: number | null;
  /** Small image for the editor (images only). */
  thumb: string | null;
  /** Largest stored image, or the PDF address for a résumé (owner only). */
  url: string;
  /** Up to 6 colours sampled from the image in the browser (images only). */
  colors: string[];
}

export interface JobInfo {
  id: string;
  status: 'queued' | 'running' | 'done' | 'error';
  /** What is happening now, e.g. "Sorting your images into projects". */
  step: string | null;
  error: string | null;
  createdAt: number;
}

export interface SiteDetail {
  id: string;
  status: SiteStatus;
  slug: string | null;
  plan: PlanId | null;
  paidUntil: number | null;
  content: SiteContent;
  assets: AssetInfo[];
  job: JobInfo | null;
  draftsUsed: number;
  draftsAllowed: number;
  /** The draft preview, e.g. "/preview/st_abc/". Put it in an iframe. */
  previewUrl: string;
  /** The public address once published. */
  liveUrl: string | null;
  customDomain: string | null;
  domainStatus: DomainStatus;
  domainNote: string | null;
  reviewStatus: 'none' | 'flagged' | 'approved';
  publishedAt: number | null;
  /** The working copy differs from what visitors see. */
  unpublishedChanges: boolean;
  sharing: Sharing;
}

/** How a site is shared in Wallspace Community. */
export interface Sharing {
  visibility: 'private' | 'school' | 'everyone';
  /** One of the ids in src/community/disciplines.ts, or null until chosen. */
  discipline: string | null;
  /** A first guess at the discipline, from what the student calls themselves. */
  suggestedDiscipline: string;
  /** Show the student's email and links in the Community view. Off by default. */
  showContact: boolean;
  commentsMode: 'open' | 'approval' | 'off';
  sharedAt: number | null;
  /** There is something drafted to show. Until then a shared site is not on the Wall. */
  drafted: boolean;
  /** Why this site cannot be shared right now (in words for the student), or null. */
  blocked: string | null;
  /** Whether the student has accepted the Community guidelines. */
  joined: boolean;
  /** Where the owner can see what classmates see. */
  communityUrl: string;
}

/*
 * PUT /api/sites/:id/sharing { visibility, discipline, showContact, commentsMode?, agree? } -> { ok, sharing }
 * Sharing needs a confirmed school email. `agree: true` accepts the Community guidelines (needed once).
 */
export interface SharingRequest {
  visibility: Sharing['visibility'];
  discipline: string | null;
  showContact: boolean;
  commentsMode?: Sharing['commentsMode'];
  agree?: boolean;
}
export interface SharingResponse { ok: true; sharing: Sharing }

/* POST /api/sites { name } -> { site }   Creates the user's site (or returns the existing one). */
export interface CreateSiteRequest { name: string }
export interface SiteResponse { ok: true; site: SiteDetail }

/* GET /api/sites/:id -> { site } */

/* PUT /api/sites/:id/content { content } -> { ok, content }   Saves the working copy (validated and cleaned). */
export interface SaveContentRequest { content: SiteContent }
export interface SaveContentResponse { ok: true; content: SiteContent }

/*
 * POST /api/sites/:id/assets   multipart/form-data
 *   meta   JSON string: { kind: 'image' | 'portrait' | 'resume', filename, width?, height?, colors? }
 *          colors: up to 6 hex colours sampled from the image in the browser (helps Claude pick a palette)
 *   w480, w960, w1600, w2400   WebP files, one per stored width (images; only widths up to the original)
 *   pdf    the résumé (kind 'resume')
 * -> { ok, asset }
 */
export interface UploadMeta { kind: 'image' | 'portrait' | 'resume'; filename: string; width?: number; height?: number; colors?: string[] }
export interface UploadResponse { ok: true; asset: AssetInfo }

/* DELETE /api/sites/:id/assets/:assetId -> { ok, content }   Also removes the image from the content. */

/*
 * POST /api/sites/:id/draft { about } -> { ok, job }
 * Starts Claude drafting the whole site (text, projects and a personal design).
 * Poll GET /api/sites/:id/job every 2 seconds until status is 'done' or 'error',
 * then GET /api/sites/:id for the new content.
 */
export interface DraftRequest {
  about: {
    /** e.g. "State University" */
    school: string;
    /** e.g. "Architecture" */
    major: string;
    /** e.g. "2027" */
    gradYear: string;
    /** What the site is for, e.g. "Summer internships at landscape firms" */
    goal: string;
    /** Anything else: class names, what they did in group projects, the vibe they want. */
    notes: string;
  };
}
export interface JobResponse { ok: true; job: JobInfo | null }

/*
 * POST /api/sites/:id/redesign { direction? } -> { ok, job }
 * Asks Claude for a fresh personal design (text and projects stay). Counts as a draft.
 * direction: optional words from the student, e.g. "darker and more minimal".
 * POST /api/sites/:id/shuffle -> { ok, design }   A free, instant design made without Claude (not saved; save it with PUT content if wanted).
 */
export interface RedesignRequest { direction?: string }
export interface ShuffleResponse { ok: true; design: Design }

/* GET /api/slug?slug=x&site=st_abc -> { ok, slug, available, reason? } */
export interface SlugResponse { ok: true; slug: string; available: boolean; reason?: string; suggestion?: string }

/*
 * POST /api/sites/:id/publish { slug, plan }
 * -> { ok, liveUrl }            published now (already paid, or DEV_MODE without Stripe)
 * -> { ok, checkoutUrl }        go to Stripe Checkout; it returns to /app/sites/:id?paid=1
 */
export interface PublishRequest { slug: string; plan: PlanId }
export type PublishResponse = { ok: true; liveUrl: string; checkoutUrl?: undefined } | { ok: true; checkoutUrl: string; liveUrl?: undefined };

/* POST /api/sites/:id/update-live -> { ok, liveUrl }   Pushes the working copy to the live site (paid sites). */
/* POST /api/sites/:id/unpublish -> { ok } */

/*
 * POST /api/sites/:id/domain { domain, mode }   (Pro and Signature plans)
 *   mode 'connect'  — the student already owns it; we return DNS records to add
 *   mode 'register' — we register it for them (first year included); a person on the team finishes it
 * GET  /api/sites/:id/domain -> refreshes the status
 * DELETE /api/sites/:id/domain
 */
export interface DomainRequest { domain: string; mode: 'connect' | 'register' }
export interface DomainResponse {
  ok: true;
  domain: string | null;
  status: DomainStatus;
  note: string | null;
  /** DNS records the student adds at their registrar (mode 'connect'). */
  records: { type: 'CNAME' | 'TXT' | 'A'; name: string; value: string }[];
}

/* POST /api/sites/:id/billing -> { ok, url }   Stripe's billing page (change card, cancel). */
/* DELETE /api/sites/:id -> { ok }   Deletes the site and every uploaded file. */

/*
 * The crit panel on a shared portfolio (Wallspace Community).
 * GET    /api/community/sites/:id/crit -> { ok, crit }
 * PUT    /api/community/sites/:id/stickers { project, kind } -> { ok, crit }   project is '' for the whole portfolio
 * DELETE /api/community/sites/:id/stickers { project, kind } -> { ok, crit }
 * GET    /api/community/sites/:id/people -> { ok, people }   owner only
 * POST   /api/community/blocks { userId } -> { ok }          DELETE /api/community/blocks/:userId -> { ok }
 */
export type StickerKind = 'clap' | 'fire' | 'idea' | 'pin';
export interface CritState {
  stickers: {
    /** Counts by target: '' is the whole portfolio, otherwise a project id. */
    byTarget: Record<string, Record<StickerKind, number>>;
    /** What the viewer has stuck, as "<project id>:<kind>". */
    mine: string[];
    total: number;
  };
  canReact: boolean;
  /** Why not, in words for the viewer. */
  why: string | null;
  isOwner: boolean;
  /** Comments this viewer may see, oldest first. */
  comments: CommentView[];
  commentsMode: 'open' | 'approval' | 'off';
  /** Whether the viewer can start a comment (the owner can only reply), and if not, why. */
  canComment: boolean;
  whyNoComment: string | null;
  /** For the owner: comments from others that are still being checked (their text is not shown to the owner). */
  beingChecked: number;
}

/*
 * Comments and feedback.
 * POST   /api/community/sites/:id/comments { project, kind, topic?, body, parent? } -> { ok, crit, status }
 * DELETE /api/community/comments/:id -> { ok, crit }            the author, the owner, or an admin
 * POST   /api/community/comments/:id/hide | show | approve -> { ok, crit }   the owner
 * POST   /api/community/comments/:id/mark { mark: 'helpful' | 'done' | null } -> { ok, crit }   the owner, on feedback
 * POST   /api/community/comments/:id/report { reason, note? } -> { ok }
 * PUT    /api/community/sites/:id/comments-mode { mode } -> { ok, crit }     the owner
 */
export interface CommentView {
  id: string;
  /** '' for the whole portfolio, else a project id. */
  project: string;
  parent: string | null;
  kind: 'comment' | 'feedback';
  topic: 'layout' | 'writing' | 'images' | 'overall' | null;
  /** Empty for a comment that was taken away but still has replies. */
  body: string;
  /** pending/review: being checked. approval: waiting for the owner. hidden: hidden by the owner. deleted: taken away. */
  status: 'pending' | 'visible' | 'review' | 'approval' | 'hidden' | 'deleted';
  mark: 'helpful' | 'done' | null;
  at: number;
  author: { name: string; school: string; isOwner: boolean } | null;
  /** Only given to the portfolio's owner, so they can block the person. */
  authorId: string | null;
  mine: boolean;
}
export interface CommentPostResponse { ok: true; crit: CritState; status: CommentView['status'] }
export interface CritResponse { ok: true; crit: CritState }
export interface CritPerson { id: string; name: string; school: string }
export interface CritPeople { stuck: (CritPerson & { kinds: StickerKind[] })[]; blocked: CritPerson[] }
export interface CritPeopleResponse { ok: true; people: CritPeople }
