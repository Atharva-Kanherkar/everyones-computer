# services/sandbox

The shared computer: a full Debian + XFCE desktop on a virtual display.

- Browsers: Chromium, Firefox. Open internet.
- Apps: LibreOffice, GIMP, Inkscape, VLC, terminal, git, Python, Node
- Full sudo inside the machine
- Its own identity: own email and social accounts, created for it (never the operator's)
- No payment cards
- Isolated from the operator's machine and keys; traffic leaves through `infra/proxy`
- State carries over between rounds. Clean image restored on demand, on moderation
  flag, or from the admin kill switch
