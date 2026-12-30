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
  addWaitlistEntry,
  bumpDailyQuota,
  checkDailyQuota,
  clickStoreName,
  clicksSummary,
  clientIp,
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
  renderFor,
  saveChat,
  saveLooks,
  saveOutfit,
  saveProfile,
  saveSaved,
  saveSettings,
  saveVendors,
  setShopperTier,
  vendorsForCountry,
} from "./store.js";
import * as cart from "./cart.js";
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

const noContent = () => new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });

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
    sessions_by_day: meta.sessions_by_day,
    renders_by_day: meta.renders_by_day,
    chats_by_day: meta.chats_by_day,
    looks_by_day: meta.looks_by_day,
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
  { scope = "", isOwner = false, sid = "", guestSid = "", user = null, geoCountry = "", ipHash = "" } = {},
) {
  const scoped = Object.create(env);
  scoped._scope = scope;
  scoped._isOwner = Boolean(isOwner);
  scoped._sid = sid;
  scoped._guestSid = String(guestSid || "").trim();
  scoped._user = user || null;
  scoped._geoCountry = String(geoCountry || "").trim().toUpperCase();
  scoped._ipHash = String(ipHash || "").trim();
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

async function imageProxy(env, remote) {
  let url;
  try {
    url = vendors.assertPublicImageUrl(remote);
  } catch (error) {
    return fail(error.message, 400);
  }
  const key = `img:${await sha1Hex(url.href)}`;

  try {
    const cached = await env.CACHE.getWithMetadata(key, "arrayBuffer");
    if (cached.value) {
      return new Response(cached.value, {
        status: 200,
        headers: {
          "Content-Type": (cached.metadata && cached.metadata.contentType) || "image/jpeg",
          "Cache-Control": `public, max-age=${IMAGE_CACHE_SECONDS}`,
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
  } catch {
    // fall through to a live fetch
  }

  let response;
  try {
    response = await fetchWithTimeout(
      url.href,
      {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
            "(KHTML, like Gecko) Chrome/124.0 Safari/537.36",
          Accept: "image/avif,image/webp,image/*,*/*;q=0.8",
          Referer: url.origin + "/",
        },
        redirect: "follow",
      },
      20000,
    );
  } catch {
    return fail("Image could not be fetched.", 404);
  }
  if (!response.ok) return fail("Image could not be fetched.", 404);

  const type = response.headers.get("Content-Type") || "";
  if (type && !type.toLowerCase().startsWith("image/")) {
    return fail("That URL is not an image.", 404);
  }
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > vendors.MAX_IMAGE_BYTES) {
    return fail("Image is too large.", 413);
  }

  try {
    await env.CACHE.put(key, bytes, {
      metadata: { contentType: type || "image/jpeg" },
      expirationTtl: IMAGE_CACHE_SECONDS,
    });
  } catch {
    // serving still works without the cache write
  }

  return new Response(bytes, {
    status: 200,
    headers: {
      "Content-Type": type || "image/jpeg",
      "Cache-Control": `public, max-age=${IMAGE_CACHE_SECONDS}`,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function handleP2bTool(env, request, name) {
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
    return handleP2bTool(rawEnv, request, path.slice("/api/p2b/tools/".length));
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
      const itemId = String(body.item_id || "").trim();
      const kind = String(body.kind || "").trim().toLowerCase();
      if (!itemId || !CLICK_KINDS.includes(kind)) return fail("Unknown store click.", 400);
      const wardrobe = await loadWardrobe(env);
      const item = Object.prototype.hasOwnProperty.call(wardrobe.items, itemId)
        ? wardrobe.items[itemId]
        : null;
      // Stale links (item removed from the wardrobe) are ignored.
      if (!item || typeof item !== "object") return noContent();
      await recordClick(env, itemId, kind, clickStoreName(item, body.store));
      return noContent();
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
      const item = await vendors.addItem(env, url, String(body.vendor || ""));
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
    return fail(error.message || "Unexpected server error.", Number(error.status) || 400);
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
    const url = new URL(request.url);
    const origin = originOf(request);
    const path = url.pathname;

    if (path.startsWith("/api/p2b/tools/")) {
      if (request.method !== "POST") return fail("Method not allowed.", 405);
      return handleP2bTool(env, request, path.slice("/api/p2b/tools/".length));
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
    const scopedEnv = scopeEnv(env, {
      scope,
      isOwner,
      sid: effectiveSid,
      guestSid: hasValidSid ? existingSid : "",
      user,
      geoCountry,
      ipHash,
    });

    const ua = request.headers.get("User-Agent") || "";
    const isBot = isBotUserAgent(ua);
    const isSessionApiPath =
      path.startsWith("/api/") &&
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
      !isBot;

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

    if (shouldSetSid && response.status !== 404) {
      response = withCookies(response, [
        buildCookie(VISITOR_COOKIE, sid, VISITOR_COOKIE_MAX_AGE, url),
      ]);
    }
    return response;
  },
};
