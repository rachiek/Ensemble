import { api } from "./api.js";
import { cartHref } from "./buy.js";
import { escapeHtml, imageTag, toast } from "./dom.js";
import { getLanguage, t } from "./i18n.js";
import { shareCurrentBoard, shareSavedLook } from "./share.js";
import { money, onChange, patch, state } from "./state.js";

function emptySizesMarkup(hasItems = false) {
  if (hasItems) {
    return `<p class="muted">${t("board.empty_sizes_no_measure_html")}</p>`;
  }
  return `<p class="muted">${escapeHtml(t("board.empty_sizes"))}</p>`;
}

function paletteSwatches(outfit) {
  const swatches = outfit.palette?.swatches || [];
  if (!swatches.length) return '<span class="palette__empty">—</span>';
  const seen = new Set();
  return swatches
    .filter((swatch) => {
      if (!swatch?.hex || seen.has(swatch.hex)) return false;
      seen.add(swatch.hex);
      return true;
    })
    .map(
      (swatch) =>
        `<span class="palette__dot" style="background:${escapeHtml(swatch.hex)}" data-name="${escapeHtml(
          swatch.name || swatch.hex
        )}" title="${escapeHtml(swatch.name || swatch.hex)}"></span>`
    )
    .join("");
}

function harmonyMarkup(outfit) {
  const palette = outfit.palette;
  const scoreEl = document.getElementById("harmony-score");
  const labelEl = document.getElementById("harmony-label");
  const wrap = document.getElementById("harmony");
  if (!scoreEl || !labelEl || !wrap) return;

  const key = JSON.stringify([getLanguage(), palette?.score || 0, palette?.label || ""]);
  if (scoreEl === lastHarmonyNode && key === lastHarmonyKey) return;
  lastHarmonyNode = scoreEl;
  lastHarmonyKey = key;

  if (!palette || !palette.score) {
    wrap.classList.add("harmony--empty");
    scoreEl.textContent = "—";
    scoreEl.style.background = "";
    labelEl.textContent = t("board.colour_story");
    return;
  }

  wrap.classList.remove("harmony--empty");
  const degrees = Math.round((palette.score / 100) * 360);
  scoreEl.innerHTML = `<span>${palette.score}</span>`;
  scoreEl.style.background = `conic-gradient(var(--olive) ${degrees}deg, var(--paper-deep) 0deg)`;
  labelEl.textContent = palette.label;
}

function cardMarkup(item, index) {
  const rec = item.size_recommendation;
  const low = rec && rec.confidence < 0.55;
  const saved = (state.saved?.items || []).some((piece) => piece.id === item.id);
  const sizePrice = Number(item.size_price || 0);
  const isFrom = Boolean(item.price_is_from);
  const sizeDiffers =
    rec && sizePrice > 0 && Math.abs(sizePrice - Number(item.price || 0)) >= 0.01;
  const sizeTitle = [
    rec?.note || "",
    sizeDiffers ? t("board.size_price_store", { size: rec.size, price: money(sizePrice, outfitCurrency()) }) : "",
    isFrom ? t("board.price_varies") : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const isOneSize = /^(one size|מידה אחת)$/i.test(String(rec?.size || ""));
  const isPrompt = !rec || rec.recommended === null;
  const isEstimated = Boolean(rec && rec.estimated && !isPrompt && !isOneSize);
  const pillText = rec
    ? rec.recommended === null || isOneSize
      ? rec.size
      : isEstimated
        ? t("board.size_suggested", { size: rec.size })
        : t("board.size_prefix", { size: rec.size })
    : t("board.add_measurements_cta");
  const sizePill = isPrompt
    ? `<button type="button" class="size-pill size-pill--prompt" data-open-profile title="${escapeHtml(
        rec?.note || t("board.add_measurements_title"),
      )}">${escapeHtml(pillText)}</button>`
    : `<span class="size-pill ${low ? "size-pill--low" : ""}${isEstimated ? " size-pill--est" : ""}" title="${escapeHtml(
        sizeTitle,
      )}">${escapeHtml(pillText)}</span>`;
  const inlineNote = rec?.note
    ? `<p class="look-card__fit-note${low ? " is-low" : ""}">${escapeHtml(rec.note)}${
        rec.alternate ? escapeHtml(t("board.also_consider", { alt: rec.alternate })) : ""
      }</p>`
    : "";
  const image = imageTag(item.image, item.title);
  const linkedImage = item.url
    ? `<a class="look-card__link" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer" aria-label="${escapeHtml(
        t("buy.shop_aria", { title: item.title })
      )}">${image}</a>`
    : image;
  const cart = cartHref(item, rec?.size || "");
  const track = item.id ? ` data-buy-item="${escapeHtml(item.id)}"` : "";
  const shopAction = item.url
    ? `<a class="look-card__action look-card__action--shop"${track} data-buy-kind="shop" href="${escapeHtml(
        item.url
      )}" target="_blank" rel="noopener noreferrer">${escapeHtml(t("buy.shop"))} <span aria-hidden="true">↗</span></a>`
    : "";
  const cartAction = cart
    ? `<a class="look-card__action look-card__action--cart"${track} data-buy-kind="cart" href="${escapeHtml(
        cart
      )}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(
        rec?.size ? t("buy.add_size_board_cart_title", { size: rec.size }) : t("buy.add_to_cart")
      )}">${escapeHtml(t("buy.cart"))}</a>`
    : "";
  return `
    <article class="look-card" style="--i:${index}" data-card="${escapeHtml(item.id)}">
      <div class="look-card__media">
        <div class="look-card__img">${linkedImage}</div>
        <button class="look-card__remove" data-remove="${escapeHtml(item.id)}" title="${escapeHtml(t("board.remove_from_board"))}" aria-label="${escapeHtml(t("board.remove_from_board"))}: ${escapeHtml(
          item.title
        )}">×</button>
      </div>
      <div class="look-card__info">
        <div class="look-card__meta-top">
          <span class="look-card__vendor">${escapeHtml(item.vendor || "")}</span>
          ${sizePill}
        </div>
        <h3 class="look-card__title" dir="auto">${escapeHtml(item.title)}</h3>
        ${inlineNote}
        <div class="look-card__price-row">
          <button type="button" class="look-card__price look-card__price--edit${item.price_overridden ? " is-overridden" : ""}" data-edit-price="${escapeHtml(item.id)}" data-price="${escapeHtml(String(item.price ?? 0))}" data-currency="${escapeHtml(outfitCurrency())}" title="${escapeHtml(t("board.edit_price_title"))}">${isFrom ? `<small>${escapeHtml(t("wardrobe.from"))}</small> ` : ""}${money(item.price, outfitCurrency())}</button>
        </div>
        <div class="look-card__actions">
          ${shopAction}
          ${cartAction}
          <button type="button" class="look-card__action look-card__action--save ${saved ? "is-saved" : ""}" data-save-board="${escapeHtml(
            item.id
          )}" aria-pressed="${saved ? "true" : "false"}" title="${escapeHtml(
            saved ? t("wardrobe.remove_saved_title") : t("board.save_piece_title")
          )}">${escapeHtml(saved ? t("board.saved") : t("board.save"))}</button>
        </div>
      </div>
    </article>`;
}

function outfitCurrency() {
  return state.outfit?.currency || state.profile?.currency || "ILS";
}

/* ---------------- board views ---------------- */

const BOARD_VIEW_KEY = "ensemble.boardView";

const VIEWS = ["cards", "mannequin"];
let boardView = "cards";
try {
  const saved = localStorage.getItem(BOARD_VIEW_KEY);
  if (VIEWS.includes(saved)) boardView = saved;
} catch {
  /* private mode — keep the default */
}

function setBoardView(view) {
  boardView = VIEWS.includes(view) ? view : "cards";
  try {
    localStorage.setItem(BOARD_VIEW_KEY, boardView);
  } catch {
    /* ignore */
  }
  renderBoard();
}

function renderViewToggle() {
  document.querySelectorAll("[data-board-view]").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.boardView === boardView);
  });
}

/* ---------------- generated mannequin ---------------- */

let renderBusy = false;
let renderError = "";
let renderRateLimited = false;
let renderRateLimitReason = "";
let lastOutfitKey = "";
let lastLookbookKey = "";
let lastLookbookNode = null;
let lastBoardGridKey = "";
let lastBoardGridNode = null;
let lastHarmonyKey = "";
let lastHarmonyNode = null;
let lastPaletteHtml = "";
let lastPaletteNode = null;
let lastSizesKey = "";
let lastSizesNode = null;
let lastBudgetCaptionKey = "";
let lastBudgetCaptionNode = null;
let sizeBlockUserToggled = false;

function profileBoardFingerprint() {
  const p = state.profile;
  if (!p) return null;
  return {
    currency: p.currency || "",
    country: p.country || "",
    gender: p.gender || "",
    fit: p.fit || "",
    shoe_size: p.shoe_size ?? "",
    shoe_size_system: p.shoe_size_system || "",
    height_cm: p.height_cm ?? "",
    bust_cm: p.bust_cm ?? "",
    waist_cm: p.waist_cm ?? "",
    hips_cm: p.hips_cm ?? "",
    inseam_cm: p.inseam_cm ?? "",
    shoulder_cm: p.shoulder_cm ?? "",
    underbust_cm: p.underbust_cm ?? "",
  };
}

function boardGridKey(outfit, items) {
  const lang = getLanguage();
  if (boardView === "mannequin") {
    return JSON.stringify([
      "mannequin",
      lang,
      items.length,
      outfit.item_ids || [],
      outfit.render || null,
      Boolean(outfit.render_stale),
      renderBusy,
      renderError,
      renderRateLimited,
      renderRateLimitReason,
      Boolean(state.owner),
      state.quota?.tier || "",
      state.quota?.mannequins?.remaining ?? null,
      state.quota?.mannequins?.limit ?? null,
      Boolean(state.quota?.unlimited),
      imageSettings(),
    ]);
  }
  return JSON.stringify([
    "cards",
    lang,
    outfitCurrency(),
    profileBoardFingerprint(),
    items.map((item) => ({
      id: item.id,
      title: item.title,
      vendor: item.vendor,
      image: item.image,
      url: item.url,
      price: item.price,
      price_overridden: Boolean(item.price_overridden),
      price_is_from: Boolean(item.price_is_from),
      size_price: item.size_price ?? null,
      cart_url: item.cart_url || "",
      can_cart: Boolean(item.can_cart),
      size_recommendation: item.size_recommendation || null,
    })),
  ]);
}

function syncSavedCardButtons(grid) {
  if (!grid || boardView !== "cards") return;
  const savedIds = new Set((state.saved?.items || []).map((piece) => piece.id));
  grid.querySelectorAll("[data-save-board]").forEach((btn) => {
    const id = btn.dataset.saveBoard;
    const isSaved = savedIds.has(id);
    btn.classList.toggle("is-saved", isSaved);
    btn.setAttribute("aria-pressed", isSaved ? "true" : "false");
    btn.title = isSaved ? t("wardrobe.remove_saved_title") : t("board.save_piece_title");
    const nextLabel = isSaved ? t("board.saved") : t("board.save");
    if (btn.textContent !== nextLabel) btn.textContent = nextLabel;
  });
}

/* ---------------- saved looks ---------------- */

function sameItemSet(a, b) {
  const left = [...(a || [])].map(String).sort();
  const right = [...(b || [])].map(String).sort();
  return left.length > 0 && left.length === right.length && left.every((id, index) => id === right[index]);
}

function activeSavedLook() {
  const current = state.outfit?.item_ids || [];
  if (!current.length) return null;
  return (state.looks?.items || []).find((look) => sameItemSet(look.item_ids, current)) || null;
}

function lookTileMarkup(look, activeId) {
  const rawTitle = look.title || t("board.untitled_look");
  const title = escapeHtml(rawTitle);
  const image = look.render?.url
    ? `<img src="${escapeHtml(look.render.url)}" alt="${title}" loading="lazy" />`
    : look.covers?.length
      ? `<span class="look-tile__collage look-tile__collage--${Math.min(look.covers.length, 4)}">${look.covers
          .slice(0, 4)
          .map(
            (src) =>
              `<img src="${escapeHtml(src)}" alt="" loading="lazy" onerror="var d=document.createElement('div');d.className='img-fallback';d.setAttribute('aria-hidden','true');d.textContent='◇';this.replaceWith(d);" />`
          )
          .join("")}</span>`
      : `<span class="look-tile__empty" aria-hidden="true">${escapeHtml(
          (look.title || "?").trim().slice(0, 1).toUpperCase()
        )}</span>`;
  const pieces =
    look.piece_count === 1
      ? t("board.piece_one")
      : t("board.piece_many", { count: look.piece_count });
  const badge = look.render?.url ? `<span class="look-tile__badge">${escapeHtml(t("board.ai_look_badge"))}</span>` : "";
  const missing = look.missing_count ? t("board.removed_suffix", { count: look.missing_count }) : "";
  return `
    <div class="look-tile${look.id === activeId ? " is-active" : ""}" data-look-id="${escapeHtml(look.id)}">
      <button type="button" class="look-tile__open" data-load-look="${escapeHtml(look.id)}" title="${escapeHtml(t("board.put_back_title", { title: rawTitle }))}">
        <span class="look-tile__frame">${image}${badge}</span>
        <span class="look-tile__name" dir="auto">${title}</span>
        <span class="look-tile__meta">${escapeHtml(pieces)}${escapeHtml(missing)}</span>
      </button>
      <button type="button" class="look-tile__share" data-share-look="${escapeHtml(look.id)}" aria-label="${escapeHtml(t("board.share_look_title"))}: ${title}" title="${escapeHtml(t("board.share_look_title"))}">
        <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7"/>
          <polyline points="16 6 12 2 8 6"/>
          <line x1="12" y1="2" x2="12" y2="15"/>
        </svg>
      </button>
      <button type="button" class="look-tile__delete" data-delete-look="${escapeHtml(look.id)}" aria-label="${escapeHtml(t("board.delete_look_title"))}: ${title}" title="${escapeHtml(t("board.delete_look_title"))}">×</button>
    </div>`;
}

function renderLookbook() {
  const box = document.getElementById("lookbook");
  const rail = document.getElementById("lookbook-rail");
  if (!box || !rail) return;
  const looks = state.looks?.items || [];
  const activeId = activeSavedLook()?.id || "";
  const key = JSON.stringify([getLanguage(), activeId, looks]);
  if (rail === lastLookbookNode && key === lastLookbookKey) return;
  lastLookbookNode = rail;
  lastLookbookKey = key;
  box.classList.toggle("is-hidden", looks.length === 0);
  if (!looks.length) {
    rail.innerHTML = "";
    return;
  }
  const scroll = rail.scrollLeft;
  rail.innerHTML = looks.map((look) => lookTileMarkup(look, activeId)).join("");
  rail.scrollLeft = scroll;
}

function syncSavedLookRender(render) {
  if (!render?.url) return;
  const looks = state.looks?.items || [];
  if (!looks.length) return;
  let changed = false;
  const next = looks.map((look) => {
    if (!sameItemSet(look.item_ids, state.outfit?.item_ids)) return look;
    if (look.render?.url === render.url) return look;
    changed = true;
    return {
      ...look,
      render: {
        url: render.url,
        model: render.model || "",
        provider: render.provider || "",
        created_at: render.created_at || 0,
      },
    };
  });
  if (changed) patch({ looks: { ...state.looks, items: next, count: next.length } });
}

async function saveLook() {
  if (!(state.outfit?.items || []).length) {
    toast(t("board.save_empty_toast"), true);
    return;
  }
  const active = activeSavedLook();
  const count = state.looks?.items?.length || 0;
  const fallback = active?.title || state.outfit?.title || t("board.look_num", { num: count + 1 });
  const raw = window.prompt(t("board.save_prompt"), fallback);
  if (raw === null) return;
  const title = String(raw).trim().slice(0, 60);
  try {
    const result = await api.saveLook({
      title,
      ...(active ? { id: active.id } : {}),
    });
    patch({
      looks: result.looks,
      ...(result.outfit ? { outfit: result.outfit } : {}),
    });
    const saved = (result.looks?.items || []).find((look) => look.id === result.saved_look_id);
    const label = saved?.title || title || fallback;
    toast(
      result.created === false
        ? t("board.look_updated_toast", { label })
        : t("board.look_saved_toast", { label }),
    );
  } catch (error) {
    toast(error.message, true);
  }
}

async function loadLook(lookId) {
  const look = (state.looks?.items || []).find((entry) => entry.id === lookId);
  if (look && sameItemSet(look.item_ids, state.outfit?.item_ids)) return;
  try {
    const result = await api.loadLook(lookId);
    patch({
      outfit: result.outfit,
      ...(result.looks ? { looks: result.looks } : {}),
    });
    toast(t("board.look_loaded_toast", { label: look?.title || t("board.your_saved_look") }));
  } catch (error) {
    toast(error.message, true);
  }
}

async function deleteLook(lookId) {
  const look = (state.looks?.items || []).find((entry) => entry.id === lookId);
  const label = look?.title || t("board.this_look");
  if (!window.confirm(t("board.delete_look_confirm", { label }))) return;
  try {
    const result = await api.deleteLook(lookId);
    patch({ looks: result.looks });
    toast(t("board.look_deleted_toast"));
  } catch (error) {
    toast(error.message, true);
  }
}

const GHOST_SVG = `
  <svg class="mannequin__ghost" viewBox="0 0 96 180" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <ellipse cx="48" cy="14" rx="7" ry="9"/>
    <path d="M44 23v6M52 23v6"/>
    <path d="M34 31c4-2 9-2 14-2s10 0 14 2"/>
    <path d="M34 31c-4 1-7 4-8 10l-4 28c-.6 4-.8 8-.2 12l-2.3 9c-.6 2.5.4 4.8 2 5.2 1.5.4 2.8-.8 3.3-3l1.2-5.5 1.1 3.8c.5 1.6 1.8 2 2.7 1.2.8-.7.8-2 .4-3.5l-1.5-7.2c.6-4 1.6-10 2.8-18l2.5-15"/>
    <path d="M62 31c4 1 7 4 8 10l4 28c.6 4 .8 8 .2 12l2.3 9c.6 2.5-.4 4.8-2 5.2-1.5.4-2.8-.8-3.3-3l-1.2-5.5-1.1 3.8c-.5 1.6-1.8 2-2.7 1.2-.8-.7-.8-2-.4-3.5l1.5-7.2c-.6-4-1.6-10-2.8-18l-2.5-15"/>
    <path d="M34 48c1.5 9 2.5 16 1.5 23-1.2 8-4.5 13-4.5 21 0 5 1 9 2 14"/>
    <path d="M62 48c-1.5 9-2.5 16-1.5 23 1.2 8 4.5 13 4.5 21 0 5-1 9-2 14"/>
    <path d="M33 106l2.5 34c.5 8 1 16 1.2 24l-4.2 6.5c-1.2 1.8-.3 3.5 1.8 3.5h8.2c1.8 0 2.7-1.2 2.5-3l-.5-6.5c.3-9 1-20 1.8-32l1.7-22"/>
    <path d="M63 106l-2.5 34c-.5 8-1 16-1.2 24l4.2 6.5c1.2 1.8.3 3.5-1.8 3.5h-8.2c-1.8 0-2.7-1.2-2.5-3l.5-6.5c-.3-9-1-20-1.8-32l-1.7-22"/>
    <path d="M36 70h24" stroke-dasharray="2 3"/>
    <path d="M26 175h44" stroke-opacity="0.35"/>
  </svg>`;

function timeAgo(seconds) {
  const stamp = Number(seconds || 0);
  if (!stamp) return "";
  const diff = Math.max(0, Math.round(Date.now() / 1000) - stamp);
  if (diff < 75) return t("time.just_now");
  if (diff < 3600) return t("time.min_ago", { n: Math.max(1, Math.round(diff / 60)) });
  if (diff < 86400) return t("time.h_ago", { n: Math.round(diff / 3600) });
  return t("time.d_ago", { n: Math.round(diff / 86400) });
}

function imageSettings() {
  return state.settings?.image || {};
}

function mannequinQuotaNote() {
  const quota = state.quota;
  if (!quota) return "";
  if (quota.unlimited || state.owner) return t("mannequin.unlimited_owner");
  const m = quota.mannequins;
  if (!m || m.limit === null || m.limit === undefined) return "";
  return m.limit === 1
    ? t("mannequin.remaining_one", { remaining: m.remaining })
    : t("mannequin.remaining_many", { remaining: m.remaining, limit: m.limit });
}

function mannequinStatus(items) {
  if (renderBusy) return t("mannequin.status_busy");
  if (renderRateLimited) {
    return renderRateLimitReason === "global_limit"
      ? t("mannequin.status_global_limit")
      : t("mannequin.status_user_limit");
  }
  if (renderError) return state.owner ? t("mannequin.status_error_owner") : t("mannequin.status_error_visitor");
  const entry = state.outfit?.render;
  if (entry?.url) {
    return t("mannequin.status_render", {
      model: entry.model || entry.provider || "studio",
      ago: timeAgo(entry.created_at),
    });
  }
  const img = imageSettings();
  if (img.ready) {
    const quotaText = mannequinQuotaNote();
    const base =
      items.length === 1
        ? t("mannequin.status_ready_one")
        : t("mannequin.status_ready_many", { count: items.length });
    return quotaText ? `${base} ${quotaText}.` : base;
  }
  if (!state.owner) return t("mannequin.status_unavailable");
  if (img.choice === "none") return t("mannequin.status_off");
  if (!img.provider) return t("mannequin.status_no_provider");
  return t("mannequin.status_no_key");
}

function mannequinMarkup(outfit, items) {
  const entry = outfit.render;
  const image = imageSettings();
  const busyVeil = renderBusy
    ? `<div class="mannequin__veil"><span class="mannequin__spinner" aria-hidden="true"></span><span>${escapeHtml(t("mannequin.redressing"))}</span></div>`
    : "";

  if (entry?.url) {
    return `
      <div class="mannequin mannequin--image" aria-busy="${renderBusy}">
        <figure class="mannequin__frame">
          <img src="${escapeHtml(entry.url)}" alt="${escapeHtml(t("board.view_mannequin"))}" />
          <span class="mannequin__badge">${escapeHtml(t("mannequin.badge"))}</span>
          ${busyVeil}
          <div class="mannequin__tools">
            <button type="button" class="mannequin__tool" data-generate-look="force">${escapeHtml(t("mannequin.regenerate"))}</button>
            <a class="mannequin__tool" href="${escapeHtml(entry.url)}" download="ensemble-look.png">${escapeHtml(t("mannequin.download"))}</a>
          </div>
        </figure>
        ${renderError ? `<p class="mannequin__error">${escapeHtml(renderError)}</p>` : ""}
      </div>`;
  }

  if (renderBusy) {
    return `
      <div class="mannequin mannequin--busy" aria-busy="true">
        <div class="mannequin__frame mannequin__frame--busy">
          ${GHOST_SVG}
          <span class="mannequin__spinner" aria-hidden="true"></span>
        </div>
      </div>`;
  }

  if (renderRateLimited) {
    const isGlobal = renderRateLimitReason === "global_limit";
    const limitCount = state.quota?.mannequins?.limit ?? state.limits?.free_mannequins_per_day ?? 3;
    const globalCount = state.quota?.mannequins?.global_limit ?? state.limits?.global_mannequins_per_day ?? 20;
    const title = isGlobal
      ? t("mannequin.limit_global_title", { count: globalCount })
      : limitCount === 1
        ? t("mannequin.limit_user_title_one")
        : t("mannequin.limit_user_title_many", { count: limitCount });
    const upgradeLabel = t("mannequin.upgrade_pro") || "Upgrade to Pro";
    const isProShopper = state.quota?.tier === "pro" || state.quota?.tier === "plus";
    return `
      <div class="mannequin mannequin--setup">
        <div class="mannequin__stage">
          ${GHOST_SVG}
          <p class="mannequin__kicker">${escapeHtml(t("mannequin.limit_kicker"))}</p>
          <p class="mannequin__title">${escapeHtml(title)}</p>
          <p class="mannequin__hint">${escapeHtml(renderError)}</p>
          <div class="mannequin__actions">
            ${!isGlobal && !isProShopper ? `<button type="button" class="btn btn--oxblood btn--sm" data-open-plans="mannequin_limit">${escapeHtml(upgradeLabel)}</button>` : ""}
            <button type="button" class="btn btn--line btn--sm" data-board-view="cards">${escapeHtml(t("mannequin.back_to_cards"))}</button>
          </div>
        </div>
      </div>`;
  }

  if (renderError) {
    return `
      <div class="mannequin mannequin--setup">
        <div class="mannequin__stage">
          ${GHOST_SVG}
          <p class="mannequin__kicker">${escapeHtml(t("mannequin.error_kicker"))}</p>
          <p class="mannequin__title">${escapeHtml(t("mannequin.error_title"))}</p>
          <p class="mannequin__error">${escapeHtml(renderError)}</p>
          <button type="button" class="btn btn--primary btn--sm" data-generate-look>${escapeHtml(t("mannequin.try_again"))}</button>
          ${state.owner ? `<button type="button" class="text-link" data-open-settings="engine">${escapeHtml(t("mannequin.check_image_settings"))}</button>` : ""}
        </div>
      </div>`;
  }

  if (!image.ready) {
    if (!state.owner) {
      return `
        <div class="mannequin mannequin--setup">
          <div class="mannequin__stage">
            ${GHOST_SVG}
            <p class="mannequin__kicker">${escapeHtml(t("mannequin.kicker"))}</p>
            <p class="mannequin__title">${escapeHtml(t("mannequin.inactive_title"))}</p>
            <p class="mannequin__hint">${escapeHtml(t("mannequin.inactive_hint"))}</p>
            <button type="button" class="btn btn--line btn--sm" data-board-view="cards">${escapeHtml(t("mannequin.view_cards"))}</button>
          </div>
        </div>`;
    }
    const off = image.choice === "none";
    const noProvider = !image.provider;
    const title = off
      ? "Renders are switched off."
      : noProvider
      ? "Pick an image model."
      : "Dress one mannequin in these pieces.";
    const hint = off
      ? "Turn mannequin renders back on in Settings, then this tab will wear all the pieces at once."
      : noProvider
      ? "Auto follows the chat provider when it can make images. Anthropic and OpenRouter cannot, so choose OpenAI or Gemini for renders."
      : `Each product shot shows one piece on its own, so the cards only ever show fragments. An image model can wear all ${items.length} pieces at once and show the look as one outfit.`;
    const action = off ? "Open settings" : noProvider ? "Choose a provider" : "Add an image key";
    const footnote = off
      ? ""
      : `<p class="mannequin__hint mannequin__hint--small">Nano Banana (Gemini) or GPT Image. The key stays on this server.</p>`;
    return `
      <div class="mannequin mannequin--setup">
        <div class="mannequin__stage">
          ${GHOST_SVG}
          <p class="mannequin__kicker">${escapeHtml(t("mannequin.kicker"))}</p>
          <p class="mannequin__title">${title}</p>
          <p class="mannequin__hint">${hint}</p>
          <button type="button" class="btn btn--primary btn--sm" data-open-settings="engine">${action}</button>
          ${footnote}
        </div>
      </div>`;
  }

  const quotaNote = mannequinQuotaNote();
  const isProShopper = state.quota?.tier === "pro" || state.quota?.tier === "plus" || state.owner || state.quota?.unlimited;
  const readyHint =
    items.length === 1
      ? t("mannequin.ready_hint_one")
      : t("mannequin.ready_hint_many", { count: items.length });
  return `
    <div class="mannequin mannequin--setup">
      <div class="mannequin__stage">
        ${GHOST_SVG}
        <p class="mannequin__kicker">${escapeHtml(t("mannequin.kicker"))}</p>
        <p class="mannequin__title">${escapeHtml(t("mannequin.ready_title"))}</p>
        <p class="mannequin__hint">${escapeHtml(readyHint)}</p>
        <button type="button" class="btn btn--primary btn--sm" data-generate-look>${escapeHtml(t("mannequin.generate_btn"))}</button>
        ${
          quotaNote
            ? `<p class="mannequin__hint mannequin__hint--small">${escapeHtml(quotaNote)}${!isProShopper ? ` · <button type="button" class="text-link" data-open-plans="mannequin_ready">${escapeHtml(t("chat.see_pro"))}</button>` : ""}</p>`
            : ""
        }
      </div>
    </div>`;
}

async function generateLook(force = false) {
  if (renderBusy) return;
  if (!(state.outfit?.items || []).length) {
    toast(t("mannequin.add_first_toast"), true);
    return;
  }
  renderBusy = true;
  renderError = "";
  renderRateLimited = false;
  renderRateLimitReason = "";
  renderBoard();
  try {
    const result = await api.renderLook(force);
    patch({
      outfit: result.outfit,
      ...(result.settings ? { settings: result.settings } : {}),
      ...(result.quota ? { quota: result.quota } : {}),
    });
    syncSavedLookRender(result.outfit?.render);
    toast(result.cached ? t("mannequin.cached_toast") : t("mannequin.ready_toast"));
  } catch (error) {
    if (error.status === 429) {
      renderRateLimited = true;
      renderRateLimitReason = error.data?.reason || "user_limit";
      const limitCount =
        error.data?.quota?.mannequins?.limit ??
        state.quota?.mannequins?.limit ??
        state.limits?.free_mannequins_per_day ??
        3;
      renderError =
        error.message && !/^Request failed/i.test(error.message)
          ? error.message
          : t("mannequin.limit_fallback", { count: limitCount });
      toast(renderError, true);
    } else {
      renderError = error.message;
      toast(
        state.outfit?.render?.url
          ? t("mannequin.refresh_failed_toast")
          : t("mannequin.render_failed_toast"),
        true,
      );
    }
    const extra = {};
    if (error.data?.settings) extra.settings = error.data.settings;
    if (error.data?.quota) extra.quota = error.data.quota;
    if (Object.keys(extra).length) patch(extra);
  } finally {
    renderBusy = false;
    renderBoard();
  }
}

function ensureLabel(canvas) {
  let label = document.getElementById("board-label");
  if (!label) {
    label = document.createElement("p");
    label.id = "board-label";
    label.className = "board-label";
    label.setAttribute("aria-live", "polite");
    canvas.appendChild(label);
  }
  return label;
}

function renderEmpty(show) {
  const empty = document.getElementById("look-empty");
  const grid = document.getElementById("look-grid");
  if (empty) empty.classList.toggle("is-hidden", !show);
  if (grid) grid.classList.toggle("is-hidden", show);
}

export function renderBoard() {
  const outfit = state.outfit;
  if (!outfit) return;

  const titleEl = document.getElementById("look-title");
  if (titleEl) {
    titleEl.textContent =
      outfit.title ||
      (outfit.items?.length ? t("board.default_active_title") : t("board.default_empty_title"));
  }

  const canvas = document.getElementById("look-canvas");
  if (!canvas) return;

  let grid = document.getElementById("look-grid");
  if (!grid) {
    grid = document.createElement("div");
    grid.id = "look-grid";
    grid.className = "look-grid";
    canvas.appendChild(grid);
  }

  const items = outfit.items || [];
  renderEmpty(items.length === 0);

  const shareBtn = document.getElementById("btn-share-look");
  if (shareBtn) {
    shareBtn.disabled = items.length === 0;
  }

  const outfitKey = (outfit.item_ids || []).join("|");
  if (outfitKey !== lastOutfitKey) {
    lastOutfitKey = outfitKey;
    renderError = "";
    renderRateLimited = false;
    renderRateLimitReason = "";
  }

  renderLookbook();

  const nextGridKey = boardGridKey(outfit, items);
  const gridNeedsRebuild = grid !== lastBoardGridNode || nextGridKey !== lastBoardGridKey;

  if (boardView === "mannequin") {
    grid.classList.toggle("look-grid--board", true);
    grid.classList.toggle("look-grid--single", false);
    if (gridNeedsRebuild) {
      lastBoardGridNode = grid;
      lastBoardGridKey = nextGridKey;
      grid.innerHTML = mannequinMarkup(outfit, items);
    }

    const label = ensureLabel(canvas);
    label.hidden = items.length === 0;
    const status = mannequinStatus(items);
    label.dataset.default = status;
    label.textContent = status;
  } else {
    grid.classList.toggle("look-grid--board", false);
    grid.classList.toggle("look-grid--single", items.length === 1);
    if (gridNeedsRebuild) {
      lastBoardGridNode = grid;
      lastBoardGridKey = nextGridKey;
      grid.innerHTML = items.map(cardMarkup).join("");
    } else {
      syncSavedCardButtons(grid);
    }
    const label = document.getElementById("board-label");
    if (label) label.hidden = true;
  }
  renderViewToggle();

  harmonyMarkup(outfit);

  const noteEl = document.getElementById("harmony-note");
  if (noteEl) {
    const hasNotes = Boolean(outfit.palette?.score && outfit.palette?.notes);
    noteEl.textContent = hasNotes ? outfit.palette.notes : "";
    noteEl.classList.toggle("is-hidden", !hasNotes);
  }

  const paletteEl = document.getElementById("palette");
  if (paletteEl) {
    const swatchesHtml = paletteSwatches(outfit);
    if (paletteEl !== lastPaletteNode || swatchesHtml !== lastPaletteHtml) {
      lastPaletteNode = paletteEl;
      lastPaletteHtml = swatchesHtml;
      paletteEl.innerHTML = swatchesHtml;
    }
  }

  const total = Number(outfit.total) || 0;
  const budget = Number(outfit.budget) || 0;
  const currency = outfitCurrency();

  const totalEl = document.getElementById("budget-total");
  if (totalEl) totalEl.textContent = money(total, currency);
  const limitEl = document.getElementById("budget-limit");
  if (limitEl) {
    limitEl.hidden = !budget;
    limitEl.textContent = budget
      ? t("board.of_budget", { budget: money(budget, currency) })
      : "";
  }

  const bar = document.getElementById("budget-bar");
  if (bar) bar.style.width = `${budget ? Math.min(100, (total / budget) * 100) : 0}%`;

  const block = document.querySelector(".budget-block");
  if (block) block.classList.toggle("is-over", Boolean(outfit.over_budget));

  const caption = document.getElementById("budget-caption");
  if (caption) {
    const captionKey = JSON.stringify([getLanguage(), budget, total, Boolean(outfit.over_budget), currency]);
    if (caption !== lastBudgetCaptionNode || captionKey !== lastBudgetCaptionKey) {
      lastBudgetCaptionNode = caption;
      lastBudgetCaptionKey = captionKey;
      if (!budget) {
        caption.innerHTML = t("board.budget_no_cap_html");
      } else if (outfit.over_budget) {
        caption.textContent = t("board.budget_over", { amount: money(total - budget, currency) });
      } else {
        caption.textContent = t("board.budget_remaining", { amount: money(budget - total, currency) });
      }
    }
  }

  const sizesEl = document.getElementById("size-list");
  const sizeBlock = document.getElementById("size-block");
  const sizeCountEl = document.getElementById("size-notes-count");
  if (sizesEl) {
    const sizes = outfit.sizes || [];
    if (sizeCountEl) {
      sizeCountEl.textContent = sizes.length ? `(${sizes.length})` : "";
    }
    if (sizeBlock && !sizeBlockUserToggled && sizes.length > 0 && !sizeBlock.open) {
      sizeBlock.open = true;
    }
    const sizesKey = JSON.stringify([getLanguage(), items.length > 0, sizes]);
    if (sizesEl !== lastSizesNode || sizesKey !== lastSizesKey) {
      lastSizesNode = sizesEl;
      lastSizesKey = sizesKey;
      sizesEl.innerHTML = sizes.length
        ? sizes
            .map((row) => {
              const low = row.confidence < 0.55;
              const estTag = row.estimated
                ? ` <span class="size-row__est">${escapeHtml(t("board.size_est_tag"))}</span>`
                : "";
              return `<div class="size-row">
              <span class="size-row__title" dir="auto" title="${escapeHtml(row.title)}">${escapeHtml(row.title)}</span>
              <span class="size-row__size ${low ? "low" : ""}">${escapeHtml(row.size)}${estTag}</span>
              <span class="size-row__note">${escapeHtml(row.note || "")}${
                row.alternate ? escapeHtml(t("board.also_consider", { alt: row.alternate })) : ""
              }</span>
            </div>`;
            })
            .join("")
        : emptySizesMarkup(items.length > 0);
    }
  }

  updateChrome(outfit);
}

export function updateChrome(outfit = state.outfit) {
  const mobileLookCount = document.getElementById("mobile-look-count");
  if (mobileLookCount) {
    const count = (outfit?.items || outfit?.item_ids || []).length;
    mobileLookCount.textContent = String(count);
    mobileLookCount.hidden = count === 0;
  }
  const chip = document.getElementById("budget-chip-value");
  if (!chip) return;
  const total = Number(outfit?.total) || 0;
  const budget = Number(outfit?.budget) || 0;
  const currency = outfit?.currency || state.profile?.currency || "ILS";
  chip.textContent = budget ? `${money(total, currency)} / ${money(budget, currency)}` : money(total, currency);
  const wrap = document.getElementById("budget-chip");
  if (wrap) wrap.classList.toggle("is-over", Boolean(outfit?.over_budget));
}

async function toggleSaved(itemId) {
  const saved = (state.saved?.items || []).some((piece) => piece.id === itemId);
  try {
    const result = saved
      ? await api.saved({ action: "remove", id: itemId })
      : await api.saved({ action: "add", id: itemId });
    patch({ saved: result.saved });
    toast(saved ? t("saved.removed_toast") : t("saved.saved_toast"));
  } catch (error) {
    toast(error.message, true);
  }
}

export async function addToBoard(itemId, { silent = false } = {}) {
  const current = state.outfit?.item_ids || [];
  if (current.includes(itemId)) return false;
  if (current.length >= 8) {
    toast(t("board.board_full_toast"), true);
    return false;
  }
  try {
    const result = await api.setOutfit([...current, itemId]);
    patch({ outfit: result.outfit });
    if (!silent) toast(t("board.added_toast"));
    return true;
  } catch (error) {
    toast(error.message, true);
    return false;
  }
}

async function removeFromBoard(itemId) {
  try {
    const ids = (state.outfit?.item_ids || []).filter((id) => id !== itemId);
    const result = await api.setOutfit(ids);
    patch({ outfit: result.outfit });
  } catch (error) {
    toast(error.message, true);
  }
}

async function clearBoard() {
  if (!(state.outfit?.items || []).length) return;
  try {
    const result = await api.setOutfit([]);
    patch({ outfit: result.outfit });
    toast(t("board.cleared_toast"));
  } catch (error) {
    toast(error.message, true);
  }
}

export async function editCardPrice(button) {
  const id = button.dataset.editPrice;
  const currency = button.dataset.currency || outfitCurrency();
  const raw = window.prompt(t("board.edit_price_prompt", { currency }), button.dataset.price || "");
  if (raw === null) return;
  const trimmed = String(raw).trim();
  const value = trimmed === "" ? 0 : Number(trimmed.replace(",", "."));
  if (!Number.isFinite(value) || value < 0) {
    toast(t("board.invalid_price_toast"), true);
    return;
  }
  try {
    const result = await api.setPrice(id, value, currency);
    patch({
      ...(result.wardrobe ? { wardrobe: result.wardrobe } : {}),
      ...(result.outfit ? { outfit: result.outfit } : {}),
      ...(result.saved ? { saved: result.saved } : {}),
    });
    toast(
      value > 0
        ? t("board.price_set_toast", { price: money(value, currency) })
        : t("board.price_restored_toast"),
    );
  } catch (error) {
    toast(error.message, true);
  }
}

export function initBoard() {
  const canvas = document.getElementById("look-canvas");
  if (canvas) {
    canvas.addEventListener("click", (event) => {
      const generate = event.target.closest("[data-generate-look]");
      if (generate) {
        event.preventDefault();
        generateLook(generate.dataset.generateLook === "force");
        return;
      }
      const settingsBtn = event.target.closest("[data-open-settings]");
      if (settingsBtn) {
        event.preventDefault();
        document.dispatchEvent(
          new CustomEvent("ensemble:open-settings", {
            detail: { tab: settingsBtn.dataset.openSettings || "engine" },
          }),
        );
        return;
      }
      const plansBtn = event.target.closest("[data-open-plans]");
      if (plansBtn) {
        event.preventDefault();
        document.dispatchEvent(
          new CustomEvent("ensemble:open-plans", {
            detail: { source: plansBtn.dataset.openPlans || "mannequin_limit" },
          }),
        );
        return;
      }
      const viewBtn = event.target.closest("[data-board-view]");
      if (viewBtn) {
        event.preventDefault();
        setBoardView(viewBtn.dataset.boardView);
        return;
      }
      const budgetBtn = event.target.closest("[data-open-budget]");
      if (budgetBtn) {
        event.preventDefault();
        document.dispatchEvent(new CustomEvent("ensemble:open-budget"));
        return;
      }
      const profileBtn = event.target.closest("[data-open-profile]");
      if (profileBtn) {
        event.preventDefault();
        document.dispatchEvent(new CustomEvent("ensemble:open-profile"));
        return;
      }
      const editPrice = event.target.closest("[data-edit-price]");
      if (editPrice) {
        event.preventDefault();
        editCardPrice(editPrice);
        return;
      }
      const remove = event.target.closest("[data-remove]");
      if (remove) {
        event.preventDefault();
        removeFromBoard(remove.dataset.remove);
        return;
      }
      const save = event.target.closest("[data-save-board]");
      if (save) {
        event.preventDefault();
        toggleSaved(save.dataset.saveBoard);
      }
    });
  }
  document.getElementById("btn-clear-look")?.addEventListener("click", clearBoard);
  document.getElementById("btn-save-look")?.addEventListener("click", saveLook);
  document.getElementById("btn-share-look")?.addEventListener("click", shareCurrentBoard);
  const sizeBlockEl = document.getElementById("size-block");
  if (sizeBlockEl) {
    sizeBlockEl.addEventListener("click", (event) => {
      if (event.target.closest("summary")) {
        sizeBlockUserToggled = true;
        return;
      }
      const profileBtn = event.target.closest("[data-open-profile]");
      if (profileBtn) {
        event.preventDefault();
        document.dispatchEvent(new CustomEvent("ensemble:open-profile"));
      }
    });
  }

  const lookbook = document.getElementById("lookbook");
  if (lookbook) {
    lookbook.addEventListener("click", (event) => {
      const load = event.target.closest("[data-load-look]");
      if (load) {
        event.preventDefault();
        loadLook(load.dataset.loadLook);
        return;
      }
      const share = event.target.closest("[data-share-look]");
      if (share) {
        event.preventDefault();
        shareSavedLook(share.dataset.shareLook);
        return;
      }
      const remove = event.target.closest("[data-delete-look]");
      if (remove) {
        event.preventDefault();
        deleteLook(remove.dataset.deleteLook);
      }
    });
  }

  document.querySelectorAll("[data-board-view]").forEach((button) => {
    button.addEventListener("click", () => setBoardView(button.dataset.boardView));
  });

  document.addEventListener("ensemble:pro-activated", () => {
    if ((state.quota?.mannequins?.remaining ?? 0) > 0 && renderRateLimitReason !== "global_limit") {
      renderRateLimited = false;
      renderRateLimitReason = "";
      renderError = "";
      renderBoard();
    }
  });

  onChange(renderBoard);
  renderBoard();
}
