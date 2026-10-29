---
name: package-portable-skills
description: >-
  Packages personally created agent skills into a portable bundle with a universal multi-CLI installer for Claude Code, OpenCode, Codex, Antigravity, Perplexity, Gemini, Cursor, and Windsurf.
  Use when the user asks to "package skills", "export skills", "make skills portable", "transfer skills to Claude Code", "install skills on another CLI", or "bundle personal skills".
---

# Package Portable Skills

This skill automatically discovers all personally created agent skills, extracts their canonical instructions and supporting scripts, and compiles them into a **portable, cross-CLI bundle** with a universal installer.

The generated package allows you to seamlessly transfer and install your skills across:
- **Claude Code** (Anthropic CLI)
- **Antigravity / AGY** (Google Agentic Coding CLI)
- **OpenCode**
- **OpenAI Codex / ChatGPT Agent** (`AGENTS.md`)
- **Gemini CLI** (`~/.config/gemini/skills.md`)
- **Cursor & Windsurf IDEs** (`.cursor/rules/*.mdc`, `.windsurfrules`)
- **Perplexity & Other LLM Agents**

---

## Workflow & Step-by-Step Procedure

### Step 1: Discover Personal Skills
Scan standard skill directories, filtering out stock pre-installed vendor bundles (e.g. stock GCP/Datacloud tools):
1. **Workspace Skills:** `.agents/skills/` and `.agent/skills/` in the active repository.
2. **Global Custom Skills:** `~/.gemini/config/skills/` (excluding entries listed in `.datacloud_skills_manifest`).
3. **OpenCode Skills:** `~/.config/opencode/skills/`.
4. **Explicit User Skills:** Any custom directory paths provided by the user.

---

### Step 2: Execute Automated Packager
Run the built-in packaging utility from the workspace:

```bash
# Automated packaging (discovers personal skills and builds tarball in ./dist/):
python3 .agents/skills/package-portable-skills/scripts/package_skills.py

# Optional: Specify custom output directory or additional paths:
python3 .agents/skills/package-portable-skills/scripts/package_skills.py -o ./dist/my-skills
```

The script automatically:
1. Copies all discovered personal skill folders (`SKILL.md`, `scripts/`, `references/`).
2. Extracts metadata (`name`, `description`) into a structured `manifest.json`.
3. Synthesizes `CLAUDE.md` and `AGENTS.md` integration snippets.
4. Generates a standalone, executable `install.sh` multi-CLI installer.
5. Archives the bundle into a compressed tarball: `dist/portable-skills-<YYYY-MM-DD-HHMM>.tar.gz`.

---

### Step 3: Target CLI Installation Matrix

The generated bundle includes a universal installer supporting both **Global (`--global`)** and **Workspace (`--workspace`)** installation modes:

```bash
# Extract the archive on your target machine / environment:
tar -xzf portable-skills-*.tar.gz
cd portable-skills-*

# 1. Install across ALL detected AI CLIs:
./install.sh --global all

# 2. Or install for a specific CLI:
./install.sh claude          # Claude Code (~/.claude/skills and updates CLAUDE.md)
./install.sh antigravity     # Antigravity (~/.gemini/config/skills)
./install.sh opencode        # OpenCode (~/.config/opencode/skills)
./install.sh codex           # OpenAI Codex (~/.codex/skills and updates AGENTS.md)
./install.sh cursor          # Cursor IDE (.cursor/rules/*.mdc)
```

#### CLI Target Mapping Reference:

| Target CLI | Destination Path (Global) | Destination Path (Workspace) | Ingestion Mechanism |
| :--- | :--- | :--- | :--- |
| **Claude Code** | `~/.claude/skills/<name>/` | `.claude/skills/<name>/` | Markdown reference in `CLAUDE.md` |
| **Antigravity / AGY** | `~/.gemini/config/skills/<name>/` | `.agents/skills/<name>/` | Native `SKILL.md` progressive disclosure |
| **OpenCode** | `~/.config/opencode/skills/<name>/`| `.opencode/skills/<name>/` | Native `SKILL.md` directory |
| **Codex / Universal**| `~/.codex/skills/<name>/` | `.codex/skills/<name>/` | Standardized `AGENTS.md` spec |
| **Cursor IDE** | `~/.cursor/rules/<name>.mdc` | `.cursor/rules/<name>.mdc` | Project rule file |
| **Windsurf IDE** | `~/.windsurfrules` | `.windsurfrules` | Appended markdown rule block |

---

### Step 4: Verification & Delivery
1. Verify the generated bundle in `dist/` contains:
   - `skills/` directory with all personal skill folders.
   - `manifest.json` with skill descriptions and versions.
   - Executable `install.sh`.
   - `CLAUDE.md` and `AGENTS.md`.
   - Compressed archive (`.tar.gz`).
2. Provide the user with a clickable link to the generated archive.
3. Provide the exact commands to transfer and run `install.sh` on the target machine.
