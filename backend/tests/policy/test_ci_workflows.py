"""CI keeps one checkout pin, shellcheck covers every script and the policy tests run on their own.

Every workflow directory that exists in this checkout is checked.
"""

import re
from fnmatch import fnmatch
from pathlib import Path
from typing import cast

import pytest
import yaml

pytestmark = pytest.mark.policy

ROOT = Path(__file__).resolve().parents[3]
WORKFLOW_DIRS = [
    directory
    for directory in (
        ROOT / ".github" / "workflows",
        *ROOT.glob("tools/*/overlay/.github/workflows"),
    )
    if directory.is_dir()
]
CI_FILES = [directory / "ci.yml" for directory in WORKFLOW_DIRS]
CHECKOUT = re.compile(r"uses:\s*actions/checkout@(\S+)\s*(?:#\s*(\S+))?")


def _steps(ci: Path, job: str) -> list[dict[str, object]]:
    return yaml.safe_load(ci.read_text(encoding="utf-8"))["jobs"][job]["steps"]


def test_the_workflow_directories_are_found() -> None:
    assert WORKFLOW_DIRS


def test_every_workflow_pins_the_same_checkout() -> None:
    pins = {
        (match[1], match[2])
        for directory in WORKFLOW_DIRS
        for workflow in directory.glob("*.yml")
        for match in CHECKOUT.finditer(workflow.read_text(encoding="utf-8"))
    }
    assert len(pins) == 1, pins
    (sha, _version), *_ = pins
    assert re.fullmatch(r"[0-9a-f]{40}", sha), "checkout is pinned to a full commit sha"


SHELLCHECK_SCRIPT = ROOT / "tools" / "shellcheck-ci.sh"


@pytest.mark.parametrize("ci", CI_FILES, ids=lambda path: str(path.relative_to(ROOT)))
def test_the_shellcheck_job_runs_the_shared_script(ci: Path) -> None:
    script = "\n".join(str(step.get("run", "")) for step in _steps(ci, "shellcheck"))
    assert "bash tools/shellcheck-ci.sh" in script


def test_shellcheck_covers_every_tracked_shell_script() -> None:
    script = SHELLCHECK_SCRIPT.read_text(encoding="utf-8")
    assert "git ls-files" in script, "the file list comes from git, not from a hand-kept list"
    assert "*.sh) ;;" in script, "files with the .sh extension are covered"
    assert "#!" in script, "extensionless scripts are found by their shebang"
    assert "--severity=warning" in script


ACTIONLINT_SCRIPT = ROOT / "tools" / "actionlint-ci.sh"


@pytest.mark.parametrize("ci", CI_FILES, ids=lambda path: str(path.relative_to(ROOT)))
def test_the_actionlint_job_runs_the_shared_script(ci: Path) -> None:
    script = "\n".join(str(step.get("run", "")) for step in _steps(ci, "actionlint"))
    assert "bash tools/actionlint-ci.sh" in script


def test_actionlint_covers_every_tracked_workflow_offline_and_read_only() -> None:
    script = ACTIONLINT_SCRIPT.read_text(encoding="utf-8")
    assert "git ls-files" in script, "the file list comes from git, not from a hand-kept list"
    assert ":(glob).github/workflows/*.yml" in script
    assert "tools/*/overlay/.github/workflows/*.yml" in script, "the export overlay's copies too"
    assert "--network none" in script and "--read-only" in script and "/mnt:ro" in script
    assert "-shellcheck=" not in script and "-ignore" not in script, "no rule is turned off"


def _jobs(ci: Path) -> dict[str, dict[str, object]]:
    return yaml.safe_load(ci.read_text(encoding="utf-8"))["jobs"]


def _inputs(ci: Path, job: str, action: str) -> list[dict[str, str]]:
    return [
        cast(dict[str, str], step["with"])
        for step in _steps(ci, job)
        if str(step.get("uses", "")).startswith(action)
    ]


def _runs(ci: Path, job: str) -> list[str]:
    return [str(step.get("run", "")).strip() for step in _steps(ci, job)]


def _all_runs(ci: Path) -> list[tuple[str, str]]:
    return [
        (job, run) for job in _jobs(ci) if "uses" not in _jobs(ci)[job] for run in _runs(ci, job)
    ]


def _shards(ci: Path, job: str) -> None:
    """The job is a matrix of shards 1..N that all run, whatever the others do."""

    strategy = cast(dict[str, object], _jobs(ci)[job]["strategy"])
    assert strategy["fail-fast"] is False
    matrix = cast(dict[str, list[int]], strategy["matrix"])
    assert set(matrix) == {"shard"}
    assert matrix["shard"] == list(range(1, len(matrix["shard"]) + 1))
    assert len(matrix["shard"]) > 1


SHARD = "${{ matrix.shard }}/${{ strategy.job-total }}"


@pytest.mark.parametrize("ci", CI_FILES, ids=lambda path: str(path.relative_to(ROOT)))
def test_the_policy_tests_run_as_their_own_step_and_not_in_the_main_run(ci: Path) -> None:
    pytest_runs = [(job, run) for job, run in _all_runs(ci) if "uv run pytest" in run]
    main = [(job, run) for job, run in pytest_runs if "--cov=sidekick" in run]
    policy = [run for _, run in pytest_runs if run.endswith("-m policy")]
    performance = [run for _, run in pytest_runs if run.endswith("-m performance")]
    assert [job for job, _ in main] == ["backend-tests"]
    assert '-m "not policy and not performance"' in main[0][1]
    assert len(policy) == 1
    # Wall-clock bounds run serially on their own, so parallel workers cannot inflate them.
    assert len(performance) == 1 and "-n " not in performance[0]
    assert len(pytest_runs) == 3, "no test runs twice"


@pytest.mark.parametrize("ci", CI_FILES, ids=lambda path: str(path.relative_to(ROOT)))
def test_the_backend_shards_are_the_whole_suite_and_share_one_coverage_threshold(ci: Path) -> None:
    _shards(ci, "backend-tests")
    (main,) = [run for run in _runs(ci, "backend-tests") if "uv run pytest" in run]
    assert f'--shard "{SHARD}"' in main and "--dist loadgroup" in main and "--full" in main
    # One shard covers only a part, so the threshold belongs to the job that has all of them.
    assert "--cov-fail-under" not in main
    # A shard that is skipped, or whose failure is let through, leaves tests out of a green run.
    tests = _jobs(ci)["backend-tests"]
    for part in [tests, *_steps(ci, "backend-tests")]:
        assert "if" not in part and "continue-on-error" not in part
    # The data of every shard must be among what backend-coverage fetches.
    (upload,) = _inputs(ci, "backend-tests", "actions/upload-artifact@")
    (download,) = _inputs(ci, "backend-coverage", "actions/download-artifact@")
    assert "${{ matrix.shard }}" in upload["name"]
    assert fnmatch(upload["name"], download["pattern"])
    assert download["merge-multiple"] is True
    assert _jobs(ci)["backend-coverage"]["needs"] == "backend-tests"
    assert "if" not in _jobs(ci)["backend-coverage"]
    runs = _runs(ci, "backend-coverage")
    assert any("coverage combine" in run for run in runs)
    assert any("coverage report" in run and "--fail-under=90" in run for run in runs)


@pytest.mark.parametrize("ci", CI_FILES, ids=lambda path: str(path.relative_to(ROOT)))
def test_every_browser_project_runs_exactly_once(ci: Path) -> None:
    """Playwright runs a dependency in full in every shard, so "perf" runs apart, without them."""

    _shards(ci, "mcp-app-browser")
    browser = [run for _, run in _all_runs(ci) if "playwright.mcp-app.config.ts" in run]
    command = (
        "bash tools/playwright-docker.sh npx playwright test --config playwright.mcp-app.config.ts"
    )
    assert sorted(browser) == sorted(
        [f"{command} --project=main --shard={SHARD}", f"{command} --project=perf --no-deps"]
    )
    config = (ROOT / "frontend" / "playwright.mcp-app.config.ts").read_text(encoding="utf-8")
    assert set(re.findall(r'\bname: "([\w-]+)"', config)) == {"main", "perf"}, (
        "a new project needs a job"
    )


@pytest.mark.parametrize("ci", CI_FILES, ids=lambda path: str(path.relative_to(ROOT)))
def test_ci_runs_on_main_pushes_as_a_release_gate_or_on_demand(ci: Path) -> None:
    """CI runs on a push to main, as a release gate and on demand, never on a pull request."""

    workflow = yaml.safe_load(ci.read_text(encoding="utf-8"))
    assert set(workflow[True]) == {"push", "workflow_dispatch", "workflow_call"}
    assert workflow[True]["push"] == {"branches": ["main"]}
    assert "changes" not in workflow["jobs"], "there is no change filter without pull requests"
    assert "paths-filter" not in ci.read_text(encoding="utf-8")
    audit = workflow["jobs"]["dependency-audit"]
    assert audit["if"] == "${{ github.event_name != 'push' }}", "the audit is for a release"


# The CI of the public copy is a second file that must stay the same workflow as this one.
# Only these differences are intended: each concerns a file that the public copy does not
# contain (tests/ops and the production Compose files are the maintainer's own deployment tooling).
SOURCE_ONLY_JOBS = {"compose-smoke"}
SOURCE_ONLY_RUN_FLAGS = (" --ignore=tests/ops",)
SOURCE_CI = ROOT / ".github" / "workflows" / "ci.yml"
OVERLAY_CI = ROOT / "tools" / "export" / "overlay" / ".github" / "workflows" / "ci.yml"


def _normalized_source_run(run: str) -> str:
    for flag in SOURCE_ONLY_RUN_FLAGS:
        run = run.replace(flag, "")
    return run


def _normalized_source_job(job: object) -> object:
    assert isinstance(job, dict)
    steps = [
        {
            key: _normalized_source_run(value) if key == "run" else value
            for key, value in step.items()
        }
        for step in job.get("steps", [])
    ]
    return {**job, **({"steps": steps} if "steps" in job else {})}


@pytest.mark.skipif(
    not (SOURCE_CI.is_file() and OVERLAY_CI.is_file()),
    reason="the overlay exists only in the working repository",
)
def test_the_published_ci_differs_from_the_source_ci_only_in_the_listed_ways() -> None:
    source = yaml.safe_load(SOURCE_CI.read_text(encoding="utf-8"))
    overlay = yaml.safe_load(OVERLAY_CI.read_text(encoding="utf-8"))
    assert {key: value for key, value in source.items() if key != "jobs"} == {
        key: value for key, value in overlay.items() if key != "jobs"
    }, "the workflow name, triggers, permissions and env must match"
    assert set(source["jobs"]) - set(overlay["jobs"]) == SOURCE_ONLY_JOBS
    assert set(overlay["jobs"]) <= set(source["jobs"]), "the published CI has no jobs of its own"
    for name, job in overlay["jobs"].items():
        assert _normalized_source_job(source["jobs"][name]) == job, (
            f"job {name} drifted between source and overlay"
        )
