// The contract between the pages and the session layer.
//
// The session layer connects the links to the game engine. The host page uses only
// openHostRoom() of host-room.js. The phone page uses only joinRoom() of player-room.js.
// A page never uses a link or the state of the engine directly.

/**
 * @typedef {import("../game/types.js").GameEvent} GameEvent
 * @typedef {import("../game/types.js").Effect} Effect
 * @typedef {import("../game/types.js").HostView} HostView
 * @typedef {import("../game/types.js").SeatView} SeatView
 * @typedef {import("./link.js").LinkState} LinkState
 */

// The host ---------------------------------------------------------------------------------------

/**
 * @typedef {Object} HostRoomOptions
 * @property {unknown} modes The modes value that the functions of the engine take.
 * @property {boolean} [fresh] True: forget a saved room and start a new room with a new code.
 * @property {Storage} [storage] Where the session saves the room. The default is localStorage.
 */

/**
 * @typedef {Object} SeatLinks
 * @property {string} seatId
 * @property {LinkState | null} rtc The state of the direct link of this seat. Null: there is none.
 * @property {LinkState | null} relay The state of the relay link of this seat. Null: there is none.
 */

/**
 * @typedef {Object} HostScreen
 * All that the host page shows. The session makes a new object after each change.
 * @property {string} room The room code.
 * @property {boolean} resumed True when the session loaded a saved game after a reload. The game
 *   is paused then, and all seats are away until the phones connect again.
 * @property {boolean} locked True when the room accepts no new player.
 * @property {{ kind: string, state: LinkState }[]} links The state of each kind of link of the room.
 * @property {SeatLinks[]} seats The links of each seat. The names and scores are in `game`.
 * @property {HostView} game The host view of the engine.
 */

/**
 * @typedef {GameEvent | { type: "kick", seatId: string } | { type: "lock", locked: boolean }} HostCommand
 * What the host page can ask for. "kick" removes a seat. "lock" closes or opens the room for new
 * players. The session ignores the engine events that only the session can make: "seatJoined",
 * "seatLeft", "seatStatus", "intent" and "tick".
 */

/**
 * @typedef {Object} HostSession
 * @property {string} room The room code.
 * @property {() => HostScreen} screen Gives the current screen.
 * @property {(handler: (screen: HostScreen) => void) => (() => void)} onScreen Adds a handler
 *   for each new screen. Returns a function that removes the handler.
 * @property {(command: HostCommand) => void} dispatch Applies a command of the host page.
 * @property {(handler: (effect: Effect) => void) => (() => void)} onEffect Adds a handler for
 *   the effects of the engine: "say", "sfx", "stopVoice", "flagItem" and "request".
 * @property {(options?: { forget?: boolean }) => void} close Stops the links. With `forget`, the
 *   session also removes the saved room, so the next room has a new code.
 */

/**
 * @callback OpenHostRoom
 * Opens the room of this browser: the saved room after a reload, or a new room.
 * The promise fails with an Error whose `code` is "second-tab" when a different tab of this
 * browser is the host already.
 * @param {HostRoomOptions} options
 * @returns {Promise<HostSession>}
 */

// The phone --------------------------------------------------------------------------------------

/**
 * @typedef {"connecting" | "ready" | "joined" | "away" | "refused" | "closed"} PlayerState
 * - "connecting": there is no link to the host yet.
 * - "ready": there is a link, and the phone has no seat. Show the form to join.
 * - "joined": the phone has a seat.
 * - "away": the phone had a link and lost it. The session tries again.
 * - "refused": the host refused the phone. `reason` is one of REFUSAL_REASONS of protocol.js.
 * - "closed": the host closed the room or removed the seat.
 */

/**
 * @typedef {Object} PlayerStatus
 * @property {PlayerState} state
 * @property {string} [reason] The reason of "refused" or "closed".
 * @property {{ rtc: LinkState | null, relay: LinkState | null }} links
 */

/**
 * @typedef {Object} PlayerSession
 * @property {string} room The room code.
 * @property {() => PlayerStatus} status Gives the current status.
 * @property {(handler: (status: PlayerStatus) => void) => (() => void)} onStatus
 * @property {() => SeatView | null} view Gives the newest view from the host, or null. Before
 *   the phone has a seat, this is the view of the engine for a seat that does not exist: it has
 *   the seats of the room, so the form can show which avatars are free.
 * @property {(handler: (view: SeatView) => void) => (() => void)} onView
 * @property {(player: { name: string, avatar: string }) => void} join Asks the host for a seat.
 *   A phone that has a saved seat for this room gets that seat again without a call.
 * @property {(kind: string, value: unknown) => boolean} intent Sends an input of the player. The
 *   session adds the phase id of the current view. Returns false when it could not send.
 * @property {() => void} leave Gives up the seat and stops the links.
 */

/**
 * @callback JoinRoom
 * Starts to connect to a room immediately.
 * @param {{ room: string, storage?: Storage }} options
 * @returns {PlayerSession}
 */

export {};
