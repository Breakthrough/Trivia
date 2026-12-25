// Grow short answers to fit their slots. Keep the CSS minimum for long answers.
function enlarge(element, limit, fits) {
  let low = Math.ceil(parseFloat(getComputedStyle(element).fontSize));
  let high = Math.max(low, limit);
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    element.style.fontSize = middle + "px";
    if (fits()) low = middle;
    else high = middle - 1;
  }
  element.style.fontSize = low + "px";
}

export function fitPhoneText() {
  const labels = document.querySelectorAll(".answer-text, .answer .text, .bluff-option bdi");
  const question = document.querySelector(".play h1, .phone-bluff h1, .phone .question");
  if (question) question.style.removeProperty("font-size");
  for (const label of labels) label.style.removeProperty("font-size");
  // Measure all the slots before changing the height of any grid row.
  const slots = Array.from(labels, (label) => {
    const button = label.parentElement;
    const style = getComputedStyle(button);
    return button.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  });
  labels.forEach((label, i) => {
    if (!label.textContent) return;
    enlarge(label, 36, () => label.scrollHeight <= slots[i] && label.scrollWidth <= label.clientWidth);
  });
  if (question) {
    const bottom = Math.max(innerHeight, document.body.scrollHeight);
    const pick = document.querySelector(".pick-list");
    const height = pick ? Math.min(pick.clientHeight, 230) : 0;
    enlarge(question, pick ? 26 : 32, () => document.body.scrollHeight <= bottom
      && (!pick || pick.clientHeight >= height));
  }
}

window.addEventListener("resize", fitPhoneText);
