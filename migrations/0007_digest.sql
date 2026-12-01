-- Wallspace Community, part 5: an email, once a day at most, when a student's
-- portfolio got new stickers or notes.

-- daily | off
ALTER TABLE users ADD COLUMN digest TEXT NOT NULL DEFAULT 'daily' CHECK (digest IN ('daily', 'off'));
-- When the last one was sent, so the next one only counts what is new.
ALTER TABLE users ADD COLUMN digest_sent_at INTEGER;
