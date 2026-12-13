import { NAMED } from "./colors.js";
import { fetchWithTimeout, UA } from "./http.js";
import { convert } from "./money.js";
import { loadProfile, loadSaved, loadVendors, loadWardrobe, saveSaved, saveWardrobe } from "./store.js";

const SHEIN_CURRENCY_SYMBOLS = [
  ["C$", "CAD"],
  ["A$", "AUD"],
  ["₪", "ILS"],
  ["£", "GBP"],
  ["€", "EUR"],
  ["$", "USD"],
];

const CATEGORY_RULES = [
  ["dress", ["dress", "gown", "frock"]],
  [
    "top",
    [
      "top",
      "blouse",
      "shirt",
      "tee",
      "t-shirt",
      "cami",
      "corset",
      "bodysuit",
      "knit",
      "jumper",
      "sweater",
      "cardigan",
      "halter",
      "tank",
      "polo",
    ],
  ],
  ["bottom", ["jeans", "trouser", "pants", "skirt", "shorts", "legging", "culotte"]],
  ["outerwear", ["jacket", "coat", "blazer", "parka", "trench", "bomber", "shacket"]],
  ["shoes", ["shoe", "boot", "sneaker", "heel", "loafer", "sandal", "mule", "flat"]],
  ["bag", ["bag", "tote", "clutch", "purse", "backpack", "shoulder bag"]],
  [
    "accessory",
    [
      "belt",
      "scarf",
      "hat",
      "cap",
      "jewel",
      "necklace",
      "earring",
      "ring",
      "sunglass",
      "glove",
      "hair",
      "tie",
    ],
  ],
];

const MATERIALS = [
  ["satin", "Satin"],
  ["silk", "Silk"],
  ["sequin", "Sequin"],
  ["lace", "Lace"],
  ["leather", "Leather"],
  ["suede", "Suede"],
  ["denim", "Denim"],
  ["linen", "Linen"],
  ["chiffon", "Chiffon"],
  ["velvet", "Velvet"],
  ["mesh", "Mesh"],
  ["tulle", "Tulle"],
  ["tweed", "Tweed"],
  ["corduroy", "Corduroy"],
  ["wool", "Wool"],
  ["cashmere", "Cashmere"],
  ["knit", "Knit"],
  ["crochet", "Crochet"],
  ["cotton", "Cotton"],
  ["polyester", "Polyester"],
  ["viscose", "Viscose"],
  ["rayon", "Rayon"],
  ["nylon", "Nylon"],
  ["jersey", "Jersey"],
  ["organza", "Organza"],
  ["metallic", "Metallic"],
  ["rubber", "Rubber"],
];

const SHEEN_MATERIALS = new Set([
  "Satin",
  "Silk",
  "Sequin",
  "Leather",
  "Metallic",
  "Patent",
  "Organza",
]);
const MATTE_MATERIALS = new Set([
  "Cotton",
  "Knit",
  "Wool",
  "Denim",
  "Linen",
  "Tweed",
  "Corduroy",
  "Jersey",
  "Cashmere",
  "Crochet",
]);

const COLOUR_ALIASES = {
  gray: "Grey",
  grey: "Grey",
  ivory: "Ivory",
  cream: "Cream",
  "off-white": "Ivory",
  offwhite: "Ivory",
  golden: "Gold",
  burgundy: "Burgundy",
  wine: "Burgundy",
  khaki: "Khaki",
  beige: "Sand",
  nude: "Sand",
  ecru: "Cream",
  charcoal: "Charcoal",
  silver: "Silver",
  gold: "Gold",
};

const NAMED_MAP = new Map(NAMED.map(([name, hex]) => [name.toLowerCase(), hex]));
const SEARCH_TTL = 300 * 1000;
const searchCache = new Map();
const sheinSessions = new Map();
const MAX_IMAGE_BYTES = 9 * 1024 * 1024;

export function isShein(domain) {
  const value = String(domain || "").toLowerCase().replace(/^www\./, "");
  return value === "shein.com" || value.endsWith(".shein.com");
}

// H&M's storefront (www2.hm.com) sits behind Akamai and refuses Cloudflare's
// egress IPs. The public product/search API at api.hm.com is not blocked, so
// every H&M read goes through it instead of scraping the storefront.
const HM_API = "https://api.hm.com/search-services/v1";
const HM_MARKET = "hw_il";
const HM_HEADERS = {
  "User-Agent": UA,
  Accept: "application/json",
  "Accept-Language": "he-IL,he;q=0.9,en;q=0.8",
  Referer: "https://www2.hm.com/",
};

export function isHm(domain) {
  const value = String(domain || "")
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .split("/")[0]
    .replace(/:\d+$/, "");
  return value === "hm.com" || /^(www|www2|m)\.hm\.com$/.test(value);
}

export function cleanText(value) {
  return String(value || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tagList(value) {
  if (Array.isArray(value)) return value.map((tag) => String(tag).trim()).filter(Boolean);
  if (typeof value === "string") {
    return value
      .split(",")
      .map((tag) => tag.trim())
      .filter(Boolean);
  }
  return [];
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function inferCategory(...parts) {
  for (const part of parts) {
    const haystack = String(part || "").toLowerCase();
    if (!haystack) continue;
    for (const [category, words] of CATEGORY_RULES) {
      if (
        words.some((word) =>
          new RegExp(`\\b${escapeRegExp(word)}(?:s|es)?\\b`).test(haystack),
        )
      ) {
        return category;
      }
    }
  }
  return "other";
}

function inferMaterials(...parts) {
  const haystack = parts.filter(Boolean).join(" ").toLowerCase();
  const found = [];
  for (const [needle, label] of MATERIALS) {
    if (haystack.includes(needle) && !found.includes(label)) found.push(label);
  }
  return found.slice(0, 5);
}

function materialFlags(materials) {
  const labels = new Set(materials || []);
  return {
    sheen: [...labels].some((label) => SHEEN_MATERIALS.has(label)),
    matte: [...labels].some((label) => MATTE_MATERIALS.has(label)),
  };
}

function colourFromText(...parts) {
  const haystack = parts.filter(Boolean).join(" ").toLowerCase();
  const found = [];
  const seen = new Set();

  const add = (name, hex) => {
    if (seen.has(name)) return;
    seen.add(name);
    found.push({ hex, name });
  };

  for (const [alias, canonical] of Object.entries(COLOUR_ALIASES)) {
    if (new RegExp(`\\b${escapeRegExp(alias)}\\b`).test(haystack)) {
      const hex = NAMED_MAP.get(canonical.toLowerCase());
      if (hex) add(canonical, hex);
    }
  }

  const ordered = [...NAMED].sort((a, b) => b[0].length - a[0].length);
  for (const [name, hex] of ordered) {
    if (new RegExp(`\\b${escapeRegExp(name.toLowerCase())}s?\\b`).test(haystack)) {
      add(name, hex);
    }
    if (found.length >= 3) break;
  }
  return found.slice(0, 2);
}

function colourFromTags(tags) {
  const found = [];
  for (const tag of tags || []) {
    const text = String(tag);
    if (!text.toLowerCase().startsWith("color_")) continue;
    const raw = text
      .split("_")
      .slice(1)
      .join("_")
      .replace(/[-_]/g, " ")
      .trim();
    if (!raw) continue;
    let name = raw
      .split(" ")
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
      .join(" ");
    let hex = NAMED_MAP.get(name.toLowerCase());
    if (!hex) {
      for (const [named, namedHex] of NAMED) {
        if (name.toLowerCase().includes(named.toLowerCase())) {
          hex = namedHex;
          name = named;
          break;
        }
      }
    }
    if (hex) found.push({ hex, name });
  }
  return found.slice(0, 3);
}

function dedupeColours(...groups) {
  const out = [];
  const seen = new Set();
  for (const group of groups) {
    for (const swatch of group || []) {
      const hex = String(swatch.hex || "").toLowerCase();
      if (!hex || seen.has(hex)) continue;
      seen.add(hex);
      out.push(swatch);
      if (out.length >= 3) return out;
    }
  }
  return out;
}

function domainVendor(domain, vendors) {
  for (const vendor of vendors) {
    if (vendor.domain.replace(/^www\./, "") === domain.replace(/^www\./, "")) {
      return vendor;
    }
  }
  const label = domain.replace(/^www\./, "").split(".")[0] || domain;
  return { name: label.charAt(0).toUpperCase() + label.slice(1), domain };
}

function vendorForDomain(domain, vendors) {
  return domainVendor(String(domain).toLowerCase().replace(/^www\./, ""), vendors);
}

export function vendorMatches(entry, wanted) {
  const target = String(wanted || "").trim().toLowerCase();
  if (!target) return true;
  const domain = String(entry.domain || "").trim().toLowerCase();
  const name = String(entry.name || "").trim().toLowerCase();
  if (target === name) return true;
  const wantedDomain = target.replace(/^www\./, "");
  const entryDomain = domain.replace(/^www\./, "");
  if (wantedDomain === entryDomain) return true;
  return (
    entryDomain.endsWith(`.${wantedDomain}`) || wantedDomain.endsWith(`.${entryDomain}`)
  );
}

export function imageUrl(remote) {
  const value = String(remote || "").trim();
  if (!value) return "";
  return `/api/image?u=${encodeURIComponent(value)}`;
}

export function assertPublicImageUrl(value) {
  let url;
  try {
    url = new URL(String(value || ""));
  } catch {
    throw new Error("Invalid image URL.");
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("Only http(s) images can be fetched.");
  }
  const host = url.hostname.toLowerCase();
  const blocked =
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "[::1]" ||
    host.endsWith(".local") ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host);
  if (blocked) throw new Error("Refusing to fetch images from a private address.");
  return url;
}

function sheinImage(value) {
  const remote = String(value || "").trim();
  return remote.startsWith("//") ? `https:${remote}` : remote;
}

function sheinAmount(price) {
  const amount = Number((price || {}).amount || 0);
  return Number.isFinite(amount) ? Math.round(amount * 100) / 100 : 0;
}

function sheinCurrency(price, fallback = "") {
  const symbol = String((price || {}).amountWithSymbol || "");
  for (const [prefix, code] of SHEIN_CURRENCY_SYMBOLS) {
    if (symbol.startsWith(prefix)) return code;
  }
  return String(fallback || "").toUpperCase();
}

function sheinProductUrl(product, domain, goodsId) {
  const url = String(product.detail_url || "").trim();
  if (url.startsWith("/")) return `https://${domain}${url}`;
  if (url) return url;
  const slug = String(product.goods_url_name || "")
    .trim()
    .replace(/^\/+|\/+$/g, "");
  if (slug) return `https://${domain}/${slug}-p-${goodsId}.html`;
  return `https://${domain}/-p-${goodsId}.html`;
}

function sheinGoodsId(ref) {
  const text = String(ref || "").trim();
  const patterns = [
    /-p-(\d+)\.html/i,
    /-g-(\d+)\.html/i,
    /[?&]goods_id=(\d+)/i,
    /-p-(\d+)/i,
    /-g-(\d+)/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) return match[1];
  }
  return /^\d{4,}$/.test(text) ? text : "";
}

async function sheinCookies(domain, force = false) {
  const now = Date.now();
  const hit = sheinSessions.get(domain);
  if (!force && hit && now - hit.at < 30 * 60 * 1000) return hit.cookie;
  try {
    const response = await fetchWithTimeout(
      `https://${domain}/`,
      {
        headers: {
          "User-Agent": UA,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
        },
      },
      20000,
    );
    const jar = {};
    const setCookies =
      typeof response.headers.getSetCookie === "function"
        ? response.headers.getSetCookie()
        : [];
    for (const line of setCookies) {
      const pair = String(line).split(";")[0];
      const index = pair.indexOf("=");
      if (index > 0) jar[pair.slice(0, index).trim()] = pair.slice(index + 1).trim();
    }
    const cookie = Object.entries(jar)
      .map(([key, value]) => `${key}=${value}`)
      .join("; ");
    if (cookie) sheinSessions.set(domain, { cookie, at: now });
    return cookie;
  } catch {
    return hit ? hit.cookie : "";
  }
}

function sheinHeaders(domain, cookie) {
  return {
    "User-Agent": UA,
    Accept: "application/json, text/plain, */*",
    "Accept-Language": "en-US,en;q=0.9",
    "x-requested-with": "XMLHttpRequest",
    Referer: `https://${domain}/`,
    ...(cookie ? { Cookie: cookie } : {}),
  };
}

async function sheinApiSearch(domain, query, limit) {
  const url =
    `https://${domain}/bff-api/product/get_products_by_keywords` +
    `?keywords=${encodeURIComponent(query)}&page=1&limit=${Math.max(1, Math.min(limit, 20))}`;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const cookie = await sheinCookies(domain, attempt > 0);
    try {
      const response = await fetchWithTimeout(
        url,
        { headers: sheinHeaders(domain, cookie) },
        20000,
      );
      if (response.status !== 200) continue;
      const payload = await response.json();
      const products = payload?.info?.products || [];
      if (products.length) return products;
    } catch {
      // retry with a fresh cookie handshake
    }
  }
  return [];
}

async function sheinDetail(domain, goodsId) {
  const url =
    `https://${domain}/bff-api/product/get_goods_detail_realtime_data` +
    `?_ver=1.1.8&_lang=en&goods_id=${encodeURIComponent(goodsId)}`;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const cookie = await sheinCookies(domain, attempt > 0);
    try {
      const response = await fetchWithTimeout(
        url,
        { headers: sheinHeaders(domain, cookie) },
        20000,
      );
      if (response.status !== 200) continue;
      const payload = await response.json();
      if (payload?.info) return payload.info;
    } catch {
      // retry
    }
  }
  return {};
}

const SHEIN_SIZE_NAMES = new Set([
  "size",
  "sizes",
  "us size",
  "size (us)",
  "מידה",
  "מידות",
  "taille",
  "talla",
  "tamanho",
  "taglia",
  "größe",
  "groesse",
  "grosse",
  "maat",
  "storlek",
  "størrelse",
  "storrelse",
  "koko",
  "размер",
  "サイズ",
  "尺寸",
  "尺码",
]);

const SHEIN_SIZE_VALUE = /^(?:xxs|xs|s|m|l|xl|xxl|xxxl|xxxxl|one size|os|free size|\d{1,3}(?:[.,]\d)?|\d{2,3}\/\d{2,3})$/i;

function isSheinSizeName(name) {
  const text = String(name || "").trim().toLowerCase();
  if (!text) return false;
  if (SHEIN_SIZE_NAMES.has(text)) return true;
  // Some locales wrap the word ("Size (US)", "Taille FR", "מידה לנשים").
  return /(?:^|\b)(?:size|taille|talla|tamanho|taglia|gr[öo]ße|maat|storlek|st[øo]rrelse|koko|размер)(?:\b|$)/i.test(text);
}

function looksLikeSizeValues(values) {
  const labels = (values || []).map((value) => String(value || "").trim()).filter(Boolean);
  return labels.length > 0 && labels.every((label) => SHEIN_SIZE_VALUE.test(label));
}

function sheinSizeGroups(info) {
  const multi = info?.saleAttr?.multiLevelSaleAttribute || {};
  const groups = new Map();
  const add = (name, value) => {
    const label = String(name || "").trim();
    const entry = String(value || "").trim();
    if (!label || !entry) return;
    if (!groups.has(label)) groups.set(label, []);
    const values = groups.get(label);
    if (!values.includes(entry)) values.push(entry);
  };
  for (const attribute of multi.skc_sale_attr || []) {
    for (const value of attribute.attr_value_list || []) {
      add(attribute.attr_name, value.attr_value_name);
    }
  }
  for (const sku of multi.sku_list || []) {
    for (const attribute of sku.sku_sale_attr || []) {
      add(attribute.attr_name, attribute.attr_value_name);
    }
  }
  return [...groups.entries()];
}

function sheinSizes(info) {
  const groups = sheinSizeGroups(info);
  for (const [name, values] of groups) {
    if (isSheinSizeName(name)) return values;
  }
  // Locale fallback: the size attribute is the one whose values look like sizes.
  for (const [, values] of groups) {
    if (looksLikeSizeValues(values)) return values;
  }
  return [];
}

function sheinSizePrices(info) {
  const multi = info?.saleAttr?.multiLevelSaleAttribute || {};
  const rows = [];
  for (const sku of multi.sku_list || []) {
    const attributes = sku.sku_sale_attr || [];
    const sizeAttribute = attributes.find((entry) => isSheinSizeName(entry.attr_name));
    const size = sizeAttribute ? String(sizeAttribute.attr_value_name || "").trim() : "";
    const amount = sheinAmount(sku?.priceInfo?.salePrice || {});
    if (!size || !amount) continue;
    // Everything but size identifies the colour/variant. Mixing variants would
    // report another colour's price for the recommended size.
    const variant = attributes
      .filter((entry) => !isSheinSizeName(entry.attr_name))
      .map((entry) => `${entry.attr_name}=${entry.attr_value_name}`)
      .join("|");
    rows.push({ size, amount, variant });
  }
  if (!rows.length) return {};

  // Match the product-level price (what the page opens on) to a SKU, then keep
  // size prices from that same colour only.
  const top = sheinAmount(info?.priceInfo?.salePrice || {});
  let variant = "";
  if (top) {
    const match = rows.find((row) => Math.abs(row.amount - top) < 0.01);
    if (match) variant = match.variant;
  }
  if (!variant && rows[0]) variant = rows[0].variant;

  const prices = {};
  for (const row of rows) {
    if (variant && row.variant !== variant) continue;
    if (!(row.size in prices)) prices[row.size] = row.amount;
  }
  return prices;
}

const SHEIN_PRICE_TTL_MS = 15 * 60 * 1000;

function itemCheckedAt(item) {
  const checked = Number(item?.price_checked_at || 0);
  if (checked) return checked;
  // Older wardrobe entries only recorded added_at (seconds).
  const added = Number(item?.added_at || 0);
  return added ? added * 1000 : 0;
}

function needsSheinRefresh(item, ttl) {
  if (!isShein(String(item?.domain || "").toLowerCase())) return false;
  if (item?.catalog_only && !Number(item?.price_checked_at || 0)) return true;
  const checked = itemCheckedAt(item);
  return !checked || Date.now() - checked > ttl;
}

async function refreshSheinItem(item) {
  const domain = String(item.domain || "").toLowerCase();
  const goodsId =
    String(item.handle || "").trim() || sheinGoodsId(item.url || item.id || "");
  if (!goodsId) return item;
  let info = {};
  try {
    info = await sheinDetail(domain, goodsId);
  } catch {
    info = {};
  }
  // Record the attempt either way so a CAPTCHA or outage does not make every
  // state request hammer SHEIN.
  const next = { ...item, price_checked_at: Date.now() };
  if (!info || !Object.keys(info).length) return next;
  delete next.catalog_only;

  const priced = sheinPrice(info);
  if (priced.amount) {
    next.price = Math.round(priced.amount * 100) / 100;
    if (priced.currency) next.currency = priced.currency;
  }
  const sizes = sheinSizes(info);
  if (sizes.length) next.sizes = sizes;
  const sizePrices = sheinSizePrices(info);
  if (Object.keys(sizePrices).length) next.size_prices = sizePrices;
  return next;
}

/**
 * Refresh live SHEIN prices before a board or wardrobe render.
 *
 * Search cards and old wardrobe entries carry the price from whenever they
 * were first seen, and SHEIN changes prices often. Pass a short ttl for the
 * board and a long one for background lists.
 */
export async function refreshItems(env, items, options = {}) {
  const list = (items || []).filter(Boolean);
  const ttl = Number.isFinite(Number(options.ttl)) ? Number(options.ttl) : SHEIN_PRICE_TTL_MS;
  const force = Boolean(options.force);
  const targets = list.filter((item) => force || needsSheinRefresh(item, ttl));
  if (!targets.length) return list;

  const results = await Promise.allSettled(targets.map((item) => refreshSheinItem(item)));
  const wardrobe = await loadWardrobe(env);
  const updated = new Map();
  for (const result of results) {
    if (result.status !== "fulfilled") continue;
    const next = result.value;
    const existing = wardrobe.items[next.id];
    if (!existing) continue;
    const merged = { ...existing, ...next };
    if (!next.catalog_only) delete merged.catalog_only;
    if (!Object.keys(next.size_prices || {}).length) delete merged.size_prices;
    wardrobe.items[next.id] = merged;
    updated.set(next.id, merged);
  }
  if (updated.size) await saveWardrobe(env, wardrobe);
  return list.map((item) => updated.get(item.id) || item);
}

function sheinPrice(info) {
  const sale = info?.priceInfo?.salePrice || {};
  let amount = sheinAmount(sale);
  let currency = sheinCurrency(sale);
  if (!amount) {
    const multi = info?.saleAttr?.multiLevelSaleAttribute || {};
    for (const sku of multi.sku_list || []) {
      const skuSale = sku?.priceInfo?.salePrice || {};
      amount = sheinAmount(skuSale);
      if (amount) {
        currency = sheinCurrency(skuSale);
        break;
      }
    }
  }
  return { amount, currency };
}

function sheinTitleFromRef(ref) {
  const match = String(ref || "").match(/\/([^/]+?)-p-\d+\.html/i);
  return match ? cleanText(match[1].replace(/-/g, " ")) : "";
}

function sheinResult(product, entry, domain) {
  const goodsId = String(product.goods_id || "").trim();
  if (!goodsId) return null;
  const title = cleanText(product.goods_name);
  const sale = product.salePrice || {};
  const currency = sheinCurrency(sale, entry.currency || "USD");
  let remote = sheinImage(product.goods_img);
  if (!remote) {
    const detailImages = product.detail_image || [];
    if (Array.isArray(detailImages) && detailImages.length) {
      remote = sheinImage(detailImages[0]);
    }
  }
  const cate = String(product.cate_name || "");
  return {
    id: `${domain}:${goodsId}`,
    handle: goodsId,
    domain,
    vendor: entry.name || "SHEIN",
    title,
    price: sheinAmount(sale),
    currency,
    price_is_from: String(product.isSkcMultiPrice || "") === "1",
    url: sheinProductUrl(product, domain, goodsId),
    image: imageUrl(remote),
    remote_image: remote,
    category: inferCategory(title, cate),
    tags: [cate, String(product.goods_sn || "")].filter(Boolean),
  };
}

async function sheinSearch(entry, query, limit) {
  const domain = entry.domain;
  const products = await sheinApiSearch(domain, query, limit);
  const results = [];
  const seen = new Set();
  for (const product of products) {
    const item = sheinResult(product, entry, domain);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    results.push(item);
    if (results.length >= limit) break;
  }
  return results;
}

async function sheinCard(domain, goodsId) {
  const products = await sheinApiSearch(domain, String(goodsId), 5);
  return products.find((product) => String(product.goods_id) === String(goodsId)) || {};
}

async function fetchShein(domain, goodsId, ref, vendors) {
  const [card, info] = await Promise.all([
    sheinCard(domain, goodsId),
    sheinDetail(domain, goodsId),
  ]);
  const hasCard = Boolean(card && card.goods_id);
  const hasInfo = Boolean(info && Object.keys(info).length);
  if (!hasCard && !hasInfo) {
    throw new Error("SHEIN did not return this product. Check the link or try again.");
  }
  const title =
    cleanText(card.goods_name) || sheinTitleFromRef(ref) || `SHEIN item ${goodsId}`;
  const cate = String(card.cate_name || "");
  const cardSale = card.salePrice || {};
  const priced = sheinPrice(info);
  const price = priced.amount || sheinAmount(cardSale);
  const entry = vendorForDomain(domain, vendors);
  const currency = priced.currency || sheinCurrency(cardSale, entry.currency || "USD");
  let remote = sheinImage(card.goods_img);
  if (!remote) {
    const detailImages = card.detail_image || [];
    if (Array.isArray(detailImages) && detailImages.length) {
      remote = sheinImage(detailImages[0]);
    }
  }
  const materials = inferMaterials(title, cate);
  const category = inferCategory(title, cate);
  const colours = dedupeColours(colourFromText(title));
  const sizePrices = sheinSizePrices(info);
  const priceIsFrom =
    new Set(Object.values(sizePrices).map((v) => Number(v) || 0)).size > 1 ||
    String(info?.priceInfo?.shouldShowFromPriceLabel || "") === "1";
  return {
    id: `${domain}:${goodsId}`,
    handle: goodsId,
    domain,
    vendor: entry.name,
    title,
    price: Math.round(price * 100) / 100,
    currency: currency || entry.currency || "USD",
    url: card.goods_id ? sheinProductUrl(card, domain, goodsId) : ref || `https://${domain}/-p-${goodsId}.html`,
    image: imageUrl(remote),
    remote_image: remote,
    category,
    product_type: cate,
    material: materials,
    sizes: sheinSizes(info),
    size_prices: sizePrices,
    price_is_from: priceIsFrom,
    colour_names: colours.map((swatch) => swatch.name).slice(0, 3),
    colors: colours.slice(0, 3),
    tags: [cate, String(card.goods_sn || "")].filter(Boolean).slice(0, 16),
    description: cate.slice(0, 700),
    added_at: Math.floor(Date.now() / 1000),
    price_checked_at: Date.now(),
    ...materialFlags(materials),
  };
}

function hmProductId(ref) {
  const text = String(ref || "").trim();
  const patterns = [
    /productpage\.(\d+)\.html/i,
    /[?&]productId=(\d+)/i,
    /[?&]articleId=(\d+)/i,
    /\/product\/(\d+)/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) return match[1];
  }
  return /^\d{7,}$/.test(text) ? text : "";
}

function hmPrice(product) {
  const prices = Array.isArray(product.prices) ? product.prices : [];
  const red = prices.find(
    (price) => String(price.priceType || "").toLowerCase() === "redprice",
  );
  const white = prices.find(
    (price) => String(price.priceType || "").toLowerCase() === "whiteprice",
  );
  const chosen = red || white || prices[0] || {};
  const amount = Number(chosen.price ?? chosen.minPrice ?? chosen.maxPrice ?? 0);
  return Number.isFinite(amount) ? Math.round(amount * 100) / 100 : 0;
}

function hmImage(product) {
  const direct = String(product.productImage || product.modelImage || "").trim();
  if (direct) return direct;
  const images = Array.isArray(product.images) ? product.images : [];
  const first = images.find((image) => image && image.url);
  return first ? String(first.url) : "";
}

function hmColours(product) {
  const found = [];
  const seen = new Set();
  for (const swatch of product.swatches || []) {
    const raw = String(swatch.colorCode || "").replace(/^#/, "").trim();
    const hex = /^[0-9a-f]{6}$/i.test(raw) ? `#${raw.toLowerCase()}` : "";
    const name = cleanText(swatch.colorName);
    const key = hex || name.toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    found.push({ hex: hex || "#cccccc", name: name || "Colour" });
    if (found.length >= 3) break;
  }
  if (!found.length) {
    const name = cleanText(product.colorName);
    if (name) {
      found.push({
        hex: NAMED_MAP.get(name.toLowerCase()) || "#cccccc",
        name,
      });
    }
  }
  return found;
}

function hmUrl(product, domain) {
  const path = String(product.url || "").trim();
  if (path.startsWith("http")) return path;
  if (path.startsWith("/")) return `https://${domain}${path}`;
  return `https://${domain}/hw_il/productpage.${product.id}.html`;
}

function hmResult(product, entry, domain) {
  const id = String(product.id || "").trim();
  if (!id) return null;
  const title = cleanText(product.productName) || `H&M item ${id}`;
  const productType = cleanText(product.mainCatCode);
  const colours = hmColours(product);
  const sizes = (product.sizes || [])
    .map((size) => cleanText(size.label))
    .filter(Boolean);
  const tags = [
    productType,
    product.colorName,
    product.colourShades,
    product?.availability?.stockState,
  ]
    .map((tag) => cleanText(tag))
    .filter(Boolean);
  const remote = hmImage(product);
  return {
    id: `${domain}:${id}`,
    handle: id,
    domain,
    vendor: entry.name || "H&M Israel",
    title,
    price: hmPrice(product),
    currency: String(entry.currency || "ILS").toUpperCase(),
    url: hmUrl(product, domain),
    image: imageUrl(remote),
    remote_image: remote,
    category: inferCategory(title, productType.replace(/_/g, " "), tags.join(" ")),
    product_type: productType,
    sizes,
    colour_names: colours.map((colour) => colour.name).slice(0, 3),
    colors: colours.slice(0, 3),
    tags: tags.slice(0, 16),
    description: title.slice(0, 700),
  };
}

async function hmApiSearch(query, limit, page = 1) {
  const params = new URLSearchParams({
    query: String(query),
    page: String(page),
    "page-size": String(Math.max(1, Math.min(limit, 36))),
    touchPoint: "MOBILE",
    skipStockCheck: "false",
  });
  const url = `${HM_API}/${HM_MARKET}/search/resultpage?${params.toString()}`;
  const response = await fetchWithTimeout(url, { headers: HM_HEADERS }, 22000);
  if (!response.ok) throw new Error(`H&M search failed (${response.status}).`);
  const payload = await response.json();
  return payload?.searchHits?.productList || [];
}

async function hmSearch(entry, query, limit) {
  const products = await hmApiSearch(query, limit);
  const results = [];
  const seen = new Set();
  for (const product of products) {
    const item = hmResult(product, entry, entry.domain);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    results.push(item);
    if (results.length >= limit) break;
  }
  return results;
}

async function fetchHm(domain, handle, ref, vendors) {
  const matched = vendorForDomain(domain, vendors);
  const entry = isHm(matched.domain)
    ? matched
    : { name: "H&M Israel", domain, currency: "ILS" };
  const products = await hmApiSearch(handle, 5);
  const product =
    products.find((candidate) => String(candidate.id) === String(handle)) ||
    products[0] ||
    null;
  if (!product) {
    throw new Error("H&M did not return this product. Check the link or try again.");
  }
  const base = hmResult(product, entry, domain);
  if (!base) {
    throw new Error("H&M did not return this product. Check the link or try again.");
  }
  const materials = inferMaterials(base.title, base.product_type, base.tags.join(" "));
  return {
    ...base,
    material: materials,
    added_at: Math.floor(Date.now() / 1000),
    ...materialFlags(materials),
  };
}

const SHOPIFY_HEADERS = {
  "User-Agent": UA,
  Accept: "application/json",
  "Accept-Language": "en-US,en;q=0.9",
};

function parseJsonText(text) {
  let body = String(text || "").trim();
  const marker = "Markdown Content:";
  const index = body.indexOf(marker);
  if (index >= 0) body = body.slice(index + marker.length).trim();
  if (body.startsWith("```")) {
    body = body
      .replace(/^```[a-zA-Z0-9_-]*\s*/, "")
      .replace(/```\s*$/, "")
      .trim();
  }
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start >= 0 && end > start) body = body.slice(start, end + 1);
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

// Shopify serves a bot challenge to Cloudflare's shared egress IPs. Jina
// Reader fetches the same public JSON from its own network, so it is a
// stateless fallback when the direct request is challenged.
async function jinaJson(url, timeout = 25000) {
  let response;
  try {
    response = await fetchWithTimeout(
      `https://r.jina.ai/${url}`,
      { headers: { Accept: "text/plain", "X-No-Cache": "true" } },
      timeout,
    );
  } catch {
    return null;
  }
  if (!response.ok) return null;
  return parseJsonText(await response.text());
}

async function fetchShopifyJson(url, timeout = 12000) {
  let response = null;
  try {
    response = await fetchWithTimeout(url, { headers: SHOPIFY_HEADERS }, timeout);
    if (response.ok) {
      try {
        return { data: await response.json(), status: response.status };
      } catch {
        // fall through to Jina
      }
    }
  } catch {
    // fall through to Jina
  }
  const data = await jinaJson(url);
  return { data, status: response ? response.status : 0 };
}

async function shopifySearch(entry, query, limit) {
  const domain = entry.domain;
  const url =
    `https://${domain}/search/suggest.json?q=${encodeURIComponent(query)}` +
    `&resources[type]=product&resources[limit]=${limit}`;
  const { data: payload } = await fetchShopifyJson(url);
  if (!payload) return [];
  const products = payload?.resources?.results?.products || [];
  const items = [];
  for (const product of products) {
    const handle = String(product.handle || "").trim();
    if (!handle) continue;
    const price = Number(product.price || 0) || 0;
    const title = cleanText(product.title);
    const tags = tagList(product.tags);
    const remote = product?.featured_image?.url || product.image || "";
    items.push({
      id: `${domain}:${handle}`,
      handle,
      domain,
      vendor: entry.name,
      title,
      price,
      currency: entry.currency || "USD",
      url: `https://${domain}/products/${handle}`,
      image: imageUrl(remote),
      remote_image: remote,
      category: inferCategory(title, product.type || "", tags.join(" ")),
      tags: tags.slice(0, 12),
    });
  }
  return items;
}

function compactVariants(product) {
  const variants = [];
  for (const variant of product.variants || []) {
    const id = String(variant.id || "").trim();
    if (!id) continue;
    variants.push({
      id,
      title: cleanText(variant.title),
      option1: cleanText(variant.option1),
      option2: cleanText(variant.option2),
      option3: cleanText(variant.option3),
      available: variant.available !== false,
    });
  }
  return variants;
}

function sizeLike(value) {
  return /^(xxs|xs|s|m|l|xl|xxl|xxxl|\d{1,2}(\.\d)?|one size|os)$/i.test(String(value).trim());
}

function colourLike(value) {
  return /(black|white|red|blue|green|pink|grey|gray|beige|brown|cream|navy|purple|orange|yellow|gold|silver|multi|floral|stripe)/i.test(
    String(value),
  );
}

async function fetchShopify(domain, handle, vendors) {
  const { data: productData, status } = await fetchShopifyJson(
    `https://${domain}/products/${encodeURIComponent(handle)}.json`,
  );
  if (status === 404) {
    throw new Error("That product page no longer exists — it may have sold out or moved.");
  }

  let product = productData?.product || {};

  // Shopify's product endpoint is rate-limited aggressively. Its search
  // suggest endpoint usually still answers, and it carries enough detail to
  // import the piece (sizes and variants are filled in later by /api/cart).
  if (!product || !Object.keys(product).length) {
    const query = encodeURIComponent(String(handle).replace(/[-_]+/g, " "));
    const suggestUrl =
      `https://${domain}/search/suggest.json?q=${query}` +
      "&resources[type]=product&resources[limit]=10";
    const { data: payload } = await fetchShopifyJson(suggestUrl);
    const suggested = payload?.resources?.results?.products || [];
    const match =
      suggested.find((entry) => String(entry.handle) === String(handle)) || suggested[0];
    if (match) {
      product = {
        handle: match.handle,
        title: match.title,
        body_html: match.body || "",
        product_type: "",
        price: match.price_min || match.price || 0,
        tags: Array.isArray(match.tags) ? match.tags : tagList(match.tags),
        images: match.image ? [{ src: match.image }] : [],
        options: [],
        variants: [],
      };
    }
  }

  if (!product || !Object.keys(product).length) {
    throw new Error(
      "This store did not share its product data. Add a Shopify store, or paste a " +
        "SHEIN product link to use the SHEIN connector.",
    );
  }

  const variants = product.variants || [];
  const prices = [];
  const sizes = [];
  const colourNames = [];
  for (const variant of variants) {
    const price = Number(variant.price || 0);
    if (Number.isFinite(price)) prices.push(price);
    for (const key of ["option1", "option2", "option3"]) {
      const value = String(variant[key] || "").trim();
      if (!value || ["default title", "default"].includes(value.toLowerCase())) continue;
      if (sizeLike(value)) {
        if (!sizes.includes(value)) sizes.push(value);
      } else if (colourLike(value)) {
        if (!colourNames.includes(value)) colourNames.push(value);
      }
    }
  }
  for (const option of product.options || []) {
    const name = String(option.name || "").toLowerCase();
    for (const raw of option.values || []) {
      const value = String(raw).trim();
      if (!value) continue;
      if (name.includes("size")) {
        if (!sizes.includes(value)) sizes.push(value);
      } else if (name.includes("color") || name.includes("colour")) {
        if (!colourNames.includes(value)) colourNames.push(value);
      }
    }
  }

  const images = product.images || [];
  const remote = images.length ? images[0].src || "" : product?.image?.src || "";
  const tags = tagList(product.tags);
  const title = cleanText(product.title || "Untitled piece");
  const body = cleanText(product.body_html);
  const productType = String(product.product_type || "");
  const materials = inferMaterials(title, body, productType, tags.join(" "));
  const category = inferCategory(title, productType, tags.join(" "));

  const swatches = dedupeColours(
    colourFromText(title),
    colourFromTags(tags),
    colourNames.map((name) => {
      const hex = NAMED_MAP.get(name.toLowerCase());
      return hex ? { hex, name: name.charAt(0).toUpperCase() + name.slice(1) } : null;
    }).filter(Boolean),
    colourFromText(body, tags.join(" "), colourNames.join(" ")),
  );

  const entry = vendorForDomain(domain, vendors);
  const price = prices.length ? Math.min(...prices) : Number(product.price || 0);
  return {
    id: `${domain}:${handle}`,
    handle,
    domain,
    vendor: entry.name,
    title,
    price: Math.round(price * 100) / 100,
    currency: entry.currency || "USD",
    url: `https://${domain}/products/${handle}`,
    image: imageUrl(remote),
    remote_image: remote,
    category,
    product_type: productType,
    material: materials,
    sizes,
    colour_names: colourNames,
    colors: swatches.slice(0, 3),
    tags: tags.slice(0, 16),
    description: body.slice(0, 700),
    variants: compactVariants(product),
    added_at: Math.floor(Date.now() / 1000),
    ...materialFlags(materials),
  };
}

export function parseRef(ref, vendor = "", vendors = []) {
  ref = String(ref || "").trim();
  if (!ref) throw new Error("A product URL or handle is required.");
  let domain = "";
  let handle = "";

  if (/^https?:\/\//i.test(ref)) {
    let parsed;
    try {
      parsed = new URL(ref);
    } catch {
      throw new Error("That product link is not valid.");
    }
    domain = parsed.hostname.toLowerCase().replace(/^www\./, "");
    const path = parsed.pathname;
    if (isShein(domain)) {
      const goodsId = sheinGoodsId(ref);
      if (!goodsId) throw new Error("That link is not a SHEIN product page.");
      return { domain, handle: goodsId, url: ref };
    }
    if (isHm(domain)) {
      const productId = hmProductId(ref);
      if (!productId) throw new Error("That link is not an H&M product page.");
      return { domain, handle: productId, url: ref };
    }
    if (path.includes("/products/")) {
      handle = path.split("/products/")[1].split("/")[0];
    } else {
      throw new Error("That link is not a product page.");
    }
  } else if (ref.startsWith("/products/")) {
    handle = ref.split("/products/")[1].split("/")[0].split("?")[0];
  } else {
    handle = ref.split("?")[0].replace(/^\/+|\/+$/g, "");
  }

  if (!domain) {
    let matched = null;
    if (vendor) {
      matched =
        vendors.find(
          (entry) =>
            entry.domain === vendor || entry.name.toLowerCase() === vendor.toLowerCase(),
        ) || null;
    }
    if (!matched && vendors.length === 1) matched = vendors[0];
    if (!matched) {
      throw new Error("Include the full product link so I know which store it is from.");
    }
    domain = matched.domain;
  }

  try {
    handle = decodeURIComponent(handle);
  } catch {
    // keep the raw handle
  }
  if (isShein(domain)) {
    const goodsId = sheinGoodsId(handle);
    if (!goodsId) throw new Error("That link is not a SHEIN product page.");
    return { domain, handle: goodsId };
  }
  if (isHm(domain)) {
    const productId = hmProductId(handle) || hmProductId(ref);
    if (!productId) throw new Error("That link is not an H&M product page.");
    return { domain, handle: productId };
  }
  if (!handle) throw new Error("Could not read a product handle from that link.");
  return { domain, handle };
}

export async function search(env, query, vendor = "", maxPrice = 0, limit = 10) {
  query = String(query || "").trim();
  if (!query) return [];
  const profile = await loadProfile(env);
  const target = String(profile.currency || "USD").toUpperCase();
  const cacheKey = `${query.toLowerCase()}|${vendor}|${maxPrice}|${limit}|${target}`;
  const hit = searchCache.get(cacheKey);
  if (hit && Date.now() - hit.at < SEARCH_TTL) return hit.results;

  const vendors = await loadVendors(env);
  const selected = vendor ? vendors.filter((entry) => vendorMatches(entry, vendor)) : vendors;
  if (!selected.length) return [];

  const perVendor = Math.max(3, Math.min(limit, 10));
  const groups = await Promise.allSettled(
    selected.map((entry) =>
      isShein(entry.domain)
        ? sheinSearch(entry, query, perVendor)
        : isHm(entry.domain)
          ? hmSearch(entry, query, perVendor)
          : shopifySearch(entry, query, perVendor),
    ),
  );

  const seen = new Set();
  const candidates = [];
  for (const group of groups) {
    if (group.status !== "fulfilled") {
      console.error(
        "vendor search failed:",
        String((group.reason && group.reason.message) || group.reason || "unknown"),
      );
      continue;
    }
    for (const item of group.value) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      const converted = await convert(env, item.price, item.currency || "USD", target);
      if (maxPrice && converted > Number(maxPrice)) continue;
      candidates.push({ item, converted });
    }
  }

  candidates.sort((a, b) => (a.converted || 1e9) - (b.converted || 1e9));
  const results = candidates.slice(0, limit).map(({ item, converted }) => {
    const copy = { ...item };
    if (String(item.currency || "USD").toUpperCase() !== target) {
      copy.price = converted;
      copy.currency = target;
    }
    return copy;
  });
  searchCache.set(cacheKey, { at: Date.now(), results });
  return results;
}

function buildProduct(env, domain, handle, ref, vendors) {
  if (isShein(domain)) return fetchShein(domain, handle, ref, vendors);
  if (isHm(domain)) return fetchHm(domain, handle, ref, vendors);
  return fetchShopify(domain, handle, vendors);
}

export async function fetchProduct(env, ref, vendor = "", force = false) {
  const vendors = await loadVendors(env);
  const parts = parseRef(ref, vendor, vendors);
  const domain = parts.domain;
  const handle = parts.handle;
  const itemId = `${domain}:${handle}`;
  const wardrobe = await loadWardrobe(env);
  if (!force && wardrobe.items[itemId] && !wardrobe.items[itemId].catalog_only) {
    const cached = wardrobe.items[itemId];
    if (!needsSheinRefresh(cached, SHEIN_PRICE_TTL_MS)) return cached;
  }

  const item = await buildProduct(env, domain, handle, ref, vendors);

  wardrobe.items[itemId] = item;
  await saveWardrobe(env, wardrobe);
  return item;
}

export async function addItem(env, ref, vendor = "") {
  return fetchProduct(env, ref, vendor);
}

/**
 * Pin a piece to the price the client actually sees in their signed-in
 * store session. SHEIN shows logged-in browsers personalised prices
 * (coupons, estimated discounts, A/B buckets) that its anonymous API never
 * returns, so a manual override closes that gap. Pass 0/null to clear.
 */
export async function setPriceOverride(env, itemId, price) {
  const wardrobe = await loadWardrobe(env);
  const item = wardrobe.items[itemId];
  if (!item) throw new Error("That piece is not in the wardrobe.");
  const value = Math.round(Number(price || 0) * 100) / 100;
  if (value > 0) {
    item.price_override = value;
    item.price_overridden_at = Date.now();
  } else {
    delete item.price_override;
    delete item.price_overridden_at;
  }
  wardrobe.items[itemId] = item;
  await saveWardrobe(env, wardrobe);
  return item;
}

export async function removeItem(env, itemId) {
  const wardrobe = await loadWardrobe(env);
  delete wardrobe.items[itemId];
  await saveWardrobe(env, wardrobe);
  const saved = await loadSaved(env);
  if (saved.item_ids.includes(itemId)) {
    saved.item_ids = saved.item_ids.filter((id) => id !== itemId);
    await saveSaved(env, saved);
  }
  return wardrobe;
}

export async function fetchVariants(domain, handle) {
  if (isHm(domain)) return [];
  try {
    const { data } = await fetchShopifyJson(
      `https://${domain}/products/${encodeURIComponent(handle)}.js`,
    );
    return data ? compactVariants(data || {}) : [];
  } catch {
    return [];
  }
}

export async function probeStore(domain) {
  const { data } = await fetchShopifyJson(`https://${domain}/products.json?limit=1`);
  if (!data) throw new Error("This store does not expose product data.");
  return true;
}

export { MAX_IMAGE_BYTES };
