"""The use cases of a triage run: investigate, review, decide and undo."""

from dataclasses import dataclass

from .changes import TriageChangesService
from .decisions import TriageDecisionService
from .investigation import TriageInvestigationService
from .review import TriageReviewService

__all__ = [
    "TriageChangesService",
    "TriageDecisionService",
    "TriageInvestigationService",
    "TriageReviewService",
    "TriageServices",
]


@dataclass(frozen=True, slots=True)
class TriageServices:
    """The services of a triage run over one store."""

    investigation: TriageInvestigationService
    review: TriageReviewService
    decisions: TriageDecisionService
    changes: TriageChangesService
