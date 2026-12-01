// Drafting a site with Claude, as a durable Cloudflare Workflow: it keeps going
// if the student closes the tab, and each step retries on its own when Claude
// is busy. The wizard polls the job row, so every step first says what it is
// doing in jobs.step.
//
//   draft:    profile (résumé) -> work (images into projects) -> design -> save
//   redesign: design -> save
//
// Without ANTHROPIC_API_KEY, local development (DEV_MODE) uses an offline
// stand-in; in production the job fails with a clear message.
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import { NonRetryableError } from 'cloudflare:workflows';
import { applyProfile, applyWork, finish, fitDesign } from '../ai/assemble.ts';
import { AiStop } from '../ai/client.ts';
import { draftDesign, draftProfile, draftWork, type ProfileDraft, type WorkDraft } from '../ai/draft.ts';
import { offlineDesign, offlineProfile, offlineWork } from '../ai/offline.ts';
import { describeDesign, type Design } from '../content/design.ts';
import { isDev, type DraftParams, type Env } from '../env.ts';
import * as db from '../lib/db.ts';
import { alertAdmins } from '../lib/email.ts';

const RETRY = { retries: { limit: 3, delay: '30 seconds' as const, backoff: 'exponential' as const }, timeout: '20 minutes' as const };

/** Errors carrying this prefix have a message written for the student. */
const FOR_STUDENT = '[student] ';
const GENERIC = 'Something went wrong while drafting your site. Your files are safe. Please try again.';

export class DraftSiteWorkflow extends WorkflowEntrypoint<Env, DraftParams> {
  async run(event: WorkflowEvent<DraftParams>, step: WorkflowStep): Promise<void> {
    const p = event.payload;
    const env = this.env;
    const ctx = { env, siteId: p.siteId, jobId: p.jobId };
    const offline = !env.ANTHROPIC_API_KEY;

    /** Runs one Claude step: says what it is doing, and turns AiStop into a failure that is not retried. */
    const claudeStep = <T>(name: string, label: string, work: () => Promise<T>): Promise<T> =>
      step.do(name, RETRY, async () => {
        await db.updateJob(env.DB, p.jobId, { status: 'running', step: label });
        if (offline && !isDev(env)) throw new NonRetryableError(`${FOR_STUDENT}Drafting is not switched on yet. Please try again later.`);
        try {
          return (await work()) as never;
        } catch (error) {
          if (error instanceof AiStop) throw new NonRetryableError(FOR_STUDENT + error.message);
          throw error;
        }
      }) as Promise<T>;

    try {
      const name = await step.do('load', async () => {
        const site = await db.getSite(env.DB, p.siteId);
        if (!site) throw new NonRetryableError(`${FOR_STUDENT}This site no longer exists.`);
        return db.parseContent(site.content).person.name;
      });

      let profile: ProfileDraft | null = null;
      let work: WorkDraft | null = null;
      if (p.kind === 'draft') {
        profile = await claudeStep('profile', 'Reading your résumé', async () => {
          const assets = await db.siteAssets(env.DB, p.siteId);
          const resume = assets.find((a) => a.kind === 'resume') ?? null;
          return offline ? offlineProfile(name, p.about) : draftProfile(ctx, { name, about: p.about, resume });
        });
        const knownProfile = profile;
        work = await claudeStep('work', 'Looking at your work and sorting it into projects', async () => {
          const images = (await db.siteAssets(env.DB, p.siteId)).filter((a) => a.kind === 'image');
          if (!images.length) throw new AiStop('Add at least one image of your work first.');
          return offline ? offlineWork(images) : draftWork(ctx, { name, about: p.about, profile: knownProfile, images });
        });
      }
      const knownWork = work;

      const design = await claudeStep('design', p.kind === 'draft' ? 'Designing a site that fits your work' : 'Trying a new direction for your design', async (): Promise<Design> => {
        const site = (await db.getSite(env.DB, p.siteId))!;
        const current = db.parseContent(site.content);
        const assets = await db.siteAssets(env.DB, p.siteId);
        const colors = [...new Set(assets.flatMap((a) => db.assetColors(a)))].slice(0, 24);
        const projects = knownWork ? knownWork.projects : current.projects;
        const firstImages = projects.flatMap((x) => x.cover).slice(0, 8);
        const images = assets.filter((a) => a.kind === 'image').sort((a, b) => rank(firstImages, a.id) - rank(firstImages, b.id));
        const hasFeatureImage = !!(knownWork ? knownWork.heroImage : current.person.heroImage || current.person.portrait) || assets.some((a) => a.kind === 'portrait');
        const seed = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
        if (offline) return offlineDesign(seed, colors, hasFeatureImage, projects.length);
        const draft = await draftDesign(ctx, {
          name,
          about: p.about,
          direction: p.direction,
          colors,
          images,
          projects: projects.map((x) => ({ title: x.title, kind: x.kind })),
          hasFeatureImage,
          previous: p.kind === 'redesign' ? summarize(current.design) : undefined,
        });
        return fitDesign(draft, colors, seed);
      });

      await step.do('save', async () => {
        await db.updateJob(env.DB, p.jobId, { step: 'Putting it all together' });
        const site = (await db.getSite(env.DB, p.siteId))!;
        const assets = await db.siteAssets(env.DB, p.siteId);
        let content = db.parseContent(site.content);
        if (profile) content = applyProfile(content, profile, assets.find((a) => a.kind === 'portrait')?.id ?? '');
        if (knownWork) content = applyWork(content, knownWork, assets);
        content.design = design;
        content = finish(content, assets);
        await db.saveContent(env.DB, p.siteId, content);
        if (knownWork?.review.flag) {
          await db.setReview(env.DB, p.siteId, 'flagged', knownWork.review.reason.slice(0, 500));
          await alertAdmins(env, 'A draft needs a look before it can go live', `Site ${p.siteId}: ${knownWork.review.reason}\n\nOpen it from /admin.`);
        }
        if (site.status === 'building') await db.setSiteStatus(env.DB, p.siteId, 'ready');
        await db.updateJob(env.DB, p.jobId, { status: 'done', step: 'Done', error: null });
        return true;
      });
    } catch (error) {
      const raw = error instanceof Error ? error.message : String(error);
      const forStudent = raw.includes(FOR_STUDENT);
      const message = forStudent ? raw.slice(raw.indexOf(FOR_STUDENT) + FOR_STUDENT.length) : GENERIC;
      if (!forStudent) console.error('Drafting failed', p.siteId, p.jobId, raw);
      await step.do('fail', async () => {
        const site = await db.getSite(env.DB, p.siteId);
        if (site?.status === 'building') {
          await db.setSiteStatus(env.DB, p.siteId, db.parseContent(site.content).projects.length ? 'ready' : 'draft');
        }
        // A draft that failed does not use up one of the student's drafts.
        if (site) await db.refundDraft(env.DB, p.siteId);
        await db.updateJob(env.DB, p.jobId, { status: 'error', error: message });
        return true;
      });
    }
  }
}

const rank = (order: string[], id: string) => {
  const i = order.indexOf(id);
  return i === -1 ? order.length : i;
};

/** A short description of a design, so a redesign can move away from it. */
function summarize(d: Design): string {
  return `${describeDesign(d).replace(/^A quick shuffle: /, '')} Colours: background ${d.colors.background}, accent ${d.colors.accent}. Layout: ${d.layout.hero} hero, ${d.layout.work} work list, ${d.layout.project} project pages, ${d.layout.nav} navigation.`;
}
