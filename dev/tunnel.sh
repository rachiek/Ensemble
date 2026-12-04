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

URL=""
for _ in $(seq 1 30); do
  URL="$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$LOG" | grep -v '://api\.' | head -1 || true)"
  [ -n "$URL" ] && break
  sleep 1
done

if [ -z "$URL" ]; then
  echo "The tunnel did not come up. Last lines of $LOG:" >&2
  tail -20 "$LOG" >&2
  exit 1
fi

echo "Tunnel: $URL"

BODY="$(printf '{"base_url":"%s","rotate_secret":true}' "$URL")"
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
