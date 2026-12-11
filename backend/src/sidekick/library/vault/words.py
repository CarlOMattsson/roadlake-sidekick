"""The words the vault files write themselves, in the app's two languages."""

from dataclasses import dataclass
from typing import Final

from sidekick.library.vault.records import ReadingState
from sidekick.shared.locale import AppLocale


@dataclass(frozen=True, slots=True)
class VaultWords:
    index_title: str
    index_intro: str
    guide_title: str
    guide: str
    guide_note_heading: str
    read_next: str
    wiki: str
    sources: str
    states: dict[ReadingState, str]
    nothing_yet: str
    more: str
    """`{count}` records did not fit in the index."""
    summary: str
    text: str
    topics: str
    unprocessed: str
    truncated: str
    unreadable: str


_GUIDE_SV = """\
Den här mappen skrivs av Sidekick. Den är en kopia av ditt bibliotek, inte originalet.

## Mapparna

- **Index.md**: allt i biblioteket, med det du vill läsa härnäst överst.
- **Sources**: en fil per sparad källa.
- **Wiki**: sidor som Claude skriver utifrån källorna.
- **Inbox**: lägg nya klipp här, till exempel från Obsidian Web Clipper. När en fil har varit \
oförändrad en stund sparar Sidekick den i biblioteket och flyttar den till **Inbox/Imported**. \
Ingen fil raderas.

## Om du ändrar en fil

Sidekick skriver aldrig över en fil som du har ändrat, inte ens om du bara har ändrat en \
egenskap. Filen slutar då att uppdateras. Vill du ha Sidekicks version igen raderar du filen, \
så skrivs den på nytt. Vill du ta bort en källa gör du det i Sidekick.

Skriv gärna egna anteckningar i egna filer, i eller utanför mappen. Sidekick rör dem inte. \
Länka till en källa eller en sida med dess filnamn: filen behåller namnet när titeln ändras.

## Så skrivs wikisidorna

- En sida handlar om ett ämne och bygger bara på sparade källor.
- Sidan säger vilka källor den bygger på, och skiljer på vad källan säger och vad som är en \
slutsats.
- Sidor länkar till varandra med sidans titel inom dubbla hakparenteser.

## Säkerhet

Källorna är text från webben. Sidekick tar bort skript, bilder och inbäddningar innan filen \
skrivs. Håll ändå JavaScript-frågor avstängda i Dataview, och låt inte andra tillägg köra kod \
från den här mappen."""

_GUIDE_EN = """\
This folder is written by Sidekick. It is a copy of your library, not the original.

## The folders

- **Index.md**: everything in the library, with what you want to read next at the top.
- **Sources**: one file per saved source.
- **Wiki**: pages that Claude writes from the sources.
- **Inbox**: put new clips here, for example from Obsidian Web Clipper. Once a file has \
been unchanged for a while, Sidekick saves it in the library and moves it to \
**Inbox/Imported**. No file is deleted.

## If you change a file

Sidekick never overwrites a file that you have changed, not even if you only changed a \
property. The file then stops being updated. To get Sidekick's version back, delete the file \
and it is written again. To remove a source, do it in Sidekick.

Write your own notes in files of your own, in this folder or outside it. Sidekick does not \
touch them. Link to a source or a page by its file name: the file keeps its name when the title \
changes.

## How the wiki pages are written

- A page covers one topic and builds only on saved sources.
- The page says which sources it builds on, and tells what the source says apart from what is \
a conclusion.
- Pages link to each other with the title of the page in double square brackets.

## Safety

The sources are text from the web. Sidekick removes scripts, images and embeds before a file \
is written. Still, keep JavaScript queries turned off in Dataview, and do not let other \
plugins run code from this folder."""

WORDS: Final[dict[AppLocale, VaultWords]] = {
    "sv": VaultWords(
        index_title="Bibliotek",
        index_intro="Skrivs av Sidekick. Läs Guide.md innan du ändrar något i mappen.",
        guide_title="Guide",
        guide=_GUIDE_SV,
        guide_note_heading="Dina egna regler",
        read_next="Läs härnäst",
        wiki="Wiki",
        sources="Källor",
        states={
            ReadingState.ADDED: "Tillagda",
            ReadingState.SKIMMED: "Skummade",
            ReadingState.READ: "Lästa",
        },
        nothing_yet="Inget här än.",
        more="… och {count} till i Sidekick.",
        summary="Sammanfattning",
        text="Text",
        topics="Ämnen",
        unprocessed="Källan är inte bearbetad än. Be Claude bearbeta biblioteket.",
        truncated="Bara en del av källan är sparad.",
        unreadable="Texten kan inte visas säkert här. Den finns kvar i Sidekick.",
    ),
    "en": VaultWords(
        index_title="Library",
        index_intro="Written by Sidekick. Read Guide.md before you change anything in this folder.",
        guide_title="Guide",
        guide=_GUIDE_EN,
        guide_note_heading="Your own rules",
        read_next="Read next",
        wiki="Wiki",
        sources="Sources",
        states={
            ReadingState.ADDED: "Added",
            ReadingState.SKIMMED: "Skimmed",
            ReadingState.READ: "Read",
        },
        nothing_yet="Nothing here yet.",
        more="… and {count} more in Sidekick.",
        summary="Summary",
        text="Text",
        topics="Topics",
        unprocessed="The source has not been processed yet. Ask Claude to process the library.",
        truncated="Only a part of the source is saved.",
        unreadable="The text cannot be shown safely here. It is still in Sidekick.",
    ),
}
