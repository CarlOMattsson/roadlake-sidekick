"""`sidekick.mcp.tool_scopes` names the scopes the server really asks for.

The tool reference prints that table, so it must not name fewer scopes than the server refuses on.
Every tool is called against a real server with sample arguments:

- with all scopes but one, a tool that is refused for lack of that scope must name it in its entry;
- with exactly the scopes its entry names, a tool is never refused;
- without any of the scopes of an "at least one of" entry, a tool is refused.

A call with sample arguments can fail validation before a use case checks its scope, so this proves
the table covers what the server refuses on, not that every listed scope is observed.
"""

from collections.abc import Collection
from typing import Any

import pytest
from fastmcp import Client

from sidekick.api.app import Container, create_container
from sidekick.mcp.health_access import RUN_TOOLS
from sidekick.mcp.server import Channel, create_mcp_server
from sidekick.mcp.tool_scopes import TOOL_SCOPES
from sidekick.shared.auth import MCP_SCOPES
from sidekick.shared.types import Actor
from tests.db import database_factory
from tests.support.app_origin import origin_for
from tests.support.decision_tickets import with_ticket
from tests.support.mcp_scope_gate import EXTRA_ARGUMENTS, _code, _sample
from tests.support.settings import make_settings


@pytest.fixture
def container_and_owner() -> tuple[Container, Any]:
    container = create_container(make_settings(web_enabled=True), database_factory())
    owner = container.auth.provision_user("scope_table", "Scope Table")
    return container, owner


async def _codes(
    container: Container, actor: Actor, names: Collection[str]
) -> dict[str, str | None]:
    """The error code (None for a success) of a sample call to each named tool."""
    # As the owner's own local process: the sweep holds the automation scopes too, which a token
    # would be refused health data for.
    server = create_mcp_server(
        container,
        actor_provider=lambda: actor,
        enable_auth=False,
        channel=Channel(owner_process=True),
    )
    codes: dict[str, str | None] = {}
    async with Client(server) as client:
        # The tools only a run calls come last: after one, the session reads no health data.
        for tool in sorted(await client.list_tools(), key=lambda item: item.name in RUN_TOOLS):
            if tool.name in names:
                arguments = _sample(tool.inputSchema, tool.inputSchema, top=True)
                arguments |= EXTRA_ARGUMENTS.get(tool.name, {})
                arguments = with_ticket(server, actor, tool.name, tool.meta, arguments)
                result = await client.call_tool(
                    tool.name, arguments, meta=origin_for(tool.name), raise_on_error=False
                )
                codes[tool.name] = _code(result)
    return codes


# One test per scope and per group of tools that share a scope set. The sweep is the slowest of the
# contract tests, and as one test it was a single worker's 80 seconds at the end of a parallel run.
_BY_SCOPES: dict[frozenset[str], list[str]] = {}
for _name, _scopes in TOOL_SCOPES.items():
    _BY_SCOPES.setdefault(_scopes.everything(), []).append(_name)
_GROUPS = [
    (scopes, names) for scopes, names in sorted(_BY_SCOPES.items(), key=lambda one: sorted(one[0]))
]


@pytest.mark.asyncio
@pytest.mark.integration
@pytest.mark.parametrize("scope", MCP_SCOPES)
async def test_the_table_names_every_scope_a_tool_is_refused_for(
    scope: str, container_and_owner: tuple[Container, Any]
) -> None:
    container, owner = container_and_owner
    codes = await _codes(container, Actor(owner, frozenset(MCP_SCOPES) - {scope}), TOOL_SCOPES)
    assert set(codes) == set(TOOL_SCOPES)
    undeclared = [
        name
        for name, code in codes.items()
        if code == "forbidden" and scope not in TOOL_SCOPES[name].everything()
    ]

    assert undeclared == []


@pytest.mark.asyncio
@pytest.mark.integration
@pytest.mark.parametrize(
    ("scopes", "names"), _GROUPS, ids=[f"group-{index}" for index in range(len(_GROUPS))]
)
async def test_a_session_with_exactly_the_scopes_in_the_table_is_not_refused(
    scopes: frozenset[str], names: list[str], container_and_owner: tuple[Container, Any]
) -> None:
    container, owner = container_and_owner
    codes = await _codes(container, Actor(owner, scopes), names)

    assert [name for name, code in codes.items() if code == "forbidden"] == []


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_session_without_any_of_the_listed_scopes_is_refused(
    container_and_owner: tuple[Container, Any],
) -> None:
    container, owner = container_and_owner
    by_any_of: dict[frozenset[str], list[str]] = {}
    for name, scopes in TOOL_SCOPES.items():
        if scopes.any_of:
            by_any_of.setdefault(frozenset(scopes.any_of), []).append(name)

    not_refused: list[str] = []
    for any_of, names in by_any_of.items():
        codes = await _codes(container, Actor(owner, frozenset(MCP_SCOPES) - any_of), names)
        not_refused += [name for name, code in codes.items() if code != "forbidden"]

    assert not_refused == []
