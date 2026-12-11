#!/bin/sh
# start.sh: keeps Topler's laptop proxy online.
# Starts the proxy and a Cloudflare quick tunnel, publishes the tunnel's address
# so Topler can find it, and restarts everything if a part stops. Runs at boot (crontab @reboot).
PATH=/usr/local/bin:/usr/bin:/bin:/usr/local/sbin:/usr/sbin:/sbin
DIR=$(cd "$(dirname "$0")" && pwd)
ENV="${HOME}/.config/topler-remote.env"
[ -f "${ENV}" ] || { echo "Missing ${ENV}. Run install.sh first."; exit 1; }
# shellcheck source=/dev/null
. "${ENV}"                      # TOPLER_KEY, TOPLER_TOPIC, PORT
PORT="${PORT:-8765}"
export TOPLER_KEY PORT
LOG="${HOME}/.cache/topler-remote"; mkdir -p "${LOG}"

# Only one copy of this script at a time
LOCK="${LOG}/start.pid"
if [ -f "${LOCK}" ] && kill -0 "$(cat "${LOCK}")" 2>/dev/null; then echo "Already running."; exit 0; fi
echo $$ > "${LOCK}"

stop_all() {
  [ -n "${SRV:-}" ] && kill "${SRV}" 2>/dev/null
  [ -n "${TUN:-}" ] && kill "${TUN}" 2>/dev/null
}
trap 'stop_all; rm -f "${LOCK}"; exit 0' INT TERM

publish() {   # ntfy.sh keeps a message about 12 hours, so this repeats every 30 minutes
  # Signed with the key, so Topler ignores anything someone else posts to the topic
  SIG=$(printf '%s' "$1" | openssl dgst -sha256 -hmac "${TOPLER_KEY}" | awk '{print $NF}')
  curl -s -m 15 -d "$1 ${SIG}" "https://ntfy.sh/${TOPLER_TOPIC}" >/dev/null 2>&1
}

while :; do
  stop_all
  node "${DIR}/proxy.js" >> "${LOG}/server.log" 2>&1 &
  SRV=$!
  sleep 2
  : > "${LOG}/tunnel.log"
  cloudflared tunnel --no-autoupdate --url "http://127.0.0.1:${PORT}" >> "${LOG}/tunnel.log" 2>&1 &
  TUN=$!

  URL=""; i=0
  while [ $i -lt 60 ] && [ -z "${URL}" ]; do
    URL=$(grep -o 'https://[a-z0-9-]*\.trycloudflare\.com' "${LOG}/tunnel.log" | head -1)
    i=$((i + 1)); sleep 1
  done
  if [ -z "${URL}" ]; then echo "$(date) no tunnel address, retrying" >> "${LOG}/start.log"; sleep 30; continue; fi

  echo "${URL}" > "${LOG}/url"
  echo "$(date) online at ${URL}" >> "${LOG}/start.log"
  publish "${URL}"; LAST=$(date +%s)

  # Watch both parts; if one stops, start over (the tunnel gets a new address)
  while kill -0 "${SRV}" 2>/dev/null && kill -0 "${TUN}" 2>/dev/null; do
    sleep 30
    NOW=$(date +%s)
    if [ $((NOW - LAST)) -ge 1800 ]; then publish "${URL}"; LAST=${NOW}; fi
  done
  echo "$(date) a part stopped, restarting" >> "${LOG}/start.log"
  sleep 5
done
