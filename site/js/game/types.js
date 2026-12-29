// The types of the game engine. This file has no code that runs.
// Other files use the types in JSDoc comments, for example:
//   /** @typedef {import("./types.js").GameState} GameState */
//
// The engine is a pure function: reduce(state, event, modes) gives a new state and a list of effects.
// The engine does not read the clock, does not use Math.random and does not touch the page or the
// network. The host page gives it events and does the effects. docs/rules.md has the game rules.

/**
 * @typedef {"family" | "cheeky" | "rated"} Tone
 * The tone of the game: its rating. "family" is the rating "All ages" and it is the default.
 * A pack item has a tone tag: "family", "mild" or "spicy". The tag is the lowest rating that can
 * show the item. A family game uses only the items with the tag "family". A cheeky game uses the
 * items with the tags "family" and "mild". A rated game uses all items, also an item without a tag.
 */

/**
 * @typedef {"short" | "full" | "25" | "30"} Length
 * The length of a mode. See docs/rules.md for the numbers of each mode.
 */

/**
 * @typedef {Object} LeadSettings
 * Public game choices for the connected lead. Only the host supplies sources and availability.
 * @property {"rapid-fire" | "bluff" | "music-year" | "open-book" | "draw" | "mix"} selected
 * @property {string} [lineup] Public game IDs, in play order.
 * @property {1 | 2 | 3 | 4} [cycles] Number of questions per selected game.
 * @property {25 | 30} [mixTotal] A fixed total overrides the per-game setting.
 * @property {string} [mixCounts] Counts for each built-in music category in display order.
 * @property {"room" | "blend" | "forge"} decoyMode
 * @property {string} mix
 * @property {string} source
 * @property {boolean} canDate
 * @property {boolean} canBoth
 * @property {Length} length
 * @property {"mixed" | "easy" | "medium" | "hard"} triviaLevel
 * @property {"medium" | "hard"} bluffLevel
 * @property {"easy" | "hard"} difficulty
 * @property {5 | 10 | 15 | 20 | 25 | 30} targetCount
 * @property {"year" | "title" | "both"} guessMode
 * @property {boolean} canTwoPicks
 * @property {number} trackCount 0 for the built-in catalog, otherwise 1 to 9999.
 * @property {boolean} [mediaBlocked] The chosen TV or DJ player is unavailable.
 * @property {boolean} busy
 */

/**
 * @typedef {Object} Seat
 * @property {string} id         The stable id of the seat. The phone keeps it. It has 1 to 64
 *                               characters, and it is not the name of a property that all objects
 *                               have, such as "constructor". Modes use the id as a key.
 * @property {string} name       The name of the player. The engine cleans the name that a phone
 *                               sends: no control characters, single spaces, 1 to 16 characters.
 * @property {string} avatar     The id of the avatar: 1 to 32 characters, only lower case letters,
 *                               digits and "-", because the id is a part of a clip id. No two
 *                               seats have the same avatar.
 * @property {number} score      Points in this show. Double Down can take a player below zero.
 * @property {boolean} connected False while the seat is away.
 */

/**
 * @typedef {Object} VoiceLines
 * Lines for a voice.
 * @property {"announcer" | "narrator"} role
 * @property {string[]} lines  The ids of the clips, in the order in which the host page plays them.
 */

/**
 * @typedef {Object} Phase
 * @property {number} id                 A number that grows by 1 with each new phase.
 * @property {string} name               For example "intro", "reading", "input", "reveal", "scores".
 * @property {number | null} totalMs     The full time of the timer. Null when the phase has no timer.
 * @property {number | null} remainingMs The time that is left. Null when the phase has no timer.
 * @property {number} [graceMs]          Time left to accept in-flight picks after the timer reaches zero.
 * @property {number} minMs              The phase does not end before this time has passed.
 * @property {number} elapsedMs          The time that has passed in this phase, without pauses.
 * @property {boolean} awaitsNarration   True when the phase ends when the voice clip ends.
 * @property {number | null} silentMs    The least time of the phase when the voice clip cannot play.
 * @property {"played" | "silent" | null} narration
 *   How the voice clip ended. Null while the clip has not ended, and in a phase without a clip.
 * @property {VoiceLines | null} say     The lines that the phase waits for.
 */

/**
 * @typedef {Object} PhaseSpec
 * What a mode asks for when it starts a new phase. The engine makes the Phase from it.
 * @property {string} name
 * @property {number} [timerMs]            The time of the timer. Without it, the phase has no timer.
 *                                         A phase that waits for a clip always has a timer: the
 *                                         default is then 30 seconds.
 * @property {number} [minMs]              The least time of the phase. The default is 0.
 * @property {boolean} [awaitsNarration]   The phase ends when the voice clip ends. A timer, if given,
 *                                         is then the longest time that the phase waits for the clip.
 * @property {VoiceLines} [say]            The lines that the phase waits for. The engine makes the
 *                                         "say" effect with the id of the new phase, and makes it
 *                                         again after a pause. With "say", awaitsNarration is true.
 * @property {number} [silentMs]           The least time of the phase when the clip cannot play. Use
 *                                         it for the read time of a text. The default is minMs.
 */

/**
 * @typedef {Object} ShowState
 * @property {string[]} modes       The ids of the modes of the show, in order.
 * @property {number} index         The position of the current mode in the list. In the stage
 *                                  "between", it is the position of the mode that ended.
 * @property {Length} length        The length of each mode.
 * @property {boolean} lastIsFull   True when the last mode has the full length.
 * @property {boolean} [answerGrace] The host accepts picks in transit for a second after zero.
 * @property {number} [cycles]      Mix only. Number of rotations, including a partial one.
 * @property {number} [mixTotal]    Maximum total turns for a fixed-length Mix.
 * @property {number} [round]       The current turn in the whole Mix, starting at 1.
 * @property {number[]} [pending]   Positions in modes of the remaining turns, in play order.
 */

/**
 * @typedef {Object} ModeState
 * @property {string} id        The id of the mode.
 * @property {number} version   The version of the data of the mode, from ModeModule.version.
 * @property {Length} length
 * @property {number} weight    All points of the mode are multiplied by this number.
 * @property {{ number: number, line: string }} [lastReaction] Most recent score cue for pacing.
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
 * @property {LeadSettings} [settings] The host's latest lobby or final snapshot. Never saved.
 * @property {boolean} paused
 * @property {boolean} held      True after a load or loss of the DJ window. The game is then
 *                               paused, and the lead cannot continue it from the phone.
 * @property {number} seed       The state of the random source.
 * @property {ShowState | null} show
 * @property {ModeState | null} mode
 * @property {Object<string, { mode: ModeState, phase: Phase, reason: "timer" | "narration" | "silent" | "skip" }>} [parked]
 *   Games waiting for their next turn in a Mix. Their last phase ends only when they resume.
 * @property {Phase | null} phase  Null when the stage is not "playing".
 * @property {number} phaseCount   A number that grows by 1 with each new phase. The id of a new phase
 *                                 is this number. It also grows by 1 each time the stage or the
 *                                 position in the show changes without a new phase: when a mode ends,
 *                                 when "skipMode" removes the next mode, and when the show ends.
 * @property {Object<string, any[]>} queue  The pack items of the modes that come next, by mode id.
 */

/**
 * @typedef {{ type: "seatJoined", seat: { id: string, name: string, avatar: string } }
 *   | { type: "seatLeft", seatId: string }
 *   | { type: "seatStatus", seatId: string, connected: boolean }
 *   | { type: "setLead", seatId: string }
 *   | { type: "setTone", tone: Tone }
 *   | { type: "setSettings", settings: LeadSettings }
 *   | { type: "startShow", modes: string[], length: Length, lastIsFull: boolean, cycles?: number, mixTotal?: number, answerGrace?: boolean,
 *       items: Object<string, any[]> }
 *   | { type: "nextMode", phaseId?: number | null }
 *   | { type: "intent", seatId: string, phaseId: number, kind: string, value?: any }
 *   | { type: "tick", ms: number }
 *   | { type: "narrationDone", phaseId: number, played?: boolean }
 *   | { type: "clipReady" | "clipFailed", phaseId: number }
 *   | { type: "pause", phaseId?: number | null, hold?: boolean }
 *   | { type: "resume", phaseId?: number | null }
 *   | { type: "skipQuestion", phaseId?: number | null }
 *   | { type: "skipMode", phaseId?: number | null }
 *   | { type: "flagItem", phaseId?: number | null }
 *   | { type: "endShow" }} GameEvent
 * All that can happen to a game. The engine ignores an event that is not possible in the current
 * state: it gives back the same state and no effects.
 * - "seatJoined" adds a seat in the lobby, between two modes and after the last mode. For a seat
 *   that the game has, it makes the seat connected. During a mode, the engine ignores a new seat.
 *   The engine cleans the name and cuts it to 16 characters. It ignores a new seat with an empty
 *   name or with an avatar id that does not match /^[a-z0-9-]{1,32}$/ (see the type Seat).
 * - "setTone" changes the tone in the lobby and after the last mode, not during a show.
 * - "setSettings" publishes the host's public choices in the lobby and after the last mode.
 * - "startShow" carries the pack items of each mode. The host page selects them, so the engine
 *   stays pure. The engine removes the items that the tone of the game cannot show. The event
 *   also starts a new show after the last mode, and all scores then start at 0.
 *   With cycles (1 to 4) or mixTotal (25 or 30), a Mix rotates after each question through 2 to 5 distinct modes.
 *   Every turn has weight 1 and each mode starts only once.
 *   With answerGrace, phones lock at zero and the engine gives picks one second to arrive.
 * - "intent" is an input from a phone. The engine ignores it when phaseId is not the current phase
 *   id, and when the seat is away or not known. The current phase id is the id of the phase or,
 *   without a phase, GameState.phaseCount. It is a new number after each change of the phase, of
 *   the stage and of the position in the show. The views give it.
 *   The kinds that start with "lead:" are for the engine and not for the mode (see LeadKind).
 * - "tick" says that this many milliseconds have passed. The engine ignores it while paused. One
 *   tick ends one phase at most, and time that is left over does not go into the next phase.
 * - "narrationDone": the host page sends it when the last clip of a "say" effect ends, with the
 *   phaseId of the effect. "played" is false when no clip of the effect could play. The phase then
 *   stays for its silentMs.
 * - "clipReady" and "clipFailed" report the host player's result for a particular phase.
 *   A paused game, a different phase or a mode without a player ignores the report.
 * - "skipQuestion" ends the question with no points, and the engine gives the effect "flagItem"
 *   for the item. In a phase with the name "scores", the players have the points of the question:
 *   the event then only ends the phase, and the engine gives no "flagItem" effect.
 * - In the stage "between", "skipMode" removes the mode that comes next.
 * - "flagItem" records the current pack item for a later review, without a skip.
 * - "resume" continues a paused game. After a load, the state is paused and held: only this event
 *   of the host continues the game then, and the engine ignores the intent "lead:resume".
 * - "pause", "resume", "skipQuestion", "skipMode", "nextMode" and "flagItem" can carry the
 *   current phase id. A stale id prevents a second click from skipping another question.
 *   Without the id, and with the id null, the engine does the event.
 */

/**
 * @typedef {"lead:start" | "lead:pause" | "lead:resume" | "lead:skipQuestion" | "lead:skipMode"
 *   | "lead:nextMode" | "lead:flagItem" | "lead:settings"} LeadKind
 * The kinds of intent that only the lead seat can send. The engine does them as the events "pause",
 * "resume", "skipQuestion", "skipMode", "nextMode" and "flagItem". For "lead:start", the engine
 * gives the effect "request", because only the host page can make the event "startShow".
 * "lead:settings" carries one { key, value } and requests a change from the host.
 */

/**
 * @typedef {{ type: "say", role: "announcer" | "narrator", lines: string[], phaseId: number | null }
 *   | { type: "sfx", name: string }
 *   | { type: "stopVoice" }
 *   | { type: "request", name: "startShow" }
 *   | { type: "changeSettings", key: string, value: string | number | boolean }
 *   | { type: "clipUnavailable", reason: "text" | "skipped" | "exhausted" }
 *   | { type: "flagItem", modeId: string, pack: string, itemId: string, reason: "skip" | "flag" }} Effect
 * What the host page must do after an event. The host page does the effects in the order of the list.
 * - "say": play these lines in order. A line is the id of a clip.
 *   The host page has one voice queue. A "say" effect adds its lines to the end of the queue, so
 *   two lines never play at the same time. One result can have two "say" effects: their lines play
 *   in the order of the list.
 *   When phaseId is a number, a phase waits for the lines. The host page sends "narrationDone" with
 *   that phaseId when the last clip of the effect ends. When no clip of the effect can play, the
 *   host page sends "narrationDone" with "played" set to false, as soon as it knows that. The
 *   engine then holds the phase for the read time, so the host page does not need a timer of its
 *   own.
 *   When phaseId is null, no phase waits for the lines. The game continues while they play, and the
 *   host page sends nothing when they end. The lines of a later effect wait behind them in the
 *   queue. The engine gives such lines when a stage starts without a phase ("show/between",
 *   "show/final"). A mode gives them for a phase that must not wait for the voice.
 *   After a pause, the engine gives the "say" effect of the current phase again, if the phase
 *   still waits for it. It does not give a "say" effect with phaseId null again. A pause, a skip
 *   and each other "stopVoice" remove those lines, so the screen must show as text what they say.
 *   The clip ids have these forms: "show/<event>" for the lines of the engine, "<mode id>/<event>"
 *   for the lines of a mode, "nick/<avatar id>" for the nickname of a player, and
 *   "<pack>/<item id>/<part>" for a part of a pack item ("q", "a" or "fact").
 *   In the last mode of a show, the engine puts the line "show/last-mode" before the lines of the
 *   first phase of the mode, when the announcer speaks those lines.
 * - "stopVoice": stop the clip that plays now and empty the voice queue. The host page sends no
 *   "narrationDone" for the lines that it removes. The engine gives this effect for a pause, for a
 *   skip, for the end of a show, and when a phase ends before its clip. In the list, it comes
 *   before the "say" effects of the new phase.
 * - "request": the lead asks from the phone for something that only the host page can do.
 * - "changeSettings": apply the requested choice and publish a fresh "setSettings" snapshot.
 * - "clipUnavailable": tell the host there were no reserves to replace a failed clip.
 * - "flagItem": add this pack item to the list of flagged items. The host page keeps the list and
 *   can save it as a file. The reason is "skip" after "skipQuestion", and "flag" after "flagItem".
 *   A "skipQuestion" in the "scores" phase gives no such effect.
 */

/**
 * @typedef {Object} ModeContext
 * What the engine gives to a mode with each call.
 * @property {Seat[]} seats        All seats. A mode counts only the connected seats.
 * @property {Tone} tone
 * @property {Length} length
 * @property {boolean} answerGrace True for shows that allow last-second pick changes and delivery time.
 * @property {number} [cycles]     In a Mix, the number of questions to play per game.
 * @property {any[]} items         The pack items of this game of the mode.
 * @property {Phase | null} phase  The current phase. Null in the call to start.
 * @property {string | null} leadId The lead seat, for a mode that lets the lead end a phase.
 * @property {number} weight       The weight of the mode. A seat gets the points of a ModeStep
 *                                 multiplied by this number. A mode needs it to show the points
 *                                 that a seat gets, and to take no more points than a seat has.
 * @property {() => number} random A number from 0 to 1, not including 1, from the saved random source.
 *                                 A view function must not call it.
 */

/**
 * @typedef {{ type: "intent", seatId: string, kind: string, value: any }
 *   | { type: "media", status: "ready" | "failed" }
 *   | { type: "phaseEnd", reason: "timer" | "narration" | "silent" | "skip" }
 *   | { type: "seatsChanged" }} ModeEvent
 * What a mode can get.
 * - "intent": an input from a connected seat in the current phase. The value comes from a phone, so
 *   the mode must check its type and its range.
 * - "media": a playback result from the host for a mode with acceptsMedia.
 * - "phaseEnd": the timer of the phase ended ("timer"), the voice clip ended ("narration"), the clip
 *   could not play and the silent time passed ("silent"), or the host skipped the question ("skip").
 *   The mode must start a new phase or set "done". If it does not, the engine ends the mode.
 * - "seatsChanged": a seat left, went away or came back. The engine also sends it after a pause.
 */

/**
 * @typedef {Object} ModeStep
 * What a mode gives back. A mode must not change the data or the context that it gets.
 * @property {any} data                        The new private state of the mode.
 * @property {PhaseSpec} [phase]               Start this new phase. Without it, the phase stays.
 * @property {number} [endPhaseInMs]           Make the timer of the current phase end in this time,
 *                                             if that is sooner. Use it when all seats have answered.
 *                                             With 0, the phase ends at once, but not before its
 *                                             least time. A value that is not a number of 0 or more
 *                                             does nothing.
 * @property {Object<string, number>} [points] Points to add for each seat id, before the weight of the
 *                                             mode. A value can be negative.
 * @property {Effect[]} [effects]              Effects for the host page. A "say" effect here has the
 *                                             phaseId null: no phase waits for it, and a pause
 *                                             removes it (see the type Effect). Lines that a phase
 *                                             waits for go into PhaseSpec.say. Use PhaseSpec.say
 *                                             when the phase can wait for the lines.
 * @property {boolean} [lastScore]             No playable prompts remain after these scores.
 * @property {boolean} [done]                  True when the mode is complete.
 */

/**
 * @typedef {Object} ModeModule
 * One game mode. Each file in site/js/game/modes/ exports one of these as "mode".
 * @property {string} id                     For example "rapid-fire".
 * @property {string} title                  The name that the players see.
 * @property {string} [familyTitle]          The name that the players see in a game with the tone
 *                                           "family". Without it, the title is the same in all games.
 *                                           The views of the engine give the correct title.
 * @property {number} version                The version of the structure of the data of the mode
 *                                           (ModeStep.data). Make it higher when the structure
 *                                           changes. The engine keeps it in the state of the mode,
 *                                           and it does not load a saved game with a different
 *                                           version.
 * @property {number} minPlayers
 * @property {string[]} [retiredPhases] Saved phases that should finish on load via their timer transition.
 * @property {string} pack                   The name of the content pack.
 * @property {boolean} [acceptsMedia] Forward host playback results to this mode.
 * @property {(length: Length, queued?: any[]) => number} itemCount The number of items to deal.
 *   With a queue, a mode may request additional reserve items to replace unavailable clips.
 * @property {(ctx: ModeContext) => ModeStep} start
 * @property {(data: any, event: ModeEvent, ctx: ModeContext) => ModeStep} step
 * @property {(data: any, seats: Seat[]) => any} [betweenTurns]
 *   Discard private inputs as a Mix moves on, and when a seat leaves while this game is waiting.
 *   The returned data must still handle the phaseEnd event that starts the next question.
 * @property {(data: any, ctx: ModeContext) => any} currentItem
 *   The pack item that the players see now, or null when there is none (for example in the intro).
 *   The engine uses its "id" when the host skips or flags a question. Give the item also in the
 *   "scores" phase, so the host can flag it there.
 * @property {(data: any, ctx: ModeContext) => any} hostView
 *   The data that the big screen shows. It can hold all that the room can see.
 * @property {(data: any, ctx: ModeContext, seat: Seat) => any} seatView
 *   The data that the phone of this seat shows. It must not hold secrets of other seats or the
 *   correct answer before the reveal.
 */

/**
 * @typedef {Object} SeatInfo
 * A seat as the views show it.
 * @property {string} id
 * @property {string} name
 * @property {string} avatar
 * @property {number} score
 * @property {boolean} connected
 * @property {number} rank  The place of the seat. Seats with equal points share the rank.
 */

/**
 * @typedef {Object} Actions
 * What the host or the lead can do now. Each value is true when the engine accepts that event.
 * "start" is true when the connected seats can play one mode or more. The event "startShow" also
 * needs modes that the engine knows, and the minimum of the first mode.
 * @property {boolean} start
 * @property {boolean} pause
 * @property {boolean} resume
 * @property {boolean} skipQuestion
 * @property {boolean} skipMode
 * @property {boolean} nextMode
 * @property {boolean} flagItem
 */

/**
 * @typedef {Object} CommonView
 * The part of a view that is the same for the big screen and for all phones.
 * @property {"lobby" | "playing" | "between" | "final"} stage
 * @property {string} room
 * @property {Tone} tone
 * @property {boolean} paused
 * @property {boolean} held    True after a load of a saved game, until the host continues the game.
 *                             The game is then paused, and only the host screen can continue it.
 * @property {number} phaseId  The current phase id. A phone sends it back with each intent.
 * @property {{ id: number, name: string, totalMs: number | null, remainingMs: number | null, locked?: boolean } | null} phase
 *   The current phase. The times are null when the phase has no timer that the players must see.
 *   locked is true after the timer reaches zero while the host waits for picks in transit.
 *   A sender that compares views must ignore remainingMs, because each tick changes it.
 * @property {SeatInfo[]} seats
 * @property {string | null} leadId
 * @property {{ modes: { id: string, title: string }[], index: number, length: Length,
 *   lastIsFull: boolean, cycles?: number, mixTotal?: number, round?: number, rounds?: number, nextId?: string | null } | null} show
 *   For a Mix, round counts turns across all modes and rounds includes the remaining schedule.
 *   nextId is null after the last turn.
 * @property {{ id: string, title: string, minPlayers: number, ready: boolean } | null} next
 *   In the stage "between": the mode that comes next. "minPlayers" is the number of connected
 *   seats that the mode needs: its minimum, and 2 or more. "ready" is false while fewer seats
 *   are connected.
 * @property {{ id: string, title: string, length: Length, weight: number, view: any, reaction?: string } | null} mode
 *   The current mode with the view that the mode makes.
 */

/**
 * @typedef {CommonView & { actions: Actions }} HostView
 * The data for the big screen.
 */

/**
 * @typedef {CommonView & { seat: SeatInfo | null, can: Actions & { join: boolean }, settings?: LeadSettings }} SeatView
 * The data for one phone. "seat" is null when the game does not have the seat. "can" is all false
 * for a seat that is not the lead, but for "join": it is true when the game accepts a new seat now.
 * While the game is held after a load, "can.resume" is false also for the lead.
 * Only a connected lead sees settings, including before a second player joins.
 */

export {};
