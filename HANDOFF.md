# VibeTV migration handoff

Status: PARTIAL. Cloudflare test deployment and data import are in place, but email sign-in, full visual QA and a real TV test remain outstanding. Do not cut over yet.

- Repository: https://github.com/itstomekk/vibetv
- Test deployment: https://vibetv-4ux.pages.dev
- Current live site, unchanged: https://vibetv.thebitcoindistrict.com
- Cloudflare D1: `vibetv`, ID `2c229b9e-bd88-425b-b950-1497c66db57f`
- First GitHub Actions deploy: https://github.com/itstomekk/vibetv/actions/runs/48002589482 (passed).

## Data

Old dump vs D1 counts at migration (test data removed):

| Table | Old | D1 |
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

Three auth profiles were preserved with their IDs. Passwords could not be exported. Existing API key hashes were copied, but an original raw API key was not available to test. Access and hub token values were hashed; the exported app has no active token validation or token display path. Old access/hub tokens had permissive read policies: rotate them before implementing any future token-based access. New token-table defaults are not consistently hashed; do not use these tables for new credentials until corrected.

## Replacements and limitations

- Auth: signed HttpOnly session cookies, email one-time links and a new admin-password fallback. Password/session secret values are stored in the owner's `.secrets` folder, not this repo. The old hardcoded development login was removed from the new app; rotate or delete that old account on Lovable/Supabase after approval.
- Email: Resend HTTP implementation. Delivery is disabled because secrets `RESEND_API_KEY` and `EMAIL_FROM` are not set. A manually minted one-time link and admin-password login were tested; real email delivery was not.
- AI: no Lovable AI gateway usage found in the source or four edge functions, so no AI binding was needed. MCP is an API-key-authenticated integration, not an AI model.
- Storage: 36 files below 25 MiB copied into `public/media`, and references rewritten when present in the data. New uploads use D1 BLOBs with a 1.5 MiB cap, not R2. The following old public URLs still depend on Supabase and need R2 before its storage can be retired:
  - `1776110853267-d8k6fmzgmef.mov`: 348.29 MiB
  - `1776111429438-2g02yjalvu9.mp4`: 175.23 MiB
  - `1776118227547-3zn9va8aghr.mp4`: 175.23 MiB
  - `1776110844002-kmk9faxdlv.mp4`: 29.37 MiB
  - `1776120518610-0eu8yd97hpgk.mp4`: 29.37 MiB
- Four edge functions ported to Pages Functions: REST `/api/v1`, MCP `/api/mcp`, telemetry `/api/tv-test-ingest`, and allowed-email verification in auth. Old REST URLs and OAuth MCP integrations must be updated; MCP now uses a bearer API key.
- Migrated static media cannot currently be deleted through the storage API. New SVG uploads are refused and uploaded responses are sandboxed.
- Existing sessions are stateless and last 30 days; removing a user's access does not revoke an already issued session immediately. Email requests also accept existing profiles, not just the allowlist. Cookie-authenticated mutations lack an explicit same-origin/CSRF check. Review these controls before cutover. TV telemetry accepts unauthenticated writes with rate limits but needs tighter per-run storage caps. Email link scanners can consume a one-time link.
- ESLint reports 49 errors and 16 warnings, mostly inherited `no-explicit-any`; build and TypeScript checks pass. The real-world TV player and each slide type still need a physical-device test.

## Verification

- D1 row counts matched all 16 dumped tables as listed above.
- Live API integration test: 76/76 checks passed after the security changes, including auth, ownership, upload, REST, MCP and test-row cleanup. SVG rejection and hidden-PIN filtering/sorting were also verified on the deployed site.
- Magic link verification and single-use session tested with a locally generated test token; real mail was not sent.
- Unit tests: 6 passed; app and functions TypeScript checks and production build passed.
- The supplied `qa_compare.py` timed out waiting for network idle. A DOM-content-loaded retry obtained desktop and mobile screenshots for five routes on both sites. Duna player looked the same apart from clock/progress timing; homepage previews differed in loading state and timing, with one embedded browser-error image visible on the new capture (cause not established). Original admin and synth pages auto-signed in, while the new pages show the intentional login gate, so authenticated visual parity remains unverified. Screenshots: local `ops/qa-retry/`. A physical TV test is still needed.

## Cutover, only after explicit approval

1. Set Pages secrets `RESEND_API_KEY` and `EMAIL_FROM` using a verified Resend sender, and test real email delivery. The existing required secrets are `SESSION_SECRET` and `ADMIN_PASSWORD`.
2. Resolve the remaining security and storage limitations above; move the five large videos to R2 and verify all media and API consumers, including existing API keys and the actual TVs.
3. Freeze edits on the Lovable site; re-export and reconcile every changed table and storage object since the migration, preserving ownership and secrets. Compare counts and spot-check content.
4. Confirm the existing DNS zone and custom-domain ownership; add `vibetv.thebitcoindistrict.com` to the `vibetv` Cloudflare Pages project, then update the relevant DNS record to the Pages target as instructed by Cloudflare, coordinating removal from Lovable if necessary. Do not change other records.
5. Verify HTTPS, public screen playback on each TV, admin login, playlists, API/MCP clients, telemetry, uploads, email and the social preview on the real domain. Ensure no `noindex` header remains on the custom domain.
6. Keep the old project and storage available for rollback until every dependency is moved and verified; do not delete them during cutover.
