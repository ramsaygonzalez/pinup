// Small building blocks shared by every screen: page frame, logo, steps,
// fields, buttons, notices.
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ComponentChildren } from 'preact';
import { createContext } from 'preact';
import { useContext, useEffect, useId, useRef } from 'preact/hooks';
import { hasNavigated, linkClick } from '../router.ts';
import { cx } from '../util.ts';

/* ---------- logo & header ---------- */

export function Logo({ href = '/' }: { href?: string }) {
  return (
    <a class="logo" href={href} aria-label="Wallspace home">
      <span class="logo-pin" aria-hidden="true" />
      <span class="logo-word">Wallspace</span>
    </a>
  );
}

export function TopBar({ children }: { children?: ComponentChildren }) {
  return (
    <header class="topbar">
      <Logo />
      <div class="topbar-end">{children}</div>
    </header>
  );
}

/* ---------- a screen: sets the title and moves focus to its heading ---------- */

export function useScreen(title: string) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    document.title = `${title} · Wallspace`;
  }, [title]);
  useEffect(() => {
    if (hasNavigated()) ref.current?.focus({ preventScroll: true });
  }, []);
  return ref;
}

/* ---------- onboarding step indicator ---------- */

export const STEPS = ['Sign in', 'About you', 'Résumé', 'Your work', 'Build'] as const;

export function Steps({ current }: { current: number }) {
  return (
    <nav class="steps" aria-label="Progress">
      <ol>
        {STEPS.map((label, i) => (
          <li key={label} class={cx('step', i < current && 'is-done', i === current && 'is-current')} aria-current={i === current ? 'step' : undefined}>
            <span class="step-dot" aria-hidden="true">{i < current ? '✓' : i + 1}</span>
            <span class="step-label">
              {label}
              <span class="sr-only">{i < current ? ' (done)' : i === current ? ' (current step)' : ''}</span>
            </span>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/* ---------- pinned card ---------- */

export function Card({ children, tilt, pin = true, class: className, as: As = 'section', id, label }: {
  children: ComponentChildren;
  tilt?: 'left' | 'right';
  pin?: boolean | 'red' | 'blue' | 'ink';
  class?: string;
  as?: 'section' | 'div' | 'article' | 'li';
  id?: string;
  /** aria-label, for a section that has no heading. */
  label?: string;
}) {
  const color = pin === true ? 'red' : pin;
  const Tag = As as 'div';
  return (
    <Tag class={cx('card', tilt && `tilt-${tilt}`, className)} id={id} aria-label={label}>
      {color && <span class={`pin pin-${color}`} aria-hidden="true" />}
      {children}
    </Tag>
  );
}

/* ---------- form fields ---------- */

const FieldErrors = createContext<Record<string, string> | undefined>(undefined);
export const FieldErrorsProvider = FieldErrors.Provider;
/** The server's message for a content path such as "projects.0.title", if any. */
export const useFieldError = (path?: string) => {
  const errors = useContext(FieldErrors);
  return path && errors ? errors[path] : undefined;
};

interface FieldProps {
  label: string;
  hint?: ComponentChildren;
  error?: string;
  /** Content path, so a server error for it shows here. */
  path?: string;
  optional?: boolean;
  class?: string;
  children: (ids: { id: string; describedBy: string | undefined; invalid: boolean }) => ComponentChildren;
}

export function Field({ label, hint, error, path, optional, class: className, children }: FieldProps) {
  const id = useId();
  const serverError = useFieldError(path);
  const err = error || serverError;
  const describedBy = [hint ? `${id}-hint` : '', err ? `${id}-err` : ''].filter(Boolean).join(' ') || undefined;
  return (
    <div class={cx('field', err && 'has-error', className)}>
      <label for={id}>
        {label}
        {optional && <span class="optional"> (optional)</span>}
      </label>
      {hint && <p class="hint" id={`${id}-hint`}>{hint}</p>}
      {children({ id, describedBy, invalid: !!err })}
      {err && <p class="field-error" id={`${id}-err`}>{err}</p>}
    </div>
  );
}

type TextProps = Omit<FieldProps, 'children'> & {
  value: string;
  onValue: (v: string) => void;
  type?: string;
  placeholder?: string;
  maxLength?: number;
  autoComplete?: string;
  inputMode?: string;
  required?: boolean;
  multiline?: boolean | number;
  inputRef?: { current: HTMLInputElement | HTMLTextAreaElement | null };
  autoFocus?: boolean;
  onBlur?: () => void;
};

export function TextField({ value, onValue, type = 'text', placeholder, maxLength, autoComplete, inputMode, required, multiline, inputRef, autoFocus, onBlur, ...field }: TextProps) {
  return (
    <Field {...field}>
      {({ id, describedBy, invalid }) =>
        multiline ? (
          <textarea
            id={id}
            ref={inputRef as { current: HTMLTextAreaElement | null }}
            value={value}
            rows={typeof multiline === 'number' ? multiline : 4}
            placeholder={placeholder}
            maxLength={maxLength}
            required={required}
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
            onInput={(e) => onValue(e.currentTarget.value)}
            onBlur={onBlur}
          />
        ) : (
          <input
            id={id}
            ref={inputRef as { current: HTMLInputElement | null }}
            type={type as 'text'}
            value={value}
            placeholder={placeholder}
            maxLength={maxLength}
            autoComplete={autoComplete}
            inputMode={inputMode}
            required={required}
            autoFocus={autoFocus}
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
            onInput={(e) => onValue(e.currentTarget.value)}
            onBlur={onBlur}
          />
        )
      }
    </Field>
  );
}

export function SelectField<T extends string>({ value, onValue, options, ...field }: Omit<FieldProps, 'children'> & {
  value: T;
  onValue: (v: T) => void;
  options: readonly { value: T; label: string }[];
}) {
  return (
    <Field {...field}>
      {({ id, describedBy }) => (
        <select id={id} value={value} aria-describedby={describedBy} onChange={(e) => onValue(e.currentTarget.value as T)}>
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      )}
    </Field>
  );
}

export function Checkbox({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  const id = useId();
  return (
    <div class="check">
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.currentTarget.checked)} aria-describedby={hint ? `${id}-hint` : undefined} />
      <label for={id}>{label}</label>
      {hint && <p class="hint" id={`${id}-hint`}>{hint}</p>}
    </div>
  );
}

/* ---------- buttons & links ---------- */

type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type' | 'size'> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'link';
  size?: 'small' | 'normal' | 'large';
  busy?: boolean;
  type?: 'button' | 'submit';
  disabled?: boolean;
};

export function Button({ variant = 'secondary', size = 'normal', busy, class: className, children, type = 'button', disabled, ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      class={cx('btn', `btn-${variant}`, size !== 'normal' && `btn-${size}`, busy && 'is-busy', className as string)}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...rest}
    >
      {busy && <span class="spinner" aria-hidden="true" />}
      {children}
    </button>
  );
}

/** A link inside the app (no page reload). */
export function Link({ href, children, class: className, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  return (
    <a href={href} class={className as string} onClick={(e) => linkClick(e as unknown as MouseEvent, href)} {...rest}>
      {children}
    </a>
  );
}

/* ---------- notices ---------- */

export function Notice({ tone = 'info', children, title, role }: { tone?: 'info' | 'error' | 'success' | 'warn'; children?: ComponentChildren; title?: string; role?: 'alert' | 'status' }) {
  return (
    <div class={cx('notice', `notice-${tone}`)} role={role ?? (tone === 'error' ? 'alert' : undefined)}>
      {title && <p class="notice-title">{title}</p>}
      {children}
    </div>
  );
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <div class="loading" role="status">
      <span class="spinner spinner-lg" aria-hidden="true" />
      <span class="sr-only">{label}</span>
    </div>
  );
}

/** A full page "loading" frame. */
export function LoadingPage({ label }: { label?: string }) {
  return (
    <div class="page">
      <TopBar />
      <main class="main" id="main">
        <Spinner label={label} />
      </main>
    </div>
  );
}

/** Collapsible section built on <details>, so it works with keyboards and screen readers. */
export function Section({ title, summary, open, children, id }: { title: string; summary?: ComponentChildren; open?: boolean; children: ComponentChildren; id?: string }) {
  return (
    <details class="section" open={open} id={id}>
      <summary>
        <span class="section-title">{title}</span>
        {summary && <span class="section-summary">{summary}</span>}
      </summary>
      <div class="section-body">{children}</div>
    </details>
  );
}
