// Runs lint, typecheck and the unit tests in parallel. Each command's output is buffered
// and printed under a heading when that command finishes. Exit code 1 if any command failed.
//
//   npm run check        lint + prettier --check + tsc -b + vitest run + the MCP App views on Preact (test:mcp-app:preact)
//   npm run check:bail   same, but vitest stops after 5 failures (--bail=5)
//   npm run check -- --related FILE...   the unit tests only for the tests related to the files (`vitest related`:
//                        tests whose imports lead to one of them); lint, tsc -b and the Preact sample still cover all
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const bail = process.argv.includes("--bail");
const relatedAt = process.argv.indexOf("--related");
const related =
  relatedAt === -1
    ? null
    : process.argv.slice(relatedAt + 1).filter((arg) => !arg.startsWith("--"));
const frontendDir = fileURLToPath(new URL("../", import.meta.url));

// Both Vitest runs start at once next to lint, tsc and prettier, so each gets a quarter of the cores (vite.config.ts gives a
// lone run half of them): together they use what one run would, and the machine is not oversubscribed. A caller that shares
// the machine with other work (tools/check-all.sh --integrate) names the number in VITEST_MAX_WORKERS.
const vitestWorkers =
  process.env.VITEST_MAX_WORKERS ??
  String(Math.max(2, Math.floor(availableParallelism() / 4)));
// The Preact sample is a handful of files that end long before the other steps: it needs no more than two workers, and
// a second full set beside the first run would ask for more cores than there are.
const sampleWorkers = vitestWorkers === "1" ? "1" : "2";

// `vitest related` takes the changed files as arguments; a run with none of them finds no tests, which is not a failure.
const relatedArgs = (extra) => [
  "exec",
  "--",
  "vitest",
  "related",
  "--run",
  "--passWithNoTests",
  ...extra,
  ...(related ?? []),
];

const steps = [
  { name: "lint", args: ["run", "lint"] },
  { name: "format (prettier --check)", args: ["run", "format:check"] },
  { name: "typecheck (tsc -b)", args: ["run", "typecheck"] },
  {
    name: "test (vitest run)",
    vitestConfig: "vite.config.ts",
    args:
      related === null
        ? ["run", "test", ...(bail ? ["--", "--bail=5"] : [])]
        : relatedArgs(bail ? ["--bail=5"] : []),
    env: { VITEST_MAX_WORKERS: vitestWorkers },
  },
  {
    name: "test (MCP App views on Preact)",
    vitestConfig: "vitest.mcp-app-preact.config.ts",
    // A sample of a few files (vitest.mcp-app-preact.config.ts): small enough to run whole next to a --related run.
    args: ["run", "test:mcp-app:preact", ...(bail ? ["--", "--bail=5"] : [])],
    env: { VITEST_MAX_WORKERS: sampleWorkers },
  },
];

const wanted = steps;

function runStep(step) {
  return new Promise((resolve) => {
    const began = Date.now();
    const chunks = [];
    let finished = false;
    const child = spawn("npm", step.args, {
      cwd: frontendDir,
      env: { ...process.env, ...step.env },
      shell: process.platform === "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", (chunk) => chunks.push(chunk));
    child.stderr.on("data", (chunk) => chunks.push(chunk));
    child.on("error", (error) => {
      chunks.push(Buffer.from(`${error.message}\n`));
      finish(1);
    });
    child.on("close", (code) => finish(code ?? 1));

    function finish(code) {
      if (finished) return;
      finished = true;
      const seconds = ((Date.now() - began) / 1000).toFixed(1);
      const ok = code === 0;
      process.stdout.write(
        `\n===== ${step.name}: ${ok ? "OK" : "FAILED"} (exit ${code}, ${seconds} s) =====\n`,
      );
      process.stdout.write(Buffer.concat(chunks));
      resolve({ ...step, ok, seconds });
    }
  });
}

const started = Date.now();
const results = await Promise.all(wanted.map(runStep));
const totalSeconds = ((Date.now() - started) / 1000).toFixed(1);

process.stdout.write("\n");
for (const result of results) {
  process.stdout.write(
    `${result.ok ? "ok    " : "FAIL  "} ${result.name} (${result.seconds} s)\n`,
  );
}
process.stdout.write(`total ${totalSeconds} s\n`);

// Tells tools/check-all.sh which steps failed: only failed test files may run again (tools/failed_tests.py).
if (process.env.CHECK_FAILURES_DIR) {
  mkdirSync(process.env.CHECK_FAILURES_DIR, { recursive: true });
  writeFileSync(
    path.join(process.env.CHECK_FAILURES_DIR, "failed-steps"),
    results
      .filter((result) => !result.ok)
      .map((result) =>
        result.vitestConfig
          ? `vitest:${result.vitestConfig}\n`
          : `other:${result.name}\n`,
      )
      .join(""),
  );
}

const allOk = results.every((result) => result.ok);
process.exitCode = allOk ? 0 : 1;
