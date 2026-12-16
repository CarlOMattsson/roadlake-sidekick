"""Whether a JSON Schema changed only in ways an older client survives (ADR-016).

The input schema of a device tool is a contract with installed apps. A request an old app sends must
still be valid, so a schema may only grow: a new optional property, a wider bound, a longer enum.
`breaking_changes(old, new)` lists what is not that, one line each, with the path. A keyword the
checker does not understand in the old schema is itself a finding, so the rule is never silently
weaker than it looks.
"""

from __future__ import annotations

from typing import Any

# Keywords that need no comparison: they describe the schema and do not change what is valid.
_HARMLESS = frozenset(
    {"title", "description", "default", "examples", "$defs", "$schema", "$id", "deprecated"}
)
_UPPER_BOUNDS = ("maxLength", "maxItems", "maximum", "exclusiveMaximum", "maxProperties")
_LOWER_BOUNDS = ("minLength", "minItems", "minimum", "exclusiveMinimum", "minProperties")
_HANDLED = frozenset(
    {
        "type",
        "properties",
        "required",
        "additionalProperties",
        "items",
        "enum",
        "const",
        "anyOf",
        "oneOf",
        "pattern",
        "format",
        "uniqueItems",
        "$ref",
        *_UPPER_BOUNDS,
        *_LOWER_BOUNDS,
    }
)


def _types(schema: dict[str, Any]) -> set[str] | None:
    declared = schema.get("type")
    if declared is None:
        return None
    return set(declared) if isinstance(declared, list) else {declared}


class _Checker:
    def __init__(self, old_root: dict[str, Any], new_root: dict[str, Any]) -> None:
        self._old_root = old_root
        self._new_root = new_root
        self.findings: list[str] = []

    @staticmethod
    def _resolve(schema: Any, root: dict[str, Any]) -> Any:
        while isinstance(schema, dict) and "$ref" in schema:
            schema = root["$defs"][schema["$ref"].rsplit("/", 1)[1]]
        return schema

    def compare(self, old: Any, new: Any, path: str) -> None:
        old = self._resolve(old, self._old_root)
        new = self._resolve(new, self._new_root)
        if not isinstance(old, dict) or not isinstance(new, dict):
            if old != new:
                self.findings.append(f"{path}: not comparable")
            return
        for keyword in old:
            if keyword not in _HANDLED and keyword not in _HARMLESS:
                self.findings.append(f"{path}: the checker does not understand `{keyword}`")
        self._types(old, new, path)
        self._object(old, new, path)
        self._bounds(old, new, path)
        self._values(old, new, path)
        if "items" in old:
            if "items" not in new:
                self.findings.append(f"{path}: items removed")
            else:
                self.compare(old["items"], new["items"], f"{path}[]")
        for keyword in ("anyOf", "oneOf"):
            for position, branch in enumerate(old.get(keyword, [])):
                options = new.get(keyword, [])
                if not any(self._accepts(branch, option) for option in options):
                    self.findings.append(f"{path}: {keyword}[{position}] is no longer accepted")

    def _accepts(self, old: Any, new: Any) -> bool:
        probe = _Checker(self._old_root, self._new_root)
        probe.compare(old, new, "")
        return not probe.findings

    def _types(self, old: dict[str, Any], new: dict[str, Any], path: str) -> None:
        before, after = _types(old), _types(new)
        if before is not None and after is not None and not before <= after:
            self.findings.append(f"{path}: type {sorted(before)} became {sorted(after)}")

    def _object(self, old: dict[str, Any], new: dict[str, Any], path: str) -> None:
        old_properties = old.get("properties", {})
        new_properties = new.get("properties", {})
        for name, schema in old_properties.items():
            if name not in new_properties:
                self.findings.append(f"{path}.{name}: property removed")
            else:
                self.compare(schema, new_properties[name], f"{path}.{name}")
        added = set(new.get("required", [])) - set(old.get("required", []))
        for name in sorted(added):
            self.findings.append(f"{path}.{name}: became required")
        if (
            old.get("additionalProperties") is not False
            and new.get("additionalProperties") is False
        ):
            self.findings.append(f"{path}: additional properties are no longer accepted")

    def _bounds(self, old: dict[str, Any], new: dict[str, Any], path: str) -> None:
        for keyword in _UPPER_BOUNDS:
            if keyword in new and (keyword not in old or new[keyword] < old[keyword]):
                self.findings.append(f"{path}: {keyword} narrowed")
        for keyword in _LOWER_BOUNDS:
            if keyword in new and (keyword not in old or new[keyword] > old[keyword]):
                self.findings.append(f"{path}: {keyword} narrowed")

    def _values(self, old: dict[str, Any], new: dict[str, Any], path: str) -> None:
        if "enum" in new and (
            "enum" not in old or not set(map(str, old["enum"])) <= set(map(str, new["enum"]))
        ):
            if "const" in old and old["const"] in new["enum"]:
                return
            self.findings.append(f"{path}: enum narrowed")
        if "const" in new and old.get("const") != new["const"]:
            self.findings.append(f"{path}: const changed")
        for keyword in ("pattern", "format"):
            if keyword in new and old.get(keyword) != new[keyword]:
                self.findings.append(f"{path}: {keyword} changed")
        # Requiring distinct items narrows what is valid; no longer requiring it only widens.
        if new.get("uniqueItems") and not old.get("uniqueItems"):
            self.findings.append(f"{path}: uniqueItems added")


def breaking_changes(old: dict[str, Any], new: dict[str, Any]) -> list[str]:
    """What an app that sends requests valid under `old` can no longer send under `new`."""

    checker = _Checker(old, new)
    checker.compare(old, new, "$")
    return checker.findings
