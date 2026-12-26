// Give the entire set one size. Measure actual glyphs and row heights rather
// than guessing from character counts. Batch writes before each layout read.
export function fitAnswers(labels, minimum, maximum, fits = () => true) {
  const slots = Array.from(labels).filter(label => label.textContent.trim()).map(label => {
    const box = label.closest(".ob-choice") || label.parentElement;
    const style = getComputedStyle(box);
    const height = box.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    const text = document.createRange();
    text.selectNodeContents(label.firstChild);
    return { label, text, height };
  });
  if (!slots.length) return;
  for (const { label } of slots) label.style.overflowWrap = "normal";
  function resize(size) {
    for (const { label } of slots) label.style.fontSize = size + "px";
  }
  let low = Math.floor(minimum);
  let high = Math.max(low, Math.floor(maximum));
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    resize(mid);
    const ok = slots.every(({ label, text, height }) => label.scrollHeight <= height &&
      label.scrollWidth <= label.clientWidth && text.getBoundingClientRect().width <= label.getBoundingClientRect().width);
    if (ok && fits()) low = mid;
    else high = mid - 1;
  }
  resize(Math.max(low, minimum));
  for (const { label } of slots) label.style.removeProperty("overflow-wrap");
}
