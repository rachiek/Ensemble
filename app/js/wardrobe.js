import { api } from "./api.js";
import { addToBoard } from "./board.js";
import { buyMarkup } from "./buy.js";
import { escapeHtml, imageTag, toast, truncate } from "./dom.js";
import { money, onChange, patch, state } from "./state.js";

const searchState = { results: [], query: "", loading: false };
let importing = false;

function wardrobeIds() {
  return new Set((state.wardrobe?.items || []).map((item) => item.id));
}

function savedIds() {
  return new Set((state.saved?.items || []).map((item) => item.id));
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
  const count = document.getElementById("wardrobe-count");
  if (count) {
    const total = state.vendors.length;
    count.textContent = `${total} store${total === 1 ? "" : "s"}`;
  }
}

function cardMarkup(item) {
  const onBoard = onBoardIds().has(item.id);
  const saved = savedIds().has(item.id);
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
        <button class="result-card__add ${onBoard ? "is-added" : ""}" data-add-result="${escapeHtml(
          item.id
        )}" data-url="${escapeHtml(item.url)}" title="${
          onBoard ? "Already on the board" : "Add to the look"
        }" aria-label="Add ${escapeHtml(item.title)} to the look">${onBoard ? "✓" : "+"}</button>
      </div>
      <div class="result-card__meta">
        <span class="result-card__vendor">${escapeHtml(item.vendor || vendorName(item.domain))}</span>
        <p class="result-card__title">${escapeHtml(item.title)}</p>
        <div class="result-card__row">
          <span class="result-card__price">${item.price_is_from ? "<small>from</small> " : ""}${money(item.price, item.currency || state.profile?.currency)}</span>
          <button type="button" class="result-card__save ${saved ? "is-saved" : ""}" data-save-result="${escapeHtml(
            item.id
          )}" data-url="${escapeHtml(item.url)}" aria-pressed="${saved ? "true" : "false"}" title="${
            saved ? "Remove from saved pieces" : "Save this piece to buy"
          }">${saved ? "Saved" : "Save"}</button>
        </div>
        ${buyMarkup(item, item.size_recommendation?.size || "", { compact: true })}
      </div>
    </article>`;
}

function renderSearch() {
  const resultsEl = document.getElementById("search-results");
  const statusEl = document.getElementById("search-status");
  const emptyEl = document.getElementById("search-empty");
  if (!resultsEl || !statusEl) return;

  resultsEl.innerHTML = searchState.results.map((item) => cardMarkup(item)).join("");
  if (emptyEl) emptyEl.classList.toggle("is-hidden", searchState.loading || Boolean(searchState.query));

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

async function importIntoWardrobe(url) {
  const result = await api.addItem(url);
  patch({ wardrobe: result.wardrobe, outfit: result.outfit, saved: result.saved });
  return result.item;
}

async function handleAddResult(button) {
  const id = button.dataset.addResult;
  const url = button.dataset.url;
  if (!id || button.dataset.busy) return;
  if (onBoardIds().has(id)) {
    toast("Already on the board.");
    return;
  }

  if (wardrobeIds().has(id)) {
    await addToBoard(id);
    return;
  }

  button.dataset.busy = "1";
  const original = button.textContent;
  button.textContent = "…";
  try {
    const item = await importIntoWardrobe(url);
    const added = await addToBoard(item.id);
    toast(added ? `${truncate(item.title, 32)} added to the look.` : "Piece added to your wardrobe.");
  } catch (error) {
    toast(error.message, true);
  } finally {
    delete button.dataset.busy;
    button.textContent = original;
    renderSearch();
  }
}

async function handleSaveResult(button) {
  const id = button.dataset.saveResult;
  const url = button.dataset.url;
  if (!id || button.dataset.busy) return;

  button.dataset.busy = "1";
  button.textContent = "…";
  try {
    if (savedIds().has(id)) {
      const result = await api.saved({ action: "remove", id });
      patch({ saved: result.saved });
      toast("Removed from saved pieces.");
      return;
    }
    let itemId = id;
    if (!wardrobeIds().has(id)) {
      const item = await importIntoWardrobe(url);
      itemId = item.id;
    }
    const result = await api.saved({ action: "add", id: itemId });
    patch({ saved: result.saved });
    toast("Saved for your shopping list.");
  } catch (error) {
    toast(error.message, true);
  } finally {
    delete button.dataset.busy;
    renderSearch();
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
    const item = await importIntoWardrobe(url);
    const added = await addToBoard(item.id);
    toast(added ? `${truncate(item.title, 34)} imported and placed on the look.` : "Piece added to your wardrobe.");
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
  renderSearch();

  document.getElementById("search-form")?.addEventListener("submit", runSearch);
  document.getElementById("import-form")?.addEventListener("submit", importProduct);

  document.getElementById("search-results")?.addEventListener("click", (event) => {
    const save = event.target.closest("[data-save-result]");
    if (save) {
      handleSaveResult(save);
      return;
    }
    const add = event.target.closest("[data-add-result]");
    if (add) handleAddResult(add);
  });

  onChange(() => {
    renderVendors();
    renderSearch();
  });
}
