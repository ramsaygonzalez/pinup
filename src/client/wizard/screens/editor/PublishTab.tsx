// Publish tab: choose an address and a plan, go live, then manage the live site.
import { useEffect, useRef, useState } from 'preact/hooks';
import { usd, type PlanId } from '../../../../config.ts';
import type { DomainResponse, SlugResponse } from '../../../../shared/api.ts';
import { api, errorText } from '../../api.ts';
import { Button, Card, Notice, Section, TextField } from '../../components/ui.tsx';
import { navigate } from '../../router.ts';
import { refreshMe } from '../../state.ts';
import { copyText, cx, formatDate } from '../../util.ts';
import type { EditorProps } from './Editor.tsx';
import { ShareCard } from './ShareCard.tsx';

const suggestSlug = (name: string) => {
  const s = name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 30);
  return s.length >= 3 ? s : `${s}portfolio`.slice(0, 30);
};

export function PublishTab(props: EditorProps) {
  const { site } = props;
  const published = site.status === 'published';
  const paid = !!site.plan && (site.paidUntil ?? 0) > Date.now();
  return (
    <div class="tab-publish">
      {site.reviewStatus === 'flagged' && (
        <Notice tone="warn" title="We’re taking a quick look">
          <p>Before your site goes live, someone on the Wallspace team checks it. We’ll email you, usually within a day. You can keep editing.</p>
        </Notice>
      )}
      {site.status === 'suspended' && (
        <Notice tone="error" title="Your site is on hold">
          <p>Please email {props.config.supportEmail} and we’ll sort it out.</p>
        </Notice>
      )}
      <ShareCard {...props} />
      <h2 class="h3 publish-heading">{published ? 'Your live site' : 'Put it online for everyone'}</h2>
      {!published && <p class="hint">A public address anyone can open, recruiters included. This is the part you pay for.</p>}
      {published ? <LiveSite {...props} /> : <GoLive {...props} paid={paid} />}
      {paid && props.config.plans.find((p) => p.id === site.plan)?.customDomain && <DomainSection {...props} />}
      {site.plan && <Billing {...props} />}
      <DeleteSite {...props} />
    </div>
  );
}

/* ---------- before publishing ---------- */

function GoLive({ site, content, config, flush, setSite, paid }: EditorProps & { paid: boolean }) {
  const [slug, setSlug] = useState(site.slug ?? suggestSlug(content.person.name || 'portfolio'));
  const [check, setCheck] = useState<SlugResponse | null>(null);
  const [checking, setChecking] = useState(false);
  const [plan, setPlan] = useState<PlanId>(site.plan ?? 'starter');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [slugError, setSlugError] = useState<string | null>(null);

  useEffect(() => {
    const value = slug.trim().toLowerCase();
    setSlugError(null);
    if (!value) { setCheck(null); return; }
    const ctrl = new AbortController();
    setChecking(true);
    const t = setTimeout(() => {
      api.slug(value, site.id, ctrl.signal)
        .then((r) => { setCheck(r); setChecking(false); })
        .catch((e) => { if ((e as Error).name !== 'AbortError') { setCheck(null); setChecking(false); } });
    }, 350);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [slug]);

  const visible = content.projects.filter((p) => !p.hidden).length;

  async function publish() {
    setError(null);
    setBusy(true);
    try {
      if (!(await flush())) throw new Error('Your latest changes did not save. Fix that first, then publish.');
      const res = await api.publish(site.id, { slug: slug.trim().toLowerCase(), plan });
      if (res.checkoutUrl) {
        location.href = res.checkoutUrl;
        return;
      }
      const { site: fresh } = await api.site(site.id);
      setSite(() => fresh);
      void refreshMe().catch(() => {});
    } catch (e) {
      const err = e as { errors?: Record<string, string> };
      if (err.errors?.slug) setSlugError(err.errors.slug);
      setError(errorText(e));
      setBusy(false);
    }
  }

  const ok = check?.available && check.slug === slug.trim().toLowerCase();
  const chosen = config.plans.find((p) => p.id === plan)!;

  return (
    <>
      <Card tilt="left" class="publish-card">
        <h2 class="h3">Your address</h2>
        <TextField
          label="Site address"
          value={slug}
          onValue={(v) => setSlug(v.toLowerCase().replace(/\s+/g, '-'))}
          maxLength={40}
          autoComplete="off"
          error={slugError ?? undefined}
          hint="Letters, numbers and hyphens."
        />
        <p class="address-preview"><span class="address-slug">{slug || 'yourname'}</span>.{config.sitesDomain}</p>
        <p class={cx('slug-status', ok && 'ok', check && !check.available && 'bad')} aria-live="polite">
          {checking ? 'Checking…' : ok ? '✓ That address is free.' : check && !check.available ? check.reason ?? 'That address is not available.' : ''}
          {check?.suggestion && !checking && (
            <>
              {' '}
              <button type="button" class="btn-link" onClick={() => setSlug(check.suggestion!)}>Use {check.suggestion}</button>
            </>
          )}
        </p>
      </Card>

      {paid ? (
        <Card pin="blue" class="publish-card">
          <p>Your <strong>{config.plans.find((p) => p.id === site.plan)?.name}</strong> plan is paid until {formatDate(site.paidUntil!)}.</p>
        </Card>
      ) : (
        <fieldset class="plans">
          <legend class="h3">Choose a plan</legend>
          <p class="hint">Billed yearly. Cancel any time; your site stays up until the year ends.</p>
          <div class="plan-grid">
            {config.plans.map((p) => (
              <label key={p.id} class={cx('plan', plan === p.id && 'is-selected')}>
                <input type="radio" name="plan" value={p.id} checked={plan === p.id} onChange={() => setPlan(p.id)} />
                <span class="plan-name">{p.name}</span>
                <span class="plan-price">{usd(p.yearly)}<span class="per">/year</span></span>
                {p.setup > 0 && <span class="plan-setup">+ {usd(p.setup)} one-time design review</span>}
                <span class="plan-tagline">{p.tagline}</span>
                <ul class="plan-features">{p.features.map((f) => <li key={f}>{f}</li>)}</ul>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      {visible > chosen.maxProjects && !paid && <Notice tone="warn"><p>{chosen.name} shows up to {chosen.maxProjects} projects. You have {visible}. Hide some on the Content tab, or choose a bigger plan.</p></Notice>}
      {error && <Notice tone="error"><p>{error}</p></Notice>}
      <div class="row publish-row">
        <Button variant="primary" size="large" onClick={publish} busy={busy} disabled={!ok || site.status === 'suspended'}>
          {paid ? 'Publish my site' : `Continue to payment: ${usd(chosen.yearly + chosen.setup)}`}
        </Button>
      </div>
      {!paid && config.dev && <p class="small-print">Dev mode: without Stripe keys, publishing skips payment.</p>}
      {!paid && <p class="small-print">You’ll pay on a secure Stripe page, then come straight back here.</p>}
    </>
  );
}

/* ---------- once live ---------- */

function LiveSite({ site, setSite, flush, config }: EditorProps) {
  const [busy, setBusy] = useState<'update' | 'unpublish' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const plan = config.plans.find((p) => p.id === site.plan);

  async function updateLive() {
    setBusy('update');
    setError(null);
    setDone(null);
    try {
      if (!(await flush())) throw new Error('Your latest changes did not save. Fix that first.');
      await api.updateLive(site.id);
      setSite((s) => ({ ...s, unpublishedChanges: false }));
      setDone('Your live site is up to date.');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  async function unpublish() {
    if (!confirm('Take your site offline? Visitors will see a “not found” page until you publish again. Your plan keeps running.')) return;
    setBusy('unpublish');
    setError(null);
    try {
      await api.unpublish(site.id);
      const { site: fresh } = await api.site(site.id);
      setSite(() => fresh);
      void refreshMe().catch(() => {});
    } catch (e) {
      setError(errorText(e));
      setBusy(null);
    }
  }

  return (
    <Card tilt="left" class="publish-card live-card">
      <p class="status status-published">Live</p>
      <h2 class="h3">Your site is live</h2>
      {site.liveUrl && <p class="live-link"><a href={site.liveUrl} target="_blank" rel="noopener">{site.liveUrl.replace(/^https?:\/\//, '')}<span class="sr-only"> (opens in a new tab)</span></a></p>}
      {plan && <p class="hint">{plan.name} plan{site.paidUntil ? `, renews ${formatDate(site.paidUntil)}` : ''}.</p>}
      {site.unpublishedChanges ? (
        <Notice tone="info"><p>You have changes that visitors can’t see yet.</p></Notice>
      ) : (
        <p class="hint">Visitors see your latest version.</p>
      )}
      <div aria-live="polite">{done && <p class="ok">{done}</p>}</div>
      {error && <Notice tone="error"><p>{error}</p></Notice>}
      <div class="row">
        <Button variant="primary" onClick={updateLive} busy={busy === 'update'} disabled={!site.unpublishedChanges || !!busy}>Update live site</Button>
        <Button variant="ghost" onClick={unpublish} busy={busy === 'unpublish'} disabled={!!busy}>Unpublish</Button>
      </div>
    </Card>
  );
}

function DomainSection({ site, setSite }: EditorProps) {
  const [info, setInfo] = useState<DomainResponse | null>(null);
  const [domain, setDomain] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const loaded = useRef(false);

  const current = info ? info.domain : site.customDomain;
  const status = info ? info.status : site.domainStatus;
  const note = info ? info.note : site.domainNote;

  async function refresh() {
    setBusy('refresh');
    setError(null);
    try {
      const r = await api.domain(site.id);
      setInfo(r);
      setSite((s) => ({ ...s, customDomain: r.domain, domainStatus: r.status, domainNote: r.note }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  useEffect(() => {
    if (!loaded.current && site.customDomain && site.domainStatus !== 'none') {
      loaded.current = true;
      void refresh();
    }
  }, []);

  async function submit(mode: 'connect' | 'register') {
    setBusy(mode);
    setError(null);
    try {
      const r = await api.setDomain(site.id, domain.trim(), mode);
      setInfo(r);
      setSite((s) => ({ ...s, customDomain: r.domain, domainStatus: r.status, domainNote: r.note }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (!confirm(`Disconnect ${current}? Your site stays live at its ${'Wallspace'} address.`)) return;
    setBusy('remove');
    setError(null);
    try {
      await api.removeDomain(site.id);
      setInfo({ ok: true, domain: null, status: 'none', note: null, records: [] });
      setSite((s) => ({ ...s, customDomain: null, domainStatus: 'none', domainNote: null }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  async function copy(text: string, key: string) {
    if (await copyText(text)) {
      setCopied(key);
      setTimeout(() => setCopied((c) => (c === key ? null : c)), 2000);
    }
  }

  const STATUS: Record<string, string> = { requested: 'We’re registering it', pending: 'Waiting for DNS', active: 'Connected', error: 'Needs attention', none: 'Not connected' };

  return (
    <Section title="Your own domain" summary={current ? `${current}: ${STATUS[status] ?? status}` : 'Included with your plan'} open={!!current && status !== 'active'}>
      {current ? (
        <>
          <p><strong>{current}</strong> <span class={`status status-domain-${status}`}>{STATUS[status] ?? status}</span></p>
          {note && <p class="hint">{note}</p>}
          {status === 'requested' && <p>Someone on our team is registering it for you. We’ll email you when it’s ready, usually within a day.</p>}
          {info && info.records.length > 0 && (
            <>
              {!note && <p>Add these records where you bought the domain (for example Namecheap, GoDaddy or Squarespace). Changes can take up to a few hours.</p>}
              <div class="table-wrap">
                <table class="dns">
                  <thead><tr><th scope="col">Type</th><th scope="col">Name</th><th scope="col">Value</th></tr></thead>
                  <tbody>
                    {info.records.map((r, i) => (
                      <tr key={i}>
                        <td>{r.type}</td>
                        <td>
                          <code>{r.name}</code>
                          <button type="button" class="copy" onClick={() => copy(r.name, `n${i}`)} aria-label={`Copy name ${r.name}`}>{copied === `n${i}` ? 'Copied' : 'Copy'}</button>
                        </td>
                        <td>
                          <code>{r.value}</code>
                          <button type="button" class="copy" onClick={() => copy(r.value, `v${i}`)} aria-label={`Copy value ${r.value}`}>{copied === `v${i}` ? 'Copied' : 'Copy'}</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          <p class="sr-only" aria-live="polite">{copied ? 'Copied.' : ''}</p>
          {error && <Notice tone="error"><p>{error}</p></Notice>}
          <div class="row">
            <Button onClick={refresh} busy={busy === 'refresh'} disabled={!!busy}>Check again</Button>
            <Button variant="ghost" onClick={remove} busy={busy === 'remove'} disabled={!!busy}>Disconnect</Button>
          </div>
        </>
      ) : (
        <>
          <p>Use your own address, like <strong>yourname.com</strong>. The first year of a new domain is included.</p>
          <TextField label="Domain" value={domain} onValue={setDomain} placeholder="yourname.com" autoComplete="off" />
          {error && <Notice tone="error"><p>{error}</p></Notice>}
          <div class="row">
            <Button variant="primary" onClick={() => submit('connect')} busy={busy === 'connect'} disabled={!domain.trim() || !!busy}>I own it: connect it</Button>
            <Button onClick={() => submit('register')} busy={busy === 'register'} disabled={!domain.trim() || !!busy}>Register it for me</Button>
          </div>
          <p class="hint">“Register it for me” asks our team to buy it in your name. We’ll check it’s available and email you.</p>
        </>
      )}
    </Section>
  );
}

function Billing({ site }: EditorProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function open() {
    setBusy(true);
    setError(null);
    try {
      const { url } = await api.billing(site.id);
      location.href = url;
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }
  return (
    <Section title="Billing" summary={site.paidUntil ? `Paid until ${formatDate(site.paidUntil)}` : undefined}>
      <p>Change your card, download receipts or cancel on Stripe’s billing page.</p>
      {error && <Notice tone="error"><p>{error}</p></Notice>}
      <Button onClick={open} busy={busy}>Open billing</Button>
    </Section>
  );
}

function DeleteSite({ site }: EditorProps) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const word = 'delete';
  async function del() {
    setBusy(true);
    setError(null);
    try {
      await api.deleteSite(site.id);
      await refreshMe().catch(() => {});
      navigate('/app');
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }
  return (
    <Section title="Delete this site">
      <p>This deletes your site and every file you uploaded. It can’t be undone.{site.plan ? ' Your plan won’t renew.' : ''}</p>
      <TextField label={`Type “${word}” to confirm`} value={typed} onValue={setTyped} autoComplete="off" />
      {error && <Notice tone="error"><p>{error}</p></Notice>}
      <Button variant="danger" onClick={del} busy={busy} disabled={typed.trim().toLowerCase() !== word}>Delete my site</Button>
    </Section>
  );
}
