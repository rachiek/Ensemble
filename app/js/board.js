import { api } from "./api.js";
import { cartHref } from "./buy.js";
import { escapeHtml, imageTag, toast } from "./dom.js";
import { money, onChange, patch, state } from "./state.js";

const EMPTY_SIZES = '<p class="muted">Add pieces to see size matches from your measurements.</p>';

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

  const key = JSON.stringify([palette?.score || 0, palette?.label || ""]);
  if (scoreEl === lastHarmonyNode && key === lastHarmonyKey) return;
  lastHarmonyNode = scoreEl;
  lastHarmonyKey = key;

  if (!palette || !palette.score) {
    wrap.classList.add("harmony--empty");
    scoreEl.textContent = "—";
    scoreEl.style.background = "";
    labelEl.textContent = "colour story";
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
    sizeDiffers ? `Size ${rec.size} at store: ${money(sizePrice, outfitCurrency())}` : "",
    isFrom ? "Price varies by size" : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const pillText = rec
    ? rec.recommended === null || /^one size$/i.test(String(rec.size || ""))
      ? rec.size
      : `Size ${rec.size}`
    : "Size —";
  const sizePill = rec
    ? `<span class="size-pill ${low ? "size-pill--low" : ""}" title="${escapeHtml(sizeTitle)}">${escapeHtml(
        pillText
      )}</span>`
    : `<span class="size-pill" title="This piece has no size data">Size —</span>`;
  const image = imageTag(item.image, item.title);
  const linkedImage = item.url
    ? `<a class="look-card__link" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer" aria-label="Shop ${escapeHtml(
        item.title
      )}">${image}</a>`
    : image;
  const cart = cartHref(item, rec?.size || "");
  const track = item.id ? ` data-buy-item="${escapeHtml(item.id)}"` : "";
  const shopAction = item.url
    ? `<a class="look-card__action look-card__action--shop"${track} data-buy-kind="shop" href="${escapeHtml(
        item.url
      )}" target="_blank" rel="noopener noreferrer">Shop <span aria-hidden="true">↗</span></a>`
    : "";
  const cartAction = cart
    ? `<a class="look-card__action look-card__action--cart"${track} data-buy-kind="cart" href="${escapeHtml(
        cart
      )}" target="_blank" rel="noopener noreferrer" title="${
        rec?.size ? `Add size ${escapeHtml(rec.size)} to cart` : "Add to cart"
      }">Cart</a>`
    : "";
  return `
    <article class="look-card" style="--i:${index}" data-card="${escapeHtml(item.id)}">
      <div class="look-card__media">
        <div class="look-card__img">${linkedImage}</div>
        <button class="look-card__remove" data-remove="${escapeHtml(item.id)}" title="Remove from board" aria-label="Remove ${escapeHtml(
          item.title
        )}">×</button>
      </div>
      <div class="look-card__info">
        <div class="look-card__meta-top">
          <span class="look-card__vendor">${escapeHtml(item.vendor || "")}</span>
          ${sizePill}
        </div>
        <h3 class="look-card__title" dir="auto">${escapeHtml(item.title)}</h3>
        <div class="look-card__price-row">
          <button type="button" class="look-card__price look-card__price--edit${item.price_overridden ? " is-overridden" : ""}" data-edit-price="${escapeHtml(item.id)}" data-price="${escapeHtml(String(item.price ?? 0))}" data-currency="${escapeHtml(outfitCurrency())}" title="Edit price if it differs in store">${isFrom ? "<small>from</small> " : ""}${money(item.price, outfitCurrency())}</button>
        </div>
        <div class="look-card__actions">
          ${shopAction}
          ${cartAction}
          <button type="button" class="look-card__action look-card__action--save ${saved ? "is-saved" : ""}" data-save-board="${escapeHtml(
            item.id
          )}" aria-pressed="${saved ? "true" : "false"}" title="${
            saved ? "Remove from saved pieces" : "Save this piece"
          }">${saved ? "Saved" : "Save"}</button>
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

function profileBoardFingerprint() {
  const p = state.profile;
  if (!p) return null;
  return {
    currency: p.currency || "",
    country: p.country || "",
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
  if (boardView === "mannequin") {
    return JSON.stringify([
      "mannequin",
      items.length,
      outfit.item_ids || [],
      outfit.render || null,
      Boolean(outfit.render_stale),
      renderBusy,
      renderError,
      renderRateLimited,
      renderRateLimitReason,
      Boolean(state.owner),
      state.quota?.mannequins?.remaining ?? null,
      state.quota?.mannequins?.limit ?? null,
      Boolean(state.quota?.unlimited),
      imageSettings(),
    ]);
  }
  return JSON.stringify([
    "cards",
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
    btn.title = isSaved ? "Remove from saved pieces" : "Save this piece";
    const nextLabel = isSaved ? "Saved" : "Save";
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
  const title = escapeHtml(look.title || "Untitled look");
  const image = look.render?.url
    ? `<img src="${escapeHtml(look.render.url)}" alt="${title} on a mannequin" loading="lazy" />`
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
  const pieces = `${look.piece_count} piece${look.piece_count === 1 ? "" : "s"}`;
  const badge = look.render?.url ? `<span class="look-tile__badge">AI look</span>` : "";
  const missing = look.missing_count ? ` · ${look.missing_count} removed` : "";
  return `
    <div class="look-tile${look.id === activeId ? " is-active" : ""}" data-look-id="${escapeHtml(look.id)}">
      <button type="button" class="look-tile__open" data-load-look="${escapeHtml(look.id)}" title="Put ${title} back on the board">
        <span class="look-tile__frame">${image}${badge}</span>
        <span class="look-tile__name" dir="auto">${title}</span>
        <span class="look-tile__meta">${pieces}${missing}</span>
      </button>
      <button type="button" class="look-tile__delete" data-delete-look="${escapeHtml(look.id)}" aria-label="Delete saved look ${title}" title="Delete saved look">×</button>
    </div>`;
}

function renderLookbook() {
  const box = document.getElementById("lookbook");
  const rail = document.getElementById("lookbook-rail");
  if (!box || !rail) return;
  const looks = state.looks?.items || [];
  const activeId = activeSavedLook()?.id || "";
  const key = JSON.stringify([activeId, looks]);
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
    toast("Add pieces to the board before saving a look.", true);
    return;
  }
  const active = activeSavedLook();
  const count = state.looks?.items?.length || 0;
  const fallback = active?.title || state.outfit?.title || `Look ${count + 1}`;
  const raw = window.prompt("Name this look — you can jump back to it any time.", fallback);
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
    toast(result.created === false ? `Updated "${label}".` : `Saved "${label}" to your looks.`);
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
    toast(`Back to "${look?.title || "your saved look"}".`);
  } catch (error) {
    toast(error.message, true);
  }
}

async function deleteLook(lookId) {
  const look = (state.looks?.items || []).find((entry) => entry.id === lookId);
  const label = look?.title || "this look";
  if (!window.confirm(`Remove "${label}" from saved looks? Your board will stay as it is.`)) return;
  try {
    const result = await api.deleteLook(lookId);
    patch({ looks: result.looks });
    toast("Removed from saved looks.");
  } catch (error) {
    toast(error.message, true);
  }
}

const GHOST_SVG = `
  <svg class="mannequin__ghost" viewBox="0 0 80 120" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true">
    <path d="M30 10h20l-3 9c8 6 11 16 11 27 0 10-5 15-5 25l2 16c.3 3-2 5-5 5H30c-3 0-5.3-2-5-5l2-16c0-10-5-15-5-25 0-11 3-21 11-27l-3-9Z"/>
    <path d="M40 92v16M32 113h16"/>
    <path d="M34 38h12" stroke-dasharray="2 3"/>
  </svg>`;

function timeAgo(seconds) {
  const stamp = Number(seconds || 0);
  if (!stamp) return "";
  const diff = Math.max(0, Math.round(Date.now() / 1000) - stamp);
  if (diff < 75) return "just now";
  if (diff < 3600) return `${Math.max(1, Math.round(diff / 60))} min ago`;
  if (diff < 86400) return `${Math.round(diff / 3600)} h ago`;
  return `${Math.round(diff / 86400)} d ago`;
}

function imageSettings() {
  return state.settings?.image || {};
}

function mannequinQuotaNote() {
  const quota = state.quota;
  if (!quota) return "";
  if (quota.unlimited || state.owner) return "Unlimited previews · Owner";
  const m = quota.mannequins;
  if (!m || m.limit === null || m.limit === undefined) return "";
  return `${m.remaining} of ${m.limit} daily preview${m.limit === 1 ? "" : "s"} remaining`;
}

function mannequinStatus(items) {
  if (renderBusy) return "Dressing the mannequin — usually 15–40 seconds.";
  if (renderRateLimited) {
    return renderRateLimitReason === "global_limit"
      ? "Today's site-wide mannequin cap is reached."
      : "Daily mannequin preview limit reached.";
  }
  if (renderError) return state.owner ? "Render failed — try again or check image settings." : "Render failed — try again in a moment.";
  const entry = state.outfit?.render;
  if (entry?.url) {
    return `AI render · ${entry.model || entry.provider || "studio"} · ${timeAgo(entry.created_at)}`;
  }
  const img = imageSettings();
  if (img.ready) {
    const quotaText = mannequinQuotaNote();
    const base = `${items.length} piece${items.length === 1 ? "" : "s"} ready to render.`;
    return quotaText ? `${base} ${quotaText}.` : base;
  }
  if (!state.owner) return "Mannequin renders are currently unavailable.";
  if (img.choice === "none") return "Mannequin renders are off.";
  if (!img.provider) return "Choose an image provider in Settings to render this look.";
  return "Add an image key in Settings to render this look.";
}

function mannequinMarkup(outfit, items) {
  const entry = outfit.render;
  const image = imageSettings();
  const busyVeil = renderBusy
    ? `<div class="mannequin__veil"><span class="mannequin__spinner" aria-hidden="true"></span><span>Redressing…</span></div>`
    : "";

  if (entry?.url) {
    return `
      <div class="mannequin mannequin--image" aria-busy="${renderBusy}">
        <figure class="mannequin__frame">
          <img src="${escapeHtml(entry.url)}" alt="The outfit rendered on a mannequin" />
          <span class="mannequin__badge">AI render</span>
          ${busyVeil}
          <div class="mannequin__tools">
            <button type="button" class="mannequin__tool" data-save-look>Save look</button>
            <button type="button" class="mannequin__tool" data-generate-look="force">Regenerate</button>
            <a class="mannequin__tool" href="${escapeHtml(entry.url)}" download="ensemble-look.png">Download</a>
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
      ? `Today's studio preview cap (${globalCount}/day) is full.`
      : `You've used today's ${limitCount} mannequin preview${limitCount === 1 ? "" : "s"}.`;
    return `
      <div class="mannequin mannequin--setup">
        <div class="mannequin__stage">
          ${GHOST_SVG}
          <p class="mannequin__kicker">Daily limit reached</p>
          <p class="mannequin__title">${escapeHtml(title)}</p>
          <p class="mannequin__hint">${escapeHtml(renderError)}</p>
          <div class="mannequin__actions">
            <button type="button" class="btn btn--oxblood btn--sm" data-open-plans>Join Plus waitlist</button>
            <button type="button" class="btn btn--line btn--sm" data-board-view="cards">Back to cards</button>
          </div>
        </div>
      </div>`;
  }

  if (renderError) {
    return `
      <div class="mannequin mannequin--setup">
        <div class="mannequin__stage">
          ${GHOST_SVG}
          <p class="mannequin__kicker">Render failed</p>
          <p class="mannequin__title">The mannequin didn't come back.</p>
          <p class="mannequin__error">${escapeHtml(renderError)}</p>
          <button type="button" class="btn btn--primary btn--sm" data-generate-look>Try again</button>
          ${state.owner ? '<button type="button" class="text-link" data-open-settings="engine">Check image settings</button>' : ""}
        </div>
      </div>`;
  }

  if (!image.ready) {
    if (!state.owner) {
      return `
        <div class="mannequin mannequin--setup">
          <div class="mannequin__stage">
            ${GHOST_SVG}
            <p class="mannequin__kicker">The whole outfit, together</p>
            <p class="mannequin__title">Mannequin renders aren't active right now.</p>
            <p class="mannequin__hint">Switch back to Cards to review every piece, price and size recommendation.</p>
            <button type="button" class="btn btn--line btn--sm" data-board-view="cards">View cards</button>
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
          <p class="mannequin__kicker">The whole outfit, together</p>
          <p class="mannequin__title">${title}</p>
          <p class="mannequin__hint">${hint}</p>
          <button type="button" class="btn btn--primary btn--sm" data-open-settings="engine">${action}</button>
          ${footnote}
        </div>
      </div>`;
  }

  const quotaNote = mannequinQuotaNote();
  return `
    <div class="mannequin mannequin--setup">
      <div class="mannequin__stage">
        ${GHOST_SVG}
        <p class="mannequin__kicker">The whole outfit, together</p>
        <p class="mannequin__title">One outfit, one photograph.</p>
        <p class="mannequin__hint">Dresses a studio mannequin in all ${items.length} piece${items.length === 1 ? "" : "s"} from your board. Cached until the look changes.</p>
        <button type="button" class="btn btn--primary btn--sm" data-generate-look>Generate the look</button>
        ${
          quotaNote
            ? `<p class="mannequin__hint mannequin__hint--small">${escapeHtml(quotaNote)} · <button type="button" class="text-link" data-open-plans>See Plus plan</button></p>`
            : ""
        }
      </div>
    </div>`;
}

async function generateLook(force = false) {
  if (renderBusy) return;
  if (!(state.outfit?.items || []).length) {
    toast("Add a piece to the board first.", true);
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
    toast(result.cached ? "Loaded cached mannequin." : "Mannequin ready.");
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
          : `You've reached today's ${limitCount} free mannequin previews. Come back tomorrow or join the Plus waitlist for 20/day.`;
      toast(renderError, true);
    } else {
      renderError = error.message;
      toast(
        (state.outfit?.render?.url ? "Couldn't refresh the render." : "Couldn't render the look.") +
          " The reason is on the board.",
        true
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
    titleEl.textContent = outfit.title || (outfit.items?.length ? "The current edit" : "An unwritten edit");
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
  if (limitEl) limitEl.textContent = budget ? `of ${money(budget, currency)}` : "no budget set";

  const bar = document.getElementById("budget-bar");
  if (bar) bar.style.width = `${budget ? Math.min(100, (total / budget) * 100) : 0}%`;

  const block = document.querySelector(".budget-block");
  if (block) block.classList.toggle("is-over", Boolean(outfit.over_budget));

  const caption = document.getElementById("budget-caption");
  if (caption) {
    const captionKey = JSON.stringify([budget, total, Boolean(outfit.over_budget), currency]);
    if (caption !== lastBudgetCaptionNode || captionKey !== lastBudgetCaptionKey) {
      lastBudgetCaptionNode = caption;
      lastBudgetCaptionKey = captionKey;
      if (!budget) {
        caption.innerHTML = `No cap yet — <button type="button" class="text-link" data-open-budget>set a budget</button>.`;
      } else if (outfit.over_budget) {
        caption.textContent = `Over by ${money(total - budget, currency)} — ask the stylist to swap something.`;
      } else {
        caption.textContent = `${money(budget - total, currency)} remaining — room for an accessory.`;
      }
    }
  }

  const sizesEl = document.getElementById("size-list");
  const sizeCountEl = document.getElementById("size-notes-count");
  if (sizesEl) {
    const sizes = outfit.sizes || [];
    if (sizeCountEl) {
      sizeCountEl.textContent = sizes.length ? `(${sizes.length})` : "";
    }
    const sizesKey = JSON.stringify(sizes);
    if (sizesEl !== lastSizesNode || sizesKey !== lastSizesKey) {
      lastSizesNode = sizesEl;
      lastSizesKey = sizesKey;
      sizesEl.innerHTML = sizes.length
        ? sizes
            .map((row) => {
              const low = row.confidence < 0.55;
              return `<div class="size-row">
              <span class="size-row__title" dir="auto" title="${escapeHtml(row.title)}">${escapeHtml(row.title)}</span>
              <span class="size-row__size ${low ? "low" : ""}">${escapeHtml(row.size)}</span>
              <span class="size-row__note">${escapeHtml(row.note || "")}${
                row.alternate ? ` · also consider ${escapeHtml(row.alternate)}` : ""
              }</span>
            </div>`;
            })
            .join("")
        : EMPTY_SIZES;
    }
  }

  updateChrome(outfit);
}

export function updateChrome(outfit = state.outfit) {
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
    toast(saved ? "Removed from saved pieces." : "Saved for your shopping list.");
  } catch (error) {
    toast(error.message, true);
  }
}

export async function addToBoard(itemId, { silent = false } = {}) {
  const current = state.outfit?.item_ids || [];
  if (current.includes(itemId)) return false;
  if (current.length >= 8) {
    toast("The board holds eight pieces — clear one first.", true);
    return false;
  }
  try {
    const result = await api.setOutfit([...current, itemId]);
    patch({ outfit: result.outfit });
    if (!silent) toast("Added to the board.");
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
    toast("Board cleared.");
  } catch (error) {
    toast(error.message, true);
  }
}

export async function editCardPrice(button) {
  const id = button.dataset.editPrice;
  const currency = button.dataset.currency || outfitCurrency();
  const raw = window.prompt(
    `Price you see in your store app (${currency}).\nLeave empty to go back to the live price.`,
    button.dataset.price || "",
  );
  if (raw === null) return;
  const trimmed = String(raw).trim();
  const value = trimmed === "" ? 0 : Number(trimmed.replace(",", "."));
  if (!Number.isFinite(value) || value < 0) {
    toast("Enter a valid price.", true);
    return;
  }
  try {
    const result = await api.setPrice(id, value, currency);
    patch({
      ...(result.wardrobe ? { wardrobe: result.wardrobe } : {}),
      ...(result.outfit ? { outfit: result.outfit } : {}),
      ...(result.saved ? { saved: result.saved } : {}),
    });
    toast(value > 0 ? `Price set to ${money(value, currency)} — totals updated.` : "Live price restored.");
  } catch (error) {
    toast(error.message, true);
  }
}

export function initBoard() {
  const canvas = document.getElementById("look-canvas");
  if (canvas) {
    canvas.addEventListener("click", (event) => {
      const saveLookBtn = event.target.closest("[data-save-look]");
      if (saveLookBtn) {
        event.preventDefault();
        saveLook();
        return;
      }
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
        document.dispatchEvent(new CustomEvent("ensemble:open-plans"));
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

  const lookbook = document.getElementById("lookbook");
  if (lookbook) {
    lookbook.addEventListener("click", (event) => {
      const load = event.target.closest("[data-load-look]");
      if (load) {
        event.preventDefault();
        loadLook(load.dataset.loadLook);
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

  onChange(renderBoard);
  renderBoard();
}
