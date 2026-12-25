"""Small local WebSocket relay for scripts/serve.py --hub.

Use it only on a trusted local network. It does not store the game, open an external
connection or forward messages between phones. The host keeps the rules and the state.
"""

import base64
import hashlib
import re
import socket
import struct
import threading
from urllib.parse import parse_qs, urlsplit

GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
MAX_MESSAGE = 16000
NAME_LENGTH = 20
MAX_FRAME = MAX_MESSAGE + NAME_LENGTH + 1


def read_bytes(stream, size):
    data = stream.read(size)
    if len(data) != size:
        raise EOFError
    return data


def read_frame(stream):
    """Read one masked browser frame, with a limit before reading the data."""
    first, second = read_bytes(stream, 2)
    opcode = first & 15
    if first & 0x70 or not second & 0x80 or opcode not in (0, 1, 8, 9, 10):
        raise ValueError
    end = bool(first & 0x80)
    length = second & 127
    if length == 126:
        length = struct.unpack("!H", read_bytes(stream, 2))[0]
    if length > MAX_FRAME or second & 127 == 127 or (opcode >= 8 and (not end or length > 125)):
        raise ValueError
    mask = read_bytes(stream, 4)
    data = read_bytes(stream, length)
    return opcode, end, bytes(byte ^ mask[index % 4] for index, byte in enumerate(data))


class Channel:
    """One connection. Only its request thread reads it. Other threads can send to it."""

    def __init__(self, handler, room, role, identity):
        self.handler = handler
        self.room = room
        self.host = role == "host"
        self.identity = identity
        self.output = threading.Lock()

    def stop(self):
        try:
            self.handler.connection.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass

    def send(self, message, opcode=1):
        data = message.encode("utf-8") if isinstance(message, str) else message
        length = len(data)
        header = bytes([128 | opcode, min(length, 126)])
        if length >= 126:
            header += struct.pack("!H", length)
        with self.output:
            try:
                self.handler.wfile.write(header + data)
            except OSError:
                self.stop()

    def messages(self):
        fragment = None
        while True:
            opcode, end, data = read_frame(self.handler.rfile)
            if opcode == 8:
                self.send(b"", 8)
                return
            if opcode == 9:
                self.send(data, 10)
                continue
            if opcode == 10:
                continue
            if opcode != (1 if fragment is None else 0):
                raise ValueError
            fragment = (fragment or b"") + data
            if len(fragment) > MAX_FRAME:
                raise ValueError
            if end:
                yield fragment.decode("utf-8")
                fragment = None


class Hub:
    """A room has one host and a set of named phone pages. Each host can see only its room."""

    def __init__(self):
        self.hosts = {}
        self.phones = {}
        self.lock = threading.Lock()

    def connect(self, channel):
        with self.lock:
            code, name = channel.room, channel.identity
            host = self.hosts.get(code)
            phones = self.phones.setdefault(code, {})
            if channel.host:
                if host and host.identity != name:
                    channel.send("t")
                    return False
                if host:
                    host.stop()
                self.hosts[code] = channel
                channel.send("u")
                for peer, phone in phones.items():
                    channel.send("+" + peer)
                    if host:
                        phone.send("d")
                    phone.send("u")
            else:
                if name in phones:
                    phones[name].stop()
                elif len(phones) >= 64:
                    return False
                phones[name] = channel
                if host:
                    host.send("+" + name)
                    channel.send("u")
            return True

    def disconnect(self, channel):
        with self.lock:
            code, name = channel.room, channel.identity
            host = self.hosts.get(code)
            phones = self.phones.get(code, {})
            if channel is host:
                del self.hosts[code]
                for phone in phones.values():
                    phone.send("d")
            elif not channel.host and phones.get(name) is channel:
                del phones[name]
                if host:
                    host.send("-" + name)
            if not phones and code not in self.hosts:
                self.phones.pop(code, None)

    def forward(self, channel, message):
        if message == "?":
            channel.send("!")
            return
        with self.lock:
            host = self.hosts.get(channel.room)
            phones = self.phones.get(channel.room, {})
            if channel is host:
                name, space, payload = message.partition(" ")
                if space and name in phones and len(payload.encode("utf-8")) <= MAX_MESSAGE:
                    phones[name].send("m" + payload)
            elif host and phones.get(channel.identity) is channel:
                if len(message.encode("utf-8")) <= MAX_MESSAGE:
                    host.send("m" + channel.identity + " " + message)

    def handle(self, handler):
        """Upgrade a same-origin browser request, then route its text messages."""
        headers = handler.headers
        key = headers.get("Sec-WebSocket-Key", "")
        args = parse_qs(urlsplit(handler.path).query)
        room = args.get("room", [""])[0]
        role = args.get("role", [""])[0]
        identity = args.get("token" if role == "host" else "name", [""])[0]
        handler.close_connection = True
        if headers.get("Origin") != "http://" + headers.get("Host", ""):
            handler.send_error(403)
            return
        if (headers.get("Upgrade", "").lower() != "websocket"
                or "upgrade" not in headers.get("Connection", "").lower()
                or headers.get("Sec-WebSocket-Version") != "13"
                or not re.fullmatch(r"[A-Za-z0-9+/]{22}==", key)
                or role not in ("host", "phone")
                or not re.fullmatch("[BCDFGHJKLMNPQRSTVWXZ]{4}", room)
                or not re.fullmatch("[0-9a-f]{20}", identity)):
            handler.send_error(400)
            return
        # The WebSocket handshake uses this digest as specified in RFC 6455 section 4.2.2.
        digest = hashlib.sha1((key + GUID).encode("ascii")).digest()
        handler.protocol_version = "HTTP/1.1"
        handler.send_response_only(101)
        handler.send_header("Upgrade", "websocket")
        handler.send_header("Connection", "Upgrade")
        handler.send_header("Sec-WebSocket-Accept", base64.b64encode(digest).decode("ascii"))
        handler.end_headers()
        handler.connection.settimeout(45)
        channel = Channel(handler, room, role, identity)
        try:
            if self.connect(channel):
                for message in channel.messages():
                    self.forward(channel, message)
        except (EOFError, OSError, ValueError):
            pass
        finally:
            self.disconnect(channel)
