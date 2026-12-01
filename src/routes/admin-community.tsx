// Admin → Community: reports from students, portfolios taken out of the
// Community, and people banned from it.
import { Hono } from 'hono';
import { HOLD_LABELS, HOLD_REASONS, screenComment, type HoldReason } from '../ai/screen.ts';
import * as cm from '../community/comments.ts';
import * as cdb from '../community/db.ts';
import { displayName } from '../community/schools.ts';
import { banHash } from '../community/verify.ts';
import type { AppEnv, Ctx } from '../lib/auth.ts';
import * as db from '../lib/db.ts';
import { sendMail } from '../lib/email.ts';
import { Action, back, checkPost, csrfToken, dateTime, int, MESSAGES, Shell } from './admin-kit.tsx';
import { pageResponse } from './brand.tsx';

export const communityAdmin = new Hono<AppEnv>();

Object.assign(MESSAGES, {
  'report-dismissed': 'Report dismissed. Nothing was changed.',
  'portfolio-removed': 'Portfolio taken out of Community. Its owner has been emailed.',
  'portfolio-restored': 'Portfolio put back. Its owner can share it again.',
  'student-banned': 'Student banned from Community. Their portfolio no longer shows, and they have been emailed.',
  'student-unbanned': 'Ban lifted.',
  'no-report': 'That report has already been dealt with.',
  'comment-approved': 'Comment approved. It now shows (or waits for the owner, if they approve comments first).',
  'comment-removed': 'Comment removed.',
  'no-comment': 'That comment has already been dealt with.',
});

const TO = '/admin/community';
const reasonLabel = (id: string) => cdb.REPORT_REASONS.find((r) => r.id === id)?.label ?? id;

interface Snapshot { ownerId?: string; ownerEmail?: string; ownerName?: string; school?: string | null; visibility?: string; body?: string }
const snapshotOf = (r: cdb.ReportRow): Snapshot => {
  try { return JSON.parse(r.snapshot ?? '{}') as Snapshot; } catch { return {}; }
};

communityAdmin.get('/', async (c) => {
  const [reports, lists, held, token] = await Promise.all([cdb.openReports(c.env.DB), cdb.moderationLists(c.env.DB), cdb.heldComments(c.env.DB), csrfToken(c)]);
  const stat = (label: string, value: string | number) => <div class="stat"><p class="label">{label}</p><b>{value}</b></div>;
  return pageResponse(
    <Shell c={c} title="Community" current="/admin/community">
      <div class="stats" style="margin-top:18px">
        {stat('Verified students', int(lists.verified))}
        {stat('Shared portfolios', int(lists.shared))}
        {stat('Comments to check', int(held.length))}
        {stat('Open reports', int(reports.length))}
        {stat('Banned', int(lists.banned.length))}
      </div>

      <h2>Try the screening</h2>
      <p class="muted" style="margin-bottom:10px;max-width:70ch">Type a comment to see what Wallspace AI would do with it. Nothing is posted. Use it to check the AI is switched on: a friendly sentence about someone’s work should come back “fine to show”.</p>
      {screenResult(c)}
      <form method="post" action="/admin/community/screen-test" class="admin-form">
        <input type="hidden" name="_csrf" value={token} />
        <label>A comment <input name="text" required maxlength={1200} style="width:52ch" placeholder="The grid on your second project is really clear." /></label>
        <button class="mini" type="submit">Check it</button>
      </form>

      <h2>Comments held by Wallspace AI ({held.length})</h2>
      <p class="muted" style="margin-bottom:12px;max-width:70ch">Nobody but the author can see these. Approve the ones that are fine; remove the rest. The portfolio’s owner only sees that a comment is being checked, never its text.</p>
      {!held.length ? <p class="empty">Nothing waiting.</p> : (
        <div class="table-wrap">
          <table class="data">
            <thead><tr><th>When</th><th>Comment</th><th>Why it was held</th><th>From</th><th>On</th><th>Actions</th></tr></thead>
            <tbody>
              {held.map((h) => {
                const base = `/admin/community/comments/${encodeURIComponent(h.id)}`;
                return (
                  <tr>
                    <td class="mono">{dateTime(h.created_at)}</td>
                    <td style="max-width:44ch;white-space:pre-wrap">{h.body}</td>
                    <td>{HOLD_LABELS[h.held_reason as HoldReason] ?? h.held_reason ?? '—'}</td>
                    <td>{displayName(h.author_first, h.author_last)}<div class="muted">{h.author_email ?? '—'}</div></td>
                    <td><a href={`/community/p/${encodeURIComponent(h.site_id)}`}>{displayName(h.owner_first, h.owner_last)}’s portfolio</a></td>
                    <td>
                      <div class="actions">
                        <Action action={`${base}/approve`} label="Approve" token={token} />
                        <Action action={`${base}/remove`} label="Remove" token={token} />
                        {h.author_id && <Action action={`${base}/ban`} label="Remove and ban" token={token} danger confirm="Remove this comment and ban its author from Community? They will be emailed." />}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <h2>Open reports ({reports.length})</h2>
      {!reports.length ? <p class="empty">Nothing to look at.</p> : (
        <div class="table-wrap">
          <table class="data">
            <thead><tr><th>When</th><th>About</th><th>Reason</th><th>Reported by</th><th>Actions</th></tr></thead>
            <tbody>
              {reports.map((r) => {
                const s = snapshotOf(r);
                const base = `/admin/community/reports/${encodeURIComponent(r.id)}`;
                return (
                  <tr>
                    <td class="mono">{dateTime(r.created_at)}</td>
                    <td>
                      {r.target_type === 'site' ? 'Portfolio' : 'Comment'} of <strong>{s.ownerName ?? 'someone'}</strong>
                      <div class="muted">{s.ownerEmail ?? '—'}{s.school ? ` · ${s.school}` : ''}</div>
                      {r.site_id ? <a href={`/community/p/${encodeURIComponent(r.site_id)}`}>Open the portfolio</a> : <span class="muted">(since deleted)</span>}
                    </td>
                    <td>{reasonLabel(r.reason)}{r.note && <div class="muted">“{r.note}”</div>}{s.body && <div style="max-width:40ch;white-space:pre-wrap;margin-top:6px">Comment: “{s.body}”</div>}</td>
                    <td>{displayName(r.reporter_first, r.reporter_last)}<div class="muted">{r.reporter_email ?? 'account deleted'}</div></td>
                    <td>
                      <div class="actions">
                        <Action action={`${base}/dismiss`} label="Dismiss" token={token} />
                        {r.target_type === 'comment'
                          ? <Action action={`${base}/remove`} label="Remove comment" token={token} />
                          : r.site_id && <Action action={`${base}/remove`} label="Remove from Community" token={token} confirm="Take this portfolio out of Community? Its owner will be emailed. Their own site is not affected." />}
                        {s.ownerId && <Action action={`${base}/ban`} label="Ban student" token={token} danger confirm="Ban this student from Community? They can no longer browse, share or comment, and they will be emailed." />}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <h2>Removed portfolios ({lists.removed.length})</h2>
      {!lists.removed.length ? <p class="empty">None.</p> : (
        <div class="table-wrap">
          <table class="data">
            <thead><tr><th>Student</th><th>Removed</th><th></th></tr></thead>
            <tbody>
              {lists.removed.map((s) => (
                <tr>
                  <td>{displayName(s.first_name, s.last_name)}<div class="muted">{s.email}</div></td>
                  <td class="mono">{dateTime(s.community_removed_at)}</td>
                  <td><div class="actions"><a class="mini" href={`/community/p/${encodeURIComponent(s.id)}`}>Open</a><Action action={`/admin/community/sites/${encodeURIComponent(s.id)}/restore`} label="Put back" token={token} /></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h2>Banned students ({lists.banned.length})</h2>
      {!lists.banned.length ? <p class="empty">None.</p> : (
        <div class="table-wrap">
          <table class="data">
            <thead><tr><th>Student</th><th>School email</th><th>Banned</th><th></th></tr></thead>
            <tbody>
              {lists.banned.map((u) => (
                <tr>
                  <td>{displayName(u.first_name, u.last_name)}<div class="muted">{u.email}</div></td>
                  <td class="mono">{u.school_email ?? '—'}</td>
                  <td class="mono">{dateTime(u.banned_at)}</td>
                  <td><Action action={`/admin/community/users/${encodeURIComponent(u.id)}/unban`} label="Lift ban" token={token} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Shell>,
    200,
    { 'Cache-Control': 'no-store' },
  );
});

/** The answer to "Try the screening", read back from the address after the form is sent. */
function screenResult(c: Ctx) {
  const verdict = c.req.query('screen');
  if (verdict === 'ok') return <p class="flash" role="status">Fine to show. Wallspace AI read it and cleared it.</p>;
  if (verdict !== 'hold') return null;
  const reason = (HOLD_REASONS as readonly string[]).includes(c.req.query('reason') ?? '') ? (c.req.query('reason') as HoldReason) : 'other';
  const by = c.req.query('by');
  const who = by === 'rules' ? 'the plain rules (the AI was not asked)' : by === 'ai' ? 'Wallspace AI' : 'nobody: the AI could not be reached, so every comment is being held. Check that ANTHROPIC_API_KEY is set and has credit';
  return <p class={by === 'unavailable' ? 'flash err' : 'flash'} role="status">It would be held: {HOLD_LABELS[reason]}. Decided by {who}.</p>;
}

communityAdmin.post('/screen-test', async (c) => {
  const form = await c.req.parseBody();
  if (!(await checkPost(c, form))) return back(c, TO, 'err=refused');
  const text = String(form.text ?? '').trim().slice(0, 1200);
  if (!text) return back(c, TO, 'err=failed');
  const r = await screenComment(c.env, text, null);
  return back(c, TO, r.ok ? 'screen=ok' : `screen=hold&reason=${r.reason}&by=${r.by}`);
});

async function tell(c: Ctx, to: string, subject: string, text: string): Promise<void> {
  await sendMail(c.env, { to, subject, text: `${text}\n\nIf you think this is a mistake, reply to this email and a person will look at it.` });
}

communityAdmin.post('/reports/:id/:action{dismiss|remove|ban}', async (c) => {
  const form = await c.req.parseBody();
  if (!(await checkPost(c, form))) return back(c, TO, 'err=refused');
  const report = await cdb.getReport(c.env.DB, c.req.param('id'));
  if (!report || report.status !== 'open') return back(c, TO, 'err=no-report');
  const admin = c.get('user')!;
  const action = c.req.param('action');
  const brand = c.env.BRAND_NAME;

  if (action === 'dismiss') {
    await cdb.resolveReports(c.env.DB, report, 'dismissed', admin.id);
    return back(c, TO, 'done=report-dismissed');
  }
  const ownerId = snapshotOf(report).ownerId;
  const owner = ownerId ? await db.getUser(c.env.DB, ownerId) : null;
  if (action === 'remove' && report.target_type === 'comment') {
    await cm.setStatus(c.env.DB, report.target_id, 'removed');
    await cdb.resolveReports(c.env.DB, report, 'actioned', admin.id);
    console.log(`Admin ${admin.email} removed comment ${report.target_id}`);
    return back(c, TO, 'done=comment-removed');
  }
  if (action === 'remove') {
    if (!report.site_id) return back(c, TO, 'err=missing');
    await cdb.setRemoved(c.env.DB, report.site_id, true);
    await cdb.resolveReports(c.env.DB, report, 'actioned', admin.id);
    if (owner) await tell(c, owner.email, `Your portfolio was taken out of ${brand} Community`, `The ${brand} team took your portfolio out of Community because it did not follow the Community guidelines. Your own site and your account are not affected.`);
    console.log(`Admin ${admin.email} removed site ${report.site_id} from Community`);
    return back(c, TO, 'done=portfolio-removed');
  }
  if (!owner) return back(c, TO, 'err=missing');
  await cdb.ban(c.env.DB, owner.id, owner.school_email ? await banHash(c, owner.school_email) : null);
  await cdb.resolveReports(c.env.DB, report, 'actioned', admin.id);
  await tell(c, owner.email, `Your account can no longer use ${brand} Community`, `The ${brand} team has removed your access to Community because of a serious or repeated break of the Community guidelines. Your own site is not affected.`);
  console.log(`Admin ${admin.email} banned user ${owner.id} from Community`);
  return back(c, TO, 'done=student-banned');
});

communityAdmin.post('/comments/:id/:action{approve|remove|ban}', async (c) => {
  const form = await c.req.parseBody();
  if (!(await checkPost(c, form))) return back(c, TO, 'err=refused');
  const row = await cm.getComment(c.env.DB, c.req.param('id'));
  if (!row || row.status !== 'review') return back(c, TO, 'err=no-comment');
  const admin = c.get('user')!;
  const action = c.req.param('action');
  if (action === 'approve') {
    // It still goes to the owner first if they asked to approve comments themselves.
    const site = await db.getSite(c.env.DB, row.site_id);
    await cm.setStatus(c.env.DB, row.id, site?.comments_mode === 'approval' && site.user_id !== row.user_id ? 'approval' : 'visible');
    return back(c, TO, 'done=comment-approved');
  }
  await cm.setStatus(c.env.DB, row.id, 'removed', row.held_reason);
  console.log(`Admin ${admin.email} removed held comment ${row.id}`);
  if (action === 'ban' && row.user_id) {
    const author = await db.getUser(c.env.DB, row.user_id);
    if (author) {
      await cdb.ban(c.env.DB, author.id, author.school_email ? await banHash(c, author.school_email) : null);
      await tell(c, author.email, `Your account can no longer use ${c.env.BRAND_NAME} Community`, `The ${c.env.BRAND_NAME} team has removed your access to Community because of a serious or repeated break of the Community guidelines. Your own site is not affected.`);
      console.log(`Admin ${admin.email} banned user ${author.id} from Community`);
      return back(c, TO, 'done=student-banned');
    }
  }
  return back(c, TO, 'done=comment-removed');
});

communityAdmin.post('/sites/:id/restore', async (c) => {
  const form = await c.req.parseBody();
  if (!(await checkPost(c, form))) return back(c, TO, 'err=refused');
  await cdb.setRemoved(c.env.DB, c.req.param('id'), false);
  return back(c, TO, 'done=portfolio-restored');
});

communityAdmin.post('/users/:id/unban', async (c) => {
  const form = await c.req.parseBody();
  if (!(await checkPost(c, form))) return back(c, TO, 'err=refused');
  const user = await db.getUser(c.env.DB, c.req.param('id'));
  if (!user) return back(c, TO, 'err=missing');
  await cdb.unban(c.env.DB, user.id, user.school_email ? await banHash(c, user.school_email) : null);
  return back(c, TO, 'done=student-unbanned');
});
