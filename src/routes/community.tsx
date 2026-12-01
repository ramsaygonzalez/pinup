// Wallspace Community: the Wall (portfolios students have shared), the
// Community view of one portfolio, the guidelines, and reporting.
//
// Everything here is at the app address, drawn on the server, and works
// without JavaScript. Who may see what is decided in src/community/access.ts;
// a portfolio someone may not see looks exactly like one that does not exist.
import { Hono } from 'hono';
import { raw } from 'hono/html';
import { entry, type Entry } from '../community/access.ts';
import { buildCard, parseCard, type SiteCard } from '../community/card.ts';
import { countsForSites } from '../community/comments.ts';
import * as cdb from '../community/db.ts';
import { DISCIPLINES, disciplineLabel, isDiscipline } from '../community/disciplines.ts';
import { checkDigestToken } from '../community/digest.ts';
import { critFor, visibleSite } from '../community/load.ts';
import { displayName } from '../community/schools.ts';
import { noStickers, STICKER_KINDS, STICKERS, stickerSvg, stickerWord, totalStickers, type StickerCounts, type StickerKind } from '../community/stickers.ts';
import { assetVersion } from '../env.ts';
import type { CritState } from '../shared/api.ts';
import { fontFaces, getFont } from '../content/design.ts';
import { SAMPLES } from '../content/samples.ts';
import { checkForm, formToken, type AppEnv, type Ctx } from '../lib/auth.ts';
import * as db from '../lib/db.ts';
import { alertAdmins } from '../lib/email.ts';
import { DAY, withinLimit } from '../lib/limits.ts';
import { mediaUrl } from '../render/media.ts';
import { Logo, Page, pageResponse, Pin } from './brand.tsx';
import { communityResponse, notice } from './sites.tsx';

export const community = new Hono<AppEnv>();

const PAGE_SIZE = 18;
const PRIVATE = { 'Cache-Control': 'private, no-store' };
const STYLES = ['/brand/community.css'];
const FORM = 'community-form';

const notFound = (c: Ctx) => notice(c.env, 'Not found', 'There is nothing at this address.', 404);

/* ---------------- Pieces ---------------- */

/** The school stamp: a tick and the school's name. */
export function Stamp({ name }: { name: string }) {
  return (
    <span class="stamp">
      <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false"><path d="M3 8.5l3.2 3.2L13 4.8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" /></svg>
      <span>{name}</span>
    </span>
  );
}

/** The bar at the top of Community pages for someone who is signed in. */
function Top({ c, current }: { c: Ctx; current?: 'wall' | 'guidelines' }) {
  const user = c.get('user');
  return (
    <header class="top c-top">
      <div class="wrap top-in">
        <Logo env={c.env} />
        <nav class="top-nav" aria-label="Community">
          <a href="/community" aria-current={current === 'wall' ? 'page' : undefined}>The Wall</a>
          <a href="/community/guidelines" aria-current={current === 'guidelines' ? 'page' : undefined}>Guidelines</a>
        </nav>
        <div class="top-cta">
          {user?.school_name && <Stamp name={user.school_name} />}
          <a class="btn btn-small" href="/app">Your sites</a>
        </div>
      </div>
    </header>
  );
}

/** A small, steady tilt for each sheet, worked out from its id so it never changes. */
function tiltOf(id: string): number {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) % 9973;
  const t = ((h % 37) - 18) / 10; // -1.8 … 1.8
  return Math.abs(t) < 0.4 ? (t < 0 ? -0.6 : 0.6) : t;
}

interface SheetProps {
  id: string;
  href: string;
  card: SiteCard;
  name: string;
  school: string;
  discipline: string | null;
  /** Where the cover image lives, by width. */
  src: (assetId: string, width: number) => string;
  eager?: boolean;
  note?: string;
  stickers?: StickerCounts;
  /** Notes everyone can see on this portfolio. */
  notes?: number;
}

/** Up to `max` stickers to draw for these counts, the kinds taking turns so each one that was given shows. */
function stickerPile(counts: StickerCounts, max: number): StickerKind[] {
  const left = { ...counts };
  const out: StickerKind[] = [];
  while (out.length < max) {
    const before = out.length;
    for (const k of STICKER_KINDS) if (left[k] > 0 && out.length < max) { left[k]--; out.push(k); }
    if (out.length === before) break;
  }
  return out;
}

/** One portfolio pinned to the Wall, on its owner's paper, in their colours and their display font. */
function Sheet({ id, href, card, name, school, discipline, src, eager, note, stickers, notes = 0 }: SheetProps) {
  const stuck = stickers ? totalStickers(stickers) : 0;
  const pile = stickers ? stickerPile(stickers, 6) : [];
  const k = card.colors;
  const f = card.font;
  const widths = card.cover.widths;
  const ratio = Math.min(1.6, Math.max(0.8, card.cover.width / card.cover.height));
  // Size the name to fit the sheet: wider faces and longer names get smaller type.
  const letters = Math.max(6, [...name].length) * (f.case === 'uppercase' ? 1.14 : 1);
  const fit = (0.86 / (letters * (getFont(f.id)?.width ?? 0.56))).toFixed(3);
  const style = [
    `--bg:${k.bg}`, `--ink:${k.text}`, `--mute:${k.muted}`, `--rule:${k.line}`, `--pin:${k.accent}`, `--mat:${k.surface}`,
    `--f:'${f.family}',${f.fallback}`, `--fw:${f.weight}`, `--fs:${f.style}`, `--fc:${f.case}`, `--ft:${f.tracking}`,
    `--fit:${fit}`, `--ratio:${ratio.toFixed(3)}`, `--tilt:${tiltOf(id)}deg`, `view-transition-name:sheet-${id.replace(/[^a-z0-9_-]/gi, '')}`,
  ].join(';');
  const pick = (w: number) => src(card.cover.id, widths.find((n) => n >= w) ?? widths[widths.length - 1]);
  const label = disciplineLabel(discipline);
  return (
    <li class="sheet" style={style}>
      <a href={href}>
        <Pin class="sheet-pin" color={k.accent} />
        <span class="sheet-cover">
          <img src={pick(640)} srcset={widths.map((w) => `${src(card.cover.id, w)} ${w}w`).join(', ')} sizes="(max-width: 640px) 92vw, 340px"
            width={card.cover.width} height={card.cover.height} alt="" loading={eager ? 'eager' : 'lazy'} decoding="async" />
        </span>
        <span class="sheet-text">
          <span class="sheet-name" role="heading" aria-level={2}>{name}</span>
          {card.headline && <span class="sheet-headline">{card.headline}</span>}
          <span class="sheet-meta">
            <span>{school}</span>
            {label && <span>{label}</span>}
            <span>{card.projects} {card.projects === 1 ? 'project' : 'projects'}</span>
            {notes > 0 && <span>{notes} {notes === 1 ? 'note' : 'notes'}</span>}
          </span>
          {note && <span class="sheet-note">{note}</span>}
        </span>
        {stuck > 0 && (
          <span class="sheet-stickers">
            {pile.map((k, i) => <span class="sheet-stk" style={`--n:${i}`}>{raw(stickerSvg(k, 34))}</span>)}
            <span class={stuck > pile.length ? 'sheet-stk-count' : 'sheet-stk-count is-bare'}>{stuck > pile.length ? `+${stuck - pile.length}` : ''}<span class="sr"> {stickerWord(stuck)}</span></span>
          </span>
        )}
      </a>
    </li>
  );
}

const fontsOf = (cards: (SiteCard | null)[]) => fontFaces(cards.flatMap((c) => (c ? [c.font.id] : [])));

/* ---------------- Guidelines ---------------- */

const RULES: [string, string][] = [
  ['Talk about the work, not the person.', 'Say what you see and what you would try. “The type on the cover is hard to read at this size” helps. “This is bad” does not.'],
  ['Share only your own work.', 'Credit teammates and anyone whose images or code you used. Do not post someone else’s project as yours.'],
  ['Keep personal details out of it.', 'No phone numbers, home addresses, social handles or anything that says where someone lives or will be. That goes for your details and everyone else’s.'],
  ['No harassment, hate, sexual content or spam.', 'Not in a portfolio, not in a comment, not as a joke.'],
  ['Stay on Wallspace.', 'There are no private messages here on purpose. Do not ask people to move to another app, and only use contact details a student has chosen to show.'],
  ['Report what worries you.', 'Every portfolio and every note has a Report link. A person on our team reads each report, usually within a day.'],
];

function Guidelines() {
  return (
    <ol class="rules">
      {RULES.map(([title, text], i) => (
        <li>
          <span class="rule-n" aria-hidden="true">{i + 1}</span>
          <div><h3>{title}</h3><p>{text}</p></div>
        </li>
      ))}
    </ol>
  );
}

function YourControls({ env }: { env: AppEnv['Bindings'] }) {
  return (
    <div class="controls-note">
      <h2 class="h-small">What you control</h2>
      <ul class="ticks">
        <li>Who sees your portfolio: nobody, verified students at your school, or every verified student. Change it any time; it takes effect at once.</li>
        <li>What they see: your work and your name as you wrote it. Your email and links stay hidden unless you switch them on. The contact form and résumé download are never shown here.</li>
        <li>What they call you: other students see your first name, last initial and school. Never your email address.</li>
        <li>What is said on it: every comment is checked by Wallspace AI before anyone sees it, and anything doubtful waits for a person on our team. On your own portfolio you can hide or delete any comment, ask to approve each one first, or turn comments off.</li>
        <li>Who can take part: you can see who left each sticker and note, and block anyone. A blocked person can no longer see your portfolio, and is not told.</li>
        <li>Leaving: set your portfolio to “Not shared”, remove your school, or delete your account from Your sites.</li>
      </ul>
      <p class="small">We can hide comments, take a portfolio out of Community, or ban an account that breaks these guidelines. Under 18? Talk to a parent or guardian before you share. Questions: <a href={`mailto:${env.SUPPORT_EMAIL}`}>{env.SUPPORT_EMAIL}</a>.</p>
    </div>
  );
}

community.get('/guidelines', (c) => {
  const signedIn = !!c.get('user');
  return pageResponse(
    <Page env={c.env} bare={signedIn} current="/community" styles={STYLES} meta={{ title: 'Community guidelines', description: `How ${c.env.BRAND_NAME} Community works: what to share, how to give feedback, and what we do about abuse.`, path: '/community/guidelines' }}>
      {signedIn && <Top c={c} current="guidelines" />}
      <section class="wrap page-head">
        <p class="label">{c.env.BRAND_NAME} Community</p>
        <h1>Guidelines</h1>
        <p class="lede">Community works like a studio crit: you pin your work up, classmates say what works and what they would try. These six rules keep it useful and safe.</p>
      </section>
      <section class="wrap section rules-wrap">
        <Guidelines />
        <YourControls env={c.env} />
      </section>
    </Page>,
    200,
    PRIVATE,
  );
});

/* ---------------- Getting in ---------------- */

/** A wall of the four sample students, so people who cannot come in yet can see what it is. */
function SampleWall() {
  const school = ['Riverside State University', 'Lakeshore College of Art & Design', 'Northfield University', 'Midland Institute of Technology'];
  const field = ['architecture', 'graphic-design', 'ux', 'engineering'];
  const cards = SAMPLES.map((s) => buildCard(s.content, s.assets));
  return (
    <>
      <style>{raw(fontsOf(cards))}</style>
      <ul class="wall wall-sample" aria-label="Sample portfolios">
        {SAMPLES.map((s, i) => {
          const card = cards[i];
          if (!card) return null;
          const [first, ...rest] = s.content.person.name.split(' ');
          return <Sheet id={`sample-${s.id}`} href={`/samples/${s.id}/`} card={card} name={displayName(first, rest.join(' '))} school={school[i] ?? ''} discipline={field[i] ?? null} src={s.mediaUrl} eager={i < 2} />;
        })}
      </ul>
      <p class="small center">These four are made-up students from our sample sites.</p>
    </>
  );
}

function Door({ c, state }: { c: Ctx; state: Exclude<Entry, 'ok'> }) {
  const brand = c.env.BRAND_NAME;
  const steps: [string, string][] = [
    ['Confirm your school', 'Type a code we send to your school email. You get a school badge, and only verified students can come in.'],
    ['Pin up your portfolio', 'Choose who sees it: just your school, or every verified student. Free, whether or not your site is published.'],
    ['Trade feedback', 'Look at what other students are making. Stick a sticker on what you rate, the way a class dot-votes at a crit, and leave a note on what you would try.'],
  ];
  return (
    <>
      <section class="wrap page-head door-head">
        <p class="label">{brand} Community</p>
        <h1>Pin your work up. See what your school is making.</h1>
        <p class="lede">A crit wall for students. Share your portfolio with your school or with every verified student, and get feedback that helps you make it better.</p>
        <div class="cta-row">
          {state === 'signin' && <><a class="btn btn-big" href="/start">Start your site, free</a><a class="link-arrow" href="/app">I already have an account <span aria-hidden="true">→</span></a></>}
          {state === 'verify' && <a class="btn btn-big" href="/app#community">Confirm your school email</a>}
          {state === 'banned' && <p class="flash err" role="alert">This account can’t use {brand} Community. If you think that is a mistake, email <a href={`mailto:${c.env.SUPPORT_EMAIL}`}>{c.env.SUPPORT_EMAIL}</a>.</p>}
        </div>
        {state === 'verify' && <p class="small">It takes a minute: you’ll find “{brand} Community” on your Your sites page.</p>}
      </section>
      <section class="wrap section"><SampleWall /></section>
      <section class="band">
        <div class="wrap">
          <p class="label">How it works</p>
          <ol class="steps">
            {steps.map(([title, text], i) => (
              <li class="card" style={`--tilt:${[-1, 0.8, -0.6][i]}deg`}>
                <Pin />
                <span class="step-n" aria-hidden="true">{i + 1}</span>
                <h3>{title}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ol>
          <p class="small" style="margin-top:28px">Only signed-in, verified students can see shared work. Read the <a href="/community/guidelines">Community guidelines</a>.</p>
        </div>
      </section>
    </>
  );
}

/** Verified, but has not agreed to the guidelines yet. */
function Join({ c, token }: { c: Ctx; token: string }) {
  return (
    <>
      <section class="wrap page-head">
        <p class="label">{c.env.BRAND_NAME} Community</p>
        <h1>One thing before you come in.</h1>
        <p class="lede">Community works like a studio crit. Read how we keep it useful and safe, then come and look around.</p>
      </section>
      <section class="wrap section rules-wrap">
        <Guidelines />
        <div>
          <YourControls env={c.env} />
          <form method="post" action="/community/join" class="join-form">
            <input type="hidden" name="_csrf" value={token} />
            <button class="btn btn-big" type="submit">I agree. Take me to the Wall</button>
          </form>
        </div>
      </section>
    </>
  );
}

community.post('/join', async (c) => {
  const user = c.get('user');
  const form = await c.req.parseBody();
  if (!user || !(await checkForm(c, form, FORM))) return c.redirect('/community', 303);
  // Agreeing only counts once they are allowed in; the door page handles everyone else.
  const state = entry(cdb.viewerOf(c.env, user));
  if (state === 'join') await cdb.acceptGuidelines(c.env.DB, user.id);
  return c.redirect('/community', 303);
});

/* ---------------- The Wall ---------------- */

interface WallState { scope: 'everyone' | 'school'; discipline: string | null; sort: 'new' | 'top' }

const wallHref = (s: WallState, change: Partial<WallState & { after: string | null }> = {}) => {
  const next = { ...s, ...change };
  const q = new URLSearchParams();
  if (next.scope === 'school') q.set('scope', 'school');
  if (next.discipline) q.set('field', next.discipline);
  if (next.sort === 'top') q.set('sort', 'top');
  if (change.after) q.set('after', change.after);
  const text = q.toString();
  return text ? `/community?${text}` : '/community';
};

community.get('/', async (c) => {
  const user = c.get('user');
  const viewer = cdb.viewerOf(c.env, user);
  const state = entry(viewer);
  const meta = { title: 'Community', description: `${c.env.BRAND_NAME} Community: students share their portfolios with their school and trade feedback.`, path: '/community' };

  if (state !== 'ok' || !viewer || !user) {
    if (state === 'join') {
      const token = await formToken(c, FORM);
      return pageResponse(<Page env={c.env} bare styles={STYLES} meta={{ ...meta, noindex: true }}><Top c={c} /><Join c={c} token={token} /></Page>, 200, PRIVATE);
    }
    // Signed-out visitors get the ordinary site header; everyone else is signed in.
    const signedOut = state === 'signin';
    return pageResponse(
      <Page env={c.env} bare={!signedOut} current="/community" styles={STYLES} meta={meta}>
        {!signedOut && <Top c={c} />}
        <Door c={c} state={state === 'ok' ? 'signin' : state} />
      </Page>,
      200,
      PRIVATE,
    );
  }

  const url = new URL(c.req.url);
  const field = url.searchParams.get('field');
  const wall: WallState = {
    scope: url.searchParams.get('scope') === 'school' && viewer.school_id ? 'school' : 'everyone',
    discipline: isDiscipline(field) ? field : null,
    sort: url.searchParams.get('sort') === 'top' ? 'top' : 'new',
  };
  const after = url.searchParams.get('after');
  const [{ rows, next }, mine] = await Promise.all([
    cdb.wallPage(c.env.DB, viewer, { ...wall, after, limit: PAGE_SIZE }),
    db.userSites(c.env.DB, user.id),
  ]);
  const cards = rows.map((r) => parseCard(r.card));
  const [stuck, noted] = await Promise.all([
    cdb.stickersForSites(c.env.DB, rows.filter((r) => r.sticker_count > 0).map((r) => r.id)),
    countsForSites(c.env.DB, rows.map((r) => r.id)),
  ]);
  const own = mine[0];
  const ownShared = !!own && own.visibility !== 'private' && !!own.card;
  const filtered = wall.scope === 'school' || !!wall.discipline;

  const chip = (label: string, href: string, on: boolean) => <a class="chip-link" href={href} aria-current={on ? 'true' : undefined}>{label}</a>;
  return pageResponse(
    <Page env={c.env} bare styles={STYLES} inlineCss={fontsOf(cards)} bodyClass="community" meta={{ ...meta, noindex: true }}>
      <Top c={c} current="wall" />
      <section class="wrap wall-head">
        <p class="label">{c.env.BRAND_NAME} Community</p>
        <h1>The Wall</h1>
        <p class="lede">Portfolios pinned up by verified students{user.school_name ? `, at ${user.school_name} and everywhere else` : ''}. Open one, look around, leave a sticker on what you rate and a note on what you would try.</p>
        <div class="wall-filters">
          <div class="chips-top">
            {viewer.school_id && (
              <nav class="chips-row" aria-label="Whose portfolios">
                {chip('Everyone', wallHref(wall, { scope: 'everyone' }), wall.scope === 'everyone')}
                {chip('My school', wallHref(wall, { scope: 'school' }), wall.scope === 'school')}
              </nav>
            )}
            <nav class="chips-row" aria-label="Order">
              {chip('Newest', wallHref(wall, { sort: 'new' }), wall.sort === 'new')}
              {chip('Most stickers', wallHref(wall, { sort: 'top' }), wall.sort === 'top')}
            </nav>
          </div>
          <nav class="chips-row chips-scroll" aria-label="Field">
            {chip('All fields', wallHref(wall, { discipline: null }), !wall.discipline)}
            {DISCIPLINES.filter((d) => d.id !== 'other').map((d) => chip(d.label, wallHref(wall, { discipline: d.id }), wall.discipline === d.id))}
          </nav>
        </div>
      </section>
      <section class="wrap wall-wrap">
        <ul class="wall">
          {!after && own && !ownShared && (
            <li class="sheet sheet-empty" style="--tilt:-1.1deg">
              <a href={`/app/sites/${own.id}?tab=publish`}>
                <Pin class="sheet-pin" />
                <span class="sheet-text">
                  <span class="sheet-name" role="heading" aria-level={2}>Your spot</span>
                  <span class="sheet-headline">{own.card ? 'Your portfolio is not on the Wall yet. Pin it up for your school, or for everyone.' : 'Draft your site first, then pin it up here for your school to see.'}</span>
                  <span class="link-arrow">{own.card ? 'Share my portfolio' : 'Open my site'} <span aria-hidden="true">→</span></span>
                </span>
              </a>
            </li>
          )}
          {rows.map((r, i) => {
            const card = cards[i];
            if (!card) return null;
            return <Sheet id={r.id} href={`/community/p/${r.id}`} card={card} name={displayName(r.first_name, r.last_name)} school={r.school_name} discipline={r.discipline} src={mediaUrl}
              eager={i < 4} note={r.id === own?.id ? 'This is yours' : r.visibility === 'school' ? 'Shared with your school' : undefined} stickers={stuck.get(r.id)} notes={noted.get(r.id)} />;
          })}
        </ul>
        {!rows.length && (
          <div class="wall-none">
            <h2 class="h-small">{filtered ? 'Nothing pinned up here yet.' : 'The Wall is empty. Be the first.'}</h2>
            <p>{filtered ? 'Try another field, or look at everyone’s work.' : 'Share your portfolio and it will be the first thing your classmates see.'}</p>
            {filtered && <p><a class="link-arrow" href="/community">Show everything <span aria-hidden="true">→</span></a></p>}
          </div>
        )}
        {next && <p class="wall-more"><a class="btn" href={wallHref(wall, { after: next })}>More portfolios</a></p>}
        {after && <p class="wall-more"><a class="link-arrow" href={wallHref(wall)}><span aria-hidden="true">←</span> Back to the newest</a></p>}
      </section>
    </Page>,
    200,
    PRIVATE,
  );
});

/* ---------------- One portfolio ---------------- */

community.get('/p/:siteId', async (c) => {
  const found = await visibleSite(c, c.req.param('siteId'));
  if (!found) return notFound(c);
  const { site, owner, viewer } = found;
  const isOwner = viewer.id === owner.id;
  const name = displayName(owner.first_name, owner.last_name);
  const field = disciplineLabel(site.discipline);
  const token = isOwner ? '' : await formToken(c, FORM);
  const reported = c.req.query('reported');
  const vt = `view-transition-name:sheet-${site.id}`;
  const crit: CritState = await critFor(c, found);
  const whole = STICKER_KINDS.reduce((sum, k) => {
    for (const counts of Object.values(crit.stickers.byTarget)) sum[k] += counts[k] ?? 0;
    return sum;
  }, noStickers());
  // For the panel's script. "<" is escaped so nothing a student typed can end the script element.
  const data = JSON.stringify({
    siteId: site.id, base: `/community/site/${site.id}`, ownerName: name, crit,
    projects: db.parseContent(site.content).projects.filter((p) => !p.hidden).map((p) => ({ id: p.id, title: p.title })),
  }).replace(/</g, '\\u003c');
  return pageResponse(
    <Page env={c.env} bare styles={STYLES} bodyClass="cview" meta={{ title: `${name} · Community`, description: 'A portfolio shared in Community.', path: `/community/p/${site.id}`, noindex: true }}>
      <header class="cv-bar">
        <a class="cv-back" href="/community"><span aria-hidden="true">←</span> The Wall</a>
        <div class="cv-who">
          <h1 class="cv-name">{name}</h1>
          {owner.school_name && <Stamp name={owner.school_name} />}
          {field && <span class="cv-field">{field}</span>}
        </div>
        <div class="cv-actions">
          {isOwner ? (
            <a class="btn btn-small btn-ghost" href={`/app/sites/${site.id}?tab=publish`}>Sharing settings</a>
          ) : (
            <details class="cv-report">
              <summary>Report</summary>
              <form method="post" action={`/community/p/${site.id}/report`}>
                <input type="hidden" name="_csrf" value={token} />
                <fieldset>
                  <legend>What is wrong with this portfolio?</legend>
                  {cdb.REPORT_REASONS.map((r, i) => <label><input type="radio" name="reason" value={r.id} required checked={i === 0} /> {r.label}</label>)}
                </fieldset>
                <label>Anything we should know? <span class="optional">(optional)</span>
                  <textarea name="note" rows={3} maxlength={500}></textarea>
                </label>
                <button class="btn btn-small" type="submit">Send report</button>
                <p class="small">Only our team sees this. {name} is not told who reported.</p>
              </form>
            </details>
          )}
        </div>
      </header>
      {isOwner && (
        <p class="cv-note" role="status">
          {site.visibility === 'private' ? 'Only you can see this. It is what other students would see if you shared it.' : `This is what ${site.visibility === 'school' ? 'verified students at your school' : 'every verified student'} can see: your latest saved draft, without your contact form or résumé.`}
        </p>
      )}
      {reported && <p class="cv-note" role="status">{reported === 'again' ? 'You have already reported this portfolio. We have it.' : 'Thank you. Your report is with our team.'}</p>}
      <div class="cv-stage">
        <iframe class="cv-frame" id="portfolio" style={vt} src={`/community/site/${site.id}/`} title={`${name}’s portfolio`}></iframe>
        <aside class="crit" id="crit" aria-label="Stickers and notes">
          {/* Shown until the panel's script takes over (and if it never loads). */}
          <div class="crit-static">
            <p class="label">Stickers</p>
            <ul class="tray">
              {STICKER_KINDS.map((k) => (
                <li class="tray-item">{raw(stickerSvg(k, 44))}<span class="tray-label">{STICKERS[k].label}</span><span class="tray-count">{whole[k]}</span></li>
              ))}
            </ul>
            <noscript><p class="small">Turn on JavaScript to add a sticker or read the notes.</p></noscript>
          </div>
        </aside>
      </div>
      <script type="application/json" id="crit-data">{raw(data)}</script>
      <script type="module" src={`/app/community.js?v=${assetVersion(c.env)}`}></script>
    </Page>,
    200,
    PRIVATE,
  );
});

community.post('/p/:siteId/report', async (c) => {
  const siteId = c.req.param('siteId');
  const form = await c.req.parseBody();
  const found = await visibleSite(c, siteId);
  if (!found || !(await checkForm(c, form, FORM))) return notFound(c);
  const { site, owner, viewer } = found;
  if (viewer.id === owner.id) return c.redirect(`/community/p/${site.id}`, 303);
  if (!(await withinLimit(c.env.DB, `report:${viewer.id}`, 10, DAY))) return c.redirect(`/community/p/${site.id}?reported=1`, 303);
  const reason = cdb.isReportReason(form.reason) ? form.reason : 'other';
  const note = String(form.note ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, 500) || null;
  const added = await cdb.addReport(c.env.DB, {
    reporter_id: viewer.id, target_type: 'site', target_id: site.id, site_id: site.id, reason, note,
    snapshot: { ownerId: owner.id, ownerEmail: owner.email, ownerName: displayName(owner.first_name, owner.last_name), school: owner.school_name, visibility: site.visibility },
  });
  if (added && (await withinLimit(c.env.DB, 'report-alert', 20, DAY))) {
    await alertAdmins(c.env, 'A portfolio was reported', `Reason: ${cdb.REPORT_REASONS.find((r) => r.id === reason)?.label}\n${note ? `Note: ${note}\n` : ''}\nOpen /admin/community to look at it.`);
  }
  return c.redirect(`/community/p/${site.id}?reported=${added ? '1' : 'again'}`, 303);
});

/* ---------------- The site itself, shown in the frame ---------------- */

community.get('/site/:siteId', (c) => c.redirect(`/community/site/${c.req.param('siteId')}/`, 302));

community.get('/site/:siteId/*', async (c) => {
  const found = await visibleSite(c, c.req.param('siteId'));
  if (!found) return notFound(c);
  const url = new URL(c.req.url);
  return communityResponse(c.env, found.site, url.pathname.slice(`/community/site/${found.site.id}`.length), url.origin);
});

/* ---------- Switching the digest email off, from the link in it ---------- */

// The link opens a page with one button, because mail scanners follow links
// on their own and must not be able to unsubscribe anyone. Mail apps' own
// "unsubscribe" buttons post straight to the same address.
community.get('/emails', async (c) => {
  const u = c.req.query('u') ?? '';
  const t = c.req.query('t') ?? '';
  const ok = await checkDigestToken(c.env, u, t);
  const done = c.req.query('done') === '1';
  return pageResponse(
    <Page env={c.env} current="/community" styles={STYLES} meta={{ title: 'Community emails', description: 'Switch off Community emails.', path: '/community/emails', noindex: true }}>
      <section class="wrap page-head">
        <p class="label">{c.env.BRAND_NAME} Community</p>
        {done ? (
          <>
            <h1>Done. No more of these emails.</h1>
            <p class="lede">You can switch them back on any time from Your sites.</p>
            <div class="cta-row"><a class="btn" href="/app">Your sites</a></div>
          </>
        ) : ok ? (
          <>
            <h1>Stop the emails about new stickers and notes?</h1>
            <p class="lede">You will still see everything on your portfolio in Community. Emails about signing in and your site are not affected.</p>
            <form method="post" action={`/community/emails?u=${encodeURIComponent(u)}&t=${encodeURIComponent(t)}`} class="join-form">
              <button class="btn btn-big" type="submit">Stop these emails</button>
            </form>
          </>
        ) : (
          <>
            <h1>That link no longer works.</h1>
            <p class="lede">Sign in and switch the emails off from Your sites, under {c.env.BRAND_NAME} Community.</p>
            <div class="cta-row"><a class="btn" href="/app">Your sites</a></div>
          </>
        )}
      </section>
    </Page>,
    200,
    PRIVATE,
  );
});

community.post('/emails', async (c) => {
  const u = c.req.query('u') ?? '';
  if (await checkDigestToken(c.env, u, c.req.query('t') ?? '')) {
    await c.env.DB.prepare("UPDATE users SET digest = 'off' WHERE id = ?").bind(u).run();
  }
  return c.redirect('/community/emails?done=1', 303);
});

community.all('*', (c) => notFound(c));

