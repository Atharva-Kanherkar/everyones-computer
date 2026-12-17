#!/usr/bin/env bash
# Boots the virtual display and desktop. Streaming to LiveKit is started by the
# streamer sidecar (see infra/docker-compose.yml), which reads display :99.
set -euo pipefail

Xvfb "$DISPLAY" -screen 0 "$SCREEN" -nolisten tcp &
sleep 1
dbus-launch startxfce4 &

# The agent drives the desktop through this tiny control surface:
#   screenshot -> /tmp/screen.png      (scrot)
#   actions    -> xdotool commands     (sent by services/agent)
wait
