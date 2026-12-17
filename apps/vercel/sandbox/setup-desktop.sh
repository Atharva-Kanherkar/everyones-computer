#!/usr/bin/env bash
# One-time install for the shared computer (runs as root). Ubuntu, x86_64.
set -euxo pipefail
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q --no-install-recommends \
  xvfb xfce4 xfce4-terminal dbus-x11 x11-utils x11-xserver-utils xdotool imagemagick \
  fonts-noto-core fonts-noto-color-emoji mousepad ristretto thunar \
  libreoffice-writer gimp iptables curl wget git python3-pip ca-certificates \
  ffmpeg python3-pil greybird-gtk-theme papirus-icon-theme fonts-inter
cd /tmp
curl -fsSLo chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb
apt-get install -y -q ./chrome.deb
rm -f chrome.deb
# Make Chrome the default browser for the desktop
update-alternatives --set x-www-browser /usr/bin/google-chrome-stable || true
