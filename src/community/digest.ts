// The daily run (a cron trigger, see wrangler.jsonc): one email to each student
// whose shared portfolio got new stickers or notes since their last one, and a
// clear-out of things that have expired.
//
// The email gives counts and a link, never the words of a comment.
import { appOrigin, type Env } from '../env.ts';
import { sessionSecret } from '../lib/auth.ts';
import { hmacSha256, safeEqual } from '../lib/crypto.ts';
import { escapeHtml, sendMail, type Mail } from '../lib/email.ts';
import { DAY, purgeLimits } from '../lib/limits.ts';

/** The most a digest looks back, for someone who has not had one for a while. */
const LOOK_BACK = 7 * DAY;
/** Emails sent in one run. Anyone left over is first in line the next day. */
const PER_RUN = 150;

export interface DigestRow {
  user_id: string;
  email: string;
  first_name: string | null;
  site_id: string;
  notes: number;
  stickers: number;
  waiting: number;
}

/** Owners with something new on a shared portfolio, longest-waiting first. */
export async function digestRows(db: D1Database, at = Date.now(), limit = PER_RUN): Promise<DigestRow[]> {
  const { results } = await db.prepare(
    `SELECT * FROM (
       SELECT u.id AS user_id, u.email, u.first_name, s.id AS site_id, COALESCE(u.digest_sent_at, 0) AS last_sent,
         (SELECT COUNT(*) FROM comments c WHERE c.site_id = s.id AND c.status = 'visible'
            AND c.visible_at > MAX(COALESCE(u.digest_sent_at, 0), ?1) AND (c.user_id IS NULL OR c.user_id <> u.id)) AS notes,
         (SELECT COUNT(*) FROM reactions r WHERE r.site_id = s.id
            AND r.created_at > MAX(COALESCE(u.digest_sent_at, 0), ?1) AND r.user_id <> u.id) AS stickers,
         (SELECT COUNT(*) FROM comments c WHERE c.site_id = s.id AND c.status = 'approval'
            AND c.created_at > MAX(COALESCE(u.digest_sent_at, 0), ?1)) AS waiting
       FROM users u JOIN sites s ON s.user_id = u.id
       WHERE u.digest = 'daily' AND u.banned_at IS NULL AND s.visibility <> 'private' AND s.card IS NOT NULL
     ) WHERE notes + stickers + waiting > 0 ORDER BY last_sent, user_id LIMIT ?2`,
  ).bind(at - LOOK_BACK, limit).all<DigestRow>();
  return results;
}

const count = (n: number, one: string, many = `${one}s`) => `${n} new ${n === 1 ? one : many}`;

/** A token that lets the link in the email switch these emails off without signing in. */
export const digestToken = (env: Env, userId: string) => hmacSha256(sessionSecret(env), `digest-off:${userId}`);
export const checkDigestToken = async (env: Env, userId: string, token: string) => !!token && safeEqual(token, await digestToken(env, userId));

export async function digestMail(env: Env, row: DigestRow): Promise<Mail> {
  const origin = appOrigin(env);
  const brand = env.BRAND_NAME;
  const got = [row.notes ? count(row.notes, 'note') : '', row.stickers ? count(row.stickers, 'sticker') : ''].filter(Boolean);
  const waiting = row.waiting ? `${row.waiting} ${row.waiting === 1 ? 'note is' : 'notes are'} waiting for you to approve` : '';
  const subject = got.length ? `${got.join(' and ')} on your portfolio` : `${waiting} on your portfolio`;
  const link = `${origin}/community/p/${row.site_id}`;
  const off = `${origin}/community/emails?u=${encodeURIComponent(row.user_id)}&t=${await digestToken(env, row.user_id)}`;
  const hello = row.first_name ? `Hi ${row.first_name},` : 'Hi,';
  const lines = [
    got.length ? `Your portfolio on ${brand} Community got ${got.join(' and ')} since we last wrote.` : `Something is waiting for you on ${brand} Community.`,
    got.length && waiting ? `${waiting[0].toUpperCase()}${waiting.slice(1)}.` : !got.length ? `${waiting[0].toUpperCase()}${waiting.slice(1)}.` : '',
  ].filter(Boolean);
  const small = `You get this at most once a day, and only when there is something new. To stop these emails: ${off}`;
  return {
    to: row.email,
    subject: subject[0].toUpperCase() + subject.slice(1),
    text: `${hello}\n\n${lines.join(' ')}\n\nSee them: ${link}\n\n${small}`,
    html:
      `<div style="font:16px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;color:#141414;max-width:560px">` +
      `<p style="margin:0 0 14px">${escapeHtml(hello)}</p><p style="margin:0 0 18px">${escapeHtml(lines.join(' '))}</p>` +
      `<p style="margin:0 0 26px"><a href="${link}" style="display:inline-block;background:#141414;color:#fff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:999px">See them on your portfolio</a></p>` +
      `<p style="margin:0;color:#666;font-size:13px">You get this at most once a day, and only when there is something new. <a href="${off}" style="color:#666">Stop these emails</a>.</p></div>`,
    headers: { 'List-Unsubscribe': `<${off}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
  };
}

/** Sends today's digests. Returns how many went out. */
export async function sendDigests(env: Env, at = Date.now()): Promise<number> {
  const rows = await digestRows(env.DB, at);
  let sent = 0;
  const done = new Set<string>();
  for (const row of rows) {
    if (done.has(row.user_id)) continue; // one email per person (a second site would be a second row)
    done.add(row.user_id);
    if (await sendMail(env, await digestMail(env, row))) sent++;
    // Marked even if the send failed, so one bad address cannot hold up the queue every day.
    await env.DB.prepare('UPDATE users SET digest_sent_at = ? WHERE id = ?').bind(at, row.user_id).run();
  }
  return sent;
}

/** Deletes what has expired: sessions, codes, old limit counters. */
export async function purgeExpired(env: Env, at = Date.now()): Promise<void> {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(at),
    env.DB.prepare('DELETE FROM login_codes WHERE expires_at < ?').bind(at),
    env.DB.prepare('DELETE FROM school_verifications WHERE expires_at < ?').bind(at),
  ]);
  await purgeLimits(env.DB, 2 * DAY, at);
}

/** Everything the daily cron does. One part failing does not stop the other. */
export async function runDaily(env: Env): Promise<void> {
  try { await purgeExpired(env); } catch (error) { console.error('Daily clear-out failed', (error as Error).message); }
  try { console.log(`Sent ${await sendDigests(env)} digest emails`); } catch (error) { console.error('Digests failed', (error as Error).message); }
}
