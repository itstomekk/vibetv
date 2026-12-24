-- VibeTV D1 schema, generated once from the Lovable (Postgres) column inventory.
-- Postgres types: uuid/timestamptz/text -> TEXT, boolean -> INTEGER 0/1, jsonb and text[] -> JSON TEXT.
-- D1 enforces foreign keys (ON DELETE CASCADE as in Postgres).

CREATE TABLE IF NOT EXISTS profiles (
  id TEXT NOT NULL,
  email TEXT,
  display_name TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (id)
);
CREATE TABLE IF NOT EXISTS user_roles (
  id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))),
  user_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin',
  PRIMARY KEY (id),
  UNIQUE (user_id, role),
  FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS allowed_admin_emails (
  id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))),
  email TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (id),
  UNIQUE (email)
);
CREATE TABLE IF NOT EXISTS channels (
  id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))),
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  description TEXT DEFAULT '',
  default_duration INTEGER NOT NULL DEFAULT 10,
  transition_style TEXT NOT NULL DEFAULT 'fade',
  autoplay_videos INTEGER NOT NULL DEFAULT 1,
  mute_videos INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ticker_enabled INTEGER NOT NULL DEFAULT 0,
  ticker_height INTEGER NOT NULL DEFAULT 48,
  ticker_bg_color TEXT NOT NULL DEFAULT '#000000',
  ticker_bg_opacity REAL NOT NULL DEFAULT 0.85,
  ticker_text TEXT NOT NULL DEFAULT '',
  ticker_speed INTEGER NOT NULL DEFAULT 20,
  show_progress_border INTEGER NOT NULL DEFAULT 1,
  logo_url TEXT,
  logo_max_width INTEGER NOT NULL DEFAULT 150,
  logo_x INTEGER NOT NULL DEFAULT 5,
  logo_y INTEGER NOT NULL DEFAULT 5,
  logo_enabled INTEGER NOT NULL DEFAULT 0,
  ticker_font_family TEXT NOT NULL DEFAULT 'Inter',
  clock_enabled INTEGER NOT NULL DEFAULT 0,
  clock_position TEXT NOT NULL DEFAULT 'top-right',
  clock_show_blockheight INTEGER NOT NULL DEFAULT 0,
  clock_font_family TEXT NOT NULL DEFAULT 'JetBrains Mono',
  clock_font_size INTEGER NOT NULL DEFAULT 14,
  clock_color TEXT NOT NULL DEFAULT '#fcd34d',
  clock_blockheight_font_size INTEGER NOT NULL DEFAULT 10,
  clock_blockheight_color TEXT NOT NULL DEFAULT '#f59e0b',
  progress_border_width INTEGER NOT NULL DEFAULT 3,
  progress_border_color TEXT NOT NULL DEFAULT '#D4A843',
  ticker_mode TEXT NOT NULL DEFAULT 'over',
  PRIMARY KEY (id),
  UNIQUE (slug),
  FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS media (
  id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))),
  user_id TEXT NOT NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  url TEXT,
  storage_path TEXT,
  thumb_url TEXT,
  tags TEXT DEFAULT '[]',
  duration INTEGER,
  file_size INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  tv_url TEXT,
  tv_storage_path TEXT,
  width INTEGER,
  height INTEGER,
  bitrate INTEGER,
  framerate REAL,
  codec TEXT,
  tv_safe TEXT DEFAULT 'unknown',
  tv_warnings TEXT DEFAULT '[]',
  PRIMARY KEY (id),
  FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS playlist_items (
  id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))),
  channel_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  url TEXT,
  media_id TEXT,
  content TEXT,
  duration INTEGER NOT NULL DEFAULT 10,
  order_index INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  thumbnail_url TEXT,
  PRIMARY KEY (id),
  FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE,
  FOREIGN KEY (media_id) REFERENCES media(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS overlays (
  id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))),
  user_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT 'Default Overlay',
  config_json TEXT NOT NULL DEFAULT '{"clock":{"format":"24","enabled":false,"position":"top-right","timezone":"UTC"},"ticker":{"text":"Breaking news ticker text goes here","speed":50,"enabled":false,"bgOpacity":0.9},"logoBug":{"url":"","size":80,"enabled":false,"opacity":1,"position":"top-left"},"lowerThird":{"text":"","height":60,"enabled":false,"bgOpacity":0.8,"textColor":"#ffffff"}}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (id),
  FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS channel_overlays (
  channel_id TEXT NOT NULL,
  overlay_id TEXT NOT NULL,
  PRIMARY KEY (channel_id, overlay_id),
  FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE,
  FOREIGN KEY (overlay_id) REFERENCES overlays(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS player_configs (
  id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))),
  channel_id TEXT NOT NULL,
  config_json TEXT NOT NULL DEFAULT '{"kioskMode":true,"showCursor":false}',
  exit_pin_hash TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (id),
  UNIQUE (channel_id),
  FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS access_tokens (
  id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))),
  channel_id TEXT NOT NULL,
  token TEXT NOT NULL DEFAULT (lower(hex(randomblob(32)))),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (id),
  UNIQUE (token),
  FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS hub_tokens (
  id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))),
  token TEXT NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  user_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT 'Default Hub',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (id),
  UNIQUE (token),
  FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))),
  user_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT 'API key',
  key_prefix TEXT NOT NULL,
  key_hash TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  last_used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (id),
  UNIQUE (key_hash),
  FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS synth_presets (
  id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))),
  name TEXT NOT NULL DEFAULT 'Default Preset',
  config_json TEXT NOT NULL DEFAULT '{"delay":{"wet":0.2,"time":"8n","feedback":0.3},"drone":{"octave":2,"volume":-20,"enabled":true},"pluck":{"volume":-15,"density":0.3,"enabled":true,"octaveRange":[3,5]},"scale":"minor","tempo":60,"filter":{"type":"lowpass","frequency":2000},"reverb":{"wet":0.6,"decay":4},"enabled":false,"texture":{"type":"brown","volume":-25,"enabled":false},"rootNote":"C","synthType":"am","humanization":0.2,"masterVolume":-12}',
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (id)
);
CREATE TABLE IF NOT EXISTS synth_assignments (
  id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))),
  scope_type TEXT NOT NULL DEFAULT 'global',
  scope_id TEXT,
  preset_id TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (id),
  FOREIGN KEY (preset_id) REFERENCES synth_presets(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS tv_test_runs (
  id TEXT NOT NULL DEFAULT (lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))),
  channel_id TEXT NOT NULL,
  run_code TEXT NOT NULL DEFAULT (upper(substr(hex(randomblob(4)), 1, 6))),
  device TEXT NOT NULL DEFAULT '{}',
  profile TEXT NOT NULL DEFAULT 'short',
  started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ended_at TEXT,
  verdict TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (id),
  FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS tv_test_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL,
  phase TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL,
  ts TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  payload TEXT NOT NULL DEFAULT '{}',
  FOREIGN KEY (run_id) REFERENCES tv_test_runs(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS playlist_items_channel_idx ON playlist_items (channel_id, order_index);
CREATE INDEX IF NOT EXISTS media_user_idx ON media (user_id, created_at);
CREATE INDEX IF NOT EXISTS channels_user_idx ON channels (user_id, created_at);
CREATE INDEX IF NOT EXISTS api_keys_user_id_idx ON api_keys (user_id);
CREATE INDEX IF NOT EXISTS tv_test_runs_channel_idx ON tv_test_runs (channel_id, started_at);
CREATE INDEX IF NOT EXISTS tv_test_events_run_idx ON tv_test_events (run_id, ts);

-- Magic-link login tokens (sha256 of the emailed token; single use, 20 min).
CREATE TABLE IF NOT EXISTS login_tokens (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
-- Uploaded files (replaces the Supabase "media" bucket for new uploads; R2 is not enabled).
CREATE TABLE IF NOT EXISTS files (
  path TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  data BLOB NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
-- Fixed-window rate limits (key = purpose + salted IP hash).
CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  hits INTEGER NOT NULL
);
-- Server-side login sessions (sha256 of the random session id in the cookie). Deleting a row,
-- or the user's profile, revokes the session at once.
CREATE TABLE IF NOT EXISTS sessions (
  id_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions (user_id);
-- Per-run telemetry usage, so one unauthenticated TV test run cannot fill the database.
CREATE TABLE IF NOT EXISTS tv_test_run_usage (
  run_id TEXT PRIMARY KEY,
  events INTEGER NOT NULL DEFAULT 0,
  bytes INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (run_id) REFERENCES tv_test_runs(id) ON DELETE CASCADE
);
