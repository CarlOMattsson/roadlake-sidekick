// The Playwright side of vitest-failures-reporter.mjs: which tests failed, passed or never ran, written to a file in
// CHECK_FAILURES_DIR for the rerun of tools/check-all.sh (tools/failed_tests.py). The configs add it only when the
// directory is set.
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

export default class FailuresReporter {
  errors = 0;

  printsToStdio() {
    return false;
  }

  onBegin(config, suite) {
    this.suite = suite;
    this.config = path.basename(config.configFile);
    this.root = path.dirname(config.configFile);
  }

  // A worker that crashed or a failing teardown: no test owns it.
  onError() {
    this.errors += 1;
  }

  onEnd(run) {
    const failures = [];
    const passed = [];
    const notRun = [];
    const tests = this.suite.allTests();
    const started = new Set(
      tests
        .filter((test) => test.results.length > 0)
        .map((test) => test.parent.project().name),
    );
    for (const test of tests) {
      const entry = {
        file: path.relative(this.root, test.location.file),
        // titlePath() is: root, project, file, then the describe blocks and the title.
        test: test.titlePath().slice(3).join(" > "),
      };
      const outcome = test.outcome();
      if (outcome === "unexpected") {
        const timedOut = test.results.every(
          (result) => result.status === "timedOut",
        );
        failures.push({ ...entry, kind: timedOut ? "timeout" : "assertion" });
      } else if (outcome === "expected" || outcome === "flaky") {
        passed.push(entry);
      } else if (
        test.results.length === 0 &&
        test.expectedStatus !== "skipped"
      ) {
        // A project that waits for a failed one (perf after main) does not start: it is named, so that it can be run.
        // Any other test that did not run has no project here, and counts as not passed unless its file runs again.
        const project = test.parent.project().name;
        notRun.push({ ...entry, project: started.has(project) ? "" : project });
      }
    }
    const directory = process.env.CHECK_FAILURES_DIR;
    mkdirSync(directory, { recursive: true });
    writeFileSync(
      path.join(directory, `playwright-${randomUUID()}.json`),
      JSON.stringify({
        config: this.config,
        failures,
        passed,
        notRun,
        errors:
          this.errors +
          (run.status === "interrupted" || run.status === "timedout" ? 1 : 0),
      }),
    );
  }
}
