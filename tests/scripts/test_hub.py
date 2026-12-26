"""Exercise the local relay without opening any sockets."""

import sys
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
from hub import Channel, Hub


def channel(role, room="BCDF", identity=None):
    handler = SimpleNamespace(connection=Mock(), wfile=Mock(), rfile=BytesIO())
    return Channel(handler, room, role, identity or ("a" if role == "host" else "b") * 20)


def messages(peer):
    # The test messages all fit in a single short WebSocket text frame.
    return [call.args[0][2:].decode("utf-8") for call in peer.handler.wfile.write.call_args_list]


class TestHub(unittest.TestCase):
    def setUp(self):
        self.hub = Hub()

    def other_room(self):
        host, phone = channel("host", "GHJK"), channel("phone", "GHJK")
        self.assertTrue(self.hub.connect(phone))
        self.assertTrue(self.hub.connect(host))
        self.hub.forward(phone, "question")
        self.hub.forward(host, phone.identity + " reply")
        self.hub.disconnect(phone)
        self.hub.disconnect(host)
        self.assertEqual(messages(phone), ["u", "mreply"])
        self.assertEqual(messages(host), [
            "u", "+" + phone.identity, "m" + phone.identity + " question", "-" + phone.identity,
        ])

    def test_stalled_write_does_not_block_another_room(self):
        for operation in ("connect", "forward", "disconnect"):
            with self.subTest(operation=operation), ThreadPoolExecutor(max_workers=2) as pool:
                host, phone = channel("host"), channel("phone")
                self.hub.connect(host)
                if operation != "connect":
                    self.hub.connect(phone)
                started, release = threading.Event(), threading.Event()

                def stall(frame):
                    started.set()
                    if not release.wait(5):
                        raise AssertionError("stalled write was never released")

                host.handler.wfile.write.side_effect = stall
                if operation == "forward":
                    pending = pool.submit(self.hub.forward, phone, "test")
                else:
                    pending = pool.submit(getattr(self.hub, operation), phone)
                try:
                    self.assertTrue(started.wait(2), "expected the first room to be writing")
                    pool.submit(self.other_room).result(timeout=2)
                    self.assertFalse(pending.done())
                finally:
                    release.set()
                pending.result(timeout=2)
                self.hub.disconnect(host)
                self.hub.disconnect(phone)
                self.assertFalse(self.hub.rooms)

    def test_replacement_order_and_late_packets(self):
        host, phone = channel("host"), channel("phone")
        new_host, new_phone = channel("host"), channel("phone")
        self.hub.connect(host)
        self.hub.connect(phone)
        self.hub.forward(host, phone.identity + " before")
        self.assertTrue(self.hub.connect(new_host))
        host.handler.connection.shutdown.assert_called_once()
        self.hub.forward(host, phone.identity + " stale")
        self.hub.disconnect(host)
        self.hub.forward(new_host, phone.identity + " after")
        self.assertEqual(messages(phone), ["u", "mbefore", "d", "u", "mafter"])

        self.assertTrue(self.hub.connect(new_phone))
        phone.handler.connection.shutdown.assert_called_once()
        self.hub.forward(phone, "stale")
        self.hub.disconnect(phone)
        self.hub.forward(new_phone, "current")
        self.hub.forward(new_host, new_phone.identity + " reply")
        self.assertEqual(messages(new_phone), ["u", "mreply"])
        self.assertEqual(messages(new_host), [
            "u", "+" + phone.identity, "+" + phone.identity, "m" + phone.identity + " current",
        ])
        self.hub.disconnect(new_phone)
        self.hub.disconnect(new_host)
        self.assertFalse(self.hub.rooms)

    def test_refusal_and_room_reuse(self):
        host, phone = channel("host"), channel("phone")
        other = channel("host", identity="c" * 20)
        self.hub.connect(host)
        self.assertFalse(self.hub.connect(other))
        self.assertEqual(messages(other), ["t"])
        self.hub.disconnect(other)
        self.hub.forward(host, "?")
        self.assertEqual(messages(host), ["u", "!"])
        self.hub.disconnect(host)
        self.assertFalse(self.hub.rooms)

        replacement = channel("host", identity=other.identity)
        self.hub.connect(replacement)
        self.hub.connect(phone)
        self.hub.forward(host, phone.identity + " stale")
        self.hub.disconnect(host)
        self.hub.forward(replacement, phone.identity + " current")
        self.assertEqual(messages(phone), ["u", "mcurrent"])

    def test_close_reply_is_the_last_frame(self):
        host, phone = channel("host"), channel("phone")
        self.hub.connect(host)
        self.hub.connect(phone)
        phone.handler.wfile.write.reset_mock()
        phone.handler.rfile = BytesIO(b"\x88\x80\0\0\0\0")
        self.assertEqual(list(phone.messages()), [])
        # The host may send in the gap before the request thread disconnects.
        self.hub.forward(host, phone.identity + " late")
        self.hub.disconnect(phone)
        phone.handler.wfile.write.assert_called_once_with(b"\x88\x00")
        self.assertEqual(messages(host)[-1], "-" + phone.identity)

    def test_failed_write_discards_buffered_input_until_disconnect(self):
        host, phone = channel("host"), channel("phone")
        self.hub.connect(host)
        self.hub.connect(phone)
        phone.handler.wfile.write.side_effect = BrokenPipeError()
        self.hub.forward(host, phone.identity + " failed")
        phone.handler.connection.shutdown.assert_called_once()
        self.hub.forward(phone, "buffered")
        self.hub.disconnect(phone)
        self.assertEqual(messages(host), ["u", "+" + phone.identity, "-" + phone.identity])


if __name__ == "__main__":
    unittest.main()
