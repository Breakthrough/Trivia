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
