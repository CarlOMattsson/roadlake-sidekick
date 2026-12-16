"""Shopping on the device tool gateway (ADR-016): the lists, their items and the batch tick-off.

The tools are the ones Claude calls; these tests check what the device edge adds: each row's
capability (a read, and a write that also needs the read capability), that the capabilities the
watch holds for its own routes open none of them, that naming a gift recipient needs the Contacts
capability, that a refused call changes nothing and echoes nothing, and that what a phone adds is
the owner's own, found again by the same tools.
"""

from __future__ import annotations

from typing import Any
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from sidekick.companion.cli import PRESETS
from sidekick.companion.device_tools import DEVICE_TOOLS, NOT_ON_DEVICES, Offline
from tests.support.companion import bearer, companion_app, owner, paired_token

BASE = "/companion/v1/tools/"
READ = "companion:shoppinglist:read"
WRITE = "companion:shoppinglist:write"
SECRET = "Hemlig vara Zebulon"
READS = ("list_shopping_lists", "get_shopping_list")
WRITES = (
    "create_shopping_list",
    "update_shopping_list",
    "add_shopping_items",
    "update_shopping_item",
    "set_shopping_item_purchased",
    "set_shopping_items_purchased",
)
SHOPPING_TOOLS = (*READS, *WRITES)


def post(
    client: TestClient, token: str, tool: str, body: dict[str, Any], *, write: bool = True
) -> Any:
    key = {"Idempotency-Key": f"shop-key-{uuid4().hex[:12]}"} if write else {}
    return client.post(BASE + tool, headers={**bearer(token), **key}, json=body)


def structured(response: Any) -> dict[str, Any]:
    assert response.status_code == 200, response.text
    return dict(response.json()["structured"])


def forbidden(response: Any) -> None:
    assert response.status_code == 403, response.text
    assert response.json()["code"] == "forbidden"
    assert SECRET not in response.text


@pytest.fixture
def app() -> FastAPI:
    return companion_app()


def test_the_shopping_rows_sit_under_capabilities_the_watch_does_not_hold() -> None:
    for name in SHOPPING_TOOLS:
        row = DEVICE_TOOLS[name]
        assert name not in NOT_ON_DEVICES
        assert row.capability == (READ if name in READS else WRITE), name
        assert row.also == (None if name in READS else READ), name
        assert row.capability not in PRESETS["watch"], name
    # What waits in the phone's outbox when no network answers: adding and ticking off one item.
    assert {name for name in SHOPPING_TOOLS if DEVICE_TOOLS[name].offline is Offline.QUEUE} == {
        "add_shopping_items",
        "set_shopping_item_purchased",
    }


@pytest.mark.integration
def test_a_phone_keeps_a_list_adds_items_and_ticks_them_off(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        token = paired_token(client, app, user_id, scopes={READ, WRITE})
        created = structured(post(client, token, "create_shopping_list", {"name": "Veckan"}))
        list_id = created["shopping_list"]["id"]
        added = structured(
            post(
                client,
                token,
                "add_shopping_items",
                {
                    "list_id": list_id,
                    "items": [
                        {"name": "Mjölk", "client_ref": "milk"},
                        {"name": "Bröd", "client_ref": "bread"},
                    ],
                },
            )
        )
        assert added["open_count"] == 2
        shown = structured(
            post(client, token, "get_shopping_list", {"list_id": list_id}, write=False)
        )
        by_name = {item["name"]: item for item in shown["items"]}
        assert set(by_name) == {"Mjölk", "Bröd"}

        renamed = structured(
            post(
                client,
                token,
                "update_shopping_item",
                {
                    "item_id": by_name["Mjölk"]["id"],
                    "version": by_name["Mjölk"]["version"],
                    "item": {"name": "Havremjölk"},
                },
            )
        )["item"]
        assert renamed["name"] == "Havremjölk"
        bought = structured(
            post(
                client,
                token,
                "set_shopping_item_purchased",
                {
                    "item_id": renamed["id"],
                    "version": renamed["version"],
                    "purchased": True,
                },
            )
        )
        assert bought["open_count"] == 1
        batch = structured(
            post(
                client,
                token,
                "set_shopping_items_purchased",
                {
                    "items": [
                        {"item_id": by_name["Bröd"]["id"], "version": by_name["Bröd"]["version"]}
                    ],
                    "purchased": True,
                },
            )
        )
        assert batch["open_count"] == 0

        archived = structured(
            post(
                client,
                token,
                "update_shopping_list",
                {
                    "list_id": list_id,
                    "name": "Veckan",
                    "version": created["shopping_list"]["version"],
                    "archived": True,
                },
            )
        )["shopping_list"]
        assert archived["archived"] is True
        lists = structured(post(client, token, "list_shopping_lists", {}, write=False))
        assert [item["id"] for item in lists["lists"]] == []


@pytest.mark.integration
def test_each_shopping_row_is_forbidden_without_its_capability_and_changes_nothing(
    app: FastAPI,
) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        full = paired_token(client, app, user_id, scopes={READ, WRITE})
        created = structured(post(client, full, "create_shopping_list", {"name": "Veckan"}))
        list_id = created["shopping_list"]["id"]
        structured(
            post(
                client,
                full,
                "add_shopping_items",
                {"list_id": list_id, "items": [{"name": "Ägg", "client_ref": "egg"}]},
            )
        )
        item = structured(
            post(client, full, "get_shopping_list", {"list_id": list_id}, write=False)
        )["items"][0]
        calls: dict[str, dict[str, Any]] = {
            "list_shopping_lists": {},
            "get_shopping_list": {"list_id": list_id},
            "create_shopping_list": {"name": SECRET},
            "update_shopping_list": {
                "list_id": list_id,
                "version": created["shopping_list"]["version"],
                "name": SECRET,
                "archived": False,
            },
            "add_shopping_items": {
                "list_id": list_id,
                "items": [{"name": SECRET, "client_ref": "secret"}],
            },
            "update_shopping_item": {
                "item_id": item["id"],
                "version": item["version"],
                "item": {"name": SECRET},
            },
            "set_shopping_item_purchased": {
                "item_id": item["id"],
                "version": item["version"],
                "purchased": True,
            },
            "set_shopping_items_purchased": {
                "items": [{"item_id": item["id"], "version": item["version"]}],
                "purchased": True,
            },
        }
        assert set(calls) == set(SHOPPING_TOOLS)

        # A read capability does not write; a write capability alone does not read; the
        # capabilities of other rooms and the watch's own shopping capabilities open none.
        read_only = paired_token(client, app, user_id, scopes={READ})
        write_only = paired_token(client, app, user_id, scopes={WRITE})
        other = paired_token(
            client, app, user_id, scopes={"companion:journal:read", "companion:contacts:read"}
        )
        watch = paired_token(client, app, user_id, scopes=PRESETS["watch"])
        for tool, body in calls.items():
            is_read = tool in READS
            for stranger in (other, watch):
                forbidden(post(client, stranger, tool, body, write=not is_read))
            if is_read:
                forbidden(post(client, write_only, tool, body, write=False))
                assert post(client, read_only, tool, body, write=False).status_code == 200
            else:
                forbidden(post(client, read_only, tool, body))
                forbidden(post(client, write_only, tool, body))

        # Nothing a refused call tried was done: the list and its item are as they were made.
        shown = structured(
            post(client, full, "get_shopping_list", {"list_id": list_id}, write=False)
        )
        assert [(entry["name"], entry["version"]) for entry in shown["items"]] == [
            ("Ägg", item["version"])
        ]
        assert shown["shopping_list"]["name"] == "Veckan"


@pytest.mark.integration
def test_naming_a_gift_recipient_needs_the_contacts_capability_as_well(app: FastAPI) -> None:
    user_id = owner(app)
    with TestClient(app) as client:
        contacts = paired_token(
            client, app, user_id, scopes={"companion:contacts:read", "companion:contacts:write"}
        )
        contact = structured(post(client, contacts, "create_contact", {"display_name": "Mormor"}))[
            "contact"
        ]
        shopping = paired_token(client, app, user_id, scopes={READ, WRITE})
        list_id = structured(post(client, shopping, "create_shopping_list", {"name": "Present"}))[
            "shopping_list"
        ]["id"]
        gift = {
            "list_id": list_id,
            "items": [
                {"name": "Blommor", "client_ref": "gift", "recipient_contact_id": contact["id"]}
            ],
        }

        # The shopping capabilities do not reach a Contact: the gift is refused, nothing is added.
        forbidden(post(client, shopping, "add_shopping_items", gift))
        empty = structured(
            post(client, shopping, "get_shopping_list", {"list_id": list_id}, write=False)
        )
        assert empty["items"] == []

        both = paired_token(client, app, user_id, scopes={READ, WRITE, "companion:contacts:read"})
        structured(post(client, both, "add_shopping_items", gift))
        named = structured(
            post(client, both, "get_shopping_list", {"list_id": list_id}, write=False)
        )
        assert named["items"][0]["recipient_contact_name"] == "Mormor"
        # Without the Contacts capability the item shows, only without the name.
        bare = structured(
            post(client, shopping, "get_shopping_list", {"list_id": list_id}, write=False)
        )
        assert bare["items"][0]["name"] == "Blommor"
        assert "Mormor" not in str(bare)
