# The shared computer: a throwaway Linux desktop.
# No accounts, no saved passwords, no mail client. Reset from a clean image on demand.
FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    DISPLAY=:99 \
    SCREEN=1280x800x24

RUN apt-get update && apt-get install -y --no-install-recommends \
      xvfb xfce4 xfce4-terminal dbus-x11 \
      firefox-esr libreoffice-writer mousepad gimp \
      xdotool scrot ffmpeg \
      fonts-noto fonts-noto-color-emoji \
    && rm -rf /var/lib/apt/lists/*

# Unprivileged user; home is the only writable place
RUN useradd -m -s /bin/bash everyone
USER everyone
WORKDIR /home/everyone

# All web traffic goes through the egress proxy (infra/proxy)
ENV http_proxy=http://proxy:3128 https_proxy=http://proxy:3128

COPY --chown=everyone entrypoint.sh /entrypoint.sh
ENTRYPOINT ["/bin/bash", "/entrypoint.sh"]
