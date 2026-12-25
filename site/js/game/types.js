// The types of the game engine. This file has no code that runs.
// Other files use the types in JSDoc comments, for example:
//   /** @typedef {import("./types.js").GameState} GameState */
//
// The engine is a pure function: reduce(state, event) gives a new state and a list of effects.
// The engine does not read the clock, does not use Math.random and does not touch the page or the
// network. The host page gives it events and does the effects. docs/rules.md has the game rules.

/**
 * @typedef {"cheeky" | "rated"} Tone
 * The tone of the game. A cheeky game uses only items with the tone "mild".
 */

/**
 * @typedef {"short" | "full"} Length
 * The length of a mode. See docs/rules.md for the numbers of each mode.
 */

/**
 * @typedef {Object} Seat
 * @property {string} id         The stable id of the seat. The phone keeps it.
 * @property {string} name       The name of the player.
 * @property {string} avatar     The id of the avatar. No two seats have the same avatar.
 * @property {number} score      The points of the player in this show. Never below 0.
 * @property {boolean} connected False while the seat is away.
 */

/**
 * @typedef {Object} Phase
 * @property {number} id                 A number that grows by 1 with each new phase.
 * @property {string} name               For example "intro", "reading", "input", "reveal", "scores".
 * @property {number | null} totalMs     The full time of the timer. Null when the phase has no timer.
 * @property {number | null} remainingMs The time that is left. Null when the phase has no timer.
 * @property {number} minMs              The phase does not end before this time has passed.
 * @property {number} elapsedMs          The time that has passed in this phase, without pauses.
 * @property {boolean} awaitsNarration   True when the phase ends when the voice clip ends.
 */

/**
 * @typedef {Object} PhaseSpec
 * What a mode asks for when it starts a new phase. The engine makes the Phase from it.
 * @property {string} name
 * @property {number} [timerMs]            The time of the timer. Without it, the phase has no timer.
 * @property {number} [minMs]              The least time of the phase. The default is 0.
 * @property {boolean} [awaitsNarration]   The phase ends when the voice clip ends. A timer, if given,
 *                                         is then the longest time that the phase waits for the clip.
 */

/**
 * @typedef {Object} ShowState
 * @property {string[]} modes   The ids of the modes of the show, in order.
 * @property {number} index     The position of the current mode in the list.
 */

/**
 * @typedef {Object} ModeState
 * @property {string} id        The id of the mode.
 * @property {Length} length
 * @property {number} weight    All points of the mode are multiplied by this number.
 * @property {any[]} items      The pack items of this game of the mode, in play order.
 * @property {any} data         The private state of the mode. It must be plain JSON data.
 */

/**
 * @typedef {Object} GameState
 * The full state of a game. It must be plain JSON data, because the host page saves it.
 * @property {number} schema     The version of this structure. A saved state with a different
 *                               version is not loaded.
 * @property {string} room       The room code.
 * @property {Tone} tone
 * @property {"lobby" | "playing" | "between" | "final"} stage
 *   "between" is the time after a mode, when the screen shows the standings and new players can join.
 * @property {Seat[]} seats
 * @property {string | null} leadId  The seat that can start, pause and skip from the phone.
 * @property {boolean} paused
 * @property {number} seed       The state of the random source.
 * @property {ShowState | null} show
 * @property {ModeState | null} mode
 * @property {Phase | null} phase
 * @property {Object<string, any[]>} queue  The pack items of the modes that come next, by mode id.
 */

/**
 * @typedef {{ type: "seatJoined", seat: { id: string, name: string, avatar: string } }
 *   | { type: "seatLeft", seatId: string }
 *   | { type: "seatStatus", seatId: string, connected: boolean }
 *   | { type: "setLead", seatId: string }
 *   | { type: "setTone", tone: Tone }
 *   | { type: "startShow", modes: string[], length: Length, lastIsFull: boolean,
 *       items: Object<string, any[]> }
 *   | { type: "nextMode" }
 *   | { type: "intent", seatId: string, phaseId: number, kind: string, value: any }
 *   | { type: "tick", ms: number }
 *   | { type: "narrationDone", phaseId: number }
 *   | { type: "pause" }
 *   | { type: "resume" }
 *   | { type: "skipQuestion" }
 *   | { type: "skipMode" }
 *   | { type: "removeAnswer", answerId: string }
 *   | { type: "endShow" }} GameEvent
 * All that can happen to a game.
 * - "startShow" carries the pack items of each mode. The host page selects them, so the engine
 *   stays pure.
 * - "intent" is an input from a phone. The engine ignores it when phaseId is not the current phase.
 * - "tick" says that this many milliseconds have passed. The engine ignores it while paused.
 */

/**
 * @typedef {{ type: "say", role: "announcer" | "narrator", lines: string[], phaseId: number | null }
 *   | { type: "sfx", name: string }
 *   | { type: "stopVoice" }} Effect
 * What the host page must do after an event.
 * - "say": play these lines in order. A line is the id of a clip. When phaseId is a number, the host
 *   page sends "narrationDone" with that phaseId when the last clip ends or cannot play.
 * - "stopVoice": stop the voice now, for example after a skip or a pause.
 */

/**
 * @typedef {Object} ModeContext
 * What the engine gives to a mode with each call.
 * @property {Seat[]} seats        All seats. A mode counts only the connected seats.
 * @property {Tone} tone
 * @property {Length} length
 * @property {any[]} items         The pack items of this game of the mode.
 * @property {Phase | null} phase  The current phase. Null in the call to start.
 * @property {() => number} random A number from 0 to 1, not including 1, from the saved random source.
 */

/**
 * @typedef {{ type: "intent", seatId: string, kind: string, value: any }
 *   | { type: "phaseEnd", reason: "timer" | "narration" | "skip" }
 *   | { type: "seatsChanged" }
 *   | { type: "removeAnswer", answerId: string }} ModeEvent
 * What a mode can get. The engine sends "phaseEnd" when the timer of the phase ends, when the voice
 * clip ends, or when the host skips the question.
 */

/**
 * @typedef {Object} ModeStep
 * What a mode gives back.
 * @property {any} data                        The new private state of the mode.
 * @property {PhaseSpec} [phase]               Start this new phase. Without it, the phase stays.
 * @property {number} [endPhaseInMs]           Make the timer of the current phase end in this time,
 *                                             if that is sooner. Use it when all seats have answered.
 * @property {Object<string, number>} [points] Points to add for each seat id, before the weight of the
 *                                             mode. A value can be negative.
 * @property {Effect[]} [effects]
 * @property {boolean} [done]                  True when the mode is complete.
 */

/**
 * @typedef {Object} ModeModule
 * One game mode. Each file in site/js/game/modes/ exports one of these as "mode".
 * @property {string} id                     For example "rapid-fire".
 * @property {string} title                  The name that the players see.
 * @property {number} minPlayers
 * @property {string} pack                   The name of the content pack.
 * @property {(length: Length) => number} itemCount  The number of pack items for a game of this length.
 * @property {(ctx: ModeContext) => ModeStep} start
 * @property {(data: any, event: ModeEvent, ctx: ModeContext) => ModeStep} step
 * @property {(data: any, ctx: ModeContext) => any} hostView
 *   The data that the big screen shows. It can hold all that the room can see.
 * @property {(data: any, ctx: ModeContext, seat: Seat) => any} seatView
 *   The data that the phone of this seat shows. It must not hold secrets of other seats or the
 *   correct answer before the reveal.
 */

export {};
