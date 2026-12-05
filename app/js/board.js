import { api } from "./api.js";
import { buyMarkup, cartHref } from "./buy.js";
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
  const sizePill = rec
    ? `<span class="size-pill ${low ? "size-pill--low" : ""}" title="${escapeHtml(rec.note || "")}">Size ${escapeHtml(
        rec.size
      )}</span>`
    : `<span class="size-pill" title="This piece has no size data">Check size</span>`;
  const image = imageTag(item.image, item.title);
  const linkedImage = item.url
    ? `<a class="look-card__link" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer" aria-label="Shop ${escapeHtml(
        item.title
      )}">${image}</a>`
    : image;
  return `
    <article class="look-card" style="--i:${index}" data-card="${escapeHtml(item.id)}">
      <span class="look-card__tape" aria-hidden="true"></span>
      <span class="look-card__track" aria-hidden="true">${String(index + 1).padStart(2, "0")}</span>
      <button class="look-card__remove" data-remove="${escapeHtml(item.id)}" title="Take off the board" aria-label="Remove ${escapeHtml(
        item.title
      )}">×</button>
      <div class="look-card__img">${linkedImage}</div>
      <div class="look-card__info">
        <span class="look-card__vendor">${escapeHtml(item.vendor || "")}${item.category ? ` · ${escapeHtml(item.category)}` : ""}</span>
        <h3 class="look-card__title">${escapeHtml(item.title)}</h3>
        <div class="look-card__row">
          <span class="look-card__price">${money(item.price, outfitCurrency())}</span>
          ${sizePill}
        </div>
        ${buyMarkup(item, rec?.size || "")}
      </div>
    </article>`;
}

function outfitCurrency() {
  return state.outfit?.currency || state.profile?.currency || "USD";
}

/* ---------------- composed flat-lay ---------------- */

const BOARD_VIEW_KEY = "ensemble.boardView";

// Percentages of the composition surface. Zones are designed so a top and a
// bottom overlap like pieces laid on a table, and a dress sits centre-stage.
const ZONES = {
  outerwear: { x: 1, y: 2, w: 42, rot: -2, z: 1, pos: "50% 24%" },
  top: { x: 6, y: 3, w: 46, rot: -1.2, z: 3, pos: "50% 20%" },
  bottom: { x: 30, y: 33, w: 44, rot: 1.2, z: 2, pos: "50% 56%" },
  dress: { x: 21, y: 2, w: 58, rot: 0.4, z: 3, pos: "50% 28%" },
  shoes: { x: 25, y: 70, w: 26, rot: -1, z: 4, pos: "50% 84%" },
  bag: { x: 69, y: 38, w: 24, rot: 1.6, z: 5, pos: "50% 50%" },
  accessory: { x: 4, y: 66, w: 19, rot: -1.6, z: 5, pos: "50% 50%" },
  other: { x: 34, y: 44, w: 30, rot: 0, z: 2, pos: "50% 40%" },
};

const VIEWS = ["compose", "cards", "mannequin"];
let boardView = "compose";
try {
  const saved = localStorage.getItem(BOARD_VIEW_KEY);
  if (VIEWS.includes(saved)) boardView = saved;
} catch {
  /* private mode — keep the default */
}

function setBoardView(view) {
  boardView = VIEWS.includes(view) ? view : "compose";
  try {
    localStorage.setItem(BOARD_VIEW_KEY, boardView);
  } catch {
    /* ignore */
  }
  renderBoard();
}

function composeMarkup(items) {
  const seen = {};
  const single = items.length === 1;
  return items
    .map((item, index) => {
      const category = ZONES[item.category] ? item.category : "other";
      const zone = ZONES[category];
      const repeat = seen[category] || 0;
      seen[category] = repeat + 1;

      let x = zone.x + repeat * 6;
      let y = zone.y + repeat * 7;
      let w = zone.w;
      if (single) {
        w = 60;
        x = (100 - w) / 2;
        y = 14;
      }
      const rot = repeat ? zone.rot * -1 : zone.rot;
      const rec = item.size_recommendation;
      const price = money(item.price, outfitCurrency());
      const label = `${item.vendor || ""} · ${item.title} · ${price} · ${rec ? `Size ${rec.size}` : "check size"}`;
      const cart = cartHref(item, rec?.size || "");
      const image = `<img src="${escapeHtml(item.image || "")}" alt="${escapeHtml(
        item.title
      )}" style="object-position:${zone.pos}" loading="lazy" />`;
      const linkedImage = item.url
        ? `<a class="piece__shop" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer" aria-label="Shop ${escapeHtml(
            item.title
          )}">${image}</a>`
        : image;

      return `
        <figure class="piece" style="--x:${x}%;--y:${y}%;--w:${w}%;--rot:${rot}deg;--z:${zone.z + repeat};--d:${index * 70}ms" data-card="${escapeHtml(
        item.id
      )}" data-label="${escapeHtml(label)}">
          ${linkedImage}
          <span class="piece__num" aria-hidden="true">${String(index + 1).padStart(2, "0")}</span>
          <button class="piece__remove" data-remove="${escapeHtml(item.id)}" title="Take off the board" aria-label="Remove ${escapeHtml(
        item.title
      )}">×</button>
          ${cart ? `<a class="piece__cart" href="${escapeHtml(cart)}" target="_blank" rel="noopener noreferrer" title="${
            rec ? `Add size ${escapeHtml(rec.size)} to cart` : "Add to cart"
          }">Cart</a>` : ""}
        </figure>`;
    })
    .join("");
}

function renderViewToggle() {
  document.querySelectorAll("[data-board-view]").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.boardView === boardView);
  });
}

/* ---------------- generated mannequin ---------------- */

let renderBusy = false;
let renderError = "";
let lastOutfitKey = "";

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

function mannequinStatus(items) {
  if (renderBusy) return "Dressing the mannequin — usually 15–40 seconds.";
  if (renderError) return "Render failed — try again or check the image settings.";
  const entry = state.outfit?.render;
  if (entry?.url) {
    return `AI render · ${entry.model || entry.provider || "image model"} · ${timeAgo(entry.created_at)}`;
  }
  const img = imageSettings();
  if (img.choice === "none") return "Mannequin renders are off.";
  if (!img.provider) return "Choose an image provider in Settings to render this look.";
  if (!img.ready) return "Add an image key in Settings to render this look.";
  return `${items.length} piece${items.length === 1 ? "" : "s"} ready to render.`;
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

  if (renderError) {
    return `
      <div class="mannequin mannequin--setup">
        <div class="mannequin__stage">
          ${GHOST_SVG}
          <p class="mannequin__kicker">Render failed</p>
          <p class="mannequin__title">The mannequin didn't come back.</p>
          <p class="mannequin__error">${escapeHtml(renderError)}</p>
          <button type="button" class="btn btn--primary btn--sm" data-generate-look>Try again</button>
          <button type="button" class="text-link" data-open-settings>Check image settings</button>
        </div>
      </div>`;
  }

  const modelLabel = image.model || "an image model";
  if (!image.ready) {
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
      : `Each product shot is styled with other clothes, so the flat-lay only ever shows fragments. An image model can wear all ${items.length} pieces at once and show the look as one outfit.`;
    const action = off ? "Open settings" : noProvider ? "Choose a provider" : "Add an image key";
    const footnote = off
      ? ""
      : `<p class="mannequin__hint mannequin__hint--small">OpenAI gpt-image-1 or Gemini image. The key stays in this folder.</p>`;
    return `
      <div class="mannequin mannequin--setup">
        <div class="mannequin__stage">
          ${GHOST_SVG}
          <p class="mannequin__kicker">The whole outfit, together</p>
          <p class="mannequin__title">${title}</p>
          <p class="mannequin__hint">${hint}</p>
          <button type="button" class="btn btn--primary btn--sm" data-open-settings>${action}</button>
          ${footnote}
        </div>
      </div>`;
  }

  return `
    <div class="mannequin mannequin--setup">
      <div class="mannequin__stage">
        ${GHOST_SVG}
        <p class="mannequin__kicker">The whole outfit, together</p>
        <p class="mannequin__title">One outfit, one photograph.</p>
        <p class="mannequin__hint">Sends ${items.length} product shot${items.length === 1 ? "" : "s"} to ${escapeHtml(
    modelLabel
  )} once and dresses a mannequin in exactly these pieces. Cached until the pieces change.</p>
        <button type="button" class="btn btn--primary btn--sm" data-generate-look>Generate the look</button>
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
  renderBoard();
  try {
    const result = await api.renderLook(force);
    patch({
      outfit: result.outfit,
      ...(result.settings ? { settings: result.settings } : {}),
    });
    toast("Mannequin ready.");
  } catch (error) {
    renderError = error.message;
    if (error.data?.settings) patch({ settings: error.data.settings });
    toast(
      (state.outfit?.render?.url ? "Couldn't refresh the render." : "Couldn't render the look.") +
        " The reason is on the board.",
      true
    );
  } finally {
    renderBusy = false;
    renderBoard();
  }
}

function ensureLabel(canvas) {
  let label = document.getElementById("compose-label");
  if (!label) {
    label = document.createElement("p");
    label.id = "compose-label";
    label.className = "compose-label";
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
  }

  if (boardView === "compose") {
    grid.className = "compose";
    grid.innerHTML = composeMarkup(items);

    const label = ensureLabel(canvas);
    label.hidden = items.length === 0;
    const summary = items.length
      ? `${items.length} piece${items.length === 1 ? "" : "s"} · ${money(outfit.total, outfitCurrency())}`
      : "";
    label.dataset.default = summary;
    label.textContent = summary;
  } else if (boardView === "mannequin") {
    grid.className = "look-grid look-grid--board";
    grid.innerHTML = mannequinMarkup(outfit, items);

    const label = ensureLabel(canvas);
    label.hidden = items.length === 0;
    const status = mannequinStatus(items);
    label.dataset.default = status;
    label.textContent = status;
  } else {
    grid.className = "look-grid";
    grid.classList.toggle("look-grid--single", items.length === 1);
    grid.innerHTML = items.map(cardMarkup).join("");
    const label = document.getElementById("compose-label");
    if (label) label.hidden = true;
  }
  renderViewToggle();

  harmonyMarkup(outfit);

  const noteEl = document.getElementById("harmony-note");
  if (noteEl) {
    noteEl.textContent = outfit.palette?.score
      ? outfit.palette.notes
      : "Colour, texture and balance notes will appear here.";
  }

  const paletteEl = document.getElementById("palette");
  if (paletteEl) paletteEl.innerHTML = paletteSwatches(outfit);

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
    if (!budget) {
      caption.textContent = "Set a per-outfit budget in your brief.";
    } else if (outfit.over_budget) {
      caption.textContent = `Over by ${money(total - budget, currency)} — ask the stylist to swap something.`;
    } else {
      caption.textContent = `${money(budget - total, currency)} remaining — room for an accessory.`;
    }
  }

  const sizesEl = document.getElementById("size-list");
  if (sizesEl) {
    const sizes = outfit.sizes || [];
    sizesEl.innerHTML = sizes.length
      ? sizes
          .map((row) => {
            const low = row.confidence < 0.55;
            return `<div class="size-row">
              <span class="size-row__title" title="${escapeHtml(row.title)}">${escapeHtml(row.title)}</span>
              <span class="size-row__size ${low ? "low" : ""}">${escapeHtml(row.size)}</span>
              <span class="size-row__note">${escapeHtml(row.note || "")}${
                row.alternate ? ` · also consider ${escapeHtml(row.alternate)}` : ""
              }</span>
            </div>`;
          })
          .join("")
      : EMPTY_SIZES;
  }

  updateChrome(outfit);
}

export function updateChrome(outfit = state.outfit) {
  const chip = document.getElementById("budget-chip-value");
  if (!chip) return;
  const total = Number(outfit?.total) || 0;
  const budget = Number(outfit?.budget) || 0;
  const currency = outfit?.currency || "USD";
  chip.textContent = budget ? `${money(total, currency)} / ${money(budget, currency)}` : money(total, currency);
  const wrap = document.getElementById("budget-chip");
  if (wrap) wrap.classList.toggle("is-over", Boolean(outfit?.over_budget));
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

async function copyShoppingList() {
  const outfit = state.outfit;
  const items = outfit?.items || [];
  if (!items.length) {
    toast("Add a piece first.", true);
    return;
  }
  const lines = [`ENSEMBLE — ${outfit.title || "Current edit"}`, ""];
  items.forEach((item, index) => {
    const rec = item.size_recommendation;
    lines.push(
      `${index + 1}. ${item.title} — ${item.vendor}${rec ? ` — size ${rec.size}` : ""} — ${money(
        item.price,
        outfit.currency
      )}`
    );
    lines.push(`   ${item.url}`);
  });
  lines.push("");
  lines.push(`Total: ${money(outfit.total, outfit.currency)}${outfit.budget ? ` of ${money(outfit.budget, outfit.currency)}` : ""}`);
  const text = lines.join("\n");
  try {
    await navigator.clipboard.writeText(text);
    toast("Shopping list copied.");
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    document.body.appendChild(area);
    area.select();
    document.execCommand("copy");
    area.remove();
    toast("Shopping list copied.");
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
        document.dispatchEvent(new CustomEvent("ensemble:open-settings"));
        return;
      }
      const remove = event.target.closest("[data-remove]");
      if (remove) {
        event.preventDefault();
        removeFromBoard(remove.dataset.remove);
      }
    });

    const showPieceLabel = (event) => {
      const piece = event.target.closest(".piece");
      const label = document.getElementById("compose-label");
      if (!label || label.hidden) return;
      if (piece?.dataset.label) label.textContent = piece.dataset.label;
    };
    const resetPieceLabel = (event) => {
      const label = document.getElementById("compose-label");
      if (!label || label.hidden) return;
      if (event.relatedTarget?.closest?.(".piece")) return;
      label.textContent = label.dataset.default || "";
    };

    canvas.addEventListener("mouseover", showPieceLabel);
    canvas.addEventListener("mouseout", resetPieceLabel);
    canvas.addEventListener("focusin", showPieceLabel);
    canvas.addEventListener("focusout", resetPieceLabel);
  }
  document.getElementById("btn-clear-look")?.addEventListener("click", clearBoard);
  document.getElementById("btn-copy-list")?.addEventListener("click", copyShoppingList);

  document.querySelectorAll("[data-board-view]").forEach((button) => {
    button.addEventListener("click", () => setBoardView(button.dataset.boardView));
  });

  onChange(renderBoard);
  renderBoard();
}
