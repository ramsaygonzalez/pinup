// Signing in with a six-digit code sent by email, and the session cookie that
// keeps a browser signed in. The cookie belongs to the app address only, so
// student sites (on other addresses) never see it.
import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { LIMITS } from '../config.ts';
import { adminEmails, isDev, type Env } from '../env.ts';
import { hmacSha256, newCode, newToken, safeEqual, sha256 } from './crypto.ts';
import * as db from './db.ts';
import { escapeHtml, sendMail } from './email.ts';
import { HOUR, withinLimit } from './limits.ts';

/** `site` is set only by routes that load one (see ownSite in routes/api.ts). */
export type AppEnv = { Bindings: Env; Variables: { user: db.UserRow | null; site: db.SiteRow } };
export type Ctx = Context<AppEnv>;

const COOKIE = 'wallspace_session';
const EMAIL = /^[^\s@<>()[\]\\,;:"]+@(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,}$/;

export const validEmail = (email: string) => EMAIL.test(email) && !email.includes('..') && email.length <= 254;

/** The key that signs codes and form tokens. */
export function sessionSecret(env: Env): string {
  if (env.SESSION_SECRET) return env.SESSION_SECRET;
  if (isDev(env)) return 'dev-only-secret';
  throw new Error('SESSION_SECRET is not set. Run: npx wrangler secret put SESSION_SECRET');
}

const codeHash = (env: Env, email: string, code: string) => hmacSha256(sessionSecret(env), `${email.toLowerCase()}:${code}`);

export const clientIp = (c: Ctx) => c.req.header('CF-Connecting-IP') ?? 'local';

const TOO_MANY_CODES = 'Too many codes requested. Please wait a while and try again.';

/** Looks up the signed-in user, if any, for every request to the app. */
export const loadUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  const token = getCookie(c, COOKIE);
  c.set('user', token ? await db.sessionUser(c.env.DB, await sha256(token)) : null);
  await next();
};

export const isAdmin = (env: Env, user: db.UserRow | null) => !!user && adminEmails(env).includes(user.email.toLowerCase());

/** Sends a sign-in code. In development the code is also returned so it can be typed in without email. */
export async function startSignIn(c: Ctx, rawEmail: string): Promise<{ ok: true; devCode?: string } | { ok: false; error: string; status: 400 | 429 | 502 }> {
  const email = rawEmail.trim().toLowerCase();
  if (!validEmail(email)) return { ok: false, error: 'Please enter a valid email address.', status: 400 };

  // Short bursts: the rate-limit bindings. Over an hour: counts in the database,
  // which also cap how many guesses a person's codes can add up to.
  const ip = clientIp(c);
  const [a, b] = await Promise.all([
    c.env.AUTH_LIMITER ? c.env.AUTH_LIMITER.limit({ key: `em:${email}` }) : { success: true },
    c.env.AUTH_IP_LIMITER ? c.env.AUTH_IP_LIMITER.limit({ key: `ip:${ip}` }) : { success: true },
  ]);
  if (!a.success || !b.success) return { ok: false, error: 'Too many codes requested. Please wait a minute and try again.', status: 429 };
  if (!(await withinLimit(c.env.DB, `code-ip:${ip}`, LIMITS.codesPerIpPerHour, HOUR))) return { ok: false, error: TOO_MANY_CODES, status: 429 };
  if (!(await withinLimit(c.env.DB, `code-em:${email}`, LIMITS.codesPerEmailPerHour, HOUR))) return { ok: false, error: TOO_MANY_CODES, status: 429 };

  const code = newCode();
  await db.saveLoginCode(c.env.DB, email, await codeHash(c.env, email, code), LIMITS.codeMinutes);
  const brand = c.env.BRAND_NAME;
  const sent = await sendMail(c.env, {
    to: email,
    subject: `${code} is your ${brand} code`,
    text: `Your ${brand} sign-in code is ${code}\n\nIt works for ${LIMITS.codeMinutes} minutes. If you did not ask for it, you can ignore this email.`,
    html:
      `<div style="font:15px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;color:#141414">` +
      `<p>Your ${escapeHtml(brand)} sign-in code is</p>` +
      `<p style="font:700 32px/1 ui-monospace,Menlo,monospace;letter-spacing:6px;margin:12px 0 20px">${code}</p>` +
      `<p style="color:#666">It works for ${LIMITS.codeMinutes} minutes. If you did not ask for it, you can ignore this email.</p></div>`,
  });
  if (isDev(c.env)) return { ok: true, devCode: code };
  if (!sent) return { ok: false, error: 'We could not send the email just now. Please try again in a minute.', status: 502 };
  return { ok: true };
}

/** Checks a code and signs the browser in. */
export async function finishSignIn(c: Ctx, rawEmail: string, rawCode: string, name?: string): Promise<{ ok: true; user: db.UserRow } | { ok: false; error: string }> {
  const email = rawEmail.trim().toLowerCase();
  const code = rawCode.replace(/\D/g, '');
  if (c.env.AUTH_IP_LIMITER) {
    const { success } = await c.env.AUTH_IP_LIMITER.limit({ key: `try:${clientIp(c)}` });
    if (!success) return { ok: false, error: 'Too many tries. Please wait a minute and try again.' };
  }
  const row = await db.latestLoginCode(c.env.DB, email);
  if (!row) return { ok: false, error: 'That code has expired. Ask for a new one.' };
  // Use up a try first, then compare: guesses sent at the same moment each count.
  if (!(await db.claimLoginAttempt(c.env.DB, email, LIMITS.codeAttempts))) return { ok: false, error: 'Too many tries. Ask for a new code.' };
  if (!safeEqual(row.code_hash, await codeHash(c.env, email, code))) {
    return { ok: false, error: 'That code is not right. Check the email and try again.' };
  }
  await db.clearLoginCodes(c.env.DB, email);
  const user = await db.upsertUser(c.env.DB, email, name?.trim().slice(0, 80) || undefined);
  const token = newToken();
  await db.createSession(c.env.DB, await sha256(token), user.id, LIMITS.sessionDays);
  setCookie(c, COOKIE, token, {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === 'https:',
    sameSite: 'Lax',
    path: '/',
    maxAge: LIMITS.sessionDays * 86_400,
  });
  return { ok: true, user };
}

/**
 * A hidden token for ordinary form posts (pages that work without JavaScript).
 * It is tied to the signed-in person and to what the form is for.
 */
export async function formToken(c: Ctx, purpose: string): Promise<string> {
  const user = c.get('user');
  let key: string;
  try { key = sessionSecret(c.env); } catch { return ''; }
  return user ? hmacSha256(key, `${purpose}:${user.id}`) : '';
}

/** True when a POST came from one of our own forms: our Origin, and the right token. */
export async function checkForm(c: Ctx, form: Record<string, unknown>, purpose: string): Promise<boolean> {
  const origin = c.req.header('Origin');
  if (!origin) return false;
  let host = '';
  try { host = new URL(origin).host; } catch { return false; }
  if (host !== new URL(c.req.url).host) return false;
  const expected = await formToken(c, purpose);
  const sent = typeof form._csrf === 'string' ? form._csrf : '';
  return !!expected && !!sent && safeEqual(sent, expected);
}

export async function signOut(c: Ctx): Promise<void> {
  const token = getCookie(c, COOKIE);
  if (token) await db.deleteSession(c.env.DB, await sha256(token));
  deleteCookie(c, COOKIE, { path: '/' });
}
