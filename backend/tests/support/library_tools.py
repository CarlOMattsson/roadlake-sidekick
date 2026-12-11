"""Two owners, a real server and the calls that the Library and repetition tool tests share.

The texts are sentinels, so a test can look for them where they must not be: in a log, in an audit
row or in what a model is shown of a card.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any
from uuid import uuid4

from fastmcp.client.client import CallToolResult
from mcp.types import TextContent
from sqlalchemy import text

from sidekick.api.app import Container, create_container
from sidekick.shared.auth import MCP_SCOPES
from sidekick.shared.types import Actor
from tests.db import database_factory
from tests.mcp.harness import SwitchableServer
from tests.support.app_origin import APP_ORIGIN
from tests.support.settings import make_settings

PROMPT = "SENTINEL-PROMPT-alpha who wrote it?"
ANSWER = "SENTINEL-ANSWER-bravo Astrid"
TITLE = "SENTINEL-TITLE-foxtrot the source"
URL = "https://example.com/SENTINEL-URL-delta"
SECRETS = (PROMPT, ANSWER, TITLE, "SENTINEL-URL-delta")
READS = {
    "list_library",
    "search_library",
    "get_library_item",
    "get_library_page",
    "list_review_facts",
    "get_review",
    "get_review_card",
    "get_start",
    "export_library_vault",
}


@dataclass(frozen=True, slots=True)
class World:
    container: Container
    server: SwitchableServer
    owner: Actor
    stranger: Actor
    called: set[str] = field(default_factory=set[str])


def make_world(*, library: bool = True, review: bool = True) -> World:
    container = create_container(make_settings(), database_factory())
    owner = Actor(container.auth.provision_user("rep-owner", "Rep Owner"), frozenset(MCP_SCOPES))
    other = Actor(container.auth.provision_user("rep-other", "Rep Other"), frozenset(MCP_SCOPES))
    for actor in (owner, other):
        if library:
            container.library.settings.update(actor, idempotency_key=uuid4().hex, enabled=True)
        if review:
            container.review.update_settings(actor, idempotency_key=uuid4().hex, enabled=True)
    return World(container, SwitchableServer.build(container, owner), owner, other)


async def call(
    world: World, name: str, /, app: bool = False, actor: Actor | None = None, **arguments: Any
) -> CallToolResult:
    world.called.add(name)
    if "idempotency_key" not in arguments and name not in READS:
        arguments["idempotency_key"] = f"rep-{uuid4().hex}"
    async with world.server.client(actor or world.owner) as client:
        return await client.call_tool(
            name, arguments, meta=APP_ORIGIN if app else None, raise_on_error=False
        )


async def ok(
    world: World, name: str, /, app: bool = False, actor: Actor | None = None, **arguments: Any
) -> dict[str, Any]:
    result = await call(world, name, app, actor, **arguments)
    assert not result.is_error, result.structured_content
    assert result.structured_content is not None
    return result.structured_content


def refusal(result: CallToolResult) -> dict[str, Any]:
    assert result.is_error and result.structured_content is not None
    return result.structured_content


def text_of(result: CallToolResult) -> str:
    return "\n".join(block.text for block in result.content if isinstance(block, TextContent))


def count_rows(world: World, table: str) -> int:
    with world.container.session_factory.begin() as session:
        return int(session.execute(text(f"SELECT count(*) FROM sidekick.{table}")).scalar_one())  # noqa: S608


async def propose(world: World, count: int = 2, **source: Any) -> dict[str, Any]:
    """One proposal of `count` facts about a saved source; the whole reply."""

    if not source:
        saved = await ok(
            world, "save_to_library", url=URL, title=TITLE, body_markdown="Some cleaned text."
        )
        source = {"item_id": saved["item"]["id"]}
    facts = [{"prompt": f"{PROMPT} {n}", "answer": f"{ANSWER} {n}"} for n in range(count)]
    return await ok(world, "propose_review_facts", facts=facts, **source)
