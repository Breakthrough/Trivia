// Small tools to make parts of a page. All text goes in as text, never as HTML.

import { AVATARS } from "../shared/avatars.js";

/**
 * Makes an element.
 * @param {string} tag The tag name, with optional classes, for example "p.big.muted".
 * @param {Object<string, any> | null} [props] Properties of the element. A key that starts with
 *   "on" adds a listener. A key that has a "-" sets an attribute.
 * @param {...any} children Elements and texts. The function skips null, undefined and false.
 * @returns {HTMLElement}
 */
export function el(tag, props, ...children) {
  const [name, ...classes] = tag.split(".");
  const element = document.createElement(name);
  if (classes.length) element.className = classes.join(" ");
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null) continue;
    if (key.startsWith("on")) element.addEventListener(key.slice(2), value);
    else if (key.includes("-")) element.setAttribute(key, String(value));
    else /** @type {any} */ (element)[key] = value;
  }
  append(element, children);
  return element;
}

/**
 * @param {Element} parent
 * @param {any[]} children
 */
export function append(parent, children) {
  for (const child of children) {
    if (Array.isArray(child)) append(parent, child);
    else if (child !== null && child !== undefined && child !== false) parent.append(child);
  }
}

/**
 * @param {string} id The id of an avatar.
 * @returns {import("../shared/avatars.js").Avatar}
 */
export function avatarOf(id) {
  return AVATARS.find((avatar) => avatar.id === id) || AVATARS[0];
}

/**
 * Gives an element the colour of an avatar, as the CSS variable "--c".
 * @template {HTMLElement} T
 * @param {T} element
 * @param {string} avatarId
 * @returns {T}
 */
export function paint(element, avatarId) {
  element.style.setProperty("--c", avatarOf(avatarId).color);
  return element;
}

/**
 * A player: a dot with the colour of the avatar, then the name.
 * @param {{ name: string, avatar: string }} seat
 * @param {...any} extra Elements and texts after the name.
 * @returns {HTMLElement}
 */
export function playerTag(seat, ...extra) {
  return paint(el("span.player", null, el("span.dot", { "aria-hidden": "true" }), el("span.name", { textContent: seat.name }), ...extra), seat.avatar);
}

/**
 * Stops the screen of the device from sleeping, where the browser can do that.
 */
export function keepAwake() {
  /** @type {any} */
  let lock = null;
  const request = async () => {
    const api = /** @type {any} */ (navigator).wakeLock;
    if (!api || document.visibilityState !== "visible" || (lock && !lock.released)) return;
    try {
      lock = await api.request("screen");
    } catch (error) {
      // The browser can refuse, for example when the battery is low.
    }
  };
  // Some browsers give a lock only after a touch or a click.
  document.addEventListener("visibilitychange", request);
  document.addEventListener("click", request);
  request();
}
