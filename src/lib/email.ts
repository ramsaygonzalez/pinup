// Sending email through Cloudflare Email Service (the EMAIL binding).
import { adminEmails, isDev, type Env } from '../env.ts';

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html?: string;
  replyTo?: { email: string; name?: string };
  fromName?: string;
  /** Extra headers, e.g. List-Unsubscribe on emails people can switch off. */
  headers?: Record<string, string>;
}

export async function sendMail(env: Env, mail: Mail): Promise<boolean> {
  try {
    await env.EMAIL.send({
      from: { email: env.EMAIL_FROM, name: mail.fromName ?? env.BRAND_NAME },
      to: mail.to,
      ...(mail.replyTo ? { replyTo: mail.replyTo } : {}),
      ...(mail.headers ? { headers: mail.headers } : {}),
      subject: mail.subject,
      text: mail.text,
      html: mail.html ?? textToHtml(mail.text),
    } as never);
    return true;
  } catch (error) {
    const e = error as { code?: string; message?: string };
    console.error('Email failed', mail.subject, e.code, e.message);
    if (isDev(env)) console.log(`[dev] Email to ${mail.to}: ${mail.subject}\n${mail.text}`);
    return false;
  }
}

/** Tells the people in ADMIN_EMAILS about something that needs a look. */
export async function alertAdmins(env: Env, subject: string, text: string): Promise<void> {
  const to = adminEmails(env);
  if (!to.length) {
    console.log(`[admin alert] ${subject}\n${text}`);
    return;
  }
  await Promise.all(to.map((address) => sendMail(env, { to: address, subject: `[${env.BRAND_NAME}] ${subject}`, text })));
}

/** The email a site's owner gets when it is deleted, by them or by the team. */
export function siteDeletedMail(env: Env, site: { slug: string | null; stripe_subscription_id: string | null }, to: string, byTeam: boolean): Mail {
  const what = `${byTeam ? `The ${env.BRAND_NAME} team deleted your site` : 'Your site'}${site.slug ? ` (${site.slug}.${env.SITES_DOMAIN})` : ''}`;
  return {
    to,
    subject: `Your ${env.BRAND_NAME} site was deleted`,
    text: `${what}${byTeam ? ', along with every file you uploaded.' : ' and every file you uploaded have been deleted.'}${site.stripe_subscription_id ? ' Your plan will not renew.' : ''}\n\nIf this was a mistake, reply to this email.`,
  };
}

export const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

function textToHtml(text: string): string {
  const body = text
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
  return `<div style="font:15px/1.5 -apple-system,Segoe UI,Roboto,sans-serif;color:#141414;max-width:560px">${body}</div>`;
}
