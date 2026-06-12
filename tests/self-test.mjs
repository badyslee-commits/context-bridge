import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const repoRoot = path.resolve(import.meta.dirname, "..");
const pluginRoot = path.join(repoRoot, "plugins", "context-bridge");
const hookScript = path.join(pluginRoot, "scripts", "context-hook.mjs");
const initScript = path.join(pluginRoot, "scripts", "init-project.mjs");
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "context-bridge-"));

function run(script, args, input) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: tempRoot,
    input: input ? JSON.stringify(input) : undefined,
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function hook(event, input) {
  const output = run(hookScript, [event], input);
  return output ? JSON.parse(output) : null;
}

try {
  run(initScript, ["--project-root", tempRoot]);

  const agentDir = path.join(tempRoot, ".agent");
  const transcript = path.join(tempRoot, "transcript.jsonl");
  fs.writeFileSync(
    transcript,
    `${JSON.stringify({
      type: "event_msg",
      payload: {
        type: "token_count",
        info: {
          last_token_usage: { total_tokens: 60000 },
          model_context_window: 100000,
        },
      },
    })}\n`,
    "utf8",
  );

  const common = {
    cwd: tempRoot,
    model: "test-model",
    permission_mode: "default",
    session_id: "session-1",
    turn_id: "turn-1",
    transcript_path: transcript,
  };

  hook("UserPromptSubmit", {
    ...common,
    hook_event_name: "UserPromptSubmit",
    prompt: "Implement the callback and preserve the existing UI.",
  });

  hook("PostToolUse", {
    ...common,
    hook_event_name: "PostToolUse",
    tool_name: "apply_patch",
    tool_use_id: "tool-1",
    tool_input: {
      patch:
        "*** Begin Patch\n*** Update File: src/auth/callback.ts\n*** End Patch",
    },
    tool_response: { ok: true },
  });

  const firstStop = hook("Stop", {
    ...common,
    hook_event_name: "Stop",
    stop_hook_active: false,
    last_assistant_message: "Implementation changed; tests are pending.",
  });
  assert.equal(firstStop.decision, "block");
  assert.match(firstStop.reason, /\.agent\/NOW\.md/);

  const nowPath = path.join(agentDir, "NOW.md");
  fs.appendFileSync(nowPath, "\nCheckpoint updated.\n", "utf8");

  hook("PostToolUse", {
    ...common,
    hook_event_name: "PostToolUse",
    tool_name: "apply_patch",
    tool_use_id: "tool-2",
    tool_input: {
      patch: "*** Begin Patch\n*** Update File: .agent/NOW.md\n*** End Patch",
    },
    tool_response: { ok: true },
  });

  const secondStop = hook("Stop", {
    ...common,
    hook_event_name: "Stop",
    stop_hook_active: true,
    last_assistant_message: "Implementation changed; tests are pending.",
  });
  assert.equal(secondStop, null);

  const quietStop = hook("Stop", {
    ...common,
    turn_id: "turn-2",
    hook_event_name: "Stop",
    stop_hook_active: false,
    last_assistant_message: "No project change.",
  });
  assert.equal(quietStop, null);

  const startup = hook("SessionStart", {
    cwd: tempRoot,
    hook_event_name: "SessionStart",
    model: "test-model",
    permission_mode: "default",
    session_id: "session-2",
    source: "startup",
    transcript_path: null,
  });
  assert.equal(startup.hookSpecificOutput.hookEventName, "SessionStart");
  assert.match(startup.hookSpecificOutput.additionalContext, /NOW\.md/);

  assert.ok(
    fs.existsSync(path.join(agentDir, "context-bridge", "RECOVERY.md")),
  );
  console.log("Context Bridge self-test passed.");
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}
