// The identity and masked key survive closing the editor in this tab only.
// Opening the editor, typing and choosing a playlist never contact Google.
import { html, useLayoutEffect, useRef, useState } from "../ui/lib.js";
import { createYouTubeClient, parseImportSource } from "./yt-api.js";

const client = createYouTubeClient();
let tabKey = "";
let tabClientId = "";
let tabRegion = "";

function summary({ tracks, skipped, blocked, duplicates, limited }) {
  const missing = tracks.filter((song) => !song.year).length;
  const other = skipped - blocked - duplicates;
  return [
    "Found " + tracks.length + (tracks.length === 1 ? " track." : " tracks."),
    blocked ? blocked + " blocked or unavailable." : "",
    duplicates ? duplicates + " repeated." : "",
    other ? other + " other entries skipped." : "",
    limited ? "Only the first 500 entries were checked." : "",
    missing ? "Fill in " + missing + (missing === 1 ? " missing year below." : " missing years below.") : "",
    tracks.length ? "Check the years before playing." : "",
  ].filter(Boolean).join(" ");
}

export function YouTubeImport({ catalog, onTracks, onDisconnect, busy, setBusy, dialog }) {
  const [consent, setConsent] = useState(false);
  const [source, setSource] = useState("");
  const [hasKey, setHasKey] = useState(Boolean(tabKey));
  const [clientId, setClientId] = useState(tabClientId);
  const [region, setRegion] = useState(tabRegion);
  const [lists, setLists] = useState([]);
  const [selected, setSelected] = useState("");
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState(false);
  const keyInput = useRef(null);
  const pending = useRef(null);
  const connected = client.connected();
  const ready = consent && !busy;
  const validRegion = !region || /^[A-Z]{2}$/.test(region);
  const canImport = ready && validRegion && (hasKey || connected);

  useLayoutEffect(() => () => {
    if (pending.current) {
      pending.current.abort();
      setBusy(false);
    }
  }, []);

  async function run(status, action) {
    if (busy || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setProblem(false);
    setMessage(status);
    try {
      await action(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) {
        setProblem(true);
        setMessage(error.message);
      }
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function add(value) {
    if (!canImport) return;
    const request = parseImportSource(value);
    if (!request || (request.likes && !connected)) {
      setProblem(true);
      setMessage(request?.likes ? "Connect YouTube first to import likes."
        : "Use a YouTube playlist or video link. For a radio mix, paste individual videos below.");
      return;
    }
    run("Checking video details and availability...", async (signal) => {
      const result = await client.importSongs(request, { apiKey: tabKey, catalog, region, signal });
      if (signal.aborted || dialog?.open === false) return;
      if (result.tracks.length) {
        onTracks(connected && onDisconnect ? result.tracks.map((row) => ({ ...row, youtubeAccount: true })) : result.tracks);
        if (value === source) setSource("");
      }
      setMessage(summary(result));
    });
  }

  function browse() {
    if (!ready) return;
    run(connected ? "Reading playlists..." : "Waiting for Google sign-in...", async (signal) => {
      if (!connected) {
        await client.connect(clientId);
        if (signal.aborted || dialog?.open === false) {
          await client.disconnect();
          return;
        }
        setMessage("Reading playlists...");
      }
      const choices = await client.playlists({ signal });
      if (signal.aborted) return;
      setLists(choices);
      setSelected(choices[0]?.id || "");
      setMessage(choices.length ? "Choose a playlist or import music from your likes."
        : "No playlists found. You can still import liked music or paste a link.");
    });
  }

  function forgetKey() {
    tabKey = "";
    if (keyInput.current) keyInput.current.value = "";
    setHasKey(false);
  }

  function disconnect() {
    run("Disconnecting...", async () => {
      const revoking = client.disconnect();
      setLists([]);
      setSelected("");
      setConsent(false);
      setSource("");
      tabClientId = "";
      setClientId("");
      forgetKey();
      onDisconnect?.();
      const revoked = await revoking;
      setProblem(!revoked);
      setMessage(revoked ? "YouTube disconnected." : "Disconnected here. Check access in your Google Account.");
    });
  }

  return html`
    <details class="yt-import">
      <summary>Import from YouTube <span>${connected ? "Connected" : "Optional"}</span></summary>
      <div class="yt-body">
        <p>Import up to 500 entries. Use a site-restricted key for a public or unlisted link, or connect for your own playlists and likes.</p>
        <label class="yt-agree">
          <input type="checkbox" id="yt-consent" checked=${consent} disabled=${busy}
            onChange=${(event) => setConsent(event.currentTarget.checked)} />
          <span>I have permission to play these videos and agree to the <a
            href="../privacy/" target="_blank" rel="noopener">privacy policy</a> and <a
            href="https://www.youtube.com/t/terms" target="_blank" rel="noopener">YouTube Terms</a>.</span>
        </label>
        <div class="yt-row">
          <label>Playlist or video link
            <input type="text" id="yt-link" value=${source} placeholder="Paste a YouTube link" disabled=${busy}
              maxLength="2048" autoComplete="off" spellcheck="false"
              onInput=${(event) => setSource(event.currentTarget.value)} />
          </label>
          <button type="button" class="btn btn-primary" id="yt-import-link"
            disabled=${!canImport || !source.trim()} onClick=${() => add(source)}>Import link</button>
        </div>
        <div class="yt-row">
          ${!connected ? html`
            <label>YouTube Data API key
              <input type="password" id="yt-key" ref=${keyInput} disabled=${busy} maxLength="256"
                autoComplete="off" spellcheck="false" placeholder=${hasKey ? "Key set for this tab" : "Optional with sign-in"}
                onInput=${(event) => {
                  tabKey = event.currentTarget.value.trim();
                  setHasKey(Boolean(tabKey));
                }} onBlur=${(event) => { event.currentTarget.value = ""; }} />
            </label>
            ${hasKey ? html`<button type="button" class="btn" disabled=${busy} onClick=${forgetKey}>Clear key</button>` : null}
          ` : null}
          <label class="yt-country">Country (optional)
            <input id="yt-region" value=${region} maxLength="2" placeholder="e.g. CA" autoComplete="off"
              disabled=${busy} spellcheck="false" aria-invalid=${!validRegion}
              onInput=${(event) => {
                tabRegion = event.currentTarget.value.trim().toUpperCase();
                setRegion(tabRegion);
              }} />
          </label>
        </div>
        ${!validRegion ? html`<p class="yt-error">Enter a two-letter country code or leave it empty.</p>` : null}
        ${connected ? html`
          ${lists.length ? html`
            <div class="yt-row">
              <label>Your playlists
                <select id="yt-playlists" value=${selected} disabled=${busy}
                  onChange=${(event) => setSelected(event.currentTarget.value)}>
                  ${lists.map(({ id, title }) => html`<option value=${id} key=${id}>${title}</option>`)}
                </select>
              </label>
              <button type="button" class="btn" id="yt-import-playlist" disabled=${!canImport || !selected}
                onClick=${() => add(selected)}>Import playlist</button>
            </div>
          ` : null}
          <div class="yt-actions">
            <button type="button" class="btn" disabled=${!ready} onClick=${browse}>
              ${lists.length ? "Refresh playlists" : "Show playlists"}
            </button>
            <button type="button" class="btn" id="yt-import-likes" disabled=${!canImport}
              onClick=${() => add("likes")}>Import liked music</button>
            <button type="button" class="btn" id="yt-disconnect" disabled=${busy} onClick=${disconnect}>Disconnect</button>
          </div>
        ` : html`
          <div class="yt-row">
            <label>Google OAuth client ID
              <input type="text" id="yt-client" value=${clientId} placeholder="For read-only sign-in" maxLength="256"
                autoComplete="off" spellcheck="false" disabled=${busy}
                onInput=${(event) => {
                  tabClientId = event.currentTarget.value.trim();
                  setClientId(tabClientId);
                }} />
            </label>
            <button type="button" id="yt-connect" class="btn" disabled=${!ready || !clientId}
              onClick=${browse}>Connect YouTube</button>
          </div>
        `}
        <p>${connected ? "Import liked music checks your liked videos for music. Disconnect to revoke access."
          : "Restrict the key to this site's HTTP referrer. Connecting shows playlist names on this screen. Keys and sign-in stay in this tab."}</p>
        ${message ? html`<p role="status" class=${problem ? "yt-error" : "yt-result"}>${message}</p>` : null}
      </div>
    </details>
  `;
}
