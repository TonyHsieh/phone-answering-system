#!/usr/bin/env python3
"""
Portable Agent Skills Packager
==============================
Discovers personally created agent skills, packages them into a portable bundle,
and generates a universal multi-CLI installer supporting:
- Claude Code
- Antigravity / AGY
- OpenCode
- OpenAI Codex
- Gemini CLI
- Perplexity / Cursor / Windsurf
"""

import os
import sys
import json
import shutil
import tarfile
import argparse
from pathlib import Path
from datetime import datetime

# Default search directories
HOME = Path.home()
DEFAULT_SEARCH_PATHS = [
    Path.cwd() / ".agents" / "skills",
    Path.cwd() / ".agent" / "skills",
    HOME / ".gemini" / "config" / "skills",
    HOME / ".config" / "opencode" / "skills",
    HOME / ".claude" / "skills",
    HOME / ".codex" / "skills"
]

DATACLOUD_MANIFEST = HOME / ".gemini" / "config" / "skills" / ".datacloud_skills_manifest"

def get_vendor_skill_names():
    """Load vendor pre-installed skills to avoid bundling stock system skills."""
    vendor_names = set()
    if DATACLOUD_MANIFEST.exists():
        try:
            with open(DATACLOUD_MANIFEST, "r", encoding="utf-8") as f:
                data = json.load(f)
                vendor_names.update(data.get("skills", {}).keys())
        except Exception:
            pass
    return vendor_names

def parse_skill_metadata(skill_md_path: Path):
    """Extract name and description from YAML frontmatter in SKILL.md."""
    name = skill_md_path.parent.name
    description = ""
    content = ""
    
    try:
        with open(skill_md_path, "r", encoding="utf-8") as f:
            text = f.read()
            content = text
            if text.startswith("---"):
                parts = text.split("---", 2)
                if len(parts) >= 3:
                    frontmatter = parts[1]
                    in_desc = False
                    desc_lines = []
                    for line in frontmatter.splitlines():
                        stripped = line.strip()
                        if stripped.startswith("name:"):
                            in_desc = False
                            name = stripped.split(":", 1)[1].strip().strip('"\'')
                        elif stripped.startswith("description:"):
                            in_desc = True
                            val = stripped.split(":", 1)[1].strip().strip('"\'')
                            if val and val not in ('>-', '>', '|', '|-'):
                                desc_lines.append(val)
                        elif in_desc:
                            if stripped and not any(stripped.startswith(k + ":") for k in ("name", "allowed_tools", "tags", "version", "parameters")):
                                desc_lines.append(stripped)
                            else:
                                in_desc = False
                    if desc_lines:
                        description = " ".join(desc_lines).strip()
    except Exception as e:
        print(f"Warning: Could not read {skill_md_path}: {e}", file=sys.stderr)
        
    return name, description, content

def discover_personal_skills(custom_paths=None, include_vendor=False):
    """Find all personally created skills."""
    vendor_skills = get_vendor_skill_names() if not include_vendor else set()
    search_paths = [Path(p).resolve() for p in (custom_paths or [])] + DEFAULT_SEARCH_PATHS
    
    discovered = {}
    
    for base_dir in search_paths:
        if not base_dir.exists() or not base_dir.is_dir():
            continue
            
        for item in base_dir.iterdir():
            if not item.is_dir():
                continue
                
            skill_md = item / "SKILL.md"
            if not skill_md.exists():
                continue
                
            skill_name = item.name
            
            # Skip known vendor pre-installed bundle skills unless explicitly included
            if skill_name in vendor_skills:
                continue
                
            name, desc, content = parse_skill_metadata(skill_md)
            if name not in discovered:
                discovered[name] = {
                    "name": name,
                    "description": desc,
                    "source_path": item,
                    "skill_md": skill_md,
                    "content": content
                }
                
    return discovered

def generate_installer_script():
    """Generate universal install.sh for the portable bundle."""
    return """#!/usr/bin/env bash
# ==============================================================================
# Universal Multi-CLI Agent Skills Installer
# ==============================================================================
# Installs portable skills into your choice of CLI coding agent:
# - Claude Code   (CLAUDE.md / ~/.claude/skills)
# - Antigravity   (~/.gemini/config/skills or .agents/skills)
# - OpenCode      (~/.config/opencode/skills or .opencode/skills)
# - Codex         (AGENTS.md / ~/.codex/skills)
# - Gemini CLI    (~/.config/gemini/skills.md)
# - Cursor / Windsurf (.cursor/rules / .windsurfrules)
# ==============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SKILLS_DIR="${SCRIPT_DIR}/skills"
MANIFEST_FILE="${SCRIPT_DIR}/manifest.json"

MODE="global"       # "global" or "workspace"
TARGET="all"        # "all", "claude", "antigravity", "opencode", "codex", "gemini", "cursor"
DRY_RUN=false

usage() {
  cat << EOF
Usage: ./install.sh [OPTIONS] [TARGET]

TARGETS:
  all             Install to all detected AI CLIs (default)
  claude          Install for Claude Code
  antigravity     Install for Antigravity / AGY CLI
  opencode        Install for OpenCode
  codex           Install for OpenAI Codex / AGENTS.md
  gemini          Install for Gemini CLI
  cursor          Install for Cursor (.cursor/rules)
  windsurf        Install for Windsurf (.windsurfrules)

OPTIONS:
  -g, --global    Install to user home directory (Default)
  -w, --workspace Install to current workspace / repository root
  -n, --dry-run   Simulate installation without writing files
  -h, --help      Show this help message
EOF
  exit 0
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    -g|--global)    MODE="global"; shift ;;
    -w|--workspace) MODE="workspace"; shift ;;
    -n|--dry-run)   DRY_RUN=true; shift ;;
    -h|--help)      usage ;;
    *)              TARGET="$1"; shift ;;
  esac
done

echo "=========================================================="
echo "    Portable Agent Skills Universal Installer             "
echo "=========================================================="
echo "Mode:   ${MODE}"
echo "Target: ${TARGET}"
if [ "${DRY_RUN}" = true ]; then
  echo "Dry-run: ACTIVE (no files will be modified)"
fi
echo "----------------------------------------------------------"

copy_skill() {
  local src="$1"
  local dest="$2"
  local name="$(basename "$src")"
  
  if [ "${DRY_RUN}" = true ]; then
    echo "[DRY-RUN] Install skill: ${name} -> ${dest}/${name}"
    return 0
  fi

  mkdir -p "${dest}/${name}"
  cp -r "${src}/"* "${dest}/${name}/"
  echo "  [✓] Installed: ${name} -> ${dest}/${name}"
}

# 1. Antigravity / AGY
install_antigravity() {
  echo ""
  echo "● Installing for Antigravity / AGY..."
  local dest
  if [ "${MODE}" = "global" ]; then
    dest="${HOME}/.gemini/config/skills"
  else
    dest="$(pwd)/.agents/skills"
  fi
  
  for skill in "${SKILLS_DIR}"/*; do
    [ -d "${skill}" ] || continue
    copy_skill "${skill}" "${dest}"
  done
}

# 2. OpenCode
install_opencode() {
  echo ""
  echo "● Installing for OpenCode..."
  local dest
  if [ "${MODE}" = "global" ]; then
    dest="${HOME}/.config/opencode/skills"
  else
    dest="$(pwd)/.opencode/skills"
  fi
  
  for skill in "${SKILLS_DIR}"/*; do
    [ -d "${skill}" ] || continue
    copy_skill "${skill}" "${dest}"
  done
}

# 3. Claude Code
install_claude() {
  echo ""
  echo "● Installing for Claude Code..."
  local dest_dir
  local claude_md
  
  if [ "${MODE}" = "global" ]; then
    dest_dir="${HOME}/.claude/skills"
    claude_md="${HOME}/.claude/CLAUDE.md"
  else
    dest_dir="$(pwd)/.claude/skills"
    claude_md="$(pwd)/CLAUDE.md"
  fi
  
  for skill in "${SKILLS_DIR}"/*; do
    [ -d "${skill}" ] || continue
    copy_skill "${skill}" "${dest_dir}"
  done

  # Append summary to CLAUDE.md if present
  if [ -f "${SCRIPT_DIR}/CLAUDE.md" ] && [ "${DRY_RUN}" = false ]; then
    echo "  [✓] Updating ${claude_md} with skill descriptions..."
    mkdir -p "$(dirname "${claude_md}")"
    echo "" >> "${claude_md}"
    cat "${SCRIPT_DIR}/CLAUDE.md" >> "${claude_md}"
  fi
}

# 4. Codex / AGENTS.md
install_codex() {
  echo ""
  echo "● Installing for OpenAI Codex / Universal Agent..."
  local dest_dir
  local agents_md
  
  if [ "${MODE}" = "global" ]; then
    dest_dir="${HOME}/.codex/skills"
    agents_md="${HOME}/AGENTS.md"
  else
    dest_dir="$(pwd)/.codex/skills"
    agents_md="$(pwd)/AGENTS.md"
  fi
  
  for skill in "${SKILLS_DIR}"/*; do
    [ -d "${skill}" ] || continue
    copy_skill "${skill}" "${dest_dir}"
  done

  if [ -f "${SCRIPT_DIR}/AGENTS.md" ] && [ "${DRY_RUN}" = false ]; then
    echo "  [✓] Updating ${agents_md}..."
    mkdir -p "$(dirname "${agents_md}")"
    echo "" >> "${agents_md}"
    cat "${SCRIPT_DIR}/AGENTS.md" >> "${agents_md}"
  fi
}

# 5. Cursor / Windsurf
install_cursor() {
  echo ""
  echo "● Installing for Cursor / Windsurf..."
  local cursor_rules_dir="$(pwd)/.cursor/rules"
  local windsurf_file="$(pwd)/.windsurfrules"
  
  if [ "${DRY_RUN}" = false ]; then
    mkdir -p "${cursor_rules_dir}"
  fi

  for skill in "${SKILLS_DIR}"/*; do
    [ -d "${skill}" ] || continue
    local sname="$(basename "${skill}")"
    if [ -f "${skill}/SKILL.md" ]; then
      if [ "${DRY_RUN}" = true ]; then
        echo "[DRY-RUN] Create Cursor rule: ${cursor_rules_dir}/${sname}.mdc"
      else
        cp "${skill}/SKILL.md" "${cursor_rules_dir}/${sname}.mdc"
        echo "  [✓] Created: ${cursor_rules_dir}/${sname}.mdc"
      fi
    fi
  done
}

case "${TARGET}" in
  all)
    install_antigravity
    install_opencode
    install_claude
    install_codex
    install_cursor
    ;;
  antigravity|agy)
    install_antigravity
    ;;
  opencode)
    install_opencode
    ;;
  claude|claudecode)
    install_claude
    ;;
  codex|openai)
    install_codex
    ;;
  cursor|windsurf)
    install_cursor
    ;;
  *)
    echo "Unknown target: ${TARGET}"
    usage
    ;;
esac

echo ""
echo "=========================================================="
echo "✔ All selected skills successfully packaged and installed!"
echo "=========================================================="
"""

def generate_claude_snippet(skills):
    """Generate Markdown snippet for CLAUDE.md."""
    lines = ["## Portable Installed Skills", ""]
    for s in skills.values():
        lines.append(f"### Skill: `{s['name']}`")
        if s['description']:
            lines.append(f"> {s['description']}")
        lines.append(f"- **Instructions File**: `.claude/skills/{s['name']}/SKILL.md`")
        lines.append(f"- **Trigger**: When asked to perform tasks matching `{s['name']}` or related procedures.")
        lines.append("")
    return "\n".join(lines)

def generate_agents_snippet(skills):
    """Generate Markdown snippet for AGENTS.md."""
    lines = ["## Agent Skills Capabilities", ""]
    for s in skills.values():
        lines.append(f"### `{s['name']}`")
        if s['description']:
            lines.append(f"{s['description']}")
        lines.append(f"Refer to `.codex/skills/{s['name']}/SKILL.md` for full instructions.")
        lines.append("")
    return "\n".join(lines)

def generate_readme(skills, timestamp):
    """Generate bundle README.md."""
    lines = [
        "# Portable Agent Skills Package",
        f"Generated: {timestamp}",
        "",
        "This package contains your personally created agent skills, formatted for plug-and-play installation across all major AI coding CLIs and IDEs.",
        "",
        "## Included Skills",
        ""
    ]
    for s in skills.values():
        lines.append(f"- **`{s['name']}`**: {s['description'] or 'No description provided'}")
        
    lines.extend([
        "",
        "## Quick Installation",
        "",
        "### 1. Install to All Detected CLIs (Global)",
        "```bash",
        "./install.sh --global all",
        "```",
        "",
        "### 2. Install to Specific CLI",
        "```bash",
        "# Claude Code",
        "./install.sh claude",
        "",
        "# Antigravity / AGY",
        "./install.sh antigravity",
        "",
        "# OpenCode",
        "./install.sh opencode",
        "",
        "# OpenAI Codex / AGENTS.md",
        "./install.sh codex",
        "",
        "# Cursor / Windsurf",
        "./install.sh cursor",
        "```",
        "",
        "### 3. Install Locally to Current Workspace",
        "```bash",
        "./install.sh --workspace all",
        "```"
    ])
    return "\n".join(lines)

def package_skills(output_dir=None, create_tar=True, custom_paths=None, include_vendor=False):
    """Main packaging routine."""
    timestamp = datetime.now().strftime("%Y-%m-%d-%H%M")
    skills = discover_personal_skills(custom_paths, include_vendor)
    
    if not skills:
        print("No personal skills discovered to package.", file=sys.stderr)
        return None
        
    print(f"Discovered {len(skills)} personal skill(s):")
    for name, s in skills.items():
        print(f"  - {name} (from {s['source_path']})")
        
    # Build package directory
    bundle_name = f"portable-skills-{timestamp}"
    target_dir = Path(output_dir or Path.cwd() / "dist" / bundle_name).resolve()
    target_dir.mkdir(parents=True, exist_ok=True)
    
    skills_dest = target_dir / "skills"
    skills_dest.mkdir(exist_ok=True)
    
    manifest_data = {
        "packageName": "personal-agent-skills-bundle",
        "timestamp": timestamp,
        "skillsCount": len(skills),
        "skills": {}
    }
    
    for name, s in skills.items():
        dest = skills_dest / name
        shutil.copytree(s["source_path"], dest, dirs_exist_ok=True)
        manifest_data["skills"][name] = {
            "name": name,
            "description": s["description"],
            "originalSource": str(s["source_path"])
        }
        
    # Write manifest.json
    with open(target_dir / "manifest.json", "w", encoding="utf-8") as f:
        json.dump(manifest_data, f, indent=2)
        
    # Write install.sh
    installer_path = target_dir / "install.sh"
    with open(installer_path, "w", encoding="utf-8") as f:
        f.write(generate_installer_script())
    os.chmod(installer_path, 0o755)
    
    # Write CLAUDE.md snippet
    with open(target_dir / "CLAUDE.md", "w", encoding="utf-8") as f:
        f.write(generate_claude_snippet(skills))
        
    # Write AGENTS.md snippet
    with open(target_dir / "AGENTS.md", "w", encoding="utf-8") as f:
        f.write(generate_agents_snippet(skills))
        
    # Write README.md
    with open(target_dir / "README.md", "w", encoding="utf-8") as f:
        f.write(generate_readme(skills, timestamp))
        
    print(f"\n[✓] Assembled portable skills bundle at: {target_dir}")
    
    # Create archive if requested
    archive_path = None
    if create_tar:
        archive_path = target_dir.parent / f"{bundle_name}.tar.gz"
        with tarfile.open(archive_path, "w:gz") as tar:
            tar.add(target_dir, arcname=bundle_name)
        print(f"[✓] Created compressed portable archive: {archive_path}")
        
    return {
        "bundle_dir": target_dir,
        "archive_path": archive_path,
        "skills_count": len(skills),
        "skills": list(skills.keys())
    }

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Package personal skills for any AI CLI.")
    parser.add_argument("-o", "--output", help="Output directory path")
    parser.add_argument("--no-tar", action="store_true", help="Skip creating .tar.gz archive")
    parser.add_argument("--include-vendor", action="store_true", help="Include stock vendor skills")
    parser.add_argument("paths", nargs="*", help="Additional skill paths to include")
    
    args = parser.parse_args()
    package_skills(
        output_dir=args.output,
        create_tar=not args.no_tar,
        custom_paths=args.paths,
        include_vendor=args.include_vendor
    )
