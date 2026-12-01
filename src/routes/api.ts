// The JSON API the wizard talks to (placeholder until written).
import { Hono } from 'hono';
import type { AppEnv } from '../lib/auth.ts';

export const api = new Hono<AppEnv>();
api.all('*', (c) => c.json({ ok: false, error: 'Not found.' }, 404));
