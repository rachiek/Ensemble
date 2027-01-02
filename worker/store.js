import { decrypt, encrypt } from "./crypto.js";

export const AVERAGE_MEASUREMENTS = {
  female: {
    height_cm: 165,
    bust_cm: 86,
    waist_cm: 68,
    hips_cm: 94,
    inseam_cm: 76,
    shoulder_cm: 38,
    underbust_cm: 74,
  },
  neutral: {
    height_cm: 165,
    bust_cm: 86,
    waist_cm: 68,
    hips_cm: 94,
    inseam_cm: 76,
    shoulder_cm: 38,
    underbust_cm: 74,
  },
  male: {
    height_cm: 178,
    bust_cm: 98,
    waist_cm: 84,
    hips_cm: 98,
    inseam_cm: 81,
    shoulder_cm: 45,
    underbust_cm: null,
  },
};

const MEASUREMENT_KEYS = new Set([
  "height_cm",
  "bust_cm",
  "waist_cm",
  "hips_cm",
  "inseam_cm",
  "shoulder_cm",
  "underbust_cm",
]);

function normalizeMeasurement(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 10) / 10;
}

export const DEFAULT_PROFILE = {
  name: "",
  unit: "cm",
  gender: "neutral",
  gender_confirmed: false,
  height_cm: null,
  bust_cm: null,
  waist_cm: null,
  hips_cm: null,
  inseam_cm: null,
  shoulder_cm: null,
  underbust_cm: null,
  shoe_size: "",
  shoe_size_system: "EU",
  age: null,
  age_range: "",
  fit: "regular",
  country: "IL",
  language: "en",
  budget: 500,
  currency: "ILS",
  style_vibes: [],
  preferred_stores: [],
  style_notes: "",
  avoid: "",
  onboarding_completed: false,
};

export const DEFAULT_LIMITS = {
  free_mannequins_per_day: 3,
  free_messages_per_day: 25,
  plus_mannequins_per_day: 10,
  plus_messages_per_day: 100,
  global_mannequins_per_day: 20,
  global_messages_per_day: 500,
  plus_price_ils: 19,
  plus_price_usd: 5,
};

export function isProTier(tier) {
  return tier === "pro" || tier === "plus";
}

export const DEFAULT_SETTINGS = {
  provider: "openai",
  model: "",
  base_url: "",
  api_key: "",
  image: {
    provider: "",
    model: "",
    base_url: "",
    api_key: "",
  },
  prompt2bot: {
    enabled: false,
    api_token: "",
    bot_id: "",
    public_id: "",
    bot_name: "",
    base_url: "",
    webhook_secret: "",
    configured_at: 0,
    last_error: "",
  },
  limits: { ...DEFAULT_LIMITS },
};

export const IMAGE_MODELS = {
  openai: "gpt-image-1",
  gemini: "gemini-3.1-flash-image",
  custom: "",
};

export const IMAGE_BASE_URLS = {
  openai: "https://api.openai.com/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta",
};

export const IMAGE_ENV_KEYS = {
  openai: ["ENSEMBLE_IMAGE_API_KEY", "OPENAI_API_KEY"],
  gemini: ["ENSEMBLE_IMAGE_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY"],
  custom: ["ENSEMBLE_IMAGE_API_KEY"],
};

export const CHAT_ENV_KEYS = {
  openai: ["ENSEMBLE_API_KEY", "OPENAI_API_KEY"],
  openrouter: ["ENSEMBLE_API_KEY", "OPENROUTER_API_KEY"],
  gemini: ["ENSEMBLE_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY"],
  anthropic: ["ENSEMBLE_API_KEY", "ANTHROPIC_API_KEY"],
  custom: ["ENSEMBLE_API_KEY"],
};

export const RENDER_PROMPT_VERSION = 1;

const clone = (value) => JSON.parse(JSON.stringify(value));

/* ---------------- countries & store registry ----------------
 * profile.country decides which shops search fans out over. It is deliberately
 * separate from profile.currency (display denomination). Every vendor entry is
 * { name, domain, currency, country, platform, ... }:
 *   platform "shein" | "hm" | "zara" | "terminalx" | "ae_us" | "shopify" | "shopify_html"
 * H&M and Zara need market + locale (and storeId for Zara) because the Israeli
 * and US storefronts share www2.hm.com / www.zara.com. Terminal X renders its
 * search catalog in window.__INITIAL_STATE__ and is queried in Hebrew ("lang": "he");
 * American Eagle Israel uses the same Terminal X storefront filtered strictly to
 * brandQuery "american eagle". American Eagle US queries Constructor.io + AE PDP
 * shoebox JSON ("ae_us"). Fox, Renuar, Adika, Twentyfourseven, Story, Steve Madden IL
 * and Belle & Sue are Israeli Shopify shops queried via their storefront search page
 * ("shopify_html") with Hebrew search terms.
 * A registry entry is only a default: the client can remove or add shops per
 * country in Settings.
 */
export const COUNTRIES = {
  IL: {
    code: "IL",
    name: "Israel",
    currency: "ILS",
    stores: [
      { name: "SHEIN", domain: "il.shein.com", currency: "ILS", platform: "shein" },
      {
        name: "H&M Israel",
        domain: "www2.hm.com",
        currency: "ILS",
        platform: "hm",
        market: "hw_il",
        locale: "",
      },
      {
        name: "Zara Israel",
        domain: "www.zara.com",
        currency: "ILS",
        platform: "zara",
        market: "il",
        storeId: 11747,
        locale: "en_GB",
      },
      {
        name: "Terminal X",
        domain: "www.terminalx.com",
        currency: "ILS",
        platform: "terminalx",
        lang: "he",
      },
      {
        name: "American Eagle Israel",
        domain: "americaneagle.terminalx.com",
        currency: "ILS",
        platform: "terminalx",
        lang: "he",
        brandQuery: "american eagle",
      },
      {
        name: "Fox",
        domain: "fox.co.il",
        currency: "ILS",
        platform: "shopify_html",
        lang: "he",
        // Fox's storefront is shared by women/men/kids/baby lines. Its search
        // taxonomy exposes a department filter; without it a query like "dress"
        // returns mostly baby clothes.
        department: {
          filter: "filter.p.m.custom.prep1",
          female: "נשים",
          neutral: "נשים",
          male: "גברים",
        },
      },
      {
        name: "Renuar",
        domain: "renuar.co.il",
        currency: "ILS",
        platform: "shopify_html",
        lang: "he",
      },
      {
        name: "Adika",
        domain: "adikastyle.com",
        currency: "ILS",
        platform: "shopify_html",
        lang: "he",
      },
      {
        name: "Twentyfourseven",
        domain: "twentyfourseven.co.il",
        currency: "ILS",
        platform: "shopify_html",
        lang: "he",
      },
      {
        name: "Story",
        domain: "storyonline.co.il",
        currency: "ILS",
        platform: "shopify_html",
        lang: "he",
        department: {
          filter: "filter.p.m.custom._gender",
          female: "נשים",
          neutral: "נשים",
          male: "גברים",
        },
      },
      {
        name: "Steve Madden IL",
        domain: "stevemadden.co.il",
        currency: "ILS",
        platform: "shopify_html",
        lang: "he",
      },
      {
        name: "Belle & Sue",
        domain: "belleandsue.co.il",
        currency: "ILS",
        platform: "shopify_html",
        lang: "he",
      },
      { name: "Sack's", domain: "sacksfashion.com", currency: "ILS", platform: "shopify" },
      { name: "Tres", domain: "trestlv.com", currency: "ILS", platform: "shopify" },
      {
        name: "Holyland Civilians",
        domain: "holylandcivilians.com",
        currency: "ILS",
        platform: "shopify",
      },
    ],
  },
  US: {
    code: "US",
    name: "United States",
    currency: "USD",
    stores: [
      { name: "SHEIN", domain: "us.shein.com", currency: "USD", platform: "shein" },
      {
        name: "H&M US",
        domain: "www2.hm.com",
        currency: "USD",
        platform: "hm",
        market: "hw_us",
        locale: "en_US",
      },
      {
        name: "Zara US",
        domain: "www.zara.com",
        currency: "USD",
        platform: "zara",
        market: "us",
        storeId: 11719,
        locale: "en_US",
      },
      {
        name: "American Eagle US",
        domain: "www.ae.com",
        currency: "USD",
        platform: "ae_us",
      },
      { name: "Edikted", domain: "edikted.com", currency: "USD", platform: "shopify" },
      { name: "Fashion Nova", domain: "fashionnova.com", currency: "USD", platform: "shopify" },
      { name: "Oh Polly", domain: "ohpolly.com", currency: "USD", platform: "shopify" },
      { name: "Gymshark", domain: "gymshark.com", currency: "USD", platform: "shopify" },
      { name: "White Fox Boutique", domain: "whitefoxboutique.com", currency: "USD", platform: "shopify" },
      { name: "Meshki", domain: "meshki.com", currency: "USD", platform: "shopify" },
      { name: "Brandy Melville", domain: "brandymelvilleusa.com", currency: "USD", platform: "shopify" },
      { name: "Allbirds", domain: "allbirds.com", currency: "USD", platform: "shopify" },
      { name: "Motel Rocks", domain: "motelrocks.com", currency: "GBP", platform: "shopify" },
    ],
  },
};

export const COUNTRY_OPTIONS = Object.values(COUNTRIES).map((country) => ({
  code: country.code,
  name: country.name,
  currency: country.currency,
}));

export const COUNTRY_STORES = Object.fromEntries(
  Object.entries(COUNTRIES).map(([code, country]) => [
    code,
    country.stores.map((store) => ({ name: store.name, domain: store.domain })),
  ]),
);

const bareDomain = (value) =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .split("/")[0]
    .replace(/^www\./, "");

export function normalizeCountry(value, fallback = "IL") {
  const code = String(value || "").trim().toUpperCase();
  if (Object.prototype.hasOwnProperty.call(COUNTRIES, code)) return code;
  return fallback;
}

export function countryName(value) {
  return COUNTRIES[normalizeCountry(value)].name;
}

export function storesForCountry(country) {
  const code = normalizeCountry(country);
  return COUNTRIES[code].stores.map((store) => ({ ...clone(store), country: code }));
}

export function registryStore(domain, country) {
  const wanted = bareDomain(domain);
  if (!wanted) return null;
  const codes = country ? [normalizeCountry(country)] : Object.keys(COUNTRIES);
  for (const code of codes) {
    for (const store of COUNTRIES[code].stores) {
      if (bareDomain(store.domain) === wanted) return { ...clone(store), country: code };
    }
  }
  return null;
}

export function inferPlatform(domain) {
  const value = bareDomain(domain);
  if (value === "shein.com" || value.endsWith(".shein.com")) return "shein";
  if (value === "hm.com" || /^(www|www2|m)\.hm\.com$/.test(value)) return "hm";
  if (value === "zara.com" || value.endsWith(".zara.com")) return "zara";
  if (value === "terminalx.com" || value.endsWith(".terminalx.com")) return "terminalx";
  if (value === "ae.com" || value === "www.ae.com") return "ae_us";
  return "shopify";
}

/** Canonical form of a shop entry, filling platform/market defaults from the registry. */
export function normalizeVendor(vendor, fallbackCountry = "IL") {
  if (!vendor || typeof vendor !== "object" || !vendor.domain) return null;
  const rawDomain = bareDomain(vendor.domain);
  if (!rawDomain) return null;
  const country = normalizeCountry(vendor.country || fallbackCountry);
  const reg = registryStore(rawDomain, country) || registryStore(rawDomain);
  const entryCountry = vendor.country ? country : reg ? normalizeCountry(reg.country) : country;
  const entry = {
    name: String(vendor.name || reg?.name || rawDomain).trim(),
    domain: String(reg ? reg.domain : rawDomain).trim().toLowerCase(),
    currency: String(vendor.currency || reg?.currency || "USD").toUpperCase(),
    country: entryCountry,
    platform: String(vendor.platform || reg?.platform || inferPlatform(rawDomain)),
  };
  const market = vendor.market || reg?.market;
  if (market) entry.market = String(market);
  const storeId = vendor.storeId ?? reg?.storeId;
  if (storeId !== undefined && storeId !== null && Number.isFinite(Number(storeId))) {
    entry.storeId = Number(storeId);
  }
  if (vendor.locale !== undefined) entry.locale = String(vendor.locale || "");
  else if (reg && reg.locale !== undefined) entry.locale = String(reg.locale || "");
  const lang = vendor.lang || vendor.search_lang || reg?.lang;
  if (lang) entry.lang = String(lang);
  const brandQuery = vendor.brandQuery || reg?.brandQuery;
  if (brandQuery) entry.brandQuery = String(brandQuery).trim();
  const department = vendor.department || reg?.department;
  if (department && typeof department === "object" && department.filter) {
    entry.department = clone(department);
  }
  return entry;
}

export function vendorsForCountry(vendors, country) {
  const code = normalizeCountry(country);
  return (Array.isArray(vendors) ? vendors : []).filter(
    (entry) => normalizeCountry(entry?.country) === code,
  );
}

/** Default shops for the Israeli market; kept as an alias for older callers. */
export const DEFAULT_VENDORS = storesForCountry("IL");

const encoder = new TextEncoder();
const TEMP_TUNNEL =
  /(^|\.)(trycloudflare\.com|ngrok\.io|ngrok-free\.app|ngrok\.app)$/i;

export function preferredBase(saved, origin = "") {
  const base = String(saved || "").trim().replace(/\/+$/, "");
  const fallback = String(origin || "").trim().replace(/\/+$/, "");
  if (!base) return fallback;
  try {
    const host = new URL(base).hostname;
    if (TEMP_TUNNEL.test(host) && fallback.startsWith("https://")) return fallback;
  } catch {
    // keep whatever was saved
  }
  return base;
}

const pick = (source, keys) => {
  const out = {};
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(source, key)) out[key] = source[key];
  }
  return out;
};

export const SCOPED_KEYS = new Set([
  "profile",
  "wardrobe",
  "outfit",
  "saved",
  "looks",
  "chat",
  "catalog",
  "vendors",
  "vendors_removed",
  "renders",
]);

export function storageKey(env, key) {
  const scope = typeof env?._scope === "string" ? env._scope : "";
  if (!scope || !SCOPED_KEYS.has(key)) return key;
  return `${scope}${key}`;
}

export function renderCacheKey(env, file) {
  const scope = typeof env?._scope === "string" ? env._scope : "";
  return `render:${scope}${file}`;
}

export async function doc(env, key, fallback) {
  try {
    const row = await env.DB.prepare("SELECT value FROM kv WHERE key = ?1")
      .bind(storageKey(env, key))
      .first();
    if (!row || !row.value) return clone(fallback);
    return JSON.parse(row.value);
  } catch {
    return clone(fallback);
  }
}

export async function putDoc(env, key, value) {
  await env.DB.prepare(
    `INSERT INTO kv (key, value, updated_at) VALUES (?1, ?2, ?3)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  )
    .bind(storageKey(env, key), JSON.stringify(value), Math.floor(Date.now() / 1000))
    .run();
  return value;
}

const SHOE_SYSTEMS = new Set(["EU", "US", "UK", "CM"]);

export const AGE_RANGES = ["18-24", "25-34", "35-44", "45+"];
const AGE_RANGE_SET = new Set(AGE_RANGES);

export const STYLE_VIBES = ["Everyday", "Smart", "Night out", "Minimalist", "Streetwear"];
const STYLE_VIBE_CANONICAL = new Map(STYLE_VIBES.map((v) => [v.toLowerCase(), v]));

export function normalizeAgeRange(value) {
  const cleaned = String(value || "")
    .trim()
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, "");
  return AGE_RANGE_SET.has(cleaned) ? cleaned : "";
}

export function normalizeStyleVibes(value) {
  const rawList = Array.isArray(value)
    ? value
    : typeof value === "string" && value.trim()
      ? value.split(",")
      : [];
  const out = [];
  const seen = new Set();
  for (const entry of rawList) {
    const trimmed = String(entry || "").trim().slice(0, 40);
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    const canonical = STYLE_VIBE_CANONICAL.get(lower) || trimmed;
    const key = canonical.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(canonical);
    if (out.length >= 2) break;
  }
  return out;
}

export function normalizePreferredStores(value, country = "IL", extraStores = []) {
  const rawList = Array.isArray(value)
    ? value
    : typeof value === "string" && value.trim()
      ? value.split(",")
      : [];
  if (!rawList.length) return [];

  const code = normalizeCountry(country);
  const allowed = storesForCountry(code);
  for (const entry of Array.isArray(extraStores) ? extraStores : []) {
    const normalized = normalizeVendor(entry, code);
    if (normalized && normalized.country === code) allowed.push(normalized);
  }

  const byDomain = new Map();
  const byBare = new Map();
  const byName = new Map();
  for (const store of allowed) {
    const domain = String(store.domain || "").trim().toLowerCase();
    if (!domain) continue;
    if (!byDomain.has(domain)) byDomain.set(domain, domain);
    const bare = bareDomain(domain);
    if (bare && !byBare.has(bare)) byBare.set(bare, domain);
    const name = String(store.name || "").trim().toLowerCase();
    if (name && !byName.has(name)) byName.set(name, domain);
    if (bare === "www2.hm.com") {
      if (!byBare.has("hm.com")) byBare.set("hm.com", domain);
      if (!byName.has("h&m")) byName.set("h&m", domain);
    }
    if (bare === "zara.com") {
      if (!byName.has("zara")) byName.set("zara", domain);
    }
    if (bare === "americaneagle.terminalx.com") {
      if (!byName.has("american eagle")) byName.set("american eagle", domain);
      if (!byName.has("ae")) byName.set("ae", domain);
      if (!byBare.has("aeo.co.il")) byBare.set("aeo.co.il", domain);
    }
    if (bare === "ae.com") {
      if (!byName.has("american eagle")) byName.set("american eagle", domain);
      if (!byName.has("ae")) byName.set("ae", domain);
    }
  }

  const out = [];
  const seen = new Set();
  for (const entry of rawList) {
    const raw = String(entry || "").trim().toLowerCase();
    if (!raw) continue;
    const bare = bareDomain(raw);
    const canonical =
      byDomain.get(raw) ||
      (bare ? byBare.get(bare) : "") ||
      byName.get(raw) ||
      "";
    if (!canonical || seen.has(canonical)) continue;
    seen.add(canonical);
    out.push(canonical);
  }
  return out;
}

async function extraStoresForPreferred(env, country, rawPreferred) {
  const list = Array.isArray(rawPreferred)
    ? rawPreferred
    : typeof rawPreferred === "string" && rawPreferred.trim()
      ? rawPreferred.split(",")
      : [];
  if (!list.length) return [];
  const code = normalizeCountry(country);
  const registryOnly = normalizePreferredStores(list, code);
  if (registryOnly.length >= list.length) return [];
  const storedVendors = await doc(env, "vendors", null);
  if (!Array.isArray(storedVendors) || !storedVendors.length) return [];
  return cleanVendorList(storedVendors).filter((entry) => entry.country === code);
}

export function defaultShoeSystem(country = "IL") {
  return normalizeCountry(country) === "US" ? "US" : "EU";
}

export function normalizeShoeSystem(value, country = "IL") {
  const code = String(value || "").trim().toUpperCase();
  return SHOE_SYSTEMS.has(code) ? code : defaultShoeSystem(country);
}

export function defaultLanguageForCountry(_country = "IL") {
  return "en";
}

export function normalizeLanguage(value, country = "IL") {
  const code = String(value || "").trim().toLowerCase();
  if (code === "he" || code === "en") return code;
  return defaultLanguageForCountry(country);
}

export function defaultProfileForCountry(country = "IL") {
  const code = normalizeCountry(country, "IL");
  const profile = clone(DEFAULT_PROFILE);
  if (code === "US") {
    profile.country = "US";
    profile.language = "en";
    profile.currency = "USD";
    profile.budget = 150;
    profile.unit = "in";
    profile.shoe_size_system = "US";
  } else {
    profile.country = "IL";
    profile.language = "en";
    profile.currency = "ILS";
    profile.budget = 500;
    profile.unit = "cm";
    profile.shoe_size_system = "EU";
  }
  return profile;
}

export async function initGuestProfile(env, geoCountry = "") {
  if (env?._isOwner) return null;
  const stored = await doc(env, "profile", null);
  if (stored && typeof stored === "object" && !Array.isArray(stored) && Object.keys(stored).length > 0) {
    return null;
  }
  const code = String(geoCountry || "").trim().toUpperCase() === "US" ? "US" : "IL";
  if (code !== "US") return null;
  const initial = defaultProfileForCountry("US");
  initial.onboarding_completed = false;
  initial.updated_at = Math.floor(Date.now() / 1000);
  await putDoc(env, "profile", initial);
  return initial;
}

export async function loadProfile(env) {
  const stored = await doc(env, "profile", null);
  const hasStored =
    stored && typeof stored === "object" && !Array.isArray(stored) && Object.keys(stored).length > 0;
  const fallbackCountry = hasStored
    ? normalizeCountry(stored.country, "IL")
    : !env?._isOwner && String(env?._geoCountry || "").trim().toUpperCase() === "US"
      ? "US"
      : "IL";
  const profile = defaultProfileForCountry(fallbackCountry);
  if (hasStored) {
    for (const [key, value] of Object.entries(stored)) {
      if (Object.prototype.hasOwnProperty.call(DEFAULT_PROFILE, key) || key === "updated_at") {
        profile[key] = value;
      }
    }
    // Legacy shopper profiles saved before onboarding shipped lack this key;
    // treat them as already onboarded so existing visitors aren't re-prompted.
    if (!Object.prototype.hasOwnProperty.call(stored, "onboarding_completed")) {
      profile.onboarding_completed = true;
    } else {
      profile.onboarding_completed = Boolean(stored.onboarding_completed);
    }
  } else {
    profile.onboarding_completed = false;
  }
  profile.country = normalizeCountry(profile.country, fallbackCountry);
  profile.language = normalizeLanguage(profile.language, profile.country);
  const normalizedGender = String(profile.gender || "neutral").trim().toLowerCase();
  profile.gender = ["female", "male", "neutral"].includes(normalizedGender)
    ? normalizedGender
    : "neutral";
  if (hasStored && Object.prototype.hasOwnProperty.call(stored, "gender_confirmed")) {
    profile.gender_confirmed = Boolean(stored.gender_confirmed);
  } else {
    profile.gender_confirmed = profile.gender === "female" || profile.gender === "male";
  }
  for (const mKey of MEASUREMENT_KEYS) {
    profile[mKey] = normalizeMeasurement(profile[mKey]);
  }
  profile.shoe_size = profile.shoe_size === null || profile.shoe_size === undefined
    ? ""
    : String(profile.shoe_size).trim();
  profile.shoe_size_system = normalizeShoeSystem(profile.shoe_size_system, profile.country);
  if (profile.age !== null && profile.age !== undefined && profile.age !== "") {
    const numAge = Number(profile.age);
    profile.age = Number.isFinite(numAge) && numAge > 0 ? Math.round(numAge) : null;
  } else {
    profile.age = null;
  }
  profile.age_range = normalizeAgeRange(profile.age_range);
  profile.style_vibes = normalizeStyleVibes(profile.style_vibes);
  const extraStores = await extraStoresForPreferred(env, profile.country, profile.preferred_stores);
  profile.preferred_stores = normalizePreferredStores(
    profile.preferred_stores,
    profile.country,
    extraStores,
  );
  // Tier is server-controlled and never user-writable via /api/profile.
  const storedTier = hasStored && isProTier(stored.tier) ? "pro" : "free";
  profile.tier = env?._isOwner ? "owner" : storedTier;
  return profile;
}

export async function saveProfile(env, patch) {
  const storedBefore = await doc(env, "profile", null);
  const preservedTier =
    storedBefore && typeof storedBefore === "object" && isProTier(storedBefore.tier)
      ? "pro"
      : "free";
  const profile = await loadProfile(env);
  const previousCountry = normalizeCountry(profile.country);
  const safePatch = patch && typeof patch === "object" ? patch : {};
  const hasPreferredPatch = Object.prototype.hasOwnProperty.call(safePatch, "preferred_stores");
  if (Object.prototype.hasOwnProperty.call(safePatch, "country")) {
    profile.country = normalizeCountry(safePatch.country, previousCountry);
  }
  for (const [key, value] of Object.entries(safePatch)) {
    if (
      key === "country" ||
      key === "preferred_stores" ||
      key === "tier" ||
      !Object.prototype.hasOwnProperty.call(DEFAULT_PROFILE, key)
    ) {
      continue;
    }
    if (MEASUREMENT_KEYS.has(key)) {
      profile[key] = normalizeMeasurement(value);
    } else if (key === "shoe_size") {
      profile[key] = value === null || value === undefined ? "" : String(value).trim();
    } else if (key === "shoe_size_system") {
      profile[key] = normalizeShoeSystem(value, profile.country);
    } else if (key === "language") {
      profile[key] = normalizeLanguage(value, profile.country);
    } else if (key === "age") {
      const n = Number(value);
      profile[key] = value === null || value === "" || !Number.isFinite(n) || n <= 0 ? null : Math.round(n);
    } else if (key === "age_range") {
      profile[key] = normalizeAgeRange(value);
    } else if (key === "style_vibes") {
      profile[key] = normalizeStyleVibes(value);
    } else if (key === "gender") {
      const normalizedGender = String(value || "neutral").trim().toLowerCase();
      profile.gender = ["female", "male", "neutral"].includes(normalizedGender)
        ? normalizedGender
        : "neutral";
      if (!Object.prototype.hasOwnProperty.call(safePatch, "gender_confirmed")) {
        profile.gender_confirmed = true;
      }
    } else if (key === "gender_confirmed") {
      profile.gender_confirmed = Boolean(value);
    } else if (key === "onboarding_completed") {
      profile[key] = Boolean(value);
    } else if (key === "budget") {
      const n = Number(value);
      if (Number.isFinite(n) && n >= 0) profile[key] = Math.round(n);
    } else {
      profile[key] = value;
    }
  }
  if (hasPreferredPatch) {
    const extraStores = await extraStoresForPreferred(
      env,
      profile.country,
      safePatch.preferred_stores,
    );
    profile.preferred_stores = normalizePreferredStores(
      safePatch.preferred_stores,
      profile.country,
      extraStores,
    );
  } else if (profile.country !== previousCountry) {
    // Switching country clears preferred_stores so cross-country domains never linger.
    profile.preferred_stores = [];
  }
  if (!("shoe_size_system" in safePatch) && profile.country !== previousCountry && !profile.shoe_size) {
    profile.shoe_size_system = defaultShoeSystem(profile.country);
  }
  const hadExplicitLanguage = Boolean(
    storedBefore &&
      typeof storedBefore === "object" &&
      (storedBefore.language === "he" || storedBefore.language === "en"),
  );
  if (!("language" in safePatch) && profile.country !== previousCountry && !hadExplicitLanguage) {
    profile.language = defaultLanguageForCountry(profile.country);
  }
  profile.language = normalizeLanguage(profile.language, profile.country);
  profile.tier = env?._isOwner ? "owner" : preservedTier;
  profile.updated_at = Math.floor(Date.now() / 1000);
  const toStore = { ...profile, tier: preservedTier };
  await putDoc(env, "profile", toStore);
  if (profile.country !== previousCountry) {
    await seedCountryVendors(env, profile.country);
  }
  return profile;
}

/** Server-only helper for upgrading/downgrading a shopper tier (e.g. early access or payment webhook). */
export async function setShopperTier(env, tier) {
  const normalized = isProTier(tier) ? "pro" : "free";
  const profile = await loadProfile(env);
  profile.tier = env?._isOwner ? "owner" : normalized;
  profile.updated_at = Math.floor(Date.now() / 1000);
  await putDoc(env, "profile", { ...profile, tier: normalized });
  return profile;
}

const LIMIT_ALIASES = {
  pro_mannequins_per_day: "plus_mannequins_per_day",
  pro_messages_per_day: "plus_messages_per_day",
  pro_price_ils: "plus_price_ils",
  pro_price_usd: "plus_price_usd",
};

export function normalizeLimits(raw) {
  const out = { ...DEFAULT_LIMITS };
  if (!raw || typeof raw !== "object") return out;
  const merged = { ...raw };
  for (const [alias, canonical] of Object.entries(LIMIT_ALIASES)) {
    if (
      Object.prototype.hasOwnProperty.call(raw, alias) &&
      !Object.prototype.hasOwnProperty.call(raw, canonical)
    ) {
      merged[canonical] = raw[alias];
    }
  }
  for (const [key, fallback] of Object.entries(DEFAULT_LIMITS)) {
    if (!Object.prototype.hasOwnProperty.call(merged, key)) continue;
    const n = Number(merged[key]);
    if (Number.isFinite(n) && n >= 0) {
      out[key] = Math.min(100000, Math.trunc(n));
    } else {
      out[key] = fallback;
    }
  }
  return out;
}

export async function loadSettings(env) {
  const settings = clone(DEFAULT_SETTINGS);
  const stored = await doc(env, "settings", {});
  if (stored && typeof stored === "object" && !Array.isArray(stored)) {
    const rest = { ...stored };
    delete rest.image;
    delete rest.prompt2bot;
    delete rest.limits;
    Object.assign(settings, rest);
    if (stored.image && typeof stored.image === "object") {
      Object.assign(settings.image, pick(stored.image, Object.keys(settings.image)));
    }
    if (stored.prompt2bot && typeof stored.prompt2bot === "object") {
      Object.assign(
        settings.prompt2bot,
        pick(stored.prompt2bot, Object.keys(settings.prompt2bot)),
      );
    }
    settings.limits = normalizeLimits(stored.limits);
  } else {
    settings.limits = { ...DEFAULT_LIMITS };
  }
  const secret = env.APP_SECRET || "";
  settings.api_key = await decrypt(settings.api_key, secret);
  settings.image.api_key = await decrypt(settings.image.api_key, secret);
  settings.prompt2bot.api_token = await decrypt(settings.prompt2bot.api_token, secret);
  settings.prompt2bot.webhook_secret = await decrypt(
    settings.prompt2bot.webhook_secret,
    secret,
  );
  return settings;
}

export async function loadLimits(env, settings = null) {
  const current = settings || (await loadSettings(env));
  return normalizeLimits(current.limits);
}

export async function saveSettings(env, patch) {
  const settings = await loadSettings(env);
  patch = patch || {};
  for (const key of ["provider", "model", "base_url", "api_key"]) {
    if (Object.prototype.hasOwnProperty.call(patch, key)) {
      settings[key] = String(patch[key] || "").trim();
    }
  }
  const imagePatch = patch.image;
  if (imagePatch && typeof imagePatch === "object") {
    for (const key of ["provider", "model", "base_url"]) {
      if (Object.prototype.hasOwnProperty.call(imagePatch, key)) {
        settings.image[key] = String(imagePatch[key] || "").trim();
      }
    }
    if (imagePatch.clear_key) settings.image.api_key = "";
    else if (imagePatch.api_key) settings.image.api_key = String(imagePatch.api_key).trim();
  }
  const p2bPatch = patch.prompt2bot;
  if (p2bPatch && typeof p2bPatch === "object") {
    const p2b = settings.prompt2bot;
    if (Object.prototype.hasOwnProperty.call(p2bPatch, "enabled")) {
      p2b.enabled = Boolean(p2bPatch.enabled);
    }
    for (const key of ["bot_id", "public_id", "bot_name"]) {
      if (Object.prototype.hasOwnProperty.call(p2bPatch, key)) {
        p2b[key] = String(p2bPatch[key] || "").trim();
      }
    }
    if (Object.prototype.hasOwnProperty.call(p2bPatch, "base_url")) {
      p2b.base_url = String(p2bPatch.base_url || "").trim().replace(/\/+$/, "");
    }
    if (p2bPatch.clear_token) {
      p2b.api_token = "";
      p2b.webhook_secret = "";
      p2b.public_id = "";
      p2b.configured_at = 0;
    } else if (p2bPatch.api_token) {
      p2b.api_token = String(p2bPatch.api_token).trim();
    }
    if (p2bPatch.webhook_secret) p2b.webhook_secret = String(p2bPatch.webhook_secret).trim();
    if (Object.prototype.hasOwnProperty.call(p2bPatch, "configured_at")) {
      p2b.configured_at = Number(p2bPatch.configured_at || 0);
    }
    if (Object.prototype.hasOwnProperty.call(p2bPatch, "last_error")) {
      p2b.last_error = String(p2bPatch.last_error || "");
    }
  }
  const limitsPatch = patch.limits;
  if (limitsPatch && typeof limitsPatch === "object") {
    settings.limits = normalizeLimits({
      ...normalizeLimits(settings.limits),
      ...limitsPatch,
    });
  } else {
    settings.limits = normalizeLimits(settings.limits);
  }

  const stored = clone(settings);
  const secret = env.APP_SECRET || "";
  stored.api_key = await encrypt(settings.api_key, secret);
  stored.image.api_key = await encrypt(settings.image.api_key, secret);
  stored.prompt2bot.api_token = await encrypt(settings.prompt2bot.api_token, secret);
  stored.prompt2bot.webhook_secret = await encrypt(
    settings.prompt2bot.webhook_secret,
    secret,
  );
  await putDoc(env, "settings", stored);
  return settings;
}

export async function p2bConfig(env, settings = null) {
  const current = settings || (await loadSettings(env));
  const p2b = current.prompt2bot || {};
  let token = String(p2b.api_token || "").trim();
  let tokenSource = token ? "settings" : "";
  if (!token) {
    token = String(env.P2B_API_TOKEN || env.PROMPT2BOT_API_TOKEN || "").trim();
    tokenSource = token ? "environment" : "";
  }
  let botId = String(p2b.bot_id || "").trim();
  if (!botId) botId = String(env.P2B_BOT_ID || env.PROMPT2BOT_BOT_ID || "").trim();
  const baseUrl = String(p2b.base_url || "").trim().replace(/\/+$/, "");
  const publicId = String(p2b.public_id || "").trim();
  const secret = String(p2b.webhook_secret || "").trim();
  return {
    enabled: Boolean(p2b.enabled),
    token,
    token_source: tokenSource,
    bot_id: botId,
    public_id: publicId,
    bot_name: String(p2b.bot_name || "").trim(),
    base_url: baseUrl,
    webhook_secret: secret,
    configured_at: Number(p2b.configured_at || 0),
    last_error: String(p2b.last_error || ""),
    ready: Boolean(token && botId && publicId),
    tools_ready: Boolean(token && botId && publicId && baseUrl && secret),
    chat_ready: Boolean(p2b.enabled && token && botId && publicId),
  };
}

export function imageConfig(env, settings = null) {
  return (async () => {
    const current = settings || (await loadSettings(env));
    const chatProvider = current.provider || "openai";
    const image = current.image || {};
    const raw = String(image.provider || "").trim().toLowerCase();
    let provider = raw;
    if (raw === "none") provider = "";
    // Nano Banana (Gemini) is the default renderer: it composites several
    // product photos into one scene quickly and at a flat per-image price.
    // An explicit OpenAI/Custom choice is still honored.
    else if (!raw) provider = "gemini";
    if (!Object.prototype.hasOwnProperty.call(IMAGE_MODELS, provider)) provider = "";

    const model = String(image.model || "").trim() || IMAGE_MODELS[provider] || "";
    const baseUrl =
      String(image.base_url || "").trim() || IMAGE_BASE_URLS[provider] || "";

    let key = String(image.api_key || "").trim();
    const ownKey = Boolean(key);
    if (!key && provider && provider === chatProvider) {
      key = String(current.api_key || "").trim();
    }
    let keySource = key ? "settings" : "";
    if (!key) {
      for (const name of provider ? IMAGE_ENV_KEYS[provider] || [] : []) {
        if (env[name]) {
          key = String(env[name]);
          keySource = "environment";
          break;
        }
      }
    }

    return {
      choice: raw,
      provider,
      model,
      base_url: baseUrl.replace(/\/+$/, ""),
      key,
      key_source: keySource,
      own_key: ownKey,
      has_key: Boolean(key),
      ready: Boolean(provider && model && baseUrl && (key || provider === "custom")),
    };
  })();
}

export async function publicSettings(env, origin = "") {
  const settings = await loadSettings(env);
  const image = await imageConfig(env, settings);
  const p2b = await p2bConfig(env, settings);
  const limits = normalizeLimits(settings.limits);
  if (!env?._isOwner) {
    return {
      has_key: false,
      limits,
      image: {
        ready: Boolean(image.ready),
      },
      prompt2bot: {
        enabled: Boolean(p2b.enabled),
        chat_ready: Boolean(p2b.chat_ready),
        tools_ready: Boolean(p2b.tools_ready),
        public_id: p2b.public_id || "",
        bot_name: p2b.bot_name || "Stylist",
      },
    };
  }
  const envKey = (CHAT_ENV_KEYS[settings.provider] || ["ENSEMBLE_API_KEY"]).some(
    (name) => Boolean(env[name]),
  );
  const [waitlist, proIntent] = await Promise.all([
    loadWaitlist(env),
    loadProIntent(env),
  ]);
  const proSummary = proIntentSummary(proIntent);
  return {
    provider: settings.provider || "openai",
    model: settings.model || "",
    base_url: settings.base_url || "",
    has_key: Boolean(settings.api_key) || envKey,
    key_source: settings.api_key ? "settings" : envKey ? "environment" : "",
    limits,
    waitlist_count: waitlist.entries.length,
    pro_demand: {
      ...proSummary,
      waitlist_count: waitlist.entries.length,
    },
    image: {
      choice: image.choice,
      provider: image.provider,
      model: image.model,
      base_url: image.base_url,
      has_key: image.has_key,
      own_key: image.own_key,
      key_source: image.key_source,
      ready: image.ready,
      options: { ...IMAGE_MODELS },
    },
    prompt2bot: {
      enabled: p2b.enabled,
      has_token: Boolean(p2b.token),
      token_source: p2b.token_source,
      bot_id: p2b.bot_id,
      public_id: p2b.public_id,
      bot_name: p2b.bot_name,
      base_url: preferredBase(p2b.base_url, origin),
      has_webhook_secret: Boolean(p2b.webhook_secret),
      ready: p2b.ready,
      tools_ready: p2b.tools_ready,
      chat_ready: p2b.chat_ready,
      configured_at: p2b.configured_at,
      last_error: p2b.last_error,
    },
  };
}

export async function loadWardrobe(env) {
  const data = await doc(env, "wardrobe", { items: {} });
  if (!data || typeof data !== "object" || !data.items || typeof data.items !== "object") {
    return { items: {} };
  }
  if (Array.isArray(data.items)) return { items: {} };
  return data;
}

export async function saveWardrobe(env, wardrobe) {
  await putDoc(env, "wardrobe", wardrobe);
  return wardrobe;
}

export async function loadSaved(env) {
  const data = await doc(env, "saved", { item_ids: [] });
  if (!data || typeof data !== "object" || !Array.isArray(data.item_ids)) {
    return { item_ids: [] };
  }
  return { item_ids: [...new Set(data.item_ids.map(String))] };
}

export async function saveSaved(env, saved) {
  const itemIds = [...new Set((saved.item_ids || []).map(String))];
  const data = { item_ids: itemIds, updated_at: Math.floor(Date.now() / 1000) };
  await putDoc(env, "saved", data);
  return data;
}

const CATALOG_TTL_MS = 3 * 60 * 60 * 1000;
const CATALOG_MAX = 80;

// Search results are ephemeral, but the stylist often names a piece first and
// calls set_outfit afterwards. Keep the most recent results so set_outfit can
// import them into the wardrobe without asking the model for a second round trip.
export async function loadCatalog(env) {
  const data = await doc(env, "catalog", { items: {}, at: 0 });
  if (!data || typeof data !== "object" || !data.items || typeof data.items !== "object") {
    return { items: {}, at: 0 };
  }
  const at = Number(data.at || 0);
  if (!at || Date.now() - at > CATALOG_TTL_MS) return { items: {}, at: 0 };
  return { items: data.items, at };
}

export async function rememberCatalog(env, items) {
  const data = await loadCatalog(env);
  const next = { ...data.items };
  for (const item of items || []) {
    if (item && item.id && item.url) next[String(item.id)] = item;
  }
  const recent = Object.entries(next).slice(-CATALOG_MAX);
  const payload = { items: Object.fromEntries(recent), at: Date.now() };
  await putDoc(env, "catalog", payload);
  return payload;
}

export async function loadOutfit(env) {
  const data = await doc(env, "outfit", { item_ids: [], title: "", updated_at: 0 });
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { item_ids: [], title: "", updated_at: 0 };
  }
  if (!Array.isArray(data.item_ids)) data.item_ids = [];
  if (typeof data.title !== "string") data.title = "";
  return data;
}

export async function saveOutfit(env, outfit) {
  outfit.updated_at = Math.floor(Date.now() / 1000);
  await putDoc(env, "outfit", outfit);
  return outfit;
}

export async function loadLooks(env) {
  const data = await doc(env, "looks", { looks: [] });
  if (!data || typeof data !== "object" || !Array.isArray(data.looks)) {
    return { looks: [] };
  }
  const looks = [];
  for (const entry of data.looks) {
    if (!entry || typeof entry !== "object" || !entry.id || !Array.isArray(entry.item_ids)) {
      continue;
    }
    looks.push({
      id: String(entry.id),
      title: typeof entry.title === "string" ? entry.title : "",
      item_ids: entry.item_ids.map(String).filter(Boolean),
      created_at: Number(entry.created_at || 0) || 0,
      updated_at: Number(entry.updated_at || 0) || 0,
    });
  }
  return { looks };
}

export async function saveLooks(env, data) {
  const looks = Array.isArray(data?.looks) ? data.looks : [];
  await putDoc(env, "looks", { looks });
  return { looks };
}

export async function loadChat(env) {
  const data = await doc(env, "chat", { messages: [] });
  if (!data || typeof data !== "object" || !Array.isArray(data.messages)) {
    return { messages: [] };
  }
  return data;
}

export async function saveChat(env, messages) {
  const data = { messages: messages.slice(-80) };
  await putDoc(env, "chat", data);
  return data;
}

/* ---------------- outbound store-link clicks ----------------
 * Only aggregate counters plus product ids are kept (no IPs, user agents).
 */
export const CLICK_KINDS = ["shop", "cart"];

const count = (value) => {
  const n = Math.trunc(Number(value) || 0);
  return n > 0 ? n : 0;
};

const emptyClicks = () => ({
  total_clicks: 0,
  clicks_by_kind: Object.create(null),
  clicks_by_store: Object.create(null),
  clicks_by_day: Object.create(null),
  unique_items_clicked: 0,
  last_click_at: 0,
  items: Object.create(null),
});

export function clickStoreName(item, fallback = "") {
  const name = String(item?.vendor || item?.domain || "").trim() || String(fallback || "").trim();
  return name.slice(0, 80) || "unknown";
}

export async function loadClicks(env) {
  const data = await doc(env, "clicks", {});
  const clicks = emptyClicks();
  if (!data || typeof data !== "object" || Array.isArray(data)) return clicks;
  clicks.total_clicks = count(data.total_clicks);
  clicks.unique_items_clicked = count(data.unique_items_clicked);
  clicks.last_click_at = count(data.last_click_at);
  for (const key of ["clicks_by_kind", "clicks_by_store", "clicks_by_day", "items"]) {
    const value = data[key];
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    for (const [name, n] of Object.entries(value)) clicks[key][String(name)] = count(n);
  }
  if (Object.keys(clicks.items).length) {
    clicks.unique_items_clicked = Object.keys(clicks.items).length;
  }
  return clicks;
}

export function clicksSummary(clicks) {
  return {
    total_clicks: clicks.total_clicks,
    clicks_by_kind: clicks.clicks_by_kind,
    clicks_by_store: clicks.clicks_by_store,
    clicks_by_day: clicks.clicks_by_day,
    unique_items_clicked: clicks.unique_items_clicked,
    last_click_at: clicks.last_click_at,
  };
}

export async function recordClick(env, itemId, kind, storeName) {
  if (env?._skipMetrics) return null;
  const clicks = await loadClicks(env);
  const now = Math.floor(Date.now() / 1000);
  const day = new Date(now * 1000).toISOString().slice(0, 10);
  clicks.total_clicks += 1;
  clicks.clicks_by_kind[kind] = (clicks.clicks_by_kind[kind] || 0) + 1;
  clicks.clicks_by_store[storeName] = (clicks.clicks_by_store[storeName] || 0) + 1;
  clicks.clicks_by_day[day] = (clicks.clicks_by_day[day] || 0) + 1;
  clicks.clicks_by_day = pruneDailyMap(clicks.clicks_by_day);
  clicks.items[itemId] = (clicks.items[itemId] || 0) + 1;
  clicks.unique_items_clicked = Object.keys(clicks.items).length;
  clicks.last_click_at = now;
  await putDoc(env, "clicks", clicks);
  return clicks;
}

const DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAILY_KEYS = 90;

export function pruneDailyMap(raw, maxDays = MAX_DAILY_KEYS) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const keys = Object.keys(raw)
    .filter((k) => DAY_KEY_RE.test(k) && count(raw[k]) > 0)
    .sort();
  const kept = keys.length > maxDays ? keys.slice(-maxDays) : keys;
  for (const day of kept) {
    out[day] = count(raw[day]);
  }
  return out;
}

function cleanCountMap(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    const key = String(k || "").trim();
    const n = count(v);
    if (key && n > 0) out[key] = n;
  }
  return out;
}

const METRIC_FIELDS = new Set([
  "looks_saved_total",
  "renders_total",
  "visitor_sessions_total",
  "chats_total",
  "shares_total",
  "shared_views_total",
]);

const METRIC_DAILY_FIELD = {
  visitor_sessions_total: "sessions_by_day",
  renders_total: "renders_by_day",
  chats_total: "chats_by_day",
  looks_saved_total: "looks_by_day",
  shares_total: "shares_by_day",
  shared_views_total: "shared_views_by_day",
};

export async function loadMetricsMeta(env) {
  const data = await doc(env, "metrics_meta", {});
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return {
      looks_saved_total: 0,
      renders_total: 0,
      visitor_sessions_total: 0,
      chats_total: 0,
      shares_total: 0,
      shared_views_total: 0,
      sessions_by_day: {},
      renders_by_day: {},
      chats_by_day: {},
      looks_by_day: {},
      shares_by_day: {},
      shared_views_by_day: {},
      visitors_by_country: {},
      visitors_by_lang: {},
    };
  }
  return {
    looks_saved_total: count(data.looks_saved_total),
    renders_total: count(data.renders_total),
    visitor_sessions_total: count(data.visitor_sessions_total),
    chats_total: count(data.chats_total),
    shares_total: count(data.shares_total),
    shared_views_total: count(data.shared_views_total),
    sessions_by_day: pruneDailyMap(data.sessions_by_day),
    renders_by_day: pruneDailyMap(data.renders_by_day),
    chats_by_day: pruneDailyMap(data.chats_by_day),
    looks_by_day: pruneDailyMap(data.looks_by_day),
    shares_by_day: pruneDailyMap(data.shares_by_day),
    shared_views_by_day: pruneDailyMap(data.shared_views_by_day),
    visitors_by_country: cleanCountMap(data.visitors_by_country),
    visitors_by_lang: cleanCountMap(data.visitors_by_lang),
  };
}

export async function incrementMetric(env, field, opts = {}) {
  if (env?._skipMetrics) return null;
  if (!METRIC_FIELDS.has(field)) return null;
  const meta = await loadMetricsMeta(env);
  const now = Number(opts?.now) || Date.now();
  const day = utcDay(now);
  meta[field] = count(meta[field]) + 1;
  const dayField = METRIC_DAILY_FIELD[field];
  if (dayField) {
    meta[dayField][day] = count(meta[dayField][day]) + 1;
    meta[dayField] = pruneDailyMap(meta[dayField]);
  }
  if (field === "visitor_sessions_total") {
    const rawCountry = String(opts?.country ?? env?._geoCountry ?? "")
      .trim()
      .toUpperCase();
    const countryCode = /^[A-Z]{2}$/.test(rawCountry) ? rawCountry : "IL";
    meta.visitors_by_country[countryCode] = count(meta.visitors_by_country[countryCode]) + 1;
    const rawLang = String(opts?.lang || "").trim().toLowerCase();
    const langCode = rawLang === "he" ? "he" : "en";
    meta.visitors_by_lang[langCode] = count(meta.visitors_by_lang[langCode]) + 1;
  }
  await putDoc(env, "metrics_meta", meta);
  return meta;
}

function vendorKey(entry) {
  return `${normalizeCountry(entry?.country)}|${bareDomain(entry?.domain)}|${entry?.market || ""}`;
}
function cleanVendorList(data) {
  const clean = [];
  const seen = new Set();
  for (const vendor of data || []) {
    const entry = normalizeVendor(vendor);
    if (!entry) continue;
    const key = vendorKey(entry);
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push(entry);
  }
  return clean;
}

/**
 * Merge newly added registry default stores onto a saved vendor list without
 * losing custom stores or re-adding stores the user explicitly removed.
 */
export function mergeDefaultVendors(vendors, country = "IL", removed = []) {
  const clean = cleanVendorList(vendors);
  const removedSet = new Set(Array.isArray(removed) ? removed.map(String) : []);
  const seen = new Set(clean.map(vendorKey));
  const countries = new Set([normalizeCountry(country)]);
  for (const entry of clean) countries.add(normalizeCountry(entry.country));

  for (const code of countries) {
    for (const store of storesForCountry(code)) {
      const key = vendorKey(store);
      if (seen.has(key) || removedSet.has(key)) continue;
      seen.add(key);
      clean.push(store);
    }
  }
  return clean;
}

export async function loadVendors(env) {
  // No stored document yet means the list simply follows the profile's country.
  const profile = await loadProfile(env);
  const country = normalizeCountry(profile.country);
  const data = await doc(env, "vendors", null);
  const removed = await doc(env, "vendors_removed", []);
  if (!Array.isArray(data) || !data.length) {
    return mergeDefaultVendors([], country, removed);
  }
  const merged = mergeDefaultVendors(data, country, removed);
  return merged.length ? merged : storesForCountry(country);
}

/**
 * Called when the country changes. If the client has never customised their
 * shops the defaults follow the new country automatically; otherwise the new
 * country's registry stores are added alongside whatever is already there, so
 * switching back keeps earlier removals and additions intact.
 */
export async function seedCountryVendors(env, country) {
  const code = normalizeCountry(country);
  const data = await doc(env, "vendors", null);
  if (!Array.isArray(data) || !data.length) return storesForCountry(code);
  const removed = await doc(env, "vendors_removed", []);
  const clean = cleanVendorList(data);
  if (!clean.some((entry) => entry.country === code)) {
    const merged = mergeDefaultVendors(clean, code, removed);
    await saveVendors(env, merged);
    return merged;
  }
  return mergeDefaultVendors(clean, code, removed);
}

export async function saveVendors(env, vendors) {
  const profile = await loadProfile(env);
  const activeCountry = normalizeCountry(profile.country);
  const prevRaw = await doc(env, "vendors", null);
  const prevRemoved = await doc(env, "vendors_removed", []);
  const removed = new Set(Array.isArray(prevRemoved) ? prevRemoved.map(String) : []);
  const nextClean = cleanVendorList(vendors || []);
  const nextKeys = new Set(nextClean.map(vendorKey));

  const countries = new Set([activeCountry]);
  if (Array.isArray(prevRaw)) {
    for (const entry of cleanVendorList(prevRaw)) countries.add(entry.country);
  }
  for (const entry of nextClean) countries.add(entry.country);

  for (const code of countries) {
    for (const store of storesForCountry(code)) {
      const key = vendorKey(store);
      if (nextKeys.has(key)) removed.delete(key);
      else removed.add(key);
    }
  }

  await putDoc(env, "vendors_removed", [...removed]);
  await putDoc(env, "vendors", nextClean);
  return nextClean;
}

export async function outfitSignature(items) {
  const ids = items.map((item) => String(item.id || "")).sort();
  const raw = `v${RENDER_PROMPT_VERSION}|${ids.join("|")}`;
  const digest = await crypto.subtle.digest("SHA-1", encoder.encode(raw));
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function renderFor(env, items) {
  if (!items || !items.length) return null;
  const renders = await doc(env, "renders", {});
  const entry = renders[await outfitSignature(items)];
  if (!entry || !entry.file) return null;
  return entry;
}

export async function saveRender(env, items, entry) {
  const signature = await outfitSignature(items);
  const renders = await doc(env, "renders", {});
  renders[signature] = entry;
  const keys = Object.keys(renders);
  if (keys.length > 24) {
    // Saved looks keep their mannequin image even when the cache gets busy:
    // never evict a render that a saved look can jump back to.
    const protectedKeys = new Set();
    try {
      const saved = await loadLooks(env);
      for (const look of saved.looks) {
        protectedKeys.add(await outfitSignature(look.item_ids.map((id) => ({ id }))));
      }
    } catch {
      // fall through and prune normally
    }
    const removable = keys
      .filter((key) => !protectedKeys.has(key))
      .sort((a, b) => (renders[a].created_at || 0) - (renders[b].created_at || 0));
    let total = keys.length;
    for (const key of removable) {
      if (total <= 24) break;
      const old = renders[key];
      delete renders[key];
      total -= 1;
      if (old && old.file) {
        try {
          await env.CACHE.delete(renderCacheKey(env, old.file));
        } catch {
          // best effort
        }
      }
    }
  }
  await putDoc(env, "renders", renders);
  return entry;
}

/* ---------------- daily shopper quotas & tiers ----------------
 * Three counters per bucket ("render" | "chat") keyed by UTC YYYY-MM-DD with
 * 86400s TTL (KV primary, unscoped D1 kv fallback when !env.CACHE):
 *   - rl:<bucket>:sid:<sid>:<day>   (per-session tier cap)
 *   - rl:<bucket>:ip:<hash>:<day>   (per-IP tier cap, blocks cookie-clear bypass)
 *   - rl:<bucket>:global:<day>      (site-wide daily cap)
 * Owner sessions (env._isOwner) always bypass all daily limits.
 */
export const RATE_LIMIT_TTL = 86400;

export function utcDay(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

export function clientIp(request) {
  if (!request || !request.headers) return "";
  const cf = String(request.headers.get("CF-Connecting-IP") || "").trim();
  if (cf) return cf;
  const xff = String(request.headers.get("X-Forwarded-For") || "").trim();
  if (!xff) return "";
  return xff.split(",")[0].trim();
}

export async function hashIp(ip) {
  const cleaned = String(ip || "").trim().toLowerCase();
  if (!cleaned) return "";
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(cleaned));
  return [...new Uint8Array(digest)]
    .slice(0, 8)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function readRateCounter(env, key) {
  if (!key) return 0;
  if (env.CACHE) {
    try {
      const raw = await env.CACHE.get(key);
      return Number(raw || 0) || 0;
    } catch {
      return 0;
    }
  }
  try {
    const stored = await doc(env, key, null);
    if (!stored || typeof stored !== "object") return 0;
    if (stored.expires_at && Number(stored.expires_at) <= Math.floor(Date.now() / 1000)) {
      return 0;
    }
    return Number(stored.count || 0) || 0;
  } catch {
    return 0;
  }
}

async function writeRateCounter(env, key, value) {
  if (!key) return;
  const next = Math.max(0, Math.trunc(Number(value) || 0));
  if (env.CACHE) {
    try {
      await env.CACHE.put(key, String(next), { expirationTtl: RATE_LIMIT_TTL });
    } catch {
      // best effort
    }
    return;
  }
  try {
    await putDoc(env, key, {
      count: next,
      expires_at: Math.floor(Date.now() / 1000) + RATE_LIMIT_TTL,
    });
  } catch {
    // best effort
  }
}

export async function checkDailyQuota(env, bucket, { limits = null, profile = null, now = Date.now() } = {}) {
  const resolvedLimits = limits ? normalizeLimits(limits) : await loadLimits(env);
  const day = utcDay(now);
  const globalKey = `rl:${bucket}:global:${day}`;
  const isRender = bucket === "render";
  const globalLimit = isRender
    ? resolvedLimits.global_mannequins_per_day
    : resolvedLimits.global_messages_per_day;

  if (env?._isOwner) {
    const globalUsed = await readRateCounter(env, globalKey);
    return {
      allowed: true,
      unlimited: true,
      tier: "owner",
      reason: null,
      bucket,
      day,
      sidKey: "",
      ipKey: "",
      globalKey,
      sidUsed: 0,
      ipUsed: 0,
      userUsed: 0,
      globalUsed,
      userLimit: null,
      globalLimit,
      limits: resolvedLimits,
    };
  }

  const resolvedProfile = profile || (await loadProfile(env));
  const tier = isProTier(resolvedProfile?.tier) ? "pro" : "free";
  const userLimit = isRender
    ? tier === "pro"
      ? resolvedLimits.plus_mannequins_per_day
      : resolvedLimits.free_mannequins_per_day
    : tier === "pro"
      ? resolvedLimits.plus_messages_per_day
      : resolvedLimits.free_messages_per_day;

  const sid = String(env?._sid || "anon").trim() || "anon";
  const ipHash = String(env?._ipHash || "").trim();
  const sidKey = `rl:${bucket}:sid:${sid}:${day}`;
  const ipKey = ipHash ? `rl:${bucket}:ip:${ipHash}:${day}` : "";

  const [sidUsed, ipUsed, globalUsed] = await Promise.all([
    readRateCounter(env, sidKey),
    ipKey ? readRateCounter(env, ipKey) : Promise.resolve(0),
    readRateCounter(env, globalKey),
  ]);

  const userUsed = Math.max(sidUsed, ipUsed);
  let allowed = true;
  let reason = null;
  if (userUsed >= userLimit) {
    allowed = false;
    reason = "user_limit";
  } else if (globalUsed >= globalLimit) {
    allowed = false;
    reason = "global_limit";
  }

  return {
    allowed,
    unlimited: false,
    tier,
    reason,
    bucket,
    day,
    sidKey,
    ipKey,
    globalKey,
    sidUsed,
    ipUsed,
    userUsed,
    globalUsed,
    userLimit,
    globalLimit,
    limits: resolvedLimits,
  };
}

export async function bumpDailyQuota(env, check) {
  if (!check || check.unlimited || env?._isOwner) return;
  const writes = [];
  if (check.sidKey) writes.push(writeRateCounter(env, check.sidKey, (check.sidUsed || 0) + 1));
  if (check.ipKey) writes.push(writeRateCounter(env, check.ipKey, (check.ipUsed || 0) + 1));
  if (check.globalKey) writes.push(writeRateCounter(env, check.globalKey, (check.globalUsed || 0) + 1));
  await Promise.all(writes);
  if (check.bucket === "chat" && !env?._skipMetrics) {
    try {
      await incrementMetric(env, "chats_total");
    } catch {
      // best effort
    }
  }
}

export async function loadTodayUsage(env, { limits = null, now = Date.now() } = {}) {
  const resolvedLimits = limits ? normalizeLimits(limits) : await loadLimits(env);
  const day = utcDay(now);
  const [renders, chats] = await Promise.all([
    readRateCounter(env, `rl:render:global:${day}`),
    readRateCounter(env, `rl:chat:global:${day}`),
  ]);
  return {
    day,
    renders,
    renders_cap: resolvedLimits.global_mannequins_per_day,
    chats,
    chats_cap: resolvedLimits.global_messages_per_day,
  };
}

export async function quotaSnapshot(env, { profile = null, limits = null } = {}) {
  const resolvedLimits = limits ? normalizeLimits(limits) : await loadLimits(env);
  const resolvedProfile = env?._isOwner ? null : profile || (await loadProfile(env));
  const [renderCheck, chatCheck] = await Promise.all([
    checkDailyQuota(env, "render", { limits: resolvedLimits, profile: resolvedProfile }),
    checkDailyQuota(env, "chat", { limits: resolvedLimits, profile: resolvedProfile }),
  ]);
  const unlimited = Boolean(env?._isOwner);
  return {
    tier: unlimited ? "owner" : renderCheck.tier,
    unlimited,
    mannequins: {
      used: renderCheck.userUsed,
      limit: unlimited ? null : renderCheck.userLimit,
      remaining: unlimited ? null : Math.max(0, renderCheck.userLimit - renderCheck.userUsed),
      global_used: renderCheck.globalUsed,
      global_limit: renderCheck.globalLimit,
      global_remaining: Math.max(0, renderCheck.globalLimit - renderCheck.globalUsed),
    },
    messages: {
      used: chatCheck.userUsed,
      limit: unlimited ? null : chatCheck.userLimit,
      remaining: unlimited ? null : Math.max(0, chatCheck.userLimit - chatCheck.userUsed),
      global_used: chatCheck.globalUsed,
      global_limit: chatCheck.globalLimit,
      global_remaining: Math.max(0, chatCheck.globalLimit - chatCheck.globalUsed),
    },
    plans: {
      free: {
        mannequins_per_day: resolvedLimits.free_mannequins_per_day,
        messages_per_day: resolvedLimits.free_messages_per_day,
      },
      pro: {
        mannequins_per_day: resolvedLimits.plus_mannequins_per_day,
        messages_per_day: resolvedLimits.plus_messages_per_day,
        price_ils: resolvedLimits.plus_price_ils,
        price_usd: resolvedLimits.plus_price_usd,
      },
      plus: {
        mannequins_per_day: resolvedLimits.plus_mannequins_per_day,
        messages_per_day: resolvedLimits.plus_messages_per_day,
        price_ils: resolvedLimits.plus_price_ils,
        price_usd: resolvedLimits.plus_price_usd,
      },
    },
  };
}

export function limitExceededMessage(check, lang = "en") {
  const isHe = String(lang || "").toLowerCase() === "he";
  if (!check) {
    return isHe
      ? "הגעת למכסה היומית. ניפגש שוב מחר."
      : "Daily limit reached. Try again tomorrow.";
  }
  const isRender = check.bucket === "render";
  if (check.reason === "global_limit") {
    if (isRender) {
      return isHe
        ? `מכסת הדמיות הלוק היומית בסטודיו (${check.globalLimit} ביום) התמלאה להיום. נסו שוב מחר.`
        : `Today's site-wide mannequin preview limit (${check.globalLimit} per day) has been reached. Try again tomorrow.`;
    }
    return isHe
      ? `מכסת הודעות הסטיילינג היומית באתר (${check.globalLimit} ביום) התמלאה להיום. נסו שוב מחר.`
      : `Today's site-wide stylist message limit (${check.globalLimit} per day) has been reached. Try again tomorrow.`;
  }
  const isPro = isProTier(check.tier);
  const planName = isPro ? "Pro" : "Free";
  if (isRender) {
    if (isPro) {
      return isHe
        ? `ניצלת את מכסת הדמיות הלוק להיום (${check.userLimit} ביום בתוכנית ${planName}). ניפגש שוב מחר.`
        : `Daily mannequin preview limit reached (${check.userLimit} per day on ${planName}). Try again tomorrow.`;
    }
    return isHe
      ? `ניצלת את מכסת הדמיות הלוק להיום (${check.userLimit} ביום בתוכנית ${planName}). אפשר לשדרג ל-Ensemble Pro לעוד הדמיות ביום, או לחזור מחר.`
      : `Daily mannequin preview limit reached (${check.userLimit} per day on ${planName}). Upgrade to Ensemble Pro for more daily previews, or try again tomorrow.`;
  }
  if (isPro) {
    return isHe
      ? `ניצלת את מכסת הודעות הסטיילינג להיום (${check.userLimit} הודעות ביום בתוכנית ${planName}). ניפגש שוב מחר.`
      : `Daily stylist chat limit reached (${check.userLimit} messages per day on ${planName}). Try again tomorrow.`;
  }
  return isHe
    ? `ניצלת את מכסת הודעות הסטיילינג להיום (${check.userLimit} הודעות ביום בתוכנית ${planName}). אפשר לשדרג ל-Ensemble Pro לעוד הודעות ביום, או לחזור מחר.`
    : `Daily stylist chat limit reached (${check.userLimit} messages per day on ${planName}). Upgrade to Ensemble Pro for more daily messages, or try again tomorrow.`;
}

/* ---------------- Pro demand metrics (unscoped D1 kv) ---------------- */
const PRO_INTENT_KEY = "metrics:pro_intent";

const emptyProIntent = () => ({
  total_clicks: 0,
  unique_sessions: Object.create(null),
  clicks_by_day: Object.create(null),
  clicks_by_source: Object.create(null),
  clicks_by_country: Object.create(null),
  activations_total: 0,
  activations_by_day: Object.create(null),
  activated_sessions: Object.create(null),
  last_click_at: 0,
  last_activation_at: 0,
});

export async function loadProIntent(env) {
  const data = await doc(env, PRO_INTENT_KEY, {});
  const out = emptyProIntent();
  if (!data || typeof data !== "object" || Array.isArray(data)) return out;
  out.total_clicks = count(data.total_clicks);
  out.activations_total = count(data.activations_total);
  out.last_click_at = count(data.last_click_at);
  out.last_activation_at = count(data.last_activation_at);
  for (const key of [
    "unique_sessions",
    "clicks_by_day",
    "clicks_by_source",
    "clicks_by_country",
    "activations_by_day",
    "activated_sessions",
  ]) {
    const map = data[key];
    if (!map || typeof map !== "object" || Array.isArray(map)) continue;
    for (const [k, v] of Object.entries(map)) {
      const n = count(v);
      if (n > 0) out[key][String(k)] = n;
    }
  }
  out.clicks_by_day = pruneDailyMap(out.clicks_by_day);
  out.activations_by_day = pruneDailyMap(out.activations_by_day);
  const activatedUnique = Object.keys(out.activated_sessions).length;
  if (activatedUnique > out.activations_total) {
    out.activations_total = activatedUnique;
  }
  return out;
}

export function proIntentSummary(data) {
  const safe = data || emptyProIntent();
  return {
    pro_clicks_total: count(safe.total_clicks),
    pro_clicks_unique: Object.keys(safe.unique_sessions || {}).length,
    pro_clicks_by_day: pruneDailyMap(safe.clicks_by_day),
    pro_activations_total: count(safe.activations_total),
    pro_activations_by_day: pruneDailyMap(safe.activations_by_day),
  };
}

export async function recordProIntent(env, { source = "plans_modal", country = "IL", now = Date.now() } = {}) {
  const data = await loadProIntent(env);
  const ts = Math.floor(now / 1000);
  const day = utcDay(now);
  const sid = String(env?._sid || (env?._isOwner ? "owner" : "anon")).trim() || "anon";
  const cleanSource = String(source || "plans_modal").trim().slice(0, 40) || "plans_modal";
  const cleanCountry = normalizeCountry(country || "IL");
  const isNewUnique = !Object.prototype.hasOwnProperty.call(data.unique_sessions, sid);
  data.total_clicks += 1;
  data.unique_sessions[sid] = (data.unique_sessions[sid] || 0) + 1;
  data.clicks_by_day[day] = (data.clicks_by_day[day] || 0) + 1;
  data.clicks_by_day = pruneDailyMap(data.clicks_by_day);
  data.clicks_by_source[cleanSource] = (data.clicks_by_source[cleanSource] || 0) + 1;
  data.clicks_by_country[cleanCountry] = (data.clicks_by_country[cleanCountry] || 0) + 1;
  data.last_click_at = ts;
  await putDoc(env, PRO_INTENT_KEY, data);
  return { ...data, is_new_unique: isNewUnique };
}

export async function recordProActivation(env, { now = Date.now() } = {}) {
  const data = await loadProIntent(env);
  const ts = Math.floor(now / 1000);
  const day = utcDay(now);
  const sid = String(env?._sid || (env?._isOwner ? "owner" : "anon")).trim() || "anon";
  const isNewActivation = !data.activated_sessions[sid];
  if (isNewActivation) {
    data.activated_sessions[sid] = ts || 1;
    data.activations_total += 1;
    data.activations_by_day[day] = (data.activations_by_day[day] || 0) + 1;
    data.activations_by_day = pruneDailyMap(data.activations_by_day);
  }
  data.last_activation_at = ts;
  await putDoc(env, PRO_INTENT_KEY, data);
  return { ...data, is_new_activation: isNewActivation };
}

/* ---------------- Pro waitlist (unscoped D1 kv; keeps legacy waitlist:plus key) ---------------- */
const WAITLIST_KEY = "waitlist:plus";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function isValidEmail(value) {
  const cleaned = String(value || "").trim();
  return cleaned.length >= 5 && cleaned.length <= 254 && EMAIL_RE.test(cleaned);
}

export async function loadWaitlist(env) {
  const data = await doc(env, WAITLIST_KEY, { entries: [] });
  if (!data || typeof data !== "object" || !Array.isArray(data.entries)) {
    return { entries: [] };
  }
  const entries = [];
  for (const row of data.entries) {
    if (!row || typeof row !== "object" || !row.email) continue;
    entries.push({
      email: String(row.email).trim().toLowerCase(),
      country: normalizeCountry(row.country || "IL"),
      created_at: Number(row.created_at || 0) || 0,
      source: String(row.source || "plans_modal").slice(0, 40),
    });
  }
  return { entries };
}

export async function addWaitlistEntry(env, { email, country = "IL", source = "plans_modal" } = {}) {
  const normalized = String(email || "").trim().toLowerCase();
  if (!isValidEmail(normalized)) {
    const err = new Error("Enter a valid email address.");
    err.status = 400;
    throw err;
  }
  const data = await loadWaitlist(env);
  if (data.entries.some((entry) => entry.email === normalized)) {
    return { ok: true, already_joined: true, count: data.entries.length };
  }
  data.entries.push({
    email: normalized,
    country: normalizeCountry(country || "IL"),
    created_at: Math.floor(Date.now() / 1000),
    source: String(source || "plans_modal").trim().slice(0, 40) || "plans_modal",
  });
  await putDoc(env, WAITLIST_KEY, data);
  return { ok: true, already_joined: false, count: data.entries.length };
}

/* ---------------- public shared outfits (unscoped D1 kv) ----------------
 * Only sanitized public product snapshots are ever written here.
 * NEVER store user measurements, sizes, email, session IDs, or private board data.
 */
export const SHARE_ID_RE = /^[A-Za-z0-9_-]{6,20}$/;
const SHARE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

export function generateShareId(length = 9) {
  const size = Math.max(8, Math.min(12, Math.trunc(Number(length) || 9)));
  const bytes = new Uint8Array(size * 2);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < bytes.length && out.length < size; i += 1) {
    // Reject values >= 248 (62 * 4) to avoid modulo bias
    if (bytes[i] >= 248) continue;
    out += SHARE_ALPHABET[bytes[i] % SHARE_ALPHABET.length];
  }
  while (out.length < size) {
    const extra = new Uint8Array(4);
    crypto.getRandomValues(extra);
    for (let i = 0; i < extra.length && out.length < size; i += 1) {
      if (extra[i] < 248) out += SHARE_ALPHABET[extra[i] % SHARE_ALPHABET.length];
    }
  }
  return out;
}

export function shareKey(id) {
  return `share:${String(id || "").trim()}`;
}

export function shareMediaKey(id) {
  return `share_media:${String(id || "").trim()}`;
}

export async function loadSharedLook(env, id) {
  const cleanId = String(id || "").trim();
  if (!SHARE_ID_RE.test(cleanId)) return null;
  const data = await doc(env, shareKey(cleanId), null);
  if (!data || typeof data !== "object" || Array.isArray(data) || !Array.isArray(data.items)) {
    return null;
  }
  return data;
}

export async function saveSharedLook(env, snapshot) {
  const cleanId = String(snapshot?.id || "").trim();
  if (!SHARE_ID_RE.test(cleanId)) {
    throw new Error("Invalid share id.");
  }
  await putDoc(env, shareKey(cleanId), snapshot);
  return snapshot;
}
