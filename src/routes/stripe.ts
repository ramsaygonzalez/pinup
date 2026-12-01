// Stripe webhook (placeholder until written).
import type { Ctx } from '../lib/auth.ts';

export async function stripeWebhook(c: Ctx): Promise<Response> {
  return c.json({ ok: false }, 501);
}
