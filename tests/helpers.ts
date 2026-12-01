// What tests need to run the app without Cloudflare: a database, stand-ins for
// email, file storage and rate limits, and a browser-like client that keeps
// its cookie.
import { app } from '../src/app.ts';
import type { Env } from '../src/env.ts';
import type { UserRow } from '../src/lib/db.ts';
import type { Mail } from '../src/lib/email.ts';
import { freshDb } from './d1.ts';

export const ORIGIN = 'https://wallspace.example';

export interface TestEnv extends Env {
  /** Every email the app "sent", oldest first. */
  outbox: Mail[];
  DB: ReturnType<typeof freshDb>;
}

/** A rate limiter that allows `limit` calls per key, for ever (tests do not wait a minute). */
export function fakeLimiter(limit: number): RateLimit {
  const seen = new Map<string, number>();
  return {
    async limit({ key }: { key: string }) {
      const n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      return { success: n <= limit };
    },
  } as RateLimit;
}

export function makeEnv(over: Partial<Env> = {}): TestEnv {
  const outbox: Mail[] = [];
  const files = new Map<string, Uint8Array>();
  const env = {
    BRAND_NAME: 'Wallspace', COMPANY_NAME: 'Colabra Labs LLC', APP_HOST: 'wallspace.example', SITES_DOMAIN: 'wallspace.example',
    SUPPORT_EMAIL: 'hello@wallspace.example', EMAIL_FROM: 'hello@wallspace.example', ADMIN_EMAILS: 'boss@example.com',
    DEV_MODE: 'false', SESSION_SECRET: 'test-secret',
    DB: freshDb(),
    EMAIL: {
      async send(m: { to: string; subject: string; text: string; html?: string; headers?: Record<string, string> }) {
        outbox.push({ to: m.to, subject: m.subject, text: m.text, html: m.html, headers: m.headers });
      },
    },
    FILES: {
      async put(key: string, value: Uint8Array) { files.set(key, value); },
      async get(key: string) { return files.has(key) ? { body: files.get(key), httpEtag: '"x"', httpMetadata: {} } : null; },
      async delete(keys: string | string[]) { for (const k of [keys].flat()) files.delete(k); },
    },
    ASSETS: { fetch: async () => new Response('Not found', { status: 404 }) },
    DRAFT_SITE: { create: async () => ({}) },
    outbox,
    ...over,
  };
  return env as unknown as TestEnv;
}

export function makeUser(over: Partial<UserRow> = {}): UserRow {
  return {
    id: 'us_test', email: 'student@example.com', name: 'Test Student', created_at: 0,
    first_name: null, last_name: null, school_id: null, school_email: null, school_verified_at: null,
    community_joined_at: null, banned_at: null, digest: 'daily', digest_sent_at: null, school_name: null, ...over,
  };
}

/** A browser: remembers its session cookie and sends the header and Origin the wizard sends. */
export class Client {
  cookie = '';
  constructor(readonly env: TestEnv, readonly ip = '203.0.113.1') {}

  async request(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
    const res = await app.request(`${ORIGIN}${path}`, {
      method,
      headers: {
        ...(method === 'GET' ? {} : { 'X-Wallspace': '1', Origin: ORIGIN, 'Content-Type': 'application/json' }),
        'CF-Connecting-IP': this.ip,
        ...(this.cookie ? { Cookie: this.cookie } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }, this.env);
    const set = res.headers.get('Set-Cookie');
    if (set) this.cookie = /Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(set) ? '' : set.split(';')[0];
    return res;
  }

  get = (path: string) => this.request('GET', path);
  post = (path: string, body: unknown = {}) => this.request('POST', path, body);
  put = (path: string, body: unknown = {}) => this.request('PUT', path, body);
  del = (path: string, body?: unknown) => this.request('DELETE', path, body);

  /** JSON body of a request, whatever the status. */
  async json<T = Record<string, unknown>>(method: string, path: string, body?: unknown): Promise<T & { ok?: boolean; error?: string }> {
    return (await this.request(method, path, body)).json();
  }
}

/** The six-digit code in the newest email to `to`. */
export function lastCode(env: TestEnv, to: string): string {
  const mail = [...env.outbox].reverse().find((m) => m.to === to);
  const code = mail?.subject.match(/\b\d{6}\b/)?.[0] ?? mail?.text.match(/\b\d{6}\b/)?.[0];
  if (!code) throw new Error(`No code was emailed to ${to}`);
  return code;
}

/** Signs a new browser in as `email`, through the real code flow. */
export async function signIn(env: TestEnv, email: string, name?: string, ip?: string): Promise<Client> {
  const client = new Client(env, ip);
  const start = await client.post('/api/auth/start', { email });
  if (start.status !== 200) throw new Error(`Could not start sign-in: ${start.status} ${await start.text()}`);
  const verify = await client.post('/api/auth/verify', { email, code: lastCode(env, email), name });
  if (verify.status !== 200) throw new Error(`Could not sign in: ${verify.status} ${await verify.text()}`);
  return client;
}
