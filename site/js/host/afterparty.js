// A local souvenir. Only public standings and earned awards go into the image.
import { html, useLayoutEffect, useRef, useState } from "../ui/lib.js";
import { formatPoints } from "../ui/format.js";

const colors = ["#ffca49", "#67ebde", "#f896c7", "#aeacff", "#ff996a", "#95e67b", "#85caff"];
const badges = {
  bluff: "M0 -18 L14 0 0 18 -14 0Z",
  music: "M-5 -12L12 -16V6A6 6 0 1 1 8 1V-8L-1 -6V10A6 6 0 1 1 -5 5Z",
  speed: "M2 -17L-13 3H-3L-6 18 13 -5H3L8 -17Z",
  artist: "M-14 6L7 -15 15 -7 -6 14 -16 16Z",
  book: "M0 13Q-9 8 -16 10V-12Q-9 -14 0 -9Q8 -14 16 -12V10Q9 8 0 13Z",
  comeback: "M-16 0L0 -16 16 0 9 6 5 2V15H-5V2L-9 6Z",
  doubles: "M-15 -12L-3 0 -15 12H-6L6 0 -6 -12ZM-1 -12L11 0 -1 12H7L19 0 7 -12Z",
};

function printCard(canvas, standings, awards, narrow) {
  const ctx = canvas.getContext("2d");
  const left = 420;
  const width = narrow ? 500 : 1000;
  const names = awards.map(a => standings.filter(p => a.seatIds.includes(p.id)).map(p => p.name));
  const heights = names.map(row => 98 + 26 * (Math.ceil(row.length / 2) - 1));
  const awardsHeight = heights.reduce((sum, size) => sum + size, 0);
  const boardHeight = standings.length * 63;
  const content = narrow && awards.length ? boardHeight + awardsHeight + 52 : Math.max(boardHeight, awardsHeight);
  const height = 227 + content;
  canvas.width = width * 2;
  canvas.height = height * 2;
  ctx.scale(2, 2);
  ctx.textBaseline = "middle";
  function text(value, x, y, size, color, max, align = "left", weight = 800) {
    ctx.font = weight + " " + size + "px 'Segoe UI', system-ui, sans-serif";
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(value, x, y, max);
  }
  function rect(x, y, w, h, color, radius = 0) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fill();
  }
  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, "#2c225d");
  bg.addColorStop(.44, "#151b3f");
  bg.addColorStop(1, "#0a1128");
  rect(0, 0, width, height, bg);
  for (let x = 5; x < width; x += 24) {
    rect(x, 0, 17, 7, colors[Math.floor(x / 24) % colors.length]);
    rect(x, height - 7, 17, 7, colors[Math.floor(x / 24) % colors.length]);
  }
  // Keep the leftmost bar past the title, including on the 500px card.
  const step = narrow ? 8 : 13;
  for (let i = 0; i < (narrow ? 8 : 42); i++) {
    const h = 14 + Math.abs(Math.sin(i * 1.33) * Math.cos(i * .212)) * 82;
    rect(width - 42 - i * step, 74 - h / 2, narrow ? 5 : 8, h, colors[Math.floor(i / 6)], 4);
  }
  text("P A R T Y", 30, 40, 19, "#ffffff", 100);
  rect(134, 25, 65, 30, "#fc527c", 7);
  text("LINE", 166, 40, 19, "#ffffff", 52, "center");
  text("AFTERPARTY", 26, 90, 58, colors[0], 362, "left", 950);
  const boardWidth = narrow || !awards.length ? width - 60 : left - 40;
  text("FINAL STANDINGS", 30, 148, 16, "#bcc9ec", 230);
  standings.forEach(({ rank, name, score }, i) => {
    const y = 172 + i * 63;
    const first = rank === 1;
    rect(30, y, boardWidth, 55, first ? colors[0] : "#29365a", 11);
    text("#" + rank, 46, y + 27, 19, first ? "#583610" : "#9cb7f8", 43);
    text(name, 99, y + 27, 24, first ? "#131933" : "#ffffff", boardWidth - 192);
    text(formatPoints(score), boardWidth + 14, y + 27, 24, first ? "#131933" : colors[1], 98, "right");
  });
  const ax = narrow ? 30 : left + 14;
  let y = narrow ? 224 + boardHeight : 172;
  if (awards.length) text("AWARDS", ax, y - 24, 16, "#bcc9ec", 230);
  awards.forEach((award, i) => {
    const color = colors[i % colors.length];
    const w = width - ax - 30;
    const h = heights[i];
    rect(ax, y, w, h - 8, "#222c51", 12);
    rect(ax + 13, y + 13, 46, 46, color, 23);
    ctx.save();
    ctx.translate(ax + 36, y + 36);
    ctx.fillStyle = "#161832";
    ctx.fill(new Path2D(badges[award.id]));
    ctx.restore();
    text(award.title.toUpperCase(), ax + 74, y + 20, 20, color, w - 90);
    text(award.detail, ax + 74, y + 44, 17, "#cbdbff", w - 90, "left", 500);
    const column = (w - 88) / (names[i].length > 1 ? 2 : 1);
    names[i].forEach((name, j) => text(name, ax + 74 + j % 2 * column, y + 68 + 26 * Math.floor(j / 2),
      20, "#fff", column - 8));
    y += h;
  });
  text("PARTY LINE    /    GAME NIGHT", 30, height - 31, 14, "#99abd6", width - 140);
  text(standings.length + " PLAYERS", width - 30, height - 31, 14, "#99abd6", 90, "right");
}

function Card({ seats, awards, onClose }) {
  const dialog = useRef(null);
  const canvas = useRef(null);
  const [failed, setFailed] = useState(false);
  const standings = [...seats].sort((a, b) => a.rank - b.rank);
  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el.open) el.showModal();
    try {
      printCard(canvas.current, standings, awards, innerWidth < 690 || !awards.length);
    } catch { setFailed(true); }
  }, [seats, awards]);
  function save() {
    const link = document.createElement("a");
    link.download = "party-line-afterparty.png";
    link.href = canvas.current.toDataURL("image/png");
    link.click();
  }
  return html`<dialog class="party-dialog" onClose=${onClose} ref=${dialog} aria-labelledby="party-title">
    <header><h2 id="party-title">Afterparty</h2>
      ${!failed && html`<button class="btn btn-primary" id="party-save" onClick=${save}>Save group card</button>`}
      <button type="button" class="btn" onClick=${() => dialog.current.close()}>Done</button>
    </header>
    <section>
      <canvas hidden=${failed} ref=${canvas} aria-hidden="true"></canvas>
      <div class=${failed ? "" : "sr-only"}>
        <h3>Final standings</h3>
        ${standings.map(p => html`<p>${p.rank}. ${p.name}, ${formatPoints(p.score)} points</p>`)}
        ${awards.map(a => html`<h3>${a.title}</h3><p>${standings.filter(p => a.seatIds.includes(p.id)).map(p => p.name).join(", ")}. ${a.detail}</p>`)}
      </div>
    </section>
    <p>Saved on this device only. Includes player names and scores.</p>
  </dialog>`;
}

export function Afterparty(props) {
  const [open, setOpen] = useState(false);
  return html`<button type="button" id="afterparty" class="btn" aria-haspopup="dialog"
    onClick=${() => setOpen(true)}>Afterparty <span aria-hidden="true">\u2726</span></button>
    ${open && html`<${Card} ...${props} onClose=${() => setOpen(false)} />`}`;
}
