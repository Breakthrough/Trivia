// The public game uses the relay. The direct link is opt-in. Only local play uses
// the hub, including a page served over plain HTTP on the host's LAN address.
import { deriveRoomKeys } from "../shared/crypto.js";
import { makePeerName } from "./link.js";
import { RELAY_BROKERS, createRelayHost, createRelayLink } from "./relay-link.js";

const params = new URLSearchParams(location.search);
const hub = params.get("hub") === "1" || (!crypto.subtle && location.protocol === "http:");
const rtc = !hub && params.get("rtc") === "1";

/** The browser can deny access to localStorage itself. The session also handles failed writes. */
export function browserStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Create one phone link for each path. A reload gives the phone a new page name. */
export async function makeLinks(code) {
  const name = makePeerName();
  if (hub) {
    const { createHubLink } = await import("./hub-link.js");
    return [createHubLink({ code, name })];
  }
  const keys = await deriveRoomKeys(code);
  const links = [createRelayLink({ keys, name })];
  if (rtc) {
    const { createRtcLink } = await import("./rtc-link.js");
    links.unshift(createRtcLink({ hostPeerId: keys.peerId, name }));
  }
  return links;
}

/** Ask both public brokers in parallel before using a new code. A reply from either
 * host link means that the code is taken. The local hub checks the code on open. */
async function probeRelay(keys) {
  const probes = RELAY_BROKERS.map((broker) => createRelayLink({ keys, name: makePeerName(), brokers: [broker] }));
  let timer;
  try {
    return await new Promise((resolve) => {
      timer = setTimeout(() => resolve(false), 3500);
      for (const probe of probes) {
        probe.onState((state) => {
          if (state === "open") resolve(true);
        });
        probe.open();
      }
    });
  } finally {
    clearTimeout(timer);
    for (const probe of probes) probe.close();
  }
}

/** Share the key derivation between the free-code check and the host links. */
export function hostTransports() {
  let keys;
  return {
    probe: hub ? undefined : async (code) => {
      keys = await deriveRoomKeys(code);
      return probeRelay(keys);
    },
    async makeHosts({ code, token, onIdTaken }) {
      if (hub) {
        const { createHubHost } = await import("./hub-link.js");
        return [createHubHost({ code, token, onIdTaken })];
      }
      if (keys?.code !== code) keys = await deriveRoomKeys(code);
      const hosts = [createRelayHost({ keys })];
      if (rtc) {
        const { createRtcHost } = await import("./rtc-link.js");
        hosts.unshift(createRtcHost({ peerId: keys.peerId, token, onIdTaken }));
      }
      return hosts;
    },
  };
}
