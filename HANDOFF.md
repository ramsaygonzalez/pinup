# Wallspace: handoff (updated 2026-12-01)

Work paused to save usage. This file says where things stand and what to do next.
Read `docs/architecture.md` for how the code fits together.

## The product (decisions made with the owner)

- **Self-serve wizard.** A student uploads their résumé and portfolio images, and Claude
  drafts the whole site on its own: writing, sorting images into projects, and design.
- **Every site feels made for its student.** There are **no fixed themes**. Claude writes a
  personal design (`src/content/design.ts`): fonts from a 24-font library, colours drawn
  from the student's own work, the home page hero, how the work list looks, the project
  page layout, navigation, density, corners, image framing, a motif, and a short
  "why your site looks like this" note. The renderer draws any combination.
- **Julissa Gonzalez's own portfolio is not a template, example or reference.** Its
  design, fonts (Poppins, DM Sans, DM Mono), layouts and content must stay unique to
  her. None of it is in this repo; keep it that way.
- **Pricing** (in `src/config.ts`, one place): free to build and preview; **Starter
  $49/yr** on `name.<sites domain>`; **Pro $99/yr** with their own domain (first year
  included); **Signature $99/yr + $150** setup, where a designer hand-tunes the site.
  Two free AI drafts before paying.
- Stack: one Cloudflare Worker (Hono), D1, R2, Workflows, Email Service; Stripe;
  Claude API (`claude-opus-5-5`).

## State (2026-12-01, second session)

Everything in the first handoff's "Not done" list is now built, on branch
`claude/eager-ptolemy-z8ay8x`:

| Area | Files | State |
| --- | --- | --- |
| AI drafting | `src/ai/*`, `src/workflows/draft-site.ts` | Done. Three Claude steps (profile, work, design; redesign = design only), structured outputs, refusal fallbacks, usage recorded, failed drafts refunded. Offline stand-in when no key in dev. **Not yet run against the real Claude API** (no key in the build environment). |
| Wizard | `src/client/wizard/**` | Done and driven end to end in Chromium (sign-in, about, résumé, upload incl. PDFs, build, editor, publish in dev). Safari falls back to JPEG uploads (untested on a real Safari). |
| Marketing | `src/routes/marketing.tsx`, `src/routes/brand.tsx`, `public/brand/*` | Done: home, samples, pricing, FAQ, terms, privacy (drafts for a lawyer), robots, sitemap, favicon, social image. |
| Sample students | `tools/make-samples.mjs`, `src/content/samples/*`, `public/samples/media/*` | Done: four made-up students (architecture, graphic design, UX, mechanical engineering) with clearly different designs. |
| Admin | `src/routes/admin.tsx` | Done: overview + AI cost, sites with suspend/restore/approve/delete, domain requests, failed jobs. CSRF: same Origin + HMAC token. |
| Tests | `tests/*` | 37 passing. |

Fixed along the way: static files 500ed (immutable headers in the worker middleware);
a redesign took a published site offline; a dead workflow could lock a site.

## First deploy (next session, on the "Wallspace" cloud environment)

The owner stores the Cloudflare API token as a network secret for `api.cloudflare.com`
on the Wallspace environment, so the proxy adds it to every request; wrangler only
needs a placeholder. Run from `pinup/`:

```bash
export CLOUDFLARE_API_TOKEN=placeholder-the-proxy-replaces-it
npx wrangler whoami                                   # confirms the token and shows the account id
npx wrangler d1 create wallspace                      # put the printed database_id into wrangler.jsonc d1_databases
npx wrangler r2 bucket create wallspace-files
npm run deploy                                        # build, remote migrations, deploy (routes + custom domain)
openssl rand -hex 32 | npx wrangler secret put SESSION_SECRET
```

Then add two proxied DNS records on the wallspace.site zone (AAAA `100::`): `*` (student
subdomains) and `customers` (fallback origin for students' own domains), through the
Cloudflare API (`POST /zones/<zone id>/dns_records`). Check `https://wallspace.site/` loads.
The owner then sets ADMIN_EMAILS, ANTHROPIC_API_KEY, STRIPE_* and CF_* secrets in the
dashboard (LAUNCH.md).

## Still to do

1. **Owner setup and first deploy: see `LAUNCH.md`.** Once the domains are known, fill in
   `wrangler.jsonc` vars and routes. Routes need `*/*` on the sites zone (so students'
   custom domains reach the Worker) plus DNS records for the apex, `*` and `customers`.
2. First real draft with a Claude key: check quality of writing, grouping and designs on a real
   portfolio, and the cost per draft (admin overview shows it).
3. Stripe test-mode run: checkout, webhook, renewal, billing portal.
4. Custom domain run against real Cloudflare for SaaS.
5. Nice to have: the editor chunk carries all of zod (~114 KB gz) because `src/content/design.ts`
   imports it; split the zod-free parts (fonts, colour helpers) into their own module.

## Running locally

```bash
npm install
cp .dev.vars.example .dev.vars
npm run build
npx wrangler d1 migrations apply wallspace --local
npx wrangler dev        # http://localhost:8787 ; student sites at http://localhost:8787/s/<slug>/
npm test
npm run typecheck
```
