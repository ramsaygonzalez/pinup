// Custom domains through Cloudflare for SaaS (filled in below).
import type { Env } from '../env.ts';

export interface DnsRecord { type: 'CNAME' | 'TXT' | 'A'; name: string; value: string }

/**
 * Called by an admin after registering a domain a student asked for (mode
 * 'register'): connects it to their site the same way as a domain they own.
 */
export async function attachRegisteredDomain(env: Env, siteId: string): Promise<{ ok: boolean; error?: string }> {
  void env; void siteId;
  return { ok: false, error: 'Not written yet.' };
}
