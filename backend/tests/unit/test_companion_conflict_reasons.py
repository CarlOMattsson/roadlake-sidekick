"""The closed conflict reasons a device is told (no database).

A use case's conflict reaches a phone as `409 conflict` with a reason only when the reason is one
of the closed values in `CONFLICT_REASONS`; the error's own text and the name of the record are
never copied, and any other reason is dropped.
"""

from __future__ import annotations

from typing import get_args

import pytest

from sidekick.api.companion import (
    CONFLICT_REASONS,
    PROBLEMS,
    CompanionProblem,
    translate_error,
)
from sidekick.api.companion_tools import refusal_problem
from sidekick.companion.device_gateway import ToolRefusal
from sidekick.shared.errors.core import ConflictError, SidekickErrorReason

# A real reason of the domain that no device tool raises as a conflict, so it is not sent.
UNLISTED = "delivery_live"
FREE_TEXT = "Hemlig anteckning om skilsmässan"


def test_every_listed_reason_is_a_reason_the_domain_has_and_the_contract_names() -> None:
    assert set(CONFLICT_REASONS) <= set(get_args(SidekickErrorReason))
    assert len(set(CONFLICT_REASONS)) == len(CONFLICT_REASONS)
    conflict = next(kind for kind in PROBLEMS if kind.code == "conflict")
    assert set(CONFLICT_REASONS) <= set(conflict.reasons)


def test_the_reasons_of_the_reviewed_device_tools_are_listed() -> None:
    assert {
        "stale_version",
        "not_completed",
        "own_device",
        "ai_runner_off",
        "ai_budget_reached",
        "ai_limit_reached",
        "plan_changed",
    } <= set(CONFLICT_REASONS)


def test_the_reasons_of_the_library_and_communications_rows_are_listed() -> None:
    assert {
        "library_page_exists",
        "library_taken",
        "library_item_processed",
        "fact_already_decided",
        "matter_resolved",
    } <= set(CONFLICT_REASONS)


@pytest.mark.parametrize("reason", CONFLICT_REASONS)
def test_a_tools_conflict_carries_its_closed_reason(reason: str) -> None:
    problem = refusal_problem(ToolRefusal("conflict", reason))
    assert (problem.status, problem.code, problem.reason) == (409, "conflict", reason)


@pytest.mark.parametrize("reason", [UNLISTED, FREE_TEXT, "", None])
def test_any_other_reason_of_a_tool_is_dropped(reason: str | None) -> None:
    problem = refusal_problem(ToolRefusal("conflict", reason))
    assert (problem.status, problem.code, problem.reason) == (409, "conflict", None)


def test_a_reason_is_only_sent_with_a_conflict() -> None:
    assert refusal_problem(ToolRefusal("forbidden", "own_device")).reason is None
    assert refusal_problem(ToolRefusal("validation_error", "plan_changed")).reason is None


@pytest.mark.parametrize("reason", CONFLICT_REASONS)
def test_a_use_cases_conflict_on_a_phone_route_carries_the_same_closed_reason(
    reason: SidekickErrorReason,
) -> None:
    problem = translate_error(ConflictError(FREE_TEXT, reason=reason, subject=FREE_TEXT))
    assert isinstance(problem, CompanionProblem)
    assert (problem.status, problem.code, problem.reason) == (409, "conflict", reason)
    assert FREE_TEXT not in repr(vars(problem))


def test_a_use_cases_conflict_with_an_unlisted_reason_is_a_bare_conflict() -> None:
    problem = translate_error(ConflictError(FREE_TEXT, reason="delivery_live", subject=FREE_TEXT))
    assert isinstance(problem, CompanionProblem)
    assert (problem.status, problem.code, problem.reason) == (409, "conflict", None)
    assert FREE_TEXT not in repr(vars(problem))
