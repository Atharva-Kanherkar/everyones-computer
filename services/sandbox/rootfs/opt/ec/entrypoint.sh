#!/usr/bin/env bash
# Boot the virtual display, the desktop, a browser, then the control server.
set -euo pipefail

bash /opt/ec/desktop-look.sh /opt/ec
Xvfb "$DISPLAY" -screen 0 "${SCREEN_W}x${SCREEN_H}x24" -dpi 96 -nolisten tcp &
until xdpyinfo -display "$DISPLAY" >/dev/null 2>&1; do sleep 0.2; done

dbus-run-session -- startxfce4 >/tmp/xfce.log 2>&1 &
xdotool search --sync --onlyvisible --class xfce4-panel >/dev/null 2>&1 || true
xset s off -dpms s noblank || true

# Leave a ready browser in the panel, with the desktop visible.
chromium about:blank >/tmp/chromium.log 2>&1 &
timeout 5 xdotool search --sync --onlyvisible --class chromium windowminimize || true

exec python3 /opt/ec/control.py
