# VibeTV migration handoff

Status (round 2, 2026-12-24): DONE on pages.dev, waiting for a real TV test and Tomek's go for cutover.
Data, storage and the five large videos are off Lovable/Supabase storage. Email sign-in stays off until a Resend
key exists (decision paused by Tomek); the admin password login works. Do not cut over before the real TV test below.

- Repository: https://github.com/itstomekk/vibetv
- Test deployment: https://vibetv-4ux.pages.dev
- Large-video host (separate Pages project, not in git): https://vibetv-media.pages.dev
- Current live site, unchanged: https://vibetv.thebitcoindistrict.com
- Cloudflare D1: `vibetv`, ID `2c229b9e-bd88-425b-b950-1497c66db57f`
- Latest GitHub Actions deploy: https://github.com/itstomekk/vibetv/actions/runs/51697059455 (passed)

## Data (round 2 merge against the 2026-12-23 backup)

D1 was exported first (`ops/d1-before-round2.sql`, local only). The fresh backup has no new rows, no deleted rows
and no rows with a newer `updated_at` than D1, so nothing had to be inserted or updated. Nothing was deleted.
The backup's code is identical to the first export (only two binary files are missing from the backup), so there
were no code changes to port. All 41 storage objects were already handled (36 small files in `public/media`,
5 large videos on vibetv-media).

| Table | Backup | D1 |
|---|---:|---:|
| profiles | 3 | 3 |
| user_roles | 3 | 3 |
| allowed_admin_emails | 1 | 1 |
| channels | 5 | 5 |
| media | 28 | 28 |
| playlist_items | 53 | 53 |
| overlays | 0 | 0 |
| channel_overlays | 0 | 0 |
| player_configs | 5 | 5 |
| access_tokens | 3 | 3 |
| hub_tokens | 3 | 3 |
| api_keys | 1 | 1 |
| synth_presets | 4 | 4 |
| synth_assignments | 0 | 0 |
| tv_test_runs | 3 | 3 |
| tv_test_events | 427 | 427 |

New infrastructure tables (kept): files 0, login_tokens 0, rate_limits 6, sessions 0, tv_test_run_usage 3.

## The five large videos (no R2)

Two pairs are byte-identical duplicates (same SHA-256), so three distinct files are stored:

| File | Size | SHA-256 (start) |
|---|---:|---|
| 1776110853267-d8k6fmzgmef.mov (4K H.264, 68 Mbit/s, 42 s) | 348.3 MiB | 71d46dc5bf4fbbff |
| 1776111429438-2g02yjalvu9.mp4 = 1776118227547-3zn9va8aghr.mp4 | 175.2 MiB | cc4ffe08086339aa |
| 1776110844002-kmk9faxdlv.mp4 = 1776120518610-0eu8yd97hpgk.mp4 | 29.4 MiB | 50a19ae5c391eedb |

- Pages project `vibetv-media`, deployed directly with wrangler from `ops/media-site/` (`build.py` cuts each file
  into 20 MiB raw pieces under `/p/<hash>/`; a Pages Function at `/v/<original name>` joins them and supports HTTP
  Range: 206, Content-Range, suffix ranges, 416, HEAD, CORS). The player needs no change: it gets a normal MP4/MOV URL.
- Originals and `SHA256SUMS.json` are kept in `ops/media-originals/` (gitignored). Extra light copy:
  `1776110853267-d8k6fmzgmef-1080p.mp4` (1080p, 62.6 MiB) on the same host, not used by any row.
- Proof: full download through the new URL gives the original SHA-256 for all five names; Range reads return exact
  bytes (55/55 checks, `ops/verify_media_full.log`). Firefox plays and seeks all of them. The 4K .mov starts slowly
  (0.1 to 0.2 s played after 4 s) on the old Supabase URL and the new URL alike, so that is the file's bit rate, not the move.
- D1: 5 media rows and 1 playlist row (Duna, enabled) now point at vibetv-media. Nothing points at Supabase storage.
  Old URLs for rollback: `https://ngrbjxwofeghgngmuvfu.supabase.co/storage/v1/object/public/media/a3af1956-09f4-4d2d-91ba-ac9986bd1443/<name>`.

## Security changes (round 2)

- Sessions are server side (`sessions` table, only a SHA-256 of the session id is stored). Logout deletes the row;
  `POST /api/auth/logout-all` ends every session of the user (API only, no button yet). 30-day lifetime.
- Cookie-authenticated writes (db writes, upload, login, logout) are refused with 403 when `Origin` is foreign or
  `Sec-Fetch-Site` is cross-site. API-key routes (`/api/v1`, `/api/mcp`) are not cookie based and unaffected.
- Email links are minted only for addresses on `allowed_admin_emails` (answer is always 200, no enumeration).
  2 of 3 profiles are not on the allowlist, so they can only use the admin password until Tomek adds them.
- Telemetry (`/api/tv-test-ingest`): 50 runs per screen per day, 20,000 events and 4 MiB per run, 20 KB per JSON field.
- The 3 migrated access tokens and 3 hub tokens are disabled (`is_active = 0`); the app never read them. New inserts
  and re-enabling are refused. API keys must be stored as hashes (a raw `vtv_` key is refused with 422).
- `/api/frameable` checks X-Frame-Options and CSP frame-ancestors so website slides that refuse framing go straight
  to a screenshot.

## Player fixes found in the round 2 check

- Home page broken image: the home tiles and the player mounted a website iframe before knowing if the site allows
  framing, so Firefox showed its "Can't open this page" error (situationroom.space sends X-Frame-Options SAMEORIGIN,
  mempool.space sends frame-ancestors 'self'). Now the iframe waits for the frame check (max 2.5 s) and those slides
  show a thum.io screenshot instead. The old site still shows the error page for these slides.
- Duna slide `roatan.biz/free-cities-agenda/` (saved without https://) rendered as a black slide on the new site
  because the same-origin guard read it as a path on this site. Fixed: it now loads https://roatan.biz/free-cities-agenda/.
  That page returns 404 today; the old site shows its own 404 page for this slide. Tomek should fix or remove the slide.

## What was tested and how (2026-12-24)

- `ops/state_check.py`: counts above, no leftover test rows, nothing on Supabase storage, tokens disabled.
- `ops/round2_test.py` against pages.dev: 33/33 (sessions, revoke, logout-all, Origin checks, allowlist, telemetry
  caps, token tables, frame check). `ops/api_test.py`: 76/76 (all API routes the frontend, REST and MCP use).
- `ops/admin_ui_test.py`, headless Firefox, admin password login: created a screen, added one slide of each URL
  type plus an upload (D1 file), renamed the screen, uploaded and deleted a media item, played the screen, deleted
  everything through the UI. 11/11; counts were back to the start before the safety cleanup ran.
- `ops/slide_type_test.py`: YouTube slide plays; a site that refuses framing shows a screenshot, no error page (7/7).
- `ops/player_qa.py` + `ops/qa_pair.py`: every screen (bitcoin-center-amity-age, duna, golfcup, test, t), every
  slide, old vs new, Firefox 1920x1080, paired by slide content. Differences: (1) framing-refused sites show a
  screenshot on new, an error page on old; (2) the first thum.io capture can take several seconds, so one mempool
  slide was still black at 8 s; (3) video frames differ by play position; (4) clocks and block height move. Everything
  else matched within 0 to 6 percent of pixels (live pages changing). Screen `t` is empty on both.
- Home page old vs new (`ops/home_check.py`): same layout; only the Amity tile differs (screenshot vs blank frame).
- Not tested: a real TV, real email delivery, existing API key clients (raw key unknown), MCP clients, playback on
  very old TV browsers.

Note for future test runs: on this PC a headful Playwright Firefox window does not render when the screen is locked
(clicks, screenshots and CSS animations hang). Run the scripts headless (default now; `HEADFUL=1` to watch).

## Replacements and limitations

- Auth: signed HttpOnly session cookies backed by D1, one-time email links (allowlist only) and an admin-password
  fallback. Secret values live in `C:\Users\Lenovo\.secrets\vibetv-*.txt`, not in this repo. The old hardcoded
  development login was removed; rotate or delete that account on Lovable/Supabase after approval.
- Email: Resend HTTP code, off while `RESEND_API_KEY` and `EMAIL_FROM` are unset (logs and still succeeds).
- AI: none used, no binding needed.
- Storage: small files in `public/media`, new uploads as D1 BLOBs (1.5 MiB cap), large videos on vibetv-media.
  Pages limits: 20,000 files and 25 MiB per file per project; vibetv-media uses 36 static files plus one function.
- Four edge functions ported: REST `/api/v1`, MCP `/api/mcp` (bearer API key, not OAuth), telemetry, auth.
  Old REST URLs and OAuth MCP integrations must be updated after cutover.
- Migrated static media cannot be deleted through the app (they are repo files). SVG uploads are refused.
- ESLint still reports inherited `no-explicit-any` errors; build, TypeScript and unit tests pass.

## Secrets

Set: `SESSION_SECRET`, `ADMIN_PASSWORD` (Pages secrets). Still to set when Tomek decides on email: `RESEND_API_KEY`,
`EMAIL_FROM`. GitHub repo secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` are set.

## Real TV test checklist (Tomek)

1. On each TV open `https://vibetv-4ux.pages.dev/s/<screen>` (duna, golfcup, bitcoin-center-amity-age, test).
2. Let it run two full loops. Every slide should show: images, the Duna video (from vibetv-media), live pages, and a
   screenshot for situationroom.space and mempool.space (these show an error page on the old site).
3. Check the video starts within a few seconds and loops; check the ticker, clock, logo and progress border.
4. Leave one TV on for a few hours: no black screen, no sleep, auto reload still works.
5. Turn the TV off and on: it should come back to the same screen.
6. Sign in at `https://vibetv-4ux.pages.dev/admin` with the admin password, change a slide's duration, confirm the
   TV picks it up, then change it back.
7. Note any TV model where something fails and the slide it failed on.

## Cutover, only after explicit approval

1. Run the real TV checklist above on pages.dev.
2. Freeze edits on the Lovable site; re-run `ops/merge_round2.py` against a fresh backup (dry run first, then
   `--apply`) and `ops/state_check.py`; compare counts.
3. Add `vibetv.thebitcoindistrict.com` as a custom domain of the `vibetv` Pages project and change only that DNS
   record to the Pages target Cloudflare shows, coordinating removal of the domain from Lovable. Do not touch other records.
4. Remove the `X-Robots-Tag: noindex` lines from `public/_headers` (they only match pages.dev hosts, but check).
5. Verify HTTPS, each TV, admin login, playlists, API/MCP clients (new bearer keys), telemetry, uploads and the
   social preview on the real domain.
6. Keep the old Lovable project and Supabase storage for rollback until all of this is verified; delete nothing.
7. Later, if R2 is ever enabled: the vibetv-media files can move there; until then they stay on vibetv-media.
