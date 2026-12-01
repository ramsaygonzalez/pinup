// Schools in Wallspace Community: which email addresses count as a school
// address, which school they belong to, and the name other students see.
//
// Any .edu address is accepted. The school's name comes from the bundled list
// of US colleges (us-schools.json, made by tools/make-schools.mjs); a school
// that is not on it shows as its domain until an admin names it. Schools whose
// addresses do not end in .edu are added by an admin (school_domains).
import { validEmail } from '../lib/auth.ts';
import { newId } from '../lib/crypto.ts';
import type { UserRow } from '../lib/db.ts';
import names from './us-schools.json';

const NAMES = names as Record<string, string>;

/** A school verification lasts this long; then the student confirms their address again. */
export const VERIFIED_FOR_MS = 366 * 86_400_000;

export interface School { id: string; name: string }

/** Lower case, trimmed, and without a "+tag": a+1@x.edu and a@x.edu are one mailbox. */
export function normaliseSchoolEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  if (!validEmail(email)) return null;
  const at = email.lastIndexOf('@');
  const local = email.slice(0, at).replace(/\+.*$/, '');
  return local ? `${local}@${email.slice(at + 1)}` : null;
}

// Addresses schools give to people who have left, or who were never students there.
const NOT_STUDENTS = new Set(['alumni', 'alum', 'alumnae', 'alumnus', 'alums', 'retiree', 'retirees', 'emeriti', 'emeritus']);

/** The domain and each parent, most specific first: a.b.edu -> ["a.b.edu", "b.edu"]. */
export function candidateDomains(domain: string): string[] {
  const labels = domain.split('.');
  const out: string[] = [];
  for (let i = 0; i <= labels.length - 2; i++) out.push(labels.slice(i).join('.'));
  return out;
}

export type DomainCheck =
  | { ok: true; domain: string; candidates: string[] }
  | { ok: false; reason: 'alumni' };

/** Looks at the part after the @. Refuses alumni addresses; everything else goes on to the school lookup. */
export function checkDomain(email: string): DomainCheck {
  const domain = email.slice(email.lastIndexOf('@') + 1);
  if (domain.split('.').some((label) => NOT_STUDENTS.has(label))) return { ok: false, reason: 'alumni' };
  return { ok: true, domain, candidates: candidateDomains(domain) };
}

/**
 * The school an unlisted .edu domain belongs to: the most specific domain the
 * bundled list knows (umf.maine.edu is its own school), else the last two
 * labels (g.clemson.edu -> clemson.edu). Null when the address is not .edu.
 */
export function eduSchool(candidates: string[]): { domain: string; name: string } | null {
  if (!candidates[0]?.endsWith('.edu')) return null;
  const known = candidates.find((d) => NAMES[d]);
  if (known) return { domain: known, name: NAMES[known] };
  const base = candidates[candidates.length - 1];
  return { domain: base, name: base };
}

export type SchoolMatch =
  | { kind: 'known'; school: School }
  /** A .edu school nobody has verified at yet; its row is made when the code is confirmed. */
  | { kind: 'new'; domain: string; name: string }
  | { kind: 'unknown' };

export async function findSchool(db: D1Database, candidates: string[]): Promise<SchoolMatch> {
  const marks = candidates.map(() => '?').join(', ');
  const { results } = await db.prepare(
    `SELECT d.domain, s.id, s.name FROM school_domains d JOIN schools s ON s.id = d.school_id WHERE d.domain IN (${marks})`,
  ).bind(...candidates).all<{ domain: string; id: string; name: string }>();
  // The most specific domain an admin (or an earlier student) set up wins.
  const hit = candidates.map((d) => results.find((r) => r.domain.toLowerCase() === d)).find(Boolean);
  if (hit) return { kind: 'known', school: { id: hit.id, name: hit.name } };
  const edu = eduSchool(candidates);
  return edu ? { kind: 'new', ...edu } : { kind: 'unknown' };
}

/** Finds the school for a domain, or creates it. Safe when two students do it at once. */
export async function ensureSchool(db: D1Database, domain: string, name: string): Promise<School> {
  const id = newId('sc');
  await db.batch([
    db.prepare('INSERT INTO schools (id, name, created_at) SELECT ?1, ?2, ?3 WHERE NOT EXISTS (SELECT 1 FROM school_domains WHERE domain = ?4)').bind(id, name, Date.now(), domain),
    db.prepare('INSERT OR IGNORE INTO school_domains (domain, school_id) SELECT ?1, ?2 WHERE EXISTS (SELECT 1 FROM schools WHERE id = ?2)').bind(domain, id),
  ]);
  const row = await db.prepare('SELECT s.id, s.name FROM school_domains d JOIN schools s ON s.id = d.school_id WHERE d.domain = ?').bind(domain).first<School>();
  return row!;
}

/* ---------- names ---------- */

// Letters (any alphabet), then letters, spaces, hyphens, apostrophes and full stops.
const NAME = /^\p{L}[\p{L}\p{M}' .\-’]{0,39}$/u;

/** A first or last name as typed, tidied. Null when it is not a plausible name. */
export function cleanName(raw: unknown): string | null {
  const name = String(raw ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
  return NAME.test(name) ? name : null;
}

/** What other students see: "Maya T." */
export function displayName(first: string | null | undefined, last: string | null | undefined): string {
  const f = (first ?? '').trim();
  const initial = [...(last ?? '').trim()][0];
  if (!f) return 'A student';
  return initial ? `${f} ${initial.toUpperCase()}.` : f;
}

/* ---------- who is verified ---------- */

type SchoolFields = Pick<UserRow, 'school_id' | 'school_verified_at'>;

/** Has a confirmed school address that has not lapsed. */
export function isVerified(user: SchoolFields | null | undefined, at = Date.now()): boolean {
  return !!user && !!user.school_id && !!user.school_verified_at && at - user.school_verified_at < VERIFIED_FOR_MS;
}
