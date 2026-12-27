"""`pytest --shard` (tests/support/sharding.py): each test is in one shard, always."""

from typing import cast

import pytest

from tests.support.sharding import parse_shard, shard_of, split


class Item:
    def __init__(self, nodeid: str, group: str | None = None) -> None:
        self.nodeid = nodeid
        self._group = group

    def get_closest_marker(self, name: str) -> object | None:
        return self._group if name == "xdist_group" else None


def _items(*items: Item) -> list[pytest.Item]:
    return cast(list[pytest.Item], list(items))


def test_the_shards_together_are_the_whole_run_and_do_not_overlap() -> None:
    items = _items(*(Item(f"tests/unit/test_a.py::test_{number}") for number in range(400)))
    shards = [split(items, index, 4)[0] for index in range(1, 5)]
    assert sorted(item.nodeid for shard in shards for item in shard) == sorted(
        item.nodeid for item in items
    )
    assert all(shards), "400 tests leave no shard of 4 empty"


def test_a_shard_keeps_the_order_and_reports_the_rest() -> None:
    items = _items(*(Item(f"tests/unit/test_a.py::test_{number}") for number in range(40)))
    kept, others = split(items, 1, 3)
    assert kept == [item for item in items if item in kept]
    assert len(kept) + len(others) == len(items)
    assert not set(kept) & set(others)


def test_a_test_stays_in_its_shard_when_others_appear() -> None:
    before = _items(*(Item(f"tests/unit/test_a.py::test_{number}") for number in range(40)))
    after = _items(Item("tests/unit/test_0.py::test_new"), *cast(list[Item], before))
    assert split(before, 2, 4)[0] == [item for item in split(after, 2, 4)[0] if item in before]


def test_the_hash_does_not_depend_on_the_process() -> None:
    # A fixed value: Python's own `hash` differs between processes, so CI would lose tests.
    assert shard_of("tests/unit/test_a.py::test_one", 1000) == 696


def test_the_grouped_tests_of_one_file_are_not_cut_apart() -> None:
    items = _items(
        *(Item(f"tests/integration/test_m.py::test_{n}", "migrations") for n in range(30))
    )
    assert sorted(len(split(items, index, 6)[0]) for index in range(1, 7)) == [0, 0, 0, 0, 0, 30]


@pytest.mark.parametrize("value", ["", "1", "0/2", "3/2", "1/0", "a/b", "1/2/3", " 1/2"])
def test_a_malformed_shard_is_a_usage_error(value: str) -> None:
    with pytest.raises(pytest.UsageError):
        parse_shard(value)


def test_a_shard_is_read_as_index_and_count() -> None:
    assert parse_shard("2/6") == (2, 6)
