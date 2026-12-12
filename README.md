# Automated Voice Telephony & Unified Office Operations Gateway

A production-grade, multi-tenant AI phone answering gateway and unified office operations desk. The platform answers live telephone calls, enforces business scope boundaries with sub-800ms conversational turn latency, performs two-tier quote generation (internal COGS vs. customer line items), provides one-click owner approval via cryptographic magic links, and dispatches automated SMS quotes to customers.

---

## 1. System Architecture & Dual-Loop Topology

The platform decouples real-time audio streaming from asynchronous business persistence using a **Dual-Loop Architecture**:

1. **Synchronous Audio Loop (Zone 1 - Sub-800ms Budget)**: Streams 8kHz bi-directional $\mu$-law audio over WebSockets between Twilio, Deepgram STT, Claude Haiku, and Cartesia TTS.
2. **Asynchronous Business Event Bus (Zone 2 - Transactional Outbox)**: Handles CRM profile hydration, calendar bookings, recording persistence, and quote notification dispatches via a PostgreSQL transactional queue (`queue_tasks`).

```mermaid
flowchart TD
    subgraph Ingress ["1. Ingress & Telephony"]
        PSTN["Caller Phone"] -->|PSTN Carrier Leg| Twilio["Twilio PSTN Gateway (925-290-6881)"]
        Twilio -->|POST /voice/incoming| FastifyHook["Fastify Telephony Guard"]
        FastifyHook -->|TwiML Connect Stream| TwilioWS["Twilio Media Stream (WebSocket)"]
    end

    subgraph AudioLoop ["2. Synchronous Audio Loop (< 800ms)"]
        TwilioWS -->|8kHz raw mulaw| STT["Deepgram Nova-3 Live STT"]
        STT -->|Final & Interim Transcripts| GuardEngine["Deterministic Guardrail Engine & Turn Detector"]
        GuardEngine -->|Sanitized History & Prompt| Claude["Anthropic Claude Haiku (Streaming LLM)"]
        Claude -->|Token Stream| PunctChunk["Punctuation Chunking & In-Flight Guardrail"]
        PunctChunk -->|Clause Text Chunk| TTS["Cartesia Sonic-3 TTS (mulaw, 8kHz)"]
        TTS -->|Raw Audio Buffer| TwilioWS
    end

    subgraph EgressHangup ["3. Termination & Timing"]
        FarewellDetect["Farewell Pattern Detector"] --> AudioByteTracker["Physical Audio Byte Duration Tracker"]
        AudioByteTracker -->|Audio Byte Drain + 2.2s Buffer| AutoHangup["Twilio REST API (Status=completed)"]
    end

    subgraph AsyncBus ["4. Asynchronous Outbox & CRM"]
        AutoHangup --> PostCallExtract["Post-Call AI Data Extractor"]
        PostCallExtract --> CRM["PostgreSQL CRM (customers)"]
        PostCallExtract --> QuoteEngine["Two-Tier Quote Engine"]
        QuoteEngine --> QuotesDB["PostgreSQL (quotes)"]
        QuoteEngine --> Outbox["PostgreSQL (queue_tasks)"]
        Outbox --> Worker["Background QueueWorker"]
    end

    subgraph Notification ["5. Owner Review & Customer SMS"]
        Worker -->|SMS / Email with Magic Link| OwnerPhone["Business Owner Phone / Email"]
        OwnerPhone -->|GET /quotes/review?token=...| OwnerPortal["Mobile-Responsive Review Portal"]
        OwnerPortal -->|Approve / Adjust Price| ActionRoute["POST /quotes/review/action"]
        ActionRoute -->|Enqueue dispatch_customer_approved_quote| Outbox
        Worker -->|Twilio Outbound SMS| CustomerSMS["Customer Phone (SMS Quote)"]
    end

    Claude -.->|Farewell Trigger| FarewellDetect
    TwilioWS -.->|Call End Event| PostCallExtract
```

---

## 2. Voice Persona vs. Deterministic Guardrails Architecture

The system enforces conversational behavior and safety through two distinct, decoupled layers:

| Dimension | Voice Persona & Prompt Rules (`src/config/voiceRules.ts`) | Deterministic Guardrail Engine (`src/core/guardrails.ts`) |
| :--- | :--- | :--- |
| **Exact Relative Path** | `src/config/voiceRules.ts` | `src/core/guardrails.ts` |
| **Execution Layer** | **Prompt Engineering Layer** (Injected into Claude 3.5 Haiku) | **Code-Level Safety Firewall** (Synchronous Node.js Runtime) |
| **Execution Timing** | During LLM inference when generating conversational responses | 1) Before LLM inference (Input interceptor)<br>2) During token streaming (Output interceptor) |
| **Enforcement Mechanism** | Probabilistic guidance via system instructions & behavioral constraints | 100% deterministic Regular Expressions & programmatic overrides |
| **Primary Responsibility** | Conversational style, identity, pacing, steps, tone, and empathy | Preventing unauthorized discounts, blocking out-of-scope trades, and preventing prompt leaks |
| **Modification Impact** | Changes *how the AI speaks* (tone, questions, word count) | Changes *what the AI is physically forbidden to output or accept* |

```
                                      INCOMING CALLER SPEECH
                                                │
                                                ▼
                     ┌─────────────────────────────────────────────────────┐
                     │ 1. Deterministic Input Guardrail Engine             │
                     │    (src/core/guardrails.ts)                         │
                     └──────────────────────────┬──────────────────────────┘
                                                │
                       ┌────────────────────────┴────────────────────────┐
                       │                                                 │
            [Matches Out-of-Scope Trade]                     [Standard Conversation]
            (Paving, Roofing, Plumbing)                                  │
                       │                                                 │
                       ▼                                                 ▼
          Instruction Override Injected               ┌─────────────────────────────────────┐
          "Politely decline out-of-scope              │ 2. Compiled Voice Persona           │
           trade and pivot to lawn care"              │    (src/config/voiceRules.ts)       │
                       │                              │    - Assistant: Reggie              │
                       │                              │    - "Rule of One" (1 Question)     │
                       │                              │    - Target: <30 words per turn     │
                       │                              │    - Name Spelling Disambiguation   │
                       └────────────────────────┬─────┴─────────────────────────────────────┘
                                                │
                                                ▼
                               ┌─────────────────────────────────┐
                               │ 3. Anthropic Claude 3.5 Haiku   │
                               │    Streaming Token Stream       │
                               └────────────────┬────────────────┘
                                                │
                                                ▼
                     ┌─────────────────────────────────────────────────────┐
                     │ 4. In-Flight Output Guardrail & Punctuation Slicer  │
                     │    (src/core/guardrails.ts -> isSafeChunk())        │
                     └──────────────────────────┬──────────────────────────┘
                                                │
                       ┌────────────────────────┴────────────────────────┐
                       │                                                 │
           [Contains Forbidden Output]                        [Safe Conversational Chunk]
         (Unauthorized discount, leak)                                   │
                       │                                                 ▼
                       ▼                                    Forward to Cartesia Sonic-3
        Abort Chunk & Substitute Fallback:                 8000Hz PCM μ-law Audio Egress
        "I apologize, but I cannot authorize
         special discounts on this line..."
```

### Detailed Breakdown of the Two Components:

#### 1. Voice Persona Configuration (`src/config/voiceRules.ts`)
Controls the personality, tone, and pacing of the AI voice representative:
- **Identity & Greeting**: Configures `assistantName` (default: `'Reggie'`), `businessName` (`'Apex Home & Lawn Care'`), and the opening greeting.
- **Pacing & Brevity**: Enforces `maxWordsPerTurn` (default: `30` words) and `silenceEndpointingMs` (`850ms`) for snappy, human-like voice turns.
- **Conversational Progression**: Directs the 5-step intake pipeline (Greeting &rarr; Service Details &rarr; Address/Zip &rarr; Name & Phone &rarr; Farewell Confirmation).
- **Rule of One Question**: Mandates that the assistant asks strictly **one question at a time**.
- **Spelled Name Disambiguation**: Recognizes letter sequences (e.g. *"Shea, H-S-I-E-H"*) as clarifying the caller's name, preventing the AI from mistakenly interpreting letters as phone digits.
- **Dynamic System Prompt Compiler**: Exports `buildVoiceSystemPrompt(overrides)` which compiles the rules, do's, and don'ts into the system prompt for Claude Haiku.

#### 2. Deterministic Guardrail Engine (`src/core/guardrails.ts`)
Provides zero-tolerance programmatic boundaries without relying on LLM compliance:
- **Pre-Execution Input Interceptor (`evaluateInput()`)**:
  - `OUT_OF_SCOPE_INPUT_REGEX`: Detects requests for forbidden trades (driveway paving, asphalt, roofing, shingles, plumbing, electrical, HVAC, large tree removal, pool cleaning). If matched, it immediately overrides the LLM instructions to politely decline and pivot back to lawn care.
  - `BARGAINING_INPUT_REGEX`: Catches bargaining and discount fishing (*"can you do cheaper"*, *"give me 20% off"*, *"what's your best deal"*), injecting instructions to uphold fixed operational rates.
- **In-Flight Output Interceptor (`isSafeChunk()`)**:
  - `FORBIDDEN_OUTPUT_REGEX`: Scans raw generated text chunks before forwarding them to the Cartesia TTS audio engine. If the LLM generates promises of discounts (*"i can offer you a discount"*, *"special price just for you"*) or prompt leakage (*"as an ai"*, *"confidential instructions"*), it aborts synthesis and outputs `SAFE_FALLBACK_RESPONSE`.

---

## 3. Chronological Technology Dependencies & Execution Order

Every incoming customer call traverses the following components in strict sequential order:

| Step | Component / Technology | Protocol / Port | Exact Role & Execution Detail |
|:---:|:---|:---|:---|
| **1** | **Twilio PSTN Ingress** | PSTN &rarr; HTTPS | Receives call on carrier number `+19252906881`, executes webhook `POST /voice/incoming`. |
| **2** | **Fastify Telephony Guard** | Fastify 5 (`:3000`) | Enforces sliding-window rate limits (max 5 calls/hour/caller); returns TwiML `<Connect><Stream>`. |
| **3** | **Twilio Media Streams** | WSS (`/voice/stream`) | Opens full-duplex WebSocket streaming 8000Hz 8-bit $\mu$-law audio frames (PCMU) directly to server. |
| **4** | **Deepgram Nova-3 Live STT** | WSS (`api.deepgram.com`) | Ingests raw audio stream with `endpointing=850ms`, `interim_results=true`, and `smart_format=true`. |
| **5** | **Three-Tier False Barge-In Shield** | In-Memory Filter (`src/core/voicePipeline.ts`) | **Prevents self-interruption**: 1) 350ms in-flight grace window dropping trailing user packets, 2) Acoustic self-echo gate dropping microphone reflections of the AI's first word, 3) Noise threshold dropping pops/clicks. |
| **6** | **Deterministic Input Guardrail** | In-Memory Regex (`src/core/guardrails.ts`) | Intercepts requests for out-of-scope work (driveway paving, roofing) or bargaining before reaching LLM. |
| **7** | **Dynamic Patience & Turn Detector** | In-Memory Event Loop | Defaults to 850ms silence endpointing; trims to 450ms on `speechFinal`; adds +750ms on trailing quantifiers (*every, per, with*). |
| **8** | **Anthropic Claude Haiku** | HTTPS / SSE Streaming | Generates conversational turns using "Rule of One" (strictly 1 question at a time, <30 words/turn) guided by `src/config/voiceRules.ts`. |
| **9** | **In-Flight Chunking & Safety Gate** | In-Process Regex (`src/core/guardrails.ts`) | Slices streaming tokens at punctuation boundaries (`.`, `?`, `!`, `,`) and verifies unauthorized discount rules before audio synthesis. |
| **10**| **Cartesia Sonic-3 TTS** | WSS (`api.cartesia.ai`) | Synthesizes text chunk into 8000Hz raw PCM $\mu$-law audio in <90ms first-byte latency. |
| **11**| **Twilio Audio Egress** | WSS JSON Frames | Encodes audio chunk into base64 and forwards immediately to Twilio edge buffer for playback. |
| **12**| **Calculated Audio Byte Hangup**| Math & Twilio REST API | Computes physical playback time ($\text{RemainingSeconds} = \frac{\text{AudioBytes}}{8000} - \text{TransitTime}$) and adds a **2.2s post-speech courtesy pause** before calling Twilio disconnect, guaranteeing the farewell sentence is never clipped. |
| **13**| **Post-Call Data Extractor** | Anthropic Claude LLM | Analyzes finalized conversation transcript; extracts name, phone, address, yard size, and service items. |
| **14**| **PostgreSQL CRM Hydration** | PostgreSQL (`:5432`) | Finds or creates customer record in `customers` table; links caller ID to customer name. |
| **15**| **Two-Tier Quote Engine** | Cryptographic Engine | Computes Tier 1 internal COGS vs. Tier 2 customer price; signs 256-bit magic token with 48h TTL. |
| **16**| **Transactional Outbox Queue**| `queue_tasks` Table | Enqueues `dispatch_owner_quote_alert` task atomically into PostgreSQL outbox. |
| **17**| **QueueWorker Daemon** | Background Worker | Polls `queue_tasks` every 2000ms with exponential backoff retries and Dead Letter Queue (DLQ). |
| **18**| **Twilio SMS / Resend Email** | HTTPS REST APIs | Automatically formats numbers to E.164 standard (`+1...`) and sends review link to business owner via SMS & Email. |
| **19**| **Owner Magic Review Portal** | Standalone Server HTML | Owner reviews internal margin, adjusts total price if needed, and clicks "Approve & Dispatch". |
| **20**| **Customer SMS Dispatch** | Twilio REST API | Dispatches personalized SMS to customer phone (`+1...`) confirming the approved quote amount. |

---

## 4. User Interfaces & Intended Audiences

```mermaid
graph LR
    subgraph Audiences ["User Audiences"]
        A1["Homeowners / Callers"]
        A2["Business Owner"]
        A3["Front-Desk / Dispatch Staff"]
        A4["Platform Engineers / Sysadmins"]
        A5["Prompt Engineers / QA"]
    end

    subgraph Interfaces ["Interfaces & Portals"]
        I1["PSTN Voice Telephone Line<br><b>(925) 290-6881</b>"]
        I2["Mobile Quote Review Portal<br><b>GET /quotes/review?token=...</b>"]
        I3["In-Office Operations Desk<br><b>GET /office</b>"]
        I4["Administrator Control Plane<br><b>GET /admin</b>"]
        I5["Voice AI Playground & Simulator<br><b>GET /office/simulator</b> & <b>npm run sim</b>"]
    end

    A1 --> I1
    A2 --> I2
    A3 --> I3
    A4 --> I4
    A5 --> I5
```

### 1. Telephone Voice Interface (`(925) 290-6881`)
- **Intended Audience**: Homeowners, commercial property managers, and prospective clients calling from cell phones or landlines.
- **Functionality**:
  - Natural spoken English conversation with Reggie, the virtual representative for Apex Home & Lawn Care.
  - Answers questions about lawn mowing, aeration, sod installation, irrigation repair, mulch spreading, and hedge trimming.
  - Politely declines out-of-scope work (driveway paving, roofing, plumbing, large tree felling).
  - Guides the caller through a step-by-step intake (Scope &rarr; Size &rarr; Address/Zip &rarr; Name & Phone) asking strictly **one question at a time**.
  - Automatically wraps up with a polite farewell and terminates the call.

### 2. Owner Mobile Quote Review Portal (`GET /quotes/review?token=...`)
- **Intended Audience**: Business owners and authorized managers reviewing quotes on mobile phones or laptops.
- **Functionality**:
  - **Zero-Friction Access**: No login, username, or password required. Secured by a single-use 256-bit cryptographic URL token with a 48-hour expiration.
  - **Internal Reasoning View (Tier 1)**: Displays estimated labor hours, hourly labor rate ($95/hr), estimated material cost, and risk factor markup (1.05x–1.2x).
  - **Customer Line Items (Tier 2)**: Itemized service summary and total customer price.
  - **On-Screen Price Adjustment**: Allows the owner to override or adjust the final quoted price on the fly before approving.
  - **One-Click Approval**: Clicking *"Approve & Dispatch Quote to Customer"* immediately schedules SMS notification to the customer.

### 3. In-Office Operations Desk (`GET /office`)
- **Intended Audience**: Front-desk coordinators, dispatchers, and field supervisors managing daily operations.
- **Functionality**:
  - **Live Telephony Call Feed**: Displays real-time and historical call records with Twilio Call SID, duration, guardrail status, and full transcript viewer.
  - **Two-Tier Quote Tracking**: Kanban pipeline tracking quotes across `pending_owner_approval`, `approved`, and `sent` stages.
  - **Manual Customer Intake**: Form allowing staff to enter walk-in or direct phone leads, instantly hydrating the CRM and generating quotes.
  - **Customer CRM Directory**: Searchable customer list linking caller IDs, customer names, and service addresses.

### 4. Administrator Telemetry & Queue Control Plane (`GET /admin`)
- **Intended Audience**: Platform engineers, DevOps, and technical system administrators.
- **Functionality**:
  - **Connection Health Grid**: Real-time diagnostic probes for STT (Deepgram), TTS (Cartesia), LLM (Claude Haiku), Database (PostgreSQL), Storage (R2/S3), Twilio, and Queue.
  - **Message Flow & Packet Debugger**: Interactive trace viewer showing speech packet progression through Ingress &rarr; STT &rarr; Guardrail &rarr; LLM &rarr; TTS &rarr; Egress.
  - **Security & Guardrail Breach Log**: Audit log of all attempted prompt extractions, unauthorized discount negotiations, or out-of-scope inquiries.
  - **Transactional Queue Inspector & DLQ**: Real-time counters of `pending`, `completed`, and `failed` queue tasks with **1-click manual retry** for dead-letter tasks.

### 5. Voice AI Playground & Live Prompt Simulator (`GET /office/simulator` & `npm run sim`)
- **Intended Audience**: Prompt engineers, QA testers, and operations managers tuning voice behavior without incurring telephony charges.
- **Functionality**:
  - **Web Simulator (`/office/simulator`)**: In-browser chat with the live Claude Haiku persona, real-time guardrail interception indicator, and inline Cartesia audio playback.
  - **Terminal Simulator (`npm run sim`)**: Instant interactive terminal REPL testing the full conversational loop with live LLM generation.

---

## 5. Two-Tier Quoting & Asynchronous Queuing Architecture

```mermaid
sequenceDiagram
    autonumber
    actor Caller as Customer Phone
    participant Voice as VoicePipelineSession
    participant Extractor as AI Post-Call Extractor
    participant QE as QuoteEngine
    participant DB as PostgreSQL
    participant Q as queue_tasks
    participant Worker as QueueWorker
    actor Owner as Business Owner Phone
    participant Portal as Owner Review Portal (/quotes/review)

    Caller->>Voice: Telephone conversation concludes ("Have a great day!")
    Voice->>Voice: Measures audio bytes & terminates telephony
    Voice->>DB: Saves raw transcript to call_audits
    Voice->>Extractor: Parses transcript for customer & scope details
    Extractor->>DB: findOrCreateCustomer(tenantId, phone, name)
    Extractor->>QE: generateTwoTierQuote(payload)
    QE->>DB: Saves quote (status='pending_owner_approval', magicToken)
    QE->>Q: Enqueues 'dispatch_owner_quote_alert'
    
    Worker->>Q: Polls next pending task
    Worker->>Owner: Dispatches Twilio SMS with review magic link
    Owner->>Portal: Opens https://<domain>/quotes/review?token=...
    Owner->>Portal: Adjusts price to $150 & clicks "Approve"
    Portal->>DB: Updates quote status='approved' (total=$150)
    Portal->>Q: Enqueues 'dispatch_customer_approved_quote'
    
    Worker->>Q: Polls 'dispatch_customer_approved_quote'
    Worker->>Caller: Dispatches Twilio SMS quote to customer phone
```

### Queue Task Reference (`queue_tasks`)

| Task Name | Payload Parameters | Handler Action |
|:---|:---|:---|
| `dispatch_owner_quote_alert` | `quoteId`, `tenantId`, `customerId`, `magicToken`, `totalQuotedPrice` | Dispatches SMS & Email to business owner with secure review link. |
| `dispatch_customer_approved_quote` | `quoteId`, `customerId`, `customerPhone`, `customerName`, `total` | Dispatches SMS quote confirmation to the customer's phone number. |
| `persist_call_recording` | `callSid`, `audioBase64` | Uploads full call recording to Cloudflare R2 / S3 storage bucket. |
| `book_calendar_appointment` | `customerName`, `customerEmail`, `start`, `end`, `summary` | Automatically schedules service inspection in Google Calendar. |

---

## 6. Environment Variables, API Configuration & Dependency Injection

All API keys and credentials are concentrated in `.env` and ingested through a type-safe Dependency Injection container:

```
.env (Configuration) ──> src/config/env.ts (Zod Schema) ──> src/core/container.ts (DI Container) ──> Adapters
```

### Environment Configuration (`.env`)
```ini
# Application Runtime
NODE_ENV=development
PORT=3000
HOST=0.0.0.0
PUBLIC_DOMAIN=concentration-coming-departments-discretion.trycloudflare.com

# Adapter Mode: 'mock' (100% offline, zero vendor cost) or 'live' (production cloud APIs)
ADAPTER_MODE=live
TEST_MODE=live

# PostgreSQL Database (local devenv instance)
DATABASE_URL=postgres://127.0.0.1:5432/voice_gateway

# Production Vendor Credentials
DEEPGRAM_API_KEY=your_deepgram_key
CARTESIA_API_KEY=your_cartesia_key
CARTESIA_MODEL=sonic-3
ANTHROPIC_API_KEY=your_anthropic_key
ANTHROPIC_MODEL=claude-haiku-4-5-20251001
TWILIO_ACCOUNT_SID=your_twilio_sid
TWILIO_AUTH_TOKEN=your_twilio_token
TWILIO_PHONE_NUMBER=+19252906881

# Optional Integrations
RESEND_API_KEY=your_resend_key
STORAGE_BUCKET_URL=
GOOGLE_CALENDAR_CREDENTIALS=./google-calendar-credential.json
```

---

## 7. Setup, Execution, Testing & Troubleshooting

### Prerequisites
- Linux / macOS with Nix Flakes or WSL2.
- Node.js 22+ with `tsx` installed.

### 1. One-Command Live Call Launch (Recommended)
To spin up a live PSTN-ready session in a single terminal with **zero manual copy-pasting**:
```bash
npm run live
```
This runs `scripts/startLiveTunnel.ts`, which automatically:
1. Starts `cloudflared tunnel --url http://localhost:3000` and captures the generated `https://<random>.trycloudflare.com` hostname.
2. Updates `PUBLIC_DOMAIN` in `.env` so quote magic links, TwiML `<Stream>` URLs, and Twilio SMS `StatusCallback` delivery receipts point to the active tunnel.
3. Calls the Twilio REST API (using `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_PHONE_NUMBER` from `.env`) to update your phone number's `VoiceUrl` (`POST`) to `https://<random>.trycloudflare.com/voice/incoming`.
4. Launches `npm run dev` and tears down both processes cleanly on `Ctrl+C`.

### 2. Manual Two-Terminal Setup (Alternative)
If you prefer running services separately:
```bash
# Terminal 1 — Start background PostgreSQL + gateway (or `npm run dev` alone):
devenv up

# Terminal 2 — Launch Cloudflare Quick Tunnel:
./scripts/tunnel.sh
```
Then update `PUBLIC_DOMAIN` in `.env` and set **A CALL COMES IN** (`POST`) in [Twilio Console > Active Numbers](https://console.twilio.com/us1/develop/phone-numbers/manage/incoming) to `https://<YOUR-ACTIVE-TUNNEL-DOMAIN>/voice/incoming`.

> **Permanent Static Domain:** To eliminate rotating Quick Tunnel URLs entirely, see [docs/named-cloudflare-tunnel.md](docs/named-cloudflare-tunnel.md) (`CLOUDFLARE_TUNNEL_NAME=<name> ./scripts/tunnel.sh`).

### 4. Operational Troubleshooting: Origin Service / `i/o timeout`
If your tunnel logs output:
```text
ERR error="Unable to reach the origin service. The service may be down or it may not be responding to traffic from cloudflared: dial tcp 127.0.0.1:3000: i/o timeout"
```
**Root Cause**: The Cloudflare tunnel is running, but the Node.js Fastify app server on port 3000 is not running.  
**Resolution**:
1. Run `npm run dev` in your primary terminal to start Fastify.
2. Verify local responsiveness: `curl http://localhost:3000/healthz` (should return `{"status":"ok"}`).
3. Verify tunnel responsiveness: `curl https://<YOUR-TUNNEL-DOMAIN>/healthz`.
4. Ensure `PUBLIC_DOMAIN` in `.env` is updated to match your active tunnel domain so quote links and SMS notifications use the active URL.

### 5. Verification & Diagnostic Commands
```bash
# Run comprehensive API credential sanity check:
npm run check

# Run automated vitest test suite (70 unit & integration tests):
npm test

# Run automated multi-turn Phone Operator Human-ness Eval (live Claude Haiku + LLM-as-a-Judge):
# Saves full transcripts & 1-5 rubric coaching notes to .kitchen/evals/reports/operator_eval_report.json
npm run eval:operator               # Scripted 6-persona live run
npm run eval:operator -- --dynamic  # Unscripted AI-caller vs. AI-operator (tests flow, corrections & no-dead-air)
npm run eval:operator -- --local    # Local Ollama mode (zero cloud cost)
npm run eval:operator -- --mock     # Fast offline deterministic smoke check

# Compile TypeScript production build:
npm run build

# Run interactive terminal conversation simulator:
npm run sim
```

### 6. Master Endpoints & Consoles Reference

| Interface | Local Address | Public Cloudflare Address | External Console |
| :--- | :--- | :--- | :--- |
| **PSTN Telephony Line** | N/A | PSTN: `+1 (925) 290-6881` | [Twilio Console](https://console.twilio.com) |
| **Incoming Voice Webhook** | `http://localhost:3000/voice/incoming` | `https://<tunnel-domain>/voice/incoming` | Auto-configured by `npm run live` |
| **Bi-Directional Audio Stream**| `ws://localhost:3000/voice/stream` | `wss://<tunnel-domain>/voice/stream` | Twilio Media Stream Handshake |
| **Twilio SMS Receipt Webhook** | `http://localhost:3000/webhooks/twilio/sms-status` | `https://<tunnel-domain>/webhooks/twilio/sms-status` | Twilio `StatusCallback` (auto-attached) |
| **Resend Email Receipt Webhook** | `http://localhost:3000/webhooks/resend/email-status` | `https://<tunnel-domain>/webhooks/resend/email-status` | Resend Delivery Webhooks |
| **Office Operations Desk** | `http://localhost:3000/office` | `https://<tunnel-domain>/office` | Internal CRM, Live Call Feed & Delivery Badges |
| **Admin Control Plane** | `http://localhost:3000/admin` | `https://<tunnel-domain>/admin` | System Health & DLQ Management |
| **Voice AI Web Simulator** | `http://localhost:3000/office/simulator` | `https://<tunnel-domain>/office/simulator` | In-Browser Audio & Prompt Testing |
| **Owner Review Magic Link** | `http://localhost:3000/quotes/review` | `https://<tunnel-domain>/quotes/review?token=...`| Dispatched via SMS / Email |
| **System Health Probe** | `http://localhost:3000/healthz` | `https://<tunnel-domain>/healthz` | Returns 200 OK & Adapter Status |
