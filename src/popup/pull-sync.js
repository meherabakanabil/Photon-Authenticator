// Pull the code page down to sync. Works by dragging with the mouse or a finger, and by
// scrolling up with a wheel or touchpad when the page is already at the top.

const READY_PX = 48;
const MAX_PX = 72;
const HOLD_PX = 40;
const DRAG_START_PX = 6;
const WHEEL_FACTOR = 0.3;
const WHEEL_PAUSE_MS = 250;
const WHEEL_SETTLE_MS = 450;

// canWheel is separate because scrolling up at the top is often not meant as a pull.
export function initPullSync({ view, label, canPull, canWheel, onSync }) {
  let drag = null;
  let raw = 0;
  let distance = 0;
  let syncing = false;
  let wheelTimer = 0;
  let lastWheelAt = 0;
  let wheelFromTop = false;
  let restTimer = 0;

  const isAtTop = () => (document.scrollingElement?.scrollTop || 0) <= 0;
  let restedAtTop = isAtTop();
  const isReady = () => distance >= READY_PX;

  function show(nextRaw) {
    raw = Math.max(0, nextRaw);
    // Moves less and less the further it is pulled.
    distance = MAX_PX * (1 - Math.exp(-raw / MAX_PX));
    view.classList.add("is-pulling");
    // Whole pixels, or the text and icons look blurry.
    view.style.setProperty("--pull", `${Math.round(distance)}px`);
    view.style.setProperty("--pull-progress", String(Math.min(1, distance / READY_PX)));
    label.textContent = isReady() ? "Release to sync" : "Pull to sync";
  }

  function reset() {
    clearTimeout(wheelTimer);
    raw = 0;
    distance = 0;
    view.classList.remove("is-pulling", "is-syncing");
    view.style.removeProperty("--pull");
    view.style.removeProperty("--pull-progress");
  }

  async function sync() {
    reset();
    syncing = true;
    view.classList.add("is-syncing");
    view.style.setProperty("--pull", `${HOLD_PX}px`);
    label.textContent = "Syncing...";
    try {
      await onSync();
    } finally {
      syncing = false;
      reset();
    }
  }

  function begin(event, y) {
    drag = null;
    if (syncing || !isAtTop() || !canPull()) return;
    if (event.target.closest?.(".topbar, input, button")) return;
    drag = { startY: y, moving: false };
  }

  // Returns true while the page is being pulled.
  function move(y) {
    if (!drag) return false;
    const offset = y - drag.startY;
    if (!drag.moving) {
      if (offset < -DRAG_START_PX || !isAtTop()) drag = null;
      if (!drag || offset <= DRAG_START_PX) return false;
      drag.moving = true;
    }
    show(offset - DRAG_START_PX);
    return true;
  }

  // Returns true if the page was pulled, so that letting go is not also a click.
  function end({ canceled = false } = {}) {
    const moved = Boolean(drag?.moving);
    drag = null;
    if (!moved) return false;
    if (!canceled && isReady()) sync();
    else reset();
    return true;
  }

  document.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "touch" && event.button === 0) begin(event, event.clientY);
  });
  document.addEventListener("pointermove", (event) => {
    if (event.pointerType === "touch") return;
    if (drag && !event.buttons) end({ canceled: true });
    else move(event.clientY);
  });
  document.addEventListener("pointerup", (event) => {
    if (event.pointerType !== "touch" && end()) ignoreNextClick();
  });
  document.addEventListener("pointercancel", (event) => {
    if (event.pointerType !== "touch") end({ canceled: true });
  });
  // Account icons are images, which the browser would otherwise start to drag.
  document.addEventListener("dragstart", (event) => {
    if (drag) event.preventDefault();
  });

  document.addEventListener("touchstart", (event) => {
    if (event.touches.length === 1) begin(event, event.touches[0].clientY);
    else end({ canceled: true });
  }, { passive: true });
  document.addEventListener("touchmove", (event) => {
    if (move(event.touches[0].clientY) && event.cancelable) event.preventDefault();
  }, { passive: false });
  document.addEventListener("touchend", () => end());
  document.addEventListener("touchcancel", () => end({ canceled: true }));

  document.addEventListener("scroll", () => {
    clearTimeout(restTimer);
    restTimer = setTimeout(() => { restedAtTop = isAtTop(); }, WHEEL_PAUSE_MS);
  }, { passive: true });

  document.addEventListener("wheel", (event) => {
    const now = Date.now();
    // Scrolling up to the top must not run on into a sync. It takes a new scroll from the top.
    // The browser may scroll before it sends this event, so use where the page last rested.
    if (now - lastWheelAt > WHEEL_PAUSE_MS) wheelFromTop = restedAtTop && isAtTop();
    lastWheelAt = now;
    if (syncing || drag || event.ctrlKey || !wheelFromTop || !canPull() || !canWheel()) return;
    if (event.target.closest?.(".topbar")) return;
    if (event.deltaY >= 0) {
      if (raw) reset();
      return;
    }
    show(raw - event.deltaY * WHEEL_FACTOR);
    clearTimeout(wheelTimer);
    if (isReady()) {
      wheelFromTop = false;
      sync();
    } else {
      wheelTimer = setTimeout(reset, WHEEL_SETTLE_MS);
    }
  }, { passive: true });
}

function ignoreNextClick() {
  const stop = (event) => {
    event.stopPropagation();
    event.preventDefault();
  };
  document.addEventListener("click", stop, { capture: true, once: true });
  setTimeout(() => document.removeEventListener("click", stop, { capture: true }), 50);
}
