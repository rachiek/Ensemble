#!/usr/bin/env bash
# Keep the prompt2bot bridge alive.
#
# Cloudflare quick tunnels are disposable: they expire server-side and the
# hostname changes. When that happens the bot keeps calling dead URLs and its
# replies stop (tool calls fail), even though the app and the chat are fine.
#
# This watchdog checks the tunnel every minute and, when it is gone, starts a
# new one and republishes the tools. It also repairs drift where the running
# tunnel and the saved base URL disagree.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${PORT:-4175}"
LOG="${TUNNEL_LOG:-/tmp/ensemble-tunnel.log}"
WATCH_LOG="${WATCH_LOG:-/tmp/ensemble-watch.log}"
# A Cloudflare edge that answers for trycloudflare hostnames. Using --resolve
# skips local DNS and IPv6, which can be unreliable on some networks.
PROBE_IP="${PROBE_IP:-104.16.230.132}"
INTERVAL="${INTERVAL:-60}"

log() { printf '%s %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" >> "$WATCH_LOG"; }

# Only one watchdog at a time: launchd, start.sh and a manual run can all try.
# macOS has no flock(1), so use an atomic mkdir lock. A new process must not
# remove the lock while its owner is between mkdir and writing the pid file.
LOCK_DIR="/tmp/ensemble-watch.lock"
if ! mkdir "$LOCK_DIR" 2>/dev/null; then
  # Give the owner a moment to publish its pid before deciding it is stale.
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    [ -s "$LOCK_DIR/pid" ] && break
    sleep 0.2
  done
  other="$(cat "$LOCK_DIR/pid" 2>/dev/null || true)"
  if [ -z "$other" ]; then
    age=$(( $(date +%s) - $(stat -f %m "$LOCK_DIR" 2>/dev/null || echo 0) ))
    if [ "$age" -lt 10 ]; then
      echo "watchdog is already starting (lock held); exiting" >&2
      exit 0
    fi
  elif kill -0 "$other" 2>/dev/null; then
    echo "watchdog already running (pid $other)" >&2
    exit 0
  fi
  # Owner is gone (or never wrote a pid): take over the stale lock.
  rm -rf "$LOCK_DIR"
  mkdir "$LOCK_DIR" 2>/dev/null || { echo "could not take watchdog lock" >&2; exit 1; }
fi
printf '%s\n' "$$" > "$LOCK_DIR/pid"
trap 'rm -rf "$LOCK_DIR"' EXIT
trap 'exit 0' INT TERM

server_up() { curl -fsS -m 3 "http://127.0.0.1:$PORT/api/health" > /dev/null 2>&1; }

saved_url() {
  curl -fsS -m 5 "http://127.0.0.1:$PORT/api/p2b/status" 2>/dev/null \
    | python3 -c 'import json,sys; print(json.load(sys.stdin)["prompt2bot"]["base_url"])' 2>/dev/null
}

live_url() {
  # Skip the API host: an error line can contain https://api.trycloudflare.com
  # before the real tunnel URL, which would otherwise be republished as the base.
  # Strip NUL/control bytes first: plain grep then says "Binary file ... matches".
  tr -d '\000' < "$LOG" 2>/dev/null \
    | grep -aoE 'https://[a-z0-9-]+\.trycloudflare\.com' \
    | grep -av '://api\.' \
    | head -1 || true
}

tunnel_answers() {
  local url="$1" host code
  [ -n "$url" ] || return 1
  host="${url#https://}"
  code="$(curl -s -m 8 -o /dev/null -w '%{http_code}' \
    --resolve "$host:443:$PROBE_IP" \
    -X POST "https://$host/api/p2b/tools/__watchdog" \
    -H 'Content-Type: application/json' -d '{}')"
  # 401 = signed-tool endpoint reached (guard + HMAC are working).
  # 404 = reached too. 5xx/000 = tunnel is gone.
  [ "$code" = "401" ] || [ "$code" = "404" ]
}

republish() {
  local url="$1" body
  body="$(printf '{"base_url":"%s"}' "$url")"
  curl -fsS -m 60 -X POST "http://127.0.0.1:$PORT/api/p2b/provision" \
    -H 'Content-Type: application/json' -d "$body" > /dev/null 2>&1
}

log "watchdog started (port $PORT, every ${INTERVAL}s)"
warm_until=0
while true; do
  if ! server_up; then
    log "Ensemble server is not answering — starting it"
    ( cd "$ROOT" && nohup "$ROOT/../.venv/bin/python" "$ROOT/server.py" </dev/null >> /tmp/ensemble.log 2>&1 & )
    sleep 5
    if server_up; then
      log "server started"
    else
      log "server did not start; will retry"
    fi
    sleep "$INTERVAL"
    continue
  fi

  # A fresh quick tunnel takes 30-60s before Cloudflare's edge routes the
  # hostname. Probing during that window would restart it in a loop.
  if [ "$(date +%s)" -lt "$warm_until" ]; then
    sleep "$INTERVAL"
    continue
  fi

  running="$(pgrep -f "cloudflared tunnel --url http://127.0.0.1:$PORT" | head -1)"
  url="$(live_url)"

  if [ -z "$running" ] || ! tunnel_answers "$url"; then
    log "tunnel down (process=${running:-none}, url=${url:-none}) — restarting"
    "$ROOT/dev/tunnel.sh" >> "$WATCH_LOG" 2>&1
    warm_until=$(( $(date +%s) + 150 ))
    log "restart finished: $(live_url)"
  else
    if [ "${ENSEMBLE_PUBLISH_TUNNEL:-0}" = "1" ]; then
      saved="$(saved_url)"
      if [ "$saved" != "$url" ]; then
        log "saved base ($saved) differs from live tunnel ($url) — republishing"
        republish "$url"
      fi
    fi
  fi

  sleep "$INTERVAL"
done
