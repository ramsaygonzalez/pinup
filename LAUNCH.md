# Launching Wallspace

Everything the owner needs to do to put Wallspace live, in order. Steps marked
**(Claude)** can be done by Claude in a session once the step before it is done.
Nothing here needs a terminal on your own computer.

Rough monthly cost at launch: Cloudflare Workers Paid **$5/month**, a domain
**~$10–30/year**, Claude about **$0.50–1 per AI draft** (you pay Anthropic as you go),
Stripe **2.9% + 30¢** per payment. No other fixed costs.

---

## 1. Domain ✅

Bought: **wallspace.site**. The app is `https://wallspace.site` and student sites are
`https://<name>.wallspace.site`. This is already set in `wrangler.jsonc`.

If it was bought anywhere other than Cloudflare, put it on Cloudflare now:
https://dash.cloudflare.com/ → **Add a domain** → `wallspace.site` → Free plan → Cloudflare shows
two nameservers → paste them at the registrar where you bought it (Namecheap: Domain List →
Manage → Nameservers → Custom DNS). It can take from minutes to a few hours to switch.

## 2. Cloudflare account ✅ (deployed: https://wallspace.site, builds from `main`)

1. Sign up or sign in: https://dash.cloudflare.com/sign-up
2. Upgrade to **Workers Paid** ($5/month), needed to email sign-in codes to students:
   https://dash.cloudflare.com/?to=/:account/workers/plans
3. Create an API token so Claude can deploy for you:
   https://dash.cloudflare.com/profile/api-tokens → **Create Token** → **Create Custom Token**, with:
   - Account → **Workers Scripts**: Edit
   - Account → **D1**: Edit
   - Account → **Workers R2 Storage**: Edit
   - Account → **Account Settings**: Read
   - Zone → **Workers Routes**: Edit
   - Zone → **DNS**: Edit
   - Zone → **SSL and Certificates**: Edit
   - Zone resources: Specific zone → `wallspace.site`

   Don't paste the token into the chat. When Claude asks for it, a secure form opens and the
   token goes straight into this cloud environment's settings.
4. **(Claude)** Create the database and file storage, add the DNS records (`*` and `customers`,
   both proxied), apply the database schema, set `SESSION_SECRET`, and deploy.
5. Add yourself as an admin: Worker → Settings → Variables and Secrets → add a **Secret** named
   `ADMIN_EMAILS` with your email (several: separated by commas). It is a secret so that no
   one's address sits in the public repository.

## 3. Email (sign-in codes, contact forms, alerts)

1. Cloudflare dashboard → your domain → **Email** → **Email Sending** → onboard the domain
   (Cloudflare adds the DNS records). Docs: https://developers.cloudflare.com/email-service/
2. So that replies to `hello@wallspace.site` reach you: **Email** → **Email Routing** → turn it on and
   add a rule forwarding `hello@wallspace.site` to your personal inbox.
   Docs: https://developers.cloudflare.com/email-routing/

## 4. Custom domains for students (Pro and Signature plans) ✅

1. Cloudflare dashboard → `wallspace.site` → **SSL/TLS** → **Custom Hostnames** →
   enable Cloudflare for SaaS. Set the **fallback origin** to `customers.wallspace.site`
   (Claude creates that DNS record in step 2.4).
   Docs: https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/start/getting-started/
   About 100 custom domains are included; after that it's about $0.10 each per month.
2. Create a second, narrow API token for the app itself:
   https://dash.cloudflare.com/profile/api-tokens → Custom Token → Zone → **SSL and Certificates**: Edit,
   on `wallspace.site` only.
3. Add it as a secret on the Worker (see "Adding a secret" below) named `CF_API_TOKEN`, and add
   `CF_ZONE_ID` (the Zone ID of `wallspace.site`, shown on the domain's Overview page, right column).

## 5. Claude (AI drafting)

1. Sign up: https://platform.claude.com/ (the Claude Console)
2. Add a payment method and buy some credit: **Settings → Billing**. Set a monthly spend limit
   under **Settings → Limits** (e.g. $50 to start).
3. Create an API key: https://platform.claude.com/settings/keys → **Create key** (it is shown only once).
4. Add it to the Worker as the secret `ANTHROPIC_API_KEY`.

## 6. Stripe (payments)

1. Sign up: https://dashboard.stripe.com/register and **activate payments** (business details and
   a bank account): https://dashboard.stripe.com/account/onboarding
2. Secret key: https://dashboard.stripe.com/apikeys → **Secret key** → add to the Worker as
   `STRIPE_SECRET_KEY`. (Test first with the test-mode key from
   https://dashboard.stripe.com/test/apikeys, then swap to the live key.)
3. Webhook: https://dashboard.stripe.com/webhooks → **Add endpoint**
   - URL: `https://wallspace.site/stripe/webhook`
   - Events: `checkout.session.completed`, `checkout.session.expired`, `invoice.paid`
   - Copy the **Signing secret** → add to the Worker as `STRIPE_WEBHOOK_SECRET`.
4. Customer portal (lets students update cards and cancel):
   https://dashboard.stripe.com/settings/billing/portal → turn it on, allow cancelling.
5. Optional: promo codes (Checkout accepts them): https://dashboard.stripe.com/coupons

## Adding a secret

Cloudflare dashboard → **Workers & Pages** → **wallspace** → **Settings** → **Variables and Secrets** →
**Add** → type **Secret** → name and value → **Deploy**.
`SESSION_SECRET` is generated and set by Claude; you never need to see it.

## 7. Test before telling anyone

With Stripe in test mode (card `4242 4242 4242 4242`, any future date, any CVC):

1. Go to `https://wallspace.site/start`, sign in with your email (the code should arrive by email).
2. Upload a résumé and 10–20 real portfolio images, start a draft, wait for it to finish.
3. Tweak the design, publish on Starter, pay with the test card, open the live site.
4. Send yourself a message through the live site's contact form.
5. Open `https://wallspace.site/admin` (your email must be in `ADMIN_EMAILS`).
6. Then switch Stripe to the live key and webhook.

## 8. Before you take real money

- Have a lawyer read `/terms` and `/privacy` (drafts written for you).
- Business: Wallspace is run by **Colabra Labs LLC** (named in the terms, privacy page and footer). Use it for Stripe.
- Set up a support inbox (step 3.2) and check it.

---

## Running Wallspace Community (ongoing, the owner)

Community needs a person behind it. Nothing here needs a terminal.

1. **Check the AI is screening comments** after any change to the Anthropic key or its
   credit: https://wallspace.site/admin/community → "Try the screening" → type a friendly
   sentence → it should say "Fine to show". If it says the AI could not be reached, every
   comment is being held for you until the key works again.
2. **Read the queue**, ideally daily: https://wallspace.site/admin/community
   - *Comments held by Wallspace AI*: Approve the ones that are fine, Remove the rest.
     Nobody but the author can see a held comment.
   - *Open reports*: Dismiss, remove the comment or portfolio, or ban the student.
   You get an email when a comment is held or something is reported (at most 20 a day of each).
3. **Name new schools**: https://wallspace.site/admin/schools. A school nobody has named
   shows as its domain with a "needs a name" tag. Add schools whose addresses do not end
   in `.edu` here too; you get one email a day per domain students tried.
4. **A lawyer should read** `/community/guidelines` and the Community sections of `/terms`
   and `/privacy`: students can be 13 to 17, comments are checked by an AI provider, and
   reports and bans are kept.
