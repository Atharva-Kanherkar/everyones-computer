# The shared computer: a full Linux desktop with full control inside it.
# It is isolated from the operator's machine and keys, not crippled.
# The crowd can break it; recreate the container to get a clean machine.
FROM debian:bookworm

ENV DEBIAN_FRONTEND=noninteractive \
    DISPLAY=:99 \
    SCREEN_W=1440 \
    SCREEN_H=900

# Desktop, input and capture
RUN apt-get update && apt-get install -y --no-install-recommends \
      xvfb xfce4 xfce4-terminal dbus-x11 x11-utils x11-xserver-utils \
      xdotool imagemagick python3 python3-pil ffmpeg sudo ca-certificates \
      fonts-noto-core fonts-noto-color-emoji fonts-inter greybird-gtk-theme papirus-icon-theme \
    && rm -rf /var/lib/apt/lists/*

# Apps the crowd can use (it can apt install more itself)
RUN apt-get update && apt-get install -y --no-install-recommends \
      chromium mousepad ristretto thunar \
      libreoffice-writer gimp \
      git curl wget python3-pip nodejs npm \
    && rm -rf /var/lib/apt/lists/*

# Full admin inside the machine
RUN useradd -m -s /bin/bash everyone \
    && echo "everyone ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/everyone

# Proxy wiring (chromium flags, apt), control server, desktop defaults
COPY rootfs/ /
RUN chmod +x /opt/ec/*.sh /opt/ec/*.py

# All traffic leaves through the egress proxy. The network is internal, so
# unsetting these does not give a way around it.
ENV http_proxy=http://proxy:3128 https_proxy=http://proxy:3128 \
    HTTP_PROXY=http://proxy:3128 HTTPS_PROXY=http://proxy:3128 \
    no_proxy=localhost,127.0.0.1

USER everyone
WORKDIR /home/everyone
EXPOSE 7070
ENTRYPOINT ["/opt/ec/entrypoint.sh"]
