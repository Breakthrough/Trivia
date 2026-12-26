// One private channel per popup. Its name never appears in a request, room view or saved game.
const HEARTBEAT_MS = 1000;
const TIMEOUT_MS = 7000;
const NO_VIEW = { ok: false, reason: "The DJ player disconnected." };

export function createDjBridge({ onChange = () => {}, onAction = () => {} } = {}) {
  let popup = null;
  let channel = null;
  let timer;
  let connected = false;
  let lastSeen = 0;
  let generation = 0;
  let dock = null;

  function close() {
    const notify = connected;
    connected = false;
    clearInterval(timer);
    window.removeEventListener("pagehide", close);
    dock?.destroy();
    channel?.postMessage({ type: "close" });
    channel?.close();
    channel = null;
    popup?.close();
    popup = null;
    if (notify) onChange(false);
  }

  function open() {
    if (popup && !popup.closed) {
      popup.focus();
      return true;
    }
    close();
    if (typeof BroadcastChannel !== "function") return false;
    try {
      const session = Array.from(crypto.getRandomValues(new Uint8Array(16)),
        (value) => value.toString(16).padStart(2, "0")).join("");
      const url = new URL("../../host/dj/", import.meta.url);
      url.hash = session;
      const bus = new BroadcastChannel("studio-live-dj-" + session);
      channel = bus;
      popup = window.open(url.href, "_blank", "popup,width=860,height=830,resizable=yes,scrollbars=yes");
      if (!popup) {
        close();
        return false;
      }
      const ping = () => bus.postMessage({ type: "ping" });
      bus.onmessage = ({ data }) => {
        if (channel !== bus || !data) return;
        if (data.type === "hello") return ping();
        if (data.type === "djClosed") return close();
        if (data.type === "djReady") {
          lastSeen = Date.now();
          if (!connected) {
            connected = true;
            onChange(true);
          }
        } else if (connected && dock && data.id === dock.id) {
          dock.receive(data);
        }
      };
      timer = setInterval(() => {
        if (popup.closed || (connected && Date.now() - lastSeen > TIMEOUT_MS)) close();
        else ping();
      }, HEARTBEAT_MS);
      window.addEventListener("pagehide", close);
      return true;
    } catch {
      close();
      return false;
    }
  }

  // The host uses synchronous getters. Refresh their snapshots on each command,
  // player state change and heartbeat. Transport only player data and typed calls.
  function createDock(options = {}) {
    if (!connected) return Promise.reject(new Error(NO_VIEW.reason));
    dock?.destroy();
    return new Promise((resolve, reject) => {
      const id = ++generation;
      let seq = 0;
      let clip = null;
      let music = false;
      let snapshot;
      const live = () => connected && dock?.id === id;
      const timeout = setTimeout(() => destroy("DJ player timed out."), (options.loadTimeoutMs ?? 20000) * 2 + 2000);

      function destroy(reason = "The DJ player was closed.") {
        if (dock?.id !== id) return;
        clearTimeout(timeout);
        dock = null;
        clip = null;
        channel?.postMessage({ type: "release", id });
        if (!snapshot) reject(new Error(reason));
      }

      function receive(message) {
        if (message.type === "failed") return destroy("The DJ player could not load.");
        if (message.seq !== seq) return;
        if (message.snapshot) snapshot = message.snapshot;
        switch (message.type) {
          case "dockReady":
            clearTimeout(timeout);
            resolve(proxy);
            break;
          case "state":
            options.onState?.(snapshot.status);
            break;
          case "error":
            if (!clip || !message.error.videoId || message.error.videoId === clip.videoId) options.onError?.(message.error);
            break;
          case "clipReady":
            if (clip && !clip.ready && message.value.videoId === clip.videoId) {
              clip.ready = true;
              options.onClipReady?.(message.value);
            }
            break;
          case "done": {
            const current = clip;
            if (!current || message.value.videoId !== current.videoId) return;
            clip = null;
            current.onDone?.(message.value);
            break;
          }
          case "action":
            if (["skip", "restart", "hold", "resume"].includes(message.action)) onAction(message.action);
            break;
        }
      }

      function send(action, ...args) {
        if (!live()) return false;
        channel.postMessage({ type: "command", id, seq, action, args });
        return true;
      }
      function changeTrack() {
        seq++;
        clip = null;
      }

      const proxy = {
        getView: () => live() ? { ...snapshot.view } : NO_VIEW,
        getStatus: () => ({ ...snapshot.status }),
        getTrackInfo: () => ({ ...snapshot.info }),
        setVolume: (volume, fadeMs = 0) => send("setVolume", volume, fadeMs),
        setUpcoming: (text) => send("setUpcoming", String(text).slice(0, 140)),
        play: () => send("play"),
        pause: () => send("pause"),
        prev: () => send("prev"),
        next: () => send("next"),
        setShuffle: (on) => send("setShuffle", Boolean(on)),
        startMusic(link, { shuffle = false } = {}) {
          changeTrack();
          music = true;
          const { listId, videoId, index, startSeconds } = link;
          return send("startMusic", Array.isArray(link) ? link : { listId, videoId, index, startSeconds }, { shuffle });
        },
        resumeMusic() {
          if (!music) return false;
          changeTrack();
          return send("resumeMusic");
        },
        playClip({ videoId, startSeconds, endSeconds }, onDone, { waitMs = null } = {}) {
          changeTrack();
          clip = { videoId, onDone, ready: false };
          return send("playClip", { videoId, startSeconds, endSeconds }, { waitMs });
        },
        stopClip() {
          changeTrack();
          return send("stopClip");
        },
        stop() {
          changeTrack();
          music = false;
          return send("stop");
        },
        destroy,
      };
      dock = { id, receive, destroy };
      const { privacy, volume, loadTimeoutMs, cueTimeoutMs } = options;
      channel.postMessage({ type: "create", id, options: { privacy, volume, loadTimeoutMs, cueTimeoutMs } });
    });
  }

  return { open, close, connected: () => connected, createDock };
}
