-- Anonymous chat: PostgreSQL schema
-- Run automatically by db.js on server startup, or manually with:
--   psql -d chatlogs -f schema.sql

CREATE TABLE IF NOT EXISTS chat_sessions (
  id               BIGSERIAL PRIMARY KEY,
  user_a_name      TEXT        NOT NULL,
  user_b_name      TEXT        NOT NULL,
  started_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ended_at         TIMESTAMPTZ,
  duration_seconds INTEGER,
  end_reason       TEXT
);

CREATE INDEX IF NOT EXISTS idx_chat_sessions_started_at ON chat_sessions (started_at);

CREATE TABLE IF NOT EXISTS messages (
  id          BIGSERIAL PRIMARY KEY,
  session_id  BIGINT      NOT NULL REFERENCES chat_sessions (id) ON DELETE CASCADE,
  sender_name TEXT        NOT NULL,
  content     TEXT        NOT NULL,
  sent_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_messages_session_id ON messages (session_id);
CREATE INDEX IF NOT EXISTS idx_messages_sent_at    ON messages (sent_at);

-- Aggregate view: stats per calendar day.
-- Updates automatically when chat_sessions / messages change.
CREATE OR REPLACE VIEW daily_stats AS
WITH session_days AS (
  SELECT DATE(started_at) AS day,
         COUNT(*)                                      AS sessions_count,
         COUNT(*) FILTER (WHERE ended_at IS NOT NULL)  AS completed_sessions,
         COALESCE(ROUND(AVG(duration_seconds))::INT, 0) AS avg_duration_seconds,
         COALESCE(MAX(duration_seconds), 0)            AS max_duration_seconds
  FROM chat_sessions
  GROUP BY DATE(started_at)
),
message_days AS (
  SELECT DATE(sent_at) AS day,
         COUNT(*)      AS messages_count
  FROM messages
  GROUP BY DATE(sent_at)
)
SELECT
  COALESCE(s.day, m.day)                      AS day,
  COALESCE(s.sessions_count, 0)               AS sessions_count,
  COALESCE(s.completed_sessions, 0)           AS completed_sessions,
  COALESCE(s.avg_duration_seconds, 0)         AS avg_duration_seconds,
  COALESCE(s.max_duration_seconds, 0)         AS max_duration_seconds,
  COALESCE(m.messages_count, 0)               AS messages_count
FROM session_days s
FULL OUTER JOIN message_days m ON s.day = m.day
ORDER BY day DESC;
