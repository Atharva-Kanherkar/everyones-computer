#!/usr/bin/env python3
"""Control server for the shared computer.

GET  /health                -> "ok"
GET  /screenshot            -> PNG, full resolution (what the model sees)
GET  /frame?w=960&q=60      -> JPEG, scaled (share images, fallback viewers)
GET  /video?fps=15&crf=20   -> live H.264 stream (Annex B, one access unit per AUD), chunked
POST /action                -> run one computer action (OpenAI computer tool shape)

Uses Pillow and ffmpeg when installed (fast path), ImageMagick otherwise.
Runs as the desktop user on DISPLAY :99.
"""
import io
import json
import math
import os
import shutil
import subprocess
import tempfile
import threading
import time
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

try:
    from PIL import Image, ImageGrab
except ImportError:  # local image without Pillow
    Image = ImageGrab = None

PORT = int(os.environ.get("CONTROL_PORT", "7070"))
TOKEN = os.environ.get("CONTROL_TOKEN", "")  # required when the port is public
W = int(os.environ.get("SCREEN_W", "1280"))
H = int(os.environ.get("SCREEN_H", "800"))
DISPLAY = os.environ.get("DISPLAY", ":99")
GLIDE_MS = int(os.environ.get("GLIDE_MS", "220"))  # visible cursor travel, so viewers can follow

KEYS = {
    "ENTER": "Return", "RETURN": "Return", "ESC": "Escape", "ESCAPE": "Escape",
    "TAB": "Tab", "SPACE": "space", "BACKSPACE": "BackSpace", "DELETE": "Delete",
    "DEL": "Delete", "HOME": "Home", "END": "End", "PAGEUP": "Page_Up",
    "PAGEDOWN": "Page_Down", "UP": "Up", "DOWN": "Down", "LEFT": "Left",
    "RIGHT": "Right", "ARROWUP": "Up", "ARROWDOWN": "Down", "ARROWLEFT": "Left",
    "ARROWRIGHT": "Right", "CTRL": "ctrl", "CONTROL": "ctrl", "SHIFT": "shift",
    "OPTION": "alt", "ALT": "alt", "META": "super", "SUPER": "super",
    "CMD": "super", "COMMAND": "super", "WIN": "super", "INSERT": "Insert",
    "CAPSLOCK": "Caps_Lock", "F1": "F1", "F2": "F2", "F3": "F3", "F4": "F4",
    "F5": "F5", "F6": "F6", "F7": "F7", "F8": "F8", "F9": "F9", "F10": "F10",
    "F11": "F11", "F12": "F12",
}
BUTTONS = {"left": 1, "wheel": 2, "middle": 2, "right": 3, "back": 8, "forward": 9}


def run(*args, timeout=20):
    return subprocess.run(args, capture_output=True, timeout=timeout, check=True).stdout


def xdo(*args):
    run("xdotool", *[str(a) for a in args])


# --- screen ----------------------------------------------------------------

def grab():
    return ImageGrab.grab(xdisplay=DISPLAY).convert("RGB")


def screenshot_png():
    if ImageGrab is None:
        return run("import", "-silent", "-window", "root", "png:-")
    buf = io.BytesIO()
    grab().save(buf, "PNG", compress_level=1)
    return buf.getvalue()


def frame_jpeg(w, quality):
    if ImageGrab is None:
        return run("import", "-silent", "-window", "root", "-resize", f"{w}x", "-quality", str(quality), "jpg:-")
    im = grab()
    if w < im.width:
        im = im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=quality, subsampling=0 if quality >= 85 else 2)
    return buf.getvalue()


# --- video -----------------------------------------------------------------

_video_lock = threading.Lock()
_video_proc = None


def video_cmd(fps, crf):
    gop = fps * 10  # viewers join from the server's cached GOP, so keyframes can be rare
    return [
        "ffmpeg", "-loglevel", "error", "-nostdin",
        "-f", "x11grab", "-draw_mouse", "1", "-framerate", str(fps), "-video_size", f"{W}x{H}", "-i", DISPLAY,
        "-c:v", "libx264", "-preset", "superfast", "-tune", "zerolatency", "-profile:v", "high",
        "-pix_fmt", "yuv420p", "-g", str(gop), "-keyint_min", str(gop), "-sc_threshold", "0",
        "-crf", str(crf), "-maxrate", "6M", "-bufsize", "6M",
        "-x264-params", "repeat-headers=1:aud=1",
        "-f", "h264", "-",
    ]


def start_video(fps, crf):
    """One encoder at a time: a new viewer of /video replaces the old one."""
    global _video_proc
    with _video_lock:
        if _video_proc and _video_proc.poll() is None:
            _video_proc.kill()
        _video_proc = subprocess.Popen(video_cmd(fps, crf), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        return _video_proc


# --- mouse -----------------------------------------------------------------

def mouse_pos():
    out = run("xdotool", "getmouselocation", "--shell").decode()
    d = dict(line.split("=", 1) for line in out.split() if "=" in line)
    return int(d["X"]), int(d["Y"])


def glide(x, y):
    """Move the pointer along an eased path instead of teleporting, so the stream shows where it goes."""
    try:
        x0, y0 = mouse_pos()
    except Exception:  # noqa: BLE001
        x0, y0 = x, y
    dist = math.hypot(x - x0, y - y0)
    if GLIDE_MS <= 0 or dist < 6:
        return xdo("mousemove", x, y)
    n = max(4, min(16, int(dist / 50)))
    pause = min(GLIDE_MS, 90 + dist * 0.2) / 1000 / n
    args = []
    for i in range(1, n + 1):
        e = 1 - (1 - i / n) ** 3
        args += ["mousemove", round(x0 + (x - x0) * e), round(y0 + (y - y0) * e)]
        if i < n:
            args += ["sleep", f"{pause:.3f}"]
    xdo(*args)


def clamp(x, y):
    return max(0, min(W - 1, int(x))), max(0, min(H - 1, int(y)))


def key_name(k):
    k = str(k)
    mapped = KEYS.get(k.upper())
    if mapped:
        return mapped
    return k.lower() if len(k) == 1 else k


def preview_page(html):
    """Create only a new local HTML document. The model supplies no command or path."""
    if not isinstance(html, str) or not html.strip() or len(html.encode("utf-8")) > 65536:
        raise ValueError("expected 1-65536 bytes of HTML")
    root = Path.home() / "Creations"
    root.mkdir(exist_ok=True)
    if root.is_symlink():
        raise ValueError("invalid preview folder")
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=root, prefix="page-", suffix=".html", delete=False) as f:
        f.write(html)
    # Chrome stays open on the first launch. Do not wait for the window to close.
    env = os.environ.copy()
    env.pop("CONTROL_TOKEN", None)
    subprocess.Popen(
        ["/usr/bin/x-www-browser", "--new-window", "--start-maximized", "--no-first-run",
         "--no-default-browser-check", "--hide-crash-restore-bubble", Path(f.name).as_uri()],
        env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True,
    )


def do_action(a):
    t = a.get("type")
    if t == "screenshot":
        return
    if t == "preview_page":
        preview_page(a.get("html"))
    elif t == "move":
        glide(*clamp(a["x"], a["y"]))
    elif t == "click":
        glide(*clamp(a["x"], a["y"]))
        xdo("click", BUTTONS.get(a.get("button", "left"), 1))
    elif t == "double_click":
        glide(*clamp(a["x"], a["y"]))
        xdo("click", "--repeat", 2, "--delay", 80, 1)
    elif t == "drag":
        pts = [p if isinstance(p, list) else [p["x"], p["y"]] for p in a.get("path", [])]
        if len(pts) < 2:
            raise ValueError("drag needs at least 2 points")
        x, y = clamp(*pts[0])
        glide(x, y)
        xdo("mousedown", 1)
        for p in pts[1:]:
            x, y = clamp(*p)
            xdo("mousemove", x, y)
            time.sleep(0.02)
        xdo("mouseup", 1)
    elif t == "scroll":
        glide(*clamp(a.get("x", W // 2), a.get("y", H // 2)))
        for delta, neg, pos in ((a.get("scroll_y", 0), 4, 5), (a.get("scroll_x", 0), 6, 7)):
            if delta:
                clicks = max(1, min(30, abs(round(delta / 100))))
                xdo("click", "--repeat", clicks, "--delay", 30, neg if delta < 0 else pos)
    elif t == "keypress":
        combo = "+".join(key_name(k) for k in a.get("keys", []))
        if combo:
            xdo("key", "--clearmodifiers", combo)
    elif t == "type":
        text = str(a.get("text", ""))
        if len(text) > 2000:
            raise ValueError("type at most 2000 characters per action")
        if text:
            run("xdotool", "type", "--delay", "8", "--", text, timeout=60)
    elif t == "wait":
        time.sleep(min(5.0, max(0.0, a.get("ms", 1000) / 1000)))
    else:
        raise ValueError(f"unsupported action: {t}")


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"  # keep-alive for actions, chunked for /video

    def log_message(self, *args):
        pass

    def send(self, code, body, ctype):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def authorized(self):
        return not TOKEN or self.headers.get("X-Control-Token", "") == TOKEN

    def do_GET(self):
        u = urlparse(self.path)
        try:
            if u.path == "/health":
                return self.send(200, b"ok", "text/plain")
            if not self.authorized():
                return self.send(401, b"unauthorized", "text/plain")
            q = parse_qs(u.query)
            if u.path == "/screenshot":
                return self.send(200, screenshot_png(), "image/png")
            if u.path == "/frame":
                w = max(320, min(W, int(q.get("w", ["960"])[0])))
                quality = max(20, min(95, int(q.get("q", ["60"])[0])))
                return self.send(200, frame_jpeg(w, quality), "image/jpeg")
            if u.path == "/video":
                if not shutil.which("ffmpeg"):
                    return self.send(501, b"ffmpeg is not installed", "text/plain")
                fps = max(2, min(30, int(q.get("fps", ["15"])[0])))
                crf = max(14, min(40, int(q.get("crf", ["22"])[0])))
                return self.stream(start_video(fps, crf))
            self.send(404, b"not found", "text/plain")
        except Exception as e:  # noqa: BLE001
            self.send(500, str(e).encode(), "text/plain")

    def stream(self, proc):
        self.send_response(200)
        self.send_header("Content-Type", "video/h264")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Accel-Buffering", "no")
        self.send_header("Transfer-Encoding", "chunked")
        self.end_headers()
        self.close_connection = True
        try:
            while True:
                chunk = proc.stdout.read1(256 * 1024)
                if not chunk:
                    break
                self.wfile.write(b"%x\r\n%s\r\n" % (len(chunk), chunk))
            self.wfile.write(b"0\r\n\r\n")
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass
        finally:
            proc.kill()

    def do_POST(self):
        if urlparse(self.path).path != "/action":
            return self.send(404, b"not found", "text/plain")
        if not self.authorized():
            return self.send(401, b"unauthorized", "text/plain")
        try:
            n = int(self.headers.get("Content-Length", "0"))
            if not 0 < n <= 512 * 1024:
                self.close_connection = True
                return self.send(413, b"invalid size", "text/plain")
            do_action(json.loads(self.rfile.read(n) or b"{}"))
            self.send(200, b'{"ok":true}', "application/json")
        except Exception as e:  # noqa: BLE001
            self.send(400, json.dumps({"ok": False, "error": str(e)}).encode(), "application/json")


if __name__ == "__main__":
    print(f"control server on :{PORT} ({W}x{H})", flush=True)
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
