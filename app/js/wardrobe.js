import { api } from "./api.js";
import { addToBoard } from "./board.js";
import { buyMarkup } from "./buy.js";
import { escapeHtml, imageTag, toast, truncate } from "./dom.js";
import { t, tCategory } from "./i18n.js";
import { money, onChange, patch, state } from "./state.js";

const searchState = {
  results: [],
  query: "",
  vendor: "",
  currency: "",
  country: "",
  preferredKey: "",
  sizingKey: "",
  preferredUsed: false,
  preferredFallback: false,
  loading: false,
};
let searchReqSeq = 0;
let importing = false;

function activePreferredDomains() {
  const raw = Array.isArray(state.profile?.preferred_stores)
    ? state.profile.preferred_stores
    : [];
  if (!raw.length) return [];
  const valid = new Set(state.vendors.map((v) => v.domain));
  return raw.filter((domain) => valid.has(domain));
}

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

function isProductUrl(value) {
  return /^https?:\/\/\S+/i.test(String(value || "").trim());
}

function syncSmartBarMode() {
  const form = document.getElementById("search-form");
  const input = document.getElementById("search-input");
  const submit = document.getElementById("search-submit");
  if (!input) return;
  const urlMode = isProductUrl(input.value);
  form?.classList.toggle("is-url-mode", urlMode);
  if (submit && !importing) {
    submit.textContent = urlMode ? t("wardrobe.import_btn") : t("wardrobe.search_btn");
  }
}

function renderVendors() {
  const select = document.getElementById("search-vendor");
  if (!select) return;
  const current = select.value;
  const preferred = activePreferredDomains();
  const total = state.vendors.length;

  const options = [];
  if (preferred.length > 0) {
    options.push(
      `<option value="">${escapeHtml(t("wardrobe.preferred_stores_opt", { count: preferred.length }))}</option>`,
    );
    options.push(
      `<option value="all">${escapeHtml(t("wardrobe.all_stores_count", { count: total }))}</option>`,
    );
  } else {
    options.push(`<option value="">${escapeHtml(t("wardrobe.all_stores"))}</option>`);
  }
  for (const vendor of state.vendors) {
    options.push(
      `<option value="${escapeHtml(vendor.domain)}">${escapeHtml(vendor.name)}</option>`,
    );
  }
  select.innerHTML = options.join("");

  if (current === "all" && preferred.length > 0) {
    select.value = "all";
  } else if (current && state.vendors.some((v) => v.domain === current)) {
    select.value = current;
  } else {
    select.value = "";
  }

  const count = document.getElementById("wardrobe-count");
  if (count) {
    count.textContent =
      preferred.length > 0
        ? t("wardrobe.count_preferred", { preferred: preferred.length, total })
        : total === 1
          ? t("wardrobe.count_stores_one")
          : t("wardrobe.count_stores_many", { count: total });
  }
  const input = document.getElementById("search-input");
  if (input) {
    if (preferred.length > 0 && select.value === "") {
      input.placeholder =
        preferred.length === 1
          ? t("wardrobe.search_preferred_placeholder_one")
          : t("wardrobe.search_preferred_placeholder_many", { count: preferred.length });
    } else if (total) {
      input.placeholder =
        total === 1
          ? t("wardrobe.search_all_placeholder_one")
          : t("wardrobe.search_all_placeholder_many", { count: total });
    } else {
      input.placeholder = t("wardrobe.search_placeholder");
    }
  }
}

function activeSizingKey() {
  const p = state.profile || {};
  return [
    p.gender || "",
    p.fit || "",
    p.height_cm ?? "",
    p.bust_cm ?? "",
    p.waist_cm ?? "",
    p.hips_cm ?? "",
    p.inseam_cm ?? "",
    p.shoulder_cm ?? "",
    p.shoe_size ?? "",
    p.shoe_size_system || "",
    p.language || "",
  ].join("|");
}

function cardMarkup(item) {
  const onBoard = onBoardIds().has(item.id);
  const saved = savedIds().has(item.id);
  const badge = tCategory(item.category);
  const rec = item.size_recommendation;
  const hasRecSize = Boolean(rec && rec.size && rec.recommended !== null);
  const isOneSize = hasRecSize && /^(one size|מידה אחת)$/i.test(String(rec.size));
  const recLabel = !hasRecSize
    ? ""
    : isOneSize
      ? rec.size
      : rec.estimated
        ? t("wardrobe.size_suggested_short", { size: rec.size })
        : t("board.size_prefix", { size: rec.size });
  const sizeChip = hasRecSize
    ? `<span class="result-card__size${rec.estimated ? " is-est" : ""}" title="${escapeHtml(
        rec.note || "",
      )}">${escapeHtml(recLabel)}</span>`
    : "";
  const image = imageTag(item.image, item.title);
  const linkedImage = item.url
    ? `<a class="result-card__link" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer" aria-label="${escapeHtml(
        t("buy.shop_aria", { title: item.title }),
      )}">${image}</a>`
    : image;
  return `
    <article class="result-card">
      <div class="result-card__img">
        ${linkedImage}
        ${badge ? `<span class="result-card__badge">${escapeHtml(badge)}</span>` : ""}
        <button class="result-card__add ${onBoard ? "is-added" : ""}" data-add-result="${escapeHtml(
          item.id
        )}" data-url="${escapeHtml(item.url)}" title="${escapeHtml(
          onBoard ? t("wardrobe.already_on_board") : t("wardrobe.add_to_look")
        )}" aria-label="${escapeHtml(t("wardrobe.add_to_look"))}: ${escapeHtml(item.title)}">${onBoard ? "✓" : "+"}</button>
      </div>
      <div class="result-card__meta">
        <div class="result-card__meta-top">
          <span class="result-card__vendor">${escapeHtml(item.vendor || vendorName(item.domain))}</span>
          ${sizeChip}
        </div>
        <p class="result-card__title" dir="auto">${escapeHtml(item.title)}</p>
        <div class="result-card__row">
          <span class="result-card__price">${item.price_is_from ? `<small>${escapeHtml(t("wardrobe.from"))}</small> ` : ""}${money(item.price, item.currency || state.profile?.currency)}</span>
          <button type="button" class="result-card__save ${saved ? "is-saved" : ""}" data-save-result="${escapeHtml(
            item.id
          )}" data-url="${escapeHtml(item.url)}" aria-pressed="${saved ? "true" : "false"}" title="${escapeHtml(
            saved ? t("wardrobe.remove_saved_title") : t("wardrobe.save_to_buy_title")
          )}">${escapeHtml(saved ? t("board.saved") : t("board.save"))}</button>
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
    statusEl.textContent = t("wardrobe.searching");
    return;
  }
  if (!searchState.query) {
    statusEl.classList.add("is-hidden");
    statusEl.textContent = "";
    return;
  }
  statusEl.classList.remove("is-hidden");
  if (!searchState.results.length) {
    statusEl.textContent = t("wardrobe.no_results");
    return;
  }
  const shops = new Set(searchState.results.map((item) => item.vendor));
  const count = searchState.results.length;
  if (searchState.preferredFallback) {
    statusEl.textContent =
      count === 1
        ? t("wardrobe.results_fallback_one", { shops: shops.size })
        : t("wardrobe.results_fallback_many", { count, shops: shops.size });
    return;
  }
  if (searchState.preferredUsed) {
    statusEl.textContent =
      count === 1
        ? t("wardrobe.results_preferred_one", { shops: shops.size })
        : t("wardrobe.results_preferred_many", { count, shops: shops.size });
    return;
  }
  statusEl.textContent = t("wardrobe.results_all", { count, shops: shops.size });
}

async function executeSearch(query, vendor, { keepExisting = false } = {}) {
  const seq = ++searchReqSeq;
  const currency = String(state.profile?.currency || "ILS").toUpperCase();
  const country = String(state.profile?.country || "IL").toUpperCase();
  const preferredKey = activePreferredDomains().join(",");
  searchState.loading = true;
  searchState.query = query;
  searchState.vendor = vendor;
  searchState.currency = currency;
  searchState.country = country;
  searchState.preferredKey = preferredKey;
  searchState.sizingKey = activeSizingKey();
  searchState.preferredUsed = false;
  searchState.preferredFallback = false;
  if (!keepExisting) searchState.results = [];
  renderSearch();
  try {
    const result = await api.search(query, vendor);
    if (seq !== searchReqSeq) return;
    searchState.results = result.results || [];
    searchState.preferredUsed = Boolean(result.preferred_used);
    searchState.preferredFallback = Boolean(result.preferred_fallback);
  } catch (error) {
    if (seq !== searchReqSeq) return;
    toast(error.message, true);
    if (!keepExisting) searchState.results = [];
  } finally {
    if (seq === searchReqSeq) {
      searchState.loading = false;
      renderSearch();
    }
  }
}

async function runSearch(event) {
  event.preventDefault();
  const input = document.getElementById("search-input");
  const vendor = document.getElementById("search-vendor")?.value || "";
  const query = (input?.value || "").trim();
  if (!query) {
    toast(t("wardrobe.type_keyword_toast"), true);
    input?.focus();
    return;
  }
  if (isProductUrl(query)) {
    await importProductUrl(query);
    return;
  }
  await executeSearch(query, vendor);
}

function refreshSearchIfStale() {
  if (!searchState.query || searchState.loading) return;
  const currency = String(state.profile?.currency || "ILS").toUpperCase();
  const country = String(state.profile?.country || "IL").toUpperCase();
  const preferred = activePreferredDomains();
  const preferredKey = preferred.join(",");
  const preferredChanged = !searchState.vendor && preferredKey !== searchState.preferredKey;
  const sizingChanged = activeSizingKey() !== searchState.sizingKey;
  if (
    currency === searchState.currency &&
    country === searchState.country &&
    !preferredChanged &&
    !sizingChanged
  ) {
    return;
  }
  const vendorStillValid =
    (searchState.vendor === "all" && preferred.length > 0) ||
    (searchState.vendor && state.vendors.some((v) => v.domain === searchState.vendor));
  const nextVendor = vendorStillValid ? searchState.vendor : "";
  const select = document.getElementById("search-vendor");
  if (select && !vendorStillValid) select.value = "";
  executeSearch(searchState.query, nextVendor, {
    keepExisting: country === searchState.country && !preferredChanged,
  });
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
    toast(t("wardrobe.already_on_board_toast"));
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
    toast(
      added
        ? t("wardrobe.added_to_look_toast", { title: truncate(item.title, 32) })
        : t("wardrobe.added_to_wardrobe_toast"),
    );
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
      toast(t("saved.removed_toast"));
      return;
    }
    let itemId = id;
    if (!wardrobeIds().has(id)) {
      const item = await importIntoWardrobe(url);
      itemId = item.id;
    }
    const result = await api.saved({ action: "add", id: itemId });
    patch({ saved: result.saved });
    toast(t("saved.saved_toast"));
  } catch (error) {
    toast(error.message, true);
  } finally {
    delete button.dataset.busy;
    renderSearch();
  }
}

async function importProductUrl(rawUrl) {
  if (importing) return;
  const url = String(rawUrl || "").trim();
  if (!url) {
    toast(t("wardrobe.paste_link_toast"), true);
    return;
  }
  importing = true;
  const input = document.getElementById("search-input");
  const submit = document.getElementById("search-submit");
  if (submit) {
    submit.disabled = true;
    submit.textContent = t("wardrobe.importing_btn");
  }
  try {
    const item = await importIntoWardrobe(url);
    const added = await addToBoard(item.id);
    toast(
      added
        ? t("wardrobe.imported_toast", { title: truncate(item.title, 34) })
        : t("wardrobe.added_to_wardrobe_toast"),
    );
    if (input) input.value = "";
  } catch (error) {
    toast(error.message, true);
  } finally {
    importing = false;
    if (submit) submit.disabled = false;
    syncSmartBarMode();
  }
}

export function initWardrobe() {
  renderVendors();
  renderSearch();

  const searchForm = document.getElementById("search-form");
  const searchInput = document.getElementById("search-input");
  const searchVendor = document.getElementById("search-vendor");
  searchForm?.addEventListener("submit", runSearch);
  searchInput?.addEventListener("input", syncSmartBarMode);
  searchVendor?.addEventListener("change", renderVendors);
  searchInput?.addEventListener("paste", (event) => {
    const pasted = event.clipboardData?.getData("text")?.trim() || "";
    if (!isProductUrl(pasted)) return;
    const replacesAll =
      !searchInput.value.trim() ||
      (searchInput.selectionStart === 0 && searchInput.selectionEnd === searchInput.value.length);
    if (!replacesAll) return;
    event.preventDefault();
    searchInput.value = pasted;
    syncSmartBarMode();
    importProductUrl(pasted);
  });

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
    refreshSearchIfStale();
  });
}
