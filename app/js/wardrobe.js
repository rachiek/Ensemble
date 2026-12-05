import { api } from "./api.js";
import { addToBoard } from "./board.js";
import { buyMarkup } from "./buy.js";
import { escapeHtml, imageTag, toast, truncate } from "./dom.js";
import { money, onChange, patch, state } from "./state.js";

const searchState = { results: [], query: "", loading: false };
let importing = false;

function savedIds() {
  return new Set((state.wardrobe?.items || []).map((item) => item.id));
}

function onBoardIds() {
  return new Set(state.outfit?.item_ids || []);
}

function vendorName(domain) {
  return state.vendors.find((vendor) => vendor.domain === domain)?.name || domain;
}

function renderVendors() {
  const select = document.getElementById("search-vendor");
  if (!select) return;
  const current = select.value;
  select.innerHTML =
    '<option value="">All stores</option>' +
    state.vendors.map((vendor) => `<option value="${escapeHtml(vendor.domain)}">${escapeHtml(vendor.name)}</option>`).join("");
  select.value = current && state.vendors.some((v) => v.domain === current) ? current : "";
}

function cardMarkup(item, { saved = false } = {}) {
  const onBoard = onBoardIds().has(item.id);
  const inRail = savedIds().has(item.id);
  const badge = item.category && item.category !== "other" ? item.category : "";
  const image = imageTag(item.image, item.title);
  const linkedImage = item.url
    ? `<a class="result-card__link" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer" aria-label="Shop ${escapeHtml(
        item.title
      )}">${image}</a>`
    : image;
  return `
    <article class="result-card">
      <div class="result-card__img">
        ${linkedImage}
        ${badge ? `<span class="result-card__badge">${escapeHtml(badge)}</span>` : ""}
        <button class="result-card__add ${onBoard ? "is-added" : ""}" data-add-${saved ? "saved" : "result"}="${escapeHtml(
          item.id
        )}" data-url="${escapeHtml(item.url)}" title="${
          onBoard ? "Already on the board" : inRail ? "Add to the board" : "Save and add to the board"
        }" aria-label="Add ${escapeHtml(item.title)}">${onBoard ? "✓" : "+"}</button>
        ${saved ? `<button class="result-card__remove" data-remove-saved="${escapeHtml(item.id)}" aria-label="Remove from wardrobe" title="Remove from wardrobe">×</button>` : ""}
      </div>
      <div class="result-card__meta">
        <span class="result-card__vendor">${escapeHtml(item.vendor || vendorName(item.domain))}</span>
        <p class="result-card__title">${escapeHtml(item.title)}</p>
        <span class="result-card__price">${money(item.price, item.currency || state.profile?.currency)}</span>
        ${buyMarkup(item, item.size_recommendation?.size || "", { compact: true })}
      </div>
    </article>`;
}

function renderSaved() {
  const items = state.wardrobe?.items || [];
  const count = document.getElementById("wardrobe-count");
  if (count) count.textContent = `${items.length} saved`;
  const grid = document.getElementById("wardrobe-grid");
  const empty = document.getElementById("wardrobe-empty");
  if (empty) empty.classList.toggle("is-hidden", items.length > 0);
  if (grid) grid.innerHTML = items.map((item) => cardMarkup(item, { saved: true })).join("");
}

function renderSearch() {
  const resultsEl = document.getElementById("search-results");
  const statusEl = document.getElementById("search-status");
  if (!resultsEl || !statusEl) return;

  resultsEl.innerHTML = searchState.results.map((item) => cardMarkup(item)).join("");

  if (searchState.loading) {
    statusEl.classList.remove("is-hidden");
    statusEl.textContent = "Searching the live rail…";
    return;
  }
  if (!searchState.query) {
    statusEl.classList.add("is-hidden");
    statusEl.textContent = "";
    return;
  }
  statusEl.classList.remove("is-hidden");
  if (!searchState.results.length) {
    statusEl.textContent = "Nothing matched in the connected shops. Try a broader term or paste a product link.";
    return;
  }
  const shops = new Set(searchState.results.map((item) => item.vendor));
  statusEl.textContent = `${searchState.results.length} pieces across ${shops.size} store${
    shops.size === 1 ? "" : "s"
  } · prices live`;
}

async function runSearch(event) {
  event.preventDefault();
  const input = document.getElementById("search-input");
  const vendor = document.getElementById("search-vendor")?.value || "";
  const query = (input?.value || "").trim();
  if (!query) {
    toast("Type something to search.", true);
    input?.focus();
    return;
  }
  searchState.loading = true;
  searchState.query = query;
  searchState.results = [];
  renderSearch();
  try {
    const result = await api.search(query, vendor);
    searchState.results = result.results || [];
  } catch (error) {
    toast(error.message, true);
    searchState.results = [];
  } finally {
    searchState.loading = false;
    renderSearch();
  }
}

async function handleAddResult(button) {
  const id = button.dataset.addResult;
  const url = button.dataset.url;
  if (!id || !url || button.dataset.busy) return;
  if (onBoardIds().has(id)) {
    toast("Already on the board.");
    return;
  }

  if (savedIds().has(id)) {
    await addToBoard(id);
    return;
  }

  button.dataset.busy = "1";
  const original = button.textContent;
  button.textContent = "…";
  try {
    const result = await api.addItem(url);
    patch({ wardrobe: result.wardrobe, outfit: result.outfit });
    const added = await addToBoard(result.item.id);
    toast(added ? `${truncate(result.item.title, 32)} added to the board.` : "Saved to your rail.");
  } catch (error) {
    toast(error.message, true);
  } finally {
    delete button.dataset.busy;
    button.textContent = original;
    renderSearch();
  }
}

async function handleAddSaved(button) {
  const id = button.dataset.addSaved;
  if (!id) return;
  if (onBoardIds().has(id)) {
    toast("Already on the board.");
    return;
  }
  await addToBoard(id);
}

async function handleRemoveSaved(button) {
  const id = button.dataset.removeSaved;
  if (!id) return;
  try {
    const result = await api.removeItem(id);
    patch({ wardrobe: result.wardrobe, outfit: result.outfit });
    toast("Removed from your rail.");
  } catch (error) {
    toast(error.message, true);
  }
}

async function importProduct(event) {
  event.preventDefault();
  if (importing) return;
  const input = document.getElementById("import-url");
  const url = (input?.value || "").trim();
  if (!url) {
    toast("Paste a product link first.", true);
    return;
  }
  importing = true;
  const submit = event.target.querySelector("button");
  const original = submit?.textContent;
  if (submit) {
    submit.disabled = true;
    submit.textContent = "Importing…";
  }
  try {
    const result = await api.addItem(url);
    patch({ wardrobe: result.wardrobe, outfit: result.outfit });
    const added = await addToBoard(result.item.id);
    toast(added ? `${truncate(result.item.title, 34)} imported and placed on the board.` : "Piece saved to your rail.");
    if (input) input.value = "";
  } catch (error) {
    toast(error.message, true);
  } finally {
    importing = false;
    if (submit) {
      submit.disabled = false;
      submit.textContent = original;
    }
  }
}

export function initWardrobe() {
  renderVendors();
  renderSaved();
  renderSearch();

  document.getElementById("search-form")?.addEventListener("submit", runSearch);
  document.getElementById("import-form")?.addEventListener("submit", importProduct);

  document.getElementById("search-results")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-add-result]");
    if (button) handleAddResult(button);
  });

  document.getElementById("wardrobe-grid")?.addEventListener("click", (event) => {
    const add = event.target.closest("[data-add-saved]");
    if (add) {
      handleAddSaved(add);
      return;
    }
    const remove = event.target.closest("[data-remove-saved]");
    if (remove) handleRemoveSaved(remove);
  });

  onChange(() => {
    renderVendors();
    renderSaved();
    renderSearch();
  });
}
