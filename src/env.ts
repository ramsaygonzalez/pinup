// Everything the Worker is given by Cloudflare: bindings from wrangler.jsonc,
// plain settings ("vars") and secrets (set with `wrangler secret put`).

export interface DraftParams {
  jobId: string;
  siteId: string;
  /** 'draft' writes the whole site; 'redesign' only makes a new design. */
  kind: 'draft' | 'redesign';
  /** What the student told the wizard about themselves (draft). */
  about?: { school: string; major: string; gradYear: string; goal: string; notes: string };
  /** Words from the student about the design they want (redesign). */
  direction?: string;
}

export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  FILES: R2Bucket;
  DRAFT_SITE: Workflow<DraftParams>;
  EMAIL: SendEmail;
  AUTH_LIMITER?: RateLimit;
  AUTH_IP_LIMITER?: RateLimit;
  CONTACT_LIMITER?: RateLimit;
  DRAFT_LIMITER?: RateLimit;
  STICKER_LIMITER?: RateLimit;
  COMMENT_LIMITER?: RateLimit;

  BRAND_NAME: string;
  /** The legal business behind the product, named in the terms, privacy page and footer. */
  COMPANY_NAME: string;
  APP_HOST: string;
  SITES_DOMAIN: string;
  SUPPORT_EMAIL: string;
  EMAIL_FROM: string;
  /** Secret: comma-separated emails that can open /admin and receive operator alerts. */
  ADMIN_EMAILS?: string;
  DEV_MODE: string;

  SESSION_SECRET?: string;
  ANTHROPIC_API_KEY?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  CF_API_TOKEN?: string;
  CF_ZONE_ID?: string;
  /** Where students point custom domains (CNAME). Defaults to customers.<SITES_DOMAIN>. */
  CNAME_TARGET?: string;
  /** Which deploy this is (wrangler.jsonc version_metadata); used to refresh cached stylesheets. */
  CF_VERSION?: { id: string };
}

const LOCAL_HOST = /^(localhost|127\.0\.0\.1)(:\d+)?$/;

/**
 * Local development only. DEV_MODE shows sign-in codes on screen and publishes
 * without payment, so it also needs the app to be running on localhost: a
 * stray DEV_MODE=true in production does nothing.
 */
export const isDev = (env: Env) => env.DEV_MODE === 'true' && LOCAL_HOST.test(env.APP_HOST ?? '');

/** A short tag that changes with every deploy, added to stylesheet and script addresses. */
export const assetVersion = (env: Env) => env.CF_VERSION?.id?.slice(0, 8) || 'dev';

/** The scheme for links Wallspace writes: plain http only when developing on localhost. */
export function scheme(env: Env, host: string): 'http' | 'https' {
  return isDev(env) && /(^|\.)localhost(:\d+)?$|^127\.0\.0\.1(:\d+)?$/.test(host) ? 'http' : 'https';
}

export const appOrigin = (env: Env) => `${scheme(env, env.APP_HOST)}://${env.APP_HOST}`;

export function adminEmails(env: Env): string[] {
  return (env.ADMIN_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
}
