// Sign in with an emailed 6-digit code. New and returning students use the same screen.
import { useRef, useState } from 'preact/hooks';
import { api, errorText } from '../api.ts';
import { Button, Card, Notice, Steps, TextField, TopBar, useScreen } from '../components/ui.tsx';
import { navigate } from '../router.ts';
import { configStore, refreshMe, takeReturn } from '../state.ts';

export function SignIn({ onboarding }: { onboarding: boolean }) {
  const config = configStore.use();
  const [stage, setStage] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [devCode, setDevCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field?: 'email' | 'code'; text: string } | null>(null);
  const [resent, setResent] = useState(false);
  const codeRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const h1 = useScreen(onboarding ? 'Get started' : 'Sign in');

  async function start(e?: Event) {
    e?.preventDefault();
    setError(null);
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      setError({ field: 'email', text: 'Enter your email address, like you@school.edu.' });
      return;
    }
    setBusy(true);
    try {
      const res = await api.authStart(email.trim());
      setDevCode(res.devCode ?? null);
      setStage('code');
      setCode('');
      setTimeout(() => codeRef.current?.focus(), 30);
    } catch (err) {
      setError({ field: 'email', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  }

  async function verify(e: Event) {
    e.preventDefault();
    setError(null);
    const digits = code.replace(/\D/g, '');
    if (digits.length !== 6) {
      setError({ field: 'code', text: 'The code has 6 digits.' });
      return;
    }
    setBusy(true);
    try {
      await api.authVerify(email.trim(), digits, name.trim() || undefined);
      await refreshMe();
      const back = takeReturn();
      if (back) navigate(back, { replace: true });
      // Otherwise the current address now renders for a signed-in student.
    } catch (err) {
      setError({ field: 'code', text: errorText(err) });
      setBusy(false);
    }
  }

  async function resend() {
    setResent(false);
    await start();
    setResent(true);
  }

  return (
    <div class="page">
      <TopBar />
      <main class="main narrow" id="main">
        {onboarding && <Steps current={0} />}
        <div class="intro">
          <h1 ref={h1} tabIndex={-1}>{onboarding ? 'Let’s get your work on the wall.' : 'Welcome back.'}</h1>
          <p class="lead">
            {onboarding
              ? 'Upload your résumé and your projects. Wallspace AI writes and designs a portfolio site that looks like you. Free to build and preview.'
              : 'Sign in with your email. We’ll send you a code. No password needed.'}
          </p>
        </div>

        <Card tilt="left" class="form-card">
          {stage === 'email' ? (
            <form onSubmit={start} noValidate>
              <TextField
                label="Your email"
                type="email"
                autoComplete="email"
                inputMode="email"
                value={email}
                onValue={setEmail}
                error={error?.field === 'email' ? error.text : undefined}
                hint="We’ll email you a 6-digit code to sign in."
                required
                autoFocus
              />
              <Button type="submit" variant="primary" size="large" busy={busy} class="full">Send my code</Button>
            </form>
          ) : (
            <form onSubmit={verify} noValidate>
              <p class="sent-to">We sent a code to <strong>{email.trim()}</strong>. It works for {10} minutes.</p>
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
                error={error?.field === 'code' ? error.text : undefined}
                inputRef={codeRef}
                required
              />
              <TextField label="Your name" optional autoComplete="name" value={name} onValue={setName} hint="So we know what to call you." />
              <Button type="submit" variant="primary" size="large" busy={busy} class="full">Sign in</Button>
              <div class="row between small-print">
                <button type="button" class="btn-link" onClick={() => { setStage('email'); setError(null); }}>Use a different email</button>
                <button type="button" class="btn-link" onClick={resend} disabled={busy}>Send a new code</button>
              </div>
              <p class="sr-only" aria-live="polite">{resent ? 'A new code is on its way.' : ''}</p>
              {resent && <p class="hint">A new code is on its way.</p>}
            </form>
          )}
        </Card>
        {config && (
          <p class="small-print center">
            Trouble signing in? Email <a href={`mailto:${config.supportEmail}`}>{config.supportEmail}</a>.
          </p>
        )}
      </main>
    </div>
  );
}
