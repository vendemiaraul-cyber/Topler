#!/bin/sh
# install.sh: sets up Topler's laptop proxy on BSDi / FreeBSD.
# Run as your normal user (asks for the root password once):
#   fetch -o - https://raw.githubusercontent.com/vendemiaraul-cyber/Topler/main/laptop/install.sh | sh
set -u
say()  { printf '==> %s\n' "$*"; }
warn() { printf '!!  %s\n' "$*" >&2; }
[ "$(id -u)" -ne 0 ] || { warn "Run this as your normal user, not root."; exit 1; }

RAW=https://raw.githubusercontent.com/vendemiaraul-cyber/Topler/main/laptop
DIR="${HOME}/topler-laptop"
ENV="${HOME}/.config/topler-remote.env"

if command -v sudo >/dev/null; then ROOT="sudo sh -c"
elif command -v doas >/dev/null; then ROOT="doas sh -c"
else ROOT="su root -c"; fi

# 1. Packages + keep running with the lid closed (root). Skip with TOPLER_SKIP_ROOT=1 if done by hand.
if [ "${TOPLER_SKIP_ROOT:-0}" != "1" ]; then
say "Installing node, cloudflared and curl (asks for the root password)..."
${ROOT} '
  pkg install -y node cloudflared curl >/dev/null && echo "==> Packages installed"
  sysctl hw.acpi.lid_switch_state=NONE >/dev/null 2>&1
  touch /etc/sysctl.conf
  grep -q "^hw.acpi.lid_switch_state=" /etc/sysctl.conf \
    && sed -i "" "s/^hw.acpi.lid_switch_state=.*/hw.acpi.lid_switch_state=NONE/" /etc/sysctl.conf \
    || echo "hw.acpi.lid_switch_state=NONE" >> /etc/sysctl.conf
  echo "==> Closing the lid no longer puts the laptop to sleep"
' || { warn "The root part failed. Do it by hand as root, then rerun with TOPLER_SKIP_ROOT=1 (see laptop/README.md)."; exit 1; }
fi
command -v node >/dev/null && command -v cloudflared >/dev/null || { warn "node or cloudflared is missing."; exit 1; }

# 2. Program files
mkdir -p "${DIR}"
for f in proxy.js start.sh package.json; do
  fetch -q -o "${DIR}/${f}" "${RAW}/${f}" || { warn "Could not download ${f}"; exit 1; }
done
chmod +x "${DIR}/start.sh"
say "Files saved in ${DIR}"

# 3. Secret key and topic (kept if they already exist)
mkdir -p "${HOME}/.config"
if [ ! -f "${ENV}" ]; then
  printf 'TOPLER_KEY=%s\nTOPLER_TOPIC=topler-%s\nPORT=8765\n' "$(openssl rand -hex 16)" "$(openssl rand -hex 8)" > "${ENV}"
  chmod 600 "${ENV}"
  say "Created your secret key"
fi
# shellcheck source=/dev/null
. "${ENV}"

# 4. Start at every boot
( crontab -l 2>/dev/null | grep -v 'topler-laptop/start.sh'
  echo "@reboot sleep 30 && /bin/sh ${DIR}/start.sh >/dev/null 2>&1" ) | crontab -
say "Set to start automatically at boot"

# 5. Start now and wait for the tunnel
pkill -f "${DIR}/start.sh" 2>/dev/null; rm -f "${HOME}/.cache/topler-remote/start.pid" "${HOME}/.cache/topler-remote/url"
nohup /bin/sh "${DIR}/start.sh" >/dev/null 2>&1 &
say "Starting the proxy and the Cloudflare tunnel..."
i=0
while [ $i -lt 90 ] && [ ! -s "${HOME}/.cache/topler-remote/url" ]; do i=$((i + 1)); sleep 1; done
if [ -s "${HOME}/.cache/topler-remote/url" ]; then
  say "Online at $(cat "${HOME}/.cache/topler-remote/url")"
else
  warn "The tunnel didn't come up yet. Log: ${HOME}/.cache/topler-remote/tunnel.log"
fi

echo
echo "================================================================"
echo "  Your Topler pairing code (paste it in Topler > Settings):"
echo
echo "  ${TOPLER_TOPIC}:${TOPLER_KEY}"
echo
echo "  Keep it private: it lets someone browse through your laptop."
echo "================================================================"
