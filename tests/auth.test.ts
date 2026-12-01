import { describe, expect, it } from 'vitest';
import { app, cacheFor } from '../src/app.ts';
import { LIMITS } from '../src/config.ts';
import { isDev, type Env } from '../src/env.ts';
import * as db from '../src/lib/db.ts';
import { HOUR, withinLimit } from '../src/lib/limits.ts';
import { Client, fakeLimiter, lastCode, makeEnv, ORIGIN, signIn } from './helpers.ts';

const wrong = (code: string) => (code === '000000' ? '111111' : '000000');

describe('signing in with a code', () => {
  it('emails a code, signs the browser in, and remembers the name', async () => {
    const env = makeEnv();
    const client = await signIn(env, 'maya@example.com', 'Maya Torres');
    expect(env.outbox[0].subject).toMatch(/^\d{6} is your Wallspace code$/);
    const me = await client.json<{ user: { email: string; name: string; isAdmin: boolean } }>('GET', '/api/me');
    expect(me.user).toMatchObject({ email: 'maya@example.com', name: 'Maya Torres', isAdmin: false });
    // The code only works once.
    const again = await new Client(env).post('/api/auth/verify', { email: 'maya@example.com', code: lastCode(env, 'maya@example.com') });
    expect(again.status).toBe(400);
  });

  it('never returns the code in the response outside local development', async () => {
    const env = makeEnv({ DEV_MODE: 'true' }); // DEV_MODE set by mistake on a real address
    const body = await new Client(env).json('POST', '/api/auth/start', { email: 'a@example.com' });
    expect(body).toEqual({ ok: true });
    expect(isDev(env)).toBe(false);
    expect(isDev({ DEV_MODE: 'true', APP_HOST: 'localhost:8787' } as Env)).toBe(true);
    expect(isDev({ DEV_MODE: 'false', APP_HOST: 'localhost:8787' } as Env)).toBe(false);
  });

  it('stops after five wrong guesses, even with the right code on the sixth', async () => {
    const env = makeEnv();
    const client = new Client(env);
    await client.post('/api/auth/start', { email: 'a@example.com' });
    const code = lastCode(env, 'a@example.com');
    for (let i = 0; i < LIMITS.codeAttempts; i++) {
      const res = await client.json('POST', '/api/auth/verify', { email: 'a@example.com', code: wrong(code) });
      expect(res.error).toMatch(/not right/);
    }
    const sixth = await client.json('POST', '/api/auth/verify', { email: 'a@example.com', code });
    expect(sixth.error).toMatch(/Too many tries/);
    expect(client.cookie).toBe('');
  });

  it('counts guesses sent at the same moment', async () => {
    const env = makeEnv();
    const client = new Client(env);
    await client.post('/api/auth/start', { email: 'a@example.com' });
    const code = lastCode(env, 'a@example.com');
    const results = await Promise.all(Array.from({ length: 12 }, () => client.json('POST', '/api/auth/verify', { email: 'a@example.com', code: wrong(code) })));
    expect(results.filter((r) => /not right/.test(r.error ?? '')).length).toBe(LIMITS.codeAttempts);
    expect(results.filter((r) => /Too many tries/.test(r.error ?? '')).length).toBe(12 - LIMITS.codeAttempts);
  });

  it('caps how many codes one email address can be sent in an hour', async () => {
    const env = makeEnv();
    for (let i = 0; i < LIMITS.codesPerEmailPerHour; i++) {
      // Different network addresses each time: the cap is on the email address.
      expect((await new Client(env, `198.51.100.${i}`).post('/api/auth/start', { email: 'victim@example.com' })).status).toBe(200);
    }
    const over = await new Client(env, '198.51.100.99').post('/api/auth/start', { email: 'victim@example.com' });
    expect(over.status).toBe(429);
    expect(env.outbox.length).toBe(LIMITS.codesPerEmailPerHour);
    // Someone else is not affected.
    expect((await new Client(env, '198.51.100.99').post('/api/auth/start', { email: 'other@example.com' })).status).toBe(200);
  });

  it('uses the per-minute limiters when they are bound', async () => {
    const env = makeEnv({ AUTH_LIMITER: fakeLimiter(2), AUTH_IP_LIMITER: fakeLimiter(4) });
    const client = new Client(env);
    expect((await client.post('/api/auth/start', { email: 'a@example.com' })).status).toBe(200);
    expect((await client.post('/api/auth/start', { email: 'a@example.com' })).status).toBe(200);
    expect((await client.post('/api/auth/start', { email: 'a@example.com' })).status).toBe(429); // third for this email
    expect((await client.post('/api/auth/start', { email: 'b@example.com' })).status).toBe(200); // fourth from this address
    expect((await client.post('/api/auth/start', { email: 'c@example.com' })).status).toBe(429); // fifth from this address
  });

  it('two first sign-ins at once make one account', async () => {
    const env = makeEnv();
    const [a, b] = await Promise.all([db.upsertUser(env.DB, 'new@example.com', 'First'), db.upsertUser(env.DB, 'NEW@example.com', 'Second')]);
    expect(a.id).toBe(b.id);
    const rows = await env.DB.prepare('SELECT * FROM users').all();
    expect(rows.results.length).toBe(1);
    // A name given later does not replace one already there.
    expect((await db.upsertUser(env.DB, 'new@example.com', 'Third')).name).toBe((await db.getUser(env.DB, a.id))!.name);
  });

  it('refuses changes that do not come from the app', async () => {
    const env = makeEnv();
    const noHeader = await app.request(`${ORIGIN}/api/auth/start`, { method: 'POST', body: '{}' }, env);
    expect(noHeader.status).toBe(403);
    const otherOrigin = await app.request(`${ORIGIN}/api/auth/start`, { method: 'POST', headers: { 'X-Wallspace': '1', Origin: 'https://evil.example' }, body: '{}' }, env);
    expect(otherOrigin.status).toBe(403);
  });
});

describe('deleting', () => {
  it('an account takes its site, sessions and codes with it', async () => {
    const env = makeEnv();
    const client = await signIn(env, 'maya@example.com', 'Maya Torres');
    const { site } = await client.json<{ site: { id: string } }>('POST', '/api/sites', { name: 'Maya Torres' });
    expect(site.id).toMatch(/^st_/);
    expect((await client.del('/api/me', { confirm: 'nope' })).status).toBe(400);
    expect((await client.del('/api/me', { confirm: 'maya@example.com' })).status).toBe(200);
    for (const table of ['users', 'sites', 'sessions', 'login_codes']) {
      expect((await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n, table).toBe(0);
    }
    expect(env.outbox.at(-1)!.subject).toBe('Your Wallspace account was deleted');
    expect((await client.json<{ user: unknown }>('GET', '/api/me')).user).toBeNull();
  });

  it('a site deleted by an admin emails its owner, not the admin', async () => {
    const env = makeEnv();
    const student = await signIn(env, 'maya@example.com', 'Maya Torres');
    const { site } = await student.json<{ site: { id: string } }>('POST', '/api/sites', { name: 'Maya Torres' });
    const boss = await signIn(env, 'boss@example.com', 'Boss');
    env.outbox.length = 0;
    expect((await boss.del(`/api/sites/${site.id}`)).status).toBe(200);
    expect(env.outbox.map((m) => m.to)).toEqual(['maya@example.com']);
    expect(env.outbox[0].text).toContain('The Wallspace team deleted your site');
  });

  it('another student cannot see or delete a site', async () => {
    const env = makeEnv();
    const maya = await signIn(env, 'maya@example.com');
    const { site } = await maya.json<{ site: { id: string } }>('POST', '/api/sites', { name: 'Maya' });
    const felix = await signIn(env, 'felix@example.com');
    expect((await felix.get(`/api/sites/${site.id}`)).status).toBe(404);
    expect((await felix.del(`/api/sites/${site.id}`)).status).toBe(404);
    expect((await felix.get(`/preview/${site.id}/`)).status).toBe(404);
  });
});

describe('limits counted in the database', () => {
  it('allow up to the limit in a window, then start again in the next', async () => {
    const env = makeEnv();
    const t = 1_000_000_000_000;
    expect(await withinLimit(env.DB, 'k', 2, HOUR, t)).toBe(true);
    expect(await withinLimit(env.DB, 'k', 2, HOUR, t + 1000)).toBe(true);
    expect(await withinLimit(env.DB, 'k', 2, HOUR, t + 2000)).toBe(false);
    expect(await withinLimit(env.DB, 'other', 2, HOUR, t + 2000)).toBe(true);
    expect(await withinLimit(env.DB, 'k', 2, HOUR, t + HOUR + 1)).toBe(true);
  });

  it('cannot be beaten by asking at the same moment', async () => {
    const env = makeEnv();
    const results = await Promise.all(Array.from({ length: 10 }, () => withinLimit(env.DB, 'k', 3, HOUR)));
    expect(results.filter(Boolean).length).toBe(3);
  });
});

describe('pages at the app address', () => {
  it('can only be framed by Wallspace itself', async () => {
    const env = makeEnv();
    for (const path of ['/', '/pricing', '/start', '/samples/maya-torres/']) {
      const res = await app.request(`${ORIGIN}${path}`, {}, env);
      expect(res.status, path).toBe(200);
      expect(res.headers.get('Content-Security-Policy'), path).toBe("frame-ancestors 'self'");
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    }
  });

  it('do not look up the session for static files', async () => {
    const env = makeEnv();
    let lookups = 0;
    const real = env.DB.prepare.bind(env.DB);
    env.DB.prepare = ((sql: string) => { if (sql.includes('FROM sessions')) lookups++; return real(sql); }) as typeof env.DB.prepare;
    const headers = { Cookie: 'wallspace_session=abc' };
    await app.request(`${ORIGIN}/fonts/brand.css?v=1`, { headers }, env);
    await app.request(`${ORIGIN}/app/wizard.js`, { headers }, env);
    await app.request(`${ORIGIN}/brand/og.png`, { headers }, env);
    expect(lookups).toBe(0);
    await app.request(`${ORIGIN}/api/me`, { headers }, env);
    expect(lookups).toBe(1);
  });

  it('cache static files for as long as is safe', () => {
    expect(cacheFor('/fonts/inter.woff2', false)).toContain('immutable');
    expect(cacheFor('/app/chunks/editor-ABC123.js', false)).toContain('immutable');
    expect(cacheFor('/brand/marketing.css', true)).toContain('immutable');
    expect(cacheFor('/brand/marketing.css', false)).toBeNull();
    expect(cacheFor('/app/wizard.js', true)).toContain('immutable');
    expect(cacheFor('/brand/og.png', false)).toBe('public, max-age=86400');
  });
});
