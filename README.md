<div align="center">

# Project Criterion

**轻量而复杂的个人 AI Agent 工程规范引擎**

<sub>真自动触发 · 分阶段省 Token · 强度挡位与全开关 · 路径级策略 · 跨宿主适配</sub>

<p>
  <strong>简体中文</strong>
  &nbsp;·&nbsp;
  <a href="./README.en.md">English</a>
  &nbsp;·&nbsp;
  <a href="./README.ja.md">日本語</a>
  &nbsp;·&nbsp;
  <a href="./README.fr.md">Français</a>
</p>

<p>
  <a href="#核心特性">核心特性</a>
  &nbsp;·&nbsp;
  <a href="#安装规范">安装规范</a>
  &nbsp;·&nbsp;
  <a href="#日常控制与定制">日常控制</a>
  &nbsp;·&nbsp;
  <a href="#内置-6-大规范域21-条规则">内置规则</a>
  &nbsp;·&nbsp;
  <a href="#拓展到其它-agent-的-prompt-规范">宿主拓展</a>
</p>

<p>
  <img src="https://img.shields.io/badge/Node.js-%3E%3D20-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js >= 20">
  <img src="https://img.shields.io/badge/TypeScript-5.x-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript 5.x">
  <img src="https://img.shields.io/badge/Execution-0--Token%20Fast--Path-10b981?style=flat-square" alt="0-Token Fast-Path">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-2EA44F?style=flat-square" alt="MIT License"></a>
</p>

</div>

---

## 为什么做 Criterion？

在日常使用 AI Coding Agent（Claude Code、Antigravity、Cursor 等）开发时，传统工程规范往往面临两难：
- **把规范全写进 `AGENTS.md` / System Prompt**：规则一多就常驻上下文狂烧 Token，长对话中模型仍会遗忘；
- **只做成纯 Skill 或纯 MCP**：依赖模型“自觉调用”，无法在 `git push`、`git commit` 或结束任务前确定性守门；
- **一刀切强拦截**：原型探索期就跑重型安全审计，既拖慢节奏又浪费 Token。

**Criterion 采用「轻核 + 多壳」混合架构**：
- **核心引擎（Local CLI）**：配置解析、技术栈探测、Git 远端同步、影响面打分、多语言密钥与高危模式扫描全部在本地 **<50ms、0 Token** 完成；
- **自动触发层（Hooks）**：通过 Antigravity / Claude Code 生命周期 Hooks + 通用 Git Hooks 在关键节点确定性拦截或轻提醒；
- **渐进式深度层（Micro-Skills）**：平时 0 上下文占用，仅在**开发阶段 + 变更风险**达标时定向唤醒单个微技能，并只喂入裁剪后的高危文件范围；
- **极简控制面（Minimal MCP）**：零外部 SDK 依赖，仅暴露 3 个元工具，支持在对话中直接查状态、调挡位、设风格、临时豁免。

```mermaid
flowchart LR
    A["多宿主壳层<br/>Hooks · Git · MCP"] --> B["0-Token 本地核<br/>Stack · Stage · Risk"]
    B --> C["L0 / L1 毫秒快路径<br/>跳过或 0-Token 扫描"]
    B --> D["L2 / L3 渐进提示<br/>轻提醒或定向微技能"]
    B --> E["L4 硬门禁阻断<br/>密钥 · 强推 · 破坏操作"]
```

---

## 核心特性

- **6 档强度 + 自适应升降档**：`off` / `chill` / `standard` / `strict` / `paranoid` / `auto`（默认 `auto` 随 `prototype -> implement -> deliver -> release` 与风险分自动调档）。
- **6 大规范域 · 21 条内置规则**：覆盖远端同步、保护分支、敏感产物、**回环检测与坏进程自动取消**、破坏性命令、范围漂移、大 Diff 拆分、依赖与 Lockfile、多语言代码卫生、测试验证闭环、多语言安全审计、Git 登录凭据检查与主动询问上传、可定制 Commit/PR 规范、分支命名与契约文档同步。
- **路径级策略（`pathPolicies` + `ignorePaths`）**：对核心目录（如 `src/payments/**`）动态升至 `paranoid`，对实验目录（如 `experiments/**`）自动降档或跳过。
- **技术栈自动探测**：自动识别 JS/TS、Python、Go、Rust、Java 项目及包管理器，在拦截未验证交付时直接给出当前仓库的精确验证命令（如 `npm run typecheck && npm test` / `pytest` / `cargo test`）。
- **个人优先零污染**：全部配置、单仓库覆写、会话缓存、豁免与审计日志均隔离在 `~/.criterion/`，**绝不污染你的项目 Git 工作区**。
- **双轨自定义规则扩展**：支持零代码声明式 YAML（`~/.criterion/custom-rules.yaml`）与异常隔离的 ESM 脚本插件（`~/.criterion/plugins/*.mjs`）。

---

## 安装规范

> [!TIP]
> 完整细节、离线/慢网调优与故障排查见 [docs/INSTALL.md](./docs/INSTALL.md)。

### 1. 前置要求与目录规范
- **环境**：Node.js `>= 20.0.0`、Git `>= 2.30`。
- **固定路径**：请将本仓库克隆至固定目录（如 `~/tools/Project_criterion`），各宿主 Hooks 会引用编译后的绝对入口路径；如移动仓库位置，重跑一次 `install` 即可自动刷新。
- **数据隔离**：运行时配置与日志统一落在 `~/.criterion/`（可通过 `CRITERION_HOME` 自定义），单仓库覆写存放在 `~/.criterion/projects/<hash>.yaml`。

### 2. 构建与一键安装

```bash
# 1. 克隆、安装依赖、构建并跑通测试
git clone https://github.com/StarsofDeduce/Project_Criterion.git Project_Criterion
cd Project_Criterion
npm install
npm run build
npm test

# 2. 按需安装到对应宿主（支持幂等重跑，绝不覆盖用户既有 Hooks）
node packages/cli/dist/bin.js install antigravity          # 安装 Antigravity 原生插件
node packages/cli/dist/bin.js install claude-code          # 无损合并 ~/.claude/settings.json + skills
node packages/cli/dist/bin.js install git --global-git     # 安装全局 Git Hooks（或省略参数仅装当前仓库）

# 或一键全部安装（可附加 --no-mcp 跳过 MCP 配置）
node packages/cli/dist/bin.js install all --global-git
```

可选注册 Claude Code MCP 与全局命令：
```bash
claude mcp add criterion -- node "<Project_criterion绝对路径>/packages/cli/dist/bin.js" mcp
npm link -w @criterion/cli
```

### 3. 安装后 4 步验收

```bash
# ① 查看识别到的技术栈、推荐验证命令、阶段与挡位
node packages/cli/dist/bin.js status

# ② 确认 21 条内置规则与自定义规则均已加载
node packages/cli/dist/bin.js rules

# ③ 烟测 Hook 拦截空洞提交信息（应返回 decision: "deny"）
echo '{"conversationId":"verify","cwd":".","hookEventName":"PreToolUse","toolCall":{"name":"run_command","args":{"CommandLine":"git commit -m \"wip\""}}}' | node packages/cli/dist/bin.js hook antigravity pre-tool-use

# ④ 烟测极简 MCP 握手（应返回 serverInfo: criterion-mcp）
echo '{"jsonrpc":"2.0","id":1,"method":"initialize"}' | node packages/cli/dist/bin.js mcp
```

### 4. 无损卸载与临时逃生舱

```bash
# 卸载（自动清理 Criterion 条目并还原 Git Hook 备份，不删原有用户配置）
node packages/cli/dist/bin.js uninstall all --global-git

# 单次紧急绕过（零副作用）
CRITERION_TIER=off git commit -m "hotfix: emergency bypass"
```

---

## 日常控制与定制

```bash
# 切换挡位 / 锁定开发阶段（加 --project 仅对当前仓库生效）
criterion tier auto
criterion tier chill --project
criterion stage deliver --project

# 自定义 Commit / PR 风格（支持 conventional / gitmoji / freeform-clear 及中英文）
criterion style --convention conventional --lang zh --pr-lang zh --require-scope on

# 独立开关规则域或单条规则，或指定模式（on / off / nudge / ask / block / inherit）
criterion toggle docs-sync off
criterion toggle delivery/commit-message-spec nudge
criterion toggle security/targeted-audit-skill off --project

# 临时豁免（支持 once / branch / project / global 及 TTL 过期）
criterion waive verification/verify-before-stop --reason "docs only" --scope once
criterion waive --list

# 生成自定义规则模板、查看决策日志 & 清理卡死/重复坏进程
criterion init-rule no-prod-curl --declarative
criterion init-rule my-custom-guard --plugin
criterion trace --limit 20
criterion ps
criterion kill-bad
```

### 路径级策略配置示例（`~/.criterion/config.yaml`）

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

## 内置 6 大规范域（21 条规则）

| 域 | 内置规则 | 核心能力与省 Token 策略 |
| :--- | :--- | :--- |
| `git-sync` | `remote-sync`, `protected-branch`, `forbidden-artifacts` | TTL 缓存 + 短超时 fetch；会话启动轻提醒，落后远端时 `git push` 硬阻断；拦截 `.env`/私钥入库 |
| `scope-guard` | `loop-detector`, `destructive-command`, `scope-drift`, `large-diff-chunking`, `dependency-change`, `orphan-lockfile-edit` | 0-Token 钩子重入回环熔断 + Agent 连续失败/震荡死循环打断 + 卡死坏进程自动强杀；高危命令与大范围漂移守卫 |
| `verification` | `verify-before-stop`, `code-hygiene`, `test-coverage-nudge` | 基于 `PostToolUse` 0-Token 记录与技术栈识别实现精准验证闭环；覆盖 JS/TS/Python/Go/Rust 残留扫描 |
| `security` | `secrets-scan`, `dangerous-patterns`, `targeted-audit-skill` | L1 密钥与多语言高危 sink 本地秒检；L3 语义审计仅在 `deliver/release` + 高风险路径唤醒 `criterion-security-audit` |
| `delivery` | `git-auth-and-upload`, `commit-message-spec`, `branch-naming`, `push-readiness-gate`, `pr-craft-guide` | 提交/推送前检查 Git 登录凭据；宿主机已有凭据时主动询问是否直接代传；可配置 Commit/PR 规范与发布门禁 |
| `docs-sync` | `contract-docs-sync` | 仅在 `strict+` 且改动 API/CLI/Schema 等契约文件而未更新文档时轻提醒 |

---

## 拓展到其它 Agent 的 Prompt 规范

> 完整模板（含无 Hook 宿主的双语轻量接入模板、自定义规则开发 Prompt）见 [docs/AGENT_ADAPTATION_PROMPT.md](./docs/AGENT_ADAPTATION_PROMPT.md)。

### 场景一：让 AI Agent 为新宿主（Cursor / Codex / Windsurf / OpenCode / Cline）开发原生 Adapter

将 `<TARGET_AGENT>` 替换为目标平台名后，直接在本仓库内发送给任意 Coding Agent：

```markdown
你正在为 Project_criterion 新增宿主适配器：<TARGET_AGENT>。
1. 先阅读 docs/ARCHITECTURE.md、packages/adapters/src/types.ts、antigravity.ts 与 claude-code.ts。
2. 核实 <TARGET_AGENT> 的真实 Hook / Skill / MCP / Rules 契约（禁止猜测字段；缺失能力需给出优雅降级）。
3. 在 packages/adapters/src/<target-agent>.ts 实现 HostAdapter（normalizeEvent + formatOutput）与幂等无损的 install/uninstall：
   - 放行时输出最简静默结构（0 冗余 Token）；
   - Stop 事件必须映射防死循环标志 continuationActive；
   - 安装禁止覆盖用户既有配置，卸载可完整还原；路径兼容 Windows/macOS/Linux。
4. 在 packages/core/src/types.ts、packages/adapters/src/index.ts 与 packages/cli 注册该宿主，并同步更新文档。
5. 在 packages/adapters/src/adapters.test.ts 补齐协议转换、幂等安装与无损卸载单测，确保 `npm run build && npm run typecheck && npm test` 全绿。
```

### 场景二：接入暂不支持 Hooks 的 Agent（极简 Rules + MCP 兜底锚点）

将该 Agent 挂载 `node "<abs>/packages/cli/dist/bin.js" mcp`，并把以下精简提示（< 220 tokens）加入其全局规则文件：

```markdown
# Criterion 工程规范守卫
你已接入本地工程规范引擎 Criterion（MCP `criterion_*` 工具）。请遵守：
1. 进入有远端的 Git 仓库时，调用一次 `criterion_evaluate(event="session_start")` 确认远端同步。
2. 执行破坏性命令、`git commit`、`git push`、`gh pr create` 前，调用 `criterion_evaluate(event="pre_tool_use", command="...")`，遵守 `block`/`ask` 决策。
3. 完成代码改动收尾前，调用 `criterion_evaluate(event="stop")`；仅当 `awakenedSkills` 明确点名时加载对应 `criterion-*` 技能并只审指定 `Scope`。
4. 当用户要求切挡位、锁阶段、开关规则或临时豁免时，调用 `criterion_control` 生效。
```

---

## 项目结构与文档导航

```text
Project_criterion/
├── packages/
│   ├── core/       # @criterion/core     策略引擎、技术栈探测、Glob/路径策略、自定义规则加载、Waiver、Trace
│   ├── rules/      # @criterion/rules    6 大内置规范域 (21 条规则)
│   ├── adapters/   # @criterion/adapters Antigravity / Claude Code / Git Hooks 协议转换与安装器
│   ├── mcp/        # @criterion/mcp      零依赖极简 Stdio MCP (3 个元工具)
│   └── cli/        # @criterion/cli      统一 CLI (`criterion`)
├── skills/         # 渐进式微型 Skills (security-audit / pr-craft / scope-review / release-gate)
└── docs/
    ├── ARCHITECTURE.md            # 架构与三维策略模型详述
    ├── INSTALL.md                 # 完整安装、验收、迁移与卸载规范
    └── AGENT_ADAPTATION_PROMPT.md # 拓展到其它 Agent 与新增规则的 Prompt 规范
```

- 架构设计：[docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)
- 安装规范：[docs/INSTALL.md](./docs/INSTALL.md)
- 拓展到其它 Agent 的 Prompt 规范：[docs/AGENT_ADAPTATION_PROMPT.md](./docs/AGENT_ADAPTATION_PROMPT.md)
- 贡献指南：[CONTRIBUTING.md](./CONTRIBUTING.md) · 更新日志：[CHANGELOG.md](./CHANGELOG.md) · 安全说明：[SECURITY.md](./SECURITY.md) · 协议：[MIT License](./LICENSE)
