# 拓展到其它 Agent 的 Prompt 规范 (Agent Extension & Adaptation Prompt Spec)

本文档提供 **3 套标准化、可直接复制投喂给 AI Coding Agent 的 Prompt 规范**：
1. **Prompt A（新宿主 Adapter 开发规范）**：把 Criterion 完整适配到 Cursor、Codex、Windsurf、OpenCode、Cline 或任意新 Agent 平台；
2. **Prompt B（无 Hook 宿主的轻量接入规范）**：直接粘贴到不支持生命周期 Hooks 的 Agent 系统提示词 / `.cursorrules` / `AGENTS.md` 中，结合极简 MCP/CLI 使用；
3. **Prompt C（自定义规则扩展规范）**：指导 Agent 为你的个人场景安全新增声明式规则或内置规则。

---

## 一、核心架构约束（拓展任何 Agent 时必须遵守）

无论接入哪一个新 Agent 宿主，必须守住以下 5 条底线：

| 约束 | 说明 |
| :--- | :--- |
| **1. 轻核分离** | 策略判断、阶段识别、风险评分、密钥/残留快检留在 `@criterion/core` & `@criterion/rules`；宿主 Adapter **只做协议转换与安装**，不写业务规则。 |
| **2. 0-Token 静默优先** | 常规放行事件输出空/最小允许响应，严禁在无命中时注入冗余提示词污染上下文。 |
| **3. 防死循环守卫** | 映射到 `stop` 事件时，必须提取宿主对应的“已续跑/重入标志”写入 `event.continuationActive`，避免反复拦截 `Stop` 烧干 Token。 |
| **4. 渐进式微技能** | `skills/criterion-*` 仅在 Core 返回 `awakenedSkills` 时按名唤醒，禁止把所有 Skill 内容拼进常驻 Rules。 |
| **5. 幂等且无损安装** | `install<Host>` 多次执行结果一致，严禁覆盖用户原有配置/Hooks；`uninstall<Host>` 必须可逆。 |

---

## 二、Prompt A：将 Criterion 拓展到新 Agent 宿主的开发 Prompt 模板

> 使用方式：把下方代码块中的 `<TARGET_AGENT>`（如 `Cursor`、`Codex CLI`、`Windsurf`、`OpenCode`、`Cline`）替换后，直接在 `Project_criterion` 仓库内发给任意 Coding Agent。

```markdown
你正在为工程规范项目 `Project_criterion` 新增一个目标宿主适配器：`<TARGET_AGENT>`。

### 第一步：先核实目标宿主真实契约（禁止猜测）
1. 先阅读本仓库的 `docs/ARCHITECTURE.md`、`packages/adapters/src/types.ts`、`packages/adapters/src/antigravity.ts` 与 `packages/adapters/src/claude-code.ts`。
2. 调研或查阅 `<TARGET_AGENT>` 的官方/本地文档，确认以下 4 项真实能力（缺失项需显式说明降级策略）：
   - 生命周期 Hooks 支持哪些事件（SessionStart / PreToolUse / PostToolUse / Stop 等）、stdin/stdout JSON 协议与退出码语义；
   - 是否支持 Skills 渐进式加载及默认目录；
   - 是否支持 Stdio MCP Server 及配置文件位置；
   - 是否支持全局 Rules 文件及最小锚点注入位置。

### 第二步：按架构契约实现 Adapter
在 `packages/adapters/src/<target-agent>.ts` 实现并导出：
1. `<targetAgent>Adapter: HostAdapter`：
   - `normalizeEvent(eventArg, stdinRaw, extraArgs)`：将宿主原始事件映射为 `CriterionEvent`（务必准确提取 `cwd`、`sessionId`、`toolName`、`command`、`filePaths`、`toolError` 与 `continuationActive` 防循环标志）。
   - `formatOutput(event, outcome)`：按目标宿主协议输出最小合规 JSON/退出码；放行且无提醒时输出最简静默结构（0 冗余上下文）。
2. `install<TargetAgent>(options: InstallOptions): InstallResult` 与 `uninstall<TargetAgent>(targetDir?: string): boolean`：
   - 必须幂等（重复安装不产生重复条目）；
   - 必须无损合并用户已有配置文件，仅管理带 Criterion 标识的条目；
   - 卸载时彻底清理 Criterion 条目并保留用户原有配置；
   - 生成命令需兼容 Windows / macOS / Linux 路径（使用 `quotePosixPath`）。

### 第三步：接入 CLI 与文档
1. 在 `packages/core/src/types.ts` 的 `HostKind` 中添加 `<target-agent>`。
2. 在 `packages/adapters/src/index.ts` 导出新 Adapter。
3. 在 `packages/cli/src/commands/hook.ts` 与 `packages/cli/src/commands/install.ts` 注册该宿主，并更新 `--help`、`docs/INSTALL.md`、`README.md`、`README.en.md`。

### 第四步：测试与验收（必须全部通过）
1. 在 `packages/adapters/src/adapters.test.ts` 新增至少 3 组单元测试：
   - 事件归一化与阻断/放行/续跑输出格式；
   - 幂等重复安装且保留用户既有配置；
   - 干净卸载还原验证。
2. 运行 `npm run build && npm run typecheck && npm test`，确保 100% 通过后汇报变更清单与限制说明。
```

---

## 三、Prompt B：无 Hook 宿主的轻量接入 Prompt 模板（Rules + MCP/CLI 兜底）

> 适用场景：当目标 Agent 暂不支持生命周期 Hooks（仅支持自定义系统提示词、`.cursorrules`、`AGENTS.md` 或 MCP）时，直接将下方 **极简路由锚点（< 220 tokens）** 放入该 Agent 的全局规则文件中，并挂载 `criterion mcp` 即可获得自动策略判断与低 Token 审计体验。

### 中文版锚点模板

```markdown
# Criterion 工程规范守卫（轻量化接入）

你已接入本地工程规范引擎 Criterion（通过 MCP `criterion_*` 工具或本地 CLI `criterion`）。请严格遵守以下低 Token 协作原则：

1. **会话开始 / 首次改代码前**：仅当当前目录为 Git 仓库且有远端时，调用一次 `criterion_evaluate(event="session_start")`，确认是否落后远端。
2. **高危/交付节点门禁**：执行破坏性命令、`git commit`、`git push`、`gh pr create` 前，调用 `criterion_evaluate(event="pre_tool_use", command="...")`；若返回 `block` 或 `ask`，先按指示修正或向用户确认，不可绕过。
3. **收尾自检**：完成实质性代码改动准备结束回复前，调用 `criterion_evaluate(event="stop")`：
   - 仅当结果明确返回 `awakenedSkills` 时，才按需加载对应的 `criterion-*` 技能并严格限定在其 `Scope` 范围内审计，切勿全库乱扫浪费 Token。
4. **尊重用户控制**：当用户要求切换严格度、锁定阶段、关闭某规则或临时豁免时，直接调用 `criterion_control` 生效。
```

### English Anchor Template

```markdown
# Criterion Engineering Guardrail (Lightweight Integration)

You are connected to the local Criterion policy engine via MCP (`criterion_*` tools) or CLI (`criterion`). Follow these token-efficient rules:

1. **Session start**: Once per Git repo with remotes, call `criterion_evaluate(event="session_start")` to verify remote sync before editing.
2. **Pre-execution gate**: Before destructive shell commands, `git commit`, `git push`, or `gh pr create`, call `criterion_evaluate(event="pre_tool_use", command="...")`. Respect `block` and `ask` decisions.
3. **Completion check**: Before finishing substantive code edits, call `criterion_evaluate(event="stop")`. Load a `criterion-*` micro-skill **only** when `awakenedSkills` explicitly requests it, and audit strictly within its reported `Scope`.
4. **User overrides**: Use `criterion_control` whenever the user asks to change intensity tier, lock dev stage, toggle a domain/rule, or add a temporary waiver.
```

---

## 四、Prompt C：让 Agent 帮你扩展自定义规则的 Prompt 模板

> 当你想为自己的某个高频痛点（例如“禁止直接向某个环境发请求”、“修改某核心目录必须提醒同步配置”）加一条新规则时，可直接复制此 Prompt：

```markdown
请基于 Project Criterion 的自定义规则机制为我新增一条个人工程规范：
- 目标场景：<描述你想防什么翻车点或规范什么动作>
- 触发时机：<session_start / pre_tool_use / git_pre_commit / git_commit_msg / git_pre_push / stop>
- 期望强度与阶段：<chill / standard / strict / paranoid；prototype / implement / deliver / release>
- 期望动作：<nudge / wake_skill / ask / block>

要求：
1. 优先判断能否用 0-Token 声明式 YAML 规则（`~/.criterion/custom-rules.yaml`）实现；只有涉及多文件交叉逻辑或复杂 AST/状态判断时，才使用 ESM 插件（`~/.criterion/plugins/*.mjs`）。
2. 确保规则具备低误报率、明确的可执行建议（`suggestion`），且支持通过 `criterion toggle` 和 `criterion waive` 控制。
3. 写完后运行 `criterion rules` 与 `criterion check`（带模拟参数）验证命中与不命中两种情况。
```
