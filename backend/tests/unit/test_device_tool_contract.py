"""The input schema of a device tool only grows (ADR-016); the contract names the tools.

An installed app sends requests valid under the schema it was built against. The baseline
`contracts/device-tool-inputs.baseline.json` holds those schemas; the gate below fails when a tool's
current schema stops accepting something the baseline accepted. The baseline is only ever widened
or extended with a new tool, in a reviewed change: regenerate it with
`uv run --project backend python -m sidekick.api.export_companion_contract --tool-inputs
--output contracts/device-tool-inputs.baseline.json`, and read the diff.
"""

from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Any

import pytest

from sidekick.api.export_companion_contract import build_contract, device_tool_inputs
from sidekick.companion.device_tools import DEVICE_TOOLS
from tests.support.schema_additive import breaking_changes

REPO = Path(__file__).resolve().parents[3]
BASELINE = REPO / "contracts" / "device-tool-inputs.baseline.json"
REGENERATE = (
    "uv run --project backend python -m sidekick.api.export_companion_contract "
    "--tool-inputs --output contracts/device-tool-inputs.baseline.json"
)


def _baseline() -> dict[str, Any]:
    return json.loads(BASELINE.read_text(encoding="utf-8"))


def test_every_device_tool_has_a_baseline_and_none_is_left_over() -> None:
    assert set(_baseline()) == set(DEVICE_TOOLS), f"Regenerate the baseline with: {REGENERATE}"


@pytest.mark.parametrize("name", sorted(DEVICE_TOOLS))
def test_a_device_tools_input_schema_has_only_grown_since_the_baseline(name: str) -> None:
    current = device_tool_inputs()[name]
    assert breaking_changes(_baseline()[name], current) == []


def test_the_baseline_equals_the_current_schemas_until_a_release_widens_one() -> None:
    # Before the first release the baseline is the schemas as first listed.
    assert _baseline() == device_tool_inputs(), f"Regenerate the baseline with: {REGENERATE}"


def test_the_published_contract_documents_each_tool_route_with_the_tools_own_schemas() -> None:
    contract = build_contract()
    operations = {
        operation["operationId"]: operation
        for item in contract["paths"].values()
        for operation in item.values()
    }
    for tool in DEVICE_TOOLS.values():
        route = contract["paths"][f"/companion/v1/tools/{tool.name}"]["post"]
        assert route is operations[f"tool.{tool.name}"] or route == operations[f"tool.{tool.name}"]
        assert route["x-sidekick-tool"] == tool.name
        assert route["x-sidekick-capability"] == tool.capability
        assert route.get("x-sidekick-also-capability") == tool.also
        ref = route["requestBody"]["content"]["application/json"]["schema"]["$ref"]
        schema = contract["components"]["schemas"][ref.rsplit("/", 1)[1]]
        assert schema["additionalProperties"] is False
        # The key travels in the header, so it is not a body field of the published schema.
        assert "idempotency_key" not in schema["properties"]
        assert "idempotency_key" not in schema.get("required", [])
    set_priorities = contract["paths"]["/companion/v1/tools/set_priorities"]["post"]
    assert {item["name"] for item in set_priorities["parameters"]} == {"Idempotency-Key"}


# --- the gate catches a deliberately broken change --------------------------------------------


def _schema() -> dict[str, Any]:
    return {
        "type": "object",
        "additionalProperties": False,
        "required": ["version"],
        "properties": {
            "version": {"type": "integer", "minimum": 1, "maximum": 10},
            "tier": {"enum": ["top", "important"]},
            "title": {"type": "string", "maxLength": 80},
            "items": {"type": "array", "maxItems": 3, "items": {"$ref": "#/$defs/Item"}},
        },
        "$defs": {
            "Item": {
                "type": "object",
                "additionalProperties": False,
                "properties": {"op": {"enum": ["add", "remove"]}},
            }
        },
    }


def _changed(edit: Any) -> dict[str, Any]:
    schema = copy.deepcopy(_schema())
    edit(schema)
    return schema


def test_an_unchanged_schema_and_an_additive_one_pass() -> None:
    assert breaking_changes(_schema(), _schema()) == []

    def widen(schema: dict[str, Any]) -> None:
        schema["properties"]["note"] = {"type": "string"}  # a new optional property
        schema["properties"]["version"]["maximum"] = 20  # a wider bound
        schema["properties"]["tier"]["enum"].append("not_now")  # a longer enum
        schema["properties"]["title"]["maxLength"] = 120
        schema["properties"]["items"]["maxItems"] = 5
        schema["$defs"]["Item"]["properties"]["op"]["enum"].append("move")

    assert breaking_changes(_schema(), _changed(widen)) == []


def test_a_list_of_distinct_items_may_stop_being_one_but_not_become_one() -> None:
    distinct = _changed(lambda s: s["properties"]["items"].update(uniqueItems=True))
    assert breaking_changes(distinct, distinct) == []
    assert breaking_changes(distinct, _schema()) == []


@pytest.mark.parametrize(
    ("edit", "finding"),
    [
        (lambda s: s["properties"].pop("title"), "property removed"),
        (lambda s: s["required"].append("title"), "became required"),
        (lambda s: s["properties"]["tier"]["enum"].pop(), "enum narrowed"),
        (lambda s: s["properties"]["version"].update(maximum=5), "maximum narrowed"),
        (lambda s: s["properties"]["version"].update(minimum=2), "minimum narrowed"),
        (lambda s: s["properties"]["title"].update(maxLength=40), "maxLength narrowed"),
        (lambda s: s["properties"]["items"].update(maxItems=2), "maxItems narrowed"),
        (lambda s: s["properties"]["version"].update(type="string"), "type"),
        (lambda s: s["$defs"]["Item"]["properties"]["op"]["enum"].pop(), "enum narrowed"),
        (lambda s: s["properties"]["title"].update(pattern="^a"), "pattern changed"),
        (lambda s: s["properties"]["items"].update(uniqueItems=True), "uniqueItems added"),
    ],
)
def test_a_breaking_change_is_found(edit: Any, finding: str) -> None:
    found = breaking_changes(_schema(), _changed(edit))
    assert found and any(finding in line for line in found), found
