"""Splits one test run over several machines: `pytest --shard 2/4`.

CI runs the suite as parallel jobs, each with its own PostgreSQL. A test belongs to exactly one
shard, chosen by a hash of its node id, so the shards together are the whole suite and a test
stays in its shard when others are added or removed. Tests in an `xdist_group` are placed by
their file instead, so a file of grouped tests is never cut apart; within its shard the group
still runs on one worker (`--dist loadgroup`).
"""

import hashlib
import re

import pytest

_SHARD = re.compile(r"([1-9][0-9]*)/([1-9][0-9]*)")


def parse_shard(value: str) -> tuple[int, int]:
    """`"2/4"` as (2, 4); anything else, or an index above the count, is a usage error."""

    match = _SHARD.fullmatch(value)
    if match is None or int(match[1]) > int(match[2]):
        raise pytest.UsageError(f"--shard must be INDEX/COUNT with 1 <= INDEX <= COUNT: {value!r}")
    return int(match[1]), int(match[2])


def shard_of(key: str, count: int) -> int:
    """The shard (1..count) of a key. Stable across processes, machines and Python versions."""

    digest = hashlib.sha256(key.encode("utf-8")).digest()
    return int.from_bytes(digest[:8], "big") % count + 1


def shard_key(item: pytest.Item) -> str:
    """What decides the shard of a test: its file for a grouped test, else its node id."""

    node_id = item.nodeid
    if item.get_closest_marker("xdist_group") is not None:
        return node_id.split("::", 1)[0]
    return node_id


def split(
    items: list[pytest.Item], index: int, count: int
) -> tuple[list[pytest.Item], list[pytest.Item]]:
    """(the tests of shard `index`, the rest), both in the given order."""

    kept: list[pytest.Item] = []
    others: list[pytest.Item] = []
    for item in items:
        (kept if shard_of(shard_key(item), count) == index else others).append(item)
    return kept, others
