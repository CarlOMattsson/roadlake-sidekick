"""Seeds for the companion tests of the reading library and the day's repetition.

The owner's two switches are turned on through the use cases, and sources, facts and cards are
written straight to the tables, so a test reads them back through the routes only.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID, uuid4

from fastapi import FastAPI
from sqlalchemy import text

from tests.support.automation_rows import Sql
from tests.support.companion import owner_actor
from tests.support.library_rows import insert_fact, insert_item
from tests.support.review_rows import insert_card

PROMPT = "Fråga-hemlig-prompt: vem skrev boken?"
ANSWER = "Svar-hemligt-svar: Astrid"
CAPTURE_TEXT = "Hemlig-sparad-text som aldrig får synas i en logg"
CAPTURE_TITLE = "Hemlig-titel-på-sparad-sida"
CAPTURE_URL = "https://example.org/hemlig-adress-sida"


def enable_library(app: FastAPI, owner_id: UUID) -> None:
    """The owner's own switch for the library, on."""

    app.state.container.library.settings.update(
        owner_actor(owner_id), idempotency_key=f"seed-library-{uuid4()}", enabled=True
    )


def enable_review(app: FastAPI, owner_id: UUID) -> None:
    """The owner's own switch for repetition, on."""

    app.state.container.review.update_settings(
        owner_actor(owner_id), idempotency_key=f"seed-review-{uuid4()}", enabled=True
    )


def seed_item(app: FastAPI, owner_id: UUID, **fields: Any) -> str:
    """A processed source of the owner; its id."""

    store: Any = app.state.container.session_factory
    with store.begin() as session:
        return insert_item(session.connection(), str(owner_id), **fields)


def seed_card(
    app: FastAPI, owner_id: UUID, prompt: str = PROMPT, answer: str = ANSWER, **card: Any
) -> dict[str, str]:
    """One accepted fact of a source with a card that is new today; the ids of both."""

    store: Any = app.state.container.session_factory
    with store.begin() as session:
        connection = session.connection()
        item_id = insert_item(connection, str(owner_id), title="Källan till kortet")
        fact_id = insert_fact(
            connection,
            str(owner_id),
            item_id=item_id,
            prompt=prompt,
            answer=answer,
            state="accepted",
            decided_at=Sql("now()"),
        )
        card_id = insert_card(connection, str(owner_id), library_fact_id=fact_id, **card)
    return {"item_id": item_id, "fact_id": fact_id, "card_id": card_id}


def count_rows(app: FastAPI, table: str) -> int:
    """How many rows `sidekick.<table>` holds."""

    store: Any = app.state.container.session_factory
    with store.begin() as session:
        return int(
            session.execute(text(f"SELECT count(*) FROM sidekick.{table}")).scalar_one()  # noqa: S608
        )
