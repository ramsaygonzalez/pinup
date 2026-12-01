-- Counting how often something happens in a window of time (codes sent per
-- hour, comments per day). One row per thing counted; see src/lib/limits.ts.
CREATE TABLE rate_counts (
  key           TEXT PRIMARY KEY,
  n             INTEGER NOT NULL,
  window_start  INTEGER NOT NULL
);
CREATE INDEX rate_counts_window ON rate_counts(window_start);

-- Indexes for queries that already exist (admin pages, Stripe webhooks, clean-up).
CREATE INDEX sites_status ON sites(status);
CREATE INDEX sites_subscription ON sites(stripe_subscription_id) WHERE stripe_subscription_id IS NOT NULL;
CREATE INDEX sites_domain_status ON sites(domain_status) WHERE domain_status <> 'none';
CREATE INDEX jobs_status ON jobs(status, updated_at);
CREATE INDEX ai_usage_created ON ai_usage(created_at);
CREATE INDEX sessions_expires ON sessions(expires_at);
