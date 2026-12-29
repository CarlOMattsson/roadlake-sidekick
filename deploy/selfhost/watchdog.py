#!/usr/bin/env python3
"""Watch over a self-hosted Sidekick: one pass per run, started by a systemd timer or cron (docs/operate/watchdog.md).

    python3 -I watchdog.py           one pass; prints only what changed
    python3 -I watchdog.py status    what the last pass saw; exit 0 all well, 1 something is down, 3 no recent pass
    python3 -I watchdog.py test      send a test message and a heartbeat ping, to see that the channels work

A pass looks at the public address, at the containers of the Compose project (database, api, workers; their own
healthchecks decide, so a stale local backup shows as the ``backup`` service) and at the freshness of the off-site
copy (``offsite.py status``). It tells you once when a part goes down and once when it is back, through ntfy and/or a
command of your own. It never restarts or changes anything.

A watchdog on the same machine says nothing when the machine is off. ``SIDEKICK_WATCHDOG_HEARTBEAT_URL`` is pinged
after every pass in which nothing is down, so that a service elsewhere can raise the alarm when the pings stop.

Messages and output hold fixed words and service names only: no output of another program, no address, no data.
Settings are ``SIDEKICK_WATCHDOG_*`` in the environment or in ``watchdog.env`` next to this script (see
``watchdog.env.example``). Needs the host's ``python3`` (3.9 or newer) and ``docker``.

Exit status of a pass: 0, 1 when a message could not be delivered, 2 on a bad setting.
"""

from __future__ import annotations

import contextlib
import fcntl
import json
import os
import re
import shlex
import subprocess
import sys
import urllib.error
import urllib.request
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import IO, Any, Mapping, Optional, Sequence

SCRIPT_DIR = Path(__file__).resolve().parent
# Run with `python3 -I`, which leaves both folders off the path.
sys.path[:0] = [str(SCRIPT_DIR), str(SCRIPT_DIR.parent.parent / "tools")]

from offsite import read_env_file  # noqa: E402
from workctl import containers, watchstate  # noqa: E402

PREFIX = "SIDEKICK_WATCHDOG_"
OK, DOWN, OFF = watchstate.OK, watchstate.DOWN, watchstate.OFF
# The services of the base stack: they have to be there. Every other long-running container that exists is
# checked too, and SIDEKICK_WATCHDOG_SERVICES names the profile services that must be there.
BASE_SERVICES = ("postgres", "api", "automation-worker")
SERVICE_NAME = re.compile(r"[a-z0-9][a-z0-9_-]{0,62}")
PUBLIC, DOCKER, OFFSITE, UPDATE = "public", "docker", "offsite-backup", "update"
UPDATE_LIMIT = timedelta(hours=1)
OFFSITE_INTERVAL = timedelta(hours=1)
# The target can be unreachable for a while (no network) without the copies on it being old.
OFFSITE_UNREACHABLE_LIMIT = timedelta(hours=24)
OFFSITE_UNREACHABLE_EXIT = 3  # offsite.py
STALE_PASS = timedelta(minutes=30)
TIMEOUT = 60
HTTP_TIMEOUT = 15
LOOPBACK = ("http://127.0.0.1", "http://localhost", "http://[::1]")


class BadSetting(Exception):
    pass


@dataclass(frozen=True)
class Settings:
    project: str
    url: str
    services: tuple[str, ...]
    ntfy_url: str
    ntfy_token_file: str
    command: tuple[str, ...]
    heartbeat_url: str
    failures: int
    name: str
    state_dir: Path


def _url(values: Mapping[str, str], name: str) -> str:
    url = values.get(PREFIX + name, "").strip()
    if url and not url.startswith(("https://", "http://")):
        raise BadSetting(f"{PREFIX}{name} must start with https:// or http://")
    return url


def load_settings(environ: Mapping[str, str], env_file: Optional[Path] = None) -> Settings:
    """The settings; a non-empty value in the environment wins over the file."""
    values = dict(read_env_file(env_file, PREFIX))
    values.update({key: value for key, value in environ.items() if key.startswith(PREFIX) and value})

    def get(name: str, default: str = "") -> str:
        return values.get(PREFIX + name, "").strip() or default

    extra = tuple(item.strip() for item in get("SERVICES").split(",") if item.strip())
    if not all(SERVICE_NAME.fullmatch(item) for item in extra):
        raise BadSetting(f"{PREFIX}SERVICES must be a comma-separated list of Compose service names")
    failures = get("FAILURES", "2")
    if not failures.isdigit() or not 1 <= int(failures) <= 100:
        raise BadSetting(f"{PREFIX}FAILURES must be a whole number from 1 to 100")
    ntfy_url, token_file = _url(values, "NTFY_URL"), get("NTFY_TOKEN_FILE")
    if token_file and not ntfy_url.startswith(("https://", *LOOPBACK)):
        raise BadSetting(f"{PREFIX}NTFY_URL must be https:// when a token is sent")
    try:
        command = tuple(shlex.split(get("ALERT_COMMAND")))
    except ValueError as error:
        raise BadSetting(f"{PREFIX}ALERT_COMMAND has an unclosed quote") from error
    return Settings(
        project=get("PROJECT", "sidekick"),
        url=_url(values, "URL"),
        services=tuple(dict.fromkeys(BASE_SERVICES + extra)),
        ntfy_url=ntfy_url,
        ntfy_token_file=token_file,
        command=command,
        heartbeat_url=_url(values, "HEARTBEAT_URL"),
        failures=int(failures),
        name=get("NAME", "Sidekick"),
        state_dir=Path(get("STATE_DIR", str(SCRIPT_DIR / "watchdog-state"))),
    )


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """A redirect is not an answer, and following one would carry the token to another host."""

    def redirect_request(self, *args: Any, **kwargs: Any) -> None:
        return None


def http_ok(url: str, data: Optional[bytes] = None, headers: Optional[Mapping[str, str]] = None) -> bool:
    """Whether the address answers 2xx. Never prints or raises: the address may hold a secret."""
    try:
        request = urllib.request.Request(url, data=data, headers=dict(headers or {}))  # noqa: S310 - checked scheme
        with urllib.request.build_opener(_NoRedirect).open(request, timeout=HTTP_TIMEOUT) as answer:
            return 200 <= answer.status < 300
    except Exception:  # an unreachable or failing address is the finding, whatever the reason
        return False


def run(command: Sequence[str], *, stdin: str = "", timeout: int = TIMEOUT) -> Optional[tuple[int, str]]:
    """Exit status and stdout, or None when the program could not be run or did not end in time."""
    try:
        done = subprocess.run(  # noqa: S603 - fixed programs and the operator's own command
            list(command),
            input=stdin,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=timeout,
            text=True,
            errors="replace",
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    return done.returncode, done.stdout


def send(settings: Settings, text: str, *, urgent: bool) -> dict[str, bool]:
    """The message through every configured channel: channel name to whether it took it."""
    sent: dict[str, bool] = {}
    if settings.ntfy_url:
        headers = {"Title": "Sidekick watchdog", "Priority": "high" if urgent else "default"}
        try:
            if settings.ntfy_token_file:
                token = Path(settings.ntfy_token_file).read_text(encoding="utf-8").strip()
                headers["Authorization"] = f"Bearer {token}"
            sent["ntfy"] = http_ok(settings.ntfy_url, text.encode("utf-8"), headers)
        except (OSError, ValueError):
            sent["ntfy"] = False
    if settings.command:
        answer = run(settings.command, stdin=text + "\n")
        sent["command"] = answer is not None and answer[0] == 0
    return sent


def service_states(project: str) -> Optional[dict[str, tuple[str, bool]]]:
    """Service name to (state, long-running) for the project's containers, or None when docker cannot tell."""
    listed = run(containers.list_argv(project))
    if listed is None or listed[0] != 0:
        return None
    cids = listed[1].split()
    if not cids:
        return {}
    inspected = run(containers.inspect_argv(cids))
    if inspected is None or inspected[0] != 0:
        return None
    try:
        found = containers.parse(cids, inspected[1])
    except ValueError:
        return None
    worst = (containers.DOWN, containers.STARTING, containers.OK)
    states: dict[str, tuple[str, bool]] = {}
    for item in found:
        if not SERVICE_NAME.fullmatch(item.service):
            continue
        state, long_running = states.get(item.service, (containers.OK, False))
        states[item.service] = (
            min(state, item.state(), key=worst.index),
            long_running or item.restart in containers.LONG_RUNNING_POLICIES,
        )
    return states


class Watch:
    def __init__(self, settings: Settings, now: datetime) -> None:
        self.settings = settings
        self.now = now
        self.parts: dict[str, dict[str, Any]] = {}
        self.undelivered: dict[str, str] = {}
        self.offsite: dict[str, str] = {}
        self.state_file = settings.state_dir / "state.json"
        try:
            state = json.loads(self.state_file.read_text(encoding="utf-8"))
            self.parts = {
                name: {"status": str(part["status"]), "failures": int(part["failures"])}
                for name, part in state["parts"].items()
            }
            self.undelivered = {name: str(pending) for name, pending in state["undelivered"].items()}
            self.offsite = {key: str(value) for key, value in state["offsite"].items()}
        except FileNotFoundError:
            pass
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            # Losing the state costs at most one repeated notice; a watchdog that stops costs more.
            self.parts, self.undelivered, self.offsite = {}, {}, {}
            self.log("state unreadable, starting over")

    def log(self, text: str) -> None:
        print(f"{self.now.isoformat(timespec='seconds')} {text}", flush=True)

    def save(self) -> None:
        temporary = self.state_file.with_suffix(".partial")
        temporary.write_text(
            json.dumps(
                {
                    "checked": self.now.isoformat(timespec="seconds"),
                    "parts": self.parts,
                    "undelivered": self.undelivered,
                    "offsite": self.offsite,
                }
            ),
            encoding="utf-8",
        )
        os.replace(temporary, self.state_file)

    def observe(self, name: str, result: str) -> None:
        word = watchstate.observe(self.parts, self.undelivered, name, result, self.settings.failures)
        if word:
            self.log(f"{word} {name}")

    # -- the checks ---------------------------------------------------------------------------------------------

    def update_running_for(self) -> Optional[timedelta]:
        """How long update.sh has held its lock, or None when it is not running. The lock is let go at once, so an
        update is never refused because of the watchdog."""
        folder = SCRIPT_DIR / "update-state"
        try:
            with (folder / "update.lock").open("rb") as handle:
                try:
                    fcntl.flock(handle, fcntl.LOCK_SH | fcntl.LOCK_NB)
                except BlockingIOError:
                    started = (folder / "update.lock.pid").stat().st_mtime
                    return timedelta(seconds=max(0.0, self.now.timestamp() - started))
                fcntl.flock(handle, fcntl.LOCK_UN)
        except OSError:
            pass
        return None

    def check_stack(self) -> None:
        if self.settings.url:
            self.observe(PUBLIC, OK if http_ok(self.settings.url) else DOWN)
        else:
            self.observe(PUBLIC, OFF)
        states = service_states(self.settings.project)
        if states is None:
            self.observe(DOCKER, DOWN)  # the services are unknown, not down
            return
        self.observe(DOCKER, OK)
        checked = [name for name, (_, long_running) in sorted(states.items()) if long_running]
        checked = list(dict.fromkeys([*self.settings.services, *checked]))
        for name in checked:
            state = states.get(name, (containers.DOWN, True))[0]
            if state != containers.STARTING:  # no verdict yet; the healthcheck gives one within its start period
                self.observe(name, state)
        # A service that was removed on purpose (and is not required) is forgotten.
        for name in [n for n in self.parts if n not in (PUBLIC, DOCKER, OFFSITE, UPDATE, *checked)]:
            del self.parts[name]
            self.undelivered.pop(name, None)

    def check_offsite(self) -> None:
        asked = self.offsite.get("asked")
        if asked and timedelta() <= self.now - datetime.fromisoformat(asked) < OFFSITE_INTERVAL:
            result = self.offsite.get("result", "")
        else:
            result = self.ask_offsite()
            self.offsite.update(asked=self.now.isoformat(), result=result)
        if result:
            self.observe(OFFSITE, result)

    def ask_offsite(self) -> str:
        """ok, down or off; empty while the target cannot be reached, which says nothing about the copies."""
        answer = run([sys.executable, "-I", str(SCRIPT_DIR / "offsite.py"), "status"], timeout=120)
        if answer is None or answer[0] == OFFSITE_UNREACHABLE_EXIT:
            since = self.offsite.setdefault("unreachable_since", self.now.isoformat())
            late = self.now - datetime.fromisoformat(since) >= OFFSITE_UNREACHABLE_LIMIT
            return DOWN if late else ""
        self.offsite.pop("unreachable_since", None)
        if answer[0] != 0:
            return DOWN
        return OFF if answer[1].startswith("offsite: off") else OK

    # -- the messages -------------------------------------------------------------------------------------------

    def deliver(self) -> bool:
        """Send what has not reached the owner; False when a message is still waiting."""
        delivered = True
        for status, words in ((DOWN, "down"), (OK, "back up")):
            names = sorted(name for name, pending in self.undelivered.items() if pending == status)
            if not names:
                continue
            text = f"{self.settings.name}: {words}: {', '.join(names)}"
            sent = send(self.settings, text, urgent=status == DOWN)
            for channel, took in sent.items():
                if not took:
                    self.log(f"message not delivered through {channel}")
            # Without a channel the printed lines are the message (cron mails them, the journal keeps them).
            if not sent or any(sent.values()):
                for name in names:
                    del self.undelivered[name]
            else:
                delivered = False
        return delivered

    def heartbeat(self) -> None:
        """Ping only when nothing is down, so that the service that waits for it also hears about a failure that
        could not be sent from here."""
        if not self.settings.heartbeat_url or any(part["status"] == DOWN for part in self.parts.values()):
            return
        if not http_ok(self.settings.heartbeat_url):
            self.log("heartbeat not delivered")


def one_pass(settings: Settings, now: datetime) -> int:
    watch = Watch(settings, now)
    updating = watch.update_running_for()
    if updating is None:
        watch.observe(UPDATE, OK)
        watch.check_stack()
    elif updating >= UPDATE_LIMIT:
        watch.observe(UPDATE, DOWN)  # parts are stopped on purpose during an update, but not for this long
    watch.check_offsite()
    watch.save()  # before the messages, so that a crash while sending does not lose the state
    delivered = watch.deliver()
    watch.save()
    watch.heartbeat()
    return 0 if delivered else 1


def print_status(settings: Settings, now: datetime) -> int:
    try:
        state = json.loads((settings.state_dir / "state.json").read_text(encoding="utf-8"))
        parts = {name: str(part["status"]) for name, part in state["parts"].items()}
        checked = datetime.fromisoformat(state["checked"])
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        print("watchdog: no readable pass yet")
        return 3
    listed = " ".join(f"{name}={status}" for name, status in sorted(parts.items()))
    print(f"watchdog: last pass {state['checked']}: {listed}")
    if now - checked > STALE_PASS:
        print("watchdog: the last pass is old; is the timer running?")
        return 3
    return 1 if DOWN in parts.values() else 0


def send_test(settings: Settings) -> int:
    sent = send(settings, f"{settings.name}: test message from the watchdog", urgent=False)
    if settings.heartbeat_url:
        sent["heartbeat"] = http_ok(settings.heartbeat_url)
    if not sent:
        print("watchdog: no channel is set (NTFY_URL, ALERT_COMMAND or HEARTBEAT_URL)")
        return 1
    for channel, took in sent.items():
        print(f"watchdog: {channel}: {'sent' if took else 'FAILED'}")
    return 0 if all(sent.values()) else 1


@contextlib.contextmanager
def only_one_pass(state_dir: Path):
    """True for the pass that holds the lock; False while an earlier one is still running."""
    handle: IO[str]
    with (state_dir / "watchdog.lock").open("a", encoding="utf-8") as handle:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            yield False
            return
        yield True


def main(arguments: Sequence[str], environ: Optional[Mapping[str, str]] = None) -> int:
    action = list(arguments) or ["run"]
    if action not in (["run"], ["status"], ["test"]):
        print("usage: watchdog.py [run|status|test]", file=sys.stderr)
        return 2
    os.umask(0o077)
    try:
        settings = load_settings(os.environ if environ is None else environ, SCRIPT_DIR / "watchdog.env")
    except BadSetting as error:
        print(f"watchdog: {error}", file=sys.stderr)
        return 2
    now = datetime.now(timezone.utc)
    if action == ["status"]:
        return print_status(settings, now)
    if action == ["test"]:
        return send_test(settings)
    settings.state_dir.mkdir(parents=True, exist_ok=True)
    with only_one_pass(settings.state_dir) as alone:
        return one_pass(settings, now) if alone else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
