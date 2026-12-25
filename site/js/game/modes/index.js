// The list of mode modules. The host page gives this list to the engine.
// To add a mode, import its file and add it to the list.

import { mode as rapidFire } from "./rapid-fire.js";
import { mode as bluff } from "./bluff.js";

/** @type {import("../types.js").ModeModule[]} */
export const modes = [rapidFire, bluff];
