// Writes which tests failed, and which passed, to a file in CHECK_FAILURES_DIR. tools/check-all.sh reads it to run the
// failed files once more (tools/failed_tests.py). vite.config.ts adds it only when that directory is set.
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

// The runner's own words for a test or hook that ran out of time; a `waitFor` that gives up is an assertion failure.
const TIMEOUT = /^(Test|Hook) timed out in /;

const kindOf = (errors) =>
  errors.length > 0 &&
  errors.every((error) => TIMEOUT.test(error.message ?? ""))
    ? "timeout"
    : "assertion";

export default class FailuresReporter {
  onInit(vitest) {
    this.root = vitest.config.root;
    this.config = path.basename(vitest.vite.config.configFile);
  }

  onTestRunEnd(modules, unhandledErrors, reason) {
    const failures = [];
    const passed = [];
    for (const module of modules) {
      const file = path.relative(this.root, module.moduleId);
      const before = failures.length;
      for (const test of module.children.allTests()) {
        const result = test.result();
        if (result.state === "failed")
          failures.push({
            file,
            test: test.fullName,
            kind: kindOf(result.errors),
          });
        else if (result.state === "passed")
          passed.push({ file, test: test.fullName });
      }
      // Errors of the file or a describe block (an import, beforeAll, afterAll) belong to no test.
      const outside = [module, ...module.children.allSuites()].flatMap(
        (suite) => suite.errors(),
      );
      if (
        outside.length > 0 ||
        (module.state() === "failed" && failures.length === before)
      )
        failures.push({ file, test: "", kind: kindOf(outside) });
    }
    const directory = process.env.CHECK_FAILURES_DIR;
    mkdirSync(directory, { recursive: true });
    writeFileSync(
      path.join(directory, `vitest-${randomUUID()}.json`),
      JSON.stringify({
        config: this.config,
        failures,
        passed,
        notRun: [],
        // Errors that no file owns: a rerun of files cannot answer for them.
        errors: unhandledErrors.length + (reason === "interrupted" ? 1 : 0),
      }),
    );
  }
}
