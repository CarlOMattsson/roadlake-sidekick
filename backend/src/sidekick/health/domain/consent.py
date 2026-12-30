"""Consent: what the owner reads, what a yes is, and the scopes that separate the acts.

ADR-018, section 4. Each purpose is off until the owner says yes to a versioned text. One version
covers every health text, the check-ins' too: raise `CONSENT_VERSION` in
`sidekick.checkins.domain.consent` whenever the meaning of any statement changes. A consent given
to an older version counts as off until it is given again.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Final, Literal
from uuid import UUID

from sidekick.checkins.domain.consent import CLAUDE_ACCESS_STATEMENT, CONSENT_VERSION
from sidekick.health.domain.categories import Purpose
from sidekick.shared.auth import RUNNER_SCOPES
from sidekick.shared.errors.core import PermissionDeniedError
from sidekick.shared.locale import LocalizedText
from sidekick.shared.types import Actor

__all__ = ["CONSENT_VERSION"]

CLAUDE_PURPOSES: Final = (Purpose.CLAUDE_MEASURED, Purpose.CLAUDE_OWN_ANSWERS)
"""Claude's two consents: no data is stored under them, they only open reading and dictation."""
READ_SCOPE: Final = "health:read"
WRITE_SCOPE: Final = "health:write"
HEALTH_TOOL_SCOPES: Final = frozenset({READ_SCOPE, WRITE_SCOPE})
"""The scopes an MCP session can hold; a work installation offers neither."""
# Granting and deleting are the owner's own tap. Neither is an MCP scope, so no token and no
# connector can hold them; only the paired phone's operations carry them.
CONSENT_SCOPE: Final = "health:consent"
ERASE_SCOPE: Final = "health:erase"

ConsentStatus = Literal["active", "paused"]


def require_owner_actor(actor: Actor, scope: str) -> None:
    """The scope, and never an automation's or a runner's own credential (ADR-018, section 7)."""

    actor.require(scope)
    if actor.scopes & RUNNER_SCOPES:
        raise PermissionDeniedError("health data is not for automations")


@dataclass(frozen=True, slots=True)
class Consent:
    """One standing yes. `consent_id` is random, so a restored database never repeats one."""

    purpose: Purpose
    consent_id: UUID
    version: int
    state: ConsentStatus
    device_id: UUID | None
    granted_at: datetime

    @property
    def current(self) -> bool:
        return self.version == CONSENT_VERSION

    @property
    def allows_reading(self) -> bool:
        """Whether what is stored may be read: a pause stops collecting, not reading."""

        return self.current

    @property
    def allows_writing(self) -> bool:
        return self.current and self.state == "active"


INTENDED_PURPOSE: Final[LocalizedText] = {
    "sv": "De här funktionerna är till för att du ska kunna reflektera och planera. De är inte "
    "avsedda att diagnostisera, förebygga, övervaka eller behandla något tillstånd.",
    "en": "These features support personal reflection and planning. They are not intended to "
    "diagnose, prevent, monitor or treat any condition.",
}

MEASURED_STATEMENTS: Final[tuple[LocalizedText, ...]] = (
    {
        "sv": "Det som sparas är ett tal per kategori och dag, vilken app det kommer från och när "
        "det lästes. Inga klockslag, sömnstadier, rutter eller anteckningar.",
        "en": "What is stored is one number per category and day, which app it came from and when "
        "it was read. No times of day, sleep stages, routes or notes.",
    },
    {
        "sv": "Det sparas på din egen server, i samma databas och säkerhetskopior som allt annat, "
        "i 365 dagar.",
        "en": "It is stored on your own server, in the same database and backups as everything "
        "else, for 365 days.",
    },
    {
        "sv": "Om du drar tillbaka ditt ja eller raderar försvinner det ur databasen, men inte ur "
        "säkerhetskopior som redan tagits. Efter en återläsning används inget förrän du har "
        "svarat.",
        "en": "If you withdraw or delete, it leaves the database, but not backups already taken. "
        "After a restore nothing is used until you have answered.",
    },
    {
        "sv": "Inget ändras automatiskt utifrån det.",
        "en": "Nothing is changed automatically because of it.",
    },
)

CLAUDE_MEASURED_STATEMENT: Final[LocalizedText] = {
    "sv": "När det här är på kan Claude läsa dina dagsvärden (sömn, rörelse, puls) när du ber om "
    "det. Det Claude läser skickas till Anthropic som allt annat du berättar för Claude, och "
    "Claudes egen samtalshistorik kan spara det som sägs.",
    "en": "When this is on, Claude can read your daily values (sleep, movement, heart) when you "
    "ask for it. What Claude reads is sent to Anthropic like anything else you tell Claude, and "
    "Claude's own chat history may keep what is said.",
}

CLAUDE_OWN_ANSWERS_STATEMENT: Final[LocalizedText] = CLAUDE_ACCESS_STATEMENT
