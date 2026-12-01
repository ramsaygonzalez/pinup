// Wallspace's public pages: home, sample sites, pricing, FAQ, terms, privacy,
// plus robots.txt and sitemap.xml for the app address. Server-rendered with
// hono/jsx (text is escaped); no client framework. Prices always come from
// src/config.ts.
import { Hono } from 'hono';
import type { Child } from 'hono/jsx';
import { firstYearTotal, LIMITS, PLAN_ORDER, PLANS, usd, type Plan } from '../config.ts';
import { getFont } from '../content/design.ts';
import { SAMPLES, type Sample } from '../content/samples.ts';
import { appOrigin, type Env } from '../env.ts';
import type { AppEnv } from '../lib/auth.ts';
import { DraftNote, Page, pageResponse, Pin, PinCard, SampleShot } from './brand.tsx';

export const marketing = new Hono<AppEnv>();

/** Small tilts for pinned cards, so the wall looks hand-hung but tidy. */
/** What students see the AI called: "Wallspace AI". The privacy page still names the provider. */
const aiName = (env: Env) => `${env.BRAND_NAME} AI`;

const TILTS = [-1.6, 1.1, -0.7, 1.4, -1.2, 0.8];

/* ---------------- Shared bits ---------------- */

const yearly = (p: Plan) => `${usd(p.yearly)}/year`;
const cheapest = () => PLANS[PLAN_ORDER[0]];

function PlanCards({ compact = false }: { compact?: boolean }) {
  return (
    <ul class={`plans${compact ? ' plans-compact' : ''}`}>
      {PLAN_ORDER.map((id, i) => {
        const p = PLANS[id];
        return (
          <PinCard tag="li" tilt={TILTS[i] / 2} class={`plan${id === 'pro' ? ' plan-pick' : ''}`}>
            {id === 'pro' && <p class="plan-flag">Most students pick this</p>}
            <h3 class="plan-name">{p.name}</h3>
            <p class="plan-price"><span class="plan-amount">{usd(p.yearly)}</span><span class="plan-per">a year</span></p>
            <p class="plan-setup">{p.setup ? `plus ${usd(p.setup)} once for the design review (${usd(firstYearTotal(p))} the first year)` : 'Nothing else to pay'}</p>
            <p class="plan-tagline">{p.tagline}</p>
            {!compact && (
              <ul class="ticks">
                {p.features.map((f) => <li>{f}</li>)}
              </ul>
            )}
            <a class={id === 'pro' ? 'btn' : 'btn btn-ghost'} href="/start">Start free</a>
          </PinCard>
        );
      })}
    </ul>
  );
}

function SampleCard({ sample, i, big = false }: { sample: Sample; i: number; big?: boolean }) {
  const d = sample.content.design;
  const fonts = [getFont(d.fonts.display)?.family, getFont(d.fonts.body)?.family].filter((f, k, a) => f && a.indexOf(f) === k).join(' + ');
  const [name, field] = sample.title.split(' · ');
  return (
    <PinCard tag="li" tilt={TILTS[i % TILTS.length]} class={`sample${big ? ' sample-big' : ''}`}>
      <a class="sample-link" href={`/samples/${sample.id}/`}>
        <span class="sample-shot" style={`background:${d.colors.background}`}>
          <SampleShot sample={sample} sizes="(min-width: 900px) 30vw, 92vw" />
        </span>
        <span class="sample-text">
          <span class="label">{field}</span>
          <span class="sample-name">{name}</span>
          <span class="sample-blurb">{sample.blurb}</span>
          {big && (
            <span class="sample-meta">
              <span class="swatches" aria-hidden="true">
                {[d.colors.background, d.colors.text, d.colors.accent].map((c) => <span style={`background:${c}`}></span>)}
              </span>
              <span>{fonts}</span>
            </span>
          )}
          <span class="sample-go">Visit {name.split(' ')[0]}’s site <span aria-hidden="true">→</span></span>
        </span>
      </a>
    </PinCard>
  );
}

interface QA { q: string; a: Child; home?: boolean }

function faqs(env: Env): QA[] {
  const { starter, pro, signature: sig } = PLANS;
  return [
    {
      q: 'What do I need to get started?',
      a: <p>Your résumé as a PDF and some pictures of your work: photos, scans, renders, screenshots, or a portfolio PDF. Up to {LIMITS.maxImages} images. It takes about ten minutes to upload and answer a few questions.</p>,
      home: true,
    },
    {
      q: 'Is it only for art and design students?',
      a: <p>No. It works for any major with work you can show in pictures. Architecture and design, yes, but also engineering (CAD renders, prototypes, test results, research posters), marketing and communications (campaigns, social posts, writing samples as PDFs), film, photography and lab research. Have a look at <a href="/samples/daniel-okafor/">Daniel’s sample site</a>: he studies mechanical engineering. If your work is mostly numbers or text with nothing to show, a good résumé may serve you better than a portfolio.</p>,
      home: true,
    },
    {
      q: 'Is it really free to try?',
      a: <p>Yes. Building and previewing your site is free, including {LIMITS.freeDrafts} drafts written by {aiName(env)}. You only pay when you want your site on the internet for other people to see. No card needed to start.</p>,
      home: true,
    },
    {
      q: 'Will my site look like everyone else’s?',
      a: <p>No. There are no themes to pick from. {aiName(env)} looks at your work and writes a design just for you: the fonts, colours taken from your own images, how your projects are laid out, and a short note on why. You can change any of it, or ask for a new direction.</p>,
      home: true,
    },
    {
      q: `Does ${aiName(env)} make things up?`,
      a: <p>It is told to use only what is in your résumé, your notes and your images, and never to invent classes, clients, awards or dates. Still, read every word before you publish. You can edit everything, and nothing goes live until you say so.</p>,
      home: true,
    },
    {
      q: 'How much does it cost?',
      a: <p>{starter.name} is {yearly(starter)} with an address like yourname.{env.SITES_DOMAIN}. {pro.name} is {yearly(pro)} and includes your own domain (yourname.com) for the first year. {sig.name} is {yearly(sig)} plus {usd(sig.setup)} once, and a designer hand-tunes your site. Prices are per site, per year.</p>,
    },
    {
      q: `What is ${env.BRAND_NAME} Community?`,
      a: <p>A place inside {env.BRAND_NAME} where students share their portfolios with their school, or with every verified student, and get feedback. It is free, and you do not need a published site. Only students who have confirmed a school email address can see shared work. <a href="/community">See how it works</a>.</p>,
      home: true,
    },
    {
      q: 'Can a parent pay?',
      a: <p>Yes. Checkout is handled by Stripe and any card works. The receipt goes to the email used at checkout.</p>,
    },
    {
      q: 'Can I use my own domain?',
      a: <p>On {pro.name} and {sig.name}, yes. Connect a domain you already own, or ask us to register one for you; the first year is included. On {starter.name} your site lives at yourname.{env.SITES_DOMAIN}.</p>,
    },
    {
      q: 'Can I change my site after it is live?',
      a: <p>Any time. Edit the words, swap images, reorder projects or change the design, then press update. {starter.name} includes {starter.draftsPerYear} more AI redrafts a year and {pro.name} includes {pro.draftsPerYear}.</p>,
    },
    {
      q: 'What happens if I stop paying?',
      a: <p>Plans renew once a year. You can cancel any time from the billing page and your site stays up until the end of the year you paid for, plus a short grace period. After that it goes offline, but your draft stays in your account if you want to come back.</p>,
    },
    {
      q: 'Can I get a refund?',
      a: <p>Yes. If you are not happy, email us within 14 days of your first payment for a full refund.</p>,
    },
    {
      q: 'Who owns my work?',
      a: <p>You do. We use your files only to make and host your site. We do not sell your information and we do not use your work to train AI models. See the <a href="/privacy">privacy page</a> for the details.</p>,
    },
    {
      q: 'How do I delete my site or my account?',
      a: <p>In the app, open your site and choose “Delete site” to remove the site and every file you uploaded. To remove everything, including your account and email address, go to “Your sites” and choose “Delete my account”. Both take effect right away. You can also email <a href={`mailto:${env.SUPPORT_EMAIL}`}>{env.SUPPORT_EMAIL}</a> and we will do it for you.</p>,
    },
    {
      q: `What does ${sig.name} add?`,
      a: <p>A designer on our team looks at your site and refines the layout, image choices and write-ups by hand, usually within 5 days. Good for application season, or if you would rather someone else gave it a final pass.</p>,
    },
  ];
}

function FaqList({ items }: { items: QA[] }) {
  return (
    <div class="faq">
      {items.map((x) => (
        <details>
          <summary>{x.q}</summary>
          <div class="faq-a">{x.a}</div>
        </details>
      ))}
    </div>
  );
}

/* ---------------- Home ---------------- */

// The three pinned to the hero wall: as far apart as the samples go (architecture, graphic design, engineering).

marketing.get('/', (c) => {
  const env = c.env;
  const [first] = SAMPLES;
  const low = cheapest();
  return pageResponse(
    <Page env={env} scripts={['/app/home.js']} meta={{ title: '', path: '/', description: `Upload your résumé and your work. ${aiName(env)} writes your portfolio site and designs it just for you. Free to build and preview; pay only to publish, from ${yearly(low)}.` }}>
      <section class="hero wrap">
        <div class="hero-text">
          <p class="label">Portfolio sites for college students</p>
          <h1>Your work deserves wall space.</h1>
          <p class="lede">Upload your résumé and your best work. {aiName(env)} writes your portfolio site, sorts your images into projects and designs a look made just for you. You check it, tweak it and put it online.</p>
          <p class="majors">For any major with work to show: design, architecture, engineering, marketing, research.</p>
          <div class="cta-row">
            <a class="btn btn-big" href="/start">Start your site, free</a>
            <a class="link-arrow" href="/samples">See sample sites <span aria-hidden="true">→</span></a>
          </div>
          <p class="small">Free to build and preview. Pay only to publish, from {yearly(low)}.</p>
        </div>
        <div class="demo" data-demo data-samples={JSON.stringify(SAMPLES.map((s) => ({ id: s.id, name: s.content.person.name, field: s.title.split(' · ')[1] ?? '' })))}>
          <div class="demo-sheet">
            <Pin />
            <div class="demo-stage">
              <div class="demo-screen">
                {/* Until the script takes over (and without it): a still of the first sample. */}
                <a class="demo-still" href={`/samples/${first.id}/`}><SampleShot sample={first} sizes="(min-width: 900px) 46vw, 92vw" eager /></a>
              </div>
              <div class="demo-spec card" style="--tilt:-2.5deg" hidden>
                <Pin color="#2f5bff" />
                <p class="label">This design</p>
                <p class="spec-fonts" data-spec="fonts"></p>
                <p class="spec-swatches" data-spec="swatches" aria-hidden="true"></p>
                <p class="spec-words" data-spec="words"></p>
              </div>
            </div>
            <div class="demo-controls" hidden>
              <label class="demo-name">
                <span>Try it with your name</span>
                <input type="text" name="name" maxlength={40} autocomplete="off" spellcheck={false} placeholder={first.content.person.name} />
              </label>
              <button type="button" class="btn demo-shuffle" data-shuffle>
                <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false"><path d="M2 5.5h3.2c1.5 0 2.9.8 3.7 2.1l2.2 3.6c.8 1.3 2.2 2.1 3.7 2.1H18M15 10.5l3 2.8-3 2.8M2 13.3h3.2c.9 0 1.7-.3 2.4-.8M11.9 6.8c.8-.8 1.8-1.3 2.9-1.3H18M15 2.7l3 2.8-3 2.8" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" /></svg>
                Shuffle the design
              </button>
            </div>
          </div>
          <div class="demo-who" role="group" aria-label="Whose work" hidden>
            {SAMPLES.map((s, i) => <button type="button" class="chip-btn" data-sample={i} aria-pressed={i === 0}>{s.title.split(' · ')[1]}</button>)}
          </div>
          <p class="demo-caption">The same work, designed over and over by the engine that will design yours. <a href="/samples">See the four sample sites</a>.</p>
        </div>
      </section>

      <section class="band" aria-labelledby="how-h">
        <div class="wrap">
          <p class="label">How it works</p>
          <h2 id="how-h">Three steps, about twenty minutes.</h2>
          <ol class="steps">
            <PinCard tag="li" tilt={-1}>
              <span class="step-n" aria-hidden="true">1</span>
              <h3>Upload your résumé and work</h3>
              <p>Your résumé PDF and pictures of your projects. Photos, scans, renders, screenshots or a portfolio PDF all work.</p>
            </PinCard>
            <PinCard tag="li" tilt={0.8}>
              <span class="step-n" aria-hidden="true">2</span>
              <h3>{aiName(env)} drafts your site</h3>
              <p>It writes your about page and project write-ups, groups your images into projects and designs a look made for you.</p>
            </PinCard>
            <PinCard tag="li" tilt={-0.6}>
              <span class="step-n" aria-hidden="true">3</span>
              <h3>Tweak it and go live</h3>
              <p>Change anything you like, pick your address, and publish. Edit it again whenever you have new work.</p>
            </PinCard>
          </ol>
        </div>
      </section>

      <section class="wrap section" aria-labelledby="samples-h">
        <div class="section-head">
          <div>
            <p class="label">Sample sites</p>
            <h2 id="samples-h">Four students. Four very different sites.</h2>
          </div>
          <p class="section-note">These students are made up and their work was drawn for these samples, but each site was put together the same way yours will be.</p>
        </div>
        <ul class="samples">
          {SAMPLES.map((s, i) => <SampleCard sample={s} i={i} />)}
        </ul>
      </section>

      <section class="band band-ink" aria-labelledby="why-h">
        <div class="wrap why">
          <div>
            <p class="label">Why it is different</p>
            <h2 id="why-h">Not a theme. A design made for you.</h2>
            <p class="lede">Most site builders hand you the same few templates everyone else is using. {env.BRAND_NAME} starts from your work instead. {aiName(env)} picks the fonts, takes colours from your own images and decides how your projects should be laid out, then tells you why.</p>
            <ul class="chips" aria-label="What the design decides">
              {['Fonts', 'Colours from your work', 'Home page', 'How projects are listed', 'Project pages', 'Navigation', 'Spacing', 'Image framing'].map((x) => <li>{x}</li>)}
            </ul>
            <p>Don’t love it? Tweak any choice, shuffle, or ask for a new direction in your own words.</p>
          </div>
          {first && (
            <PinCard tilt={1.5} class="note">
              <p class="label">Why your site looks like this</p>
              <blockquote>{first.content.design.rationale}</blockquote>
              <p class="note-by">The note {aiName(env)} wrote for <a href={`/samples/${first.id}/`}>{first.content.person.name}</a>, a sample student</p>
            </PinCard>
          )}
        </div>
      </section>

      <section class="wrap section" aria-labelledby="price-h">
        <div class="section-head">
          <div>
            <p class="label">Pricing</p>
            <h2 id="price-h">Free to build and preview. Pay only to publish.</h2>
          </div>
          <p class="section-note">Try {LIMITS.freeDrafts} full drafts before you pay anything. Plans are yearly and you can cancel any time. <a href="/pricing">Compare plans</a></p>
        </div>
        <PlanCards compact />
      </section>

      <section class="wrap section section-faq" aria-labelledby="faq-h">
        <div class="section-head">
          <div>
            <p class="label">Questions</p>
            <h2 id="faq-h">Things people ask first</h2>
          </div>
          <p class="section-note"><a href="/faq">All questions</a></p>
        </div>
        <FaqList items={faqs(env).filter((x) => x.home)} />
      </section>

      <section class="wrap closing">
        <PinCard tilt={-0.8} class="closing-card">
          <h2>Ready when your work is.</h2>
          <p>Start now and see your site in a few minutes. It costs nothing until you publish.</p>
          <a class="btn btn-big" href="/start">Start your site, free</a>
        </PinCard>
      </section>
    </Page>,
  );
});

/* ---------------- Samples ---------------- */

marketing.get('/samples', (c) => pageResponse(
  <Page env={c.env} current="/samples" meta={{ title: 'Sample sites', path: '/samples', description: `See four sample portfolio sites made with ${c.env.BRAND_NAME}: architecture, graphic design, UX and mechanical engineering. Each one has its own design.` }}>
    <section class="wrap page-head">
      <p class="label">Sample sites</p>
      <h1>Same tool. Nothing alike.</h1>
      <p class="lede">Each of these sites was drafted the way yours will be: from a résumé and a folder of work. Each student got different fonts, colours and layouts, because their work is different.</p>
      <p class="small">The students are made up and the artwork was drawn for these samples.</p>
    </section>
    <section class="wrap section-tight">
      <ul class="samples samples-big">
        {SAMPLES.map((s, i) => <SampleCard sample={s} i={i} big />)}
      </ul>
    </section>
    <section class="wrap closing">
      <PinCard tilt={0.8} class="closing-card">
        <h2>Yours will look like yours.</h2>
        <p>Upload your résumé and work and see your own draft in minutes.</p>
        <a class="btn btn-big" href="/start">Start your site, free</a>
      </PinCard>
    </section>
  </Page>,
));

/* ---------------- Pricing ---------------- */

marketing.get('/pricing', (c) => {
  const env = c.env;
  const rows: [string, (p: Plan) => Child][] = [
    ['Site written and designed from your work', () => 'Yes'],
    ['Address', (p) => (p.customDomain ? 'Your own domain (yourname.com)' : `yourname.${env.SITES_DOMAIN}`)],
    ['Projects', (p) => `Up to ${p.maxProjects}`],
    ['AI redrafts each year', (p) => String(p.draftsPerYear)],
    ['Contact form that emails you', () => 'Yes'],
    ['Résumé download button', (p) => (p.resumeDownload ? 'Yes' : '—')],
    [`“Made with ${env.BRAND_NAME}” link in the footer`, (p) => (p.badge ? 'Yes' : 'No')],
    ['A designer refines it by hand', (p) => (p.designReview ? 'Yes' : '—')],
    ['First year', (p) => usd(firstYearTotal(p))],
    ['Each year after', (p) => usd(p.yearly)],
  ];
  const qs = faqs(env).filter((x) => /cost|parent|refund|stop paying|domain/i.test(x.q));
  return pageResponse(
    <Page env={env} current="/pricing" meta={{ title: 'Pricing', path: '/pricing', description: `Free to build and preview. Publish from ${yearly(cheapest())}. Plans renew yearly and you can cancel any time.` }}>
      <section class="wrap page-head">
        <p class="label">Pricing</p>
        <h1>Free to build. Pay only to publish.</h1>
        <p class="lede">Make your site and preview it for free, including {LIMITS.freeDrafts} drafts by {aiName(env)}. When you are happy with it, pick a plan to put it online. One price a year, per site.</p>
      </section>
      <section class="wrap section-tight">
        <PlanCards />
      </section>
      <section class="wrap section">
        <h2 class="h-small">Compare plans</h2>
        <div class="table-wrap">
          <table class="compare">
            <thead>
              <tr><th scope="col"><span class="sr">Feature</span></th>{PLAN_ORDER.map((id) => <th scope="col">{PLANS[id].name}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map(([label, get]) => (
                <tr><th scope="row">{label}</th>{PLAN_ORDER.map((id) => <td>{get(PLANS[id])}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
        <p class="small">Prices in US dollars. Plans renew once a year until you cancel, which you can do any time from the billing page. Full refund within 14 days of your first payment.</p>
      </section>
      <section class="wrap section section-faq">
        <h2 class="h-small">Questions about paying</h2>
        <FaqList items={qs} />
      </section>
    </Page>,
  );
});

/* ---------------- FAQ ---------------- */

marketing.get('/faq', (c) => pageResponse(
  <Page env={c.env} current="/faq" meta={{ title: 'Questions', path: '/faq', description: `Answers about ${c.env.BRAND_NAME}: what you need, how ${aiName(c.env)} drafts your site, prices, domains, refunds and your data.` }}>
    <section class="wrap page-head">
      <p class="label">Questions</p>
      <h1>Questions, answered.</h1>
      <p class="lede">Can’t find yours? Email <a href={`mailto:${c.env.SUPPORT_EMAIL}`}>{c.env.SUPPORT_EMAIL}</a>. A person reads every message.</p>
    </section>
    <section class="wrap section-tight section-faq">
      <FaqList items={faqs(c.env)} />
    </section>
  </Page>,
));

/* ---------------- Legal ---------------- */

function Legal({ env, title, path, description, updated, children }: { env: Env; title: string; path: string; description: string; updated: string; children: Child }) {
  return (
    <Page env={env} meta={{ title, path, description }}>
      <article class="wrap legal">
        <DraftNote env={env} />
        <p class="label">Last updated {updated}</p>
        <h1>{title}</h1>
        {children}
      </article>
    </Page>
  );
}

const UPDATED = 'December 1, 2026';

marketing.get('/terms', (c) => {
  const env = c.env;
  const b = env.BRAND_NAME;
  const mail = <a href={`mailto:${env.SUPPORT_EMAIL}`}>{env.SUPPORT_EMAIL}</a>;
  return pageResponse(
    <Legal env={env} title="Terms of use" path="/terms" updated={UPDATED} description={`The rules for using ${b}, in plain English.`}>
      <p class="lede">These terms are the agreement between you and {env.COMPANY_NAME}, which runs {b} (“we”, “us”), when you use our website and app. We have tried to keep them short and plain. By making an account or publishing a site, you agree to them.</p>

      <h2>What {b} does</h2>
      <p>{b} helps you make a portfolio website. You upload your résumé and pictures of your work, we use AI to draft the writing and the design, you edit it, and if you pay for a plan we host it on the internet for you.</p>

      <h2>Your account</h2>
      <ul>
        <li>You sign in with a code we email you. Keep access to that email address safe.</li>
        <li>You must be at least 13 years old. If you are under 18, you need a parent’s or guardian’s permission, and they should help with paying.</li>
        <li>Give us a real email address so we can reach you about your site and your payments.</li>
      </ul>

      <h2>Your work stays yours</h2>
      <p>You keep all rights to what you upload and write. You give us permission to store, copy, resize, process and show it only as needed to run {b} for you: to draft your site, show you previews, publish it, and keep backups. That permission ends when you delete your site, apart from copies in backups that are cleared on their normal schedule.</p>

      <h2>What you can upload</h2>
      <ul>
        <li>Only upload things you made or have the right to use. You are responsible for having those rights. If you worked in a team, say so on your site.</li>
        <li>No content that is illegal, hateful, harassing, sexually explicit, or that shares someone else’s private information.</li>
        <li>No pretending to be someone else.</li>
      </ul>
      <p>We may hide or remove content, or take a site offline, if it breaks these rules or if we receive a valid legal complaint. When we can, we will tell you first and explain why.</p>

      <h2>{b} Community</h2>
      <p>Community is where students share their portfolios with each other for feedback. It is optional and free.</p>
      <ul>
        <li>To use it you confirm a school email address and agree to the <a href="/community/guidelines">Community guidelines</a>, which are part of these terms.</li>
        <li>Nothing is shared until you choose to share it. You decide whether your portfolio is seen by verified students at your school or by every verified student, and you can stop sharing at any time.</li>
        <li>When you share, other verified students can view the portfolio inside {b}. That is the only extra permission you give us; your work is still yours.</li>
        <li>Comments are checked automatically before they show, and some are read by a person on our team. Each student moderates the comments on their own portfolio.</li>
        <li>We can remove a comment or a portfolio from Community, or remove someone’s access to it, if they break the guidelines.</li>
      </ul>

      <h2>AI drafts</h2>
      <p>Drafts are written by an AI model. They can contain mistakes. {aiName(env)} is told to use only what you give it, but you are responsible for checking everything before you publish, and for what your published site says.</p>

      <h2>Plans, payments and renewals</h2>
      <ul>
        <li>Building and previewing a site is free. You pay to publish it.</li>
        <li>Plans are charged once a year and renew automatically until you cancel. Prices are shown on the <a href="/pricing">pricing page</a> before you pay. Payments are processed by Stripe.</li>
        <li>You can cancel any time from the billing page in the app. Your site stays online until the end of the year you paid for, plus a short grace period.</li>
        <li>If we ever change prices, the change applies from your next renewal and we will email you at least 30 days before.</li>
      </ul>

      <h2>Refunds</h2>
      <p>If you are not happy, email {mail} within 14 days of your first payment and we will refund it in full. If a renewal catches you by surprise, write to us within 14 days of the charge and we will sort it out.</p>

      <h2>Custom domains</h2>
      <p>On plans that include a domain, we can register one for you; the first year is included. If you leave, ask us and we will help you move the domain to your own account. If you connect a domain you already own, it stays yours and you keep paying for it where you bought it.</p>

      <h2>Ending things</h2>
      <p>You can delete your site or your whole account at any time in the app. We may close accounts that break these terms or that are used to harm others.</p>

      <h2>The legal part</h2>
      <p>We work hard to keep {b} running, but it is provided “as is”, without warranties of any kind. To the extent the law allows, we are not responsible for indirect losses, and our total responsibility to you is limited to what you paid us in the 12 months before the problem. Nothing here limits rights you have under consumer protection laws.</p>
      <p>These terms are governed by the laws of the United States and the state where {env.COMPANY_NAME} is organized. If we change these terms in a way that matters, we will tell you by email or in the app before the change takes effect.</p>

      <h2>Contact</h2>
      <p>Questions about these terms? Email {mail}.</p>
    </Legal>,
  );
});

marketing.get('/privacy', (c) => {
  const env = c.env;
  const b = env.BRAND_NAME;
  const mail = <a href={`mailto:${env.SUPPORT_EMAIL}`}>{env.SUPPORT_EMAIL}</a>;
  return pageResponse(
    <Legal env={env} title="Privacy" path="/privacy" updated={UPDATED} description={`What ${b} collects, why, who helps us process it, and how to delete it.`}>
      <p class="lede">The short version: we collect what we need to make and host your site, we never sell it, and you can delete it whenever you like.</p>
      <p>{b} is run by {env.COMPANY_NAME} (“we”, “us”), which is responsible for the information described here.</p>

      <h2>What we collect</h2>
      <ul>
        <li><strong>Your email address and name</strong>, to sign you in and to contact you about your site.</li>
        <li><strong>Your school email address</strong>, if you choose to confirm one, to show which school you attend. We send it one code and never show the address to anyone. Other students see only your first name, last initial and school.</li>
        <li><strong>Your résumé and the files you upload</strong>, and anything you type into the app (like notes about your projects).</li>
        <li><strong>Your site’s content</strong>: the text and design drafted for you and the changes you make.</li>
        <li><strong>Payment details</strong>: handled by Stripe. We see whether a payment went through and which plan you chose, never your full card number.</li>
        <li><strong>Basic technical information</strong> such as IP address and browser type, to keep the service secure and stop abuse.</li>
      </ul>

      <h2>How we use it</h2>
      <ul>
        <li>To draft, preview, publish and host your site.</li>
        <li>To send you sign-in codes, receipts and important notices about your site.</li>
        <li>To forward messages from your site’s contact form to your email. We do not keep those messages after sending them on.</li>
        <li>To prevent fraud and abuse, and to fix problems.</li>
      </ul>
      <p>We do not sell your information. We do not use it for advertising. We do not use your work to train AI models.</p>

      <h2>Who helps us</h2>
      <p>A few companies process data for us, only to provide {b}:</p>
      <ul>
        <li><strong>Anthropic</strong> provides the AI model behind {aiName(env)}. It reads your résumé and images to draft your site, and reads Community comments to check them before they show.</li>
        <li><strong>Stripe</strong> processes payments.</li>
        <li><strong>Cloudflare</strong> hosts the app and your site, stores your files and sends our emails.</li>
      </ul>
      <p>We may also share information if the law requires it, or to protect people from harm.</p>

      <h2>What is public</h2>
      <p>Your draft is private: only you (and our team, when helping you or checking for abuse) can see it. When you publish, everything on your site is public on the internet, including any email address or links you choose to show.</p>

      <h2>What other students see in Community</h2>
      <p>{b} Community is only for signed-in students who have confirmed a school email address. Nothing of yours appears there unless you share it.</p>
      <ul>
        <li>If you share your portfolio, the students you chose (your school, or every verified student) can see your latest saved draft, with your name as you wrote it on your site.</li>
        <li>Your email address and links are hidden there unless you switch them on. Your contact form and résumé download are never shown there.</li>
        <li>On the Wall and anywhere your name appears next to others, students see your first name, last initial and school, never your email address.</li>
        <li>When you put a sticker on someone’s work, everyone who can see that portfolio sees the count. Its owner can also see that it came from you (first name, last initial and school), and can block you.</li>
        <li>Images you upload are stored at long, unguessable web addresses that are not behind a sign-in. Someone who can see your portfolio could copy an image’s address, and that address keeps working until you delete the image or your site.</li>
        <li>Comments you write are shown to everyone who can see that portfolio, with your first name, last initial and school. Before a comment shows, it is checked automatically by {aiName(env)} (the text of the comment is sent to Anthropic for this, and nothing else about you). A comment it is unsure about is held, and a person on our team reads it. The portfolio’s owner can hide or delete comments on their portfolio, and can block you.</li>
        <li>If someone reports a portfolio or a comment, our team sees the report and who sent it. The person reported is not told who reported them. We keep reports so we can spot repeated problems.</li>
        <li>If we remove someone’s access to Community, we keep a scrambled record of their school email address so the ban holds if they make a new account.</li>
      </ul>

      <h2>Cookies</h2>
      <p>We use one cookie to keep you signed in. No advertising or tracking cookies. Published student sites do not set cookies.</p>

      <h2>Keeping and deleting your data</h2>
      <p>We keep your information while you have an account. Deleting a site in the app deletes its content and every file you uploaded right away. “Delete my account” on the Your sites page also deletes your email address, your name, your school, and the stickers and comments you left in Community; you can also email {mail} from the address you sign in with and we will do it for you. Copies in backups are cleared within 30 days. We keep payment records as long as tax law requires.</p>

      <h2>Your choices</h2>
      <p>You can see and change what you have given us in the app, or ask us for a copy. You can ask us to correct or delete your information. Depending on where you live (for example California), you may have more rights; we honour them for everyone.</p>

      <h2>Young people</h2>
      <p>{b} is made for college students. It is not for children under 13, and we do not knowingly collect their information. If you think a child has signed up, tell us and we will delete the account.</p>

      <h2>Security</h2>
      <p>We use encrypted connections, store only a scrambled version of sign-in codes and session keys, and keep access to your data to the people who need it. No system is perfect; if something goes wrong that affects you, we will tell you.</p>

      <h2>Changes and contact</h2>
      <p>If we change this page in a way that matters, we will tell you before it takes effect. Questions or requests: {mail}.</p>
    </Legal>,
  );
});

/* ---------------- Robots and sitemap (app address only; student sites have their own) ---------------- */

// Sample sites are marked noindex (they are previews), so they are not listed.
const PUBLIC_PATHS = ['/', '/samples', '/community', '/community/guidelines', '/pricing', '/faq', '/terms', '/privacy'];

marketing.get('/robots.txt', (c) => {
  const origin = appOrigin(c.env);
  const body = ['User-agent: *', 'Allow: /', 'Disallow: /app', 'Disallow: /start', 'Disallow: /api/', 'Disallow: /admin', 'Disallow: /preview/', 'Disallow: /community/p/', 'Disallow: /community/site/', `Sitemap: ${origin}/sitemap.xml`, ''].join('\n');
  return c.text(body, 200, { 'Cache-Control': 'public, max-age=3600' });
});

marketing.get('/sitemap.xml', (c) => {
  const origin = appOrigin(c.env);
  const urls = PUBLIC_PATHS.map((p) => `<url><loc>${origin}${p}</loc></url>`).join('');
  const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>\n`;
  return c.body(body, 200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
});
