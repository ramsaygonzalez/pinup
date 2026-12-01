// Stripe tells us about payments here. Set the endpoint in the Stripe
// dashboard to https://<APP_HOST>/stripe/webhook with these events:
//   checkout.session.completed, checkout.session.expired, invoice.paid
import { PLANS, type PlanId } from '../config.ts';
import type { Ctx } from '../lib/auth.ts';
import * as db from '../lib/db.ts';
import { alertAdmins, sendMail } from '../lib/email.ts';
import { verifyStripeSignature } from '../lib/stripe.ts';
import { siteUrl } from './sites.tsx';

const YEAR = 365 * 86_400_000;
const DAY = 86_400_000;

interface StripeEvent { id: string; type: string; data: { object: Record<string, unknown> } }

export async function stripeWebhook(c: Ctx): Promise<Response> {
  const secret = c.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return c.json({ ok: false, error: 'Webhook secret not configured.' }, 503);
  const payload = await c.req.text();
  if (!(await verifyStripeSignature(payload, c.req.header('Stripe-Signature') ?? null, secret))) {
    return c.json({ ok: false, error: 'Bad signature.' }, 400);
  }
  const event = JSON.parse(payload) as StripeEvent;
  // Stripe may send an event more than once; handle each one once.
  if (!(await db.claimStripeEvent(c.env.DB, event.id))) return c.json({ ok: true, duplicate: true });
  try {
    await handle(c, event);
  } catch (error) {
    console.error('Stripe webhook failed', event.type, event.id, (error as Error).message);
    // Let Stripe retry: forget that we saw it.
    await c.env.DB.prepare('DELETE FROM stripe_events WHERE id = ?').bind(event.id).run();
    return c.json({ ok: false }, 500);
  }
  return c.json({ ok: true });
}

const str = (v: unknown) => (typeof v === 'string' ? v : v && typeof v === 'object' && 'id' in v ? String((v as { id: unknown }).id) : null);

async function handle(c: Ctx, event: StripeEvent): Promise<void> {
  const o = event.data.object;
  switch (event.type) {
    case 'checkout.session.completed': {
      const meta = (o.metadata ?? {}) as Record<string, string>;
      const siteId = meta.site_id ?? str(o.client_reference_id);
      const plan = meta.plan as PlanId;
      if (!siteId || !PLANS[plan]) return;
      if (o.payment_status !== 'paid' && o.payment_status !== 'no_payment_required') return;
      const site = await db.getSite(c.env.DB, siteId);
      if (!site) return;
      await db.setPlan(c.env.DB, site.id, {
        plan,
        paidUntil: Math.max(site.paid_until ?? 0, Date.now()) + YEAR + DAY,
        customerId: str(o.customer),
        subscriptionId: str(o.subscription),
      });
      await db.markPayment(c.env.DB, String(o.id), 'paid');
      await afterPayment(c, site.id, plan);
      return;
    }
    case 'checkout.session.expired':
      await db.markPayment(c.env.DB, String(o.id), 'expired');
      return;
    case 'invoice.paid': {
      // Renewals. The subscription id sits in different places in different API versions.
      if (o.billing_reason !== 'subscription_cycle') return;
      const parent = o.parent as { subscription_details?: { subscription?: unknown } } | undefined;
      const subscriptionId = str(o.subscription) ?? str(parent?.subscription_details?.subscription);
      if (!subscriptionId) return;
      const site = await db.siteBySubscription(c.env.DB, subscriptionId);
      if (!site?.plan) return;
      await db.setPlan(c.env.DB, site.id, { plan: site.plan, paidUntil: Math.max(site.paid_until ?? 0, Date.now()) + YEAR + DAY });
      return;
    }
  }
}

/** Puts the site live (unless it is held for review) and tells the student. */
async function afterPayment(c: Ctx, siteId: string, plan: PlanId): Promise<void> {
  const site = await db.getSite(c.env.DB, siteId);
  const owner = site && (await db.getUser(c.env.DB, site.user_id));
  if (!site || !owner) return;
  const brand = c.env.BRAND_NAME;
  if (site.review_status === 'flagged') {
    await alertAdmins(c.env, 'Paid site held for review', `Site ${site.id} (${owner.email}) paid for ${plan} but is flagged: ${site.review_note ?? ''}\nApprove it in /admin to put it live.`);
    await sendMail(c.env, { to: owner.email, subject: `Thanks! Your ${brand} site is almost live`, text: `Thank you for your payment. We are taking a quick look at your site before it goes live and will email you, usually within a day.` });
    return;
  }
  if (site.slug && site.status !== 'suspended') await db.publishSite(c.env.DB, site.id);
  const url = siteUrl(c.env, (await db.getSite(c.env.DB, site.id))!);
  await sendMail(c.env, {
    to: owner.email,
    subject: `Your portfolio is live`,
    text: `Your site is live${url ? ` at ${url}` : ''}.\n\nShare it on LinkedIn, put it on your résumé, send it to the people you want to work with.\n\nYou can edit it any time from ${brand}.${PLANS[plan].customDomain ? '\n\nYour plan includes your own domain: open the Publish tab to connect one.' : ''}`,
  });
  if (PLANS[plan].designReview) {
    await alertAdmins(c.env, 'Signature design review to do', `${owner.email} bought Signature for site ${site.id}${url ? ` (${url})` : ''}. Review and refine it within 5 days: /preview/${site.id}/`);
  }
}
