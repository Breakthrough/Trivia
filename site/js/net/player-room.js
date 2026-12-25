// Browser entry point for the phone. A reload reconnects the saved seat. Only an
// explicit leave gives it up.
import { BUILD_ID } from "../shared/build.js";
import { isRoomCode } from "../shared/codes.js";
import { browserClock } from "./clock.js";
import { onWake } from "./link.js";
import { createPlayerSession } from "./session-player.js";
import { browserStorage, makeLinks } from "./transports.js";

/** @type {import("./session-types.js").JoinRoom} */
export function joinRoom({ room, storage = browserStorage() }) {
  if (!isRoomCode(room)) throw new Error("The room code is not valid.");
  return createPlayerSession({
    room, storage, onWake,
    build: BUILD_ID,
    clock: browserClock,
    makeLinks: () => makeLinks(room),
  });
}
