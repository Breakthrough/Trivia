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

export function savedAvatar() {
  const { avatar } = profile();
  return typeof avatar === "string" ? avatar : "";
}

/** Preserve the Quick avatar for legacy callers. @param {string} name */
export function saveNickname(name, avatar = undefined) {
  const saved = profile();
  if (name) saved.name = name;
  else delete saved.name;
  if (avatar !== undefined) {
    if (avatar) saved.avatar = avatar;
    else delete saved.avatar;
  }
  try {
    if (Object.keys(saved).length) localStorage.setItem(KEY, JSON.stringify(saved));
    else localStorage.removeItem(KEY);
  } catch {
    // The phone can still join without local storage.
  }
}
