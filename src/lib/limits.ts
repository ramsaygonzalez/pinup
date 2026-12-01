// Limits that last longer than a minute (codes per hour, comments per day),
// counted in the database. The per-minute limits use Cloudflare's rate-limit
// bindings (wrangler.jsonc); those are optional, so these are the backstop.

/**
 * Counts one more event for `key` and says whether it is still within `limit`
 * for the current window. The count and the check are one statement, so two
 * requests at the same moment cannot both slip under the limit.
 */
export async function withinLimit(db: D1Database, key: string, limit: number, windowMs: number, at = Date.now()): Promise<boolean> {
  const row = await db.prepare(
    `INSERT INTO rate_counts (key, n, window_start) VALUES (?1, 1, ?2)
     ON CONFLICT(key) DO UPDATE SET
       n = CASE WHEN rate_counts.window_start <= ?3 THEN 1 ELSE rate_counts.n + 1 END,
       window_start = CASE WHEN rate_counts.window_start <= ?3 THEN ?2 ELSE rate_counts.window_start END
     RETURNING n`,
  ).bind(key, at, at - windowMs).first<{ n: number }>();
  return (row?.n ?? 1) <= limit;
}

/** Forgets counts whose window ended a while ago. */
export async function purgeLimits(db: D1Database, olderThanMs = 2 * 86_400_000, at = Date.now()): Promise<void> {
  await db.prepare('DELETE FROM rate_counts WHERE window_start < ?').bind(at - olderThanMs).run();
}

export const HOUR = 3_600_000;
export const DAY = 86_400_000;
