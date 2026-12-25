// Room keys and message encryption for the links. The code uses WebCrypto only.
//
// What this protects, and what it does not protect:
// - The relay brokers are public. A person who subscribes to all topics can see the topic names
//   and the payloads of all users. The room keys make the topic name and the payload of a room
//   unreadable for that person.
// - A room code has only 160 000 values. A person who wants to read a room can try all codes.
//   The slow key derivation makes that take hours on one processor core, and much less on a
//   graphics card. Thus the encryption stops casual snooping only.
// - Each player in a room has the room code, so each player can read all messages of the room.
// - The encryption does not stop a replay of an old message. The session layer must number its
//   messages.
// Do not send data through a link that must stay secret.

import { isRoomCode } from "./codes.js";

/**
 * The number of PBKDF2 rounds. One derivation takes approximately 55 ms in Chromium on the
 * development PC (measured), and a phone is some times slower. To try all 160 000 room codes
 * takes approximately 2.4 hours on one core of that PC. More rounds make each player wait
 * longer when they join, and a room code stays easy to guess at any number of rounds.
 */
export const KDF_ITERATIONS = 200000;

/**
 * The fixed salt of the application. The number at the end is the version of the key
 * derivation. A change of this text separates the rooms of the new version from all old rooms.
 */
const KDF_SALT = "studio-live/room-keys/1";

/** The number of bytes in the nonce of AES-GCM. */
const NONCE_BYTES = 12;

/** The number of bytes in the authentication tag of AES-GCM. */
const TAG_BYTES = 16;

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

/**
 * The values that both ends of a room derive from the room code.
 * @typedef {Object} RoomKeys
 * @property {string} code The room code.
 * @property {string} topicId The opaque name of the room on the relay brokers: 32 hex digits.
 * @property {string} peerId The opaque id of the host at the WebRTC broker.
 * @property {CryptoKey} key The AES-GCM key of the room. The key cannot leave WebCrypto.
 */

/**
 * Returns WebCrypto, or throws when the page cannot use it.
 * @returns {SubtleCrypto}
 */
function subtle() {
  if (!globalThis.crypto || !globalThis.crypto.subtle) {
    throw new Error("WebCrypto is not available. The page must come from HTTPS or from 127.0.0.1.");
  }
  return globalThis.crypto.subtle;
}

/**
 * @param {ArrayBuffer} buffer
 * @returns {string} The bytes as hex digits.
 */
function toHex(buffer) {
  return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Derives the room keys from the room code.
 *
 * Step 1: PBKDF2-SHA-256 with the fixed salt makes a 256-bit secret. This step is slow.
 * Step 2: HKDF-SHA-256 splits the secret into three values that do not show each other:
 * the topic id, the peer id and the AES-GCM key.
 *
 * @param {string} code The room code. See codes.js.
 * @returns {Promise<RoomKeys>}
 */
export async function deriveRoomKeys(code) {
  if (!isRoomCode(code)) throw new Error("The room code is not correct.");
  const api = subtle();
  const password = await api.importKey("raw", encoder.encode(code), "PBKDF2", false, ["deriveBits"]);
  const secret = await api.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: encoder.encode(KDF_SALT), iterations: KDF_ITERATIONS },
    password,
    256,
  );
  const source = await api.importKey("raw", secret, "HKDF", false, ["deriveBits", "deriveKey"]);
  /** @param {string} label */
  const part = (label) => ({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: encoder.encode(label) });
  const topic = await api.deriveBits(part("topic"), source, 128);
  const peer = await api.deriveBits(part("peer"), source, 128);
  const key = await api.deriveKey(part("key"), source, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  // The id at the WebRTC broker must start with a letter or a digit.
  return { code, topicId: toHex(topic), peerId: "sl" + toHex(peer), key };
}

/**
 * Encrypts a JSON value with AES-GCM. Each call uses a new random nonce.
 * @param {CryptoKey} key The key of the room.
 * @param {unknown} value A value that JSON can hold.
 * @param {string} [context] A text that both ends know, for example the topic of the message.
 *   The other end can decrypt the message only with the same text.
 * @returns {Promise<Uint8Array>} The nonce, then the encrypted text with its tag.
 */
export async function encryptJson(key, value, context = "") {
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
  const sealed = await subtle().encrypt(
    { name: "AES-GCM", iv: nonce, additionalData: encoder.encode(context) },
    key,
    encoder.encode(JSON.stringify(value)),
  );
  const out = new Uint8Array(NONCE_BYTES + sealed.byteLength);
  out.set(nonce, 0);
  out.set(new Uint8Array(sealed), NONCE_BYTES);
  return out;
}

/**
 * Decrypts a message from encryptJson.
 * The promise fails when the key or the context is different, when the message was changed,
 * and when the contents are not JSON.
 * @param {CryptoKey} key The key of the room.
 * @param {Uint8Array} data The nonce, then the encrypted text with its tag.
 * @param {string} [context] The same text that the sender gave.
 * @returns {Promise<unknown>} The JSON value.
 */
export async function decryptJson(key, data, context = "") {
  if (data.byteLength < NONCE_BYTES + TAG_BYTES) throw new Error("The message is too short.");
  const opened = await subtle().decrypt(
    { name: "AES-GCM", iv: data.subarray(0, NONCE_BYTES), additionalData: encoder.encode(context) },
    key,
    data.subarray(NONCE_BYTES),
  );
  return JSON.parse(decoder.decode(opened));
}

/** The number of bytes that encryptJson adds to the UTF-8 text of the JSON value. */
export const SEAL_OVERHEAD_BYTES = NONCE_BYTES + TAG_BYTES;
