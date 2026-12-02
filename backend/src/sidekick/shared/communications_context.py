"""The sources an instance may keep temporary Communications context for.

The setting is `SIDEKICK_COMMUNICATIONS_CONTEXT`.

Every source is "reference only" by default: a matter holds a pointer and Claude's own words, and
nothing read in the other service (ADR-015). The owner may switch on temporary content, kept at
most 24 hours, for the mail sources named here and for no other: Slack, Teams and `other` cannot be
switched on in this version. The names are plain text; the Communications package gives them their
type.
"""

from __future__ import annotations

from typing import Final

# The sources whose policy a setting may change to `temporary`.
TEMPORARY_CAPABLE: Final = ("gmail", "outlook")


def parse_context_sources(value: str) -> frozenset[str]:
    """The sources named in a comma-separated setting; blank means none.

    Any other name is refused, so a typo or a source that cannot be switched on never silently does
    nothing. The message names the refused words, which are setting names and not owner data.
    """

    names = [name.strip().lower() for name in value.split(",") if name.strip()]
    refused = [name for name in names if name not in TEMPORARY_CAPABLE]
    if refused:
        raise ValueError(
            "SIDEKICK_COMMUNICATIONS_CONTEXT may name only "
            f"{', '.join(TEMPORARY_CAPABLE)}; {', '.join(refused)} cannot be switched on"
        )
    return frozenset(names)
