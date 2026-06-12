import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { execFileSync } from "node:child_process";

const eventName = process.argv[2] || "";
const DEFAULT_CONFIG = {
  enabled: false,
  semantic_snapshot_on_mutation: true,
  soft_context_percent: 55,
  hard_context_percent: 70,
  max_injected_bytes: 10000,
  prompt_capture_chars: 3000,
};

function readStdin() {
  try {
    return JSON.parse(fs.readFileSync(0, "utf8") || "{}");
  } catch {
    return {};
  }
}

function resolveRoot(cwd) {
  const start = path.resolve(cwd || process.cwd());
  try {
    return execFileSync("git", ["-C", start, "rev-parse", "--show-toplevel"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 2500,
    }).trim();
  } catch {
    return start;
  }
}

function readJson(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

function atomicWrite(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tempPath, content, "utf8");
  fs.renameSync(tempPath, filePath);
}

function writeJson(filePath, value) {
  atomicWrite(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

function truncate(value, limit = 3000) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  if (!text) return "";
  return text.length <= limit ? text : `${text.slice(0, limit)}\n...[truncated]`;
}

function runGit(root, args) {
  try {
    return execFileSync("git", ["-C", root, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 3000,
      maxBuffer: 1024 * 1024,
    }).trim();
  } catch {
    return "";
  }
}

function appendEvent(paths, event) {
  fs.mkdirSync(paths.runtimeDir, { recursive: true });
  fs.appendFileSync(
    paths.events,
    `${JSON.stringify({ timestamp: new Date().toISOString(), ...event })}\n`,
    "utf8",
  );
  try {
    const stat = fs.statSync(paths.events);
    if (stat.size > 2 * 1024 * 1024) {
      const lines = fs.readFileSync(paths.events, "utf8").trim().split(/\r?\n/);
      atomicWrite(paths.events, `${lines.slice(-500).join("\n")}\n`);
    }
  } catch {
    // Best-effort event retention.
  }
}

function extractStrings(value, output = []) {
  if (typeof value === "string") output.push(value);
  else if (Array.isArray(value)) {
    for (const item of value) extractStrings(item, output);
  } else if (value && typeof value === "object") {
    for (const item of Object.values(value)) extractStrings(item, output);
  }
  return output;
}

function extractChangedFiles(toolInput) {
  const files = new Set();
  const text = extractStrings(toolInput).join("\n");
  for (const match of text.matchAll(
    /^\*\*\* (?:Add|Update|Delete|Move to) File:\s*(.+)$/gm,
  )) {
    files.add(match[1].trim().replaceAll("\\", "/"));
  }
  return [...files];
}

function extractCommand(toolInput) {
  if (toolInput && typeof toolInput.command === "string") return toolInput.command;
  const candidates = extractStrings(toolInput);
  return candidates.find((value) => value.length < 20000) || "";
}

function classifyTool(payload) {
  const tool = String(payload.tool_name || "");
  const files = extractChangedFiles(payload.tool_input);
  const command = extractCommand(payload.tool_input);
  const normalizedFiles = files.map((file) => file.toLowerCase());
  const snapshotOnly =
    normalizedFiles.length > 0 &&
    normalizedFiles.every(
      (file) =>
        file.endsWith(".agent/now.md") ||
        file.endsWith(".agent\\now.md") ||
        file.includes(".agent/context-bridge/"),
    );

  if (/apply_patch|edit|write/i.test(tool)) {
    return {
      relevant: true,
      mutation: !snapshotOnly,
      snapshotWritten: snapshotOnly,
      files,
      command: "",
    };
  }

  const meaningfulCommand =
    /\b(test|pytest|jest|vitest|cargo\s+test|go\s+test|build|compile|lint|typecheck|tsc|git\s+(commit|merge|rebase|cherry-pick)|npm\s+(install|test|run)|pnpm\s+(install|test|run)|yarn\s+(install|test|run))\b/i.test(
      command,
    ) ||
    /(^|[;&|]\s*)(rm|mv|cp|mkdir|del|move|copy|new-item|set-content|add-content)\b/i.test(
      command,
    ) ||
    /(^|[^>])>>?\s*[^&]/.test(command);

  return {
    relevant: meaningfulCommand,
    mutation: meaningfulCommand,
    snapshotWritten: /(?:^|[\\/])\.agent[\\/]NOW\.md/i.test(command),
    files,
    command: truncate(command, 1500),
  };
}

function readTokenUsage(transcriptPath) {
  if (!transcriptPath || !fs.existsSync(transcriptPath)) return null;
  try {
    const stat = fs.statSync(transcriptPath);
    const length = Math.min(stat.size, 2 * 1024 * 1024);
    const buffer = Buffer.alloc(length);
    const handle = fs.openSync(transcriptPath, "r");
    fs.readSync(handle, buffer, 0, length, stat.size - length);
    fs.closeSync(handle);
    const lines = buffer.toString("utf8").split(/\r?\n/);
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      try {
        const record = JSON.parse(lines[index]);
        if (
          record?.type === "event_msg" &&
          record?.payload?.type === "token_count"
        ) {
          const info = record.payload.info;
          const used =
            info?.last_token_usage?.total_tokens ??
            info?.last_token_usage?.input_tokens;
          const window = info?.model_context_window;
          if (Number.isFinite(used) && Number.isFinite(window) && window > 0) {
            return {
              used,
              window,
              percent: Math.round((used / window) * 1000) / 10,
            };
          }
        }
      } catch {
        // Ignore partial or unrelated JSONL lines.
      }
    }
  } catch {
    return null;
  }
  return null;
}

function recentEvents(eventsPath, limit = 12) {
  try {
    return fs
      .readFileSync(eventsPath, "utf8")
      .trim()
      .split(/\r?\n/)
      .slice(-limit)
      .map((line) => JSON.parse(line));
  } catch {
    return [];
  }
}

function buildRecovery(root, paths, runtime, tokenUsage, reason) {
  const status = runGit(root, ["status", "--short"]);
  const diffStat = runGit(root, ["diff", "--stat"]);
  const stagedStat = runGit(root, ["diff", "--cached", "--stat"]);
  const head = runGit(root, ["rev-parse", "--short", "HEAD"]);
  const events = recentEvents(paths.events);
  const latestPrompt =
    runtime.latestUserPrompt ||
    [...events].reverse().find((event) => event.type === "user_prompt")?.prompt ||
    "(unknown)";
  const recentWork = events
    .filter((event) => event.type === "tool")
    .map((event) => {
      const parts = [`- ${event.tool}`];
      if (event.files?.length) parts.push(`files: ${event.files.join(", ")}`);
      if (event.command) parts.push(`command: ${event.command}`);
      if (event.response) parts.push(`result: ${event.response}`);
      return parts.join(" | ");
    })
    .join("\n");

  return `# Context Bridge Recovery

Generated: ${new Date().toISOString()}
Reason: ${reason}
Session: ${runtime.sessionId || "(unknown)"}
Turn: ${runtime.turnId || "(unknown)"}
Git HEAD: ${head || "(not a Git repository)"}
Context usage: ${
    tokenUsage
      ? `${tokenUsage.used}/${tokenUsage.window} tokens (${tokenUsage.percent}%)`
      : "(unavailable)"
  }

## Latest User Request

${latestPrompt}

## Last Assistant Message

${runtime.lastAssistantMessage || "(unavailable)"}

## Recent Relevant Work

${recentWork || "(none recorded)"}

## Git Status

\`\`\`text
${status || "(clean or unavailable)"}
\`\`\`

## Working Tree Diff Summary

\`\`\`text
${diffStat || "(none)"}
\`\`\`

## Staged Diff Summary

\`\`\`text
${stagedStat || "(none)"}
\`\`\`

## Recovery Rule

Use this file as evidence only. Prefer a current semantic \`.agent/NOW.md\`.
Do not scan the whole repository unless the snapshot and targeted files conflict.
`;
}

function fallbackNow(runtime, recoveryRelativePath) {
  return `# 要做什么
${runtime.latestUserPrompt || "恢复最近一次开发任务。"}

# 当前落点
语义快照未及时完成；插件已保存确定性恢复事实。

# 下一步
先读取 \`${recoveryRelativePath}\`，结合当前用户请求确定一个精确动作；不要遍历项目。

# 立即打开
- \`${recoveryRelativePath}\`

# 执行/验证
- 使用恢复事实中记录的最近命令和 Git 状态做定向验证。

# 关键约束
- Git、源码和测试结果优先于聊天摘要。
- 只读取恢复事实明确指向的文件。

# 阻塞/风险
- 当前文件是机器兜底快照，可能缺少未落盘的推理。

# 对话链接
- 当前会话：${runtime.sessionId || "(unknown)"}
`;
}

function emit(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

const payload = readStdin();
const root = resolveRoot(payload.cwd);
const agentDir = path.join(root, ".agent");
const configPath = path.join(agentDir, "context-bridge.json");
const config = { ...DEFAULT_CONFIG, ...readJson(configPath, {}) };

if (!config.enabled) process.exit(0);

const paths = {
  agentDir,
  now: path.join(agentDir, "NOW.md"),
  runtimeDir: path.join(agentDir, "context-bridge"),
  runtime: path.join(agentDir, "context-bridge", "runtime.json"),
  events: path.join(agentDir, "context-bridge", "events.jsonl"),
  recovery: path.join(agentDir, "context-bridge", "RECOVERY.md"),
};
fs.mkdirSync(paths.runtimeDir, { recursive: true });

const runtime = readJson(paths.runtime, {
  dirty: false,
  semanticSnapshotWritten: false,
});
runtime.sessionId = payload.session_id || runtime.sessionId;
runtime.turnId = payload.turn_id || runtime.turnId;
runtime.updatedAt = new Date().toISOString();

if (eventName === "SessionStart") {
  const now = fs.existsSync(paths.now) ? fs.readFileSync(paths.now, "utf8") : "";
  const recovery =
    runtime.dirty && fs.existsSync(paths.recovery)
      ? fs.readFileSync(paths.recovery, "utf8")
      : "";
  const context = truncate(
    `CONTEXT BRIDGE HOT START

Use this snapshot immediately. Do not scan the repository. Open only the files it names.

--- NOW.md ---
${now || "(missing)"}
${recovery ? `\n--- UNSYNCED RECOVERY FACTS ---\n${recovery}` : ""}
`,
    config.max_injected_bytes,
  );
  emit({
    hookSpecificOutput: {
      hookEventName: "SessionStart",
      additionalContext: context,
    },
    suppressOutput: true,
  });
  process.exit(0);
}

if (eventName === "UserPromptSubmit") {
  runtime.latestUserPrompt = truncate(
    payload.prompt || "",
    config.prompt_capture_chars,
  );
  runtime.intentDirty = true;
  appendEvent(paths, {
    type: "user_prompt",
    session_id: payload.session_id,
    turn_id: payload.turn_id,
    prompt: runtime.latestUserPrompt,
  });
  writeJson(paths.runtime, runtime);
  process.exit(0);
}

if (eventName === "PostToolUse") {
  const classified = classifyTool(payload);
  if (classified.relevant || classified.snapshotWritten) {
    appendEvent(paths, {
      type: "tool",
      session_id: payload.session_id,
      turn_id: payload.turn_id,
      tool: payload.tool_name,
      files: classified.files,
      command: classified.command,
      response: truncate(payload.tool_response, 1500),
      mutation: classified.mutation,
      snapshot_written: classified.snapshotWritten,
    });
  }
  if (classified.mutation) {
    runtime.dirty = true;
    runtime.semanticSnapshotWritten = false;
    runtime.dirtyAt = new Date().toISOString();
  }
  if (classified.snapshotWritten) {
    runtime.semanticSnapshotWritten = true;
    runtime.snapshotWrittenAt = new Date().toISOString();
  }
  writeJson(paths.runtime, runtime);
  process.exit(0);
}

const tokenUsage = readTokenUsage(payload.transcript_path);
runtime.lastTokenUsage = tokenUsage;
runtime.lastAssistantMessage = truncate(payload.last_assistant_message || "", 4000);

if (eventName === "PreCompact") {
  runtime.dirty = true;
  runtime.compactionPending = true;
  runtime.compactionTrigger = payload.trigger;
  const recovery = buildRecovery(root, paths, runtime, tokenUsage, "pre-compact");
  atomicWrite(paths.recovery, recovery);
  if (!fs.existsSync(paths.now)) {
    atomicWrite(
      paths.now,
      fallbackNow(runtime, ".agent/context-bridge/RECOVERY.md"),
    );
  }
  writeJson(paths.runtime, runtime);
  emit({
    systemMessage: "Context Bridge saved a pre-compaction recovery snapshot.",
    suppressOutput: true,
  });
  process.exit(0);
}

if (eventName === "Stop") {
  const recovery = buildRecovery(root, paths, runtime, tokenUsage, "turn-stop");
  atomicWrite(paths.recovery, recovery);
  if (!fs.existsSync(paths.now)) {
    atomicWrite(
      paths.now,
      fallbackNow(runtime, ".agent/context-bridge/RECOVERY.md"),
    );
  }

  const pressure = tokenUsage?.percent || 0;
  const thresholdReached = pressure >= Number(config.soft_context_percent);
  const hardThresholdReached = pressure >= Number(config.hard_context_percent);
  const pressureCheckpointDue =
    thresholdReached &&
    (!Number.isFinite(runtime.lastPressureCheckpointPercent) ||
      pressure >= runtime.lastPressureCheckpointPercent + 5);
  const shouldRequestSemanticSnapshot =
    !payload.stop_hook_active &&
    ((runtime.dirty && config.semantic_snapshot_on_mutation) ||
      runtime.compactionPending ||
      pressureCheckpointDue ||
      !runtime.lastSemanticSnapshotAt);

  if (shouldRequestSemanticSnapshot) {
    runtime.snapshotRequestedAt = new Date().toISOString();
    runtime.snapshotRequestTurn = payload.turn_id;
    runtime.hardThresholdReached = hardThresholdReached;
    if (pressureCheckpointDue) {
      runtime.lastPressureCheckpointPercent = pressure;
    }
    writeJson(paths.runtime, runtime);
    emit({
      decision: "block",
      reason: `Context Bridge automatic checkpoint. Do not continue feature work and do not scan the repository.

Use the current conversation plus \`.agent/context-bridge/RECOVERY.md\` to update \`.agent/NOW.md\` with exactly these sections:
\`# 要做什么\`, \`# 当前落点\`, \`# 下一步\`, \`# 立即打开\`, \`# 执行/验证\`, \`# 关键约束\`, \`# 阻塞/风险\`, \`# 对话链接\`.

Requirements:
- Write one exact, executable next action.
- Name no more than five precise files or symbols.
- Preserve decisions, rejected paths, verification results, and unresolved risks.
- Use apply_patch to update only \`.agent/NOW.md\`.
- After updating it, return the original user-facing final response.
${
  hardThresholdReached
    ? `- Context usage is ${pressure}%, above the hard threshold. Tell the user to continue in a new conversation and do not begin another implementation step in this thread.`
    : ""
}`,
    });
    process.exit(0);
  }

  if (payload.stop_hook_active) {
    if (!runtime.semanticSnapshotWritten) {
      atomicWrite(
        paths.now,
        fallbackNow(runtime, ".agent/context-bridge/RECOVERY.md"),
      );
    }
    runtime.dirty = false;
    runtime.intentDirty = false;
    runtime.compactionPending = false;
    runtime.semanticSnapshotWritten = false;
    runtime.lastSemanticSnapshotAt =
      runtime.snapshotWrittenAt || new Date().toISOString();
    runtime.lastCompletedSnapshotAt = new Date().toISOString();
    writeJson(paths.runtime, runtime);
  } else {
    writeJson(paths.runtime, runtime);
  }
  process.exit(0);
}

writeJson(paths.runtime, runtime);
