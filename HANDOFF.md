# Wallspace: handoff (phase 2, Community built; 2026-12-01)

Wallspace turns a college student's résumé and portfolio images into a finished
portfolio website, and lets students share those portfolios with each other for
feedback. **It is live at https://wallspace.site.** Read `docs/architecture.md` for how
the code fits together, `LAUNCH.md` for the owner's checklist, and `docs/community.md`
for the Community brief and what was built from it.

## The product (decisions made with the owner)

- **Name: Wallspace.** Domain `wallspace.site`: the app at the apex, student sites at
  `<name>.wallspace.site`. The repository is still called `pinup`; that is harmless.
- **The AI is called "Wallspace AI"** everywhere students and visitors look. The privacy
  page names Anthropic as the provider. Admin pages keep the real model names for cost.
- **Self-serve wizard**, **no fixed themes**, **for any major with work to show**: as in
  phase 1 (`src/content/design.ts`, 24-font library, colours from the student's work).
- **Julissa Gonzalez's own portfolio is not a template, example or reference.** Its
  design, fonts (Poppins, DM Sans, DM Mono), layouts and content must stay unique to her.
- **Pricing** (`src/config.ts`): free to build and preview with 2 AI drafts; Starter
  $49/yr; Pro $99/yr with their own domain; Signature $99/yr + $150 design review.
- **Business: Colabra Labs LLC** (`COMPANY_NAME` in `wrangler.jsonc`).
- **Wallspace Community** (phase 2, decided 2026-12-01):
  - Free for every student; a public address still needs a paid plan.
  - **Verified students only**: nobody browses, shares, stickers or comments without a
    school email confirmed in the last 12 months. Any `.edu` verifies at once; other
    domains after an admin adds them. Admins can look at everything.
  - Other students see **first name + last initial · school**, never an email.
  - Sharing is per site: not shared · my school · everyone. Classmates see the **latest
    saved draft** with the student's own design. The **contact form and résumé are never
    shown**; email and links only if the student switches them on.
  - Reactions are four **crit stickers** (our own drawings), not emoji.
  - **Comments never show unscreened.** Anything Wallspace AI does not clear is held for
    an admin; the portfolio's owner is told a comment is being checked but is never shown
    its text. Owners moderate their own portfolio. No private messages.
- Stack: one Cloudflare Worker (Hono), D1, R2, Workflows, Email Service, a daily cron;
  Stripe; Claude API (`claude-opus-5-5` drafts sites, `claude-haiku-5-5` screens comments).

## What is built (all on `main`)

| Area | Files | State |
| --- | --- | --- |
| AI drafting | `src/ai/*`, `src/workflows/draft-site.ts` | As phase 1. **Still not run against the real API by us.** |
| Wizard | `src/client/wizard/**` | As phase 1, plus school verification, the Share card on the Publish tab, a sharing question in onboarding, digest switch. |
| Marketing | `src/routes/marketing.tsx`, `src/routes/brand.tsx` | As phase 1, plus Community in the header, FAQ, terms and privacy. |
| Community | `src/community/*`, `src/routes/community*.ts(x)`, `src/client/community/*`, `public/brand/community.css` | Schools and verification, sharing, the Wall, the Community view, stickers, comments and feedback with screening, blocking, reports, daily digest. Driven end to end in Chromium locally. |
| Admin | `src/routes/admin*.tsx` | Phase 1 pages, plus **Schools** (name, add a domain, merge) and **Community** (try the screening, held comments, reports, removed portfolios, bans). |
| Tests | `tests/*` | 174 passing (`npm test`), plus `npm run typecheck`. They run the real migrations on Node's SQLite (`tests/d1.ts`). |

## Production (Cloudflare account of ramsay.gonzalez@colabralabs.io)

- **Deploys:** Cloudflare Workers Builds deploys every push to **`main`** (Worker
  `wallspace`, build `npm run build`, deploy `npx wrangler deploy`). The old branch
  `claude/eager-ptolemy-z8ay8x` can be deleted.
- **Set up:** D1 `wallspace` (migrations 0001–0007 applied), R2 `wallspace-files`, DNS,
  custom domain, Cloudflare for SaaS, Workers Paid, `SESSION_SECRET`. The owner says
  Email Sending, `ADMIN_EMAILS` and `ANTHROPIC_API_KEY` are set. Rate-limit bindings, the
  deploy-version binding and the daily cron come from `wrangler.jsonc` on deploy.
- **New migrations are not applied by the build.** Apply them from a cloud session
  **before** pushing code that needs them:
  `CLOUDFLARE_API_TOKEN=placeholder CI=true npx wrangler d1 migrations apply wallspace --remote`
  (the environment's network secret adds the real token for `api.cloudflare.com`).
- `wrangler deploy` does **not** work from a cloud session. Deploy by pushing to `main`,
  then wait about a minute; a new version takes another minute to reach every location.
- For Chromium through the proxy: `chromium.launch({ proxy: { server: process.env.HTTPS_PROXY } })`.

## Not verified yet (needs the owner, or real accounts)

- **The real comment-screening call.** Admin → Community → "Try the screening" shows in
  ten seconds whether the AI answers. If it does not, every comment is held (safe, but
  the owner must approve each one by hand).
- The digest email in a real inbox (first run is the morning after activity, 14:17 UTC).
- A real sign-in email, a real AI draft, Stripe checkout, a custom domain, real Safari.
- A lawyer should read `/terms`, `/privacy` and `/community/guidelines` (minors, how
  comments are checked, what is kept about reports and bans).

## Next (agreed with the owner, not started)

The "make the studio wall real" upgrade, shown to the owner as screenshots before each
part ships:
1. One design system (`public/brand/tokens.css` shared by marketing, wizard, Community)
   and a home page whose hero runs the real design engine (type your name, watch one
   portfolio redesign itself), page-to-page transitions, a proper mobile hero.
2. The wizard's big moments: the building screen pins the student's own images; preview
   changes cross-fade instead of flashing; toasts and dialogs replace `confirm()`; `dvh`
   heights; zod split out of the editor bundle.
3. Student sites: a `motion` choice in each design, an "X-ray" toggle that shows the
   design's real decisions, font preloads, per-page social images.

## Known limits

- Uploaded images are served from long random addresses with no sign-in check. Sharing
  rules decide who is shown a portfolio, not who can open an image address someone copied.
- The Wall loads one display font per portfolio on the page (up to 18).
- A school verification lasts 12 months; there is no reminder email before it lapses.
- `tools/seed-community.mjs` fills a **local** server with students for development.

## Running locally

```bash
npm install
cp .dev.vars.example .dev.vars     # set ADMIN_EMAILS to try the admin pages
npm run build
npx wrangler d1 migrations apply wallspace --local
npx wrangler dev                   # http://localhost:8787
node tools/seed-community.mjs      # optional: students who have shared portfolios
npm test
npm run typecheck
```

Local sign-in codes are shown on screen (`DEV_MODE=true` on localhost only). Limits
still apply locally: after many sign-ins, clear them with
`npx wrangler d1 execute wallspace --local --command "DELETE FROM rate_counts"`.
