"""Checks that docker/lightdash_admin.py claims a fresh Lightdash once, against a fake server."""

import json
import os
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent.parent / "docker" / "lightdash_admin.py"
calls, users = [], []


class Lightdash(BaseHTTPRequestHandler):
    def reply(self, results, status=200):
        data = json.dumps({"results": results}).encode()
        self.send_response(status)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def handle_any(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
        calls.append(f"{self.command} {self.path}")
        if self.path == "/api/v1/health":
            self.reply({"requiresOrgRegistration": not users})
        elif self.path == "/api/v1/user":
            users.append(body["email"])
            self.reply({})
        elif self.path == "/api/v1/login":
            self.reply({}, 200 if body["email"] in users else 401)
        elif self.path.endswith("personal-access-tokens"):
            self.reply({"token": "tok", "uuid": "id"})
        else:
            self.reply({})

    do_GET = do_POST = do_PUT = handle_any

    def log_message(self, *args):
        pass


def run(command):
    calls.clear()
    env = {**os.environ, "LIGHTDASH_URL": f"http://127.0.0.1:{server.server_port}", "LIGHTDASH_WAIT_SECONDS": "5",
           "LIGHTDASH_ADMIN_EMAIL": "admin@example.com", "LIGHTDASH_ADMIN_PASSWORD": "dummy-1"}
    r = subprocess.run([sys.executable, str(SCRIPT), command], env=env, capture_output=True, text=True)
    return r.returncode, r.stdout.strip()


server = HTTPServer(("127.0.0.1", 0), Lightdash)
threading.Thread(target=server.serve_forever, daemon=True).start()

assert run("claim") == (0, "") and users == ["admin@example.com"], (calls, users)
assert calls == ["GET /api/v1/health", "POST /api/v1/user", "PUT /api/v1/org"], calls
assert run("claim") == (0, "") and calls == ["GET /api/v1/health"], calls
assert run("token") == (0, "tok id") and "POST /api/v1/login" in calls and len(users) == 1, calls
users.clear()  # token still claims a fresh Lightdash by itself
assert run("token") == (0, "tok id") and users == ["admin@example.com"], calls
print("ok   lightdash_admin.py claims a fresh Lightdash once")
