"""The delivery tools of Communications: the owner's approval, the hand-over and the outcome.

Sidekick never sends (ADR-015). `decide_communication_draft` is the owner's alone: hidden from the
model, and refused by the server without a decision ticket for that decision, that draft and the
text the owner was shown. The app's origin mark is not enough here. No model tool can approve.

`begin_communication_delivery` gives the assistant the exact approved reply once, and
`record_communication_delivery` writes down what became of it; both need the opt-in scope
`communications:deliver`. Nothing here can stop a host from using a connector on its own: the
approval is a gate in the workflow, not a barrier to sending, and the descriptions say what to do.
"""

from __future__ import annotations

from typing import Annotated, Literal
from uuid import UUID

from fastmcp import FastMCP
from fastmcp.apps import AppConfig
from fastmcp.tools import ToolResult
from pydantic import Field

from sidekick.communications.delivery import DeliveryError, DeliveryReport, Evidence, Outcome
from sidekick.communications.delivery_service import Decision
from sidekick.communications.domain import effective_state
from sidekick.mcp.annotations import DESTRUCTIVE, WRITE
from sidekick.mcp.change_source import OWNER_DECISION_META
from sidekick.mcp.communication_decisions import DECIDE_TOOL, decision_entries
from sidekick.mcp.communication_tools import SourcePointerInput, reference_details
from sidekick.mcp.correlation import request_correlation_id_or_new
from sidekick.mcp.decision_ticket import (
    TICKET_REQUIRED_META,
    DecisionTicket,
    request_client_id,
    ticket_binding,
)
from sidekick.mcp.idempotency import IdempotencyKey
from sidekick.mcp.results import card_result, output_schema, result
from sidekick.mcp.tool_context import ToolContext
from sidekick.structured.communication_records import (
    BegunDeliveryOutput,
    RecordedDeliveryOutput,
    SavedCommunicationDraftOutput,
    begun_delivery_output,
    decided_draft_output,
    recorded_delivery_output,
)

DECIDE_DESCRIPTION = "The owner's decision about one reply draft, made in the app. App only."
BEGIN_DESCRIPTION = (
    "Use when the user asks you to send a reply they approved in the app. First read the "
    "conversation again in its source; if something new came, send nothing and set the draft to "
    "ready_for_review. Takes the draft's one attempt and answers with the exact approved reply. "
    "If draft.digest in the answer differs from the digest you sent, send nothing. Otherwise send "
    "the reply unchanged, to those recipients only, with the source's own connector, then call "
    "record_communication_delivery. A refusal or no reply: send nothing. Sidekick itself sends "
    "nothing."
)
RECORD_DESCRIPTION = (
    "Say what became of an attempt: sent, failed (with error_code) or unknown when you cannot "
    "tell. evidence is agent_reported, or source_verified only when you looked in the source. "
    "message points to the sent message. Never send again after unknown: look in the source, then "
    "report sent or failed. The outcome is final."
)

Digest = Annotated[
    str, Field(pattern=r"^[0-9a-f]{64}$", description="The draft's digest as it was read.")
]


def _register_decide(mcp: FastMCP, ctx: ToolContext) -> None:
    @mcp.tool(
        name=DECIDE_TOOL,
        description=DECIDE_DESCRIPTION,
        output_schema=output_schema(SavedCommunicationDraftOutput),
        annotations=WRITE,
        app=AppConfig(visibility=["app"]),
        meta={
            OWNER_DECISION_META: True,
            TICKET_REQUIRED_META: True,
            **ticket_binding("draft_id", "digest", "decision"),
        },
    )
    @ctx.instrument(DECIDE_TOOL)
    def decide_communication_draft(
        draft_id: UUID,
        digest: Digest,
        decision: Decision,
        idempotency_key: IdempotencyKey,
        decision_ticket: DecisionTicket = None,
    ) -> ToolResult:
        del decision_ticket  # checked before the tool runs
        actor = ctx.actor_provider()
        decided = ctx.container.communications.delivery.decide(
            actor,
            draft_id=draft_id,
            digest=digest,
            decision=decision,
            idempotency_key=idempotency_key,
            correlation_id=request_correlation_id_or_new(),
        )
        output = decided_draft_output(decided)
        state = effective_state(decided.item, ctx.container.communications.clock.now())
        reply = card_result(
            output.model_dump(mode="json"),
            f"communication_draft {output.draft.id} v{output.draft.version}: "
            f"{output.draft.state.value}",
        )
        return ctx.with_tickets(reply, decision_entries(actor, decided.draft, state))


def _register_begin(mcp: FastMCP, ctx: ToolContext) -> None:
    @mcp.tool(
        name="begin_communication_delivery",
        description=BEGIN_DESCRIPTION,
        output_schema=output_schema(BegunDeliveryOutput),
        annotations=DESTRUCTIVE,
    )
    @ctx.instrument("begin_communication_delivery")
    def begin_communication_delivery(
        draft_id: UUID,
        digest: Digest,
        source_checked: Annotated[
            Literal[True],
            Field(description="You read the conversation again in its source just now."),
        ],
        idempotency_key: IdempotencyKey,
    ) -> ToolResult:
        begun = ctx.container.communications.delivery.begin(
            ctx.actor_provider(),
            draft_id=draft_id,
            digest=digest,
            source_checked=source_checked,
            client_id=request_client_id(),
            idempotency_key=idempotency_key,
            correlation_id=request_correlation_id_or_new(),
        )
        output = begun_delivery_output(begun)
        line = (
            f"communication_delivery {output.delivery.id} started: send the reply below unchanged, "
            "then record the outcome."
            if output.reply is not None
            else f"communication_delivery {output.delivery.id} is no longer open "
            f"({output.delivery.outcome.value}): send nothing."
        )
        return result(output.model_dump(mode="json"), line)


def _register_record(mcp: FastMCP, ctx: ToolContext) -> None:
    @mcp.tool(
        name="record_communication_delivery",
        description=RECORD_DESCRIPTION,
        output_schema=output_schema(RecordedDeliveryOutput),
        annotations=WRITE,
    )
    @ctx.instrument("record_communication_delivery")
    def record_communication_delivery(
        delivery_id: UUID,
        outcome: Literal["sent", "failed", "unknown"],
        evidence: Evidence,
        idempotency_key: IdempotencyKey,
        error_code: DeliveryError | None = None,
        message: SourcePointerInput | None = None,
    ) -> ToolResult:
        recorded = ctx.container.communications.delivery.record(
            ctx.actor_provider(),
            delivery_id=delivery_id,
            report=DeliveryReport(Outcome(outcome), evidence, error_code),
            message=None if message is None else reference_details(message),
            idempotency_key=idempotency_key,
            correlation_id=request_correlation_id_or_new(),
        )
        output = recorded_delivery_output(recorded)
        return result(
            output.model_dump(mode="json"),
            f"communication_delivery {output.delivery.id}: {output.delivery.outcome.value}; "
            f"draft {output.draft.state.value}",
        )


def register_communication_delivery_tools(mcp: FastMCP, ctx: ToolContext) -> None:
    """Register the owner's decision and the two delivery tools."""

    for register in (_register_decide, _register_begin, _register_record):
        register(mcp, ctx)
