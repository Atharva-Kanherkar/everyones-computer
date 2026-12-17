# services/sandbox

The shared computer: Debian + XFCE on a virtual display (1280x800).

- Chromium (opens on a random Wikipedia page), LibreOffice Writer, GIMP, Mousepad, terminal, git, Python, Node
- Full sudo; it can `apt install` anything (through the proxy)
- Only on the internal network; all traffic leaves through `infra/proxy`
- `rootfs/opt/ec/control.py`: control server on :7070
  - `GET /screenshot` full PNG for the model
  - `GET /frame?w=960&q=60` scaled JPEG for viewers
  - `POST /action` one OpenAI computer-tool action (click, double_click, drag, move, scroll, keypress, type, wait)
- State carries over between rounds. `npm run reset-computer` boots a clean one.
