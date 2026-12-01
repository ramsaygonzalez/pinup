// Shortcuts for Community tests: a verified student, a drafted site, sharing it.
import { expect } from 'vitest';
import type { AssetRow } from '../src/lib/db.ts';
import type { Sharing, SiteDetail } from '../src/shared/api.ts';
import { assets as fixtureAssets, sampleContent } from './fixtures.ts';
import { lastCode, signIn, type Client, type TestEnv } from './helpers.ts';

/** A signed-in student with a confirmed school address who has accepted the guidelines (unless told otherwise). */
export async function student(env: TestEnv, name: string, school: string, opts: { join?: boolean } = {}): Promise<Client> {
  const [first, last] = name.split(' ');
  const client = await signIn(env, `${first.toLowerCase()}@gmail.com`, name);
  await client.post('/api/school/start', { email: `${first.toLowerCase()}@${school}`, firstName: first, lastName: last });
  const res = await client.post('/api/school/verify', { code: lastCode(env, `${first.toLowerCase()}@${school}`) });
  expect(res.status).toBe(200);
  if (opts.join !== false) await env.DB.prepare('UPDATE users SET community_joined_at = ? WHERE email = ?').bind(Date.now(), `${first.toLowerCase()}@gmail.com`).run();
  return client;
}

/** Gives the student a drafted site: uploaded images and content that uses them. */
export async function draftSite(env: TestEnv, client: Client, change: (c: ReturnType<typeof sampleContent>) => void = () => {}): Promise<string> {
  const { site } = await client.json<{ site: SiteDetail }>('POST', '/api/sites', { name: 'Sam Rivera' });
  const rows: AssetRow[] = fixtureAssets.map((a) => ({ ...a, id: `${a.id.replace('a_', 'as_')}${site.id.slice(-4)}`, site_id: site.id }));
  for (const a of rows) {
    await env.DB.prepare('INSERT INTO assets (id, site_id, kind, filename, width, height, variants, colors, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(a.id, a.site_id, a.kind, a.filename, a.width, a.height, a.variants, a.colors, a.bytes, a.created_at).run();
  }
  const content = JSON.parse(JSON.stringify(sampleContent()).replace(/a_(\w{8})/g, `as_$1${site.id.slice(-4)}`)) as ReturnType<typeof sampleContent>;
  change(content);
  const saved = await client.put(`/api/sites/${site.id}/content`, { content });
  expect(saved.status, await saved.clone().text()).toBe(200);
  return site.id;
}

export const share = (client: Client, siteId: string, body: Partial<Sharing> & { agree?: boolean } = {}) =>
  client.put(`/api/sites/${siteId}/sharing`, { visibility: 'everyone', discipline: 'industrial-design', showContact: false, ...body });

export const wall = async (client: Client, query = '') => (await client.get(`/community${query}`)).text();
