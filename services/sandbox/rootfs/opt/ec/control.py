#!/usr/bin/env python3
"""Control server for the shared computer.

GET  /health              -> "ok"
GET  /screenshot          -> PNG, full resolution (what the model sees)
GET  /frame?w=960&q=60    -> JPEG, scaled (what viewers see)
POST /action              -> run one computer action (OpenAI computer tool shape)

Stdlib only. Runs as the desktop user on DISPLAY :99.
"""
import json
import os
import subprocess
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

PORT = int(os.environ.get("CONTROL_PORT", "7070"))
TOKEN = os.environ.get("CONTROL_TOKEN", "")  # required when the port is public
W = int(os.environ.get("SCREEN_W", "1280"))
H = int(os.environ.get("SCREEN_H", "800"))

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


def clamp(x, y):
    return max(0, min(W - 1, int(x))), max(0, min(H - 1, int(y)))


def key_name(k):
    k = str(k)
    mapped = KEYS.get(k.upper())
    if mapped:
        return mapped
    return k.lower() if len(k) == 1 else k


def do_action(a):
    t = a.get("type")
    if t == "screenshot":
        return
    if t == "move":
        x, y = clamp(a["x"], a["y"])
        xdo("mousemove", x, y)
    elif t == "click":
        x, y = clamp(a["x"], a["y"])
        xdo("mousemove", x, y, "click", BUTTONS.get(a.get("button", "left"), 1))
    elif t == "double_click":
        x, y = clamp(a["x"], a["y"])
        xdo("mousemove", x, y, "click", "--repeat", 2, "--delay", 80, 1)
    elif t == "drag":
        pts = [p if isinstance(p, list) else [p["x"], p["y"]] for p in a.get("path", [])]
        if len(pts) < 2:
            raise ValueError("drag needs at least 2 points")
        x, y = clamp(*pts[0])
        xdo("mousemove", x, y, "mousedown", 1)
        for p in pts[1:]:
            x, y = clamp(*p)
            xdo("mousemove", x, y)
            time.sleep(0.02)
        xdo("mouseup", 1)
    elif t == "scroll":
        x, y = clamp(a.get("x", W // 2), a.get("y", H // 2))
        xdo("mousemove", x, y)
        for delta, neg, pos in ((a.get("scroll_y", 0), 4, 5), (a.get("scroll_x", 0), 6, 7)):
            if delta:
                clicks = max(1, min(30, abs(round(delta / 100))))
                xdo("click", "--repeat", clicks, "--delay", 30, neg if delta < 0 else pos)
    elif t == "keypress":
        combo = "+".join(key_name(k) for k in a.get("keys", []))
        if combo:
            xdo("key", "--clearmodifiers", combo)
    elif t == "type":
        text = str(a.get("text", ""))[:2000]
        if text:
            run("xdotool", "type", "--delay", "8", "--", text, timeout=60)
    elif t == "wait":
        time.sleep(min(5.0, max(0.0, a.get("ms", 1000) / 1000)))
    else:
        raise ValueError(f"unsupported action: {t}")


class Handler(BaseHTTPRequestHandler):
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
            if u.path == "/screenshot":
                return self.send(200, run("import", "-silent", "-window", "root", "png:-"), "image/png")
            if u.path == "/frame":
                q = parse_qs(u.query)
                w = max(320, min(W, int(q.get("w", ["960"])[0])))
                quality = max(20, min(95, int(q.get("q", ["60"])[0])))
                img = run("import", "-silent", "-window", "root", "-resize", f"{w}x",
                          "-quality", str(quality), "jpg:-")
                return self.send(200, img, "image/jpeg")
            self.send(404, b"not found", "text/plain")
        except Exception as e:  # noqa: BLE001
            self.send(500, str(e).encode(), "text/plain")

    def do_POST(self):
        if urlparse(self.path).path != "/action":
            return self.send(404, b"not found", "text/plain")
        if not self.authorized():
            return self.send(401, b"unauthorized", "text/plain")
        try:
            n = int(self.headers.get("Content-Length", "0"))
            do_action(json.loads(self.rfile.read(n) or b"{}"))
            self.send(200, b'{"ok":true}', "application/json")
        except Exception as e:  # noqa: BLE001
            self.send(400, json.dumps({"ok": False, "error": str(e)}).encode(), "application/json")


if __name__ == "__main__":
    print(f"control server on :{PORT} ({W}x{H})", flush=True)
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
