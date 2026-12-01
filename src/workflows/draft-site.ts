// Drafting a site with Claude (placeholder until written).
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers';
import type { DraftParams, Env } from '../env.ts';

export class DraftSiteWorkflow extends WorkflowEntrypoint<Env, DraftParams> {
  async run(_event: WorkflowEvent<DraftParams>, _step: WorkflowStep): Promise<void> {}
}
