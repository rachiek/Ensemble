#!/usr/bin/env bash
# Back Ensemble up to git.
#
# Runs on a schedule (dev/install-backup.sh) and by hand:
#
#   dev/backup.sh
#
# It does two things:
#   1. Snapshots state to backups/, with every API key, token and webhook
#      secret replaced by "<redacted>":
#        - backups/local-state.json  from data/*.json on this machine
#        - backups/live-state.json   from the deployed Worker's /api/state
#      Each snapshot is only rewritten (and committed) when it changed.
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
  # A killed run (server timeout) can leave the lock behind. Anything older
  # than ten minutes is stale; normal runs finish in under two.
  if [ -n "$(find "$LOCK" -maxdepth 0 -mmin +10 2>/dev/null)" ]; then
    rmdir "$LOCK" 2>/dev/null
    mkdir "$LOCK" 2>/dev/null || { say "another backup is already running — skipping"; exit 0; }
  else
    say "another backup is already running — skipping"
    exit 0
  fi
fi
trap 'rmdir "$LOCK" 2>/dev/null' EXIT

# 1. Secret-free snapshots of local state and the live deployed state.
mkdir -p backups
if python3 - "$ROOT" <<'PY'
import json, os, sys, time, urllib.request

root = sys.argv[1]
data_dir = os.path.join(root, "data")
out_path = os.path.join(root, "backups", "local-state.json")
live_path = os.path.join(root, "backups", "live-state.json")
LIVE_URL = os.environ.get(
    "ENSEMBLE_LIVE_STATE", "https://ensemble.rachiek.workers.dev/api/state"
)

SECRET_HINTS = ("secret", "token", "api_key", "apikey", "password", "passwd")
SKIP_KEYS = {"public_id"}  # long-lived prompt2bot identifier

def scrub(value, key=""):
    lowered = key.lower()
    sensitive = any(hint in lowered for hint in SECRET_HINTS) or lowered in SKIP_KEYS
    if sensitive and not isinstance(value, (dict, list, bool)):
        # Keep empty strings and flags like has_token as they are; only real
        # credentials are replaced.
        if isinstance(value, str) and not value.strip():
            return ""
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

def write_if_changed(path, body):
    try:
        with open(path, "r", encoding="utf-8") as fh:
            if fh.read() == body:
                return False
    except FileNotFoundError:
        pass
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(body)
    return True

payload = json.dumps(snapshot, indent=2, sort_keys=True, ensure_ascii=False) + "\n"
print("local state snapshot", "updated" if write_if_changed(out_path, payload) else "unchanged")

# The deployed Worker keeps its own copy of the profile, board, saved and
# wardrobe in D1. Back that up too so live changes made from any device are
# in git. /api/state never returns secrets; scrub anyway for safety.
try:
    # The Worker rejects the default Python-urllib user agent with a 403.
    req = urllib.request.Request(
        LIVE_URL,
        headers={"Accept": "application/json", "User-Agent": "EnsembleBackup/1.0"},
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        live = scrub(json.loads(resp.read().decode("utf-8")))
    live_body = json.dumps(live, indent=2, sort_keys=True, ensure_ascii=False) + "\n"
    changed = write_if_changed(live_path, live_body)
    print("live state snapshot", "updated" if changed else "unchanged")
except Exception as exc:  # offline is normal; keep the previous snapshot
    print(f"live state snapshot skipped ({type(exc).__name__}: {exc})")
PY
  then
    :
  else
    say "could not snapshot state — continuing with code backup"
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

# Cap the push so a stalled network call cannot hang the server backup loop
# (which would leave the lock behind when its timeout kills this script).
# macOS has no coreutils `timeout`, so enforce the cap with Python.
if python3 -c 'import subprocess, sys; sys.exit(subprocess.call(["git", "push", "origin", "HEAD"], timeout=int(sys.argv[1])))' 90 >/dev/null 2>&1; then
  say "pushed $ahead commit(s) to origin"
else
  # Offline is normal (laptop asleep, no wifi). The next run retries.
  say "push failed (offline?) — will retry next run"
fi
