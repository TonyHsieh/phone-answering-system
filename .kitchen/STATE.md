# STATE.md — Active Sprint Queue & Handoff Ledger

## 1. Current Milestone Vision
- **Objective:** Resolve the **Ponytail Production Readiness Audit** (security, XSS, DB outage fallback, durable queue, and live Google Calendar API) before real customer traffic.
- **Success Criteria:** `npx tsc --noEmit` (0 errors), `npm test` (70/70+ passing), `npm run eval:operator`, and Layer 4 Scorecard `>= 85%` (`CONTAIN`+, targeting `100/100 TRANSACT`).

---

## 2. Active Priority Queue (Ponytail Audit — 2026-12-12)

### Must Fix (Before Real Customer Traffic)
- [ ] **#1 Portal Auth & Webhook Signatures (`src/server.ts`):** HTTP Basic Auth (`ADMIN_PASSWORD`) on `/office*`, `/admin*`, `/api/simulator/*`; verify `X-Twilio-Signature` on `/voice/incoming` & `/webhooks/twilio/sms-status`.
- [ ] **#2 Stored XSS Escaping (`src/views/officePortal.ts`, `quoteReview.ts`, `adminPortal.ts`):** Add `escapeHtml()` helper and wrap all interpolated DB/form fields.
- [ ] **#3 Complete PostgreSQL Fallback (`src/adapters/db/PostgresRepository.ts`):** Wrap `findOrCreateCustomer`, `saveQuote`, `getQuoteByMagicToken`, `updateQuoteStatus`, `listQuotes`, `listCustomers` in `safeQuery(..., fallbackRepo)`.
- [ ] **#4 Honest DB Health Probe (`src/server.ts`):** Replace hardcoded `dbConnected: true` on `/admin` and `/admin/api/status` with a real repository connectivity check.
- [ ] **#5 Durable PostgreSQL Queue (`src/core/container.ts`):** Implement `PostgresQueueService` over `queue_tasks` instead of hardcoding `MockQueueService`.
- [ ] **#6 Live Google Calendar API & Persistent Bookings (`GoogleCalendarScheduling.ts`, `bookingService.ts`):** Replace static `09:00Z`/`13:00Z`/`15:30Z` stubs with real `freeBusy.query` + `events.insert` and persist confirmed bookings/idempotency keys in PostgreSQL.

### Should Fix
- [ ] **#7 Remove Plain-Text PII Log (`src/core/voicePipeline.ts:L531`):** Log quote ID + customer UUID instead of raw `customerName` and `customerPhone`.
- [ ] **#8 Quote Approval Safety (`src/server.ts:L235-259`):** Validate `adjustedTotal` (reject `NaN` / `<= 0` with HTTP 400) and prevent double-approving/double-texting.
- [ ] **#9 Magic Link Expiry Parity (`src/adapters/mock/MockRepository.ts:L83-90`):** Enforce `magicTokenExpiresAt > Date.now()` in `MockRepository.getQuoteByMagicToken`.
- [ ] **#10 Bounded Rate-Limit Map (`src/core/telephonyGuard.ts`):** Evict expired caller entries from `callRateMap` when size `> 1000`.
- [ ] **#11 Remove Fake Admin Traces (`src/server.ts:L523-531`):** Replace fabricated `messageFlowLogs` on `/admin` with real `call_audits` / `notification_delivery_logs`.

### Nice to Have
- [ ] **#12 Deduplicate E.164 & Unused Interface (`ProductionNotificationService.ts`, `quoteEngine.ts`):** Reuse `validatePhoneNumber` and `GenerateQuoteParams`.

---

## 3. Recent Telemetry & Rollback Tags
- **Latest Baseline (`main`):** 70/70 Vitest (20 files, incl. 4/4 live PostgreSQL) · 16/16 Gold-Set · 7/7 Voice QA (`9ms` p95 TTFB) · Layer 4 Score `100.0/100` (`TRANSACT`) · Layer 3 Reviewer: `qwen4-local` (`127.0.0.1:8080`, `300s` timeout).
- **Completed & Tagged Milestones (`git checkout <tag>`):**
  `feature/kitchen-bootstrap` · `feature/10.1-contact-validation` · `feature/operator-humanness-eval` · `feature/10.2-sms-delivery-receipts` · `feature/p0-voice-turn-taking` · `feature/10.3-named-cloudflare-tunnel` · `feature/10.4-calendar-booking-service` · `feature/operator-flow-and-dynamic-eval`
- **Historical Archive:** See [docs/history/engineering-log.md](../docs/history/engineering-log.md) for all prior RCAs and Section 1–27 engineering logs.

---

## 4. Handoff Notes
- **Immediate Next Step:** Cut `git checkout -b feat/portal-security-hardening` to tackle **Must-Fix #1 & #2** (Basic Auth + Twilio signature verification + `escapeHtml` XSS protection) with branch-covering tests, keeping commits `<= 300` lines.
