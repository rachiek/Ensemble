import { timingSafeEqual } from "./crypto.js";
import { fail, json, readJson, fetchWithTimeout } from "./http.js";
import { convert } from "./money.js";
import { generate, RenderError, serveRender } from "./render.js";
import { looksPayload, outfitPayload, savedPayload, wardrobePayload } from "./state.js";
import {
  CLICK_KINDS,
  COUNTRIES,
  COUNTRY_OPTIONS,
  DEFAULT_PROFILE,
  IMAGE_MODELS,
  clickStoreName,
  clicksSummary,
  loadChat,
  loadClicks,
  loadLooks,
  loadOutfit,
  loadProfile,
  loadSaved,
  loadVendors,
  loadWardrobe,
  normalizeCountry,
  normalizeVendor,
  publicSettings,
  recordClick,
  registryStore,
  saveChat,
  saveLooks,
  saveOutfit,
  saveProfile,
  saveSaved,
  saveSettings,
  saveVendors,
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

const noContent = () => new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });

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

function authed(request, env) {
  if (!env.APP_PASSWORD) return true;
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

async function bootstrap(env, origin) {
  const profile = await loadProfile(env);
  return {
    profile,
    wardrobe: await wardrobePayload(env, profile),
    outfit: await outfitPayload(env, profile),
    saved: await savedPayload(env, profile),
    looks: await looksPayload(env, profile),
    chat: await loadChat(env),
    settings: await publicSettings(env, origin),
    vendors: vendorsForCountry(await loadVendors(env), profile.country),
    countries: COUNTRY_OPTIONS,
    defaults: {
      profile: DEFAULT_PROFILE,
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
    const result = await p2b.handleTool(env, name, verified.params, verified.meta);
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
  const profile = await loadProfile(env);
  const country = normalizeCountry(profile.country);
  const vendorsList = await loadVendors(env);
  const active = () => vendorsForCountry(vendorsList, country);
  // Prefer the registry's canonical domain (fox.co.il → www.fox.co.il) and
  // its platform settings for stores we already know in this country.
  const reg = registryStore(domain, country);
  const canonical = String(reg?.domain || domain).toLowerCase();
  if (active().some((entry) => entry.domain === canonical)) {
    return fail("That store is already connected.", 400);
  }

  if (vendors.isHm(canonical) || vendors.isShein(canonical)) {
    const currency = vendors.isShein(canonical)
      ? {
          "il.shein.com": "ILS",
          "us.shein.com": "USD",
          "uk.shein.com": "GBP",
          "eu.shein.com": "EUR",
        }[canonical] || "USD"
      : undefined;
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

async function handlePost(env, request, path, origin) {
  if (path.startsWith("/api/p2b/tools/")) {
    return handleP2bTool(env, request, path.slice("/api/p2b/tools/".length));
  }

  let body;
  try {
    body = await readJson(request);
  } catch (error) {
    return fail(error.message, 400);
  }

  try {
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
      if ("country" in patch) {
        const requested = String(patch.country || "").trim().toUpperCase();
        if (!Object.prototype.hasOwnProperty.call(COUNTRIES, requested)) {
          return fail("Choose Israel or the United States.", 400);
        }
        patch.country = requested;
      }
      const current = await loadProfile(env);
      const newCurrency = String(patch.currency || "").toUpperCase();
      const oldCurrency = String(current.currency || "USD").toUpperCase();
      if (newCurrency && newCurrency !== oldCurrency && !("budget" in patch)) {
        patch.budget = Math.round(
          await convert(env, Number(current.budget || 0), oldCurrency, newCurrency),
        );
      }
      const profile = await saveProfile(env, patch);
      return json({
        profile,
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
      try {
        await vendors.setPriceOverride(env, itemId, price);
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
      const results = await vendors.search(
        env,
        query,
        String(body.vendor || ""),
        Number(body.max_price || 0),
        Number(body.limit || 12),
      );
      return json({ results, query });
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

    if (path === "/api/chat") {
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
        return json({ ...result, chat: saved });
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
      await saveSettings(env, patch);
      return json({ settings: await publicSettings(env, origin) });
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
      try {
        const entry = await generate(env, await outfitPayload(env, profile), Boolean(body.force));
        return json({
          render: entry,
          outfit: await outfitPayload(env, profile),
          settings: await publicSettings(env, origin),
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
      const domain = String(body.domain || "").trim().toLowerCase();
      const profile = await loadProfile(env);
      const country = normalizeCountry(profile.country);
      // Only detach the shop from the active country: H&M (and any shop
      // available in both markets) stays connected for the other country.
      const vendorsList = (await loadVendors(env)).filter(
        (entry) => !(entry.domain === domain && normalizeCountry(entry.country) === country),
      );
      await saveVendors(env, vendorsList);
      return json({ vendors: vendorsForCountry(await loadVendors(env), country) });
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

  if (path === "/api/metrics") {
    return json(clicksSummary(await loadClicks(env)));
  }

  if (path === "/api/state") {
    const profile = await loadProfile(env);
    return json({
      profile,
      wardrobe: await wardrobePayload(env, profile),
      outfit: await outfitPayload(env, profile),
      saved: await savedPayload(env, profile),
      looks: await looksPayload(env, profile),
      settings: await publicSettings(env, origin),
      vendors: vendorsForCountry(await loadVendors(env), profile.country),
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
    const target = (await cart.resolve(env, item, size)) || String(item.url || "");
    if (!/^https?:\/\//i.test(target)) return fail("No shop link for that item.", 404);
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
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = originOf(request);
    const path = url.pathname;

    const isTool = path.startsWith("/api/p2b/tools/");
    if (!isTool && path !== "/api/health" && !authed(request, env)) {
      return new Response("Authentication required.", {
        status: 401,
        headers: {
          "WWW-Authenticate": 'Basic realm="Ensemble", charset="UTF-8"',
          "Cache-Control": "no-store",
        },
      });
    }

    if (request.method === "GET" || request.method === "HEAD") {
      return handleGet(env, request, url, origin);
    }
    if (request.method === "POST") {
      return handlePost(env, request, path, origin);
    }
    return fail("Method not allowed.", 405);
  },
};
