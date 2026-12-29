"""The containers of one Compose project as Docker reports them: service, state, health, restart policy and start
time. Shared by the self-hosted watchdog (``deploy/selfhost/watchdog.py``) and the restart steps of the drill.

Only the named fields are asked for. A plain ``docker inspect`` would also print every environment variable of a
container, secrets included.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import NamedTuple

OK, DOWN, STARTING = "ok", "down", "starting"
# The restart policies under which Docker starts a container again after the daemon or the host restarts.
LONG_RUNNING_POLICIES = ("always", "unless-stopped")
INSPECT_FORMAT = (
    '{{index .Config.Labels "com.docker.compose.service"}}|{{.State.Status}}|'
    "{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}|"
    "{{.HostConfig.RestartPolicy.Name}}|{{.State.StartedAt}}"
)
_FIELDS = 5


class Container(NamedTuple):
    cid: str
    service: str
    status: str  # running, exited, restarting, paused, created, ...
    health: str  # healthy, unhealthy, starting, or none without a healthcheck
    restart: str
    started_at: str

    def state(self) -> str:
        """``ok`` when it runs and its healthcheck (if it has one) passes, ``starting`` while the first check is
        still out, else ``down``."""
        if self.status != "running" or self.health == "unhealthy":
            return DOWN
        return STARTING if self.health == "starting" else OK


def list_argv(project: str) -> list[str]:
    """Every container of the project, stopped ones too; one-off ``compose run`` containers are left out."""
    return [
        "docker",
        "ps",
        "-a",
        "-q",
        "--filter",
        f"label=com.docker.compose.project={project}",
        "--filter",
        "label=com.docker.compose.oneoff=False",
    ]


def inspect_argv(cids: Sequence[str]) -> list[str]:
    return ["docker", "inspect", "-f", INSPECT_FORMAT, *cids]


def parse(cids: Sequence[str], inspected: str) -> list[Container]:
    """The containers of ``inspect_argv(cids)``'s output. ``ValueError`` when it does not answer for every one."""
    lines = inspected.splitlines()
    if len(lines) != len(cids):
        raise ValueError("docker inspect did not answer for every container")
    found: list[Container] = []
    for cid, line in zip(cids, lines):
        fields = line.split("|")
        if len(fields) != _FIELDS:
            raise ValueError("unexpected docker inspect output")
        found.append(Container(cid, *fields))
    return found
