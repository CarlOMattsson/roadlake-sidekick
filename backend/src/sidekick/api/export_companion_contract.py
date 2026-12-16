"""Export the companion (Android) API contract deterministically.

The companion routes under `/companion/v1/` are kept out of the browser OpenAPI document
(`contracts/openapi.generated.json`), so the paired app's client had no machine-readable
description of them. This module builds one from the registered routes themselves, as an
OpenAPI 3.1 document: every route with its operation name, path, query and header parameters,
JSON request body and size cap, whether it needs a device credential and which device capability
it checks, and the closed vocabulary of refusals (`PROBLEMS`) as the shared error schema.

What a successful call returns is the structured content of the MCP tool of the same name; those
shapes are the output schemas of `contracts/mcp-tools.generated.json` and are not repeated here.

CI regenerates the file and fails on a diff, like the other contract snapshots.
"""

import argparse
import copy
import json
from pathlib import Path
from typing import Any, cast

from fastapi.openapi.utils import get_openapi
from fastapi.routing import APIRoute

from sidekick.api.companion import (
    API_VERSION,
    PROBLEMS,
    CompanionRouteSpec,
    RequestBody,
    create_companion_router,
)
from sidekick.companion.device_tools import DEVICE_TOOLS, DeviceTool
from sidekick.companion.operations import OPERATIONS, CompanionOperation

MCP_CONTRACT = Path(__file__).resolve().parents[4] / "contracts" / "mcp-tools.generated.json"
TOOL_OPERATION_PREFIX = "tool."
IDEMPOTENCY_ARGUMENT = "idempotency_key"
PROBLEM_SCHEMA = "Problem"
BEARER_SCHEME = "companionBearer"
JSON = "application/json"
PROBLEM_JSON = "application/problem+json"
# FastAPI adds its own 422 and validation schemas to every route with input; the companion
# answers its closed envelope instead.
_FASTAPI_VALIDATION_SCHEMAS = ("HTTPValidationError", "ValidationError")


def _capability(operation: str) -> CompanionOperation | None:
    """The capability entry for a route's operation name: the name itself, or the entry whose
    name it extends (`push.reminders.ack` is checked as `push.reminders`)."""

    matching = (
        candidate
        for candidate in OPERATIONS
        if operation == candidate.name or operation.startswith(candidate.name + ".")
    )
    return max(matching, key=lambda candidate: len(candidate.name), default=None)


def _device_tool(operation: str) -> DeviceTool | None:
    """The row of `DEVICE_TOOLS` a `tool.<name>` operation is the route of."""

    if not operation.startswith(TOOL_OPERATION_PREFIX):
        return None
    return DEVICE_TOOLS.get(operation.removeprefix(TOOL_OPERATION_PREFIX))


def mcp_tools() -> dict[str, dict[str, Any]]:
    """The MCP tools by name, from the committed tool contract (a test keeps it current)."""

    return {tool["name"]: tool for tool in json.loads(MCP_CONTRACT.read_text(encoding="utf-8"))}


def _component(name: str, schema: dict[str, Any], schemas: dict[str, Any]) -> dict[str, str]:
    """Put a JSON Schema and its `$defs` into the components under `name`; return its `$ref`."""

    def rewrite(node: object) -> object:
        if isinstance(node, dict):
            fields = cast("dict[str, object]", node)
            return {
                key: (
                    f"#/components/schemas/{name}_{value.rsplit('/', 1)[1]}"
                    if key == "$ref" and isinstance(value, str) and value.startswith("#/$defs/")
                    else rewrite(value)
                )
                for key, value in fields.items()
            }
        if isinstance(node, list):
            return [rewrite(item) for item in cast("list[object]", node)]
        return node

    body = copy.deepcopy(schema)
    for key, value in body.pop("$defs", {}).items():
        schemas[f"{name}_{key}"] = rewrite(value)
    schemas[name] = rewrite(body)
    return {"$ref": f"#/components/schemas/{name}"}


def tool_input_schema(tool: dict[str, Any]) -> dict[str, Any]:
    """The tool's input schema as a device sends it: the key is a header, not a field."""

    schema = copy.deepcopy(tool["inputSchema"])
    schema.get("properties", {}).pop(IDEMPOTENCY_ARGUMENT, None)
    required = [name for name in schema.get("required", []) if name != IDEMPOTENCY_ARGUMENT]
    if required:
        schema["required"] = required
    else:
        schema.pop("required", None)
    return schema


def _document_tool(
    operation: dict[str, Any], tool: DeviceTool, spec: CompanionRouteSpec, schemas: dict[str, Any]
) -> None:
    """The device tool route: the MCP tool's own input and output schemas and its capability."""

    mcp_tool = mcp_tools()[tool.name]
    operation["x-sidekick-capability"] = tool.capability
    if tool.also is not None:
        operation["x-sidekick-also-capability"] = tool.also
    operation["x-sidekick-tool"] = tool.name
    operation["x-sidekick-offline"] = tool.offline.value
    if spec.body is None:
        raise ValueError(f"device tool route {spec.operation} declares no body")
    operation["requestBody"] = {
        "required": True,
        "content": {
            JSON: {
                "schema": _component(f"ToolInput_{tool.name}", tool_input_schema(mcp_tool), schemas)
            }
        },
        "x-sidekick-max-bytes": spec.body.max_bytes,
    }
    output = mcp_tool.get("outputSchema")
    structured = (
        _component(f"ToolOutput_{tool.name}", output, schemas) if output else {"type": "object"}
    )
    operation["responses"]["200"] = {
        "description": "The tool's structured content, and the decision tickets it issued.",
        "content": {
            JSON: {
                "schema": {
                    "type": "object",
                    "required": ["api_version", "tool", "structured"],
                    "properties": {
                        "api_version": {"type": "string", "const": API_VERSION},
                        "tool": {"type": "string", "const": tool.name},
                        "structured": structured,
                        "tickets": {"type": "object", "additionalProperties": {"type": "string"}},
                    },
                }
            }
        },
    }


def _documented(route: APIRoute, spec: CompanionRouteSpec) -> APIRoute:
    """A copy of the route that the OpenAPI generator will include, named by its operation."""

    shown = copy.copy(route)
    shown.include_in_schema = True
    shown.operation_id = spec.operation
    shown.summary = shown.operation_id
    return shown


def _problem_schema() -> dict[str, Any]:
    reasons = sorted({reason for kind in PROBLEMS for reason in kind.reasons})
    extras = sorted({field for kind in PROBLEMS for field in kind.extra_fields})
    return {
        "type": "object",
        "title": "Companion problem",
        "description": (
            "The one envelope of every refusal. `code` is closed; the text of the server's own "
            "message and any input is never echoed."
        ),
        "required": ["type", "title", "status", "code", "api_version", "correlation_id"],
        "properties": {
            "type": {"type": "string", "description": "urn:sidekick:companion:v1:error:{code}"},
            "title": {"type": "string"},
            "status": {"type": "integer"},
            "code": {"type": "string", "enum": sorted({kind.code for kind in PROBLEMS})},
            "reason": {"type": "string", "enum": reasons},
            "api_version": {"type": "string", "const": API_VERSION},
            "correlation_id": {"type": "string"},
            **{field: {"type": "string"} for field in extras},
        },
    }


def _problems() -> list[dict[str, Any]]:
    return [
        {
            "status": kind.status,
            "code": kind.code,
            "title": kind.title,
            **({"reasons": list(kind.reasons)} if kind.reasons else {}),
            **({"headers": list(kind.headers)} if kind.headers else {}),
            **({"extra_fields": list(kind.extra_fields)} if kind.extra_fields else {}),
        }
        for kind in sorted(PROBLEMS, key=lambda kind: (kind.status, kind.code))
    ]


def _request_body(body: RequestBody[Any], schemas: dict[str, Any]) -> dict[str, Any]:
    """The operation's `requestBody`; the model and the schemas it names go into `components`."""

    schema = body.model.model_json_schema(ref_template="#/components/schemas/{model}")
    schemas.update(schema.pop("$defs", {}))
    schemas[body.model.__name__] = schema
    return {
        "required": body.required,
        "content": {
            body.content_type: {"schema": {"$ref": f"#/components/schemas/{body.model.__name__}"}}
        },
        "x-sidekick-max-bytes": body.max_bytes,
    }


def build_contract() -> dict[str, Any]:
    """The contract of every companion route, whatever rooms an instance enables."""

    router = create_companion_router()
    specs = {spec.operation: spec for spec in router.specs}
    routes = [
        _documented(route, specs[str(route.operation_id)])
        for route in router.routes
        if isinstance(route, APIRoute)
    ]
    document = get_openapi(
        title="Sidekick companion API",
        version=API_VERSION,
        openapi_version="3.1.0",
        description=(
            "The routes the paired companion app calls, under /companion/v1/. Every route except "
            "the pairing routes (/pair and /pair/requests...) needs the device credential as a "
            "bearer token and a device capability (`x-sidekick-capability`; a route with an "
            "`x-sidekick-alternative-capability` takes either of the two). A successful answer is "
            "the structured content of the MCP tool of the same name "
            "(contracts/mcp-tools.generated.json). Instances may leave rooms out "
            "(SIDEKICK_ENABLED_ROOMS); a route of a room that is switched off answers 404."
        ),
        routes=routes,
    )
    schemas: dict[str, Any] = document.setdefault("components", {}).setdefault("schemas", {})
    for name in _FASTAPI_VALIDATION_SCHEMAS:
        schemas.pop(name, None)
    schemas[PROBLEM_SCHEMA] = _problem_schema()
    problem_response = {
        "description": "A refusal: one of the closed codes of `x-sidekick-problems`.",
        "content": {PROBLEM_JSON: {"schema": {"$ref": f"#/components/schemas/{PROBLEM_SCHEMA}"}}},
    }
    document["components"]["securitySchemes"] = {
        BEARER_SCHEME: {"type": "http", "scheme": "bearer", "description": "The device credential."}
    }
    document["x-sidekick-problems"] = _problems()

    for path_item in document["paths"].values():
        for operation in path_item.values():
            spec = specs[operation["operationId"]]
            operation["responses"].pop("422", None)
            operation["responses"]["default"] = problem_response
            operation["security"] = [] if spec.unauthenticated else [{BEARER_SCHEME: []}]
            device_tool = _device_tool(operation["operationId"])
            if device_tool is not None:
                _document_tool(operation, device_tool, spec, schemas)
                continue
            capability = _capability(operation["operationId"])
            if capability is not None:
                operation["x-sidekick-capability"] = capability.capability
                if capability.also is not None:
                    operation["x-sidekick-also-capability"] = capability.also
                if capability.alternative is not None:
                    operation["x-sidekick-alternative-capability"] = capability.alternative
            if spec.body is not None:
                operation["requestBody"] = _request_body(spec.body, schemas)
    return document


def device_tool_inputs() -> dict[str, Any]:
    """The input schema of every device tool as a device sends it: the baseline a later release is
    compared with (`contracts/device-tool-inputs.baseline.json`, ADR-016)."""

    tools = mcp_tools()
    return {name: tool_input_schema(tools[name]) for name in sorted(DEVICE_TOOLS)}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path)
    parser.add_argument(
        "--tool-inputs",
        action="store_true",
        help="write the input schemas of the device tools (the contract baseline) instead",
    )
    args = parser.parse_args()
    document = device_tool_inputs() if args.tool_inputs else build_contract()
    rendered = json.dumps(document, indent=2, sort_keys=True) + "\n"
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(rendered)
    else:
        print(rendered, end="")


if __name__ == "__main__":
    main()
