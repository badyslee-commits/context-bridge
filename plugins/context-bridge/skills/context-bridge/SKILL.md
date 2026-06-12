---
name: context-bridge
description: Configure, inspect, repair, or manually checkpoint the Context Bridge plugin that automatically preserves coding state across Codex conversations. Use when enabling automatic context handoff for a project, changing context pressure thresholds, inspecting .agent/NOW.md or recovery facts, resolving stale snapshots, disabling the plugin for a project, or explaining how lifecycle hooks restore a new conversation without repository scanning.
---

# Context Bridge

Use lifecycle hooks for timing and this skill for setup, format, inspection, and repair.

## Enable A Project

Run:

```powershell
node "$env:PLUGIN_ROOT\scripts\init-project.mjs" --project-root "<project-root>"
```

When `PLUGIN_ROOT` is unavailable in an interactive shell, resolve the installed plugin root and run its `scripts/init-project.mjs`.

The initializer creates:

- `.agent/context-bridge.json`
- `.agent/NOW.md`
- `.agent/context-bridge/`
- `.agent/.gitignore` entries for runtime files

Do not enable projects implicitly. The hooks remain inert until `.agent/context-bridge.json` contains `"enabled": true`.

## Normal Behavior

1. `UserPromptSubmit` records the latest user goal.
2. `PostToolUse` records relevant code changes and verification commands.
3. `Stop` writes deterministic recovery facts.
4. When work changed or context pressure reaches the configured threshold, `Stop` automatically requests one semantic `.agent/NOW.md` update before allowing the turn to end.
5. `PreCompact` saves an emergency snapshot before compaction.
6. `SessionStart` injects `.agent/NOW.md` and unsynchronized recovery facts into a new conversation.

Do not ask the user to remember checkpoint commands during normal operation.

## Snapshot Rules

Keep `.agent/NOW.md` concise and executable. Include exactly:

- `# 要做什么`
- `# 当前落点`
- `# 下一步`
- `# 立即打开`
- `# 执行/验证`
- `# 关键约束`
- `# 阻塞/风险`
- `# 对话链接`

Read [references/protocol.md](references/protocol.md) when repairing snapshots or changing configuration.

## Inspect

Read, in order:

1. `.agent/context-bridge.json`
2. `.agent/NOW.md`
3. `.agent/context-bridge/runtime.json`
4. `.agent/context-bridge/RECOVERY.md`
5. The tail of `.agent/context-bridge/events.jsonl` only when needed

Do not scan the repository unless these files contradict targeted Git or source evidence.

## Disable

Set:

```json
{
  "enabled": false
}
```

Do not delete snapshots unless the user explicitly requests deletion.

## Security

The plugin stores a truncated latest user prompt and tool summaries in local ignored runtime files. Warn the user before sharing `.agent/context-bridge/` because it may contain sensitive project context.
