# Contributing

## Scope

Keep Context Bridge focused on automatic cross-conversation recovery for coding projects.

Before adding AST analysis, external models, dashboards, or editor integrations, demonstrate that the change improves recovery quality without weakening privacy or making hooks unreliable.

## Checks

```powershell
node --check plugins/context-bridge/scripts/context-hook.mjs
node --check plugins/context-bridge/scripts/init-project.mjs
node tests/self-test.mjs
```

When changing Hook output, verify it against the current Codex Hook JSON schemas.

## Pull Requests

- Explain the failure mode being addressed.
- Include Windows and macOS/Linux impact.
- State what local data is retained.
- Add or update a deterministic self-test.
