// The home page's live demo: one sample student's work, redesigned in front
// of you by the same engine that designs every Wallspace site. Type a name
// and it is yours for a moment; press Shuffle for another design.
//
// How: the sample site is shown in a frame, and each new design is just that
// page asked for again with a different design (?as= another sample's design,
// ?d= a fresh one from the generator). Two frames take turns so the change
// cross-fades. The card beside it reads the fonts and colours straight out of
// the page it is showing, so it can never disagree with what you see.
//
// Without this script the hero shows a still image of the first sample.

interface SampleInfo { id: string; name: string; field: string }

const root = document.querySelector<HTMLElement>('[data-demo]');
if (root) start(root);

function start(el: HTMLElement) {
  const samples = JSON.parse(el.dataset.samples ?? '[]') as SampleInfo[];
  const screen = el.querySelector<HTMLElement>('.demo-screen');
  if (!samples.length || !screen) return;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const frames = [0, 1].map(() => {
    const f = document.createElement('iframe');
    f.className = 'demo-frame';
    f.setAttribute('tabindex', '-1');
    f.setAttribute('aria-hidden', 'true');
    f.setAttribute('scrolling', 'no');
    screen.append(f);
    return f;
  });
  for (const hidden of el.querySelectorAll<HTMLElement>('[hidden]')) hidden.hidden = false;
  const input = el.querySelector<HTMLInputElement>('input[name=name]')!;
  const live = document.createElement('p');
  live.className = 'sr';
  live.setAttribute('role', 'status');
  el.append(live);

  let sample = 0;
  let step = 0;   // 0 = the sample's own design, 1..n-1 = the other samples' designs, then fresh ones
  let front = -1; // which frame is showing
  let loading = 0;
  let touched = false;

  /** The page for the current sample, design and name. */
  function address(): string {
    const q = new URLSearchParams({ embed: '1' });
    const others = samples.filter((_, i) => i !== sample);
    if (step > 0 && step <= others.length) q.set('as', others[step - 1].id);
    else if (step > others.length) q.set('d', String(1 + Math.floor(Math.random() * 999_999)));
    const name = input.value.trim();
    if (name) q.set('name', name);
    return `/samples/${samples[sample].id}/?${q}`;
  }

  /** Draws the site at a real screen width and scales it to fit: a desktop, or a phone on a narrow screen. */
  function fit() {
    const width = screen!.clientWidth;
    const phone = width < 480;
    const drawn = phone ? 400 : 1280;
    screen!.classList.toggle('is-phone', phone);
    screen!.style.setProperty('--drawn', `${drawn}px`);
    screen!.style.setProperty('--scale', String(width / drawn));
  }
  new ResizeObserver(fit).observe(screen);
  fit();

  function show() {
    const ticket = ++loading;
    const next = frames[front === 0 ? 1 : 0];
    next.onload = () => {
      if (ticket !== loading) return; // a newer request has started
      describe(next);
      next.classList.add('is-front');
      if (front >= 0) frames[front].classList.remove('is-front');
      front = frames.indexOf(next);
      el.classList.add('is-live');
    };
    next.src = address();
  }

  const HERO: Record<string, string> = { name: 'a big name', statement: 'a statement', feature: 'one featured image', split: 'words beside an image', minimal: 'a quiet line' };
  const WORK: Record<string, string> = { grid: 'an even grid', masonry: 'columns of natural shapes', index: 'a numbered index', stack: 'one project at a time', rows: 'rows of image and story' };

  /** Fills the "This design" card from the page in the frame. */
  function describe(frame: HTMLIFrameElement) {
    const doc = frame.contentDocument;
    if (!doc) return;
    const css = getComputedStyle(doc.documentElement);
    const family = (v: string) => css.getPropertyValue(v).split(',')[0].replace(/['"]/g, '').trim();
    const display = family('--f-display');
    const body = family('--f-body');
    const set = (key: string, fill: (node: HTMLElement) => void) => { const node = el.querySelector<HTMLElement>(`[data-spec=${key}]`); if (node) fill(node); };
    set('fonts', (n) => {
      n.textContent = display === body ? display : `${display} + ${body}`;
      n.style.fontFamily = css.getPropertyValue('--f-display');
    });
    set('swatches', (n) => {
      n.replaceChildren(...['--bg', '--text', '--accent'].map((v) => {
        const dot = document.createElement('span');
        dot.style.background = css.getPropertyValue(v).trim();
        return dot;
      }));
    });
    const b = doc.body.dataset;
    const words = `Opens with ${HERO[b.hero ?? ''] ?? 'the name'}. Projects in ${WORK[b.work ?? ''] ?? 'a grid'}.`;
    set('words', (n) => { n.textContent = words; });
    // The frame is decoration to a screen reader; say what changed instead.
    live.textContent = `${samples[sample].field}: ${display === body ? display : `${display} and ${body}`}. ${words}`;
    // Fonts for the card's own line of type are the ones the frame just loaded.
    for (const face of doc.fonts) if (face.family.replace(/['"]/g, '') === display) document.fonts.add(face);
  }

  el.querySelector('[data-shuffle]')?.addEventListener('click', () => {
    touched = true;
    step = step < samples.length - 1 ? step + 1 : samples.length; // past the samples' designs: fresh ones every time
    show();
  });
  for (const chip of el.querySelectorAll<HTMLButtonElement>('[data-sample]')) {
    chip.addEventListener('click', () => {
      touched = true;
      sample = Number(chip.dataset.sample);
      step = 0;
      input.placeholder = samples[sample].name;
      for (const c of el.querySelectorAll('[data-sample]')) c.setAttribute('aria-pressed', String(c === chip));
      show();
    });
  }
  let typing = 0;
  input.addEventListener('input', () => {
    touched = true;
    clearTimeout(typing);
    typing = window.setTimeout(show, 450);
  });

  show();
  // Until someone touches it, it redesigns itself every few seconds while it is on screen.
  if (!calm) {
    let visible = true;
    new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; }, { threshold: 0.4 }).observe(el);
    setInterval(() => {
      if (touched || !visible || document.hidden || el.matches(':hover, :focus-within')) return;
      step = step < samples.length - 1 ? step + 1 : samples.length;
      show();
    }, 4200);
  }
}
