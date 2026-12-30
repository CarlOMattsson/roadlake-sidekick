"""The Caddy example forwards the whole companion allowlist, and nothing else (ADR-005).

`COMPANION_ROUTES` (sidekick.api.public_surface) and the `@companion_*` matchers of
`deploy/selfhost/Caddyfile.example` are two copies of one list, so a route added to the first and
forgotten in the second works at home and is a 404 behind the owner's own proxy. These tests walk
the whole list instead of looking for known text.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

import pytest

from sidekick.api.companion import create_companion_router
from sidekick.api.public_surface import COMPANION_ROUTES, is_companion_route
from sidekick.companion.device_tools import DEVICE_TOOLS

CADDYFILE = Path(__file__).resolve().parents[3] / "deploy" / "selfhost" / "Caddyfile.example"
UUID_PATTERN = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
RECORD = "0192f0e0-1234-7abc-8def-0123456789ab"
DAY_PATTERN = "[0-9]{4}-[0-9]{2}-[0-9]{2}"
DAY = "2026-11-09"
METHODS = ("GET", "POST", "PUT", "PATCH", "DELETE")
UNITS = {"KB": 1000, "KiB": 1024, "MiB": 1024**2}
# Caddy's `4KB` is 4000 bytes and the api's cap is 4096; every body of those routes is far below.
CAP_TOLERANCE = 0.95


@dataclass(frozen=True, slots=True)
class Matcher:
    """One `@companion_*` block: its methods, exact paths or pattern, and its handler's body cap."""

    name: str
    methods: frozenset[str]
    paths: frozenset[str]
    pattern: re.Pattern[str] | None
    max_body: int | None

    def forwards(self, method: str, path: str) -> bool:
        if method not in self.methods:
            return False
        return path in self.paths or (
            self.pattern is not None and self.pattern.search(path) is not None
        )


def _matchers() -> list[Matcher]:
    caddy = CADDYFILE.read_text(encoding="utf-8")
    found: list[Matcher] = []
    blocks = re.findall(r"^\t@(companion_\w+) \{\n(.*?)^\t\}$", caddy, re.MULTILINE | re.DOTALL)
    for name, block in blocks:
        directives = dict(line.strip().split(" ", 1) for line in block.splitlines())
        assert set(directives) <= {"method", "path", "path_regexp"}, name
        handler = re.search(
            rf"^\thandle @{name} \{{\n(.*?)^\t\}}$", caddy, re.MULTILINE | re.DOTALL
        )
        assert handler is not None, f"@{name} is matched but never handled"
        assert "reverse_proxy api:8000" in handler.group(1), name
        cap = re.search(r"max_size (\d+)(\w+)", handler.group(1))
        regexp = directives.get("path_regexp")
        found.append(
            Matcher(
                name=name,
                methods=frozenset(directives["method"].split()),
                paths=frozenset(directives.get("path", "").split()),
                pattern=re.compile(regexp) if regexp is not None else None,
                max_body=int(cap.group(1)) * UNITS[cap.group(2)] if cap is not None else None,
            )
        )
    assert found, "no companion matcher in the Caddyfile example"
    return found


def _allowlisted() -> list[tuple[str, str]]:
    """Every entry of COMPANION_ROUTES with a real id or day in place of its pattern."""

    routes: list[tuple[str, str]] = []
    for method, pattern in COMPANION_ROUTES:
        path = pattern.pattern.replace(UUID_PATTERN, RECORD).replace(DAY_PATTERN, DAY)
        # A spelled-out list of health purposes or categories: one of them stands for the list.
        path = re.sub(r"\(\?:([a-z_]+)(\|[a-z_]+)*\)", r"\1", path)
        assert pattern.fullmatch(path), f"unknown path parameter in {pattern.pattern}"
        routes.append((method, path))
    return routes


@pytest.mark.parametrize(("method", "path"), _allowlisted())
def test_every_allowlisted_companion_route_is_forwarded_by_exactly_one_matcher(
    method: str, path: str
) -> None:
    matching = [item.name for item in _matchers() if item.forwards(method, path)]
    assert len(matching) == 1, f"{method} {path} is forwarded by {matching or 'nothing'}"


def test_no_other_method_or_neighbouring_path_is_forwarded() -> None:
    matchers = _matchers()
    for path in {path for _method, path in _allowlisted()}:
        candidates = {
            path,
            f"{path}/",
            f"{path}/extra",
            f"{path}s",
            path.rsplit("/", 1)[0],
            path.replace(RECORD, "1"),
            path.replace(RECORD, RECORD.upper()),
        }
        for candidate in candidates:
            for method in METHODS:
                if is_companion_route(method, candidate):
                    continue
                forwarded = [item.name for item in matchers if item.forwards(method, candidate)]
                assert not forwarded, f"{method} {candidate} is forwarded by {forwarded}"


def test_every_pattern_is_anchored_and_holds_no_wildcard() -> None:
    for matcher in _matchers():
        for path in matcher.paths:
            assert path.startswith("/companion/v1/") and "*" not in path, matcher.name
        if matcher.pattern is not None:
            text = matcher.pattern.pattern
            assert text.startswith("^/companion/v1/") and text.endswith("$"), matcher.name
            assert not any(wild in text for wild in ("*", "+", ".", "[^")), matcher.name


def test_the_proxy_caps_every_body_but_never_below_what_the_api_reads() -> None:
    matchers = _matchers()
    for spec in create_companion_router().specs:
        if spec.body is None:
            continue
        path = "/companion/v1" + spec.path.replace("{purpose}", "sleep")
        path = re.sub(r"\{\w+\}", RECORD, path.replace("{category}", "sleep"))
        if path.startswith("/companion/v1/health/check-ins/"):
            path = path.replace(RECORD, DAY)
        caps = [item.max_body for item in matchers if item.forwards(spec.method, path)]
        assert len(caps) == 1 and caps[0] is not None, f"{spec.method} {path}: {caps}"
        assert caps[0] >= spec.body.max_bytes * CAP_TOLERANCE, f"{spec.method} {path}: {caps[0]}"


def test_the_tool_rule_lists_exactly_the_rows_of_the_device_tool_table() -> None:
    """One generated rule for every device tool (ADR-016): a tool added to `DEVICE_TOOLS` and not
    to the Caddy example is a 404 behind the owner's proxy."""

    (matcher,) = [item for item in _matchers() if item.name == "companion_post_tools"]
    assert matcher.pattern is not None
    prefix = "^/companion/v1/tools/("
    assert matcher.pattern.pattern.startswith(prefix) and matcher.pattern.pattern.endswith(")$")
    listed = matcher.pattern.pattern.removeprefix(prefix).removesuffix(")$").split("|")
    assert sorted(listed) == sorted(DEVICE_TOOLS)
    assert matcher.methods == {"POST"} and matcher.max_body == 256 * 1024
    for name in DEVICE_TOOLS:
        assert is_companion_route("POST", f"/companion/v1/tools/{name}")
    assert not is_companion_route("POST", "/companion/v1/tools/get_task")
    assert not is_companion_route("GET", "/companion/v1/tools/get_priorities")
