import { loadPack } from "../game/content.js";
import { html, render, useEffect, useRef, useState } from "../ui/lib.js";
import { parseSongs } from "./playlist.js";

const mixes = [
  ["all", "All decades", () => true],
  ["classic", "60s & 70s", (year) => year < 1980],
  ["retro", "80s & 90s", (year) => year >= 1980 && year < 2000],
  ["modern", "2000 to today", (year) => year >= 2000],
];

export function songDefaults() {
  return { difficulty: "easy", length: "short", mix: "all", tracks: [], library: [] };
}

// Keep the draft on the host. Only selected clues enter the game. The YouTube
// player receives a video ID and start time when that track comes up.
function Editor({ current, dialog, apply }) {
  const [catalog, setCatalog] = useState([]);
  const [mix, setMix] = useState(current.mix);
  const [length, setLength] = useState(current.length);
  const [library, setLibrary] = useState(current.library);
  const [message, setMessage] = useState("");
  const input = useRef(null);
  const clipboard = useRef("");
  const custom = mix === "custom";
  useEffect(() => {
    loadPack("music-year").then(setCatalog, () => setMessage("Could not load the built-in tracks. You can still add your own."));
  }, []);
  const ready = library.filter((track) => Number.isInteger(Number(track.year)) && track.year >= 1000 && track.year <= 2026 && track.title.trim());
  const tracks = custom ? ready : mix === "all" ? [] : catalog.filter((song) => mixes.find(([id]) => id === mix)[2](song.year));
  const count = Math.min(length === "short" ? 5 : 10, mix === "all" ? 60 : tracks.length);
  const update = (index, field, value) => {
    setLibrary(library.map((row, i) => i === index ? { ...row, [field]: value } : row));
  };
  function add() {
    const { tracks, skipped } = parseSongs(input.current.value, clipboard.current, catalog);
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
      input.current.value = clipboard.current = "";
    }
    const ignored = tracks.length + skipped - added;
    setMessage(added ? "Added " + added + (ignored ? ". Skipped " + ignored + " duplicate or unsupported rows." : ".")
      : "No new songs found. Copy individual song links or rows, or include a year with Artist - Title.");
  }
  function save() {
    const selected = custom ? tracks.map((track, i) => ({ ...track, id: "custom-" + (i + 1), year: Number(track.year) })) : tracks;
    apply({ ...current, mix, library, length, tracks: selected });
    dialog.close();
  }
  return html`
    <header><h2 id="setup-title">Songs & YouTube</h2>
      <button class="btn" onClick=${() => dialog.close()}>Cancel</button></header>
    <div class="mixes">
      ${[...mixes, ["custom", "My songs"]].map(([id, label]) => html`
        <button key=${id} class="btn" aria-pressed=${String(mix === id)} onClick=${() => {
          setMix(id);
          setMessage("");
          clipboard.current = "";
        }}>${label}</button>`)}
    </div>
    ${custom ? html`
      <p>Copy song rows or individual video links from your YouTube Music likes or playlist. Paste them below and check the release years. Use Sound & music for background playback of an embeddable playlist.</p>
      <div class="paste-row">
        <textarea aria-label="Paste songs" rows="3" ref=${input} maxLength="100000" spellcheck="false"
          onPaste=${(event) => {
            const rich = event.clipboardData?.getData("text/html") || "";
            if (!rich || rich.length > 3000000) return;
            event.preventDefault();
            clipboard.current = rich;
            input.current.value = event.clipboardData.getData("text/plain").slice(0, 100000);
          }}
          onInput=${() => { clipboard.current = ""; }}
          placeholder="One song per line, e.g. 1976 ABBA - Dancing Queen or a year followed by a YouTube link"></textarea>
        <button class="btn" id="add-songs" onClick=${add}>Add songs</button>
      </div>
      ${library.length ? html`
        <div class="song-list">
          ${library.map((row, i) => html`
            <div class="song-row" key=${i}>
              <span title=${row.videoId || "Title clue"}>${row.videoId ? "Video" : "Text"} ${i + 1}</span>
              <input aria-label=${"Song " + (i + 1)} value=${row.title} maxlength="56"
                onInput=${(e) => update(i, "title", e.target.value)} />
              <input aria-label=${"Artist " + (i + 1)} value=${row.artist} placeholder="Artist" maxlength="38"
                onInput=${(e) => update(i, "artist", e.target.value)} />
              <input aria-label=${"Release year " + (i + 1)} placeholder="Year" type="number" min="1000" max="2026"
                required value=${row.year ?? ""} onInput=${(e) => update(i, "year", e.target.value)} />
              <button class="btn" aria-label=${"Remove song " + (i + 1)} onClick=${() => setLibrary(library.filter((_, j) => i !== j))}>X</button>
            </div>`)}
        </div>
        <p>${ready.length} of ${library.length} ready. Rows missing a title or valid year will be skipped.</p>` : null}
      <p>Check the Music volume in Sound & music before playing. Use videos you have permission to play. Video rounds connect this screen to YouTube and may display titles. By playing them you agree to the <a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener">YouTube Terms</a>. See the <a href="https://policies.google.com/privacy" target="_blank" rel="noopener">Google Privacy Policy</a>.</p>
    ` : html`
      <p>Guess from the song title and artist with an animated record. These rounds have no song audio. Choose <strong>My songs</strong> to play your own videos.</p>`}
    ${message ? html`<p role="status">${message}</p>` : null}
    <footer>
      <div class="mixes">
        ${["short", "full"].map((id) => html`<button class="btn" aria-pressed=${String(length === id)}
          onClick=${() => setLength(id)}>${id === "short" ? "5 tracks" : "10 tracks"}</button>`)}
      </div>
      <button class="btn btn-primary" id="save-songs" disabled=${!count} onClick=${save}>
        ${count ? "Use " + count + (count === 1 ? " track" : " tracks") : "Add songs first"}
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
