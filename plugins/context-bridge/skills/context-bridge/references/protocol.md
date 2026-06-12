# Context Bridge Protocol

## Configuration

`.agent/context-bridge.json`:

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

- `soft_context_percent`: Force a semantic checkpoint when latest active context usage reaches this percentage.
- `hard_context_percent`: After checkpointing, instruct the user to continue in a new conversation.
- `max_injected_bytes`: Maximum startup context injected by `SessionStart`.
- `prompt_capture_chars`: Maximum characters retained from the latest user prompt.

## Files

- `.agent/NOW.md`: Human-readable semantic hot-start snapshot.
- `.agent/context-bridge/RECOVERY.md`: Deterministic Git, tool, prompt, and token-usage facts.
- `.agent/context-bridge/events.jsonl`: Bounded append-only event history.
- `.agent/context-bridge/runtime.json`: Hook coordination state.

Runtime files are ignored by `.agent/.gitignore`. `.agent/NOW.md` and configuration remain visible to Git so the project can choose whether to commit them.

## Precedence

When records disagree:

1. Latest explicit user request
2. Source and tests
3. Git state
4. `RECOVERY.md`
5. `NOW.md`
6. Older conversation summaries

Repair stale lower-priority records after resolving a conflict.

## Failure Recovery

- If semantic checkpointing fails, `Stop` leaves a deterministic `RECOVERY.md` and creates a fallback `NOW.md`.
- If Codex is interrupted after a tool call, `PostToolUse` has already recorded the tool event.
- If interrupted during pure reasoning before a tool call, that uncommitted reasoning may be lost.
- If hooks are not running, inspect `/hooks`, trust the plugin hook definitions, and start a new conversation.

## Context Pressure

The plugin reads the latest `token_count` event from the Codex transcript:

```text
last_token_usage.total_tokens / model_context_window
```

This is more reliable than conversation turn count or transcript byte size, but it depends on the current Codex transcript format.
