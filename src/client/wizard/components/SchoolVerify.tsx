// Confirming a school email address: name and address, then the six-digit
// code we sent there. Used on "Your sites" and (later) when sharing a site.
import { useRef, useState } from 'preact/hooks';
import type { UserInfo } from '../../../shared/api.ts';
import { ApiFail, api, errorText } from '../api.ts';
import { refreshMe, sessionStore } from '../state.ts';
import { Button, Notice, TextField } from './ui.tsx';

/** The stamp a verified student carries: a tick and their school's name. */
export function SchoolBadge({ name, lapsed }: { name: string; lapsed?: boolean }) {
  return (
    <span class={lapsed ? 'school-badge is-lapsed' : 'school-badge'}>
      <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" focusable="false">
        <path d="M3 8.5l3.2 3.2L13 4.8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
      <span>{name}</span>
      <span class="sr-only">{lapsed ? ' (needs confirming again)' : ' (verified)'}</span>
    </span>
  );
}

type Field = 'email' | 'firstName' | 'lastName' | 'code';

function splitName(user: UserInfo | null | undefined): [string, string] {
  if (user?.firstName) return [user.firstName, user.lastName ?? ''];
  const parts = (user?.name ?? '').trim().split(/\s+/).filter(Boolean);
  return [parts[0] ?? '', parts.slice(1).join(' ')];
}

export function SchoolVerify({ onDone, onCancel }: { onDone?: () => void; onCancel?: () => void }) {
  const { user } = sessionStore.use();
  const [guessFirst, guessLast] = splitName(user);
  const [stage, setStage] = useState<'form' | 'code'>('form');
  const [firstName, setFirstName] = useState(guessFirst);
  const [lastName, setLastName] = useState(guessLast);
  const [email, setEmail] = useState(user?.school?.email ?? (user && /\.edu$/i.test(user.email) ? user.email : ''));
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [resent, setResent] = useState(false);
  const codeRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);

  function showError(e: unknown, fallback: Field) {
    const fields = e instanceof ApiFail ? e.errors : undefined;
    if (fields && Object.keys(fields).length) setErrors(fields as Partial<Record<Field, string>>);
    else if (e instanceof ApiFail && e.status < 500 && e.status !== 0 && e.status !== 429) setErrors({ [fallback]: errorText(e) });
    else setProblem(errorText(e));
  }

  async function finished() {
    await refreshMe();
    onDone?.();
  }

  async function start(e?: Event) {
    e?.preventDefault();
    setErrors({});
    setProblem(null);
    const missing: Partial<Record<Field, string>> = {};
    if (!firstName.trim()) missing.firstName = 'Enter your first name.';
    if (!lastName.trim()) missing.lastName = 'Enter your last name.';
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) missing.email = 'Enter your school email address, like you@school.edu.';
    if (Object.keys(missing).length) {
      setErrors(missing);
      return false;
    }
    setBusy(true);
    try {
      const res = await api.schoolStart({ email: email.trim(), firstName: firstName.trim(), lastName: lastName.trim() });
      if (res.verified) {
        await finished();
        return true;
      }
      setDevCode(res.devCode ?? null);
      setStage('code');
      setCode('');
      setTimeout(() => codeRef.current?.focus(), 30);
      return true;
    } catch (err) {
      showError(err, 'email');
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function verify(e: Event) {
    e.preventDefault();
    setErrors({});
    setProblem(null);
    const digits = code.replace(/\D/g, '');
    if (digits.length !== 6) {
      setErrors({ code: 'The code has 6 digits.' });
      return;
    }
    setBusy(true);
    try {
      await api.schoolVerify(digits);
      await finished();
    } catch (err) {
      // "Already linked" is about the address, so go back to it.
      if (err instanceof ApiFail && err.status === 409) {
        setStage('form');
        setErrors({ email: errorText(err) });
      } else showError(err, 'code');
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    setResent(false);
    if (await start()) setResent(true);
  }

  if (stage === 'code') {
    return (
      <form class="school-verify" onSubmit={verify} noValidate>
        <p class="sent-to">We sent a code to <strong>{email.trim().toLowerCase()}</strong>. It works for 10 minutes.</p>
        {devCode && (
          <Notice tone="warn" role="status">
            <p><strong>Dev mode:</strong> your code is <code class="devcode">{devCode}</code> (no email is sent locally).</p>
          </Notice>
        )}
        <TextField
          label="6-digit code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={7}
          value={code}
          onValue={(v) => setCode(v.replace(/[^\d ]/g, ''))}
          error={errors.code}
          inputRef={codeRef}
          required
        />
        {problem && <Notice tone="error"><p>{problem}</p></Notice>}
        <Button type="submit" variant="primary" busy={busy}>Confirm my school</Button>
        <div class="row between small-print">
          <button type="button" class="btn-link" onClick={() => { setStage('form'); setErrors({}); setProblem(null); }}>Use a different address</button>
          <button type="button" class="btn-link" onClick={resend} disabled={busy}>Send a new code</button>
        </div>
        <p class="sr-only" aria-live="polite">{resent ? 'A new code is on its way.' : ''}</p>
        {resent && <p class="hint">A new code is on its way.</p>}
      </form>
    );
  }

  return (
    <form class="school-verify" onSubmit={start} noValidate>
      <div class="grid-2">
        <TextField label="First name" autoComplete="given-name" maxLength={40} value={firstName} onValue={setFirstName} error={errors.firstName} required />
        <TextField label="Last name" autoComplete="family-name" maxLength={40} value={lastName} onValue={setLastName} error={errors.lastName} required />
      </div>
      <p class="hint name-preview" aria-live="polite">
        Other students will see you as <strong>{previewName(firstName, lastName)}</strong>, never your full name or email.
      </p>
      <TextField
        label="School email"
        type="email"
        autoComplete="email"
        inputMode="email"
        placeholder="you@school.edu"
        value={email}
        onValue={setEmail}
        error={errors.email}
        hint="We’ll send a 6-digit code there. You keep signing in with the email you use now."
        required
      />
      {problem && <Notice tone="error"><p>{problem}</p></Notice>}
      <div class="row">
        <Button type="submit" variant="primary" busy={busy}>Send my code</Button>
        {onCancel && <Button variant="ghost" onClick={onCancel}>Cancel</Button>}
      </div>
    </form>
  );
}

function previewName(first: string, last: string): string {
  const f = first.trim();
  const initial = [...last.trim()][0];
  if (!f) return 'First L.';
  return initial ? `${f} ${initial.toUpperCase()}.` : f;
}
