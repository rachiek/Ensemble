import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import worker from "../worker/index.js";
import * as p2b from "../worker/prompt2bot.js";
import * as store from "../worker/store.js";
import * as stylist from "../worker/stylist.js";
import * as vendors from "../worker/vendors.js";

function createMockD1() {
  const rows = new Map();
  return {
    rows,
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() {
              if (/SELECT value FROM kv WHERE key = \?1/i.test(sql)) {
                const entry = rows.get(String(args[0]));
                return entry ? { value: entry.value } : null;
              }
              throw new Error(`Unsupported D1 first SQL: ${sql}`);
            },
            async run() {
              if (/INSERT INTO kv/i.test(sql)) {
                rows.set(String(args[0]), {
                  value: String(args[1]),
                  updated_at: Number(args[2] || 0),
                });
                return { success: true };
              }
              throw new Error(`Unsupported D1 run SQL: ${sql}`);
            },
          };
        },
      };
    },
  };
}

function createMockKV() {
  const storeMap = new Map();
  return {
    store: storeMap,
    async get(key) {
      const entry = storeMap.get(String(key));
      return entry ? String(entry.value) : null;
    },
    async put(key, value, opts = {}) {
      storeMap.set(String(key), { value, metadata: opts.metadata || null });
    },
    async delete(key) {
      storeMap.delete(String(key));
    },
  };
}

function createEnv(extra = {}) {
  const db = createMockD1();
  const kv = createMockKV();
  db.rows.set("rates", {
    value: JSON.stringify({
      at: Math.floor(Date.now() / 1000),
      rates: { USD: 1, ILS: 3.7, EUR: 0.92, GBP: 0.79, CAD: 1.38, AUD: 1.52 },
    }),
    updated_at: Math.floor(Date.now() / 1000),
  });
  return {
    DB: db,
    CACHE: kv,
    APP_PASSWORD: "synthetic-owner-pass",
    APP_SECRET: "synthetic-secret-key",
    ...extra,
  };
}

function requestWithCf(url, init = {}, cf = null) {
  const req = new Request(url, init);
  if (cf) Object.defineProperty(req, "cf", { value: cf, configurable: true });
  return req;
}

function extractCookieValue(res, name) {
  const headers =
    typeof res.headers.getSetCookie === "function"
      ? res.headers.getSetCookie()
      : [res.headers.get("Set-Cookie")].filter(Boolean);
  for (const header of headers) {
    const m = header.match(new RegExp(`^${name}=([^;]+)`));
    if (m) return m[1];
  }
  return "";
}

test("preferred_stores persistence: normalization, deduplication, partial update preservation, and IL<->US country-switch clearing", async () => {
  const env = createEnv();

  // Bootstrap IL guest
  const bootRes = await worker.fetch(
    requestWithCf("https://ensemble.example.com/api/bootstrap", {}, { country: "IL" }),
    env,
  );
  const sid = extractCookieValue(bootRes, "ens_sid");
  const boot = await bootRes.json();
  assert.deepEqual(boot.profile.preferred_stores, []);
  assert.equal(boot.country_stores.IL.length, 15);
  assert.equal(boot.country_stores.US.length, 13);

  // Save with mixed case, duplicates, bare domain, store name, and cross-country US domains
  const saveRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
      body: JSON.stringify({
        preferred_stores: [
          "FOX.CO.IL",
          "fox.co.il",
          "terminalx.com",
          "H&M",
          "edikted.com", // US-only: must be stripped
          "us.shein.com", // US-only: must be stripped
          "unknown-shop.example",
        ],
        onboarding_completed: true,
      }),
    }),
    env,
  );
  assert.equal(saveRes.status, 200);
  const saved = await saveRes.json();
  assert.deepEqual(saved.profile.preferred_stores, [
    "fox.co.il",
    "www.terminalx.com",
    "www2.hm.com",
  ]);

  // Partial update (budget only) MUST preserve preferred_stores
  const partialRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
      body: JSON.stringify({ budget: 750 }),
    }),
    env,
  );
  const partial = await partialRes.json();
  assert.equal(partial.profile.budget, 750);
  assert.deepEqual(partial.profile.preferred_stores, [
    "fox.co.il",
    "www.terminalx.com",
    "www2.hm.com",
  ]);

  // Switching country IL -> US without passing preferred_stores clears ALL IL stores (including shared www2.hm.com)
  const switchUsRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
      body: JSON.stringify({ country: "US", currency: "USD" }),
    }),
    env,
  );
  const switchedUs = await switchUsRes.json();
  assert.equal(switchedUs.profile.country, "US");
  assert.deepEqual(switchedUs.profile.preferred_stores, []);

  // Setting preferred_stores in US strips IL stores and keeps valid US stores
  const usPrefRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
      body: JSON.stringify({
        preferred_stores: ["edikted.com", "ALLBIRDS.COM", "fox.co.il", "il.shein.com"],
      }),
    }),
    env,
  );
  const usPref = await usPrefRes.json();
  assert.deepEqual(usPref.profile.preferred_stores, ["edikted.com", "allbirds.com"]);

  // Switching country US -> IL WITH mixed preferred_stores keeps only IL stores
  const switchIlRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
      body: JSON.stringify({
        country: "IL",
        currency: "ILS",
        preferred_stores: ["edikted.com", "sacksfashion.com", "trestlv.com"],
      }),
    }),
    env,
  );
  const switchedIl = await switchIlRes.json();
  assert.equal(switchedIl.profile.country, "IL");
  assert.deepEqual(switchedIl.profile.preferred_stores, ["sacksfashion.com", "trestlv.com"]);

  // Disconnecting a preferred store via /api/vendors/remove cleans it from preferred_stores
  const removeRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/vendors/remove", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
      body: JSON.stringify({ domain: "sacksfashion.com" }),
    }),
    env,
  );
  assert.equal(removeRes.status, 200);
  const removed = await removeRes.json();
  assert.deepEqual(removed.profile.preferred_stores, ["trestlv.com"]);

  // Explicit empty array clears preferred_stores
  const clearRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
      body: JSON.stringify({ preferred_stores: [] }),
    }),
    env,
  );
  const cleared = await clearRes.json();
  assert.deepEqual(cleared.profile.preferred_stores, []);
});

test("Search enforces preferred_stores first, supports explicit 'all', and falls back strictly within active country", async () => {
  vendors.clearSearchCache();
  const originalFetch = globalThis.fetch;
  const queriedHosts = [];

  globalThis.fetch = async (input) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    queriedHosts.push(url.hostname.toLowerCase());

    if (url.hostname === "sacksfashion.com" && url.pathname.includes("suggest.json")) {
      const q = (url.searchParams.get("q") || "").toLowerCase();
      if (q.includes("blazer")) {
        return new Response(
          JSON.stringify({
            resources: {
              results: {
                products: [
                  {
                    handle: "linen-blazer",
                    title: "Linen Blazer",
                    price: "320",
                    type: "outerwear",
                    tags: ["blazer"],
                    image: "https://cdn.example.com/sacks-blazer.jpg",
                  },
                ],
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      // 0 matches for "slip dress" in preferred store sacksfashion.com
      return new Response(
        JSON.stringify({ resources: { results: { products: [] } } }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.hostname === "trestlv.com" && url.pathname.includes("suggest.json")) {
      const q = (url.searchParams.get("q") || "").toLowerCase();
      const handle = q.includes("blazer") ? "tres-blazer" : "satin-slip-dress";
      const title = q.includes("blazer") ? "Tres Blazer" : "Satin Slip Dress";
      return new Response(
        JSON.stringify({
          resources: {
            results: {
              products: [
                {
                  handle,
                  title,
                  price: "290",
                  type: q.includes("blazer") ? "outerwear" : "dress",
                  tags: [],
                  image: "https://cdn.example.com/tres.jpg",
                },
              ],
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.hostname === "edikted.com" && url.pathname.includes("suggest.json")) {
      return new Response(
        JSON.stringify({
          resources: {
            results: {
              products: [
                {
                  handle: "us-slip-dress",
                  title: "US Slip Dress",
                  price: "48",
                  type: "dress",
                  tags: [],
                  image: "https://cdn.example.com/edikted.jpg",
                },
              ],
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.hostname === "allbirds.com" && url.pathname.includes("suggest.json")) {
      return new Response(
        JSON.stringify({
          resources: {
            results: {
              products: [
                {
                  handle: "us-sneaker",
                  title: "US Wool Sneaker",
                  price: "98",
                  type: "shoes",
                  tags: [],
                  image: "https://cdn.example.com/allbirds.jpg",
                },
              ],
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    // All other stores return empty
    return new Response(
      JSON.stringify({ resources: { results: { products: [] } } }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  try {
    const env = createEnv();

    // Create IL guest with preferred_stores: ["sacksfashion.com"]
    const bootIl = await worker.fetch(
      requestWithCf("https://ensemble.example.com/api/bootstrap", {}, { country: "IL" }),
      env,
    );
    const ilSid = extractCookieValue(bootIl, "ens_sid");
    await worker.fetch(
      new Request("https://ensemble.example.com/api/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `ens_sid=${ilSid}` },
        body: JSON.stringify({ preferred_stores: ["sacksfashion.com"] }),
      }),
      env,
    );

    // 1. Query matching preferred store: ONLY preferred store queried, no fallback
    queriedHosts.length = 0;
    const prefHitRes = await worker.fetch(
      new Request("https://ensemble.example.com/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `ens_sid=${ilSid}` },
        body: JSON.stringify({ query: "blazer", vendor: "" }),
      }),
      env,
    );
    assert.equal(prefHitRes.status, 200);
    const prefHit = await prefHitRes.json();
    assert.equal(prefHit.preferred_used, true);
    assert.equal(prefHit.preferred_fallback, false);
    assert.deepEqual(prefHit.preferred_stores, ["sacksfashion.com"]);
    assert.equal(prefHit.results.length, 1);
    assert.equal(prefHit.results[0].domain, "sacksfashion.com");
    assert.deepEqual(queriedHosts, ["sacksfashion.com"]);

    // 2. Explicit vendor: "all" searches all IL stores (not just preferred), never US stores
    queriedHosts.length = 0;
    const allRes = await worker.fetch(
      new Request("https://ensemble.example.com/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `ens_sid=${ilSid}` },
        body: JSON.stringify({ query: "blazer", vendor: "all" }),
      }),
      env,
    );
    const allData = await allRes.json();
    assert.equal(allData.preferred_used, false);
    assert.equal(allData.preferred_fallback, false);
    const allDomains = new Set(allData.results.map((r) => r.domain));
    assert.ok(allDomains.has("sacksfashion.com"));
    assert.ok(allDomains.has("trestlv.com"));
    assert.ok(!queriedHosts.includes("edikted.com"));
    assert.ok(!queriedHosts.includes("allbirds.com"));

    // 3. Query returning 0 in preferred store gracefully falls back to other IL stores ONLY (never US)
    queriedHosts.length = 0;
    const fallbackRes = await worker.fetch(
      new Request("https://ensemble.example.com/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `ens_sid=${ilSid}` },
        body: JSON.stringify({ query: "slip dress", vendor: "" }),
      }),
      env,
    );
    const fallbackData = await fallbackRes.json();
    assert.equal(fallbackData.preferred_used, true);
    assert.equal(fallbackData.preferred_fallback, true);
    assert.deepEqual(fallbackData.preferred_stores, ["sacksfashion.com"]);
    assert.equal(fallbackData.results.length, 1);
    assert.equal(fallbackData.results[0].domain, "trestlv.com");
    assert.ok(!queriedHosts.includes("edikted.com"));
    assert.ok(!queriedHosts.includes("allbirds.com"));

    // 4. Stylist executeTool("search_products") enforces preferred stores & reports fallback metadata
    const ilScopedEnv = Object.create(env);
    ilScopedEnv._scope = `u:${ilSid}:`;
    ilScopedEnv._isOwner = false;
    const ilProfile = await store.loadProfile(ilScopedEnv);

    const stylistFallback = await stylist.executeTool(
      ilScopedEnv,
      "search_products",
      { query: "slip dress" },
      ilProfile,
    );
    assert.equal(stylistFallback.count, 1);
    assert.equal(stylistFallback.fallback_used, true);
    assert.deepEqual(stylistFallback.preferred_stores_used, ["sacksfashion.com"]);
    assert.match(stylistFallback.note, /No matches found in preferred stores/i);
    assert.equal(stylistFallback.results[0].domain, "trestlv.com");

    // Stylist executeTool("search_products", { vendor: "all" }) works without out-of-region rejection
    const stylistAll = await stylist.executeTool(
      ilScopedEnv,
      "search_products",
      { query: "blazer", vendor: "all" },
      ilProfile,
    );
    assert.equal(stylistAll.count, 2);
    assert.equal(stylistAll.error, undefined);

    // Stylist STILL rejects out-of-region vendor
    const stylistBlocked = await stylist.executeTool(
      ilScopedEnv,
      "search_products",
      { query: "dress", vendor: "edikted.com" },
      ilProfile,
    );
    assert.equal(stylistBlocked.count, 0);
    assert.match(stylistBlocked.error, /not available for Israel/i);

    // 5. US shopper fallback strictly stays inside US stores (never queries IL stores)
    const bootUs = await worker.fetch(
      requestWithCf("https://ensemble.example.com/api/bootstrap", {}, { country: "US" }),
      env,
    );
    const usSid = extractCookieValue(bootUs, "ens_sid");
    await worker.fetch(
      new Request("https://ensemble.example.com/api/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `ens_sid=${usSid}` },
        body: JSON.stringify({ preferred_stores: ["gymshark.com"] }),
      }),
      env,
    );
    queriedHosts.length = 0;
    const usFallbackRes = await worker.fetch(
      new Request("https://ensemble.example.com/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `ens_sid=${usSid}` },
        body: JSON.stringify({ query: "sneaker", vendor: "" }),
      }),
      env,
    );
    const usFallback = await usFallbackRes.json();
    assert.equal(usFallback.preferred_used, true);
    assert.equal(usFallback.preferred_fallback, true);
    assert.ok(usFallback.results.some((r) => r.domain === "allbirds.com"));
    assert.ok(!queriedHosts.includes("sacksfashion.com"));
    assert.ok(!queriedHosts.includes("trestlv.com"));
    assert.ok(!queriedHosts.includes("fox.co.il"));
  } finally {
    globalThis.fetch = originalFetch;
    vendors.clearSearchCache();
  }
});

test("Stylist & prompt2bot include preferred_stores in prompts/context and support update_profile tool", async () => {
  const env = createEnv();
  const scopedEnv = Object.create(env);
  scopedEnv._scope = "u:pref-guest:";
  scopedEnv._isOwner = false;

  await store.saveProfile(scopedEnv, {
    country: "IL",
    currency: "ILS",
    preferred_stores: ["fox.co.il", "www.terminalx.com"],
  });
  const profile = await store.loadProfile(scopedEnv);

  // 1. stylist.systemPrompt
  const sysPrompt = await stylist.systemPrompt(scopedEnv, profile);
  assert.match(sysPrompt, /"preferred_stores":\[\{"name":"Terminal X","domain":"www\.terminalx\.com"\},\{"name":"Fox","domain":"fox\.co\.il"\}\]/);
  assert.match(sysPrompt, /PREFERRED STORES PRIORITY/i);
  assert.match(sysPrompt, /Terminal X \(www\.terminalx\.com\)/);
  assert.match(sysPrompt, /Fox \(fox\.co\.il\)/);

  // 2. prompt2bot.conversationContext & staticPrompt
  const ctx = await p2b.conversationContext(scopedEnv);
  assert.match(ctx, /"preferred_stores": \[/);
  assert.match(ctx, /"domain": "fox\.co\.il"/);
  assert.match(ctx, /"domain": "www\.terminalx\.com"/);
  assert.match(ctx, /PREFERRED STORES PRIORITY/i);
  assert.match(p2b.staticPrompt(), /preferred_stores/i);

  // 3. update_profile schema & execution via both stylist and p2b.handleTool
  const updateTool = stylist.TOOLS.find((t) => t.name === "update_profile");
  assert.ok(updateTool.parameters.properties.preferred_stores);

  const updatedViaP2b = await p2b.handleTool(
    scopedEnv,
    "update_profile",
    { preferred_stores: ["adikastyle.com", "edikted.com"] },
    {},
  );
  assert.equal(updatedViaP2b.ok, true);
  assert.deepEqual(updatedViaP2b.preferred_stores, ["adikastyle.com"]);

  // Clearing preferred_stores via update_profile
  const clearedViaStylist = await stylist.executeTool(
    scopedEnv,
    "update_profile",
    { preferred_stores: [] },
    await store.loadProfile(scopedEnv),
  );
  assert.equal(clearedViaStylist.ok, true);
  assert.deepEqual(clearedViaStylist.preferred_stores, []);
});

test("Frontend 4-step onboarding, post-onboarding editors, and Wardrobe preferred-store selector invariants", () => {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const root = path.resolve(__dirname, "..");
  const html = fs.readFileSync(path.join(root, "app/index.html"), "utf8");
  const onboardingJs = fs.readFileSync(path.join(root, "app/js/onboarding.js"), "utf8");
  const profileJs = fs.readFileSync(path.join(root, "app/js/profile.js"), "utf8");
  const settingsJs = fs.readFileSync(path.join(root, "app/js/settings.js"), "utf8");
  const wardrobeJs = fs.readFileSync(path.join(root, "app/js/wardrobe.js"), "utf8");
  const stateJs = fs.readFileSync(path.join(root, "app/js/state.js"), "utf8");

  // Onboarding 4-step flow & store chips
  assert.match(html, /data-ob-jump="4"/);
  assert.match(html, /data-ob-step="4"/);
  assert.match(html, /data-i18n="ob\.step4_eyebrow">Step 4 of 4</);
  assert.match(html, /id="ob-stores-list"/);
  assert.match(html, /id="ob-stores-clear"/);
  assert.match(html, /id="ob-stores-note"/);
  assert.doesNotMatch(html, /id="ob-stores-sub"/);
  assert.match(onboardingJs, /const TOTAL_STEPS = 4/);
  assert.match(onboardingJs, /preferred_stores:\s*\[\.\.\.draft\.preferred_stores\]/);
  assert.match(onboardingJs, /draft\.preferred_stores = \[\]/);
  assert.match(onboardingJs, /state\.country_stores/);

  // Preferred stores live in Onboarding Step 4, Settings -> Shops, and Wardrobe filter (not duplicated in Fit & Sizes modal)
  assert.doesNotMatch(html, /id="profile-stores"/);
  assert.doesNotMatch(html, /id="profile-stores-clear"/);
  assert.doesNotMatch(profileJs, /data-profile-store/);
  assert.match(html, /id="settings-preferred-stores"/);
  assert.match(html, /id="settings-preferred-clear"/);
  assert.match(settingsJs, /data-settings-preferred-store/);
  assert.match(settingsJs, /savePreferredStores/);

  // Wardrobe search-vendor default preferred option + All stores override (via i18n) + fallback status
  assert.match(wardrobeJs, /t\("wardrobe\.preferred_stores_opt"/);
  assert.match(wardrobeJs, /t\("wardrobe\.all_stores_count"/);
  assert.match(wardrobeJs, /preferred_fallback/);
  assert.match(stateJs, /country_stores/);
});
