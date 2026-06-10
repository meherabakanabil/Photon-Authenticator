export function reorderIds(ids, activeId, targetId) {
  const next = ids.filter((id) => id !== activeId);
  const targetIndex = next.indexOf(targetId);
  if (targetIndex === -1) {
    next.push(activeId);
  } else {
    next.splice(targetIndex, 0, activeId);
  }
  return next;
}

export function applyCustomOrder(accounts, orderedIds, scopeIds = orderedIds) {
  const scoped = new Set(scopeIds);
  const rank = new Map(orderedIds.map((id, index) => [id, index]));
  return accounts.map((account) => (
    scoped.has(account.id) && rank.has(account.id)
      ? { ...account, customOrder: rank.get(account.id), updatedAt: Date.now() }
      : account
  ));
}

export class PointerReorderController {
  constructor({ container, itemSelector, handleSelector, onCommit, holdDelay = 240, liveRegion, enabled = true }) {
    this.container = container;
    this.itemSelector = itemSelector;
    this.handleSelector = handleSelector;
    this.onCommit = onCommit;
    this.holdDelay = holdDelay;
    this.liveRegion = liveRegion;
    this.enabled = enabled;
    this.pointerDown = this.pointerDown.bind(this);
    this.pointerMove = this.pointerMove.bind(this);
    this.pointerUp = this.pointerUp.bind(this);
    container.addEventListener("pointerdown", this.pointerDown);
    container.addEventListener("keydown", (event) => this.keyDown(event));
  }

  destroy() {
    this.container.removeEventListener("pointerdown", this.pointerDown);
    globalThis.removeEventListener("pointermove", this.pointerMove);
    globalThis.removeEventListener("pointerup", this.pointerUp);
    this.stopAutoScroll();
  }

  pointerDown(event) {
    if (!this.enabled || event.button > 0) return;
    const item = event.target.closest(this.itemSelector);
    if (!item || !this.container.contains(item)) return;
    const handle = this.handleSelector ? event.target.closest(this.handleSelector) : null;
    if (event.target.closest("input, textarea, select, a, [data-no-drag]")) return;
    if (event.target.closest("button") && !handle) return;
    if (this.handleSelector && !handle) return;

    this.activeItem = item;
    this.startY = event.clientY;
    this.startIndex = this.items.indexOf(item);
    this.lastPointerY = event.clientY;
    this.timer = setTimeout(() => this.startDrag(event), this.holdDelay);
    globalThis.addEventListener("pointermove", this.pointerMove);
    globalThis.addEventListener("pointerup", this.pointerUp, { once: true });
  }

  pointerMove(event) {
    if (!this.activeItem) return;
    if (!this.dragging && Math.abs(event.clientY - this.startY) > 8) {
      clearTimeout(this.timer);
      return;
    }
    if (!this.dragging) return;
    event.preventDefault();
    this.lastPointerY = event.clientY;
    this.updateDragPosition();
    this.updatePlaceholderFromPointer(event.clientY);
    this.updateAutoScroll();
  }

  updatePlaceholderFromPointer(y) {
    const target = this.itemFromPoint(y);
    if (target && target !== this.activeItem && target !== this.placeholder) {
      const rect = target.getBoundingClientRect();
      const before = y < rect.top + rect.height / 2;
      this.container.insertBefore(this.placeholder, before ? target : target.nextSibling);
      return;
    }

    const items = this.items.filter((item) => item !== this.activeItem && item !== this.placeholder);
    const first = items[0];
    const last = items.at(-1);
    if (first && y < first.getBoundingClientRect().top) {
      this.container.insertBefore(this.placeholder, first);
    } else if (last && y > last.getBoundingClientRect().bottom) {
      this.container.insertBefore(this.placeholder, last.nextSibling);
    }
  }

  pointerUp() {
    clearTimeout(this.timer);
    globalThis.removeEventListener("pointermove", this.pointerMove);
    this.stopAutoScroll();
    if (!this.activeItem) return;
    if (this.dragging) {
      this.activeItem.classList.remove("is-dragging");
      this.container.insertBefore(this.activeItem, this.placeholder);
      this.restoreActiveItemStyle();
      this.placeholder.remove();
      this.commit();
    }
    this.dragging = false;
    this.activeItem = null;
  }

  startDrag(event) {
    if (!this.activeItem) return;
    this.dragging = true;
    this.placeholder = document.createElement("div");
    this.placeholder.className = "otp-placeholder";
    this.placeholder.style.height = `${this.activeItem.offsetHeight}px`;
    this.activeItem.after(this.placeholder);
    this.activeItem.classList.add("is-dragging");
    this.activeItem.setPointerCapture?.(event.pointerId);
    const activeRect = this.activeItem.getBoundingClientRect();
    this.activeStartTop = activeRect.top;
    this.activeStartBottom = activeRect.bottom;
    this.activeInlineStyle = {
      position: this.activeItem.style.position,
      top: this.activeItem.style.top,
      left: this.activeItem.style.left,
      width: this.activeItem.style.width,
      height: this.activeItem.style.height,
      transform: this.activeItem.style.transform,
      zIndex: this.activeItem.style.zIndex,
      pointerEvents: this.activeItem.style.pointerEvents
    };
    Object.assign(this.activeItem.style, {
      position: "fixed",
      top: `${activeRect.top}px`,
      left: `${activeRect.left}px`,
      width: `${activeRect.width}px`,
      height: `${activeRect.height}px`,
      zIndex: "100",
      pointerEvents: "none"
    });
    this.scrollContainer = this.getScrollContainer();
    this.startScrollTop = this.getScrollTop();
    this.lastPointerY = event.clientY;
    this.updateDragPosition();
    this.startAutoScroll();
    this.announce("Reorder mode started.");
  }

  keyDown(event) {
    const item = event.target.closest(this.itemSelector);
    if (!item || !this.container.contains(item)) return;
    const direction = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    if (!direction || !(event.altKey || event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    const items = this.items;
    const index = items.indexOf(item);
    const target = Math.min(items.length - 1, Math.max(0, index + direction));
    if (target === index) return;
    this.container.insertBefore(item, direction < 0 ? items[target] : items[target].nextSibling);
    item.focus();
    this.commit();
    this.announce(`Moved to position ${target + 1} of ${items.length}.`);
  }

  commit() {
    const orderedIds = this.items.map((item) => item.dataset.id).filter(Boolean);
    this.onCommit?.(orderedIds);
  }

  itemFromPoint(y) {
    return this.items.find((item) => {
      if (item === this.activeItem) return false;
      const rect = item.getBoundingClientRect();
      return y >= rect.top && y <= rect.bottom;
    });
  }

  updateDragPosition() {
    if (!this.activeItem) return;
    const pointerDelta = (this.lastPointerY || this.startY) - this.startY;
    const desiredTranslate = pointerDelta;
    const bounds = this.getDragViewportBounds();
    let translate = desiredTranslate;
    if (bounds) {
      translate = Math.min(bounds.bottom - this.activeStartBottom, Math.max(bounds.top - this.activeStartTop, desiredTranslate));
    }
    this.activeItem.style.transform = `translateY(${translate}px) scale(1.012)`;
  }

  restoreActiveItemStyle() {
    if (!this.activeItem || !this.activeInlineStyle) return;
    Object.assign(this.activeItem.style, this.activeInlineStyle);
    this.activeInlineStyle = null;
  }

  updateAutoScroll() {
    if (!this.autoScrollFrame) this.startAutoScroll();
  }

  startAutoScroll() {
    if (this.autoScrollFrame) return;
    this.autoScrollFrame = globalThis.requestAnimationFrame?.(() => this.autoScrollTick());
  }

  stopAutoScroll() {
    if (this.autoScrollFrame && globalThis.cancelAnimationFrame) {
      globalThis.cancelAnimationFrame(this.autoScrollFrame);
    }
    this.autoScrollFrame = 0;
    this.autoScrollSpeed = 0;
  }

  autoScrollTick() {
    this.autoScrollFrame = 0;
    if (!this.dragging || !this.activeItem) return;

    const speed = this.getAutoScrollSpeed();
    if (speed) {
      this.scrollBy(speed);
      this.updateDragPosition();
      this.updatePlaceholderFromPointer(this.lastPointerY);
    }
    this.autoScrollFrame = globalThis.requestAnimationFrame?.(() => this.autoScrollTick());
  }

  getAutoScrollSpeed() {
    if (!this.scrollContainer || typeof this.lastPointerY !== "number") return 0;
    const bounds = this.getScrollBounds();
    const edge = Math.min(96, Math.max(42, bounds.height * 0.22));
    const topDistance = this.lastPointerY - bounds.top;
    const bottomDistance = bounds.bottom - this.lastPointerY;
    const maxSpeed = 18;
    let speed = 0;

    if (topDistance < edge) speed = -Math.ceil(((edge - topDistance) / edge) * maxSpeed);
    else if (bottomDistance < edge) speed = Math.ceil(((edge - bottomDistance) / edge) * maxSpeed);

    const scrollTop = this.getScrollTop();
    const maxScroll = this.getMaxScrollTop();
    if (speed < 0 && scrollTop <= 0) return 0;
    if (speed > 0 && scrollTop >= maxScroll) return 0;
    return speed;
  }

  scrollBy(amount) {
    const next = Math.max(0, Math.min(this.getMaxScrollTop(), this.getScrollTop() + amount));
    if (this.scrollContainer === this.getDocumentScrollElement()) {
      globalThis.scrollTo?.(0, next);
    } else {
      this.scrollContainer.scrollTop = next;
    }
  }

  getScrollBounds() {
    if (this.scrollContainer === this.getDocumentScrollElement()) {
      const height = globalThis.innerHeight || document.documentElement.clientHeight;
      return { top: 0, bottom: height, height };
    }
    const rect = this.scrollContainer.getBoundingClientRect();
    return { top: rect.top, bottom: rect.bottom, height: rect.height };
  }

  getScrollTop() {
    if (!this.scrollContainer) return 0;
    if (this.scrollContainer === this.getDocumentScrollElement()) {
      return globalThis.scrollY || this.scrollContainer.scrollTop || 0;
    }
    return this.scrollContainer.scrollTop;
  }

  getMaxScrollTop() {
    if (!this.scrollContainer) return 0;
    const bounds = this.getDragViewportBounds();
    if (bounds) {
      if (this.scrollContainer === this.getDocumentScrollElement()) {
        const height = globalThis.innerHeight || document.documentElement.clientHeight;
        return Math.max(0, this.getScrollTop() + bounds.bottom - height + 18);
      }
      const rect = this.scrollContainer.getBoundingClientRect();
      return Math.max(0, this.scrollContainer.scrollTop + bounds.bottom - rect.top - this.scrollContainer.clientHeight + 18);
    }
    if (this.scrollContainer === this.getDocumentScrollElement()) {
      return Math.max(0, this.scrollContainer.scrollHeight - (globalThis.innerHeight || document.documentElement.clientHeight));
    }
    return Math.max(0, this.scrollContainer.scrollHeight - this.scrollContainer.clientHeight);
  }

  getDragViewportBounds() {
    const elements = [
      ...this.items.filter((item) => item !== this.activeItem),
      ...(this.placeholder?.isConnected ? [this.placeholder] : [])
    ];
    const rects = elements.map((element) => element.getBoundingClientRect()).filter((rect) => rect.width || rect.height);
    if (!rects.length) return null;
    return {
      top: Math.min(...rects.map((rect) => rect.top)),
      bottom: Math.max(...rects.map((rect) => rect.bottom))
    };
  }

  getScrollContainer() {
    for (let element = this.container.parentElement; element; element = element.parentElement) {
      const style = globalThis.getComputedStyle?.(element);
      if (!style) continue;
      if (!/(auto|scroll|overlay)/.test(style.overflowY)) continue;
      if (element.scrollHeight > element.clientHeight) return element;
    }
    return this.getDocumentScrollElement();
  }

  getDocumentScrollElement() {
    return document.scrollingElement || document.documentElement;
  }

  announce(message) {
    if (this.liveRegion) this.liveRegion.textContent = message;
  }

  get items() {
    return [...this.container.querySelectorAll(this.itemSelector)];
  }
}
