// The "Trash" page in Settings: restore deleted accounts, or delete them for good.

import { deleteFromTrash, restoreFromTrash, TRASH_DAYS, trashDaysLeft } from "../shared/trash.js";

const $ = (selector) => document.querySelector(selector);

let items = [];
let selected = new Set();
let pendingDelete = [];
let busy = false;
let helpers;

export function initTrashPanel(options) {
  helpers = options;
  $("#trashSelectAll").addEventListener("click", toggleAll);
  $("#trashRestoreSelected").addEventListener("click", () => restore([...selected]));
  $("#trashDeleteSelected").addEventListener("click", () => askToDelete([...selected]));
  $("#trashList").addEventListener("change", handleSelect);
  $("#trashList").addEventListener("click", handleRowClick);
  $("#cancelTrashDelete").addEventListener("click", closeModal);
  $("#confirmTrashDelete").addEventListener("click", deleteForGood);
  $("#trashDeleteModal").addEventListener("click", (event) => {
    if (event.target.id === "trashDeleteModal") closeModal();
  });
}

export function openTrashPanel() {
  selected.clear();
  closeModal();
  render();
}

export function renderTrash(trash) {
  items = [...trash].sort((first, second) => second.deletedAt - first.deletedAt);
  const ids = new Set(items.map((item) => item.id));
  selected = new Set([...selected].filter((id) => ids.has(id)));
  render();
}

function render() {
  const { escapeHtml, renderIcon } = helpers;
  $("#trashMenuHelp").textContent = items.length ? countText(items.length, "deleted account") : "Restore deleted accounts";
  $("#trashBar").classList.toggle("is-hidden", !items.length);
  $("#trashNote").classList.toggle("is-hidden", !items.length);
  $("#trashList").innerHTML = items.length ? items.map((item) => {
    const id = escapeHtml(item.id);
    const title = item.issuer || item.name || "Unknown issuer";
    const label = escapeHtml(item.name && item.name !== title ? `${title}, ${item.name}` : title);
    const details = [daysText(trashDaysLeft(item)), item.name !== title && item.name].filter(Boolean).join(" · ");
    return `
      <div class="trash-row">
        <input type="checkbox" class="trash-check" data-trash-id="${id}" aria-label="Select ${label}" ${selected.has(item.id) ? "checked" : ""}>
        ${renderIcon(item)}
        <div class="row-text"><span class="row-title trash-title">${escapeHtml(title)}</span><span class="row-sub">${escapeHtml(details)}</span></div>
        <div class="trash-actions">
          <button class="icon-button" type="button" data-trash-action="restore" data-trash-id="${id}" title="Restore" aria-label="Restore ${label}"><svg aria-hidden="true"><use href="#i-restore"/></svg></button>
          <button class="icon-button danger-icon" type="button" data-trash-action="delete" data-trash-id="${id}" title="Delete permanently" aria-label="Delete ${label} permanently"><svg aria-hidden="true"><use href="#i-trash"/></svg></button>
        </div>
      </div>`;
  }).join("") : `<div class="settings-empty">Trash is empty. Deleted accounts will stay here for ${TRASH_DAYS} days.</div>`;
  renderBar();
}

function renderBar() {
  const all = items.length > 0 && selected.size === items.length;
  const button = $("#trashSelectAll");
  button.classList.toggle("is-active", all);
  button.setAttribute("aria-pressed", String(all));
  button.title = all ? "Clear selection" : "Select all";
  $("#trashCount").textContent = selected.size ? `${selected.size} selected` : countText(items.length, "account");
  $("#trashRestoreSelected").disabled = !selected.size;
  $("#trashDeleteSelected").disabled = !selected.size;
}

function toggleAll() {
  selected = new Set(selected.size === items.length ? [] : items.map((item) => item.id));
  for (const checkbox of document.querySelectorAll(".trash-check")) checkbox.checked = selected.has(checkbox.dataset.trashId);
  renderBar();
}

function handleSelect(event) {
  const id = event.target.dataset.trashId;
  if (!id) return;
  if (event.target.checked) selected.add(id);
  else selected.delete(id);
  renderBar();
}

function handleRowClick(event) {
  const button = event.target.closest("button[data-trash-action]");
  if (!button) return;
  if (button.dataset.trashAction === "restore") restore([button.dataset.trashId]);
  else askToDelete([button.dataset.trashId]);
}

function restore(ids) {
  return run((state) => restoreFromTrash(state, ids), ids.length === 1 ? "Account restored." : `${ids.length} accounts restored.`);
}

function askToDelete(ids) {
  pendingDelete = ids;
  const one = ids.length === 1 && items.find((item) => item.id === ids[0]);
  $("#trashDeleteTitle").textContent = one ? "Delete this account permanently?" : `Delete ${ids.length} accounts permanently?`;
  $("#trashDeleteText").textContent = one
    ? `${[one.issuer, one.name && `(${one.name})`].filter(Boolean).join(" ") || "This account"} cannot be restored, and you can no longer get its codes from Photon.`
    : "They cannot be restored, and you can no longer get their codes from Photon.";
  $("#trashDeleteModal").classList.remove("is-hidden");
  requestAnimationFrame(() => $("#cancelTrashDelete").focus());
}

async function deleteForGood() {
  const ids = pendingDelete;
  if (!ids.length) return;
  await run((state) => deleteFromTrash(state, ids), ids.length === 1 ? "Account deleted permanently." : `${ids.length} accounts deleted permanently.`);
  closeModal();
}

async function run(change, message) {
  if (busy) return;
  busy = true;
  try {
    await helpers.changeTrash(change);
    helpers.toast(message);
  } catch (error) {
    helpers.toast(error.message || "Photon could not save that change.", true);
  } finally {
    busy = false;
  }
}

function closeModal() {
  pendingDelete = [];
  $("#trashDeleteModal").classList.add("is-hidden");
}

function countText(count, noun) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function daysText(days) {
  return days <= 1 ? "Last day" : `${days} days left`;
}
