"""The watchdog of a self-hosted installation (deploy/selfhost/watchdog.py).

It runs as the timer runs it (``python3 -I``) from a copy of the deploy files, against the drill's
fake docker and a small web server on 127.0.0.1 that stands in for the public address, the ntfy
server and the dead man's switch. No container, no network beyond the loopback, no database.
"""

import fcntl
import json
import os
import shutil
import subprocess
import sys
import threading
from collections.abc import Iterator
from datetime import datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import pytest

REPO_ROOT = Path(__file__).resolve().parents[3]
SELFHOST = REPO_ROOT / "deploy" / "selfhost"
BASE = ("postgres", "api", "automation-worker")
CANARY = "CANARY-7f3a"


class Web(ThreadingHTTPServer):
    """Every request is recorded; a path answers 200 unless ``status`` says otherwise."""

    def __init__(self) -> None:
        self.requests: list[tuple[str, str, str, dict[str, str]]] = []
        self.status: dict[str, int] = {}
        super().__init__(("127.0.0.1", 0), _Handler)

    @property
    def address(self) -> str:
        return f"http://127.0.0.1:{self.server_address[1]}"

    def messages(self) -> list[str]:
        return [body for _, path, body, _ in self.requests if path == f"/{CANARY}-topic"]

    def pings(self) -> int:
        return sum(1 for _, path, _, _ in self.requests if path == f"/{CANARY}-ping")


class _Handler(BaseHTTPRequestHandler):
    server: Web

    def answer(self) -> None:
        body = self.rfile.read(int(self.headers.get("content-length") or 0)).decode()
        self.server.requests.append((self.command, self.path, body, dict(self.headers)))
        status = self.server.status.get(self.path, 200)
        self.send_response(status)
        if status in (301, 302):
            self.send_header("Location", "/elsewhere")
        self.send_header("content-length", "0")
        self.end_headers()

    do_GET = answer
    do_POST = answer

    def log_message(self, format: str, *args: Any) -> None:
        pass


@pytest.fixture(name="web")
def _web() -> Iterator[Web]:
    server = Web()
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield server
    server.shutdown()
    server.server_close()
    thread.join()


class Installation:
    def __init__(self, root: Path, web: Web) -> None:
        self.root = root
        self.web = web
        self.dir = root / "deploy" / "selfhost"
        self.dir.mkdir(parents=True)
        for name in ("watchdog.py", "offsite.py"):
            shutil.copy(SELFHOST / name, self.dir / name)
        shutil.copytree(
            REPO_ROOT / "tools" / "workctl",
            root / "tools" / "workctl",
            ignore=shutil.ignore_patterns("__pycache__"),
        )
        self.state = root / "docker.json"
        (root / "bin").mkdir()
        fake = REPO_ROOT / "tools" / "drill_fake_docker.py"
        shim = [
            "#!/bin/sh",
            f'[ -e "{root}/no-docker" ] && exit 1',
            f'exec "{sys.executable}" -I "{fake}" "$@"',
        ]
        (root / "bin" / "docker").write_text("\n".join(shim) + "\n")
        (root / "bin" / "docker").chmod(0o755)
        self.settings = {
            "PROJECT": "sk-drill-watch",
            "URL": f"{web.address}/public",
            "NTFY_URL": f"{web.address}/{CANARY}-topic",
            "HEARTBEAT_URL": f"{web.address}/{CANARY}-ping",
        }
        self.containers(*BASE)

    def containers(self, *running: str, stopped: tuple[str, ...] = (), **health: str) -> None:
        services = {**dict.fromkeys(running, True), **dict.fromkeys(stopped, False)}
        state = {
            "running": services,
            "health": {name.replace("_", "-"): value for name, value in health.items()},
        }
        self.state.write_text(json.dumps(state))

    def run(self, *args: str) -> subprocess.CompletedProcess[str]:
        env = {
            name: value
            for name, value in os.environ.items()
            if not name.startswith(("SIDEKICK_WATCHDOG_", "SIDEKICK_OFFSITE_"))
        }
        env.update(
            PATH=f"{self.root / 'bin'}{os.pathsep}{env['PATH']}",
            DRILL_FAKE_STATE=str(self.state),
            DRILL_FAKE_LOG=str(self.root / "docker-calls.log"),
            DRILL_FAKE_FROM="from",
            DRILL_FAKE_TO="to",
        )
        env.update({f"SIDEKICK_WATCHDOG_{name}": value for name, value in self.settings.items()})
        # -I ignores PYTHON* variables; -B keeps the copy free of bytecode.
        return subprocess.run(  # noqa: S603 - the interpreter and the copied script
            [sys.executable, "-I", "-B", str(self.dir / "watchdog.py"), *args],
            env=env,
            capture_output=True,
            text=True,
            timeout=120,
            check=False,
        )

    def passes(self, count: int = 1) -> str:
        output = ""
        for _ in range(count):
            result = self.run()
            assert result.returncode == 0, result.stdout + result.stderr
            output += result.stdout
        return output

    def saved(self) -> dict[str, Any]:
        return json.loads((self.dir / "watchdog-state" / "state.json").read_text())

    def ask_offsite_again(self) -> None:
        state = self.saved()
        state["offsite"] = {}
        (self.dir / "watchdog-state" / "state.json").write_text(json.dumps(state))


@pytest.fixture(name="here")
def _here(tmp_path: Path, web: Web) -> Installation:
    return Installation(tmp_path, web)


def test_a_healthy_installation_is_silent_and_pings_the_dead_mans_switch(
    here: Installation,
) -> None:
    assert here.passes(3) == ""
    assert here.web.messages() == []
    assert here.web.pings() == 3


def test_a_part_is_reported_once_when_it_goes_down_and_once_when_it_is_back(
    here: Installation,
) -> None:
    here.passes()
    here.containers("postgres", "automation-worker", stopped=("api",))
    assert here.passes() == ""  # one failed pass is not yet an outage
    assert here.web.messages() == []
    output = here.passes()
    assert "down api" in output
    assert here.web.messages() == ["Sidekick: down: api"]
    pings = here.web.pings()
    assert here.passes(3) == ""
    assert here.web.messages() == ["Sidekick: down: api"]
    assert here.web.pings() == pings  # nothing is pinged while a part is down

    here.containers(*BASE)
    assert "up api" in here.passes()
    here.passes(2)
    assert here.web.messages() == ["Sidekick: down: api", "Sidekick: back up: api"]
    assert here.web.pings() == pings + 3


def test_an_unhealthy_worker_is_down_and_a_starting_one_gets_no_verdict(here: Installation) -> None:
    here.settings["FAILURES"] = "1"
    here.containers(*BASE, automation_worker="starting")
    assert here.passes() == ""
    here.containers(*BASE, automation_worker="unhealthy")
    assert "down automation-worker" in here.passes()
    here.containers(*BASE, automation_worker="starting")
    assert here.passes() == ""  # still down until the healthcheck says otherwise
    assert here.saved()["parts"]["automation-worker"]["status"] == "down"


def test_a_missing_required_service_is_down_and_a_removed_optional_one_is_forgotten(
    here: Installation,
) -> None:
    here.settings.update(FAILURES="1", SERVICES="backup")
    here.containers(*BASE, "push")
    assert "down backup" in here.passes()
    assert "push" in here.saved()["parts"]
    here.containers(*BASE, "backup")
    here.passes()
    assert "push" not in here.saved()["parts"]
    here.containers()  # `docker compose down`: the base services are required, container or not
    here.passes()
    assert here.web.messages()[-1] == "Sidekick: down: api, automation-worker, backup, postgres"


def test_the_public_address_needs_a_200_and_a_redirect_is_not_followed(here: Installation) -> None:
    here.settings["FAILURES"] = "1"
    for status in (502, 302):
        here.web.status["/public"] = status
        here.passes()
        assert here.saved()["parts"]["public"]["status"] == "down", status
    assert here.web.messages() == ["Sidekick: down: public"]
    assert not [path for _, path, _, _ in here.web.requests if path == "/elsewhere"]
    del here.web.status["/public"]
    here.passes()
    assert here.web.messages()[-1] == "Sidekick: back up: public"


def test_without_docker_the_services_are_unknown_not_down(here: Installation) -> None:
    here.settings["FAILURES"] = "1"
    here.passes()
    (here.root / "no-docker").touch()
    here.passes()
    assert here.web.messages() == ["Sidekick: down: docker"]
    assert here.saved()["parts"]["api"]["status"] == "ok"


def test_a_message_that_could_not_be_sent_is_sent_later_and_nothing_is_pinged(
    here: Installation,
) -> None:
    here.settings["FAILURES"] = "1"
    here.web.status[f"/{CANARY}-topic"] = 500
    here.containers("postgres", "api", stopped=("automation-worker",))
    result = here.run()
    assert result.returncode == 1
    assert "message not delivered through ntfy" in result.stdout
    assert here.web.pings() == 0
    del here.web.status[f"/{CANARY}-topic"]
    here.passes()
    assert here.web.messages()[-1] == "Sidekick: down: automation-worker"
    here.passes()
    assert len(here.web.messages()) == 2


def test_an_own_command_gets_the_message_on_standard_input(here: Installation) -> None:
    received = here.root / "received"
    here.settings.update(FAILURES="1", NTFY_URL="", ALERT_COMMAND=f"tee -a {received}")
    here.settings["NAME"] = "Home"
    here.containers("postgres", "automation-worker", stopped=("api",))
    here.passes(2)
    assert received.read_text() == "Home: down: api\n"


def test_no_address_token_or_docker_output_reaches_the_output_or_a_message(
    here: Installation,
) -> None:
    token = here.root / "token"
    token.write_text(f"{CANARY}-token\n")
    here.settings.update(FAILURES="1", NTFY_TOKEN_FILE=str(token))
    here.web.status["/public"] = 500
    here.web.status[f"/{CANARY}-ping"] = 500
    here.containers(*BASE)
    first = here.run()
    here.containers("postgres", stopped=("api", "automation-worker"))
    second = here.run()
    for result in (first, second):
        assert CANARY not in result.stdout + result.stderr
    assert all(CANARY not in message for message in here.web.messages())
    sent = [headers for _, path, _, headers in here.web.requests if path == f"/{CANARY}-topic"]
    assert sent and sent[0]["Authorization"] == f"Bearer {CANARY}-token"
    # Docker is asked for named fields only: a plain inspect would print the containers' secrets.
    calls = [
        json.loads(line)["argv"]
        for line in (here.root / "docker-calls.log").read_text().splitlines()
    ]
    assert all(argv[1] == "-f" for argv in calls if argv[0] == "inspect")


def owner_backup(folder: Path, age: timedelta) -> None:
    made = datetime.now().astimezone() - age
    folder.mkdir(exist_ok=True)
    for old in folder.iterdir():
        old.unlink()
    stamp = (made - (made.utcoffset() or timedelta())).strftime("%Y%m%dT%H%M%SZ")
    (folder / f"sidekick-backup-{stamp}-0123456789ab.skbackup").write_text("encrypted")


def test_a_stale_off_site_copy_is_reported_and_asked_about_once_an_hour(here: Installation) -> None:
    remote = here.root / "remote"
    here.settings["FAILURES"] = "1"
    here.passes()
    assert here.saved()["parts"]["offsite-backup"]["status"] == "off"

    (here.dir / "offsite.env").write_text(f"SIDEKICK_OFFSITE_TARGET=dir:{remote}\n")
    owner_backup(remote, timedelta(days=4))
    here.passes()
    assert here.web.messages() == []  # the answer from less than an hour ago still stands
    here.ask_offsite_again()
    here.passes()
    assert here.web.messages() == ["Sidekick: down: offsite-backup"]

    owner_backup(remote, timedelta(hours=1))
    here.ask_offsite_again()
    here.passes()
    assert here.web.messages()[-1] == "Sidekick: back up: offsite-backup"


def test_an_update_in_progress_is_not_an_outage_until_it_takes_too_long(here: Installation) -> None:
    here.settings["FAILURES"] = "1"
    update = here.dir / "update-state"
    update.mkdir()
    (update / "update.lock").touch()
    (update / "update.lock.pid").write_text("1\n")
    here.containers("postgres", stopped=("api", "automation-worker"))
    with (update / "update.lock").open() as held:
        fcntl.flock(held, fcntl.LOCK_EX)
        here.passes(2)
        assert here.web.messages() == []
        long_ago = datetime.now().timestamp() - 7200
        os.utime(update / "update.lock.pid", (long_ago, long_ago))
        here.passes()
        assert here.web.messages() == ["Sidekick: down: update"]
    here.passes()  # the lock is free again: the stack is checked
    assert "Sidekick: down: api, automation-worker" in here.web.messages()


def test_status_says_what_the_last_pass_saw(here: Installation) -> None:
    assert here.run("status").returncode == 3
    here.passes()
    result = here.run("status")
    assert result.returncode == 0
    assert "api=ok" in result.stdout and "postgres=ok" in result.stdout
    here.settings["FAILURES"] = "1"
    here.containers("postgres", "automation-worker", stopped=("api",))
    here.passes()
    result = here.run("status")
    assert result.returncode == 1
    assert "api=down" in result.stdout

    state = here.saved()
    state["checked"] = "2000-01-01T00:00:00+00:00"
    (here.dir / "watchdog-state" / "state.json").write_text(json.dumps(state))
    assert here.run("status").returncode == 3


def test_the_test_action_tries_every_channel(here: Installation) -> None:
    result = here.run("test")
    assert result.returncode == 0, result.stdout + result.stderr
    assert here.web.messages() == ["Sidekick: test message from the watchdog"]
    assert here.web.pings() == 1
    here.web.status[f"/{CANARY}-ping"] = 404
    result = here.run("test")
    assert result.returncode == 1
    assert "heartbeat: FAILED" in result.stdout
    here.settings.update(NTFY_URL="", HEARTBEAT_URL="")
    assert here.run("test").returncode == 1


def test_the_settings_file_is_read_and_the_environment_wins(here: Installation) -> None:
    (here.dir / "watchdog.env").write_text(
        "SIDEKICK_WATCHDOG_SERVICES=backup\nSIDEKICK_WATCHDOG_FAILURES=1\n"
        "SIDEKICK_WATCHDOG_NAME=From-file\nSIDEKICK_TOKEN_PEPPER=never-read\n"
    )
    here.passes()
    assert here.web.messages() == ["From-file: down: backup"]
    here.settings["NAME"] = "From-environment"
    here.containers("postgres", "automation-worker", "backup", stopped=("api",))
    here.passes()
    assert "From-environment: down: api" in here.web.messages()


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("URL", "file:///etc/passwd"),
        ("HEARTBEAT_URL", "ftp://example.invalid/x"),
        ("SERVICES", "backup; rm -rf /"),
        ("FAILURES", "0"),
        ("ALERT_COMMAND", "mail 'unclosed"),
    ],
)
def test_a_bad_setting_is_refused_before_anything_is_checked(
    here: Installation, name: str, value: str
) -> None:
    here.settings[name] = value
    result = here.run()
    assert result.returncode == 2, result.stdout + result.stderr
    assert f"SIDEKICK_WATCHDOG_{name}" in result.stderr
    assert here.web.requests == []


def test_a_token_is_never_sent_in_clear_to_another_host(here: Installation) -> None:
    here.settings.update(NTFY_URL="http://ntfy.example.invalid/topic", NTFY_TOKEN_FILE="/x")
    result = here.run()
    assert result.returncode == 2
    assert "must be https://" in result.stderr


def test_the_example_files_name_the_script_and_every_setting_it_reads() -> None:
    source = (SELFHOST / "watchdog.py").read_text()
    example = (SELFHOST / "watchdog.env.example").read_text()
    for name in ("URL", "SERVICES", "PROJECT", "NTFY_URL", "NTFY_TOKEN_FILE", "ALERT_COMMAND"):
        assert f"SIDEKICK_WATCHDOG_{name}=" in example
        assert f'"{name}"' in source
    for name in ("HEARTBEAT_URL", "FAILURES", "NAME"):
        assert f"SIDEKICK_WATCHDOG_{name}=" in example
    # Nothing is switched on by copying the file.
    assert all(line.startswith("#") or not line for line in example.splitlines())
    assert "watchdog.py" in (SELFHOST / "sidekick-watchdog.service.example").read_text()
    assert "OnUnitActiveSec=5min" in (SELFHOST / "sidekick-watchdog.timer.example").read_text()
