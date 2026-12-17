# The shared computer: a full Linux desktop with full control inside it.
# It is isolated from the operator's machine and keys, not crippled.
# The crowd can break it; it resets from a clean image.
FROM debian:bookworm

ENV DEBIAN_FRONTEND=noninteractive \
    DISPLAY=:99 \
    SCREEN=1280x800x24

RUN apt-get update && apt-get install -y --no-install-recommends \
      xvfb xfce4 xfce4-terminal dbus-x11 sudo \
      chromium firefox-esr \
      libreoffice gimp inkscape vlc mousepad \
      git curl wget python3 python3-pip nodejs npm build-essential \
      xdotool scrot ffmpeg \
      fonts-noto fonts-noto-color-emoji \
    && rm -rf /var/lib/apt/lists/*

# Full admin inside the machine: it can install anything it wants
RUN useradd -m -s /bin/bash everyone \
    && echo "everyone ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/everyone
USER everyone
WORKDIR /home/everyone

# The computer has its own identity (its own email, its own social accounts).
# Credentials are injected at boot from the operator's secrets, never the operator's own.
# No payment cards, ever.

# All traffic leaves through the egress proxy (infra/proxy)
ENV http_proxy=http://proxy:3128 https_proxy=http://proxy:3128

COPY --chown=everyone entrypoint.sh /entrypoint.sh
ENTRYPOINT ["/bin/bash", "/entrypoint.sh"]
