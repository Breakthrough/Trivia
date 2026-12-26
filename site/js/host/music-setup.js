import { TITLE_LIMIT, ARTIST_LIMIT } from "./credit-limits.js";
import { LAST_YEAR } from "../game/release-year.js";
import { loadPack } from "../game/content.js";
import { eligibleSongs, mixes, mixFor } from "../game/music-mixes.js";
import { genresById } from "../game/song-genres.js";
import { TRACK_COUNTS } from "../game/modes/music-year.js";
import { html, render, useEffect, useMemo, useRef, useState } from "../ui/lib.js";
import { catalogPlayableVideos } from "./catalog-credits.js";
import { editableSongLines, parseSongs } from "./playlist.js";
import { readLocalSong } from "./local-songs.js";
import { matchLibrary, scanFolder } from "./mix-library.js";
import { libraryPool } from "./library-mixes.js";
import { linkedSongs } from "./linked-songs.js";
import { MixPicker } from "../ui/mix-picker.js";
import { clearSongs, recentSongs, rememberSongs, savedLibrary, savedPicks, saveLibrary, savePicks, songKey } from "./song-library.js";

// Show the same number of distinct songs the host will actually deal.
function playableSongs(rows, guessMode) {
  const seen = new Set();
  return eligibleSongs(rows.filter(row => row.file || row.videoId), guessMode).filter((row) => {
    const key = songKey(row);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function customTracks(rows, files) {
  return rows.map(({ file, ...track }, i) => ({
    ...track, id: "custom-" + (i + 1), tone: "family", year: Number(track.year) || null,
    ...(file ? { fileKey: "audio-" + files.findIndex((row) => row.file === file) } : {}),
  }));
}

// "text" represents an empty selection on the wire.
function playbackSource(tracks) {
  if (tracks.some((track) => track.videoId)) return "videos";
  return tracks.some((track) => track.fileKey || track.file) ? "files" : "text";
}

export function songDefaults() {
  const library = savedLibrary().filter(row => row.videoId);
  const picks = savedPicks();
  const { targetCount = 5, difficulty = "easy", guessMode = "both" } = picks || {};
  const songs = { difficulty, length: targetCount === 5 ? "short" : "full", targetCount,
    mix: mixFor(picks?.mix).id, guessMode, library, files: [], dj: false, folder: new Map() };
  if (library.length && (picks?.custom || picks?.mix === "custom")) {
    const tracks = customTracks(playableSongs(library, guessMode), []);
    return { ...songs, mix: "custom", tracks, source: playbackSource(tracks), pool: null, catalogReady: false };
  }
  // Start with a playable built-in pool right away while the full catalog hydrates.
  return catalogSelection(songs, []);
}

// Merge host-supplied links (highest priority), live-verified catalog entries,
// and the starter linked library without duplicates. Keep public links out of
// the host's saved library and its Forget / edit actions.
function availablePools(catalog, matches, files, library) {
  const local = libraryPool(catalog, "files", matches, files, library);
  const personal = libraryPool(catalog, "videos", matches, files, library);
  const catalogVideos = [];
  const bySongId = new Map();
  const byVideo = new Map();
  const byCredit = new Map();
  for (const song of catalog) {
    const ids = catalogPlayableVideos(song.id);
    if (!ids?.length) continue;
    const genres = song.genres ?? genresById[song.id];
    const entry = {
      ...song,
      ...(genres ? { genres } : {}),
      videoId: ids[0],
      ...(ids.length > 1 ? { fallbackVideoIds: ids.slice(1) } : {}),
      startSeconds: 20,
      playbackUrl: "https://www.youtube.com/watch?v=" + ids[0] + "&t=20s",
    };
    catalogVideos.push(entry);
    bySongId.set(entry.id, entry);
    byCredit.set(songKey(entry), entry);
    for (const id of ids) byVideo.set(id, entry);
  }
  for (const row of linkedSongs) {
    const key = songKey(row);
    if (!byCredit.has(key)) byCredit.set(key, row);
    for (const id of [row.videoId, ...(row.fallbackVideoIds || [])]) {
      if (!byVideo.has(id)) byVideo.set(id, row);
    }
  }
  const videos = [];
  const seenVideos = new Set();
  const seenKeys = new Set();
  for (const row of personal) {
    const key = songKey(row);
    const known = bySongId.get(row.id) || byVideo.get(row.videoId) || byCredit.get(key);
    const knownKey = known ? songKey(known) : null;
    if (seenVideos.has(row.videoId) || seenKeys.has(key) || (knownKey && seenKeys.has(knownKey))) continue;
    seenVideos.add(row.videoId);
    seenKeys.add(key);
    if (known) {
      seenVideos.add(known.videoId);
      seenKeys.add(knownKey);
    }
    const fallbacks = known
      ? [known.videoId, ...(known.fallbackVideoIds || [])].filter((id) => id !== row.videoId)
      : [];
    videos.push(known ? {
      ...row,
      ...(known.genres ? { genres: known.genres } : {}),
      ...(known.mix ? { mix: known.mix } : {}),
      year: row.year || known.year,
      ...(fallbacks.length ? { fallbackVideoIds: fallbacks } : {}),
    } : row);
  }
  for (const row of [...catalogVideos, ...linkedSongs]) {
    const key = songKey(row);
    if (seenVideos.has(row.videoId) || seenKeys.has(key)) continue;
    seenVideos.add(row.videoId);
    seenKeys.add(key);
    videos.push(row);
  }
  return { local, videos };
}

export function catalogSelection(songs, catalog) {
  const matches = matchLibrary(catalog, songs.folder, songs.files, songs.library);
  const { local, videos } = availablePools(catalog, matches, songs.files, songs.library);
  const source = songs.source === "files" && local.length ? "files" : "videos";
  const pool = source === "files" ? local : videos;
  const eligible = eligibleSongs(pool, songs.guessMode);
  const selected = mixFor(songs.mix);
  // Preserve an explicit built-in mix (e.g. reggae) until the full catalog loads.
  const mix = eligible.some(selected.accepts) || !catalog.length ? selected.id : "all";
  return { ...songs, pool, mix, tracks: eligible.filter(mixFor(mix).accepts), source,
    dj: source === "videos" && songs.dj, catalogReady: catalog.length > 0 };
}

export function changeGuessMode(songs, guessMode) {
  const rows = songs.mix === "custom" ? songs.library : songs.mix === "audio" ? songs.files : null;
  if (!rows) {
    if (!songs.pool) return { ...songs, guessMode };
    const tracks = eligibleSongs(songs.pool, guessMode).filter(mixFor(songs.mix).accepts);
    return tracks.length ? { ...songs, tracks, guessMode } : null;
  }
  const tracks = customTracks(playableSongs(rows, guessMode), songs.files);
  const source = playbackSource(tracks);
  return tracks.length ? { ...songs, guessMode, tracks, source, dj: songs.dj && source === "videos" } : null;
}

// Keep the draft on the host. Only selected clues enter the game. The YouTube
// player receives a video ID and start time when that track comes up.
function Editor({ current, dialog, apply, dj, preview }) {
  const [paired, setPaired] = useState(dj.connected());
  const [secondScreen, setSecondScreen] = useState(Boolean(current.dj));
  const [checking, setChecking] = useState(null);
  const player = useRef(null);
  const [previewStatus, setPreviewStatus] = useState("");
  const [catalog, setCatalog] = useState([]);
  const [mix, setMix] = useState(current.mix);
  const [targetCount, setTargetCount] = useState(current.targetCount);
  const length = targetCount === 5 ? "short" : "full";
  const [videos, setVideos] = useState(current.library);
  const [keep, setKeep] = useState(() => savedLibrary().length > 0);
  const forgot = useRef(false);
  const [history, setHistory] = useState(recentSongs);
  const [files, setFiles] = useState(current.files);
  const [folder, setFolder] = useState(current.folder);
  const [preferredSource, setSource] = useState(current.source);
  const pickFolder = useRef(null);
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState(false);
  const [guessMode, setGuessMode] = useState(current.guessMode);
  const [message, setMessage] = useState("");
  const input = useRef(null);
  const audio = mix === "audio";
  const custom = mix === "custom" || audio;
  const library = audio ? files : videos;
  const setLibrary = audio ? setFiles : setVideos;
  useEffect(() => {
    loadPack("music-year").then(
      rows => { if (dialog.open) setCatalog(rows); },
      () => { if (dialog.open) setMessage("Could not load the built-in tracks. You can still add your own."); });
    const timer = setInterval(() => setPaired(dj.connected()), 400);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!checking || !player.current) return;
    player.current.scrollIntoView({ block: "center" });
    return preview(player.current, checking, setPreviewStatus);
  }, [checking]);
  const ready = playableSongs(library, guessMode);
  const matches = useMemo(() => matchLibrary(catalog, folder, files, videos), [catalog, folder, files, videos]);
  const pools = useMemo(() => availablePools(catalog, matches, files, videos), [catalog, matches, files, videos]);
  const source = custom ? playbackSource(ready) : preferredSource === "files" && pools.local.length ? "files" : "videos";
  const playableCatalog = source === "files" ? pools.local : pools.videos;
  const eligible = eligibleSongs(playableCatalog, guessMode);
  const tracks = custom ? ready : eligible.filter(mixFor(mix).accepts);
  const videoRound = source === "videos" && tracks.length > 0;
  const usingDj = videoRound && paired && secondScreen;
  const needsDj = videoRound && secondScreen && !paired;
  const count = Math.min(targetCount, tracks.length);
  const titled = playableSongs(library, "title").length;
  const dated = playableSongs(library, "both").length;
  const update = (index, field, value) => {
    setLibrary(library.map((row, i) => i === index ? { ...row, [field]: value } : row));
  };
  function add() {
    const { tracks, skipped, tooLong } = parseSongs(input.current.value, "", catalog);
    if (tooLong) {
      setMessage("That list is too long. Paste a smaller selection of up to 500 tracks.");
      return;
    }
    const links = tracks.filter(track => track.videoId);
    mergeTracks(links, skipped + tracks.length - links.length);
  }
  function mergeTracks(tracks, skipped = 0) {
    const list = [...library];
    for (const track of tracks) {
      const duplicate = list.some((item) => track.videoId
        ? item.videoId === track.videoId
        : item.artist === track.artist && item.title === track.title);
      if (!duplicate && list.length < 500) list.push({ ...track,
        title: track.title.slice(0, TITLE_LIMIT), artist: track.artist.slice(0, ARTIST_LIMIT) });
    }
    const added = list.length - library.length;
    const hasMatches = added && list.some(track => track.title && track.title !== "YouTube video");
    if (added) {
      setLibrary(list);
      if (hasMatches) setSource("videos");
      if (input.current) input.current.value = "";
    }
    const ignored = tracks.length + skipped - added;
    setMessage(list.length >= 500 && ignored ? "Library full. Remove some of the 500 rows to add other tracks."
      : added ? "Added " + added + (ignored ? ". Skipped " + ignored + " duplicate or unsupported rows." : ".")
      + (hasMatches ? " Choose Built-in mixes to include your songs by decade and genre." : "")
      : "No new songs found. Use individual video links with song credits. Playlist sync is off.");
  }
  async function addFiles(event) {
    const picked = Array.from(event.target.files);
    event.target.value = "";
    if (!picked.length) return;
    setBusy(true);
    const list = [...files];
    try {
      for (const file of picked) {
        if (list.length >= 250 || !dialog.open) break;
        if (list.some((row) => row.file.name === file.name && row.file.size === file.size)) continue;
        const info = await readLocalSong(file, catalog);
        if (!dialog.open) return;
        list.push({ file, title: info.title.slice(0, TITLE_LIMIT), artist: info.artist.slice(0, ARTIST_LIMIT), year: info.year });
      }
      if (!dialog.open) return;
      setFiles(list);
      if (list.some((row) => !row.year || !row.title.trim())) setReview(true);
      if (list.length) setSource("files");
      setMessage("Added " + (list.length - files.length) + " audio files. Check any missing release years before playing.");
    } finally {
      if (dialog.open) setBusy(false);
    }
  }
  async function addFolder(event) {
    const picked = Array.from(event.target.files);
    event.target.value = "";
    if (!picked.length || !catalog.length) return;
    setBusy(true);
    try {
      const found = await scanFolder(picked, catalog, folder, (done, total, hits) => {
        setMessage("Checked " + done + " of " + total + " audio files. Matched " + hits + ".");
      }, () => !dialog.open);
      if (!dialog.open) return;
      setFolder(found);
      if (found.size) {
        setSource("files");
        if (!catalog.some(row => found.has(row.id) && mixFor(mix).accepts(row))) setMix("all");
      }
      setMessage(found.size ? found.size + (found.size === 1 ? " track matched" : " unique tracks matched") + " across all mixes."
        : "No matching tracks. Try MP3 tags or Artist - Title filenames, or choose Blind listening for other songs.");
    } finally {
      if (dialog.open) setBusy(false);
    }
  }
  function save() {
    if (!saveLibrary(keep ? videos : []) && keep) {
      setKeep(false);
      setMessage("Storage unavailable. Choose Use tracks again to play in this tab.");
      return;
    }
    // File objects stay out of game snapshots, network messages and session storage.
    const selected = custom ? customTracks(tracks, files) : tracks;
    const pool = custom ? null : playableCatalog;
    const next = { ...current, mix, guessMode, dj: usingDj, library: videos, files, length, targetCount, source, folder, pool,
      tracks: selected, catalogReady: !custom && catalog.length > 0 };
    if (!forgot.current || keep) savePicks(next);
    apply(next, matches.local);
    dialog.close();
  }
  return html`
    <header><h2 id="setup-title">Songs & audio</h2>
      <button class="btn" onClick=${() => dialog.close()}>Cancel</button></header>
    <div class="mix-picker" role="group" aria-label="Music source">
      ${[{ id: "party", label: "Built-in mixes" }, { id: "custom", label: "YouTube links" },
        { id: "audio", label: "My audio files" }].map(({ id, label }) => html`
        <button key=${id} class="btn" data-mix=${id} disabled=${busy} aria-pressed=${String(id === "party" ? !custom : mix === id)} onClick=${() => {
          if (custom || id !== "party") setMix(id === "party" ? "all" : id);
          setChecking(null);
          setMessage("");
        }}><span class="mix-art" aria-hidden="true"></span>${label}
        </button>`)}
    </div>
    <div class="song-source">
    ${custom ? html`
      ${audio ? html`
        <p>Choose audio from this computer. Files stay on this host. Players see a visualizer until the reveal. Adjust Clips in Sound & music.</p>
        <div class="paste-row">
          <input aria-label="Choose audio files" type="file" id="local-songs" accept="audio/*" multiple disabled=${busy} onChange=${addFiles} />
          ${files.length ? html`<button class="btn" onClick=${() => setReview(!review)}>${review ? "Hide credits" : "Review credits"}</button>` : null}
        </div>` : html`
      <p>Paste individual links from your library, one per line. Known links fill in the credits. Add artist and title for other matches.</p>
      <div class="paste-row">
        <textarea aria-label="Paste songs" rows="3" ref=${input} maxLength="100000" spellcheck="false"
          onPaste=${(event) => {
            const data = event.clipboardData;
            if (!data) return;
            const text = data.getData("text/plain");
            const draft = editableSongLines(text, data.getData("text/html"));
            if (!draft || (text === draft && !draft.includes("/watch?") && !draft.includes("youtu.be/"))) return;
            event.preventDefault();
            const box = input.current;
            const before = box.value.slice(0, box.selectionStart);
            const after = box.value.slice(box.selectionEnd);
            const rows = (before && !before.endsWith("\n") ? "\n" : "") + draft.trim()
              + (after && !after.startsWith("\n") ? "\n" : "");
            if (before.length + rows.length + after.length > box.maxLength) {
              setMessage("Add the current songs first, then paste a smaller selection.");
              return;
            }
            box.setRangeText(rows, box.selectionStart, box.selectionEnd, "end");
          }}
          placeholder="Year (optional)  Video URL  Artist - Song"></textarea>
        <button class="btn" id="add-songs" disabled=${busy} onClick=${add}>Add songs</button>
      </div>`}
      ${checking ? html`<div class="video-check">
        <div ref=${player}></div><p role="status">${previewStatus}</p>
        <button class="btn" onClick=${() => setChecking(null)}>End preview</button>
      </div>` : null}
      ${library.length ? html`
        ${!audio ? html`<div class="mixes">
          <button class="btn" id="keep-songs" aria-pressed=${String(keep)} onClick=${() => setKeep(!keep)}>
            ${keep ? "Saving on this device" : "Remember songs on this device"}</button>
          <button class="btn" id="mark-played" disabled=${busy || !ready.length} onClick=${() => {
            rememberSongs(ready.filter((row) => !row.youtubeAccount).map(songKey));
            rememberSongs(ready.filter((row) => row.youtubeAccount).map(songKey), true);
            setHistory(recentSongs());
          }}>Mark listed songs played</button>
          <span>${ready.filter((song) => !history.has(songKey(song))).length} unplayed. Oldest plays return first.</span>
        </div>
        <p>Remember songs saves credits and links on this device. Reloading the host ends the round.</p>` : null}
        ${!audio || review ? html`<div class="song-list">
          ${library.map((row, i) => html`
            <div class="song-row" key=${i} inert=${busy}>
            ${!row.year && guessMode !== "title" && html`<small class="missing-year">Track ${i + 1} needs a date or Title mode.</small>`}
              ${row.videoId ? html`<button class="btn check-video" aria-label=${"Check playable video " + (i + 1)}
                onClick=${() => setChecking({ ...row })}>Check playable</button>` : html`<span>${audio ? "Track" : "Text"} ${i + 1}</span>`}
              <input placeholder="Title" aria-label=${"Song " + (i + 1)} value=${row.title} maxlength=${TITLE_LIMIT}
                onInput=${(e) => update(i, "title", e.target.value)} />
              <input aria-label=${"Artist " + (i + 1)} value=${row.artist} placeholder="Artist" maxlength=${ARTIST_LIMIT}
                onInput=${(e) => update(i, "artist", e.target.value)} />
              <input aria-label=${"Release year " + (i + 1)} placeholder="Year" type="number" min="1000" max=${LAST_YEAR}
                required=${guessMode !== "title"} aria-invalid=${String(guessMode !== "title" && !(Number.isInteger(+row.year) && +row.year >= 1000 && +row.year <= LAST_YEAR))}
                value=${row.year ?? ""} onInput=${(e) => update(i, "year", e.target.value)} />
              <button class="btn" aria-label=${"Remove song " + (i + 1)} onClick=${() => {
                setChecking(null);
                setLibrary(library.filter((_, j) => i !== j));
                queueMicrotask(() => {
                  const rows = dialog.querySelectorAll(".song-row");
                  const next = rows[i] || rows[i - 1];
                  (next?.querySelector("button:last-child") || dialog.querySelector("header button"))?.focus();
                });
              }}>X</button>
            </div>`)}
        </div>` : null}
        <p class="ready-count" role="status">${ready.length} of ${library.length} ready. ${titled} have titles. ${dated} have both a title and a date.
          ${guessMode !== "title" && titled > ready.length && html`<button class="btn" onClick=${() => setGuessMode("title")}>Use Title</button>`}</p>` : null}
      ${audio ? null : html`<p>Use videos you have permission to play. Video rounds connect this host to YouTube. By playing them you agree to the <a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener">YouTube Terms</a>. See the <a href="https://policies.google.com/privacy" target="_blank" rel="noopener">Google Privacy Policy</a>.</p>`}
    ` : html`
      <${MixPicker} mix=${mix} disabled=${busy} choose=${setMix}
        counts=${mixes.map((item) => eligible.filter(item.accepts).length)} />
      <div class="mixes" role="group" aria-label="Playback">
        ${pools.local.length ? html`<button class="btn" aria-pressed=${String(source === "files")} onClick=${() => setSource("files")}>My audio</button>` : null}
        <button class="btn" aria-pressed=${String(source === "videos")} onClick=${() => { setSource("videos"); setMix("party"); }}>Linked songs (${pools.videos.length})</button>
        <input ref=${pickFolder} type="file" id="mix-folder" hidden webkitdirectory multiple onChange=${addFolder} />
        <button class="btn" id="match-folder" disabled=${busy || !catalog.length} onClick=${() => pickFolder.current.click()}>Match folder</button>
        ${folder.size ? html`<button class="btn" disabled=${busy} onClick=${() => {
          setFolder(new Map());
          if (source === "files") setSource("text");
          setMessage("");
        }}>Clear folder</button>` : null}
      </div>
      <p class="mix-info">${tracks.length ? tracks.length + (tracks.length === 1 ? " matching track in " : " matching tracks in ") + mixFor(mix).label + "."
        : "No matches in this mix. Try All decades or Title."}</p>
      <p>${source === "videos" ? "Built-in songs and your links use the YouTube player. Unavailable videos are skipped. Your added links stay on this host."
        : "Files stay on this host. Credits are hidden until the reveal."}</p>`}
    </div>
    ${videoRound ? html`<div class="mixes">
      <button class="btn" aria-pressed=${String(!secondScreen)} onClick=${() => setSecondScreen(false)}>TV player</button>
      <button id="setup-dj" class="btn" aria-pressed=${String(usingDj)}
        onClick=${() => {
          if (dj.open()) setSecondScreen(true);
          else setMessage("Allow pop-ups on this site to open the DJ tab.");
        }}>${paired ? "Use DJ tab" : "Open DJ player tab"}</button>
      <span>${usingDj ? "Keep the DJ tab visible on a separate screen. The TV hides credits."
        : needsDj ? "Click Connect in the DJ tab, or select TV player."
        : "The TV may show answers. Use the DJ tab for a blind round. For fewer ads use standard YouTube with Premium. Ads may still appear."}</span>
    </div>` : null}
    <div class="mixes" role="group" aria-label="What to guess">
      ${[["title", "Title"], ["year", "Year"], ["both", "Both"]].map(([value, label]) => html`
        <button class="btn" data-guess=${value} aria-pressed=${String(guessMode === value)}
          onClick=${() => setGuessMode(value)}>${label}</button>`)}
      <span>${guessMode === "both" ? "Title first, then the date. 1,000 per pick."
        : guessMode === "title" ? "Guess the song for 1,000 points." : "Guess the decade or year for 1,000 points."}</span>
    </div>
    ${keep || history.size || savedPicks() ? html`<div class="mixes">
      <button class="btn" id="forget-songs" disabled=${busy} onClick=${() => {
        const cleared = clearSongs();
        forgot.current = true;
        setKeep(false);
        setHistory(recentSongs());
        setMessage(cleared
          ? "Saved library, song settings and play history cleared. This draft is still open."
          : "Cleared for this tab. To finish, clear this site's data in your browser settings.");
      }}>Forget saved library and history</button>
    </div>` : null}
    ${message ? html`<p role="status">${message}</p>` : null}
    <footer>
      <div class="mixes">
        ${TRACK_COUNTS.map((size) => html`<button class="btn" aria-pressed=${String(targetCount === size)}
          onClick=${() => setTargetCount(size)}>${size} tracks</button>`)}
      </div>
      <button class="btn btn-primary" id="save-songs" disabled=${!count || busy || needsDj} onClick=${save}>
        ${count ? "Use " + count + (count === 1 ? " track" : " tracks") : custom ? "Add songs first" : catalog.length ? "No matches" : "Loading songs..."}
      </button>
    </footer>`;
}

export function editSongs(current, apply, { dj, preview, onChange }) {
  const trigger = document.activeElement;
  const dialog = document.createElement("dialog");
  dialog.className = "song-setup";
  dialog.setAttribute("aria-labelledby", "setup-title");
  document.body.append(dialog);
  dialog.addEventListener("close", () => {
    render(null, dialog);
    dialog.remove();
    onChange?.();
    requestAnimationFrame(() => { if (trigger?.isConnected) trigger.focus({ preventScroll: true }); });
  }, { once: true });
  render(html`<${Editor} current=${current} dialog=${dialog} apply=${apply} dj=${dj} preview=${preview} />`, dialog);
  dialog.showModal();
  onChange?.();
}
