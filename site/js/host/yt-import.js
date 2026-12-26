// The identity and masked key survive closing the editor in this tab only.
// Opening the editor, typing and choosing a playlist never contact Google.
// Optional public OAuth client ID comes from host HTML meta or opt-in host entry.
import { html, useEffect, useLayoutEffect, useRef, useState } from "../ui/lib.js";
import {
  configuredClientId,
  createYouTubeClient,
  inspectImportSource,
  publicTracks,
  readRememberedClientId,
  sanitizeClientId,
  writeRememberedClientId,
} from "./yt-api.js";
import { YouTubeDock } from "./youtube.js";

const client = createYouTubeClient();
// Revocation can outlive the editor that started it. A reopened editor must
// also wait before asking Google for a new token for the same account.
let revoking = null;
function disconnectClient() {
  revoking ??= client.disconnect().finally(() => { revoking = null; });
  return revoking;
}

function publicImport(row) {
  return { ...row, publicUntil: Date.now() + 30 * 86400000 };
}
let tabKey = "";
let tabClientId = "";
let tabRememberClient = null;
let tabRegion = "";
let tabLists = [];
let tabSelected = "";
let tabListSession = 0;
const PAGE_SIZE = 25;

function summary({ tracks, skipped, blocked, duplicates, limited, nonMusic = 0, likes = false }, guessMode) {
  const missing = tracks.filter((song) => !song.year).length;
  const other = Math.max(0, skipped - blocked - duplicates - nonMusic);
  const parts = [
    likes
      ? "Checked YouTube Likes for music (approximate Liked Music): found " + tracks.length + (tracks.length === 1 ? " track." : " tracks.")
      : "Found " + tracks.length + (tracks.length === 1 ? " track." : " tracks."),
    nonMusic ? nonMusic + (nonMusic === 1 ? " non-music like skipped." : " non-music likes skipped.") : "",
    blocked ? blocked + " blocked or unavailable." : "",
    duplicates ? duplicates + " repeated." : "",
    other ? other + (other === 1 ? " other entry skipped." : " other entries skipped.") : "",
    limited ? (tracks.length + skipped >= 500
      ? "Only the first 500 entries were checked."
      : "Stopped at the safe paging limit for this sparse list.") : "",
  ];
  if (tracks.length) {
    if (missing && guessMode === "title") {
      parts.push("Review titles below. Release years are not needed for Title.");
    } else if (missing) {
      parts.push(missing + (missing === 1
        ? " track has no release year yet (needed for Year or Both; Title can play without it)."
        : " tracks have no release year yet (needed for Year or Both; Title can play without them)."));
    } else {
      parts.push(guessMode === "title" ? "Review titles before playing." : "Review credits and years before playing.");
    }
  } else if (likes) {
    parts.push("No embeddable music videos matched in the checked YouTube Likes.");
  }
  return parts.filter(Boolean).join(" ");
}

function sourceIssueMessage(reason) {
  if (reason === "radio") {
    return "Radio mixes change automatically and cannot be imported. Paste individual video links below.";
  }
  if (reason === "watch-later") {
    return "Watch Later is private and unavailable through the YouTube API. Copy individual video links or move songs to a playlist.";
  }
  if (reason === "album-browse") {
    return "Album browse links cannot be imported directly. Use the album's shareable playlist link instead.";
  }
  if (reason === "likes") {
    return "Liked playlists are private. Connect YouTube above to import music from your YouTube Likes, or copy song rows below.";
  }
  if (reason === "multiple") {
    return "Paste one playlist or video link here, or use Paste songs below for multiple links.";
  }
  return "Use a YouTube playlist or video link. For a radio mix, paste individual videos below.";
}

export function YouTubeImport({ catalog, onTracks, onDisconnect, busy, setBusy, dialog, guessMode }) {
  const siteClientId = configuredClientId();
  if (tabRememberClient === null) {
    const saved = readRememberedClientId();
    tabRememberClient = Boolean(saved);
    if (saved && !tabClientId) tabClientId = saved;
  }
  const initialSession = client.session();
  if (initialSession === 0 || tabListSession !== initialSession) {
    tabLists = [];
    tabSelected = "";
    tabListSession = initialSession;
  }

  const [consent, setConsent] = useState(false);
  const [source, setSource] = useState("");
  const [hasKey, setHasKey] = useState(Boolean(tabKey));
  const [clientInput, setClientInput] = useState(tabClientId);
  const [rememberClient, setRememberClient] = useState(tabRememberClient);
  const [region, setRegion] = useState(tabRegion);
  const [lists, setLists] = useState(tabLists);
  const [selected, setSelected] = useState(tabSelected);
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState(false);
  const [more, setMore] = useState([]);
  const [signingIn, setSigningIn] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [popupHelp, setPopupHelp] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(
    Boolean(tabKey) || (Boolean(tabRegion) && !/^[A-Z]{2}$/.test(tabRegion)) || (Boolean(siteClientId) && Boolean(tabClientId))
  );
  const [, setAuthTick] = useState(0);

  const reader = useRef(null);
  const keyInput = useRef(null);
  const pending = useRef(null);
  const opRef = useRef(0);
  const mountedRef = useRef(true);

  const connected = client.connected();
  const expired = client.expired();
  const currentSession = client.session();
  const visibleLists = connected && currentSession && tabListSession === currentSession ? lists : [];
  const cleanCustomClientId = sanitizeClientId(clientInput);
  const clientIdInvalid = Boolean(clientInput.trim()) && !cleanCustomClientId;
  const activeClientId = cleanCustomClientId || siteClientId;
  const ready = consent && !busy;
  const validRegion = !region || /^[A-Z]{2}$/.test(region);
  const simple = !hasKey && !connected;
  const canImport = ready && (simple || validRegion);

  function clearAccountUi() {
    tabLists = [];
    tabSelected = "";
    tabListSession = 0;
    setLists([]);
    setSelected("");
    setMore([]);
    setPopupHelp(false);
  }

  useLayoutEffect(() => {
    mountedRef.current = true;
    const onClose = () => {
      opRef.current++;
      if (pending.current) {
        pending.current.abort();
        pending.current = null;
        setBusy(false);
      }
    };
    dialog?.addEventListener?.("close", onClose);
    return () => {
      mountedRef.current = false;
      dialog?.removeEventListener?.("close", onClose);
      onClose();
    };
  }, [dialog]);

  // Detect passive token expiry when the host returns to this tab.
  useEffect(() => {
    if (!connected) return;
    const check = () => {
      if (!client.connected() && mountedRef.current) {
        clearAccountUi();
        setAuthTick((n) => n + 1);
      }
    };
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [connected]);

  async function run(status, action, { mode = "task", force = false } = {}) {
    if (!force && (busy || pending.current)) return;
    if (force && pending.current) {
      pending.current.abort();
      pending.current = null;
    }
    const op = ++opRef.current;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setSigningIn(mode === "auth");
    setDisconnecting(mode === "disconnect");
    setProblem(false);
    setPopupHelp(false);
    setMessage(status);
    try {
      await action(controller.signal, op);
    } catch (error) {
      if (!mountedRef.current || opRef.current !== op || dialog?.open === false) return;
      if (controller.signal.aborted && error?.code !== "cancelled") return;
      if (error?.code === "expired") clearAccountUi();
      if (["popup_blocked", "popup_closed", "popup_timeout", "interaction_required"].includes(error?.code)) {
        setPopupHelp(true);
      }
      setProblem(true);
      setMessage(error?.message || "YouTube request failed.");
    } finally {
      if (pending.current === controller) pending.current = null;
      if (mountedRef.current && opRef.current === op) {
        setSigningIn(false);
        setDisconnecting(false);
        setBusy(false);
      }
    }
  }

  function cancelPending() {
    if (!pending.current) return;
    const wasAuth = signingIn;
    opRef.current++;
    pending.current.abort();
    pending.current = null;
    setSigningIn(false);
    setDisconnecting(false);
    setBusy(false);
    setProblem(false);
    setPopupHelp(wasAuth);
    setMessage(wasAuth
      ? "Sign-in cancelled. Allow pop-ups and try again, or click Choose account."
      : "Import cancelled.");
  }

  async function publicEntries(request, signal) {
    if (!request.listId) return [request];
    const slot = reader.current;
    if (!slot) throw new Error("Could not open the playlist reader. Close and reopen Songs & audio and try again.");
    let dock;
    const cancel = () => {
      YouTubeDock.cancelPending(slot);
      dock?.destroy();
      slot.hidden = true;
    };
    signal.addEventListener("abort", cancel, { once: true });
    try {
      slot.hidden = false;
      slot.scrollIntoView({ block: "center" });
      try {
        dock = await YouTubeDock.create(slot, { width: 480, height: 270, volume: 0, loadTimeoutMs: 10000 });
      } catch (error) {
        if (signal.aborted) return [];
        if (/already/i.test(error?.message || "")) {
          throw new Error("Another YouTube player or preview is open. Stop background music in Sound & music or end the preview, then retry.");
        }
        throw new Error("Could not load YouTube to read that public playlist. Check your connection and try again, or paste individual rows below.");
      }
      if (signal.aborted) return [];
      slot.scrollIntoView({ block: "center" });
      let ids;
      try {
        ids = await dock.readPlaylistIds(request.listId, signal);
      } catch (error) {
        if (signal.aborted) return [];
        if (/visible/i.test(error?.message || "")) {
          throw new Error("Keep the playlist reader visible on screen and try again.");
        }
        throw new Error("YouTube did not share that playlist. Stop any open video or preview and retry, or paste individual rows below.");
      }
      if (signal.aborted) return [];
      if (!ids.length) {
        throw new Error("YouTube did not share any public videos from that playlist. If it is private or unlisted, connect YouTube or add an API key, or paste individual rows below.");
      }
      return ids.slice(0, 500).map((videoId) => ({ videoId }));
    } finally {
      signal.removeEventListener("abort", cancel);
      dock?.destroy();
      if (!signal.aborted) slot.hidden = true;
    }
  }

  async function readPublic(entries, signal, op) {
    if (signal.aborted) return;
    const result = await publicTracks(entries.slice(0, PAGE_SIZE), {
      catalog, signal, progress: (n, count) => {
        if (mountedRef.current && opRef.current === op) setMessage("Checked " + n + " of " + count + " titles...");
      },
    });
    if (signal.aborted || !mountedRef.current || opRef.current !== op || dialog?.open === false) return;
    setMore(result.limited ? [] : entries.slice(PAGE_SIZE));
    if (result.tracks.length) onTracks(result.tracks.map(publicImport));
    setProblem(!result.tracks.length);
    if (!result.tracks.length) {
      const reason = result.limited
        ? "YouTube's request limit was reached. Try again later."
        : result.networkErrors && result.networkErrors >= result.attempted
          ? "Could not reach YouTube. Check your connection and try again."
          : result.invalidResponses && result.invalidResponses + result.networkErrors >= result.attempted
            ? "YouTube returned an unexpected response. Check your connection and try again."
            : result.forbidden && result.forbidden >= result.attempted
              ? "YouTube denied public metadata for these videos (403). Connect YouTube or paste song rows below."
              : "No public titles found. These videos may be private or unavailable. Connect YouTube or paste individual song rows below.";
      setMessage(reason);
      return;
    }
    const missing = result.tracks.filter((track) => !track.year).length;
    const yearNote = !missing ? ""
      : guessMode === "title" ? "Release years are not needed for Title. "
      : missing + (missing === 1
        ? " track has no release year yet (needed for Year or Both; Title can play without it). "
        : " tracks have no release year yet (needed for Year or Both; Title can play without them). ");
    setMessage("Read " + result.tracks.length + (result.tracks.length === 1 ? " title. " : " titles. ")
      + (result.skipped ? result.skipped + " unavailable. " : "")
      + yearNote
      + (result.limited ? "YouTube's request limit was reached. Try again later."
        : "Check credits and use Check playable to preview."));
  }

  function add(value, { requireAuth = false } = {}) {
    if (!canImport) return;
    const { source: request, reason } = inspectImportSource(value);
    if (!request) {
      setProblem(true);
      setMessage(sourceIssueMessage(reason));
      return;
    }
    const live = client.connected();
    if ((request.likes || requireAuth) && !live) {
      if (client.expired()) clearAccountUi();
      setProblem(true);
      setMessage(client.expired()
        ? "YouTube sign-in expired. Reconnect or disconnect above."
        : request.likes
          ? "Liked videos and Liked Music (LM) are private. Connect YouTube above to import music from your YouTube Likes, or copy song rows into Paste songs below."
          : "Connect YouTube above to read your account playlists.");
      return;
    }
    setMore([]);
    if (!hasKey && !live) {
      run("Reading public playlist titles...", async (signal, op) => {
        const entries = await publicEntries(request, signal);
        if (signal.aborted || !entries.length) return;
        await readPublic(entries, signal, op);
      });
      return;
    }
    const sessionId = live ? client.session() : 0;
    const status = request.likes
      ? "Checking YouTube Likes for music (approximate Liked Music)..."
      : "Checking video details and availability...";
    run(status, async (signal, op) => {
      const result = await client.importSongs(request, {
        apiKey: live ? "" : tabKey,
        catalog,
        region,
        signal,
        requireAuth: requireAuth || live,
      });
      if (signal.aborted || !mountedRef.current || opRef.current !== op || dialog?.open === false) return;
      if (live && client.session() !== sessionId) return;
      if (result.tracks.length) {
        onTracks(live ? result.tracks.map((row) => ({ ...row, youtubeAccount: true })) : result.tracks.map(publicImport));
        if (value === source) setSource("");
      }
      setProblem(!result.tracks.length);
      setMessage(summary(result, guessMode));
    });
  }

  // The public import checkbox never loads Google Identity Services. Only an
  // explicit sign-in action may start loading the script or opening a popup.
  function connectAccount(prompt = "", switching = false) {
    if (!ready || pending.current || !activeClientId || clientIdInvalid) return;
    const previous = switching ? disconnectClient() : revoking;
    if (switching || client.expired()) {
      clearAccountUi();
      onDisconnect?.();
    }
    const status = prompt === "select_account"
      ? "Choose a Google account in the pop-up..."
      : "Waiting for Google sign-in...";
    run(previous ? "Disconnecting the previous account..." : status, async (signal, op) => {
      if (previous) {
        const revoked = await previous;
        if (signal.aborted || !mountedRef.current || opRef.current !== op || dialog?.open === false) return;
        if (!revoked) {
          setProblem(true);
          setMessage("Disconnected here. Check access in your Google Account before signing in again.");
          return;
        }
        if (navigator.userActivation?.isActive === false) {
          setMessage("Disconnected. Click Choose account to continue.");
          return;
        }
        setMessage(status);
      }
      await client.connect(activeClientId, { prompt, signal });
      if (signal.aborted || !mountedRef.current || opRef.current !== op || dialog?.open === false) {
        if (client.connected()) await disconnectClient();
        return;
      }
      setSigningIn(false);
      setMessage("Reading playlists...");
      const sessionId = client.session();
      const choices = await client.playlists({ signal });
      if (signal.aborted || !mountedRef.current || opRef.current !== op || dialog?.open === false || client.session() !== sessionId) return;
      tabLists = choices;
      tabSelected = choices[0]?.id || "";
      tabListSession = sessionId;
      setLists(choices);
      setSelected(tabSelected);
      setMessage(choices.length
        ? "Connected. Choose a playlist, import music from YouTube Likes, or paste a link."
        : "Connected, but no playlists were found. You can import music from YouTube Likes or paste a link.");
    }, { mode: "auth" });
  }

  function browse() {
    if (!ready) return;
    if (!client.connected()) {
      connectAccount("");
      return;
    }
    const sessionId = client.session();
    run("Reading playlists...", async (signal, op) => {
      const choices = await client.playlists({ signal });
      if (signal.aborted || !mountedRef.current || opRef.current !== op || dialog?.open === false || client.session() !== sessionId) return;
      tabLists = choices;
      tabSelected = choices[0]?.id || "";
      tabListSession = sessionId;
      setLists(choices);
      setSelected(tabSelected);
      setMessage(choices.length
        ? "Choose a playlist or import music from YouTube Likes."
        : "No playlists found. You can still import music from YouTube Likes or paste a link.");
    });
  }

  function forgetKey() {
    tabKey = "";
    if (keyInput.current) keyInput.current.value = "";
    setHasKey(false);
  }

  function updateClientInput(raw) {
    const clean = sanitizeClientId(raw);
    tabClientId = raw.trim();
    setClientInput(raw);
    if (rememberClient) writeRememberedClientId(clean, true);
  }

  function toggleRememberClient(checked) {
    if (checked) {
      const saved = writeRememberedClientId(cleanCustomClientId, true);
      if (!saved) {
        tabRememberClient = false;
        setRememberClient(false);
        setProblem(true);
        setMessage("Browser storage is unavailable. Your client ID stays in this tab only.");
        return;
      }
      tabRememberClient = true;
      setRememberClient(true);
    } else {
      tabRememberClient = false;
      setRememberClient(false);
      writeRememberedClientId("", false);
    }
  }

  function clearCustomClient() {
    tabClientId = "";
    tabRememberClient = false;
    setClientInput("");
    setRememberClient(false);
    writeRememberedClientId("", false);
  }

  function disconnect() {
    if (disconnecting) return;
    run("Disconnecting...", async (_signal, op) => {
      const pendingRevoke = disconnectClient();
      clearAccountUi();
      setConsent(false);
      setSource("");
      if (!rememberClient) {
        tabClientId = "";
        setClientInput("");
      }
      forgetKey();
      onDisconnect?.();
      const revoked = await pendingRevoke;
      if (!mountedRef.current || opRef.current !== op || dialog?.open === false) return;
      setProblem(!revoked);
      setMessage(revoked ? "YouTube disconnected." : "Disconnected here. Check access in your Google Account.");
    }, { mode: "disconnect", force: true });
  }

  function renderClientIdControls(override) {
    return html`
      <div class="yt-client-config">
        <div class="yt-row">
          <label>${override ? "Custom Google OAuth client ID (optional override)" : "Google OAuth client ID"}
            <input type="text" id="yt-client" value=${clientInput}
              placeholder=${override ? "Leave empty to use site client ID" : "Enter a public web OAuth client ID"}
              maxLength="256" autoComplete="off" spellcheck="false" disabled=${busy}
              aria-invalid=${String(clientIdInvalid)}
              onInput=${(event) => updateClientInput(event.currentTarget.value)} />
          </label>
          ${clientInput ? html`<button type="button" class="btn" disabled=${busy} onClick=${clearCustomClient}>Clear ID</button>` : null}
        </div>
        ${clientIdInvalid ? html`<p class="yt-error">Enter a valid Google OAuth client ID without spaces or placeholders.</p>` : null}
        <label class="yt-check">
          <input type="checkbox" id="yt-remember-client" checked=${rememberClient} disabled=${busy}
            onChange=${(event) => toggleRememberClient(event.currentTarget.checked)} />
          <span>Remember this public client ID on this device (optional)</span>
        </label>
      </div>
    `;
  }

  return html`
    <details class="yt-import">
      <summary>Import from YouTube <span>${connected ? "Connected" : expired ? "Expired" : hasKey ? "API key" : "Public or sign-in"}</span></summary>
      <div class="yt-body">
        <label class="yt-agree">
          <input type="checkbox" id="yt-consent" checked=${consent} disabled=${busy}
            onChange=${(event) => setConsent(event.currentTarget.checked)} />
          <span>I have permission to play these videos and agree to the <a
            href="../privacy/" target="_blank" rel="noopener">privacy policy</a> and <a
            href="https://www.youtube.com/t/terms" target="_blank" rel="noopener">YouTube Terms</a>.</span>
        </label>

        <div class=${"yt-account" + (connected ? " is-connected" : expired ? " is-expired" : "")}>
          <div class="yt-account-head">
            <strong>${connected ? "YouTube connected" : expired ? "YouTube sign-in expired" : "Connect YouTube account"}</strong>
            <span class="yt-badge">${connected ? "Read-only" : expired ? "Reconnect needed" : siteClientId ? "Ready" : "Optional"}</span>
          </div>
          ${connected ? html`
            ${visibleLists.length ? html`
              <div class="yt-row">
                <label>Your playlists
                  <select id="yt-playlists" value=${selected} disabled=${busy}
                    onChange=${(event) => {
                      tabSelected = event.currentTarget.value;
                      setSelected(tabSelected);
                    }}>
                    ${visibleLists.map(({ id, title }) => html`<option value=${id} key=${id}>${title}</option>`)}
                  </select>
                </label>
                <button type="button" class="btn btn-primary" id="yt-import-playlist" disabled=${!canImport || !selected}
                  onClick=${() => add(selected, { requireAuth: true })}>Import playlist</button>
              </div>
            ` : null}
            <div class="yt-actions">
              <button type="button" class="btn" id="yt-refresh-playlists" disabled=${!ready} onClick=${browse}>
                ${visibleLists.length ? "Refresh playlists" : "Show playlists"}
              </button>
              <button type="button" class="btn" id="yt-import-likes" disabled=${!canImport}
                onClick=${() => add("likes", { requireAuth: true })}>Music from YouTube Likes</button>
              ${activeClientId ? html`<button type="button" class="btn" id="yt-switch-account"
                disabled=${!ready || clientIdInvalid} onClick=${() => connectAccount("select_account", true)}>Choose account</button>` : null}
              <button type="button" class="btn" id="yt-disconnect" disabled=${disconnecting}
                onClick=${disconnect}>Disconnect</button>
            </div>
            <p class="yt-note">Music from YouTube Likes approximates YouTube Music Liked Music (LM) by checking up to 500 YouTube Likes for music videos and Topic tracks. Access stays in memory in this tab only.</p>
          ` : html`
            <p class="yt-note">${expired
              ? "Your temporary token expired. Reconnect or disconnect to clear previously imported account tracks from this game."
              : "Sign in with read-only access to import your playlists (up to 500 tracks) or approximate Liked Music from your YouTube Likes."}</p>
            ${!siteClientId ? renderClientIdControls(false) : null}
            <div class="yt-actions">
              <button type="button" id="yt-connect" class="btn btn-primary"
                disabled=${!ready || !activeClientId || clientIdInvalid}
                onClick=${() => connectAccount("")}>${expired ? "Reconnect YouTube" : "Connect YouTube"}</button>
              <button type="button" id="yt-choose-account" class="btn"
                disabled=${!ready || !activeClientId || clientIdInvalid}
                onClick=${() => connectAccount("select_account")}>Choose account</button>
              ${signingIn ? html`<button type="button" id="yt-cancel-auth" class="btn"
                onClick=${cancelPending}>Cancel sign-in</button>` : null}
              ${expired ? html`<button type="button" class="btn" id="yt-disconnect" disabled=${disconnecting}
                onClick=${disconnect}>Disconnect</button>` : null}
            </div>
            ${!consent && activeClientId && !clientIdInvalid ? html`<p class="yt-note">Check the permission box above to enable sign-in and link import.</p>` : null}
            ${popupHelp ? html`<p class="yt-note yt-recovery">If the Google pop-up was blocked or closed, allow pop-ups for this site and click Connect YouTube or Choose account again.</p>` : null}
          `}
        </div>

        <div class="yt-link-box">
          <p class="yt-note">${simple
            ? "Or paste a public playlist or video link (25 titles at a time, no key needed). Matching catalog songs get years; Title mode plays without dates."
            : "Or paste a playlist or video link to check up to 500 entries for availability and release details."}</p>
          <div class="yt-row">
            <label>Playlist or video link
              <input type="text" id="yt-link" value=${source} placeholder="Paste a YouTube link" disabled=${busy}
                maxLength="2048" autoComplete="off" spellcheck="false"
                onInput=${(event) => {
                  setSource(event.currentTarget.value);
                  setMore([]);
                  setMessage("");
                }} />
            </label>
            <button type="button" class="btn btn-primary" id="yt-import-link"
              disabled=${!canImport || !source.trim()} onClick=${() => add(source)}>Import link</button>
            ${simple && more.length ? html`<button type="button" id="yt-more" class="btn" disabled=${!canImport}
              onClick=${() => run("Reading more titles...", (signal, op) => readPublic(more, signal, op))}>
              Import next ${Math.min(more.length, PAGE_SIZE)}</button>` : null}
            ${busy && !signingIn && !disconnecting ? html`<button type="button" id="yt-cancel-import" class="btn"
              onClick=${cancelPending}>Cancel</button>` : null}
          </div>
        </div>

        <div id="playlist-reader" ref=${reader} hidden></div>
        ${message ? html`<p role="status" class=${problem ? "yt-error" : "yt-result"}>${message}</p>` : null}

        <details class="yt-advanced" open=${advancedOpen}
          onToggle=${(event) => setAdvancedOpen(event.currentTarget.open)}>
          <summary>API key, country &amp; OAuth options</summary>
          <div class="yt-row">
            ${!connected ? html`
              <label>YouTube Data API key (optional)
                <input type="password" id="yt-key" ref=${keyInput} disabled=${busy} maxLength="256"
                  autoComplete="off" spellcheck="false" placeholder=${hasKey ? "Key set for this tab" : "For public or unlisted lists"}
                  onInput=${(event) => {
                    tabKey = event.currentTarget.value.trim();
                    setHasKey(Boolean(tabKey));
                  }} onBlur=${(event) => { event.currentTarget.value = ""; }} />
              </label>
              ${hasKey ? html`<button type="button" class="btn" disabled=${busy} onClick=${forgetKey}>Clear key</button>` : null}
            ` : null}
            <label class="yt-country">Country (optional)
              <input id="yt-region" value=${region} maxLength="2" placeholder="e.g. CA" autoComplete="off"
                disabled=${busy} spellcheck="false" aria-invalid=${String(!validRegion)}
                onInput=${(event) => {
                  tabRegion = event.currentTarget.value.trim().toUpperCase();
                  setRegion(tabRegion);
                }} />
            </label>
          </div>
          ${!validRegion ? html`<p class="yt-error">Enter a two-letter country code or leave it empty.</p>` : null}
          ${siteClientId && !connected ? html`
            <p class="yt-note">A site Google OAuth client ID is configured on this host page.</p>
            ${renderClientIdControls(true)}
          ` : null}
          <p class="yt-note">${connected
            ? "Country filters availability locally. Disconnect revokes your temporary access token and removes imported account tracks."
            : "Restrict any developer API key to this site's HTTP referrer and YouTube Data API v3. Access tokens and API keys stay in tab memory only."}</p>
        </details>
      </div>
    </details>
  `;
}
