import { describe, expect, it } from 'vitest';
import { app } from '../src/app.ts';
import { STICKER_KINDS, stickerSvg } from '../src/community/stickers.ts';
import type { CritPeople, CritState } from '../src/shared/api.ts';
import { draftSite, share, student, wall } from './community-helpers.ts';
import { fakeLimiter, makeEnv, ORIGIN, signIn, type Client, type TestEnv } from './helpers.ts';

const crit = async (c: Client, siteId: string) => (await c.json<{ crit: CritState }>('GET', `/api/community/sites/${siteId}/crit`)).crit;
const stick = (c: Client, siteId: string, kind: string, project = '') => c.put(`/api/community/sites/${siteId}/stickers`, { project, kind });
const peel = (c: Client, siteId: string, kind: string, project = '') => c.del(`/api/community/sites/${siteId}/stickers`, { project, kind });
const count = async (env: TestEnv, siteId: string) => (await env.DB.prepare('SELECT sticker_count AS n FROM sites WHERE id = ?').bind(siteId).first<{ n: number }>())!.n;

async function setup() {
  const env = makeEnv();
  const maya = await student(env, 'Maya Torres', 'clemson.edu');
  const siteId = await draftSite(env, maya);
  await share(maya, siteId);
  const ben = await student(env, 'Ben Lee', 'clemson.edu');
  const felix = await student(env, 'Felix Osei', 'risd.edu');
  return { env, maya, ben, felix, siteId };
}

describe('sticker drawings', () => {
  it('are fixed SVGs, one per kind, each with its own outline', () => {
    const art = STICKER_KINDS.map((k) => stickerSvg(k, 40));
    for (const svg of art) {
      expect(svg).toMatch(/^<svg class="stk stk-\w+" viewBox="0 0 48 48" width="40" height="40" aria-hidden="true"/);
      expect(svg).not.toMatch(/script|onload|href/i);
    }
    expect(new Set(art).size).toBe(4);
    expect(art.filter((s) => s.includes('<circle')).length).toBe(1); // only one is a plain disc
  });
});

describe('sticking stickers', () => {
  it('lets a verified student stick one of each kind on a portfolio or a project, and peel it off', async () => {
    const { env, ben, felix, siteId } = await setup();
    expect((await crit(ben, siteId))).toMatchObject({ canReact: true, isOwner: false, stickers: { total: 0, mine: [] } });
    expect((await stick(ben, siteId, 'fire')).status).toBe(200);
    expect((await stick(ben, siteId, 'fire')).status).toBe(200); // again: still one
    await stick(ben, siteId, 'idea', 'repairable-kettle');
    await stick(felix, siteId, 'fire');
    const state = await crit(ben, siteId);
    expect(state.stickers.byTarget['']).toMatchObject({ fire: 2, clap: 0 });
    expect(state.stickers.byTarget['repairable-kettle']).toMatchObject({ idea: 1 });
    expect(state.stickers.mine.sort()).toEqual([':fire', 'repairable-kettle:idea']);
    expect(state.stickers.total).toBe(3);
    expect(await count(env, siteId)).toBe(3);

    const after = (await (await peel(ben, siteId, 'fire')).json() as { crit: CritState }).crit;
    expect(after.stickers.byTarget[''].fire).toBe(1);
    expect(after.stickers.mine).toEqual(['repairable-kettle:idea']);
    expect(await count(env, siteId)).toBe(2);
  });

  it('refuses unknown kinds and projects that are not on the portfolio', async () => {
    const { ben, siteId } = await setup();
    expect((await stick(ben, siteId, 'heart')).status).toBe(400);
    expect((await stick(ben, siteId, 'fire', 'no-such-project')).status).toBe(400);
    expect((await stick(ben, siteId, 'fire', 'hidden-one')).status).toBe(400);
  });

  it('is not for the owner, for people who cannot see the portfolio, or for anyone unverified', async () => {
    const { env, maya, felix, siteId } = await setup();
    const own = await stick(maya, siteId, 'clap');
    expect(own.status).toBe(403);
    expect((await crit(maya, siteId))).toMatchObject({ canReact: false, isOwner: true });

    await share(maya, siteId, { visibility: 'school' });
    expect((await stick(felix, siteId, 'clap')).status).toBe(404); // another school: looks missing
    expect((await felix.get(`/api/community/sites/${siteId}/crit`)).status).toBe(404);

    // An admin can look at everything but only verified students take part.
    const boss = await signIn(env, 'boss@example.com', 'Boss');
    expect((await boss.get(`/api/community/sites/${siteId}/crit`)).status).toBe(200);
    expect((await stick(boss, siteId, 'clap')).status).toBe(403);

    const plain = await signIn(env, 'plain@gmail.com');
    expect((await stick(plain, siteId, 'clap')).status).toBe(404);
    const out = await app.request(`${ORIGIN}/api/community/sites/${siteId}/stickers`, { method: 'PUT', headers: { 'X-Wallspace': '1', Origin: ORIGIN, 'Content-Type': 'application/json' }, body: '{"kind":"clap","project":""}' }, env);
    expect(out.status).toBe(404);
    expect(await count(env, siteId)).toBe(0);
  });

  it('needs the header the app sends, like every other change', async () => {
    const { env, ben, siteId } = await setup();
    const res = await app.request(`${ORIGIN}/api/community/sites/${siteId}/stickers`, { method: 'PUT', headers: { Cookie: ben.cookie, 'Content-Type': 'application/json' }, body: '{"kind":"clap","project":""}' }, env);
    expect(res.status).toBe(403);
  });

  it('is rate limited', async () => {
    const env = makeEnv({ STICKER_LIMITER: fakeLimiter(2) });
    const maya = await student(env, 'Maya Torres', 'clemson.edu');
    const siteId = await draftSite(env, maya);
    await share(maya, siteId);
    const ben = await student(env, 'Ben Lee', 'clemson.edu');
    expect((await stick(ben, siteId, 'clap')).status).toBe(200);
    expect((await stick(ben, siteId, 'fire')).status).toBe(200);
    expect((await stick(ben, siteId, 'idea')).status).toBe(429);
    expect((await peel(ben, siteId, 'clap')).status).toBe(200); // peeling off is never refused
  });

  it('shows on the Wall, and "most stickers" puts the most stickered first', async () => {
    const { env, maya, ben, felix, siteId } = await setup();
    const benSite = await draftSite(env, ben);
    await share(ben, benSite);
    await stick(felix, benSite, 'pin');
    await stick(maya, benSite, 'clap');
    await stick(ben, siteId, 'fire');
    const top = await wall(felix, '?sort=top');
    expect(top.indexOf('>Ben L.<')).toBeLessThan(top.indexOf('>Maya T.<'));
    expect(top).toContain('stk-pin');
    expect(top).toContain('2 stickers');
    expect(top).toContain('1 sticker<');
  });

  it('puts the panel and its data on the portfolio page, with nothing a student typed able to break out', async () => {
    const env = makeEnv();
    const maya = await student(env, 'Maya Torres', 'clemson.edu');
    const siteId = await draftSite(env, maya, (c) => { c.projects[0].title = 'Kettle </script><script>alert(1)</script>'; });
    await share(maya, siteId);
    const ben = await student(env, 'Ben Lee', 'clemson.edu');
    const html = await (await ben.get(`/community/p/${siteId}`)).text();
    expect(html).toContain('id="crit-data"');
    expect(html).toMatch(/src="\/app\/community\.js\?v=\w+"/);
    expect(html).not.toContain('<script>alert(1)');
    const json = html.match(/<script type="application\/json" id="crit-data">(.*?)<\/script>/s)![1];
    const data = JSON.parse(json);
    expect(data.projects[0].title).toBe('Kettle </script><script>alert(1)</script>');
    expect(data).toMatchObject({ siteId, base: `/community/site/${siteId}`, ownerName: 'Maya T.', crit: { canReact: true } });
  });
});

describe('keeping the counts right', () => {
  it('when someone deletes their account', async () => {
    const { env, ben, felix, siteId } = await setup();
    await stick(ben, siteId, 'fire');
    await stick(ben, siteId, 'clap', 'chair-study');
    await stick(felix, siteId, 'fire');
    expect(await count(env, siteId)).toBe(3);
    expect((await ben.del('/api/me', { confirm: 'ben@gmail.com' })).status).toBe(200);
    expect(await count(env, siteId)).toBe(1);
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM reactions').first<{ n: number }>())!.n).toBe(1);
  });

  it('when the portfolio itself is deleted', async () => {
    const { env, maya, ben, siteId } = await setup();
    await stick(ben, siteId, 'fire');
    expect((await maya.del(`/api/sites/${siteId}`)).status).toBe(200);
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM reactions').first<{ n: number }>())!.n).toBe(0);
  });

  it('when a student is banned: their stickers come off everyone’s work', async () => {
    const { env, ben, felix, siteId } = await setup();
    await stick(ben, siteId, 'fire');
    await stick(felix, siteId, 'fire');
    const { ban } = await import('../src/community/db.ts');
    const benId = (await env.DB.prepare("SELECT id FROM users WHERE email = 'ben@gmail.com'").first<{ id: string }>())!.id;
    await ban(env.DB, benId, null);
    expect(await count(env, siteId)).toBe(1);
    expect((await stick(ben, siteId, 'clap')).status).toBe(404);
  });
});

describe('blocking', () => {
  const people = async (c: Client, siteId: string) => (await c.json<{ people: CritPeople }>('GET', `/api/community/sites/${siteId}/people`)).people;

  it('shows the owner who stuck what, and nobody else', async () => {
    const { maya, ben, felix, siteId } = await setup();
    await stick(ben, siteId, 'fire');
    await stick(ben, siteId, 'pin', 'chair-study');
    await stick(felix, siteId, 'idea');
    const list = await people(maya, siteId);
    expect(list.stuck.map((p) => p.name).sort()).toEqual(['Ben L.', 'Felix O.']);
    expect(list.stuck.find((p) => p.name === 'Ben L.')).toMatchObject({ school: 'Clemson University' });
    expect(list.stuck.find((p) => p.name === 'Ben L.')!.kinds.sort()).toEqual(['fire', 'pin']);
    expect(JSON.stringify(list)).not.toContain('@');
    expect((await ben.get(`/api/community/sites/${siteId}/people`)).status).toBe(404);
  });

  it('takes the person’s stickers off and hides the portfolio from them, without telling them', async () => {
    const { env, maya, ben, felix, siteId } = await setup();
    await stick(ben, siteId, 'fire');
    await stick(felix, siteId, 'fire');
    const benId = (await people(maya, siteId)).stuck.find((p) => p.name === 'Ben L.')!.id;
    expect((await maya.post('/api/community/blocks', { userId: benId })).status).toBe(200);
    expect(await count(env, siteId)).toBe(1);
    expect((await ben.get(`/community/p/${siteId}`)).status).toBe(404);
    expect((await stick(ben, siteId, 'clap')).status).toBe(404);
    expect(await wall(ben)).not.toContain('Maya T.');
    expect(await wall(felix)).toContain('Maya T.');
    expect(env.outbox.some((m) => m.to === 'ben@gmail.com' && /block/i.test(m.subject + m.text))).toBe(false);
    expect((await people(maya, siteId)).blocked.map((p) => p.name)).toEqual(['Ben L.']);

    expect((await maya.del(`/api/community/blocks/${benId}`)).status).toBe(200);
    expect((await ben.get(`/community/p/${siteId}`)).status).toBe(200);
  });

  it('only works on someone who has left something on your work', async () => {
    const { env, maya, felix } = await setup();
    const felixId = (await env.DB.prepare("SELECT id FROM users WHERE email = 'felix@gmail.com'").first<{ id: string }>())!.id;
    expect((await maya.post('/api/community/blocks', { userId: felixId })).status).toBe(404);
    expect((await maya.post('/api/community/blocks', { userId: 'us_nobody' })).status).toBe(404);
    expect((await felix.post('/api/community/blocks', {})).status).toBe(404);
  });
});
