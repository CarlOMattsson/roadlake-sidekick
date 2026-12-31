"""`python -m sidekick.web`: serve the browser workspace on its own address and port."""

from __future__ import annotations

import socket
import sys

import uvicorn

from sidekick.shared.config import get_settings
from sidekick.web.app import WebDisabledError, create_web_app


def _stay_off(port: int) -> None:
    """A neutral copy serves no workspace. Stay up like a worker that is switched off, so a restart
    policy does not spin on the exit. The port is held on the loopback address for the health check
    of the self-hosted stack; a connection is closed without an answer."""

    print("the web workspace is turned off in a neutral copy", file=sys.stderr, flush=True)
    with socket.create_server(("127.0.0.1", port)) as server:
        while True:
            connection, _ = server.accept()
            connection.close()


def main() -> int:
    settings = get_settings()
    if settings.neutral_copy:
        _stay_off(settings.web_port)
    if not settings.web_enabled:
        print(str(WebDisabledError()), file=sys.stderr)
        return 1
    uvicorn.run(
        create_web_app(settings),
        host=settings.web_bind_host.strip(),
        port=settings.web_port,
        access_log=False,
        # The server trusts no forwarded header: the configured addresses say how the page is
        # reached, and the app itself reads them from SIDEKICK_WEB_TRUSTED_PROXIES only.
        proxy_headers=False,
        server_header=False,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
