// Admin pages (placeholder until written).
import { Hono } from 'hono';
import type { AppEnv } from '../lib/auth.ts';

export const admin = new Hono<AppEnv>();
admin.get('/', (c) => c.text('Admin coming soon'));
