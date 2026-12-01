// Confirming a school email address: a six-digit code is sent to it, the same
// way sign-in works. The code is tied to the person and the address, so a
// sign-in code can never stand in for a school code or the other way round.
import { LIMITS } from '../config.ts';
import { isDev } from '../env.ts';
import { clientIp, sessionSecret, type Ctx } from '../lib/auth.ts';
import { hmacSha256, newCode, safeEqual } from '../lib/crypto.ts';
import * as db from '../lib/db.ts';
import { alertAdmins, escapeHtml, sendMail } from '../lib/email.ts';
import { DAY, HOUR, withinLimit } from '../lib/limits.ts';
import { checkDomain, cleanName, ensureSchool, findSchool, normaliseSchoolEmail, type SchoolMatch } from './schools.ts';

type Fail = { ok: false; error: string; status: 400 | 403 | 409 | 429 | 502; field?: 'email' | 'firstName' | 'lastName' | 'code' };
type Started = { ok: true; verified: boolean; devCode?: string };

const codeHash = (c: Ctx, userId: string, email: string, code: string) =>
  hmacSha256(sessionSecret(c.env), `school:${userId}:${email}:${code}`);

/** The keyed hash under which a banned school address is remembered. */
export const banHash = (c: Ctx, schoolEmail: string) => hmacSha256(sessionSecret(c.env), `community-ban:${schoolEmail}`);

const TOO_MANY = 'Too many codes requested. Please wait a while and try again.';
const LINKED = 'That school address is already linked to another Wallspace account. Sign in with that account, or email us for help.';

const banned = (c: Ctx) => `This account can’t join Wallspace Community. Email ${c.env.SUPPORT_EMAIL} if you think that is a mistake.`;

/** Called only once the address is proven to be theirs, so nothing here tells a stranger about someone else's address. */
async function linkSchool(c: Ctx, user: db.UserRow, email: string, match: Exclude<SchoolMatch, { kind: 'unknown' }>): Promise<Fail | null> {
  const isBanned = await c.env.DB.prepare('SELECT 1 AS x FROM community_bans WHERE email_hash = ?').bind(await banHash(c, email)).first();
  if (isBanned) return { ok: false, error: banned(c), status: 403, field: 'email' };
  const school = match.kind === 'known' ? match.school : await ensureSchool(c.env.DB, match.domain, match.name);
  try {
    await c.env.DB.batch([
      c.env.DB.prepare('UPDATE users SET school_id = ?, school_email = ?, school_verified_at = ? WHERE id = ?').bind(school.id, email, Date.now(), user.id),
      c.env.DB.prepare('DELETE FROM school_verifications WHERE user_id = ?').bind(user.id),
    ]);
  } catch {
    // The unique index on school_email: another account already has this address.
    return { ok: false, error: LINKED, status: 409, field: 'email' };
  }
  return null;
}

/**
 * Starts confirming a school address. Saves the student's name, checks the
 * address belongs to a school we accept, and emails a code. If the address is
 * the one they signed in with, it is already proven and no code is needed.
 */
export async function startSchoolVerify(c: Ctx, user: db.UserRow, input: { email?: unknown; firstName?: unknown; lastName?: unknown }): Promise<Started | Fail> {
  const first = cleanName(input.firstName);
  const last = cleanName(input.lastName);
  if (!first) return { ok: false, error: 'Enter your first name, using letters only.', status: 400, field: 'firstName' };
  if (!last) return { ok: false, error: 'Enter your last name, using letters only.', status: 400, field: 'lastName' };
  const email = normaliseSchoolEmail(String(input.email ?? ''));
  if (!email) return { ok: false, error: 'Enter your school email address, like you@school.edu.', status: 400, field: 'email' };

  const domain = checkDomain(email);
  if (!domain.ok) return { ok: false, error: 'That looks like an alumni address. Use the email your school gives current students.', status: 400, field: 'email' };
  const match = await findSchool(c.env.DB, domain.candidates);
  if (match.kind === 'unknown') {
    // Tell the team once a day per domain, so a school students keep asking for gets added.
    if (await withinLimit(c.env.DB, `school-ask:${domain.domain}`, 1, DAY)) {
      await alertAdmins(c.env, 'A student asked for a school that is not listed', `Someone tried to verify an address at ${domain.domain}. If it is a real school, add it under Admin → Schools.`);
    }
    return { ok: false, error: `We don’t recognise ${domain.domain} as a school yet. Use an address ending in .edu, or email ${c.env.SUPPORT_EMAIL} and we’ll add your school.`, status: 400, field: 'email' };
  }
  if (user.banned_at) return { ok: false, error: banned(c), status: 403, field: 'email' };

  await c.env.DB.prepare('UPDATE users SET first_name = ?, last_name = ? WHERE id = ?').bind(first, last, user.id).run();

  // Signed in with this very address: they proved it is theirs when they signed in.
  if (normaliseSchoolEmail(user.email) === email) {
    const failed = await linkSchool(c, user, email, match);
    return failed ?? { ok: true, verified: true };
  }

  const ip = clientIp(c);
  const [a, b] = await Promise.all([
    c.env.AUTH_LIMITER ? c.env.AUTH_LIMITER.limit({ key: `school:${email}` }) : { success: true },
    c.env.AUTH_IP_LIMITER ? c.env.AUTH_IP_LIMITER.limit({ key: `ip:${ip}` }) : { success: true },
  ]);
  if (!a.success || !b.success) return { ok: false, error: 'Too many codes requested. Please wait a minute and try again.', status: 429 };
  // Per person, per inbox (it may belong to someone else) and per network address.
  if (!(await withinLimit(c.env.DB, `school-user:${user.id}`, LIMITS.codesPerEmailPerHour, HOUR))) return { ok: false, error: TOO_MANY, status: 429 };
  if (!(await withinLimit(c.env.DB, `school-em:${email}`, LIMITS.schoolCodesPerInboxPerHour, HOUR))) return { ok: false, error: TOO_MANY, status: 429 };
  if (!(await withinLimit(c.env.DB, `code-ip:${ip}`, LIMITS.codesPerIpPerHour, HOUR))) return { ok: false, error: TOO_MANY, status: 429 };

  const code = newCode();
  const t = Date.now();
  await c.env.DB.prepare(
    `INSERT INTO school_verifications (user_id, email, code_hash, attempts, expires_at, created_at) VALUES (?1, ?2, ?3, 0, ?4, ?5)
     ON CONFLICT(user_id) DO UPDATE SET email = ?2, code_hash = ?3, attempts = 0, expires_at = ?4, created_at = ?5`,
  ).bind(user.id, email, await codeHash(c, user.id, email, code), t + LIMITS.codeMinutes * 60_000, t).run();

  const brand = c.env.BRAND_NAME;
  const sent = await sendMail(c.env, {
    to: email,
    subject: `${code} is your ${brand} school code`,
    text: `Your ${brand} school code is ${code}\n\nType it into ${brand} to confirm this is your school email. It works for ${LIMITS.codeMinutes} minutes.\n\nIf you did not ask for it, you can ignore this email: nothing happens without the code.`,
    html:
      `<div style="font:15px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;color:#141414">` +
      `<p>Your ${escapeHtml(brand)} school code is</p>` +
      `<p style="font:700 32px/1 ui-monospace,Menlo,monospace;letter-spacing:6px;margin:12px 0 20px">${code}</p>` +
      `<p style="color:#666">Type it into ${escapeHtml(brand)} to confirm this is your school email. It works for ${LIMITS.codeMinutes} minutes. ` +
      `If you did not ask for it, you can ignore this email: nothing happens without the code.</p></div>`,
  });
  if (isDev(c.env)) return { ok: true, verified: false, devCode: code };
  if (!sent) return { ok: false, error: 'We could not send the email just now. Please try again in a minute.', status: 502 };
  return { ok: true, verified: false };
}

/** Checks the code and, if it is right, gives the account its school. */
export async function finishSchoolVerify(c: Ctx, user: db.UserRow, rawCode: unknown): Promise<{ ok: true } | Fail> {
  const code = String(rawCode ?? '').replace(/\D/g, '');
  if (c.env.AUTH_IP_LIMITER) {
    const { success } = await c.env.AUTH_IP_LIMITER.limit({ key: `try:${clientIp(c)}` });
    if (!success) return { ok: false, error: 'Too many tries. Please wait a minute and try again.', status: 429, field: 'code' };
  }
  const row = await c.env.DB.prepare('SELECT * FROM school_verifications WHERE user_id = ? AND expires_at > ?')
    .bind(user.id, Date.now()).first<{ email: string; code_hash: string }>();
  if (!row) return { ok: false, error: 'That code has expired. Ask for a new one.', status: 400, field: 'code' };
  // Use up a try first, then compare (as sign-in does).
  const claimed = await c.env.DB.prepare('UPDATE school_verifications SET attempts = attempts + 1 WHERE user_id = ? AND expires_at > ? AND attempts < ?')
    .bind(user.id, Date.now(), LIMITS.codeAttempts).run();
  if (!((claimed.meta.changes ?? 0) > 0)) return { ok: false, error: 'Too many tries. Ask for a new code.', status: 400, field: 'code' };
  if (!safeEqual(row.code_hash, await codeHash(c, user.id, row.email, code))) {
    return { ok: false, error: 'That code is not right. Check the email and try again.', status: 400, field: 'code' };
  }
  const domain = checkDomain(row.email);
  const match = domain.ok ? await findSchool(c.env.DB, domain.candidates) : { kind: 'unknown' as const };
  if (match.kind === 'unknown') return { ok: false, error: 'That school is no longer accepted. Please start again.', status: 400, field: 'code' };
  const failed = await linkSchool(c, user, row.email, match);
  return failed ?? { ok: true };
}

/** Takes the school off an account. They can verify again later. */
export async function removeSchool(db_: D1Database, userId: string): Promise<void> {
  await db_.batch([
    db_.prepare('UPDATE users SET school_id = NULL, school_email = NULL, school_verified_at = NULL WHERE id = ?').bind(userId),
    db_.prepare('DELETE FROM school_verifications WHERE user_id = ?').bind(userId),
  ]);
}
