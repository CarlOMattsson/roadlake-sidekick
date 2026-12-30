"""Acting as the assistant and as the app against the triage tools of one MCP server.

The model calls its four tools with no ticket. The app reads a result, takes the ticket out of its
`_meta` and sends it with the decision.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any
from uuid import uuid4

from fastmcp import Client
from fastmcp.client.client import CallToolResult

from sidekick.api.app import Container, create_container
from sidekick.mcp.change_source import OwnerDecisionsFromTheApp
from sidekick.mcp.decision_ticket import DECISION_TICKETS_META, TICKET_ARGUMENT, TicketEntry
from sidekick.shared.auth import MCP_SCOPES
from sidekick.shared.types import Actor
from sidekick.tasks.application.models import UpdateTaskCommand
from sidekick.tasks.domain import Task
from tests.db import database_factory
from tests.mcp.harness import SwitchableServer
from tests.support.settings import make_settings

SECRET = "zebrafinch"
"""A word put in every free text of a run; it must reach no log record."""
CONTENT_FIELDS = (
    "title",
    "description",
    "status",
    "priority",
    "due_at",
    "not_before",
    "completed_at",
    "waiting_since",
    "follow_up_at",
    "waiting_on_contact_id",
    "archived_at",
    "last_reviewed_at",
)


@dataclass
class World:
    container: Container
    server: SwitchableServer
    client: Client[Any]
    owner: Actor
    stranger: Actor

    def act_as(self, actor: Actor) -> None:
        self.server.switch.use(actor)

    def task(self, title: str, **fields: Any) -> Task:
        return self.container.tasks.create(
            self.owner, title=title, idempotency_key=f"tr-{uuid4().hex}", **fields
        )

    def read(self, task: Task) -> Task:
        store = self.container.tasks.store
        return store.transaction(
            lambda session: store.get_task(
                session, self.owner.user_id, task.id, include_archived=True
            )
        )

    def edit(self, task: Task, **fields: Any) -> None:
        current = self.read(task)
        self.container.tasks.update(
            self.owner,
            task.id,
            version=current.version,
            idempotency_key=f"tr-{uuid4().hex}",
            command=UpdateTaskCommand(**fields),
        )

    def content(self, task: Task) -> dict[str, Any]:
        current = self.read(task)
        return {field: getattr(current, field) for field in CONTENT_FIELDS}

    def sign(self, entry: TicketEntry, *, client: str = "stdio") -> str:
        """A ticket the server itself would sign, for cases the tools do not hand one out."""

        guard = next(
            item
            for item in self.server.server.middleware
            if isinstance(item, OwnerDecisionsFromTheApp)
        )
        signer = guard._tickets  # pyright: ignore[reportPrivateUsage]
        return signer.issue(entry, owner=str(self.owner.user_id), client=client)


def build_world() -> World:
    container = create_container(make_settings(), database_factory())
    owner = Actor(
        container.auth.provision_user("triage-owner", "Triage Owner"), frozenset(MCP_SCOPES)
    )
    stranger = Actor(
        container.auth.provision_user("triage-stranger", "Stranger"), frozenset(MCP_SCOPES)
    )
    server = SwitchableServer.build(container, owner)
    return World(container, server, Client(server.server), owner, stranger)


async def call(world: World, tool: str, arguments: dict[str, Any]) -> CallToolResult:
    return await world.client.call_tool(tool, arguments, raise_on_error=False)


async def ok(world: World, tool: str, arguments: dict[str, Any]) -> dict[str, Any]:
    result = await call(world, tool, arguments)
    assert not result.is_error, (tool, result.structured_content)
    assert result.structured_content is not None
    return dict(result.structured_content)


async def refused(world: World, tool: str, arguments: dict[str, Any]) -> dict[str, Any]:
    result = await call(world, tool, arguments)
    assert result.is_error, (tool, result.structured_content)
    assert result.structured_content is not None
    return dict(result.structured_content)


def tickets_of(result: CallToolResult) -> dict[str, str]:
    return dict((result.meta or {}).get(DECISION_TICKETS_META) or {})


def new_key() -> str:
    return f"tr-{uuid4().hex}"


def verdict(row: dict[str, Any], verdict: str = "done", **changes: Any) -> dict[str, Any]:
    closing = verdict in ("done", "drop", "let_go", "merge")
    return {
        "item_id": row["item_id"],
        **({"seen": row["seen"]} if "seen" in row else {}),
        "verdict": verdict,
        "reason": "already_answered" if closing else None,
        "short": f"Short {SECRET}",
        "evidence": f"Evidence {SECRET}",
        "still_open": False,
        "doubts": [],
        "sources": [
            {
                "title": f"Source {SECRET}",
                "url": f"https://mail.example.com/{SECRET}/{row['item_id']}",
                "kind": "mail",
            }
        ],
        **changes,
    }


async def start(world: World) -> str:
    started = await ok(world, "start_triage_run", {"idempotency_key": new_key()})
    return str(started["run"]["id"])


async def batch(world: World, run_id: str, pass_number: int = 1) -> dict[str, Any]:
    return await ok(world, "get_triage_batch", {"run_id": run_id, "pass_number": pass_number})


async def submit(
    world: World,
    run_id: str,
    verdicts: list[dict[str, Any]],
    *,
    finish: bool = False,
    pass_number: int = 1,
) -> dict[str, Any]:
    return await ok(
        world,
        "submit_triage_verdicts",
        {
            "run_id": run_id,
            "pass_number": pass_number,
            "verdicts": verdicts,
            "finish": finish,
            "idempotency_key": new_key(),
        },
    )


async def ready_run(world: World, choose: dict[str, dict[str, Any]] | None = None) -> str:
    """A run over every open Task, each with the verdict `choose` names by title (else done)."""

    run_id = await start(world)
    rows = (await batch(world, run_id))["rows"]
    chosen = choose or {}
    await submit(
        world,
        run_id,
        [verdict(row, **chosen.get(row["title"], {})) for row in rows],
        finish=True,
    )
    return run_id


async def checked_run(world: World, choose: dict[str, dict[str, Any]] | None = None) -> str:
    """As `ready_run`, but every closing row is judged twice, so a group may hold it."""

    run_id = await start(world)
    chosen = choose or {}
    for pass_number in (1, 2):
        rows = (await batch(world, run_id, pass_number))["rows"]
        await submit(
            world,
            run_id,
            [verdict(row, **chosen.get(row["title"], {})) for row in rows],
            pass_number=pass_number,
            finish=pass_number == 2,
        )
    return run_id


async def run_rows(world: World, run_id: str) -> tuple[dict[str, dict[str, Any]], dict[str, str]]:
    """Every row of a ready run by its Task's title, and the tickets the app is handed."""

    overview = await ok(world, "get_triage_run", {"run_id": run_id})
    rows: dict[str, dict[str, Any]] = {}
    tickets: dict[str, str] = {}
    for chapter in overview["chapters"]:
        result = await call(
            world,
            "get_triage_chapter",
            {"run_id": run_id, "chapter": chapter["chapter"], "part": chapter["part"]},
        )
        assert result.structured_content is not None
        tickets |= tickets_of(result)
        for row in result.structured_content["rows"]:
            rows[row["task"]["title"] or row["task"]["id"]] = row
    return rows, tickets


def decision_args(
    row: dict[str, Any], ticket: str | None, decision: str = "approve", **extra: Any
) -> dict[str, Any]:
    arguments = {
        "item_id": row["item_id"],
        "item_digest": row["digest"],
        "decision": decision,
        "idempotency_key": new_key(),
        **extra,
    }
    if ticket is not None:
        arguments[TICKET_ARGUMENT] = ticket
    return arguments


async def chapter(
    world: World, run_id: str, name: str, part: int = 1, surface: str | None = "desktop"
) -> tuple[dict[str, Any], dict[str, str]]:
    """One part of a chapter as the app reads it, with the tickets it is handed."""

    asked = {} if surface is None else {"surface": surface}
    result = await call(
        world, "get_triage_chapter", {"run_id": run_id, "chapter": name, "part": part, **asked}
    )
    assert not result.is_error, result.structured_content
    assert result.structured_content is not None
    return dict(result.structured_content), tickets_of(result)


def group_key(shown: dict[str, Any]) -> str:
    return f"approve_triage_group.desktop:{shown['group']['digest']}"


def group_args(shown: dict[str, Any], tickets: dict[str, str], **changes: Any) -> dict[str, Any]:
    """The call a correct view makes for the group of a chapter read."""

    group = shown["group"]
    digests = {row["item_id"]: row["digest"] for row in shown["rows"]}
    return {
        "run_id": shown["run"]["id"],
        "chapter": shown["chapter"],
        "part": shown["part"],
        "group_digest": group["digest"],
        "rows": [
            {"item_id": item_id, "item_digest": digests[item_id]} for item_id in group["item_ids"]
        ],
        "confirmed_count": len(group["item_ids"]),
        "shown_example_ids": group["example_item_ids"],
        "surface": "desktop",
        TICKET_ARGUMENT: tickets[group_key(shown)],
        "idempotency_key": new_key(),
        **changes,
    }


def decide_ticket(tickets: dict[str, str], row: dict[str, Any]) -> str:
    return tickets[f"decide_triage_item:{row['item_id']}"]
