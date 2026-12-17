# services/sandbox

The shared computer: Debian + XFCE on a virtual display (1440x900).

- Chromium (starts minimized over a pixel-art meadow), LibreOffice Writer, GIMP, Mousepad, terminal, git, Python, Node
- Full sudo; it can `apt install` anything (through the proxy)
- Only on the internal network; all traffic leaves through `infra/proxy`
- `rootfs/opt/ec/control.py`: control server on :7070
  - `GET /screenshot` full PNG for the model
  - `GET /frame?w=960&q=60` scaled JPEG for viewers
  - `GET /video` an H.264 stream of the desktop
  - `POST /action` one computer action (click, double_click, drag, move, scroll, keypress, type, wait)
  - `preview_page` is a custom action. It saves a new local HTML file up to 64 KiB in `~/Creations` and opens it in the browser.
- State carries over between rounds. `npm run reset-computer` boots a clean one.
