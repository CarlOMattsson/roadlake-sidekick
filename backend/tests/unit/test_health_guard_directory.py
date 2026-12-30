"""Where the health guard file is looked for when the client chooses the working directory."""

from pathlib import Path

import pytest

from sidekick.mcp.stdio import load_settings


def test_a_relative_state_directory_is_read_beside_the_env_file(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("SIDEKICK_STATE_DIRECTORY", raising=False)
    env_file = tmp_path / "local.env"
    env_file.write_text("SIDEKICK_ENVIRONMENT=test\n", encoding="utf-8")
    elsewhere = tmp_path / "elsewhere"
    elsewhere.mkdir()
    monkeypatch.chdir(elsewhere)

    assert load_settings(env_file).state_directory == tmp_path / ".sidekick/state"
