import { escapeHtml } from "./dom.js";
import { t } from "./i18n.js";

/**
 * The shop's cart URL for one item. Shopify shops get a one-click permalink;
 * older items without stored variants go through the server, which fills them
 * in and redirects to either the cart or the product page.
 */
export function cartHref(item, size = "") {
  if (!item) return "";
  if (item.cart_url) return item.cart_url;
  if (item.can_cart) {
    const params = new URLSearchParams({ item_id: item.id });
    if (size) params.set("size", size);
    return `/api/cart?${params.toString()}`;
  }
  return "";
}

export function buyMarkup(item, size = "", { compact = false } = {}) {
  const url = item?.url || "";
  if (!url) return "";
  const cart = cartHref(item, size);
  const cartTitle = size
    ? t("buy.add_size_cart_title", { size: escapeHtml(size) })
    : t("buy.add_cart_title");
  // data-buy-* lets the delegated listener below count outbound clicks.
  const track = item.id ? ` data-buy-item="${escapeHtml(item.id)}"` : "";
  return `<div class="buy-row${compact ? " buy-row--compact" : ""}">
    <a class="buy-link"${track} data-buy-kind="shop" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(t("buy.shop"))} <span aria-hidden="true">↗</span></a>
    ${cart ? `<a class="buy-link buy-link--cart"${track} data-buy-kind="cart" href="${escapeHtml(cart)}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(cartTitle)}">${escapeHtml(t("buy.add_to_cart"))}</a>` : ""}
  </div>`;
}

/**
 * Fire-and-forget click counting. Never blocks or changes navigation: the
 * beacon/fetch runs alongside the browser's own link handling.
 */
function sendClickBeacon(payloadObj) {
  const payload = JSON.stringify(payloadObj);
  try {
    if (typeof navigator.sendBeacon === "function") {
      const blob = new Blob([payload], { type: "application/json" });
      if (navigator.sendBeacon("/api/clicks", blob)) return;
    }
  } catch {
    // fall through to fetch keepalive
  }
  fetch("/api/clicks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: payload,
    keepalive: true,
    credentials: "same-origin",
  }).catch(() => {});
}

function reportBuyClick(link) {
  try {
    const kind = link.dataset.buyKind;
    if (!kind) return;
    const shareId = link.dataset.shareBuyId;
    if (shareId) {
      const itemIndex = Number(link.dataset.shareBuyIndex);
      if (!Number.isInteger(itemIndex) || itemIndex < 0) return;
      sendClickBeacon({ share_id: shareId, item_index: itemIndex, kind });
      return;
    }
    const itemId = link.dataset.buyItem;
    if (!itemId) return;
    sendClickBeacon({ item_id: itemId, kind });
  } catch {
    // counting must never interfere with the shop link
  }
}

if (typeof document !== "undefined") {
  // Passive listeners: links still open normally, with Ctrl/Cmd/Shift or not.
  // Left-clicks arrive as "click"; middle-clicks arrive as "auxclick".
  document.addEventListener("click", (event) => {
    if (event.button !== 0) return;
    const link = event.target?.closest?.("a[data-buy-item], a[data-share-buy-id]");
    if (link) reportBuyClick(link);
  }, { capture: true, passive: true });
  document.addEventListener("auxclick", (event) => {
    if (event.button !== 1) return;
    const link = event.target?.closest?.("a[data-buy-item], a[data-share-buy-id]");
    if (link) reportBuyClick(link);
  }, { capture: true, passive: true });
}
