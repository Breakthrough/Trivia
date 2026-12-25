// A local relay for scripts/serve.py --hub. Each browser has one socket. The host
// receives a separate Link for each phone, like the public relay.
import { Handlers, LINK_DROP_MS, backoffMs, isPeerName, onWake, toWireText } from "./link.js";

/** @typedef {import("./link.js").Link} Link */
/** @typedef {import("./link.js").LinkHost} LinkHost */
/** @typedef {import("./link.js").LinkState} LinkState */

const MAX_BUFFERED = 256000;

/** Reconnect the socket after a disconnect or an interrupted network. */
function socketFor(query, receive, lost) {
  const url = new URL("/hub", location.href);
  url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
  url.search = new URLSearchParams(query).toString();
  let socket = null;
  let stopped = false;
  let started = false;
  let retry = 0;
  let beat = 0;
  let last = 0;
  let failures = 0;
  let forgetWake = () => {};

  function send(text) {
    if (socket?.readyState !== WebSocket.OPEN || socket.bufferedAmount > MAX_BUFFERED) return false;
    socket.send(text);
    return true;
  }

  function disconnect() {
    socket?.close();
    socket = null;
    if (stopped) return;
    lost();
    retry = setTimeout(connect, backoffMs(failures++, 300, 5000));
  }

  function connect() {
    clearTimeout(retry);
    if (stopped || socket) return;
    last = Date.now();
    const current = new WebSocket(url);
    socket = current;
    current.onmessage = ({ data }) => {
      if (socket !== current || typeof data !== "string") return;
      last = Date.now();
      failures = 0;
      if (data !== "!") receive(data);
    };
    current.onclose = () => {
      if (socket === current) disconnect();
    };
  }

  function check() {
    if (socket && Date.now() - last > 20000) disconnect();
    else send("?");
  }

  return {
    open() {
      if (started || stopped) return;
      started = true;
      connect();
      beat = setInterval(check, 8000);
      forgetWake = onWake(() => {
        check();
        connect();
      });
    },
    send,
    close() {
      stopped = true;
      clearTimeout(retry);
      clearInterval(beat);
      forgetWake();
      disconnect();
    },
  };
}

/** The common state and message handlers at both ends of the local relay. */
function endpoint() {
  const states = new Handlers();
  const messages = new Handlers();
  /** @type {LinkState} */
  let state = "connecting";
  return {
    kind: "relay",
    get state() { return state; },
    onState: (handler) => states.add(handler),
    onMessage: (handler) => messages.add(handler),
    set(next) {
      if (state === next || state === "closed") return;
      state = next;
      states.emit(next, "local hub");
    },
    receive(text) {
      if (state !== "open") return;
      try {
        messages.emit(JSON.parse(text));
      } catch {
        // Ignore malformed messages.
      }
    },
  };
}

/**
 * @param {{ code: string, name: string }} options
 * @returns {Link}
 */
export function createHubLink({ code, name }) {
  const end = endpoint();
  const down = () => end.set("connecting");
  const socket = socketFor({ room: code, role: "phone", name }, (line) => {
    if (line === "u") end.set("open");
    if (line === "d") down();
    if (line.startsWith("m")) end.receive(line.slice(1));
  }, down);
  return Object.assign(end, {
    peer: "host",
    open: socket.open,
    send(message) {
      const text = toWireText(message);
      return end.state === "open" && text !== null && socket.send(text);
    },
    close() {
      end.set("closed");
      socket.close();
    },
  });
}

/**
 * @param {{ code: string, token: string, onIdTaken: () => void }} options
 * @returns {LinkHost}
 */
export function createHubHost({ code, token, onIdTaken }) {
  const host = endpoint();
  const phones = new Map();
  const links = new Handlers();
  const socket = socketFor({ room: code, role: "host", token }, receive, () => {
    host.set("connecting");
    for (const phone of phones.values()) phone.away();
  });

  function receive(line) {
    if (line === "u") host.set("open");
    if (line === "t") onIdTaken();
    const peer = line.slice(1, 21);
    if (!isPeerName(peer)) return;
    const known = phones.get(peer);
    if (line[0] === "+") {
      if (known) known.open();
      else adopt(peer);
    }
    if (line[0] === "-") known?.away();
    if (line[0] === "m" && line[21] === " ") known?.receive(line.slice(22));
  }

  function adopt(peer) {
    const end = endpoint();
    let timer = 0;
    const phone = Object.assign(end, {
      peer,
      open() {
        clearTimeout(timer);
        end.set("open");
      },
      send(message) {
        const text = toWireText(message);
        return end.state === "open" && text !== null && socket.send(peer + " " + text);
      },
      away() {
        if (end.state !== "open") return;
        end.set("connecting");
        timer = setTimeout(phone.close, LINK_DROP_MS);
      },
      close() {
        clearTimeout(timer);
        phones.delete(peer);
        end.set("closed");
      },
    });
    phones.set(peer, phone);
    phone.open();
    links.emit(phone);
  }

  return Object.assign(host, {
    open: socket.open,
    onLink: (handler) => links.add(handler),
    close() {
      socket.close();
      host.set("closed");
      for (const phone of phones.values()) phone.close();
    },
  });
}
