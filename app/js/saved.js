import { api } from "./api.js";
import { addToBoard, editCardPrice } from "./board.js";
import { buyMarkup } from "./buy.js";
import { escapeHtml, imageTag, toast } from "./dom.js";
import { money, onChange, patch, state } from "./state.js";

function savedItems() {
  return state.saved?.items || [];
}

function savedCurrency() {
  return state.saved?.currency || state.profile?.currency || "ILS";
}

function onBoardIds() {
  return new Set(state.outfit?.item_ids || []);
}

function rowMarkup(item) {
  const rec = item.size_recommendation;
  const onBoard = onBoardIds().has(item.id);
  const sizePrice = Number(item.size_price || 0);
  const isFrom = Boolean(item.price_is_from);
  const sizeDiffers =
    rec && sizePrice > 0 && Math.abs(sizePrice - Number(item.price || 0)) >= 0.01;
  const storeName = item.vendor || item.vendor_name || "the store";
  const sizeTitle = [
    rec?.note || "",
    sizeDiffers ? `Size ${rec.size} at ${storeName}: ${money(sizePrice, savedCurrency())}` : "",
    isFrom ? "Price varies by size" : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const pillText = rec
    ? rec.recommended === null || /^one size$/i.test(String(rec.size || ""))
      ? rec.size
      : `Size ${rec.size}`
    : "";
  const image = imageTag(item.image, item.title);
  const linkedImage = item.url
    ? `<a class="saved-row__img" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer" aria-label="Shop ${escapeHtml(
        item.title
      )}">${image}</a>`
    : `<span class="saved-row__img">${image}</span>`;
  return `
    <article class="saved-row" data-saved-card="${escapeHtml(item.id)}">
      ${linkedImage}
      <div class="saved-row__body">
        <span class="saved-row__vendor">${escapeHtml(item.vendor || item.domain || "")}${
          item.category ? ` · ${escapeHtml(item.category)}` : ""
        }</span>
        <h3 class="saved-row__title" dir="auto">${escapeHtml(item.title)}</h3>
        <div class="saved-row__line">
          <button type="button" class="saved-row__price look-card__price--edit${item.price_overridden ? " is-overridden" : ""}" data-edit-price="${escapeHtml(item.id)}" data-price="${escapeHtml(String(item.price ?? 0))}" data-currency="${escapeHtml(savedCurrency())}" title="Set the price you see at ${escapeHtml(storeName)}">${isFrom ? "<small>from</small> " : ""}${money(item.price, savedCurrency())}</button>
          ${
            rec
              ? `<span class="size-pill" title="${escapeHtml(sizeTitle)}">${escapeHtml(pillText)}</span>`
              : ""
          }
        </div>
        ${buyMarkup(item, rec?.size || "", { compact: true })}
      </div>
      <div class="saved-row__tools">
        <button type="button" class="saved-row__look ${onBoard ? "is-added" : ""}" data-saved-look="${escapeHtml(
          item.id
        )}" title="${onBoard ? "Already on the look" : "Add to the look to compare it"}" aria-label="Add ${escapeHtml(
          item.title
        )} to the look">${onBoard ? "On look" : "+ Look"}</button>
        <button type="button" class="saved-row__remove" data-saved-remove="${escapeHtml(
          item.id
        )}" title="Remove from saved pieces" aria-label="Remove ${escapeHtml(item.title)} from saved pieces">×</button>
      </div>
    </article>`;
}

function renderSaved() {
  const items = savedItems();
  const count = items.length;
  const list = document.getElementById("saved-list");
  const empty = document.getElementById("saved-empty");
  const cart = document.getElementById("saved-cart");
  const totalEl = document.getElementById("saved-total");
  const countEl = document.getElementById("saved-count");
  const navCount = document.getElementById("saved-nav-count");

  if (countEl) countEl.textContent = `${count} piece${count === 1 ? "" : "s"}`;
  if (countEl) countEl.classList.toggle("is-empty", count === 0);
  if (navCount) {
    navCount.textContent = String(count);
    navCount.hidden = count === 0;
  }
  if (empty) empty.classList.toggle("is-hidden", count > 0);
  if (cart) cart.classList.toggle("is-hidden", count === 0);
  if (totalEl) totalEl.textContent = money(state.saved?.total || 0, savedCurrency());
  if (list) list.innerHTML = items.map(rowMarkup).join("");
  const visitorHint = document.getElementById("visitor-hint");
  if (visitorHint) visitorHint.classList.toggle("is-hidden", Boolean(state.owner));
}

async function removeItem(id) {
  try {
    const result = await api.saved({ action: "remove", id });
    patch({ saved: result.saved });
    toast("Removed from saved pieces.");
  } catch (error) {
    toast(error.message, true);
  }
}

async function clearSaved() {
  if (!savedItems().length) return;
  try {
    const result = await api.saved({ action: "clear" });
    patch({ saved: result.saved });
    toast("Saved pieces cleared.");
  } catch (error) {
    toast(error.message, true);
  }
}

async function addLook(id) {
  if (onBoardIds().has(id)) {
    toast("Already on the look.");
    return;
  }
  await addToBoard(id);
}

export function initSaved() {
  document.getElementById("btn-clear-saved")?.addEventListener("click", clearSaved);

  document.getElementById("saved-list")?.addEventListener("click", (event) => {
    const editPrice = event.target.closest("[data-edit-price]");
    if (editPrice) {
      event.preventDefault();
      editCardPrice(editPrice);
      return;
    }
    const remove = event.target.closest("[data-saved-remove]");
    if (remove) {
      removeItem(remove.dataset.savedRemove);
      return;
    }
    const look = event.target.closest("[data-saved-look]");
    if (look) addLook(look.dataset.savedLook);
  });

  onChange(renderSaved);
  renderSaved();
}
