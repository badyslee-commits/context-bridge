import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { execFileSync } from "node:child_process";

function resolveRoot(input) {
  const start = path.resolve(input || process.cwd());
  try {
    return execFileSync("git", ["-C", start, "rev-parse", "--show-toplevel"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 3000,
    }).trim();
  } catch {
    return start;
  }
}

function writeJson(filePath, value) {
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

const rootArgIndex = process.argv.indexOf("--project-root");
const rootArg = rootArgIndex >= 0 ? process.argv[rootArgIndex + 1] : process.cwd();
const root = resolveRoot(rootArg);
const agentDir = path.join(root, ".agent");
const runtimeDir = path.join(agentDir, "context-bridge");
const configPath = path.join(agentDir, "context-bridge.json");
const nowPath = path.join(agentDir, "NOW.md");
const ignorePath = path.join(agentDir, ".gitignore");

fs.mkdirSync(runtimeDir, { recursive: true });

if (!fs.existsSync(configPath)) {
  writeJson(configPath, {
    enabled: true,
    semantic_snapshot_on_mutation: true,
    soft_context_percent: 55,
    hard_context_percent: 70,
    max_injected_bytes: 10000,
    prompt_capture_chars: 3000
  });
}

if (!fs.existsSync(nowPath)) {
  fs.writeFileSync(
    nowPath,
    `# 要做什么
等待本对话确认当前开发目标。

# 当前落点
Context Bridge 已启用，尚未生成第一份语义快照。

# 下一步
继续当前用户请求；本轮结束时插件会自动刷新此文件。

# 立即打开
- 仅打开当前任务明确涉及的文件。

# 执行/验证
- 按当前任务选择最小验证命令。

# 关键约束
- 新对话优先使用本文件，不遍历项目。

# 阻塞/风险
- 首次语义快照尚未生成。

# 对话链接
- 运行时事实：\`.agent/context-bridge/RECOVERY.md\`
`,
    "utf8",
  );
}

const ignoreLines = new Set(
  fs.existsSync(ignorePath)
    ? fs.readFileSync(ignorePath, "utf8").split(/\r?\n/).filter(Boolean)
    : [],
);
for (const line of [
  "context-bridge/events.jsonl",
  "context-bridge/runtime.json",
  "context-bridge/RECOVERY.md",
]) {
  ignoreLines.add(line);
}
fs.writeFileSync(ignorePath, `${[...ignoreLines].join("\n")}\n`, "utf8");

console.log(`Context Bridge enabled: ${root}`);
console.log(`Config: ${configPath}`);
console.log(`Hot start: ${nowPath}`);
