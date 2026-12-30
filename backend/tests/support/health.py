"""A small world for the health tests: two owners, their phones and seeded rows (ADR-018)."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta
from pathlib import Path
from uuid import UUID, uuid4

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session, sessionmaker

from sidekick.api.app import Container, create_container
from sidekick.checkins.persistence.rows import HealthCheckinAnswerRow
from sidekick.health.domain.categories import Purpose
from sidekick.health.domain.consent import CONSENT_VERSION
from sidekick.health.persistence.rows import HealthDailySummaryRow
from sidekick.shared.types import Actor
from tests.support.settings import make_settings

OWNER_SCOPES = frozenset({"health:read", "health:write", "health:consent", "health:erase"})
HEALTH_TABLES = (
    "health_consents",
    "health_daily_summaries",
    "health_checkin_answers",
    "health_deletions",
    "health_guard",
    "health_holds",
)


@dataclass
class HealthWorld:
    factory: sessionmaker[Session]
    state: Path
    container: Container
    owner: UUID
    device: UUID

    def process(self, **settings: object) -> Container:
        """Another process on the same database and state directory, as a local MCP server or a
        worker is: it does not keep the guard."""

        given: dict[str, object] = {"state_directory": self.state} | settings
        return create_container(make_settings(**given), self.factory)

    def restart(self, **settings: object) -> Container:
        """The API again, on the same database and state directory."""

        self.container = self.process(**settings)
        self.container.health.guard.claim()
        return self.container

    @property
    def actor(self) -> Actor:
        return Actor(self.owner, OWNER_SCOPES)

    def grant(self, *purposes: Purpose, owner: UUID | None = None) -> None:
        actor = self.actor if owner is None else Actor(owner, OWNER_SCOPES)
        for purpose in purposes:
            self.container.health.consents.grant(actor, self.device, purpose, CONSENT_VERSION)

    def today(self) -> date:
        return datetime.now(self.container.settings.owner_zone).date()

    def seed_summaries(self, category: str, *days_ago: int, owner: UUID | None = None) -> None:
        now = datetime.now(self.container.settings.owner_zone)
        with self.factory.begin() as session:
            for ago in days_ago:
                session.add(
                    HealthDailySummaryRow(
                        owner_id=owner or self.owner,
                        category=category,
                        day=self.today() - timedelta(days=ago),
                        value=400,
                        basis="total",
                        source="com.example.watch",
                        sessions=None,
                        kinds=None,
                        read_at=now,
                        stored_at=now,
                        consent_id=uuid4(),
                    )
                )

    def seed_answer(self, *days_ago: int) -> None:
        now = datetime.now(self.container.settings.owner_zone)
        with self.factory.begin() as session:
            for ago in days_ago:
                session.add(
                    HealthCheckinAnswerRow(
                        owner_id=self.owner,
                        day=self.today() - timedelta(days=ago),
                        slot="morning",
                        instrument_id="morning",
                        question_key="energy",
                        instrument_version=1,
                        value=3,
                        stored_at=now,
                        consent_id=uuid4(),
                    )
                )

    def summary_days(self, category: str, owner: UUID | None = None) -> list[int]:
        """How many days ago each stored row of the category is, oldest first."""

        with self.factory() as session:
            days = session.scalars(
                select(HealthDailySummaryRow.day)
                .where(
                    HealthDailySummaryRow.owner_id == (owner or self.owner),
                    HealthDailySummaryRow.category == category,
                )
                .order_by(HealthDailySummaryRow.day)
            ).all()
        return [(self.today() - day).days for day in days]

    def other_tables(self) -> dict[str, list[str]]:
        """Every row of every table outside the health store and the audit log, as text."""

        with self.factory() as session:
            tables = session.scalars(
                text(
                    "SELECT table_name FROM information_schema.tables "
                    "WHERE table_schema = 'sidekick' AND table_type = 'BASE TABLE'"
                )
            ).all()
            return {
                table: sorted(
                    session.scalars(text(f'SELECT t::text FROM sidekick."{table}" t')).all()  # noqa: S608
                )
                for table in tables
                if table not in (*HEALTH_TABLES, "audit_events")
            }

    def count(self, table: str) -> int:
        with self.factory() as session:
            return session.scalar(select(func.count()).select_from(text(f"sidekick.{table}"))) or 0


def health_world(factory: sessionmaker[Session], state: Path) -> HealthWorld:
    container = create_container(make_settings(state_directory=state), factory)
    container.health.guard.claim()
    owner = container.auth.provision_user("health-owner", "Health Owner")
    return HealthWorld(factory, state, container, owner, uuid4())
