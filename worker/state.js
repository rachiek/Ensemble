import * as cart from "./cart.js";
import { evaluatePalette } from "./colors.js";
import { convert } from "./money.js";
import { normaliseSize, recommend, serialiseItem } from "./sizing.js";
import { loadOutfit, loadSaved, loadWardrobe, renderFor } from "./store.js";
import { refreshItems } from "./vendors.js";

const money = (value) => Math.round(Number(value || 0) * 100) / 100;

function sizePriceFor(item, recSize) {
  const prices = item.size_prices || {};
  if (!recSize) return 0;
  if (prices[recSize]) return Number(prices[recSize]) || 0;
  const wanted = normaliseSize(recSize);
  for (const [label, amount] of Object.entries(prices)) {
    if (normaliseSize(label) === wanted) return Number(amount) || 0;
  }
  return 0;
}

function priceVariesBySize(item) {
  const values = [...new Set(Object.values(item.size_prices || {}).map((v) => Number(v) || 0))];
  return values.length > 1;
}

// The board must show what the shop shows now; lists use the same freshness
// window so loading the wardrobe first cannot make the board look stale.
const BOARD_PRICE_TTL_MS = 5 * 60 * 1000;
const LIST_PRICE_TTL_MS = BOARD_PRICE_TTL_MS;
const BRIEF_PRICE_TTL_MS = 6 * 60 * 60 * 1000;

export async function presentItem(env, item, profile) {
  const serialised = serialiseItem(item, profile);
  const target = String(profile.currency || "USD").toUpperCase();
  const source = String(item.currency || "USD").toUpperCase();
  const top = Number(item.price || 0);

  // SHEIN's product price is the cheapest size's price whenever sizes cost
  // differently. The amount the client actually pays is the price of the
  // recommended size, so that becomes the headline price (and the outfit
  // total). The lower "from" amount stays available for reference, and when
  // no size can be recommended we flag the price as a "from" price.
  const recommendation = serialised.size_recommendation || {};
  const sizeRaw = sizePriceFor(item, recommendation.size);
  const headline = sizeRaw > 0 ? sizeRaw : top;

  serialised.original_price = money(top);
  serialised.original_currency = source;
  serialised.price = await convert(env, headline, source, target);
  serialised.currency = target;
  serialised.from_price = top > 0 ? await convert(env, top, source, target) : null;
  serialised.size_price = sizeRaw > 0 ? await convert(env, sizeRaw, source, target) : null;
  serialised.size_price_currency = sizeRaw > 0 ? target : "";
  serialised.price_is_from = !(sizeRaw > 0) && priceVariesBySize(item);

  const domain = String(item.domain || "").toLowerCase();
  serialised.can_cart = Boolean(domain) && !domain.endsWith("shein.com");
  serialised.cart_url = serialised.can_cart
    ? cart.linkForItem(serialised, recommendation.size || "")
    : "";
  return serialised;
}

export async function wardrobePayload(env, profile) {
  let wardrobe = await loadWardrobe(env);
  await refreshItems(env, Object.values(wardrobe.items), { ttl: LIST_PRICE_TTL_MS });
  wardrobe = await loadWardrobe(env);
  const items = await Promise.all(
    Object.values(wardrobe.items).map((item) => presentItem(env, item, profile)),
  );
  items.sort((a, b) => Number(b.added_at || 0) - Number(a.added_at || 0));
  return { items, count: items.length };
}

export async function savedPayload(env, profile) {
  const saved = await loadSaved(env);
  let wardrobe = await loadWardrobe(env);
  const savedItems = saved.item_ids.map((id) => wardrobe.items[id]).filter(Boolean);
  await refreshItems(env, savedItems, { ttl: LIST_PRICE_TTL_MS });
  wardrobe = await loadWardrobe(env);
  const items = [];
  for (const itemId of saved.item_ids) {
    const item = wardrobe.items[itemId];
    if (!item) continue;
    items.push(await presentItem(env, item, profile));
  }
  const total = money(items.reduce((sum, item) => sum + Number(item.price || 0), 0));
  return {
    item_ids: items.map((item) => item.id),
    items,
    count: items.length,
    total,
    currency: profile.currency || "USD",
  };
}

export async function outfitPayload(env, profile) {
  const outfit = await loadOutfit(env);
  let wardrobe = await loadWardrobe(env);
  const current = (outfit.item_ids || [])
    .map((itemId) => wardrobe.items[itemId])
    .filter(Boolean);
  await refreshItems(env, current, { ttl: BOARD_PRICE_TTL_MS });
  wardrobe = await loadWardrobe(env);
  const items = [];
  const missing = [];
  for (const itemId of outfit.item_ids || []) {
    const item = wardrobe.items[itemId];
    if (!item) {
      missing.push(itemId);
      continue;
    }
    items.push(await presentItem(env, item, profile));
  }

  const total = money(items.reduce((sum, item) => sum + Number(item.price || 0), 0));
  const budget = money(profile.budget || 0);
  const palette = evaluatePalette(items);
  const sizes = [];
  for (const item of items) {
    const recommendation = item.size_recommendation;
    if (!recommendation) continue;
    sizes.push({
      item_id: item.id,
      title: item.title,
      vendor: item.vendor,
      size: recommendation.size,
      alternate: recommendation.alternate || "",
      confidence: recommendation.confidence,
      note: recommendation.note,
    });
  }

  return {
    item_ids: items.map((item) => item.id),
    title: outfit.title || "",
    items,
    missing_ids: missing,
    total,
    budget,
    currency: profile.currency || "USD",
    remaining: money(budget - total),
    over_budget: Boolean(budget && total > budget),
    palette,
    sizes,
    render: await renderFor(env, items),
  };
}

export async function compactWardrobe(env, profile, limit = 40) {
  const wardrobe = await loadWardrobe(env);
  const entries = await refreshItems(env, Object.values(wardrobe.items).slice(-limit), {
    ttl: BRIEF_PRICE_TTL_MS,
  });
  const target = String(profile.currency || "USD").toUpperCase();
  return Promise.all(
    entries.map(async (item) => {
      const recommendation = recommend(item, profile);
      const sizeRaw = sizePriceFor(item, recommendation ? recommendation.size : "");
      const top = Number(item.price || 0);
      const headline = sizeRaw > 0 ? sizeRaw : top;
      return {
        id: item.id,
        title: item.title,
        vendor: item.vendor,
        price: await convert(env, headline, item.currency || "USD", target),
        currency: target,
        from_price: top > 0 ? await convert(env, top, item.currency || "USD", target) : null,
        size_price: sizeRaw > 0 ? await convert(env, sizeRaw, item.currency || "USD", target) : null,
        price_is_from: !(sizeRaw > 0) && priceVariesBySize(item),
        category: item.category || "other",
        url: item.url || "",
        material: item.material || [],
        colours: (item.colors || []).map((colour) => colour.name).slice(0, 2),
        sizes: item.sizes || [],
        recommended_size: recommendation ? recommendation.size : null,
      };
    }),
  );
}
