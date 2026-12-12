# Memory & Architectural Decision Record (ADR)
**Project**: Automated Voice Telephony & Unified Chat Framework
**Maintained For**: AI Coding Agent & Platform Engineering Team
**Purpose**: Persistent record of resolved engineering hurdles, operational approaches, and architectural invariants to ensure no repetition of past mistakes and continuous adherence to system design principles.

---

## 1. Architectural Invariants: Ports & Adapters (Hexagonal Architecture)

### Problem
Directly coupling vendor SDKs or WebSockets (e.g., Deepgram, Cartesia, Twilio, Claude Haiku, Supabase) inside the Fastify route or WebSocket handlers makes it impossible to:
- Swap out a provider (e.g., switching from Cartesia to Kokoro TTS or Deepgram to AssemblyAI) without editing core voice loop logic.
- Test the system in continuous integration without billable API credentials.
- Handle varied deployment environments (local dev vs. Fly.io vs. containerized Nix).

### Solution & Protocol
- **Strict Interfaces**: Every external capability is defined in `src/core/interfaces.ts` (`ISTTProvider`, `ITTSProvider`, `ILLMProvider`, `ITelephonyBridge`, `IQueueService`, `IStorageService`, `ISchedulingService`, `INotificationService`, `IRepository`).
- **Dependency Injection**: The synchronous voice gateway receives adapters via a factory/container. Zero direct vendor calls are permitted inside `src/server.ts` or `src/core/voicePipeline.ts`.
- **Zero-Vendor Mock Implementations**: Every interface must have a corresponding mock implementation in `src/adapters/mock/` that runs entirely in-memory using deterministic fixtures.

---

## 2. Low-Latency Audio Streaming (<800ms)

### Problem
Telephony audio lag exceeding 800ms creates unnatural awkward pauses, leading users to believe the call disconnected or to start speaking over the assistant. Waiting for full LLM completion before initiating TTS produces 1500–3000ms response times.

### Overcome Approach
1. **Zero-Resampling Codec Alignment**:
   - Twilio uses `audio/x-mulaw` at 8000Hz (PCMU, 8-bit).
   - Configure Deepgram listen WebSocket: `encoding=mulaw&sample_rate=8000&channels=1&endpointing=300`.
   - Configure Cartesia TTS WebSocket: `output_format: { container: "raw", encoding: "pcm_mulaw", sample_rate: 8000 }`.
   - Result: Twilio payload base64 is decoded to buffer and sent directly to STT; Cartesia binary audio frames are base64-encoded and sent directly to Twilio. Zero CPU cycles wasted on audio resampling.
2. **Punctuation-Delimited Token Chunking**:
   - As LLM tokens arrive via streaming WebSocket/HTTP, accumulate in a small buffer.
   - As soon as punctuation (`.`, `?`, `!`, `,`, or `\n`) is encountered and buffer length > 15 characters, dispatch text immediately to Cartesia TTS.
   - Cartesia yields first-byte audio in <90ms. Audio playback begins while the LLM is still generating subsequent clauses.
3. **300ms Confidence Endpointing**:
   - Avoid cutoffs during natural mid-sentence pauses by resetting an endpointing timer upon interim STT events. Turn transition fires only after 300ms of caller silence following a final transcript.

---

## 3. Hard Barge-In & State Cancellation

### Problem
When a customer speaks while the AI is responding, legacy telephony systems continue playing stale audio, causing audio collision and user frustration.

### Overcome Approach
When Deepgram detects customer speech (`is_final` or speech-started event) while `isAiSpeaking == true`:
1. **Twilio Buffer Purge**: Send `{ event: "clear", streamSid }` over the Twilio WebSocket immediately to discard queued audio on Twilio's edge.
2. **LLM Stream Abort**: Call `abortController.abort()` on the active LLM completion stream to halt token generation and conserve API costs.
3. **TTS Stream Cancellation**: Send a cancel/flush control message to Cartesia and stop forwarding buffered audio packets.
4. **State Reset**: Reset `isAiSpeaking = false` and re-arm the endpointing buffer for the new customer speech.

---

## 4. Deterministic In-Flight Guardrails

### Problem
Prompt engineering ("You must never offer discounts") fails under adversarial caller prompting (jailbreaks, social engineering, roleplay). If an AI quotes an unauthorized 50% discount on a phone call, it damages business credibility and causes revenue loss.

### Overcome Approach
A two-stage deterministic guardrail system that runs in-process with <1ms overhead:
1. **Input Intent Interception**:
   - Regex sweeps incoming caller transcripts for bargaining patterns (`/discount|cheaper|match this price|lower your rate|cut the price/i`).
   - Injects a system instruction override: *"The caller is asking for an unauthorized discount. State firmly but politely that prices are set by fixed operational rates, but you can generate a custom quote for the owner to review."*
2. **In-Flight Output Regex Gatekeeper**:
   - Prior to sending any token chunk to TTS, validate against forbidden patterns (`/\d+%\s*off/i`, `/special price just for you/i`, etc.).
   - If a violation matches:
     - Halt LLM stream immediately.
     - Send standardized fallback audio: *"I apologize, but I cannot authorize special discounts on this line. I will record your requirements for the business owner to review."*
     - Log a violation record to `call_audits.guardrail_violations` in PostgreSQL.

---

## 5. Hermetic Nix Flakes & Staging Hygiene

### Problem
Nix flakes isolate the build sandbox from the host filesystem. Files that exist on disk but are not tracked in Git produce:
`error: getting status of '/nix/store/...': No such file or directory`

### Overcome Approach
- Always run `git add .` before running `nix develop`, `nix run .`, or building container derivations.
- Keep `flake.nix` clean and minimal.
- Use `pkgs.dockerTools.streamLayeredImage` to stream distroless OCI container images directly into Docker/Podman without writing messy Dockerfiles.

---

## 6. Asynchronous Persistence & Transactional Outbox

### Problem
Performing CRM database writes, call recording uploads to Cloudflare R2, calendar bookings via Google Calendar API, and owner notifications (SMS/email) synchronously within the voice WebSocket loop adds latency and causes data loss if the caller hangs up abruptly.

### Overcome Approach
- Split architecture into **Zone 1 (Synchronous Audio Loop)** and **Zone 2 (Asynchronous Persistence Event Bus)**.
- Use a **Transactional Outbox table (`queue_tasks`)** in PostgreSQL.
- During the call, minimal state (call SID, customer record, quote draft) is committed atomically.
- Post-call tasks are enqueued into `queue_tasks`.
- A dedicated background worker consumes tasks with exponential backoff retries (`1s`, `2s`, `4s`) and moves poisoned tasks to a Dead Letter Queue (DLQ).

---

## 7. Two-Tier Quote Engine with Cryptographic Verification

### Problem
Customers require transparent line-item pricing, while business owners require visibility into internal cost calculation (labor hours, hourly rates, material markup, risk factor justification) without revealing margins to the client.

### Overcome Approach
- The LLM generates a structured quote adhering strictly to `ToolQuoteSchema` (validated via Zod).
- The engine calculates:
  - `internal_cost_estimate` = `(laborHours * rate + materials) * riskMultiplier`
  - `total_quoted_price` = sum of sanitized customer line items
- Generates a 256-bit cryptographically secure token (`crypto.randomBytes(32).toString('hex')`) with 48-hour TTL.
- Generates an owner magic link (`https://portal.domain.com/quotes/review?token=...`) allowing the owner to adjust margins or approve with one click before customer dispatch.

---

## 8. Anti-Spam & Telephony Toll-Fraud Prevention

### Problem
Unrestricted inbound VoIP WebSockets can be exploited by robotic dialers, leading to run-away vendor API billing (Twilio, Deepgram, Claude, Cartesia).

### Overcome Approach
- In-memory and Redis-backed sliding-window rate limiter per caller ID (E.164):
  - Maximum 5 incoming calls per hour per incoming caller ID. Excess calls return `<Reject reason="busy"/>`.
  - Injected `<Pause length="600"/><Hangup/>` in TwiML to enforce a strict 10-minute maximum call duration ceiling.

---

## 9. High-Fidelity Mock Emulation Standards (Non-Hallucinated Mocks)

### Problem
Shallow mocks that merely return hardcoded strings or stubbed methods fail to replicate the concurrency, event-driven ordering, and protocol quirks of real telephony, STT, TTS, and LLM streaming services. When switching to production APIs, shallow mocks mask subtle synchronization bugs (e.g. race conditions in buffer clearing, codec mismatches, unhandled WebSocket closure).

### Overcome Approach
All mock adapters in `src/adapters/mock/` must be **exact protocol and timing emulators**:
1. **MockTwilioBridge**: Replicates exact Twilio Media Streams JSON framing (`start`, `media`, `clear`, `stop`, `mark`) with base64 8kHz μ-law audio frames.
2. **MockSTTProvider**: Emulates Deepgram WebSocket behavior: accepts binary audio buffers, fires realistic interim events followed by `is_final: true` and `speech_final: true` matching real speech cadence.
3. **MockTTSProvider**: Emulates Cartesia WebSocket behavior: accepts punctuation-delimited text chunks, emits realistic synthetic μ-law chunks, and immediately honors `flushAndCancel()` on barge-in.
4. **MockLLMProvider**: Emulates Anthropic Claude streaming: produces realistic async token streams with realistic token-to-token jitter, supports `AbortSignal` for instant abort upon barge-in, and outputs structured tool calls strictly conforming to Zod schemas.

---

## 10. Self-Contained Server-Rendered Owner Review Portal

### Problem
Owners need immediate, friction-free access from SMS/email alerts on mobile devices to review quotes without authenticating through complex external SPAs or downloading apps.

### Overcome Approach
Fastify serves a standalone, lightweight, responsive HTML/CSS review page at `/quotes/review?token=...`:
- Validates the 48-hour 256-bit cryptographic `magic_token` against PostgreSQL.
- Renders the two tiers:
  - **Owner Confidential View**: Labor hours estimate, hourly rate, material costs, and risk multiplier justification.
  - **Customer Sanitized View**: Customer-facing line items and total quote.
- Provides immediate actions: "Approve & Send to Customer" or "Adjust Total & Scope", updating quote status atomically.

---

## 11. Devenv & Hermetic Nix Dual-Compatibility Architecture

### Problem
Relying solely on system-global tools creates machine-to-machine drift, while hard-locking a repo exclusively to a single Nix/devenv binary prevents execution on environments (like standard CI runners or constrained sandbox VMs) where Nix is not pre-installed.

### Overcome Approach
The project implements a **dual-compatible architecture**:
1. **Declarative Devenv Specification (`devenv.nix` & `devenv.yaml`)**:
   - Declares Node.js 22 LTS, TypeScript, and developer tools (`cloudflared`, `podman`, `curl`, `jq`).
   - Declares an embedded **PostgreSQL 16 service** that auto-provisions `voice_gateway` and runs `db/schema.sql` on startup.
   - Declares background process definitions so executing `devenv up` launches both the gateway and PostgreSQL with zero manual setup.
2. **Nix Flake Integration (`flake.nix`)**:
   - Integrates with devenv via `devenv.lib.mkShell`.
   - Packages distroless layered OCI container images via `pkgs.dockerTools.streamLayeredImage` (no Dockerfile needed).
3. **Universal Node.js 22 Runtime Compatibility**:
   - All npm scripts (`npm test`, `npm run build`, `npm run dev`) execute identically inside standard Node.js 22 LTS environments and inside Nix/devenv shells.

---

## 12. Verification of Live Devenv Runtime & PostgreSQL Integration

### Observed Status
Executing `devenv up` on the host provisioned:
1. **Nix-Managed PostgreSQL 16.15**:
   - Listening on `127.0.0.1:5432` with active PID recorded in `.devenv/state/postgres/postmaster.pid`.
   - Executed `db/schema.sql` automatically, creating `tenants`, `customers`, `quotes`, `call_audits`, and `queue_tasks`.
2. **Fastify Gateway Process**:
   - Listening on `http://127.0.0.1:3000` with active health probe returning `{"status":"ok","adapterMode":"mock","environment":"development"}`.
3. **End-to-End Database Integration**:
   - `tests/postgresLive.test.ts` executes real SQL transactions against the live `voice_gateway` database, confirming full parity between mock and live database adapters.

---

## 13. Production Vendor Adapters & Edge Ingress Execution

### Overcome Approach & Realization
1. **Zero Transcoding Across Providers**:
   - Deepgram STT configured directly for 8kHz $\mu$-law frames.
   - Cartesia TTS configured for `output_format: { container: "raw", encoding: "pcm_mulaw", sample_rate: 8000 }`.
2. **Graceful Fallback on Missing Keys**:
   - `ServiceContainer` inspects presence of keys when `ADAPTER_MODE=live`. If a cloud key is omitted, it gracefully falls back to mock implementations without crashing the server.
3. **Automated Ingress Script (`scripts/tunnel.sh`)**:
   - Zero-signup Cloudflare Quick Tunnel forwards incoming PSTN voice traffic to local port 3000.
4. **Distroless Fly.io Packaging (`fly.toml`)**:
   - Deploys minimal layered image generated by Nix directly to `iad` region.

---

## 14. In-Office Desk Operations Portal & Administrator Telemetry Control Plane

### Problem
Front-desk staff need immediate visibility into call transcripts, quote pipelines, and the ability to manually log walk-in inquiries. Meanwhile, systems administrators require observability over backend connection health (STT, TTS, LLM, DB), real-time message flow traces, security guardrail breaches, and failed task retries. Creating separate heavy frontend SPA applications adds build fragility, library vulnerabilities, and deployment friction.

### Overcome Approach
Server-rendered, self-contained, responsive Fastify HTML portals with zero client-side framework dependencies:
1. **In-Office Operations Portal (`GET /office` & `POST /office/queries`)**:
   - Displays real-time call logs with durations, audio transcripts, and guardrail flags.
   - Provides an intake form for manual walk-in or phone customer queries, triggering `QuoteEngine` two-tier quote generation and owner review magic links from the desk.
   - Lists CRM customers and two-tier quote pipelines with status tracking.
2. **Administrator Control Plane (`GET /admin`, `GET /admin/api/status`, `POST /admin/api/tasks/:id/retry`)**:
   - **Connection Diagnostic Grid**: Displays real-time status and latency probes for Deepgram, Cartesia, Claude, PostgreSQL, and Cloudflare R2.
   - **Message Flow Debugger**: Traces the 6-stage lifecycle of each conversation turn (Twilio &rarr; STT &rarr; Input Guard &rarr; Claude 3.5 Haiku &rarr; In-Flight Token Regex &rarr; Cartesia TTS &rarr; Twilio Egress).
   - **Security Audit Table**: Logs all guardrail violations with caller numbers, breach categories, and transcripts.
   - **Task Queue Inspector & Retry**: Allows administrators to inspect pending/failed tasks in `queue_tasks` and trigger manual retries with one click.

---

## 15. Unified Navigation & Return Loops Across Review and Telemetry Portals

### Problem
After an owner or office staff reviews and approves a quote at `/quotes/review`, the rendered confirmation state previously lacked return navigation, leaving the user stranded without a clear path back to the In-Office Operations Desk (`/office`) or Admin Telemetry (`/admin`).

### Overcome Approach
All review states in [`src/views/quoteReview.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/views/quoteReview.ts) provide persistent, intuitive navigation:
1. **Top Breadcrumb Navigation Bar**: Rendered on all review pages with direct links to `← Back to Office Desk` and `Admin Mode →`.
2. **Post-Approval Action Buttons**: Upon approving a quote, renders prominent return actions (`← Return to Office Desk` and `Telemetry & Queues →`) alongside dispatch queue confirmation.
3. **Pending Form Return Option**: Includes a secondary `Cancel / Return to Office` action alongside the primary approval button.

---

## 16. Direnv Auto-Activation Integration (`use_devenv: command not found`)

### Problem
When navigating into the repository (`cd ../phone-answering-system/`), `direnv` reported:
`/nix/store/.../bin/bash: use_devenv: command not found`.
Direnv's built-in `use` dispatcher looks for a `use_<command>` function in the shell. While direnv has standard functions like `use_nix` and `use_flake`, `use_devenv` is provided by devenv's dynamic integration script (`devenv direnvrc`).

### Overcome Approach
Updated [`.envrc`](file:///home/tonyh/_Projects/phone-answering-system/.envrc) to evaluate devenv's direnv hook before executing `use devenv`:
```bash
if command -v devenv >/dev/null 2>&1; then
  eval "$(devenv direnvrc)"
elif [ -x "$HOME/.nix-profile/bin/devenv" ]; then
  eval "$("$HOME/.nix-profile/bin/devenv" direnvrc)"
fi

use devenv
```
Also added `.direnv/` to [`.gitignore`](file:///home/tonyh/_Projects/phone-answering-system/.gitignore). Verified with `direnv allow` that entering the project directory now automatically bootstraps the hermetic devenv shell.

---

## 17. Live PSTN Telephony Ingress & WebSocket Handshake Architecture

### Problem
When calling the Twilio phone number over PSTN, the call connected after 1 ring and remained completely silent before hanging up. Cloudflare tunnel logged: `ERR Request failed error="Incoming request ended abruptly: context canceled" ... type=ws`.
Three root causes were identified:
1. **Asynchronous Listener Registration Race**: In `/voice/stream`, WebSocket listener registration was deferred behind `ensureDefaultTenant().then(...)` and `Promise.all([stt.connect(), tts.connect()])`. Twilio sends the `start` JSON packet immediately upon opening the TCP connection. Because the listener wasn't attached synchronously, the `start` packet was dropped, leaving `streamSid = ""` so no audio frames could ever be transmitted back to Twilio.
2. **Missing Initial Spoken Greeting**: The voice pipeline had no mechanism to speak first upon connection; it sat silently waiting for caller audio.
3. **Mock Audio Frame Silence in Emulation Mode**: `MockTTSProvider` emitted `0xff` (G.711 μ-law silence), producing zero sound in the telephone receiver, and `MockSTTProvider` lacked Voice Activity Detection (VAD) on raw incoming PSTN microphone bytes.

### Overcome Approach
1. **Synchronous Frame Buffering in WebSocket Bridge ([`src/server.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/server.ts))**:
   - WebSocket `on('message')` is now attached synchronously immediately upon connection.
   - Synchronously captures `streamSid` and `callSid` from Twilio's `start` frame and buffers any early audio frames, ensuring zero packet loss during asynchronous session initialization.
2. **Immediate Initial Spoken Greeting ([`src/core/voicePipeline.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/core/voicePipeline.ts))**:
   - Added `playInitialGreeting()` automatically executed upon `telephony.onStart`: *"Thank you for calling [Business Name]. How can I assist you today?"*.
3. **Audible G.711 μ-law Waveform & VAD in Mock Suite ([`src/adapters/mock/MockTTSProvider.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/adapters/mock/MockTTSProvider.ts) & [`src/adapters/mock/MockSTTProvider.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/adapters/mock/MockSTTProvider.ts))**:
   - Implemented standard ITU-T linear-to-μ-law encoding in `MockTTSProvider` to synthesize acoustic audible tone cadences across 8kHz telephone frames instead of silent `0xff`.
   - Implemented Voice Activity Detection (VAD) in `MockSTTProvider` that monitors incoming PSTN microphone energy and advances conversation turns automatically when the caller speaks.

---

## 18. Database Connection Timeout & Resilient In-Memory Fallback Circuit

### Problem
When starting the server standalone (`npm run build && node dist/server.js`) without an active PostgreSQL service running on `127.0.0.1:5432`, incoming telephony connections crashed Node.js with:
`Error: connect ETIMEDOUT 127.0.0.1:5432 at PostgresRepository.ensureDefaultTenant ... [exit 1]`.
Because Node.js v22 treats unhandled promise rejections as fatal errors, a slow or offline database immediately crashed the whole server process upon receiving a phone call.

### Overcome Approach
1. **Fast-Fail Connection Timeout & In-Memory Fallback ([`src/adapters/db/PostgresRepository.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/adapters/db/PostgresRepository.ts))**:
   - Configured `connectionTimeoutMillis: 1500` on the PostgreSQL connection pool.
   - Wrapped repository queries in `safeQuery()`. If PostgreSQL is unreachable or times out, it automatically logs a warning and routes the operation to an in-memory `MockRepository`.
2. **Unhandled Promise Rejection Protection ([`src/server.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/server.ts))**:
   - Added explicit `.catch()` handlers to `container.repo.ensureDefaultTenant()` and `VoicePipelineSession` initialization so no database error can terminate the Fastify server.
3. **Resilience Verification ([`tests/postgresResilience.test.ts`](file:///home/tonyh/_Projects/phone-answering-system/tests/postgresResilience.test.ts))**:
   - Added automated tests proving the gateway answers incoming PSTN webhooks and Media Streams even when pointing to a non-existent PostgreSQL database port.

---

## 19. Fastify WebSocket Plugin Awaiting & Preflight Diagnostics

### Problem
1. **HTTP 500 on WebSocket Upgrade Handshake**: In Fastify v5 with `@fastify/websocket` v11, registering plugins without awaiting (`fastify.register(fastifyWebsocket)`) resulted in routes compiling before the WebSocket upgrade decorators and hooks were loaded. When Twilio connected to `/voice/stream`, Fastify responded with `HTTP 500 Internal Server Error`, causing Twilio to close with error 1006 and leaving the caller in silence.
2. **Lack of Startup Dependency Visibility**: Operators lacked a consolidated preflight check to verify that database, STT, TTS, LLM, telephony URLs, and portals were healthy before accepting incoming calls.

### Overcome Approach
1. **Async Server Builder ([`src/server.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/server.ts))**:
   - Refactored `buildServer` to `async function buildServer(...)` and awaited `await fastify.register(fastifyWebsocket)`.
   - Added automated integration test in [`tests/server.test.ts`](file:///home/tonyh/_Projects/phone-answering-system/tests/server.test.ts) verifying client WebSocket connection, handshake completion, and media frame transmission.
2. **Interactive Terminal Preflight Diagnostics ([`src/server.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/server.ts))**:
   - Added `runPreflightCheck(container, env)` executed at startup before the server enters the listening loop.
   - Prints status for: Database (Postgres vs in-memory fallback), Engine Mode (mock vs live), Provider keys, Telephony Webhook/WS endpoints, and Portals, with actionable "HOW TO FIX" instructions for any warnings.

---

## 20. Live Cloud API Sanity Check & Anthropic Model Modernization

### Problem
When transitioning from `mock` to `live` mode, operators need an immediate, zero-downtime sanity test to verify:
1. Deepgram STT API key connectivity.
2. Cartesia Sonic-3 TTS API key and voice accessibility.
3. Anthropic Claude API key validity and active account model identifiers.
4. Google Calendar Service Account JSON validity and OAuth2 JWT token exchange.
5. PostgreSQL database reachability.
6. Twilio Account SID, Auth Token, and phone number registration.

### Overcome Approach
1. **Model Modernization ([`src/adapters/llm/AnthropicLLM.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/adapters/llm/AnthropicLLM.ts))**:
   - Updated default model identifier to `claude-haiku-4-5-20251001` and added environment variable support for `ANTHROPIC_MODEL`.
2. **Dedicated Sanity Check CLI ([`scripts/checkApis.ts`](file:///home/tonyh/_Projects/phone-answering-system/scripts/checkApis.ts) & `npm run check`)**:
   - Implemented automated probe testing each vendor endpoint in parallel with zero third-party auth dependencies (pure Node.js `crypto` RS256 JWT for Google Calendar Service Account token exchange).
   - Added `npm run check` to `package.json` for rapid operator diagnostics.

---

## 21. Telephony Audio Beeps & Environment Precedence Invariants

### Problem
When the operator placed calls to Twilio number `925-290-6881`, the call connected but emitted continuous mathematical sine-wave beeps with zero voice interaction. Two root causes collided:
1. **Stale Process Environment Overriding `.env`**:
   - `devenv.nix` had `env = { ADAPTER_MODE = "mock"; ... }` hardcoded.
   - Node's built-in `process.loadEnvFile('.env')` does not overwrite pre-existing keys in `process.env`.
   - Even when the operator edited `.env` to `ADAPTER_MODE=live`, the running gateway process remained locked in `mock` mode (`curl http://localhost:3000/healthz` returned `adapterMode: "mock"`).
2. **Mock Mode Synthesizer Feedback Loop**:
   - In `mock` mode, [`MockTTSProvider.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/adapters/mock/MockTTSProvider.ts) generates pure sine-wave tones at 480Hz+ (`7000 * Math.sin(2 * Math.PI * baseFreq * t)`).
   - Line noise and the tone itself triggered [`MockSTTProvider.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/adapters/mock/MockSTTProvider.ts) energy detection, creating an acoustic feedback loop of continuous beeps.
3. **Cartesia Live API Protocol Discrepancies**:
   - The default model identifier in [`CartesiaTTS.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/adapters/tts/CartesiaTTS.ts) was `sonic-english`, which Cartesia sunsetted (returning HTTP 400 `Model sunsetted: The requested model has been sunsetted and is no longer available`). Modern active model is `sonic-3`.
   - The WebSocket audio payload parser checked `payload.audio`, but Cartesia API v2024-06-10 streams chunks under `payload.data`.

### Overcome Approach
1. **Explicit `.env` Precedence ([`src/config/env.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/config/env.ts))**:
   - Replaced passive `process.loadEnvFile` with a custom `.env` parser where file values explicitly take precedence over parent shell or `devenv.nix` defaults.
   - Removed hardcoded `ADAPTER_MODE` from `devenv.nix` to prevent configuration drift.
2. **Cartesia Protocol Modernization ([`src/adapters/tts/CartesiaTTS.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/adapters/tts/CartesiaTTS.ts))**:
   - Updated default model to `sonic-3` (with `CARTESIA_MODEL` env override).
   - Updated frame parser to accept `payload.data || payload.audio` and added error logging for WebSocket error frames.
   - Verified live synthesis directly over WebSocket: Cartesia now streams binary base64 &mu;-law audio frames in <90ms.
3. **Live Gateway Verification**:
   - Verified `curl -s https://suit-ppm-ear-ordering.trycloudflare.com/healthz` reports `adapterMode: "live"`.

---

## 22. Conversational Voice UX: The "Rule of One", 800ms Endpointing & Zero-Call Simulator

### Problem
1. **Interrupting Callers Mid-Sentence**: The STT turn endpointing timer was set to 300ms, which fired while callers took normal breaths between words. Furthermore, Deepgram interim unfinalized hypotheses were repeatedly concatenated into the user transcript, causing stutter and triggering turns prematurely.
2. **Robotic Multi-Question Questionnaire ("The 4-Question Barrage")**: Claude defaulted to a checklist response (*"We will need 1) Name, 2) Address, 3) Service, 4) Desired time"*), which is overwhelming and unusable over telephone audio.
3. **High Latency and Inconvenience of Tuning via Live Phone Calls**: Developers had to dial `925-290-6881` on a physical phone to test prompt, voice tone, or pacing modifications.

### Overcome Approach
1. **STT Interim Debouncing & 800ms Turn Endpointing ([`src/core/voicePipeline.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/core/voicePipeline.ts))**:
   - Separated interim hypotheses from finalized transcript chunks (`event.isFinal`). Interim hypotheses are held as temporary previews and never duplicated into the transcript.
   - Raised turn silence endpointing to 800ms (with 250ms fast-path on Deepgram `speechFinal: true`), giving callers natural breathing room without AI interruption.
   - Configured Deepgram STT with `model=nova-3&smart_format=true`.
2. **The "Rule of One" Telephony Voice UX Prompt**:
   - Instructs Claude to ask strictly **ONE single question per turn**.
   - Enforces 1–2 short sentences per turn (&lt;30 words) with warm, concise acknowledgments.
   - Prohibits markdown formatting, numbered lists, and bullet points.
3. **Zero-Call Interactive Tuning Tools**:
   - **Terminal CLI Simulator**: `npm run sim` ([`scripts/simulateCall.ts`](file:///home/tonyh/_Projects/phone-answering-system/scripts/simulateCall.ts)) provides instant REPL conversation testing with the live AI.
   - **Web Voice Playground**: Added `/office/simulator` in the Office Operations Desk with live interactive chat and instant Cartesia Sonic-3 audio synthesis preview.
4. **Dynamic Host Resolution ([`src/server.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/server.ts))**:
   - Dynamically reads `x-forwarded-host` and `host` headers on incoming Twilio webhooks, meaning operators do not need to update `PUBLIC_DOMAIN` in `.env` every time a new tunnel is launched.

---

## 23. Service Scope Boundaries & Out-of-Scope Work Guardrails

### Problem
When callers inquired about services outside the company's offerings (e.g. asking for "driveway paving with asphalt" for a lawn care and landscaping business), the LLM responded with "ok" and attempted to proceed with quote intake. LLMs lack implicit business trade boundaries unless explicitly instructed on what they do *and do not* do.

### Overcome Approach
Implemented a **Two-Tier Scope Enforcement Architecture**:
1. **Tier 1: Deterministic Guardrail Regex Interception ([`src/core/guardrails.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/core/guardrails.ts))**:
   - Added `OUT_OF_SCOPE_INPUT_REGEX` matching requests for non-supported trades (driveway paving, asphalt, concrete, roofing, plumbing, electrical, large tree felling).
   - Injects a high-priority system instruction override instructing the model to politely decline the requested trade and re-orient the caller to lawn care and landscaping.
2. **Tier 2: Prompt-Level Scope Specification ([`src/config/voiceRules.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/config/voiceRules.ts))**:
   - Added explicit `servicesOffered` and `servicesExcluded` lists.
   - Instructs the AI never to say "ok" or agree to out-of-scope work, and to politely clarify the business specialization.
3. **Verification**:
   - Tested "Can you come pave my driveway with asphalt?" in [`tests/guardrails.test.ts`](file:///home/tonyh/_Projects/phone-answering-system/tests/guardrails.test.ts) and live via `npm run sim`:
   - AI response: *"I appreciate you reaching out, but we specialize strictly in lawn care, landscaping, and irrigation—we don't offer driveway paving or asphalt work. Do you have any lawn care or landscaping needs we could help with instead?"*

---

## 24. Conversational Interruption Prevention & Grammatical Incompleteness Detection

### Problem
During live telephony calls, the AI interrupted callers before they could finish their sentence (e.g. cutting in on *"I'd like to get..."*, *"cutting my trees and then doing..."*, or *"Isn't cutting tree with..."*).
Root causes:
1. **Unlinked Endpointing Config**: [`src/core/voicePipeline.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/core/voicePipeline.ts) defaulted to a hardcoded 800ms silence timer instead of using `DEFAULT_VOICE_RULES.silenceEndpointingMs` (which the operator had set to 1600ms).
2. **Premature Edge Speech-Final Trigger**: Deepgram was configured with `endpointing=600`, which fired on momentary 600ms hesitations, and the pipeline reduced its debounce delay to 250ms when `speechFinal: true` was received.
3. **Mid-Sentence Trailing Connectives**: Callers naturally pause after conjunctions, prepositions, or transitive verbs (*"get"*, *"doing"*, *"front"*, *"with"*). Static silence timers treated these hesitation pauses as turn completion.
4. **Post-Barge-In Hesitation Window**: When callers cut off the opening greeting, they hesitated for 300–500ms upon hearing the audio cut, causing the fast endpointing timer to dispatch their opening syllable before they could say the rest.

### Overcome Approach
1. **Dynamic Patience & Config Binding ([`src/core/voicePipeline.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/core/voicePipeline.ts))**:
   - Linked `VoicePipelineSession` to dynamically read `DEFAULT_VOICE_RULES.silenceEndpointingMs` (e.g. 1600ms).
   - Increased Deepgram's edge endpointing to `endpointing=1000` in [`src/adapters/stt/DeepgramSTT.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/adapters/stt/DeepgramSTT.ts).
2. **Grammatical Incompleteness Detection (`isIncompleteThought`)**:
   - Evaluates whether the accumulated transcript ends in trailing connectives, prepositions, or incomplete verbs (`with`, `and`, `to`, `for`, `doing`, `get`, `my`, `the`, `front`, etc.) or is under 3 words.
   - Automatically adds an **extra +800ms of patience** when an incomplete thought is detected.
3. **Post-Barge-In Grace Window**:
   - Tracks `lastBargeInTime`. If caller interrupted the AI within the last 3 seconds, enforces at least a 1400ms listening window so the caller can speak freely.

---

## 25. Turn Turnaround Calibration (850ms), Speakerphone Echo Suppression, Name Clarification, & Auto-Hangup

### Problem
During a 4.5-minute live phone call, four usability issues occurred:
1. **Sluggish Turn Turnaround**: 1600ms baseline endpointing felt too slow and unresponsive to the caller; caller requested moving endpointing back to 850ms.
2. **Incomplete Thought Cutoff on "Every"**: Caller said *"I probably need them trimmed every [pause] two or three months"*, and the AI jumped in before *"two or three months"* because "every" was not recognized as an incomplete thought token.
3. **Speakerphone Bleedthrough Transcribed as Currency**: When the AI said *"Got it, zip code 94582"*, the caller's speakerphone mic picked up the audio and Deepgram smart-formatted it as `"$945.82"`. Claude then confusedly asked why the caller gave a dollar amount instead of their name.
4. **Spelled Name Disambiguation**: When asked for contact info, the caller stated *"My name is Tony"* followed by spelling his last name (*"Shea, h s I e h"*). Claude mistakenly asked: *"is your phone number spelled S-H-E-A, or did you mean to give me a phone number...?"*
5. **No Automatic Telephony Hangup**: The AI concluded with *"Have a great day!"*, but the call remained open indefinitely, requiring the caller to manually hang up.

### Overcome Approach
1. **850ms Crisp Turn Cadence ([`src/config/voiceRules.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/config/voiceRules.ts), [`src/adapters/stt/DeepgramSTT.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/adapters/stt/DeepgramSTT.ts), [`src/core/voicePipeline.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/core/voicePipeline.ts))**:
   - Calibrated `silenceEndpointingMs: 850`.
   - Deepgram STT endpointing configured to 850ms.
   - When Deepgram emits `speechFinal: true`, turn delay is trimmed to 450ms for snappy turnaround.
2. **Expanded Incomplete Thought Tokens (`isIncompleteThought`)**:
   - Added dangling quantifiers, determiners, and incomplete action verbs: `every`, `each`, `either`, `neither`, `around`, `per`, `approx`, `some`, `few`, `both`, `all`, `any`, `trim`, `trimmed`, `cut`, `mow`, `mowed`, `plant`, `install`, `between`, `during`, `until`, `till`, `since`, `while`.
   - Adds +750ms of silence patience whenever a clause ends on any of these tokens.
3. **Acoustic Speakerphone Echo Filter (`isAcousticEcho`)**:
   - Detects if an incoming transcript is a reflection of numbers or text just uttered by the assistant (e.g. `$945.82` echoing zip code `94582` from the preceding turn).
   - Silently drops the acoustic reflection without triggering an erroneous LLM turn.
   - Added prompt guardrail: instructing Claude never to scold or claim confusion if a number echo slips through.
4. **Name Spelling Disambiguation Guardrail**:
   - Added explicit rule to `DEFAULT_VOICE_RULES.dos` and `buildVoiceSystemPrompt()`:
     *"NAME SPELLING RECOGNITION: If a caller spells out letters (e.g., 'Shea, h s i e h'), recognize that they are clarifying or spelling their name! NEVER ask if their phone number is spelled with letters. Acknowledge their full name warmly (e.g., 'Tony Hsieh, got it!') and then ask for the phone number digits."*
5. **Automatic Telephony Hangup on Farewell**:
   - Added `close()` to `ITelephonyBridge` and implemented both WebSocket closure and direct Twilio REST API termination (`POST /Calls/{CallSid}.json` with `Status=completed`).
   - In `VoicePipelineSession`: detects farewell phrases (`have a great day`, `have a wonderful day`, `goodbye`, `bye for now`, etc.).
   - When the farewell TTS playback completes, a 1.8-second buffer timer runs (allowing Twilio's edge jitter buffer to finish playing the audio to the caller's ear) before executing `telephony.close()`.
   - Hard barge-in automatically cancels the hangup timer if the caller interrupts with an additional question.

---

## 26. End-to-End Post-Call Quoting, Queue Enqueuing, Magic-Link Approval, and Customer SMS Dispatch

### Problem
Previously, telephone calls were recorded in `call_audits` in PostgreSQL, but were not automatically converted into quotes in the transactional queue. Quotes could only be created manually through the `/office` intake desk. Furthermore, `QueueWorker` sent owner and customer alerts to hardcoded placeholder numbers (`+1555...`) rather than resolving the dynamic owner contacts or caller's real phone number.

### Overcome Approach
1. **Automated Post-Call Extraction & CRM Hydration ([`src/core/voicePipeline.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/core/voicePipeline.ts))**:
   - In `handleCallEnd()`, added `extractAndEnqueueQuote()`.
   - Parses the finalized transcript to extract customer name, phone number, address, and requested services.
   - Automatically calls `repo.findOrCreateCustomer()` to update or create the customer in the database.
   - Invokes [`QuoteEngine.generateTwoTierQuote()`](file:///home/tonyh/_Projects/phone-answering-system/src/core/quoteEngine.ts), generating internal COGS, customer line items, a 256-bit cryptographic magic token, and saving the quote with status `pending_owner_approval`.
   - Enqueues `dispatch_owner_quote_alert` into the transactional queue.
2. **Owner Review & Adjustment Flow ([`src/server.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/server.ts), [`src/views/quoteReview.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/views/quoteReview.ts))**:
   - `QueueWorker` pulls `dispatch_owner_quote_alert` and sends an SMS/Email to the owner with the magic link `https://<domain>/quotes/review?token=<magicToken>`.
   - The owner opens the mobile-responsive web portal:
     - Views internal cost breakdown ($95/hr labor + materials + risk factor) and customer line items.
     - Can adjust the final price on-screen or approve as-is.
     - Clicks *"Approve & Dispatch Quote to Customer"*.
   - Route `POST /quotes/review/action` marks the quote `approved` and enqueues `dispatch_customer_approved_quote`.
3. **Dynamic Customer SMS Dispatch ([`src/workers/queueWorker.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/workers/queueWorker.ts))**:
   - Dynamic resolution of `customerPhone` and `customerName` from the database.
   - Dispatches Twilio SMS directly to the customer:
     *"Hello [Customer Name]! Your service quote for $[Total] from Apex Home & Lawn Care has been approved by our team. We look forward to serving you!"*

---

## 27. Resolution of False Barge-In Self-Interruption, Farewell Audio Byte Timing, and E.164 SMS Validation

### Problem
During live telephony testing, three critical issues were observed:
1. **False Barge-In Self-Interruption ("Perfe---", pause, "Got it...")**:
   - The AI began speaking *"Perfect..."*, cut itself off, paused, and restarted with *"Got it. Your information is..."*.
   - Root cause: Deepgram STT was receiving trailing finalization packets from the user's prior sentence during the first 300ms of AI speech, and acoustic microphone bleed of the AI's first word. Because `isAiSpeaking == true`, any transcript event immediately fired `triggerBargeIn()`, aborting the active turn.
2. **Premature Telephony Hangup on Farewell**:
   - The caller heard only part of the final sentence before the line clicked off.
   - Root cause: Cartesia synthesizes audio 3–5x faster than real time (streaming 5.5s of audio in ~1.2s). A static 1.8s timer fired while Twilio was still playing second 3.5 of the audio stream.
3. **SMS Dispatch Blocked**:
   - The approved quote SMS did not reach the caller because `.env` had `TWILIO_PHONE_NUMBER=9252906881` without the `+1` prefix, and `To` numbers were not formatted into strict E.164 format. Twilio rejected unformatted numbers with HTTP 400.

### Overcome Approach
1. **Three-Tier Barge-In Guard ([`src/core/voicePipeline.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/core/voicePipeline.ts))**:
   - **Tier 1 (In-flight Grace Window)**: Ignores transcript packets arriving within the first 350ms of AI speech start (preventing trailing user finalization packets from cutting off opening words like *"Perfect..."*).
   - **Tier 2 (Self-Echo Gate)**: Ignores transcript reflections matching words currently or just spoken by the assistant.
   - **Tier 3 (Acoustic Noise Threshold)**: Disregards short 1–2 character transient audio clicks/pops unless real multi-word speech is detected.
2. **Physical Audio Byte Hangup Calculation ([`src/core/voicePipeline.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/core/voicePipeline.ts))**:
   - In 8kHz μ-law audio, 1 second of speech = exactly 8,000 bytes.
   - The pipeline now measures total audio bytes sent to Twilio for the farewell turn:
     $$\text{Remaining Playback Time} = \frac{\text{Total Farewell Bytes}}{8,000} - \text{Elapsed Transit Time}$$
   - Waits for the exact remaining playback duration + a courteous 2.2-second post-speech silence buffer before issuing telephony disconnect.
3. **Strict E.164 Formatting ([`src/adapters/notifications/ProductionNotificationService.ts`](file:///home/tonyh/_Projects/phone-answering-system/src/adapters/notifications/ProductionNotificationService.ts))**:
   - Added automatic `formatE164()` normalizer to `sendSMS()`, ensuring both `To` and `From` are converted into valid E.164 format (e.g. `+19252906881` and `+15103978886`).
   - Verified live SMS delivery to `+15103978886` with Twilio HTTP 201 response.

---

## 2026-12-12 — Live PSTN Call Turn-Taking & Brevity Root-Cause Audit (RESOLVED — `feature/p0-voice-turn-taking`)
1. **Premature Cut-Ins & Smart-Format Period Trap:** Deepgram `smart_format=true` appends `.` on mid-thought pauses. Restored `DeepgramSTT.ts` `endpointing=700ms`, removed `.` fast-dispatch (`450ms` normal, `200ms` only for standalone `yes`/`no`/5-digit zip/10-digit phone), and added `+1100ms` patience on thinking fillers and incomplete `3–9` digit phone sequences (`src/core/turnTaking.ts`).
2. **Pre-Audio LLM Turn Supersede:** Added in-flight abort + history pop + utterance merge in `src/core/voicePipeline.ts` whenever the caller keeps speaking before `isAiSpeaking` becomes `true`, preventing duplicate questions and talking over the caller.
3. **Digit-by-Digit Phone Readback & Brevity:** Added `formatPhoneNumbersForTTS()` (`510-397-8886` → `5 1 0, 3 9 7, 8 8 8 6`) before Cartesia TTS dispatch and tightened `maxWordsPerTurn` to `20` words. Locked in via Gate 3 `protected_tests` in `tests/voicePipeline.test.ts`.

## 2026-12-12 — Section 10 Complete & Annotated Git Rollback Tags
All Section 10 roadmap items (`10.1`–`10.4`), Operator Human-ness Eval, and P0 Voice Turn-Taking are merged to `main` and tagged for instant rollback:
- `feature/kitchen-bootstrap` · `feature/10.1-contact-validation` · `feature/operator-humanness-eval` · `feature/10.2-sms-delivery-receipts` · `feature/p0-voice-turn-taking` · `feature/10.3-named-cloudflare-tunnel` · `feature/10.4-calendar-booking-service` · `feature/operator-flow-and-dynamic-eval`

---

## Priority Next Steps — Ponytail Security, Reliability & Production Audit (`2026-12-12`)

### Must Fix (Before Real Customer Traffic)
1. **Auth & Webhook Signatures (`src/server.ts`):** Protect `/office*`, `/admin*`, and `/api/simulator/*` with Basic Auth (`ADMIN_PASSWORD` in `.env`) and verify `X-Twilio-Signature` on `/voice/incoming` and `/webhooks/twilio/sms-status` (preventing public PII exposure, AI credit abuse, and spoofed receipts).
2. **Stored XSS in Server-Rendered Portals (`src/views/officePortal.ts`, `quoteReview.ts`, `adminPortal.ts`):** Add `escapeHtml()` and wrap all interpolated DB fields (`rawTranscript`, `serviceScope`, `fullName`, `phoneNumber`, alerts).
3. **Complete PostgreSQL Outage Fallback (`src/adapters/db/PostgresRepository.ts`):** Wrap `findOrCreateCustomer`, `saveQuote`, `getQuoteByMagicToken`, `updateQuoteStatus`, `listQuotes`, and `listCustomers` in `this.safeQuery(..., fallbackRepo)` so DB outages never crash quote or `/office` flows.
4. **Honest DB Health Probe (`src/server.ts:L513, L551`):** Replace hardcoded `dbConnected: true` in `/admin` and `/admin/api/status` with a real repository connectivity check.
5. **Durable PostgreSQL Queue (`src/core/container.ts:L89`):** Implement `PostgresQueueService` backed by `queue_tasks` instead of hardcoding `MockQueueService`, preventing lost owner alerts and approved quote SMS on restart.
6. **Live Google Calendar API & Persistent Bookings (`src/adapters/scheduling/GoogleCalendarScheduling.ts`, `src/core/bookingService.ts`):** Replace static `09:00Z`/`13:00Z`/`15:30Z` stubs with real `freeBusy.query` + `events.insert` calls and persist confirmed bookings/idempotency keys in PostgreSQL.

### Should Fix
7. **Remove Plain-Text PII Log (`src/core/voicePipeline.ts:L531`):** Log quote ID + customer UUID instead of raw `customerName` and `customerPhone`.
8. **Quote Approval Safety (`src/server.ts:L235-259`):** Validate `adjustedTotal` (reject `NaN` / `<= 0` with HTTP 400) and guard against double-approving/double-texting an already-approved quote.
9. **Magic Link Expiry Parity (`src/adapters/mock/MockRepository.ts:L83-90`):** Enforce `magicTokenExpiresAt > Date.now()` in `MockRepository.getQuoteByMagicToken` to match `PostgresRepository`.
10. **Bounded Rate-Limit Map (`src/core/telephonyGuard.ts:L9, L20-38`):** Evict expired caller entries from `callRateMap` when size exceeds `1000` to prevent memory leaks under spoofed robocalls.
11. **Remove Fake Admin Traces (`src/server.ts:L523-531`):** Replace fabricated `messageFlowLogs` on `/admin` with real recent `call_audits` / `notification_delivery_logs`.

### Nice to Have
12. **Deduplicate E.164 & Unused Interface (`ProductionNotificationService.ts:L11-17`, `quoteEngine.ts:L10-15`):** Reuse `validatePhoneNumber` from `contactValidation.ts` and use exported `GenerateQuoteParams` directly in `generateTwoTierQuote`.
