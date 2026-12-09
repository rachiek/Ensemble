#!/usr/bin/env bash
# Start a public tunnel to Ensemble and republish the prompt2bot tools against it.
#
# Cloudflare quick tunnels are disposable: when one dies the hostname changes, and
# the bot keeps calling the old URLs. This script restarts the tunnel, reads the
# new hostname, then asks Ensemble to re-bake the tool URLs and rotate the secret.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${PORT:-4175}"
LOG="${TUNNEL_LOG:-/tmp/ensemble-tunnel.log}"
BIN="$ROOT/dev/bin/cloudflared"

# Only one tunnel restart at a time: start.sh and the watchdog can collide.
# If another run is already working, wait for it and reuse its result.
TUNNEL_LOCK="/tmp/ensemble-tunnel.lock"
if ! mkdir "$TUNNEL_LOCK" 2>/dev/null; then
  other="$(cat "$TUNNEL_LOCK/pid" 2>/dev/null || true)"
  if [ -n "$other" ] && kill -0 "$other" 2>/dev/null; then
    echo "Another tunnel restart is already running (pid $other); waiting…" >&2
    for _ in $(seq 1 90); do
      kill -0 "$other" 2>/dev/null || break
      sleep 1
    done
    echo "That restart finished; leaving its tunnel in place." >&2
    exit 0
  fi
  rm -rf "$TUNNEL_LOCK"
  mkdir "$TUNNEL_LOCK" 2>/dev/null || { echo "Could not take the tunnel lock." >&2; exit 1; }
fi
printf '%s\n' "$$" > "$TUNNEL_LOCK/pid"
trap 'rm -rf "$TUNNEL_LOCK"' EXIT
trap 'exit 1' INT TERM

if [ ! -x "$BIN" ]; then
  echo "cloudflared is missing at $BIN" >&2
  echo "Download it: curl -fsSL https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-arm64.tgz | tar xz -C \"$ROOT/dev/bin\"" >&2
  exit 1
fi

if ! curl -fsS -m 3 "http://127.0.0.1:$PORT/api/health" > /dev/null; then
  echo "Ensemble is not answering on 127.0.0.1:$PORT — start the server first." >&2
  exit 1
fi

pkill -f "cloudflared tunnel --url http://127.0.0.1:$PORT" 2>/dev/null || true
sleep 1
: > "$LOG"
nohup "$BIN" tunnel --url "http://127.0.0.1:$PORT" --no-autoupdate > "$LOG" 2>&1 &

# cloudflared can emit NUL/control bytes, which makes plain grep report
# "Binary file ... matches" instead of the URL. Strip them and force text mode.
url_from_log() {
  tr -d '\000' < "$LOG" 2>/dev/null \
    | grep -aoE 'https://[a-z0-9-]+\.trycloudflare\.com' \
    | grep -av '://api\.' \
    | head -1 || true
}

URL=""
for _ in $(seq 1 45); do
  URL="$(url_from_log)"
  [ -n "$URL" ] && break
  sleep 1
done

if [ -z "$URL" ]; then
  echo "The tunnel did not come up. Last lines of $LOG:" >&2
  tail -20 "$LOG" >&2
  exit 1
fi

echo "Tunnel: $URL"

# The deployed Worker is the stable prompt2bot base. Republishing to a quick
# tunnel would point the bot at a disposable hostname and break the app when it
# expires, so only do it when a developer explicitly opts in.
if [ "${ENSEMBLE_PUBLISH_TUNNEL:-0}" != "1" ]; then
  echo "Not republishing tools: the deployed Worker is the prompt2bot base."
  echo "Set ENSEMBLE_PUBLISH_TUNNEL=1 to point the bot at this tunnel instead."
  exit 0
fi

BODY="$(printf '{"base_url":"%s"}' "$URL")"
RESPONSE="$(curl -fsS -X POST "http://127.0.0.1:$PORT/api/p2b/provision" \
  -H 'Content-Type: application/json' -d "$BODY")" || {
    echo "Tunnel is up, but publishing failed:" >&2
    echo "$RESPONSE" >&2
    exit 1
  }

printf '%s' "$RESPONSE" | python3 -c '
import json, sys
d = json.load(sys.stdin)
bot = d["prompt2bot"]["bot"]
p = d["settings"]["prompt2bot"]
count = len(d["prompt2bot"]["tools"])
name = bot["name"]
print("Republished %d tools to %s." % (count, name))
print("secret rotated:", d["prompt2bot"]["secret_rotated"])
print("tools ready:", p["tools_ready"], "| chat ready:", p["chat_ready"])
'
