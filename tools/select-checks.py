#!/usr/bin/env python3
"""Which local checks a change touches: the plan behind `tools/check-all.sh --changed [BASE]`.

The changed files are what differs between the working tree (staged, unstaged and untracked files)
and the merge base of HEAD with BASE (default: origin/main, else main). For each stage of
check-all.sh the plan says `run` (the whole stage), `some` (only the files listed after it) or
`skip` (nothing it checks changed).

Backend tests are chosen by a simple rule that errs towards running more, never by tracing every
import: the full gate before a push is what catches the rest.

- A change to what every test depends on runs the whole suite: backend/pyproject.toml and uv.lock,
  the migrations, sidekick/shared/, sidekick/__init__.py and composition.py, the test database
  setup, and the files at the top of backend/tests (conftest.py, db.py and the other helpers there)
  and in backend/tests/fixtures/.
- With --integration (check-all.sh --integrate), two files that nearly every feature adds to do not run the
  whole suite while the change only adds lines to them: composition.py (a new service is wired) and
  shared/errors/core.py (a new error code). Each then selects the test files that name it and
  backend/tests/contract, which walks the routes and tools of the composed application; the packages the
  change wires or raises errors in select their own tests. A changed or removed line runs the whole
  suite, as without --integration. The full run and the published CI run everything.
- A file under backend/src/sidekick/<package>/ selects the test files that name its module
  (`sidekick.<package>.<module>`, the path of the file, or a test file named `test_<module>*.py`). When
  no test does, it selects the test files that name `sidekick.<package>` (an import or a patch target) or
  the path `sidekick/<package>/`. A module that only a package-level import reaches is thereby left to
  the full run.
- A file under sidekick/shared/ is used by other packages. It selects the test files that name it (else
  its part, `sidekick.shared.<part>`) and, for every source file that imports it, those that name that
  file, read from the imports of backend/src (one level: the tests of an importing file run the shared code
  through it; the rest of the importing package is left to the full run). When half of the packages or more import it, or sidekick/shared/ is changed in a way
  that no import tells (a data file), the whole suite runs, and says so.
- A changed test file selects itself. A conftest.py or __init__.py selects its directory, and a
  data file the test files that name it (else those of its directory). A helper
  module under backend/tests selects the test files that import it by its dotted name, following
  helpers that import other helpers; when a top-level conftest.py imports it, the whole suite.
- Any other file selects the test files that name its file name (tests that read the repository's
  own files name them).
- The policy tests (backend/tests/policy and every file marked `pytest.mark.policy`), the
  generated-contract test and the device tool input gate (backend/tests/unit/test_device_tool_contract.py) always
  run: they are quick and read the whole repository.
- The test files the change itself adds or edits (backend/tests/**/test_*.py, and the Vitest files
  under frontend/tests) are also listed for the flake guard: check-all.sh runs them again a few
  times under load, because a test that is new or has just changed is the one most likely to
  depend on timing, the time zone or the order of tests.

- The frontend stage runs whole, with one exception: when the only frontend files that changed are
  source and test files under frontend/src and frontend/tests (none deleted), Vitest runs only what is
  related to them (`vitest related`: the tests whose imports lead to a changed file; the Playwright and
  MCP App build configurations, which Vitest does not load, count as such files) plus the tests that
  read repository files by path (those that import tests/helpers/source-files), which no import graph
  shows. Lint, formatting and `tsc -b` still cover everything.

- The browser specs of the integration run follow the rooms (ROOM_SPEC_PREFIXES). A changed source file
  selects every spec of the room folder it lies in, and of the rooms that import it, directly or through
  other files of frontend/src (imports of types only carry nothing into the bundle and are not followed).
  A file that more than SHARED_ROOMS_IN_FULL rooms import selects the main spec of each instead, and one
  that the shell around the rooms draws (it reaches the entry of the MCP App without passing a room) the
  main spec of every room; a note names those rooms. Their other specs run in the full run.

Usage:
    tools/select-checks.py [--base REF] [--root DIR] [--integration]

Prints one tab-separated record per line:
    base     <merge base sha>  <ref>
    changed  <path>            (one line per changed file)
    stage    <name>  run|some|skip  <reason>
    test     <path>            (with `stage backend-tests some`)
    ruff     <path>            (with `stage backend-static some`)
    pyright  <path>            (with `stage backend-static some`)
    flake-test    <path>       (a backend test file the change adds or edits)
    flake-vitest  <path>       (a Vitest file the change adds or edits, run by `npm test`)
    vitest        <path>       (with `stage frontend some`: a path relative to frontend/ for `vitest related`)
    playwright    <name> <reason>  (an MCP App spec the change adds or edits, one of the room whose source it changes, or
                  one of a room that imports changed shared code: the integration run runs it besides its smoke set)
    note          <text>       (what the integration run leaves to the full run)
Paths are relative to the repository root. Exit code 0 = a plan, 2 = git or the base failed.
Uses only the standard library.
"""

from __future__ import annotations

import argparse
import ast
import fnmatch
import posixpath
import re
import subprocess
import sys
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath

TESTS = "backend/tests"
SOURCE = "backend/src/sidekick"

#: Changes that every backend test depends on, so the whole suite runs. fnmatch patterns.
WHOLE_SUITE = (
    (
        "backend/pyproject.toml",
        "the backend dependencies or the pytest configuration changed",
    ),
    ("backend/uv.lock", "the locked backend dependencies changed"),
    ("migrations/*", "a migration changed"),
    ("yoyo.ini", "the migration configuration changed"),
    (f"{SOURCE}/shared/*", "sidekick/shared, which every package uses, changed"),
    (f"{SOURCE}/__init__.py", "the sidekick package itself changed"),
    (
        f"{SOURCE}/composition.py",
        "composition.py, which wires every package together, changed",
    ),
    ("tools/test-db-pool.sh", "the test database setup changed"),
    ("deploy/compose.test.yaml", "the test database setup changed"),
    ("deploy/postgres-init.test-only.sql", "the test database setup changed"),
    (f"{TESTS}/fixtures/*", "a shared test fixture changed"),
)

#: Files that a feature adds lines to. In an --integration plan, a change that only adds lines to one of them
#: selects the test files that name it and the contract tests instead of the whole suite.
ADDITIVE_IN_INTEGRATION = (
    f"{SOURCE}/composition.py",
    f"{SOURCE}/shared/errors/core.py",
)
CONTRACT_DIR = f"{TESTS}/contract"

#: The tests that always run with backend-tests: quick, no database, and they read the whole tree. The device tool
#: input gate is one of them: its schemas are built from the domain types of every package (an enum in automations
#: reaches it), so no path rule finds it.
ALWAYS_DIRS = (f"{TESTS}/policy",)
ALWAYS_FILES = (
    f"{TESTS}/contract/test_generated_contracts.py",
    f"{TESTS}/unit/test_device_tool_contract.py",
)
POLICY_MARK = re.compile(r"\bpytest\.mark\.policy\b")

#: Stages that run as a whole when any changed file matches one of their patterns.
STAGE_PATTERNS: Mapping[str, tuple[str, ...]] = {
    "frontend": (
        "frontend/*",
        "contracts/*",
        ".node-version",
        ".prettierignore",
        f"{SOURCE}/mcp/apps/*",
    ),
    "mcp-app": (
        "frontend/*",
        f"{SOURCE}/mcp/apps/*",
        f"{SOURCE}/web/static/*",
        "tools/playwright-docker.sh",
        "tools/ci-images.sh",
    ),
    "android": (
        "frontend/android/*",
        "frontend/capacitor.config.ts",
        "frontend/package.json",
        "frontend/package-lock.json",
        "frontend/vite.mobile.config.ts",
        "frontend/mobile.html",
        "frontend/src/mobile/*",
    ),
    "website": ("website/*", "docs/*", "assets/brand/*"),
    "published-tree": (
        "tools/export/*",
        "tools/check-extra.sh",
        "tools/check-export-frontend.sh",
        "docs/*",
        "*.md",
    ),
    "actionlint": (
        ".github/workflows/*",
        "tools/*/overlay/.github/workflows/*",
        "tools/ci-images.sh",
        "tools/actionlint-ci.sh",
    ),
}
#: Vitest's own files under frontend/tests (vite.config.ts excludes the Playwright specs and screenshot scripts).
VITEST_FILE = re.compile(r"\.(test|spec)\.[cm]?[jt]sx?$")
VITEST_ROOT = "frontend/tests/"
VITEST_EXCLUDED = (
    "frontend/tests/e2e/",
    "frontend/tests/e2e-real/",
    "frontend/tests/ux/",
)
#: Within frontend/, the Android project is the android stage's alone.
ANDROID_ONLY = ("frontend/android/*",)
WEB_STAGES = ("frontend", "mcp-app")
#: What `vitest related` can follow: a change in these alone leaves the rest of the frontend stage as it is.
RELATED_ROOTS = ("frontend/src/", "frontend/tests/")
#: Under those, what every test shares (the setup files): a change here runs the whole stage.
RELATED_WHOLE = ("frontend/tests/setup.ts", "frontend/tests/preact/setup.ts")
#: Build and browser-test configuration that no Vitest run loads: a test that imports or reads one is
#: found like any other, so a change here leaves the frontend stage selective.
RELATED_CONFIGS = ("frontend/playwright*.config.ts", "frontend/vite.mcp-app.config.ts")
#: Output of the build, which the tests read and the sources it comes from already cover.
RELATED_DERIVED = (f"{SOURCE}/mcp/apps/*", "contracts/*")
#: A Vitest file that reads repository files by path: no import graph leads from a changed file to it.
READS_FILES = re.compile(r"helpers/source-files|node:fs|readFileSync")
#: Stages whose checks read every file (or take seconds): they run for any change.
ANY_CHANGE_STAGES = ("policy", "gitleaks")
#: Changes after which ruff and pyright check everything instead of the changed files.
STATIC_WHOLE = ("backend/pyproject.toml", "backend/uv.lock", "*ruff.toml")
#: The trees `ruff` and `pyright` cover in check-all.sh (backend-static).
RUFF_TREES = ("backend/", "tools/workctl/")
PYRIGHT_TREES = ("backend/src/", "tools/workctl/")


def _matches(path: str, patterns: Iterable[str]) -> bool:
    return any(fnmatch.fnmatchcase(path, pattern) for pattern in patterns)


@dataclass
class Selection:
    """The backend tests to run: every test (with the reason) or the listed files."""

    whole_suite_reason: str | None = None
    files: set[str] = field(default_factory=set[str])


def _test_dir_files(directory: str, tests: Mapping[str, str]) -> set[str]:
    prefix = directory.rstrip("/") + "/"
    return {path for path in tests if path.startswith(prefix) and _is_test_file(path)}


def _is_test_file(path: str) -> bool:
    name = PurePosixPath(path).name
    return name.startswith("test_") and name.endswith(".py")


def _mentioning(
    pattern: re.Pattern[str],
    tests: Mapping[str, str],
    literals: tuple[str, ...] = (),
) -> set[str]:
    """The test files the pattern matches. `literals`: plain strings of which every match holds one, so that a
    file without any of them is not searched: a pattern with alternatives is otherwise tried at every
    position of every file, which took minutes for a large change."""

    return {
        path
        for path, text in tests.items()
        if (not literals or any(literal in text for literal in literals))
        and pattern.search(text)
    }


def _dotted(path: str) -> str:
    """backend/tests/support/fakes.py -> tests.support.fakes"""
    relative = PurePosixPath(path).relative_to("backend").with_suffix("")
    return ".".join(relative.parts)


def _helper_users(helper: str, tests: Mapping[str, str]) -> tuple[set[str], str | None]:
    """The test files that import the helper module, directly or through other helpers. The
    second value is a reason to run the whole suite (a top-level conftest.py imports it)."""

    selected: set[str] = set()
    seen = {helper}
    queue = [helper]
    while queue:
        dotted = _dotted(queue.pop())
        pattern = re.compile(rf"\b{re.escape(dotted)}\b")
        for user in _mentioning(pattern, tests):
            if user in seen:
                continue
            seen.add(user)
            if user == f"{TESTS}/conftest.py":
                return set(), f"{dotted} is used by the top-level conftest.py"
            if _is_test_file(user):
                selected.add(user)
            elif PurePosixPath(user).name == "conftest.py":
                selected |= _test_dir_files(str(PurePosixPath(user).parent), tests)
            else:
                queue.append(user)
    return selected, None


def _select_for_test_tree(
    path: str, tests: Mapping[str, str]
) -> tuple[set[str], str | None]:
    pure = PurePosixPath(path)
    if pure.parent == PurePosixPath(TESTS):
        if _is_test_file(path):
            return ({path} if path in tests else set()), None
        return set(), f"{path}, which the whole suite shares, changed"
    if _is_test_file(path):
        return ({path} if path in tests else set()), None
    if pure.name in ("conftest.py", "__init__.py"):
        return _test_dir_files(str(pure.parent), tests), None
    if pure.suffix != ".py":
        return _data_file_users(pure, tests), None
    return _helper_users(path, tests)


def _data_file_users(path: PurePosixPath, tests: Mapping[str, str]) -> set[str]:
    """The test files that name a data file, else those of the nearest directory above it that
    has any (below backend/tests itself, whose files are handled as shared)."""

    named = {
        user
        for user in _mentioning(re.compile(re.escape(path.name)), tests)
        if _is_test_file(user)
    }
    if named:
        return named
    directory = path.parent
    while directory != PurePosixPath(TESTS):
        files = _test_dir_files(str(directory), tests)
        if files:
            return files
        directory = directory.parent
    return set()


def _select_for_source(path: str, tests: Mapping[str, str]) -> set[str]:
    return _select_for_module(path, tests) or _select_for_unit(_unit(path), tests)


def _select_for_module(path: str, tests: Mapping[str, str]) -> set[str]:
    """The test files that name this module, or are named after it. A package's __init__.py has none."""

    pure = PurePosixPath(path)
    if pure.name == "__init__.py" or len(pure.relative_to(SOURCE).parts) < 2:
        return set()
    literals = (
        _module(path),
        pure.relative_to("backend/src").with_suffix("").as_posix(),
    )
    dotted, slashed = map(re.escape, literals)
    pattern = re.compile(rf"\b{dotted}\b|{slashed}\b")
    named = re.compile(rf"^test_{re.escape(pure.stem)}(_|\.py$)")
    in_package = _select_for_unit(_unit(path), tests)
    matching = _mentioning(pattern, tests, literals)
    return {
        test
        for test in tests
        if _is_test_file(test)
        # A file name alone is not enough (every package has a service.py): the test must name the package too.
        and (
            test in matching
            or (test in in_package and named.search(PurePosixPath(test).name))
        )
    }


def _unit(path: str) -> str:
    """The part of the source that a path belongs to: `tasks` for sidekick/tasks/service.py, `shared.auth` for
    sidekick/shared/auth/service.py, `composition` for sidekick/composition.py."""

    parts = PurePosixPath(path).relative_to(SOURCE).parts
    name = parts[0].removesuffix(".py")
    if name == "shared" and len(parts) > 1 and parts[1] != "__init__.py":
        return f"shared.{parts[1].removesuffix('.py')}"
    return name


def _select_for_unit(unit: str, tests: Mapping[str, str]) -> set[str]:
    dotted = re.escape(unit)
    slashed = re.escape(unit.replace(".", "/"))
    pattern = re.compile(
        rf"\bsidekick\.{dotted}\b"
        rf"|^\s*from sidekick import [^\n]*\b{dotted}\b"
        rf"|sidekick/{slashed}\b",
        re.MULTILINE,
    )
    literals = (
        f"sidekick.{unit}",
        f"sidekick/{unit.replace('.', '/')}",
        "from sidekick import",
    )
    return _mentioning(pattern, tests, literals)


def source_imports(root: Path) -> dict[str, set[str]]:
    """Source file (repository-relative) -> the dotted names under `sidekick` that it imports (a module,
    or a name that `from` takes from one), read from its `import` statements, relative ones included.
    A file that does not parse imports nothing."""

    base = root / SOURCE
    imports: dict[str, set[str]] = {}
    for file in sorted(base.rglob("*.py")):
        relative = file.relative_to(root).as_posix()
        module = [
            "sidekick",
            *file.relative_to(base).with_suffix("").parts,
        ]
        package = module if file.name == "__init__.py" else module[:-1]
        try:
            tree = ast.parse(file.read_text(encoding="utf-8"))
        except (SyntaxError, UnicodeDecodeError):
            continue
        names: set[str] = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                names.update(alias.name for alias in node.names)
            elif isinstance(node, ast.ImportFrom):
                if node.level:
                    keep = len(package) - (node.level - 1)
                    prefix = package[: max(keep, 0)]
                    target = [*prefix, *(node.module.split(".") if node.module else [])]
                else:
                    target = node.module.split(".") if node.module else []
                dotted = ".".join(target)
                names.add(dotted)
                names.update(f"{dotted}.{alias.name}" for alias in node.names)
        imports[relative] = {name for name in names if name.startswith("sidekick.")}
    return imports


def _module(path: str) -> str:
    """backend/src/sidekick/shared/auth/service.py -> sidekick.shared.auth.service (a package for __init__.py)."""

    parts = list(PurePosixPath(path).relative_to("backend/src").with_suffix("").parts)
    return ".".join(parts[:-1] if parts[-1] == "__init__" else parts)


def _uses(imported: str, module: str) -> bool:
    """Whether an import of `imported` reaches `module`: the module itself, a name taken from it, or its package
    (which may re-export it). `sidekick` and `sidekick.<package>` alone name too much to count."""

    if imported == module or imported.startswith(f"{module}."):
        return True
    return imported.count(".") >= 2 and module.startswith(f"{imported}.")


def _shared_selection(
    path: str, tests: Mapping[str, str], imports: Mapping[str, set[str]]
) -> tuple[set[str], str | None]:
    """The tests for a change under sidekick/shared/: those of its own part and of the packages that import it,
    or a reason to run the whole suite."""

    unit = _unit(path)
    if unit == "shared":
        return (
            set(),
            f"a file directly under sidekick/shared/ ({path}) has no part to name",
        )
    module = _module(path)
    users = [
        file
        for file, used in imports.items()
        if _unit(file) != unit and any(_uses(name, module) for name in used)
    ]
    importers = {_unit(file) for file in users}
    every = {_unit(file) for file in imports}
    if len(importers) * 2 >= len(every):
        return set(), (
            f"{module}, which {len(importers)} of {len(every)} parts of the source use, changed ({path})"
        )
    # The module's own tests, and the tests that name a file that uses it (not the rest of that file's package: the
    # full run has them).
    selected = _select_for_module(path, tests) or _select_for_unit(unit, tests)
    for file in users:
        selected |= _select_for_module(file, tests)
    if not selected:
        # No test names the module or any file that uses it: the tests of the packages are better than none.
        selected = _select_for_unit(unit, tests)
        for importer in importers:
            selected |= _select_for_unit(importer, tests)
    return selected, None


def select_backend_tests(
    changed: Sequence[str],
    tests: Mapping[str, str],
    imports: Mapping[str, set[str]] | None = None,
    additive: frozenset[str] = frozenset(),
) -> Selection:
    """The backend test files for the changed paths. `tests` maps every .py file under
    backend/tests (repository-relative path) to its text; deleted files are simply absent.
    `imports` (see source_imports) lets a change under sidekick/shared/ select the tests of the packages
    that import it; without it every change there runs the whole suite. `additive` names the
    files of ADDITIVE_IN_INTEGRATION that only gained lines (an --integration plan); they select narrowly."""

    selection = Selection()
    if not changed:
        return selection
    for path in changed:
        if path in additive:
            continue
        for pattern, reason in WHOLE_SUITE:
            if imports is not None and pattern == f"{SOURCE}/shared/*":
                continue
            if fnmatch.fnmatchcase(path, pattern):
                return Selection(whole_suite_reason=f"{reason} ({path})")
    for path in changed:
        if path in additive:
            selection.files |= _select_for_source(path, tests)
            selection.files |= _test_dir_files(CONTRACT_DIR, tests)
        elif path.startswith(f"{TESTS}/"):
            files, reason = _select_for_test_tree(path, tests)
            if reason is not None:
                return Selection(whole_suite_reason=reason)
            selection.files |= files
        elif path.startswith(f"{SOURCE}/shared/") and imports is not None:
            files, reason = _shared_selection(path, tests, imports)
            if reason is not None:
                return Selection(whole_suite_reason=reason)
            selection.files |= files
        elif path.startswith(f"{SOURCE}/"):
            selection.files |= _select_for_source(path, tests)
        else:
            name = PurePosixPath(path).name
            selection.files |= _mentioning(re.compile(re.escape(name)), tests)
    for directory in ALWAYS_DIRS:
        selection.files |= _test_dir_files(directory, tests)
    selection.files |= {path for path in ALWAYS_FILES if path in tests}
    selection.files |= {
        path
        for path, text in tests.items()
        if _is_test_file(path) and POLICY_MARK.search(text)
    }
    selection.files = {path for path in selection.files if _is_test_file(path)}
    return selection


def _is_shell_script(path: str, root: Path) -> bool:
    if path.endswith(".sh"):
        return True
    file = root / path
    if "." in PurePosixPath(path).name or not file.is_file():
        return False
    with file.open("rb") as handle:
        first = handle.readline(128)
    return re.match(rb"^#!.*\b(ba)?sh\b", first) is not None


def stage_plan(changed: Sequence[str], root: Path) -> dict[str, tuple[str, str]]:
    """Stage name -> (run|skip, reason) for the stages that run whole or not at all."""

    plan: dict[str, tuple[str, str]] = {}
    for stage in ANY_CHANGE_STAGES:
        plan[stage] = (
            ("run", "runs for any change") if changed else ("skip", "unchanged")
        )
    for stage, patterns in STAGE_PATTERNS.items():
        hits = [path for path in changed if _matches(path, patterns)]
        if stage in WEB_STAGES:
            hits = [path for path in hits if not _matches(path, ANDROID_ONLY)]
        plan[stage] = ("run", f"{hits[0]} changed") if hits else ("skip", "unchanged")
    scripts = [path for path in changed if _is_shell_script(path, root)]
    plan["shellcheck"] = (
        ("run", f"{scripts[0]} changed") if scripts else ("skip", "unchanged")
    )
    return plan


def static_targets(
    changed: Sequence[str], root: Path
) -> tuple[str | None, list[str], list[str]]:
    """(reason to check everything, files for ruff, files for pyright). Deleted files are left out."""

    for path in changed:
        if _matches(path, STATIC_WHOLE):
            return f"{path} changed", [], []
    present = [
        path for path in changed if path.endswith(".py") and (root / path).is_file()
    ]
    ruff = [path for path in present if path.startswith(RUFF_TREES)]
    pyright = [path for path in present if path.startswith(PYRIGHT_TREES)]
    return None, ruff, pyright


def flake_targets(changed: Sequence[str], root: Path) -> tuple[list[str], list[str]]:
    """(backend test files, Vitest files) that the change
    adds or edits. Deleted files are left out."""

    present = [path for path in changed if (root / path).is_file()]
    backend = [
        path for path in present if path.startswith(f"{TESTS}/") and _is_test_file(path)
    ]
    vitest = [
        path
        for path in present
        if path.startswith(VITEST_ROOT)
        and VITEST_FILE.search(path)
        and not path.startswith(VITEST_EXCLUDED)
    ]
    return backend, vitest


#: The Playwright specs of the MCP App (frontend/playwright.mcp-app.config.ts lists them by file name).
PLAYWRIGHT_SPEC = re.compile(r"^frontend/tests/e2e/([^/]+-mcp-app[^/]*\.spec\.ts)$")
PLAYWRIGHT_SPEC_NAME = re.compile(r"[^/]+-mcp-app[^/]*\.spec\.ts")
E2E_DIR = "frontend/tests/e2e"
FEATURES_DIR = "frontend/src/features"
#: Each folder under frontend/src/features and the prefixes of the spec files (under frontend/tests/e2e) that test it. A change
#: under the folder runs those specs in the integration run. A folder without specs of its own has an empty tuple: mcp-apps is
#: the shared host, which the smoke set of the config covers. tests/ops/test_select_checks.py fails for a folder missing here.
ROOM_SPEC_PREFIXES: Mapping[str, tuple[str, ...]] = {
    "communications-app": ("communications-",),
    "control-app": ("control-",),
    "journal-app": ("journal-", "photos-", "tags-"),
    "library-app": ("library-",),
    "mcp-apps": (),
    "shopping-app": ("shopping-",),
    "start-app": (
        # The first prefix names the room's main spec (main_spec_name).
        "start-home-",
        "next-step-",
        "priorities-",
        "suggestions-",
        "automations-",
        "review-",
        "lighter-day-",
        # The facts that a saved page proposes are drawn by the review in Start.
        "library-",
    ),
    "work-app": (
        "work-",
        "agenda-",
        "board-",
        "contact-edit-",
        "review-",
        "tags-",
        "triage-",
    ),
}
#: Specs that no room selects: the CPU-throttled perf measurements belong to the full run.
ROOM_SPEC_EXCLUDED = ("perf-mcp-app.spec.ts",)
#: The source that the browser specs draw, and the file the MCP App is built from.
FRONTEND_SOURCE = "frontend/src"
SHELL_ENTRY = f"{FEATURES_DIR}/mcp-apps/sidekick-entry.tsx"
#: A shared file that at most this many rooms import selects all their specs; with more, one spec each,
#: since a change to what nearly every view imports would otherwise run nearly every spec.
SHARED_ROOMS_IN_FULL = 2
#: A static import or export from another module, a bare import (CSS @import too) and a lazy import().
IMPORT = re.compile(
    r"""^\s*(?:import|export)\b(?P<clause>[^'";]*?)\bfrom\s*["'](?P<source>[^"']+)["']"""
    r"""|^\s*@?import\s+["'](?P<bare>[^"']+)["']"""
    r"""|\bimport\(\s*["'](?P<lazy>[^"']+)["']""",
    re.MULTILINE,
)
#: Comments on lines of their own, which may hold quotes that would end an import early.
COMMENT_LINES = re.compile(r"^\s*//[^\n]*|^\s*/\*.*?\*/", re.MULTILINE | re.DOTALL)


def room_of(path: str) -> str | None:
    """The feature folder (`work-app`) that a changed source path lies in, or None."""

    prefix = f"{FEATURES_DIR}/"
    if not path.startswith(prefix):
        return None
    room, _, rest = path[len(prefix) :].partition("/")
    return room if rest else None


def room_spec_names(room: str, names: Iterable[str]) -> list[str]:
    """The MCP App spec file names of `names` that the room's prefixes select, without the excluded ones."""

    prefixes = ROOM_SPEC_PREFIXES.get(room, ())
    return sorted(
        name
        for name in names
        if PLAYWRIGHT_SPEC_NAME.fullmatch(name)
        and name.startswith(prefixes)
        and name not in ROOM_SPEC_EXCLUDED
    )


def _types_only(clause: str) -> bool:
    """Whether an import or export clause takes only types, which the build removes."""

    clause = clause.strip()
    if re.match(r"type\b(?!\s*(,|$))", clause):
        return True
    if not (clause.startswith("{") and clause.endswith("}")):
        return False
    names = [name.strip() for name in clause[1:-1].split(",") if name.strip()]
    return bool(names) and all(name.startswith("type ") for name in names)


def frontend_importers(root: Path) -> dict[str, set[str]]:
    """Source file under frontend/src (repository-relative) -> the files there that import it at run time."""

    base = root / FRONTEND_SOURCE
    files = {
        file.relative_to(root).as_posix(): file
        for file in base.rglob("*")
        if file.suffix in (".ts", ".tsx", ".css") and file.is_file()
    }
    importers: dict[str, set[str]] = {}
    for path, file in files.items():
        text = COMMENT_LINES.sub("", file.read_text(encoding="utf-8", errors="replace"))
        for match in IMPORT.finditer(text):
            if match["source"] and _types_only(match["clause"]):
                continue
            name = match["source"] or match["bare"] or match["lazy"]
            if name.startswith("@/"):
                target = f"{FRONTEND_SOURCE}/{name[2:]}"
            elif name.startswith("."):
                target = posixpath.normpath(f"{posixpath.dirname(path)}/{name}")
            else:
                continue
            for suffix in ("", ".ts", ".tsx", ".css", "/index.ts", "/index.tsx"):
                if target + suffix in files:
                    importers.setdefault(target + suffix, set()).add(path)
                    break
    return importers


def _spec_room(path: str) -> str | None:
    """The room with specs of its own that a source file lies in (the shared host has none)."""

    room = room_of(path)
    return room if room is not None and ROOM_SPEC_PREFIXES.get(room) else None


def _reached(
    path: str, importers: Mapping[str, set[str]], *, through_rooms: bool
) -> set[str]:
    """The file and every file that imports it, directly or through others. Without `through_rooms`
    the walk ends at a room, so that what it then reaches is the shell's own."""

    seen = {path}
    queue = [path]
    while queue:
        file = queue.pop()
        if not through_rooms and _spec_room(file):
            continue
        for importer in importers.get(file, set()) - seen:
            seen.add(importer)
            queue.append(importer)
    return seen


def shared_view_rooms(
    changed: Sequence[str], root: Path
) -> tuple[dict[str, str], dict[str, str]]:
    """(rooms whose specs all run, rooms whose main spec runs), each with the changed file that
    reaches it through its imports. The folder a file lies in is playwright_targets' own rule."""

    sources = [
        path
        for path in changed
        if path.startswith(f"{FRONTEND_SOURCE}/")
        and not path.endswith(".d.ts")
        and (root / path).is_file()
    ]
    full: dict[str, str] = {}
    main: dict[str, str] = {}
    if not sources:
        return full, main
    importers = frontend_importers(root)
    every = [room for room, prefixes in ROOM_SPEC_PREFIXES.items() if prefixes]
    for path in sources:
        rooms = {
            room
            for file in _reached(path, importers, through_rooms=True)
            if (room := _spec_room(file)) and room != _spec_room(path)
        }
        few = len(rooms) <= SHARED_ROOMS_IN_FULL
        for room in sorted(rooms):
            (full if few else main).setdefault(room, path)
        if SHELL_ENTRY in _reached(path, importers, through_rooms=False):
            for room in every:
                main.setdefault(room, path)
    return full, {room: path for room, path in main.items() if room not in full}


def main_spec_name(room: str) -> str:
    return f"{ROOM_SPEC_PREFIXES[room][0]}mcp-app.spec.ts"


def _spec_names(root: Path) -> list[str]:
    e2e = root / E2E_DIR
    if not e2e.is_dir():
        return []
    return [path.name for path in e2e.iterdir() if path.is_file()]


def playwright_plan(
    changed: Sequence[str], root: Path
) -> tuple[list[tuple[str, str]], list[str]]:
    """The MCP App specs the integration run adds, as (spec file name, reason), and notes on what it
    leaves out. The specs: those the change adds or edits, those of each room whose source it changes,
    then those of the rooms that import changed files (shared_view_rooms). Deleted files are left out;
    a spec is listed once."""

    chosen: dict[str, str] = {}
    for path in changed:
        match = PLAYWRIGHT_SPEC.match(path)
        if match and (root / path).is_file():
            chosen.setdefault(match.group(1), "changed")
    evidence: dict[str, str] = {}
    for path in changed:
        room = room_of(path)
        if room is not None:
            evidence.setdefault(room, path)
    names = _spec_names(root)
    for room, path in sorted(evidence.items()):
        for name in room_spec_names(room, names):
            chosen.setdefault(name, f"room {room} changed ({path})")
    full, main_only = shared_view_rooms(changed, root)
    for room, path in sorted(full.items()):
        for name in room_spec_names(room, names):
            chosen.setdefault(name, f"room {room} imports {path}")
    for room, path in sorted(main_only.items()):
        name = main_spec_name(room)
        if name in names:
            chosen.setdefault(name, f"main spec of {room}, which draws {path}")
    left = {
        room: len(set(room_spec_names(room, names)) - set(chosen))
        for room in sorted(main_only)
    }
    rooms = ", ".join(f"{room} ({count})" for room, count in left.items() if count)
    notes = []
    if rooms:
        notes.append(
            f"shared view code reaches many rooms or the shell ({min(main_only.values())}): beyond "
            f"their main spec and the smoke set, specs are left to the full run for {rooms}"
        )
    return list(chosen.items()), notes


def playwright_targets(changed: Sequence[str], root: Path) -> list[tuple[str, str]]:
    return playwright_plan(changed, root)[0]


def frontend_related(
    changed: Sequence[str], root: Path
) -> tuple[str | None, list[str]]:
    """(reason to run the whole frontend stage, else the files for `vitest related`, relative to frontend/)."""

    own = [
        path
        for path in changed
        if _matches(path, STAGE_PATTERNS["frontend"])
        and not _matches(path, ANDROID_ONLY)
        and not _matches(path, RELATED_DERIVED)
    ]
    if not own:
        return "nothing of the frontend changed", []
    for path in own:
        outside = not path.startswith(RELATED_ROOTS) and not _matches(
            path, RELATED_CONFIGS
        )
        if outside or path in RELATED_WHOLE:
            return f"{path} changed, which every test or the build depends on", []
        if not (root / path).is_file():
            return f"{path} was deleted or renamed", []
    tests = root / "frontend" / "tests"
    always = [
        file.relative_to(root / "frontend").as_posix()
        for file in sorted(tests.rglob("*.test.ts*"))
        if READS_FILES.search(file.read_text(encoding="utf-8", errors="replace"))
        and not file.relative_to(root).as_posix().startswith(VITEST_EXCLUDED)
    ]
    related = [path.removeprefix("frontend/") for path in own]
    return None, sorted({*related, *always})


def _git(root: Path, *args: str) -> str:
    return subprocess.run(
        ["git", *args], cwd=root, check=True, capture_output=True, text=True
    ).stdout


def default_base(root: Path) -> str:
    for ref in ("origin/main", "main"):
        probe = subprocess.run(
            ["git", "rev-parse", "--verify", "--quiet", f"{ref}^{{commit}}"],
            cwd=root,
            capture_output=True,
            check=False,
        )
        if probe.returncode == 0:
            return ref
    raise ValueError("neither origin/main nor main exists; pass a base: --changed BASE")


def changed_files(root: Path, base: str) -> tuple[str, list[str]]:
    """(merge base, changed paths) of the working tree against the merge base of HEAD and base."""

    merge_base = _git(root, "merge-base", "HEAD", base).strip()
    tracked = _git(root, "diff", "--name-only", "--no-renames", merge_base).splitlines()
    untracked = _git(root, "ls-files", "--others", "--exclude-standard").splitlines()
    return merge_base, sorted({path for path in [*tracked, *untracked] if path})


def additive_files(
    root: Path, merge_base: str, changed: Sequence[str]
) -> frozenset[str]:
    """The changed files of ADDITIVE_IN_INTEGRATION that exist and have lost no line since the merge base
    (a changed line counts as a lost one)."""

    found: set[str] = set()
    for path in changed:
        if path not in ADDITIVE_IN_INTEGRATION or not (root / path).is_file():
            continue
        counts = _git(
            root, "diff", "--numstat", "--no-renames", merge_base, "--", path
        ).split()
        if len(counts) >= 2 and counts[1] == "0":
            found.add(path)
    return frozenset(found)


def read_tests(root: Path) -> dict[str, str]:
    tests: dict[str, str] = {}
    for file in sorted((root / TESTS).rglob("*.py")):
        relative = file.relative_to(root).as_posix()
        if "/node_modules/" not in relative:
            tests[relative] = file.read_text(encoding="utf-8", errors="replace")
    return tests


def plan_lines(
    root: Path,
    base: str,
    merge_base: str,
    changed: Sequence[str],
    *,
    integration: bool = False,
) -> list[str]:
    lines = [f"base\t{merge_base}\t{base}", *(f"changed\t{path}" for path in changed)]
    # Only a change under shared/ needs to know who imports what, and reading that parses the whole source.
    imports = (
        source_imports(root)
        if any(path.startswith(f"{SOURCE}/shared/") for path in changed)
        else {}
    )
    additive = (
        additive_files(root, merge_base, changed) if integration else frozenset[str]()
    )
    selection = select_backend_tests(changed, read_tests(root), imports, additive)
    if selection.whole_suite_reason is not None:
        lines.append(f"stage\tbackend-tests\trun\t{selection.whole_suite_reason}")
    elif selection.files:
        count = len(selection.files)
        narrowed = "".join(
            f"; {PurePosixPath(path).name} only gained lines"
            for path in sorted(additive)
        )
        lines.append(f"stage\tbackend-tests\tsome\t{count} test files{narrowed}")
        lines += [f"test\t{path}" for path in sorted(selection.files)]
    else:
        lines.append("stage\tbackend-tests\tskip\tunchanged")
    whole, ruff, pyright = static_targets(changed, root)
    if whole is not None:
        lines.append(f"stage\tbackend-static\trun\t{whole}")
    elif ruff:
        lines.append(f"stage\tbackend-static\tsome\t{len(ruff)} Python files")
        lines += [f"ruff\t{path}" for path in ruff]
        lines += [f"pyright\t{path}" for path in pyright]
    else:
        lines.append("stage\tbackend-static\tskip\tunchanged")
    plan = stage_plan(changed, root)
    related: list[str] = []
    if plan["frontend"][0] == "run":
        whole, related = frontend_related(changed, root)
        if whole is None:
            count = len([path for path in related if f"frontend/{path}" in changed])
            plan["frontend"] = (
                "some",
                f"{count} changed source or test files, and the tests that read files",
            )
    for stage, (state, reason) in plan.items():
        lines.append(f"stage\t{stage}\t{state}\t{reason}")
    lines += [f"vitest\t{path}" for path in related]
    backend, vitest = flake_targets(changed, root)
    lines += [f"flake-test\t{path}" for path in backend]
    lines += [f"flake-vitest\t{path}" for path in vitest]
    specs, notes = playwright_plan(changed, root)
    lines += [f"playwright\t{name}\t{reason}" for name, reason in specs]
    lines += [f"note\t{text}" for text in notes]
    return lines


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    parser.add_argument(
        "--base", help="compare with the merge base of HEAD and this ref"
    )
    parser.add_argument(
        "--root", type=Path, default=Path(__file__).resolve().parents[1]
    )
    parser.add_argument(
        "--integration",
        action="store_true",
        help="the plan of an integration run: select narrowly for added lines (see above)",
    )
    args = parser.parse_args(argv)
    root: Path = args.root.resolve()
    try:
        base = args.base or default_base(root)
        merge_base, changed = changed_files(root, base)
    except (ValueError, subprocess.CalledProcessError) as error:
        detail = getattr(error, "stderr", None) or str(error)
        print(f"select-checks: {detail.strip()}", file=sys.stderr)
        return 2
    print(
        "\n".join(
            plan_lines(root, base, merge_base, changed, integration=args.integration)
        )
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
