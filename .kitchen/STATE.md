# STATE.md — Active Sprint Queue & Handoff Ledger

## 1. Current Milestone Vision
- **Objective:** Resolve the **Ponytail Production Readiness Audit** (security, XSS, DB outage fallback, durable queue, live Google Calendar API, hardening, and cleanup) before real customer traffic.
- **Status:** **COMPLETE (12/12 items merged to `main`, verified, and tagged).**

---

## 2. Priority Queue (Ponytail Audit — 2026-12-12)

### Must Fix (Before Real Customer Traffic)
- [x] **#1 Portal Auth & Webhook Signatures (`src/server.ts`, `src/core/requestAuth.ts`):** HTTP Basic Auth (`ADMIN_PASSWORD`) on `/office*`, `/admin*`, `/api/simulator/*`; `X-Twilio-Signature` HMAC-SHA1 verification on `/voice/incoming` & `/webhooks/twilio/sms-status`.
- [x] **#2 Stored XSS Escaping (`src/views/htmlEscape.ts`, `officePortal.ts`, `quoteReview.ts`, `adminPortal.ts`):** Added `escapeHtml()` and escaped all interpolated DB/form fields.
- [x] **#3 Complete PostgreSQL Fallback (`src/adapters/db/PostgresRepository.ts`):** Wrapped `findOrCreateCustomer`, `saveQuote`, `getQuoteByMagicToken`, `updateQuoteStatus`, `listQuotes`, `listCustomers` in `safeQuery(..., fallbackRepo)` + `isConnected()`.
- [x] **#4 Honest DB Health Probe (`src/server.ts`):** Replaced hardcoded `dbConnected: true` on `/admin` and `/admin/api/status` with live `probeDbConnected()`.
- [x] **#5 Durable PostgreSQL Queue (`src/adapters/db/PostgresQueueService.ts`, `src/core/container.ts`):** Implemented `PostgresQueueService` over `queue_tasks` (`FOR UPDATE SKIP LOCKED`, backoff retries, fast-fail fallback).
- [x] **#6 Live Google Calendar API (`src/adapters/scheduling/GoogleCalendarScheduling.ts`):** Native RS256 OAuth2 JWT + `freeBusy.query` + `events.insert` with deterministic Pacific daytime offline fallback.

### Should Fix
- [x] **#7 Remove Plain-Text PII Log (`src/core/voicePipeline.ts`):** Log quote ID + customer UUID only (no raw `customerName` or `customerPhone`).
- [x] **#8 Quote Approval Safety (`src/server.ts`):** Reject invalid/`<= 0` `adjustedTotal` with HTTP 400 and guard against double-approving/double-SMS with HTTP 409.
- [x] **#9 Magic Link Expiry Parity (`src/adapters/mock/MockRepository.ts`):** Enforced `magicTokenExpiresAt.getTime() > Date.now()` in `getQuoteByMagicToken`.
- [x] **#10 Bounded Rate-Limit Map (`src/core/telephonyGuard.ts`):** Evicts expired caller entries when `callRateMap.size > 1000`.
- [x] **#11 Remove Fake Admin Traces (`src/server.ts`, `src/views/adminPortal.ts`):** Replaced fabricated `messageFlowLogs` on `/admin` with real recent `call_audits` / `notification_delivery_logs` (or empty state).

### Nice to Have
- [x] **#12 Deduplicate E.164 & Unused Interface (`contactValidation.ts`, `ProductionNotificationService.ts`, `quoteEngine.ts`):** Exported single-source-of-truth `normalizeToE164` and reused `GenerateQuoteParams` directly.

---

## 3. Recent Telemetry & Rollback Tags
- **Latest Baseline (`main`):** 93/93 Vitest (23 files, incl. live PostgreSQL) · 16/16 Gold-Set · 6/6 Operator Human-ness Eval · 7/7 Voice QA · Layer 4 Score `100.0/100` (`TRANSACT`).
- **Completed & Tagged Milestones (`git checkout <tag>`):**
  `feature/kitchen-bootstrap` · `feature/10.1-contact-validation` · `feature/operator-humanness-eval` · `feature/10.2-sms-delivery-receipts` · `feature/p0-voice-turn-taking` · `feature/10.3-named-cloudflare-tunnel` · `feature/10.4-calendar-booking-service` · `feature/operator-flow-and-dynamic-eval` · `feature/must-fix-security-xss-health` · `feature/must-fix-db-fallback-queue` · `feature/must-fix-live-google-calendar` · `feature/should-fix-hardening` · `feature/nice-to-have-cleanup`
- **Historical Archive:** See [docs/history/engineering-log.md](../docs/history/engineering-log.md) for all prior RCAs and engineering logs.

---

## 4. Handoff Notes
- **Next Recommended Milestone:** Run a live PSTN smoke test (`npm run live`) with `ADMIN_PASSWORD` set to verify Basic Auth, live Google Calendar `freeBusy`, and `PostgresQueueService` end-to-end, or push `main` + tags to `origin` when ready.
