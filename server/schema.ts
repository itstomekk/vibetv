// Generated once from the Lovable column inventory (ops/gen_schema.py, outside git). Keep in sync with db/schema.sql.
// Column kinds drive JSON/boolean conversion between D1 (SQLite) and the API.
export type ColKind = 'text' | 'int' | 'num' | 'bool' | 'json' | 'array';
export const TABLES: Record<string, Record<string, ColKind>> = {
  "profiles": {
    "id": "text",
    "email": "text",
    "display_name": "text",
    "created_at": "text"
  },
  "user_roles": {
    "id": "text",
    "user_id": "text",
    "role": "text"
  },
  "allowed_admin_emails": {
    "id": "text",
    "email": "text",
    "created_at": "text"
  },
  "channels": {
    "id": "text",
    "user_id": "text",
    "name": "text",
    "slug": "text",
    "description": "text",
    "default_duration": "int",
    "transition_style": "text",
    "autoplay_videos": "bool",
    "mute_videos": "bool",
    "created_at": "text",
    "updated_at": "text",
    "ticker_enabled": "bool",
    "ticker_height": "int",
    "ticker_bg_color": "text",
    "ticker_bg_opacity": "num",
    "ticker_text": "text",
    "ticker_speed": "int",
    "show_progress_border": "bool",
    "logo_url": "text",
    "logo_max_width": "int",
    "logo_x": "int",
    "logo_y": "int",
    "logo_enabled": "bool",
    "ticker_font_family": "text",
    "clock_enabled": "bool",
    "clock_position": "text",
    "clock_show_blockheight": "bool",
    "clock_font_family": "text",
    "clock_font_size": "int",
    "clock_color": "text",
    "clock_blockheight_font_size": "int",
    "clock_blockheight_color": "text",
    "progress_border_width": "int",
    "progress_border_color": "text",
    "ticker_mode": "text"
  },
  "media": {
    "id": "text",
    "user_id": "text",
    "type": "text",
    "title": "text",
    "url": "text",
    "storage_path": "text",
    "thumb_url": "text",
    "tags": "array",
    "duration": "int",
    "file_size": "int",
    "created_at": "text",
    "tv_url": "text",
    "tv_storage_path": "text",
    "width": "int",
    "height": "int",
    "bitrate": "int",
    "framerate": "num",
    "codec": "text",
    "tv_safe": "text",
    "tv_warnings": "array"
  },
  "playlist_items": {
    "id": "text",
    "channel_id": "text",
    "user_id": "text",
    "type": "text",
    "title": "text",
    "url": "text",
    "media_id": "text",
    "content": "text",
    "duration": "int",
    "order_index": "int",
    "enabled": "bool",
    "notes": "text",
    "created_at": "text",
    "thumbnail_url": "text"
  },
  "overlays": {
    "id": "text",
    "user_id": "text",
    "name": "text",
    "config_json": "json",
    "created_at": "text"
  },
  "channel_overlays": {
    "channel_id": "text",
    "overlay_id": "text"
  },
  "player_configs": {
    "id": "text",
    "channel_id": "text",
    "config_json": "json",
    "exit_pin_hash": "text",
    "created_at": "text"
  },
  "access_tokens": {
    "id": "text",
    "channel_id": "text",
    "token": "text",
    "is_active": "bool",
    "created_at": "text"
  },
  "hub_tokens": {
    "id": "text",
    "token": "text",
    "user_id": "text",
    "name": "text",
    "is_active": "bool",
    "created_at": "text"
  },
  "api_keys": {
    "id": "text",
    "user_id": "text",
    "name": "text",
    "key_prefix": "text",
    "key_hash": "text",
    "is_active": "bool",
    "last_used_at": "text",
    "created_at": "text"
  },
  "synth_presets": {
    "id": "text",
    "name": "text",
    "config_json": "json",
    "created_by": "text",
    "created_at": "text",
    "updated_at": "text"
  },
  "synth_assignments": {
    "id": "text",
    "scope_type": "text",
    "scope_id": "text",
    "preset_id": "text",
    "enabled": "bool",
    "created_at": "text"
  },
  "tv_test_runs": {
    "id": "text",
    "channel_id": "text",
    "run_code": "text",
    "device": "json",
    "profile": "text",
    "started_at": "text",
    "ended_at": "text",
    "verdict": "json",
    "created_at": "text"
  },
  "tv_test_events": {
    "id": "int",
    "run_id": "text",
    "phase": "text",
    "kind": "text",
    "ts": "text",
    "payload": "json"
  }
};
export const TABLE_ORDER = ["profiles", "user_roles", "allowed_admin_emails", "channels", "media", "playlist_items", "overlays", "channel_overlays", "player_configs", "access_tokens", "hub_tokens", "api_keys", "synth_presets", "synth_assignments", "tv_test_runs", "tv_test_events"];
