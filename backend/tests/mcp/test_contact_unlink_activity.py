"""Unlinking a Contact records one activity entry, and only when a link was removed."""

from __future__ import annotations

from typing import Any

import pytest
from sqlalchemy import text

from sidekick.api.app import create_container
from sidekick.shared.auth import MCP_SCOPES
from sidekick.shared.types import Actor
from tests.db import database_factory
from tests.mcp.harness import SwitchableServer
from tests.support.app_origin import origin_for
from tests.support.settings import make_settings


@pytest.mark.asyncio
@pytest.mark.integration
async def test_unlinking_a_contact_that_is_not_linked_leaves_no_activity() -> None:
    container = create_container(make_settings(), database_factory())
    user_id = container.auth.provision_user("unlink-owner", "Unlink Owner")
    scopes = MCP_SCOPES
    actor = Actor(user_id, scopes)

    def activity_rows() -> int:
        with container.session_factory.begin() as session:
            return session.execute(
                text("SELECT count(*) FROM sidekick.domain_events WHERE owner_id = :owner"),
                {"owner": user_id},
            ).scalar_one()

    async with SwitchableServer.build(container, actor).client(actor) as client:

        async def call(name: str, arguments: dict[str, Any]) -> dict[str, Any]:
            result = await client.call_tool(name, arguments, meta=origin_for(name))
            return result.structured_content or {}

        made = await call("create_contact", {"display_name": "Sam", "idempotency_key": "ua-c-001"})
        task = await call("create_task", {"title": "Rake", "idempotency_key": "ua-t-0001"})
        args = {"contact_id": made["contact"]["id"], "task_id": task["task"]["id"]}
        await call("link_contact_to_task", {**args, "idempotency_key": "ua-link-001"})

        before = activity_rows()
        await call("unlink_contact_from_task", {**args, "idempotency_key": "ua-unlink-1"})
        after_first = activity_rows()
        await call("unlink_contact_from_task", {**args, "idempotency_key": "ua-unlink-2"})

    assert after_first == before + 1
    assert activity_rows() == after_first
