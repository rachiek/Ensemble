import { fetchVariants, isAeUs, isHm, isShein, isTerminalX, isZara } from "./vendors.js";
import { inferPlatform, loadWardrobe, registryStore, saveWardrobe } from "./store.js";

const clean = (value) => String(value || "").replace(/\s+/g, " ").trim();

function bareDomain(domain) {
  return clean(domain).toLowerCase().replace(/^https?:\/\//, "").split("/")[0].replace(/^www\./, "");
}

/**
 * Direct /cart/<variant_id>:1 add is ONLY supported on standard Shopify JSON
 * stores with real product variants — NOT SHEIN, H&M, Terminal X, or
 * shopify_html stores where /api/cart would only redirect to the product page.
 */
export function supportsDirectCart(item) {
  if (!item || typeof item !== "object") return false;
  const domain = bareDomain(item.domain);
  if (
    !domain ||
    isShein(domain) ||
    isHm(domain) ||
    isTerminalX(domain) ||
    isZara(domain) ||
    isAeUs(domain)
  ) {
    return false;
  }
  const reg = registryStore(domain);
  const platform = String(item.platform || reg?.platform || inferPlatform(domain)).toLowerCase();
  if (platform !== "shopify") return false;
  if (Array.isArray(item.variants)) {
    return item.variants.some((variant) => variant && Boolean(clean(variant.id)));
  }
  return Boolean(clean(item.handle));
}

/**
 * Optional affiliate link wrapper driven by Worker secret AFFILIATE_CONFIG_JSON.
 * Format: JSON object mapping a vendor domain/key or "*" to either:
 *   - { param: "ref", value: "ensemble" } (or { params: { k: v } })
 *   - { template: "https://go.example.com/?url={url}&vendor={vendor}" }
 * Defaults to clean pass-through when unset or invalid.
 */
export function wrapAffiliateUrl(url, vendorKey = "", env = null) {
  const rawUrl = clean(url);
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) return rawUrl;
  const rawConfig = env?.AFFILIATE_CONFIG_JSON;
  if (!rawConfig) return rawUrl;

  let config = null;
  if (typeof rawConfig === "string") {
    try {
      config = JSON.parse(rawConfig);
    } catch {
      return rawUrl;
    }
  } else if (typeof rawConfig === "object") {
    config = rawConfig;
  }
  if (!config || typeof config !== "object" || Array.isArray(config)) return rawUrl;

  const key = bareDomain(vendorKey);
  const rule =
    (key && (config[key] || config[`www.${key}`])) ||
    (key.endsWith(".terminalx.com") ? config["terminalx.com"] || config["www.terminalx.com"] : null) ||
    config["*"];
  if (!rule || typeof rule !== "object") return rawUrl;

  if (typeof rule.template === "string" && rule.template.trim()) {
    return rule.template
      .replaceAll("{url}", encodeURIComponent(rawUrl))
      .replaceAll("{raw_url}", rawUrl)
      .replaceAll("{vendor}", encodeURIComponent(key));
  }

  try {
    const parsed = new URL(rawUrl);
    if (rule.param && rule.value !== undefined && rule.value !== null) {
      parsed.searchParams.set(String(rule.param), String(rule.value));
    }
    if (rule.params && typeof rule.params === "object") {
      for (const [k, v] of Object.entries(rule.params)) {
        if (k && v !== undefined && v !== null) {
          parsed.searchParams.set(String(k), String(v));
        }
      }
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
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
  if (!supportsDirectCart(item)) return "";
  const domain = bareDomain(item.domain);
  return linkFromVariants(domain, item.variants || [], size);
}

export async function resolve(env, item, size = "") {
  if (!supportsDirectCart(item)) return "";
  const domain = bareDomain(item.domain);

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
