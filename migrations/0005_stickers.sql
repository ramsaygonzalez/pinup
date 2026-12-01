-- Wallspace Community, part 3: crit stickers, and blocking a person.

-- A sticker one student stuck on a portfolio (project_id '') or on one of its
-- projects. One of each kind per person per target.
CREATE TABLE reactions (
  site_id     TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  -- '' for the whole portfolio, else the project's id (see src/content/schema.ts).
  project_id  TEXT NOT NULL DEFAULT '',
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('clap', 'fire', 'idea', 'pin')),
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (site_id, project_id, user_id, kind)
);
CREATE INDEX reactions_user ON reactions(user_id);
CREATE INDEX reactions_created ON reactions(created_at);

-- People a portfolio's owner has blocked: they can no longer see or react to
-- anything of the owner's.
CREATE TABLE blocks (
  owner_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (owner_id, blocked_id)
);
CREATE INDEX blocks_blocked ON blocks(blocked_id);
