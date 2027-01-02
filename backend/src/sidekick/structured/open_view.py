"""What `get_open_view` answers: where the owner's browser workspace stands, as closed records."""

from __future__ import annotations

from uuid import UUID

from pydantic import Field

from sidekick.open_view.domain import ObjectKind, Room, View
from sidekick.structured.base import Output


# A record that is open or marked; only `kind` and `withheld` when it may not be read. Comments and
# not docstrings: a docstring would be sent in the tool's output schema.
class OpenRecordOutput(Output):
    kind: ObjectKind
    withheld: bool = False
    id: UUID | None = None
    title: str | None = None
    version: int | None = None


class OpenViewOutput(Output):
    open: bool
    room: Room | None = None
    view: View | None = None
    seen_seconds_ago: int | None = None
    object: OpenRecordOutput | None = None
    marked: list[OpenRecordOutput] = Field(default_factory=list[OpenRecordOutput])
