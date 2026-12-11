"""The repetition tools: how much there is to repeat today, the cards, and the owner's answers.

The model sees counts and an opaque card id. A card's question and answer are read by the app alone,
and only the app can answer one: those tools are hidden from the model and the server refuses them
unless the call comes from the app.
"""

from __future__ import annotations

from datetime import time
from typing import Annotated, Literal
from uuid import UUID

from fastmcp import FastMCP
from fastmcp.apps import AppConfig
from fastmcp.tools import ToolResult
from pydantic import AwareDatetime, Field

from sidekick.mcp.annotations import READ, WRITE
from sidekick.mcp.change_source import REQUIRES_APP_META
from sidekick.mcp.correlation import request_correlation_id_or_new
from sidekick.mcp.idempotency import IdempotencyKey
from sidekick.mcp.patch import present
from sidekick.mcp.results import card_result, output_schema, result
from sidekick.mcp.sidekick_app import SIDEKICK_APP_URI
from sidekick.mcp.tool_context import ToolContext
from sidekick.review.application import AnswerInput, client_id_of
from sidekick.review.domain.cards import (
    MAX_DURATION_MS,
    MAX_REVIEWS_PER_DAY_RANGE,
    NEW_PER_DAY_RANGE,
    AnswerChannel,
)
from sidekick.review.domain.scheduling import Grade
from sidekick.shared.types import UNSET
from sidekick.structured.review import (
    AnswerOutput,
    CardStateOutput,
    ReviewCardOutput,
    ReviewOutput,
    answer_output,
    card_output,
    card_state_output,
    review_output,
)

GET_DESCRIPTION = (
    "Use when the user wants to repeat what they chose to remember, or asks how much there is. "
    "Opens the review in the app and answers counts only: due now (new ones too), coming back "
    "later today, done today. You see neither questions nor answers and cannot grade; the owner "
    "answers in the app. Refused with review_off until the owner turns repetition on."
)
CARD_DESCRIPTION = "The app's own read of both sides of one card."
ANSWER_DESCRIPTION = (
    "The owner's answer to one card, given in the app. With corrects, the answer_id of the latest "
    "answer on that card, it takes that answer's place; only on the same day."
)
SETTINGS_DESCRIPTION = (
    "Change the owner's repetition: enabled (off keeps every card), include_library, new_per_day "
    "(0-50), max_reviews_per_day (10-1000), push_enabled and push_local_time (HH:MM, one reminder "
    "a day without content to a paired phone). Only when the owner asks."
)
SUSPEND_DESCRIPTION = (
    "Leave one card out of the repetition, or take it up again with suspended false. Use the "
    "card_id from list_review_facts or get_review. Only when the user asked; its answers are kept."
)

_GRADES = {"again": Grade.AGAIN, "good": Grade.GOOD}


def register_repetition_tools(mcp: FastMCP, ctx: ToolContext) -> None:
    """Register the repetition tools."""

    for register in (_register_get, _register_app_only, _register_settings, _register_suspend):
        register(mcp, ctx)


def _counts(output: ReviewOutput) -> str:
    if not output.settings.enabled:
        return "Repetition is off."
    later = f", {output.later_today} later today" if output.later_today else ""
    return f"{output.due} card(s) to repeat now{later}; {output.done_today} done today."


def _register_get(mcp: FastMCP, ctx: ToolContext) -> None:
    @mcp.tool(
        name="get_review",
        description=GET_DESCRIPTION,
        output_schema=output_schema(ReviewOutput),
        annotations=READ,
        app=AppConfig(resource_uri=SIDEKICK_APP_URI),
    )
    @ctx.instrument("get_review")
    def get_review() -> ToolResult:
        output = review_output(ctx.container.review.open_review(ctx.actor_provider()))
        return result(output.model_dump(mode="json"), _counts(output))


def _register_app_only(mcp: FastMCP, ctx: ToolContext) -> None:
    @mcp.tool(
        name="get_review_card",
        description=CARD_DESCRIPTION,
        output_schema=output_schema(ReviewCardOutput),
        annotations=READ,
        app=AppConfig(visibility=["app"]),
        meta={REQUIRES_APP_META: True},
    )
    @ctx.instrument("get_review_card")
    def get_review_card(card_id: UUID) -> ToolResult:
        face = ctx.container.review.get_card(ctx.actor_provider(), card_id)
        # The text block never repeats the card: only the app reads `structured_content`.
        return card_result(card_output(face).model_dump(mode="json"), "One card, for the app.")

    @mcp.tool(
        name="answer_review",
        description=ANSWER_DESCRIPTION,
        output_schema=output_schema(AnswerOutput),
        annotations=WRITE,
        app=AppConfig(visibility=["app"]),
        meta={REQUIRES_APP_META: True},
    )
    @ctx.instrument("answer_review")
    def answer_review(
        card_id: UUID,
        grade: Literal["again", "good"],
        reviewed_at: AwareDatetime,
        idempotency_key: IdempotencyKey,
        duration_ms: Annotated[int | None, Field(ge=0, le=MAX_DURATION_MS)] = None,
        corrects: UUID | None = None,
    ) -> ToolResult:
        answered = ctx.container.review.answer(
            ctx.actor_provider(),
            AnswerInput(
                card_id=card_id,
                grade=_GRADES[grade],
                reviewed_at=reviewed_at,
                client_review_id=client_id_of(idempotency_key),
                duration_ms=duration_ms,
                corrects=corrects,
            ),
            AnswerChannel.APP,
        )
        output = answer_output(answered)
        return card_result(output.model_dump(mode="json"), _counts(output))


def _register_settings(mcp: FastMCP, ctx: ToolContext) -> None:
    @mcp.tool(
        name="update_review_settings",
        description=SETTINGS_DESCRIPTION,
        output_schema=output_schema(ReviewOutput),
        annotations=WRITE,
    )
    @ctx.instrument("update_review_settings")
    def update_review_settings(
        idempotency_key: IdempotencyKey,
        enabled: bool | None = None,
        include_library: bool | None = None,
        new_per_day: Annotated[
            int | None, Field(ge=NEW_PER_DAY_RANGE[0], le=NEW_PER_DAY_RANGE[1])
        ] = None,
        max_reviews_per_day: Annotated[
            int | None, Field(ge=MAX_REVIEWS_PER_DAY_RANGE[0], le=MAX_REVIEWS_PER_DAY_RANGE[1])
        ] = None,
        push_enabled: bool | None = None,
        push_local_time: Annotated[
            str | None, Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$", description="HH:MM")
        ] = None,
        expected_version: Annotated[int | None, Field(ge=1)] = None,
    ) -> ToolResult:
        overview = ctx.container.review.update_settings(
            ctx.actor_provider(),
            idempotency_key=idempotency_key,
            expected_version=expected_version,
            enabled=present(enabled),
            include_library=present(include_library),
            new_per_day=present(new_per_day),
            max_reviews_per_day=present(max_reviews_per_day),
            push_enabled=present(push_enabled),
            push_local_time=(
                UNSET if push_local_time is None else time.fromisoformat(push_local_time)
            ),
            correlation_id=request_correlation_id_or_new(),
        )
        output = review_output(overview)
        return result(output.model_dump(mode="json"), _counts(output))


def _register_suspend(mcp: FastMCP, ctx: ToolContext) -> None:
    @mcp.tool(
        name="suspend_review_card",
        description=SUSPEND_DESCRIPTION,
        output_schema=output_schema(CardStateOutput),
        annotations=WRITE,
    )
    @ctx.instrument("suspend_review_card")
    def suspend_review_card(
        card_id: UUID, idempotency_key: IdempotencyKey, suspended: bool = True
    ) -> ToolResult:
        card = ctx.container.review.set_suspended(
            ctx.actor_provider(),
            card_id,
            suspended=suspended,
            idempotency_key=idempotency_key,
            correlation_id=request_correlation_id_or_new(),
        )
        output = card_state_output(card)
        state = "left out of" if output.suspended else "back in"
        return result(output.model_dump(mode="json"), f"The card is {state} the repetition.")
