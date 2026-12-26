// Keep the existing Quick profile so either phone page can prefill the same
// nickname. Room-specific seats and their reclaim tokens stay separate.
const KEY = "quick.profile";

function profile() {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) || "null");
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch {
    // Private browsing can block storage.
  }
  return {};
}

export function savedNickname() {
  const { name } = profile();
  return typeof name === "string" ? name : "";
}

/** An empty name forgets just the nickname. @param {string} name */
export function saveNickname(name) {
  const saved = profile();
  if (name) saved.name = name;
  else delete saved.name;
  try {
    if (Object.keys(saved).length) localStorage.setItem(KEY, JSON.stringify(saved));
    else localStorage.removeItem(KEY);
  } catch {
    // The phone can still join without local storage.
  }
}
