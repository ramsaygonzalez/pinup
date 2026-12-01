// One place where Wallspace calls Claude. Every call streams (drafts can take a
// few minutes), asks for JSON that matches a zod schema, records the tokens it
// used, and turns failures into errors the drafting workflow understands:
// AiRetry (try the step again later) or AiStop (give up with a message the
// student can read).
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { z } from 'zod';
import type { Env } from '../env.ts';
import * as db from '../lib/db.ts';

export const MODEL = 'claude-opus-5-5';

/** A failure worth retrying (rate limit, overload, network). */
export class AiRetry extends Error {}

/** A failure that will not get better on its own. `message` is shown to the student. */
export class AiStop extends Error {}

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface AskOptions<S extends z.ZodType> {
  env: Env;
  siteId: string;
  jobId: string;
  /** Recorded with the token counts, e.g. "profile". */
  purpose: string;
  system: string;
  content: Anthropic.Beta.BetaContentBlockParam[];
  schema: S;
  effort: Effort;
  maxTokens: number;
}

export async function ask<S extends z.ZodType>(o: AskOptions<S>): Promise<z.infer<S>> {
  if (!o.env.ANTHROPIC_API_KEY) throw new AiStop('Drafting is not switched on yet. Please try again later.');
  const client = new Anthropic({ apiKey: o.env.ANTHROPIC_API_KEY, maxRetries: 2, timeout: 15 * 60 * 1000 });

  let message;
  try {
    const stream = client.beta.messages.stream({
      model: MODEL,
      max_tokens: o.maxTokens,
      // If a safety check declines the request, the API retries it on a
      // fallback model inside the same call instead of failing the draft.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      thinking: { type: 'adaptive' },
      output_config: { effort: o.effort, format: betaZodOutputFormat(o.schema) },
      system: o.system,
      messages: [{ role: 'user', content: o.content }],
    });
    message = await stream.finalMessage();
  } catch (error) {
    if (error instanceof Anthropic.RateLimitError || error instanceof Anthropic.InternalServerError || error instanceof Anthropic.APIConnectionError) {
      throw new AiRetry(`Claude is busy (${(error as Error).message})`);
    }
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
      console.error('Claude rejected the API key', (error as Error).message);
      throw new AiStop('Drafting is not working on our side right now. We have been told and will fix it soon.');
    }
    if (error instanceof Anthropic.BadRequestError) {
      console.error('Claude rejected the request', o.purpose, (error as Error).message);
      throw new AiStop('Some of your files could not be read. Try removing very large or unusual files and drafting again.');
    }
    if (error instanceof Anthropic.APIError) {
      const status = (error as InstanceType<typeof Anthropic.APIError>).status ?? 0;
      if (status === 408 || status === 409 || status >= 500) throw new AiRetry(`Claude error ${status}`);
      console.error('Claude error', o.purpose, status, (error as Error).message);
      throw new AiStop('Drafting failed. Please try again in a few minutes.');
    }
    throw error;
  }

  await db.recordUsage(o.env.DB, {
    siteId: o.siteId,
    jobId: o.jobId,
    purpose: o.purpose,
    model: message.model,
    input: (message.usage.input_tokens ?? 0) + (message.usage.cache_read_input_tokens ?? 0) + (message.usage.cache_creation_input_tokens ?? 0),
    output: message.usage.output_tokens ?? 0,
  });

  if (message.stop_reason === 'refusal') {
    console.error('Claude declined', o.purpose, message.stop_details);
    throw new AiStop('We could not draft a site from these files. If you think that is a mistake, email us and we will take a look.');
  }
  if (message.stop_reason === 'max_tokens') {
    console.error('Claude ran out of room', o.purpose, message.usage.output_tokens);
    throw new AiStop('There was more to write than we could fit in one go. Try fewer images, or split very long PDFs, and draft again.');
  }
  if (message.parsed_output == null) {
    // Rare: the reply did not match the schema. Another try usually works.
    throw new AiRetry(`Claude's reply for ${o.purpose} could not be read`);
  }
  return message.parsed_output as z.infer<S>;
}
