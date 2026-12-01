import { afterEach, describe, expect, it } from 'vitest';
import { app } from '../src/app.ts';
import { setScreenerForTests } from '../src/ai/screen.ts';
import { digestMail, digestRows, purgeExpired, sendDigests } from '../src/community/digest.ts';
import type { UserInfo } from '../src/shared/api.ts';
import { draftSite, share, student } from './community-helpers.ts';
import { makeEnv, ORIGIN, type Client } from './helpers.ts';

afterEach(() => setScreenerForTests());
const clear = () => setScreenerForTests(async () => ({ answer: { verdict: 'ok', reason: 'none' }, refused: false, model: 'claude-haiku-5-5', input: 1, output: 1 }));
const post = (c: Client, siteId: string, body: string, more: Record<string, unknown> = {}) => c.post(`/api/community/sites/${siteId}/comments`, { project: '', kind: 'comment', body, ...more });
const stick = (c: Client, siteId: string, kind: string) => c.put(`/api/community/sites/${siteId}/stickers`, { project: '', kind });

async function setup() {
  const env = makeEnv({ ANTHROPIC_API_KEY: 'k' });
  clear();
  const maya = await student(env, 'Maya Torres', 'clemson.edu');
  const siteId = await draftSite(env, maya);
  await share(maya, siteId);
  const ben = await student(env, 'Ben Lee', 'clemson.edu');
  await env.DB.prepare('UPDATE users SET school_verified_at = ?').bind(Date.now() - 3 * 86_400_000).run();
  env.outbox.length = 0;
  return { env, maya, ben, siteId };
}

describe('the daily digest', () => {
  it('tells an owner how many new notes and stickers they got, once, without quoting anyone', async () => {
    const { env, maya, ben, siteId } = await setup();
    await post(ben, siteId, 'A secret-sounding sentence about the cover.');
    await post(ben, siteId, 'And a second note.');
    await stick(ben, siteId, 'fire');
    await post(maya, siteId, 'My own reply does not count.', { parent: (await env.DB.prepare('SELECT id FROM comments LIMIT 1').first<{ id: string }>())!.id });

    expect(await sendDigests(env)).toBe(1);
    const mail = env.outbox[0];
    expect(mail.to).toBe('maya@gmail.com');
    expect(mail.subject).toBe('2 new notes and 1 new sticker on your portfolio');
    expect(mail.text).toContain('Hi Maya,');
    expect(mail.text).toContain(`${ORIGIN}/community/p/${siteId}`);
    expect(mail.text).not.toContain('secret-sounding');
    expect(mail.text).not.toContain('Ben');
    expect(mail.headers?.['List-Unsubscribe']).toMatch(/^<https:\/\/wallspace\.example\/community\/emails\?u=us_\w+&t=[0-9a-f]+>$/);
    // Nothing new since: no second email.
    expect(await sendDigests(env)).toBe(0);
    expect(env.outbox.length).toBe(1);
    // Something new afterwards: a new email, counting only that.
    await new Promise((r) => setTimeout(r, 5));
    await stick(ben, siteId, 'idea');
    await sendDigests(env);
    expect(env.outbox[1].subject).toBe('1 new sticker on your portfolio');
  });

  it('does not count comments nobody can see yet, but says when one is waiting for approval', async () => {
    const { env, maya, ben, siteId } = await setup();
    setScreenerForTests(async () => ({ answer: { verdict: 'hold', reason: 'harassment' }, refused: false, model: 'm', input: 1, output: 1 }));
    await post(ben, siteId, 'A held comment.');
    expect(await digestRows(env.DB, Date.now() + 1000)).toEqual([]);
    clear();
    await maya.put(`/api/community/sites/${siteId}/comments-mode`, { mode: 'approval' });
    await post(ben, siteId, 'Waiting for the owner.');
    const [row] = await digestRows(env.DB, Date.now() + 1000);
    expect(row).toMatchObject({ notes: 0, stickers: 0, waiting: 1 });
    const mail = await digestMail(env, row);
    expect(mail.subject).toBe('1 note is waiting for you to approve on your portfolio');
  });

  it('is not sent to people who switched it off, who stopped sharing, or who are banned', async () => {
    const { env, maya, ben, siteId } = await setup();
    await stick(ben, siteId, 'fire');
    const later = Date.now() + 1000;
    const me = (await maya.json<{ user: UserInfo }>('PUT', '/api/me/digest', { on: false })).user;
    expect(me.digest).toBe(false);
    expect(await digestRows(env.DB, later)).toEqual([]);
    await maya.put('/api/me/digest', { on: true });
    expect((await digestRows(env.DB, later)).length).toBe(1);
    await share(maya, siteId, { visibility: 'private' });
    expect(await digestRows(env.DB, later)).toEqual([]);
    await share(maya, siteId);
    await env.DB.prepare("UPDATE users SET banned_at = 1 WHERE email = 'maya@gmail.com'").run();
    expect(await digestRows(env.DB, later)).toEqual([]);
  });

  it('can be switched off from the link in the email, but only by pressing the button', async () => {
    const { env, maya, ben, siteId } = await setup();
    await stick(ben, siteId, 'fire');
    await sendDigests(env);
    const link = env.outbox[0].text.match(/https:\/\/wallspace\.example(\/community\/emails\?\S+)/)![1];
    // Opening the link (as a mail scanner would) changes nothing.
    const page = await app.request(`${ORIGIN}${link}`, {}, env);
    expect(await page.text()).toContain('Stop these emails');
    expect((await maya.json<{ user: UserInfo }>('GET', '/api/me')).user.digest).toBe(true);
    // A wrong token changes nothing either.
    await app.request(`${ORIGIN}${link.replace(/t=\w{6}/, 't=000000')}`, { method: 'POST' }, env);
    expect((await maya.json<{ user: UserInfo }>('GET', '/api/me')).user.digest).toBe(true);
    const done = await app.request(`${ORIGIN}${link}`, { method: 'POST' }, env);
    expect(done.headers.get('Location')).toBe('/community/emails?done=1');
    expect((await maya.json<{ user: UserInfo }>('GET', '/api/me')).user.digest).toBe(false);
  });
});

describe('the daily clear-out', () => {
  it('removes expired sessions, codes and old counters, and nothing that is still good', async () => {
    const { env, maya } = await setup();
    const t = Date.now();
    await env.DB.prepare("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) SELECT 'old', id, 0, 1 FROM users LIMIT 1").run();
    await env.DB.prepare("INSERT INTO login_codes (email, code_hash, attempts, expires_at, created_at) VALUES ('x@example.com', 'h', 0, 1, 0)").run();
    await env.DB.prepare("INSERT INTO rate_counts (key, n, window_start) VALUES ('ancient', 3, 1)").run();
    await purgeExpired(env, t);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM sessions WHERE token_hash = 'old'").first<{ n: number }>())!.n).toBe(0);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM login_codes WHERE email = 'x@example.com'").first<{ n: number }>())!.n).toBe(0);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM rate_counts WHERE key = 'ancient'").first<{ n: number }>())!.n).toBe(0);
    expect((await maya.get('/api/me')).status).toBe(200);
    expect((await maya.json<{ user: UserInfo | null }>('GET', '/api/me')).user).not.toBeNull(); // still signed in
  });
});
