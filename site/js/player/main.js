// The phone connects to one room per page. Keep the room in the address so
// a reload lets the session reclaim the seat.
import { keepAwake } from "../shared/wake.js";
import { cleanRoomCode, isRoomCode } from "../shared/codes.js";
import { saveNickname } from "../shared/nickname.js";
import { html, render, useEffect, useRef, useState } from "../ui/lib.js";
import { Controller } from "./controller.js";
import { FindRoom, JoinForm, Waiting, Closed } from "./join.js";

keepAwake();
const params = new URLSearchParams(location.search);
const room = cleanRoomCode(params.get("room"));

/** @typedef {import("../net/session-types.js").PlayerSession} PlayerSession */

/** Return to the code entry screen without carrying a previous room or build. */
function leave() {
  const url = new URL(location.href);
  url.searchParams.delete("room");
  url.searchParams.delete("v");
  location.replace(url);
}

/** Show the last view even during a brief interruption. */
function Phone() {
  const [session, setSession] = useState(/** @type {PlayerSession | null} */ (null));
  const [failed, setFailed] = useState(false);
  const joining = useRef(false);
  const leaving = useRef(false);
  const [, refresh] = useState(0);
  useEffect(() => {
    const pending = params.get("demo") === "1" ? import("../dev/fake-session.js") : import("../net/player-room.js");
    pending.then(({ joinRoom }) => {
      const current = joinRoom({ room });
      const redraw = () => {
        // Only an explicit, accepted join changes the saved name. Reclaiming
        // an older room must not overwrite a newer name or undo Forget.
        if (joining.current) {
          const state = current.status().state;
          const seat = current.view()?.seat;
          if (state === "refused") joining.current = false;
          if (state === "joined" && seat) {
            joining.current = false;
            saveNickname(seat.name, seat.avatar);
          }
        }
        refresh((n) => n + 1);
      };
      current.onStatus(redraw);
      current.onView(redraw);
      setSession(current);
    }).catch(() => setFailed(true));
  }, []);

  const status = session && session.status();
  const game = session && session.view();
  const exit = async () => {
    if (leaving.current) return;
    leaving.current = true;
    if (session) await session.leave();
    leave();
  };
  if (failed || status?.state === "closed" || status?.reason === "version") {
    return html`<${Closed} room=${room} reason=${status?.reason || "failed"} exit=${exit} />`;
  }
  if (!session || !status || !game || status.state === "connecting" || (status.state === "joined" && !game.seat)) {
    return html`<${Waiting} room=${room} exit=${exit} />`;
  }
  if (!game.seat) {
    return html`<${JoinForm} session=${session} game=${game} status=${status} exit=${exit}
      onJoin=${() => { joining.current = true; }} />`;
  }
  return html`<${Controller} session=${session} game=${game} away=${status.state !== "joined"} exit=${exit} />`;
}

const root = document.getElementById("app");
if (root) {
  root.textContent = "";
  render(isRoomCode(room) ? html`<${Phone} />` : html`<${FindRoom} />`, root);
}
