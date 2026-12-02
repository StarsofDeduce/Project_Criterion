# Contributing to Project Criterion

感谢你参与共建 **Project Criterion**！本项目定位为“轻量而复杂”的 AI Agent 工程规范引擎，欢迎贡献新规则、新宿主适配器、微型 Skills 与文档改进。

---

## 核心设计原则（提交前请确认）

1. **0-Token 优先原则**：所有确定性检查（Git 状态、正则、Diff 统计、路径匹配、配置裁决）必须在本地核心完成，禁止为了简单判断而增加常驻上下文或无谓唤醒大模型。
2. **绝不阻死流程**：任何新增的 `block` 规则都必须支持通过 `config.yaml` 开关/降级以及 `criterion waive` 临时豁免；`Stop` 钩子必须严格尊重防死循环标志（`continuationActive` / `stop_hook_active`）。
3. **无损宿主接入**：任何宿主 Adapter 的安装逻辑都必须幂等，且严禁覆盖用户已有的 hooks 或配置；卸载必须可逆。
4. **轻量零臃肿依赖**：新增第三方运行时依赖需要充分理由，优先使用 Node.js 内置能力。

---

## 本地开发流程

```bash
# 1. 克隆并安装依赖
npm install

# 2. 构建与类型检查
npm run build
npm run typecheck

# 3. 运行全量测试套件
npm test
```

---

## 分支与提交规范

- 分支命名：`feat/<topic>`、`fix/<issue>`、`refactor/<area>`、`docs/<topic>`、`chore/<task>`
- 提交格式遵循 Conventional Commits：
  - `feat(rules): add python sql f-string sink check`
  - `fix(adapters): preserve custom hooks on claude uninstall`
  - `docs(readme): add cursor adaptation prompt spec`

---

## 常见贡献路径

- **新增内置规则**：在 `packages/rules/src/domains/` 中实现 `CriterionRule`，注册到 `packages/rules/src/registry.ts`，并在 `packages/rules/src/rules.test.ts` 补齐正反用例。
- **拓展新 Agent 宿主**：遵循 [docs/AGENT_ADAPTATION_PROMPT.md](./docs/AGENT_ADAPTATION_PROMPT.md) 中的 `HostAdapter` 契约，在 `packages/adapters/src/` 新增适配与安装器，接入 `packages/cli`，并补充单测。
- **新增按需微型 Skill**：在 `skills/criterion-<name>/SKILL.md` 添加聚焦、低上下文占用的指导文档，并在对应规则的 `skillToWake` 中挂载。
