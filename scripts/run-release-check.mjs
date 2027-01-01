import { spawn } from "node:child_process";

const IS_WINDOWS = process.platform === "win32";
const SPAWN_COMMAND = IS_WINDOWS ? process.env.ComSpec || "cmd.exe" : "npm";
const RELEASE_CHECK_TASKS = [
  { label: "test", args: ["test"] },
  { label: "test:brand", args: ["run", "test:brand"] },
  { label: "validate:directory", args: ["run", "validate:directory"] },
  { label: "check:permissions", args: ["run", "check:permissions"] },
  { label: "check:ast-parity", args: ["run", "check:ast-parity"] },
  { label: "check:publish-contract", args: ["run", "check:publish-contract"] },
  { label: "lint", args: ["run", "lint"] },
  { label: "typecheck", args: ["run", "typecheck"] },
  { label: "format:check", args: ["run", "format:check"] },
];

/**
 * Runs one npm script and buffers its output so concurrent release checks
 * print cleanly without interleaved lines.
 */
function runTask(task) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const spawnArgs = IS_WINDOWS ? ["/d", "/s", "/c", "npm", ...task.args] : task.args;
    const child = spawn(SPAWN_COMMAND, spawnArgs, {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stdoutChunks = [];
    const stderrChunks = [];
    child.stdout.on("data", (chunk) => stdoutChunks.push(chunk));
    child.stderr.on("data", (chunk) => stderrChunks.push(chunk));
    child.on("error", (error) => {
      resolve({
        label: task.label,
        code: 1,
        durationMs: Date.now() - startedAt,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: `${Buffer.concat(stderrChunks).toString("utf8")}\n${error.message}`,
      });
    });
    child.on("close", (code) => {
      resolve({
        label: task.label,
        code: code ?? 1,
        durationMs: Date.now() - startedAt,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
      });
    });
  });
}

const totalStartedAt = Date.now();
const results = await Promise.all(RELEASE_CHECK_TASKS.map(runTask));

let failed = false;
for (const result of results) {
  const status = result.code === 0 ? "PASS" : "FAIL";
  const seconds = (result.durationMs / 1000).toFixed(2);
  console.log(`\n=== [${status}] ${result.label} (${seconds}s) ===`);
  if (result.stdout.trim() !== "") process.stdout.write(result.stdout);
  if (result.stderr.trim() !== "") process.stderr.write(result.stderr);
  if (result.code !== 0) failed = true;
}

const totalSeconds = ((Date.now() - totalStartedAt) / 1000).toFixed(2);
console.log(`\nrelease:check finished in ${totalSeconds}s (${failed ? "FAILED" : "OK"})`);
if (failed) process.exit(1);
