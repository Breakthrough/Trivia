// Keep the preview on this phone only. A restored host answer has no local
// preview, so a reconnect or a delayed acknowledgement cannot expose the pick.
import { html, useLayoutEffect, useRef, useState } from "../ui/lib.js";
import { TimerBar, useClock } from "../ui/parts.js";
import { fitPhoneText } from "../ui/phone-type.js";

function entry(id, name, view) {
  if (id === "music-year" || id === "rapid-fire") {
    if (name === "input" || name === "identify") return ["answer", view.answer != null];
  }
  if (id === "draw" && name === "draw" && view.role !== "draw") return ["answer", view.answer != null];
  if (id === "bluff" && !view.matchedTruth) {
    if (name === "write") return ["write", view.submitted];
    if (name === "pick") return ["pick", Boolean(view.pick)];
  }
  if (id === "open-book") {
    if (name === "answers" && view.consent) return ["submit", view.submitted];
    if (name === "forge" && view.consent && view.role === "guesser") return ["forge", view.forged];
    if (name === "guess" && view.role === "guesser") return ["guess", view.locked];
  }
  return null;
}

// The parent keys this by phase, including the two separate Music votes.
export function PrivatePlay({ game, send, away, screen: Screen, receipt }) {
  const { id, view } = game.mode;
  const item = entry(id, game.phase.name, view);
  if (!item) return html`<${Screen} game=${game} send=${send} away=${away} />`;
  return html`<${Entry} game=${game} send=${send} away=${away} screen=${Screen} receipt=${receipt}
    kind=${item[0]} confirmed=${item[1]} />`;
}

function matches(kind, value, view) {
  if (kind === "answer") return view.answer === value;
  if (kind === "guess") return view.selection === value.id;
  if (kind === "pick") return view.pick.id === value.id && view.pick.double === value.double;
  // Written answers can only be submitted once. Their final flag is enough.
  return true;
}

function Entry({ game, send, away, screen: Screen, kind, confirmed, receipt }) {
  const { phase, mode } = game;
  const view = mode.view;
  const vote = kind === "pick" || kind === "guess";
  const editable = (kind === "answer" || vote) && view.canChange === true
    && !view.matchedTruth && !(kind === "guess" && !view.canGuess);
  const local = useRef({});
  const submission = receipt || local.current;
  if (confirmed) submission.picked = true;
  // A relay accepting a message does not mean the host counted this choice.
  const sending = submission.sent && (!confirmed || !matches(kind, submission.value, view));
  const [preview, setPreview] = useState(null);
  const [editing, setEditing] = useState(false);
  const left = useClock(phase, game.paused);
  const [expired, setExpired] = useState(false);
  const over = () => phase.locked === true || phase.remainingMs === 0 || left() <= 0;
  const closed = expired || over();

  // Keep one absolute deadline per submission, independent of refreshed seat views.
  useLayoutEffect(() => {
    if (!preview) return;
    if (away) {
      setPreview(null);
      return;
    }
    const timer = setTimeout(() => setPreview(old => old === preview ? null : old),
      Math.max(0, preview.until - performance.now()));
    return () => clearTimeout(timer);
  }, [preview, away]);
  useLayoutEffect(() => {
    if (closed) {
      setExpired(true);
      return;
    }
    const timer = setTimeout(() => setExpired(true), Math.ceil(left()));
    return () => clearTimeout(timer);
  }, [phase, closed]);
  useLayoutEffect(() => {
    if (away) setEditing(false);
    if (editing) fitPhoneText();
  }, [editing, away]);

  const showing = !away && !closed && preview && preview.until > performance.now();
  const change = editable && !closed && !away;
  const revising = editing && change;
  const now = { ...phase, remainingMs: closed ? 0 : Math.ceil(left()) };
  const picked = submission.picked;
  if (closed || (picked && !revising && (!showing || vote))) {
    const option = showing && vote ? view.options.find(item => item.id === preview.value.id) : null;
    return html`
      <section class="centered answer-saved">
        <h1 role="status">${sending ? "Sending..." : picked ? "Answer saved" : "Time's up"}</h1>
        ${option ? html`<bdi>${option.text}</bdi>` : null}
        <${TimerBar} phase=${now} paused=${false} />
        ${picked && change ? html`
          <button type="button" id="change-answer" class="btn btn-primary action"
            onClick=${() => { if (!over()) { setPreview(null); setEditing(true); } }}>Change answer</button>`
          : html`<p class="muted">${closed ? "Watch the big screen." : "Wait for the other players."}</p>`}
      </section>`;
  }

  function submit(action, value) {
    if (away || closed || over()) return false;
    // When revising a vote, keep the original saved until its replacement is final.
    if (revising && action === "hold") return true;
    if (action !== kind) return send(action, value);
    if (submission.picked && !editable) return false;
    if (!send(action, value)) return false;
    submission.picked = true;
    submission.sent = true;
    submission.value = vote || kind === "answer" ? value : null;
    setEditing(false);
    setPreview({ value: submission.value, until: performance.now() + 1000 });
    return true;
  }

  // Never preselect the old choice when opening Change answer. A stale response
  // to an earlier submission must not replace the new one-second preview.
  const fields = revising ? { answer: null, pick: null, selection: "", locked: false }
    : showing && kind === "answer" ? { answer: preview.value, sending } : {};
  const current = { ...game, phase: now, mode: { ...mode, view: { ...view, ...fields } } };
  return html`<${Screen} game=${current} send=${submit} away=${away} />`;
}
