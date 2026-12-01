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

/** `site` is set only by routes that load one (see ownSite in routes/api.ts). */
export type AppEnv = { Bindings: Env; Variables: { user: db.UserRow | null; site: db.SiteRow } };
export type Ctx = Context<AppEnv>;

const COOKIE = 'wallspace_session';
const EMAIL = /^[^\s@<>()[\]\\,;:"]+@(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,}$/;

export const validEmail = (email: string) => EMAIL.test(email) && !email.includes('..') && email.length <= 254;

function secret(env: Env): string {
  if (env.SESSION_SECRET) return env.SESSION_SECRET;
  if (isDev(env)) return 'dev-only-secret';
  throw new Error('SESSION_SECRET is not set. Run: npx wrangler secret put SESSION_SECRET');
}

const codeHash = (env: Env, email: string, code: string) => hmacSha256(secret(env), `${email.toLowerCase()}:${code}`);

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

  const ip = c.req.header('CF-Connecting-IP') ?? 'local';
  if (c.env.AUTH_LIMITER) {
    const [a, b] = await Promise.all([c.env.AUTH_LIMITER.limit({ key: `ip:${ip}` }), c.env.AUTH_LIMITER.limit({ key: `em:${email}` })]);
    if (!a.success || !b.success) return { ok: false, error: 'Too many codes requested. Please wait a minute and try again.', status: 429 };
  }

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
  const row = await db.latestLoginCode(c.env.DB, email);
  if (!row) return { ok: false, error: 'That code has expired. Ask for a new one.' };
  if (row.attempts >= 5) return { ok: false, error: 'Too many tries. Ask for a new code.' };
  if (!safeEqual(row.code_hash, await codeHash(c.env, email, code))) {
    await db.bumpLoginAttempts(c.env.DB, email);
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

export async function signOut(c: Ctx): Promise<void> {
  const token = getCookie(c, COOKIE);
  if (token) await db.deleteSession(c.env.DB, await sha256(token));
  deleteCookie(c, COOKIE, { path: '/' });
}
