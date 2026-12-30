import { WELCOME_KEY } from "../shared/constants.js";
import { localGet, localRemove } from "../shared/local-store.js";

// The pages that show once, after Photon was installed. The background sets the mark for them
// on a new installation only, so an update never shows them.

export async function showsWelcome() {
  return (await localGet(WELCOME_KEY)) === true;
}

export function initWelcome({ onDone }) {
  const view = document.querySelector("#welcomeView");
  const pages = [...view.querySelectorAll(".welcome-page")];
  const dots = [...view.querySelectorAll(".welcome-dot")];
  const skip = view.querySelector("#welcomeSkip");
  const next = view.querySelector("#welcomeNext");
  let current = 0;

  function goTo(index) {
    if (index < 0 || index >= pages.length) return;
    current = index;
    const last = index === pages.length - 1;
    view.style.setProperty("--welcome-page", index);
    pages.forEach((page, position) => { page.inert = position !== index; });
    dots.forEach((dot, position) => {
      if (position === index) dot.setAttribute("aria-current", "step");
      else dot.removeAttribute("aria-current");
    });
    // Keeps its place on the last page, so nothing moves.
    skip.classList.toggle("is-gone", last);
    next.textContent = last ? "Get started" : "Next";
    view.querySelector("#welcomeStatus").textContent =
      `Page ${index + 1} of ${pages.length}: ${pages[index].querySelector("h2").textContent}`;
  }

  function finish() {
    document.removeEventListener("keydown", handleKey);
    localRemove(WELCOME_KEY).catch(() => {});
    onDone();
  }

  function handleKey(event) {
    if (event.key === "ArrowRight") goTo(current + 1);
    else if (event.key === "ArrowLeft") goTo(current - 1);
  }

  skip.addEventListener("click", finish);
  next.addEventListener("click", () => (current === pages.length - 1 ? finish() : goTo(current + 1)));
  dots.forEach((dot, index) => dot.addEventListener("click", () => goTo(index)));
  document.addEventListener("keydown", handleKey);
  goTo(0);
}
