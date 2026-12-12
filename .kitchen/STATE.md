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
- [ ] **P0 / NEXT (`feat/voice-turn-taking`):** Live Call Turn-Taking, Hesitation Patience & Spoken Brevity Tuning (front of queue):
  1. **Eliminate double-waiting on finished answers:** Lower Deepgram `endpointing` (`850ms` → `400ms` in `src/adapters/stt/DeepgramSTT.ts`) and dispatch `speech_final` immediately (`~100ms`) for complete answers (yes/no, 5-digit zip, 10-digit phone, terminal punctuation) instead of stacking `450ms + 750ms`.
  2. **Smart hesitation patience (stop cutting in while caller thinks):** Replace the blanket `words.length <= 2` rule in `src/core/voicePipeline.ts` with hesitation detection (`um`, `uh`, `hmm`, `well`, `let me`, `hold on`, incomplete `3–9` digit phone sequences, trailing conjunctions/prepositions) adding `+900ms–1200ms` patience.
  3. **Human receptionist brevity:** Tighten `maxWordsPerTurn` in `src/config/voiceRules.ts` (`30` → `20` words) and update `operator_personas.json` / `operatorEvaluator.ts` to keep spoken turns crisp (3–5s) + verify with Vitest & live `npm run eval:operator`.
- [ ] **10.3 (`feat/named-cloudflare-tunnel`):** Persistent Named Cloudflare Tunnel configuration/docs (eliminating Quick Tunnel webhook resets).
- [ ] **10.4 (`feat/calendar-booking-service`):** Atomic `BookingService` over `ISchedulingService` (conflict check, idempotency key, TZ-aware ISO-8601 & DST tests, explicit caller confirmation, dynamic slot urgency in customer quote SMS).

---

## 3. Telemetry & Bug Ledger
| Run / Scenario | Subsystem | Failure Mode / Observed Behavior | Status |
| :--- | :--- | :--- | :--- |
| `2026-12-11` Layer 4 Baseline | Full Harness (L2–L4) | `96.0/100` (`TRANSACT`): 38/38 Vitest, 12/12 Gold-Set, 7/7 Voice QA (p95 TTFB `8ms`), `ESCALATE` on 675-line infra setup | Passed |
| `2026-12-11` 10.1 Contact Validation | `feat/contact-validation` | `100.0/100` (`TRANSACT`): 50/50 Vitest, 15/15 Gold-Set, 7/7 Voice QA (p95 TTFB `9ms`) across 3 atomic commits (`<= 142` lines) | Passed |
| `2026-12-12` Operator Human-ness Eval | `feat/operator-humanness-eval` | Live Claude Haiku eval: `6/6` personas passed (`94.7%` avg, judge `4.0–4.8/5`, `det=1.0` all 6); caught & fixed missing farewells, 40-word OOS, price-haggler dead end, and zip city guessing | Passed |
| `2026-12-12` 10.2 Delivery Receipts | `feat/sms-delivery-receipts` | `100.0/100` (`TRANSACT`): 58/58 Vitest, 15/15 Gold-Set, 7/7 Voice QA (`9ms` p95), PostgreSQL 16 live 4/4 | Passed |
| `2026-12-12` Live PSTN Call UX Audit | `DeepgramSTT` / `voicePipeline` / `voiceRules` | (1) Double-waiting `850ms + 450ms + 750ms` made crisp answers lag 0.25–0.5s+ too long; (2) jumped in too fast on thinking pauses (`um`/`uh`/mid-number); (3) 25–30 word turns felt too long on phone | Queued (P0) |

---

## 4. Colleague Handoff Notes (Session Closure)
*Rule: Never exit with amnesia. Summarize state so the next session resumes immediately.*
- **Last Active Role:** Feature Engineering (10.2 Delivery Receipts, `npm run live`, Live PSTN UX Diagnosis)
- **Current Status:** `feat/sms-delivery-receipts` ready to merge into `main` · 58/58 Vitest passing (incl. 4/4 live PostgreSQL) · 15/15 Gold-Set · 6/6 Live Operator Eval (`94.7%`) · Layer 4 Score `100.0/100` (`TRANSACT`).
- **Immediate Next Step:** Merge `feat/sms-delivery-receipts` into `main`, then cut `git checkout -b feat/voice-turn-taking` for **P0 Voice Turn-Taking, Hesitation Patience & Spoken Brevity** (ahead of 10.3 & 10.4).
