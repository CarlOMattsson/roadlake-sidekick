"""Shared test helpers moved out of `tests/api/test_auth_health.py`."""

import atexit
import os
import shutil
import tempfile
from pathlib import Path
from typing import Any

from sidekick.shared.config import Settings
from sidekick.shared.rooms import ROOMS
from tests.db import DATABASE_URL

# Photo files written by a test go to one scratch directory that is removed when the run ends, never
# to a directory under the working tree.
MEDIA_DIRECTORY = Path(tempfile.mkdtemp(prefix="sidekick-test-media-"))
atexit.register(shutil.rmtree, MEDIA_DIRECTORY, ignore_errors=True)
# The health guard file, likewise outside the working tree.
STATE_DIRECTORY = Path(tempfile.mkdtemp(prefix="sidekick-test-state-"))
atexit.register(shutil.rmtree, STATE_DIRECTORY, ignore_errors=True)


def make_settings(**overrides: Any) -> Settings:
    """Test settings with every room on, the opt-in ones too, so the whole surface is under test.

    `overrides` replace any of them."""
    values: dict[str, Any] = {
        "environment": "test",
        "enabled_rooms": ",".join(ROOMS),
        "database_url": DATABASE_URL,
        "cursor_signing_secret": "session-secret-for-tests-only-123456",
        "token_pepper": "token-pepper-for-tests-only-12345678",
        "media_directory": MEDIA_DIRECTORY,
        # The test's own directory, set by the root conftest; else one for the run.
        "state_directory": Path(os.environ.get("SIDEKICK_STATE_DIRECTORY", STATE_DIRECTORY)),
    }
    return Settings(**{**values, **overrides})
