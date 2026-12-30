"""Transport-neutral errors safe to translate at adapter boundaries."""

from collections.abc import Iterable
from typing import Literal
from uuid import UUID

from pydantic import ValidationError as ModelValidationError

# Closed, client-actionable reasons. Only reasons that the domain actually raises belong here.
SidekickErrorReason = Literal[
    "stale_version",
    "not_before_after_due",
    "not_completed",
    "nul_character",
    "not_an_ambition",
    "repeating_not_reversible",
    "ai_run_active",
    "changed_since_decision",
    "plan_changed",
    "plan_not_approved",
    "step_not_ready",
    "run_not_open",
    "ai_limit_reached",
    "ai_runner_off",
    "ai_budget_reached",
    "automation_changed",
    "automation_not_active",
    "automation_not_approved",
    "automation_changed_since_approval",
    "automation_other_runner",
    "suggestion_same_session",
    "suggestion_not_pending",
    "suggestion_undo_refused",
    "suggestion_group_refused",
    "app_only",
    "context_reference_only",
    "context_full",
    "approval_invalid",
    "delivery_live",
    "matter_resolved",
    "client_update_required",
    "tier_full",
    "contact_not_in_not_now",
    "link_not_found",
    "library_off",
    "library_page_exists",
    "library_taken",
    "library_item_processed",
    "fact_already_decided",
    "answer_too_old",
    "answer_not_changeable",
    "review_off",
    "own_device",
    "trash_changed",
    "consent_changed",
    "not_shared",
    "held",
    "run_session",
    "triage_not_open",
    "triage_task_changed",
    "triage_row_changed",
    "triage_question",
    "triage_merge_unavailable",
    "triage_group_changed",
]


class SidekickError(Exception):
    code = "sidekick_error"
    # How the REST adapter answers this class: the status and a fixed title that holds no value.
    http_status = 400
    safe_title = "Request failed"
    # Set by an error that identifies the proposal it is about; sent as `proposal_id` in the answer.
    proposal_id: UUID | None = None
    reason: SidekickErrorReason | None
    # The owner's name for the record involved. Only the MCP error text uses it; never log it.
    subject: str | None
    # What a stale-version conflict was about ("task", "shopping_item"); the MCP layer words it.
    subject_kind: str | None
    # The version the record has now, on a stale-version conflict that knows it. A bare number:
    # it lets the caller read once and retry, and carries no text of the record.
    current_version: int | None

    def __init__(
        self,
        *args: object,
        reason: SidekickErrorReason | None = None,
        subject: str | None = None,
        subject_kind: str | None = None,
        current_version: int | None = None,
    ) -> None:
        super().__init__(*args)
        self.reason = reason
        self.subject = subject
        self.subject_kind = subject_kind
        self.current_version = current_version


class ValidationError(SidekickError):
    code = "validation_error"
    http_status = 422
    safe_title = "Request validation failed"


class FieldValidationError(ValidationError):
    """A call refused for a reason that names its fields ("changes.due_at: also named in clear").

    The rows hold field names and fixed words, never a value, so the MCP layer sends them to the
    caller as they are.
    """

    def __init__(self, rows: Iterable[str]) -> None:
        self.rows = tuple(rows)
        super().__init__("; ".join(self.rows))


class InvalidInputError(ValueError):
    """A client-supplied argument was rejected, for example a page size or a pagination cursor.

    The one `ValueError` the API and MCP boundaries answer as a client error (REST `400
    bad_request`, MCP `validation_error`). Any other `ValueError` is a defect and surfaces as an
    internal error with a correlation id. The text is never sent to the client. Stays a
    `ValueError` so callers that translate it, such as the journal and search services, still do.
    """


class RefusedError(ValidationError, ValueError):
    """A refusal whose text is fixed and holds no value, so an operator command may print it.

    Raise it only with a literal sentence ("active user not found"), never with a message built
    from a login, a label, an id or any other input. It stays a `ValueError` for the callers that
    already catch the refusals it replaced.
    """


# What the boundaries treat as a rejected client value: the explicit type above, and the error
# pydantic raises (itself a `ValueError`) when a command model rejects the input it was built from.
CLIENT_INPUT_ERRORS = (InvalidInputError, ModelValidationError)


class NotFoundError(SidekickError):
    code = "not_found"
    http_status = 404
    safe_title = "Not found"


class ConflictError(SidekickError):
    code = "conflict"
    http_status = 409
    safe_title = "Conflict"


class PermissionDeniedError(SidekickError):
    """The caller lacks a right the operation needs (answered as 403 `forbidden`)."""

    code = "forbidden"
    http_status = 403
    safe_title = "Forbidden"


class AuthenticationRequiredError(SidekickError):
    """The call carries no verified identity (answered as MCP `unauthorized`)."""

    code = "unauthorized"
    http_status = 401
    safe_title = "Authentication required"


class RateLimitedError(SidekickError):
    """A per-owner or per-device limit was reached; the caller may retry later."""

    code = "rate_limited"


class InternalFaultError(SidekickError):
    """A defect or an unavailable dependency, never a client error.

    The API answers it as a 500 `internal_error` with a correlation id and the MCP boundary as
    `internal_error`; the text is never sent.
    """

    code = "internal_error"


class IdempotencyKeyReusedError(ConflictError):
    """An idempotency key was replayed with a different payload.

    Still a plain `conflict` for REST and MCP (same code, same text, no `reason`); the subtype
    only lets an adapter tell this case apart without comparing message strings.
    """

    def __init__(self) -> None:
        super().__init__("idempotency key was already used with another payload")
