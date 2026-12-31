"""`sidekick-companion pair-browser`, `list-browsers` and `revoke-browser` (ADR-019).

`pair-browser` creates the single-use code that signs one browser in to the web workspace. The
code is shown here, once, and is stored only as a keyed digest.
"""

from __future__ import annotations

import argparse
import json
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from typing import TextIO
from uuid import UUID

from sidekick.companion.service import clean_label
from sidekick.shared.auth import AuthService
from sidekick.shared.locale import AppLocale, LocalizedText, localized

COMMANDS = ("pair-browser", "list-browsers", "revoke-browser")
_DEFAULT_LABEL: LocalizedText = {"sv": "Webbläsare", "en": "Browser"}
_NOTICE: LocalizedText = {
    "sv": "Öppna länken i webbläsaren, eller öppna {origin} och skriv koden {code}. "
    "Koden gäller i tio minuter och kan användas en gång. Ge den inte till någon annan.",
    "en": "Open the link in the browser, or open {origin} and type the code {code}. "
    "The code works for ten minutes and only once. Do not give it to anyone else.",
}


@dataclass(frozen=True, slots=True)
class WebAccess:
    """What the commands need of the web settings."""

    enabled: bool
    origin: str
    """The first configured address; empty while the workspace is off."""


def add_commands(add_parser: Callable[..., argparse.ArgumentParser], user_id_help: str) -> None:
    pair = add_parser(
        "pair-browser", help="create a 10-minute, single-use sign-in code for the web workspace"
    )
    pair.add_argument("--label", help="a name for this browser, e.g. Kitchen laptop")
    pair.add_argument("--user-id", type=UUID, help=user_id_help)
    listed = add_parser("list-browsers", help="list the signed-in browsers")
    listed.add_argument("--user-id", type=UUID, help=user_id_help)
    revoke = add_parser("revoke-browser", help="sign one browser out")
    revoke.add_argument("--session-id", type=UUID, required=True, help="from list-browsers")
    revoke.add_argument("--user-id", type=UUID, help=user_id_help)


def _iso(moment: datetime | None) -> str | None:
    return None if moment is None else moment.isoformat()


def run_command(
    args: argparse.Namespace,
    parser: argparse.ArgumentParser,
    auth: AuthService,
    user_id: UUID,
    web: WebAccess | None,
    out: TextIO,
    notice: TextIO,
    locale: AppLocale,
) -> int:
    if args.command == "pair-browser":
        if web is None or not web.enabled:
            parser.error("the web workspace is off: set SIDEKICK_WEB_ENABLED=true to allow it")
        try:
            label = clean_label(args.label or localized(_DEFAULT_LABEL, locale))
        except ValueError as error:
            parser.error(str(error))
        ticket = auth.create_web_sign_in_code(user_id, label)
        print(
            localized(_NOTICE, locale).format(origin=web.origin, code=ticket.code),
            file=notice,
            flush=True,
        )
        # The code is in the fragment, which a browser never sends to a server.
        answer = {
            "code": ticket.code,
            "expires_at": ticket.expires_at.isoformat(),
            "link": f"{web.origin}/#code={ticket.code}",
        }
        print(json.dumps(answer, indent=2), file=out)
        return 0
    sessions = auth.list_web_sessions(user_id)
    if args.command == "list-browsers":
        rows = [
            {
                "id": str(item.id),
                "label": item.label,
                "created_at": item.created_at.isoformat(),
                "last_used_at": _iso(item.last_used_at),
                "expires_at": _iso(item.expires_at),
                "revoked_at": _iso(item.revoked_at),
            }
            for item in sessions
        ]
        print(json.dumps(rows, indent=2), file=out)
        return 0
    if all(item.id != args.session_id for item in sessions):
        parser.error("signed-in browser not found")
    auth.revoke_personal_token(args.session_id)
    return 0
