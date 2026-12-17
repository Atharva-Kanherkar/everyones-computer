#!/usr/bin/env bash
# Desktop look for the stream: Greybird theme, Papirus icons, Inter, crisp grayscale font
# smoothing (compresses well on video), and a branded wallpaper. Run before xfce4-session.
#   desktop-look.sh <dir for the wallpaper>
set -u
DIR="${1:-/tmp}"
W="${SCREEN_W:-1440}" H="${SCREEN_H:-900}"
CONF="${XDG_CONFIG_HOME:-$HOME/.config}/xfce4/xfconf/xfce-perchannel-xml"
WALL="$DIR/wallpaper-${W}x${H}.png"
mkdir -p "$CONF"

if [ ! -s "$WALL" ]; then
  IM=$(command -v magick || command -v convert)
  BOLD=$(fc-match -f '%{file}' 'Inter:bold' 2>/dev/null) REG=$(fc-match -f '%{file}' 'Inter' 2>/dev/null)
  "$IM" -size "${W}x${H}" radial-gradient:'#2b2257'-'#0a0a12' \
    -gravity center \
    -font "$BOLD" -pointsize $((W / 22)) -fill '#c6ff3d' -annotate +0-30 "EVERYONE'S COMPUTER" \
    -font "$REG" -pointsize $((W / 64)) -fill '#ffffffb0' -annotate +0+$((H / 22)) "one computer  ·  run by an AI  ·  controlled by everyone" \
    "$WALL" 2>/dev/null || true
fi

cat > "$CONF/xsettings.xml" <<XML
<?xml version="1.0" encoding="UTF-8"?>
<channel name="xsettings" version="1.0">
  <property name="Net" type="empty">
    <property name="ThemeName" type="string" value="Greybird"/>
    <property name="IconThemeName" type="string" value="Papirus"/>
  </property>
  <property name="Xft" type="empty">
    <property name="DPI" type="int" value="96"/>
    <property name="Antialias" type="int" value="1"/>
    <property name="Hinting" type="int" value="1"/>
    <property name="HintStyle" type="string" value="hintslight"/>
    <property name="RGBA" type="string" value="none"/>
  </property>
  <property name="Gtk" type="empty">
    <property name="FontName" type="string" value="Inter 10"/>
    <property name="MonospaceFontName" type="string" value="Noto Sans Mono 10"/>
    <property name="CursorThemeSize" type="int" value="24"/>
  </property>
</channel>
XML

cat > "$CONF/xfwm4.xml" <<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<channel name="xfwm4" version="1.0">
  <property name="general" type="empty">
    <property name="use_compositing" type="bool" value="false"/>
    <property name="theme" type="string" value="Greybird"/>
    <property name="title_font" type="string" value="Inter Bold 10"/>
    <property name="box_move" type="bool" value="false"/>
  </property>
</channel>
XML

# Boot clean: no restoring the last session's windows (it reopened duplicate apps and dialogs)
rm -rf "${XDG_CACHE_HOME:-$HOME/.cache}/sessions"
cat > "$CONF/xfce4-session.xml" <<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<channel name="xfce4-session" version="1.0">
  <property name="general" type="empty">
    <property name="SaveOnExit" type="bool" value="false"/>
    <property name="AutoSave" type="bool" value="false"/>
  </property>
</channel>
XML

cat > "$CONF/xfce4-desktop.xml" <<XML
<?xml version="1.0" encoding="UTF-8"?>
<channel name="xfce4-desktop" version="1.0">
  <property name="backdrop" type="empty">
    <property name="screen0" type="empty">
      <property name="monitorscreen" type="empty">
        <property name="workspace0" type="empty">
          <property name="last-image" type="string" value="$WALL"/>
          <property name="image-style" type="int" value="5"/>
        </property>
      </property>
      <property name="monitorVNC-0" type="empty">
        <property name="workspace0" type="empty">
          <property name="last-image" type="string" value="$WALL"/>
          <property name="image-style" type="int" value="5"/>
        </property>
      </property>
    </property>
  </property>
</channel>
XML
