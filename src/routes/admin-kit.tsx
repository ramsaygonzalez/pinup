// Pieces every admin page shares: the page frame, the result message, one-button
// forms, and the check that a POST really came from one of our own admin forms.
import type { Child } from 'hono/jsx';
import type { Env } from '../env.ts';
import { sessionSecret, type Ctx } from '../lib/auth.ts';
import { hmacSha256, safeEqual } from '../lib/crypto.ts';
import { Logo, Page } from './brand.tsx';

function csrfSecret(env: Env): string | null {
  try { return sessionSecret(env); } catch { return null; }
}

export async function csrfToken(c: Ctx): Promise<string> {
  const secret = csrfSecret(c.env);
  const user = c.get('user');
  return secret && user ? hmacSha256(secret, `admin-form:${user.id}`) : '';
}

/** True when a POST came from one of our own admin forms. */
export async function checkPost(c: Ctx, form: Record<string, unknown>): Promise<boolean> {
  const origin = c.req.header('Origin');
  if (!origin) return false;
  let host = '';
  try { host = new URL(origin).host; } catch { return false; }
  if (host !== new URL(c.req.url).host) return false;
  const expected = await csrfToken(c);
  const sent = typeof form._csrf === 'string' ? form._csrf : '';
  return !!expected && !!sent && safeEqual(sent, expected);
}

export const MESSAGES: Record<string, string> = {
  saved: 'Saved.',
  suspended: 'Site suspended. Visitors now see “Site unavailable”.',
  restored: 'Site restored.',
  approved: 'Review approved.',
  deleted: 'Site and its files deleted.',
  connected: 'Domain connected. The student’s DNS records are on their Publish tab.',
  missing: 'That site no longer exists.',
  refused: 'That request was refused (it did not come from this page). Reload and try again.',
  failed: 'That did not work. Check the logs.',
};

export function Flash({ c }: { c: Ctx }) {
  const done = c.req.query('done');
  const err = c.req.query('err');
  const detail = c.req.query('detail');
  if (done && MESSAGES[done]) return <p class="flash" role="status">{MESSAGES[done]}</p>;
  if (err) return <p class="flash err" role="alert">{MESSAGES[err] ?? MESSAGES.failed}{detail ? ` ${detail.slice(0, 200)}` : ''}</p>;
  return null;
}

export function Shell({ c, title, current, children }: { c: Ctx; title: string; current: string; children: Child }) {
  const links: [string, string][] = [['/admin', 'Overview'], ['/admin/sites', 'Sites'], ['/admin/domains', 'Domain requests'], ['/admin/jobs', 'Failed jobs'], ['/admin/schools', 'Schools']];
  return (
    <Page env={c.env} bare meta={{ title: `${title} · Admin`, description: 'Admin', path: current, noindex: true }}>
      <div class="wrap admin">
        <div class="top-in">
          <Logo env={c.env} href="/admin" />
          <span class="label" style="margin:0">Admin · {c.get('user')?.email}</span>
        </div>
        <nav class="admin-nav" aria-label="Admin">
          {links.map(([href, label]) => <a href={href} aria-current={href === current ? 'page' : undefined}>{label}</a>)}
        </nav>
        <Flash c={c} />
        <h1>{title}</h1>
        {children}
      </div>
    </Page>
  );
}

/** A one-button POST form. */
export function Action({ action, label, token, danger, confirm }: { action: string; label: string; token: string; danger?: boolean; confirm?: string }) {
  return (
    <form method="post" action={action} onsubmit={confirm ? `return confirm(${JSON.stringify(confirm)})` : undefined}>
      <input type="hidden" name="_csrf" value={token} />
      <button class={danger ? 'mini danger' : 'mini'} type="submit">{label}</button>
    </form>
  );
}

export const date = (ms: number | null) => (ms ? new Date(ms).toISOString().slice(0, 10) : '—');
export const dateTime = (ms: number | null) => (ms ? new Date(ms).toISOString().slice(0, 16).replace('T', ' ') : '—');
export const money = (n: number) => `$${n.toFixed(2)}`;
export const int = (n: number) => Math.round(n).toLocaleString('en-US');

export const back = (c: Ctx, to: string, q: string) => c.redirect(`${to}?${q}`, 303);

/** Where to return after an action: the page the form was on, if it is an admin page. */
export function returnTo(c: Ctx, fallback = '/admin/sites'): string {
  try {
    const ref = new URL(c.req.header('Referer') ?? '');
    if (ref.host === new URL(c.req.url).host && /^\/admin(\/[a-z-]+)*$/.test(ref.pathname)) return ref.pathname;
  } catch { /* no referer */ }
  return fallback;
}
