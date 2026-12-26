"""Exercise the local relay without opening any sockets."""

import sys
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
from hub import MAX_PENDING, Channel, Hub


def channel(role, room="BCDF", identity=None):
    handler = SimpleNamespace(connection=Mock(), wfile=Mock(), rfile=BytesIO())
    return Channel(handler, room, role, identity or ("a" if role == "host" else "b") * 20)


def messages(peer):
    # The test messages all fit in a single short WebSocket text frame.
    return [call.args[0][2:].decode("utf-8") for call in peer.handler.wfile.write.call_args_list]


def stall_phone(phone):
    """Model a blocked write that resumes on a manual release or socket shutdown."""
    started, release = threading.Event(), threading.Event()

    def stall(frame):
        if frame[2:] == b"mfirst":
            started.set()
            release.wait(5)

    phone.handler.wfile.write.side_effect = stall
    phone.handler.connection.shutdown.side_effect = lambda how: release.set()
    return started, release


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
                    if frame[2] != ord({"connect": "+", "forward": "m", "disconnect": "-"}[operation]):
                        return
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
                    pending.result(timeout=2)
                    pool.submit(self.other_room).result(timeout=2)
                finally:
                    release.set()
                self.hub.disconnect(host)
                self.hub.disconnect(phone)
                self.assertFalse(self.hub.rooms)

    def test_stalled_phone_does_not_delay_either_direction_or_reorder_the_room(self):
        host, slow = channel("host"), channel("phone")
        fast, replacement = channel("phone", identity="f" * 20), channel("host")
        started, release = stall_phone(slow)
        vote, reply = threading.Event(), threading.Event()
        host.handler.wfile.write.side_effect = lambda frame: vote.set() if frame.endswith(b" vote") else None
        fast.handler.wfile.write.side_effect = lambda frame: reply.set() if frame[2:] == b"mreply" else None
        for peer in (host, slow, fast):
            self.hub.connect(peer)
        try:
            # The host has only one reader. It must be free to route the next
            # message to the other phone even while the first write is stuck.
            self.hub.forward(host, slow.identity + " first")
            self.assertTrue(started.wait(2))
            # Fill every available slot, including the host change and final message.
            for i in range(MAX_PENDING - 3):
                self.hub.forward(host, slow.identity + " " + str(i))
            self.hub.forward(host, fast.identity + " reply")
            self.hub.forward(fast, "vote")
            self.assertTrue(reply.wait(2) and vote.wait(2))
            self.hub.connect(replacement)
            self.hub.forward(replacement, slow.identity + " last")
            self.assertFalse(slow.closed)
            self.assertEqual(messages(slow), ["u", "mfirst"])
        finally:
            release.set()
            for peer in (host, slow, fast, replacement):
                self.hub.disconnect(peer)
        updates = ["m" + str(i) for i in range(MAX_PENDING - 3)]
        self.assertEqual(messages(slow), ["u", "mfirst", *updates, "d", "u", "mlast"])
        self.assertEqual(messages(fast), ["u", "mreply", "d", "u"])
        self.assertFalse(self.hub.rooms)

    def test_stalled_phone_is_stopped_on_overflow_or_replacement(self):
        for overflow in (False, True):
            with self.subTest(overflow=overflow):
                host, slow, replacement = channel("host"), channel("phone"), channel("phone")
                started, release = stall_phone(slow)
                self.hub.connect(host)
                self.hub.connect(slow)
                try:
                    self.hub.forward(host, slow.identity + " first")
                    self.assertTrue(started.wait(2))
                    for i in range(MAX_PENDING):
                        self.hub.forward(host, slow.identity + " " + str(i))
                    self.assertFalse(slow.closed)
                    if overflow:
                        self.hub.forward(host, slow.identity + " overflow")
                        self.assertTrue(slow.closed)
                    self.hub.connect(replacement)
                    self.assertTrue(release.is_set())
                    self.hub.forward(slow, "stale")
                    self.hub.forward(host, replacement.identity + " fresh")
                finally:
                    release.set()
                    for peer in (slow, replacement, host):
                        self.hub.disconnect(peer)
                        self.assertFalse(peer.writer.is_alive())
                slow.handler.connection.shutdown.assert_called_once()
                self.assertEqual(messages(slow), ["u", "mfirst"])
                self.assertEqual(messages(replacement), ["u", "mfresh"])
                self.assertEqual(messages(host), ["u", "+" + slow.identity, "+" + slow.identity, "-" + slow.identity])
                self.assertFalse(self.hub.rooms)

    def test_disconnect_interrupts_a_stuck_writer_after_a_short_drain(self):
        host, slow = channel("host"), channel("phone")
        started, release = stall_phone(slow)
        self.hub.connect(host)
        self.hub.connect(slow)
        try:
            self.hub.forward(host, slow.identity + " first")
            self.assertTrue(started.wait(2))
            with patch("hub.DRAIN_SECONDS", 0.1):
                self.hub.disconnect(slow)
            self.assertTrue(release.is_set())
            self.assertFalse(slow.writer.is_alive())
            slow.handler.connection.shutdown.assert_called_once()
        finally:
            release.set()
            self.hub.disconnect(host)
        self.assertEqual(messages(host), ["u", "+" + slow.identity, "-" + slow.identity])
        self.assertFalse(self.hub.rooms)

    def test_replacement_order_and_late_packets(self):
        host, phone = channel("host"), channel("phone")
        new_host, new_phone = channel("host"), channel("phone")
        delivered = threading.Event()
        phone.handler.wfile.write.side_effect = lambda frame: delivered.set() if frame[2:] == b"mafter" else None
        self.hub.connect(host)
        self.hub.connect(phone)
        self.hub.forward(host, phone.identity + " before")
        self.assertTrue(self.hub.connect(new_host))
        host.handler.connection.shutdown.assert_called_once()
        self.hub.forward(host, phone.identity + " stale")
        self.hub.disconnect(host)
        self.hub.forward(new_host, phone.identity + " after")
        self.assertTrue(delivered.wait(2))
        self.assertEqual(messages(phone), ["u", "mbefore", "d", "u", "mafter"])

        self.assertTrue(self.hub.connect(new_phone))
        phone.handler.connection.shutdown.assert_called_once()
        self.hub.forward(phone, "stale")
        self.hub.disconnect(phone)
        self.hub.forward(new_phone, "current")
        self.hub.forward(new_host, new_phone.identity + " reply")
        self.hub.disconnect(new_phone)
        self.hub.disconnect(new_host)
        self.assertEqual(messages(new_phone), ["u", "mreply"])
        self.assertEqual(messages(new_host), [
            "u", "+" + phone.identity, "+" + phone.identity, "m" + phone.identity + " current", "-" + phone.identity,
        ])
        self.assertFalse(self.hub.rooms)

    def test_refusal_and_room_reuse(self):
        host, phone = channel("host"), channel("phone")
        other = channel("host", identity="c" * 20)
        self.hub.connect(host)
        self.assertFalse(self.hub.connect(other))
        self.hub.disconnect(other)
        self.assertEqual(messages(other), ["t"])
        self.hub.forward(host, "?")
        self.hub.disconnect(host)
        self.assertEqual(messages(host), ["u", "!"])
        self.assertFalse(self.hub.rooms)

        replacement = channel("host", identity=other.identity)
        self.hub.connect(replacement)
        self.hub.connect(phone)
        self.hub.forward(host, phone.identity + " stale")
        self.hub.disconnect(host)
        self.hub.forward(replacement, phone.identity + " current")
        self.hub.disconnect(phone)
        self.hub.disconnect(replacement)
        self.assertEqual(messages(phone), ["u", "mcurrent"])

    def test_close_reply_is_the_last_frame(self):
        host, phone = channel("host"), channel("phone")
        self.hub.connect(host)
        self.hub.connect(phone)
        phone.handler.rfile = BytesIO(b"\x88\x80\0\0\0\0")
        self.assertEqual(list(phone.messages()), [])
        # The host may send in the gap before the request thread disconnects.
        self.hub.forward(host, phone.identity + " late")
        self.hub.disconnect(phone)
        self.hub.disconnect(host)
        self.assertEqual([call.args[0] for call in phone.handler.wfile.write.call_args_list], [b"\x81\x01u", b"\x88\x00"])
        self.assertEqual(messages(host)[-1], "-" + phone.identity)

    def test_failed_write_discards_buffered_input_until_disconnect(self):
        host, phone = channel("host"), channel("phone")
        self.hub.connect(host)
        self.hub.connect(phone)
        stopped = threading.Event()
        phone.handler.connection.shutdown.side_effect = lambda how: stopped.set()

        def fail(frame):
            if frame[2:] == b"mfailed":
                raise BrokenPipeError()

        phone.handler.wfile.write.side_effect = fail
        self.hub.forward(host, phone.identity + " failed")
        self.assertTrue(stopped.wait(2))
        phone.handler.connection.shutdown.assert_called_once()
        self.hub.forward(phone, "buffered")
        self.hub.disconnect(phone)
        self.hub.disconnect(host)
        self.assertEqual(messages(host), ["u", "+" + phone.identity, "-" + phone.identity])


if __name__ == "__main__":
    unittest.main()
