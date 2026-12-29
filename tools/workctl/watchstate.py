"""When a watch speaks up: a part counts as down after a number of passes in a row, and the owner is told once when
it goes down and once when it is back. Shared by the watches; each keeps the two dictionaries in its own state file.

``parts`` maps a part's name to ``{"status": ..., "failures": n}``; ``undelivered`` maps a name to the notice
(``down`` or ``ok``) that has not reached the owner yet.
"""

from __future__ import annotations

from typing import Any

OK, DOWN, OFF = "ok", "down", "off"


def observe(
    parts: dict[str, dict[str, Any]], undelivered: dict[str, str], name: str, result: str, failures_before_alarm: int
) -> str | None:
    """Record one pass' ``result`` (``ok``, ``down`` or ``off``) for ``name``. The answer is the word for the log
    when the part's status changed (``down``, ``up``, ``off``), else ``None``."""
    part = parts.setdefault(name, {"status": OK, "failures": 0})
    was_down = part["status"] == DOWN
    if result == DOWN:
        part["failures"] += 1
        if was_down or part["failures"] < failures_before_alarm:
            return None
        part["status"] = DOWN
        undelivered[name] = DOWN
        return DOWN
    part.update(status=result, failures=0)
    if not was_down:
        return None
    # "Back again" only means something to an owner who was told that it was down, and only when it is.
    never_told = undelivered.pop(name, None) == DOWN
    if result == OK and not never_told:
        undelivered[name] = OK
    return "up" if result == OK else OFF
