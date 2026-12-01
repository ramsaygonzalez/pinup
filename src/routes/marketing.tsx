// Marketing pages (placeholder until written).
import { Hono } from 'hono';
import type { AppEnv } from '../lib/auth.ts';

export const marketing = new Hono<AppEnv>();
marketing.get('/', (c) => c.html('<h1>Pinup</h1><p><a href="/examples/poster/">Example</a></p>'));
