"""The restart steps of the self-hosted scenario: does the stack come back by itself, and does the watchdog see it
go and return (issue #69).

``restart-recovery`` (always) touches the drill's own project only. It checks that every long-running container
carries a restart policy, which is what Docker reads after a reboot, kills the whole project at once and starts the
containers again the way the daemon does: without Compose's ``depends_on`` order and without the migrator, here
with the database last. It does not show that Docker itself restarts them.

``restart-daemon`` (``--restart-daemon``) shows that: it restarts the Docker daemon and starts nothing. Every other
container on the machine is restarted by it too, so it is refused outside a GitHub-hosted runner, and it stops when
anything runs that is not part of this drill. Neither step reboots the machine.
"""

from __future__ import annotations

from collections.abc import Collection, Mapping

from . import containers
from .drillpolicy import Refused
from .drillsteps import Step, StepFailed

EXPECTED = ("postgres", "api", "automation-worker", "memory-worker", "hindsight")
ONE_SHOT = ("migrate",)
START_LAST = ("api", "hindsight", "postgres")
DAEMON_RESTART = ("sudo", "-n", "systemctl", "restart", "docker")
RECOVERY_SECONDS = 420
DAEMON_SECONDS = 120


def require_disposable_runner(environ: Mapping[str, str]) -> None:
    """``--restart-daemon`` restarts every container of the machine: only a runner that is thrown away may do it."""
    if environ.get("GITHUB_ACTIONS") != "true" or environ.get("RUNNER_ENVIRONMENT") != "github-hosted":
        raise Refused(
            "drill: --restart-daemon restarts the Docker daemon and every container on the machine; it only runs on a "
            "GitHub-hosted runner (GITHUB_ACTIONS=true, RUNNER_ENVIRONMENT=github-hosted)"
        )


def project_containers(step: Step, project: str) -> list[containers.Container]:
    cids = step.read(containers.list_argv(project)).split()
    if not cids:
        raise StepFailed("the project has no containers")
    try:
        return containers.parse(cids, step.read(containers.inspect_argv(cids)))
    except ValueError as error:
        raise StepFailed(str(error)) from error


def long_running(step: Step, project: str) -> list[containers.Container]:
    """The containers that have to come back: all but the one-shot migrator, each with a restart policy."""
    found = [item for item in project_containers(step, project) if item.service not in ONE_SHOT]
    missing = sorted(set(EXPECTED) - {item.service for item in found})
    if missing:
        raise StepFailed(f"no container for: {', '.join(missing)}")
    bare = sorted(item.service for item in found if item.restart not in containers.LONG_RUNNING_POLICIES)
    if bare:
        raise StepFailed(f"no restart policy, so these stay down after a restart: {', '.join(bare)}")
    return found


def wait_recovered(step: Step, project: str) -> list[containers.Container]:
    """Wait until every long-running container runs and passes its healthcheck again."""
    shared = step.shared
    limit = int(shared.env.get("DRILL_RECOVERY_SECONDS") or RECOVERY_SECONDS)
    started = shared.host.clock()
    while True:
        found = long_running(step, project)
        waiting = sorted(f"{item.service}={item.state()}" for item in found if item.state() != containers.OK)
        took = shared.host.clock() - started
        if not waiting:
            step.note(f"every service is healthy again after {int(took)}s")
            return found
        if took >= limit:
            raise StepFailed(f"not recovered after {limit}s: {', '.join(waiting)}")
        shared.host.sleep(float(shared.env.get("DRILL_POLL_SECONDS") or 5))


def kill_project(step: Step, project: str, compose_kill: list[str]) -> None:
    """Kill the whole project (no clean shutdown, as at a power cut) and check that nothing of it runs."""
    step.sh(compose_kill)
    running = sorted(item.service for item in long_running(step, project) if item.status == "running")
    if running:
        raise StepFailed(f"still running after the kill: {', '.join(running)}")


def start_cold(step: Step, found: list[containers.Container]) -> None:
    """Start the containers one by one without Compose, the database last: no service may depend on the order."""
    order = sorted(found, key=lambda item: START_LAST.index(item.service) + 1 if item.service in START_LAST else 0)
    for item in order:
        step.sh(["docker", "start", item.cid])


def restart_daemon(step: Step, project: str, own_projects: Collection[str]) -> None:
    """Restart the daemon and wait for it; nothing is started by hand afterwards."""
    before = {item.service: item.started_at for item in long_running(step, project)}
    listed = step.read(["docker", "ps", "--format", '{{.ID}} {{.Label "com.docker.compose.project"}}'])
    foreign = [line for line in listed.splitlines() if line.partition(" ")[2] not in own_projects]
    if foreign:
        raise StepFailed(f"{len(foreign)} running container(s) do not belong to this drill; the daemon is left alone")
    step.sh(list(step.shared.daemon_restart))
    deadline = step.shared.host.clock() + DAEMON_SECONDS
    while not step.succeeds(["docker", "info"]):
        if step.shared.host.clock() >= deadline:
            raise StepFailed(f"the daemon did not answer within {DAEMON_SECONDS}s")
        step.shared.host.sleep(1)
    after = {item.service: item.started_at for item in wait_recovered(step, project)}
    same = sorted(name for name, started_at in before.items() if after.get(name) == started_at)
    if same:
        raise StepFailed(f"not restarted by the daemon restart: {', '.join(same)}")
