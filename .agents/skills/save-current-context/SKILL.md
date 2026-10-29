---
name: save-current-context
description: >-
  Captures all session progress, architectural changes, environment state, and prioritized next steps into a standalone <YYYY-MM-DD-HHMM>-context.html report for seamless tomorrow/future session resumption.
  Use when the user asks to "save context", "save current context", "checkpoint progress", "save session for tomorrow", or "prepare for resumption".
---

# Save Current Context Skill

This skill captures the complete technical context, architecture decisions, solved problems, active service endpoints, and actionable next steps of the current work session into an attractive, standalone HTML document formatted as `<YYYY-MM-DD-HHMM>-context.html` in the workspace root.

This document serves as the single source of truth for the user and future AI agent sessions to resume work without losing context or momentum.

---

## Workflow & Step-by-Step Procedure

### Step 1: Collect System & Project State
Run non-destructive diagnostic commands to collect the exact environment state:
1. **Timestamp:** Generate standard timestamp string: `date +"%Y-%m-%d-%H%M"` (e.g. `2026-10-27-0030`) and human-readable local time (e.g., `2026-10-27 00:30 (US/Pacific)`).
2. **Git Metadata:**
   - Current branch and working directory clean/dirty status (`git status -s`).
   - Latest commit SHA (`git rev-parse --short HEAD` if commits exist) and recent commits (`git log -n 5 --oneline` if present).
   - List of modified, added, or untracked files (`git status`).
3. **Runtime & Host Environment:**
   - User and hostname (`whoami`, `hostname`).
   - OS distribution and kernel (`uname -r`, `/etc/os-release`, WSL2 detection).
   - Toolchains and runtimes (e.g., Node.js version, TypeScript, Python, Devenv/Nix, Docker/Podman).
4. **Test Suite & Build Health:**
   - Run the project test suite (e.g., `npm test`, `pytest`, `cargo test`) and record passing/failing test counts.
   - Run typecheck or build (e.g., `npx tsc --noEmit`).
5. **Active Endpoints, Ports & Tunnels:**
   - Running local servers, exposed ports (e.g., Fastify `:3000`, PostgreSQL `:5432`).
   - Ingress tunnels (e.g., Cloudflare tunnel domain, ngrok, reverse proxies).

---

### Step 2: Synthesize Accomplishments & Solved Incidents
Extract from the current conversation, transcript, and git diff:
1. **Critical Milestones Completed:**
   - Features built, architectural decisions made, endpoints implemented, tests written.
2. **Technical Hurdles & Root-Cause Diagnoses:**
   - Specific failure mechanisms diagnosed during the session (e.g., port binding timeouts, acoustic echo barge-ins, race conditions, malformed parameters).
   - Exact code and architectural fixes implemented to permanently resolve them.
3. **Configuration & Parameter Updates:**
   - Changes to environment variables (`.env`, `.env.example`).
   - Schema updates, package dependency additions, configuration tweaks.

---

### Step 3: Establish Prioritized Resumption Plan
Formulate concrete, actionable next steps for the next session:
1. **Step 1 (High Priority / First Action):** The immediate operational action needed upon resumption (e.g., start daemon, start tunnel, run verification call), including exact copy-paste shell commands.
2. **Step 2 (Verification / Core Feature):** The primary feature or verification test to conduct.
3. **Step 3 (Medium / Roadmap Item):** Next planned architectural improvements or secondary tasks from the project plan or backlog.

---

### Step 4: Generate `<YYYY-MM-DD-HHMM>-context.html`
Write the file directly into the root of the active workspace as `<YYYY-MM-DD-HHMM>-context.html`.

The HTML file must be **100% self-contained** (inline CSS, embedded Google Fonts via CDN, no external local asset dependencies) so it renders cleanly and responsively in any web browser.

#### Required HTML Layout & Structure:
1. **Typography & Styling:**
   - Fonts: `Inter` for clean body typography, `JetBrains Mono` for code and commands.
   - Theme: Premium dark slate palette:
     - Background: `#0b0f19`
     - Surface / Cards: `#111827` / `#1e293b`
     - Borders: `#1e293b` / `#334155`
     - Accent Colors: Primary `#38bdf8` (sky blue), Success `#34d399` (emerald), Warning `#fbbf24` (amber), Danger `#f87171` (rose), Indigo `#818cf8`.
2. **Section 1: Header & Status Badge:**
   - Document title, project name, session timestamp, and operational status badge (e.g. `● ALL SYSTEMS OPERATIONAL (38/38 TESTS PASSING)`).
3. **Section 2: System Overview & Metrics Grid:**
   - 3-column card grid showing:
     - **Host & Runtime**: User, OS kernel, Node/engine version, workspace path.
     - **Live Services & Providers**: Carrier, STT, TTS, LLM, or database state.
     - **Core Metrics / Health**: Turn latency, passing tests count, database state.
4. **Section 3: Solved Incidents & Root Cause Audit:**
   - Alert boxes detailing diagnosed issues, their root cause, and the permanent code fix.
5. **Section 4: Active Endpoints & Interfaces Matrix:**
   - Structured table listing Interface, Protocol/Port, Intended Audience, Auth/Security, and Status.
6. **Section 5: Prioritized Resumption Checklist:**
   - Sequentially numbered step cards (1, 2, 3...) with priority badges (`FIRST ACTION`, `VERIFICATION`, `FEATURE ROADMAP`) and copy-pasteable terminal command boxes (`.cmd-box`).
7. **Section 6: Session File & Artifact Audit:**
   - Table of modified or key files with their responsibilities and summary of changes.
8. **Footer:**
   - Generation timestamp and agent signature.

---

### Step 5: Verification & Confirmation
1. Verify the generated HTML file exists in the workspace root and is non-empty.
2. Provide the user with a clickable markdown link to the generated context file:
   `[<YYYY-MM-DD-HHMM>-context.html](file:///absolute/path/to/<YYYY-MM-DD-HHMM>-context.html)`
3. Present a concise, 3-to-4 bullet executive summary of:
   - Current operational state.
   - Key achievements completed in this session.
   - The immediate #1 action item to run when resuming work.
