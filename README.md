# Context Bridge

[中文](#中文) | [English](#english)

## 中文

Context Bridge 是一个 Codex Plugin，用生命周期 Hooks 自动保存开发状态，并在新对话中恢复。它解决的问题是：

> 长对话开始变慢或认知下降时，Agent 往往已经忘了应该主动整理上下文。

因此，保存时机不再由 Agent 自己判断。

### 工作方式

```text
UserPromptSubmit  -> 记录最新用户目标
PostToolUse       -> 记录修改、测试、构建和 Git 事实
Stop              -> 自动写恢复快照，并强制生成语义 NOW.md
PreCompact        -> 压缩前保存应急快照
SessionStart      -> 新对话自动注入热启动上下文
```

插件维护两层快照：

- `.agent/NOW.md`：由 Agent 生成的精简语义快照，描述当前目标、落点和下一步。
- `.agent/context-bridge/RECOVERY.md`：脚本根据用户请求、工具事件、Git 和 token 用量生成的确定性事实快照。

### 要求

- 支持 Plugins 与 lifecycle Hooks 的较新版本 Codex。
- Node.js 18 或更高版本。
- Git 可选，但推荐使用。

### 安装

添加 GitHub Marketplace：

```powershell
codex plugin marketplace add badyslee-commits/context-bridge
```

安装插件：

```powershell
codex plugin add context-bridge@context-bridge
```

也可以打开 Codex 的 `/plugins`，切换到 `Context Bridge` Marketplace 后安装。

安装或更新后请启动一个新对话。

### 信任 Hooks

Codex 会要求审查非托管 Hooks。使用：

```text
/hooks
```

确认来源为 `context-bridge` 后信任。Hook 文件发生变化时，Codex 会要求重新确认。

### 为项目启用

插件安装后，在目标项目中说：

```text
使用 $context-bridge 为当前项目启用自动上下文接力。
```

也可直接运行：

```powershell
node "$env:PLUGIN_ROOT\scripts\init-project.mjs" --project-root "D:\path\to\project"
```

通常推荐通过 Skill 启用，因为交互式终端不一定存在 `PLUGIN_ROOT`。

插件只在项目存在以下配置时运行：

```text
.agent/context-bridge.json
```

因此安装插件不会自动修改所有项目。

### 默认阈值

```json
{
  "enabled": true,
  "semantic_snapshot_on_mutation": true,
  "soft_context_percent": 55,
  "hard_context_percent": 70,
  "max_injected_bytes": 10000,
  "prompt_capture_chars": 3000
}
```

- `55%`：自动刷新语义快照。
- `70%`：刷新后要求换新对话，避免继续投入到已经过长的上下文。

插件读取 Codex transcript 中真实的 `token_count`，而不是按对话轮数猜测。

### 新对话怎么继续

正常情况下直接提出任务或说“继续”即可。`SessionStart` 已将 `.agent/NOW.md` 注入上下文，Agent 不应遍历项目。

### 数据与隐私

本地运行时文件可能包含：

- 截断后的最新用户请求
- 工具命令和精简结果
- Git 状态与 diff 统计
- token 使用量

这些文件默认被 `.agent/.gitignore` 忽略：

```text
.agent/context-bridge/events.jsonl
.agent/context-bridge/runtime.json
.agent/context-bridge/RECOVERY.md
```

分享项目目录前仍应检查 `.agent/context-bridge/`。不要在提示词或命令中放入密钥。

### 当前边界

- 没有 AST 函数级 diff。
- 没有外部影子模型或 API Key。
- 没有自动创建新窗口。
- 如果应用在纯推理、尚未执行工具时被强制关闭，未落盘推理仍可能丢失。

## English

Context Bridge is a Codex plugin that uses lifecycle hooks to preserve coding state and restore it in a new conversation without scanning the repository.

### Install

```bash
codex plugin marketplace add badyslee-commits/context-bridge
codex plugin add context-bridge@context-bridge
```

Review and trust the hooks with `/hooks`, then start a new conversation.

Enable it for a project:

```text
Use $context-bridge to enable automatic context handoff for this project.
```

The plugin remains inactive unless `.agent/context-bridge.json` exists with `"enabled": true`.

### Lifecycle

```text
UserPromptSubmit  -> captures the latest user intent
PostToolUse       -> records edits, tests, builds, and Git facts
Stop              -> writes deterministic recovery facts and requests NOW.md
PreCompact        -> saves an emergency pre-compaction snapshot
SessionStart      -> injects the hot-start snapshot
```

See the Chinese section for configuration, privacy, and current limitations.

## Development

Run local checks:

```powershell
node --check plugins/context-bridge/scripts/context-hook.mjs
node --check plugins/context-bridge/scripts/init-project.mjs
node tests/self-test.mjs
```

Plugin source:

```text
plugins/context-bridge/
```

Marketplace manifest:

```text
.agents/plugins/marketplace.json
```
