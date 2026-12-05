#!/usr/bin/env bash
# Bring Ensemble back up in one command: server, public tunnel, published tools.
#
# Use this after a reboot or if the chat stops answering. It is safe to run when
# things are already up; it just replaces the tunnel with a fresh one.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${PORT:-4175}"
PYTHON="$ROOT/../.venv/bin/python"

echo "Ensemble: $ROOT"

if ! curl -fsS -m 3 "http://127.0.0.1:$PORT/api/health" > /dev/null; then
  echo "Starting the server…"
  ( cd "$ROOT" && nohup "$PYTHON" "$ROOT/server.py" </dev/null >> /tmp/ensemble.log 2>&1 & )
  for _ in $(seq 1 10); do
    curl -fsS -m 2 "http://127.0.0.1:$PORT/api/health" > /dev/null && break
    sleep 1
  done
fi

if ! curl -fsS -m 3 "http://127.0.0.1:$PORT/api/health" > /dev/null; then
  echo "The server did not start. Check /tmp/ensemble.log." >&2
  exit 1
fi
echo "Server: http://127.0.0.1:$PORT"

"$ROOT/dev/tunnel.sh" || echo "Tunnel step failed — the watchdog will retry." >&2

if ! pgrep -f "tunnel-watch.sh" > /dev/null; then
  echo "Starting the watchdog…"
  # A plain nohup child still dies when the terminal (or agent session) that
  # spawned it goes away. A detached `screen` session gets its own session id,
  # so the watchdog, server and tunnel survive after this shell exits.
  if command -v screen > /dev/null 2>&1; then
    screen -wipe > /dev/null 2>&1 || true
    screen -dmS ensemble-watch /bin/bash "$ROOT/dev/tunnel-watch.sh"
    sleep 1
  fi
  if ! pgrep -f "tunnel-watch.sh" > /dev/null; then
    nohup "$ROOT/dev/tunnel-watch.sh" </dev/null > /dev/null 2>&1 &
    sleep 1
  fi
fi

curl -fsS -m 5 "http://127.0.0.1:$PORT/api/p2b/status" | python3 -c '
import json, sys
p = json.load(sys.stdin)["prompt2bot"]
print("Bot:", p["bot_name"] or "(none)")
print("Tunnel:", p["base_url"] or "(none)")
print("Tools ready:", p["tools_ready"], "| Chat ready:", p["chat_ready"])
'
