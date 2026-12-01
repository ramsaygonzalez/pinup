-- Wallspace Community, part 4: comments and feedback on shared portfolios.

CREATE TABLE comments (
  id          TEXT PRIMARY KEY,
  site_id     TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  -- '' for the whole portfolio, else a project id.
  project_id  TEXT NOT NULL DEFAULT '',
  -- NULL once its author is gone; such a row only stays because it has replies.
  user_id     TEXT REFERENCES users(id) ON DELETE SET NULL,
  -- A reply to another comment (one level deep).
  parent_id   TEXT REFERENCES comments(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL DEFAULT 'comment' CHECK (kind IN ('comment', 'feedback')),
  -- What a feedback note is about. NULL for a plain comment.
  topic       TEXT CHECK (topic IN ('layout', 'writing', 'images', 'overall')),
  body        TEXT NOT NULL,
  -- pending:  just posted, being screened. Nobody but its author sees it.
  -- visible:  everyone who can see the portfolio sees it.
  -- review:   held by screening, for an admin to look at. The portfolio's owner is not shown it.
  -- approval: passed screening; waiting for the owner, who asked to approve comments first.
  -- hidden:   hidden by the owner (they can show it again).
  -- removed:  removed by an admin.
  -- deleted:  deleted by its author or the owner, kept (emptied) only because it has replies.
  status      TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'visible', 'review', 'approval', 'hidden', 'removed', 'deleted')),
  -- Why screening held it: one of the reasons in src/ai/screen.ts.
  held_reason TEXT,
  -- Set by the owner on a feedback note.
  owner_mark  TEXT CHECK (owner_mark IN ('helpful', 'done')),
  created_at  INTEGER NOT NULL,
  -- When it became visible (later than created_at if it waited for approval).
  visible_at  INTEGER,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX comments_site ON comments(site_id, created_at);
CREATE INDEX comments_user ON comments(user_id, created_at);
CREATE INDEX comments_parent ON comments(parent_id);
CREATE INDEX comments_status ON comments(status, created_at);
CREATE INDEX comments_visible ON comments(visible_at);
