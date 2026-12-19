#!/usr/bin/env bash
# Install (or reinstall) the scheduled git backup for Ensemble.
#
#   dev/install-backup.sh          # install + start (every 30 minutes)
#   dev/install-backup.sh --remove # stop + uninstall
#
# The agent is a per-user launchd job (com.ensemble.backup). It runs
# dev/backup.sh every 30 minutes and logs to /tmp/ensemble-backup.log.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LABEL="com.ensemble.backup"
TARGET="$HOME/Library/LaunchAgents/$LABEL.plist"
DOMAIN="gui/$(id -u)"

if [ "${1:-}" = "--remove" ]; then
  launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
  rm -f "$TARGET"
  echo "Stopped and removed $LABEL."
  exit 0
fi

mkdir -p "$HOME/Library/LaunchAgents" "$ROOT/backups"
python3 - "$ROOT/dev/com.ensemble.backup.plist" "$TARGET" "$ROOT" <<'PY'
import sys
src, dest, root = sys.argv[1], sys.argv[2], sys.argv[3]
text = open(src, encoding="utf-8").read().replace("__REPO__", root)
open(dest, "w", encoding="utf-8").write(text)
PY

launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
launchctl bootstrap "$DOMAIN" "$TARGET"
launchctl enable "$DOMAIN/$LABEL" 2>/dev/null || true

echo "Installed $LABEL — Ensemble backs up to git every 30 minutes."
echo "Agent:  $TARGET"
echo "Log:    /tmp/ensemble-backup.log"
echo "Run now: $ROOT/dev/backup.sh"
