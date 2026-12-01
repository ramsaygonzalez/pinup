-- Wallspace Community, part 1: schools and school-email verification.
-- A student proves they attend a school by confirming a code sent to a school
-- email address. Their sign-in email (users.email) never changes.

CREATE TABLE schools (
  id          TEXT PRIMARY KEY,
  -- Shown to students, e.g. "Clemson University". For a school we have no name
  -- for yet this is its domain, until an admin names it.
  name        TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);

-- Email domains that belong to a school. A school can have several.
CREATE TABLE school_domains (
  domain      TEXT PRIMARY KEY COLLATE NOCASE,
  school_id   TEXT NOT NULL REFERENCES schools(id) ON DELETE CASCADE
);
CREATE INDEX school_domains_school ON school_domains(school_id);

-- A code on its way to a school address. One at a time per person; only a
-- hash of the code is stored.
CREATE TABLE school_verifications (
  user_id     TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  email       TEXT NOT NULL COLLATE NOCASE,
  code_hash   TEXT NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0,
  expires_at  INTEGER NOT NULL,
  created_at  INTEGER NOT NULL
);

-- School addresses an admin has banned from the Community, stored as a keyed
-- hash so the list outlives a deleted account without keeping the address.
CREATE TABLE community_bans (
  email_hash  TEXT PRIMARY KEY,
  created_at  INTEGER NOT NULL
);

-- Other students see "First L." built from these, never the sign-in email.
ALTER TABLE users ADD COLUMN first_name TEXT;
ALTER TABLE users ADD COLUMN last_name TEXT;
ALTER TABLE users ADD COLUMN school_id TEXT REFERENCES schools(id);
-- The confirmed school address, lower case, with any "+tag" removed.
ALTER TABLE users ADD COLUMN school_email TEXT COLLATE NOCASE;
ALTER TABLE users ADD COLUMN school_verified_at INTEGER;
-- When they accepted the Community guidelines.
ALTER TABLE users ADD COLUMN community_joined_at INTEGER;
-- Set by an admin: this person can no longer use the Community.
ALTER TABLE users ADD COLUMN banned_at INTEGER;

-- One school address badges one account.
CREATE UNIQUE INDEX users_school_email ON users(school_email) WHERE school_email IS NOT NULL;
CREATE INDEX users_school ON users(school_id);
