"""Operator commands for companion devices (ADR-005: bounded operator bootstrap).

    python -m sidekick.companion.cli pair --label "Samsung" [--user-id UUID]
        [--scope companion:tasks:read [--scope ...] | --preset app] [--device-days 30]
        [--server-url https://sidekick.example]
    python -m sidekick.companion.cli grant --device-id UUID [--user-id UUID]
        [--scope companion:shopping:read [--scope ...] | --preset app]
    python -m sidekick.companion.cli open [--user-id UUID]
    python -m sidekick.companion.cli approve CODE --preset watch [--user-id UUID]
        [--label "My watch"] [--device-days 30]
    python -m sidekick.companion.cli list [--user-id UUID]
    python -m sidekick.companion.cli revoke --device-id UUID [--user-id UUID]

`pair` gives the phone every capability by default (owner's decision 2026-12-16: one owner, the
phone holds all): without `--scope` or `--preset` it is the preset `app` (tasks, Shopping,
Journal, the reading library, notifications, Start, the suggestion inbox including approving,
dismissing and undoing, and the license key). `--scope` (repeatable, companion scopes only) still
narrows a new pairing, for a device that should hold less: it stays narrow as long as it lacks one
of `companion:tasks:read`, `companion:tasks:complete` or `companion:push`. A phone paired with the
preset `app` (any version of it) is widened to all capabilities when the server starts
(`CompanionDeviceService.widen_phones`); a lost device is revoked with `revoke`. It shows the rights
and lifetimes in the app language (on stderr) before it prints the pairing secret once, with its
expiry: paste it into the app within 10 minutes (there is no QR code). With `--server-url` the JSON
also carries `pairing_link`, `sidekick://pair?server=<url>&code=<code>`, which opens the phone's app
with both fields filled in (the app still asks before it pairs) and `pairing_check`, six digits that
the app derives from the code and shows before it connects (also printed on stderr: compare them).
It is single-use; the device exchanges it at `POST /companion/v1/pair` for its own credential,
which the operator never sees.
Without `--user-id` the command uses the installation's only active owner and refuses when there is
not exactly one.

`grant` adds capabilities to a device that is already paired (for example Shopping and Journal to a
phone paired before those rooms existed). It never removes one; the device keeps its credential.
Like `pair` it shows the device's resulting rights in the app language on stderr.

`open` and `approve` pair a device that has no keyboard, a watch. `open` accepts requests for 10
minutes; the watch then asks and shows a short code. `approve` shows what the device calls itself,
how long it has waited and what it would be allowed to do, and asks on stderr whether that code is
on the watch in the owner's hand. Only "ja" or "yes" on stdin approves; anything else, an empty
line and the end of the input included, deletes the request and exits 1. There is no flag that
skips the question: it is what stops a stranger who talks the owner into approving their code. The
only rights it can give are the preset `watch`.

These commands read the database settings from the environment like `sidekick-admin`. They never
print a device credential, and `list` never prints a secret.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from collections.abc import Sequence
from datetime import UTC, tzinfo
from typing import TextIO
from urllib.parse import urlencode, urlsplit
from uuid import UUID

from sidekick.companion import browser_cli
from sidekick.companion.pairing_requests import (
    WINDOW_TTL,
    PairingRequestGone,
    PairingRequestService,
    PairingWindowTaken,
    PendingRequest,
)
from sidekick.companion.persistence import CompanionDeviceStore
from sidekick.companion.service import (
    APP_PRESET_SCOPES,
    DEFAULT_DEVICE_LIFETIME_DAYS,
    MAX_DEVICE_LIFETIME_DAYS,
    CompanionDeviceService,
    CompanionDeviceView,
    PairingTicket,
    checked_rights,
    clean_label,
)
from sidekick.shared.auth import COMPANION_SCOPES, AuthService
from sidekick.shared.cli_errors import run_guarded
from sidekick.shared.locale import DEFAULT_LOCALE, AppLocale, LocalizedText, localized

PRESETS: dict[str, frozenset[str]] = {
    "app": APP_PRESET_SCOPES,
    # A watch is easily lost and shows little: today's Tasks and the shopping list, ticking them off
    # and moving a Task to another day. `companion:tasks:read` is left out on purpose: it also opens
    # contact names, notes and projects. `grant` only adds, so the preset starts narrow.
    "watch": frozenset(
        {
            "companion:today:read",
            "companion:tasks:complete",
            "companion:tasks:reschedule",
            "companion:shopping:read",
            "companion:shopping:write",
        }
    ),
}
# The presets a device that asked by itself can be approved with.
APPROVABLE_PRESETS = ("watch",)
SCOPE_DESCRIPTIONS: dict[str, LocalizedText] = {
    "companion:tasks:read": {
        "sv": "läsa uppgifter, steg, projekt och dagens agenda",
        "en": "read tasks, steps, projects, and today\u2019s agenda",
    },
    "companion:today:read": {
        "sv": "läsa dagens och försenade uppgifter (titel, projekt och tid, inga anteckningar)",
        "en": "read today\u2019s and overdue tasks (title, project and time, no notes)",
    },
    "companion:health:read": {
        "sv": "läsa dina hälsovärden, incheckningar och samtycken",
        "en": "read your health values, check-ins and consents",
    },
    "companion:health:write": {
        "sv": (
            "lämna samtycke, pausa det och skicka dagsvärden och incheckningar (kräver ditt ja "
            "för varje sak)"
        ),
        "en": (
            "give consent, pause it, and send daily values and check-ins (your yes is needed "
            "for each)"
        ),
    },
    "companion:health:erase": {
        "sv": (
            "dra tillbaka samtycke, radera hälsodata och svara om återlästa hälsodata ska behållas"
        ),
        "en": (
            "withdraw consent, delete health data, and answer whether restored health data is kept"
        ),
    },
    "companion:tasks:complete": {
        "sv": "bocka av och öppna uppgifter och steg igen",
        "en": "check off and reopen tasks and steps",
    },
    "companion:tasks:reschedule": {
        "sv": "flytta en uppgift till en annan dag (inget annat i uppgiften ändras)",
        "en": "move a task to another day (nothing else in the task changes)",
    },
    "companion:work:write": {
        "sv": (
            "skapa och ändra uppgifter, skapa och ändra domäner, processer, projekt (titel, "
            "status, beskrivning, datum) och sparade vyer, ordna tavlan, skriva stegen och ändra "
            "stegens åtgärder, flytta och gå igenom flera uppgifter, länka externa referenser och "
            "lägga uppgifter i papperskorgen och ta tillbaka dem"
        ),
        "en": (
            "create and edit tasks, create and edit Domains, Processes, Projects (title, status, "
            "description, dates) and saved views, order the board, write the steps and change the "
            "actions of a step, move and review several tasks, link external references, and move "
            "tasks to the trash and restore them"
        ),
    },
    "companion:work:decide": {
        "sv": (
            "godkänna en plan för AI-steg för exakt den plan du ser; planen körs bara efter ditt "
            "godkännande, inom kostnadstaken (kräver även tasks:read)"
        ),
        "en": (
            "approve a plan for AI steps for exactly the plan you see; it runs only after your "
            "approval, within the cost caps (also needs tasks:read)"
        ),
    },
    "companion:work:erase": {
        "sv": (
            "radera uppgifter i papperskorgen för gott, tömma den och ta bort en extern "
            "referens från en uppgift (papperskorgen kräver även work:write)"
        ),
        "en": (
            "remove trashed tasks for good, empty the trash and take an external reference off "
            "a task (the trash also needs work:write)"
        ),
    },
    "companion:push": {
        "sv": "ta emot aviseringar (registrera telefonens pushadress)",
        "en": "receive notifications (register the phone\u2019s push address)",
    },
    "companion:shopping:read": {
        "sv": "läsa inköpslistor och varor",
        "en": "read shopping lists and items",
    },
    "companion:shopping:write": {
        "sv": "lägga till, ändra och bocka av varor och listor, och lägga varor i papperskorgen",
        "en": "add, edit, and check off items and lists, and move items to the trash",
    },
    "companion:journal:read": {
        "sv": "läsa dagbokens dagar och inlägg",
        "en": "read journal days and entries",
    },
    "companion:journal:write": {
        "sv": (
            "skriva och ändra dagboksinlägg för hand (ingen AI) och lägga dem i papperskorgen; "
            "lägga till foton, ändra bildtexten och ta bort eller ta tillbaka ett foto"
        ),
        "en": (
            "write and edit journal entries by hand (no AI), and move them to the trash; add "
            "photos, change a caption, and remove a photo or take it back"
        ),
    },
    "companion:start:read": {
        "sv": (
            "läsa startvyn (dagens uppgifter, väntande, redo samtal och antal förslag); visar "
            "även kontaktnamn och antal utan egen kontakträttighet"
        ),
        "en": (
            "read the Start view (today\u2019s tasks, waiting, ready conversations, suggestions); "
            "also shows contact names and counts without a contacts capability of its own"
        ),
    },
    "companion:suggestions:read": {
        "sv": "läsa förslagsinkorgen (förslag från automationer)",
        "en": "read the suggestion inbox (suggestions from automations)",
    },
    "companion:suggestions:decide": {
        "sv": (
            "godkänna, avvisa och ångra förslag från automationer (ett godkänt förslag skapar en "
            "uppgift eller kontakt; kräver även suggestions:read)"
        ),
        "en": (
            "approve, dismiss and undo suggestions from automations (an approved one creates a "
            "task or contact; also needs suggestions:read)"
        ),
    },
    "companion:library:read": {
        "sv": "läsa läsbiblioteket (sparade källor och deras text)",
        "en": "read the reading library (saved sources and their text)",
    },
    "companion:library:write": {
        "sv": (
            "spara en sida eller text i läsbiblioteket, ändra en källa, skriva wikisidor, "
            "ändra bibliotekets inställningar och lägga fakta i papperskorgen "
            "(kräver även library:read)"
        ),
        "en": (
            "save a page or text to the reading library, change a source, write wiki pages, "
            "change the library settings and put facts in the trash (also needs library:read)"
        ),
    },
    "companion:library:erase": {
        "sv": (
            "städa en sparad källa så att dess råtext tas bort för gott, vilket inte kan "
            "ångras (kräver även library:read)"
        ),
        "en": (
            "clean a saved source so that its raw text is removed for good, which cannot be "
            "undone (also needs library:read)"
        ),
    },
    "companion:library:decide": {
        "sv": (
            "godkänna eller avvisa fakta som en källa föreslår; ett ja blir ett repetitionskort "
            "(kräver även library:read)"
        ),
        "en": (
            "accept or reject the facts a source proposes; a yes becomes a repetition card "
            "(also needs library:read)"
        ),
    },
    "companion:contacts:read": {
        "sv": "läsa kontakter (namn, kontaktvägar och, med tasks:read, vad de är kopplade till)",
        "en": "read contacts (names, contact details and, with tasks:read, links to work)",
    },
    "companion:contacts:write": {
        "sv": (
            "skapa och ändra kontakter, arkivera dem, lägga till alias och koppla dem till projekt "
            "och uppgifter (kräver även contacts:read, och tasks:read för kopplingarna)"
        ),
        "en": (
            "create and change contacts, archive them, add aliases and link them to projects and "
            "tasks (also needs contacts:read, and tasks:read for the links)"
        ),
    },
    "companion:contacts:erase": {
        "sv": (
            "ta bort ett alias eller en koppling mellan kontakt och projekt eller uppgift "
            "(kräver även contacts:read, och tasks:read för kopplingarna)"
        ),
        "en": (
            "remove an alias or a link between a contact and a project or task "
            "(also needs contacts:read, and tasks:read for the links)"
        ),
    },
    "companion:priorities:read": {
        "sv": "läsa prioriteringarna (tavlan med vad som är viktigast just nu)",
        "en": "read the priorities (the board of what matters most right now)",
    },
    "companion:priorities:write": {
        "sv": "ändra prioriteringarna (kräver även priorities:read)",
        "en": "change the priorities (also needs priorities:read)",
    },
    "companion:ready:read": {
        "sv": "läsa färdiga samtal (titel, instruktion, ingredienser och när de körs)",
        "en": "read the ready conversations (title, instruction, ingredients and schedule)",
    },
    "companion:ready:write": {
        "sv": (
            "spara, arkivera, hoppa över och starta färdiga samtal (kräver även ready:read) och "
            "välja dagens tempo (kräver även start:read)"
        ),
        "en": (
            "save, archive, skip and start ready conversations (also needs ready:read), and "
            "choose today\u2019s pace (also needs start:read)"
        ),
    },
    "companion:control:read": {
        "sv": (
            "läsa Kontroll: senaste ändringar, assistentens aktivitet, minnesstatus och "
            "AI-användning, och om ett sparande utan svar kom fram (bara för de rum enheten "
            "också får läsa)"
        ),
        "en": (
            "read Control: recent changes, the assistant\u2019s activity, memory status and "
            "AI usage, and whether a save that got no answer was recorded (only in the rooms "
            "the device may also read)"
        ),
    },
    "companion:memory:write": {
        "sv": "undanta en post från minnet eller ta tillbaka den",
        "en": "keep a record out of memory, or bring it back",
    },
    "companion:memory:erase": {
        "sv": (
            "ändra minnesinställningarna; att stänga av ett område raderar dess minnesdokument "
            "(kräver även control:read)"
        ),
        "en": (
            "change the memory settings; turning a domain off deletes its memory documents "
            "(also needs control:read)"
        ),
    },
    "companion:connections:admin": {
        "sv": (
            "lista anslutningar (personliga tokens, parade enheter, webhook-tokens) och "
            "återkalla en, också en förlorad telefon; återkallelsen kan inte ångras"
        ),
        "en": (
            "list connections (personal tokens, paired devices, webhook tokens) and revoke one, "
            "a lost phone included; a revocation cannot be undone"
        ),
    },
    "companion:automations:read": {
        "sv": "läsa automationer (instruktion, tillstånd och godkännande) och deras rapport",
        "en": "read automations (instruction, state and approval) and their report",
    },
    "companion:automations:write": {
        "sv": (
            "skriva utkast till och ändra automationer, arkivera dem och markera rapporten som "
            "sedd (kräver även automations:read)"
        ),
        "en": (
            "draft and change automations, archive them and mark the report as seen "
            "(also needs automations:read)"
        ),
    },
    "companion:automations:decide": {
        "sv": (
            "godkänna en automation för exakt den specifikation du ser; en automation körs bara "
            "efter ditt godkännande (kräver även automations:read)"
        ),
        "en": (
            "approve an automation for exactly the spec you see; an automation runs only after "
            "your approval (also needs automations:read)"
        ),
    },
    "companion:shoppinglist:read": {
        "sv": "läsa inköpslistor och varor via verktygen (klockan har inte denna rättighet)",
        "en": "read shopping lists and items through the tools (the watch does not hold this)",
    },
    "companion:shoppinglist:write": {
        "sv": (
            "skapa och ändra inköpslistor, lägga till och ändra varor och markera dem som köpta "
            "via verktygen (kräver även shoppinglist:read; klockan har inte denna rättighet)"
        ),
        "en": (
            "create and change shopping lists, add and change items and mark them bought through "
            "the tools (also needs shoppinglist:read; the watch does not hold this)"
        ),
    },
    "companion:journal:erase": {
        "sv": (
            "lägga ett dagboksutkast åt sidan eller slutföra det, vilket inte kan ångras "
            "(kräver även journal:read)"
        ),
        "en": (
            "put a journal draft aside or finish it, which cannot be undone "
            "(also needs journal:read)"
        ),
    },
    "companion:review:read": {
        "sv": "läsa repetitionens antal och inställningar (korten är text från biblioteket)",
        "en": "read the repetition counts and settings (a card is library text)",
    },
    "companion:review:write": {
        "sv": (
            "öppna och besvara repetitionskort, pausa ett kort och ändra repetitionens "
            "inställningar (kräver även review:read, och library:read för korten)"
        ),
        "en": (
            "open and answer repetition cards, pause a card and change the repetition settings "
            "(also needs review:read, and library:read for the cards)"
        ),
    },
    "companion:communications:read": {
        "sv": "läsa Kommunikation: ärendena i kön och ett ärende med dess utkast",
        "en": "read Communications: the matters in the queue, and one matter with its drafts",
    },
    "companion:communications:write": {
        "sv": (
            "spara ärenden, skriva utkast till svar och flytta ärenden till papperskorgen; ett "
            "utkast godkänns inte härifrån (kräver även communications:read)"
        ),
        "en": (
            "save matters, write reply drafts and move matters to the trash; a draft is not "
            "approved from here (also needs communications:read)"
        ),
    },
    "companion:communications:decide": {
        "sv": (
            "godkänna, ta tillbaka eller öppna om ett utkast till svar för exakt den text du ser; "
            "ett svar skickas inte härifrån (kräver även communications:read)"
        ),
        "en": (
            "approve, withdraw or reopen a reply draft for exactly the text you see; a reply is "
            "not sent from here (also needs communications:read)"
        ),
    },
    "companion:search:read": {
        "sv": (
            "söka, minnas och se dagens överblick, bara i de rum enheten också får läsa "
            "(uppgifter, projekt, kontakter, dagbok)"
        ),
        "en": (
            "search, recall from memory and see the day\u2019s overview, only in the rooms the "
            "device may also read (tasks, projects, contacts, journal)"
        ),
    },
    "companion:review": {
        "sv": "repetera kort: läsa dagens kort och svara på dem (korten är text från biblioteket)",
        "en": "repeat cards: read the day\u2019s cards and answer them (a card is library text)",
    },
    "companion:license": {
        "sv": "se licensstatus och ange instansens licensnyckel (bara instansens ägare)",
        "en": "see the license status and enter the instance\u2019s license key (owner only)",
    },
}
UNKNOWN_SCOPE: LocalizedText = {"sv": "okänd rättighet", "en": "unknown permission"}
# Operator-facing notices (stderr). `{label}`, `{expires}` and `{days}` are filled in when printed.
NOTICES: dict[str, LocalizedText] = {
    "granted": {
        "sv": 'Enheten "{label}" har nu följande rättigheter (inga har tagits bort):',
        "en": 'Device "{label}" now has the following permissions (none were removed):',
    },
    "pairing": {
        "sv": 'Enheten "{label}" får följande rättigheter:',
        "en": 'Device "{label}" gets the following permissions:',
    },
    "secret_valid": {
        "sv": "Parningshemligheten gäller till {expires} (10 minuter) och kan användas en gång.",
        "en": "The pairing code is valid until {expires} (10 minutes) and can be used once.",
    },
    "device_valid": {
        "sv": "Enhetens inloggning gäller i {days} dagar.",
        "en": "The device\u2019s sign-in is valid for {days} days.",
    },
    "shown_once": {
        "sv": "Hemligheten visas bara nu:",
        "en": "The pairing code is shown only now:",
    },
    "check": {
        "sv": "Kontrollkod: {check}. Appen visar samma kod innan telefonen kopplas; "
        "om den skiljer sig, tryck Avbryt.",
        "en": "Check code: {check}. The app shows the same code before the phone connects; "
        "if it differs, tap Cancel.",
    },
    "opened": {
        "sv": "Parkoppling är öppen till {until} ({minutes} minuter). Tryck Parkoppla på klockan "
        "och kör sedan: approve <koden på klockan> --preset watch",
        "en": "Pairing is open until {until} ({minutes} minutes). Tap Pair on the watch, then "
        "run: approve <the code on the watch> --preset watch",
    },
    "window_taken": {
        "sv": "En annan ägare har parkopplingen öppen. Försök igen om {minutes} minuter.",
        "en": "Another owner has pairing open. Try again in {minutes} minutes.",
    },
    "asked": {
        "sv": 'En enhet som kallar sig "{label}" bad om parkoppling för {seconds} sekunder sedan. '
        "Den får:",
        "en": 'A device calling itself "{label}" asked to pair {seconds} seconds ago. It gets:',
    },
    "one_other": {
        "sv": "OBS: en annan enhet väntar också. Det är ovanligt.",
        "en": "Note: one other device is also waiting. That is unusual.",
    },
    "others": {
        "sv": "OBS: {others} andra enheter väntar också. Det är ovanligt.",
        "en": "Note: {others} other devices are also waiting. That is unusual.",
    },
    "confirm": {
        "sv": "Godkänn bara om koden {code} syns just nu på klockan du har på dig. Har du fått "
        "koden av någon annan, svara nej.\nGodkänn? [ja/NEJ]",
        "en": "Approve only if the code {code} is on the watch you are wearing right now. If "
        "someone sent you the code, answer no.\nApprove? [yes/NO]",
    },
    "approved": {
        "sv": "Godkänd. Klockan kopplas inom några sekunder. Inloggningen gäller i {days} dagar "
        "och förnyas av klockan.",
        "en": "Approved. The watch connects within seconds. Its sign-in lasts {days} days and "
        "the watch renews it.",
    },
    "rejected": {
        "sv": "Avvisad. Inget har kopplats.",
        "en": "Rejected. Nothing was paired.",
    },
    "unknown_code": {
        "sv": "Ingen väntande enhet har den koden. Börja om på klockan.",
        "en": "No waiting device has that code. Start again on the watch.",
    },
}
# The answers that approve, in either language; everything else rejects.
YES_ANSWERS = frozenset({"ja", "yes"})
MAX_ANSWER_LENGTH = 64


PAIRING_LINK_SCHEME = "sidekick://pair"
_LOCAL_HOSTS = frozenset({"localhost", "127.0.0.1", "10.0.2.2"})


def _server_origin(text: str) -> str:
    """An https origin (http only for this machine, in development), nothing after the host."""
    parts = urlsplit(text.strip())
    allowed = parts.scheme == "https" or (parts.scheme == "http" and parts.hostname in _LOCAL_HOSTS)
    if (
        not allowed
        or not parts.hostname
        or parts.username is not None
        or parts.path not in ("", "/")
        or parts.query
        or parts.fragment
    ):
        raise argparse.ArgumentTypeError("must be an https origin such as https://sidekick.example")
    return f"{parts.scheme}://{parts.netloc}"


def pairing_check(secret: str) -> str:
    """Six digits, "123 456", that the app derives from the code too and shows before it connects.

    The owner compares them with the ones printed here, which a link sent by someone else cannot
    match. They are a comparison aid, not a secret. The app computes the same value (`pairingCheck`
    in `frontend/src/mobile/pairing-validation.ts`).
    """
    leading = hashlib.sha256(secret.strip().encode()).digest()[:4]
    number = int.from_bytes(leading, "big") % 1_000_000
    digits = f"{number:06d}"
    return f"{digits[:3]} {digits[3:]}"


def pairing_link(server_url: str, secret: str) -> str:
    """The deep link that fills in the app's pairing screen (the app asks before it pairs)."""
    return f"{PAIRING_LINK_SCHEME}?{urlencode({'server': server_url, 'code': secret})}"


USER_ID_HELP = "the owner; default is the only active owner"


def build_parser() -> argparse.ArgumentParser:
    """The parser of `sidekick-companion`; building it reads no settings or database."""

    parser = argparse.ArgumentParser(prog="sidekick-companion")
    commands = parser.add_subparsers(dest="command", required=True)
    pair = commands.add_parser("pair", help="issue a 10-minute, single-use pairing secret")
    pair.add_argument("--label", required=True, help="the device's name, e.g. Samsung")
    pair.add_argument("--user-id", type=UUID, help=USER_ID_HELP)
    pair.add_argument(
        "--scope",
        action="append",
        choices=sorted(COMPANION_SCOPES),
        help="grant this device capability; repeatable, companion scopes only "
        "(without --scope and --preset the device gets --preset app)",
    )
    pair.add_argument(
        "--preset",
        action="append",
        choices=sorted(PRESETS),
        help="named set of capabilities (app is the default): "
        "app = tasks, Inköp, Dagbok and the reading library, notifications, license key "
        "(companion:tasks:read + "
        "companion:tasks:complete + companion:tasks:reschedule + companion:push + "
        "companion:shopping:read/write + "
        "companion:journal:read/write + companion:license + companion:start:read + "
        "companion:suggestions:read + companion:suggestions:decide + "
        "companion:library:read/write + companion:review + companion:priorities:read/write + "
        "companion:ready:read/write + companion:contacts:read/write/erase + "
        "companion:control:read + companion:memory:write/erase + companion:connections:admin + "
        "companion:automations:read/write/decide + companion:work:decide + "
        "companion:journal:erase + companion:shoppinglist:read/write + "
        "companion:review:read/write + companion:communications:read/write/decide + "
        "companion:search:read + companion:library:erase/decide + "
        "companion:health:read/write/erase); "
        "watch = today's tasks and the shopping list, read, tick off and move to another day "
        "(companion:today:read + companion:tasks:complete + companion:tasks:reschedule + "
        "companion:shopping:read/write)",
    )
    pair.add_argument(
        "--server-url",
        type=_server_origin,
        help="the https address the phone reaches this server on (scheme and host, nothing after); "
        "adds a sidekick://pair link that fills in the app's pairing screen, "
        "and a check code to compare with the one the app shows",
    )
    pair.add_argument(
        "--device-days",
        type=int,
        default=DEFAULT_DEVICE_LIFETIME_DAYS,
        help=f"device credential lifetime in days, 1 to {MAX_DEVICE_LIFETIME_DAYS}",
    )
    grant = commands.add_parser("grant", help="add capabilities to a paired device (never removes)")
    grant.add_argument("--device-id", type=UUID, required=True, help="the device to add to")
    grant.add_argument("--user-id", type=UUID, help=USER_ID_HELP)
    grant.add_argument(
        "--scope",
        action="append",
        choices=sorted(COMPANION_SCOPES),
        help="add this device capability; repeatable (without --scope and --preset: --preset app)",
    )
    grant.add_argument(
        "--preset",
        action="append",
        choices=sorted(PRESETS),
        help="add a named set of capabilities (see pair; app is the default)",
    )
    opening = commands.add_parser(
        "open", help="let a watch ask to be paired during the next 10 minutes"
    )
    opening.add_argument("--user-id", type=UUID, help=USER_ID_HELP)
    _add_approve_arguments(
        commands.add_parser(
            "approve", help="show the device that asked with this code and, after a yes, pair it"
        )
    )
    listing = commands.add_parser("list", help="list the owner's companion devices")
    listing.add_argument("--user-id", type=UUID, help=USER_ID_HELP)
    revoke = commands.add_parser("revoke", help="revoke one companion device")
    revoke.add_argument("--device-id", type=UUID, required=True, help="the device to revoke")
    revoke.add_argument("--user-id", type=UUID, help=USER_ID_HELP)
    browser_cli.add_commands(commands.add_parser, USER_ID_HELP)
    return parser


def _add_approve_arguments(approve: argparse.ArgumentParser) -> None:
    approve.add_argument(
        "code",
        nargs="+",
        help="the code on the watch, e.g. BDFG-HJKL; case, spaces and the hyphen do not matter",
    )
    approve.add_argument("--user-id", type=UUID, help=USER_ID_HELP)
    approve.add_argument(
        "--preset",
        required=True,
        choices=APPROVABLE_PRESETS,
        help="the rights the device gets; a device that asks by itself can only be a watch",
    )
    approve.add_argument("--label", help="the name to store instead of the one the device gave")
    approve.add_argument(
        "--device-days",
        type=int,
        default=DEFAULT_DEVICE_LIFETIME_DAYS,
        help=f"device credential lifetime in days, 1 to {MAX_DEVICE_LIFETIME_DAYS}",
    )


def run(
    argv: Sequence[str] | None,
    store: CompanionDeviceStore,
    auth: AuthService,
    out: TextIO = sys.stdout,
    notice: TextIO | None = None,
    locale: AppLocale = DEFAULT_LOCALE,
    *,
    stdin: TextIO | None = None,
    zone: tzinfo = UTC,
    web: browser_cli.WebAccess | None = None,
) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    scopes: frozenset[str] = frozenset()
    if args.command in ("pair", "grant"):
        chosen_presets = args.preset or (() if args.scope else ("app",))
        scopes = frozenset(args.scope or ()).union(*(PRESETS[name] for name in chosen_presets))
    service = CompanionDeviceService(store, auth)
    try:
        user_id = args.user_id or _only_active_owner(store)
    except ValueError as error:
        parser.error(str(error))
    if args.command in browser_cli.COMMANDS:
        return browser_cli.run_command(
            args, parser, auth, user_id, web, out, notice or sys.stderr, locale
        )
    if args.command in ("open", "approve"):
        desk = _RequestDesk(
            PairingRequestService(store, auth), user_id, out, notice or sys.stderr, locale
        )
        if args.command == "open":
            return desk.open(zone)
        try:
            checked_rights(PRESETS[args.preset], args.device_days)
            label = None if args.label is None else clean_label(args.label)
        except ValueError as error:
            parser.error(str(error))
        return desk.approve(
            " ".join(args.code), args.preset, label, args.device_days, stdin or sys.stdin
        )
    if args.command == "pair":
        try:
            ticket = service.create_pairing(
                user_id, args.label, scopes=scopes, device_lifetime_days=args.device_days
            )
        except ValueError as error:
            parser.error(str(error))
        # The rights go to stderr so stdout stays one JSON document; they come first.
        check = pairing_check(ticket.secret) if args.server_url else None
        print(_rights_notice(ticket, locale, check), file=notice or sys.stderr, flush=True)
        link = pairing_link(args.server_url, ticket.secret) if args.server_url else None
        print(json.dumps(_ticket_json(ticket, link, check), indent=2), file=out)
        return 0
    if args.command == "grant":
        try:
            granted = service.grant_scopes(user_id, args.device_id, scopes)
        except ValueError as error:
            parser.error(str(error))
        if granted is None:
            parser.error("device not found or revoked")
        print(_granted_notice(granted, locale), file=notice or sys.stderr, flush=True)
        print(json.dumps(_device_json(granted), indent=2), file=out)
        return 0
    if args.command == "list":
        print(
            json.dumps([_device_json(item) for item in service.list_devices(user_id)], indent=2),
            file=out,
        )
        return 0
    if not service.revoke_device(user_id, args.device_id):
        parser.error("device not found")
    print(json.dumps({"revoked": str(args.device_id)}), file=out)
    return 0


class _RequestDesk:
    """The owner's side of a watch's request: opening the window, and the yes or no."""

    def __init__(
        self,
        service: PairingRequestService,
        user_id: UUID,
        out: TextIO,
        notice: TextIO,
        locale: AppLocale,
    ) -> None:
        self._service = service
        self._user_id = user_id
        self._out = out
        self._notice = notice
        self._locale: AppLocale = locale

    def open(self, zone: tzinfo) -> int:
        minutes = int(WINDOW_TTL.total_seconds() // 60)
        try:
            expires_at = self._service.open(self._user_id)
        except PairingWindowTaken:
            self._say("window_taken", minutes=minutes)
            return 1
        self._say("opened", until=f"{expires_at.astimezone(zone):%H:%M}", minutes=minutes)
        self._answer({"open_until": expires_at.isoformat()})
        return 0

    def approve(
        self, code: str, preset: str, label: str | None, device_days: int, stdin: TextIO
    ) -> int:
        pending = self._service.preview(self._user_id, code)
        if pending is None:
            self._say("unknown_code")
            return 1
        scopes = PRESETS[preset]
        self._show(pending, sorted(scopes))
        if stdin.readline(MAX_ANSWER_LENGTH).strip().casefold() not in YES_ANSWERS:
            return self._reject(pending)
        try:
            approved = self._service.approve(
                self._user_id,
                pending,
                scopes=scopes,
                label=label,
                device_lifetime_days=device_days,
            )
        except PairingRequestGone:
            self._say("unknown_code")
            return 1
        self._say("approved", days=approved.device_lifetime_days)
        self._answer(
            {
                "approved": True,
                "label": approved.label,
                "scopes": list(approved.scopes),
                "device_lifetime_days": approved.device_lifetime_days,
                "claim_expires_at": approved.claim_expires_at.isoformat(),
            }
        )
        return 0

    def _reject(self, pending: PendingRequest) -> int:
        if not self._service.reject(self._user_id, pending):
            self._say("unknown_code")
            return 1
        self._say("rejected")
        self._answer({"approved": False})
        return 1

    def _show(self, pending: PendingRequest, scopes: Sequence[str]) -> None:
        self._say("asked", label=pending.label, seconds=pending.waited_seconds)
        print("\n".join(_scope_lines(scopes, self._locale)), file=self._notice)
        if pending.others_waiting == 1:
            self._say("one_other")
        elif pending.others_waiting:
            self._say("others", others=pending.others_waiting)
        self._say("confirm", code=pending.code)

    def _say(self, name: str, **values: object) -> None:
        text = localized(NOTICES[name], self._locale).format(**values)
        print(text, file=self._notice, flush=True)

    def _answer(self, document: dict[str, object]) -> None:
        print(json.dumps(document, indent=2), file=self._out)


def _only_active_owner(store: CompanionDeviceStore) -> UUID:
    owners = store.read(lambda session: store.active_owner_ids(session, 2))
    if len(owners) != 1:
        raise ValueError("pass --user-id: there is not exactly one active owner")
    return owners[0]


def _scope_lines(scopes: Sequence[str], locale: AppLocale) -> list[str]:
    return [
        f"  - {scope}: {localized(SCOPE_DESCRIPTIONS.get(scope, UNKNOWN_SCOPE), locale)}"
        for scope in sorted(scopes)
    ]


def _granted_notice(device: CompanionDeviceView, locale: AppLocale) -> str:
    lines = [localized(NOTICES["granted"], locale).format(label=device.label)]
    lines += _scope_lines(device.scopes, locale)
    return "\n".join(lines)


def _rights_notice(ticket: PairingTicket, locale: AppLocale, check: str | None = None) -> str:
    lines = [localized(NOTICES["pairing"], locale).format(label=ticket.label)]
    lines += _scope_lines(ticket.scopes, locale)
    lines.append(
        localized(NOTICES["secret_valid"], locale).format(expires=ticket.expires_at.isoformat())
    )
    lines.append(
        localized(NOTICES["device_valid"], locale).format(days=ticket.device_lifetime_days)
    )
    if check is not None:
        lines.append(localized(NOTICES["check"], locale).format(check=check))
    lines.append(localized(NOTICES["shown_once"], locale))
    return "\n".join(lines)


def _ticket_json(
    ticket: PairingTicket, link: str | None = None, check: str | None = None
) -> dict[str, object]:
    document: dict[str, object] = {
        "pairing_secret": ticket.secret,
        "expires_at": ticket.expires_at.isoformat(),
        "label": ticket.label,
        "scopes": list(ticket.scopes),
        "device_lifetime_days": ticket.device_lifetime_days,
        "exchange": 'POST /companion/v1/pair {"pairing_secret": ...}',
    }
    if link is not None:
        document["pairing_link"] = link
    if check is not None:
        document["pairing_check"] = check
    return document


def _device_json(device: CompanionDeviceView) -> dict[str, object]:
    return {
        "id": str(device.id),
        "label": device.label,
        "scopes": list(device.scopes),
        "expires_at": device.expires_at.isoformat(),
        "revoked_at": device.revoked_at.isoformat() if device.revoked_at else None,
        "last_used_at": device.last_used_at.isoformat() if device.last_used_at else None,
        "created_at": device.created_at.isoformat(),
    }


def _run_from_settings() -> int:
    from sidekick.composition import create_auth_service
    from sidekick.shared.config import get_settings
    from sidekick.shared.persistence import create_session_factory

    settings = get_settings()
    factory = create_session_factory(settings.database_url, timeouts=settings.database_timeouts)
    return run(
        None,
        CompanionDeviceStore(factory),
        create_auth_service(factory, settings),
        locale=settings.mcp_app_locale,
        zone=settings.owner_zone,
        web=browser_cli.WebAccess(
            enabled=settings.web_enabled,
            origin=settings.web_origin_list[0].origin if settings.web_enabled else "",
        ),
    )


def main() -> None:
    raise SystemExit(run_guarded("sidekick-companion", _run_from_settings))


if __name__ == "__main__":
    main()
