"""`python -m sidekick.license.cli show|set` in a fresh process, against the test database.

The command's own tests call `run` in the test process, where every mapping is already imported.
A fresh interpreter is the operator's case: it once failed with `NoReferencedTableError` because no
mapping of `external_references` was loaded.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

import sidekick
from tests.db import database_factory, require_test_database_url
from tests.support.license_support import LICENSEE, OWNER_PUBLIC, signed_key

SOURCE_ROOT = Path(sidekick.__file__).resolve().parent.parent


def _command(tmp_path: Path, *args: str, stdin: str = "") -> subprocess.CompletedProcess[str]:
    env = {
        "PATH": "",
        "PYTHONPATH": str(SOURCE_ROOT),
        "SIDEKICK_ENVIRONMENT": os.environ["SIDEKICK_ENVIRONMENT"],
        "SIDEKICK_DATABASE_URL": require_test_database_url(),
        "SIDEKICK_LICENSE_PUBLIC_KEY": OWNER_PUBLIC,
    }
    return subprocess.run(  # noqa: S603 - this interpreter and the operator command under test
        [sys.executable, "-m", "sidekick.license.cli", *args],
        cwd=tmp_path,  # no `.env` here, so only the variables above apply
        env=env,
        input=stdin,
        capture_output=True,
        text=True,
        timeout=120,
        check=False,
    )


@pytest.mark.integration
def test_show_and_set_work_in_a_fresh_process(tmp_path: Path) -> None:
    database_factory()  # empties the test database
    shown = _command(tmp_path, "show")
    assert shown.returncode == 0, shown.stderr
    assert json.loads(shown.stdout) == {"state": "unlicensed"}

    stored = _command(tmp_path, "set", stdin=signed_key())
    assert stored.returncode == 0, stored.stderr
    assert json.loads(stored.stdout)["state"] == "licensed"
    assert LICENSEE not in stored.stderr

    again = _command(tmp_path, "show")
    assert again.returncode == 0, again.stderr
    assert json.loads(again.stdout)["state"] == "licensed"
