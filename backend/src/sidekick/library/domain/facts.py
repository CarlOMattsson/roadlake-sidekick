"""The shape of a fact to remember: one question and its answer, each one line of plain text.

Claude writes facts, possibly under the influence of the source it read, so they are short,
cleaned, never rendered as Markdown, and become a card only after the owner accepted them.
"""

from collections.abc import Sequence
from dataclasses import dataclass

from sidekick.library.domain.errors import LibraryRefusedError
from sidekick.work.domain.ai_spec import clean_text

MAX_PROMPT_CHARS = 200
MAX_ANSWER_CHARS = 300
MAX_FACTS_PER_PROPOSAL = 10
MAX_ACCEPTED_FACTS_PER_SOURCE = 20
MAX_PROPOSED_FACTS_PER_DAY = 200


@dataclass(frozen=True, slots=True)
class FactDraft:
    prompt: str
    answer: str


def validate_facts(drafts: Sequence[FactDraft]) -> tuple[FactDraft, ...]:
    """One proposal's facts with their text cleaned, or a refusal: one to ten of them."""

    if not 1 <= len(drafts) <= MAX_FACTS_PER_PROPOSAL:
        raise LibraryRefusedError("fact_count_invalid")
    return tuple(
        FactDraft(
            one_line(draft.prompt, MAX_PROMPT_CHARS, "fact_invalid"),
            one_line(draft.answer, MAX_ANSWER_CHARS, "fact_invalid"),
        )
        for draft in drafts
    )


def one_line(value: str, limit: int, refusal: str) -> str:
    """`value` as one visible line of at most `limit` characters, or a refusal."""

    text = " ".join(clean_text(value).split())
    if not text or len(text) > limit:
        raise LibraryRefusedError(refusal)
    return text
