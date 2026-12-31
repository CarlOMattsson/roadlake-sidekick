"""The budget of failed pairings: per client, global and reserve, on a fake clock, no framework.

The point of the layers: a stranger who spends the shared budget must not refuse the owner's valid
code, and a client that keeps failing must still be stopped.
"""

from uuid import UUID

import pytest

from sidekick.api.pairing_budget import (
    DEFAULT_FAILURES_GLOBAL_PER_MINUTE,
    DEFAULT_FAILURES_PER_CLIENT_PER_MINUTE,
    DEFAULT_RESERVE_PER_MINUTE,
    MAX_TRACKED_CLIENTS,
    MAX_TRACKED_REQUESTS,
    PAIRING_MAXIMUM_FAILURES_PER_MINUTE,
    PairingBudget,
    PollBudget,
)


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


def fail_until_refused(budget: PairingBudget, client: str, limit: int = 1000) -> int:
    """Count the attempts the budget admits for this client (each is a failure: no refund)."""

    admitted = 0
    while admitted < limit and budget.admit(client) is not None:
        admitted += 1
    return admitted


def test_one_client_is_stopped_after_its_own_budget_and_the_reserve() -> None:
    budget = PairingBudget(clock=Clock())
    admitted = fail_until_refused(budget, "198.51.100.1")
    assert admitted == DEFAULT_FAILURES_PER_CLIENT_PER_MINUTE + DEFAULT_RESERVE_PER_MINUTE
    assert budget.retry_after("198.51.100.1") >= 1


def test_strangers_spending_the_global_budget_do_not_refuse_a_clean_client() -> None:
    budget = PairingBudget(clock=Clock())
    attackers = DEFAULT_FAILURES_GLOBAL_PER_MINUTE // DEFAULT_FAILURES_PER_CLIENT_PER_MINUTE + 2
    for index in range(attackers):
        fail_until_refused(budget, f"203.0.113.{index}")
    # Global budget and reserve are both spent; an attacker's address is refused...
    assert budget.admit("203.0.113.0") is None
    # ...but an owner on another address, with no recent failure, still gets in.
    assert budget.admit("198.51.100.77") is not None


def test_a_client_that_failed_recently_is_gated_by_the_global_budget() -> None:
    clock = Clock()
    budget = PairingBudget(clock=clock)
    # The owner's address has failed once (a mistyped code) ...
    assert budget.admit("198.51.100.77") is not None
    for index in range(10):
        fail_until_refused(budget, f"203.0.113.{index}")
    # ... so the spent global budget now applies to it, until it refills.
    assert budget.admit("198.51.100.77") is None
    clock.now += 60.0
    assert budget.admit("198.51.100.77") is not None


def test_a_shared_address_attack_leaves_the_reserve_for_a_valid_code_then_blocks() -> None:
    budget = PairingBudget(clock=Clock())
    # Behind a tunnel owner and attacker share an address. The attacker spends the client budget.
    for _ in range(DEFAULT_FAILURES_PER_CLIENT_PER_MINUTE):
        assert budget.admit("172.18.0.2") is not None
    # The owner's valid code passes through the reserve and gives it back on success.
    reservation = budget.admit("172.18.0.2")
    assert reservation is not None
    reservation.refund()
    # Brute force keeps being blocked once the reserve is used up.
    assert fail_until_refused(budget, "172.18.0.2") == DEFAULT_RESERVE_PER_MINUTE
    assert budget.admit("172.18.0.2") is None


def test_success_gives_the_whole_reservation_back() -> None:
    budget = PairingBudget(clock=Clock())
    for _ in range(DEFAULT_FAILURES_PER_CLIENT_PER_MINUTE * 3):
        reservation = budget.admit("198.51.100.1")
        assert reservation is not None
        reservation.refund()


def test_refill_lets_a_client_in_again() -> None:
    clock = Clock()
    budget = PairingBudget(clock=clock)
    fail_until_refused(budget, "198.51.100.1")
    assert budget.admit("198.51.100.1") is None
    clock.now += 60.0
    assert budget.admit("198.51.100.1") is not None


def test_tracked_clients_are_bounded_and_the_busiest_attacker_stays_tracked() -> None:
    clock = Clock()
    budget = PairingBudget(clock=clock)
    fail_until_refused(budget, "attacker")
    for index in range(MAX_TRACKED_CLIENTS + 50):
        budget.admit(f"client-{index}")
    assert len(budget._clients) <= MAX_TRACKED_CLIENTS  # the table never grows past its bound
    assert "attacker" in budget._clients


def test_one_waiting_device_may_poll_twenty_times_a_minute_and_then_waits() -> None:
    clock = Clock()
    polls = PollBudget(20, clock)
    greedy, calm = UUID(int=1), UUID(int=2)
    assert [polls.take(greedy) for _ in range(20)] == [None] * 20
    wait = polls.take(greedy)
    assert wait is not None and 1 <= wait <= 3
    # Another device is not held back by it.
    assert polls.take(calm) is None
    clock.now += wait
    assert polls.take(greedy) is None


def test_polling_every_five_seconds_is_never_refused() -> None:
    clock = Clock()
    polls = PollBudget(20, clock)
    for _ in range(120):
        assert polls.take(UUID(int=1)) is None
        clock.now += 5.0


def test_the_tracked_polls_are_bounded_and_keep_the_device_that_is_still_polling() -> None:
    polls = PollBudget(2, Clock())
    waiting = UUID(int=9999)
    assert [polls.take(waiting) for _ in range(2)] == [None, None]
    for index in range(MAX_TRACKED_REQUESTS * 2):
        assert polls.take(UUID(int=index + 1)) is None
        # Still remembered as spent, however many others have come and gone.
        assert polls.take(waiting) is not None
    assert len(polls._requests) <= MAX_TRACKED_REQUESTS  # pyright: ignore[reportPrivateUsage]


def test_without_a_total_limit_every_new_address_gets_in_and_with_one_it_does_not() -> None:
    open_ended = PairingBudget(5, 10, 0, clock=Clock())
    assert all(open_ended.admit(f"198.51.100.{n}") for n in range(100))

    clock = Clock()
    capped = PairingBudget(5, 10, 2, clock=clock, total_limit=30)
    admitted = [capped.admit(f"198.51.100.{n}") for n in range(100)]
    assert sum(item is not None for item in admitted) == 32  # the total and the reserve
    assert capped.admit("203.0.113.1") is None
    assert capped.retry_after("203.0.113.1") >= 1
    clock.now += 60
    assert capped.admit("203.0.113.1") is not None


def test_a_success_and_a_refusal_give_the_total_limit_nothing_to_keep() -> None:
    budget = PairingBudget(5, 10, 0, clock=Clock(), total_limit=3)
    for _ in range(20):
        reservation = budget.admit("203.0.113.1")
        assert reservation is not None
        reservation.refund()
    assert all(budget.admit(f"198.51.100.{n}") for n in range(3))
    # Refused by the total: the client's own budget is not charged for it.
    assert all(budget.admit("203.0.113.1") is None for _ in range(10))
    assert budget._clients["203.0.113.1"].available() == 5


@pytest.mark.parametrize("strangers", [5, 20])
def test_strangers_that_keep_failing_do_not_stop_an_owner_on_a_clean_address(
    strangers: int,
) -> None:
    clock = Clock()
    budget = PairingBudget(clock=clock, total_limit=PAIRING_MAXIMUM_FAILURES_PER_MINUTE)
    refused = []
    for second in range(300):
        for index in range(strangers):
            budget.admit(f"203.0.113.{index}")
        if second % 7 == 0:
            reservation = budget.admit("198.51.100.77")
            if reservation is None:
                refused.append(second)
            else:
                reservation.refund()
        clock.now += 1.0
    assert refused == []
