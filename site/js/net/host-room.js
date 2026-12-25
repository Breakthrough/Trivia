// Browser entry points for the big screen. See session-types.js.
import { modes } from "../game/modes/index.js";
import { BUILD_ID } from "../shared/build.js";
import { makeRoomCode } from "../shared/codes.js";
import { browserClock } from "./clock.js";
import { makePeerName } from "./link.js";
import { createHostSession, savedRoomInfo } from "./session-host.js";
import { browserStorage, hostTransports } from "./transports.js";

const HOST_LOCK = "studio-live:host:v1";

/** @type {import("./session-types.js").SavedHostRoom} */
export function savedHostRoom(storage = browserStorage()) {
  return savedRoomInfo(storage, modes);
}

function secondTab() {
  return Object.assign(new Error("A different tab is the host."), { code: "second-tab" });
}

/** Hold the lock until close or page exit. A second page fails immediately. */
function lockHost(storage) {
  if (!navigator.locks) return fallbackLock(storage);
  return new Promise((resolve, reject) => {
    navigator.locks.request(HOST_LOCK, { ifAvailable: true }, (lock) => {
      if (!lock) throw secondTab();
      return new Promise((release) => resolve(release));
    }).catch(reject);
  });
}

/** A local HTTP page on a LAN has no Web Locks. Keep a short lease when storage works. */
function fallbackLock(storage) {
  const owner = makePeerName();
  const read = () => {
    try {
      return JSON.parse(storage.getItem(HOST_LOCK));
    } catch {
      return null;
    }
  };
  if (read()?.until > Date.now()) throw secondTab();
  const renew = () => {
    try {
      storage.setItem(HOST_LOCK, JSON.stringify({ owner, until: Date.now() + 8000 }));
    } catch {
      // The room can still run without browser storage.
    }
  };
  renew();
  const timer = setInterval(renew, 2000);
  return () => {
    clearInterval(timer);
    if (read()?.owner === owner) storage.removeItem(HOST_LOCK);
  };
}

/** @type {import("./session-types.js").OpenHostRoom} */
export async function openHostRoom({ modes, fresh, storage = browserStorage() }) {
  const release = await lockHost(storage);
  try {
    const session = await createHostSession({
      modes, fresh, storage,
      clock: browserClock,
      build: BUILD_ID,
      makeCode: makeRoomCode,
      makeId: makePeerName,
      seed: () => crypto.getRandomValues(new Uint32Array(1))[0],
      ...hostTransports(),
    });
    const closeSession = session.close;
    const onHidden = () => {
      if (document.hidden) session.saveNow();
    };
    const onExit = (event) => {
      session.close();
      if (event.persisted) window.addEventListener("pageshow", () => location.reload(), { once: true });
    };
    window.addEventListener("pagehide", onExit);
    document.addEventListener("visibilitychange", onHidden);
    session.close = (options) => {
      window.removeEventListener("pagehide", onExit);
      document.removeEventListener("visibilitychange", onHidden);
      try {
        closeSession(options);
      } finally {
        release();
      }
    };
    return session;
  } catch (error) {
    release();
    throw error;
  }
}
