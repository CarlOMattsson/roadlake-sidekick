"""Every long-running Compose service restarts by itself after a Docker or host restart (issue #69).

Without a restart policy a container stays ``Exited (0)`` after Docker restarts, and a database that
stays down takes the whole instance with it. The rule is checked per installation: every service
either has ``restart: unless-stopped`` or ``always``, or is an explicit one-shot with
``restart: "no"``. An overlay is judged together with the file it is laid over, as Compose merges
them. Files listed in ``DISPOSABLE`` are throwaway development or test stacks and are exempt. Pure
parsing, no Docker and no DB.
"""

from pathlib import Path
from typing import Any

import pytest
import yaml

REPO_ROOT = Path(__file__).resolve().parents[3]
DEPLOY = REPO_ROOT / "deploy"

# Disposable stacks: started on demand by tests or developers and recreated freely.
DISPOSABLE = {
    "compose.dev.yaml",
    "compose.test.yaml",
    "compose.ai-owned-testing-instance.yaml",
}
# An overlay and the file it is always started together with.
OVERLAYS = {"work/compose.yaml": "selfhost/compose.yaml"}
LONG_RUNNING_POLICIES = {"unless-stopped", "always"}
ONE_SHOT_POLICY = "no"


class _ComposeLoader(yaml.SafeLoader):
    """Safe loading that accepts Compose's merge tags (``!override``, ``!reset``)."""


def _tagged(loader: _ComposeLoader, _suffix: str, node: yaml.Node) -> Any:
    if isinstance(node, yaml.MappingNode):
        return loader.construct_mapping(node, deep=True)
    if isinstance(node, yaml.SequenceNode):
        return loader.construct_sequence(node, deep=True)
    return None


_ComposeLoader.add_multi_constructor("!", _tagged)


def _name(path: Path) -> str:
    return path.relative_to(DEPLOY).as_posix()


def _compose_files() -> list[Path]:
    patterns = ("compose*.yaml", "selfhost/compose*.yaml", "work/compose*.yaml")
    files = [path for pattern in patterns for path in sorted(DEPLOY.glob(pattern))]
    return [path for path in files if path.name not in DISPOSABLE]


def _services(name: str) -> dict[str, dict[str, Any]]:
    text = (DEPLOY / name).read_text(encoding="utf-8")
    services = yaml.load(text, Loader=_ComposeLoader)["services"]  # noqa: S506 - a SafeLoader
    base = OVERLAYS.get(name)
    if base is None:
        return services
    merged = _services(base)
    for service, overlay in services.items():
        merged[service] = {**merged.get(service, {}), **overlay}
    return merged


def _policy(service: dict[str, Any]) -> str | None:
    value = service.get("restart")
    # YAML 1.1 reads an unquoted `restart: no` as the boolean False; Compose means the string "no".
    if value is False:
        return ONE_SHOT_POLICY
    return None if value is None else str(value)


def test_the_guard_covers_both_published_installations() -> None:
    names = {_name(path) for path in _compose_files()}
    assert {"selfhost/compose.yaml", "work/compose.yaml"} <= names
    assert not DISPOSABLE & names


@pytest.mark.parametrize("name", [_name(path) for path in _compose_files()])
def test_every_service_has_a_restart_policy(name: str) -> None:
    services = _services(name)
    assert services, f"{name} defines no services"
    missing = {}
    for service, definition in services.items():
        policy = _policy(definition)
        if policy not in LONG_RUNNING_POLICIES | {ONE_SHOT_POLICY}:
            missing[service] = policy
    assert not missing, (
        f"{name}: services without `restart: unless-stopped` (long-running) or "
        f'`restart: "no"` (one-shot): {missing}. A container without a policy stays down '
        "after a Docker restart."
    )


def test_only_the_migrator_is_a_one_shot_in_the_self_hosted_installations() -> None:
    """A long-running service marked ``restart: "no"`` passes the rule above and stays down."""

    for name in ("selfhost/compose.yaml", "work/compose.yaml"):
        one_shot = {s for s, d in _services(name).items() if _policy(d) == ONE_SHOT_POLICY}
        assert one_shot == {"migrate"}, name
