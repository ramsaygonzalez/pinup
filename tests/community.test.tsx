import { describe, expect, it } from 'vitest';
import { app } from '../src/app.ts';
import { canView, cannotShare, entry, type Owner, type SharedSite, type Viewer } from '../src/community/access.ts';
import { buildCard, parseCard } from '../src/community/card.ts';
import { wallSql } from '../src/community/db.ts';
import { guessDiscipline } from '../src/community/disciplines.ts';
import { VERIFIED_FOR_MS } from '../src/community/schools.ts';
import { emptyContent } from '../src/content/schema.ts';
import type { AssetRow } from '../src/lib/db.ts';
import type { Sharing, SiteDetail } from '../src/shared/api.ts';
import { assets as fixtureAssets, sampleContent } from './fixtures.ts';
import { Client, lastCode, makeEnv, ORIGIN, signIn, type TestEnv } from './helpers.ts';

/* ---------- helpers ---------- */

const NOW = 1_800_000_000_000;

/** A signed-in student with a confirmed school address who has accepted the guidelines (unless told otherwise). */
async function student(env: TestEnv, name: string, school: string, opts: { join?: boolean } = {}): Promise<Client> {
  const [first, last] = name.split(' ');
  const client = await signIn(env, `${first.toLowerCase()}@gmail.com`, name);
  await client.post('/api/school/start', { email: `${first.toLowerCase()}@${school}`, firstName: first, lastName: last });
  const res = await client.post('/api/school/verify', { code: lastCode(env, `${first.toLowerCase()}@${school}`) });
  expect(res.status).toBe(200);
  if (opts.join !== false) await env.DB.prepare('UPDATE users SET community_joined_at = ? WHERE email = ?').bind(Date.now(), `${first.toLowerCase()}@gmail.com`).run();
  return client;
}

/** Gives the student a drafted site: uploaded images and content that uses them. */
async function draftSite(env: TestEnv, client: Client, change: (c: ReturnType<typeof sampleContent>) => void = () => {}): Promise<string> {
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

const share = (client: Client, siteId: string, body: Partial<Sharing> & { agree?: boolean } = {}) =>
  client.put(`/api/sites/${siteId}/sharing`, { visibility: 'everyone', discipline: 'industrial-design', showContact: false, ...body });

const wall = async (client: Client, query = '') => (await client.get(`/community${query}`)).text();

/* ---------- who may see what ---------- */

describe('access rules', () => {
  const viewer = (over: Partial<Viewer> = {}): Viewer => ({ id: 'us_v', school_id: 'sc_a', school_verified_at: NOW, community_joined_at: NOW, banned_at: null, isAdmin: false, ...over });
  const owner = (over: Partial<Owner> = {}): Owner => ({ id: 'us_o', school_id: 'sc_a', school_verified_at: NOW, banned_at: null, ...over });
  const site = (over: Partial<SharedSite> = {}): SharedSite => ({ user_id: 'us_o', visibility: 'everyone', card: '{}', status: 'ready', review_status: 'none', community_removed_at: null, ...over });

  it('lets in only verified students who accepted the guidelines (and admins)', () => {
    expect(entry(null, NOW)).toBe('signin');
    expect(entry(viewer(), NOW)).toBe('ok');
    expect(entry(viewer({ school_id: null }), NOW)).toBe('verify');
    expect(entry(viewer({ school_verified_at: NOW - VERIFIED_FOR_MS - 1 }), NOW)).toBe('verify');
    expect(entry(viewer({ community_joined_at: null }), NOW)).toBe('join');
    expect(entry(viewer({ banned_at: NOW }), NOW)).toBe('banned');
    expect(entry(viewer({ school_id: null, community_joined_at: null, isAdmin: true }), NOW)).toBe('ok');
  });

  const cases: [string, Parameters<typeof canView>, boolean][] = [
    ['everyone: any verified student', [viewer({ school_id: 'sc_b' }), site(), owner(), false, NOW], true],
    ['school: same school', [viewer(), site({ visibility: 'school' }), owner(), false, NOW], true],
    ['school: another school', [viewer({ school_id: 'sc_b' }), site({ visibility: 'school' }), owner(), false, NOW], false],
    ['private: nobody else', [viewer(), site({ visibility: 'private' }), owner(), false, NOW], false],
    ['private: the owner, to see what classmates would see', [viewer({ id: 'us_o' }), site({ visibility: 'private' }), owner(), false, NOW], true],
    ['signed out', [null, site(), owner(), false, NOW], false],
    ['viewer not verified', [viewer({ school_id: null }), site(), owner(), false, NOW], false],
    ['viewer has not accepted the guidelines', [viewer({ community_joined_at: null }), site(), owner(), false, NOW], false],
    ['viewer banned', [viewer({ banned_at: NOW }), site(), owner(), false, NOW], false],
    ['owner banned', [viewer(), site(), owner({ banned_at: NOW }), false, NOW], false],
    ['owner no longer verified', [viewer(), site(), owner({ school_verified_at: NOW - VERIFIED_FOR_MS - 1 }), false, NOW], false],
    ['owner removed their school', [viewer(), site(), owner({ school_id: null, school_verified_at: null }), false, NOW], false],
    ['nothing drafted', [viewer(), site({ card: null }), owner(), false, NOW], false],
    ['site suspended', [viewer(), site({ status: 'suspended' }), owner(), false, NOW], false],
    ['site flagged for review', [viewer(), site({ review_status: 'flagged' }), owner(), false, NOW], false],
    ['removed from Community by an admin', [viewer(), site({ community_removed_at: NOW }), owner(), false, NOW], false],
    ['removed, but the owner can still look', [viewer({ id: 'us_o' }), site({ community_removed_at: NOW }), owner(), false, NOW], true],
    ['blocked by the owner', [viewer(), site(), owner(), true, NOW], false],
    ['admin sees a private one', [viewer({ id: 'us_admin', school_id: null, isAdmin: true }), site({ visibility: 'private' }), owner(), false, NOW], true],
    // An admin with no school and an owner with no school must not count as "the same school".
    ['school: two people with no school', [viewer({ id: 'us_x', school_id: null, school_verified_at: null }), site({ visibility: 'school' }), owner({ school_id: null }), false, NOW], false],
    ['the site belongs to someone else than the owner given', [viewer(), site({ user_id: 'us_other' }), owner(), false, NOW], false],
  ];
  for (const [name, args, expected] of cases) it(name, () => expect(canView(...args)).toBe(expected));

  it('says why a site cannot be shared', () => {
    expect(cannotShare(viewer(), site(), NOW)).toBeNull();
    expect(cannotShare(viewer({ school_id: null }), site(), NOW)).toMatch(/school email/);
    expect(cannotShare(viewer(), site({ status: 'suspended' }), NOW)).toMatch(/on hold/);
    expect(cannotShare(viewer(), site({ community_removed_at: NOW }), NOW)).toMatch(/taken out/);
    expect(cannotShare(viewer({ banned_at: NOW }), site(), NOW)).toMatch(/can’t use/);
  });
});

describe('the card shown on the Wall', () => {
  const assets: AssetRow[] = fixtureAssets.map((a) => ({ ...a, id: a.id.replace('a_', 'as_') }));
  const content = () => JSON.parse(JSON.stringify(sampleContent()).replace(/a_(\w{8})/g, 'as_$1')) as ReturnType<typeof sampleContent>;

  it('is nothing until a project with an image exists', () => {
    expect(buildCard(emptyContent('Sam'), [])).toBeNull();
    expect(buildCard(content(), [])).toBeNull(); // the images were deleted
    const hidden = content();
    hidden.projects.forEach((p) => { p.hidden = true; });
    expect(buildCard(hidden, assets)).toBeNull();
  });

  it('carries the cover, the student’s colours and their display font', () => {
    const card = buildCard(content(), assets)!;
    expect(card.cover).toMatchObject({ id: 'as_1111aaaa', width: 1600, widths: [480, 960, 1600] });
    expect(card.projects).toBe(3);
    expect(card.headline).toBe('Industrial design student');
    expect(card.colors.bg).toMatch(/^#[0-9a-f]{6}$/i);
    expect(parseCard(JSON.stringify(card))).toMatchObject({ cover: card.cover, colors: card.colors });
  });

  it('is refused if anything in it could not have come from us', () => {
    const card = buildCard(content(), assets)!;
    const tamper = (change: (c: typeof card) => void) => { const c = structuredClone(card); change(c); return parseCard(JSON.stringify(c)); };
    expect(tamper((c) => { c.colors.bg = 'red;background:url(//evil)'; })).toBeNull();
    expect(tamper((c) => { c.font.id = 'not-a-font'; })).toBeNull();
    expect(tamper((c) => { c.font.tracking = '0em;position:fixed'; })).toBeNull();
    expect(tamper((c) => { c.cover.id = '../../x'; })).toBeNull();
    // The family name always comes from our own list, whatever was stored.
    expect(tamper((c) => { c.font.family = "x';} body{display:none"; })!.font.family).toBe(card.font.family);
    expect(parseCard('not json')).toBeNull();
    expect(parseCard(null)).toBeNull();
  });

  it('guesses a field from what the student calls themselves', () => {
    expect(guessDiscipline('Architecture student')).toBe('architecture');
    expect(guessDiscipline('Graphic designer, type nerd')).toBe('graphic-design');
    expect(guessDiscipline('Industrial design student')).toBe('industrial-design');
    expect(guessDiscipline('UX and product')).toBe('ux');
    expect(guessDiscipline('Mechanical engineering student')).toBe('engineering');
    expect(guessDiscipline('Fourth-year student')).toBe('other');
  });
});

/* ---------- sharing ---------- */

describe('sharing a portfolio', () => {
  it('needs a confirmed school, a field, and the guidelines accepted once', async () => {
    const env = makeEnv();
    const plain = await signIn(env, 'plain@gmail.com', 'Plain Person');
    const plainSite = await draftSite(env, plain);
    expect((await (await share(plain, plainSite)).json() as { error: string }).error).toMatch(/Confirm your school email/);

    const maya = await student(env, 'Maya Torres', 'clemson.edu', { join: false });
    const siteId = await draftSite(env, maya);
    expect((await share(maya, siteId, { discipline: null })).status).toBe(400);
    expect((await (await share(maya, siteId)).json() as { errors: Record<string, string> }).errors.agree).toBeTruthy();
    const done = await (await share(maya, siteId, { agree: true })).json() as { sharing: Sharing };
    expect(done.sharing).toMatchObject({ visibility: 'everyone', discipline: 'industrial-design', showContact: false, joined: true, drafted: true, blocked: null });
    expect(done.sharing.sharedAt).toBeGreaterThan(0);
    // Not asked again.
    expect((await share(maya, siteId, { visibility: 'school' })).status).toBe(200);
  });

  it('keeps its place on the Wall when sharing is switched off and on again', async () => {
    const env = makeEnv();
    const maya = await student(env, 'Maya Torres', 'clemson.edu');
    const siteId = await draftSite(env, maya);
    const first = (await (await share(maya, siteId)).json() as { sharing: Sharing }).sharing.sharedAt;
    await share(maya, siteId, { visibility: 'private' });
    await new Promise((r) => setTimeout(r, 5));
    const again = (await (await share(maya, siteId)).json() as { sharing: Sharing }).sharing.sharedAt;
    expect(again).toBe(first);
  });

  it('can be chosen before the site is drafted, and appears once it is', async () => {
    const env = makeEnv();
    const maya = await student(env, 'Maya Torres', 'clemson.edu');
    const { site } = await maya.json<{ site: SiteDetail }>('POST', '/api/sites', { name: 'Maya Torres' });
    const res = await (await share(maya, site.id)).json() as { sharing: Sharing };
    expect(res.sharing).toMatchObject({ visibility: 'everyone', drafted: false, sharedAt: null });
    const felix = await student(env, 'Felix Osei', 'risd.edu');
    expect(await wall(felix)).not.toContain('Maya T.');
  });

  it('only the owner can share; an admin can only switch sharing off', async () => {
    const env = makeEnv();
    const maya = await student(env, 'Maya Torres', 'clemson.edu');
    const siteId = await draftSite(env, maya);
    const boss = await signIn(env, 'boss@example.com', 'Boss');
    expect((await share(boss, siteId)).status).toBe(403);
    await share(maya, siteId);
    expect((await share(boss, siteId, { visibility: 'private' })).status).toBe(200);
    const felix = await signIn(env, 'felix@gmail.com');
    expect((await share(felix, siteId)).status).toBe(404);
  });

  it('stops when the student removes their school', async () => {
    const env = makeEnv();
    const maya = await student(env, 'Maya Torres', 'clemson.edu');
    const siteId = await draftSite(env, maya);
    await share(maya, siteId);
    await maya.del('/api/school');
    const { site } = await maya.json<{ site: SiteDetail }>('GET', `/api/sites/${siteId}`);
    expect(site.sharing.visibility).toBe('private');
  });
});

/* ---------- the Wall ---------- */

describe('the Wall', () => {
  it('shows a door to people who cannot come in yet', async () => {
    const env = makeEnv();
    const out = await (await app.request(`${ORIGIN}/community`, {}, env)).text();
    expect(out).toContain('Pin your work up');
    expect(out).toContain('href="/start"');
    expect(out).toContain('made-up students');

    const unverified = await signIn(env, 'new@gmail.com', 'New Person');
    expect(await wall(unverified)).toContain('Confirm your school email');

    const fresh = await student(env, 'Maya Torres', 'clemson.edu', { join: false });
    const page = await wall(fresh);
    expect(page).toContain('One thing before you come in');
    const token = page.match(/name="_csrf" value="([0-9a-f]+)"/)![1];
    const joined = await app.request(`${ORIGIN}/community/join`, { method: 'POST', body: new URLSearchParams({ _csrf: token }), headers: { Origin: ORIGIN, Cookie: fresh.cookie } }, env);
    expect(joined.status).toBe(303);
    expect(await wall(fresh)).toContain('The Wall');
  });

  it('does not let a form from another site accept the guidelines', async () => {
    const env = makeEnv();
    const fresh = await student(env, 'Maya Torres', 'clemson.edu', { join: false });
    await app.request(`${ORIGIN}/community/join`, { method: 'POST', body: new URLSearchParams({ _csrf: 'x' }), headers: { Origin: 'https://evil.example', Cookie: fresh.cookie } }, env);
    expect(await wall(fresh)).toContain('One thing before you come in');
  });

  it('shows shared portfolios by first name and last initial, never the email or full name', async () => {
    const env = makeEnv();
    const maya = await student(env, 'Maya Torres', 'clemson.edu');
    const siteId = await draftSite(env, maya);
    await share(maya, siteId);
    const felix = await student(env, 'Felix Osei', 'risd.edu');
    const page = await wall(felix);
    expect(page).toContain('Maya T.');
    expect(page).toContain('Clemson University');
    expect(page).toContain('Industrial design');
    expect(page).toContain(`href="/community/p/${siteId}"`);
    expect(page).toContain('/media/as_1111aaaa');
    expect(page).not.toContain('Torres');
    expect(page).not.toContain('maya@');
    expect(page).not.toContain('sam@example.com');
    expect(page).toContain('noindex');
  });

  it('keeps “My school” portfolios to that school, and filters by field and school', async () => {
    const env = makeEnv();
    const maya = await student(env, 'Maya Torres', 'clemson.edu');
    await share(maya, await draftSite(env, maya), { visibility: 'school' });
    const ben = await student(env, 'Ben Lee', 'clemson.edu');
    await share(ben, await draftSite(env, ben), { discipline: 'architecture' });
    const felix = await student(env, 'Felix Osei', 'risd.edu');
    await share(felix, await draftSite(env, felix), { discipline: 'graphic-design' });

    const asBen = await wall(ben);
    expect(asBen).toContain('Maya T.');
    expect(asBen).toContain('Felix O.');
    expect(asBen).toContain('Shared with your school');
    const asFelix = await wall(felix);
    expect(asFelix).not.toContain('Maya T.');
    expect(asFelix).toContain('Ben L.');

    const mine = await wall(ben, '?scope=school');
    expect(mine).toContain('Maya T.');
    expect(mine).not.toContain('Felix O.');
    const arch = await wall(felix, '?field=architecture');
    expect(arch).toContain('Ben L.');
    expect(arch).not.toContain('Felix O.');
    expect(await wall(felix, '?field=fashion')).toContain('Nothing pinned up here yet');
  });

  it('pages through portfolios, newest first, without repeats', async () => {
    const env = makeEnv();
    const viewer = await student(env, 'Vera Voss', 'mit.edu');
    const names = ['Ada', 'Bea', 'Cal', 'Dee', 'Eli', 'Fay', 'Gus', 'Hal', 'Ivy', 'Jon', 'Kit', 'Lou', 'Max', 'Ned', 'Oda', 'Pia', 'Quy', 'Ray', 'Sol', 'Tad'];
    for (const [i, n] of names.entries()) {
      const s = await student(env, `${n} Stone`, 'clemson.edu');
      const id = await draftSite(env, s);
      await share(s, id);
      await env.DB.prepare('UPDATE sites SET shared_at = ? WHERE id = ?').bind(1000 + i, id).run();
    }
    const first = await wall(viewer);
    const seen = (html: string) => names.filter((n) => html.includes(`>${n} S.<`));
    expect(seen(first).length).toBe(18);
    expect(first.indexOf('>Tad S.<')).toBeLessThan(first.indexOf('>Cal S.<')); // newest first
    expect(first).toContain('Tad S.');
    expect(first).not.toContain('Ada S.');
    const next = first.match(/href="(\/community\?after=[^"]+)"/)![1].replace(/&amp;/g, '&');
    const second = await (await viewer.get(next)).text();
    expect(seen(second).sort()).toEqual(['Ada', 'Bea']);
    expect(second).not.toContain('More portfolios');
  });

  it('reads the Wall in index order, without sorting', () => {
    const env = makeEnv();
    for (const sort of ['new', 'top'] as const) {
      const { sql, params } = wallSql({ school_id: 'sc_a', isAdmin: false }, { scope: 'everyone', discipline: null, sort, after: null, limit: 18 }, NOW);
      const plan = env.DB.plan(sql, ...params);
      expect(plan, plan).not.toMatch(/TEMP B-TREE/);
      expect(plan).toContain(sort === 'new' ? 'sites_newest' : 'sites_top');
    }
  });

  it('offers the viewer their own spot until they share', async () => {
    const env = makeEnv();
    const maya = await student(env, 'Maya Torres', 'clemson.edu');
    const siteId = await draftSite(env, maya);
    expect(await wall(maya)).toContain('Your spot');
    await share(maya, siteId);
    const page = await wall(maya);
    expect(page).not.toContain('Your spot');
    expect(page).toContain('This is yours');
  });
});

/* ---------- one portfolio ---------- */

describe('a shared portfolio', () => {
  async function setup() {
    const env = makeEnv();
    const maya = await student(env, 'Maya Torres', 'clemson.edu');
    const siteId = await draftSite(env, maya, (c) => { c.about.resume = ''; });
    await share(maya, siteId, { visibility: 'school' });
    const ben = await student(env, 'Ben Lee', 'clemson.edu');
    const felix = await student(env, 'Felix Osei', 'risd.edu');
    return { env, maya, ben, felix, siteId };
  }

  it('opens for those who may see it, and looks missing to everyone else', async () => {
    const { env, ben, felix, siteId } = await setup();
    const page = await ben.get(`/community/p/${siteId}`);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain(`src="/community/site/${siteId}/"`);
    expect(html).toContain('Maya T.');
    expect(html).toContain('Send report');

    const missing = await (await felix.get('/community/p/st_doesnotexist1234')).text();
    for (const path of [`/community/p/${siteId}`, `/community/site/${siteId}/`, `/community/site/${siteId}/about/`]) {
      const res = await felix.get(path);
      expect(res.status, path).toBe(404);
      expect(await res.text()).toBe(missing);
      expect((await app.request(`${ORIGIN}${path}`, {}, env)).status, `signed out ${path}`).toBe(404);
    }
  });

  it('shows the site without ways to reach the student, unless they chose to show them', async () => {
    const { maya, ben, siteId } = await setup();
    const res = await ben.get(`/community/site/${siteId}/`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('Sam Rivera'); // their name as they wrote it
    expect(html).toContain('Repairable Kettle');
    expect(html).toContain(`href="/community/site/${siteId}/work/repairable-kettle/"`);
    expect(html).not.toContain('sam@example.com');
    expect(html).not.toContain('linkedin.com');
    expect(html).not.toContain('<form');
    expect(html).not.toContain('Get in touch');
    expect(html).not.toContain('Made with');
    expect(html).toContain('noindex');
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    expect(res.headers.get('X-Frame-Options')).toBe('SAMEORIGIN');
    const csp = res.headers.get('Content-Security-Policy')!;
    expect(csp).toContain("default-src 'none'");
    expect(csp).toMatch(/script-src 'sha256-[A-Za-z0-9+/=]+'/);
    expect(csp).toContain("frame-ancestors 'self'");
    for (const path of ['about/', 'work/repairable-kettle/']) expect((await ben.get(`/community/site/${siteId}/${path}`)).status, path).toBe(200);
    expect((await ben.get(`/community/site/${siteId}/work/hidden-one/`)).status).toBe(404);

    await share(maya, siteId, { visibility: 'school', showContact: true });
    const shown = await (await ben.get(`/community/site/${siteId}/`)).text();
    expect(shown).toContain('sam@example.com');
    expect(shown).toMatch(/href="https:\/\/linkedin\.com\/in\/example"[^>]*target="_blank"/);
    expect(shown).not.toContain('<form'); // the contact form never shows here
    expect(shown).not.toContain('sample site');
  });

  it('never offers the résumé, even on a plan that has the download', async () => {
    const { env, ben, siteId } = await setup();
    await env.DB.prepare("UPDATE sites SET plan = 'pro', paid_until = ? WHERE id = ?").bind(Date.now() + 1e9, siteId).run();
    await env.DB.prepare("INSERT INTO assets (id, site_id, kind, bytes, created_at) VALUES ('as_resume00001', ?, 'resume', 10, 0)").bind(siteId).run();
    const row = await env.DB.prepare('SELECT content FROM sites WHERE id = ?').bind(siteId).first<{ content: string }>();
    const content = JSON.parse(row!.content);
    content.about.resume = 'as_resume00001';
    await env.DB.prepare('UPDATE sites SET content = ? WHERE id = ?').bind(JSON.stringify(content), siteId).run();
    const about = await (await ben.get(`/community/site/${siteId}/about/`)).text();
    expect(about).not.toMatch(/résumé|resume/i);
  });

  it('shows the owner what classmates see, with a way to change it', async () => {
    const { maya, siteId } = await setup();
    const html = await (await maya.get(`/community/p/${siteId}`)).text();
    expect(html).toContain('verified students at your school');
    expect(html).toContain('Sharing settings');
    expect(html).not.toContain('Send report');
  });

  it('follows the latest saved draft', async () => {
    const { env, maya, ben, siteId } = await setup();
    const { site } = await maya.json<{ site: SiteDetail }>('GET', `/api/sites/${siteId}`);
    site.content.projects[0].title = 'Kettle, Mark Two';
    expect((await maya.put(`/api/sites/${siteId}/content`, { content: site.content })).status).toBe(200);
    expect(await (await ben.get(`/community/site/${siteId}/`)).text()).toContain('Kettle, Mark Two');
    // Deleting every project takes it off the Wall (nothing left to show).
    site.content.projects = [];
    await maya.put(`/api/sites/${siteId}/content`, { content: site.content });
    expect((await env.DB.prepare('SELECT card FROM sites WHERE id = ?').bind(siteId).first<{ card: string | null }>())!.card).toBeNull();
    expect((await ben.get(`/community/p/${siteId}`)).status).toBe(404);
  });
});

/* ---------- reports and moderation ---------- */

describe('reporting and moderation', () => {
  const postForm = (client: Client, path: string, fields: Record<string, string>, referer = '/admin/community') =>
    app.request(`${ORIGIN}${path}`, { method: 'POST', body: new URLSearchParams(fields), headers: { Origin: ORIGIN, Cookie: client.cookie, Referer: `${ORIGIN}${referer}` } }, client.env);
  const tokenOn = async (client: Client, path: string) => (await (await client.get(path)).text()).match(/name="_csrf" value="([0-9a-f]+)"/)![1];

  async function reported() {
    const env = makeEnv();
    const maya = await student(env, 'Maya Torres', 'clemson.edu');
    const siteId = await draftSite(env, maya);
    await share(maya, siteId);
    const ben = await student(env, 'Ben Lee', 'clemson.edu');
    const token = await tokenOn(ben, `/community/p/${siteId}`);
    env.outbox.length = 0;
    const res = await postForm(ben, `/community/p/${siteId}/report`, { _csrf: token, reason: 'not-theirs', note: 'This is from a tutorial.' });
    expect(res.headers.get('Location')).toBe(`/community/p/${siteId}?reported=1`);
    const boss = await signIn(env, 'boss@example.com', 'Boss');
    return { env, maya, ben, boss, siteId, token };
  }

  it('files one report per person, tells the team, and never names the reporter to the owner', async () => {
    const { env, maya, ben, siteId, token } = await reported();
    expect(env.outbox.filter((m) => m.to === 'boss@example.com' && /reported/.test(m.subject)).length).toBe(1);
    expect(env.outbox.some((m) => m.to === 'maya@gmail.com')).toBe(false);
    const again = await postForm(ben, `/community/p/${siteId}/report`, { _csrf: token, reason: 'other' });
    expect(again.headers.get('Location')).toContain('reported=again');
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM reports').first<{ n: number }>())!.n).toBe(1);
    // The owner cannot report themselves, and a missing token is refused.
    expect((await postForm(maya, `/community/p/${siteId}/report`, { _csrf: 'x', reason: 'other' })).status).toBe(404);
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM reports').first<{ n: number }>())!.n).toBe(1);
  });

  it('cannot be used to find out whether a hidden portfolio exists', async () => {
    const { env, siteId } = await reported();
    const felix = await student(env, 'Felix Osei', 'risd.edu');
    await env.DB.prepare("UPDATE sites SET visibility = 'school' WHERE id = ?").bind(siteId).run();
    const token = await tokenOn(felix, '/community/p/' + siteId).catch(() => 'none');
    expect((await postForm(felix, `/community/p/${siteId}/report`, { _csrf: token, reason: 'other' })).status).toBe(404);
  });

  it('lets an admin dismiss a report', async () => {
    const { env, boss, ben, siteId } = await reported();
    const page = await (await boss.get('/admin/community')).text();
    expect(page).toContain('It is not their own work');
    expect(page).toContain('This is from a tutorial.');
    expect(page).toContain('maya@gmail.com');
    const id = (await env.DB.prepare('SELECT id FROM reports').first<{ id: string }>())!.id;
    const token = await tokenOn(boss, '/admin/community');
    expect((await postForm(boss, `/admin/community/reports/${id}/dismiss`, { _csrf: token })).headers.get('Location')).toContain('done=report-dismissed');
    expect((await ben.get(`/community/p/${siteId}`)).status).toBe(200);
    expect(await (await boss.get('/admin/community')).text()).toContain('Nothing to look at');
  });

  it('lets an admin take a portfolio out of Community, and put it back', async () => {
    const { env, boss, ben, maya, siteId } = await reported();
    const id = (await env.DB.prepare('SELECT id FROM reports').first<{ id: string }>())!.id;
    const token = await tokenOn(boss, '/admin/community');
    env.outbox.length = 0;
    expect((await postForm(boss, `/admin/community/reports/${id}/remove`, { _csrf: token })).headers.get('Location')).toContain('done=portfolio-removed');
    expect(env.outbox.map((m) => m.to)).toEqual(['maya@gmail.com']);
    expect((await ben.get(`/community/p/${siteId}`)).status).toBe(404);
    expect(await wall(ben)).not.toContain('Maya T.');
    // The owner still sees it, is told why it is not shared, and cannot share it again.
    expect((await maya.get(`/community/p/${siteId}`)).status).toBe(200);
    expect((await (await share(maya, siteId)).json() as { error: string }).error).toMatch(/taken out of Community/);
    expect((await postForm(boss, `/admin/community/sites/${siteId}/restore`, { _csrf: token })).headers.get('Location')).toContain('done=portfolio-restored');
    expect((await ben.get(`/community/p/${siteId}`)).status).toBe(200);
  });

  it('lets an admin ban a student, and the ban outlives the account', async () => {
    const { env, boss, ben, maya, siteId } = await reported();
    const id = (await env.DB.prepare('SELECT id FROM reports').first<{ id: string }>())!.id;
    const token = await tokenOn(boss, '/admin/community');
    expect((await postForm(boss, `/admin/community/reports/${id}/ban`, { _csrf: token })).headers.get('Location')).toContain('done=student-banned');
    expect(await wall(ben)).not.toContain('Maya T.');
    expect((await ben.get(`/community/p/${siteId}`)).status).toBe(404);
    expect(await wall(maya)).toContain('can’t use Wallspace Community');
    // A new account cannot bring the banned school address back in.
    await maya.del('/api/me', { confirm: 'maya@gmail.com' });
    const back = await signIn(env, 'maya2@gmail.com', 'Maya Torres');
    await back.post('/api/school/start', { email: 'maya@clemson.edu', firstName: 'Maya', lastName: 'Torres' });
    expect((await back.post('/api/school/verify', { code: lastCode(env, 'maya@clemson.edu') })).status).toBe(403);
  });

  it('keeps moderation pages for admins only', async () => {
    const { ben, boss } = await reported();
    expect((await ben.get('/admin/community')).status).toBe(404);
    const refused = await postForm(boss, '/admin/community/sites/st_x/restore', { _csrf: 'wrong' });
    expect(refused.headers.get('Location')).toContain('err=refused');
  });
});
