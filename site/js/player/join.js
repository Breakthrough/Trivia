// The phone's room code, connection status and seat selection.
import { AVATARS } from "../shared/avatars.js";
import { BUILD_ID } from "../shared/build.js";
import { cleanRoomCode, isRoomCode } from "../shared/codes.js";
import { savedAvatar, savedNickname, saveNickname } from "../shared/nickname.js";
import { cleanText, LIMITS } from "../shared/protocol.js";
import { AvatarArt, findAvatar } from "../ui/avatar-art.js";
import { withLinks } from "../ui/format.js";
import { Icon } from "../ui/icons.js";
import { html, useEffect, useState } from "../ui/lib.js";
import { RatingBadge } from "../ui/parts.js";

/** @typedef {import("../net/session-types.js").PlayerStatus} PlayerStatus */
/** @typedef {import("../net/session-types.js").PlayerSession} PlayerSession */
/** @typedef {import("../game/types.js").SeatView} SeatView */

export function FindRoom() {
  const [code, setCode] = useState("");
  const url = new URL(location.href);
  const host = withLinks(new URL("host/", url), url.searchParams);
  function submit(event) {
    event.preventDefault();
    if (!isRoomCode(code)) return;
    url.searchParams.set("room", code);
    location.assign(url);
  }
  return html`
    <div class="phone home" data-screen="find">
      <section class="home-body">
        <header class="brand">
          <div class="cast" aria-hidden="true">
            <span class="hero-rf"></span>
            <span class="hero-hw"></span>
          </div>
          <h1>STUDIO <span>LIVE</span></h1>
          <p class="muted">One big screen. Two to ten players.</p>
        </header>
        <form class="stack" onSubmit=${submit}>
          <label for="code">Room code</label>
          <input id="code" class="field" type="text" placeholder="----" value=${code} autocomplete="off"
            autocapitalize="characters" spellcheck="false" enterkeyhint="go" aria-describedby="code-hint"
            onInput=${(event) => {
              const field = event.currentTarget;
              field.value = cleanRoomCode(field.value);
              setCode(field.value);
            }} />
          <p class="hint" id="code-hint">Enter the four letters on the big screen.</p>
          <button class="btn btn-primary action" type="submit" id="find-room" disabled=${!isRoomCode(code)}>
            Find room <${Icon} name="next" />
          </button>
        </form>
        <a class="btn btn-quiet action" href=${host}>Host a game</a>
      </section>
      <footer class="home-foot">
        <a href="diag/">Test connection</a>
        <a href="https://github.com/Breakthrough/Trivia">GitHub</a>
        <span>Build ${BUILD_ID}</span>
      </footer>
    </div>`;
}

/** @param {{ room: string, exit: () => void }} props */
export function Waiting({ room, exit }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 10000);
    return () => clearTimeout(timer);
  }, []);
  return html`
    <section class="phone centered" data-screen="connecting">
      <div class="spinner" aria-hidden="true"></div>
      <h1 role="status">${slow ? "Still looking for " : "Connecting to "}${room}</h1>
      <p class="muted">${slow ? "Check the code and ask the host to keep the room open. We will keep trying." : "Keep this page open."}</p>
      <button class="btn" type="button" onClick=${exit}>Change room</button>
    </section>`;
}

const MESSAGES = {
  kicked: "The host removed you from the room.",
  closed: "The host closed the room.",
  moved: "Another tab took your seat.",
  left: "You left the room.",
  failed: "Could not connect. Check your internet connection and try again.",
  full: "This room is full. Wait for a seat or try a different room.",
  locked: "The room is locked. Ask the host to unlock it.",
  playing: "Game in progress. You can join between games.",
  version: "Your game and the host have different versions. Reload this page and ask the host to do the same.",
  avatar: "That avatar is taken. Choose another one.",
  name: "Try a different name.",
};

/** @param {{ reason: string, room: string, exit: () => void }} props */
export function Closed({ reason, room, exit }) {
  return html`
    <section class="phone centered" data-screen="closed">
      <p class="eyebrow">Room ${room}</p>
      <h1>${reason === "failed" ? "Connection failed" : reason === "version" ? "Update needed" : "You left the game"}</h1>
      <p role="alert">${MESSAGES[reason] || MESSAGES.closed}</p>
      ${["failed", "version"].includes(reason) ? html`<button class="btn btn-primary" onClick=${() => location.reload()}>Reload</button>` : null}
      <button class="btn" onClick=${exit}>Change room</button>
    </section>`;
}

/**
 * The host confirms the name and avatar. Keep the form open on a refusal.
 * @param {{ game: SeatView, session: PlayerSession, status: PlayerStatus, exit: () => void, onJoin: () => void }} props
 */
export function JoinForm({ game, session, status, exit, onJoin }) {
  const [saved, setSaved] = useState(() => ({ name: cleanText(savedNickname(), LIMITS.name), avatar: savedAvatar() }));
  const [name, setName] = useState(saved.name);
  const [chosen, setChosen] = useState(() => AVATARS.find((a) => a.id === saved.avatar)?.id || "");
  const [joining, setJoining] = useState(false);
  const taken = new Set(game.seats.map((seat) => seat.avatar));
  const free = AVATARS.find((avatar) => !taken.has(avatar.id));
  const avatar = chosen && !taken.has(chosen) ? chosen : free?.id;
  const clean = cleanText(name, LIMITS.name);
  const reason = status.state === "refused" ? status.reason : "";
  const blocked = game.can.join ? "" : game.stage === "playing" ? "playing" : "full";
  const notice = status.state === "away" ? "Reconnecting..." : MESSAGES[blocked || reason];
  const disabled = !clean || !avatar || joining || status.state === "away" || blocked;
  useEffect(() => {
    // A temporary disconnect still has a pending join that will retry.
    if (status.state === "refused") setJoining(false);
  }, [status]);
  function submit(event) {
    event.preventDefault();
    if (disabled) return;
    setJoining(true);
    onJoin();
    session.join({ name: clean, avatar });
  }
  function forget() {
    saveNickname("", "");
    setChosen("");
    if (name === saved.name) setName("");
    setSaved({ name: "", avatar: "" });
    document.getElementById("name")?.focus();
  }
  return html`
    <section class="phone join" data-screen="join">
      <header class="join-head">
        <h1>Room <strong>${game.room}</strong></h1>
        <${RatingBadge} tone=${game.tone} />
      </header>
      <form class="stack" onSubmit=${submit}>
        <div class="join-head">
          <label for="name">Your nickname</label>
          ${saved.name || saved.avatar ? html`<button class="btn btn-quiet" id="forget-name" type="button" disabled=${joining}
            onClick=${forget} aria-label="Forget saved nickname and avatar">Forget</button>` : null}
        </div>
        <input class="field" id="name" value=${name} disabled=${joining} autocapitalize="words" spellcheck="false" maxlength=${LIMITS.name}
          autocomplete="off" placeholder="Name on the big screen" onInput=${(event) => setName(event.currentTarget.value)} />
        <fieldset disabled=${joining}>
          <legend>Choose an avatar <span>${findAvatar(avatar)?.name}</span></legend>
          <div class="avatars">
            ${AVATARS.map((item) => {
              const used = taken.has(item.id);
              return html`
                <button type="button" key=${item.id} class="avatar" data-avatar=${item.id} aria-label=${item.name + (used ? " taken" : "")}
                  disabled=${used} aria-pressed=${item.id === avatar ? "true" : "false"} onClick=${() => setChosen(item.id)}>
                  <${AvatarArt} id=${item.id} />
                  ${used ? html`<${Icon} name="lock" />` : item.id === avatar ? html`<${Icon} name="check" />` : null}
                </button>`;
            })}
          </div>
        </fieldset>
        ${notice ? html`<p class="warning" role="alert">${notice}</p>` : null}
        <button class="btn btn-primary action" type="submit" id="join" disabled=${Boolean(disabled)}>
          ${joining ? "Joining..." : "Join game"}
        </button>
      </form>
      ${joining ? html`<button class="btn btn-quiet" type="button" id="cancel-join"
        onClick=${async () => { await session.leave(); location.reload(); }}>Cancel join</button>` : null}
      <button class="btn btn-quiet" type="button" onClick=${exit}>Change room</button>
    </section>`;
}
