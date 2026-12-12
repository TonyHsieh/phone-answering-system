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
   - Starts `cloudflared tunnel --url http://localhost:3000`.
   - Captures `https://<random>.trycloudflare.com` and updates `PUBLIC_DOMAIN` in `.env`.
   - Calls the Twilio REST API to set `VoiceUrl` (`POST`) to `https://<domain>/voice/incoming`.
   - Launches `npm run dev` (`tsx watch`).
2. Never print `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, or raw phone numbers in logs.

## 3. Verify Live Endpoints & Operator Quality
1. Probe local and public health + DB connectivity:
   ```bash
   curl -s http://127.0.0.1:3000/healthz
   curl -s https://<tunnel-domain>/healthz
   curl -s http://127.0.0.1:3000/admin/api/status
   ```
   Confirm `"status":"ok"`, `"adapterMode":"live"`, and `"dbConnected":true`.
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
