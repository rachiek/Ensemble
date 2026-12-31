import { NAMED } from "./colors.js";
import { fetchWithTimeout, UA } from "./http.js";
import { convert } from "./money.js";
import {
  COUNTRIES,
  loadProfile,
  loadSaved,
  loadVendors,
  loadWardrobe,
  normalizeCountry,
  registryStore,
  saveSaved,
  saveWardrobe,
  vendorsForCountry,
} from "./store.js";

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
// every H&M read goes through it instead of scraping the storefront. The API
// is per-market: Israel is hw_il (no locale param), the US is hw_us plus
// locale=en_US. Both storefronts share www2.hm.com, so the vendor entry (not
// the domain) carries the market.
const HM_API = "https://api.hm.com/search-services/v1";
const HM_MARKET_DEFAULT = "hw_il";

function hmMarket(entry) {
  return String(entry?.market || HM_MARKET_DEFAULT);
}

function hmLocale(entry) {
  return String(entry?.locale || "");
}

function hmHeaders(entry) {
  const english = hmLocale(entry).toLowerCase().startsWith("en") || hmMarket(entry).endsWith("_us");
  return {
    "User-Agent": UA,
    Accept: "application/json",
    "Accept-Language": english ? "en-US,en;q=0.9" : "he-IL,he;q=0.9,en;q=0.8",
    Referer: "https://www2.hm.com/",
  };
}

export function isHm(domain) {
  const value = String(domain || "")
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .split("/")[0]
    .replace(/:\d+$/, "");
  return value === "hm.com" || /^(www|www2|m)\.hm\.com$/.test(value);
}

export function isTerminalX(domain) {
  const value = String(domain || "")
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .split("/")[0]
    .replace(/:\d+$/, "")
    .replace(/^www\./, "");
  return value === "terminalx.com" || value.endsWith(".terminalx.com");
}

export function isZara(domain) {
  const value = String(domain || "")
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .split("/")[0]
    .replace(/:\d+$/, "")
    .replace(/^www\./, "");
  return value === "zara.com" || value.endsWith(".zara.com");
}

export function isAeUs(domain) {
  const value = String(domain || "")
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .split("/")[0]
    .replace(/:\d+$/, "")
    .replace(/^www\./, "");
  return value === "ae.com";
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

const HEBREW_CATEGORY_RULES = [
  ["dress", ["שמלה", "שמלת", "שמלות"]],
  [
    "top",
    [
      "חולצה", "חולצת", "חולצות", "טופ", "גופייה", "גופיית", "גופיה", "גופית",
      "סריג", "סוודר", "קרדיגן", "טישרט", "טי שירט", "קפוצ'ון", "סווטשירט",
      "בודי", "בגד גוף", "קורסט", "מחוך", "פולו",
    ],
  ],
  ["bottom", ["מכנסיים", "מכנסי", "מכנס", "ג'ינס", "חצאית", "שורט", "טייץ"]],
  ["outerwear", ["ג'קט", "ז'קט", "מעיל", "בלייזר", "טרנץ", "אפודה", "ווסט", "פוך"]],
  ["shoes", ["נעליים", "נעלי", "נעל", "סנדל", "מגף", "מגפי", "מגפיים", "מגפונים", "סניקרס", "עקב", "מוקסינ", "בלרינ", "כפכפ"]],
  ["bag", ["תיק", "קלאץ'", "ארנק"]],
  [
    "accessory",
    ["חגורה", "חגורת", "צעיף", "כובע", "שרשרת", "עגילים", "עגיל", "טבעת", "צמיד", "משקפי", "שעון", "כפפות", "תכשיט"],
  ],
];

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
    for (const [category, words] of HEBREW_CATEGORY_RULES) {
      if (words.some((word) => haystack.includes(word))) {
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

/** Fallback entry when a pasted link belongs to a shop outside the active list. */
function inferVendor(domain, ref = "") {
  const value = String(domain || "").toLowerCase().replace(/^www\./, "");
  if (isShein(value)) {
    const sub = value.split(".")[0];
    const currency = { il: "ILS", us: "USD", uk: "GBP", eu: "EUR" }[sub] || "USD";
    return { name: "SHEIN", domain: value, currency, platform: "shein" };
  }
  if (isHm(value)) {
    const us = /\/en_us\//i.test(String(ref || ""));
    return {
      name: us ? "H&M US" : "H&M Israel",
      domain: value,
      currency: us ? "USD" : "ILS",
      platform: "hm",
      market: us ? "hw_us" : "hw_il",
      locale: us ? "en_US" : "",
    };
  }
  if (isZara(value)) {
    const us = /\/us\//i.test(String(ref || ""));
    return {
      name: us ? "Zara US" : "Zara Israel",
      domain: "www.zara.com",
      currency: us ? "USD" : "ILS",
      platform: "zara",
      market: us ? "us" : "il",
      storeId: us ? 11719 : 11747,
      locale: us ? "en_US" : "en_GB",
    };
  }
  if (isAeUs(value)) {
    return {
      name: "American Eagle US",
      domain: "www.ae.com",
      currency: "USD",
      platform: "ae_us",
    };
  }
  if (isTerminalX(value)) {
    if (value === "americaneagle.terminalx.com") {
      return {
        name: "American Eagle Israel",
        domain: "americaneagle.terminalx.com",
        currency: "ILS",
        platform: "terminalx",
        lang: "he",
        brandQuery: "american eagle",
      };
    }
    return {
      name: "Terminal X",
      domain: "www.terminalx.com",
      currency: "ILS",
      platform: "terminalx",
      lang: "he",
    };
  }
  const label = value.split(".")[0] || value;
  return {
    name: label.charAt(0).toUpperCase() + label.slice(1),
    domain: value,
    currency: "USD",
    platform: "shopify",
  };
}

function vendorForDomain(domain, vendors) {
  const clean = String(domain || "").toLowerCase().replace(/^www\./, "");
  for (const vendor of vendors || []) {
    if (String(vendor.domain || "").replace(/^www\./, "") === clean) return vendor;
  }
  return null;
}

export function vendorMatches(entry, wanted) {
  const target = String(wanted || "").trim().toLowerCase();
  if (!target) return true;
  const domain = String(entry.domain || "").trim().toLowerCase();
  const name = String(entry.name || "").trim().toLowerCase();
  if (target === name) return true;
  // "H&M" / "Zara" / "American Eagle" should match "H&M Israel" / "Zara US" / "American Eagle Israel".
  if (!target.includes(".") && (name.startsWith(`${target} `) || target.startsWith(`${name} `))) {
    return true;
  }
  const wantedDomain = target.replace(/^www\./, "");
  const entryDomain = domain.replace(/^www\./, "");
  if (wantedDomain === entryDomain) return true;
  // Allow apex aliases ("shein.com" -> "il.shein.com", "hm.com" -> "www2.hm.com")
  // without conflating distinct brand storefronts like americaneagle.terminalx.com and terminalx.com.
  if (
    (wantedDomain === "shein.com" || wantedDomain === "hm.com") &&
    entryDomain.endsWith(`.${wantedDomain}`)
  ) {
    return true;
  }
  if (
    (entryDomain === "shein.com" || entryDomain === "hm.com") &&
    wantedDomain.endsWith(`.${entryDomain}`)
  ) {
    return true;
  }
  return false;
}

export const VERIFIED_IMAGE_CDN_HOSTS = new Set([
  "cdn.shopify.com",
  "cdn.shopifycdn.net",
  "s7d2.scene7.com",
  "aeo.scene7.com",
]);

export const VERIFIED_IMAGE_CDN_SUFFIXES = new Set([
  "ltwebstatic.com",
  "sheincdn.com",
  "shein.com",
  "zara.net",
  "zara.com",
  "hm.com",
  "terminalx.com",
  "ae.com",
]);

const DISALLOWED_CUSTOM_SUFFIXES = new Set([
  "co.il",
  "org.il",
  "net.il",
  "ac.il",
  "gov.il",
  "co.uk",
  "org.uk",
  "ac.uk",
  "gov.uk",
  "com.au",
  "net.au",
  "org.au",
  "com.br",
  "co.jp",
  "co.nz",
  "com.sg",
]);

function normalizeAllowedDomain(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .split("/")[0]
    .replace(/:\d+$/, "")
    .replace(/\.$/, "")
    .replace(/^www2?\./, "");
}

export const BUILTIN_STORE_DOMAINS = new Set(
  Object.values(COUNTRIES)
    .flatMap((country) => (Array.isArray(country?.stores) ? country.stores : []))
    .map((store) => normalizeAllowedDomain(store?.domain))
    .filter(Boolean),
);

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/avif",
  "image/gif",
]);

export function normalizeAllowedImageMime(raw) {
  const mime = String(raw || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (!mime || !ALLOWED_IMAGE_MIME_TYPES.has(mime)) return "";
  return mime === "image/jpg" ? "image/jpeg" : mime;
}

export function normalizeRemoteImageUrl(value) {
  const remote = String(value || "").trim();
  if (!remote) return "";
  if (remote.startsWith("//")) return `https:${remote}`;
  return remote;
}

export function encodeShopifyHandle(handle) {
  const raw = String(handle || "").trim();
  if (!raw) return "";
  try {
    return encodeURIComponent(decodeURIComponent(raw));
  } catch {
    return encodeURIComponent(raw);
  }
}

export function imageUrl(remote) {
  const value = normalizeRemoteImageUrl(remote);
  if (!value) return "";
  return `/api/image?u=${encodeURIComponent(value)}`;
}

function makeImageUrlError(message, code = "INVALID_IMAGE_URL") {
  const err = new Error(message);
  err.code = code;
  return err;
}

function isIpLiteralHost(host) {
  if (!host) return true;
  if (host.startsWith("[") || host.includes(":")) return true;
  const labels = host.split(".");
  if (labels.every((part) => /^(?:0x[0-9a-f]+|\d+)$/i.test(part))) return true;
  if (/^\d+$/.test(labels[labels.length - 1])) return true;
  return false;
}

function isSafePublicHostname(host) {
  if (!host || host.length > 253) return false;
  if (isIpLiteralHost(host)) return false;
  if (!host.includes(".")) return false;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localdomain") ||
    host.endsWith(".arpa") ||
    host.endsWith(".home") ||
    host.endsWith(".lan") ||
    host.endsWith(".corp") ||
    host.endsWith(".intranet")
  ) {
    return false;
  }
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(host)) {
    return false;
  }
  const tld = host.slice(host.lastIndexOf(".") + 1);
  if (!/^(?:[a-z]{2,}|xn--[a-z0-9-]+)$/.test(tld)) return false;
  return true;
}

function matchesDomainSuffix(host, suffix) {
  return host === suffix || host.endsWith(`.${suffix}`);
}

export function isAllowedImageHost(host, extraDomains = []) {
  const clean = String(host || "").trim().toLowerCase().replace(/\.$/, "");
  if (!isSafePublicHostname(clean)) return false;
  if (VERIFIED_IMAGE_CDN_HOSTS.has(clean)) return true;
  for (const suffix of VERIFIED_IMAGE_CDN_SUFFIXES) {
    if (matchesDomainSuffix(clean, suffix)) return true;
  }
  for (const domain of BUILTIN_STORE_DOMAINS) {
    if (matchesDomainSuffix(clean, domain)) return true;
  }
  if (Array.isArray(extraDomains)) {
    for (const rawExtra of extraDomains) {
      const extra = normalizeAllowedDomain(rawExtra);
      if (!extra || DISALLOWED_CUSTOM_SUFFIXES.has(extra) || !isSafePublicHostname(extra)) {
        continue;
      }
      if (matchesDomainSuffix(clean, extra)) return true;
    }
  }
  return false;
}

export function assertPublicImageUrl(value, options = {}) {
  const raw = String(value || "").trim();
  if (!raw || raw.length > 4096 || /[\u0000-\u001f\u007f]/.test(raw)) {
    throw makeImageUrlError("Invalid image URL.");
  }
  if (/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*@/i.test(raw)) {
    throw makeImageUrlError("Credentials are not allowed in image URLs.");
  }
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw makeImageUrlError("Invalid image URL.");
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    throw makeImageUrlError("Only http(s) images can be fetched.");
  }
  if (url.username || url.password) {
    throw makeImageUrlError("Credentials are not allowed in image URLs.");
  }
  if (url.port && url.port !== "80" && url.port !== "443") {
    throw makeImageUrlError("Refusing to fetch images from a non-standard port.");
  }
  const rawHost = url.hostname.toLowerCase();
  if (rawHost.endsWith("..")) {
    throw makeImageUrlError("Invalid image host.");
  }
  const host = rawHost.endsWith(".") ? rawHost.slice(0, -1) : rawHost;
  if (!isSafePublicHostname(host)) {
    throw makeImageUrlError("Refusing to fetch images from a private or raw IP address.");
  }
  if (!isAllowedImageHost(host, options?.extraDomains)) {
    throw makeImageUrlError("Image host is not in the allowed store list.", "DISALLOWED_IMAGE_HOST");
  }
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

function isShopifyLikeItem(item) {
  const domain = String(item?.domain || "").toLowerCase();
  if (!domain) return false;
  if (isShein(domain) || isHm(domain) || isZara(domain) || isTerminalX(domain) || isAeUs(domain)) {
    return false;
  }
  return Boolean(String(item?.handle || "").trim());
}

function needsShopifyHydration(item) {
  if (!item?.catalog_only) return false;
  if (Array.isArray(item.sizes) && item.sizes.length > 0) return false;
  if (Number(item?.sizes_checked_at || 0) > 0) return false;
  return isShopifyLikeItem(item);
}

async function hydrateShopifyCatalogItem(item) {
  const domain = String(item.domain || "").toLowerCase();
  const handle = String(item.handle || "").trim();
  const next = { ...item, sizes_checked_at: Date.now() };
  if (!domain || !handle) return next;
  try {
    const { data } = await fetchShopifyJson(
      `https://${domain}/products/${encodeShopifyHandle(handle)}.json`,
    );
    const product = data?.product;
    if (!product || typeof product !== "object") return next;
    const sizes = extractShopifySizes(product);
    if (sizes.length) next.sizes = sizes;
    const variants = compactVariants(product);
    if (variants.length) next.variants = variants;
    if (sizes.length || variants.length) delete next.catalog_only;
    return next;
  } catch {
    return next;
  }
}

/**
 * Refresh live SHEIN prices and hydrate catalog-only Shopify item sizes
 * before a board or wardrobe render.
 */
export async function refreshItems(env, items, options = {}) {
  const list = (items || []).filter(Boolean);
  const ttl = Number.isFinite(Number(options.ttl)) ? Number(options.ttl) : SHEIN_PRICE_TTL_MS;
  const force = Boolean(options.force);
  const sheinTargets = list.filter((item) => (force && isShein(item?.domain)) || needsSheinRefresh(item, ttl));
  const shopifyTargets = list.filter((item) => needsShopifyHydration(item));
  if (!sheinTargets.length && !shopifyTargets.length) return list;

  const jobs = [
    ...sheinTargets.map((item) => refreshSheinItem(item)),
    ...shopifyTargets.map((item) => hydrateShopifyCatalogItem(item)),
  ];
  const results = await Promise.allSettled(jobs);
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

async function fetchShein(domain, goodsId, ref, entry) {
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
  if (!entry) entry = inferVendor(domain, ref);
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
  const direct = normalizeRemoteImageUrl(product.productImage || product.modelImage || "");
  if (direct) return direct;
  const images = Array.isArray(product.images) ? product.images : [];
  const first = images.find((image) => image && image.url);
  return first ? normalizeRemoteImageUrl(first.url) : "";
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

function hmUrl(product, domain, entry) {
  const path = String(product.url || "").trim();
  if (path.startsWith("http")) return path;
  if (path.startsWith("/")) return `https://${domain}${path}`;
  const segment = hmLocale(entry).toLowerCase().startsWith("en") ? "en_us" : "hw_il";
  return `https://${domain}/${segment}/productpage.${product.id}.html`;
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
    vendor: entry.name || "H&M",
    title,
    price: hmPrice(product),
    currency: String(entry.currency || "ILS").toUpperCase(),
    url: hmUrl(product, domain, entry),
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

async function hmApiSearch(entry, query, limit, page = 1) {
  const params = new URLSearchParams({
    query: String(query),
    page: String(page),
    "page-size": String(Math.max(1, Math.min(limit, 36))),
    touchPoint: "MOBILE",
    skipStockCheck: "false",
  });
  const locale = hmLocale(entry);
  if (locale) params.set("locale", locale);
  const url = `${HM_API}/${hmMarket(entry)}/search/resultpage?${params.toString()}`;
  const response = await fetchWithTimeout(url, { headers: hmHeaders(entry) }, 22000);
  if (!response.ok) throw new Error(`H&M search failed (${response.status}).`);
  const payload = await response.json();
  return payload?.searchHits?.productList || [];
}

async function hmSearch(entry, query, limit) {
  // Ask for extra rows so skipped children's items do not leave the result short.
  const fetchLimit = Math.max(limit, Math.min(Number(limit) + 12, 36));
  const products = await hmApiSearch(entry, query, fetchLimit);
  const results = [];
  const seen = new Set();
  for (const product of products) {
    if (isHmKids(product)) continue;
    const item = hmResult(product, entry, entry.domain);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    results.push(item);
    if (results.length >= limit) break;
  }
  return results;
}

async function fetchHm(domain, handle, ref, entry) {
  const matched = entry && isHm(entry.domain) ? entry : inferVendor(domain, ref);
  const products = await hmApiSearch(matched, handle, 5);
  const product =
    products.find((candidate) => String(candidate.id) === String(handle)) ||
    products[0] ||
    null;
  if (!product) {
    throw new Error("H&M did not return this product. Check the link or try again.");
  }
  const base = hmResult(product, matched, domain);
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

const ZARA_DOMAIN = "www.zara.com";
const ZARA_API = "https://www.zara.com/itxrest/1/search/store";

function zaraMarket(entry) {
  const market = String(entry?.market || "").trim().toLowerCase();
  if (market === "us" || market === "il") return market;
  if (Number(entry?.storeId) === 11719 || String(entry?.currency || "").toUpperCase() === "USD") {
    return "us";
  }
  return "il";
}

function zaraStoreId(entry) {
  const explicit = Number(entry?.storeId || 0);
  if (Number.isFinite(explicit) && explicit > 0) return explicit;
  return zaraMarket(entry) === "us" ? 11719 : 11747;
}

function zaraLocale(entry) {
  const explicit = String(entry?.locale || "").trim();
  if (explicit) return explicit;
  return zaraMarket(entry) === "us" ? "en_US" : "en_GB";
}

function zaraHeaders(entry) {
  const market = zaraMarket(entry);
  return {
    "User-Agent": UA,
    Accept: "application/json, text/plain, */*",
    "Accept-Language": market === "us" ? "en-US,en;q=0.9" : "en-GB,en;q=0.9,he-IL;q=0.8",
    Referer: `https://${ZARA_DOMAIN}/${market}/en/`,
    Origin: `https://${ZARA_DOMAIN}`,
  };
}

function zaraSectionParam(gender = "neutral") {
  const raw = String(gender || "neutral").trim().toLowerCase();
  if (raw === "female" || raw === "woman" || raw === "women") return "WOMAN";
  if (raw === "male" || raw === "man" || raw === "men") return "MAN";
  return "";
}

function zaraMediaUrl(media) {
  if (!media || typeof media !== "object") return "";
  const rawUrl = String(media.url || "").trim();
  if (rawUrl) {
    const resolved = rawUrl.replace(/\{width\}/gi, "850");
    if (resolved.startsWith("https://") || resolved.startsWith("http://")) return resolved;
    if (resolved.startsWith("//")) return `https:${resolved}`;
  }
  const path = String(media.path || "").trim();
  const name = String(media.name || "").trim();
  if (path && name) {
    const ts = media.timestamp ? `ts=${encodeURIComponent(String(media.timestamp))}&` : "";
    const cleanPath = path.startsWith("/") ? path : `/${path}`;
    return `https://static.zara.net${cleanPath}/${name}.jpg?${ts}w=850`;
  }
  return "";
}

function zaraImage(content) {
  const pools = [];
  for (const color of content?.detail?.colors || []) {
    if (Array.isArray(color?.xmedia)) pools.push(color.xmedia);
  }
  if (Array.isArray(content?.xmedia)) pools.push(content.xmedia);
  for (const pool of pools) {
    const imageEntry =
      pool.find((m) => m && String(m.type || "image").toLowerCase() === "image") || pool[0];
    const resolved = zaraMediaUrl(imageEntry);
    if (resolved) return resolved;
  }
  return "";
}

function zaraProductUrl(content, market) {
  const seo = content?.seo || {};
  const keyword = String(seo.keyword || "")
    .trim()
    .replace(/^\/+|\/+$/g, "");
  const seoId = String(seo.seoProductId || "").trim();
  const discernId = String(seo.discernProductId || content?.id || "").trim();
  const prefix = `https://${ZARA_DOMAIN}/${market}/en`;
  if (keyword && seoId) {
    const v1 = discernId ? `?v1=${encodeURIComponent(discernId)}` : "";
    return `${prefix}/${keyword}-p${seoId}.html${v1}`;
  }
  if (seoId) {
    const v1 = discernId ? `?v1=${encodeURIComponent(discernId)}` : "";
    return `${prefix}/p${seoId}.html${v1}`;
  }
  if (keyword && discernId) {
    return `${prefix}/${keyword}-p${discernId}.html`;
  }
  return "";
}

function zaraColours(content, title = "") {
  const names = [];
  for (const color of content?.detail?.colors || []) {
    const name = cleanText(color?.name || "");
    if (name && !names.includes(name)) names.push(name);
  }
  const swatches = [];
  for (const name of names) {
    const fromText = colourFromText(name);
    if (fromText.length) swatches.push(...fromText);
    else {
      const hex = NAMED_MAP.get(name.toLowerCase());
      if (hex) swatches.push({ hex, name });
    }
  }
  return {
    colour_names: names.slice(0, 3),
    colors: dedupeColours(swatches, colourFromText(title, names.join(" "))).slice(0, 3),
  };
}

export function parseZaraResult(row, entry = {}) {
  const content = row?.content && typeof row.content === "object" ? row.content : row;
  if (!content || typeof content !== "object") return null;
  if (content.type && String(content.type).toLowerCase() !== "product") return null;
  const section = String(content.sectionName || "").trim().toUpperCase();
  if (section === "KID" || section === "KIDS") return null;
  if (String(content.availability || "").toLowerCase() === "out_of_stock") return null;

  const market = zaraMarket(entry);
  const currency = market === "us" ? "USD" : "ILS";
  const rawPrice = Number(content.price ?? content.detail?.colors?.[0]?.price ?? 0);
  const price = Number.isFinite(rawPrice) && rawPrice > 0 ? Math.round(rawPrice) / 100 : 0;
  if (!(price > 0)) return null;

  const url = zaraProductUrl(content, market);
  if (!url) return null;
  const remote = zaraImage(content);
  if (!remote) return null;

  const seo = content.seo || {};
  const handle = String(seo.discernProductId || content.id || seo.seoProductId || "").trim();
  if (!handle) return null;
  const title = cleanText(content.name) || `Zara item ${handle}`;
  const family = cleanText(content.familyName || "");
  const subfamily = cleanText(content.subfamilyName || "");
  const { colour_names, colors } = zaraColours(content, title);
  const materials = inferMaterials(title, family, subfamily);
  const tags = [section, family, subfamily, seo.seoProductId, ...colour_names]
    .map((tag) => cleanText(tag))
    .filter(Boolean);

  return {
    id: `${ZARA_DOMAIN}:${handle}`,
    handle,
    domain: ZARA_DOMAIN,
    vendor: entry?.name || (market === "us" ? "Zara US" : "Zara Israel"),
    title,
    price,
    currency,
    url,
    image: imageUrl(remote),
    remote_image: remote,
    category: inferCategory(title, family, subfamily),
    product_type: family || subfamily,
    material: materials,
    sizes: [],
    colour_names,
    colors,
    tags: tags.slice(0, 16),
    description: title.slice(0, 700),
    ...materialFlags(materials),
  };
}

async function zaraApiSearch(entry, query, options = {}) {
  const storeId = zaraStoreId(entry);
  const locale = zaraLocale(entry);
  const params = new URLSearchParams({
    query: String(query || "").trim(),
    locale,
  });
  const section = zaraSectionParam(options.gender);
  if (section) params.set("section", section);
  const url = `${ZARA_API}/${storeId}/query?${params.toString()}`;
  try {
    const response = await fetchWithTimeout(url, { headers: zaraHeaders(entry) }, 18000);
    if (response.ok) {
      const payload = await response.json();
      if (Array.isArray(payload?.results)) return payload.results;
    }
  } catch {
    // fall through to Jina fallback
  }
  const fallback = await jinaJson(url, 20000);
  return Array.isArray(fallback?.results) ? fallback.results : [];
}

async function zaraSearch(entry, query, limit = 10, options = {}) {
  const max = Math.max(1, Math.min(Number(limit) || 10, 20));
  const cleanQuery = String(query || "").trim();
  if (!cleanQuery) return [];
  const rows = await zaraApiSearch(entry, cleanQuery, options);
  const results = [];
  const seen = new Set();
  for (const row of rows) {
    const item = parseZaraResult(row, entry);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    results.push(item);
    if (results.length >= max) break;
  }
  return results;
}

function zaraProductRef(ref) {
  const text = String(ref || "").trim();
  if (!text) return null;
  let pathname = text;
  let v1 = "";
  if (/^https?:\/\//i.test(text)) {
    try {
      const parsed = new URL(text);
      pathname = parsed.pathname;
      v1 = String(parsed.searchParams.get("v1") || "").trim();
    } catch {
      return null;
    }
  }
  const match = pathname.match(/\/([^/]+?)-p(\d+)\.html/i) || pathname.match(/\/p(\d+)\.html/i);
  if (match) {
    const keyword = match.length === 3 ? match[1] : "";
    const seoProductId = match.length === 3 ? match[2] : match[1];
    return {
      keyword,
      seoProductId,
      discernProductId: v1,
      handle: v1 || seoProductId,
    };
  }
  if (/^\d{6,}$/.test(text)) {
    return { keyword: "", seoProductId: text, discernProductId: text, handle: text };
  }
  return null;
}

async function fetchZara(domain, handle, ref, entry) {
  const matched = entry && isZara(entry.domain) ? entry : inferVendor(domain, ref);
  const parsed = zaraProductRef(ref) || zaraProductRef(handle);
  if (!parsed) throw new Error("That link is not a Zara product page.");
  const searchTerms = [
    parsed.keyword ? parsed.keyword.replace(/-/g, " ") : "",
    parsed.seoProductId,
  ].filter(Boolean);

  let found = null;
  for (const term of searchTerms) {
    const rows = await zaraApiSearch(matched, term, { gender: "neutral" });
    found =
      rows.find((row) => {
        const c = row?.content || row;
        return (
          (parsed.discernProductId &&
            (String(c?.seo?.discernProductId || "") === parsed.discernProductId ||
              String(c?.id || "") === parsed.discernProductId)) ||
          (parsed.seoProductId && String(c?.seo?.seoProductId || "") === parsed.seoProductId)
        );
      }) || rows[0];
    if (found) break;
  }

  const item = found ? parseZaraResult(found, matched) : null;
  if (!item) {
    throw new Error("Zara did not return this product. Check the link or try again.");
  }
  return {
    ...item,
    added_at: Math.floor(Date.now() / 1000),
  };
}

const AE_US_DOMAIN = "www.ae.com";
const AE_CNSTRC_URL = "https://pwcdauseo-zone.cnstrc.com/search";
const AE_CNSTRC_KEY = "key_1O1krNmVZLba2F7Z";
const AE_US_HEADERS = {
  "User-Agent": UA,
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
  Referer: "https://www.ae.com/",
};

function aeFacetValues(hit, name) {
  const facets = Array.isArray(hit?.data?.facets) ? hit.data.facets : [];
  const found = facets.find((f) => String(f?.name || "").toLowerCase() === name.toLowerCase());
  return Array.isArray(found?.values) ? found.values.map((v) => String(v)) : [];
}

function aeUsAvailable(hit) {
  const enabled = aeFacetValues(hit, "enabled_sites");
  if (enabled.length && !enabled.includes("AEO_US")) return false;
  const avail = aeFacetValues(hit, "avail_aeo_us");
  if (avail.length && !avail.includes("IN_STOCK")) return false;
  return true;
}

function aeUsMatchesGender(hit, gender = "neutral") {
  const raw = String(gender || "neutral").trim().toLowerCase();
  const path = String(hit?.data?.url || "").toLowerCase();
  if (raw === "female" || raw === "woman" || raw === "women") {
    return !path.includes("/p/men/");
  }
  if (raw === "male" || raw === "man" || raw === "men") {
    return !path.includes("/p/women/") && !path.includes("/p/aerie/");
  }
  return true;
}

function aeNormalizeImage(raw) {
  const value = String(raw || "").trim();
  if (!value) return "";
  if (value.startsWith("https://") || value.startsWith("http://")) return value;
  if (value.startsWith("//")) return `https:${value}`;
  return "";
}

function aeNormalizeUrl(raw) {
  const value = String(raw || "").trim();
  if (!value) return "";
  if (/^https?:\/\/(?:www\.)?ae\.com\//i.test(value)) return value;
  if (value.startsWith("/")) return `https://${AE_US_DOMAIN}${value}`;
  return "";
}

function aePositivePrice(...values) {
  for (const raw of values) {
    const num = Number(raw);
    if (Number.isFinite(num) && num > 0) return Math.round(num * 100) / 100;
  }
  return 0;
}

export function parseAeShoebox(html, productId = "") {
  const body = String(html || "");
  if (!body) return null;
  const pattern = /<script[^>]*id="shoebox-[^"]+"[^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = pattern.exec(body))) {
    const rawJson = String(match[1] || "").trim();
    if (!rawJson || (!rawJson.includes("salePrice") && !rawJson.includes("listPrice"))) {
      continue;
    }
    let parsed;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      continue;
    }
    const included = Array.isArray(parsed?.included) ? parsed.included : [];
    const dataNode = parsed?.data && typeof parsed.data === "object" ? parsed.data : null;
    const products = included.filter((item) => item && item.type === "product" && item.attributes);
    const skus = included.filter((item) => item && item.type === "sku" && item.attributes);
    if (!products.length && !skus.length) continue;

    const product =
      (productId && products.find((p) => String(p.id || "") === String(productId))) ||
      products[0] ||
      null;
    const attrs = product?.attributes || {};

    let price = aePositivePrice(attrs.salePrice, attrs.listPrice);
    if (!(price > 0)) {
      const skuPrices = skus
        .map((sku) => aePositivePrice(sku.attributes?.salePrice, sku.attributes?.listPrice))
        .filter((v) => v > 0);
      if (skuPrices.length) price = Math.min(...skuPrices);
    }
    if (!(price > 0)) continue;

    const sizes = [];
    for (const sku of skus) {
      const label = cleanText(sku.attributes?.sizeName || sku.attributes?.size || "");
      if (label && !sizes.includes(label)) sizes.push(label);
    }

    const copySections = dataNode?.attributes?.copySections || {};
    const detailsDesc = cleanText(copySections?.details?.longDesc || "");
    const materialBullets = Array.isArray(copySections?.material?.bullets)
      ? copySections.material.bullets.map(cleanText).filter(Boolean)
      : [];
    const pdpImages = Array.isArray(attrs.pdpImages)
      ? attrs.pdpImages.map(aeNormalizeImage).filter(Boolean)
      : [];

    return {
      id: String(product?.id || dataNode?.id || productId || "").trim(),
      title: cleanText(attrs.displayName || ""),
      price,
      listPrice: aePositivePrice(attrs.listPrice),
      colorName: cleanText(attrs.colorName || ""),
      gender: cleanText(attrs.gender || ""),
      categoryL4: cleanText(attrs.categoryL4 || ""),
      sizes,
      images: pdpImages,
      description: detailsDesc,
      materialText: materialBullets.join(" "),
      isSoldOut: Boolean(attrs.isSoldOut),
      url: aeNormalizeUrl(attrs.url || ""),
    };
  }
  return null;
}

export function parseAeUsResult(hit, pdpData, entry = {}) {
  if (!pdpData || !(Number(pdpData.price) > 0) || pdpData.isSoldOut) return null;
  const id = String(hit?.data?.id || pdpData.id || "").trim();
  if (!id) return null;
  const url = aeNormalizeUrl(hit?.data?.url || pdpData.url || "");
  if (!url) return null;
  const remote =
    aeNormalizeImage(hit?.data?.image_url) ||
    aeNormalizeImage(hit?.data?.plpSortMediaArray?.[0]) ||
    aeNormalizeImage(pdpData.images?.[0]) ||
    "";
  if (!remote) return null;

  const title = cleanText(pdpData.title || hit?.value || "") || `American Eagle ${id}`;
  const colorName = cleanText(pdpData.colorName || aeFacetValues(hit, "color_name")[0] || "");
  const colours = dedupeColours(colourFromText(colorName, title));
  const materials = inferMaterials(title, pdpData.materialText, pdpData.description);
  const category = inferCategory(title, pdpData.categoryL4, url.replace(/[-_/]/g, " "));
  const tags = [pdpData.gender, pdpData.categoryL4, colorName, hit?.data?.brandName]
    .map((tag) => cleanText(tag))
    .filter(Boolean);

  return {
    id: `${AE_US_DOMAIN}:${id}`,
    handle: id,
    domain: AE_US_DOMAIN,
    vendor: entry?.name || "American Eagle US",
    title,
    price: Math.round(Number(pdpData.price) * 100) / 100,
    currency: "USD",
    url,
    image: imageUrl(remote),
    remote_image: remote,
    category,
    product_type: pdpData.categoryL4 || "",
    material: materials,
    sizes: Array.isArray(pdpData.sizes) ? pdpData.sizes : [],
    colour_names: colorName ? [colorName] : colours.map((c) => c.name).slice(0, 3),
    colors: colours.slice(0, 3),
    tags: tags.slice(0, 16),
    description: (pdpData.description || title).slice(0, 700),
    ...materialFlags(materials),
  };
}

async function aeUsCnstrcSearch(query, perPage = 12) {
  const url =
    `${AE_CNSTRC_URL}/${encodeURIComponent(String(query || "").trim())}` +
    `?key=${AE_CNSTRC_KEY}&num_results_per_page=${Math.max(1, Math.min(Number(perPage) || 12, 20))}`;
  const response = await fetchWithTimeout(
    url,
    {
      headers: {
        "User-Agent": UA,
        Accept: "application/json",
        "Accept-Language": "en-US,en;q=0.9",
        Referer: "https://www.ae.com/",
      },
    },
    12000,
  );
  if (!response.ok) return [];
  const payload = await response.json();
  return Array.isArray(payload?.response?.results) ? payload.response.results : [];
}

async function aeUsFetchPdp(pdpUrl, productId = "") {
  try {
    const response = await fetchWithTimeout(pdpUrl, { headers: AE_US_HEADERS }, 9000);
    if (!response.ok) return null;
    return parseAeShoebox(await response.text(), productId);
  } catch {
    return null;
  }
}

async function mapBounded(items, concurrency, fn) {
  const out = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      out[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return out;
}

async function aeUsSearch(entry, query, limit = 8, options = {}) {
  const max = Math.max(1, Math.min(Number(limit) || 8, 12));
  const cleanQuery = String(query || "").trim();
  if (!cleanQuery) return [];
  let hits = [];
  try {
    hits = await aeUsCnstrcSearch(cleanQuery, 12);
  } catch {
    hits = [];
  }
  const available = hits.filter((hit) => hit?.data?.id && hit?.data?.url && aeUsAvailable(hit));
  const gendered = available.filter((hit) => aeUsMatchesGender(hit, options.gender));
  const pool = gendered.length ? gendered : available;
  const candidates = pool.slice(0, Math.min(Math.max(max + 2, 6), 8));
  if (!candidates.length) return [];

  const hydrated = await mapBounded(candidates, 4, async (hit) => {
    const pdpUrl = aeNormalizeUrl(hit.data.url);
    if (!pdpUrl) return null;
    const pdpData = await aeUsFetchPdp(pdpUrl, hit.data.id);
    return parseAeUsResult(hit, pdpData, entry);
  });

  const results = [];
  const seen = new Set();
  for (const item of hydrated) {
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    results.push(item);
    if (results.length >= max) break;
  }
  return results;
}

function aeUsProductId(ref) {
  const text = String(ref || "").trim();
  if (!text) return "";
  const match = text.match(/\/(\d{4}_\d{4}_\d{3})(?:[/?#]|$)/);
  if (match) return match[1];
  return /^\d{4}_\d{4}_\d{3}$/.test(text) ? text : "";
}

async function fetchAeUs(domain, handle, ref, entry) {
  const matched = entry && isAeUs(entry.domain) ? entry : inferVendor(AE_US_DOMAIN, ref);
  const productId = aeUsProductId(handle) || aeUsProductId(ref) || String(handle || "").trim();
  if (!productId) throw new Error("That link is not an American Eagle product page.");
  let pdpUrl = /^https?:\/\/(?:www\.)?ae\.com\//i.test(String(ref || "")) ? String(ref) : "";
  let hit = null;
  if (!pdpUrl) {
    const hits = await aeUsCnstrcSearch(productId, 5);
    hit = hits.find((h) => String(h?.data?.id || "") === productId) || hits[0] || null;
    pdpUrl = aeNormalizeUrl(hit?.data?.url || "");
  }
  if (!pdpUrl) {
    throw new Error("American Eagle did not return this product. Check the link or try again.");
  }
  const pdpData = await aeUsFetchPdp(pdpUrl, productId);
  const item = parseAeUsResult(
    hit || { data: { id: productId, url: pdpUrl } },
    pdpData,
    matched,
  );
  if (!item) {
    throw new Error("American Eagle did not return this product. Check the link or try again.");
  }
  return {
    ...item,
    added_at: Math.floor(Date.now() / 1000),
  };
}

const TERMINALX_DOMAIN = "www.terminalx.com";
const TERMINALX_MEDIA = "https://media.terminalx.com";
const TERMINALX_HEADERS = {
  "User-Agent": UA,
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "he-IL,he;q=0.9,en;q=0.8",
  Referer: "https://www.terminalx.com/",
};

const HEBREW_COLOURS = {
  שחור: "Black",
  לבן: "White",
  שמנת: "Cream",
  קרם: "Cream",
  "בז'": "Sand",
  חום: "Brown",
  אדום: "Red",
  בורדו: "Burgundy",
  ורוד: "Pink",
  כחול: "Blue",
  נייבי: "Navy",
  תכלת: "Blue",
  ירוק: "Green",
  זית: "Olive",
  חאקי: "Khaki",
  צהוב: "Yellow",
  כתום: "Orange",
  סגול: "Purple",
  לילך: "Purple",
  אפור: "Grey",
  זהב: "Gold",
  כסף: "Silver",
};

function extractBalancedJson(text, startIdx, openCh, closeCh) {
  if (startIdx < 0 || startIdx >= text.length || text[startIdx] !== openCh) return "";
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = startIdx; i < text.length; i += 1) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === "\"") inStr = false;
    } else if (ch === "\"") {
      inStr = true;
    } else if (ch === openCh) {
      depth += 1;
    } else if (ch === closeCh) {
      depth -= 1;
      if (depth === 0) return text.slice(startIdx, i + 1);
    }
  }
  return "";
}

function extractTerminalXItems(html) {
  const body = String(html || "");
  const stateIdx = body.indexOf("window.__INITIAL_STATE__");
  if (stateIdx < 0) return [];
  const needle = "\"items\":[";
  let pos = stateIdx;
  while ((pos = body.indexOf(needle, pos)) !== -1) {
    const arrStart = pos + needle.length - 1;
    const preview = body.slice(arrStart, arrStart + 400);
    if (
      preview.includes("\"sku\"") ||
      preview.includes("ConfigurableProduct") ||
      preview.includes("SimpleProduct")
    ) {
      const raw = extractBalancedJson(body, arrStart, "[", "]");
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (
            Array.isArray(parsed) &&
            parsed.length &&
            parsed[0] &&
            typeof parsed[0] === "object" &&
            parsed[0].sku
          ) {
            return parsed;
          }
        } catch {
          // keep scanning other items arrays
        }
      }
    }
    pos += needle.length;
  }
  return [];
}

function extractTerminalXProduct(html) {
  const body = String(html || "");
  const stateIdx = body.indexOf("window.__INITIAL_STATE__");
  if (stateIdx < 0) return null;
  const marker = "\"mainProduct\":{";
  const idx = body.indexOf(marker, stateIdx);
  if (idx >= 0) {
    const objStart = idx + marker.length - 1;
    const raw = extractBalancedJson(body, objStart, "{", "}");
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && parsed.sku) return parsed;
      } catch {
        // fall through to items lookup
      }
    }
  }
  const items = extractTerminalXItems(body);
  return items[0] || null;
}

function terminalXMatchesGender(product, gender = "neutral") {
  const divTop = String(product?.div_top_code || "").trim();
  const brand = String(product?.tx_labels?.brand || product?.brand_url?.name || "");
  const divLabel = String(product?.tx_labels?.div_top || "");
  const raw = String(gender || "neutral").trim().toLowerCase();
  const key =
    raw === "women" || raw === "woman"
      ? "female"
      : raw === "men" || raw === "man"
        ? "male"
        : raw;

  if (key === "female") {
    if (divTop) return divTop === "1";
    return !isKidsVendor(brand) && !isKidsVendor(divLabel);
  }
  if (key === "male") {
    if (divTop) return divTop === "2";
    return !isKidsVendor(brand) && !isKidsVendor(divLabel);
  }
  // Neutral/unspecified: keep adult women & men divisions, exclude kids/baby.
  if (divTop) return divTop === "1" || divTop === "2";
  return !isKidsVendor(brand) && !isKidsVendor(divLabel);
}

function terminalXImage(product) {
  const candidates = [
    product?.image?.url,
    product?.media_gallery?.[0]?.url,
    product?.small_image?.url,
    product?.thumbnail?.url,
    product?.variants?.[0]?.product?.image?.url,
    product?.variants?.[0]?.product?.small_image?.url,
  ];
  for (const candidate of candidates) {
    const raw = String(candidate || "").trim();
    if (!raw) continue;
    if (raw.startsWith("https://") || raw.startsWith("http://")) return raw;
    if (raw.startsWith("//")) return `https:${raw}`;
    if (raw.startsWith("/")) return `${TERMINALX_MEDIA}${raw}`;
    return `${TERMINALX_MEDIA}/pub/media/catalog/product/${raw.replace(/^\/+/, "")}`;
  }
  return "";
}

function terminalXPrice(product) {
  const minPrice = product?.price_range?.minimum_price || {};
  const maxPrice = product?.price_range?.maximum_price || {};
  const raw = Number(
    minPrice?.final_price?.value ??
      minPrice?.regular_price?.value ??
      maxPrice?.final_price?.value ??
      maxPrice?.regular_price?.value ??
      0,
  );
  return Number.isFinite(raw) ? Math.round(raw * 100) / 100 : 0;
}

function terminalXProductUrl(product, sku, domain = TERMINALX_DOMAIN) {
  const host = String(domain || TERMINALX_DOMAIN).trim().toLowerCase();
  const baseHost = host === "terminalx.com" ? TERMINALX_DOMAIN : host;
  const rawUrl = String(product?.url_key || product?.url || "").trim();
  if (rawUrl.startsWith("http://") || rawUrl.startsWith("https://")) return rawUrl;
  const path = rawUrl
    ? rawUrl.replace(/^\/+/, "")
    : encodeURIComponent(String(sku || "").trim().toLowerCase());
  const colorIdx = product?.defaultColorValueIndex;
  const suffix =
    colorIdx !== undefined && colorIdx !== null && String(colorIdx).trim() && !path.includes("?")
      ? `?color=${encodeURIComponent(String(colorIdx).trim())}`
      : "";
  return `https://${baseHost}/${path}${suffix}`;
}

function terminalXSizes(product) {
  const options = Array.isArray(product?.configurable_options)
    ? product.configurable_options
    : [];
  const sizeOpt = options.find(
    (opt) => String(opt?.attribute_code || "").toLowerCase() === "size",
  );
  if (!sizeOpt || !Array.isArray(sizeOpt.values)) return [];
  const sizes = [];
  for (const val of sizeOpt.values) {
    const label = cleanText(val?.label || val?.store_label || val?.default_label || "");
    if (label && !sizes.includes(label)) sizes.push(label);
  }
  return sizes;
}

function terminalXColours(product, title = "") {
  const rawNames = [];
  const addName = (value) => {
    const text = cleanText(value);
    if (text && !rawNames.includes(text)) rawNames.push(text);
  };
  if (product?.tx_labels?.color_group) addName(product.tx_labels.color_group);
  const options = Array.isArray(product?.configurable_options)
    ? product.configurable_options
    : [];
  const colorOpt = options.find(
    (opt) => String(opt?.attribute_code || "").toLowerCase() === "color",
  );
  for (const val of colorOpt?.values || []) {
    addName(val?.store_label || val?.label || val?.default_label || "");
  }

  const swatches = [];
  for (const name of rawNames) {
    const mapped = HEBREW_COLOURS[name] || name;
    const hex = NAMED_MAP.get(mapped.toLowerCase());
    if (hex) swatches.push({ hex, name: mapped });
  }
  return {
    colour_names: rawNames.slice(0, 3),
    colors: dedupeColours(swatches, colourFromText(title, rawNames.join(" "))).slice(0, 3),
  };
}

export function terminalXMatchesBrand(product, brandQuery = "") {
  const needle = cleanText(brandQuery).toLowerCase();
  if (!needle) return true;
  const brand = cleanText(
    product?.tx_labels?.brand || product?.brand_url?.name || "",
  ).toLowerCase();
  const name = cleanText(
    product?.name ||
      product?.variants?.[0]?.product?.parent_product?.product?.name ||
      product?.variants?.[0]?.product?.name ||
      "",
  ).toLowerCase();
  return brand.includes(needle) || name.includes(needle);
}

export function terminalXResult(product, entry, domain = TERMINALX_DOMAIN) {
  const sku = String(product?.sku || "").trim();
  if (!sku) return null;
  const host = String(domain || entry?.domain || TERMINALX_DOMAIN).trim().toLowerCase();
  const normalizedDomain = host === "terminalx.com" ? TERMINALX_DOMAIN : host;
  const brand = cleanText(product?.tx_labels?.brand || product?.brand_url?.name || "");
  const rawTitle =
    cleanText(
      product?.name ||
        product?.variants?.[0]?.product?.parent_product?.product?.name ||
        product?.variants?.[0]?.product?.name ||
        product?.image?.label ||
        product?.small_image?.label ||
        "",
    ) || sku;
  const title =
    brand && !rawTitle.toLowerCase().includes(brand.toLowerCase())
      ? `${rawTitle} - ${brand}`
      : rawTitle;
  const price = terminalXPrice(product);
  const currency = String(
    product?.price_range?.minimum_price?.final_price?.currency || entry?.currency || "ILS",
  ).toUpperCase();
  const remote = terminalXImage(product);
  const divLabel = cleanText(product?.tx_labels?.div || "");
  const divTopLabel = cleanText(product?.tx_labels?.div_top || "");
  const categoryNames = (product?.categories || []).map((c) => cleanText(c?.name)).filter(Boolean);
  const description = cleanText(
    product?.description?.html ||
      product?.blocks?.description?.content ||
      product?.variants?.[0]?.product?.description?.html ||
      title,
  );
  const { colour_names, colors } = terminalXColours(product, title);
  const tags = [brand, divTopLabel, divLabel, product?.tx_labels?.color_group]
    .map((tag) => cleanText(tag))
    .filter(Boolean);

  return {
    id: `${normalizedDomain}:${sku}`,
    handle: sku,
    domain: normalizedDomain,
    vendor: entry?.name || "Terminal X",
    title,
    price,
    currency,
    // Always point to the real Terminal X storefront (e.g. americaneagle.terminalx.com
    // is a logical brand storefront whose live PDPs live on www.terminalx.com).
    url: terminalXProductUrl(product, sku, TERMINALX_DOMAIN),
    image: imageUrl(remote),
    remote_image: remote,
    category: inferCategory(title, divLabel, categoryNames.join(" ")),
    product_type: divLabel,
    sizes: terminalXSizes(product),
    colour_names,
    colors,
    tags: tags.slice(0, 16),
    description: description.slice(0, 700),
  };
}

async function terminalXCatalogFetch(query) {
  const url = `https://${TERMINALX_DOMAIN}/catalogsearch/result/?q=${encodeURIComponent(String(query || "").trim())}`;
  const response = await fetchWithTimeout(url, { headers: TERMINALX_HEADERS }, 22000);
  if (!response.ok) return [];
  const html = await response.text();
  return extractTerminalXItems(html);
}

async function terminalXSearch(entry, query, limit = 10, options = {}) {
  const max = Math.max(1, Math.min(Number(limit) || 10, 24));
  const brandQuery = cleanText(entry?.brandQuery || "");
  const rawQuery = cleanText(query || "");
  const strippedQuery = brandQuery
    ? cleanText(rawQuery.replace(new RegExp(escapeRegExp(brandQuery), "ig"), ""))
    : rawQuery;

  const rawQueries = [];
  const pushQuery = (q) => {
    const clean = cleanText(q);
    if (clean && !rawQueries.includes(clean)) rawQueries.push(clean);
  };

  if (brandQuery) {
    if (strippedQuery) {
      if (entry?.lang === "he" || !/[א-ת]/.test(strippedQuery)) {
        const translated = hebrewQuery(strippedQuery);
        if (translated.full) pushQuery(`${brandQuery} ${translated.full}`);
        if (translated.primary && translated.primary !== translated.full) {
          pushQuery(`${brandQuery} ${translated.primary}`);
        }
      }
      pushQuery(`${brandQuery} ${strippedQuery}`);
    } else {
      pushQuery(brandQuery);
    }
  } else {
    if (entry?.lang === "he" || !/[א-ת]/.test(rawQuery)) {
      const translated = hebrewQuery(rawQuery);
      if (translated.full) pushQuery(translated.full);
      if (translated.primary && translated.primary !== translated.full) {
        pushQuery(translated.primary);
      }
    }
    pushQuery(rawQuery);
  }
  if (!rawQueries.length) return [];

  const results = [];
  const seen = new Set();
  for (const candidate of rawQueries) {
    if (results.length >= max) break;
    let products = [];
    try {
      products = await terminalXCatalogFetch(candidate);
    } catch {
      products = [];
    }
    for (const product of products) {
      if (brandQuery && !terminalXMatchesBrand(product, brandQuery)) continue;
      if (!terminalXMatchesGender(product, options.gender)) continue;
      if (String(product?.stock_status2 || "").toUpperCase() === "OUT_OF_STOCK") continue;
      const item = terminalXResult(product, entry, entry?.domain || TERMINALX_DOMAIN);
      if (!item || !item.price || !item.remote_image || seen.has(item.id)) continue;
      seen.add(item.id);
      results.push(item);
      if (results.length >= max) break;
    }
  }
  return results;
}

function terminalXSku(ref) {
  const text = String(ref || "").trim();
  if (!text) return "";
  if (/^https?:\/\//i.test(text)) {
    try {
      const parsed = new URL(text);
      const segments = parsed.pathname.split("/").filter(Boolean);
      const last = String(segments[segments.length - 1] || "").replace(/\.html$/i, "");
      if (last && /^[a-z0-9_-]*\d[a-z0-9_-]*$/i.test(last) && last.length >= 4) {
        return last.toUpperCase();
      }
      return "";
    } catch {
      return "";
    }
  }
  const clean = text.split("?")[0].replace(/^\/+|\/+$/g, "").replace(/\.html$/i, "");
  if (clean && /^[a-z0-9_-]*\d[a-z0-9_-]*$/i.test(clean) && clean.length >= 4) {
    return clean.toUpperCase();
  }
  return "";
}

async function fetchTerminalX(domain, handle, ref, entry) {
  const sku = terminalXSku(handle) || terminalXSku(ref) || String(handle || "").trim().toUpperCase();
  if (!sku) throw new Error("That link is not a Terminal X product page.");
  const targetUrl =
    /^https?:\/\//i.test(String(ref || "")) && isTerminalX(ref)
      ? ref
      : `https://${TERMINALX_DOMAIN}/${encodeURIComponent(sku.toLowerCase())}`;

  let product = null;
  try {
    const response = await fetchWithTimeout(targetUrl, { headers: TERMINALX_HEADERS }, 22000);
    if (response.ok) {
      product = extractTerminalXProduct(await response.text());
    }
  } catch {
    product = null;
  }

  if (!product) {
    try {
      const items = await terminalXCatalogFetch(sku);
      product =
        items.find((item) => String(item?.sku || "").toUpperCase() === sku) || items[0] || null;
    } catch {
      product = null;
    }
  }

  if (!product) {
    throw new Error("Terminal X did not return this product. Check the link or try again.");
  }

  const matched = entry || inferVendor(TERMINALX_DOMAIN, ref);
  const base = terminalXResult(product, matched, TERMINALX_DOMAIN);
  if (!base) {
    throw new Error("Terminal X did not return this product. Check the link or try again.");
  }
  const materials = inferMaterials(
    base.title,
    String(product?.fabric || ""),
    base.description,
    base.tags.join(" "),
  );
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

// English → Hebrew fashion terms. The stylist searches in English, while
// Israeli shops (Terminal X, Fox, Renuar, Adika, …) title their products in
// Hebrew, so search terms are mapped before hitting the storefront search page.
const HEBREW_PHRASES = {
  "mini dress": "שמלת מיני",
  "midi dress": "שמלת מידי",
  "maxi dress": "שמלת מקסי",
  "slip dress": "שמלת סליפ",
  "wrap dress": "שמלת מעטפת",
  "cocktail dress": "שמלת ערב",
  "evening dress": "שמלת ערב",
  "summer dress": "שמלת קיץ",
  "crop top": "טופ קרופ",
  "tank top": "גופייה",
  "tube top": "סטרפלס",
  "halter top": "טופ האלטר",
  "leather jacket": "ג'קט עור",
  "denim jacket": "ג'קט ג'ינס",
  "trench coat": "מעיל טרנץ'",
  "wide leg": "רחב",
  "high waist": "גזרה גבוהה",
  "high waisted": "גזרה גבוהה",
  "straight leg": "ישר",
  "cargo pants": "מכנסי קרגו",
  "linen pants": "מכנסי פשתן",
  "tailored pants": "מכנסיים מחויטים",
  "shoulder bag": "תיק כתף",
  "crossbody bag": "תיק צד",
  "tote bag": "תיק טוט",
  "mini bag": "תיק מיני",
  "ankle boots": "מגפונים",
  "chelsea boots": "מגפוני צ'לסי",
  "combat boots": "מגפי שרוכים",
  "knee boots": "מגפיים גבוהים",
  "platform sandals": "סנדלי פלטפורמה",
  "heeled sandals": "סנדלי עקב",
  "flat sandals": "סנדלים שטוחים",
  "flip flops": "כפכפים",
  "button down": "מכופתרת",
  "button up": "מכופתרת",
  "off shoulder": "כתפיים חשופות",
};

const HEBREW_GLOSSARY = {
  dress: "שמלה", dresses: "שמלה", gown: "שמלה", skirt: "חצאית", skirts: "חצאית",
  pants: "מכנסיים", trousers: "מכנסיים", jeans: "ג'ינס", denim: "ג'ינס",
  shorts: "שורטים", leggings: "טייץ", cargo: "קרגו", chinos: "צ'ינו",
  joggers: "ג'וגר", sweatpants: "טרנינג", culottes: "קולוט", palazzo: "פלאצו",
  top: "חולצה", tops: "חולצה", shirt: "חולצה", shirts: "חולצה", blouse: "חולצה",
  tee: "טישרט", tshirt: "טישרט", tank: "גופייה", cami: "גופייה", camisole: "גופייה",
  bralette: "ברלט", polo: "פולו", crop: "קרופ", tunic: "טוניקה",
  sweatshirt: "סווטשירט", hoodie: "קפוצ'ון", sweater: "סריג", sweaters: "סריג",
  jumper: "סריג", pullover: "סוודר", knit: "סריג", knitwear: "סריג",
  cardigan: "קרדיגן", cardigans: "קרדיגן", jacket: "ג'קט", jackets: "ג'קט",
  coat: "מעיל", coats: "מעיל", overcoat: "מעיל", blazer: "בלייזר", blazers: "בלייזר",
  trench: "טרנץ'", puffer: "פוך", vest: "אפודה", gilet: "אפודה", kimono: "קימונו",
  shacket: "שקט", bomber: "בומבר", parka: "פרקה", windbreaker: "מעיל רוח",
  bodysuit: "בודי", bodysuits: "בודי", corset: "קורסט", jumpsuit: "אוברול",
  romper: "אוברול", playsuit: "אוברול", pajamas: "פיג'מה", pyjamas: "פיג'מה",
  swimsuit: "בגד ים", bikini: "ביקיני",
  boots: "מגפיים", boot: "מגפיים", shoes: "נעליים", shoe: "נעליים",
  sneakers: "סניקרס", sneaker: "סניקרס", trainers: "סניקרס",
  sandals: "סנדלים", sandal: "סנדלים", heels: "עקבים", heel: "עקבים",
  pumps: "עקבים", stiletto: "עקבים", stilettos: "עקבים", wedge: "פלטפורמה",
  wedges: "פלטפורמה", platform: "פלטפורמה", loafers: "מוקסינים", loafer: "מוקסינים",
  flats: "בלרינות", flat: "בלרינות", ballerinas: "בלרינות",
  mules: "כפכפים", mule: "כפכפים", slides: "כפכפים", slippers: "כפכפים",
  espadrilles: "אספדריל",
  bag: "תיק", bags: "תיק", handbag: "תיק", handbags: "תיק", purse: "תיק",
  tote: "תיק טוט", crossbody: "תיק צד", satchel: "תיק", clutch: "קלאץ'",
  pouch: "קלאץ'", backpack: "תיק גב", wallet: "ארנק",
  belt: "חגורה", belts: "חגורה", scarf: "צעיף", hat: "כובע", cap: "כובע",
  beanie: "כובע", beret: "ברט", jewelry: "תכשיטים", jewellery: "תכשיטים",
  necklace: "שרשרת", necklaces: "שרשרת", earrings: "עגילים", earring: "עגילים",
  ring: "טבעת", rings: "טבעת", bracelet: "צמיד", bracelets: "צמיד",
  choker: "צ'וקר", anklet: "צמיד רגל", sunglasses: "משקפי שמש",
  sunglass: "משקפי שמש", glasses: "משקפי שמש", watch: "שעון", gloves: "כפפות",
  socks: "גרביים", tights: "גרביונים", lingerie: "הלבשה תחתונה", bra: "חזייה",
  black: "שחור", white: "לבן", red: "אדום", blue: "כחול", green: "ירוק",
  pink: "ורוד", beige: "בז'", brown: "חום", cream: "קרם", ivory: "שמנת",
  ecru: "שמנת", grey: "אפור", gray: "אפור", yellow: "צהוב", purple: "סגול",
  orange: "כתום", navy: "נייבי", gold: "זהב", silver: "כסף",
  burgundy: "בורדו", maroon: "בורדו", olive: "זית", khaki: "חאקי",
  camel: "קאמל", taupe: "טאופ", tan: "חום", chocolate: "חום",
  lilac: "לילך", lavender: "סגול", mint: "מנטה", coral: "קורל",
  turquoise: "טורקיז", nude: "ניוד",
  midi: "מידי", maxi: "מקסי", mini: "מיני", long: "ארוך", short: "קצר",
  floral: "פרחוני", striped: "פסים", stripes: "פסים", oversized: "אוברסייז",
  cropped: "קרופ", tailored: "מחויט", baggy: "באגי", skinny: "סקיני",
  flared: "מתרחב", flare: "מתרחב", relaxed: "רפוי", basic: "בייסיק",
  casual: "יומי", elegant: "אלגנטי", evening: "ערב", cocktail: "ערב",
  formal: "אלגנטי", office: "מחויט", work: "מחויט", beach: "חוף",
  resort: "קיץ", winter: "חורף", summer: "קיץ", spring: "אביב",
  autumn: "סתיו", fall: "סתיו", party: "מסיבה", wedding: "חתונה",
  cotton: "כותנה", linen: "פשתן", wool: "צמר", satin: "סאטן", silk: "משי",
  velvet: "קטיפה", lace: "תחרה", leather: "עור", suede: "זמש", mesh: "רשת",
  chiffon: "שיפון", tweed: "טוויד", corduroy: "קורדרוי", cashmere: "קשמיר",
  crochet: "קרושה", jersey: "ג'רזי", fleece: "פליז", metallic: "מטאלי",
  faux: "דמוי", ribbed: "צלעות", sequin: "ספארקל", sequins: "ספארקל",
  sparkly: "ספארקל", glitter: "ספארקל", wrap: "עטיפה", pleated: "קפלים",
  sleeveless: "ללא שרוולים", turtleneck: "צווארון גולף", halter: "האלטר",
  strapless: "סטרפלס", backless: "גב חשוף", asymmetrical: "אסימטרי",
  ruched: "כיווצים", ruffle: "ולאן", sheer: "שקוף", printed: "מודפס",
  polka: "נקודות", checkered: "משובץ", plaid: "משובץ", leopard: "מנומר",
};

const HEBREW_GARMENT_HINTS = new Set([
  "שמלה", "חצאית", "מכנסיים", "ג'ינס", "שורטים", "טייץ", "חולצה", "טישרט",
  "גופייה", "סריג", "סוודר", "קרדיגן", "סווטשירט", "קפוצ'ון", "ג'קט", "מעיל",
  "בלייזר", "טרנץ'", "אפודה", "בודי", "קורסט", "אוברול", "פיג'מה", "מגפיים",
  "מגפונים", "נעליים", "סניקרס", "סנדלים", "עקבים", "מוקסינים", "בלרינות",
  "כפכפים", "תיק", "תיק טוט", "תיק צד", "תיק כתף", "קלאץ'", "תיק גב",
  "חגורה", "צעיף", "כובע", "תכשיטים", "שרשרת", "עגילים", "טבעת", "צמיד",
  "משקפי שמש", "שעון", "סטרפלס", "טרנינג",
]);

/* ---------- search quality helpers ---------- */

// Shops like Fox and Renuar mix women/men/kids/baby lines in one catalogue.
// The stylist dresses adults, so children's products are left out of search.
const KIDS_VENDOR_TOKENS = new Set([
  "תינוקות", "תינוק", "ילדים", "ילד", "פעוטות", "פעוט", "בייבי", "בנות", "בנים",
  "minime", "baby", "babies", "kids", "kid", "children", "child", "girls", "girl",
  "boys", "boy", "toddler", "toddlers", "infant", "infants", "newborn", "newborns",
  "nb", "n.b",
]);

function isKidsVendor(vendor) {
  const tokens = String(vendor || "").toLowerCase().split(/[^a-zא-ת0-9.]+/).filter(Boolean);
  return tokens.some((token) => KIDS_VENDOR_TOKENS.has(token));
}

function isKidsProduct(product) {
  return isKidsVendor(product?.vendor);
}

// H&M category codes look like "ladies_dresses_flared",
// "kids_girls_clothing_dresses_party", "kids_baby_girl_clothing_dresses".
function isHmKids(product) {
  return /(^|_)(kids|baby|children)(_|$)/.test(String(product?.mainCatCode || "").toLowerCase());
}

// Fox's storefront search cards carry the department in the image alt text,
// e.g. alt="FOX תינוקות בנות אחר שמלה ..." vs "FOX נשים חולצה ...".
const KIDS_CARD_PREFIXES = [
  "תינוקות בנים", "תינוקות בנות", "ילדים יוניסקס", "ילדים", "תינוקות",
  "בנות", "בנים", "N.B בנות", "N.B בנים", "N.B", "NB", "MINIME",
];

function isKidsCardAlt(alt) {
  const text = String(alt || "").trim();
  if (!text.startsWith("FOX ")) return false;
  const rest = text.slice(4);
  return KIDS_CARD_PREFIXES.some((prefix) => rest === prefix || rest.startsWith(`${prefix} `));
}

function departmentParams(entry, gender) {
  const department = entry?.department;
  if (!department || typeof department !== "object" || !department.filter) return {};
  const raw = String(gender || "neutral").trim().toLowerCase();
  const key =
    raw === "women" || raw === "woman"
      ? "female"
      : raw === "men" || raw === "man"
        ? "male"
        : raw;
  const value = department[key] || department.neutral || department.female || department.default;
  return value ? { [department.filter]: String(value) } : {};
}

const QUERY_STOPWORDS = new Set([
  "a", "an", "the", "and", "or", "for", "with", "of", "to", "in", "on", "under",
  "over", "my", "me", "some", "any", "new", "look", "outfit", "outfits", "style",
]);

let HEBREW_TO_ENGLISH = null;

const HEBREW_TO_ENGLISH_EXTRA = {
  // Multi-word phrases (checked first)
  "נעלי עקב": "heels",
  "נעלי ספורט": "sneakers",
  "נעלי בובה": "flats",
  "נעלי ערב": "evening heels",
  "נעלי נשים": "women shoes",
  "נעלי גברים": "men shoes",
  "תיק יד": "handbag",
  "תיק צד": "crossbody bag",
  "תיק כתף": "shoulder bag",
  "תיק גב": "backpack",
  "תיק טוט": "tote bag",
  "תיק ערב": "clutch bag",
  "בגד ים": "swimsuit",
  "בגד גוף": "bodysuit",
  "טי שירט": "t-shirt",
  "משקפי שמש": "sunglasses",
  "דמוי עור": "faux leather",
  "מכנסיים קצרים": "shorts",
  "מכנס קצר": "shorts",
  "מכנסיים רחבים": "wide leg pants",
  "ג'ינס רחב": "wide leg jeans",
  "ג'ינס בגזרה גבוהה": "high waist jeans",
  "שמלת ערב": "evening dress",
  "שמלת מידי": "midi dress",
  "שמלת מיני": "mini dress",
  "שמלת מקסי": "maxi dress",
  "חולצה מכופתרת": "button down shirt",
  "גזרה גבוהה": "high waist",
  "כתפיים חשופות": "off shoulder",
  "גב חשוף": "backless",
  "ללא שרוולים": "sleeveless",
  "צווארון גולף": "turtleneck",
  // Single-word Hebrew garments, inflections, plurals, construct forms & colors
  "שמלה": "dress",
  "שמלת": "dress",
  "שמלות": "dress",
  "ג'ינס": "jeans",
  "גינס": "jeans",
  "ג'ינסים": "jeans",
  "מכנסיים": "pants",
  "מכנסי": "pants",
  "מכנס": "pants",
  "חולצה": "top",
  "חולצת": "top",
  "חולצות": "top",
  "טופ": "top",
  "טופים": "top",
  "גופייה": "tank",
  "גופיה": "tank",
  "גופיות": "tank",
  "גופיית": "tank",
  "טישרט": "t-shirt",
  "חצאית": "skirt",
  "חצאיות": "skirt",
  "סוודר": "sweater",
  "סוודרים": "sweater",
  "סריג": "knit",
  "סריגים": "knit",
  "קרדיגן": "cardigan",
  "קפוצ'ון": "hoodie",
  "קפוצון": "hoodie",
  "סווטשירט": "sweatshirt",
  "ג'קט": "jacket",
  "ז'קט": "jacket",
  "גקט": "jacket",
  "זקט": "jacket",
  "ג'קטים": "jacket",
  "ז'קטים": "jacket",
  "מעיל": "coat",
  "מעילים": "coat",
  "בלייזר": "blazer",
  "בלייזרים": "blazer",
  "טרנץ'": "trench",
  "טרנץ": "trench",
  "אפודה": "vest",
  "ווסט": "vest",
  "אוברול": "jumpsuit",
  "בודי": "bodysuit",
  "קורסט": "corset",
  "מחוך": "corset",
  "שורט": "shorts",
  "שורטים": "shorts",
  "טייץ": "leggings",
  "פיג'מה": "pajamas",
  "ביקיני": "bikini",
  "נעליים": "shoes",
  "נעלי": "shoes",
  "נעל": "shoes",
  "מגפיים": "boots",
  "מגפונים": "ankle boots",
  "מגף": "boots",
  "מגפי": "boots",
  "עקבים": "heels",
  "עקב": "heels",
  "סניקרס": "sneakers",
  "סנדלים": "sandals",
  "סנדל": "sandals",
  "מוקסינים": "loafers",
  "בלרינות": "flats",
  "כפכפים": "slides",
  "פלטפורמה": "platform",
  "תיק": "bag",
  "תיקים": "bag",
  "קלאץ'": "clutch",
  "קלאץ": "clutch",
  "ארנק": "wallet",
  "חגורה": "belt",
  "חגורת": "belt",
  "צעיף": "scarf",
  "כובע": "hat",
  "עגילים": "earrings",
  "עגיל": "earrings",
  "שרשרת": "necklace",
  "טבעת": "ring",
  "צמיד": "bracelet",
  "שעון": "watch",
  "תכשיטים": "jewelry",
  // Colors (m/f/pl)
  "שחור": "black",
  "שחורה": "black",
  "שחורים": "black",
  "שחורות": "black",
  "לבן": "white",
  "לבנה": "white",
  "לבנים": "white",
  "לבנות": "white",
  "אדום": "red",
  "אדומה": "red",
  "אדומים": "red",
  "אדומות": "red",
  "כחול": "blue",
  "כחולה": "blue",
  "כחולים": "blue",
  "כחולות": "blue",
  "תכלת": "light blue",
  "ירוק": "green",
  "ירוקה": "green",
  "ירוקים": "green",
  "ורוד": "pink",
  "ורודה": "pink",
  "ורודים": "pink",
  "בז'": "beige",
  "בז": "beige",
  "חום": "brown",
  "חומה": "brown",
  "חומים": "brown",
  "קרם": "cream",
  "שמנת": "ivory",
  "אפור": "grey",
  "אפורה": "grey",
  "אפורים": "grey",
  "צהוב": "yellow",
  "צהובה": "yellow",
  "סגול": "purple",
  "סגולה": "purple",
  "כתום": "orange",
  "כתומה": "orange",
  "נייבי": "navy",
  "זהב": "gold",
  "מוזהב": "gold",
  "כסף": "silver",
  "כסוף": "silver",
  "בורדו": "burgundy",
  "זית": "olive",
  "חאקי": "khaki",
  "קאמל": "camel",
  "ניוד": "nude",
  "לילך": "lilac",
  "מנטה": "mint",
  // Cuts, fabrics & occasions
  "ערב": "evening",
  "אלגנטי": "elegant",
  "אלגנטית": "elegant",
  "יומי": "casual",
  "יומיומי": "casual",
  "קז'ואל": "casual",
  "מחויט": "tailored",
  "מחויטת": "tailored",
  "מחויטים": "tailored",
  "משרד": "office",
  "עבודה": "office",
  "מסיבה": "party",
  "חתונה": "wedding",
  "קיץ": "summer",
  "חורף": "winter",
  "אביב": "spring",
  "סתיו": "autumn",
  "חוף": "beach",
  "ים": "beach",
  "אוברסייז": "oversized",
  "קרופ": "cropped",
  "מידי": "midi",
  "מקסי": "maxi",
  "מיני": "mini",
  "קצר": "short",
  "קצרה": "short",
  "קצרים": "short",
  "ארוך": "long",
  "ארוכה": "long",
  "ארוכים": "long",
  "רחב": "wide leg",
  "רחבה": "wide leg",
  "רחבים": "wide leg",
  "באגי": "baggy",
  "סקיני": "skinny",
  "מתרחב": "flare",
  "רפוי": "relaxed",
  "רפויה": "relaxed",
  "בייסיק": "basic",
  "מכופתרת": "button down",
  "סאטן": "satin",
  "משי": "silk",
  "פשתן": "linen",
  "כותנה": "cotton",
  "צמר": "wool",
  "עור": "leather",
  "זמש": "suede",
  "תחרה": "lace",
  "קטיפה": "velvet",
  "רשת": "mesh",
  "שיפון": "chiffon",
  "טוויד": "tweed",
  "קורדרוי": "corduroy",
  "קשמיר": "cashmere",
  "דנים": "denim",
  "פליז": "fleece",
  "צלעות": "ribbed",
  "פרחוני": "floral",
  "פרחונית": "floral",
  "פסים": "striped",
  "מנומר": "leopard",
  "מנומרת": "leopard",
  "משובץ": "plaid",
  "נקודות": "polka dot",
  "שקוף": "sheer",
  "שקופה": "sheer",
  "מנצנץ": "sequin",
  "ספארקל": "sequin",
  "קפלים": "pleated",
  "עטיפה": "wrap",
  "נשים": "women",
  "גברים": "men",
};

function buildHebrewToEnglishMap() {
  if (!HEBREW_TO_ENGLISH) {
    HEBREW_TO_ENGLISH = new Map(Object.entries(HEBREW_TO_ENGLISH_EXTRA));
    for (const [english, hebrew] of Object.entries(HEBREW_PHRASES)) {
      if (!HEBREW_TO_ENGLISH.has(hebrew)) HEBREW_TO_ENGLISH.set(hebrew, english);
    }
    for (const [english, hebrew] of Object.entries(HEBREW_GLOSSARY)) {
      if (!HEBREW_TO_ENGLISH.has(hebrew)) HEBREW_TO_ENGLISH.set(hebrew, english);
    }
  }
  return HEBREW_TO_ENGLISH;
}

function hebrewToEnglish(term) {
  const map = buildHebrewToEnglishMap();
  const clean = String(term || "").trim();
  if (!clean) return "";
  if (map.has(clean)) return map.get(clean);
  const noQuotes = clean.replace(/['"׳״]/g, "");
  if (noQuotes !== clean && map.has(noQuotes)) return map.get(noQuotes);
  // Strip single Hebrew prefix (ל/ב/מ/ה/ו) on 4+ letter words (e.g., "לערב" -> "ערב", "השחורה" -> "שחורה")
  if (clean.length >= 4 && /^[לבמהו]/.test(clean)) {
    const stripped = clean.slice(1);
    if (map.has(stripped)) return map.get(stripped);
    const strippedNoQuotes = stripped.replace(/['"׳״]/g, "");
    if (map.has(strippedNoQuotes)) return map.get(strippedNoQuotes);
  }
  return "";
}

/**
 * Translate a Hebrew fashion search query into concise English keywords for
 * English-indexed storefronts (SHEIN, H&M, Zara, Sack's, Tres, etc.).
 * Non-Hebrew queries are returned unchanged.
 */
export function englishQuery(query) {
  const raw = String(query || "").trim();
  if (!raw || !/[א-ת]/.test(raw)) return raw;

  const normalized = raw
    .replace(/[״"]/g, '"')
    .replace(/[׳’`]/g, "'")
    .replace(/[^\p{L}\p{N}'\s-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalized) return raw;

  const tokens = normalized.split(" ").filter(Boolean);
  const out = [];
  const pushTerm = (term) => {
    const cleaned = String(term || "").trim().toLowerCase();
    if (!cleaned) return;
    for (const part of cleaned.split(/\s+/)) {
      if (part && !out.includes(part)) out.push(part);
    }
  };

  for (let i = 0; i < tokens.length; i += 1) {
    if (i + 1 < tokens.length) {
      const pair = `${tokens[i]} ${tokens[i + 1]}`;
      const pairHit = hebrewToEnglish(pair);
      if (pairHit) {
        pushTerm(pairHit);
        i += 1;
        continue;
      }
    }
    const token = tokens[i];
    if (!/[א-ת]/.test(token)) {
      pushTerm(token);
      continue;
    }
    const hit = hebrewToEnglish(token);
    if (hit) pushTerm(hit);
  }
  return out.join(" ").trim();
}

/** Expand each query word to the English/Hebrew forms a product title may use. */
function queryTokens(query) {
  const expandedQuery = /[א-ת]/.test(String(query || ""))
    ? `${query} ${englishQuery(query)}`
    : String(query || "");
  const raw = expandedQuery.toLowerCase().split(/[^a-z0-9א-ת'-]+/).filter(Boolean);
  const tokens = [];
  const seen = new Set();
  for (const token of raw) {
    const clean = token.replace(/[-']/g, "");
    if (clean.length < 2 || QUERY_STOPWORDS.has(clean) || seen.has(clean)) continue;
    seen.add(clean);
    const variants = new Set([token, clean]);
    const hebrew = HEBREW_GLOSSARY[token] || HEBREW_GLOSSARY[clean];
    if (hebrew) variants.add(hebrew);
    else {
      const english = hebrewToEnglish(token) || hebrewToEnglish(clean);
      if (english) {
        variants.add(english);
        for (const part of english.split(/\s+/)) {
          if (part.length >= 2) variants.add(part);
        }
      }
    }
    tokens.push([...variants].filter(Boolean));
  }
  return tokens;
}

function titleHasTerm(title, term) {
  const text = String(title || "").toLowerCase();
  const value = String(term || "").toLowerCase();
  if (!value || !text) return false;
  if (text.includes(value)) return true;
  // Hebrew words inflect (שמלה → שמלת/שמלות) and English ones pluralise
  // (dress → dresses); a one-letter stem covers both without matching short words.
  return value.length >= 4 && text.includes(value.slice(0, -1));
}

function queryRelevance(title, tokens) {
  let score = 0;
  for (const variants of tokens) {
    if (variants.some((variant) => titleHasTerm(title, variant))) score += 1;
  }
  return score;
}

function hebrewQuery(query) {
  const tokens = String(query || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const mapped = [];
  const singles = [];
  for (let i = 0; i < tokens.length; i += 1) {
    if (i + 1 < tokens.length) {
      const pair = `${tokens[i]} ${tokens[i + 1]}`;
      const phraseHit = HEBREW_PHRASES[pair];
      if (phraseHit) {
        if (!mapped.includes(phraseHit)) mapped.push(phraseHit);
        const s1 = HEBREW_GLOSSARY[tokens[i]] || HEBREW_GLOSSARY[tokens[i].replace(/-/g, "")];
        const s2 =
          HEBREW_GLOSSARY[tokens[i + 1]] || HEBREW_GLOSSARY[tokens[i + 1].replace(/-/g, "")];
        if (s1 && !singles.includes(s1)) singles.push(s1);
        if (s2 && !singles.includes(s2)) singles.push(s2);
        i += 1;
        continue;
      }
    }
    const token = tokens[i];
    const hit = HEBREW_GLOSSARY[token] || HEBREW_GLOSSARY[token.replace(/-/g, "")];
    if (hit) {
      if (!mapped.includes(hit)) mapped.push(hit);
      if (!singles.includes(hit)) singles.push(hit);
    }
  }
  if (!mapped.length) return { full: "", primary: "" };
  const primary =
    singles.find((term) => HEBREW_GARMENT_HINTS.has(term)) ||
    mapped.find((term) => HEBREW_GARMENT_HINTS.has(term)) ||
    singles[0] ||
    mapped[0];
  return {
    full: mapped.join(" "),
    primary,
  };
}

function parseShopifyCards(html, max = 20) {
  const cards = [];
  const seen = new Set();
  const add = (rawHandle, alt = "") => {
    if (!rawHandle || cards.length >= max) return;
    let handle = rawHandle;
    try {
      handle = decodeURIComponent(handle);
    } catch {
      // keep the raw handle
    }
    handle = String(handle || "").trim();
    if (!handle || seen.has(handle)) return;
    seen.add(handle);
    cards.push({ handle, alt: cleanText(alt) });
  };

  // Fox theme: <div class="product-grid-item" data-product-block> … </div> cards.
  const foxBlocks = html.match(/data-product-block[\s\S]*?(?=data-product-block|$)/g);
  if (foxBlocks && foxBlocks.length) {
    for (const block of foxBlocks) {
      if (cards.length >= max) break;
      const link = block.match(/href="(?:\/(?:he|en|he-il|en-il))?\/products\/([^"?#]+)/i);
      if (!link) continue;
      const image = block.match(/<img[^>]*\balt="([^"]*)"/i);
      add(link[1], image ? image[1] : "");
    }
    return cards;
  }

  // Renuar theme: <product-card handle="…"> custom element cards.
  if (html.includes("<product-card")) {
    for (const block of html.split("<product-card").slice(1)) {
      if (cards.length >= max) break;
      const link =
        block.match(/\bhandle="([^"]+)"/i) ||
        block.match(/href="(?:\/(?:he|en|he-il|en-il))?\/products\/([^"?#]+)/i);
      if (!link) continue;
      const image = block.match(/<img[^>]*\balt="([^"]*)"/i);
      add(link[1], image ? image[1] : "");
    }
    return cards;
  }

  // Any other theme: follow the product links in order.
  const pattern = /href="(?:\/(?:he|en|he-il|en-il))?\/products\/([^"?#]+)/gi;
  let match;
  while ((match = pattern.exec(html)) && cards.length < max) add(match[1]);
  return cards;
}

async function shopifySearchCards(entry, query, max = 20, extraParams = {}) {
  const headers = {
    "User-Agent": UA,
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": entry.lang === "he" ? "he-IL,he;q=0.9,en;q=0.8" : "en-US,en;q=0.9",
  };
  const params = new URLSearchParams({ q: String(query || ""), type: "product", ...extraParams });
  let html = "";
  try {
    const response = await fetchWithTimeout(
      `https://${entry.domain}/search?${params.toString()}`,
      { headers },
      15000,
    );
    if (!response.ok) return [];
    html = await response.text();
  } catch {
    return [];
  }
  return parseShopifyCards(html, max);
}

function shopifySearchItem(product, entry, domain) {
  const handle = String(product?.handle || "").trim();
  if (!handle) return null;
  const title = cleanText(product.title) || handle;
  const tags = tagList(product.tags);
  const variants = Array.isArray(product.variants) ? product.variants : [];
  const prices = variants
    .map((variant) => Number(variant?.price))
    .filter((value) => Number.isFinite(value) && value > 0);
  const price = prices.length ? Math.min(...prices) : Number(product.price || 0) || 0;
  const remote = normalizeRemoteImageUrl(
    product?.images?.[0]?.src || product?.image?.src || product?.image?.url || "",
  );
  const sizes = extractShopifySizes(product);
  return {
    id: `${domain}:${handle}`,
    handle,
    domain,
    vendor: entry.name,
    title,
    price,
    currency: entry.currency || "USD",
    url: `https://${domain}/products/${encodeShopifyHandle(handle)}`,
    image: imageUrl(remote),
    remote_image: remote,
    category: inferCategory(title, product.product_type || "", tags.join(" ")),
    sizes,
    tags: tags.slice(0, 12),
  };
}

// Some Shopify markets (Fox, Renuar in Israel) close /search/suggest.json with
// HTTP 417. Their storefront search page still renders product links, so read
// the cards there (department filter applied when the shop has one) and hydrate
// each handle from /products/<handle>.json.
async function shopifyHtmlSearch(entry, query, limit, options = {}) {
  const domain = entry.domain;
  const max = Math.max(1, Math.min(Number(limit) || 10, 12));
  const queries = [];
  if (entry.lang === "he") {
    const translated = hebrewQuery(query);
    if (translated.full) queries.push(translated.full);
    if (translated.primary && translated.primary !== translated.full) {
      queries.push(translated.primary);
    }
  }
  const original = String(query || "").trim();
  if (original && !queries.includes(original)) queries.push(original);
  if (!queries.length) return [];

  const extra = departmentParams(entry, options.gender);
  const wanted = Math.min(max + 4, 16);
  const handles = [];
  const seen = new Set();
  for (const q of queries) {
    if (handles.length >= wanted) break;
    for (const card of await shopifySearchCards(entry, q, wanted * 2, extra)) {
      if (seen.has(card.handle) || isKidsCardAlt(card.alt)) continue;
      seen.add(card.handle);
      handles.push(card.handle);
      if (handles.length >= wanted) break;
    }
  }

  const items = await Promise.all(
    handles.map(async (handle) => {
      try {
        const { data } = await fetchShopifyJson(
          `https://${domain}/products/${encodeShopifyHandle(handle)}.json`,
        );
        const product = data?.product;
        if (!product || isKidsProduct(product)) return null;
        return shopifySearchItem(product, entry, domain);
      } catch {
        return null;
      }
    }),
  );
  return items.filter(Boolean).slice(0, max);
}

async function shopifySearch(entry, query, limit, options = {}) {
  if (entry.platform === "shopify_html") return shopifyHtmlSearch(entry, query, limit, options);
  const domain = entry.domain;
  const url =
    `https://${domain}/search/suggest.json?q=${encodeURIComponent(query)}` +
    `&resources[type]=product&resources[limit]=${limit}`;
  const { data: payload, status } = await fetchShopifyJson(url);
  const products = payload?.resources?.results?.products || [];
  if (!products.length && status !== 200) {
    // Suggest is blocked for this market; use the storefront search page.
    return shopifyHtmlSearch(entry, query, limit, options);
  }
  const items = [];
  for (const product of products) {
    const handle = String(product.handle || "").trim();
    if (!handle) continue;
    const price = Number(product.price || 0) || 0;
    const title = cleanText(product.title);
    const tags = tagList(product.tags);
    const remote = normalizeRemoteImageUrl(product?.featured_image?.url || product.image || "");
    items.push({
      id: `${domain}:${handle}`,
      handle,
      domain,
      vendor: entry.name,
      title,
      price,
      currency: entry.currency || "USD",
      url: `https://${domain}/products/${encodeShopifyHandle(handle)}`,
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

function isShopifySizeOptionName(name) {
  const text = String(name || "").trim().toLowerCase();
  if (!text) return false;
  return (
    text.includes("size") ||
    text.includes("מידה") ||
    text.includes("מידות") ||
    text.includes("גודל") ||
    /(?:^|\b)(?:taille|talla|taglia|gr[öo]ße|maat)(?:\b|$)/i.test(text)
  );
}

function sizeLike(value) {
  const v = String(value || "").trim();
  if (!v) return false;
  if (/^מידה אחת$/i.test(v)) return true;
  if (/^(?:xxs|xs|s|m|l|xl|xxl|xxxl|2xl|3xl|4xl|one[\s-]?size|o\/?s|free(?:\s*size)?)$/i.test(v)) {
    return true;
  }
  // Dual letter ranges: XS/S, S/M, M/L, L/XL, S-M, M-L
  if (/^(?:xxs|xs|s|m|l|xl|xxl)\s*[/\-–]\s*(?:xxs|xs|s|m|l|xl|xxl)$/i.test(v)) {
    return true;
  }
  // Denim waist/length: 28X32, W28/L32, W28 L32, W28, 28/32
  if (/^w?\d{2}(?:\s*[/x×\-–\s]\s*l?\d{2})?$/i.test(v)) {
    return true;
  }
  // Dual numeric EU ranges: 34/36, 36-38, 38/40
  if (/^\d{2}\s*[/\-–]\s*\d{2}$/.test(v)) {
    return true;
  }
  // Boutique numeric 00, 0, 1, 2, 3, 4 or EU/US/UK numeric or shoe half-sizes
  if (/^(?:(?:eu|eur|us|uk|w|m)\s*)?(?:00|\d{1,2}(?:\.\d)?)$/i.test(v)) {
    return true;
  }
  return false;
}

export function extractShopifySizes(product) {
  if (!product || typeof product !== "object") return [];
  const sizes = [];
  const add = (raw) => {
    const value = String(raw || "").trim();
    if (!value) return;
    if (["default title", "default"].includes(value.toLowerCase())) return;
    if (!sizes.includes(value)) sizes.push(value);
  };

  for (const option of product.options || []) {
    if (!isShopifySizeOptionName(option?.name)) continue;
    for (const raw of option.values || []) add(raw);
  }

  for (const variant of product.variants || []) {
    for (const key of ["option1", "option2", "option3"]) {
      const value = String(variant?.[key] || "").trim();
      if (!value || ["default title", "default"].includes(value.toLowerCase())) continue;
      if (sizeLike(value)) add(value);
    }
  }
  return sizes;
}

function colourLike(value) {
  return /(black|white|red|blue|green|pink|grey|gray|beige|brown|cream|navy|purple|orange|yellow|gold|silver|multi|floral|stripe)/i.test(
    String(value),
  );
}

async function fetchShopify(domain, handle, entry) {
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
  const sizes = extractShopifySizes(product);
  const colourNames = [];
  for (const variant of variants) {
    const price = Number(variant.price || 0);
    if (Number.isFinite(price)) prices.push(price);
    for (const key of ["option1", "option2", "option3"]) {
      const value = String(variant[key] || "").trim();
      if (!value || ["default title", "default"].includes(value.toLowerCase())) continue;
      if (!sizeLike(value) && colourLike(value)) {
        if (!colourNames.includes(value)) colourNames.push(value);
      }
    }
  }
  for (const option of product.options || []) {
    const name = String(option.name || "").toLowerCase();
    for (const raw of option.values || []) {
      const value = String(raw).trim();
      if (!value) continue;
      if (name.includes("color") || name.includes("colour") || name.includes("צבע")) {
        if (!colourNames.includes(value)) colourNames.push(value);
      }
    }
  }

  const images = product.images || [];
  const remote = normalizeRemoteImageUrl(
    images.length ? images[0].src || "" : product?.image?.src || "",
  );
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

  const vendor = entry || inferVendor(domain);
  const price = prices.length ? Math.min(...prices) : Number(product.price || 0);
  return {
    id: `${domain}:${handle}`,
    handle,
    domain,
    vendor: vendor.name,
    title,
    price: Math.round(price * 100) / 100,
    currency: vendor.currency || "USD",
    url: `https://${domain}/products/${encodeShopifyHandle(handle)}`,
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
    if (isZara(domain)) {
      const zaraRef = zaraProductRef(ref);
      if (!zaraRef) throw new Error("That link is not a Zara product page.");
      return { domain: ZARA_DOMAIN, handle: zaraRef.handle, url: ref };
    }
    if (isAeUs(domain)) {
      const aeId = aeUsProductId(ref);
      if (!aeId) throw new Error("That link is not an American Eagle product page.");
      return { domain: AE_US_DOMAIN, handle: aeId, url: ref };
    }
    if (isTerminalX(domain)) {
      const sku = terminalXSku(ref);
      if (!sku) throw new Error("That link is not a Terminal X product page.");
      return { domain: TERMINALX_DOMAIN, handle: sku, url: ref };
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
  if (isZara(domain)) {
    const zaraRef = zaraProductRef(handle) || zaraProductRef(ref);
    if (!zaraRef) throw new Error("That link is not a Zara product page.");
    return { domain: ZARA_DOMAIN, handle: zaraRef.handle };
  }
  if (isAeUs(domain)) {
    const aeId = aeUsProductId(handle) || aeUsProductId(ref);
    if (!aeId) throw new Error("That link is not an American Eagle product page.");
    return { domain: AE_US_DOMAIN, handle: aeId };
  }
  if (isTerminalX(domain)) {
    const sku = terminalXSku(handle) || terminalXSku(ref);
    if (!sku) throw new Error("That link is not a Terminal X product page.");
    return { domain: TERMINALX_DOMAIN, handle: sku };
  }
  if (!handle) throw new Error("Could not read a product handle from that link.");
  return { domain, handle };
}

export async function searchVendor(entry, query, limit = 10, options = {}) {
  if (!entry || !entry.domain) return [];
  const isHebrewStore = entry.lang === "he" || entry.platform === "shopify_html";
  const effectiveQuery =
    !isHebrewStore && /[א-ת]/.test(String(query || ""))
      ? englishQuery(query) || query
      : query;
  if (entry.platform === "shein" || isShein(entry.domain)) {
    return sheinSearch(entry, effectiveQuery, limit);
  }
  if (entry.platform === "hm" || isHm(entry.domain)) {
    return hmSearch(entry, effectiveQuery, limit);
  }
  if (entry.platform === "zara" || isZara(entry.domain)) {
    return zaraSearch(entry, effectiveQuery, limit, options);
  }
  if (entry.platform === "ae_us" || isAeUs(entry.domain)) {
    return aeUsSearch(entry, effectiveQuery, limit, options);
  }
  if (entry.platform === "terminalx" || isTerminalX(entry.domain)) {
    return terminalXSearch(entry, query, limit, options);
  }
  return shopifySearch(entry, effectiveQuery, limit, options);
}

export function clearSearchCache() {
  searchCache.clear();
}

function preferredDomainMatch(entry, preferredDomains) {
  const domain = String(entry?.domain || "").trim().toLowerCase();
  const bare = domain.replace(/^www\./, "");
  return preferredDomains.some((wanted) => {
    const clean = String(wanted || "").trim().toLowerCase();
    return clean === domain || clean.replace(/^www\./, "") === bare;
  });
}

async function runVendorBatch(env, selected, query, maxPrice, limit, target, gender) {
  if (!selected.length) return [];
  const perVendor = Math.max(3, Math.min(limit, 10));
  const groups = await Promise.allSettled(
    selected.map((entry) => searchVendor(entry, query, perVendor, { gender })),
  );

  const tokens = queryTokens(query);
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
      candidates.push({
        item,
        converted,
        relevance: queryRelevance(item.title, tokens),
      });
    }
  }

  // Products whose title matches the query (in English or Hebrew) come first;
  // otherwise cheap accessories/basics would crowd out the actual garment.
  candidates.sort(
    (a, b) =>
      b.relevance - a.relevance || (a.converted || 1e9) - (b.converted || 1e9),
  );
  return candidates.slice(0, limit).map(({ item, converted }) => {
    const copy = { ...item };
    if (String(item.currency || "USD").toUpperCase() !== target) {
      copy.price = converted;
      copy.currency = target;
    }
    return copy;
  });
}

export async function searchWithMeta(env, query, vendor = "", maxPrice = 0, limit = 10) {
  query = String(query || "").trim();
  if (!query) {
    return { results: [], preferred_stores: [], preferred_used: false, fallback_used: false };
  }
  const profile = await loadProfile(env);
  const country = normalizeCountry(profile.country);
  const target = String(profile.currency || "ILS").toUpperCase();
  const gender = String(profile.gender || "neutral").toLowerCase();

  // Only the shops configured for the client's country are searched.
  const activeVendors = vendorsForCountry(await loadVendors(env), country);
  const requestedVendor = String(vendor || "").trim();
  const isExplicitAll = requestedVendor.toLowerCase() === "all";
  const singleVendor = requestedVendor && !isExplicitAll ? requestedVendor : "";

  const preferredDomains = Array.isArray(profile.preferred_stores)
    ? profile.preferred_stores
    : [];
  const preferredVendors =
    !singleVendor && !isExplicitAll && preferredDomains.length
      ? activeVendors.filter((entry) => preferredDomainMatch(entry, preferredDomains))
      : [];
  const preferredUsedDomains = preferredVendors.map((entry) => entry.domain);

  const vendorScopeKey = isExplicitAll
    ? "all"
    : singleVendor
      ? `v:${singleVendor.toLowerCase()}`
      : preferredUsedDomains.length
        ? `p:${[...preferredUsedDomains].sort().join(",")}`
        : "default";
  const activeKey = activeVendors.map((v) => v.domain).sort().join(",");
  const cacheKey = `${country}|${query.toLowerCase()}|${vendorScopeKey}|${activeKey}|${maxPrice}|${limit}|${target}|${gender}`;
  const hit = searchCache.get(cacheKey);
  if (hit && Date.now() - hit.at < SEARCH_TTL) {
    return {
      results: [...hit.meta.results],
      preferred_stores: [...hit.meta.preferred_stores],
      preferred_used: hit.meta.preferred_used,
      fallback_used: hit.meta.fallback_used,
    };
  }

  let meta;
  if (singleVendor) {
    const selected = activeVendors.filter((entry) => vendorMatches(entry, singleVendor));
    const results = selected.length
      ? await runVendorBatch(env, selected, query, maxPrice, limit, target, gender)
      : [];
    meta = {
      results,
      preferred_stores: [],
      preferred_used: false,
      fallback_used: false,
    };
  } else if (preferredVendors.length) {
    const preferredResults = await runVendorBatch(
      env,
      preferredVendors,
      query,
      maxPrice,
      limit,
      target,
      gender,
    );
    if (preferredResults.length) {
      meta = {
        results: preferredResults,
        preferred_stores: preferredUsedDomains,
        preferred_used: true,
        fallback_used: false,
      };
    } else {
      // Gracefully fall back to the remaining active country stores only (never cross-country).
      const preferredSet = new Set(preferredUsedDomains);
      const remaining = activeVendors.filter((entry) => !preferredSet.has(entry.domain));
      const fallbackResults = remaining.length
        ? await runVendorBatch(env, remaining, query, maxPrice, limit, target, gender)
        : [];
      meta = {
        results: fallbackResults,
        preferred_stores: preferredUsedDomains,
        preferred_used: true,
        fallback_used: remaining.length > 0,
      };
    }
  } else {
    const results = await runVendorBatch(
      env,
      activeVendors,
      query,
      maxPrice,
      limit,
      target,
      gender,
    );
    meta = {
      results,
      preferred_stores: [],
      preferred_used: false,
      fallback_used: false,
    };
  }

  searchCache.set(cacheKey, { at: Date.now(), meta });
  return {
    results: [...meta.results],
    preferred_stores: [...meta.preferred_stores],
    preferred_used: meta.preferred_used,
    fallback_used: meta.fallback_used,
  };
}

export async function search(env, query, vendor = "", maxPrice = 0, limit = 10) {
  const out = await searchWithMeta(env, query, vendor, maxPrice, limit);
  return out.results;
}

function buildProduct(env, domain, handle, ref, entry) {
  if (isShein(domain)) return fetchShein(domain, handle, ref, entry);
  if (isHm(domain)) return fetchHm(domain, handle, ref, entry);
  if (isZara(domain)) return fetchZara(domain, handle, ref, entry);
  if (isAeUs(domain)) return fetchAeUs(domain, handle, ref, entry);
  if (isTerminalX(domain)) return fetchTerminalX(domain, handle, ref, entry);
  return fetchShopify(domain, handle, entry);
}

export async function fetchProduct(env, ref, vendor = "", force = false) {
  const profile = await loadProfile(env);
  const allVendors = await loadVendors(env);
  const activeVendors = vendorsForCountry(allVendors, profile.country);
  const parts = parseRef(ref, vendor, activeVendors);
  const domain = parts.domain;
  const handle = parts.handle;
  const itemId = `${domain}:${handle}`;
  const wardrobe = await loadWardrobe(env);
  if (!force && wardrobe.items[itemId] && !wardrobe.items[itemId].catalog_only) {
    const cached = wardrobe.items[itemId];
    if (!needsSheinRefresh(cached, SHEIN_PRICE_TTL_MS)) return cached;
  }

  // Prefer the shop's entry in the active country (so www2.hm.com resolves to
  // the right H&M market); fall back to another country's entry for its
  // name/currency when a link is pasted from outside the selected market.
  const entry =
    vendorForDomain(domain, activeVendors) ||
    vendorForDomain(domain, allVendors) ||
    inferVendor(domain, ref);
  const item = await buildProduct(env, domain, handle, ref, entry);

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
export async function setPriceOverride(env, itemId, price, currency = "") {
  const wardrobe = await loadWardrobe(env);
  const item = wardrobe.items[itemId];
  if (!item) throw new Error("That piece is not in the wardrobe.");
  const value = Math.round(Number(price || 0) * 100) / 100;
  if (value > 0) {
    const cleanCurrency = String(currency || item.currency || "ILS").trim().toUpperCase();
    item.price_override = value;
    item.price_override_currency = /^[A-Z]{3}$/.test(cleanCurrency) ? cleanCurrency : String(item.currency || "ILS").toUpperCase();
    item.price_overridden_at = Date.now();
  } else {
    delete item.price_override;
    delete item.price_override_currency;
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
  if (
    isShein(domain) ||
    isHm(domain) ||
    isTerminalX(domain) ||
    isZara(domain) ||
    isAeUs(domain)
  ) {
    return [];
  }
  const reg = registryStore(domain);
  if (reg && reg.platform && reg.platform !== "shopify") return [];
  try {
    const { data } = await fetchShopifyJson(
      `https://${domain}/products/${encodeShopifyHandle(handle)}.js`,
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

/** The store's own selling currency, read from Shopify's cart endpoint. */
export async function probeCurrency(domain) {
  try {
    const response = await fetchWithTimeout(
      `https://${domain}/cart.js`,
      { headers: { "User-Agent": UA, Accept: "application/json" } },
      8000,
    );
    if (!response.ok) return "";
    const payload = await response.json();
    const code = String(payload?.currency || "").trim().toUpperCase();
    return /^[A-Z]{3}$/.test(code) ? code : "";
  } catch {
    return "";
  }
}

export { MAX_IMAGE_BYTES };
