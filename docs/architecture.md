# Wallspace architecture

Wallspace turns a college student's résumé and portfolio images into a finished
portfolio website. A student goes through a wizard, Claude drafts the site
(writing, project grouping and a **personal design made for that student**),
the student reviews and tweaks it, pays, and it is live at
`<name>.<SITES_DOMAIN>` or their own domain.

**Every site must feel made for its student.** There are no fixed themes.
Claude writes a design direction (`src/content/design.ts`): fonts from a
curated library, colours drawn from the student's own work, layout choices
(hero, how work is listed, project page, navigation), density, corners,
image framing, a motif, and a short note to the student explaining the
choices. The renderer draws any combination; code guarantees readable
contrast and that long names fit.

## One Worker, routed by address

`src/worker.ts` receives every request and sends it on by address. Everything at the
app address is one Hono app in `src/app.ts`.

| Address | What |
| --- | --- |
| `APP_HOST` (e.g. `wallspace.example`) | the app: marketing pages, `/start` + `/app/*` (wizard), `/api/*`, `/admin/*`, `/community/*` (the Wall and shared portfolios), `/preview/<siteId>/*` (owner's draft), `/samples/<id>/*` (sample sites), `/s/<slug>/*` (a live site through the app address) |
| `<slug>.SITES_DOMAIN` | a student's live site (`src/routes/sites.tsx`) |
| any other host | maybe a student's custom domain |

Local development: `http://localhost:8787` is the app; live student sites are
at `http://localhost:8787/s/<slug>/` (wrangler.jsonc's `dev.host` keeps every
local request on localhost, because the production routes would otherwise
rewrite it to wallspace.site).

## Code map

| Path | What |
| --- | --- |
| `src/content/schema.ts` | `SiteContent`: everything about a site (person, about, groups, projects, design, contact). zod schema. |
| `src/content/design.ts` | `Design` spec, font library, colour helpers, `normalizeDesign`, `designTokens`, `fontFaceCss`, `generateDesign` (no-AI fallback / shuffle). |
| `src/content/samples.ts` | Made-up sample students for the marketing pages. |
| `src/render/*` | The site renderer: `site.tsx` (markup for every layout), `document.tsx` (head, scripts), `pages.tsx` (address → page), `view.ts`, `media.ts`, `shared.tsx`. Styles: `public/site/base.css`, `public/site/site.css`. |
| `src/routes/api.ts` | JSON API for the wizard. Contract: `src/shared/api.ts`. |
| `src/routes/sites.tsx` | Live sites, previews, samples, contact form on student sites. |
| `src/routes/marketing.tsx` | Wallspace's public pages. |
| `src/routes/admin.tsx`, `admin-*.tsx` | Admin pages (people in `ADMIN_EMAILS`). `admin-kit.tsx` has the shared frame and the form-token check. |
| `src/community/*` | Wallspace Community. `access.ts` is the only place that decides who may see what; `schools.ts` and `verify.ts` are school-email verification; `card.ts` is what the Wall shows for a site; `db.ts` holds its queries. `docs/community.md` is the brief. |
| `src/routes/community.tsx` | The Wall, the Community view of a portfolio, guidelines, reporting. Styles: `public/brand/community.css`. |
| `src/routes/wizard.tsx` | HTML shell that loads the wizard bundle. |
| `src/client/wizard/*` | The wizard: a Preact app, bundled by `tools/build-client.mjs` to `public/app/`. |
| `src/ai/*`, `src/workflows/*` | Claude drafting, run as a Cloudflare Workflow. |
| `src/lib/*` | Database (`db.ts`), sign-in (`auth.ts`), hourly and daily limits (`limits.ts`), email, Stripe, domains, hosts. |
| `src/config.ts` | Plans, prices, limits. |
| `migrations/*.sql` | D1 schema. |

Server JSX is `hono/jsx` (escapes text by default). Client JSX is Preact.
Imports use explicit `.ts`/`.tsx` extensions.

## Wallspace's own brand (marketing, wizard, admin, emails)

Not used on student sites, which each have their own design.

- Name: **Wallspace**, as in pinning your work up on the studio wall for a crit.
- Colours: paper `#f4f1ea`, ink `#141414`, pushpin red `#ff4a1c`, with cobalt `#2f5bff` used sparingly; white cards.
- Type: **Bricolage Grotesque** (headlines, 600–800), **Inter Tight** (text), **JetBrains Mono** (small labels). Load `/fonts/brand.css`.
- Motif: work pinned to a wall: cards with a small round pushpin, a slight tilt here and there, generous paper space. Playful but clean, never cluttered.
- Voice: plain, warm, direct, written for a 20-year-old and their parent. Short sentences. No jargon, no hype words ("revolutionary", "seamless", "unlock").

## Running it

```bash
npm install
cp .dev.vars.example .dev.vars
npm run build          # fonts + wizard bundle
npx wrangler d1 migrations apply wallspace --local
npx wrangler dev       # http://localhost:8787
npm test               # vitest
npm run typecheck
```

Several people can run dev servers at once with separate ports and local
state, e.g. `npx wrangler dev --port 8790 --persist-to .wrangler/state-mine`
(apply migrations with the same `--persist-to` first).

Without `ANTHROPIC_API_KEY`, drafting uses an offline stand-in so the whole
flow works locally. Without Stripe keys and with `DEV_MODE=true`, publishing
skips payment. With `DEV_MODE=true` the sign-in code is returned by the API
(`devCode`) so no email is needed.

## Wallspace Community

Verified students share portfolios with their school or with every verified student.

- **Getting in:** a confirmed school email (any `.edu`, or a domain an admin added)
  within the last year, and the guidelines accepted. `entry()` and `canView()` in
  `src/community/access.ts` decide everything; a portfolio someone may not see returns
  the same 404 as one that does not exist.
- **What is shown:** the site's latest saved draft (`sites.content`), through the normal
  renderer at `/community/site/<id>/…` inside a frame on `/community/p/<id>`. The contact
  form and résumé are always removed; email and links only show if `sites.show_contact`.
  That route sends a strict Content-Security-Policy because student pages are drawn at
  the app address, where the session cookie lives.
- **The Wall** reads `sites.card` (cover, colours, display font), which `db.saveContent`
  rebuilds on every save. Other students see first name, last initial and school.
- **Stickers** (`reactions`): four kinds, one of each per person per portfolio or
  project (`src/community/stickers.ts` has the drawings). `sites.sticker_count` is always
  written as a recount in the same batch as the change. The panel beside a portfolio is a
  second small Preact bundle (`src/client/community/`, `/app/community.js`) talking to
  `/api/community/*` (`src/routes/community-api.ts`); the page works without it.
- **Comments** (`comments`, `src/community/comments.ts`): a plain comment or a feedback
  note with a topic, one level of replies. A comment is stored as `pending`, then screened
  (`src/ai/screen.ts`: plain rules for contact details, then one short structured call to
  `claude-haiku-5-5`), and becomes `visible`, `approval` (the owner approves first) or
  `review`. **Anything not positively cleared is held**: no key, a timeout, a refusal and an
  unreadable answer all hold. `review` comments go to Admin → Community; the portfolio's
  owner is told a comment is being checked but never shown its text. `threadFor()` decides
  what each viewer sees. Daily caps are counted after the pending row is stored, so they
  cannot be raced.
- **Blocking** (`blocks`): an owner can block anyone who left something on their work.
  It removes that person's stickers there, hides their comments, and makes the owner's portfolios invisible to them.
- **Daily run** (`src/community/digest.ts`, cron in `wrangler.jsonc`, `scheduled` in
  `src/worker.ts`): one email per owner with counts of new notes and stickers since their
  last one (never anyone's words), and a clear-out of expired sessions, codes and limit
  counters. The link in the email opens a page with a button, so mail scanners cannot
  switch anyone's emails off; mail apps' own unsubscribe buttons post to the same address.
- **Local data:** `node tools/seed-community.mjs` fills a local dev server with students
  who have shared portfolios.
- Uploaded images are served from unguessable addresses without a sign-in check, so
  sharing rules decide who is shown a portfolio, not who can open an image address.

## Tests

`npm test` runs vitest in Node. `tests/d1.ts` stands in for D1 using Node's own
SQLite and applies the real `migrations/*.sql`, so API and database code is tested
against the same SQL as production. `tests/helpers.ts` has `makeEnv()` (database,
captured email, fake file storage), a `Client` that keeps its cookie and sends the
headers the wizard sends, and `signIn()`, which goes through the real code flow.

## Limits

Per-minute limits use Cloudflare rate-limit bindings (`wrangler.jsonc`), which are
optional. Anything longer (codes per hour, later comments per day) is counted in the
`rate_counts` table by `withinLimit()` in `src/lib/limits.ts`, and that count is the
one that must hold. A sign-in code allows five guesses; a guess is used up before the
code is compared.

## Rules

- Julissa Gonzalez's personal portfolio (julissajustdesigns.com and its repository)
  is **not** a template, example or reference for Wallspace. Do not copy its design,
  fonts (Poppins, DM Sans, DM Mono), layouts or content.
- Student text is untrusted: render it through JSX (escaped), allow only http(s)
  and mailto links (`safeHref`), never inject raw HTML from content.
- `DEV_MODE` shortcuts (codes on screen, publishing without payment) only work when
  `APP_HOST` is localhost (`isDev` in `src/env.ts`).
- Pages at the app address send `Content-Security-Policy: frame-ancestors 'self'`.
  Stylesheet and script links carry `?v=<deploy>` (`assetVersion`) and are cached for good.
- Accessibility: real headings, alt text, visible focus, 4.5:1 text contrast,
  works with a keyboard, works at 360px wide.
