#!/usr/bin/env bash
# Back Ensemble up to git.
#
# Runs on a schedule (dev/install-backup.sh) and by hand:
#
#   dev/backup.sh
#
# It does two things:
#   1. Snapshots the local state in data/ to backups/local-state.json with
#      every API key, token and webhook secret replaced by "<redacted>".
#      The snapshot is only committed when it actually changed.
#   2. Commits and pushes any other pending changes (code, docs, styles).
#
# Secrets never reach git: data/settings.json is excluded from version
# control by .gitignore, and the snapshot above is scrubbed before writing.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT" || exit 1

stamp() { date '+%Y-%m-%d %H:%M:%S'; }
say() { echo "[ensemble backup $(stamp)] $*"; }

# A manual run and the scheduled run can overlap; only one may commit.
LOCK="$ROOT/.git/ensemble-backup.lock"
if ! mkdir "$LOCK" 2>/dev/null; then
  say "another backup is already running — skipping"
  exit 0
fi
trap 'rmdir "$LOCK" 2>/dev/null' EXIT

# 1. Secret-free snapshot of local state.
if [ -d data ]; then
  mkdir -p backups
  if python3 - "$ROOT" <<'PY'
import json, os, sys, time

root = sys.argv[1]
data_dir = os.path.join(root, "data")
out_path = os.path.join(root, "backups", "local-state.json")

SECRET_HINTS = ("secret", "token", "api_key", "apikey", "password", "passwd")
SKIP_KEYS = {"public_id"}  # long-lived prompt2bot identifier

def scrub(value, key=""):
    lowered = key.lower()
    if any(hint in lowered for hint in SECRET_HINTS) or lowered in SKIP_KEYS:
        return "<redacted>"
    if isinstance(value, dict):
        return {k: scrub(v, k) for k, v in value.items()}
    if isinstance(value, list):
        return [scrub(v, key) for v in value]
    return value

files = {}
for name in sorted(os.listdir(data_dir)):
    path = os.path.join(data_dir, name)
    if not name.endswith(".json") or not os.path.isfile(path):
        continue
    try:
        with open(path, "r", encoding="utf-8") as fh:
            files[name] = scrub(json.load(fh))
    except Exception as exc:  # a corrupt file must not stop the backup
        files[name] = {"_unreadable": str(exc)}

snapshot = {
    "generated_at": int(time.time()),
    "generated_at_iso": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
    "note": "Local dev state. Keys, tokens and webhook secrets are redacted.",
    "files": files,
}

payload = json.dumps(snapshot, indent=2, sort_keys=True, ensure_ascii=False) + "\n"
try:
    with open(out_path, "r", encoding="utf-8") as fh:
        if fh.read() == payload:
            print("state snapshot unchanged")
            sys.exit(0)
except FileNotFoundError:
    pass

with open(out_path, "w", encoding="utf-8") as fh:
    fh.write(payload)
print("state snapshot updated")
PY
  then
    :
  else
    say "could not snapshot local state — continuing with code backup"
  fi
fi

# 2. Commit and push whatever changed.
git add -A >/dev/null 2>&1
if git diff --cached --quiet; then
  say "no changes to back up"
else
  git commit -m "Auto-backup $(date '+%Y-%m-%d %H:%M')" >/dev/null 2>&1 \
    && say "committed $(git log --oneline -1)" \
    || say "commit failed"
fi

if ! git rev-parse --abbrev-ref --symbolic-full-name '@{u}' >/dev/null 2>&1; then
  say "no upstream branch configured — nothing pushed"
  exit 0
fi

ahead="$(git rev-list --count '@{u}..HEAD' 2>/dev/null || echo 0)"
if [ "${ahead:-0}" -eq 0 ]; then
  say "already up to date with origin"
  exit 0
fi

if git push origin HEAD >/dev/null 2>&1; then
  say "pushed $ahead commit(s) to origin"
else
  # Offline is normal (laptop asleep, no wifi). The next run retries.
  say "push failed (offline?) — will retry next run"
fi
