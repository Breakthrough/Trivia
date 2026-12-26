"""Serve the site on this computer for development.

Examples:
  python scripts/serve.py                 Serve site/ on http://localhost:8000/
  python scripts/serve.py --built         Serve _site/, the output of scripts/build.py.
  python scripts/serve.py --lan           Let phones on the same network open the site.
  python scripts/serve.py --port 9000     Use a different port.
  python scripts/serve.py --hub           Also serve local rooms at /hub. Use ?hub=1 on each page.

The server tells the browser not to keep files, so each reload shows the current files.
The script needs no packages.
"""

import argparse
import functools
import ipaddress
import socket
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from hub import Hub

ROOT = Path(__file__).resolve().parent.parent

# The types that the system gives for these files are not always correct on Windows.
TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".mp3": "audio/mpeg",
    ".woff2": "font/woff2",
    ".avif": "image/avif",
    ".webp": "image/webp",
}


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, **TYPES}

    def translate_path(self, path):
        if self.server.session_test and urlsplit(path).path == "/test/":
            return str(ROOT / "tests" / "session" / "index.html")
        return super().translate_path(path)

    def do_GET(self):
        if urlsplit(self.path).path == "/hub" and self.server.hub:
            self.server.hub.handle(self)
        else:
            super().do_GET()

    def log_request(self, *args, **kwargs):
        # The hub request carries an id. Keep it out of the access log.
        if not self.path.startswith("/hub?"):
            super().log_request(*args, **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


def phone_urls(port, hub=False):
    """Give the developer usable LAN addresses, if this host advertises any."""
    try:
        addresses = socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)
    except OSError:
        return []
    private = [ipaddress.ip_network(net) for net in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")]
    hosts = {entry[4][0] for entry in addresses}
    suffix = "?hub=1" if hub else ""
    return [f"http://{ip}:{port}/{suffix}" for ip in sorted(hosts)
            if any(ipaddress.ip_address(ip) in net for net in private)]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Serve the site on this computer for development.")
    parser.add_argument("--built", action="store_true", help="serve _site/ and not site/")
    parser.add_argument("--lan", action="store_true", help="accept connections from other devices on the network")
    parser.add_argument("--hub", action="store_true", help="enable the local WebSocket relay for ?hub=1")
    parser.add_argument("--session-test", action="store_true", help="serve the empty session test page at /test/")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()

    folder = ROOT / ("_site" if args.built else "site")
    if not folder.is_dir():
        parser.error(f"{folder} does not exist. Run scripts/build.py first.")
    address = ("0.0.0.0" if args.lan else "127.0.0.1", args.port)
    server = ThreadingHTTPServer(address, functools.partial(Handler, directory=str(folder)))
    server.hub = Hub() if args.hub else None
    server.session_test = args.session_test
    print(f"Serving {folder} on http://localhost:{server.server_port}/ (Ctrl+C stops the server)", flush=True)
    if args.lan:
        urls = phone_urls(server.server_port, args.hub)
        for url in urls:
            print(f"On Wi-Fi, open {url} and choose Host on the big screen.", flush=True)
        if not urls:
            print(f"Use this computer's local network address with port {server.server_port} on other devices.", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("Stopped.")
