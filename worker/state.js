import * as cart from "./cart.js";
import { evaluatePalette } from "./colors.js";
import { convert } from "./money.js";
import { recommend, serialiseItem } from "./sizing.js";
import { loadOutfit, loadSaved, loadWardrobe, renderFor } from "./store.js";

const money = (value) => Math.round(Number(value || 0) * 100) / 100;

export async function presentItem(env, item, profile) {
  const serialised = serialiseItem(item, profile);
  const target = String(profile.currency || "USD").toUpperCase();
  const source = String(item.currency || "USD").toUpperCase();
  const original = Number(item.price || 0);
  serialised.original_price = money(original);
  serialised.original_currency = source;
  serialised.price = await convert(env, original, source, target);
  serialised.currency = target;

  const domain = String(item.domain || "").toLowerCase();
  serialised.can_cart = Boolean(domain) && !domain.endsWith("shein.com");
  const recommendation = serialised.size_recommendation || {};
  serialised.cart_url = serialised.can_cart
    ? cart.linkForItem(serialised, recommendation.size || "")
    : "";
  return serialised;
}

export async function wardrobePayload(env, profile) {
  const wardrobe = await loadWardrobe(env);
  const items = await Promise.all(
    Object.values(wardrobe.items).map((item) => presentItem(env, item, profile)),
  );
  items.sort((a, b) => Number(b.added_at || 0) - Number(a.added_at || 0));
  return { items, count: items.length };
}

export async function savedPayload(env, profile) {
  const saved = await loadSaved(env);
  const wardrobe = await loadWardrobe(env);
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
  const wardrobe = await loadWardrobe(env);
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
  const entries = Object.values(wardrobe.items).slice(-limit);
  const target = String(profile.currency || "USD").toUpperCase();
  return Promise.all(
    entries.map(async (item) => {
      const recommendation = recommend(item, profile);
      return {
        id: item.id,
        title: item.title,
        vendor: item.vendor,
        price: await convert(env, Number(item.price || 0), item.currency || "USD", target),
        currency: target,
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
