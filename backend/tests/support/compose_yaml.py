"""Reading Compose files in tests."""

from pathlib import Path
from typing import Any

import yaml


class _ComposeLoader(yaml.SafeLoader):
    """Plain YAML, reading Compose's merge tags (`!reset`, `!override`) as their value."""


def _ignore_tag(loader: yaml.SafeLoader, _suffix: str, node: yaml.Node) -> Any:
    if isinstance(node, yaml.MappingNode):
        return loader.construct_mapping(node, deep=True)
    if isinstance(node, yaml.SequenceNode):
        return loader.construct_sequence(node, deep=True)
    return loader.construct_scalar(node)  # pyright: ignore[reportArgumentType]


_ComposeLoader.add_multi_constructor("!", _ignore_tag)


def load_compose(path: Path) -> dict[str, Any]:
    """One Compose file as data, without resolving variables, `extends` or other files."""

    # A SafeLoader subclass: the added constructors build plain maps, lists and strings only.
    return yaml.load(path.read_text(encoding="utf-8"), Loader=_ComposeLoader)  # noqa: S506
