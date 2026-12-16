"""The correlation id of the request an MCP handler is running inside."""

from collections.abc import Generator
from contextlib import contextmanager
from contextvars import ContextVar
from uuid import uuid4

from fastmcp.server.dependencies import get_http_request

#: Marker used by log lines when no id is available.
UNKNOWN_CORRELATION = "unknown"

# Set only by a caller that runs a tool in process, outside an MCP HTTP request (the companion's
# device tool gateway), so its audit rows and error results carry the id of its own request.
_AMBIENT: ContextVar[str | None] = ContextVar("sidekick_ambient_correlation_id", default=None)


@contextmanager
def ambient_correlation_id(value: str) -> Generator[None]:
    """Make `value` the correlation id of every tool call made inside the block."""

    token = _AMBIENT.set(value)
    try:
        yield
    finally:
        _AMBIENT.reset(token)


def request_correlation_id() -> str | None:
    """The id the correlation middleware put on the request scope, or the ambient one, or None."""

    try:
        value = get_http_request().scope.get("sidekick.correlation_id")
    except RuntimeError:
        return _AMBIENT.get()
    return value if isinstance(value, str) else _AMBIENT.get()


def request_correlation_id_or_new() -> str:
    """The request's correlation id, or a fresh one when no HTTP request is running (stdio).

    A write path hands this to its use case so the audit event carries an id either way.
    """

    return request_correlation_id() or uuid4().hex
