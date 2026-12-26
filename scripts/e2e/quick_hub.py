"""Local Quick Play fixture, launched by quick_play.py --local."""

import functools
import sys
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from serve import Handler, Hub, ROOT


# Keep the production pages and policy unchanged. In the local fixture only,
# the two entry points take a dedicated localhost WebSocket instead of MQTT.
LOCAL_TRANSPORT = """
import { createHubHost, createHubLink } from "./hub-link.js";
export const createRelayLink = ({keys, name}) => createHubLink({code: keys.code, name});
export const createRelayHost = ({keys}) => createHubHost({
  code: keys.code, token: "1234567890abcdef1234", onIdTaken() { throw Error("Room taken"); }
});
"""


class QuickHandler(Handler):
    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/js/net/relay-link.js":
            data, mime = LOCAL_TRANSPORT.encode("ascii"), "text/javascript"
        elif path in ("/quick/", "/quick/host/"):
            # These two test documents can only reach the loopback server.
            html = (ROOT / "_site" / path[1:] / "index.html").read_text(encoding="utf-8")
            start = html.index("connect-src ")
            end = html.index(";", start)
            policy = "connect-src 'self' ws://127.0.0.1:" + str(self.server.server_port)
            data = (html[:start] + policy + html[end:]).encode("utf-8")
            mime = "text/html"
        else:
            return super().do_GET()
        self.send_response(200)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


if __name__ == "__main__":
    handler = functools.partial(QuickHandler, directory=str(ROOT / "_site"))
    with ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), handler) as server:
        server.hub = Hub()
        server.session_test = False
        server.serve_forever()
