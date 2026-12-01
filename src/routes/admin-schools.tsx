// Admin → Schools. Any .edu address is accepted on its own; this page is for
// giving a school its proper name, adding schools whose addresses do not end
// in .edu, and merging two entries that are the same school.
import { Hono } from 'hono';
import type { AppEnv } from '../lib/auth.ts';
import { newId } from '../lib/crypto.ts';
import { cleanDomain } from '../lib/hosts.ts';
import { back, checkPost, csrfToken, date, MESSAGES, Shell } from './admin-kit.tsx';
import { pageResponse } from './brand.tsx';

export const schoolsAdmin = new Hono<AppEnv>();

Object.assign(MESSAGES, {
  'school-added': 'School added. Students can now verify with that address.',
  'school-renamed': 'School renamed. Students see the new name straight away.',
  'domain-added': 'Domain added to the school.',
  'schools-merged': 'Schools merged.',
  'bad-name': 'Enter the school’s name (up to 120 characters).',
  'bad-domain': 'Enter a domain like “ox.ac.uk”, without @ or https://.',
  'domain-taken': 'That domain already belongs to a school. Merge the two schools instead.',
  'no-school': 'No school has that domain.',
});

interface SchoolRow { id: string; name: string; created_at: number; students: number; domains: string | null }

const cleanSchoolName = (raw: unknown) => String(raw ?? '').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);
/** A school nobody has named yet shows as its domain. */
const unnamed = (s: SchoolRow) => !s.name.includes(' ') && s.name.includes('.');

schoolsAdmin.get('/', async (c) => {
  const [{ results }, token] = await Promise.all([
    c.env.DB.prepare(
      `SELECT s.id, s.name, s.created_at,
         (SELECT COUNT(*) FROM users u WHERE u.school_id = s.id) AS students,
         (SELECT GROUP_CONCAT(d.domain, ' ') FROM school_domains d WHERE d.school_id = s.id) AS domains
       FROM schools s ORDER BY students DESC, s.name LIMIT 500`,
    ).all<SchoolRow>(),
    csrfToken(c),
  ]);
  const schools = [...results.filter(unnamed), ...results.filter((s) => !unnamed(s))];
  return pageResponse(
    <Shell c={c} title={`Schools (${results.length})`} current="/admin/schools">
      <p class="muted" style="margin-bottom:16px;max-width:70ch">
        Any address ending in .edu verifies on its own, and its school appears here the first time a student uses it.
        A school without a name yet shows as its domain: give it one. Add schools whose addresses do not end in .edu below.
      </p>

      <h2>Add a school</h2>
      <form method="post" action="/admin/schools" class="admin-form">
        <input type="hidden" name="_csrf" value={token} />
        <label>Name <input name="name" required maxlength={120} placeholder="University of Oxford" /></label>
        <label>Email domain <input name="domain" required maxlength={253} placeholder="ox.ac.uk" /></label>
        <button class="mini" type="submit">Add school</button>
      </form>

      <h2>Schools students have verified with</h2>
      {!schools.length ? <p class="empty">No one has verified a school yet.</p> : (
        <div class="table-wrap">
          <table class="data">
            <thead><tr><th>Name</th><th>Domains</th><th class="num">Students</th><th>First seen</th><th>Merge</th></tr></thead>
            <tbody>
              {schools.map((s) => (
                <tr>
                  <td>
                    <form method="post" action={`/admin/schools/${encodeURIComponent(s.id)}/rename`} class="admin-form inline">
                      <input type="hidden" name="_csrf" value={token} />
                      <input name="name" value={s.name} required maxlength={120} aria-label={`Name of ${s.name}`} />
                      <button class="mini" type="submit">Save</button>
                    </form>
                    {unnamed(s) && <span class="tag flagged">needs a name</span>}
                  </td>
                  <td class="mono">
                    {(s.domains ?? '').split(' ').filter(Boolean).map((d) => <div>{d}</div>)}
                    <form method="post" action={`/admin/schools/${encodeURIComponent(s.id)}/domain`} class="admin-form inline">
                      <input type="hidden" name="_csrf" value={token} />
                      <input name="domain" required maxlength={253} placeholder="another domain" aria-label={`Add a domain to ${s.name}`} />
                      <button class="mini" type="submit">Add</button>
                    </form>
                  </td>
                  <td class="num">{s.students}</td>
                  <td class="mono">{date(s.created_at)}</td>
                  <td>
                    <form method="post" action={`/admin/schools/${encodeURIComponent(s.id)}/merge`} class="admin-form inline"
                      onsubmit={`return confirm(${JSON.stringify(`Move every student and domain of ${s.name} into the other school, and remove this entry?`)})`}>
                      <input type="hidden" name="_csrf" value={token} />
                      <input name="into" required maxlength={253} placeholder="other school’s domain" aria-label={`Merge ${s.name} into the school with this domain`} />
                      <button class="mini" type="submit">Merge</button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Shell>,
    200,
    { 'Cache-Control': 'no-store' },
  );
});

const TO = '/admin/schools';

schoolsAdmin.post('/', async (c) => {
  const form = await c.req.parseBody();
  if (!(await checkPost(c, form))) return back(c, TO, 'err=refused');
  const name = cleanSchoolName(form.name);
  const domain = cleanDomain(String(form.domain ?? '').replace(/^.*@/, ''));
  if (!name) return back(c, TO, 'err=bad-name');
  if (!domain) return back(c, TO, 'err=bad-domain');
  const taken = await c.env.DB.prepare('SELECT 1 AS x FROM school_domains WHERE domain = ?').bind(domain).first();
  if (taken) return back(c, TO, 'err=domain-taken');
  const id = newId('sc');
  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO schools (id, name, created_at) VALUES (?, ?, ?)').bind(id, name, Date.now()),
    c.env.DB.prepare('INSERT INTO school_domains (domain, school_id) VALUES (?, ?)').bind(domain, id),
  ]);
  return back(c, TO, 'done=school-added');
});

schoolsAdmin.post('/:id/rename', async (c) => {
  const form = await c.req.parseBody();
  if (!(await checkPost(c, form))) return back(c, TO, 'err=refused');
  const name = cleanSchoolName(form.name);
  if (!name) return back(c, TO, 'err=bad-name');
  await c.env.DB.prepare('UPDATE schools SET name = ? WHERE id = ?').bind(name, c.req.param('id')).run();
  return back(c, TO, 'done=school-renamed');
});

schoolsAdmin.post('/:id/domain', async (c) => {
  const form = await c.req.parseBody();
  if (!(await checkPost(c, form))) return back(c, TO, 'err=refused');
  const domain = cleanDomain(String(form.domain ?? '').replace(/^.*@/, ''));
  if (!domain) return back(c, TO, 'err=bad-domain');
  const school = await c.env.DB.prepare('SELECT id FROM schools WHERE id = ?').bind(c.req.param('id')).first<{ id: string }>();
  if (!school) return back(c, TO, 'err=no-school');
  const taken = await c.env.DB.prepare('SELECT 1 AS x FROM school_domains WHERE domain = ?').bind(domain).first();
  if (taken) return back(c, TO, 'err=domain-taken');
  await c.env.DB.prepare('INSERT INTO school_domains (domain, school_id) VALUES (?, ?)').bind(domain, school.id).run();
  return back(c, TO, 'done=domain-added');
});

schoolsAdmin.post('/:id/merge', async (c) => {
  const form = await c.req.parseBody();
  if (!(await checkPost(c, form))) return back(c, TO, 'err=refused');
  const from = c.req.param('id');
  const domain = cleanDomain(String(form.into ?? '').replace(/^.*@/, ''));
  if (!domain) return back(c, TO, 'err=bad-domain');
  const into = await c.env.DB.prepare('SELECT school_id AS id FROM school_domains WHERE domain = ?').bind(domain).first<{ id: string }>();
  if (!into || into.id === from) return back(c, TO, 'err=no-school');
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET school_id = ? WHERE school_id = ?').bind(into.id, from),
    c.env.DB.prepare('UPDATE school_domains SET school_id = ? WHERE school_id = ?').bind(into.id, from),
    c.env.DB.prepare('DELETE FROM schools WHERE id = ?').bind(from),
  ]);
  console.log(`Admin ${c.get('user')?.email} merged school ${from} into ${into.id}`);
  return back(c, TO, 'done=schools-merged');
});
