# Criterion Architecture

## 1. Carrier Strategy: Thin Core + Multi-Shell

Criterion intentionally avoids relying on a single AI customization carrier:

| Layer | Carrier | Responsibility | Context / Token Cost |
| :--- | :--- | :--- | :--- |
| **Core Brain** | Local TypeScript CLI (`@criterion/core` + `@criterion/rules`) | Config layering, Git/Stage/Risk sensing, Policy Matrix, 0-token fast checkers, Waivers, Session dedup, Trace | **0 tokens** |
| **Auto-Trigger** | Antigravity Hooks, Claude Code Hooks, Git Hooks (`@criterion/adapters`) | Deterministic interception on `SessionStart`, `PreToolUse`, `PostToolUse`, `Stop`, `pre-commit`, `commit-msg`, `pre-push` | **0 tokens** when quiet; ~50 tokens on nudge |
| **Semantic Depth** | On-demand Micro-Skills (`skills/criterion-*`) | Deep reasoning tasks (security audit, PR craft, scope review, release gate) | Loaded **only** when Core wakes a specific skill |
| **Control Plane** | Minimal Stdio MCP (`@criterion/mcp`) | 3 meta-tools (`criterion_status`, `criterion_evaluate`, `criterion_control`) for in-chat inspection/tier switching/waivers | Minimal (~400 tokens schema total) |

## 2. Three-Dimensional Policy Engine

Every event is evaluated through three orthogonal signals:

1. **Stage (`prototype | implement | deliver | release`)**:
   - Auto-detected from branch naming (`wip/*`, `release/*`), commit history depth, protected branch status, and trigger event (`PreToolUse git commit/push`, `Stop`, `git_pre_push`), or explicitly locked by the user.
2. **Risk / Blast Radius (`low | medium | high | critical`)**:
   - Computed deterministically at 0 tokens from sensitive path hits (`auth`, `sql`, `migrations`, `payment`, `.github/workflows`, `.env`, etc.), dependency manifests, API/contract paths, diff size, and destructive shell patterns.
3. **Effective Tier (`off | chill | standard | strict | paranoid`)**:
   - Under `tier: auto`, stage maps to baseline tier (`prototype -> chill`, `implement -> standard`, `deliver -> strict`, `release -> paranoid`) and escalates automatically if `risk` is `high` or `critical`.

## 3. Cost-Aware Escalation Funnel

1. **L0 Skip**: Rule disabled, tier below `minTier`, stage excluded, risk below `minRisk`, waived, or deduplicated in session → records `estimatedTokensSaved`.
2. **L1 Deterministic Check**: Local Git / regex / diff scan (<50ms, 0 tokens).
3. **L2 Micro-Nudge**: Concise 1–2 line system context injected into the agent turn.
4. **L3 Targeted Skill Wake**: Explicitly names one micro-skill plus the exact pruned file scope so the model does not scan unrelated code.
5. **L4 Hard Gate (`ask` / `block`)**: Deterministically denies/asks before tool execution or blocks git commit/push / task stop (with anti-loop protection via `continuationActive` / `stop_hook_active`).

## 4. Personal-First Configuration Layering

Lowest to highest precedence (never requires committing files into user repos):

1. Built-in defaults (`DEFAULT_CONFIG`)
2. Global config: `~/.criterion/config.yaml`
3. Per-repo personal override (outside repo): `~/.criterion/projects/<repo-hash>.yaml`
4. Optional repo-local ignored file: `.criterion.local.yaml` / `.criterion.local.json`
5. Environment overrides: `CRITERION_TIER`, `CRITERION_STAGE`
