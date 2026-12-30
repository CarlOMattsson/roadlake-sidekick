#!/usr/bin/env python3
"""The failed tests of one Vitest or Playwright run, for the rerun that tools/check-all.sh does at its end.

The reporters in frontend/scripts write one JSON file per run into a directory:
{"config": NAME, "failures": [{file, test, kind}], "passed": [{file, test}], "notRun": [{file, test, project}],
"errors": N}. frontend/scripts/check.mjs adds `failed-steps`, one failed step per line: `vitest:CONFIG` for a test step
and `other:NAME` for any other.

  plan DIR                  may the failed files run again? Prints, tab separated, `files CONFIG FILE...` and
                            `project CONFIG NAME` (a project that never started). Exit 1 with the reason when the failure
                            is not just a few test files: that failure is final.
  verify DIR RERUN CONFIG   did every test that failed or never ran in DIR pass in RERUN? Exit 1 with what did not.
  describe DIR CONFIG       `kind<TAB>file > test` for every failure in DIR.

Everything that cannot be read or accounted for counts as a failure.
"""

import json
import sys
from pathlib import Path
from typing import Any

#: More failed files than this in one run is a fault, not a busy machine: nothing runs again.
MAX_FILES = 10

Report = dict[str, Any]


class NotRerunnable(Exception):
    """The failure is final; the message says why."""


def load(directory: Path) -> list[Report]:
    return [
        json.loads(path.read_text(encoding="utf-8"))
        for path in sorted(directory.glob("*.json"))
    ]


def plan(directory: Path) -> list[str]:
    reports = load(directory)
    steps = directory / "failed-steps"
    if steps.is_file():
        for step in steps.read_text(encoding="utf-8").splitlines():
            kind, _, name = step.partition(":")
            if kind != "vitest":
                raise NotRerunnable(f"{name} failed, and that is not a test file")
            if not any(r["config"] == name and r["failures"] for r in reports):
                raise NotRerunnable(
                    f"the run of {name} failed without naming a failed test file"
                )
    if any(report["errors"] for report in reports):
        raise NotRerunnable("there were errors outside the test files")
    failed = sorted({(r["config"], f["file"]) for r in reports for f in r["failures"]})
    if not failed:
        raise NotRerunnable("no failed test file was reported")
    if len(failed) > MAX_FILES:
        raise NotRerunnable(f"{len(failed)} test files failed (more than {MAX_FILES})")
    lines = []
    for config in sorted({config for config, _ in failed}):
        files = [file for name, file in failed if name == config]
        lines.append("\t".join(["files", config, *files]))
        projects = {
            t["project"] for r in reports if r["config"] == config for t in r["notRun"]
        }
        # "" is a test of a project that had started: only the rerun of its file answers for it.
        projects.discard("")
        lines.extend(f"project\t{config}\t{project}" for project in sorted(projects))
    return lines


def verify(directory: Path, rerun: Path, config: str) -> list[str]:
    """The tests of `config` that the rerun does not show to have passed."""

    again = [report for report in load(rerun) if report["config"] == config]
    if not again:
        return ["the rerun wrote no report"]
    if any(report["errors"] for report in again):
        return ["the rerun had errors outside the test files"]
    failed_again = {t["file"] for report in again for t in report["failures"]}
    passed = {(t["file"], t["test"]) for report in again for t in report["passed"]}
    passed_files = {file for file, _ in passed}
    missing = []
    for report in load(directory):
        if report["config"] != config:
            continue
        for test in [*report["failures"], *report["notRun"]]:
            file, name = test["file"], test["test"]
            # An error that belongs to the file as a whole has no test name.
            ok = (file, name) in passed if name else file in passed_files
            if not ok or file in failed_again:
                missing.append(f"{file} > {name}" if name else file)
    return missing


def describe(directory: Path, config: str) -> list[str]:
    return [
        f"{f['kind']}\t{f['file']} > {f['test'] or '(the file itself)'}"
        for report in load(directory)
        if report["config"] == config
        for f in report["failures"]
    ]


def main(argv: list[str]) -> int:
    try:
        command, directory = argv[0], Path(argv[1])
        if command == "plan":
            print("\n".join(plan(directory)))
        elif command == "verify":
            missing = verify(directory, Path(argv[2]), argv[3])
            if missing:
                print("check-all: not passed in the rerun: " + "; ".join(missing))
                return 1
        elif command == "describe":
            print("\n".join(describe(directory, argv[2])))
        else:
            raise ValueError(f"unknown command: {command}")
    except NotRerunnable as reason:
        print(f"check-all: no rerun: {reason}", file=sys.stderr)
        return 1
    except (IndexError, KeyError, OSError, ValueError) as error:
        print(f"check-all: cannot read the failure report: {error}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
