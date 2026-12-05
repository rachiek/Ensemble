import { fetchVariants } from "./vendors.js";
import { loadWardrobe, saveWardrobe } from "./store.js";

const clean = (value) => String(value || "").replace(/\s+/g, " ").trim();

function isShein(domain) {
  return String(domain || "").endsWith("shein.com");
}

function variantOptions(variant) {
  return [variant.option1, variant.option2, variant.option3]
    .map(clean)
    .filter(Boolean)
    .map((value) => value.toUpperCase());
}

function pickVariant(variants, size = "") {
  if (!variants || !variants.length) return null;
  const target = clean(size).toUpperCase();
  const available = variants.filter((variant) => variant.available !== false);
  const pool = available.length ? available : variants;

  if (target) {
    for (const variant of pool) {
      if (variantOptions(variant).includes(target)) return variant;
    }
    for (const variant of pool) {
      const pieces = clean(variant.title)
        .split("/")
        .map((part) => part.trim().toUpperCase());
      if (pieces.includes(target)) return variant;
    }
    for (const variant of pool) {
      const joined = [
        ...variantOptions(variant),
        clean(variant.title).toUpperCase(),
      ].join(" ");
      const pattern = new RegExp(`(?<![A-Z0-9])${target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Z0-9])`);
      if (pattern.test(joined)) return variant;
    }
  }
  return pool[0] || null;
}

export function linkFromVariants(domain, variants, size = "") {
  const variant = pickVariant(variants || [], size);
  if (!variant) return "";
  return `https://${domain}/cart/${variant.id}:1`;
}

export function linkForItem(item, size = "") {
  if (!item) return "";
  let domain = clean(item.domain).toLowerCase().replace(/^www\./, "");
  if (!domain || isShein(domain)) return "";
  return linkFromVariants(domain, item.variants || [], size);
}

export async function resolve(env, item, size = "") {
  if (!item) return "";
  const domain = clean(item.domain).toLowerCase().replace(/^www\./, "");
  if (!domain || isShein(domain)) return "";

  let variants = item.variants || [];
  if (!variants.length && item.handle) {
    variants = await fetchVariants(domain, String(item.handle));
    if (variants.length) {
      const wardrobe = await loadWardrobe(env);
      const stored = wardrobe.items[item.id];
      if (stored) {
        stored.variants = variants;
        await saveWardrobe(env, wardrobe);
      }
    }
  }
  return linkFromVariants(domain, variants, size);
}
