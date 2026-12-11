"""A valid decision ticket for a generated call, for tests that sweep every tool.

A tool that takes nothing but a ticket (`TICKET_REQUIRED_META`) refuses a sample call before its
scopes and its owner filter are tried. These sweeps ask what happens behind that door, so they act
as the worst case: a caller who holds a ticket that is good for exactly this call.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from fastmcp import FastMCP

from sidekick.mcp.change_source import OwnerDecisionsFromTheApp
from sidekick.mcp.decision_ticket import TICKET_ARGUMENT, binding_of, ticket_required
from sidekick.shared.types import Actor


def with_ticket(
    server: FastMCP,
    actor: Actor,
    tool: str,
    tool_meta: Mapping[str, object] | None,
    arguments: dict[str, Any],
) -> dict[str, Any]:
    """`arguments` with a ticket the server itself would have signed, when the tool demands one."""

    if not ticket_required(tool_meta):
        return arguments
    binding = binding_of(tool_meta)
    entry = None if binding is None else binding.entry(tool, arguments)
    assert entry is not None, f"{tool} demands a ticket and the call names nothing to bind it to"
    guard = next(m for m in server.middleware if isinstance(m, OwnerDecisionsFromTheApp))
    ticket = guard._tickets.issue(entry, owner=str(actor.user_id), client="stdio")
    return {**arguments, TICKET_ARGUMENT: ticket}
