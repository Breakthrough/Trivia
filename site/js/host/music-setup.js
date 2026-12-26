import { loadPack } from "../game/content.js";
import { mixes, mixFor } from "../game/music-mixes.js";
import { html, render, useEffect, useRef, useState } from "../ui/lib.js";
import { editableSongLines, parseSongs } from "./playlist.js";
import { readLocalSong } from "./local-songs.js";

export function songDefaults() {
  return { difficulty: "easy", length: "short", mix: "party", twoPicks: true, tracks: [], library: [], files: [] };
}

// Keep the draft on the host. Only selected clues enter the game. The YouTube
// player receives a video ID and start time when that track comes up.
function Editor({ current, dialog, apply }) {
  const [catalog, setCatalog] = useState([]);
  const [mix, setMix] = useState(current.mix);
  const [length, setLength] = useState(current.length);
  const [videos, setVideos] = useState(current.library);
  const [files, setFiles] = useState(current.files);
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState(false);
  const [twoPicks, setTwoPicks] = useState(current.twoPicks);
  const [message, setMessage] = useState("");
  const input = useRef(null);
  const audio = mix === "audio";
  const custom = mix === "custom" || audio;
  const library = audio ? files : videos;
  const setLibrary = audio ? setFiles : setVideos;
  useEffect(() => {
    loadPack("music-year").then(setCatalog, () => setMessage("Could not load the built-in tracks. You can still add your own."));
  }, []);
  const ready = library.filter((track) => Number.isInteger(Number(track.year)) && track.year >= 1000 && track.year <= 2026 && track.title.trim());
  const tracks = custom ? ready : catalog.filter(mixFor(mix).accepts);
  const count = Math.min(length === "short" ? 5 : 10, tracks.length);
  const update = (index, field, value) => {
    setLibrary(library.map((row, i) => i === index ? { ...row, [field]: value } : row));
  };
  function add() {
    const { tracks, skipped } = parseSongs(input.current.value, "", catalog);
    const list = [...library];
    for (const track of tracks) {
      const duplicate = list.some((item) => track.videoId
        ? item.videoId === track.videoId
        : item.artist === track.artist && item.title === track.title);
      if (!duplicate && list.length < 250) list.push({ ...track,
        title: track.title.slice(0, 56), artist: track.artist.slice(0, 38) });
    }
    const added = list.length - library.length;
    if (added) {
      setLibrary(list);
      input.current.value = "";
    }
    const ignored = tracks.length + skipped - added;
    setMessage(added ? "Added " + added + (ignored ? ". Skipped " + ignored + " duplicate or unsupported rows." : ".")
      : "No new songs found. Copy individual song links or rows, or include a year with Artist - Title.");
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
        list.push({ file, title: info.title.slice(0, 56), artist: info.artist.slice(0, 38), year: info.year });
      }
      setFiles(list);
      setMessage("Added " + (list.length - files.length) + " audio files. Check any missing release years before playing.");
    } finally {
      setBusy(false);
    }
  }
  function save() {
    // File objects stay out of game snapshots, network messages and session storage.
    const selected = custom ? tracks.map(({ file, ...track }, i) => ({
      ...track, id: "custom-" + (i + 1), tone: "family", year: Number(track.year),
      ...(file ? { fileKey: "audio-" + files.findIndex((row) => row.file === file) } : {}),
    })) : [];
    apply({ ...current, mix, twoPicks, library: videos, files, length, tracks: selected });
    dialog.close();
  }
  return html`
    <header><h2 id="setup-title">Songs & audio</h2>
      <button class="btn" onClick=${() => dialog.close()}>Cancel</button></header>
    <div class="mix-picker">
      ${[...mixes, { id: "audio", label: "Blind listening" }, { id: "custom", label: "YouTube links" }].map(({ id, label }) => html`
        <button key=${id} class="btn" data-mix=${id} disabled=${busy} aria-pressed=${String(mix === id)} onClick=${() => {
          setMix(id);
          setMessage("");
        }}><span class="mix-art" aria-hidden="true"></span>${label}</button>`)}
    </div>
    ${custom ? html`
      ${audio ? html`
        <p>Choose audio from this computer. Files stay on this host. Players see a visualizer until the reveal. Set the music volume in Sound & music.</p>
        <div class="paste-row">
          <input aria-label="Choose audio files" type="file" id="local-songs" accept="audio/*" multiple disabled=${busy} onChange=${addFiles} />
          ${files.length ? html`<button class="btn" onClick=${() => setReview(!review)}>${review ? "Hide credits" : "Review credits"}</button>` : null}
        </div>` : html`
      <p><strong>Possible spoilers.</strong> The visible YouTube player may show the title or date. This option asks only for the release year or decade. Copy individual song rows or video links from your likes or playlist.</p>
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
          placeholder="One song per line, e.g. 1976 ABBA - Dancing Queen or a year followed by a YouTube link"></textarea>
        <button class="btn" id="add-songs" onClick=${add}>Add songs</button>
      </div>`}
      ${library.length ? html`
        ${!audio || review || ready.length !== library.length ? html`<div class="song-list">
          ${library.map((row, i) => html`
            <div class="song-row" key=${i} inert=${busy}>
              <span>${audio ? "Track" : row.videoId ? "Video" : "Text"} ${i + 1}</span>
              <input aria-label=${"Song " + (i + 1)} value=${row.title} maxlength="56"
                onInput=${(e) => update(i, "title", e.target.value)} />
              <input aria-label=${"Artist " + (i + 1)} value=${row.artist} placeholder="Artist" maxlength="38"
                onInput=${(e) => update(i, "artist", e.target.value)} />
              <input aria-label=${"Release year " + (i + 1)} placeholder="Year" type="number" min="1000" max="2026"
                required value=${row.year ?? ""} onInput=${(e) => update(i, "year", e.target.value)} />
              <button class="btn" aria-label=${"Remove song " + (i + 1)} onClick=${() => setLibrary(library.filter((_, j) => i !== j))}>X</button>
            </div>`)}
        </div>` : null}
        <p>${ready.length} of ${library.length} ready. Rows missing a title or valid year will be skipped.</p>` : null}
      ${audio ? null : html`<p>Use videos you have permission to play. Video rounds connect this host to YouTube. By playing them you agree to the <a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener">YouTube Terms</a>. See the <a href="https://policies.google.com/privacy" target="_blank" rel="noopener">Google Privacy Policy</a>.</p>`}
    ` : html`
      <p class="mix-info">${mix === "party" ? "A little of each. Classic Rock, Rare Oldies and 2000s & Newer in every game."
        : mixFor(mix).label + " includes " + tracks.length + " songs."}</p>
      <p>These mixes use text clues. Choose <strong>Blind listening</strong> to play your audio files.</p>`}
    ${mix !== "custom" ? html`<div class="mixes">
      <button class="btn" aria-pressed=${String(twoPicks)} onClick=${() => setTwoPicks(true)}>Song, then year</button>
      <button class="btn" aria-pressed=${String(!twoPicks)} onClick=${() => setTwoPicks(false)}>Year only</button>
      <span>${twoPicks ? "1,000 points per pick" : "1,000 points per track"}</span>
    </div>` : null}
    ${message ? html`<p role="status">${message}</p>` : null}
    <footer>
      <div class="mixes">
        ${["short", "full"].map((id) => html`<button class="btn" aria-pressed=${String(length === id)}
          onClick=${() => setLength(id)}>${id === "short" ? "5 tracks" : "10 tracks"}</button>`)}
      </div>
      <button class="btn btn-primary" id="save-songs" disabled=${!count || busy} onClick=${save}>
        ${count ? "Use " + count + (count === 1 ? " track" : " tracks") : custom ? "Add songs first" : "Loading songs..."}
      </button>
    </footer>`;
}

export function editSongs(current, apply) {
  const dialog = document.createElement("dialog");
  dialog.className = "song-setup";
  dialog.setAttribute("aria-labelledby", "setup-title");
  document.body.append(dialog);
  dialog.addEventListener("close", () => {
    render(null, dialog);
    dialog.remove();
  }, { once: true });
  render(html`<${Editor} current=${current} dialog=${dialog} apply=${apply} />`, dialog);
  dialog.showModal();
}
