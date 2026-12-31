#!/usr/bin/env bash
# One local run of the checks that should be green before a push. It mirrors the CI jobs for the backend,
# the frontend, the migrations, the website and the Android shell, in that order.
#
#   bash tools/check-all.sh --slot K [options]
#
# Three levels:
#   while working   --changed [BASE]: only what the change touches (see "Changed files" below)
#   before a push   no level flag: every stage below, the backend tests without coverage
#   release         --release: every stage plus the release gate, the backend tests with the coverage gate
# and --rerun-failed, which runs only the backend tests that failed in an earlier run.
#
# Stages (each can be skipped):
#   backend-tests   pytest --full in parallel on the disposable test database, slot K (tools/test-db-pool.sh), in the
#                   CI time zone (TZ=UTC); with --release also the CI coverage gate (--cov=sidekick --cov-fail-under=90).
#                   Every run records its failed tests for --rerun-failed in .cache/check-all/pytest (pytest's cache)
#   backend-static  ruff format --check, ruff check, pyright
#   policy          tools/check-version-sync.py, tools/third_party_notices.py --check and
#                   tools/check-migration-policy.py --all
#   ShellCheck      tools/shellcheck-ci.sh: the CI image of shellcheck (tools/ci-images.sh), severity warning, over every
#                   tracked shell script. Needs Docker
#   actionlint      tools/actionlint-ci.sh: the CI image of actionlint (tools/ci-images.sh) over every tracked workflow file
#                   (and the export overlay's copies), with the ShellCheck of that image on the run: blocks. Needs Docker
#   gitleaks        tools/gitleaks-ci.sh: the CI image of gitleaks (v8.24.3) over the full history, with the repo
#                   configuration and .gitleaksignore. Needs Docker. In the working repository the history is not what
#                   CI scans (the public repository starts from an export), so the published-tree stage scans the
#                   export instead and this stage says so; the published repository scans its own history here
#   frontend        build:mobile first (mobile-csp.test.ts reads the built page), prettier --check,
#                   eslint + tsc -b + vitest on React and a sample of the MCP App view tests on Preact (npm run check) with TZ=UTC,
#                   then the unit tests once more with TZ=America/Los_Angeles, as CI does
#   mcp-app         npm run build:mcp-app, the checked-in resource must equal the build, the same for the page of the
#                   browser workspace (build:web), then the Playwright tests of both (test:mcp-app, test:web) in the
#                   pinned Playwright image of CI (tools/playwright-docker.sh). Needs Docker
#   published-tree  tools/check-extra.sh: the public export (tools/export/export-repo.sh) built in a temporary directory
#                   and checked there as the published CI would: links and docs parity, lint, prettier, tsc, the builds, the
#                   documentation language parity, shellcheck, actionlint and gitleaks; it runs no unit or browser tests (the
#                   stages above have run them on the same code, and tsc finds an import of a file the export lacks). Not applicable (and
#                   skipped) in a checkout without the export tooling, i.e. the published repository itself
#   website         npm --prefix website test, then run build, then run check (the page, link, accessibility and
#                   price checks; the check script is skipped while website/package.json has none).
#                   Needs website/node_modules: npm --prefix website ci --ignore-scripts
#   android         build:mobile, cap sync android, gradlew ktlintCheck testDebugUnitTest lintDebug assembleRelease
#
# Release gate (only with --release; the rest of the release CI, in the order of .github/workflows/ci.yml):
#   contracts       the generated references and the tool types must equal the code: mcp.export_tool_reference --check,
#                   export_reference --check, frontend generate:tool-types --check, and the contract snapshots under
#                   contracts/ re-exported to a temporary file and compared (nothing in the working tree is rewritten).
#                   Runs after backend-static
#   coverage        the frontend coverage threshold (vitest --coverage, lines >= 91), after the frontend stage
#   mobile-audit    the Playwright mobile audit on the simulated MCP host, in the same Playwright image, after mcp-app
#   image-scan      tools/image-scan.sh: the API image built from this checkout (backend/Dockerfile), scanned with the
#                   pinned Trivy (tools/ci-images.sh) as the release workflow scans it before signing: OS packages and
#                   libraries, HIGH and CRITICAL findings that have a fix, for the platform of this machine. Needs Docker
#                   and, the first time, the network (the vulnerability database is cached). Runs before the drill
#   drill           tools/drill.sh all --local-images (selfhost and work, as the release workflow drills both): install, update, backup, destroy and restore of the
#                   self-hosted stack from two images built from this checkout, in a throw-away Compose project on random
#                   ports (about 8 minutes; it never touches a running instance). Needs Docker. Runs last
#   dependency-audit  what .github/workflows/audit.yml runs: pip-audit, npm audit (frontend and website, runtime
#                   dependencies, high and above) and OSV-Scanner on the Gradle lockfiles. Every part needs the
#                   network; one that cannot reach its host (or lacks its tool) prints a "SKIPPED: ..." line and the
#                   stage is reported as SKIPPED, never as ok, and with --strict as FAILED. Runs after gitleaks
#
# Changed files (--changed [BASE]): the working tree (staged, unstaged and untracked files) against the merge base of HEAD
# and BASE (default origin/main, else main). tools/select-checks.py makes the plan; its docstring has the rules. In short:
#   backend-tests   the test files that name a changed package (sidekick.<package>) or file, changed test files, and
#                   always the policy tests and the generated-contract test; the whole suite when conftest.py, the test
#                   fixtures, the migrations, sidekick/shared, pyproject.toml or uv.lock changed (it says why)
#   backend-static  ruff and pyright on the changed Python files only (everything when pyproject.toml, uv.lock or a
#                   ruff.toml changed)
#   frontend, mcp-app, android, website, published-tree, shellcheck, actionlint: the whole stage, only when a file it
#                   checks changed (android: frontend/android and the mobile build; shellcheck: a shell script).
#                   The frontend stage runs only the Vitest tests related to the changed files (and those that read repository
#                   files by path) when nothing but source and test files under frontend/src and frontend/tests changed
#   policy, gitleaks  for any change
# A stage the change does not touch is reported as "skipped  NAME (unchanged)". The release gate cannot be combined with
# --changed. The full run before a push still catches what the selection misses (a caller in another package).
#
# Flake guard (--changed only): a test that is new or has just changed is the one most likely to depend on timing, the time
# zone or the order of tests, yet it passes the one run it gets. So after the ordinary run, the backend test files and the
# Vitest files (frontend/tests) that the change adds or edits run N more times, 5 by default (--flake-runs N, 0 turns it off):
#   backend         pytest on those files with the same xdist workers and --dist loadgroup as the run before, in TZ=UTC. The
#                   backend has no random-order plugin, and none is added
#   frontend        npm test on those files once in TZ=UTC and once in the local time zone per round, and the MCP App
# A failure in any round fails the stage with the word "flaky": the test passed once and failed in a repeat. The backend
# nodeids stay in pytest's cache, so --rerun-failed finds them. The full run before a push is unchanged.
#
# Rerun of failed test files: a test that passes alone can fail when the machine is busy. When the Vitest runs of the frontend
# stage or the Playwright run of mcp-app fail, and nothing but test files failed (no lint or type error, no
# error outside a test, at most 10 files per run), the stage goes on with its other commands and the failed files, whole and
# once, run again at the end of the check, alone and with 2 workers. If they fail again the stage fails. If they pass, the
# stage is reported as RERUN, not ok, and every test that failed first is listed by name: the ones that failed an assertion
# apart from the ones that timed out, since an assertion that passes the second time may be a real race. The first run's
# output stays above, and its Playwright traces stay in frontend/test-results. Backend tests, coverage and the flake guard are
# never rerun, and --release reruns nothing: a failure in the release gate is a failure. The names of the tests that passed on
# rerun are the last lines of the output, after the time table.
#
# Integration run (--integrate [BASE]): --changed BASE, with the chains of stages that do not share a resource at the same
# time (--parallel; the groups are in PARALLEL_GROUPS below), without the second pass of the unit tests in the Los Angeles time
# zone, with a smoke set of the browser specs instead of all of them (SMOKE in frontend/playwright.mcp-app.config.ts: one or two
# specs per room, the approvals, the accessibility scan and the navigation, besides the specs that the change itself adds or
# edits, and the specs of the rooms whose source it changes or whose views import a changed file (ROOM_SPEC_PREFIXES in
# tools/select-checks.py; a file that more than two rooms or the shell draws runs one spec per room; the run logs each spec
# with its reason, and PW_EXTRA_SPECS from the environment is merged in, each spec once), without the perf measurements, without
# lint, formatting and ShellCheck of the export in the published-tree stage (the files that only the export has are still
# format-checked), with the backend selection narrowed for lines added to composition.py and the error codes
# (tools/select-checks.py --integration), and with eight pytest workers, six Vitest workers (two for the Preact sample), a third of
# the cores for Playwright and Gradle held to four tenths of them, so that the groups fit the cores together; all of that is in the full run, which runs nightly. No flake
# guard (--flake-runs 0: their authors have run it; the repeat runs belong to the level "while working"). The output of each
# group follows when all have finished. A failed stage does not stop the others, in its group or elsewhere (--parallel runs
# as --keep-going: no stage reads another's output, and the mobile bundle is built before the groups), so one run shows every
# failure. --parallel cannot be combined with --release or --rerun-failed. The run ends with the time per stage and the wall clock.
#
# Options:
#   --slot K              test database slot 1..20 for backend-tests (required unless that stage is skipped)
#   --changed [BASE]      only the checks that the change since BASE touches (above)
#   --flake-runs N        with --changed: how often the added or edited test files run again (default 5, 0 = never; above)
#   --rerun-failed        only the backend tests that failed in an earlier run (pytest --lf on its cache, limited to the
#                         files that hold them; tests deleted or renamed since are left out); with none saved it says so
#                         and exits 0. Every other stage is skipped
#   --workers N           pytest-xdist workers for backend-tests (default 10)
#   --parallel            the stages that do not share a resource run at the same time (see "Integration run")
#   --integrate [BASE]    the integration run: --changed [BASE] --parallel --flake-runs 0, and the second pass of the unit
#                         tests (the Los Angeles time zone), the browser specs outside the smoke set, the perf measurements and
#                         the lint, formatting and ShellCheck of the export are left to the full run
#   --skip-backend-tests  --skip-backend-static  --skip-policy  --skip-frontend  --skip-mcp-app
#   --skip-shellcheck     --skip-actionlint   --skip-gitleaks  --skip-published-tree   --skip-website   --skip-android
#   --release             also run the release-gate stages above (contracts, coverage, mobile-audit, dependency-audit,
#                         image-scan, drill), and rerun no failed test file; each has its own --skip-contracts, --skip-coverage,
#                         --skip-mobile-audit, --skip-audit, --skip-image-scan, --skip-drill
#   --strict              a missing Docker, website/node_modules or other tool fails the run (default: that stage prints
#                         a "SKIPPED: ..." line and is reported as SKIPPED, never as ok)
#   --keep-going          run the remaining stages after a failure (default: stop at the first failure; always with --parallel)
#   --dry-run             print the commands in order without running anything
#   -h, --help            show this text
#
# Safety: the only database this touches is the disposable test container on 127.0.0.1:55433, and only through
# tools/test-db-pool.sh, which refuses any other port and any other database name. It does not start, stop,
# deploy or read a running instance, and it never reads .env files.
#
# Not covered here, even with --release: the emulator test, the API image build and the Compose smoke test (they need
# an emulator or a container runtime that this script does not drive). CI runs those; see docs/maintainers/release.md.
# Before a release: run this with --release, then start ci.yml by hand in the public repository.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

# The Android environment file is named by SIDEKICK_ANDROID_ENV for tools/worktree-setup.sh. No stage here reads it, and
# the backend's Settings refuses any SIDEKICK_ variable it does not declare, so it must not reach the stages.
unset SIDEKICK_ANDROID_ENV

SLOT=""
WORKERS=10
WORKERS_SET=0
DRY_RUN=0
KEEP_GOING=0
SKIP_BACKEND_TESTS=0
SKIP_BACKEND_STATIC=0
SKIP_POLICY=0
SKIP_FRONTEND=0
SKIP_MCP_APP=0
SKIP_WEBSITE=0
SKIP_SHELLCHECK=0
SKIP_ACTIONLINT=0
SKIP_GITLEAKS=0
SKIP_PUBLISHED_TREE=0
SKIP_ANDROID=0
SKIP_CONTRACTS=0
SKIP_COVERAGE=0
SKIP_MOBILE_AUDIT=0
SKIP_AUDIT=0
SKIP_IMAGE_SCAN=0
SKIP_DRILL=0
RELEASE=0
STRICT=0
CHANGED=0
PARALLEL=0
INTEGRATE=0
CHANGED_BASE=""
RERUN_FAILED=0
FLAKE_RUNS=5
FLAKE_RUNS_SET=0
# pytest's cache for the backend tests: its lastfailed file is what --rerun-failed reads. Git ignores it, since pytest
# writes a .gitignore into it.
PYTEST_CACHE="$REPO_ROOT/.cache/check-all/pytest"

usage() {
  sed -n '2,/^[^#]/{/^#/p}' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

die() {
  echo "check-all: $*" >&2
  exit 2
}

while [ $# -gt 0 ]; do
  case "$1" in
    --slot)
      [ $# -ge 2 ] || die "--slot needs a value"
      SLOT="$2"
      shift 2
      ;;
    --workers)
      [ $# -ge 2 ] || die "--workers needs a value"
      WORKERS="$2"
      WORKERS_SET=1
      shift 2
      ;;
    --skip-backend-tests) SKIP_BACKEND_TESTS=1; shift ;;
    --skip-backend-static) SKIP_BACKEND_STATIC=1; shift ;;
    --skip-policy) SKIP_POLICY=1; shift ;;
    --skip-frontend) SKIP_FRONTEND=1; shift ;;
    --skip-mcp-app) SKIP_MCP_APP=1; shift ;;
    --skip-website) SKIP_WEBSITE=1; shift ;;
    --skip-shellcheck) SKIP_SHELLCHECK=1; shift ;;
    --skip-actionlint) SKIP_ACTIONLINT=1; shift ;;
    --skip-gitleaks) SKIP_GITLEAKS=1; shift ;;
    --skip-published-tree) SKIP_PUBLISHED_TREE=1; shift ;;
    --strict) STRICT=1; shift ;;
    --skip-android) SKIP_ANDROID=1; shift ;;
    --skip-contracts) SKIP_CONTRACTS=1; shift ;;
    --skip-coverage) SKIP_COVERAGE=1; shift ;;
    --skip-mobile-audit) SKIP_MOBILE_AUDIT=1; shift ;;
    --skip-audit) SKIP_AUDIT=1; shift ;;
    --skip-image-scan) SKIP_IMAGE_SCAN=1; shift ;;
    --skip-drill) SKIP_DRILL=1; shift ;;
    --release) RELEASE=1; shift ;;
    --parallel) PARALLEL=1; shift ;;
    --integrate)
      # The level for integrating several changes at once: what the change touches (--changed), the independent stages at the same time
      # (--parallel) and no repeat runs of the tests that the changes added (--flake-runs 0: their authors ran the guard).
      CHANGED=1
      PARALLEL=1
      INTEGRATE=1
      FLAKE_RUNS=0
      if [ $# -ge 2 ] && [ "${2#-}" = "$2" ]; then
        CHANGED_BASE="$2"
        shift
      fi
      shift
      ;;
    --changed)
      CHANGED=1
      if [ $# -ge 2 ] && [ "${2#-}" = "$2" ]; then
        CHANGED_BASE="$2"
        shift
      fi
      shift
      ;;
    --flake-runs)
      [ $# -ge 2 ] || die "--flake-runs needs a value"
      FLAKE_RUNS="$2"
      FLAKE_RUNS_SET=1
      shift 2
      ;;
    --rerun-failed) RERUN_FAILED=1; shift ;;
    --keep-going) KEEP_GOING=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h | --help)
      usage
      exit 0
      ;;
    *) die "unknown argument: $1 (see --help)" ;;
  esac
done

# The groups of the integration run share the machine: the backend tests take eight workers there, not ten.
if [ "$INTEGRATE" -eq 1 ] && [ "$WORKERS_SET" -eq 0 ]; then
  WORKERS=8
fi
[[ "$WORKERS" =~ ^[1-9][0-9]?$ ]] || die "--workers must be a number from 1 to 99"
[[ "$FLAKE_RUNS" =~ ^[0-9]{1,2}$ ]] || die "--flake-runs must be a number from 0 to 99"
if [ "$FLAKE_RUNS_SET" -eq 1 ] && [ "$CHANGED" -eq 0 ]; then
  die "--flake-runs belongs to --changed: the full run does not repeat tests"
fi
if [ "$CHANGED" -eq 1 ] && [ "$RELEASE" -eq 1 ]; then
  die "--changed and --release cannot be combined: the release gate checks everything"
fi
if [ "$PARALLEL" -eq 1 ] && { [ "$RELEASE" -eq 1 ] || [ "$RERUN_FAILED" -eq 1 ]; }; then
  die "--parallel cannot be combined with --release or --rerun-failed: they run in one fixed order"
fi
if [ "$RERUN_FAILED" -eq 1 ] && { [ "$CHANGED" -eq 1 ] || [ "$RELEASE" -eq 1 ]; }; then
  die "--rerun-failed cannot be combined with --changed or --release"
fi

# The plan of a --changed or --rerun-failed run: per stage a state (run, some, skip or rerun) and a reason, kept in
# PLAN_STATE_<stage> and PLAN_REASON_<stage> (dashes become underscores). A stage without a plan runs as a whole.
CHANGED_TESTS=()
CHANGED_RUFF=()
CHANGED_PYRIGHT=()
# The test files the change adds or edits, for the flake guard (repository-relative; Vitest paths without frontend/).
FLAKE_TESTS=()
FLAKE_VITEST=()
# The files for `vitest related` when the plan runs only part of the frontend stage (paths relative to frontend/).
FRONTEND_RELATED=()
# The MCP App Playwright specs that the change adds or edits, or whose room it changes (file names), and why (PLAYWRIGHT_WHY,
# same index): the integration run runs them besides its smoke set.
PLAYWRIGHT_EXTRA=()
PLAYWRIGHT_WHY=()
# Whether a file under website/ changed (the integration run builds the site only then).
WEBSITE_CHANGED=0

plan_set() {
  printf -v "PLAN_STATE_${1//-/_}" '%s' "$2"
  printf -v "PLAN_REASON_${1//-/_}" '%s' "$3"
}

plan_state() {
  local var="PLAN_STATE_${1//-/_}"
  printf '%s' "${!var:-run}"
}

plan_reason() {
  local var="PLAN_REASON_${1//-/_}"
  printf '%s' "${!var:-}"
}

# The failed backend tests that pytest's cache holds from earlier runs: the count on the first line, then the test files
# that hold them. A failure whose file or test function no longer exists (deleted or renamed) is left out: pytest would
# otherwise find none of the saved tests and run every test it collected.
saved_failures() {
  python3 -c 'import json, pathlib, re, sys
cache, backend = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
saved = json.loads(cache.read_text(encoding="utf-8")) if cache.is_file() else {}
files = {}
for nodeid in saved:
    name, _, test = nodeid.partition("::")
    file = backend / name
    if not file.is_file():
        continue
    function = re.sub(r"\[.*$", "", test.rsplit("::", 1)[-1])
    if function and not re.search(rf"\b(def|class) {re.escape(function)}\b", file.read_text(encoding="utf-8")):
        continue
    files[name] = files.get(name, 0) + 1
print(sum(files.values()))
for name in sorted(files):
    print(f"backend/{name}")' "$PYTEST_CACHE/v/cache/lastfailed" "$REPO_ROOT/backend"
}

SAVED_FAILURES=0
SAVED_FAILURE_FILES=()
if [ "$RERUN_FAILED" -eq 1 ]; then
  saved_output="$(saved_failures)" || die "cannot read $PYTEST_CACHE/v/cache/lastfailed"
  SAVED_FAILURES="${saved_output%%$'\n'*}"
  while IFS= read -r file; do
    [ -z "$file" ] || SAVED_FAILURE_FILES+=("$file")
  done < <(tail -n +2 <<<"$saved_output")
  if [ "$SAVED_FAILURES" -eq 0 ]; then
    echo "check-all: no failed backend tests saved from an earlier run, nothing to rerun"
    exit 0
  fi
  for stage in backend-static contracts policy shellcheck actionlint gitleaks dependency-audit frontend coverage \
    mcp-app mobile-audit published-tree website android image-scan drill; do
    plan_set "$stage" skip "--rerun-failed"
  done
  plan_set backend-tests rerun "$SAVED_FAILURES failed in an earlier run"
fi

if [ "$CHANGED" -eq 1 ]; then
  plan_args=()
  [ -z "$CHANGED_BASE" ] || plan_args=(--base "$CHANGED_BASE")
  [ "$INTEGRATE" -eq 0 ] || plan_args+=(--integration)
  plan_output="$(python3 tools/select-checks.py ${plan_args[@]+"${plan_args[@]}"})" || die "could not work out what changed"
  changed_count=0
  while IFS=$'\t' read -r kind first second third; do
    case "$kind" in
      base) echo "check-all: changes since $second (merge base ${first:0:12})" ;;
      changed)
        changed_count=$((changed_count + 1))
        [[ "$first" != website/* ]] || WEBSITE_CHANGED=1
        ;;
      stage) plan_set "$first" "$second" "$third" ;;
      test) CHANGED_TESTS+=("$first") ;;
      ruff) CHANGED_RUFF+=("$first") ;;
      pyright) CHANGED_PYRIGHT+=("$first") ;;
      flake-test) FLAKE_TESTS+=("$first") ;;
      flake-vitest) FLAKE_VITEST+=("${first#frontend/}") ;;
      vitest) FRONTEND_RELATED+=("$first") ;;
      playwright) PLAYWRIGHT_EXTRA+=("$first"); PLAYWRIGHT_WHY+=("$second") ;;
      note) [ "$INTEGRATE" -eq 0 ] || echo "check-all: $first" ;;
      *) die "unexpected line from tools/select-checks.py: $kind" ;;
    esac
  done <<<"$plan_output"
  # The integration run builds and checks the site only when the site itself changed. A change of the documents that it
  # renders is checked by the export check (dead links, the documents the site reads); the full run builds the site.
  if [ "$INTEGRATE" -eq 1 ] && [ "$(plan_state website)" = run ] && [ "$WEBSITE_CHANGED" -eq 0 ]; then
    plan_set website skip "only documents changed: the published-tree stage checks their links, the full run builds the site"
  fi
  echo "check-all: $changed_count changed files"
  for stage in backend-tests backend-static policy shellcheck actionlint gitleaks frontend mcp-app published-tree \
    website android; do
    printf '  %-15s %-5s %s\n' "$stage" "$(plan_state "$stage")" "$(plan_reason "$stage")"
  done
  if [ "$FLAKE_RUNS" -gt 0 ] && [ $((${#FLAKE_TESTS[@]} + ${#FLAKE_VITEST[@]})) -gt 0 ]; then
    echo "check-all: flake guard: $FLAKE_RUNS repeat runs of ${#FLAKE_TESTS[@]} backend and ${#FLAKE_VITEST[@]} Vitest" \
      "test files that the change adds or edits"
  fi
fi

if [ "$SKIP_BACKEND_TESTS" -eq 0 ] && [ "$(plan_state backend-tests)" != skip ]; then
  [ -n "$SLOT" ] || die "--slot K is required for backend-tests (or pass --skip-backend-tests)"
  [[ "$SLOT" =~ ^([1-9]|1[0-9]|20)$ ]] || die "--slot must be a number from 1 to 20 (the base database is never used)"
fi

# The release-gate stages only run with --release.
if [ "$RELEASE" -eq 0 ]; then
  SKIP_CONTRACTS=1
  SKIP_COVERAGE=1
  SKIP_MOBILE_AUDIT=1
  SKIP_AUDIT=1
  SKIP_IMAGE_SCAN=1
  SKIP_DRILL=1
fi

need() {
  if [ "$DRY_RUN" -eq 0 ] && ! command -v "$1" >/dev/null 2>&1; then
    die "missing tool: $1"
  fi
}

# Exit code a stage uses when an optional tool or the network is missing; run_stage turns it into SKIPPED (or FAILED with --strict).
RC_TOOL_MISSING=77
# Exit code of a stage whose added or edited test passed once and failed in a repeat run (the flake guard).
RC_FLAKY=78
# Exit code of a stage in which only test files failed: they run again at the end of the check, which decides the stage.
RC_RERUN=79
# The failure reports of this run, one directory per failed test command, "<stage>.<random>" (removed at the end).
RERUN_DIR="$REPO_ROOT/.cache/check-all/run-$$"
# Only when a test command failed is there anything to remove (and a PATH without rm still ends cleanly).
trap '[ ! -d "$RERUN_DIR" ] || rm -rf -- "$RERUN_DIR"' EXIT

# optional_tool TOOL INSTALL_HINT: ends the stage with RC_TOOL_MISSING when TOOL is not installed (not in --dry-run).
optional_tool() {
  if [ "$DRY_RUN" -eq 0 ] && ! command -v "$1" >/dev/null 2>&1; then
    echo "SKIPPED: $1 missing (install: $2)"
    exit "$RC_TOOL_MISSING"
  fi
}

# optional_deps DIR INSTALL_HINT: ends the stage with RC_TOOL_MISSING when DIR (installed dependencies) is absent.
optional_deps() {
  if [ "$DRY_RUN" -eq 0 ] && [ ! -d "$1" ]; then
    echo "SKIPPED: ${1%/node_modules} deps missing (install: $2)"
    exit "$RC_TOOL_MISSING"
  fi
}

# Every stage runs in its own subshell under `||`, where errexit is off. run therefore ends the stage itself
# when a command fails. run CMD...: prints the command and runs it unless --dry-run.
run() {
  printf '+ %s\n' "$*"
  if [ "$DRY_RUN" -eq 0 ]; then
    local began=$SECONDS rc=0 shown="$*"
    "$@" || rc=$?
    printf '  [%s s] %s\n' "$((SECONDS - began))" "${shown:0:90}"
    [ "$rc" -eq 0 ] || exit "$rc"
  fi
}

# run_tests TZ CMD...: a Vitest or Playwright command of a stage, in the time zone TZ ("" keeps the environment's). When
# only test files failed, the stage goes on and remembers it (PENDING); any other failure, and every failure with
# --release, ends the stage as `run` does.
PENDING=0
run_tests() {
  local zone="$1" dir rc=0
  shift
  [ -z "$zone" ] || set -- env "TZ=$zone" "$@"
  if [ "$DRY_RUN" -eq 1 ] || [ "$RELEASE" -eq 1 ]; then
    run "$@"
    return 0
  fi
  mkdir -p "$RERUN_DIR"
  # So that the reports of an interrupted run are no change of the next --changed run.
  echo '*' >"$RERUN_DIR/.gitignore"
  dir="$(mktemp -d "$RERUN_DIR/$STAGE_NAME.XXXXXX")"
  (
    export CHECK_FAILURES_DIR="$dir"
    run "$@"
  ) || rc=$?
  if [ "$rc" -eq 0 ]; then
    rm -rf -- "$dir"
    return 0
  fi
  if ! python3 tools/failed_tests.py plan "$dir" >"$dir/plan"; then
    rm -rf -- "$dir"
    exit "$rc"
  fi
  # What the rerun needs of this command's environment.
  printf '%s\n' "$zone" "${PW_SET:-}" "${PW_EXTRA_SPECS:-}" >"$dir/environment"
  PENDING=1
  echo "check-all: only test files failed; they run again at the end of the check"
}

# end_stage: the last command of a stage that uses run_tests.
end_stage() {
  [ "$PENDING" -eq 0 ] || exit "$RC_RERUN"
}

# flake_round LABEL ROUND CMD...: one repeat run of the flake guard. A failure ends the stage as flaky.
flake_round() {
  local label="$1" round="$2"
  shift 2
  printf '+ [flake guard %s/%s] %s\n' "$round" "$FLAKE_RUNS" "$*"
  if [ "$DRY_RUN" -eq 0 ]; then
    "$@" || {
      echo "check-all: flaky: $label failed in repeat run $round of $FLAKE_RUNS after the ordinary run passed" >&2
      exit "$RC_FLAKY"
    }
  fi
}

# The whole suite, the test files a --changed plan selected, or (--rerun-failed) the tests pytest's cache saved as failed.
# Fewer tests than workers get one worker each.
stage_backend_tests() {
  need uv
  need docker
  local workers="$WORKERS" count=0
  local -a targets=(backend/tests --full) coverage=()
  case "$(plan_state backend-tests)" in
    some)
      targets=("${CHANGED_TESTS[@]}" --full)
      count="${#CHANGED_TESTS[@]}"
      ;;
    rerun)
      targets=("${SAVED_FAILURE_FILES[@]}" --full --last-failed --last-failed-no-failures none)
      count="$SAVED_FAILURES"
      ;;
  esac
  # Every worker collects every selected file before it runs a test, so a small selection gets few workers: about three
  # files each, and never fewer than two. A rerun of failed tests gets a worker per test.
  if [ "$(plan_state backend-tests)" = some ]; then
    local wanted=$(((count + 2) / 3))
    [ "$wanted" -ge 2 ] || wanted=2
    [ "$wanted" -ge "$workers" ] || workers="$wanted"
  elif [ "$count" -gt 0 ] && [ "$count" -lt "$workers" ]; then
    workers="$count"
  fi
  # Coverage belongs to the release gate; before a push the suite runs without the tracing overhead.
  if [ "$RELEASE" -eq 1 ]; then
    coverage=(--cov=sidekick --cov-fail-under=90)
  fi
  run bash tools/test-db-pool.sh create "$SLOT"
  run bash tools/test-db-pool.sh workers "$SLOT" "$workers"
  echo "+ pool_env=\$(bash tools/test-db-pool.sh env $SLOT) && eval \"\$pool_env\""
  if [ "$DRY_RUN" -eq 0 ]; then
    # Assign first so that a failed `env` stops the run instead of falling back to another database.
    local pool_env
    pool_env="$(bash tools/test-db-pool.sh env "$SLOT")" || exit $?
    eval "$pool_env"
  fi
  # Python writes its compiled files to a directory outside the tree, even where the environment turns that off:
  # otherwise every worker and every child process of the tests compiles the sources again.
  export PYTHONDONTWRITEBYTECODE=""
  export PYTHONPYCACHEPREFIX="${PYTHONPYCACHEPREFIX:-/tmp/sidekick-pyc-$(id -u)}"
  if [ "$DRY_RUN" -eq 0 ]; then
    (umask 077 && mkdir -p "$PYTHONPYCACHEPREFIX") || true
    # Python runs what it finds there, so a link or a directory that another user made is not used.
    if [ -L "$PYTHONPYCACHEPREFIX" ] || [ ! -O "$PYTHONPYCACHEPREFIX" ]; then
      export PYTHONDONTWRITEBYTECODE=1 PYTHONPYCACHEPREFIX=""
    fi
  fi
  # The CI runner's zone is UTC; the owner's machine is not, and date handling that depends on the zone must show here.
  run env TZ=UTC uv run --project backend python -m pytest "${targets[@]}" -n "$workers" --dist loadgroup \
    --no-header -o "cache_dir=$PYTEST_CACHE" -rfE -W ignore ${coverage[@]+"${coverage[@]}"}
  # The changed test files again, as busy as the run above (the pool environment is still loaded). The failures stay in
  # pytest's cache, where --rerun-failed reads them.
  if [ "$FLAKE_RUNS" -gt 0 ] && [ "${#FLAKE_TESTS[@]}" -gt 0 ]; then
    local round
    for ((round = 1; round <= FLAKE_RUNS; round++)); do
      flake_round "backend tests" "$round" env TZ=UTC uv run --project backend python -m pytest "${FLAKE_TESTS[@]}" --full \
        -n "$workers" --dist loadgroup --no-header -o "cache_dir=$PYTEST_CACHE" -rfE -W ignore
    done
  fi
}

stage_backend_static() {
  need uv
  cd backend || exit 1
  if [ "$(plan_state backend-static)" = some ]; then
    local file
    local -a ruff_files=() pyright_files=()
    for file in "${CHANGED_RUFF[@]}"; do ruff_files+=("../$file"); done
    for file in ${CHANGED_PYRIGHT[@]+"${CHANGED_PYRIGHT[@]}"}; do pyright_files+=("../$file"); done
    # --force-exclude keeps the exclusions of the configuration for files named on the command line.
    run uv run ruff format --check --force-exclude "${ruff_files[@]}"
    run uv run ruff check --no-cache --force-exclude "${ruff_files[@]}"
    if [ "${#pyright_files[@]}" -gt 0 ]; then
      run uv run pyright "${pyright_files[@]}"
    else
      echo "pyright: no changed file under src/ or tools/workctl/"
    fi
    return 0
  fi
  run uv run ruff format --check . ../tools/workctl
  run uv run ruff check --no-cache . ../tools/workctl
  run uv run pyright
}

# check_snapshot MODULE FILE: re-exports the contract snapshot to a temporary file and compares it with the committed one,
# the same check as the CI step that regenerates the files and runs `git diff --exit-code -- contracts`, without
# rewriting anything in the working tree.
check_snapshot() {
  local module="$1" committed="$2" fresh
  printf '+ uv run --project backend python -m %s --output <temporary file>, then compare with %s\n' "$module" "$committed"
  if [ "$DRY_RUN" -eq 1 ]; then
    return 0
  fi
  fresh="$(mktemp)"
  if ! uv run --project backend python -m "$module" --output "$fresh"; then
    rm -f "$fresh"
    exit 1
  fi
  if ! cmp -s "$fresh" "$committed"; then
    rm -f "$fresh"
    echo "check-all: $committed is out of date; regenerate it with: uv run --project backend python -m $module --output $committed" >&2
    exit 1
  fi
  rm -f "$fresh"
}

stage_contracts() {
  need uv
  need npm
  check_snapshot sidekick.api.export_openapi contracts/openapi.generated.json
  check_snapshot sidekick.mcp.export_contract contracts/mcp-tools.generated.json
  check_snapshot sidekick.api.export_companion_contract contracts/companion-api.generated.json
  run uv run --project backend python -m sidekick.mcp.export_tool_reference --check
  run uv run --project backend python -m sidekick.export_reference --check
  run npm --prefix frontend run generate:tool-types -- --check
}

stage_policy() {
  need python3
  run python3 tools/check-version-sync.py
  run python3 tools/third_party_notices.py --check
  run python3 tools/check-migration-policy.py --all
}

# The CI shellcheck, actionlint and secrets jobs run these same scripts (tools/ci-images.sh pins the images). Without Docker they
# exit with RC_TOOL_MISSING after a SKIPPED line.
stage_shellcheck() {
  run bash tools/shellcheck-ci.sh
}

stage_actionlint() {
  run bash tools/actionlint-ci.sh
}

stage_gitleaks() {
  if [ "$DRY_RUN" -eq 0 ] && [ -d tools/export ]; then
    echo "not applicable: CI scans the published repository, so the published-tree stage scans the export"
    return 0
  fi
  run bash tools/gitleaks-ci.sh
}

# The mobile bundle (frontend/dist-mobile), built once per run: the frontend stage's mobile-csp.test.ts reads it and the
# android stage syncs it into the app. The marker (inside the output directory, which a rebuild empties) tells a stage that
# this run has built it from the sources that are still there. With --parallel the run builds it before the groups start, so
# that the two stages never rebuild it while the other one reads it.
build_mobile_bundle() {
  need npm
  if [ "$DRY_RUN" -eq 0 ] && [ -e "frontend/dist-mobile/.built-by-check-all-$$" ]; then
    echo "the mobile bundle was built earlier in this run"
    return 0
  fi
  run npm --prefix frontend run build:mobile
  [ "$DRY_RUN" -eq 1 ] || : >"frontend/dist-mobile/.built-by-check-all-$$"
}

stage_frontend() {
  need npm
  # mobile-csp.test.ts checks the built mobile page, so it is built first (as in CI), never read stale or missing.
  build_mobile_bundle
  # Formatting runs inside `npm run check`, beside lint, tsc and the unit tests.
  # The runner's zone is UTC; the same tests run again in a zone that differs from both UTC and the owner's.
  if [ "$(plan_state frontend)" = some ]; then
    # Only what the change touches: Vitest runs the tests related to the changed files (and those that read files by
    # path); lint, formatting and tsc -b still cover everything.
    run_tests UTC npm --prefix frontend run check -- --related "${FRONTEND_RELATED[@]}"
    if [ "$INTEGRATE" -eq 0 ]; then
      # Through a package script, which runs in frontend/: `npm exec` would stay here, find no tests and pass.
      run_tests America/Los_Angeles npm --prefix frontend run test:related -- "${FRONTEND_RELATED[@]}"
    fi
  else
    run_tests UTC npm --prefix frontend run check
    if [ "$INTEGRATE" -eq 0 ]; then
      run_tests America/Los_Angeles npm --prefix frontend test
    fi
  fi
  flake_guard_frontend
  end_stage
}

# The changed Vitest files again: per round in UTC and in the local zone.
flake_guard_frontend() {
  if [ "$FLAKE_RUNS" -eq 0 ] || [ "${#FLAKE_VITEST[@]}" -eq 0 ]; then
    return 0
  fi
  local round
  for ((round = 1; round <= FLAKE_RUNS; round++)); do
    flake_round "Vitest files" "$round" env TZ=UTC npm --prefix frontend test -- "${FLAKE_VITEST[@]}"
    flake_round "Vitest files (local time zone)" "$round" env -u TZ npm --prefix frontend test -- "${FLAKE_VITEST[@]}"
  done
}

# The CI frontend-unit job runs the unit tests with the coverage threshold after the mobile bundle is built.
stage_coverage() {
  need npm
  run npm --prefix frontend run build:mobile
  run env TZ=UTC npm --prefix frontend run test:coverage
}

# The extra specs of the integration run: the names that PW_EXTRA_SPECS already holds (set in the environment) and the ones the plan
# chose (PLAYWRIGHT_EXTRA, with the reason in PLAYWRIGHT_WHY). A spec counts once, by file name (a path counts as its name), and
# the first reason stays. Each one is logged with its reason, then the list is exported for the config.
merge_playwright_extra() {
  local -A seen=()
  local -a env_names=() candidates=() candidate_reasons=() names=() reasons=()
  local name i
  if [ -n "${PW_EXTRA_SPECS:-}" ]; then
    IFS=, read -r -a env_names <<<"$PW_EXTRA_SPECS"
  fi
  for name in "${env_names[@]}"; do
    candidates+=("$name")
    candidate_reasons+=("PW_EXTRA_SPECS")
  done
  for i in "${!PLAYWRIGHT_EXTRA[@]}"; do
    candidates+=("${PLAYWRIGHT_EXTRA[i]}")
    candidate_reasons+=("${PLAYWRIGHT_WHY[i]}")
  done
  for i in "${!candidates[@]}"; do
    name="${candidates[i]//[[:space:]]/}"
    name="${name##*/}"
    [ -n "$name" ] || continue
    if [ -z "${seen[$name]:-}" ]; then
      seen[$name]=1
      names+=("$name")
      reasons+=("${candidate_reasons[i]}")
    fi
  done
  if [ "${#names[@]}" -eq 0 ]; then
    echo "check-all: no extra Playwright specs for the integration run"
    return 0
  fi
  echo "check-all: ${#names[@]} extra Playwright specs for the integration run:"
  for i in "${!names[@]}"; do
    printf '  %s  %s\n' "${names[i]}" "${reasons[i]}"
  done
  PW_EXTRA_SPECS="$(IFS=,; echo "${names[*]}")"
  export PW_EXTRA_SPECS
}

stage_mcp_app() {
  need npm
  local resource="backend/src/sidekick/mcp/apps/sidekick.html" built="<temporary directory>"
  # The build goes to a directory of its own (MCP_APP_DIR, which vite.mcp-app.config.ts and the specs know), so that nothing
  # rewrites the checked-in resource while the unit tests of the frontend stage or the Playwright tests below read it.
  if [ "$DRY_RUN" -eq 0 ]; then
    built="$(mktemp -d)"
  fi
  run env MCP_APP_DIR="$built" npm --prefix frontend run build:mcp-app
  echo "+ the checked-in $resource must equal the build"
  if [ "$DRY_RUN" -eq 0 ]; then
    if ! cmp -s "$resource" "$built/sidekick.html"; then
      rm -rf -- "$built"
      echo "check-all: $resource is out of date; rebuild it with: npm --prefix frontend run build:mcp-app, and commit it" >&2
      exit 1
    fi
    rm -rf -- "$built"
  fi
  # The page of the browser workspace is checked in like the resource, and built from the same rooms.
  local page="backend/src/sidekick/web/static"
  if [ "$DRY_RUN" -eq 0 ]; then
    built="$(mktemp -d)"
  fi
  run env WEB_DIR="$built" npm --prefix frontend run build:web
  echo "+ the checked-in $page must equal the build"
  if [ "$DRY_RUN" -eq 0 ]; then
    if ! diff -r -q "$page" "$built" >/dev/null; then
      rm -rf -- "$built"
      echo "check-all: $page is out of date; rebuild it with: npm --prefix frontend run build:web, and commit it" >&2
      exit 1
    fi
    rm -rf -- "$built"
  fi
  # More workers than the config's default of six, which is the CI runner's: this machine has the cores (the integration run
  # shares them with the other groups: a third of them). The integration run runs the smoke set of the config and the
  # specs that the change adds or edits; the full run has every spec.
  local cores
  cores="$(nproc 2>/dev/null || echo 4)"
  if [ "$INTEGRATE" -eq 1 ]; then
    # With six browsers beside the other groups on twelve cores, tests timed out and ran again.
    export PW_WORKERS="${PW_WORKERS:-$((cores / 3 > 3 ? cores / 3 : 3))}"
    export PW_SET=integrate
    merge_playwright_extra
  else
    export PW_WORKERS="${PW_WORKERS:-$((cores / 2 > 6 ? cores / 2 : 6))}"
  fi
  run_tests "" bash tools/playwright-docker.sh npx playwright test --config playwright.mcp-app.config.ts
  run bash tools/playwright-docker.sh npx playwright test --config playwright.web.config.ts
  end_stage
}

# The mobile audit drives the checked-in MCP App resource in Chromium (the pinned Playwright image); CI writes its output
# under the runner temp directory.
stage_mobile_audit() {
  echo "+ MOBILE_AUDIT_OUT=<temporary directory>"
  if [ "$DRY_RUN" -eq 0 ]; then
    MOBILE_AUDIT_OUT="$(mktemp -d)"
    export MOBILE_AUDIT_OUT
  fi
  run bash tools/playwright-docker.sh npx playwright test --config playwright.mobile-audit.config.ts
}

# The public export, checked as its own CI would check it. Only the working repository has the export tooling.
stage_published_tree() {
  if [ "$DRY_RUN" -eq 0 ] && [ ! -f tools/check-extra.sh ]; then
    echo "not applicable: this checkout has no export tooling (it is the published tree)"
    return 0
  fi
  # The export is built, type-checked and scanned, but no test is run on it: the frontend, mcp-app and
  # backend-tests stages have run them on the same code (a test of this script keeps it so). The integration run does not
  # repeat lint, formatting or ShellCheck on it either: the frontend and shellcheck stages check the same files, and the
  # full run checks the export too.
  if [ "$INTEGRATE" -eq 1 ]; then
    run env CHECK_EXPORT_REPEATS=0 bash tools/check-extra.sh
  else
    run bash tools/check-extra.sh
  fi
}

# The website check script belongs to a separate piece of work; run it as soon as website/package.json declares it.
website_has_check_script() {
  [ "$DRY_RUN" -eq 1 ] && return 0
  node -e 'process.exit(JSON.parse(require("node:fs").readFileSync("website/package.json", "utf8")).scripts?.check ? 0 : 1)'
}

stage_website() {
  need npm
  optional_deps website/node_modules "npm --prefix website ci --ignore-scripts"
  run npm --prefix website test
  run npm --prefix website run build
  if website_has_check_script; then
    run npm --prefix website run check
  else
    echo "website: no check script in website/package.json yet, skipped"
  fi
}

# True (status 0) when a TCP connection to HOST:443 opens within a few seconds.
host_reachable() {
  python3 -c 'import socket, sys; socket.create_connection((sys.argv[1], 443), 4).close()' "$1" 2>/dev/null
}

AUDIT_SKIPPED=0
AUDIT_FAILED=0

# audit_step LABEL "TOOLS" "HOSTS" CMD...: runs one dependency audit. A missing tool or an unreachable host prints a
# SKIPPED line and marks the stage as only partly checked; a failing audit marks it failed, and the next one still runs.
audit_step() {
  local label="$1" tool host
  local -a tools hosts
  read -ra tools <<<"$2"
  read -ra hosts <<<"$3"
  shift 3
  echo "-- $label"
  if [ "$DRY_RUN" -eq 0 ]; then
    for tool in "${tools[@]}"; do
      if ! command -v "$tool" >/dev/null 2>&1; then
        echo "SKIPPED: $label: $tool missing"
        AUDIT_SKIPPED=1
        return 0
      fi
    done
    for host in "${hosts[@]}"; do
      if ! host_reachable "$host"; then
        echo "SKIPPED: $label needs the network: $host is unreachable"
        AUDIT_SKIPPED=1
        return 0
      fi
    done
  fi
  (run "$@") || AUDIT_FAILED=1
}

# The steps of .github/workflows/audit.yml. All of them need the network, so none can fail silently offline.
stage_dependency_audit() {
  need python3
  audit_step "pip-audit (backend, all locked dependency groups)" "uv uvx" "pypi.org files.pythonhosted.org" \
    bash .github/audit/pip-audit.sh
  audit_step "npm audit (frontend, runtime dependencies, high and above)" "npm" "registry.npmjs.org" \
    npm --prefix frontend audit --audit-level=high --omit=dev
  audit_step "npm audit (website, runtime dependencies, high and above)" "npm" "registry.npmjs.org" \
    npm --prefix website audit --audit-level=high --omit=dev
  # OSV-Scanner reads the published tree, as Scorecard and the public audit do: private tools never ship.
  local published="<temporary directory>"
  # A dry run only lists the commands: building the export takes a minute and the tests of the dry run ask for it ten times.
  if [ "$DRY_RUN" -eq 0 ]; then
    published="$(mktemp -d)"
    bash tools/export/export-repo.sh "$published/export" >/dev/null
  fi
  audit_step "OSV-Scanner (all published lockfiles, Gradle included)" "docker" "ghcr.io api.osv.dev" \
    bash .github/audit/osv-scan.sh "$published/export"
  [ "$DRY_RUN" -eq 1 ] || rm -rf "$published"
  if [ "$AUDIT_FAILED" -eq 1 ]; then
    exit 1
  fi
  if [ "$AUDIT_SKIPPED" -eq 1 ]; then
    exit "$RC_TOOL_MISSING"
  fi
}

# The scan the release workflow runs on the pushed image before it signs it, here on an image built from this checkout.
# Without Docker the script exits with RC_TOOL_MISSING after a SKIPPED line.
stage_image_scan() {
  run bash tools/image-scan.sh
}

# Install, update, backup, destroy and restore from two images built from this checkout. The drill picks random free
# ports (never a reserved one) and removes what it created.
stage_drill() {
  optional_tool docker "https://docs.docker.com/engine/install/"
  run bash tools/drill.sh all --local-images
}

stage_android() {
  need npm
  need java
  build_mobile_bundle
  cd frontend || exit 1
  run npx cap sync android
  cd android || exit 1
  # Gradle takes a worker per core by default; in the integration run it shares them with the other groups, as pytest
  # and Playwright do (four tenths of the cores).
  local -a limit=()
  if [ "$INTEGRATE" -eq 1 ]; then
    local cores
    cores="$(nproc 2>/dev/null || echo 4)"
    limit=("--max-workers=$((cores * 4 / 10 > 2 ? cores * 4 / 10 : 2))")
  fi
  run ./gradlew ${limit[@]+"${limit[@]}"} :app:ktlintCheck :app:testDebugUnitTest :app:lintDebug :app:assembleRelease :companion-core:ktlintCheck :companion-core:testDebugUnitTest :companion-core:lintDebug :attention:ktlintCheck :attention:testDebugUnitTest :attention:lintDebug :health:ktlintCheck :health:testDebugUnitTest :health:lintDebug :wear:ktlintCheck :wear:testDebugUnitTest :wear:lintDebug :wear:assembleRelease
}

RESULTS=()
# "NAME SECONDS" per stage that ran, printed after the summary (the summary lines themselves stay as they are).
TIMINGS=()
FAILED=0
# With --parallel, every stage writes its summary line and its time to a file here, because it runs in a group's subshell.
STAGE_DIR=""

# record NAME LINE: the summary line of a stage.
record() {
  RESULTS+=("$2")
  if [ -n "$STAGE_DIR" ]; then
    printf '%s\n' "$2" >"$STAGE_DIR/$1.result"
  fi
}

# record_time NAME SECONDS
record_time() {
  TIMINGS+=("$1 $2")
  if [ -n "$STAGE_DIR" ]; then
    printf '%s\n' "$2" >"$STAGE_DIR/$1.time"
  fi
}

# run_stage NAME SKIP_FLAG FUNCTION
run_stage() {
  local name="$1" skip="$2" func="$3"
  if [ "$skip" -eq 1 ]; then
    record "$name" "skipped  $name"
    return 0
  fi
  if [ "$(plan_state "$name")" = skip ]; then
    record "$name" "skipped  $name ($(plan_reason "$name"))"
    return 0
  fi
  if [ "$FAILED" -eq 1 ] && [ "$KEEP_GOING" -eq 0 ]; then
    record "$name" "not run  $name"
    return 0
  fi
  echo
  echo "===== $name ====="
  local rc=0 began=$SECONDS
  STAGE_NAME="$name"
  # The subshell keeps `eval` of the pool environment from leaking into the next stage.
  ("$func") || rc=$?
  record_time "$name" "$((SECONDS - began))"
  if [ "$rc" -eq 0 ]; then
    record "$name" "ok       $name"
  elif [ "$rc" -eq "$RC_TOOL_MISSING" ] && [ "$STRICT" -eq 0 ]; then
    record "$name" "SKIPPED  $name (a tool or the network was missing, so not fully checked; --strict makes this a failure)"
  elif [ "$rc" -eq "$RC_TOOL_MISSING" ]; then
    record "$name" "FAILED   $name (tool or network missing, --strict)"
    FAILED=1
  elif [ "$rc" -eq "$RC_RERUN" ]; then
    # Not FAILED yet: the stages after this one still run, and the rerun at the end decides.
    record "$name" "PENDING  $name"
  elif [ "$rc" -eq "$RC_FLAKY" ]; then
    record "$name" "FAILED   $name (flaky: a test that passed once failed in a repeat run)"
    FAILED=1
  else
    record "$name" "FAILED   $name (exit $rc)"
    FAILED=1
  fi
}

# The tests that failed first and passed in the rerun, "stage zone file > test", by how they failed.
PASSED_AFTER_ASSERTION=()
PASSED_AFTER_TIMEOUT=()

# rerun_files DIR: the failed files of one command again, with few workers. Status 0 when every test that failed or never
# ran has now passed. DIR is its report directory, as run_tests left it.
rerun_files() {
  local dir="$1" again="$1/rerun" rc=0 zone pw_set pw_extra kind config
  local -a fields files projects runner env_args=()
  { read -r zone; read -r pw_set; read -r pw_extra; } <"$dir/environment"
  [ -z "$zone" ] || env_args+=("TZ=$zone")
  [ -z "$pw_set" ] || env_args+=("PW_SET=$pw_set")
  [ -z "$pw_extra" ] || env_args+=("PW_EXTRA_SPECS=$pw_extra")
  while IFS=$'\t' read -r -a fields; do
    kind="${fields[0]}" config="${fields[1]}"
    files=("${fields[@]:2}")
    case "$config" in
      vite.config.ts) runner=(npm --prefix frontend test --) ;;
      vitest.mcp-app-preact.config.ts) runner=(npm --prefix frontend run test:mcp-app:preact --) ;;
      playwright.*)
        # Its own output directory: the traces of the first run stay. Without dependencies: only what failed runs.
        runner=(bash tools/playwright-docker.sh npx playwright test --config "$config" --no-deps)
        ;;
      *) echo "check-all: no rerun for $config"; return 1 ;;
    esac
    if [ "$kind" = project ]; then
      # A project that never started because an earlier one failed: its first run, not a second one.
      projects=("--project=${files[0]}")
      files=()
    else
      projects=()
    fi
    if [[ "$config" = playwright.* ]]; then
      files=("${projects[@]}" --output "test-results/rerun-$kind" "${files[@]}")
    fi
    (
      export CHECK_FAILURES_DIR="$again" VITEST_MAX_WORKERS=2 PW_WORKERS=2
      run env ${env_args[@]+"${env_args[@]}"} "${runner[@]}" "${files[@]}" </dev/null
    ) || rc=1
  done <"$dir/plan"
  # Every configuration named in the plan.
  while read -r config; do
    python3 tools/failed_tests.py verify "$dir" "$again" "$config" || rc=1
  done < <(cut -f2 "$dir/plan" | sort -u)
  return "$rc"
}

# rerun_failed_tests: after every stage, alone. Rewrites the summary line of each stage that had failed test files.
rerun_failed_tests() {
  local index name line dir ok kind test zone began config
  local timed_out asserted
  for index in "${!RESULTS[@]}"; do
    read -r _ name _ <<<"${RESULTS[index]}"
    [ -d "$RERUN_DIR" ] && compgen -G "$RERUN_DIR/$name.*" >/dev/null || continue
    echo
    echo "===== rerun of the failed test files: $name ====="
    ok=1 began=$SECONDS asserted=0 timed_out=0
    for dir in "$RERUN_DIR/$name".*; do
      if ! rerun_files "$dir"; then
        ok=0
        continue
      fi
      zone="$(head -n 1 "$dir/environment")"
      while read -r config; do
        while IFS=$'\t' read -r kind test; do
          [ -n "$kind" ] || continue
          line="$name${zone:+ TZ=$zone}: $test"
          if [ "$kind" = timeout ]; then
            PASSED_AFTER_TIMEOUT+=("$line")
            timed_out=$((timed_out + 1))
          else
            PASSED_AFTER_ASSERTION+=("$line")
            asserted=$((asserted + 1))
          fi
        done < <(python3 tools/failed_tests.py describe "$dir" "$config")
      done < <(cut -f2 "$dir/plan" | sort -u)
    done
    TIMINGS+=("rerun-$name $((SECONDS - began))")
    if [ "$ok" -eq 0 ]; then
      # A stage that had already failed for another reason keeps that line.
      [[ "${RESULTS[index]}" = FAILED* ]] || RESULTS[index]="FAILED   $name (test files failed again in the rerun)"
      FAILED=1
    elif [[ "${RESULTS[index]}" = PENDING* ]]; then
      RESULTS[index]="RERUN    $name (passed on rerun: $asserted failed an assertion first, $timed_out timed out; listed at the end)"
    fi
  done
  # A pending stage without reports cannot be shown to have passed.
  for index in "${!RESULTS[@]}"; do
    case "${RESULTS[index]}" in
      PENDING*)
        RESULTS[index]="FAILED  ${RESULTS[index]#PENDING} (the rerun did not happen)"
        FAILED=1
        ;;
    esac
  done
}

passed_on_rerun_list() {
  [ $((${#PASSED_AFTER_ASSERTION[@]} + ${#PASSED_AFTER_TIMEOUT[@]})) -gt 0 ] || return 0
  echo
  echo "===== failed in the first run, passed on rerun (the first output is above) ====="
  if [ "${#PASSED_AFTER_ASSERTION[@]}" -gt 0 ]; then
    echo "failed an assertion first (a pass the second time does not rule out a race):"
    printf '  %s\n' "${PASSED_AFTER_ASSERTION[@]}"
  fi
  if [ "${#PASSED_AFTER_TIMEOUT[@]}" -gt 0 ]; then
    echo "timed out first:"
    printf '  %s\n' "${PASSED_AFTER_TIMEOUT[@]}"
  fi
}

# The stages in the order of the summary, and the run_stage call of each.
STAGE_ORDER=(backend-tests backend-static contracts policy shellcheck actionlint gitleaks dependency-audit frontend
  coverage mcp-app mobile-audit published-tree website android image-scan drill)

run_named() {
  case "$1" in
    backend-tests) run_stage backend-tests "$SKIP_BACKEND_TESTS" stage_backend_tests ;;
    backend-static) run_stage backend-static "$SKIP_BACKEND_STATIC" stage_backend_static ;;
    contracts) run_stage contracts "$SKIP_CONTRACTS" stage_contracts ;;
    policy) run_stage policy "$SKIP_POLICY" stage_policy ;;
    shellcheck) run_stage shellcheck "$SKIP_SHELLCHECK" stage_shellcheck ;;
    actionlint) run_stage actionlint "$SKIP_ACTIONLINT" stage_actionlint ;;
    gitleaks) run_stage gitleaks "$SKIP_GITLEAKS" stage_gitleaks ;;
    dependency-audit) run_stage dependency-audit "$SKIP_AUDIT" stage_dependency_audit ;;
    frontend) run_stage frontend "$SKIP_FRONTEND" stage_frontend ;;
    coverage) run_stage coverage "$SKIP_COVERAGE" stage_coverage ;;
    mcp-app) run_stage mcp-app "$SKIP_MCP_APP" stage_mcp_app ;;
    mobile-audit) run_stage mobile-audit "$SKIP_MOBILE_AUDIT" stage_mobile_audit ;;
    published-tree) run_stage published-tree "$SKIP_PUBLISHED_TREE" stage_published_tree ;;
    website) run_stage website "$SKIP_WEBSITE" stage_website ;;
    android) run_stage android "$SKIP_ANDROID" stage_android ;;
    image-scan) run_stage image-scan "$SKIP_IMAGE_SCAN" stage_image_scan ;;
    drill) run_stage drill "$SKIP_DRILL" stage_drill ;;
  esac
}

# The groups of --parallel: stages in a group run one after another, the groups at the same time. The heavy stages keep
# several cores busy each (the backend tests eight workers, the frontend checks their unit tests six, Gradle and the browser
# specs as many), and tests with timeouts fail when the machine is oversubscribed: three heavy runs at once took longer than
# one after the other. So there are two chains of heavy stages that together fill the cores, and the export check, the static
# checks, the linters in Docker and the policy checks (little work each) beside them. The workers are counted to fit:
# 8 for pytest, 6 for Vitest (VITEST_MAX_WORKERS), 8 for Playwright (PW_WORKERS). The mobile bundle that the frontend and
# android stages read is built once before the groups start. A stage that fails ends only its own group (every group runs
# to the end).
PARALLEL_GROUPS=(
  "backend-tests android"
  "frontend mcp-app website"
  "published-tree backend-static policy shellcheck actionlint gitleaks"
)

if [ "$PARALLEL" -eq 1 ] && [ "$DRY_RUN" -eq 0 ]; then
  STAGE_DIR="$(mktemp -d "${TMPDIR:-/tmp}/check-all-stages.XXXXXX")"
  export VITEST_MAX_WORKERS="${VITEST_MAX_WORKERS:-6}"
  # The mobile bundle, once, before the frontend and android stages read it at the same time.
  if { [ "$SKIP_FRONTEND" -eq 0 ] && [ "$(plan_state frontend)" != skip ]; } ||
    { [ "$SKIP_ANDROID" -eq 0 ] && [ "$(plan_state android)" != skip ]; }; then
    echo "===== mobile bundle ====="
    bundle_began=$SECONDS
    (build_mobile_bundle) || echo "check-all: the mobile bundle did not build; the stages that read it will say so"
    echo "check-all: mobile bundle: $((SECONDS - bundle_began)) s"
  fi
  group_pids=()
  group_index=0
  for group in "${PARALLEL_GROUPS[@]}"; do
    group_index=$((group_index + 1))
    (
      # A failed stage does not stop the rest of its group: none of them reads another's output.
      KEEP_GOING=1
      for name in $group; do run_named "$name"; done
    ) >"$STAGE_DIR/group-$group_index.log" 2>&1 &
    group_pids+=($!)
  done
  echo "check-all: ${#PARALLEL_GROUPS[@]} groups of stages run at the same time; their output follows, group by group"
  # A group that exits non-zero has failed a stage outside record's reach: its status counts as a failure too.
  group_failed=0
  for pid in "${group_pids[@]}"; do
    wait "$pid" || group_failed=1
  done
  group_index=0
  for group in "${PARALLEL_GROUPS[@]}"; do
    group_index=$((group_index + 1))
    echo
    echo "################ group $group_index: $group"
    cat "$STAGE_DIR/group-$group_index.log"
  done
  RESULTS=()
  TIMINGS=()
  for name in "${STAGE_ORDER[@]}"; do
    if [ -f "$STAGE_DIR/$name.result" ]; then
      RESULTS+=("$(<"$STAGE_DIR/$name.result")")
    else
      # The stages of the release gate and the dependency audit belong to no group: --parallel cannot run with --release.
      case "$name" in
        contracts | dependency-audit | coverage | mobile-audit | image-scan | drill) RESULTS+=("skipped  $name") ;;
      esac
    fi
    [ ! -f "$STAGE_DIR/$name.time" ] || TIMINGS+=("$name $(<"$STAGE_DIR/$name.time")")
  done
  for line in "${RESULTS[@]}"; do
    case "$line" in FAILED*) FAILED=1 ;; esac
  done
  if [ "$group_failed" -eq 1 ]; then
    FAILED=1
  fi
  rm -rf -- "$STAGE_DIR"
  STAGE_DIR=""
else
  for name in "${STAGE_ORDER[@]}"; do run_named "$name"; done
fi
rerun_failed_tests

echo
if [ "$DRY_RUN" -eq 1 ]; then
  echo "===== summary (dry run, nothing was executed) ====="
else
  echo "===== summary ====="
fi
printf '%s\n' "${RESULTS[@]}"
if [ "${#TIMINGS[@]}" -gt 0 ]; then
  echo
  echo "===== time per stage (the [N s] lines above give the time per command) ====="
  total=0
  for entry in "${TIMINGS[@]}"; do
    printf '%5s s  %s\n' "${entry##* }" "${entry% *}"
    total=$((total + ${entry##* }))
  done
  if [ "$PARALLEL" -eq 1 ]; then
    printf '%5s s  sum of the stages\n' "$total"
  fi
  printf '%5s s  wall clock\n' "$SECONDS"
fi
# Last: whoever reads only the end of the output sees which tests passed only on rerun.
passed_on_rerun_list
exit "$FAILED"
