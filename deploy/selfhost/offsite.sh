#!/usr/bin/env bash
# Optional off-site copy of the encrypted backups of this installation (docs/operate/backup-and-restore.md).
#
#   ./offsite.sh            copy the files of the backup profile out of its volume, then upload what the target lacks,
#                           verify each upload and prune by the retention (run it after the scheduled backup)
#   ./offsite.sh status     exit 0 when the newest copy on the target is fresh, 1 when stale or missing, 3 when the target
#                           cannot be read (for a person, cron or a watchdog)
#   ./offsite.sh list       the backup files on the target
#   ./offsite.sh prune      apply the retention to the target now
#
# Off by default: without SIDEKICK_OFFSITE_TARGET (in the environment or in offsite.env next to this script) every
# command that would send something prints "off" and exits 0. The target is `rclone:<remote>:<folder>` or
# `dir:<absolute path>`; the operator owns the rclone configuration (`rclone config`), and no credential is read, stored
# or printed here. Only the encrypted files leave the host, see offsite.py. Needs `python3` and, for rclone targets, rclone
# on the host. The files are staged in a private folder next to this script (offsite-staging/, mode 700) and removed again.
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
COMPOSE_FILE="$SCRIPT_DIR/compose.yaml"
ENV_FILE="$SCRIPT_DIR/selfhost.env"
OFFSITE_ENV="$SCRIPT_DIR/offsite.env"
STAGING="$SCRIPT_DIR/offsite-staging"

die() {
  echo "offsite.sh: $*" >&2
  exit 1
}

offsite() {
  python3 -I "$SCRIPT_DIR/offsite.py" --env-file "$OFFSITE_ENV" "$@"
}

command="${1:-run}"
case "$command" in
  status | list | prune)
    shift
    exec python3 -I "$SCRIPT_DIR/offsite.py" --env-file "$OFFSITE_ENV" "$command" "$@"
    ;;
  run) ;;
  -h | --help)
    sed -n '2,15p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
    exit 0
    ;;
  *)
    die "unknown command (run, status, list, prune)"
    ;;
esac

# `run`: when it is off there is nothing to stage (the check reads settings only, no network).
rc=0
offsite enabled >/dev/null 2>&1 || rc=$?
if [ "$rc" -eq 1 ]; then
  echo "offsite: off (SIDEKICK_OFFSITE_TARGET is not set)"
  exit 0
fi
[ "$rc" -eq 0 ] || die "the SIDEKICK_OFFSITE_* settings are not valid (run: python3 -I offsite.py list, to see why)"

[ -f "$ENV_FILE" ] || die "selfhost.env not found next to this script"
compose_args=(-f "$COMPOSE_FILE" --env-file "$ENV_FILE" --profile backup)
if [ -f "$SCRIPT_DIR/release.env" ]; then
  compose_args+=(--env-file "$SCRIPT_DIR/release.env")
fi

# A fresh copy of the backup folder each time: the encrypted backups and media/ (photo files, each encrypted on its own).
(umask 077 && mkdir -p "$STAGING")
chmod 700 "$STAGING"
trap 'rm -rf -- "$STAGING/stage"' EXIT
rm -rf -- "$STAGING/stage"
mkdir -p "$STAGING/stage"
docker compose "${compose_args[@]}" cp backup:/var/lib/sidekick/backups/. "$STAGING/stage/" ||
  die "could not copy the backups out of the backup service (is the backup profile created? docker compose --profile backup up -d)"
# The encrypted database snapshots of update.sh sit on the host already (update-state/snapshots/); offsite.py ignores any
# name that is not a finished snapshot name and refuses one that is not encrypted.
if [ -d "$SCRIPT_DIR/update-state/snapshots" ]; then
  for snapshot in "$SCRIPT_DIR"/update-state/snapshots/sidekick-pre-*.dump.enc; do
    if [ -f "$snapshot" ] && [ ! -L "$snapshot" ]; then
      cp -- "$snapshot" "$STAGING/stage/"
    fi
  done
fi
offsite run --source "$STAGING/stage"
