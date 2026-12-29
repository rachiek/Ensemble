import * as cart from "./cart.js";
import { evaluatePalette } from "./colors.js";
import { convert } from "./money.js";
import { normaliseSize, recommend, serialiseItem } from "./sizing.js";
import { doc, loadLooks, loadOutfit, loadSaved, loadWardrobe, outfitSignature, renderFor } from "./store.js";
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
  const target = String(profile.currency || "ILS").toUpperCase();
  const source = String(item.currency || "USD").toUpperCase();
  const top = Number(item.price || 0);

  // SHEIN's product-level price is the amount its search and product pages
  // display (the cheapest size's price when sizes cost differently). That is
  // the headline price here so the board, totals and budget match what the
  // client sees on the site. The recommended size's exact price is still
  // exposed (size_price) for the tooltip, and varying prices are labelled
  // "from" so nobody mistakes the listing amount for a checkout total.
  // A manual price_override (the price in the client's signed-in session,
  // which anonymous APIs cannot reproduce) wins over both.
  const recommendation = serialised.size_recommendation || {};
  const recSize = recommendation.recommended === null ? "" : recommendation.size || "";
  const sizeRaw = sizePriceFor(item, recSize);
  const override = Number(item.price_override || 0) > 0 ? Number(item.price_override) : 0;
  const overrideCurrency = override > 0
    ? String(item.price_override_currency || source).toUpperCase()
    : source;
  const headline = override > 0 ? override : top;
  const headlineCurrency = override > 0 ? overrideCurrency : source;

  serialised.original_price = money(top);
  serialised.original_currency = source;
  serialised.price = await convert(env, headline, headlineCurrency, target);
  serialised.currency = target;
  serialised.from_price = top > 0 ? await convert(env, headline, headlineCurrency, target) : null;
  serialised.size_price =
    override > 0 ? null : sizeRaw > 0 ? await convert(env, sizeRaw, source, target) : null;
  serialised.size_price_currency = sizeRaw > 0 && !override ? target : "";
  serialised.price_is_from = !override && priceVariesBySize(item);
  serialised.price_overridden = override > 0;
  serialised.price_override = override > 0 ? money(override) : null;
  serialised.price_override_currency = override > 0 ? overrideCurrency : "";

  const domain = String(item.domain || "").toLowerCase();
  serialised.can_cart = cart.supportsDirectCart(item);
  const rawCartUrl = serialised.can_cart ? cart.linkForItem(serialised, recSize) : "";
  if (serialised.url) {
    serialised.url = cart.wrapAffiliateUrl(serialised.url, domain, env);
  }
  serialised.cart_url = rawCartUrl ? cart.wrapAffiliateUrl(rawCartUrl, domain, env) : "";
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
    currency: profile.currency || "ILS",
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
  const palette = evaluatePalette(items, profile.language);
  const sizes = [];
  for (const item of items) {
    const recommendation = item.size_recommendation;
    if (!recommendation) continue;
    sizes.push({
      item_id: item.id,
      title: item.title,
      vendor: item.vendor,
      size: recommendation.size,
      recommended:
        recommendation.recommended !== undefined ? recommendation.recommended : recommendation.size,
      estimated: Boolean(recommendation.estimated),
      alternate: recommendation.alternate || "",
      confidence: recommendation.confidence,
      note: recommendation.note,
      basis: recommendation.basis || "",
    });
  }

  return {
    item_ids: items.map((item) => item.id),
    title: outfit.title || "",
    items,
    missing_ids: missing,
    total,
    budget,
    currency: profile.currency || "ILS",
    remaining: money(budget - total),
    over_budget: Boolean(budget && total > budget),
    palette,
    sizes,
    render: await renderFor(env, items),
  };
}

export async function looksPayload(env, profile) {
  const data = await loadLooks(env);
  const wardrobe = await loadWardrobe(env);
  const renders = data.looks.length ? await doc(env, "renders", {}) : {};
  // Newest first; reverse before the stable sort so looks saved in the same
  // second still list the latest one at the front.
  const sorted = [...data.looks].reverse().sort(
    (a, b) => Number(b.created_at || 0) - Number(a.created_at || 0),
  );
  const items = [];
  for (const look of sorted) {
    const pieces = (look.item_ids || [])
      .map((itemId) => wardrobe.items[itemId])
      .filter(Boolean);
    const entry = pieces.length ? renders[await outfitSignature(pieces)] : null;
    const render = entry && entry.file ? entry : null;
    const covers = pieces.map((piece) => piece.image || "").filter(Boolean).slice(0, 4);
    items.push({
      id: look.id,
      title: look.title || "",
      item_ids: pieces.map((piece) => piece.id),
      missing_count: Math.max(0, (look.item_ids || []).length - pieces.length),
      piece_count: pieces.length,
      covers,
      render: render
        ? {
            url: render.url || "",
            model: render.model || "",
            provider: render.provider || "",
            created_at: render.created_at || 0,
          }
        : null,
      created_at: Number(look.created_at || 0) || 0,
      updated_at: Number(look.updated_at || 0) || 0,
    });
  }
  return { items, count: items.length };
}

export async function compactWardrobe(env, profile, limit = 40) {
  const wardrobe = await loadWardrobe(env);
  const entries = await refreshItems(env, Object.values(wardrobe.items).slice(-limit), {
    ttl: BRIEF_PRICE_TTL_MS,
  });
  const target = String(profile.currency || "ILS").toUpperCase();
  return Promise.all(
    entries.map(async (item) => {
      const recommendation = recommend(item, profile);
      const recSize = recommendation && recommendation.recommended !== null ? recommendation.size : "";
      const sizeRaw = sizePriceFor(item, recSize);
      const source = String(item.currency || "USD").toUpperCase();
      const top = Number(item.price || 0);
      const override = Number(item.price_override || 0) > 0 ? Number(item.price_override) : 0;
      const overrideCurrency = override > 0
        ? String(item.price_override_currency || source).toUpperCase()
        : source;
      const headline = override > 0 ? override : top;
      const headlineCurrency = override > 0 ? overrideCurrency : source;
      return {
        id: item.id,
        title: item.title,
        vendor: item.vendor,
        price: await convert(env, headline, headlineCurrency, target),
        currency: target,
        from_price: top > 0 ? await convert(env, headline, headlineCurrency, target) : null,
        size_price:
          !override && sizeRaw > 0
            ? await convert(env, sizeRaw, source, target)
            : null,
        price_is_from: !override && priceVariesBySize(item),
        price_overridden: override > 0,
        category: item.category || "other",
        url: item.url || "",
        material: item.material || [],
        colours: (item.colors || []).map((colour) => colour.name).slice(0, 2),
        sizes: item.sizes || [],
        recommended_size: recommendation ? recommendation.size : null,
        size_estimated: Boolean(recommendation?.estimated),
        size_note: recommendation?.note || "",
      };
    }),
  );
}
