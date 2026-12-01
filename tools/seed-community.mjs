// Fills a LOCAL dev server with students who have shared their portfolios, so
// the Wall has something on it while developing. Each student is one of the
// sample students (their real content and images, uploaded through the API),
// some of them with a shuffled design so the Wall shows more variety.
//
//   npx wrangler dev            (with DEV_MODE=true in .dev.vars)
//   node tools/seed-community.mjs [http://localhost:8787]
//
// It only works against localhost: it signs in with the codes dev mode shows.
import fs from 'node:fs';

const BASE = process.argv[2] ?? 'http://localhost:8787';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) {
  console.error('This only runs against a local dev server.');
  process.exit(1);
}

const sample = (id) => JSON.parse(fs.readFileSync(`src/content/samples/${id}.json`, 'utf8'));

// name, school address domain, sample, field, who sees it, shuffle the design?
const STUDENTS = [
  ['Maya Torres', 'clemson.edu', 'maya-torres', 'architecture', 'everyone', false],
  ['Felix Osei', 'risd.edu', 'felix-osei', 'graphic-design', 'everyone', false],
  ['Priya Nair', 'gatech.edu', 'priya-nair', 'ux', 'everyone', false],
  ['Daniel Okafor', 'mit.edu', 'daniel-okafor', 'engineering', 'everyone', false],
  ['Ben Lee', 'clemson.edu', 'felix-osei', 'graphic-design', 'school', true],
  ['Ana Reyes', 'clemson.edu', 'priya-nair', 'ux', 'everyone', true],
  ['Noor Haddad', 'pratt.edu', 'maya-torres', 'architecture', 'everyone', true],
  ['Theo Brandt', 'scad.edu', 'daniel-okafor', 'industrial-design', 'everyone', true],
  ['Imani Clarke', 'risd.edu', 'felix-osei', 'illustration', 'everyone', true],
];

class Session {
  cookie = '';
  async call(method, path, body, form) {
    const headers = { ...(method === 'GET' ? {} : { 'X-Wallspace': '1', Origin: BASE }), ...(this.cookie ? { Cookie: this.cookie } : {}) };
    if (body !== undefined && !form) headers['Content-Type'] = 'application/json';
    const res = await fetch(BASE + path, { method, headers, body: form ?? (body === undefined ? undefined : JSON.stringify(body)) });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) throw new Error(`${method} ${path}: ${res.status} ${data.error ?? ''}`);
    return data;
  }
}

async function seed([name, domain, sampleId, field, visibility, shuffle]) {
  const [first, last] = name.split(' ');
  const email = `${first.toLowerCase()}.${last.toLowerCase()}@example.com`;
  const s = new Session();
  const started = await s.call('POST', '/api/auth/start', { email });
  if (!started.devCode) throw new Error('No dev code: is DEV_MODE=true and the server on localhost?');
  await s.call('POST', '/api/auth/verify', { email, code: started.devCode, name });
  const { site } = await s.call('POST', '/api/sites', { name });
  if (site.sharing.visibility !== 'private') return console.log(`${name}: already shared`);

  const { content, assets } = sample(sampleId);
  const ids = new Map();
  for (const a of assets) {
    const form = new FormData();
    form.set('meta', JSON.stringify({ kind: a.kind, filename: a.filename, width: a.width, height: a.height, colors: JSON.parse(a.colors ?? '[]') }));
    for (const w of JSON.parse(a.variants)) {
      form.set(`w${w}`, new File([fs.readFileSync(`public/samples/media/${a.id}/${w}.webp`)], `${w}.webp`, { type: 'image/webp' }));
    }
    const { asset } = await s.call('POST', `/api/sites/${site.id}/assets`, undefined, form);
    ids.set(a.id, asset.id);
  }
  let json = JSON.stringify(content);
  for (const [from, to] of ids) json = json.replaceAll(from, to);
  const mine = JSON.parse(json);
  mine.person.name = name;
  mine.person.publicEmail = email;
  await s.call('PUT', `/api/sites/${site.id}/content`, { content: mine });
  if (shuffle) {
    const { design } = await s.call('POST', `/api/sites/${site.id}/shuffle`, {});
    mine.design = design;
    await s.call('PUT', `/api/sites/${site.id}/content`, { content: mine });
  }

  const school = `${first.toLowerCase()}@${domain}`;
  const code = await s.call('POST', '/api/school/start', { email: school, firstName: first, lastName: last });
  if (!code.verified) await s.call('POST', '/api/school/verify', { code: code.devCode });
  await s.call('PUT', `/api/sites/${site.id}/sharing`, { visibility, discipline: field, showContact: false, agree: true });
  console.log(`${name}: shared with ${visibility} (${domain}, ${field})`);
}

for (const student of STUDENTS) await seed(student);
console.log(`\nSign in at ${BASE}/app as any of them, e.g. maya.torres@example.com, and open ${BASE}/community`);
