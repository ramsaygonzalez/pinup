# Wallspace: handoff (phase 1 closed, 2026-12-01)

Wallspace turns a college student's résumé and portfolio images into a finished
portfolio website. **It is live at https://wallspace.site.** Read
`docs/architecture.md` for how the code fits together, `LAUNCH.md` for the owner's
setup checklist, and `docs/community.md` for phase 2.

## The product (decisions made with the owner)

- **Name: Wallspace** (renamed from "Pinup", which read as "pin-up girl"). Domain
  `wallspace.site`: the app at the apex, student sites at `<name>.wallspace.site`.
  The repository is still called `pinup`; that is harmless.
- **The AI is called "Wallspace AI"** everywhere students and visitors look. The
  privacy page names Anthropic as the provider of the model behind it (the owner
  agreed). Admin pages keep the real model name for cost tracking. The drafting prompt
  tells the model never to mention AI, Claude, Anthropic or Wallspace in a student's text.
- **Self-serve wizard.** A student uploads a résumé and work; Wallspace AI drafts the
  whole site: writing, sorting images into projects, and a personal design.
- **No fixed themes.** Each student gets a design (`src/content/design.ts`): fonts from a
  24-font library, colours from their own work, hero, work list, project layout, nav,
  density, corners, framing, motif, and a "why your site looks like this" note.
- **For any major with work to show**, not only art and design: the home page says so,
  the FAQ answers "Is it only for art and design students?", and the fourth sample
  student is a mechanical engineer.
- **Julissa Gonzalez's own portfolio is not a template, example or reference.** Its
  design, fonts (Poppins, DM Sans, DM Mono), layouts and content must stay unique to her.
- **Pricing** (`src/config.ts`): free to build and preview with 2 AI drafts; Starter
  $49/yr; Pro $99/yr with their own domain; Signature $99/yr + $150 design review.
- **Business: Colabra Labs LLC** runs Wallspace (`COMPANY_NAME` in `wrangler.jsonc`; named in the terms, privacy page and footer).
- **Students can delete their whole account** (Your sites → Delete my account).
- Stack: one Cloudflare Worker (Hono), D1, R2, Workflows, Email Service; Stripe;
  Claude API (`claude-opus-5-5`) behind Wallspace AI.

## What is built (all on `main`)

| Area | Files | State |
| --- | --- | --- |
| AI drafting | `src/ai/*`, `src/workflows/draft-site.ts` | Three steps (profile, work, design; redesign = design only), structured outputs, refusal fallbacks, usage recorded, failed drafts refunded. Offline stand-in in dev without a key. **Not yet run against the real API.** |
| Wizard | `src/client/wizard/**` | Sign-in, about, résumé, upload (incl. PDFs, JPEG fallback for Safari), build, editor (design/content/publish), delete account. Driven end to end in Chromium. |
| Marketing | `src/routes/marketing.tsx`, `src/routes/brand.tsx`, `public/brand/*` | Home, samples, pricing, FAQ, terms and privacy (drafts for a lawyer), robots, sitemap, favicon, social image. |
| Sample students | `tools/make-samples.mjs`, `src/content/samples/*`, `public/samples/media/*` | Four made-up students (architecture, graphic design, UX, mechanical engineering), clearly different designs. Sample sites have a floating "← All samples · Make yours, free" bar. |
| Admin | `src/routes/admin.tsx` | Overview and AI cost, sites (suspend, restore, approve, delete), domain requests, failed jobs. Admins come from the `ADMIN_EMAILS` secret. |
| Tests | `tests/*` | 40 passing (`npm test`), plus `npm run typecheck`. |

## Production (Cloudflare account of ramsay.gonzalez@colabralabs.io — the owner chose it)

- **Deploys:** Cloudflare Workers Builds deploys every push to **`main`** (Worker
  `wallspace`, build `npm run build`, deploy `npx wrangler deploy`). Keep
  `claude/eager-ptolemy-z8ay8x` in step with `main` or retire it.
- **Set up:** D1 `wallspace` (id in `wrangler.jsonc`, migration 0001 applied), R2
  `wallspace-files`, DNS `*` and `customers` (proxied AAAA `100::`), custom domain
  `wallspace.site`, route `*/*`, Cloudflare for SaaS with fallback origin
  `customers.wallspace.site`, Workers Paid, secret `SESSION_SECRET`.
- **The owner said these are set** (not verified from here): app token secrets
  `CF_API_TOKEN` and `CF_ZONE_ID` for custom domains.
- **New migrations are not applied by the build.** Apply them from a cloud session on
  the **Wallspace** environment before pushing code that needs them:
  `CLOUDFLARE_API_TOKEN=placeholder npx wrangler d1 migrations apply wallspace --remote`
  (the environment's network secret adds the real token for `api.cloudflare.com`).
- `wrangler deploy` does **not** work from a cloud session (the proxy replaces the
  asset-upload JWT with the API token). Deploy by pushing to `main`.
- The Wallspace environment can reach `api.cloudflare.com`, `wallspace.site` and
  `www.wallspace.site`. For Chromium through the proxy:
  `chromium.launch({ proxy: { server: process.env.HTTPS_PROXY } })`.

## Owner's remaining launch steps (`LAUNCH.md`)

1. **Email Sending** onboarding for `wallspace.site` (sign-in codes cannot be sent until
   this is done) and **Email Routing** for `hello@wallspace.site`.
2. Secret **`ADMIN_EMAILS`** (their email) on the Worker.
3. Secret **`ANTHROPIC_API_KEY`**; until then drafts on the live site fail with
   "Drafting is not switched on yet".
4. Stripe: test keys, webhook to `https://wallspace.site/stripe/webhook`
   (`checkout.session.completed`, `checkout.session.expired`, `invoice.paid`), billing
   portal; then live keys.
5. A lawyer reads `/terms` and `/privacy` (minimum age, Anthropic statement, backups).

## Not verified yet

- A real sign-in email, a real Wallspace AI draft (quality and cost per draft), a Stripe
  checkout and webhook, a student's own domain connected end to end, real Safari.

## Nice to have

- The editor bundle carries all of zod (~114 KB gz) because `src/content/design.ts`
  imports it; split the zod-free parts (fonts, colour helpers) into their own module.

## Running locally

```bash
npm install
cp .dev.vars.example .dev.vars
npm run build
npx wrangler d1 migrations apply wallspace --local
npx wrangler dev        # http://localhost:8787 ; published sites at http://localhost:8787/s/<slug>/
npm test
npm run typecheck
```

`wrangler.jsonc` has `dev.host` so local requests stay on localhost (the production
routes would otherwise rewrite them to wallspace.site). Another port:
`npx wrangler dev --port N --host localhost:N --var APP_HOST:localhost:N --var SITES_DOMAIN:localhost:N`.
