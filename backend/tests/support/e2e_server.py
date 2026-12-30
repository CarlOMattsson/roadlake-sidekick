"""A real Sidekick server on the loopback for the browser e2e suite (frontend/tests/e2e-real).

Run it from `backend/` with the test database environment loaded (`tools/test-db-pool.sh env K`):

    python -m tests.support.e2e_server

It migrates and empties the test database, creates one user with a token of the scopes a
connector gets by default and one paired phone, serves the full application (the MCP endpoint at
`/mcp/`, the phone's routes at `/companion/v1/`) with uvicorn on a free loopback port, and
prints one JSON line `{"url": ..., "token": ..., "phone_token": ..., "rooms": [...]}` once the
server accepts requests. Every room is on unless `SIDEKICK_ENABLED_ROOMS` names others; `rooms`
is what the server shows, for a host that declares them in the app document as the server's own
resource does. The process runs until it is stopped. Only the guarded test database is touched,
and the tokens exist for this run only.
"""

from __future__ import annotations

import asyncio
import json
import os
import socket
import sys

import uvicorn

from sidekick.api.app import create_app
from sidekick.shared.config.oauth import DEFAULT_MCP_OAUTH_SCOPES
from sidekick.shared.rooms import ordered
from tests.db import database_factory
from tests.support.settings import make_settings

LOOPBACK = "127.0.0.1"


async def serve() -> None:
    settings = make_settings(companion_enabled=True)
    if rooms := os.environ.get("SIDEKICK_ENABLED_ROOMS"):
        settings = settings.model_copy(update={"enabled_rooms": rooms})
    app = create_app(settings, database_factory())
    auth = app.state.container.auth
    user_id = auth.provision_user("e2e-owner", "E2E Owner")
    token = auth.create_personal_token(user_id, "e2e", scopes=DEFAULT_MCP_OAUTH_SCOPES)
    devices = app.state.container.companion_devices
    phone = devices.exchange(devices.create_pairing(user_id, "E2E phone").secret)
    assert phone is not None
    listener = socket.socket()
    listener.bind((LOOPBACK, 0))
    port = listener.getsockname()[1]
    server = uvicorn.Server(uvicorn.Config(app, log_level="warning", access_log=False))
    started = asyncio.ensure_future(server.serve(sockets=[listener]))
    while not server.started:
        if started.done():
            await started
        await asyncio.sleep(0.05)
    announcement = {
        "url": f"http://{LOOPBACK}:{port}",
        "token": token,
        "phone_token": phone.token,
        "rooms": list(ordered(settings.enabled_room_set)),
    }
    print(json.dumps(announcement), flush=True)
    await started


if __name__ == "__main__":
    try:
        asyncio.run(serve())
    except KeyboardInterrupt:
        sys.exit(0)
