#!/usr/bin/env bash
# Boot the virtual display, the desktop, a browser, then the control server.
set -euo pipefail

bash /opt/ec/desktop-look.sh "$HOME"
Xvfb "$DISPLAY" -screen 0 "${SCREEN_W}x${SCREEN_H}x24" -dpi 96 -nolisten tcp &
until xdpyinfo -display "$DISPLAY" >/dev/null 2>&1; do sleep 0.2; done

dbus-run-session -- startxfce4 >/tmp/xfce.log 2>&1 &
xdotool search --sync --onlyvisible --class xfce4-panel >/dev/null 2>&1 || true
xset s off -dpms s noblank || true

# Start with a browser open so round one has something to do
chromium "https://en.wikipedia.org/wiki/Special:Random" >/tmp/chromium.log 2>&1 &

exec python3 /opt/ec/control.py
