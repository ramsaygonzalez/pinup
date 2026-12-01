# Launching Pinup

Everything the owner needs to do to put Pinup live, in order. Steps marked
**(Claude)** can be done by Claude in a session once the step before it is done.
Nothing here needs a terminal on your own computer.

Rough monthly cost at launch: Cloudflare Workers Paid **$5/month**, a domain
**~$10–30/year**, Claude about **$0.50–1 per AI draft** (you pay Anthropic as you go),
Stripe **2.9% + 30¢** per payment. No other fixed costs.

---

## 1. Pick the name and buy the domain(s)

The code calls the product **Pinup** (one setting, `BRAND_NAME`, plus the marketing copy).
You need:

- an **app domain**, where students sign up and pay, e.g. `pinup.studio`
- a **sites domain**, where student sites live as `name.<sites domain>`, e.g. `pinup.site`.
  It can be the same domain as the app.

1. Search for the domain at **Cloudflare Registrar**: https://domains.cloudflare.com/
   (buying it there puts it on Cloudflare automatically, at cost price).
2. If Cloudflare doesn't sell that ending, buy it anywhere (e.g. https://www.namecheap.com/)
   and then add it to Cloudflare: https://dash.cloudflare.com/ → **Add a domain** → follow the
   steps to change the domain's nameservers.
3. Tell Claude the domain(s) you bought.

## 2. Cloudflare account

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
   - Zone resources: your Pinup domain(s)

   Don't paste the token into the chat. When Claude asks for it, a secure form opens and the
   token goes straight into this cloud environment's settings.
4. **(Claude)** Fill in `wrangler.jsonc` (domains, emails, routes), create the database and file
   storage, add the DNS records, apply the database schema and deploy.

## 3. Email (sign-in codes, contact forms, alerts)

1. Cloudflare dashboard → your domain → **Email** → **Email Sending** → onboard the domain
   (Cloudflare adds the DNS records). Docs: https://developers.cloudflare.com/email-service/
2. So that replies to `hello@<domain>` reach you: **Email** → **Email Routing** → turn it on and
   add a rule forwarding `hello@<domain>` to your personal inbox.
   Docs: https://developers.cloudflare.com/email-routing/

## 4. Custom domains for students (Pro and Signature plans)

1. Cloudflare dashboard → your **sites** domain → **SSL/TLS** → **Custom Hostnames** →
   enable Cloudflare for SaaS. Set the **fallback origin** to `customers.<sites domain>`
   (Claude creates that DNS record in step 2.4).
   Docs: https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/start/getting-started/
   About 100 custom domains are included; after that it's about $0.10 each per month.
2. Create a second, narrow API token for the app itself:
   https://dash.cloudflare.com/profile/api-tokens → Custom Token → Zone → **SSL and Certificates**: Edit,
   on the sites domain only.
3. Add it as a secret on the Worker (see "Adding a secret" below) named `CF_API_TOKEN`, and add
   `CF_ZONE_ID` (the sites domain's Zone ID, shown on the domain's Overview page, right column).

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
   - URL: `https://<app domain>/stripe/webhook`
   - Events: `checkout.session.completed`, `checkout.session.expired`, `invoice.paid`
   - Copy the **Signing secret** → add to the Worker as `STRIPE_WEBHOOK_SECRET`.
4. Customer portal (lets students update cards and cancel):
   https://dashboard.stripe.com/settings/billing/portal → turn it on, allow cancelling.
5. Optional: promo codes (Checkout accepts them): https://dashboard.stripe.com/coupons

## Adding a secret

Cloudflare dashboard → **Workers & Pages** → **pinup** → **Settings** → **Variables and Secrets** →
**Add** → type **Secret** → name and value → **Deploy**.
`SESSION_SECRET` is generated and set by Claude; you never need to see it.

## 7. Test before telling anyone

With Stripe in test mode (card `4242 4242 4242 4242`, any future date, any CVC):

1. Go to `https://<app domain>/start`, sign in with your email (the code should arrive by email).
2. Upload a résumé and 10–20 real portfolio images, start a draft, wait for it to finish.
3. Tweak the design, publish on Starter, pay with the test card, open the live site.
4. Send yourself a message through the live site's contact form.
5. Open `https://<app domain>/admin` (your email must be in `ADMIN_EMAILS`).
6. Then switch Stripe to the live key and webhook.

## 8. Before you take real money

- Have a lawyer read `/terms` and `/privacy` (drafts written for you).
- Decide whose name the business is in (sole proprietor or an LLC); Stripe asks.
- Set up a support inbox (step 3.2) and check it.
