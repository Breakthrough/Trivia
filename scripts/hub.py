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
from collections import deque
from contextlib import contextmanager
from urllib.parse import parse_qs, urlsplit

GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
MAX_MESSAGE = 16000
NAME_LENGTH = 20
MAX_FRAME = MAX_MESSAGE + NAME_LENGTH + 1
# At most about 2 MiB of queued payload per connection, even for full-size views.
MAX_PENDING = 128
DRAIN_SECONDS = 1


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
    """One request thread reads, and one writer drains this connection in order."""

    def __init__(self, handler, room, role, identity):
        self.handler = handler
        self.room = room
        self.host = role == "host"
        self.identity = identity
        self.output = threading.Condition()
        self.pending = deque()
        self.closed = False
        self.aborted = False
        self.writer = threading.Thread(target=self._write, daemon=True)
        self.writer.start()

    def stop(self):
        """Interrupt a failed, stalled or replaced connection, including a blocked write."""
        with self.output:
            if self.aborted:
                return
            self.aborted = self.closed = True
            self.pending.clear()
            self.output.notify()
        try:
            self.handler.connection.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass

    def finish(self):
        """Let a close reply or refusal go out before the request handler exits."""
        with self.output:
            self.closed = True
            self.output.notify()
        self.writer.join(DRAIN_SECONDS)
        if self.writer.is_alive():
            self.stop()
            self.writer.join(DRAIN_SECONDS)

    def _write(self):
        while True:
            with self.output:
                self.output.wait_for(lambda: self.closed or self.pending)
                if not self.pending:
                    return
                frame = self.pending.popleft()
            try:
                self.handler.wfile.write(frame)
            except OSError:
                self.stop()
                return

    def send(self, message, opcode=1):
        data = message.encode("utf-8") if isinstance(message, str) else message
        length = len(data)
        header = bytes([128 | opcode, min(length, 126)])
        if length >= 126:
            header += struct.pack("!H", length)
        with self.output:
            if self.closed:
                return
            if len(self.pending) < MAX_PENDING:
                self.pending.append(header + data)
                if opcode == 8:
                    self.closed = True  # No more writes after the close reply.
                self.output.notify()
                return
        # Never drop a frame and leave the page believing it is up to date.
        # A stalled page must reconnect and receive a fresh game view.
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


class _Room:
    """Serialize membership changes and their messages within a single room."""

    def __init__(self):
        self.host = None
        self.phones = {}
        self.lock = threading.Lock()
        self.users = 0


class Hub:
    """A room has one host and a set of named phone pages. Each host can see only its room."""

    def __init__(self):
        self.rooms = {}
        self.lock = threading.Lock()

    @contextmanager
    def _room(self, code):
        # Pin the room before waiting for it. A concurrent last disconnect must
        # not retire a room that a new connection is about to join.
        with self.lock:
            room = self.rooms.get(code)
            if room is None:
                room = self.rooms[code] = _Room()
            room.users += 1
        try:
            # Never hold the registry lock while waiting or writing to sockets.
            with room.lock:
                yield room
        finally:
            with self.lock:
                room.users -= 1
                if not room.users and room.host is None and not room.phones:
                    del self.rooms[code]

    def connect(self, channel):
        with self._room(channel.room) as room:
            name = channel.identity
            host, phones = room.host, room.phones
            if channel.host:
                if host and host.identity != name:
                    channel.send("t")
                    return False
                if host:
                    host.stop()
                room.host = channel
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
        with self._room(channel.room) as room:
            name = channel.identity
            host, phones = room.host, room.phones
            if channel is host:
                room.host = None
                for phone in phones.values():
                    phone.send("d")
            elif not channel.host and phones.get(name) is channel:
                del phones[name]
                if host:
                    host.send("-" + name)
        # Waiting for the writer must never hold up other members of the room.
        channel.finish()

    def forward(self, channel, message):
        with self._room(channel.room) as room:
            host, phones = room.host, room.phones
            # A failed or replaced connection can still have buffered input.
            if channel.closed or (channel is not host and phones.get(channel.identity) is not channel):
                return
            if message == "?":
                channel.send("!")
            elif channel is host:
                name, space, payload = message.partition(" ")
                if space and name in phones and len(payload.encode("utf-8")) <= MAX_MESSAGE:
                    phones[name].send("m" + payload)
            elif host and len(message.encode("utf-8")) <= MAX_MESSAGE:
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
