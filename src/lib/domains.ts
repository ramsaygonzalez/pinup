// Custom domains through Cloudflare for SaaS ("custom hostnames").
//
// How it works: the student points their domain at Wallspace with a CNAME record.
// We register the hostname with Cloudflare, which issues the certificate and
// sends visitors to this Worker, where src/lib/hosts.ts sees an unknown host
// and src/routes/sites.tsx looks it up in the database.
//
// Apex domains (example.com) cannot be CNAMEs at most registrars, so we
// connect www.example.com and ask the student to forward example.com to it
// (every registrar offers forwarding). Subdomains such as portfolio.example.com
// are connected as they are.
import { isDev, type Env } from '../env.ts';
import * as db from './db.ts';
import { alertAdmins } from './email.ts';
import { cleanDomain } from './hosts.ts';

export interface DnsRecord { type: 'CNAME' | 'TXT' | 'A'; name: string; value: string }

export interface DomainState {
  domain: string | null;
  status: db.DomainStatus;
  note: string | null;
  records: DnsRecord[];
}

const cfReady = (env: Env) => !!(env.CF_API_TOKEN && env.CF_ZONE_ID);
/** Where students point their CNAME. Set CNAME_TARGET, or it defaults to customers.<SITES_DOMAIN>. */
export const cnameTarget = (env: Env) => env.CNAME_TARGET || `customers.${env.SITES_DOMAIN}`;

/** The hostname we connect for what the student typed: www. for an apex domain. */
export function hostnameFor(domain: string): string {
  return domain.split('.').length === 2 ? `www.${domain}` : domain;
}

interface CfHostname {
  id: string;
  hostname: string;
  status: string;
  ssl?: { status?: string; validation_records?: { txt_name?: string; txt_value?: string }[] };
  ownership_verification?: { type?: string; name?: string; value?: string };
  verification_errors?: string[];
}

async function cf<T>(env: Env, method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`https://api.cloudflare.com/client/v4/zones/${env.CF_ZONE_ID}${path}`, {
    method,
    headers: { Authorization: `Bearer ${env.CF_API_TOKEN}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = (await res.json()) as { success: boolean; result: T; errors?: { message: string }[] };
  if (!data.success) throw new Error(data.errors?.map((e) => e.message).join('; ') || `Cloudflare ${method} ${path} failed (${res.status})`);
  return data.result;
}

function recordsFor(env: Env, host: string, h?: CfHostname): DnsRecord[] {
  const records: DnsRecord[] = [{ type: 'CNAME', name: host, value: cnameTarget(env) }];
  if (h?.ownership_verification?.name && h.ownership_verification.value) {
    records.push({ type: 'TXT', name: h.ownership_verification.name, value: h.ownership_verification.value });
  }
  for (const v of h?.ssl?.validation_records ?? []) {
    if (v.txt_name && v.txt_value) records.push({ type: 'TXT', name: v.txt_name, value: v.txt_value });
  }
  return records;
}

function noteFor(host: string, typed: string): string {
  const apex = host !== typed && host === `www.${typed}`;
  return apex
    ? `Add these records where you bought ${typed}, then set up forwarding from ${typed} to https://${host}. It can take up to an hour to start working.`
    : 'Add these records where you bought your domain. It can take up to an hour to start working.';
}

/** Connects a domain the student already owns. */
export async function connectDomain(env: Env, site: db.SiteRow, typed: string): Promise<DomainState | { error: string }> {
  const domain = cleanDomain(typed);
  if (!domain) return { error: 'That does not look like a domain. Type it like yourname.com' };
  const host = hostnameFor(domain);
  const existing = await db.siteByDomain(env.DB, host);
  if (existing && existing.id !== site.id) return { error: 'That domain is already connected to another site.' };
  if (site.domain_hostname_id && cfReady(env)) await removeHostname(env, site.domain_hostname_id);

  if (!cfReady(env)) {
    if (!isDev(env)) return { error: 'Custom domains are not switched on yet. Please email us and we will set it up.' };
    // Local development: pretend, so the flow can be tried.
    await db.setDomain(env.DB, site.id, { domain: host, status: 'pending', note: noteFor(host, domain) });
    return { domain: host, status: 'pending', note: `${noteFor(host, domain)} (Development: Cloudflare is not configured, nothing was registered.)`, records: recordsFor(env, host) };
  }
  try {
    const h = await cf<CfHostname>(env, 'POST', '/custom_hostnames', { hostname: host, ssl: { method: 'http', type: 'dv' } });
    await db.setDomain(env.DB, site.id, { domain: host, status: 'pending', hostnameId: h.id, note: noteFor(host, domain) });
    return { domain: host, status: 'pending', note: noteFor(host, domain), records: recordsFor(env, host, h) };
  } catch (error) {
    console.error('connectDomain', host, (error as Error).message);
    return { error: 'We could not set up that domain just now. Please try again, or email us.' };
  }
}

/** The student wants us to register a domain for them (first year included in Pro). */
export async function requestRegistration(env: Env, site: db.SiteRow, owner: db.UserRow, typed: string): Promise<DomainState | { error: string }> {
  const domain = cleanDomain(typed);
  if (!domain) return { error: 'That does not look like a domain. Type it like yourname.com' };
  const note = `We are registering ${domain} for you. You will get an email when it is connected, usually within a day.`;
  await db.setDomain(env.DB, site.id, { domain: hostnameFor(domain), status: 'requested', note });
  await alertAdmins(
    env,
    `Domain to register: ${domain}`,
    `${owner.email} asked us to register ${domain} for site ${site.id} (${site.slug ?? 'no address yet'}).\n\nRegister it (for example with Cloudflare Registrar), then open /admin and press "Registered — connect it".`,
  );
  return { domain: hostnameFor(domain), status: 'requested', note, records: [] };
}

/** Called by an admin after registering a requested domain: connects it like one the student owns. */
export async function attachRegisteredDomain(env: Env, siteId: string): Promise<{ ok: boolean; error?: string }> {
  const site = await db.getSite(env.DB, siteId);
  if (!site?.custom_domain) return { ok: false, error: 'This site has no requested domain.' };
  const result = await connectDomain(env, site, site.custom_domain.replace(/^www\./, ''));
  if ('error' in result) return { ok: false, error: result.error };
  return { ok: true };
}

/** Asks Cloudflare whether the domain is working yet, and updates the site. */
export async function refreshDomain(env: Env, site: db.SiteRow): Promise<DomainState> {
  const base: DomainState = {
    domain: site.custom_domain,
    status: site.domain_status,
    note: site.domain_note,
    records: site.custom_domain && site.domain_status !== 'requested' && site.domain_status !== 'active' ? recordsFor(env, site.custom_domain) : [],
  };
  if (!site.custom_domain || !site.domain_hostname_id || !cfReady(env) || site.domain_status === 'requested') return base;
  try {
    const h = await cf<CfHostname>(env, 'GET', `/custom_hostnames/${site.domain_hostname_id}`);
    const active = h.status === 'active' && h.ssl?.status === 'active';
    const status: db.DomainStatus = active ? 'active' : h.verification_errors?.length ? 'error' : 'pending';
    const note = active
      ? `Connected. Your site is live at https://${site.custom_domain}`
      : h.verification_errors?.length ? `Not working yet: ${h.verification_errors.join('; ')}` : site.domain_note;
    if (status !== site.domain_status || note !== site.domain_note) {
      await db.setDomain(env.DB, site.id, { domain: site.custom_domain, status, hostnameId: site.domain_hostname_id, note });
    }
    return { domain: site.custom_domain, status, note, records: active ? [] : recordsFor(env, site.custom_domain, h) };
  } catch (error) {
    console.error('refreshDomain', site.custom_domain, (error as Error).message);
    return base;
  }
}

async function removeHostname(env: Env, id: string): Promise<void> {
  try {
    await cf(env, 'DELETE', `/custom_hostnames/${id}`);
  } catch (error) {
    console.error('removeHostname', id, (error as Error).message);
  }
}

export async function removeDomain(env: Env, site: db.SiteRow): Promise<void> {
  if (site.domain_hostname_id && cfReady(env)) await removeHostname(env, site.domain_hostname_id);
  await db.setDomain(env.DB, site.id, { domain: null, status: 'none' });
}
