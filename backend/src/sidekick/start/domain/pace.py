"""The owner's pace for today: a choice about the plan, held for one calendar day.

No choice and `usual` mean the same. The value is never derived from anything and no history of it
is kept (ADR-018, section 10). It must not reach a log, a span, a push payload, an activity or
audit row, or an idempotency record, also not as a digest.
"""

from __future__ import annotations

from typing import Final, Literal

DayPace = Literal["calmer", "usual", "extra"]
"""`calmer`, `usual` or `extra` (more energy)."""

USUAL: Final[DayPace] = "usual"
