# Topler laptop proxy

Lets sites that refuse to open inside other pages show up inside Topler on your phone.
Your laptop fetches the page, removes that block, and passes it on through a free
Cloudflare quick tunnel. Your phone's browser draws the page as usual.

## Install (BSDi / FreeBSD, as your normal user)

    fetch -o - https://raw.githubusercontent.com/vendemiaraul-cyber/Topler/main/laptop/install.sh | sh

If the root step fails (for example your user can't use `su`), do it as root:

    pkg install -y node cloudflared curl
    sysctl hw.acpi.lid_switch_state=NONE && echo hw.acpi.lid_switch_state=NONE >> /etc/sysctl.conf

then run the installer as your user with `TOPLER_SKIP_ROOT=1`.

It installs `node`, `cloudflared` and `curl`, keeps the laptop awake with the lid closed,
starts everything at boot, and prints a pairing code. Paste that code in Topler > Settings.

## How Topler finds the laptop

A quick tunnel gets a new address on every start. `start.sh` posts it to ntfy.sh under a
random topic, signed with your secret key (HMAC-SHA256). Topler ignores unsigned addresses.

## Safety

- Only someone with the key (or a 1-hour session made from it) can use the proxy.
- The proxy refuses the laptop itself and home-network addresses.
- Cookies and logins are not passed through. Big app sites (Google, YouTube...) open
  outside Topler instead.

Logs: `~/.cache/topler-remote/`. Stop: `pkill -f topler-laptop/start.sh`.
