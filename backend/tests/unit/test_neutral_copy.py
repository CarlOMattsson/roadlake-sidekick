"""The neutral copy (`SIDEKICK_NEUTRAL_COPY`): a restored copy that stays quiet.

The setting forces push, server AI and its check, webhooks, memory sending, the library folder and
scheduled backups off whatever their own variables say, and every entry point that acts on one of
them stays idle.
"""

import asyncio
import logging
import os
from collections.abc import Iterator
from pathlib import Path
from typing import Any
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr, ValidationError

from sidekick.api.app import create_app
from sidekick.backup import worker as backup_worker
from sidekick.companion import push_worker
from sidekick.memory import worker as memory_worker
from sidekick.shared.config import Settings, get_settings
from sidekick.shared.config.neutral import NEUTRAL_FORCED_VALUES, log_neutral_copy
from sidekick.work import ai_worker
from sidekick.work.ai_worker import run_worker as run_ai_worker
from tests.support.settings import MEDIA_DIRECTORY

# Every forced function turned on by its own variable, as a live instance would have it.
ALL_ON: dict[str, Any] = {
    "push_enabled": True,
    "webhooks_enabled": True,
    "web_enabled": True,
    "ai_runner_enabled": True,
    "ai_check_provider": "openai_compat",
    "ai_check_model": "some/model",
    "ai_check_base_url": "https://openrouter.ai",
    "ai_check_api_key": SecretStr("k" * 20),
    "memory_enabled": True,
    "memory_ingest_enabled": True,
    "memory_orphan_sweep_enabled": True,
    "backup_enabled": True,
    "backup_directory": Path("/var/lib/sidekick/backups"),
    "backup_encryption_key": SecretStr("k" * 44),
    "library_vault_dir": Path("/srv/vault"),
}


@pytest.fixture(autouse=True)
def isolated(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    """Only the variables a test sets itself, and no `.env` file to find."""

    for name in [name for name in os.environ if name.startswith("SIDEKICK_")]:
        monkeypatch.delenv(name)
    monkeypatch.chdir(tmp_path)


def settings(**fields: Any) -> Settings:
    return Settings(_env_file=None, **fields)


def neutral_settings(**fields: Any) -> Settings:
    return settings(neutral_copy=True, **{**ALL_ON, **fields})


# --- the settings layer -------------------------------------------------------------------


def test_without_the_flag_every_function_keeps_its_own_setting() -> None:
    live = settings(**ALL_ON)

    assert live.neutral_copy is False
    assert (
        live.push_enabled and live.webhooks_enabled and live.ai_runner_enabled and live.web_enabled
    )
    assert live.ai_check_provider == "openai_compat"
    assert live.memory_enabled and live.memory_ingest_enabled and live.memory_orphan_sweep_enabled
    assert live.backup_enabled


@pytest.mark.parametrize("name", sorted(NEUTRAL_FORCED_VALUES))
def test_the_flag_forces_each_function_off_though_its_own_setting_is_on(name: str) -> None:
    neutral = neutral_settings()

    assert getattr(neutral, name) == NEUTRAL_FORCED_VALUES[name]


def test_every_forced_name_is_a_setting_that_is_on_for_a_live_instance() -> None:
    live = settings(**ALL_ON)

    for name, forced in NEUTRAL_FORCED_VALUES.items():
        assert name in Settings.model_fields, name
        assert getattr(live, name) != forced, name


def test_the_flag_read_from_the_environment_beats_each_variable_that_turns_a_function_on(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("SIDEKICK_NEUTRAL_COPY", "true")
    for name in ("PUSH_ENABLED", "WEBHOOKS_ENABLED", "AI_RUNNER_ENABLED", "MEMORY_ENABLED"):
        monkeypatch.setenv(f"SIDEKICK_{name}", "true")
    monkeypatch.setenv("SIDEKICK_MEMORY_PROVIDER", "fake")
    monkeypatch.setenv("SIDEKICK_BACKUP_ENABLED", "true")

    neutral = settings()

    assert neutral.neutral_copy is True
    assert not (neutral.push_enabled or neutral.webhooks_enabled or neutral.ai_runner_enabled)
    assert not (neutral.memory_enabled or neutral.backup_enabled)


def test_a_variable_set_after_the_flag_cannot_turn_a_function_back_on() -> None:
    neutral = settings(neutral_copy=True, **ALL_ON)

    assert neutral.push_enabled is False and neutral.backup_enabled is False


def test_a_function_set_up_incompletely_does_not_stop_a_neutral_copy_from_starting() -> None:
    # A live instance refuses a backup without a key; the copy has the backup off and starts.
    with pytest.raises(ValidationError):
        settings(backup_enabled=True, backup_directory=Path("/var/lib/sidekick/backups"))

    neutral = settings(
        neutral_copy=True,
        backup_enabled=True,
        backup_directory=Path("/var/lib/sidekick/backups"),
        ai_check_provider="anthropic",
    )

    assert neutral.backup_enabled is False and neutral.ai_check_provider == "off"


def test_what_the_copy_is_for_stays_on() -> None:
    neutral = neutral_settings(companion_enabled=True)

    assert neutral.companion_enabled is True
    assert neutral.mcp_auth_mode == settings().mcp_auth_mode


@pytest.mark.parametrize("value", ["maybe", "2", "nope"])
def test_a_flag_that_cannot_be_read_stops_startup_instead_of_leaving_the_functions_on(
    monkeypatch: pytest.MonkeyPatch, value: str
) -> None:
    monkeypatch.setenv("SIDEKICK_NEUTRAL_COPY", value)
    monkeypatch.setenv("SIDEKICK_PUSH_ENABLED", "true")

    with pytest.raises(ValidationError):
        settings()


@pytest.fixture(name="fresh_cache")
def _fresh_cache() -> Iterator[None]:
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


def test_a_neutral_process_says_so_at_start(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture, fresh_cache: None
) -> None:
    monkeypatch.setenv("SIDEKICK_NEUTRAL_COPY", "true")
    caplog.set_level(logging.WARNING)
    logger = logging.getLogger("sidekick.shared.config")
    previous, logger.propagate = logger.propagate, True
    try:
        get_settings()
        get_settings()  # cached: the line is not repeated
    finally:
        logger.propagate = previous

    lines = [record.getMessage() for record in caplog.records if "NEUTRAL COPY" in record.message]
    assert len(lines) == 1


def test_a_live_process_logs_no_neutral_line(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level(logging.WARNING)

    log_neutral_copy(False)

    assert not caplog.records


# --- the entry points that act on a switch ------------------------------------------------


class _NoStore:
    """A store that fails on any use: a refused wipe must not touch the database either."""

    def __getattr__(self, name: str) -> Any:
        raise AssertionError(f"a refused wipe used the store ({name})")


def _never_built(*_args: object, **_kwargs: object) -> Any:
    raise AssertionError("a neutral copy built something that reaches outside")


def test_the_push_worker_builds_no_sender_and_returns() -> None:
    push_worker.run_worker(neutral_settings(), once=True, build=_never_built)


def test_the_ai_worker_builds_neither_runner_nor_check(monkeypatch: pytest.MonkeyPatch) -> None:
    class Beats:
        def __init__(self, _name: str) -> None:
            self.successes = 0

        def beat(self, _seconds: int) -> None: ...

        def succeeded(self) -> None:
            self.successes += 1

    class NothingToRelease:
        def run_next(self, *_args: object, **_kwargs: object) -> bool:
            return False

    monkeypatch.setattr(ai_worker, "WorkerHeartbeat", Beats)

    run_ai_worker(
        neutral_settings(),
        once=True,
        build=_never_built,
        build_check=_never_built,
        build_release=lambda _settings: NothingToRelease(),  # type: ignore[arg-type,return-value]
    )


def test_the_backup_worker_writes_no_backup(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    resolved = neutral_settings(backup_directory=tmp_path / "backups")
    monkeypatch.setattr(backup_worker, "get_settings", lambda: resolved)
    monkeypatch.setattr(backup_worker, "OwnerBackupService", _never_built)
    monkeypatch.setattr(backup_worker, "create_session_factory", lambda *_a, **_kw: object())
    monkeypatch.setattr(backup_worker, "StoreBase", lambda _factory: object())

    assert asyncio.run(backup_worker.run_worker(once=True)) is True
    assert not (tmp_path / "backups").exists()


def test_the_memory_worker_builds_no_provider_and_sends_nothing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class Beats:
        def __init__(self, _name: str) -> None: ...

        def beat(self, _seconds: float) -> None: ...

        def succeeded(self) -> None: ...

    resolved = neutral_settings(memory_provider="fake")
    monkeypatch.setattr(memory_worker, "get_settings", lambda: resolved)
    monkeypatch.setattr(memory_worker, "create_session_factory", lambda *_a, **_kw: object())
    monkeypatch.setattr(memory_worker, "SqlAlchemyMemoryStore", lambda _factory: object())
    monkeypatch.setattr(memory_worker, "WorkerHeartbeat", Beats)
    monkeypatch.setattr(memory_worker, "build_provider", _never_built)

    assert asyncio.run(memory_worker.run_worker(once=True)) == 0


@pytest.mark.parametrize("owner_id", [None, UUID(int=1)], ids=["wipe", "forget-owner"])
def test_a_neutral_copy_refuses_to_wipe_or_forget_from_the_shared_memory_bank(
    owner_id: UUID | None, caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.ERROR):
        code = memory_worker.run_wipe(
            settings=neutral_settings(memory_provider="fake"),
            store=_NoStore(),  # type: ignore[arg-type]
            owner_id=owner_id,
            and_pause=True,
        )

    assert code == 1
    assert "neutral copy" in caplog.text


def test_the_worker_entry_refuses_a_wipe_on_a_neutral_copy(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    resolved = neutral_settings(memory_provider="fake")
    monkeypatch.setattr(memory_worker, "get_settings", lambda: resolved)
    monkeypatch.setattr(memory_worker, "create_session_factory", lambda *_a, **_kw: object())
    monkeypatch.setattr(memory_worker, "SqlAlchemyMemoryStore", lambda _factory: _NoStore())
    monkeypatch.setattr(memory_worker, "build_provider", _never_built)

    assert asyncio.run(memory_worker.run_worker(wipe=True, and_pause=True)) == 1
    assert asyncio.run(memory_worker.run_worker(forget_owner=UUID(int=1))) == 1


def test_the_api_answers_no_webhook_call() -> None:
    def status(**fields: Any) -> int:
        app = create_app(
            Settings(
                _env_file=None,
                environment="test",
                database_url="postgresql+psycopg://unused:unused@localhost:1/unused",
                cursor_signing_secret="session-secret-for-tests-only-123456",
                token_pepper="token-pepper-for-tests-only-12345678",
                media_directory=MEDIA_DIRECTORY,
                webhooks_enabled=True,
                **fields,
            )
        )
        return TestClient(app).post("/webhooks/v1/tasks", json={}).status_code

    assert status() == 401  # the entrance exists and wants a token
    assert status(neutral_copy=True) == 404  # no such route
