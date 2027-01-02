"""The MCP modules take the time from the injected clock, never from the machine.

A tool that reads the real clock disagrees with the use case behind it, and no test can pin the day
its text speaks of. Use the clock of the service the tool calls: `ctx.container.<service>.clock`.
Durations (`time.monotonic`, `time.perf_counter`) are not dates and are allowed.
"""

import ast
from pathlib import Path

import pytest

pytestmark = pytest.mark.policy

SRC = Path(__file__).resolve().parents[2] / "src"
MCP = SRC / "sidekick" / "mcp"

# `datetime.now()`, `datetime.datetime.utcnow()`, `date.today()`, `time.time()` and the like.
_CLOCK_CALLS = {
    "datetime": {"now", "utcnow", "today"},
    "date": {"today"},
    "time": {"time", "time_ns", "localtime", "gmtime"},
}
# Names that are a real clock of their own, however they are then used.
_CLOCK_NAMES = {"utc_now", "SystemClock"}


def _clock_reads(source: str) -> list[int]:
    """The line of every direct read of the machine's clock."""

    lines: list[int] = []
    for node in ast.walk(ast.parse(source)):
        if isinstance(node, ast.ImportFrom):
            banned = _CLOCK_NAMES | (_CLOCK_CALLS["time"] if node.module == "time" else set())
            if any(alias.name in banned for alias in node.names):
                lines.append(node.lineno)
        elif isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
            owner = node.func.value
            name = owner.attr if isinstance(owner, ast.Attribute) else getattr(owner, "id", None)
            if node.func.attr in _CLOCK_CALLS.get(name or "", set()):
                lines.append(node.lineno)
    return lines


def test_no_mcp_module_reads_the_real_clock() -> None:
    reads = [
        f"{path.relative_to(SRC).as_posix()}:{line}"
        for path in sorted(MCP.rglob("*.py"))
        for line in sorted(_clock_reads(path.read_text(encoding="utf-8")))
    ]

    assert reads == []


@pytest.mark.parametrize(
    "source",
    [
        "datetime.now(UTC)",
        "datetime.datetime.utcnow()",
        "date.today()",
        "time.time()",
        "from time import time",
        "from sidekick.shared.types import utc_now",
        "from sidekick.shared.types import SystemClock",
    ],
)
def test_a_direct_clock_read_is_found(source: str) -> None:
    assert _clock_reads(source) == [1]


@pytest.mark.parametrize(
    "source",
    [
        "ctx.container.tasks.clock.now()",
        "time.monotonic()",
        "datetime.fromisoformat(value)",
        "clock: Callable[[], float] = time.time",
    ],
)
def test_the_injected_clock_and_durations_pass(source: str) -> None:
    assert _clock_reads(source) == []
