import { api } from "./api.js";
import { closeModal, escapeHtml, imageTag, openModal, toast } from "./dom.js";
import { getLanguage, t, tCategory } from "./i18n.js";
import { money, onChange, patch, state } from "./state.js";

const SHARE_ID_RE = /^[A-Za-z0-9_-]{6,20}$/;

const shareCache = new Map();
let activeShareDialogData = null;
let activeSharedLook = null;
let activeSharedLookError = false;
let activeSharedLookLoading = false;
let shareInFlight = false;
let loadingToBoard = false;
let navCallbacks = { openStylist: null, openLookBoard: null };

export function sharedLookIdFromLocation(loc = typeof window !== "undefined" ? window.location : null) {
  if (!loc) return "";
  const pathname = String(loc.pathname || "");
  const pathMatch = pathname.match(/^\/look\/([A-Za-z0-9_-]{6,20})\/?$/);
  if (pathMatch) return pathMatch[1];
  try {
    const params = new URLSearchParams(loc.search || "");
    const fromQuery = String(params.get("look") || "").trim();
    if (SHARE_ID_RE.test(fromQuery)) return fromQuery;
  } catch {
    // ignore malformed query
  }
  return "";
}

function clearSharedLookFromUrl() {
  if (typeof window === "undefined" || !window.history?.replaceState) return;
  const pathname = String(window.location.pathname || "");
  const search = String(window.location.search || "");
  if (/^\/look\/[A-Za-z0-9_-]{6,20}\/?$/.test(pathname)) {
    window.history.replaceState(null, "", "/");
    return;
  }
  try {
    const params = new URLSearchParams(search);
    if (params.has("look")) {
      params.delete("look");
      const qs = params.toString();
      window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname || "/");
    }
  } catch {
    // ignore
  }
}

function isMobileShareContext() {
  if (typeof navigator === "undefined" || typeof navigator.share !== "function") return false;
  if (typeof window === "undefined") return false;
  try {
    if (window.matchMedia?.("(pointer: coarse)")?.matches) return true;
    if (window.matchMedia?.("(max-width: 880px)")?.matches) return true;
  } catch {
    // ignore
  }
  return false;
}

function buildShareCopy(share) {
  const title = String(share?.title || "").trim();
  const base = t("share.share_text");
  return title ? `${base} — ${title}` : base;
}

function buildWhatsAppHref(url, share) {
  const text = `${buildShareCopy(share)}\n${url}`;
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

async function copyTextToClipboard(text) {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall back to execCommand below
    }
  }
  if (typeof document === "undefined") return false;
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    ta.style.pointerEvents = "none";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand?.("copy");
    ta.remove();
    return Boolean(ok);
  } catch {
    return false;
  }
}

function currentBoardCacheKey() {
  const outfit = state.outfit || {};
  const ids = [...(outfit.item_ids || [])].map(String).sort().join("|");
  const title = String(outfit.title || "").trim();
  const currency = String(outfit.currency || state.profile?.currency || "ILS").toUpperCase();
  const renderUrl = String(outfit.render?.url || "");
  return `board:${ids}:${title}:${currency}:${renderUrl}`;
}

function savedLookCacheKey(look) {
  const ids = [...(look?.item_ids || [])].map(String).sort().join("|");
  const title = String(look?.title || "").trim();
  const currency = String(state.profile?.currency || "ILS").toUpperCase();
  const renderUrl = String(look?.render?.url || "");
  return `look:${look?.id || ""}:${ids}:${title}:${currency}:${renderUrl}`;
}

function renderShareDialog() {
  const data = activeShareDialogData;
  if (!data) return;
  const titleEl = document.getElementById("share-dialog-title");
  const subEl = document.getElementById("share-dialog-sub");
  const urlInput = document.getElementById("share-link-input");
  const waLink = document.getElementById("btn-share-whatsapp");
  const nativeBtn = document.getElementById("btn-share-native");

  const share = data.share || {};
  const count = (share.items || []).length;
  const countLabel =
    count === 1 ? t("board.piece_one") : t("board.piece_many", { count });
  const totalLabel = money(share.total || 0, share.currency || "ILS");
  const lookName = share.title || t("share.default_title");

  if (titleEl) titleEl.textContent = lookName;
  if (subEl) subEl.textContent = `${totalLabel} · ${countLabel}`;
  if (urlInput) urlInput.value = data.url;
  if (waLink) waLink.href = buildWhatsAppHref(data.url, share);
  if (nativeBtn) {
    const canNative = typeof navigator !== "undefined" && typeof navigator.share === "function";
    nativeBtn.classList.toggle("is-hidden", !canNative);
  }
}

function openShareDialog(data) {
  activeShareDialogData = data;
  renderShareDialog();
  openModal("modal-share");
}

async function performShare({ cacheKey, payload }) {
  if (shareInFlight) return;
  shareInFlight = true;
  const boardBtn = document.getElementById("btn-share-look");
  if (boardBtn) boardBtn.setAttribute("aria-busy", "true");
  try {
    let result = shareCache.get(cacheKey);
    if (!result) {
      result = await api.shareOutfit(payload);
      if (result?.url) shareCache.set(cacheKey, result);
    }
    const shareUrl =
      result.url ||
      (typeof window !== "undefined" && result.path ? `${window.location.origin}${result.path}` : "");
    const normalized = { ...result, url: shareUrl };

    if (isMobileShareContext()) {
      try {
        await navigator.share({
          title: normalized.share?.title || t("share.default_title"),
          text: buildShareCopy(normalized.share),
          url: shareUrl,
        });
        return;
      } catch (err) {
        if (err && err.name === "AbortError") return;
        // Fall back to the share dialog on non-cancel failures
      }
    }

    openShareDialog(normalized);
  } catch (error) {
    toast(error.message || t("share.error_toast"), true);
  } finally {
    shareInFlight = false;
    if (boardBtn) boardBtn.removeAttribute("aria-busy");
  }
}

export async function shareCurrentBoard() {
  const items = state.outfit?.items || [];
  if (!items.length) {
    toast(t("share.empty_toast"), true);
    return;
  }
  await performShare({
    cacheKey: currentBoardCacheKey(),
    payload: {
      ...(state.outfit?.title ? { title: state.outfit.title } : {}),
    },
  });
}

export async function shareSavedLook(lookId) {
  const look = (state.looks?.items || []).find((entry) => entry.id === lookId);
  if (!look) {
    toast(t("share.error_toast"), true);
    return;
  }
  await performShare({
    cacheKey: savedLookCacheKey(look),
    payload: { look_id: look.id },
  });
}

function sharedItemMarkup(item, index, shareId, fallbackCurrency) {
  const currency = item.currency || fallbackCurrency || "ILS";
  const categoryLabel = tCategory(item.category);
  const metaBits = [item.vendor || item.domain || "", categoryLabel, item.color || ""].filter(Boolean);
  const image = imageTag(item.image_url, item.title);
  const productUrl = item.product_url || "";
  const trackAttrs = `data-share-buy-id="${escapeHtml(shareId)}" data-share-buy-index="${index}" data-buy-kind="shop"`;
  const linkedImage = productUrl
    ? `<a class="shared-look-item__media" ${trackAttrs} href="${escapeHtml(productUrl)}" target="_blank" rel="noopener noreferrer" aria-label="${escapeHtml(t("buy.shop_aria", { title: item.title }))}">${image}</a>`
    : `<div class="shared-look-item__media">${image}</div>`;
  const shopBtn = productUrl
    ? `<a class="btn btn--primary btn--sm shared-look-item__shop" ${trackAttrs} href="${escapeHtml(productUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(t("buy.shop"))} <span aria-hidden="true">↗</span></a>`
    : "";

  return `
    <article class="shared-look-item">
      ${linkedImage}
      <div class="shared-look-item__body">
        <span class="shared-look-item__meta">${escapeHtml(metaBits.join(" · "))}</span>
        <h3 class="shared-look-item__title" dir="auto">${escapeHtml(item.title)}</h3>
        <div class="shared-look-item__foot">
          <strong class="shared-look-item__price">${escapeHtml(money(item.price, currency))}</strong>
          ${shopBtn}
        </div>
      </div>
    </article>`;
}

function renderSharedLookModal() {
  const titleEl = document.getElementById("shared-look-title");
  const summaryEl = document.getElementById("shared-look-summary");
  const bodyEl = document.getElementById("shared-look-content");
  const loadBtn = document.getElementById("btn-shared-load-board");

  if (!bodyEl) return;

  if (activeSharedLookLoading) {
    if (titleEl) titleEl.textContent = t("share.loading_title");
    if (summaryEl) summaryEl.textContent = "";
    if (loadBtn) loadBtn.classList.add("is-hidden");
    bodyEl.innerHTML = `<p class="shared-look__status">${escapeHtml(t("share.loading_body"))}</p>`;
    return;
  }

  if (activeSharedLookError || !activeSharedLook) {
    if (titleEl) titleEl.textContent = t("share.not_found_title");
    if (summaryEl) summaryEl.textContent = "";
    if (loadBtn) loadBtn.classList.add("is-hidden");
    bodyEl.innerHTML = `<p class="shared-look__status">${escapeHtml(t("share.not_found_body"))}</p>`;
    return;
  }

  const share = activeSharedLook;
  const items = Array.isArray(share.items) ? share.items : [];
  const countLabel =
    items.length === 1 ? t("board.piece_one") : t("board.piece_many", { count: items.length });
  const totalLabel = money(share.total || 0, share.currency || "ILS");
  const stores = [...new Set(items.map((it) => it.vendor).filter(Boolean))];
  const summaryParts = [totalLabel, countLabel];
  if (stores.length) summaryParts.push(stores.slice(0, 3).join(", "));

  if (titleEl) titleEl.textContent = share.title || t("share.default_title");
  if (summaryEl) summaryEl.textContent = summaryParts.join(" · ");
  if (loadBtn) {
    loadBtn.classList.toggle("is-hidden", items.length === 0);
    loadBtn.disabled = loadingToBoard;
    loadBtn.textContent = loadingToBoard ? t("share.loading_to_board") : t("share.try_on_board");
  }

  const heroHtml = share.render_url
    ? `<figure class="shared-look__hero">
        <img src="${escapeHtml(share.render_url)}" alt="${escapeHtml(share.title || t("share.default_title"))}" loading="eager" />
      </figure>`
    : "";

  const itemsHtml = items
    .map((item, idx) => sharedItemMarkup(item, idx, share.id, share.currency))
    .join("");

  bodyEl.innerHTML = `
    ${heroHtml}
    <div class="shared-look__list">${itemsHtml}</div>
  `;
}

export async function openSharedLookFromUrl(shareId) {
  const cleanId = String(shareId || "").trim();
  if (!SHARE_ID_RE.test(cleanId)) return false;

  activeSharedLook = null;
  activeSharedLookError = false;
  activeSharedLookLoading = true;
  renderSharedLookModal();
  openModal("modal-shared-look");

  try {
    const share = await api.getSharedLook(cleanId);
    activeSharedLook = share;
    activeSharedLookError = false;
  } catch {
    activeSharedLook = null;
    activeSharedLookError = true;
  } finally {
    activeSharedLookLoading = false;
    renderSharedLookModal();
  }
  return true;
}

async function handleLoadSharedToBoard() {
  if (!activeSharedLook?.id || loadingToBoard) return;
  loadingToBoard = true;
  renderSharedLookModal();
  try {
    const result = await api.loadSharedLook(activeSharedLook.id);
    patch({
      ...(result.outfit ? { outfit: result.outfit } : {}),
      ...(result.wardrobe ? { wardrobe: result.wardrobe } : {}),
    });
    closeModal("modal-shared-look");
    clearSharedLookFromUrl();
    toast(t("share.loaded_to_board_toast"));
    navCallbacks.openLookBoard?.();
  } catch (error) {
    toast(error.message || t("share.error_toast"), true);
  } finally {
    loadingToBoard = false;
    renderSharedLookModal();
  }
}

export function initShare({ openStylist = null, openLookBoard = null } = {}) {
  navCallbacks = { openStylist, openLookBoard };

  document.getElementById("btn-share-copy")?.addEventListener("click", async () => {
    const url = activeShareDialogData?.url || document.getElementById("share-link-input")?.value || "";
    if (!url) return;
    const copied = await copyTextToClipboard(url);
    if (copied) {
      toast(t("share.copied_toast"));
    } else {
      const input = document.getElementById("share-link-input");
      if (input) {
        input.focus();
        input.select?.();
      }
      toast(t("share.copy_fallback_toast"));
    }
  });

  document.getElementById("btn-share-native")?.addEventListener("click", async () => {
    const data = activeShareDialogData;
    if (!data?.url || typeof navigator?.share !== "function") return;
    try {
      await navigator.share({
        title: data.share?.title || t("share.default_title"),
        text: buildShareCopy(data.share),
        url: data.url,
      });
    } catch (err) {
      if (err && err.name !== "AbortError") {
        toast(t("share.error_toast"), true);
      }
    }
  });

  document.getElementById("btn-shared-style-own")?.addEventListener("click", () => {
    closeModal("modal-shared-look");
    clearSharedLookFromUrl();
    navCallbacks.openStylist?.();
  });

  document.getElementById("btn-shared-load-board")?.addEventListener("click", handleLoadSharedToBoard);

  document.querySelectorAll("#modal-shared-look [data-close-modal]").forEach((el) => {
    el.addEventListener("click", () => {
      clearSharedLookFromUrl();
    });
  });

  onChange(() => {
    if (document.getElementById("modal-share")?.classList.contains("is-open")) {
      renderShareDialog();
    }
    if (document.getElementById("modal-shared-look")?.classList.contains("is-open")) {
      renderSharedLookModal();
    }
  });

  // Reference getLanguage so module imports stay clean even when tree-shaken
  void getLanguage;
}
