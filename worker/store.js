import { decrypt, encrypt } from "./crypto.js";

export const DEFAULT_PROFILE = {
  name: "",
  unit: "cm",
  gender: "neutral",
  height_cm: 165,
  bust_cm: 86,
  waist_cm: 68,
  hips_cm: 94,
  inseam_cm: 76,
  shoulder_cm: 38,
  underbust_cm: 74,
  fit: "regular",
  country: "IL",
  budget: 150,
  currency: "USD",
  style_notes: "",
  avoid: "",
};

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
 *   platform "shein" | "hm" | "shopify" | "shopify_html"
 * H&M needs market + locale because the Israeli and US storefronts share
 * www2.hm.com. Fox and Renuar are Israeli Shopify shops whose suggest endpoint
 * is closed (HTTP 417), so they use the storefront search page ("shopify_html")
 * and are queried with a Hebrew translation of the search terms ("lang": "he").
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
      { name: "Edikted", domain: "edikted.com", currency: "USD", platform: "shopify" },
      { name: "Motel Rocks", domain: "motelrocks.com", currency: "GBP", platform: "shopify" },
      { name: "Brandy Melville", domain: "brandymelvilleusa.com", currency: "USD", platform: "shopify" },
      { name: "Allbirds", domain: "allbirds.com", currency: "USD", platform: "shopify" },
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
  if (vendor.locale !== undefined) entry.locale = String(vendor.locale || "");
  else if (reg && reg.locale !== undefined) entry.locale = String(reg.locale || "");
  const lang = vendor.lang || reg?.lang;
  if (lang) entry.lang = String(lang);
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

export async function doc(env, key, fallback) {
  try {
    const row = await env.DB.prepare("SELECT value FROM kv WHERE key = ?1")
      .bind(key)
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
    .bind(key, JSON.stringify(value), Math.floor(Date.now() / 1000))
    .run();
  return value;
}

export async function loadProfile(env) {
  const profile = clone(DEFAULT_PROFILE);
  const stored = await doc(env, "profile", {});
  if (stored && typeof stored === "object" && !Array.isArray(stored)) {
    for (const [key, value] of Object.entries(stored)) {
      if (Object.prototype.hasOwnProperty.call(DEFAULT_PROFILE, key) || key === "updated_at") {
        profile[key] = value;
      }
    }
  }
  profile.country = normalizeCountry(profile.country);
  return profile;
}

export async function saveProfile(env, patch) {
  const profile = await loadProfile(env);
  const previousCountry = normalizeCountry(profile.country);
  for (const [key, value] of Object.entries(patch || {})) {
    if (!Object.prototype.hasOwnProperty.call(DEFAULT_PROFILE, key)) continue;
    profile[key] = key === "country" ? normalizeCountry(value, previousCountry) : value;
  }
  profile.updated_at = Math.floor(Date.now() / 1000);
  await putDoc(env, "profile", profile);
  if (profile.country !== previousCountry) {
    await seedCountryVendors(env, profile.country);
  }
  return profile;
}

export async function loadSettings(env) {
  const settings = clone(DEFAULT_SETTINGS);
  const stored = await doc(env, "settings", {});
  if (stored && typeof stored === "object" && !Array.isArray(stored)) {
    const rest = { ...stored };
    delete rest.image;
    delete rest.prompt2bot;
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
  const envKey = (CHAT_ENV_KEYS[settings.provider] || ["ENSEMBLE_API_KEY"]).some(
    (name) => Boolean(env[name]),
  );
  return {
    provider: settings.provider || "openai",
    model: settings.model || "",
    base_url: settings.base_url || "",
    has_key: Boolean(settings.api_key) || envKey,
    key_source: settings.api_key ? "settings" : envKey ? "environment" : "",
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
  const clicks = await loadClicks(env);
  const now = Math.floor(Date.now() / 1000);
  const day = new Date(now * 1000).toISOString().slice(0, 10);
  clicks.total_clicks += 1;
  clicks.clicks_by_kind[kind] = (clicks.clicks_by_kind[kind] || 0) + 1;
  clicks.clicks_by_store[storeName] = (clicks.clicks_by_store[storeName] || 0) + 1;
  clicks.clicks_by_day[day] = (clicks.clicks_by_day[day] || 0) + 1;
  clicks.items[itemId] = (clicks.items[itemId] || 0) + 1;
  clicks.unique_items_clicked = Object.keys(clicks.items).length;
  clicks.last_click_at = now;
  await putDoc(env, "clicks", clicks);
  return clicks;
}

function cleanVendorList(data) {
  const clean = [];
  const seen = new Set();
  for (const vendor of data) {
    const entry = normalizeVendor(vendor);
    if (!entry) continue;
    const key = `${entry.country}|${entry.domain}|${entry.market || ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push(entry);
  }
  return clean;
}

export async function loadVendors(env) {
  // No stored document yet means the list simply follows the profile's country.
  const profile = await loadProfile(env);
  const country = normalizeCountry(profile.country);
  const data = await doc(env, "vendors", null);
  if (!Array.isArray(data) || !data.length) return storesForCountry(country);
  const clean = cleanVendorList(data);
  return clean.length ? clean : storesForCountry(country);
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
  const clean = cleanVendorList(data);
  if (!clean.some((entry) => entry.country === code)) {
    const seen = new Set(clean.map((entry) => `${entry.country}|${entry.domain}|${entry.market || ""}`));
    for (const store of storesForCountry(code)) {
      const key = `${store.country}|${store.domain}|${store.market || ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      clean.push(store);
    }
    await saveVendors(env, clean);
  }
  return clean;
}

export async function saveVendors(env, vendors) {
  await putDoc(env, "vendors", cleanVendorList(vendors || []));
  return vendors;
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
          await env.CACHE.delete(`render:${old.file}`);
        } catch {
          // best effort
        }
      }
    }
  }
  await putDoc(env, "renders", renders);
  return entry;
}
