// Stripe, through its REST API (no SDK needed in a Worker): Checkout for the
// yearly plans, the billing page, and checking webhook signatures.
import { firstYearTotal, PLANS, type PlanId } from '../config.ts';
import type { Env } from '../env.ts';
import { hmacSha256, safeEqual } from './crypto.ts';

export const stripeReady = (env: Env) => !!env.STRIPE_SECRET_KEY;

/** Flattens nested params the way Stripe's form encoding expects: a[b][0][c]=1 */
export function formEncode(params: Record<string, unknown>, prefix = ''): string[] {
  const out: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    const name = prefix ? `${prefix}[${key}]` : key;
    if (Array.isArray(value)) {
      value.forEach((item, i) => {
        if (item !== null && typeof item === 'object') out.push(...formEncode(item as Record<string, unknown>, `${name}[${i}]`));
        else out.push(`${encodeURIComponent(`${name}[${i}]`)}=${encodeURIComponent(String(item))}`);
      });
    } else if (typeof value === 'object') {
      out.push(...formEncode(value as Record<string, unknown>, name));
    } else {
      out.push(`${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`);
    }
  }
  return out;
}

export async function stripe<T = Record<string, unknown>>(env: Env, method: 'GET' | 'POST' | 'DELETE', path: string, params?: Record<string, unknown>): Promise<T> {
  if (!env.STRIPE_SECRET_KEY) throw new Error('STRIPE_SECRET_KEY is not set.');
  const body = params && method !== 'GET' ? formEncode(params).join('&') : undefined;
  const query = params && method === 'GET' ? `?${formEncode(params).join('&')}` : '';
  const res = await fetch(`https://api.stripe.com/v1${path}${query}`, {
    method,
    headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const data = (await res.json()) as T & { error?: { message?: string } };
  if (!res.ok) throw new Error(`Stripe ${method} ${path} failed: ${data.error?.message ?? res.status}`);
  return data;
}

export interface CheckoutInput {
  siteId: string;
  plan: PlanId;
  email: string;
  customerId: string | null;
  successUrl: string;
  cancelUrl: string;
}

/** Starts Stripe Checkout for a yearly plan. Returns the session id and the address to send the student to. */
export async function createCheckout(env: Env, input: CheckoutInput): Promise<{ id: string; url: string; amount: number }> {
  const plan = PLANS[input.plan];
  const lineItems: Record<string, unknown>[] = [
    {
      quantity: 1,
      price_data: {
        currency: 'usd',
        unit_amount: plan.yearly,
        recurring: { interval: 'year' },
        product_data: { name: `${env.BRAND_NAME} ${plan.name}`, description: plan.tagline },
      },
    },
  ];
  if (plan.setup > 0) {
    lineItems.push({
      quantity: 1,
      price_data: { currency: 'usd', unit_amount: plan.setup, product_data: { name: `${env.BRAND_NAME} ${plan.name}: designer review (one time)` } },
    });
  }
  const metadata = { site_id: input.siteId, plan: input.plan };
  const session = await stripe<{ id: string; url: string }>(env, 'POST', '/checkout/sessions', {
    mode: 'subscription',
    line_items: lineItems,
    client_reference_id: input.siteId,
    ...(input.customerId ? { customer: input.customerId } : { customer_email: input.email }),
    metadata,
    subscription_data: { metadata },
    allow_promotion_codes: 'true',
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
  });
  return { id: session.id, url: session.url, amount: firstYearTotal(plan) };
}

/** Stripe's hosted page where a customer changes their card or cancels. */
export async function billingPortal(env: Env, customerId: string, returnUrl: string): Promise<string> {
  const s = await stripe<{ url: string }>(env, 'POST', '/billing_portal/sessions', { customer: customerId, return_url: returnUrl });
  return s.url;
}

export async function cancelAtPeriodEnd(env: Env, subscriptionId: string): Promise<void> {
  await stripe(env, 'POST', `/subscriptions/${subscriptionId}`, { cancel_at_period_end: 'true' });
}

/**
 * Checks the Stripe-Signature header: "t=<time>,v1=<hmac>[,v1=...]".
 * Returns false if the signature is wrong or older than `toleranceSeconds`.
 */
export async function verifyStripeSignature(payload: string, header: string | null, secret: string, now = Date.now(), toleranceSeconds = 300): Promise<boolean> {
  if (!header) return false;
  const parts = header.split(',').map((p) => p.trim().split('=') as [string, string]);
  const t = parts.find(([k]) => k === 't')?.[1];
  const signatures = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!t || !signatures.length) return false;
  if (Math.abs(now / 1000 - Number(t)) > toleranceSeconds) return false;
  const expected = await hmacSha256(secret, `${t}.${payload}`);
  return signatures.some((s) => safeEqual(s, expected));
}
