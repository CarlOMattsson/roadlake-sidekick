"""Contact writes land in the activity history, so one Contact's history can be read.

`list_assistant_activity(aggregate_type="contact", aggregate_id=...)` shows what happened to a
Contact. The entries name the Contact and the fields a change touched, never the e-mail, phone,
address or note, and only an actor who may read contacts sees them.
"""

from typing import Any
from uuid import UUID, uuid4

import pytest
from fastmcp import Client

from sidekick.api.app import Container, create_container
from sidekick.contacts.application.models import CreateContactCommand, UpdateContactCommand
from sidekick.mcp.server import create_mcp_server
from sidekick.shared.types import Actor
from tests.db import database_factory
from tests.support.settings import make_settings

OWNER_SCOPES = frozenset(
    {
        "contacts:read",
        "contacts:write",
        "projects:read",
        "tasks:read",
        "tasks:write",
    }
)
TASKS_AND_PROJECTS = frozenset({"tasks:read", "projects:read"})
TASKS_ONLY = frozenset({"tasks:read"})
EMAIL = "sentinel-contact-mail-6e1a@example.com"
PHONE = "+46700000642"
NOTE = "sentinel-contact-note-9c3d"
ADDRESS = "sentinel-contact-address-2b7f"


async def _history(container: Container, actor: Actor, **arguments: Any) -> list[dict[str, Any]]:
    server = create_mcp_server(container, actor_provider=lambda: actor, enable_auth=False)
    async with Client(server) as client:
        page = await client.call_tool("list_assistant_activity", arguments)
    assert page.structured_content is not None
    items: list[dict[str, Any]] = page.structured_content["items"]
    return items


def _contact_filter(contact_id: UUID) -> dict[str, str]:
    return {"aggregate_type": "contact", "aggregate_id": str(contact_id)}


@pytest.mark.asyncio
@pytest.mark.integration
async def test_every_contact_write_is_in_that_contacts_history_without_private_values() -> None:
    container = create_container(make_settings(), database_factory())
    owner = container.auth.provision_user("owner", "Owner")
    actor = Actor(owner, OWNER_SCOPES)
    task = container.tasks.create(actor, title="Call back", idempotency_key="task-key-001")
    bystander = container.contacts.create(actor, CreateContactCommand("Bystander"), "by-key-001")

    contact = container.contacts.create(
        actor,
        CreateContactCommand(
            "Rasmus", email=EMAIL, phone=PHONE, context_note=NOTE, address=ADDRESS
        ),
        "contact-key-001",
    )
    contact = container.contacts.update(
        actor,
        contact.id,
        contact.version,
        UpdateContactCommand(email="other@example.com", organization="Acme"),
        "contact-key-002",
    )
    contact = container.contacts.add_alias(actor, contact.id, "Ras", contact.version, "alias-001")
    alias = contact.aliases[0]
    contact = container.contacts.remove_alias(
        actor, contact.id, alias.id, contact.version, "alias-002"
    )
    container.contact_relations.link_task(actor, contact.id, task.id, "link-key-001")
    container.contact_relations.unlink_task(actor, contact.id, task.id, "link-key-002")
    contact = container.contacts.archive(actor, contact.id, contact.version, "archive-001")
    contact = container.contacts.restore(actor, contact.id, contact.version, "restore-001")

    entries = await _history(container, actor, **_contact_filter(contact.id), limit=50)

    assert [entry["operation"] for entry in reversed(entries)] == [
        "create_contact",
        "update_contact",
        "add_contact_alias",
        "remove_contact_alias",
        "link_contact_to_task",
        "unlink_contact_from_task",
        "archive_contact",
        "restore_contact",
    ]
    assert {entry["aggregate_id"] for entry in entries} == {str(contact.id)}
    assert {entry["category"] for entry in entries} == {"contact_changes"}
    assert {entry["state"] for entry in entries} == {"applied"}
    update = next(entry for entry in entries if entry["operation"] == "update_contact")
    assert update["evidence"] == {"changed_fields": ["email", "organization"]}
    link = next(entry for entry in entries if entry["operation"] == "link_contact_to_task")
    assert link["evidence"] == {"task_id": str(task.id)}
    shown = str(entries)
    for private in (EMAIL, "other@example.com", PHONE, NOTE, ADDRESS, "Acme"):
        assert private not in shown
    assert "Rasmus" in shown
    # The other Contact's history holds only its own entry.
    assert len(await _history(container, actor, **_contact_filter(bystander.id))) == 1


@pytest.mark.asyncio
@pytest.mark.integration
async def test_contact_history_needs_the_contacts_read_scope_and_the_owner() -> None:
    container = create_container(make_settings(), database_factory())
    owner = container.auth.provision_user("owner", "Owner")
    stranger = container.auth.provision_user("stranger", "Stranger")
    actor = Actor(owner, OWNER_SCOPES)
    contact = container.contacts.create(actor, CreateContactCommand("Rasmus"), "contact-key-001")
    filter_ = _contact_filter(contact.id)

    assert len(await _history(container, actor, **filter_)) == 1
    assert len(await _history(container, actor)) == 1
    for scopes in (TASKS_ONLY, TASKS_AND_PROJECTS):
        limited = Actor(owner, scopes)
        assert await _history(container, limited, **filter_) == []
        assert await _history(container, limited) == []
    assert await _history(container, Actor(stranger, OWNER_SCOPES), **filter_) == []


@pytest.mark.asyncio
@pytest.mark.integration
async def test_a_replayed_contact_write_records_nothing_twice() -> None:
    container = create_container(make_settings(), database_factory())
    owner = container.auth.provision_user("owner", "Owner")
    actor = Actor(owner, OWNER_SCOPES)
    command = CreateContactCommand("Rasmus")

    first = container.contacts.create(actor, command, "contact-key-001")
    again = container.contacts.create(actor, command, "contact-key-001")

    assert first.id == again.id
    assert len(await _history(container, actor, **_contact_filter(first.id))) == 1
    assert await _history(container, actor, **_contact_filter(uuid4())) == []
