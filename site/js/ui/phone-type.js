import { fitAnswers } from "./answer-type.js";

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
  const labels = document.querySelectorAll(".answer-text, .answer .text, .bluff-option bdi, .ob-option bdi");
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
  if (!labels.length) return;
  const minimum = Math.max(...Array.from(labels, label => parseFloat(getComputedStyle(label).fontSize)));
  fitAnswers(labels, minimum, 36, () => listFits() && document.body.scrollHeight <= bottom);
}

window.addEventListener("resize", fitPhoneText);
