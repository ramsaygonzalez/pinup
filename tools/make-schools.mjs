// Builds src/community/us-schools.json: the names of US colleges by email
// domain ("clemson.edu" -> "Clemson University"). Wallspace accepts any .edu
// address for the school badge; this list only supplies the name to show.
//
// Source: Hipo's university-domains-list (MIT licence),
//   https://github.com/Hipo/university-domains-list
// Download world_universities_and_domains.json and run:
//   node tools/make-schools.mjs path/to/world_universities_and_domains.json
import fs from 'node:fs';

// Art, design and specialist schools the source list lacks.
const EXTRA = {
  'risd.edu': 'Rhode Island School of Design',
  'artcenter.edu': 'ArtCenter College of Design',
  'sva.edu': 'School of Visual Arts',
  'newschool.edu': 'The New School',
  'mica.edu': 'Maryland Institute College of Art',
  'ccad.edu': 'Columbus College of Art & Design',
  'cca.edu': 'California College of the Arts',
  'saic.edu': 'School of the Art Institute of Chicago',
  'artic.edu': 'School of the Art Institute of Chicago',
  'otis.edu': 'Otis College of Art and Design',
  'massart.edu': 'Massachusetts College of Art and Design',
  'mcad.edu': 'Minneapolis College of Art and Design',
  'kcai.edu': 'Kansas City Art Institute',
  'cia.edu': 'Cleveland Institute of Art',
  'pnca.edu': 'Pacific Northwest College of Art',
  'ringling.edu': 'Ringling College of Art and Design',
  'fitnyc.edu': 'Fashion Institute of Technology',
  'cooper.edu': 'The Cooper Union',
  'academyart.edu': 'Academy of Art University',
  'sciarc.edu': 'Southern California Institute of Architecture',
  'lcad.edu': 'Laguna College of Art and Design',
  'collegeforcreativestudies.edu': 'College for Creative Studies',
  'moore.edu': 'Moore College of Art & Design',
  'cornish.edu': 'Cornish College of the Arts',
  'digipen.edu': 'DigiPen Institute of Technology',
  'fullsail.edu': 'Full Sail University',
  'pafa.edu': 'Pennsylvania Academy of the Fine Arts',
  'juilliard.edu': 'The Juilliard School',
  'berklee.edu': 'Berklee College of Music',
  'olin.edu': 'Olin College of Engineering',
};

const source = process.argv[2];
if (!source) {
  console.error('Usage: node tools/make-schools.mjs path/to/world_universities_and_domains.json');
  process.exit(1);
}

const clean = (name) => String(name).replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120);
const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+edu$/;

const out = {};
for (const entry of JSON.parse(fs.readFileSync(source, 'utf8'))) {
  if (entry.country !== 'United States') continue;
  const name = clean(entry.name);
  if (!name) continue;
  for (const raw of entry.domains ?? []) {
    const domain = String(raw).trim().toLowerCase();
    if (DOMAIN.test(domain) && !out[domain]) out[domain] = name;
  }
}
let added = 0;
for (const [domain, name] of Object.entries(EXTRA)) {
  if (!out[domain]) { out[domain] = name; added++; }
}

const sorted = Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
fs.writeFileSync('src/community/us-schools.json', `${JSON.stringify(sorted, null, 0).replace(/","/g, '",\n"')}\n`);
console.log(`Wrote ${Object.keys(sorted).length} schools (${added} from the extra list) to src/community/us-schools.json`);
