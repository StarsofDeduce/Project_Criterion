# Changelog

All notable changes to **Project Criterion** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.0] - 2026-12-02

### Added
- **Project Stack & Toolchain Detector** (`@criterion/core`): 0-token detection for TypeScript/JavaScript, Python, Go, Rust, Java, major frameworks, package managers, and exact verification commands.
- **Path-Scoped Policies & Glob Matcher**: Support for `pathPolicies` (dynamic tier/stage/rule overrides by path globs) and per-rule `ignorePaths`.
- **Customizable Commit & PR Styles**: Configurable `commitStyle` (`conventional` | `gitmoji` | `freeform-clear`, `any` | `zh` | `en`, `requireScope`, `requireIssueRef`) and `prTemplate` sections, plus `criterion style` CLI & MCP `set_commit_style`.
- **Loop Detection & Bad-Process Cancellation**:
  - Process-level hook re-entrancy guard (`CRITERION_HOOK_DEPTH` + `CRITERION_CALL_CHAIN`) and isolated internal Git subprocess execution with process-tree timeout cleanup.
  - Session-level `Stop` anti-loop guard and built-in `scope-guard/loop-detector` rule breaking repeated identical failures, no-progress retries, and A–B oscillation loops at 0 LLM tokens.
  - Managed process registry (`~/.criterion/processes.json`) with automatic hung/duplicate bad-process reaper, plus `criterion ps`, `criterion kill-bad`, and MCP `reap_bad_processes`.
- **Multi-Language Rules & New Scenarios** (21 built-in rules total):
  - Multi-language hygiene & security sink scanning across JS/TS, Python, Go, and Rust.
  - Added `delivery/git-auth-and-upload` (Git identity/login check before commit/push + proactive upload offer when host Git credentials are logged in), `scope-guard/large-diff-chunking`, `scope-guard/orphan-lockfile-edit`, `verification/test-coverage-nudge`, and `delivery/branch-naming`.
- **Dual Custom Rule Extensions**: Declarative YAML rules (`~/.criterion/custom-rules.yaml`) and error-isolated ESM plugin rules (`~/.criterion/plugins/*.mjs`), plus `criterion init-rule`.
- **GitHub & Extension Documentation**: Bilingual README (`README.md` + `README.en.md`), installation spec (`docs/INSTALL.md`), Agent extension prompt spec (`docs/AGENT_ADAPTATION_PROMPT.md`), CI workflow, and templates.

## [0.1.0] - 2026-12-02

### Added
- Initial monorepo architecture: `@criterion/core`, `@criterion/rules`, `@criterion/adapters`, `@criterion/mcp`, `@criterion/cli`.
- Three-dimensional policy engine (`Tier × Stage × Risk`), cost-aware escalation funnel (L0–L4), session deduplication, temporary waivers, and explainable decision tracing.
- Built-in adapters and installers for **Antigravity**, **Claude Code**, and **Universal Git Hooks**.
- Progressive micro-skills: `criterion-security-audit`, `criterion-pr-craft`, `criterion-scope-review`, `criterion-release-gate`.
- Zero-dependency minimal Stdio MCP server exposing 3 meta-tools (`criterion_status`, `criterion_evaluate`, `criterion_control`).
