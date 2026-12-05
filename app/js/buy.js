import { escapeHtml } from "./dom.js";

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
  const cartTitle = size ? `Add size ${escapeHtml(size)} to the shop's cart` : "Add to the shop's cart";
  return `<div class="buy-row${compact ? " buy-row--compact" : ""}">
    <a class="buy-link" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">Shop <span aria-hidden="true">↗</span></a>
    ${cart ? `<a class="buy-link buy-link--cart" href="${escapeHtml(cart)}" target="_blank" rel="noopener noreferrer" title="${cartTitle}">Add to cart</a>` : ""}
  </div>`;
}
