/** The browser can deny access to localStorage itself. The session also handles failed writes. */
export function browserStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
