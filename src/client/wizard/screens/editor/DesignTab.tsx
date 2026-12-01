// Design tab: why the site looks the way it does, plus every knob to change it.
import { useEffect, useId, useMemo, useRef, useState } from 'preact/hooks';
import { contrast, defaultDesign, fontFaceCss, type Design } from '../../../../content/design.ts';
import { api, errorText } from '../../api.ts';
import { Button, Card, Checkbox, Notice, Section, SelectField, TextField } from '../../components/ui.tsx';
import { saveDirection } from '../../state.ts';
import { cx, plural } from '../../util.ts';
import type { EditorProps } from './Editor.tsx';
import { COLOR_LABELS, LAYOUT_LABELS, optionsFor, TYPE_LABELS } from './options.ts';

type ColorKey = keyof Design['colors'];
const COLOR_KEYS: ColorKey[] = ['background', 'surface', 'text', 'accent'];

/** Adds @font-face rules for every font the panel shows, once. */
function useFontFaces(pairings: Design['fonts'][], current: Design['fonts']) {
  useEffect(() => {
    const rules = new Set<string>();
    for (const fonts of [...pairings, current]) {
      for (const r of fontFaceCss({ ...defaultDesign(), fonts }).split('}')) if (r.trim()) rules.add(`${r}}`);
    }
    let el = document.getElementById('wallspace-design-fonts') as HTMLStyleElement | null;
    if (!el) {
      el = document.createElement('style');
      el.id = 'wallspace-design-fonts';
      document.head.append(el);
    }
    const have = new Set((el.textContent ?? '').split('\n'));
    const add = [...rules].filter((r) => !have.has(r));
    if (add.length) el.textContent = [...have, ...add].filter(Boolean).join('\n');
  }, [current.display, current.body, current.label]);
}

export function DesignTab({ site, content, update, flush, config, startJob }: EditorProps) {
  const d = content.design;
  const fontsById = useMemo(() => new Map(config.fonts.map((f) => [f.id, f])), [config]);
  const family = (id: string) => fontsById.get(id)?.family ?? id;
  const css = (id: string) => `'${family(id)}', system-ui, sans-serif`;
  useFontFaces(config.designOptions.pairings, d.fonts);

  const [undo, setUndo] = useState<Design | null>(null);
  const [shuffling, setShuffling] = useState(false);
  const [shuffleError, setShuffleError] = useState<string | null>(null);
  const [direction, setDirection] = useState('');
  const [redesigning, setRedesigning] = useState(false);
  const [redesignError, setRedesignError] = useState<string | null>(null);
  const [colorTarget, setColorTarget] = useState<ColorKey>('accent');
  const [announce, setAnnounce] = useState('');
  const [jobNoticeHidden, setJobNoticeHidden] = useState(false);

  // Colours worth offering: the drafted design's, anything seen since (shuffles, undo),
  // then colours sampled from the student's own images.
  const palette = useRef<string[]>([]);
  for (const c of Object.values(d.colors)) if (!palette.current.includes(c.toLowerCase())) palette.current.push(c.toLowerCase());
  if (undo) for (const c of Object.values(undo.colors)) if (!palette.current.includes(c.toLowerCase())) palette.current.push(c.toLowerCase());
  const fromWork = [...new Set(site.assets.flatMap((a) => a.colors ?? []).map((c) => c.toLowerCase()))].filter((c) => !palette.current.includes(c));
  const swatches = [...palette.current.slice(-8), ...fromWork.slice(0, 16 - Math.min(8, palette.current.length))];

  const set = (change: (x: Design) => void) => update((c) => change(c.design));

  async function shuffle() {
    setShuffling(true);
    setShuffleError(null);
    try {
      const { design } = await api.shuffle(site.id);
      setUndo(structuredClone(d));
      update((c) => { c.design = design; });
      setAnnounce('Shuffled. Here is a new look; you can undo it.');
    } catch (e) {
      setShuffleError(errorText(e));
    } finally {
      setShuffling(false);
    }
  }

  function undoShuffle() {
    if (!undo) return;
    const prev = undo;
    setUndo(null);
    update((c) => { c.design = prev; });
    setAnnounce('Back to the design you had before.');
  }

  async function redesign(e: Event) {
    e.preventDefault();
    setRedesigning(true);
    setRedesignError(null);
    try {
      if (!(await flush())) throw new Error('Your latest changes did not save. Fix that first, then try again.');
      saveDirection(site.id, direction.trim());
      const { job } = await api.redesign(site.id, direction.trim() ? { direction: direction.trim() } : {});
      startJob(job);
    } catch (err) {
      setRedesignError(errorText(err));
      setRedesigning(false);
    }
  }

  const draftsLeft = Math.max(0, site.draftsAllowed - site.draftsUsed);
  const textContrast = contrast(d.colors.text, d.colors.background);
  const pairingId = (p: Design['fonts']) => `${p.display}|${p.body}|${p.label}`;
  const currentPair = pairingId(d.fonts);

  return (
    <div class="tab-design">
      <p class="sr-only" aria-live="polite">{announce}</p>
      {site.job?.status === 'error' && !jobNoticeHidden && (
        <Notice tone="warn" title="Your last new direction didn’t finish">
          <p>{site.job.error || 'It stopped before it finished.'} Your site is as it was.</p>
          <button type="button" class="btn-link" onClick={() => setJobNoticeHidden(true)}>Dismiss</button>
        </Notice>
      )}

      <Card tilt="left" class="rationale">
        <p class="label">Why your site looks like this</p>
        <p class="rationale-text">{d.rationale || 'This is a starting design. Shuffle for a different look, or ask Wallspace AI for a new direction below.'}</p>
      </Card>

      <div class="design-actions">
        <div class="row">
          <Button variant="primary" onClick={shuffle} busy={shuffling}>Shuffle</Button>
          {undo && <Button onClick={undoShuffle}>Undo shuffle</Button>}
        </div>
        <p class="hint">Shuffle tries a quick new look made from your colours. It’s free and you can undo it.</p>
        {shuffleError && <Notice tone="error"><p>{shuffleError}</p></Notice>}
      </div>

      <Section title="New direction from Wallspace AI" summary={`${site.draftsUsed} of ${plural(site.draftsAllowed, 'draft')} used`}>
        <form onSubmit={redesign}>
          <TextField
            label="What should change?"
            optional
            multiline={3}
            value={direction}
            onValue={setDirection}
            maxLength={300}
            placeholder="Darker and more minimal. Or: warmer, like a sketchbook."
            hint="Wallspace AI redesigns the look. Your text and projects stay the same."
          />
          {redesignError && <Notice tone="error"><p>{redesignError}</p></Notice>}
          <div class="row">
            <Button type="submit" variant="secondary" busy={redesigning} disabled={!draftsLeft}>Ask for a new direction</Button>
            <span class="hint">{draftsLeft ? `Uses 1 of your ${draftsLeft} remaining ${draftsLeft === 1 ? 'draft' : 'drafts'}.` : 'No drafts left. You can still change everything by hand.'}</span>
          </div>
        </form>
      </Section>

      <Section title="Fonts" summary={`${family(d.fonts.display)} + ${family(d.fonts.body)}`} open>
        <fieldset class="pairings">
          <legend>Font pairings</legend>
          <div class="pairing-grid">
            {config.designOptions.pairings.map((p) => {
              const id = pairingId(p);
              return (
                <button
                  key={id}
                  type="button"
                  class={cx('pairing', id === currentPair && 'is-selected')}
                  aria-pressed={id === currentPair}
                  aria-label={`${family(p.display)} headlines with ${family(p.body)} text`}
                  onClick={() => set((x) => { x.fonts = { ...p }; })}
                >
                  <span class="pairing-display" style={{ fontFamily: css(p.display) }}>{family(p.display)}</span>
                  <span class="pairing-body" style={{ fontFamily: css(p.body) }}>{family(p.body)} for reading</span>
                </button>
              );
            })}
          </div>
        </fieldset>
        <details class="subsection">
          <summary>Or choose each font</summary>
          {(['display', 'body', 'label'] as const).map((role) => (
            <div key={role} class="font-pick">
              <SelectField
                label={role === 'display' ? 'Headlines' : role === 'body' ? 'Reading text' : 'Small labels'}
                value={d.fonts[role]}
                onValue={(v) => set((x) => { x.fonts[role] = v; })}
                options={config.fonts.filter((f) => f.roles.includes(role)).map((f) => ({ value: f.id, label: f.family }))}
                hint={fontsById.get(d.fonts[role])?.feel}
              />
              <p class="font-sample" style={{ fontFamily: css(d.fonts[role]) }} aria-hidden="true">
                {role === 'display' ? content.person.name || 'Your Name' : role === 'body' ? 'I design calm places for busy people.' : 'PROJECT 03 · 2026'}
              </p>
            </div>
          ))}
        </details>
      </Section>

      <Section title="Colours" summary={<span class="mini-swatches" aria-hidden="true">{COLOR_KEYS.map((k) => <span key={k} style={{ background: d.colors[k] }} />)}</span>}>
        <div class="colors">
          {COLOR_KEYS.map((k) => (
            <ColorRow
              key={k}
              name={k}
              value={d.colors[k]}
              active={colorTarget === k}
              onFocus={() => setColorTarget(k)}
              onValue={(v) => set((x) => { x.colors[k] = v; })}
            />
          ))}
        </div>
        {textContrast < 4.5 && <p class="hint warn">Your text is hard to read on this background. We’ll darken or lighten it on the site so it stays readable.</p>}
        <div class="swatches">
          <p class="label-text" id="swatch-label">Colours to try. Pick one for: <strong>{COLOR_LABELS[colorTarget].label}</strong></p>
          <div class="row" role="group" aria-labelledby="swatch-label">
            {swatches.map((c) => (
              <button key={c} type="button" class="swatch" style={{ background: c }} aria-label={`Use ${c} for ${COLOR_LABELS[colorTarget].label.toLowerCase()}`} onClick={() => set((x) => { x.colors[colorTarget] = c; })} />
            ))}
          </div>
        </div>
      </Section>

      <Section title="Layout" summary={`${LAYOUT_LABELS.hero.options[d.layout.hero] ?? d.layout.hero}`}>
        <div class="grid-2">
          {(Object.keys(config.designOptions.layout) as (keyof Design['layout'])[]).map((k) => (
            <SelectField
              key={k}
              label={LAYOUT_LABELS[k]?.label ?? k}
              value={d.layout[k]}
              onValue={(v) => set((x) => { (x.layout as Record<string, string>)[k] = v; })}
              options={optionsFor(LAYOUT_LABELS[k]?.options ?? {}, config.designOptions.layout[k])}
            />
          ))}
        </div>
      </Section>

      <Section title="Headlines" summary={`${TYPE_LABELS.scale.options[d.type.scale]}, ${TYPE_LABELS.weight.options[d.type.weight]?.toLowerCase()}`}>
        <div class="grid-2">
          {(Object.keys(config.designOptions.type) as (keyof Omit<Design['type'], 'italic'>)[]).map((k) => (
            <SelectField
              key={k}
              label={TYPE_LABELS[k]?.label ?? k}
              value={d.type[k]}
              onValue={(v) => set((x) => { (x.type as Record<string, unknown>)[k] = v; })}
              options={optionsFor(TYPE_LABELS[k]?.options ?? {}, config.designOptions.type[k])}
            />
          ))}
        </div>
        <Checkbox label="Italic headlines" checked={d.type.italic} onChange={(v) => set((x) => { x.type.italic = v; })} hint="Only some fonts have an italic. If yours doesn’t, this does nothing." />
      </Section>
    </div>
  );
}

function ColorRow({ name, value, active, onValue, onFocus }: { name: ColorKey; value: string; active: boolean; onValue: (v: string) => void; onFocus: () => void }) {
  const id = useId();
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const info = COLOR_LABELS[name];
  return (
    <div class={cx('color-row', active && 'is-active')} onFocusCapture={onFocus}>
      <input id={`${id}-pick`} type="color" value={value} onInput={(e) => onValue(e.currentTarget.value)} aria-label={`${info.label} colour picker`} />
      <div class="color-text">
        <label for={id}>{info.label}</label>
        <input
          id={id}
          class="hex"
          value={text}
          maxLength={7}
          spellcheck={false}
          aria-describedby={`${id}-hint`}
          onInput={(e) => {
            const v = e.currentTarget.value.trim();
            setText(v);
            const full = v.startsWith('#') ? v : `#${v}`;
            if (/^#[0-9a-f]{6}$/i.test(full)) onValue(full.toLowerCase());
          }}
          onBlur={() => setText(value)}
        />
        <p class="hint" id={`${id}-hint`}>{info.hint}</p>
      </div>
    </div>
  );
}
