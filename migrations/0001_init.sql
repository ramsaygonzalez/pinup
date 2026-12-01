-- Wallspace database. Times are milliseconds since 1970 (Date.now()).

CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name          TEXT,
  created_at    INTEGER NOT NULL
);

-- A browser that is signed in. The cookie holds a random token; only its hash is stored.
CREATE TABLE sessions (
  token_hash    TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at    INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

-- Six-digit sign-in codes sent by email. Only a hash of the code is stored.
CREATE TABLE login_codes (
  email         TEXT NOT NULL COLLATE NOCASE,
  code_hash     TEXT NOT NULL,
  attempts      INTEGER NOT NULL DEFAULT 0,
  expires_at    INTEGER NOT NULL,
  created_at    INTEGER NOT NULL
);
CREATE INDEX login_codes_email ON login_codes(email);

CREATE TABLE sites (
  id                 TEXT PRIMARY KEY,
  user_id            TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- The student's address: <slug>.SITES_DOMAIN. Chosen when publishing.
  slug               TEXT UNIQUE,
  -- draft: being set up · building: Claude is drafting · ready: draft done, not live
  -- published: live · suspended: taken down by an admin
  status             TEXT NOT NULL DEFAULT 'draft',
  -- The working copy the student edits (JSON, see src/content/schema.ts).
  content            TEXT NOT NULL,
  -- What visitors see. Copied from content when the student publishes.
  published_content  TEXT,
  -- Paid plan: starter | pro | signature. NULL until paid.
  plan               TEXT,
  paid_until         INTEGER,
  stripe_customer_id     TEXT,
  stripe_subscription_id TEXT,
  -- Custom domain (pro plans), e.g. "mayatorres.com".
  custom_domain      TEXT UNIQUE COLLATE NOCASE,
  -- none | requested (we register it) | pending (waiting for DNS/SSL) | active | error
  domain_status      TEXT NOT NULL DEFAULT 'none',
  domain_hostname_id TEXT,
  domain_note        TEXT,
  -- How many AI drafts this site has used (each costs money; see src/config.ts).
  drafts_used        INTEGER NOT NULL DEFAULT 0,
  -- none | flagged (held for a person to look at) | approved
  review_status      TEXT NOT NULL DEFAULT 'none',
  review_note        TEXT,
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL,
  published_at       INTEGER
);
CREATE INDEX sites_user ON sites(user_id);

-- Files a student uploaded. The bytes live in R2 under assets/<site_id>/<id>/...
CREATE TABLE assets (
  id          TEXT PRIMARY KEY,
  site_id     TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  -- image (portfolio work) | portrait | resume
  kind        TEXT NOT NULL,
  filename    TEXT,
  width       INTEGER,
  height      INTEGER,
  -- Image widths stored in R2, as JSON, e.g. [480,960,1600]
  variants    TEXT,
  -- Up to 6 colours sampled from the image in the browser, as JSON. Helps Claude pick a palette.
  colors      TEXT,
  bytes       INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);
CREATE INDEX assets_site ON assets(site_id);

-- AI drafting runs. id is also the Workflow instance id.
CREATE TABLE jobs (
  id          TEXT PRIMARY KEY,
  site_id     TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  -- queued | running | done | error
  status      TEXT NOT NULL,
  -- What the student sees while waiting, e.g. "Reading your résumé".
  step        TEXT,
  error       TEXT,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX jobs_site ON jobs(site_id);

-- Token use per Claude call, to keep an eye on cost.
CREATE TABLE ai_usage (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id       TEXT,
  job_id        TEXT,
  purpose       TEXT NOT NULL,
  model         TEXT NOT NULL,
  input_tokens  INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL
);

-- Stripe Checkout sessions and what they paid for.
CREATE TABLE payments (
  id          TEXT PRIMARY KEY,
  site_id     TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  plan        TEXT NOT NULL,
  -- open | paid | expired
  status      TEXT NOT NULL,
  amount      INTEGER,
  currency    TEXT,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX payments_site ON payments(site_id);

-- Stripe webhook events already handled, so a resent event is not applied twice.
CREATE TABLE stripe_events (
  id          TEXT PRIMARY KEY,
  created_at  INTEGER NOT NULL
);
