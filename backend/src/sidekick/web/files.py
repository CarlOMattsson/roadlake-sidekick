"""The built workspace, served from the folder packaged beside this module.

Only `GET` and `HEAD` reach a file, and only a file inside the folder. An image that was built
without the workspace says so at `/` instead of answering a bare 404.
"""

from __future__ import annotations

from pathlib import Path
from typing import Final

from starlette.exceptions import HTTPException
from starlette.responses import PlainTextResponse
from starlette.staticfiles import StaticFiles
from starlette.types import Receive, Scope, Send

from sidekick.shared.locale import AppLocale, LocalizedText, localized

PACKAGED_BUILD: Final = Path(__file__).parent / "static"
NOT_BUILT: Final[LocalizedText] = {
    "sv": "Webbytan finns inte i den här installationen: dess byggda filer saknas. "
    "Uppdatera Sidekick till en version som har dem.",
    "en": "The web workspace is not part of this installation: its built files are missing. "
    "Update Sidekick to a version that has them.",
}


class WorkspaceFiles:
    """The ASGI app of every path that is not a route."""

    def __init__(self, directory: Path, locale: AppLocale) -> None:
        built = (directory / "index.html").is_file()
        self._files = StaticFiles(directory=directory, html=True) if built else None
        self._locale: AppLocale = locale

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope["method"] not in ("GET", "HEAD"):
            raise HTTPException(404)
        if "\x00" in str(scope["path"]):
            raise HTTPException(404)
        if self._files is not None:
            await self._files(scope, receive, send)
            return
        if scope["path"] != "/":
            raise HTTPException(404)
        response = PlainTextResponse(localized(NOT_BUILT, self._locale), status_code=503)
        await response(scope, receive, send)
