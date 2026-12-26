// Grow short answers to fit their slots. Keep the CSS minimum for long answers.
function enlarge(element, limit, fits) {
  const minimum = parseFloat(getComputedStyle(element).fontSize);
  let low = Math.floor(minimum);
  let high = Math.max(low, limit);
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    element.style.fontSize = middle + "px";
    if (fits()) low = middle;
    else high = middle - 1;
  }
  element.style.fontSize = Math.max(minimum, low) + "px";
}

export function fitPhoneText() {
  const labels = document.querySelectorAll(".answer-text, .answer .text, .bluff-option bdi");
  const question = document.querySelector(".play h1, .phone-bluff h1, .phone .question");
  if (question) question.style.removeProperty("font-size");
  for (const label of labels) label.style.removeProperty("font-size");
  // Fit the prompt before the options. A full table can already need scrolling
  // at the minimum sizes, but enlarging the text must not add more.
  const pick = document.querySelector(".pick-list");
  const overflow = pick ? pick.scrollHeight - pick.clientHeight : 0;
  const listFits = () => !pick || pick.scrollHeight - pick.clientHeight <= overflow;
  const bottom = Math.max(innerHeight, document.body.scrollHeight);
  if (question) {
    enlarge(question, pick ? 26 : 32, () => document.body.scrollHeight <= bottom && listFits());
  }
  // Measure all the slots before changing the height of any grid row.
  const slots = Array.from(labels, (label) => {
    const button = label.parentElement;
    const style = getComputedStyle(button);
    return button.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  });
  labels.forEach((label, i) => {
    if (!label.textContent) return;
    // Grow only while words stay whole. The CSS fallback still wraps a very
    // long name or player submission that cannot fit at the minimum size.
    label.style.overflowWrap = "normal";
    // scrollWidth and clientWidth round to whole pixels. Even a fraction
    // of a pixel can push the last letter onto a line of its own.
    const text = document.createRange();
    text.selectNodeContents(label);
    enlarge(label, 36, () => label.scrollHeight <= slots[i] && label.scrollWidth <= label.clientWidth
      && text.getBoundingClientRect().width <= label.getBoundingClientRect().width
      && listFits() && document.body.scrollHeight <= bottom);
    label.style.removeProperty("overflow-wrap");
  });
}

window.addEventListener("resize", fitPhoneText);
