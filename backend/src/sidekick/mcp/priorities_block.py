"""The board's compact block on a read, which a failing board may never take down."""

import logging

from sidekick.mcp.tool_context import ToolContext
from sidekick.priorities.application import READ_SCOPE as PRIORITIES_READ
from sidekick.shared.observability import log_failure
from sidekick.shared.types import Actor
from sidekick.structured.priorities import board_context

LOGGER = logging.getLogger("sidekick.mcp.priorities_block")


def priorities_block(ctx: ToolContext, actor: Actor) -> str | None:
    """The compact block of the owner's board; None without `priorities:read`, on an empty
    board, or when the board cannot be read (only the error class is logged). The read the
    block sits on goes on without it."""

    if PRIORITIES_READ not in actor.scopes:
        return None
    try:
        return board_context(ctx.container.priorities.get_board(actor))
    except Exception as error:
        log_failure(LOGGER, "priorities_block_failed", error)
        return None
