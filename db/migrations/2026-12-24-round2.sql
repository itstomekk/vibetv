-- Round 2 (2026-12-24): server-side sessions, telemetry caps, legacy tokens disabled.
-- Idempotent: safe to run again.
CREATE TABLE IF NOT EXISTS sessions (
  id_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions (user_id);
CREATE TABLE IF NOT EXISTS tv_test_run_usage (
  run_id TEXT PRIMARY KEY,
  events INTEGER NOT NULL DEFAULT 0,
  bytes INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (run_id) REFERENCES tv_test_runs(id) ON DELETE CASCADE
);
INSERT INTO tv_test_run_usage (run_id, events, bytes)
  SELECT r.id,
         (SELECT COUNT(*) FROM tv_test_events e WHERE e.run_id = r.id),
         length(r.device) + COALESCE((SELECT SUM(length(e.payload) + length(e.phase) + length(e.kind)) FROM tv_test_events e WHERE e.run_id = r.id), 0)
  FROM tv_test_runs r
  WHERE true
ON CONFLICT(run_id) DO NOTHING;
-- Nothing in the app validates access or hub tokens; disable the migrated ones.
UPDATE access_tokens SET is_active = 0 WHERE is_active = 1;
UPDATE hub_tokens SET is_active = 0 WHERE is_active = 1;
