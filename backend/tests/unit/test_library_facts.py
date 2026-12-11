"""A proposed fact is one short line of plain text on each side."""

import pytest

from sidekick.library.domain.errors import LibraryRefusedError
from sidekick.library.domain.facts import FactDraft, validate_facts


def test_text_is_cleaned_to_one_visible_line() -> None:
    dirty = FactDraft("  Why​ is  the\nsky blue?  ", " Rayleigh‮ scattering ")

    assert validate_facts([dirty]) == (FactDraft("Why is the sky blue?", "Rayleigh scattering"),)


def test_one_proposal_holds_one_to_ten_facts() -> None:
    facts = [FactDraft(f"Term {number}", "Meaning") for number in range(11)]

    assert validate_facts(facts[:10]) == tuple(facts[:10])
    for wrong in ([], facts):
        with pytest.raises(LibraryRefusedError) as refused:
            validate_facts(wrong)
        assert refused.value.refusal == "fact_count_invalid"


@pytest.mark.parametrize(
    "bad",
    [
        FactDraft("", "a"),
        FactDraft("a", " "),
        FactDraft("​", "a"),
        FactDraft("x" * 201, "a"),
        FactDraft("a", "x" * 301),
    ],
)
def test_an_empty_or_long_side_is_refused(bad: FactDraft) -> None:
    with pytest.raises(LibraryRefusedError) as refused:
        validate_facts([bad])
    assert refused.value.refusal == "fact_invalid"
