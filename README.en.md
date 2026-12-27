<div align="center">

# Project Criterion

**A Lightweight yet Sophisticated Engineering-Standards Engine for AI-Assisted Development**

<sub>Deterministic Auto-Triggering · Stage- &amp; Risk-Gated Token Economy · Tunable Intensity Tiers · Path Policies · Multi-Host Adapters</sub>

<p>
  <a href="./README.md">简体中文</a>
  &nbsp;·&nbsp;
  <strong>English</strong>
  &nbsp;·&nbsp;
  <a href="./README.ja.md">日本語</a>
  &nbsp;·&nbsp;
  <a href="./README.fr.md">Français</a>
</p>

<p>
  <a href="#key-capabilities">Capabilities</a>
  &nbsp;·&nbsp;
  <a href="#installation-specification">Installation</a>
  &nbsp;·&nbsp;
  <a href="#everyday-controls--customization">Controls</a>
  &nbsp;·&nbsp;
  <a href="#built-in-domains--rules-21-rules">Rules</a>
  &nbsp;·&nbsp;
  <a href="#prompt-specification-for-extending-to-other-agents">Extend</a>
</p>

<p>
  <img src="https://img.shields.io/badge/Node.js-%3E%3D20-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js >= 20">
  <img src="https://img.shields.io/badge/TypeScript-5.x-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript 5.x">
  <img src="https://img.shields.io/badge/Execution-0--Token%20Fast--Path-10b981?style=flat-square" alt="0-Token Fast-Path">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-2EA44F?style=flat-square" alt="MIT License"></a>
</p>

</div>

---

## Why Criterion?

Traditional engineering guardrails break down in daily AI-agent workflows (Claude Code, Antigravity, Cursor, etc.):
- **Stuffing everything into `AGENTS.md` / System Prompts** wastes tokens on every turn and still gets forgotten in long sessions.
- **Pure Skills or Pure MCP servers** rely on the model remembering to invoke them — they cannot deterministically intercept `git push`, `git commit`, destructive commands, or premature task completion.
- **One-size-fits-all enforcement** runs heavy audits during quick prototyping, hurting developer flow and burning tokens unnecessarily.

**Criterion uses a "Thin Core + Multi-Shell" Hybrid Architecture:**
- **Core Engine (Local CLI)**: Config resolution, stack detection, Git remote sync checks, blast-radius scoring, and multi-language secret/sink scanning all run locally in **<50ms at 0 LLM tokens**.
- **Auto-Trigger Layer (Hooks)**: Antigravity Hooks, Claude Code Hooks, and Universal Git Hooks intercept lifecycle events deterministically.
- **Progressive Semantic Layer (Micro-Skills)**: Zero idle context overhead; Criterion wakes a single scoped micro-skill **only** when both the detected development stage and change risk justify spending tokens.
- **Minimal Control Plane (Stdio MCP)**: Zero external SDK dependencies, exposing only 3 meta-tools (`criterion_status`, `criterion_evaluate`, `criterion_control`) for in-chat inspection, tier switching, and waivers.

```mermaid
flowchart LR
    A["Host Shells<br/>Hooks · Git · MCP"] --> B["0-Token Local Core<br/>Stack · Stage · Risk"]
    B --> C["L0 / L1 Fast Path<br/>Skip or 0-Token Scan"]
    B --> D["L2 / L3 Progressive<br/>Nudge or Micro-Skill"]
    B --> E["L4 Hard Gate<br/>Secrets · Force-Push"]
```

---

## Key Capabilities

- **6 Intensity Tiers + Adaptive Auto-Shifting**: `off` / `chill` / `standard` / `strict` / `paranoid` / `auto` (default `auto` adapts dynamically across `prototype -> implement -> deliver -> release` and escalates on high/critical change risk).
- **6 Built-in Domains · 21 Rules**: Remote sync, protected branches, forbidden artifacts, **re-entrancy/execution loop detection & hung bad-process cancellation**, destructive command gates, scope drift, large diff chunking, dependency & lockfile checks, multi-language code hygiene, verification closure before stop, multi-language secret/sink scanning, risk-gated semantic security audit, Git login checks & proactive direct-upload offers, customizable commit/PR specs, branch naming, and contract-doc sync.
- **Path-Scoped Policies (`pathPolicies` + `ignorePaths`)**: Escalate critical directories (e.g., `src/payments/**`) to `paranoid` while relaxing experimental folders (e.g., `experiments/**`) to `chill`.
- **Automatic Stack & Verification Detection**: Detects JS/TS, Python, Go, Rust, and Java stacks plus package managers, recommending exact verification commands (e.g., `npm run typecheck && npm test`, `pytest`, `cargo test`).
- **Personal-First & Zero Repo Pollution**: All config, per-repo overrides, session caches, waivers, and traces live in `~/.criterion/`, keeping your Git workspaces completely clean.
- **Dual Custom Rule Extensions**: Zero-code declarative YAML rules (`~/.criterion/custom-rules.yaml`) and error-isolated ESM plugin rules (`~/.criterion/plugins/*.mjs`).

---

## Installation Specification

> For full operational details, offline tuning, and troubleshooting, see [docs/INSTALL.md](./docs/INSTALL.md).

### 1. Prerequisites & Directory Rules
- **Runtime**: Node.js `>= 20.0.0`, Git `>= 2.30`.
- **Fixed Install Location**: Clone Criterion into a stable directory (e.g., `~/tools/Project_criterion`). Installed host hooks reference its compiled entry path; if you relocate the repo, re-run `install` to refresh paths automatically.
- **State Isolation**: All personal state lives under `~/.criterion/` (override via `CRITERION_HOME`). Per-project overrides are stored at `~/.criterion/projects/<hash>.yaml`.

### 2. Build & Install

```bash
# 1. Clone, install dependencies, build, and verify tests
git clone https://github.com/StarsofDeduce/Project_Criterion.git Project_Criterion
cd Project_Criterion
npm install
npm run build
npm test

# 2. Install into your hosts (idempotent; preserves all existing user hooks & settings)
node packages/cli/dist/bin.js install antigravity          # Native Antigravity plugin
node packages/cli/dist/bin.js install claude-code          # Lossless merge into ~/.claude/settings.json + skills
node packages/cli/dist/bin.js install git --global-git     # Global Git hooks (omit flag for repo-local hooks)

# Or install everywhere at once (add --no-mcp to skip MCP config)
node packages/cli/dist/bin.js install all --global-git
```

Optional Claude Code MCP registration & global CLI link:
```bash
claude mcp add criterion -- node "<abs-path-to-Project_criterion>/packages/cli/dist/bin.js" mcp
npm link -w @criterion/cli
```

### 3. Post-Install Verification Checklist

```bash
# 1. Inspect detected stack, suggested verify commands, stage, tier, and domains
node packages/cli/dist/bin.js status

# 2. List all 21 built-in rules (+ any custom rules)
node packages/cli/dist/bin.js rules

# 3. Smoke-test Antigravity PreToolUse blocking a vague commit message (expect decision: "deny")
echo '{"conversationId":"verify","cwd":".","hookEventName":"PreToolUse","toolCall":{"name":"run_command","args":{"CommandLine":"git commit -m \"wip\""}}}' | node packages/cli/dist/bin.js hook antigravity pre-tool-use

# 4. Smoke-test Minimal MCP handshake (expect serverInfo: criterion-mcp)
echo '{"jsonrpc":"2.0","id":1,"method":"initialize"}' | node packages/cli/dist/bin.js mcp
```

### 4. Lossless Uninstall & Escape Hatch

```bash
# Cleanly removes Criterion entries and restores any backed-up Git hooks
node packages/cli/dist/bin.js uninstall all --global-git

# One-shot emergency bypass with zero side effects
CRITERION_TIER=off git commit -m "hotfix: emergency bypass"
```

---

## Everyday Controls & Customization

```bash
# Switch intensity tier or lock stage (--project applies only to current repo without writing into it)
criterion tier auto
criterion tier chill --project
criterion stage deliver --project

# Customize Commit & PR styles (conventional | gitmoji | freeform-clear, any | en | zh)
criterion style --convention conventional --lang en --pr-lang en --require-scope on

# Toggle domains or individual rules (on | off | nudge | ask | block | inherit)
criterion toggle docs-sync off
criterion toggle delivery/commit-message-spec nudge
criterion toggle security/targeted-audit-skill off --project

# Temporary waivers (once | branch | project | global, optional --ttl minutes)
criterion waive verification/verify-before-stop --reason "docs only" --scope once
criterion waive --list

# Scaffold custom rules, inspect traces, and reap hung/bad processes
criterion init-rule no-prod-curl --declarative
criterion init-rule my-custom-guard --plugin
criterion trace --limit 20
criterion ps
criterion kill-bad
```

### Path Policy Example (`~/.criterion/config.yaml`)

```yaml
tier: auto
pathPolicies:
  - name: core-payments-strict
    match: ["src/payments/**", "db/migrations/**"]
    tier: paranoid
    enableRules: ["security/targeted-audit-skill"]
  - name: playground-relaxed
    match: ["experiments/**", "scripts/playground/**"]
    tier: chill
    disableRules: ["verification/test-coverage-nudge", "docs-sync/contract-docs-sync"]
```

---

## Built-in Domains & Rules (21 Rules)

| Domain | Rules | Behavior & Token Strategy |
| :--- | :--- | :--- |
| `git-sync` | `remote-sync`, `protected-branch`, `forbidden-artifacts` | TTL-cached short-timeout fetch; nudges on session start, blocks `git push` when behind/diverged; blocks `.env`/private keys |
| `scope-guard` | `loop-detector`, `destructive-command`, `scope-drift`, `large-diff-chunking`, `dependency-change`, `orphan-lockfile-edit` | 0-token hook re-entrancy breaker, blind retry/oscillation loop detection, and hung bad-process reaping; destructive op & blast-radius guards |
| `verification` | `verify-before-stop`, `code-hygiene`, `test-coverage-nudge` | 0-token `PostToolUse` tracking + stack-exact verify suggestions on `Stop`; multi-language residue scan (JS/TS/Python/Go/Rust) |
| `security` | `secrets-scan`, `dangerous-patterns`, `targeted-audit-skill` | L1 0-token secret & multi-lang sink scan; L3 wakes `criterion-security-audit` only at `deliver/release` + high/critical risk |
| `delivery` | `git-auth-and-upload`, `commit-message-spec`, `branch-naming`, `push-readiness-gate`, `pr-craft-guide` | Verifies Git login before commit/push; nudges agent to offer direct upload when host credentials exist; configurable commit/PR specs |
| `docs-sync` | `contract-docs-sync` | Lightweight nudge at `strict+` when public API/CLI/schema contracts change without doc updates |

---

## Prompt Specification for Extending to Other Agents

> Full templates (including custom-rule authoring prompts) are in [docs/AGENT_ADAPTATION_PROMPT.md](./docs/AGENT_ADAPTATION_PROMPT.md).

### Scenario 1: Ask an AI Coding Agent to Build a Native Adapter (Cursor / Codex / Windsurf / OpenCode / Cline)

Replace `<TARGET_AGENT>` and run this prompt inside the `Project_criterion` repository:

```markdown
You are adding a new host adapter for `<TARGET_AGENT>` to `Project_criterion`.
1. Read `docs/ARCHITECTURE.md`, `packages/adapters/src/types.ts`, `antigravity.ts`, and `claude-code.ts`.
2. Verify `<TARGET_AGENT>`'s real Hook, Skill, MCP, and Rules contracts from official/local docs (never guess field names; document graceful fallbacks for missing capabilities).
3. Implement `packages/adapters/src/<target-agent>.ts` exporting a `HostAdapter` (`normalizeEvent` + `formatOutput`) and idempotent, lossless `install`/`uninstall` helpers:
   - Return minimal silent output on clean allow (0 wasted tokens);
   - Map the host's anti-loop stop flag to `event.continuationActive`;
   - Preserve existing user configs/hooks on install and restore cleanly on uninstall;
   - Ensure cross-platform Windows/macOS/Linux path handling via `quotePosixPath`.
4. Register the host in `packages/core/src/types.ts`, `packages/adapters/src/index.ts`, and `packages/cli`, and update README/INSTALL docs.
5. Add unit tests in `packages/adapters/src/adapters.test.ts` (protocol formatting, idempotent install preserving user hooks, clean uninstall) and verify `npm run build && npm run typecheck && npm test` passes 100%.
```

### Scenario 2: Lightweight Integration for Agents Without Lifecycle Hooks (Rules + MCP Fallback)

Attach `node "<abs-path>/packages/cli/dist/bin.js" mcp` as a Stdio MCP server and add this compact anchor (< 200 tokens) to your agent's global rules (`.cursorrules`, `AGENTS.md`, or system prompt):

```markdown
# Criterion Engineering Guardrail
You are connected to the local Criterion policy engine via MCP (`criterion_*` tools):
1. Once per Git repo with remotes, call `criterion_evaluate(event="session_start")` to verify remote sync before editing.
2. Before destructive shell commands, `git commit`, `git push`, or `gh pr create`, call `criterion_evaluate(event="pre_tool_use", command="...")` and obey `block`/`ask` decisions.
3. Before concluding substantive code edits, call `criterion_evaluate(event="stop")`. Load a `criterion-*` micro-skill **only** when `awakenedSkills` explicitly requests it, auditing strictly within its `Scope`.
4. When the user asks to switch tier, lock stage, toggle rules, or add waivers, call `criterion_control`.
```

---

## Repository Structure & Documentation

```text
Project_criterion/
├── packages/
│   ├── core/       # @criterion/core     Policy engine, stack detector, glob/path policies, custom rule loader, waivers, trace
│   ├── rules/      # @criterion/rules    6 built-in domains (21 multi-language rules)
│   ├── adapters/   # @criterion/adapters Antigravity / Claude Code / Git Hooks protocol bridges & installers
│   ├── mcp/        # @criterion/mcp      Zero-dependency minimal Stdio MCP server (3 meta-tools)
│   └── cli/        # @criterion/cli      Unified CLI (`criterion`)
├── skills/         # On-demand progressive micro-skills (security-audit / pr-craft / scope-review / release-gate)
└── docs/
    ├── ARCHITECTURE.md            # Deep architecture & 3D policy matrix
    ├── INSTALL.md                 # Full installation, verification, upgrade & uninstall spec
    └── AGENT_ADAPTATION_PROMPT.md # Standardized prompts for extending to other agents & custom rules
```

- Architecture: [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)
- Installation Spec: [docs/INSTALL.md](./docs/INSTALL.md)
- Agent Adaptation Prompt Spec: [docs/AGENT_ADAPTATION_PROMPT.md](./docs/AGENT_ADAPTATION_PROMPT.md)
- Contributing: [CONTRIBUTING.md](./CONTRIBUTING.md) · Changelog: [CHANGELOG.md](./CHANGELOG.md) · Security: [SECURITY.md](./SECURITY.md) · License: [MIT](./LICENSE)
