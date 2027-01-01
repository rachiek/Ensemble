import {
  USER_COOKIE,
  USER_COOKIE_MAX_AGE,
  loadAuthStats,
  loginUser,
  loginWithGoogle,
  migrateGuestToAccount,
  registerUser,
  resolveUserSession,
  revokeUserSession,
} from "./auth.js";
import { hmacHex, timingSafeEqual } from "./crypto.js";
import {
  reportRuntimeError,
  resetErrorAlertCooldowns,
  shouldIgnoreClientError,
} from "./error-reporter.js";
import { fail, json, readJson, fetchWithTimeout } from "./http.js";
import { convert } from "./money.js";
import { generate, RenderError, serveRender } from "./render.js";
import { recommend, summarizeSizes } from "./sizing.js";
import { looksPayload, outfitPayload, savedPayload, wardrobePayload } from "./state.js";
import {
  AVERAGE_MEASUREMENTS,
  CLICK_KINDS,
  COUNTRIES,
  COUNTRY_OPTIONS,
  COUNTRY_STORES,
  DEFAULT_PROFILE,
  IMAGE_MODELS,
  SHARE_ID_RE,
  addWaitlistEntry,
  bumpDailyQuota,
  checkDailyQuota,
  clickStoreName,
  clicksSummary,
  clientIp,
  doc,
  generateShareId,
  hashIp,
  incrementMetric,
  initGuestProfile,
  isValidEmail,
  limitExceededMessage,
  loadChat,
  loadClicks,
  loadLimits,
  loadLooks,
  loadMetricsMeta,
  loadOutfit,
  loadProIntent,
  loadProfile,
  loadSaved,
  loadSharedLook,
  loadTodayUsage,
  loadVendors,
  loadWaitlist,
  loadWardrobe,
  normalizeCountry,
  normalizeLanguage,
  normalizeVendor,
  proIntentSummary,
  publicSettings,
  quotaSnapshot,
  recordClick,
  recordProActivation,
  recordProIntent,
  registryStore,
  renderCacheKey,
  renderFor,
  saveChat,
  saveLooks,
  saveOutfit,
  saveProfile,
  saveSaved,
  saveSettings,
  saveSharedLook,
  saveVendors,
  saveWardrobe,
  setShopperTier,
  shareMediaKey,
  vendorsForCountry,
} from "./store.js";
import * as cart from "./cart.js";
import { OCCASION_PATHS, getOccasionPage, renderOccasionPage } from "./occasions.js";
import * as p2b from "./prompt2bot.js";
import * as stylist from "./stylist.js";
import * as vendors from "./vendors.js";

const DEFAULT_MODELS = {
  openai: "gpt-4.1-mini",
  anthropic: "claude-sonnet-4-5",
  openrouter: "openai/gpt-4.1-mini",
  gemini: "gemini-2.5-flash",
  custom: "",
};

const IMAGE_CACHE_SECONDS = 604800;
const VISITOR_COOKIE = "ens_sid";
const VISITOR_COOKIE_MAX_AGE = 31536000;
const OWNER_COOKIE = "ens_owner";
const OWNER_COOKIE_MAX_AGE = 2592000;
const MONITOR_COOKIE = "ens_monitor";
const MONITOR_COOKIE_MAX_AGE = 600;

const ROBOTS_TXT = [
  "User-agent: *",
  "Allow: /",
  "Disallow: /api/",
  "Sitemap: https://styledbyensemble.com/sitemap.xml",
  "",
].join("\n");

const SITEMAP_LASTMOD = "2027-01-01";

const SITEMAP_XML = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  "  <url>",
  "    <loc>https://styledbyensemble.com/</loc>",
  `    <lastmod>${SITEMAP_LASTMOD}</lastmod>`,
  "    <changefreq>weekly</changefreq>",
  "    <priority>1.0</priority>",
  "  </url>",
  ...OCCASION_PATHS.flatMap((occasionPath) => [
    "  <url>",
    `    <loc>https://styledbyensemble.com${occasionPath}</loc>`,
    `    <lastmod>${SITEMAP_LASTMOD}</lastmod>`,
    "    <changefreq>weekly</changefreq>",
    "    <priority>0.8</priority>",
    "  </url>",
  ]),
  "</urlset>",
  "",
].join("\n");

const OWNER_ONLY_POST_PATHS = new Set([
  "/api/settings",
  "/api/settings/test",
  "/api/p2b/provision",
  "/api/p2b/refresh",
  "/api/p2b/disconnect",
  "/api/p2b/reset",
]);

const BOT_USER_AGENT_RE =
  /bot|crawl|spider|slurp|curl|wget|python|httpie|headless|phantom|playwright|puppeteer|selenium|lighthouse|pagespeed|uptime|monitor|pingdom|datadog|newrelic|statuscake|cloudflare|facebookexternalhit|facebot|twitterbot|whatsapp|telegrambot|slackbot|discordbot|linkedinbot|pinterest|go-http-client|undici|node-fetch|axios|scrapy|gptbot|claudebot|oai-searchbot|perplexitybot|bytespider|ahrefs|semrush|mj12bot|dotbot|bingpreview|applebot|yandex|baiduspider|duckduckbot|petalbot|censys|zgrab|masscan|nmap|nikto|sqlmap/i;

export function isBotUserAgent(ua) {
  const value = String(ua || "").trim();
  if (!value) return false;
  return BOT_USER_AGENT_RE.test(value);
}

export function isSyntheticRequest(request, url = null, cookies = null) {
  const ua = String(request?.headers?.get("User-Agent") || "").trim();
  if (!ua || isBotUserAgent(ua)) return true;
  const syntheticHeader = String(request?.headers?.get("X-Ensemble-Synthetic") || "")
    .trim()
    .toLowerCase();
  if (syntheticHeader === "1" || syntheticHeader === "true") return true;
  const parsedUrl = url || new URL(request.url);
  const monitorParam = String(parsedUrl.searchParams.get("__monitor") || "")
    .trim()
    .toLowerCase();
  if (monitorParam === "1" || monitorParam === "true") return true;
  const parsedCookies = cookies || parseCookies(request);
  if (String(parsedCookies[MONITOR_COOKIE] || "").trim() === "1") return true;
  return false;
}

const noContent = () => new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
const CLIENT_ERROR_MAX_BYTES = 8192;

export { reportRuntimeError, resetErrorAlertCooldowns };

function isSameOriginClientReport(request, url) {
  const expectedHost = String(url?.host || "").toLowerCase();
  if (!expectedHost) return false;
  const originHeader = String(request.headers.get("Origin") || "").trim();
  if (originHeader) {
    try {
      return new URL(originHeader).host.toLowerCase() === expectedHost;
    } catch {
      return false;
    }
  }
  const refererHeader = String(request.headers.get("Referer") || "").trim();
  if (refererHeader) {
    try {
      return new URL(refererHeader).host.toLowerCase() === expectedHost;
    } catch {
      return false;
    }
  }
  return false;
}

async function handleClientError(env, request, url, ctx) {
  try {
    if (isSyntheticRequest(request, url)) return noContent();
    if (!isSameOriginClientReport(request, url)) return noContent();

    const contentLength = Number(request.headers.get("Content-Length") || 0);
    if (Number.isFinite(contentLength) && contentLength > CLIENT_ERROR_MAX_BYTES) {
      return noContent();
    }

    const rawText = await request.text();
    if (!rawText || new TextEncoder().encode(rawText).byteLength > CLIENT_ERROR_MAX_BYTES) {
      return noContent();
    }

    let body;
    try {
      body = JSON.parse(rawText);
    } catch {
      return noContent();
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return noContent();
    }
    if (shouldIgnoreClientError(body)) {
      return noContent();
    }

    reportRuntimeError(env, ctx, {
      event: "frontend_exception",
      source: "browser",
      route: body.route || body.pathname || "/",
      method: "CLIENT",
      error_name: body.error_name || body.name || "Error",
      message: body.message,
      stack: body.stack || "",
      filename: body.filename || "",
      lineno: body.lineno,
      colno: body.colno,
      country: String(request.cf?.country || "").trim().toUpperCase(),
    });
  } catch {
    // Always swallow malformed/unexpected client error payloads cleanly.
  }
  return noContent();
}

export function notifyDeclareWebhook(env, ctx, payload) {
  const url = String(env?.DECLARE_WEBHOOK_URL || "").trim();
  if (!url) return;
  const safePayload = {};
  for (const [key, value] of Object.entries(payload || {})) {
    const lower = key.toLowerCase();
    if (lower === "email" || lower === "password" || lower === "password_hash") continue;
    safePayload[key] = value;
  }
  const task = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "ensemble-worker",
        },
        body: JSON.stringify(safePayload),
        signal: controller.signal,
      });
    } catch {
      // Never slow down or fail shopper requests on webhook hiccups
    } finally {
      clearTimeout(timer);
    }
  })();
  if (ctx && typeof ctx.waitUntil === "function") {
    ctx.waitUntil(task);
  }
}

async function loadMetricsBundle(env) {
  const [clicks, meta, proIntent, waitlist, authStats, limits] = await Promise.all([
    loadClicks(env),
    loadMetricsMeta(env),
    loadProIntent(env),
    loadWaitlist(env),
    loadAuthStats(env),
    loadLimits(env),
  ]);
  const today = await loadTodayUsage(env, { limits });
  const proSummary = proIntentSummary(proIntent);
  const metrics = {
    ...clicksSummary(clicks),
    looks_saved_total: meta.looks_saved_total,
    renders_total: meta.renders_total,
    chats_total: meta.chats_total,
    visitor_sessions_total: meta.visitor_sessions_total,
    shares_total: meta.shares_total,
    shared_views_total: meta.shared_views_total,
    sessions_by_day: meta.sessions_by_day,
    renders_by_day: meta.renders_by_day,
    chats_by_day: meta.chats_by_day,
    looks_by_day: meta.looks_by_day,
    shares_by_day: meta.shares_by_day,
    shared_views_by_day: meta.shared_views_by_day,
    visitors_by_country: meta.visitors_by_country,
    visitors_by_lang: meta.visitors_by_lang,
    stores_count: COUNTRIES.IL.stores.length,
    pro_clicks_total: proSummary.pro_clicks_total,
    pro_clicks_unique: proSummary.pro_clicks_unique,
    pro_clicks_by_day: proSummary.pro_clicks_by_day,
    pro_activations_total: proSummary.pro_activations_total,
    pro_activations_by_day: proSummary.pro_activations_by_day,
    pro_waitlist_count: waitlist.entries.length,
    accounts_total: authStats.total,
    accounts_by_day: authStats.by_day,
    today,
  };
  return { metrics, clicks, waitlist, limits };
}

function originOf(request) {
  try {
    return new URL(request.url).origin;
  } catch {
    return "";
  }
}

const SHARE_CURRENCY_SYMBOLS = {
  ILS: "₪",
  USD: "$",
  EUR: "€",
  GBP: "£",
  CAD: "C$",
  AUD: "A$",
};

const SHARE_CATEGORIES = new Set([
  "top",
  "bottom",
  "dress",
  "outerwear",
  "shoes",
  "bag",
  "accessory",
  "other",
]);

function escapeHtmlAttr(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatShareMoney(amount, currency = "ILS") {
  const code = String(currency || "ILS").trim().toUpperCase();
  const sym = SHARE_CURRENCY_SYMBOLS[code] || "₪";
  const rounded = Math.round((Number(amount) || 0) * 100) / 100;
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
  return `${sym}${text}`;
}

function sanitizeShareImageUrl(raw, fallback = "") {
  for (const candidate of [raw, fallback]) {
    const str = String(candidate || "").trim();
    if (!str) continue;
    if (str.startsWith("/api/image?u=") || /^https?:\/\//i.test(str)) {
      return str.slice(0, 1200);
    }
  }
  return "";
}

function sanitizeShareProductUrl(raw) {
  const str = String(raw || "").trim();
  if (!/^https?:\/\//i.test(str)) return "";
  return str.slice(0, 1500);
}

function sanitizeSharedItem(item, price, currency, env) {
  if (!item || typeof item !== "object") return null;
  const title = String(item.title || "").replace(/\s+/g, " ").trim().slice(0, 160);
  const rawProductUrl = sanitizeShareProductUrl(item.product_url || item.url);
  if (!title || !rawProductUrl) return null;
  const domain = String(item.domain || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .split("/")[0]
    .replace(/^www\./, "")
    .slice(0, 100);
  const vendor = String(item.vendor || domain || "").replace(/\s+/g, " ").trim().slice(0, 80);
  const productUrl = env ? cart.wrapAffiliateUrl(rawProductUrl, domain, env) : rawProductUrl;
  const rawCategory = String(item.category || "other").trim().toLowerCase();
  const category = SHARE_CATEGORIES.has(rawCategory) ? rawCategory : "other";
  const rawColor =
    typeof item.color === "string" && item.color.trim()
      ? item.color.trim()
      : Array.isArray(item.colors) && item.colors[0]
        ? String(item.colors[0]?.name || item.colors[0] || "").trim()
        : "";
  const color = rawColor.replace(/\s+/g, " ").slice(0, 40);
  const roundedPrice = Math.max(0, Math.round((Number(price) || 0) * 100) / 100);
  const out = {
    title,
    vendor,
    ...(domain ? { domain } : {}),
    price: roundedPrice,
    currency: String(currency || "ILS").trim().toUpperCase().slice(0, 8) || "ILS",
    image_url: sanitizeShareImageUrl(item.image_url || item.image, item.remote_image),
    product_url: productUrl,
    category,
  };
  if (color) out.color = color;
  return out;
}

export function sanitizeSharedSnapshot(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const id = String(raw.id || "").trim();
  if (!SHARE_ID_RE.test(id)) return null;
  const country = normalizeCountry(raw.country, "IL");
  const currency =
    String(raw.currency || (country === "US" ? "USD" : "ILS"))
      .trim()
      .toUpperCase()
      .slice(0, 8) || "ILS";
  const items = [];
  for (const entry of Array.isArray(raw.items) ? raw.items.slice(0, 8) : []) {
    const clean = sanitizeSharedItem(entry, entry?.price, entry?.currency || currency, null);
    if (clean) items.push(clean);
  }
  if (!items.length) return null;
  const total = Math.round(items.reduce((sum, item) => sum + Number(item.price || 0), 0) * 100) / 100;
  const rawRenderUrl = String(raw.render_url || "").trim();
  const renderUrl = rawRenderUrl === `/api/share/${id}/image` ? rawRenderUrl : "";
  return {
    id,
    title: String(raw.title || "").replace(/\s+/g, " ").trim().slice(0, 80),
    currency,
    country,
    total,
    items,
    ...(renderUrl ? { render_url: renderUrl } : {}),
    created_at: Math.max(0, Math.trunc(Number(raw.created_at) || 0)),
  };
}

function absoluteShareImageUrl(imagePath, origin) {
  const clean = String(imagePath || "").trim();
  if (!clean) return "";
  if (/^https?:\/\//i.test(clean)) return clean;
  if (clean.startsWith("/") && origin) return `${origin}${clean}`;
  return "";
}

export function renderSharedLookHtml(baseHtml, share, origin = "") {
  const html = String(baseHtml || "<!DOCTYPE html><html><head><title>Ensemble</title></head><body></body></html>");
  const cleanOrigin = String(origin || "").trim().replace(/\/+$/, "");
  const cleanShare = share ? sanitizeSharedSnapshot(share) : null;

  let pageTitle = "Ensemble — AI Stylist";
  let description = "Shop the look or style your own outfit on Ensemble.";
  let ogUrl = cleanOrigin ? `${cleanOrigin}/` : "/";
  let ogImage = "";

  if (cleanShare) {
    const count = cleanShare.items.length;
    const countLabel = count === 1 ? "1 item" : `${count} items`;
    const priceLabel = formatShareMoney(cleanShare.total, cleanShare.currency);
    const lookName = cleanShare.title || "Styled Outfit";
    pageTitle = `${lookName} · ${priceLabel} (${countLabel}) — Ensemble`;

    const stores = [];
    for (const item of cleanShare.items) {
      const name = String(item.vendor || "").trim();
      if (name && !stores.includes(name)) stores.push(name);
      if (stores.length >= 4) break;
    }
    description = stores.length
      ? `${stores.join(", ")} — Shop the look or style your own outfit on Ensemble`
      : "Shop the look or style your own outfit on Ensemble";

    ogUrl = cleanOrigin ? `${cleanOrigin}/look/${cleanShare.id}` : `/look/${cleanShare.id}`;
    ogImage =
      absoluteShareImageUrl(cleanShare.render_url, cleanOrigin) ||
      absoluteShareImageUrl(cleanShare.items.find((it) => it.image_url)?.image_url || "", cleanOrigin);
  }

  const metaLines = [
    `<link rel="canonical" href="${escapeHtmlAttr(ogUrl)}" />`,
    `<meta name="description" content="${escapeHtmlAttr(description)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="Ensemble" />`,
    `<meta property="og:title" content="${escapeHtmlAttr(pageTitle)}" />`,
    `<meta property="og:description" content="${escapeHtmlAttr(description)}" />`,
    `<meta property="og:url" content="${escapeHtmlAttr(ogUrl)}" />`,
    ...(ogImage ? [`<meta property="og:image" content="${escapeHtmlAttr(ogImage)}" />`] : []),
    `<meta name="twitter:card" content="${ogImage ? "summary_large_image" : "summary"}" />`,
    `<meta name="twitter:title" content="${escapeHtmlAttr(pageTitle)}" />`,
    `<meta name="twitter:description" content="${escapeHtmlAttr(description)}" />`,
    ...(ogImage ? [`<meta name="twitter:image" content="${escapeHtmlAttr(ogImage)}" />`] : []),
  ].join("\n");

  let out = html
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtmlAttr(pageTitle)}</title>`)
    .replace(/<link\b[^>]*\brel=["']canonical["'][^>]*>\s*/gi, "")
    .replace(
      /<meta\b[^>]*\b(?:name=["'](?:description|twitter:[^"']+)["']|property=["']og:[^"']+["'])[^>]*>\s*/gi,
      "",
    );
  if (/<\/head>/i.test(out)) {
    out = out.replace(/<\/head>/i, `${metaLines}\n</head>`);
  } else {
    out = `${metaLines}\n${out}`;
  }
  return out;
}

async function createSharedLook(env, body, origin) {
  const [profile, wardrobe] = await Promise.all([loadProfile(env), loadWardrobe(env)]);
  const lookId = String(body?.look_id || body?.lookId || "").trim();
  let sourceItemIds = [];
  let sourceTitle = "";

  if (lookId) {
    const looksData = await loadLooks(env);
    const look = looksData.looks.find((entry) => entry.id === lookId);
    if (!look) return fail("That saved look was not found.", 404);
    sourceItemIds = Array.isArray(look.item_ids) ? look.item_ids : [];
    sourceTitle = String(look.title || "");
  } else {
    const outfit = await loadOutfit(env);
    sourceItemIds = Array.isArray(outfit.item_ids) ? outfit.item_ids : [];
    sourceTitle = String(outfit.title || "");
  }

  const rawPieces = [];
  const seenIds = new Set();
  for (const rawId of sourceItemIds) {
    const id = String(rawId || "").trim();
    if (!id || seenIds.has(id)) continue;
    const item = wardrobe.items[id];
    if (!item || typeof item !== "object") continue;
    if (!sanitizeShareProductUrl(item.url) || !String(item.title || "").trim()) continue;
    seenIds.add(id);
    rawPieces.push(item);
    if (rawPieces.length >= 8) break;
  }

  if (!rawPieces.length) {
    return fail("Add at least one store piece before sharing an outfit.", 400);
  }

  const country = normalizeCountry(profile.country, "IL");
  const targetCurrency =
    String(profile.currency || (country === "US" ? "USD" : "ILS"))
      .trim()
      .toUpperCase() || "ILS";

  const sanitizedItems = [];
  for (const piece of rawPieces) {
    const sourceCurrency = String(piece.currency || "USD").trim().toUpperCase();
    const convertedPrice = await convert(env, Number(piece.price || 0), sourceCurrency, targetCurrency);
    const clean = sanitizeSharedItem(piece, convertedPrice, targetCurrency, env);
    if (clean) sanitizedItems.push(clean);
  }

  if (!sanitizedItems.length) {
    return fail("Add at least one store piece before sharing an outfit.", 400);
  }

  let shareId = "";
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const candidate = generateShareId(9);
    const existing = await loadSharedLook(env, candidate);
    if (!existing) {
      shareId = candidate;
      break;
    }
  }
  if (!shareId) shareId = generateShareId(10);

  // ONLY reuse an already-cached mannequin image; NEVER trigger generation.
  let renderUrl = "";
  try {
    const cachedRender = await renderFor(env, rawPieces);
    if (cachedRender && cachedRender.file && env.CACHE && typeof env.CACHE.getWithMetadata === "function") {
      const existingBytes = await env.CACHE.getWithMetadata(
        renderCacheKey(env, cachedRender.file),
        "arrayBuffer",
      );
      if (existingBytes && existingBytes.value) {
        await env.CACHE.put(shareMediaKey(shareId), existingBytes.value, {
          metadata: {
            contentType: (existingBytes.metadata && existingBytes.metadata.contentType) || "image/png",
          },
        });
        renderUrl = `/api/share/${shareId}/image`;
      }
    }
  } catch {
    renderUrl = "";
  }

  const requestedTitle =
    typeof body?.title === "string" && body.title.trim() ? body.title.trim() : sourceTitle;
  const total =
    Math.round(sanitizedItems.reduce((sum, item) => sum + Number(item.price || 0), 0) * 100) / 100;
  const snapshot = sanitizeSharedSnapshot({
    id: shareId,
    title: String(requestedTitle || "").trim().slice(0, 80),
    currency: targetCurrency,
    country,
    total,
    items: sanitizedItems,
    render_url: renderUrl,
    created_at: Math.floor(Date.now() / 1000),
  });

  await saveSharedLook(env, snapshot);
  try {
    await incrementMetric(env, "shares_total");
  } catch {
    // best effort
  }

  const sharePath = `/look/${shareId}`;
  return json({
    id: shareId,
    path: sharePath,
    url: origin ? `${origin}${sharePath}` : sharePath,
    share: snapshot,
  });
}

async function loadSharedLookIntoBoard(env, shareId) {
  const raw = await loadSharedLook(env, shareId);
  const share = sanitizeSharedSnapshot(raw);
  if (!share) return fail("Shared outfit not found.", 404);

  const [profile, wardrobe, outfit] = await Promise.all([
    loadProfile(env),
    loadWardrobe(env),
    loadOutfit(env),
  ]);
  const now = Math.floor(Date.now() / 1000);
  const ids = [];

  for (let i = 0; i < share.items.length && ids.length < 8; i += 1) {
    const piece = share.items[i];
    const itemId = `shared:${share.id}:${i}`;
    let domain = piece.domain || "";
    if (!domain) {
      try {
        domain = new URL(piece.product_url).hostname.replace(/^www\./, "").toLowerCase();
      } catch {
        domain = "";
      }
    }
    wardrobe.items[itemId] = {
      id: itemId,
      title: piece.title,
      vendor: piece.vendor || domain,
      domain,
      url: piece.product_url,
      image: piece.image_url || "",
      remote_image: /^https?:\/\//i.test(piece.image_url || "") ? piece.image_url : "",
      price: Number(piece.price || 0),
      currency: piece.currency || share.currency || "ILS",
      category: piece.category || "other",
      colors: piece.color ? [{ name: piece.color }] : [],
      sizes: [],
      added_at: now,
      price_checked_at: Date.now(),
    };
    ids.push(itemId);
  }

  await saveWardrobe(env, wardrobe);
  outfit.item_ids = ids;
  if (share.title) outfit.title = share.title;
  await saveOutfit(env, outfit);

  return json({
    outfit: await outfitPayload(env, profile),
    wardrobe: await wardrobePayload(env, profile),
  });
}

async function serveSharedLookImage(env, shareId) {
  if (!SHARE_ID_RE.test(shareId)) {
    return new Response("Not found", { status: 404 });
  }
  if (!env.CACHE || typeof env.CACHE.getWithMetadata !== "function") {
    return new Response("Not found", { status: 404 });
  }
  const { value, metadata } = await env.CACHE.getWithMetadata(
    shareMediaKey(shareId),
    "arrayBuffer",
  );
  if (!value) return new Response("Not found", { status: 404 });
  return new Response(value, {
    status: 200,
    headers: {
      "Content-Type": (metadata && metadata.contentType) || "image/png",
      "Cache-Control": `public, max-age=${IMAGE_CACHE_SECONDS}`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function sha1Hex(text) {
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function parseCookies(request) {
  const header = request.headers.get("Cookie") || "";
  const out = Object.create(null);
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (name) out[name] = value;
  }
  return out;
}

function randomSid() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function isLocalHttp(url) {
  return (
    url.protocol === "http:" &&
    (url.hostname === "localhost" || url.hostname === "127.0.0.1")
  );
}

function buildCookie(name, value, maxAge, url) {
  const parts = [
    `${name}=${value}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    `Max-Age=${maxAge}`,
  ];
  if (maxAge === 0) parts.push("Expires=Thu, 01 Jan 1970 00:00:00 GMT");
  if (!isLocalHttp(url)) parts.push("Secure");
  return parts.join("; ");
}

function withCookies(response, cookies) {
  if (!cookies || !cookies.length) return response;
  const headers = new Headers(response.headers);
  for (const cookie of cookies) {
    headers.append("Set-Cookie", cookie);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function ownerSigningSecret(env) {
  return String(env.APP_SECRET || env.APP_PASSWORD || "");
}

async function signOwnerToken(env) {
  const exp = Math.floor(Date.now() / 1000) + OWNER_COOKIE_MAX_AGE;
  const sig = await hmacHex(ownerSigningSecret(env), `ens_owner:v1:${exp}`);
  return `v1.${exp}.${sig}`;
}

async function verifyOwnerCookie(token, env) {
  if (!env.APP_PASSWORD) return false;
  const secret = ownerSigningSecret(env);
  if (!secret || !token || typeof token !== "string") return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [version, expStr, sig] = parts;
  if (version !== "v1" || !/^\d+$/.test(expStr) || !/^[a-f0-9]{64}$/.test(sig)) {
    return false;
  }
  if (Number(expStr) <= Math.floor(Date.now() / 1000)) return false;
  const expected = await hmacHex(secret, `ens_owner:v1:${expStr}`);
  return timingSafeEqual(sig, expected);
}

function verifyBasicAuth(request, env) {
  if (!env.APP_PASSWORD) return false;
  const header = request.headers.get("Authorization") || "";
  if (!header.startsWith("Basic ")) return false;
  try {
    const decoded = atob(header.slice(6).trim());
    const index = decoded.indexOf(":");
    const password = index >= 0 ? decoded.slice(index + 1) : decoded;
    return timingSafeEqual(password, String(env.APP_PASSWORD));
  } catch {
    return false;
  }
}

async function isOwnerRequest(request, env, cookies) {
  if (await verifyOwnerCookie(cookies[OWNER_COOKIE], env)) return true;
  return verifyBasicAuth(request, env);
}

function scopeEnv(
  env,
  {
    scope = "",
    isOwner = false,
    sid = "",
    guestSid = "",
    user = null,
    geoCountry = "",
    ipHash = "",
    skipMetrics = false,
  } = {},
) {
  const scoped = Object.create(env);
  scoped._scope = scope;
  scoped._isOwner = Boolean(isOwner);
  scoped._sid = sid;
  scoped._guestSid = String(guestSid || "").trim();
  scoped._user = user || null;
  scoped._geoCountry = String(geoCountry || "").trim().toUpperCase();
  scoped._ipHash = String(ipHash || "").trim();
  scoped._skipMetrics = Boolean(skipMetrics);
  return scoped;
}

function publicAuthConfig(env) {
  return {
    google_client_id: String(env.GOOGLE_CLIENT_ID || "").trim(),
  };
}

async function bootstrap(env, origin) {
  const profile = await loadProfile(env);
  const limits = await loadLimits(env);
  const quota = await quotaSnapshot(env, { profile, limits });
  return {
    owner: Boolean(env._isOwner),
    owner_auth_configured: Boolean(env.APP_PASSWORD),
    user: env._user || null,
    auth: publicAuthConfig(env),
    profile,
    size_summary: summarizeSizes(profile, profile.language),
    wardrobe: await wardrobePayload(env, profile),
    outfit: await outfitPayload(env, profile),
    saved: await savedPayload(env, profile),
    looks: await looksPayload(env, profile),
    chat: await loadChat(env),
    settings: await publicSettings(env, origin),
    limits,
    quota,
    vendors: vendorsForCountry(await loadVendors(env), profile.country),
    countries: COUNTRY_OPTIONS,
    country_stores: COUNTRY_STORES,
    defaults: {
      profile: DEFAULT_PROFILE,
      average_measurements: AVERAGE_MEASUREMENTS,
      models: DEFAULT_MODELS,
      image_models: { ...IMAGE_MODELS },
    },
  };
}

const MAX_IMAGE_REDIRECTS = 3;
const IMAGE_CSP = "default-src 'none'; sandbox";

async function loadCustomVendorDomains(env) {
  const domains = [];
  if (!env?.DB) return domains;
  const collect = (list) => {
    if (!Array.isArray(list)) return;
    for (const entry of list) {
      const domain = String(entry?.domain || "").trim().toLowerCase();
      if (domain) domains.push(domain);
    }
  };
  try {
    collect(await doc(env, "vendors", null));
  } catch {
    // fail closed
  }
  if (env._scope) {
    try {
      collect(await doc({ ...env, _scope: "" }, "vendors", null));
    } catch {
      // fail closed
    }
  }
  return domains;
}

async function validateImageTarget(env, remote, extraState) {
  try {
    return vendors.assertPublicImageUrl(remote, {
      extraDomains: extraState.loaded ? extraState.domains : [],
    });
  } catch (error) {
    if (error?.code !== "DISALLOWED_IMAGE_HOST" || extraState.loaded) {
      throw error;
    }
    extraState.loaded = true;
    extraState.domains = await loadCustomVendorDomains(env);
    return vendors.assertPublicImageUrl(remote, { extraDomains: extraState.domains });
  }
}

async function imageProxy(env, remote) {
  const extraState = { loaded: false, domains: [] };
  let url;
  try {
    url = await validateImageTarget(env, remote, extraState);
  } catch (error) {
    return fail(error.message, 400);
  }
  const key = `img:${await sha1Hex(url.href)}`;

  try {
    const cached = await env.CACHE.getWithMetadata(key, "arrayBuffer");
    const cachedMime = vendors.normalizeAllowedImageMime(cached?.metadata?.contentType);
    if (cached?.value && cachedMime) {
      return new Response(cached.value, {
        status: 200,
        headers: {
          "Content-Type": cachedMime,
          "Cache-Control": `public, max-age=${IMAGE_CACHE_SECONDS}`,
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": IMAGE_CSP,
        },
      });
    }
  } catch {
    // fall through to a live fetch
  }

  let currentUrl = url;
  let response;
  for (let hop = 0; hop <= MAX_IMAGE_REDIRECTS; hop += 1) {
    try {
      response = await fetchWithTimeout(
        currentUrl.href,
        {
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
              "(KHTML, like Gecko) Chrome/124.0 Safari/537.36",
            Accept: "image/avif,image/webp,image/*,*/*;q=0.8",
            Referer: currentUrl.origin + "/",
          },
          redirect: "manual",
        },
        20000,
      );
    } catch {
      return fail("Image could not be fetched.", 404);
    }

    if (response.status >= 300 && response.status < 400) {
      if (hop >= MAX_IMAGE_REDIRECTS) {
        return fail("Too many image redirects.", 400);
      }
      const location = response.headers.get("Location") || "";
      if (!location) {
        return fail("Image could not be fetched.", 404);
      }
      let nextHref;
      try {
        nextHref = new URL(location, currentUrl.href).href;
      } catch {
        return fail("Invalid image redirect.", 400);
      }
      try {
        currentUrl = await validateImageTarget(env, nextHref, extraState);
      } catch (error) {
        return fail(error.message, 400);
      }
      continue;
    }
    break;
  }
  if (!response || !response.ok) return fail("Image could not be fetched.", 404);

  const safeMime = vendors.normalizeAllowedImageMime(response.headers.get("Content-Type"));
  if (!safeMime) {
    return fail("Unsupported image content type.", 415);
  }
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > vendors.MAX_IMAGE_BYTES) {
    return fail("Image is too large.", 413);
  }

  try {
    await env.CACHE.put(key, bytes, {
      metadata: { contentType: safeMime },
      expirationTtl: IMAGE_CACHE_SECONDS,
    });
  } catch {
    // serving still works without the cache write
  }

  return new Response(bytes, {
    status: 200,
    headers: {
      "Content-Type": safeMime,
      "Cache-Control": `public, max-age=${IMAGE_CACHE_SECONDS}`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": IMAGE_CSP,
    },
  });
}

async function handleP2bTool(env, request, name, ctx = null) {
  if (!/^[a-z_]{1,64}$/.test(name)) return fail("Unknown tool.", 404);
  let body;
  try {
    body = await request.json();
  } catch {
    return fail("Invalid JSON body.", 400);
  }
  let verified;
  try {
    verified = await p2b.verify(env, body);
  } catch (error) {
    return fail(error.message || "Bad signature.", 401);
  }
  try {
    const session = await p2b.resolveSessionScope(env, verified.meta);
    const toolEnv = scopeEnv(env, session);
    const result = await p2b.handleTool(toolEnv, name, verified.params, verified.meta);
    return json(result);
  } catch (error) {
    reportRuntimeError(env, ctx, {
      event: "worker_exception",
      source: "worker",
      route: `/api/p2b/tools/${name}`,
      method: request.method,
      error,
      country: String(request.cf?.country || "").trim().toUpperCase(),
    });
    return fail(error.message || "Tool failed.", 500);
  }
}

async function addVendor(env, body) {
  let domain = String(body.domain || "").trim().toLowerCase();
  const name = String(body.name || "").trim();
  domain = domain.replace(/^https?:\/\//, "").split("/")[0].replace(/^www\./, "");
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) {
    return fail("Enter a shop domain such as shop.example.com.", 400);
  }
  if (vendors.isHm(domain)) domain = "www2.hm.com";
  if (domain === "terminalx.com") domain = "www.terminalx.com";
  if (vendors.isZara(domain)) domain = "www.zara.com";
  if (vendors.isAeUs(domain)) domain = "www.ae.com";
  const profile = await loadProfile(env);
  const country = normalizeCountry(profile.country);
  const vendorsList = await loadVendors(env);
  const active = () => vendorsForCountry(vendorsList, country);
  // Prefer the registry's canonical domain (fox.co.il → fox.co.il,
  // terminalx.com → www.terminalx.com) and its platform settings for stores we
  // already know in this country.
  const reg = registryStore(domain, country);
  const canonical = String(reg?.domain || domain).toLowerCase();
  const bareCanonical = canonical.replace(/^www\./, "");
  if (
    active().some(
      (entry) =>
        entry.domain === canonical ||
        entry.domain.replace(/^www\./, "") === bareCanonical,
    )
  ) {
    return fail("That store is already connected.", 400);
  }

  if (
    vendors.isHm(canonical) ||
    vendors.isShein(canonical) ||
    vendors.isTerminalX(canonical) ||
    vendors.isZara(canonical) ||
    vendors.isAeUs(canonical) ||
    (reg && reg.platform === "shopify_html")
  ) {
    const currency = vendors.isShein(canonical)
      ? {
          "il.shein.com": "ILS",
          "us.shein.com": "USD",
          "uk.shein.com": "GBP",
          "eu.shein.com": "EUR",
        }[canonical] || "USD"
      : vendors.isTerminalX(canonical)
        ? "ILS"
        : vendors.isAeUs(canonical)
          ? "USD"
          : reg?.currency;
    const entry = normalizeVendor({ name, domain: canonical, currency, country }, country);
    vendorsList.push(entry);
    await saveVendors(env, vendorsList);
    return json({ vendors: active() });
  }

  try {
    await vendors.probeStore(canonical);
  } catch (error) {
    return fail(`Couldn't connect to that store: ${error.message || error}`, 400);
  }
  const currency = registryStore(canonical, country)?.currency || (await vendors.probeCurrency(canonical));
  const entry = normalizeVendor(
    {
      name:
        name ||
        canonical.split(".")[0].replace(/^./, (c) => c.toUpperCase()),
      domain: canonical,
      country,
      currency,
    },
    country,
  );
  vendorsList.push(entry);
  await saveVendors(env, vendorsList);
  return json({ vendors: active() });
}

async function handlePost(env, rawEnv, request, url, path, origin, ctx) {
  if (path.startsWith("/api/p2b/tools/")) {
    return handleP2bTool(rawEnv, request, path.slice("/api/p2b/tools/".length), ctx);
  }

  if (OWNER_ONLY_POST_PATHS.has(path) && !env._isOwner) {
    return fail("Owner sign-in required.", 403);
  }

  if (path === "/api/auth/logout") {
    const reqCookies = parseCookies(request);
    if (reqCookies[USER_COOKIE]) {
      await revokeUserSession(rawEnv, reqCookies[USER_COOKIE]);
    }
    return withCookies(json({ ok: true }), [
      buildCookie(USER_COOKIE, "", 0, url),
    ]);
  }

  let body;
  try {
    body = await readJson(request);
  } catch (error) {
    return fail(error.message, 400);
  }

  try {
    if (path === "/api/owner/login") {
      if (!rawEnv.APP_PASSWORD) {
        return fail(
          "Owner password is not set yet. Add APP_PASSWORD in Cloudflare Worker Secrets.",
          503,
        );
      }
      const password = typeof body.password === "string" ? body.password : "";
      if (!password || !timingSafeEqual(password, String(rawEnv.APP_PASSWORD))) {
        return fail("Incorrect password.", 401);
      }
      const token = await signOwnerToken(rawEnv);
      const ownerEnv = scopeEnv(rawEnv, {
        scope: "",
        isOwner: true,
        sid: env._sid || "",
      });
      const payload = await bootstrap(ownerEnv, origin);
      return withCookies(json({ ok: true, owner: true, ...payload }), [
        buildCookie(OWNER_COOKIE, token, OWNER_COOKIE_MAX_AGE, url),
      ]);
    }

    if (path === "/api/owner/logout") {
      return withCookies(json({ ok: true, owner: false }), [
        buildCookie(OWNER_COOKIE, "", 0, url),
      ]);
    }

    if (path === "/api/auth/register") {
      const { user, token } = await registerUser(rawEnv, body);
      if (env._guestSid) {
        await migrateGuestToAccount(rawEnv, env._guestSid, user.id);
      }
      return withCookies(json({ ok: true, user }), [
        buildCookie(USER_COOKIE, token, USER_COOKIE_MAX_AGE, url),
      ]);
    }

    if (path === "/api/auth/login") {
      const { user, token } = await loginUser(rawEnv, body);
      if (env._guestSid) {
        await migrateGuestToAccount(rawEnv, env._guestSid, user.id);
      }
      return withCookies(json({ ok: true, user }), [
        buildCookie(USER_COOKIE, token, USER_COOKIE_MAX_AGE, url),
      ]);
    }

    if (path === "/api/auth/google") {
      const { user, token } = await loginWithGoogle(rawEnv, body.credential);
      if (env._guestSid) {
        await migrateGuestToAccount(rawEnv, env._guestSid, user.id);
      }
      return withCookies(json({ ok: true, user }), [
        buildCookie(USER_COOKIE, token, USER_COOKIE_MAX_AGE, url),
      ]);
    }

    if (path === "/api/p2b/session") {
      const bound = await p2b.bindSession(env, {
        conversationId: body.conversation_id ?? body.conversationId ?? "",
        publicKey: body.public_key ?? body.publicKey ?? "",
      });
      if (!bound.ok) {
        return fail(bound.error || "Could not bind session.", bound.status || 400);
      }
      return json({ ok: true, owner: Boolean(env._isOwner) });
    }
    if (path === "/api/clicks") {
      const kind = String(body.kind || "").trim().toLowerCase();
      if (!CLICK_KINDS.includes(kind)) return fail("Unknown store click.", 400);
      const shareId = String(body.share_id || "").trim();
      if (shareId) {
        const share = sanitizeSharedSnapshot(await loadSharedLook(env, shareId));
        const idx = Number(body.item_index);
        if (!share || !Number.isInteger(idx) || idx < 0 || idx >= share.items.length) {
          return noContent();
        }
        if (!env._skipMetrics) {
          const sharedItem = share.items[idx];
          await recordClick(env, `share:${share.id}:${idx}`, kind, clickStoreName(sharedItem, body.store));
        }
        return noContent();
      }
      const itemId = String(body.item_id || "").trim();
      if (!itemId) return fail("Unknown store click.", 400);
      const wardrobe = await loadWardrobe(env);
      const item = Object.prototype.hasOwnProperty.call(wardrobe.items, itemId)
        ? wardrobe.items[itemId]
        : null;
      // Stale links (item removed from the wardrobe) are ignored.
      if (!item || typeof item !== "object") return noContent();
      if (!env._skipMetrics) {
        await recordClick(env, itemId, kind, clickStoreName(item, body.store));
      }
      return noContent();
    }

    if (path === "/api/share" || path === "/api/looks/share") {
      return createSharedLook(env, body, origin);
    }

    const shareLoadMatch = path.match(/^\/api\/share\/([A-Za-z0-9_-]{6,20})\/load$/);
    if (shareLoadMatch) {
      return loadSharedLookIntoBoard(env, shareLoadMatch[1]);
    }

    if (path === "/api/profile") {
      const patch = { ...body };
      delete patch.tier;
      if ("budget_per_outfit" in patch && !("budget" in patch)) {
        patch.budget = patch.budget_per_outfit;
      }
      if ("country" in patch) {
        const requested = String(patch.country || "").trim().toUpperCase();
        if (!Object.prototype.hasOwnProperty.call(COUNTRIES, requested)) {
          return fail("Choose Israel or the United States.", 400);
        }
        patch.country = requested;
      }
      const current = await loadProfile(env);
      const newCurrency = String(patch.currency || "").toUpperCase();
      const oldCurrency = String(current.currency || "ILS").toUpperCase();
      const hasExplicitBudget =
        "budget" in patch &&
        patch.budget !== undefined &&
        patch.budget !== null &&
        patch.budget !== "";
      if (newCurrency && newCurrency !== oldCurrency && !hasExplicitBudget) {
        patch.budget = Math.round(
          await convert(env, Number(current.budget || 0), oldCurrency, newCurrency),
        );
      }
      const profile = await saveProfile(env, patch);
      return json({
        profile,
        size_summary: summarizeSizes(profile, profile.language),
        wardrobe: await wardrobePayload(env, profile),
        outfit: await outfitPayload(env, profile),
        saved: await savedPayload(env, profile),
        // A country change can seed the new market's shops, so the client
        // always gets the active list back with the saved profile.
        vendors: vendorsForCountry(await loadVendors(env), profile.country),
      });
    }

    if (path === "/api/wardrobe/add") {
      const url = String(body.url || "").trim();
      if (!url) return fail("Paste a product link to add a piece.", 400);
      let item;
      try {
        item = await vendors.addItem(env, url, String(body.vendor || ""));
      } catch (error) {
        if (
          error instanceof TypeError ||
          error instanceof ReferenceError ||
          error instanceof RangeError ||
          error instanceof SyntaxError ||
          /D1_|SQLITE_|Unsupported D1/i.test(String(error?.message || ""))
        ) {
          throw error;
        }
        return fail(error.message || "Could not add that piece.", 400);
      }
      const profile = await loadProfile(env);
      return json({
        item,
        wardrobe: await wardrobePayload(env, profile),
        outfit: await outfitPayload(env, profile),
        saved: await savedPayload(env, profile),
      });
    }

    if (path === "/api/wardrobe/price") {
      const itemId = String(body.id || "").trim();
      if (!itemId) return fail("Missing item id.", 400);
      const price = Number(body.price ?? 0);
      if (!Number.isFinite(price) || price < 0) return fail("Enter a valid price.", 400);
      const currentProfile = await loadProfile(env);
      const currency = String(body.currency || currentProfile.currency || "").trim().toUpperCase();
      try {
        await vendors.setPriceOverride(env, itemId, price, currency);
      } catch (error) {
        return fail(error.message || "Could not set that price.", 400);
      }
      const profile = await loadProfile(env);
      return json({
        wardrobe: await wardrobePayload(env, profile),
        outfit: await outfitPayload(env, profile),
        saved: await savedPayload(env, profile),
      });
    }

    if (path === "/api/wardrobe/remove") {
      const itemId = String(body.id || "").trim();
      if (!itemId) return fail("Missing item id.", 400);
      await vendors.removeItem(env, itemId);
      const profile = await loadProfile(env);
      return json({
        wardrobe: await wardrobePayload(env, profile),
        outfit: await outfitPayload(env, profile),
        saved: await savedPayload(env, profile),
      });
    }

    if (path === "/api/saved") {
      const action = String(body.action || "add").toLowerCase();
      const saved = await loadSaved(env);
      if (action === "clear") {
        saved.item_ids = [];
      } else if (action === "set") {
        const wardrobe = await loadWardrobe(env);
        const requested = Array.isArray(body.item_ids) ? body.item_ids : [];
        saved.item_ids = requested
          .map(String)
          .filter((id, index, list) => wardrobe.items[id] && list.indexOf(id) === index);
      } else {
        const itemId = String(body.id || "").trim();
        if (!itemId) return fail("Missing item id.", 400);
        const wardrobe = await loadWardrobe(env);
        if (!wardrobe.items[itemId]) return fail("That piece is not in your wardrobe yet.", 400);
        if (action === "remove") {
          saved.item_ids = saved.item_ids.filter((id) => id !== itemId);
        } else {
          if (!saved.item_ids.includes(itemId)) saved.item_ids.push(itemId);
        }
      }
      await saveSaved(env, saved);
      const profile = await loadProfile(env);
      return json({ saved: await savedPayload(env, profile) });
    }

    if (path === "/api/search") {
      const query = String(body.query || "").trim();
      const [profile, searchOut] = await Promise.all([
        loadProfile(env),
        vendors.searchWithMeta(
          env,
          query,
          String(body.vendor || ""),
          Number(body.max_price || 0),
          Number(body.limit || 12),
        ),
      ]);
      const results = (searchOut.results || []).map((item) => ({
        ...item,
        size_recommendation: recommend(item, profile),
      }));
      return json({
        results,
        query,
        preferred_used: searchOut.preferred_used,
        preferred_fallback: searchOut.fallback_used,
        preferred_stores: searchOut.preferred_stores,
      });
    }

    if (path === "/api/outfit") {
      const ids = body.item_ids;
      if (!Array.isArray(ids)) return fail("item_ids must be a list.", 400);
      const wardrobe = await loadWardrobe(env);
      const valid = [];
      for (const raw of ids) {
        const itemId = String(raw);
        if (wardrobe.items[itemId] && !valid.includes(itemId)) valid.push(itemId);
      }
      const outfit = await loadOutfit(env);
      outfit.item_ids = valid.slice(0, 8);
      if ("title" in body) outfit.title = String(body.title || "").trim().slice(0, 80);
      await saveOutfit(env, outfit);
      const profile = await loadProfile(env);
      return json({ outfit: await outfitPayload(env, profile) });
    }

    if (path === "/api/looks/save") {
      const profile = await loadProfile(env);
      const wardrobe = await loadWardrobe(env);
      const outfit = await loadOutfit(env);
      const ids = [];
      for (const raw of outfit.item_ids || []) {
        const itemId = String(raw);
        if (wardrobe.items[itemId] && !ids.includes(itemId)) ids.push(itemId);
      }
      if (!ids.length) return fail("Add pieces to the board before saving a look.", 400);
      const data = await loadLooks(env);
      const requestedId = String(body.id || "").trim();
      const setKey = [...ids].sort().join("|");
      let look = requestedId
        ? data.looks.find((entry) => entry.id === requestedId)
        : data.looks.find((entry) => [...entry.item_ids].sort().join("|") === setKey);
      const requestedTitle =
        "title" in body ? String(body.title || "").trim().slice(0, 60) : "";
      const now = Math.floor(Date.now() / 1000);
      let created = false;
      if (look) {
        if (requestedTitle) look.title = requestedTitle;
        if (!look.title) look.title = outfit.title || `Look ${data.looks.length + 1}`;
        look.item_ids = ids;
        look.updated_at = now;
      } else {
        if (data.looks.length >= 30) {
          return fail("Your saved looks are full (30). Delete one first.", 400);
        }
        look = {
          id: `lk_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`,
          title: requestedTitle || outfit.title || `Look ${data.looks.length + 1}`,
          item_ids: ids,
          created_at: now,
          updated_at: now,
        };
        data.looks.push(look);
        created = true;
      }
      await saveLooks(env, data);
      if (created) {
        try {
          await incrementMetric(env, "looks_saved_total");
        } catch {
          // best effort
        }
      }
      if (look.title && outfit.title !== look.title) {
        outfit.title = look.title;
        await saveOutfit(env, outfit);
      }
      return json({
        looks: await looksPayload(env, profile),
        saved_look_id: look.id,
        created,
        outfit: await outfitPayload(env, profile),
      });
    }

    if (path === "/api/looks/load") {
      const lookId = String(body.id || "").trim();
      if (!lookId) return fail("Missing look id.", 400);
      const data = await loadLooks(env);
      const look = data.looks.find((entry) => entry.id === lookId);
      if (!look) return fail("That saved look was not found.", 404);
      const wardrobe = await loadWardrobe(env);
      const ids = [];
      for (const raw of look.item_ids || []) {
        const itemId = String(raw);
        if (wardrobe.items[itemId] && !ids.includes(itemId)) ids.push(itemId);
      }
      if (!ids.length) {
        return fail("The pieces in that saved look are no longer in your wardrobe.", 400);
      }
      const outfit = await loadOutfit(env);
      outfit.item_ids = ids.slice(0, 8);
      outfit.title = look.title || "";
      await saveOutfit(env, outfit);
      const profile = await loadProfile(env);
      return json({
        outfit: await outfitPayload(env, profile),
        looks: await looksPayload(env, profile),
        active_look_id: look.id,
      });
    }

    if (path === "/api/looks/delete") {
      const lookId = String(body.id || "").trim();
      if (!lookId) return fail("Missing look id.", 400);
      const data = await loadLooks(env);
      const before = data.looks.length;
      data.looks = data.looks.filter((entry) => entry.id !== lookId);
      if (data.looks.length === before) return fail("That saved look was not found.", 404);
      await saveLooks(env, data);
      const profile = await loadProfile(env);
      return json({ looks: await looksPayload(env, profile) });
    }

    if (path === "/api/limits/chat") {
      const profile = await loadProfile(env);
      const rl = await checkDailyQuota(env, "chat", { profile });
      if (!rl.allowed) {
        return json(
          {
            error: limitExceededMessage(rl, profile.language),
            reason: rl.reason,
            bucket: "chat",
            quota: await quotaSnapshot(env, { profile }),
          },
          429,
        );
      }
      await bumpDailyQuota(env, rl);
      return json({
        ok: true,
        quota: await quotaSnapshot(env, { profile }),
      });
    }

    if (path === "/api/waitlist") {
      const email = String(body.email || "").trim().toLowerCase();
      if (!isValidEmail(email)) {
        return fail("Enter a valid email address.", 400);
      }
      const profile = await loadProfile(env);
      const country = body.country ? normalizeCountry(body.country) : profile.country;
      const source = String(body.source || "plans_modal").trim().slice(0, 40) || "plans_modal";
      const result = await addWaitlistEntry(env, { email, country, source });
      return json(result);
    }

    if (path === "/api/pro-intent") {
      const profile = await loadProfile(env);
      const country = body.country ? normalizeCountry(body.country) : profile.country;
      const lang = normalizeLanguage(body.lang || profile.language, country);
      const source = String(body.source || "plans_modal").trim().slice(0, 40) || "plans_modal";
      const intentResult = await recordProIntent(env, { source, country });
      if (intentResult.is_new_unique) {
        const proSummary = proIntentSummary(intentResult);
        notifyDeclareWebhook(env, ctx, {
          event: "pro_intent",
          country,
          lang,
          source,
          has_email: Boolean(env._user?.email),
          pro_clicks_unique: proSummary.pro_clicks_unique,
          pro_clicks_total: proSummary.pro_clicks_total,
          timestamp: new Date().toISOString(),
        });
      }
      return json({ ok: true });
    }

    if (path === "/api/pro-activate") {
      const authedEmail = String(env._user?.email || "").trim().toLowerCase();
      if (!authedEmail || !isValidEmail(authedEmail)) {
        return json(
          {
            error: "Sign in or create an account first.",
            auth_required: true,
          },
          401,
        );
      }
      const profileBefore = await loadProfile(env);
      const country = body.country ? normalizeCountry(body.country) : profileBefore.country;
      const lang = normalizeLanguage(body.lang || profileBefore.language, country);
      const source = String(body.source || "pro_early_access").trim().slice(0, 40) || "pro_early_access";
      const wl = await addWaitlistEntry(env, { email: authedEmail, country, source });
      const waitlist = { joined: true, already_joined: Boolean(wl.already_joined) };
      const profile = await setShopperTier(env, "pro");
      const proData = await recordProActivation(env);
      const [limits, authStats] = await Promise.all([
        loadLimits(env),
        loadAuthStats(env),
      ]);
      const proSummary = proIntentSummary(proData);
      notifyDeclareWebhook(env, ctx, {
        event: "pro_activate",
        country,
        lang,
        tier: "pro",
        has_email: true,
        pro_activations_total: proSummary.pro_activations_total,
        pro_clicks_unique: proSummary.pro_clicks_unique,
        accounts_total: authStats.total,
        timestamp: new Date().toISOString(),
      });
      return json({
        ok: true,
        tier: profile.tier,
        early_access: true,
        email: authedEmail,
        profile,
        limits,
        quota: await quotaSnapshot(env, { profile, limits }),
        waitlist,
      });
    }

    if (path === "/api/chat") {
      const profile = await loadProfile(env);
      const rl = await checkDailyQuota(env, "chat", { profile });
      if (!rl.allowed) {
        return json(
          {
            error: limitExceededMessage(rl, profile.language),
            reason: rl.reason,
            bucket: "chat",
            quota: await quotaSnapshot(env, { profile }),
          },
          429,
        );
      }
      const message = String(body.message || "").trim();
      if (!message) return fail("Write a message first.", 400);
      const chat = await loadChat(env);
      chat.messages.push({ role: "user", content: message, ts: Math.floor(Date.now() / 1000) });
      await saveChat(env, chat.messages);
      try {
        const result = await stylist.runAgent(env, chat.messages);
        const current = await loadChat(env);
        current.messages.push({
          role: "assistant",
          content: result.reply,
          ts: Math.floor(Date.now() / 1000),
          actions: result.actions || [],
        });
        const saved = await saveChat(env, current.messages);
        await bumpDailyQuota(env, rl);
        return json({ ...result, chat: saved, quota: await quotaSnapshot(env, { profile }) });
      } catch (error) {
        if (error instanceof stylist.LLMError) {
          return json(
            {
              error: error.message,
              needs_key:
                error.message.toLowerCase().includes("key") ||
                error.message.toLowerCase().includes("model name"),
              chat: await loadChat(env),
            },
            400,
          );
        }
        throw error;
      }
    }

    if (path === "/api/chat/reset") {
      await saveChat(env, []);
      return json({ chat: { messages: [] } });
    }

    if (path === "/api/settings") {
      const patch = {};
      for (const key of ["provider", "model", "base_url"]) {
        if (key in body) patch[key] = String(body[key] || "").trim();
      }
      if (body.clear_key) patch.api_key = "";
      else if (body.api_key) patch.api_key = String(body.api_key).trim();
      if (body.image && typeof body.image === "object") {
        patch.image = {};
        for (const key of ["provider", "model", "base_url", "api_key", "clear_key"]) {
          if (key in body.image) patch.image[key] = body.image[key];
        }
      }
      if (body.prompt2bot && typeof body.prompt2bot === "object") {
        patch.prompt2bot = {};
        for (const key of [
          "enabled",
          "api_token",
          "clear_token",
          "bot_id",
          "public_id",
          "base_url",
        ]) {
          if (key in body.prompt2bot) patch.prompt2bot[key] = body.prompt2bot[key];
        }
      }
      if (body.limits && typeof body.limits === "object") {
        patch.limits = body.limits;
      }
      await saveSettings(env, patch);
      const limits = await loadLimits(env);
      return json({
        settings: await publicSettings(env, origin),
        limits,
        quota: await quotaSnapshot(env, { limits }),
      });
    }

    if (path === "/api/settings/test") {
      return json(await stylist.testConnection(env));
    }

    if (path === "/api/p2b/provision") {
      try {
        const summary = await p2b.provision(
          env,
          String(body.base_url || "").trim(),
          body.rotate_secret === "confirm" ? "confirm" : null,
          origin,
        );
        return json({
          prompt2bot: summary,
          settings: await publicSettings(env, origin),
        });
      } catch (error) {
        return json(
          {
            error: error.message || String(error),
            settings: await publicSettings(env, origin),
          },
          400,
        );
      }
    }

    if (path === "/api/p2b/refresh") {
      try {
        const bot = await p2b.refreshBot(env);
        return json({
          bot: {
            id: bot.id,
            name: bot.name,
            public_id: bot.aliceAndBotPublicId,
            chat_link: bot.chatLink,
          },
          settings: await publicSettings(env, origin),
        });
      } catch (error) {
        return json(
          {
            error: error.message || String(error),
            settings: await publicSettings(env, origin),
          },
          400,
        );
      }
    }

    if (path === "/api/p2b/disconnect") {
      await p2b.disconnect(env);
      return json({ settings: await publicSettings(env, origin) });
    }

    if (path === "/api/render") {
      const profile = await loadProfile(env);
      const outfit = await outfitPayload(env, profile);
      const force = Boolean(body.force);
      const items = (outfit.items || []).filter((item) => item.id);
      if (!force && items.length) {
        const cached = await renderFor(env, items);
        if (cached) {
          return json({
            render: cached,
            cached: true,
            outfit,
            settings: await publicSettings(env, origin),
            quota: await quotaSnapshot(env, { profile }),
          });
        }
      }
      const rl = await checkDailyQuota(env, "render", { profile });
      if (!rl.allowed) {
        return json(
          {
            error: limitExceededMessage(rl, profile.language),
            reason: rl.reason,
            bucket: "render",
            quota: await quotaSnapshot(env, { profile }),
          },
          429,
        );
      }
      try {
        const entry = await generate(env, outfit, force);
        await bumpDailyQuota(env, rl);
        return json({
          render: entry,
          cached: false,
          outfit: await outfitPayload(env, profile),
          settings: await publicSettings(env, origin),
          quota: await quotaSnapshot(env, { profile }),
        });
      } catch (error) {
        if (error instanceof RenderError) {
          const text = error.message || String(error);
          return json(
            {
              error: text,
              needs_image_key:
                text.toLowerCase().includes("key") ||
                text.toLowerCase().includes("provider"),
              settings: await publicSettings(env, origin),
            },
            400,
          );
        }
        throw error;
      }
    }

    if (path === "/api/vendors/add") {
      return addVendor(env, body);
    }

    if (path === "/api/vendors/remove") {
      const domain = String(body.domain || "")
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, "")
        .split("/")[0];
      const bare = domain.replace(/^www\./, "");
      const profile = await loadProfile(env);
      const country = normalizeCountry(profile.country);
      // Only detach the shop from the active country: H&M (and any shop
      // available in both markets) stays connected for the other country.
      const vendorsList = (await loadVendors(env)).filter(
        (entry) =>
          !(
            (entry.domain === domain || entry.domain.replace(/^www\./, "") === bare) &&
            normalizeCountry(entry.country) === country
          ),
      );
      await saveVendors(env, vendorsList);
      let updatedProfile = profile;
      const prevPreferred = Array.isArray(profile.preferred_stores) ? profile.preferred_stores : [];
      const nextPreferred = prevPreferred.filter(
        (d) => d !== domain && d.replace(/^www\./, "") !== bare,
      );
      if (nextPreferred.length !== prevPreferred.length) {
        updatedProfile = await saveProfile(env, { preferred_stores: nextPreferred });
      }
      return json({
        vendors: vendorsForCountry(await loadVendors(env), country),
        profile: updatedProfile,
      });
    }

    return fail("Not found.", 404);
  } catch (error) {
    const status = Number(error?.status);
    if (Number.isInteger(status) && status >= 400 && status < 500) {
      return fail(error.message || "Request failed.", status);
    }
    if (Number.isInteger(status) && status >= 500 && status < 600) {
      if (status !== 503) {
        reportRuntimeError(rawEnv, ctx, {
          event: "worker_exception",
          source: "worker",
          route: path,
          method: request.method,
          error,
          country: String(request.cf?.country || "").trim().toUpperCase(),
        });
      }
      return fail(error.message || "Unexpected server error.", status);
    }
    throw error;
  }
}

async function handleGet(env, request, url, origin) {
  const path = url.pathname;

  if (path === "/api/health") {
    return json({ ok: true, runtime: "cloudflare-workers" });
  }

  if (path === "/api/auth/me") {
    return json({ user: env._user || null });
  }

  if (path === "/api/metrics") {
    const { metrics } = await loadMetricsBundle(env);
    return json(metrics);
  }

  if (path === "/api/owner/stats") {
    if (!env._isOwner) return fail("Owner sign-in required.", 403);
    const { metrics, clicks, waitlist, limits } = await loadMetricsBundle(env);
    const top_stores = Object.entries(clicks.clicks_by_store || {})
      .map(([store, clicksCount]) => ({ store, clicks: clicksCount }))
      .filter((entry) => entry.clicks > 0)
      .sort((a, b) => b.clicks - a.clicks || a.store.localeCompare(b.store));
    const waitlist_entries = waitlist.entries
      .map((entry, idx) => ({ entry, idx }))
      .sort((a, b) => (b.entry.created_at || 0) - (a.entry.created_at || 0) || b.idx - a.idx)
      .map(({ entry }) => entry);
    return json({
      ...metrics,
      top_stores,
      waitlist_entries,
      limits,
    });
  }

  if (path === "/api/limits") {
    const profile = await loadProfile(env);
    const limits = await loadLimits(env);
    const quota = await quotaSnapshot(env, { profile, limits });
    return json({ limits, quota });
  }

  if (path === "/api/waitlist") {
    if (!env._isOwner) return fail("Owner sign-in required.", 403);
    const [waitlist, proIntent] = await Promise.all([
      loadWaitlist(env),
      loadProIntent(env),
    ]);
    const proSummary = proIntentSummary(proIntent);
    return json({
      count: waitlist.entries.length,
      entries: waitlist.entries,
      pro_demand: {
        ...proSummary,
        waitlist_count: waitlist.entries.length,
      },
    });
  }

  if (path === "/api/state") {
    const profile = await loadProfile(env);
    const limits = await loadLimits(env);
    const quota = await quotaSnapshot(env, { profile, limits });
    return json({
      owner: Boolean(env._isOwner),
      owner_auth_configured: Boolean(env.APP_PASSWORD),
      user: env._user || null,
      auth: publicAuthConfig(env),
      profile,
      size_summary: summarizeSizes(profile, profile.language),
      wardrobe: await wardrobePayload(env, profile),
      outfit: await outfitPayload(env, profile),
      saved: await savedPayload(env, profile),
      looks: await looksPayload(env, profile),
      settings: await publicSettings(env, origin),
      limits,
      quota,
      vendors: vendorsForCountry(await loadVendors(env), profile.country),
      country_stores: COUNTRY_STORES,
    });
  }

  if (path === "/api/p2b/status") {
    const settings = await publicSettings(env, origin);
    return json({ prompt2bot: settings.prompt2bot });
  }

  if (path === "/api/bootstrap") {
    return json(await bootstrap(env, origin));
  }

  if (path === "/api/cart") {
    const itemId = url.searchParams.get("item_id") || "";
    const size = url.searchParams.get("size") || "";
    const wardrobe = await loadWardrobe(env);
    const item = wardrobe.items[itemId];
    if (!item) return fail("Item not found.", 404);
    const rawTarget = (await cart.resolve(env, item, size)) || String(item.url || "");
    if (!/^https?:\/\//i.test(rawTarget)) return fail("No shop link for that item.", 404);
    const target = cart.wrapAffiliateUrl(rawTarget, item.domain || "", env);
    return new Response(null, {
      status: 302,
      headers: { Location: target, "Cache-Control": "no-store" },
    });
  }

  if (path === "/api/image") {
    const remote = url.searchParams.get("u") || "";
    if (!remote) return fail("Missing image URL.", 400);
    return imageProxy(env, remote);
  }

  const shareImageMatch = path.match(/^\/api\/share\/([A-Za-z0-9_-]{6,20})\/image$/);
  if (shareImageMatch) {
    return serveSharedLookImage(env, shareImageMatch[1]);
  }

  const shareGetMatch = path.match(/^\/api\/share\/([A-Za-z0-9_-]{6,20})$/);
  if (shareGetMatch) {
    const raw = await loadSharedLook(env, shareGetMatch[1]);
    const share = sanitizeSharedSnapshot(raw);
    if (!share) return fail("Shared outfit not found.", 404);
    if (request.method === "GET" && !env._skipMetrics) {
      try {
        await incrementMetric(env, "shared_views_total");
      } catch {
        // best effort
      }
    }
    return json(share);
  }

  if (path.startsWith("/media/")) {
    return serveRender(env, path.slice("/media/".length));
  }

  if (path.startsWith("/api/renders/")) {
    return serveRender(env, path.slice("/api/renders/".length));
  }

  if (path === "/favicon.ico") {
    return new Response(null, { status: 204 });
  }

  if (path.startsWith("/api/")) return fail("Not found.", 404);

  const lookPageMatch = path.match(/^\/look\/([A-Za-z0-9_-]{6,20})\/?$/);
  if (lookPageMatch) {
    const rawShare = await loadSharedLook(env, lookPageMatch[1]);
    const share = sanitizeSharedSnapshot(rawShare);
    let baseHtml = "";
    if (env.ASSETS) {
      let assetRes = await env.ASSETS.fetch(new Request(new URL("/index.html", request.url), { method: "GET" }));
      if (!assetRes.ok) {
        assetRes = await env.ASSETS.fetch(new Request(new URL("/", request.url), { method: "GET" }));
      }
      if (assetRes.ok) baseHtml = await assetRes.text();
    }
    if (!baseHtml) {
      baseHtml = "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"UTF-8\" /><title>Ensemble — AI Stylist</title></head><body></body></html>";
    }
    const rendered = renderSharedLookHtml(baseHtml, share, origin);
    return new Response(rendered, {
      status: share ? 200 : 404,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store, max-age=0, must-revalidate",
        Pragma: "no-cache",
        Expires: "0",
      },
    });
  }

  if (env.ASSETS) {
    const response = await env.ASSETS.fetch(request);
    if (response.status !== 404 || path === "/" || path === "/index.html") {
      const type = String(response.headers.get("content-type") || "");
      const fresh =
        path === "/" ||
        path.endsWith(".html") ||
        path.endsWith(".js") ||
        path.endsWith(".css") ||
        /text\/html|javascript|text\/css/i.test(type);
      if (!fresh) return response;
      // The app shell must update as soon as it is deployed; stale HTML hides
      // new brief fields from anyone who has visited before.
      const headers = new Headers(response.headers);
      headers.set("Cache-Control", "no-store, max-age=0, must-revalidate");
      headers.set("Pragma", "no-cache");
      headers.set("Expires", "0");
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    }
  }
  return new Response("Not found", { status: 404 });
}

export default {
  async fetch(request, env, ctx) {
    try {
      const url = new URL(request.url);
      if (url.hostname.toLowerCase() === "www.styledbyensemble.com") {
        return new Response(null, {
          status: 301,
          headers: {
            Location: `https://styledbyensemble.com${url.pathname}${url.search}`,
            "Cache-Control": "public, max-age=3600",
          },
        });
      }

      const origin = originOf(request);
      const path = url.pathname;

      if (path === "/robots.txt" && (request.method === "GET" || request.method === "HEAD")) {
        return new Response(request.method === "HEAD" ? null : ROBOTS_TXT, {
          status: 200,
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "public, max-age=3600",
          },
        });
      }

      if (path === "/sitemap.xml" && (request.method === "GET" || request.method === "HEAD")) {
        return new Response(request.method === "HEAD" ? null : SITEMAP_XML, {
          status: 200,
          headers: {
            "Content-Type": "application/xml; charset=utf-8",
            "Cache-Control": "public, max-age=3600",
          },
        });
      }

      const occasionMatch = path.match(/^\/he\/([a-z0-9-]+)\/?$/);
      if (occasionMatch && (request.method === "GET" || request.method === "HEAD")) {
        const occasionPage = getOccasionPage(occasionMatch[1]);
        if (occasionPage) {
          return new Response(
            request.method === "HEAD" ? null : renderOccasionPage(occasionPage, origin),
            {
              status: 200,
              headers: {
                "Content-Type": "text/html; charset=utf-8",
                "Content-Language": "he-IL",
                "Cache-Control": "public, max-age=3600",
              },
            },
          );
        }
      }

      if (path === "/api/client-error") {
        if (request.method !== "POST") return fail("Method not allowed.", 405);
        return handleClientError(env, request, url, ctx);
      }

      if (path.startsWith("/api/p2b/tools/")) {
        if (request.method !== "POST") return fail("Method not allowed.", 405);
        return handleP2bTool(env, request, path.slice("/api/p2b/tools/".length), ctx);
      }

      if (path === "/api/health" && (request.method === "GET" || request.method === "HEAD")) {
        return json({ ok: true, runtime: "cloudflare-workers" });
      }

      if (path === "/favicon.ico" && (request.method === "GET" || request.method === "HEAD")) {
        return new Response(null, { status: 204 });
      }

      const cookies = parseCookies(request);
      const isOwner = await isOwnerRequest(request, env, cookies);
      const user = !isOwner ? await resolveUserSession(env, cookies[USER_COOKIE]) : null;
      const existingSid = cookies[VISITOR_COOKIE] || "";
      const hasValidSid = /^[a-f0-9]{32}$/.test(existingSid);
      const sid = hasValidSid ? existingSid : randomSid();
      const geoCountry = String(request.cf?.country || "").trim().toUpperCase();
      const ipHash = await hashIp(clientIp(request));
      const scope = isOwner ? "" : user ? `acct:${user.id}:` : `u:${sid}:`;
      const effectiveSid = isOwner ? "" : user ? `acct_${user.id}` : sid;
      const ua = request.headers.get("User-Agent") || "";
      const isBot = isBotUserAgent(ua);
      const skipMetrics = isSyntheticRequest(request, url, cookies);
      const monitorParam = String(url.searchParams.get("__monitor") || "").trim().toLowerCase();
      const hasMonitorParam = monitorParam === "1" || monitorParam === "true";

      const scopedEnv = scopeEnv(env, {
        scope,
        isOwner,
        sid: effectiveSid,
        guestSid: hasValidSid ? existingSid : "",
        user,
        geoCountry,
        ipHash,
        skipMetrics,
      });

      const isPublicShareRead =
        (request.method === "GET" || request.method === "HEAD") &&
        path.startsWith("/api/share/");
      const isSessionApiPath =
        path.startsWith("/api/") &&
        !isPublicShareRead &&
        path !== "/api/client-error" &&
        path !== "/api/metrics" &&
        path !== "/api/owner/stats" &&
        path !== "/api/image" &&
        path !== "/api/owner/login" &&
        path !== "/api/owner/logout" &&
        path !== "/api/p2b/status" &&
        !path.startsWith("/api/auth/") &&
        !path.startsWith("/api/renders/") &&
        !path.startsWith("/api/p2b/tools/");
      const shouldSetSid = !hasValidSid && isSessionApiPath;
      const shouldCountSession =
        request.method === "GET" &&
        path === "/api/bootstrap" &&
        !hasValidSid &&
        !isOwner &&
        !user &&
        !scopedEnv._skipMetrics;

      if (shouldCountSession) {
        const acceptLang = String(request.headers.get("Accept-Language") || "").trim().toLowerCase();
        const sessionLang = acceptLang.startsWith("he") || acceptLang.startsWith("iw") ? "he" : "en";
        try {
          await incrementMetric(scopedEnv, "visitor_sessions_total", {
            country: geoCountry,
            lang: sessionLang,
          });
        } catch {
          // best effort
        }
      }

      if (
        shouldSetSid &&
        !isOwner &&
        !user &&
        !isBot &&
        geoCountry === "US" &&
        request.method === "GET" &&
        (path === "/api/bootstrap" || path === "/api/state")
      ) {
        try {
          await initGuestProfile(scopedEnv, geoCountry);
        } catch {
          // best effort
        }
      }

      let response;
      if (request.method === "GET" || request.method === "HEAD") {
        response = await handleGet(scopedEnv, request, url, origin);
      } else if (request.method === "POST") {
        response = await handlePost(scopedEnv, env, request, url, path, origin, ctx);
      } else {
        response = fail("Method not allowed.", 405);
      }

      const extraCookies = [];
      if (shouldSetSid && response.status !== 404) {
        extraCookies.push(buildCookie(VISITOR_COOKIE, sid, VISITOR_COOKIE_MAX_AGE, url));
      }
      if (
        hasMonitorParam &&
        (request.method === "GET" || request.method === "HEAD") &&
        response.status !== 404
      ) {
        extraCookies.push(buildCookie(MONITOR_COOKIE, "1", MONITOR_COOKIE_MAX_AGE, url));
      }
      if (extraCookies.length) {
        response = withCookies(response, extraCookies);
      }
      return response;
    } catch (error) {
      let route = "/";
      try {
        route = new URL(request.url).pathname || "/";
      } catch {
        route = "/";
      }
      reportRuntimeError(env, ctx, {
        event: "worker_exception",
        source: "worker",
        route,
        method: request?.method || "GET",
        error,
        country: String(request?.cf?.country || "").trim().toUpperCase(),
      });
      if (route.startsWith("/api/")) {
        return fail("Internal server error.", 500);
      }
      return new Response("Internal server error.", {
        status: 500,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    }
  },
};
