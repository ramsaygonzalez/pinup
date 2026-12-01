import { describe, expect, it } from 'vitest';
import { LIMITS } from '../src/config.ts';
import { candidateDomains, checkDomain, cleanName, displayName, eduSchool, isVerified, normaliseSchoolEmail, VERIFIED_FOR_MS } from '../src/community/schools.ts';
import { hmacSha256 } from '../src/lib/crypto.ts';
import type { UserInfo } from '../src/shared/api.ts';
import { app } from '../src/app.ts';
import { Client, lastCode, makeEnv, ORIGIN, signIn, type TestEnv } from './helpers.ts';

const me = async (c: Client) => (await c.json<{ user: UserInfo }>('GET', '/api/me')).user;
const names = { firstName: 'Maya', lastName: 'Torres' };

/** Signs in and confirms a school address through the real code flow. */
async function verified(env: TestEnv, email: string, school: string, first = 'Maya', last = 'Torres'): Promise<Client> {
  const client = await signIn(env, email);
  const start = await client.post('/api/school/start', { email: school, firstName: first, lastName: last });
  expect(start.status, await start.clone().text()).toBe(200);
  const res = await client.post('/api/school/verify', { code: lastCode(env, school) });
  expect(res.status, await res.clone().text()).toBe(200);
  return client;
}

describe('school addresses', () => {
  it('are normalised: lower case, no +tag', () => {
    expect(normaliseSchoolEmail('  Maya+wall@Clemson.EDU ')).toBe('maya@clemson.edu');
    expect(normaliseSchoolEmail('not an email')).toBeNull();
    expect(normaliseSchoolEmail('+tag@clemson.edu')).toBeNull();
  });

  it('refuse alumni addresses', () => {
    expect(checkDomain('a@alumni.clemson.edu')).toEqual({ ok: false, reason: 'alumni' });
    expect(checkDomain('a@alum.mit.edu').ok).toBe(false);
    expect(checkDomain('a@g.clemson.edu')).toMatchObject({ ok: true, domain: 'g.clemson.edu' });
    expect(candidateDomains('a.b.clemson.edu')).toEqual(['a.b.clemson.edu', 'b.clemson.edu', 'clemson.edu']);
  });

  it('find the school for a .edu domain, by its most specific known domain', () => {
    expect(eduSchool(['g.clemson.edu', 'clemson.edu'])).toEqual({ domain: 'clemson.edu', name: 'Clemson University' });
    expect(eduSchool(['risd.edu'])).toEqual({ domain: 'risd.edu', name: 'Rhode Island School of Design' });
    // A campus with its own entry is its own school, not the state system.
    expect(eduSchool(['umf.maine.edu', 'maine.edu'])?.domain).toBe('umf.maine.edu');
    // Not on the list: accepted, named by its domain until an admin names it.
    expect(eduSchool(['mail.newcollege-xyz.edu', 'newcollege-xyz.edu'])).toEqual({ domain: 'newcollege-xyz.edu', name: 'newcollege-xyz.edu' });
    expect(eduSchool(['gmail.com'])).toBeNull();
    expect(eduSchool(['ox.ac.uk', 'ac.uk'])).toBeNull();
  });

  it('show other students a first name and last initial', () => {
    expect(displayName('Maya', 'Torres')).toBe('Maya T.');
    expect(displayName('José', 'álvarez')).toBe('José Á.');
    expect(displayName('Maya', '')).toBe('Maya');
    expect(displayName(null, null)).toBe('A student');
  });

  it('accept real names and refuse anything else', () => {
    expect(cleanName('  Mary-Jane  ')).toBe('Mary-Jane');
    expect(cleanName("O'Neil")).toBe("O'Neil");
    expect(cleanName('Zoë')).toBe('Zoë');
    for (const bad of ['', 'x'.repeat(41), 'maya@x.edu', 'http://x', 'M4ya', '<b>Maya</b>', '😀', '-Maya']) expect(cleanName(bad), bad).toBeNull();
  });

  it('last a year', () => {
    const t = 1_800_000_000_000;
    expect(isVerified({ school_id: 'sc_1', school_verified_at: t }, t + 1000)).toBe(true);
    expect(isVerified({ school_id: 'sc_1', school_verified_at: t }, t + VERIFIED_FOR_MS + 1)).toBe(false);
    expect(isVerified({ school_id: null, school_verified_at: t }, t)).toBe(false);
    expect(isVerified(null)).toBe(false);
  });
});

describe('verifying a school email', () => {
  it('sends a code to the school address and gives the account its school', async () => {
    const env = makeEnv();
    const client = await signIn(env, 'maya@gmail.com');
    expect((await me(client)).school).toBeNull();
    const start = await client.json('POST', '/api/school/start', { email: 'MTorres+x@g.Clemson.edu', ...names });
    expect(start).toEqual({ ok: true, verified: false });
    expect(env.outbox.at(-1)).toMatchObject({ to: 'mtorres@g.clemson.edu' });
    expect(env.outbox.at(-1)!.subject).toMatch(/^\d{6} is your Wallspace school code$/);
    const done = await client.json<{ user: UserInfo }>('POST', '/api/school/verify', { code: lastCode(env, 'mtorres@g.clemson.edu') });
    expect(done.user.school).toMatchObject({ name: 'Clemson University', email: 'mtorres@g.clemson.edu', lapsed: false });
    expect(done.user).toMatchObject({ displayName: 'Maya T.', firstName: 'Maya', lastName: 'Torres', email: 'maya@gmail.com' });
    // The sign-in address is untouched.
    expect((await me(client)).email).toBe('maya@gmail.com');
  });

  it('needs no code when the student signed in with that same school address', async () => {
    const env = makeEnv();
    const client = await signIn(env, 'felix@risd.edu');
    const before = env.outbox.length;
    const start = await client.json<{ verified: boolean; user: UserInfo }>('POST', '/api/school/start', { email: 'felix@risd.edu', firstName: 'Felix', lastName: 'Osei' });
    expect(start.verified).toBe(true);
    expect(start.user.school?.name).toBe('Rhode Island School of Design');
    expect(env.outbox.length).toBe(before);
  });

  it('puts two students from the same school in one school', async () => {
    const env = makeEnv();
    const a = await verified(env, 'a@gmail.com', 'a@clemson.edu');
    const b = await verified(env, 'b@gmail.com', 'b@g.clemson.edu', 'Ben', 'Lee');
    expect((await me(a)).school!.id).toBe((await me(b)).school!.id);
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM schools').first<{ n: number }>())!.n).toBe(1);
  });

  it('refuses addresses that are not a school, and tells the team once', async () => {
    const env = makeEnv();
    const client = await signIn(env, 'maya@gmail.com');
    env.outbox.length = 0;
    const res = await client.json('POST', '/api/school/start', { email: 'maya@gmail.com', ...names });
    expect(res.error).toMatch(/don’t recognise gmail\.com/);
    await client.post('/api/school/start', { email: 'maya2@gmail.com', ...names });
    expect(env.outbox.filter((m) => m.to === 'boss@example.com').length).toBe(1);
    const alumni = await client.json('POST', '/api/school/start', { email: 'maya@alumni.clemson.edu', ...names });
    expect(alumni.error).toMatch(/alumni/);
  });

  it('accepts a school without .edu once an admin has added its domain', async () => {
    const env = makeEnv();
    await env.DB.prepare("INSERT INTO schools (id, name, created_at) VALUES ('sc_ox', 'University of Oxford', 0)").run();
    await env.DB.prepare("INSERT INTO school_domains (domain, school_id) VALUES ('ox.ac.uk', 'sc_ox')").run();
    const client = await verified(env, 'x@gmail.com', 'x@balliol.ox.ac.uk');
    expect((await me(client)).school?.name).toBe('University of Oxford');
  });

  it('needs a first and last name', async () => {
    const env = makeEnv();
    const client = await signIn(env, 'maya@gmail.com');
    const res = await client.request('POST', '/api/school/start', { email: 'maya@clemson.edu', firstName: 'Maya', lastName: 'http://spam' });
    expect(res.status).toBe(400);
    expect((await res.json() as { errors: Record<string, string> }).errors.lastName).toBeTruthy();
    expect(env.outbox.some((m) => m.to === 'maya@clemson.edu')).toBe(false);
  });

  it('lets one school address badge only one account, and says so only once the code is proven', async () => {
    const env = makeEnv();
    await verified(env, 'first@gmail.com', 'maya@clemson.edu');
    const second = await signIn(env, 'second@gmail.com');
    // Starting looks exactly the same as for a free address...
    expect(await second.json('POST', '/api/school/start', { email: 'maya+2@clemson.edu', ...names })).toEqual({ ok: true, verified: false });
    // ...and only someone who can read that inbox learns it is taken.
    const res = await second.request('POST', '/api/school/verify', { code: lastCode(env, 'maya@clemson.edu') });
    expect(res.status).toBe(409);
    expect((await me(second)).school).toBeNull();
  });

  it('does not accept a sign-in code as a school code, or another person’s school code', async () => {
    const env = makeEnv();
    const maya = await signIn(env, 'maya@gmail.com');
    const felix = await signIn(env, 'felix@gmail.com');
    await maya.post('/api/school/start', { email: 'shared@clemson.edu', ...names });
    const mayaCode = lastCode(env, 'shared@clemson.edu');
    await felix.post('/api/school/start', { email: 'felix@clemson.edu', firstName: 'Felix', lastName: 'Osei' });
    expect((await felix.post('/api/school/verify', { code: mayaCode })).status).toBe(400);
    // A sign-in code for the same address does not work as a school code either.
    await new Client(env).post('/api/auth/start', { email: 'shared@clemson.edu' });
    const signInCode = lastCode(env, 'shared@clemson.edu');
    if (signInCode !== mayaCode) expect((await maya.post('/api/school/verify', { code: signInCode })).status).toBe(400);
    expect((await maya.post('/api/school/verify', { code: mayaCode })).status).toBe(200);
  });

  it('stops after five wrong guesses and caps codes per inbox', async () => {
    const env = makeEnv();
    const client = await signIn(env, 'maya@gmail.com');
    await client.post('/api/school/start', { email: 'maya@clemson.edu', ...names });
    const code = lastCode(env, 'maya@clemson.edu');
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < LIMITS.codeAttempts; i++) expect((await client.json('POST', '/api/school/verify', { code: wrong })).error).toMatch(/not right/);
    expect((await client.json('POST', '/api/school/verify', { code })).error).toMatch(/Too many tries/);
    // Someone else's inbox cannot be flooded: a few codes an hour, whoever asks.
    for (let i = 1; i < LIMITS.schoolCodesPerInboxPerHour; i++) expect((await client.post('/api/school/start', { email: 'maya@clemson.edu', ...names })).status).toBe(200);
    expect((await client.post('/api/school/start', { email: 'maya@clemson.edu', ...names })).status).toBe(429);
  });

  it('refuses a banned school address, even for a new account, only after the code is proven', async () => {
    const env = makeEnv();
    const hash = await hmacSha256('test-secret', 'community-ban:troll@clemson.edu');
    await env.DB.prepare('INSERT INTO community_bans (email_hash, created_at) VALUES (?, 0)').bind(hash).run();
    const client = await signIn(env, 'fresh@gmail.com');
    expect((await client.post('/api/school/start', { email: 'troll+new@clemson.edu', ...names })).status).toBe(200);
    const res = await client.request('POST', '/api/school/verify', { code: lastCode(env, 'troll@clemson.edu') });
    expect(res.status).toBe(403);
    expect((await me(client)).school).toBeNull();
  });

  it('can be removed, and is gone when the account is deleted', async () => {
    const env = makeEnv();
    const client = await verified(env, 'maya@gmail.com', 'maya@clemson.edu');
    expect((await client.json<{ user: UserInfo }>('DELETE', '/api/school')).user.school).toBeNull();
    // The address is free again.
    await client.post('/api/school/start', { email: 'maya@clemson.edu', ...names });
    expect((await client.post('/api/school/verify', { code: lastCode(env, 'maya@clemson.edu') })).status).toBe(200);
    await client.post('/api/school/start', { email: 'maya@clemson.edu', ...names }); // a code left waiting
    expect((await client.del('/api/me', { confirm: 'maya@gmail.com' })).status).toBe(200);
    for (const table of ['users', 'school_verifications']) expect((await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n, table).toBe(0);
  });

  it('needs a signed-in student', async () => {
    const env = makeEnv();
    expect((await new Client(env).post('/api/school/start', { email: 'a@clemson.edu', ...names })).status).toBe(401);
  });
});

describe('admin: schools', () => {
  // Admin forms are ordinary form posts carrying a hidden token from the page.
  async function fetchForm(boss: Client, path: string, fields: Record<string, string>): Promise<Response> {
    return app.request(`${ORIGIN}${path}`, {
      method: 'POST', body: new URLSearchParams(fields),
      headers: { Origin: ORIGIN, Cookie: boss.cookie, Referer: `${ORIGIN}/admin/schools` },
    }, boss.env);
  }
  async function adminPost(boss: Client, path: string, fields: Record<string, string>): Promise<Response> {
    const page = await (await boss.get('/admin/schools')).text();
    const token = page.match(/name="_csrf" value="([0-9a-f]+)"/)![1];
    return fetchForm(boss, path, { ...fields, _csrf: token });
  }

  it('is hidden from students', async () => {
    const env = makeEnv();
    const student = await signIn(env, 'maya@gmail.com');
    expect((await student.get('/admin/schools')).status).toBe(404);
  });

  it('names a school, adds one without .edu, and merges duplicates', async () => {
    const env = makeEnv();
    const a = await verified(env, 'a@gmail.com', 'a@wustl.edu');
    const b = await verified(env, 'b@gmail.com', 'b@newcollege-xyz.edu', 'Ben', 'Lee');
    expect((await me(b)).school?.name).toBe('newcollege-xyz.edu');
    const boss = await signIn(env, 'boss@example.com');
    const page = await (await boss.get('/admin/schools')).text();
    expect(page).toContain('needs a name');

    const bId = (await me(b)).school!.id;
    expect((await adminPost(boss, `/admin/schools/${bId}/rename`, { name: 'New College of XYZ' })).headers.get('Location')).toContain('done=school-renamed');
    expect((await me(b)).school?.name).toBe('New College of XYZ');

    expect((await adminPost(boss, '/admin/schools', { name: 'University of Oxford', domain: 'ox.ac.uk' })).headers.get('Location')).toContain('done=school-added');
    const c = await verified(env, 'c@gmail.com', 'c@ox.ac.uk', 'Cara', 'Day');
    expect((await me(c)).school?.name).toBe('University of Oxford');
    expect((await adminPost(boss, '/admin/schools', { name: 'Again', domain: 'ox.ac.uk' })).headers.get('Location')).toContain('err=domain-taken');

    // Two entries for one school: merge b's school into a's.
    const aId = (await me(a)).school!.id;
    expect((await adminPost(boss, `/admin/schools/${bId}/merge`, { into: 'wustl.edu' })).headers.get('Location')).toContain('done=schools-merged');
    expect((await me(b)).school!.id).toBe(aId);
    const d = await verified(env, 'd@gmail.com', 'd@newcollege-xyz.edu', 'Dee', 'Fox');
    expect((await me(d)).school!.id).toBe(aId);
  });

  it('refuses a form without the token', async () => {
    const env = makeEnv();
    const boss = await signIn(env, 'boss@example.com');
    const res = await fetchForm(boss, '/admin/schools', { name: 'X', domain: 'x.ac.uk', _csrf: 'wrong' });
    expect(res.headers.get('Location')).toContain('err=refused');
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM schools').first<{ n: number }>())!.n).toBe(0);
  });
});
