#!/usr/bin/env bash
# Boots the shared computer's desktop, then runs the control server in the foreground.
# Safe to call many times: only one copy runs. The lock (fd 9) is held only by the
# control server, so background apps are started with 9>&-.
# Session setup mirrors vercel-labs/screen-relay (private runtime dir, own D-Bus, Xvfb -noreset).
# Sandbox commands start with extra Linux capabilities; GTK's image loaders (bwrap)
# refuse to run with them, which crashes the panel. Drop them (sudo still works).
if [ -z "${EC_CLEARED:-}" ]; then export EC_CLEARED=1; exec setpriv --inh-caps=-all --ambient-caps=-all bash "$0" "$@"; fi
exec 9>/tmp/ec-desktop.lock
flock -n 9 || exit 0
export -n CONTROL_TOKEN # keep it out of the GUI and browser environments
export DISPLAY=:99 SCREEN_W=1440 SCREEN_H=900 CONTROL_PORT=7070
pkill -f /vercel/sandbox/ec/control.py 2>/dev/null; pkill -f /opt/google/chrome 2>/dev/null
pkill -f "xfce4-session|xfwm4|xfce4-panel|xfdesktop|xfsettingsd|wrapper-2.0" 2>/dev/null
pkill Xvfb 2>/dev/null; pkill -u "$(id -u)" dbus-daemon 2>/dev/null
sleep 1; rm -f /tmp/.X99-lock /tmp/.X11-unix/X99

export XDG_RUNTIME_DIR=/tmp/ec-runtime XDG_CONFIG_HOME="$HOME/.config" XDG_CACHE_HOME="$HOME/.cache"
mkdir -p "$XDG_RUNTIME_DIR" && chmod 700 "$XDG_RUNTIME_DIR"

# Theme, fonts, wallpaper (compositor off: smoother on a CPU-only VM)
bash /vercel/sandbox/ec/desktop-look.sh /vercel/sandbox/ec

Xvfb :99 -screen 0 ${SCREEN_W}x${SCREEN_H}x24 -dpi 96 -nolisten tcp -noreset >/tmp/xvfb.log 2>&1 9>&- &
for _ in $(seq 1 50); do xdpyinfo -display :99 >/dev/null 2>&1 && break; sleep 0.2; done

DBUS_SESSION_BUS_ADDRESS="$(dbus-daemon --session --fork --print-address=1 9>&-)"
export DBUS_SESSION_BUS_ADDRESS
xfce4-session >/tmp/xfce.log 2>&1 9>&- &
timeout 25 xdotool search --sync --onlyvisible --class xfce4-panel >/dev/null 2>&1 || true
xset s off s noblank 2>/dev/null || true

# A resumed sandbox has a new hostname, so Chrome thinks its profile is locked by another computer
rm -f "$HOME"/.config/google-chrome/Singleton{Lock,Socket,Cookie}
google-chrome --no-first-run --no-default-browser-check --password-store=basic --start-maximized \
  --force-device-scale-factor=1 --hide-crash-restore-bubble --disable-features=Translate about:blank >/tmp/chrome.log 2>&1 9>&- &
# Wait for the tab title, not an early Chrome helper window. Chrome can still
# raise its main window as the profile loads. Only ever minimize the empty tab.
blank=$(timeout 12 xdotool search --sync --onlyvisible --name '^about:blank' | head -n 1)
if [ -n "$blank" ]; then
  sleep 0.5
  timeout 2 xdotool windowminimize --sync "$blank" || true
fi

# Best effort: new outbound TCP only on web ports. (Vercel already blocks mail; sudo can undo this.)
sudo iptables -C OUTPUT -p tcp -m conntrack --ctstate NEW -m multiport ! --dports 80,443 ! -d 127.0.0.0/8 -j REJECT 2>/dev/null \
  || sudo iptables -A OUTPUT -p tcp -m conntrack --ctstate NEW -m multiport ! --dports 80,443 ! -d 127.0.0.0/8 -j REJECT 2>/dev/null || true

export CONTROL_TOKEN
exec python3 /vercel/sandbox/ec/control.py >>/tmp/control.log 2>&1
