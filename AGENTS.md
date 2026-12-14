# AGENTS.md — Architectural Fences & Non-Negotiable Invariants

**Project:** Phone Answering System (`ai-voice-gateway`)  
**Stack:** Node.js 22 · TypeScript (`tsc --noEmit`) · Fastify v5 · Vitest · PostgreSQL 16 · Nix/devenv  
**Governance:** Software Kitchen (`.kitchen/kitchen.toml`, `.kitchen/REVIEW.md`, `.kitchen/STATE.md`)

Every AI coding agent and reviewer MUST read this file before modifying code. Violations of these fences are grounds for immediate Layer 2/3 rejection.

---

## 1. Core Domain Invariants ("The Five Fences")

### Fence 1: Zero Double-Booking & Calendar Write Isolation
- All calendar mutations (`bookAppointment`, `reschedule`, `cancel`) MUST go through the scheduling/booking service boundary (`ISchedulingService` / `BookingService`) with an atomic availability/conflict check and an idempotency key.
- Voice pipeline and route handlers (`src/core/voicePipeline.ts`, `src/server.ts`) MUST NOT call raw calendar provider write APIs directly.

### Fence 2: Timezone & DST Discipline
- All timestamps stored, compared, or passed between internal services MUST be timezone-aware ISO-8601 strings (UTC internally).
- Convert to the business's local timezone **only** at the voice prompt / UI presentation boundary.
- Scheduling logic MUST handle Daylight Saving Time (DST) transitions without off-by-one-hour drift.

### Fence 3: Explicit Confirmation for Sensitive Writes & Two-Tier Quoting
- Sensitive external mutations (`create_event`, `reschedule_event`, `cancel_event`) require explicit caller confirmation before committing.
- Customer quotes MUST follow the two-tier flow in `src/core/quoteEngine.ts`:
  1. Generate internal COGS + sanitized customer line items validated by `ToolQuoteSchema` (Zod) and persist as `pending_owner_approval` with a 256-bit cryptographic `magicToken` (48h TTL).
  2. Never expose internal labor rates, material markups, or risk multipliers to the caller or customer views.
  3. Dispatch customer SMS only after owner approval (`POST /quotes/review/action`) via the transactional queue.
- **Service Catalog Single Source of Truth (`src/config/serviceCatalog.ts`):** Define offered services and size-of-effort pricing tiers in `serviceCatalog.ts` (never hardcode duplicate service lists in `voiceRules.ts` or expose internal markup formulas to callers).
- **Deterministic 6-Field Estimate Intake (`src/core/intakeTracker.ts`):** Never rely solely on LLM prompting to collect estimate details; keep `EstimateIntakeTracker` enforcing all 6 required fields (requested service, street number & name, city & state, zip code, caller name, valid 10-digit phone) and blocking premature farewell hangups until complete.

### Fence 4: PII, Secret & Scope Guardrails
- **Zero Plain-Text Secrets/PII in Logs:** Never log raw caller phone numbers, raw transcripts, OAuth credentials, or vendor API keys (`TWILIO_*`, `DEEPGRAM_*`, `CARTESIA_*`, `ANTHROPIC_*`, `GOOGLE_CALENDAR_*`). Never commit `.env` or service account JSON files.
- **Deterministic In-Flight Guardrails (`src/core/guardrails.ts`):**
  - Keep input intent interception (unauthorized discounts, out-of-scope trades defined in `src/config/voiceRules.ts`) and in-flight output regex gating before TTS dispatch.
  - Never rely solely on LLM prompting to enforce pricing or trade-scope boundaries.
- **E.164 Phone Normalization:** Outbound Twilio SMS/calls (`src/adapters/notifications/ProductionNotificationService.ts`) MUST normalize `To` and `From` numbers to strict E.164 (`+1XXXXXXXXXX`).
- **A2P 10DLC SMS Compliance & Secondary Email Isolation:** All customer-facing SMS templates (`src/core/bookingService.ts`) MUST include the brand name, `Msg & data rates may apply`, and `Reply HELP for help, STOP to opt out.` Keep `/privacy` and `/terms` publicly accessible (outside Basic Auth), and isolate secondary `sendEmail` failures in `QueueWorker` so primary SMS dispatches never retry and duplicate.

### Fence 5: Turn Latency, Audio Streaming & Telephony Safety
- **Latency Budget:** Maintain p95 time-to-first-audio (TTFB) `< 1000ms` (target `< 800ms`) using zero-resampling 8kHz μ-law pass-through (Twilio ↔ Deepgram ↔ Cartesia `sonic-3`) and punctuation-delimited token chunking.
- **Zone 1 vs. Zone 2 Separation:** Never block the synchronous voice audio loop (`src/core/voicePipeline.ts`) with synchronous DB writes, R2 uploads, calendar calls, or SMS/email dispatches. Enqueue post-call work into the transactional outbox (`queue_tasks` via `IQueueService`).
- **WebSocket Handshake & Barge-In Integrity:**
  - Attach WebSocket `on('message')` synchronously on `/voice/stream` in `src/server.ts` so Twilio's initial `start` frame (`streamSid`, `callSid`) is never dropped; always `await fastify.register(fastifyWebsocket)`.
  - Hard barge-in MUST purge Twilio's buffer (`sendClearBuffer()`), abort the LLM `AbortController`, cancel TTS (`flushAndCancel()`), and respect the three-tier self-echo / 350ms grace-window guard.
  - **Adaptive Turn-Taking & Pre-Audio Supersede:** Keep Deepgram `endpointing >= 600ms` (default `700ms`); NEVER fast-dispatch on `.` (Deepgram `smart_format=true` appends `.` on mid-thought pauses). If the caller keeps speaking while an LLM turn is in flight (before `isAiSpeaking` becomes `true`), abort the stale LLM call, pop the partial turn, and merge the caller's full thought into one turn.
  - **TTS Phone Number Readback:** Always format 10-digit phone numbers digit-by-digit (`formatPhoneNumbersForTTS`, e.g., `5 1 0, 3 9 7, 8 8 8 6`) before TTS dispatch so Cartesia never pronounces them as cardinal numbers.
  - Farewell auto-hangup MUST calculate remaining playback from actual 8kHz μ-law bytes sent (`bytes / 8000`) plus post-speech buffer, and cancel if the caller barges in.
- **Toll-Fraud & Resilience:** Preserve per-caller rate limiting (`src/core/telephonyGuard.ts`), 10-minute TwiML max duration, and fast-fail PostgreSQL fallback (`connectionTimeoutMillis`) with explicit `.catch()` handlers so DB outages never crash the gateway.

---

## 2. Hexagonal Architecture & Testing Rules

- **Ports & Adapters (`src/core/interfaces.ts`):** All external capabilities (`ISTTProvider`, `ITTSProvider`, `ILLMProvider`, `ITelephonyBridge`, `IQueueService`, `IStorageService`, `ISchedulingService`, `INotificationService`, `IRepository`) MUST be injected via `src/core/container.ts`. Zero direct vendor SDK calls in `src/server.ts` or `src/core/voicePipeline.ts`.
- **High-Fidelity Mocks (`src/adapters/mock/`):** Mocks must faithfully emulate framing, streaming cadence, and abort semantics—never stub away protocol behavior.
- **Substance Over Coverage Theater:**
  - Every new conditional branch (`if/else`, guardrail, error handler, confirmation check) requires at least one unit test exercising it.
  - Do not mock out core business invariants (conflict checks, timezone math, guardrails, quote math); test against real fixtures.
  - No leftover `console.log`, `debugger`, `.skip()`, or unresolved `TODO`/`FIXME` in committed diffs.
  - **Operator Human-ness Verification:** Any change to `src/config/voiceRules.ts`, `src/core/guardrails.ts`, or `src/core/voicePipeline.ts` MUST be verified with `npm run eval:operator` (live LLM-as-a-Judge, or `--mock` in offline CI) in addition to Vitest. Lock live-call bug fixes into Gate 3 `protected_tests` (`tests/voicePipeline.test.ts`).
  - **No True-Positive Error Suppression:** Fix noisy vendor/protocol errors at the sender lifecycle (e.g., `hasActiveContext` in `CartesiaTTS.ts`); NEVER filter or silence genuine API error logs (`payload.error`).
- **Environment Precedence:** `.env` values explicitly override parent shell / `devenv.nix` defaults (`src/config/env.ts`).

---

## 3. Software Kitchen Daily Workflow

1. **Orient:** Read `AGENTS.md` and `.kitchen/STATE.md`. Cut a feature branch (`git checkout -b feat/<name>`) before editing.
2. **Atomic Changes:** Keep commits small and focused (`<= 300` diff lines to pass Layer 3 `qwen4-local` `llama.cpp` review cleanly without unnecessary `ESCALATE`).
3. **Stage Explicitly:** Never run `git add -A` or `git add .` blindly when committing—stage specific intended files. *(Note: Nix flake builds require tracked files; stage only source files intended for the commit.)*
4. **Protected Files (Gate 1):** `.kitchen/core/`, `.kitchen/kitchen.toml`, `.kitchen/REVIEW.md`, and `AGENTS.md` are protected. Agents MUST NOT modify them without explicit human instruction and `KITCHEN_ALLOW_INFRA_EDIT=1`.
5. **Verify Before Commit:**
   ```bash
   npx tsc --noEmit
   npm test
   python3 .kitchen/core/orchestrator.py --check-only --skip-live-qa
   ```
   - Useful dev tools: `npm run sim` (CLI call simulator), `npm run check` (live vendor API sanity probe).
6. **4-Tier Memory Hygiene:** Lock solved bugs in `protected_tests` (0 tokens), keep `.kitchen/STATE.md` as a lean `<= 60`-line active queue, keep `MEMORY.md` as a pointer index, and put deep historical RCAs in `docs/history/engineering-log.md`.
7. **Tag Completed Milestones:** After merging each completed feature into `main`, create a local annotated Git tag (`git tag -a feature/<slug> -m "<summary>"`) so any milestone can be rolled back cleanly.
8. **Ponytail Cadence:** Run `/ponytail-review` before merging risky feature branches (auth, quoting/money, DB writes, webhooks) and `/ponytail-audit` after major milestones.
