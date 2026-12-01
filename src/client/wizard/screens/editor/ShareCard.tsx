// Publish tab → Share with Wallspace Community: who can see this portfolio
// (nobody, my school, every verified student), what field it is in, and
// whether contact details show. Each change saves at once.
import { useState } from 'preact/hooks';
import { DISCIPLINES } from '../../../../community/disciplines.ts';
import type { Sharing } from '../../../../shared/api.ts';
import { api, errorText } from '../../api.ts';
import { SchoolBadge, SchoolVerify } from '../../components/SchoolVerify.tsx';
import { Card, Checkbox, Notice, SelectField } from '../../components/ui.tsx';
import { sessionStore } from '../../state.ts';
import { cx } from '../../util.ts';
import type { EditorProps } from './Editor.tsx';

type Visibility = Sharing['visibility'];

export function ShareCard({ site, setSite, flush }: EditorProps) {
  const { user } = sessionStore.use();
  const sharing = site.sharing;
  const [discipline, setDiscipline] = useState(sharing.discipline ?? sharing.suggestedDiscipline);
  const [agreed, setAgreed] = useState(sharing.joined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState('');
  // What the student just chose, shown at once while it saves (and put back if saving fails).
  const [pending, setPending] = useState<Partial<Pick<Sharing, 'visibility' | 'showContact'>>>({});
  const visibility = pending.visibility ?? sharing.visibility;
  const showContact = pending.showContact ?? sharing.showContact;
  const school = user?.school && !user.school.lapsed ? user.school : null;
  const shared = sharing.visibility !== 'private';

  async function save(change: Partial<Pick<Sharing, 'visibility' | 'showContact' | 'discipline'>>, said: string) {
    setError(null);
    setSaved('');
    const next = { visibility: sharing.visibility, showContact: sharing.showContact, discipline, ...change };
    if (next.visibility !== 'private' && !sharing.joined && !agreed) {
      setError('Tick the box to accept the Community guidelines first.');
      return;
    }
    setBusy(true);
    setPending({ visibility: change.visibility, showContact: change.showContact });
    try {
      // Classmates see the latest saved draft, so save anything still waiting first.
      if (next.visibility !== 'private' && !(await flush())) throw new Error('Your latest changes did not save. Fix that first, then share.');
      const res = await api.setSharing(site.id, { ...next, agree: agreed || undefined });
      setSite((s) => ({ ...s, sharing: res.sharing }));
      setSaved(said);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setPending({});
      setBusy(false);
    }
  }

  const options: { value: Visibility; title: string; text: string }[] = [
    { value: 'private', title: 'Not shared', text: 'Only you can see it.' },
    { value: 'school', title: 'My school', text: school ? `Verified students at ${school.name}.` : 'Verified students at your school.' },
    { value: 'everyone', title: 'Everyone', text: 'Every verified student on Wallspace.' },
  ];
  const said: Record<Visibility, string> = {
    private: 'Your portfolio is no longer shared.',
    school: 'Shared with your school.',
    everyone: 'Shared with every verified student.',
  };

  return (
    <Card pin="blue" class="share-card" id="share">
      <p class="label">Wallspace Community</p>
      <h2 class="h3">Share your portfolio for feedback</h2>
      <p class="hint">Free, whether or not your site is published. Only signed-in students with a confirmed school email can see shared work.</p>

      {!school ? (
        <div class="share-verify">
          <p><strong>First, confirm your school email.</strong> It gives you a school badge and lets you into Community.</p>
          <SchoolVerify />
        </div>
      ) : (
        <>
          <p class="share-as">You appear as <strong>{user?.displayName}</strong> <SchoolBadge name={school.name} /></p>
          {sharing.blocked && <Notice tone="warn"><p>{sharing.blocked}</p></Notice>}
          <fieldset class="plans share-options" disabled={!!sharing.blocked && !shared}>
            <legend class="label-text">Who can see it</legend>
            <div class="plan-grid">
              {options.map((o) => (
                <label key={o.value} class={cx('plan', visibility === o.value && 'is-selected')}>
                  <input type="radio" name="visibility" value={o.value} checked={visibility === o.value} onChange={() => void save({ visibility: o.value }, said[o.value])} />
                  <span class="plan-name">{o.title}</span>
                  <span class="plan-tagline">{o.text}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <SelectField
            label="Your field"
            hint="So students can find work like yours on the Wall."
            value={discipline}
            onValue={(v) => { setDiscipline(v); if (shared) void save({ discipline: v }, 'Saved.'); }}
            options={DISCIPLINES.map((d) => ({ value: d.id as string, label: d.label }))}
          />
          <Checkbox
            checked={showContact}
            onChange={(v) => void save({ showContact: v }, v ? 'Your email and links now show in Community.' : 'Your email and links are hidden in Community.')}
            label="Show my email and links to other students"
            hint="Off by default. Your contact form and résumé download are never shown in Community."
          />
          {!sharing.joined && (
            <Checkbox
              checked={agreed}
              onChange={setAgreed}
              label="I’ve read the Community guidelines and will follow them"
              hint="Be kind and specific, share only your own work, keep personal details out."
            />
          )}
          {!sharing.joined && <p class="hint"><a href="/community/guidelines" target="_blank" rel="noopener">Read the guidelines</a> (opens in a new tab).</p>}

          {error && <Notice tone="error"><p>{error}</p></Notice>}
          <p class="share-status" role="status" aria-live="polite">{busy ? 'Saving…' : saved}</p>

          {shared && !sharing.drafted && <Notice tone="info"><p>Your portfolio will appear on the Wall as soon as your site is drafted.</p></Notice>}
          {sharing.drafted && (
            <p class="share-links">
              <a href={sharing.communityUrl} target="_blank" rel="noopener">{shared ? 'See what classmates see' : 'See what classmates would see'}</a>
              {' · '}
              <a href="/community" target="_blank" rel="noopener">Open the Wall</a>
            </p>
          )}
          <p class="small-print">Classmates see your latest saved draft, with your name as you wrote it. Change this any time; it takes effect at once.</p>
        </>
      )}
    </Card>
  );
}
