<div align="center">

# Project Criterion

**軽量かつ高機能な個人向け AI Agent 適応型開発規約エンジン**

<sub>決定論的自動トリガー · 段階・リスク連動の省トークン · 6 段階強度 · パス別ポリシー · マルチホスト対応</sub>

<p>
  <a href="./README.md">简体中文</a>
  &nbsp;·&nbsp;
  <a href="./README.en.md">English</a>
  &nbsp;·&nbsp;
  <strong>日本語</strong>
  &nbsp;·&nbsp;
  <a href="./README.fr.md">Français</a>
</p>

<p>
  <a href="#主な機能">主な機能</a>
  &nbsp;·&nbsp;
  <a href="#インストール手順">インストール</a>
  &nbsp;·&nbsp;
  <a href="#日常操作とカスタマイズ">日常操作</a>
  &nbsp;·&nbsp;
  <a href="#内蔵-6-ドメイン21-ルール">内蔵ルール</a>
  &nbsp;·&nbsp;
  <a href="#プロジェクト構成とドキュメント">ドキュメント</a>
</p>

<p>
  <img src="https://img.shields.io/badge/Node.js-%3E%3D20-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js >= 20">
  <img src="https://img.shields.io/badge/TypeScript-5.x-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript 5.x">
  <img src="https://img.shields.io/badge/Execution-0--Token%20Fast--Path-10b981?style=flat-square" alt="0-Token Fast-Path">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-2EA44F?style=flat-square" alt="MIT License"></a>
</p>

</div>

---

## なぜ Criterion なのか？

Claude Code / Antigravity / Cursor などの AI Coding Agent で開発規約を運用する際、従来の手法にはジレンマがあります：

- **`AGENTS.md` / System Prompt に全規約を詰め込む**：毎ターン大量のトークンを消費し、長会話では忘却される；
- **純粋な Skill / MCP のみ**：モデルの自律呼び出しに依存し、`git push` や破壊的操作を確実に止められない；
- **一律の厳格ブロック**：試作フェーズから重い監査が走り、開発リズムとトークンを浪費する。

**Criterion は「軽量ローカル核＋マルチシェル」ハイブリッド構成を採用します**：

- **ローカル CLI 核**：設定解決・技術スタック検出・Git リモート同期・影響範囲スコア・多言語シークレット／危険 Sink 検査を **<50ms・0 トークン** で完結；
- **自動トリガー層（Hooks）**：Antigravity / Claude Code Hooks および汎用 Git Hooks で決定論的に介入；
- **段階的深層監査（Micro-Skills）**：待機時 0 トークン、開発段階とリスクが閾値を超えた時のみ対象ファイルに絞って単一マイクロスキルを起動；
- **最小制御面（Stdio MCP）**：外部 SDK ゼロ、3 メタツールのみで会話中から状態確認・強度切替・一時免除が可能。

```mermaid
flowchart LR
    A["ホストシェル<br/>Hooks · Git · MCP"] --> B["0-Token ローカル核<br/>Stack · Stage · Risk"]
    B --> C["L0 / L1 高速経路<br/>スキップ・0-Token 検査"]
    B --> D["L2 / L3 段階通知<br/>短文警告・Micro-Skill"]
    B --> E["L4 ハードゲート<br/>秘密鍵・強制 Push 遮断"]
```

---

## 主な機能

- **6 段階強度＋自動シフト**：`off` / `chill` / `standard` / `strict` / `paranoid` / `auto`（既定 `auto` は `prototype → implement → deliver → release` と変更リスクに応じて自動調整）。
- **6 ドメイン・21 内蔵ルール**：リモート同期、保護ブランチ、機密成果物、ループ検出＆ハングプロセス自動停止、破壊的コマンド、スコープ逸脱、大 Diff 分割、依存＆ロックファイル、多言語コード衛生、終了前検証クローズ、秘密情報・危険パターン、Git 認証確認、Commit/PR 規約、契約ドキュメント同期。
- **パス単位ポリシー（`pathPolicies` / `ignorePaths`）**：`src/payments/**` は `paranoid`、`experiments/**` は `chill` など柔軟に制御。
- **技術スタック自動検出**：JS/TS・Python・Go・Rust・Java とパッケージマネージャを認識し、未検証終了時に正確な検証コマンドを提示。
- **個人優先・リポジトリ無汚染**：設定・リポジトリ別上書き・キャッシュ・監査ログを `~/.criterion/` に完全隔離。
- **二系統のカスタムルール**：YAML 宣言ルール（`~/.criterion/custom-rules.yaml`）および例外隔離 ESM プラグイン（`~/.criterion/plugins/*.mjs`）。

---

## インストール手順

> [!TIP]
> 詳細・オフライン調整・トラブルシュートは [docs/INSTALL.md](./docs/INSTALL.md) を参照してください。

### ビルドと一括導入（Node.js `>= 20.0.0`, Git `>= 2.30`）

```bash
git clone https://github.com/StarsofDeduce/Project_Criterion.git Project_Criterion
cd Project_Criterion
npm install && npm run build && npm test

# 既存 Hooks を上書きせずに冪等導入（antigravity / claude-code / git / all）
node packages/cli/dist/bin.js install all --global-git
```

任意のグローバル CLI / MCP 登録と無損アンインストール：

```bash
npm link -w @criterion/cli
claude mcp add criterion -- node "<Project_Criterion絶対パス>/packages/cli/dist/bin.js" mcp

# アンインストール / 単発緊急バイパス
node packages/cli/dist/bin.js uninstall all --global-git
CRITERION_TIER=off git commit -m "hotfix: emergency bypass"
```

---

## 日常操作とカスタマイズ

```bash
criterion status
criterion rules
criterion tier auto
criterion tier chill --project
criterion stage deliver --project
criterion style --convention conventional --lang en --pr-lang en --require-scope on
criterion toggle docs-sync off
criterion waive verification/verify-before-stop --reason "docs only" --scope once
criterion init-rule no-prod-curl --declarative
criterion trace --limit 20
criterion ps && criterion kill-bad
```

---

## 内蔵 6 ドメイン（21 ルール）

| ドメイン | 内蔵ルール | 役割と省トークン戦略 |
| :--- | :--- | :--- |
| `git-sync` | `remote-sync`, `protected-branch`, `forbidden-artifacts` | TTL キャッシュ付き fetch；起動時軽通知・遅れ時 `git push` 遮断；`.env`/秘密鍵防止 |
| `scope-guard` | `loop-detector`, `destructive-command`, `scope-drift`, `large-diff-chunking`, `dependency-change`, `orphan-lockfile-edit` | 0-Token ループ遮断・ハングプロセス回収；破壊的操作と大規模逸脱ガード |
| `verification` | `verify-before-stop`, `code-hygiene`, `test-coverage-nudge` | `PostToolUse` 0-Token 記録とスタック別検証コマンド提示；多言語デバッグ残留検査 |
| `security` | `secrets-scan`, `dangerous-patterns`, `targeted-audit-skill` | L1 ローカル即時スキャン；L3 は `deliver/release`＋高リスク時のみ `criterion-security-audit` 起動 |
| `delivery` | `git-auth-and-upload`, `commit-message-spec`, `branch-naming`, `push-readiness-gate`, `pr-craft-guide` | Git 認証確認、Commit/PR 規約チェック、リリース前関門 |
| `docs-sync` | `contract-docs-sync` | `strict+` で API/CLI/Schema 変更時にドキュメント未更新を軽通知 |

---

## プロジェクト構成とドキュメント

- アーキテクチャと 3 次元ポリシー設計：[docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)
- インストール・4 ステップ検証・アンインストール仕様：[docs/INSTALL.md](./docs/INSTALL.md)
- 他 Agent への拡張プロンプト仕様（Cursor / Codex / Windsurf / Cline 等）：[docs/AGENT_ADAPTATION_PROMPT.md](./docs/AGENT_ADAPTATION_PROMPT.md)
- コントリビュート：[CONTRIBUTING.md](./CONTRIBUTING.md) · 更新履歴：[CHANGELOG.md](./CHANGELOG.md) · セキュリティ：[SECURITY.md](./SECURITY.md) · ライセンス：[MIT License](./LICENSE)
