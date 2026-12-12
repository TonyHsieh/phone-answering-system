# STATE.md — Active Sprint & Handoff Ledger

## 1. Milestone Vision
- **Objective:** Deliver Section 10 Production Hardening & Calendaring Roadmap for `ai-voice-gateway` under the Software Kitchen (`dev → learn → guard → review → score → merge`) harness.
- **Success Criteria:**
  - `npx tsc --noEmit` passes with 0 errors and all Vitest suites pass (`38/38` baseline + branch-covering tests for every new feature).
  - Layer 2 Guard (boundaries, protected tests, secret scan) + Layer 3 Live QA (p95 TTFB `< 1000ms`, zero uncaught exceptions) pass cleanly.
  - Layer 4 Scorecard maintains `>= 85%` (`CONTAIN`+) with `100%` on Gold-Set Evals (`12/12` baseline, expanding per feature).

---

## 2. Active Task Checklist (Section 10 Roadmap)
- [x] **Bootstrap:** Vendor Software Kitchen (`v0.1.0`), author `AGENTS.md`, wire `[[guard.boundaries]]`, `protected_tests`, Layer 4 Gold-Set Evals (`12/12`), and Layer 3 Voice QA (`7/7`, p95 TTFB `8ms`).
- [x] **10.1 (`feat/contact-validation`):** Phone & Email mathematical validation (NANP/E.164 + RFC 5322 + disposable domain blocklist, in-dialogue clarification rule in `voiceRules.ts` / `guardrails.ts` / `voicePipeline.ts`, PostgreSQL `CHECK` constraints in `db/schema.sql`) + 12 new unit tests & 3 new gold-set evals (`15/15`).
- [x] **Operator Human-ness Eval (`feat/operator-humanness-eval`):** Automated multi-turn phone operator UX + LLM-as-a-Judge human-ness evaluator (`src/core/operatorEvaluator.ts`, `.kitchen/evals/operator_personas.json`, `npm run eval:operator`) — improved live Claude Haiku score from `2/6` (`87.8%`) to `6/6` (`94.7%`).
- [x] **10.2 (`feat/sms-delivery-receipts`):** Twilio SMS & Resend Email delivery status webhooks (`POST /webhooks/twilio/sms-status`, `POST /webhooks/resend/email-status`), `notification_delivery_logs` table + idempotent repository upsert, `StatusCallback` wiring, `/office` delivery receipt badges (`Delivered`, `In-Flight`, `Delivery Failed` + tooltip), `npm run live` auto-tunnel launcher, and integration tests.
- [x] **P0 (`feat/voice-turn-taking`):** Adaptive Turn-Taking, Hesitation Patience & Spoken Brevity (`src/core/turnTaking.ts`, `DeepgramSTT` `endpointing=400ms`, `100ms` fast dispatch on crisp answers, `+1100ms` patience on thinking fillers/incomplete digits, `maxWordsPerTurn: 20` + `28`-word live operator eval passing `6/6` at `17–26` words/turn).
- [x] **10.3 (`feat/named-cloudflare-tunnel`):** Persistent Named Cloudflare Tunnel declarative config (`scripts/cloudflared-config.example.yml`), operational runbook (`docs/named-cloudflare-tunnel.md`), and `CLOUDFLARE_TUNNEL_NAME` support in `scripts/tunnel.sh`.
- [ ] **10.4 (`feat/calendar-booking-service`):** Atomic `BookingService` over `ISchedulingService` (conflict check, idempotency key, TZ-aware ISO-8601 & DST tests, explicit caller confirmation, dynamic slot urgency in customer quote SMS).

---

## 3. Telemetry & Bug Ledger
| Run / Scenario | Subsystem | Failure Mode / Observed Behavior | Status |
| :--- | :--- | :--- | :--- |
| `2026-12-11` Layer 4 Baseline | Full Harness (L2–L4) | `96.0/100` (`TRANSACT`): 38/38 Vitest, 12/12 Gold-Set, 7/7 Voice QA (p95 TTFB `8ms`), `ESCALATE` on 675-line infra setup | Passed |
| `2026-12-11` 10.1 Contact Validation | `feat/contact-validation` | `100.0/100` (`TRANSACT`): 50/50 Vitest, 15/15 Gold-Set, 7/7 Voice QA (p95 TTFB `9ms`) across 3 atomic commits (`<= 142` lines) | Passed |
| `2026-12-12` Operator Human-ness Eval | `feat/operator-humanness-eval` | Live Claude Haiku eval: `6/6` personas passed (`94.7%` avg, judge `4.0–4.8/5`, `det=1.0` all 6); caught & fixed missing farewells, 40-word OOS, price-haggler dead end, and zip city guessing | Passed |
| `2026-12-12` 10.2 Delivery Receipts | `feat/sms-delivery-receipts` | `100.0/100` (`TRANSACT`): 58/58 Vitest, 15/15 Gold-Set, 7/7 Voice QA (`9ms` p95), PostgreSQL 16 live 4/4 | Passed |
| `2026-12-12` Live PSTN Call UX Audit | `DeepgramSTT` / `voicePipeline` / `voiceRules` | Fixed double-waiting (`400ms+100ms`), added hesitation/mid-number patience (`+1100ms`), tightened spoken brevity (`17–26w`, live eval `6/6` at `93.0%`) | Passed |

---

## 4. Colleague Handoff Notes (Session Closure)
*Rule: Never exit with amnesia. Summarize state so the next session resumes immediately.*
- **Last Active Role:** Feature Engineering (P0 Voice Turn-Taking & Brevity)
- **Current Status:** `feat/voice-turn-taking` ready to merge into `main` · 61/61 Vitest passing (incl. 4/4 live PostgreSQL) · 15/15 Gold-Set · 6/6 Live Operator Eval (`93.0%` under 28w cap) · Layer 4 Score `100.0/100` (`TRANSACT`).
- **Immediate Next Step:** Merge `feat/voice-turn-taking` into `main`, then proceed to **10.3 (`feat/named-cloudflare-tunnel`)** or **10.4 (`feat/calendar-booking-service`)**.
