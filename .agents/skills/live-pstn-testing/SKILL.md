---
name: live-pstn-testing
description: >-
  Starts and verifies the full live PSTN voice stack (PostgreSQL 16, Cloudflare
  tunnel, automatic .env PUBLIC_DOMAIN and Twilio VoiceUrl sync, Fastify gateway,
  and Phone Operator Human-ness Eval). Use when the user asks to bring the system
  up for a live phone call, verify database persistence, or evaluate live voice quality.
---

# Live PSTN Testing & Voice Verification

## 1. Ensure PostgreSQL 16 Is Running
1. Check port `5432`: `ss -tlnp | grep :5432` and `pgrep -af postgres`.
2. If stopped, ensure the devenv socket directory exists, clear any stale PID file, start PostgreSQL, and apply the schema:
   ```bash
   mkdir -p /run/user/1000/devenv-bbdf23b/postgres
   rm -f .devenv/state/postgres/postmaster.pid
   pg_ctl -D .devenv/state/postgres -l .devenv/state/postgres/postgres.log start
   psql -h 127.0.0.1 -p 5432 -d voice_gateway -f db/schema.sql
   ```
3. Verify live DB integration tests pass without skipping:
   ```bash
   npx vitest run tests/postgresLive.test.ts
   ```

## 2. Launch Tunnel + Gateway (`npm run live`)
1. Run `npm run live` (`scripts/startLiveTunnel.ts`) as a background daemon:
   - **Auto-starts local PostgreSQL 16** via `pg_ctl` (creating `unix_socket_directories` from `.devenv/state/postgres/postgresql.conf`) if `DATABASE_URL` targets `127.0.0.1:5432` and the port is closed.
   - **Named Tunnel (default when `CLOUDFLARED_TUNNEL_TOKEN` + custom `PUBLIC_DOMAIN` are set in `.env`):** Launches `cloudflared tunnel run --token <token>` inside WSL2 (stripping `CLOUDFLARED_TUNNEL_TOKEN` from `cloudflared`'s child env so it is never printed in logs). No Windows `cloudflared.exe service install` is needed — running `npm run live` connects the connector and unlocks **Continue** in Cloudflare Zero Trust.
   - **Quick Tunnel fallback (when `CLOUDFLARED_TUNNEL_TOKEN` is unset):** Launches `cloudflared tunnel --url http://localhost:3000`, captures `https://<random>.trycloudflare.com`, and updates `PUBLIC_DOMAIN` in `.env`.
   - Calls the Twilio REST API to set `VoiceUrl` (`POST`) to `https://<PUBLIC_DOMAIN>/voice/incoming`.
   - Launches `npm run dev` (`tsx watch`).
2. Never print `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `CLOUDFLARED_TUNNEL_TOKEN`, or raw phone numbers in logs.

## 3. Verify Live Endpoints & Operator Quality
1. Run `npm run check` (verifies all cloud APIs + public tunnel `https://<PUBLIC_DOMAIN>/healthz`) and probe live security & legal routes:
   - `GET /healthz` → `200` (`"status":"ok"`, `"adapterMode":"live"`)
   - `GET /admin/api/status` and `GET /office` without credentials → `401` when `ADMIN_PASSWORD` is set (any username works with Basic Auth)
   - `POST /voice/incoming` without a valid `X-Twilio-Signature` → `403`
   - `GET /privacy` and `GET /terms` without credentials → `200` (must remain public for Twilio A2P 10DLC reviewers)
2. Run the automated Phone Operator Human-ness Eval:
   ```bash
   npm run eval:operator                  # Scripted 6-persona live run (Claude Haiku)
   npm run eval:operator -- --dynamic     # Unscripted AI-caller vs. AI-operator flow test
   npm run eval:operator -- --judge-local # Live Claude Haiku operator graded by local qwen4-local
   npm run eval:operator -- --mock        # Fast offline deterministic smoke check
   ```

## 4. Clean Shutdown
1. Press `Ctrl+C` once in the terminal running `npm run live` to cleanly stop both `cloudflared` and `npm run dev`.
2. *(Optional)* Stop PostgreSQL 16 if not needed between sessions:
   ```bash
   pg_ctl -D .devenv/state/postgres stop
   ```

## 5. Common Live Failure Diagnosis
- **`curl (6) Could not resolve host` / `ENOTFOUND` on `npm run check`:** Ephemeral `*.trycloudflare.com` tunnel expired overnight. Restart `npm run live`, or set `CLOUDFLARED_TUNNEL_TOKEN` + `PUBLIC_DOMAIN=voice.apexservice.cc` for a permanent Named Tunnel.
- **`ENOTFOUND` on a brand-new Named Tunnel hostname (e.g., `voice.apexservice.cc`):** If you probed the hostname before saving the Public Hostname route in Cloudflare Zero Trust, DNS negative caching (`NXDOMAIN`) can linger briefly. Verify the proxied `CNAME` (`voice -> <TUNNEL_ID>.cfargotunnel.com`) exists under **Cloudflare → DNS → Records**, then re-run `npm run check`.
- **Twilio `21211` (`Invalid 'To' Phone Number: +1555987XXXX`):** Placeholder `owner_phone` in `tenants`. Set `OWNER_PHONE=+1XXXXXXXXXX` in `.env` and update `tenants.owner_phone` in PostgreSQL.
- **Twilio `30034` in `notification_delivery_logs`:** Local US 10-digit number is not yet attached to an approved A2P 10DLC Campaign (see `docs/a2p-10dlc-campaign-guide.md`).
- **Resend `403` (`domain is not verified`):** Set `RESEND_FROM_EMAIL` to a verified sender domain (or `onboarding@resend.dev` for testing). Secondary email failures are isolated in `QueueWorker` so primary SMS alerts never retry.
- **`[PostgresRepository/PostgresQueueService] Database unreachable` during `git commit` / `npm test`:** Expected warning output from `tests/postgresQueueAndFallback.test.ts` (which intentionally connects to a closed port to verify outage fallback) and/or local PostgreSQL being stopped; not a test failure.
- **Public Static Site (`https://apexservice.cc`):** `static-site/` auto-deploys via Cloudflare Pages (`Build output directory: static-site`, watch path `static-site/*`). Always use singular `apexservice.cc` (never `apexservices.cc`) for `/`, `/privacy`, `/terms`, and `voice.apexservice.cc`.
