"""The turn of matters as the store holds them: what the queue, its counts, the order of its pages
and Start read, and what a save notes for it. The rule itself is `turn_of`."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import datetime, tzinfo
from uuid import UUID

from sidekick.communications.delivery import ATTEMPT_TIMEOUT, DraftView, draft_view
from sidekick.communications.domain import (
    DraftState,
    Editor,
    Item,
    ItemChange,
    ItemState,
    Responsibility,
    effective_state,
)
from sidekick.communications.store_port import CommunicationStoreProtocol
from sidekick.communications.turn import (
    NO_FACTS,
    QueueKey,
    Turn,
    TurnFacts,
    TurnNote,
    queue_key,
    sent_stands,
    turn_of,
)
from sidekick.communications.views import Counts, counts_of
from sidekick.shared.types import TxSession, UnsetType


class TurnReading:
    """What one read derives about the turn of matters, each matter once."""

    def __init__(
        self,
        store: CommunicationStoreProtocol,
        zone: tzinfo,
        session: TxSession,
        owner_id: UUID,
        now: datetime,
    ) -> None:
        self.store = store
        self.zone = zone
        self.session = session
        self.owner_id = owner_id
        self.now = now
        self.drafts: dict[UUID, DraftView] = {}
        """The open draft, as it reads now, of each covered matter that has one."""
        self.turns: dict[UUID, Turn] = {}
        self._live: list[Item] | None = None

    def cover(self, items: Sequence[Item]) -> None:
        """Derive the turn of the matters that do not have one yet."""

        missing = [item for item in items if item.id not in self.turns]
        if not missing:
            return
        ids = [item.id for item in missing]
        drafts = self.store.open_drafts_of(self.session, self.owner_id, ids)
        latest = self.store.latest_attempts(
            self.session, self.owner_id, [draft.id for draft in drafts]
        )
        for draft in drafts:
            self.drafts[draft.item_id] = draft_view(draft, self.now, latest.get(draft.id))
        facts = self.store.turn_facts(
            self.session,
            self.owner_id,
            ids,
            given_them=[i.id for i in missing if i.responsibility is Responsibility.OTHER],
            deferred=[i.id for i in missing if i.state is ItemState.DEFERRED],
        )
        for item in missing:
            self.turns[item.id] = turn_of(
                item,
                self.drafts.get(item.id),
                facts.get(item.id, NO_FACTS),
                now=self.now,
                zone=self.zone,
            )

    def live(self) -> list[Item]:
        """Every live matter that is not resolved, covered."""

        if self._live is None:
            self._live = self.store.summary_rows(self.session, self.owner_id)
            self.cover(self._live)
        return self._live

    def brought_back(self) -> list[UUID]:
        """The matters stored as deferred that read as open because of a delivery."""

        return [
            item.id
            for item in self.live()
            if self.turns[item.id].state is ItemState.OPEN
            and effective_state(item, self.now) is ItemState.DEFERRED
        ]

    def counts(self) -> Counts:
        return counts_of(
            self.live(),
            self.turns,
            resolved=self.store.count_resolved(self.session, self.owner_id),
            drafts_ready=self.store.count_ready_drafts(self.session, self.owner_id, self.now),
        )

    def ranked(self, items: Sequence[Item]) -> list[tuple[QueueKey, Item]]:
        """The matters in the queue's order, each with its key. The order depends on the turn,
        which is derived, so it is made here and not by the database."""

        self.cover(items)
        return sorted(
            ((queue_key(item, self.turns[item.id]), item) for item in items),
            key=lambda pair: pair[0],
        )

    def changed_by_time(self, since: datetime) -> bool:
        """Whether time alone has changed a turn or a count since `since`: nothing was written, so
        no row tells of it. A lapsed approval is not one of these: the poll lists its matter."""

        # A deferred matter returns at the start of a day, so this covers it too.
        if since.astimezone(self.zone).date() != self.now.astimezone(self.zone).date():
            return True
        self.live()
        return any(
            view.draft.state is DraftState.DELIVERY_PENDING
            and since < view.draft.updated_at + ATTEMPT_TIMEOUT <= self.now
            for view in self.drafts.values()
        )


class TurnBoard:
    def __init__(self, store: CommunicationStoreProtocol, zone: tzinfo) -> None:
        self.store = store
        self.zone = zone

    def read(self, session: TxSession, owner_id: UUID, now: datetime) -> TurnReading:
        return TurnReading(self.store, self.zone, session, owner_id, now)

    def note_created(
        self, session: TxSession, item: Item, *, now: datetime, correlation_id: str | None
    ) -> None:
        notes = {
            TurnNote.GIVEN_THEM: item.responsibility is Responsibility.OTHER,
            TurnNote.DEFERRED: item.state is ItemState.DEFERRED,
        }
        for note, holds in notes.items():
            if holds:
                self.store.record_note(session, item.owner_id, item.id, note, now, correlation_id)

    def note_changed(
        self,
        session: TxSession,
        before: Item,
        after: Item,
        change: ItemChange,
        *,
        editor: Editor,
        now: datetime,
        correlation_id: str | None,
    ) -> bool:
        """Note what a change of a matter says about its turn; `after` is `before` when nothing of
        the matter differs. True when the matter reads differently for the notes alone."""

        given = self._note_given(session, before, after, change, editor, now, correlation_id)
        put_off = self._note_deferred(session, before, after, change, now, correlation_id)
        return given or put_off

    def _note_given(
        self,
        session: TxSession,
        before: Item,
        after: Item,
        change: ItemChange,
        editor: Editor,
        now: datetime,
        correlation_id: str | None,
    ) -> bool:
        """Naming a side other than `other` counts even when it already stood: that is how a matter
        is taken back after a sent reply, or ahead of the report of one. The assistant takes a
        resolved matter back by opening it too. The owner's app opens one without naming a side
        only to undo "resolve", which puts the matter back where it stood."""

        responsibility = change.responsibility
        named = not isinstance(responsibility, UnsetType)
        reopened = before.state is ItemState.RESOLVED and after.state is not ItemState.RESOLVED
        if responsibility is Responsibility.OTHER:
            if before.responsibility is not Responsibility.OTHER:
                self._record(session, before, TurnNote.GIVEN_THEM, now, correlation_id)
            return False
        if not named and not (reopened and editor == "assistant"):
            return False
        visible = False
        if after is before or not named:
            facts = self._facts(session, before)
            # Without an attempt that a report may still call sent, there is nothing to outrank.
            if facts.attempted_from is None:
                return False
            if after is before:
                visible = sent_stands(facts)
                # Not noted again while it already holds. The assistant's word from before a
                # report does not hold after it, so it is noted anew once a reply stands.
                said = [facts.given_me_at]
                if editor == "assistant":
                    said.append(facts.assistant_given_me_at)
                if not visible and any(at and at > facts.attempted_from for at in said):
                    return False
                if visible:
                    self.store.touch_item(session, before.owner_id, before.id, now)
        note = TurnNote.GIVEN_ME if editor == "owner" else TurnNote.ASSISTANT_GIVEN_ME
        self._record(session, before, note, now, correlation_id)
        return visible

    def _note_deferred(
        self,
        session: TxSession,
        before: Item,
        after: Item,
        change: ItemChange,
        now: datetime,
        correlation_id: str | None,
    ) -> bool:
        """Note the choice to take the matter up later, also the same one made again over a matter
        that a delivery had brought back."""

        chosen = not (
            isinstance(change.state, UnsetType) and isinstance(change.deferred_until, UnsetType)
        )
        if not chosen or after.state is not ItemState.DEFERRED:
            return False
        brought_back = False
        if after is before:
            reading = self.read(session, before.owner_id, now)
            reading.cover([before])
            brought_back = (
                reading.turns[before.id].state is ItemState.OPEN
                and effective_state(before, now) is ItemState.DEFERRED
            )
            if not brought_back:
                return False
            self.store.touch_item(session, before.owner_id, before.id, now)
        self._record(session, before, TurnNote.DEFERRED, now, correlation_id)
        return brought_back

    def _facts(self, session: TxSession, item: Item) -> TurnFacts:
        found: Mapping[UUID, TurnFacts] = self.store.turn_facts(session, item.owner_id, [item.id])
        return found.get(item.id, NO_FACTS)

    def _record(
        self,
        session: TxSession,
        item: Item,
        note: TurnNote,
        now: datetime,
        correlation_id: str | None,
    ) -> None:
        self.store.record_note(session, item.owner_id, item.id, note, now, correlation_id)
