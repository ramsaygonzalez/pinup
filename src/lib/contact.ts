// Contact-form rules for student sites. Free of Cloudflare APIs so it can be unit tested.
import { escapeHtml } from './email.ts';

export interface Submission { name: string; email: string; topic: string; message: string }

export type Parsed =
  | { ok: true; value: Submission }
  | { ok: false; spam: true }
  | { ok: false; spam: false; errors: Record<string, string> };

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const EMAIL = /^[^\s@<>()[\]\\,;:"]+@(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,}$/;

const text = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.replace(CONTROL, '').trim().slice(0, max) : '';
const oneLine = (value: string): string => value.replace(/\s*[\r\n]+\s*/g, ' ');

/** Checks a submission. Bots are caught by the hidden field and by impossibly fast sends. */
export function parseSubmission(input: Record<string, unknown>, topics: string[], ownerFirstName: string): Parsed {
  if (text(input.company, 200) !== '') return { ok: false, spam: true };
  const elapsed = Number(input.t);
  if (input.t !== undefined && input.t !== '' && Number.isFinite(elapsed) && elapsed < 1500) return { ok: false, spam: true };

  const name = oneLine(text(input.name, 120));
  const email = oneLine(text(input.email, 254));
  const message = text(input.message, 5000);
  const asked = oneLine(text(input.topic, 80));
  const topic = topics.includes(asked) ? asked : topics[topics.length - 1] ?? 'A message';

  const errors: Record<string, string> = {};
  if (!name) errors.name = 'Please add your name.';
  if (!EMAIL.test(email) || email.includes('..')) errors.email = `Please add an email address ${ownerFirstName} can reply to.`;
  if (message.length < 10) errors.message = 'Please write a short message (at least 10 characters).';
  if (Object.keys(errors).length) return { ok: false, spam: false, errors };
  return { ok: true, value: { name, email, topic, message } };
}

/** The email the student receives. Replying to it answers the sender. */
export function buildContactEmail(s: Submission, siteName: string, brand: string): { subject: string; text: string; html: string } {
  const subject = `${siteName}: ${s.topic.toLowerCase()} · ${s.name}`.slice(0, 180);
  const footer = `Sent from the contact form on ${siteName} (made with ${brand}). Reply to this email to answer ${s.name}.`;
  const text = [`From: ${s.name} <${s.email}>`, `About: ${s.topic}`, '', s.message, '', '--', footer].join('\n');
  const html =
    `<p><strong>From:</strong> ${escapeHtml(s.name)} &lt;${escapeHtml(s.email)}&gt;<br>` +
    `<strong>About:</strong> ${escapeHtml(s.topic)}</p>` +
    `<p style="white-space:pre-wrap">${escapeHtml(s.message)}</p>` +
    `<hr><p style="color:#666;font-size:13px">${escapeHtml(footer)}</p>`;
  return { subject, text, html };
}
