-- Wallspace Community, part 2: sharing a portfolio, and reporting one.

-- Who can see the portfolio in the Community: nobody but its owner, verified
-- students at the owner's school, or every verified student.
ALTER TABLE sites ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private'
  CHECK (visibility IN ('private', 'school', 'everyone'));
-- When it first became visible in the Community. Set once, so switching
-- sharing off and on again does not move it to the top of "newest".
ALTER TABLE sites ADD COLUMN shared_at INTEGER;
-- One of the disciplines in src/community/disciplines.ts, chosen when sharing.
ALTER TABLE sites ADD COLUMN discipline TEXT;
-- 1 = show the student's email and links in the Community view (hidden by default).
ALTER TABLE sites ADD COLUMN show_contact INTEGER NOT NULL DEFAULT 0;
-- open | approval (the owner approves each comment) | off
ALTER TABLE sites ADD COLUMN comments_mode TEXT NOT NULL DEFAULT 'open'
  CHECK (comments_mode IN ('open', 'approval', 'off'));
-- What the Wall shows for this portfolio (headline, cover image, colours,
-- display font), as JSON, rebuilt whenever the content is saved. NULL means
-- nothing has been drafted yet, so there is nothing to share.
ALTER TABLE sites ADD COLUMN card TEXT;
-- Stickers on the portfolio and its projects. Always written as a recount.
ALTER TABLE sites ADD COLUMN sticker_count INTEGER NOT NULL DEFAULT 0;
-- Set when an admin takes the portfolio out of the Community.
ALTER TABLE sites ADD COLUMN community_removed_at INTEGER;

-- The Wall's two orders, newest and most stickers. Queries must say
-- "visibility <> 'private'" exactly for these to be used.
CREATE INDEX sites_newest ON sites(shared_at, id) WHERE visibility <> 'private';
CREATE INDEX sites_top ON sites(sticker_count, id) WHERE visibility <> 'private';

-- Something a student reported. `snapshot` keeps what was reported and who
-- made it (as JSON), so the report still makes sense if it is later deleted.
CREATE TABLE reports (
  id            TEXT PRIMARY KEY,
  reporter_id   TEXT REFERENCES users(id) ON DELETE SET NULL,
  target_type   TEXT NOT NULL CHECK (target_type IN ('site', 'comment')),
  target_id     TEXT NOT NULL,
  site_id       TEXT REFERENCES sites(id) ON DELETE SET NULL,
  reason        TEXT NOT NULL,
  note          TEXT,
  snapshot      TEXT,
  -- open | actioned | dismissed
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'actioned', 'dismissed')),
  created_at    INTEGER NOT NULL,
  resolved_at   INTEGER,
  resolved_by   TEXT
);
-- One report per person per thing.
CREATE UNIQUE INDEX reports_once ON reports(reporter_id, target_type, target_id);
CREATE INDEX reports_open ON reports(status, created_at);
