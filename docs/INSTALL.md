# Project Criterion 安装规范 (Installation Specification)

本文档定义 **Project Criterion** 的标准安装、目录隔离、验收测试、升级迁移与无损卸载规范，适用于 Windows / macOS / Linux。

---

## 1. 环境与目录规范

### 前置依赖
- **Node.js**：`>= 20.0.0`（推荐 22 LTS）
- **Git**：`>= 2.30`
- **网络**：仅 `npm install` 安装开发/构建依赖时需要；运行时除可选的仓库远端 `git fetch` 外，**完全离线本地执行**。

### 目录隔离原则
- **源码与构建产物目录**（例如 `~/tools/Project_criterion`）：存放本项目代码与 `packages/cli/dist/bin.js`。宿主 Hooks 会直接引用该绝对路径，**请将仓库放在固定路径下**；如后续移动目录，只需重新执行一次 `install` 即可自动刷新路径。
- **个人运行数据目录**（默认 `~/.criterion/`，可通过环境变量 `CRITERION_HOME` 覆写）：
  ```text
  ~/.criterion/
  ├── config.yaml            # 全局个人配置（挡位、域开关、Commit/PR 风格、路径策略）
  ├── projects/<hash>.yaml   # 单仓库个人覆写（不写入项目目录，绝不污染 Git 工作区）
  ├── custom-rules.yaml      # 声明式 YAML 自定义规则
  ├── plugins/*.mjs          # 脚本化 ESM 自定义规则插件
  ├── sessions/*.json        # 会话内去重与编辑/验证记录缓存
  ├── waivers.json           # 临时豁免记录
  ├── traces.jsonl           # 决策审计日志与节省 Token 估算
  └── git-hooks/             # 全局 Git Hooks（仅使用 --global-git 时创建）
  ```

---

## 2. 标准安装步骤

### 第一步：克隆并构建

```bash
git clone https://github.com/StarsofDeduce/Project_Criterion.git Project_Criterion
cd Project_Criterion
npm install
npm run build
npm test
```

确认测试全部通过后再接入宿主。

### 第二步：按宿主安装

| 目标宿主 | 安装命令 | 写入位置与行为 |
| :--- | :--- | :--- |
| **Antigravity** | `node packages/cli/dist/bin.js install antigravity` | 生成原生插件 `~/.gemini/config/plugins/criterion/`（含 `plugin.json`、`hooks.json`、`mcp_config.json`、`rules/AGENTS.md`、`skills/`） |
| **Claude Code** | `node packages/cli/dist/bin.js install claude-code` | 幂等合并 `~/.claude/settings.json` 中的 `hooks`（完整保留已有配置与其他 hooks），并将微技能复制到 `~/.claude/skills/criterion-*` |
| **通用 Git Hooks（全局）** | `node packages/cli/dist/bin.js install git --global-git` | 写入 `~/.criterion/git-hooks/{pre-commit,commit-msg,pre-push}` 并设置 `git config --global core.hooksPath` |
| **通用 Git Hooks（单仓库）** | 在目标仓库内执行 `node <abs>/packages/cli/dist/bin.js install git` | 写入 `<repo>/.git/hooks/`；若已存在非 Criterion 的自定义 hook，会自动备份为 `*.pre-criterion.bak` |
| **一键全部安装** | `node packages/cli/dist/bin.js install all --global-git` | 依次完成以上全部安装 |

> 可选参数：`--no-mcp` 跳过 MCP 配置生成（仅保留 Hooks + Micro-Skills 极简模式）。

### Claude Code 可选 MCP 注册

如希望在 Claude Code 对话中直接用自然语言切换挡位、查看状态或申请临时豁免，可额外注册极简 MCP（仅 3 个工具，Schema < 450 tokens）：

```bash
claude mcp add criterion -- node "<Project_criterion绝对路径>/packages/cli/dist/bin.js" mcp
```

### （可选）注册全局 `criterion` 命令

```bash
npm link -w @criterion/cli
# 验证
criterion --help
```

---

## 3. 安装后验收清单（4 步验证）

安装完成后，请依次执行以下 4 条验收命令：

```bash
# 1. 查看环境识别与配置生效状态
node packages/cli/dist/bin.js status

# 2. 验证全部规则已注册（应显示 19 built-in）
node packages/cli/dist/bin.js rules

# 3. 模拟 Antigravity PreToolUse 拦截空洞 commit message（应返回 decision: "deny"）
echo '{"conversationId":"verify","cwd":".","hookEventName":"PreToolUse","toolCall":{"name":"run_command","args":{"CommandLine":"git commit -m \"wip\""}}}' | node packages/cli/dist/bin.js hook antigravity pre-tool-use

# 4. 验证 MCP stdio 协议（应返回 serverInfo: criterion-mcp）
echo '{"jsonrpc":"2.0","id":1,"method":"initialize"}' | node packages/cli/dist/bin.js mcp
```

---

## 4. 升级与无损卸载规范

### 升级

```bash
cd Project_criterion
git pull --rebase
npm install
npm run build
npm test
# 如 skills 或 hooks 契约有变更，重跑 install 即可幂等刷新
node packages/cli/dist/bin.js install all --global-git
```

### 卸载（保证可逆，不破坏用户原有配置）

```bash
node packages/cli/dist/bin.js uninstall antigravity
node packages/cli/dist/bin.js uninstall claude-code
node packages/cli/dist/bin.js uninstall git --global-git
# 或一键全部卸载
node packages/cli/dist/bin.js uninstall all --global-git
```

卸载会移除 Criterion 写入的插件/钩子并自动还原 `.pre-criterion.bak` 备份；个人配置文件 `~/.criterion/config.yaml` 默认保留，如需彻底清理可手动删除 `~/.criterion/`。

---

## 5. 故障排查与紧急逃生舱

- **单次命令临时绕过**：设置环境变量 `CRITERION_TIER=off`（例如 `CRITERION_TIER=off git commit -m "..."`）即可零副作用放行。
- **离线/慢网环境下远端检查耗时**：在 `~/.criterion/config.yaml` 调低 `fetchTimeoutMs`（默认 `2500`）或设 `fetchRemoteOnSessionStart: false`。
- **查看为什么某条规则被触发或跳过**：运行 `node packages/cli/dist/bin.js trace --limit 20`。
