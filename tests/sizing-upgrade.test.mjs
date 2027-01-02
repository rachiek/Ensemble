import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import worker from "../worker/index.js";
import * as p2b from "../worker/prompt2bot.js";
import * as sizing from "../worker/sizing.js";
import * as store from "../worker/store.js";
import * as stylist from "../worker/stylist.js";
import * as vendors from "../worker/vendors.js";
import * as clientSizing from "../app/js/sizing.js";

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
  const map = new Map();
  return {
    store: map,
    async get(key) {
      const entry = map.get(String(key));
      return entry ? String(entry.value) : null;
    },
    async put(key, value, opts = {}) {
      map.set(String(key), { value, metadata: opts.metadata || null });
    },
    async delete(key) {
      map.delete(String(key));
    },
  };
}

function createEnv(extra = {}) {
  const db = createMockD1();
  const kv = createMockKV();
  db.rows.set("rates", {
    value: JSON.stringify({
      at: Math.floor(Date.now() / 1000),
      rates: { USD: 1, ILS: 3.7, EUR: 0.92, GBP: 0.79 },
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

test("1. summarizeSizes: women, men, partial, height+weight approximate, empty, fit preference, EN+HE, and client parity", () => {
  // Women full profile
  const woman = {
    gender: "female",
    height_cm: 166,
    bust_cm: 88,
    waist_cm: 70,
    hips_cm: 96,
    shoe_size: "38",
    shoe_size_system: "EU",
    fit: "regular",
    country: "IL",
    language: "en",
  };
  const wEn = sizing.summarizeSizes(woman, "en");
  assert.equal(wEn.has_measurements, true);
  assert.equal(wEn.approximate, false);
  assert.equal(wEn.categories.tops.letter, "M");
  assert.equal(wEn.categories.tops.eu, "38");
  assert.equal(wEn.categories.tops.display, "M (EU 38)");
  assert.equal(wEn.categories.bottoms.letter, "M");
  assert.equal(wEn.categories.bottoms.eu, "38");
  assert.match(wEn.categories.bottoms.waist_in, /^W2[789]$/);
  assert.equal(wEn.categories.dresses.letter, "M");
  assert.equal(wEn.categories.shoes.display, "EU 38 / US 8");
  assert.equal(wEn.items.length, 4);

  const wHe = sizing.summarizeSizes(woman, "he");
  assert.equal(wHe.categories.tops.letter, "M");
  assert.match(wHe.categories.tops.label, /[\u0590-\u05ff]/);
  assert.match(wHe.categories.bottoms.label, /[\u0590-\u05ff]/);
  assert.match(wHe.categories.dresses.label, /[\u0590-\u05ff]/);
  assert.match(wHe.categories.shoes.label, /[\u0590-\u05ff]/);

  // Men full profile -> men's chart (L / EU 50), NO dresses, men's shoe conversion
  const man = {
    gender: "male",
    height_cm: 180,
    bust_cm: 104,
    waist_cm: 88,
    hips_cm: 102,
    shoulder_cm: 46,
    shoe_size: "43",
    shoe_size_system: "EU",
    fit: "regular",
    country: "IL",
  };
  const mEn = sizing.summarizeSizes(man, "en");
  assert.equal(mEn.has_measurements, true);
  assert.equal(mEn.categories.tops.letter, "L");
  assert.equal(mEn.categories.tops.eu, "50");
  assert.equal(mEn.categories.bottoms.letter, "L");
  assert.equal(mEn.categories.bottoms.eu, "50");
  assert.equal(mEn.categories.dresses, null);
  assert.equal(mEn.categories.shoes.display, "EU 43 / US 9.5");
  assert.equal(mEn.items.length, 3);
  assert.match(mEn.fit_note, /tall\/long/i);

  // Fit preference shifts size up for oversized
  const womanOversized = sizing.summarizeSizes({ ...woman, fit: "oversized" }, "en");
  assert.equal(womanOversized.categories.tops.letter, "L");
  assert.match(womanOversized.fit_note, /oversized/i);

  // Partial: bust-only
  const bustOnly = sizing.summarizeSizes({ gender: "female", bust_cm: 88 }, "en");
  assert.equal(bustOnly.has_measurements, true);
  assert.ok(bustOnly.categories.tops);
  assert.equal(bustOnly.categories.bottoms, null);
  assert.ok(bustOnly.categories.dresses);
  assert.equal(bustOnly.categories.shoes, null);

  // Partial: waist-only
  const waistOnly = sizing.summarizeSizes({ gender: "female", waist_cm: 70 }, "en");
  assert.equal(waistOnly.has_measurements, true);
  assert.equal(waistOnly.categories.tops, null);
  assert.ok(waistOnly.categories.bottoms);
  assert.match(waistOnly.categories.bottoms.waist_in, /^W2[789]$/);

  // Partial: hips-only
  const hipsOnly = sizing.summarizeSizes({ gender: "female", hips_cm: 96 }, "en");
  assert.equal(hipsOnly.has_measurements, true);
  assert.ok(hipsOnly.categories.bottoms);

  // Partial: shoe-only
  const shoeOnly = sizing.summarizeSizes({ gender: "female", shoe_size: "8", shoe_size_system: "US" }, "en");
  assert.equal(shoeOnly.has_measurements, true);
  assert.equal(shoeOnly.items.length, 1);
  assert.equal(shoeOnly.categories.shoes.display, "US 8 / EU 38");

  // Height + weight only -> approximate
  const hwOnly = sizing.summarizeSizes({ gender: "female", height_cm: 166, weight_kg: 65 }, "en");
  assert.equal(hwOnly.has_measurements, true);
  assert.equal(hwOnly.approximate, true);
  assert.equal(hwOnly.categories.tops.approximate, true);
  assert.match(hwOnly.fit_note, /approximate/i);

  const hwOnlyHe = sizing.summarizeSizes({ gender: "female", height_cm: 166, weight_kg: 65 }, "he");
  assert.equal(hwOnlyHe.approximate, true);
  assert.match(hwOnlyHe.fit_note, /משוער/);

  // Empty profile -> has_measurements: false
  const empty = sizing.summarizeSizes({ gender: "neutral", fit: "regular" }, "en");
  assert.equal(empty.has_measurements, false);
  assert.deepEqual(empty.items, []);

  // Client mirror parity check
  for (const [prof, lang] of [
    [woman, "en"],
    [woman, "he"],
    [man, "en"],
    [bustOnly, "en"],
    [shoeOnly, "en"],
    [empty, "en"],
  ]) {
    assert.deepEqual(
      clientSizing.summarizeSizes(prof, lang),
      sizing.summarizeSizes(prof, lang),
      "Client and worker summarizeSizes must stay in exact parity",
    );
  }
});

test("2. recommend: live formats (28X32, W28/L32, S/M, 36/38, 0-4 boutique, מידה אחת), men's chart, empty-sizes fallback, and null for unmeasured shoppers", () => {
  const woman = {
    gender: "female",
    height_cm: 176,
    bust_cm: 88,
    waist_cm: 70,
    hips_cm: 96,
    fit: "regular",
    country: "IL",
    language: "en",
  };

  // Denim 28X32 (tall shopper prefers L32 over L30)
  const denimX = sizing.recommend(
    { category: "bottom", domain: "www.terminalx.com", sizes: ["26X30", "28X30", "28X32", "30X32"] },
    woman,
  );
  assert.equal(denimX.size, "28X32");
  assert.equal(denimX.estimated, false);

  // Denim W28/L32
  const denimWL = sizing.recommend(
    { category: "bottom", domain: "www.ae.com", sizes: ["W26/L30", "W28/L30", "W28/L32", "W30/L32"] },
    woman,
  );
  assert.equal(denimWL.size, "W28/L32");

  // Denim 28/32
  const denimSlash = sizing.recommend(
    { category: "bottom", domain: "fox.co.il", sizes: ["26/30", "28/32", "30/32"] },
    woman,
  );
  assert.equal(denimSlash.size, "28/32");

  // Denim W28
  const denimW = sizing.recommend(
    { category: "bottom", domain: "renuar.co.il", sizes: ["W26", "W28", "W30"] },
    woman,
  );
  assert.equal(denimW.size, "W28");

  // Dual letter ranges XS/S, S/M, M/L, L/XL
  const dualLetter = sizing.recommend(
    { category: "top", domain: "adikastyle.com", sizes: ["XS/S", "S/M", "M/L", "L/XL"] },
    woman,
  );
  assert.ok(["S/M", "M/L"].includes(dualLetter.size), `Expected S/M or M/L, got ${dualLetter.size}`);
  assert.equal(dualLetter.estimated, false);

  // Dual EU numeric ranges 34/36, 36/38, 38-40
  const dualEu = sizing.recommend(
    { category: "bottom", domain: "storyonline.co.il", sizes: ["34/36", "36/38", "38-40", "40/42"] },
    woman,
  );
  assert.ok(["36/38", "38-40"].includes(dualEu.size), `Expected 36/38 or 38-40, got ${dualEu.size}`);

  // Israeli boutique numeric 00, 0, 1, 2, 3, 4 -> M maps to "2"
  const boutique = sizing.recommend(
    { category: "dress", domain: "sacksfashion.com", sizes: ["0", "1", "2", "3", "4"] },
    woman,
  );
  assert.equal(boutique.size, "2");
  assert.equal(boutique.key, "M");
  assert.equal(boutique.estimated, false);

  // Hebrew One Size
  const heOneSize = sizing.recommend(
    { category: "top", domain: "belleandsue.co.il", sizes: ["מידה אחת"] },
    woman,
    "he",
  );
  assert.equal(heOneSize.size, "מידה אחת");

  // Men's chart: chest 104cm -> L (not women's XL/XXL)
  const man = { gender: "male", height_cm: 180, bust_cm: 104, waist_cm: 88, hips_cm: 102, fit: "regular" };
  const menTop = sizing.recommend(
    { category: "top", domain: "fox.co.il", sizes: ["S", "M", "L", "XL", "XXL"] },
    man,
  );
  assert.equal(menTop.size, "L");
  const menEu = sizing.recommend(
    { category: "outerwear", domain: "renuar.co.il", sizes: ["46", "48", "50", "52"] },
    man,
  );
  assert.equal(menEu.size, "50");

  // Empty item.sizes (e.g. Zara) WITH measurements -> returns estimated: true fallback!
  const zaraEn = sizing.recommend(
    { category: "top", domain: "www.zara.com", sizes: [] },
    woman,
    "en",
  );
  assert.ok(zaraEn);
  assert.equal(zaraEn.estimated, true);
  assert.equal(zaraEn.size, "M (EU 38)");
  assert.match(zaraEn.note, /check store availability/i);

  const zaraHe = sizing.recommend(
    { category: "top", domain: "www.zara.com", sizes: [] },
    woman,
    "he",
  );
  assert.ok(zaraHe);
  assert.equal(zaraHe.estimated, true);
  assert.equal(zaraHe.size, "M (EU 38)");
  assert.match(zaraHe.note, /זמינות בחנות/);

  // Empty measurements -> returns null (never fake defaults!)
  const unmeasured = sizing.recommend(
    { category: "top", domain: "fox.co.il", sizes: ["XS", "S", "M", "L"] },
    { gender: "neutral", fit: "regular", height_cm: null, bust_cm: null, waist_cm: null, hips_cm: null },
  );
  assert.equal(unmeasured, null);

  const unmeasuredZara = sizing.recommend(
    { category: "dress", domain: "www.zara.com", sizes: [] },
    { gender: "female", fit: "regular" },
  );
  assert.equal(unmeasuredZara, null);
});

test("3. extractShopifySizes handles Hebrew 'מידה'/'מידות', dual ranges, denim, boutique 0-4, and refreshItems hydrates catalog_only Shopify items", async () => {
  const hebrewProduct = {
    options: [
      { name: "צבע", values: ["שחור", "לבן"] },
      { name: "מידה", values: ["XS/S", "S/M", "M/L", "מידה אחת"] },
    ],
    variants: [
      { option1: "שחור", option2: "XS/S" },
      { option1: "שחור", option2: "S/M" },
      { option1: "שחור", option2: "M/L" },
    ],
  };
  assert.deepEqual(vendors.extractShopifySizes(hebrewProduct), ["XS/S", "S/M", "M/L", "מידה אחת"]);

  const denimProduct = {
    options: [{ name: "מידות", values: ["28X32", "W28/L32", "30X32"] }],
    variants: [],
  };
  assert.deepEqual(vendors.extractShopifySizes(denimProduct), ["28X32", "W28/L32", "30X32"]);

  const boutiqueProduct = {
    options: [],
    variants: [
      { option1: "Black", option2: "0" },
      { option1: "Black", option2: "1" },
      { option1: "Black", option2: "2" },
      { option1: "Black", option2: "3" },
    ],
  };
  assert.deepEqual(vendors.extractShopifySizes(boutiqueProduct), ["0", "1", "2", "3"]);

  // refreshItems hydrates catalog_only Shopify items whose sizes array is empty
  const env = createEnv();
  const scoped = Object.assign(Object.create(env), { _scope: "u:hydrate:", _isOwner: false });
  const catalogItem = {
    id: "sacksfashion.com:linen-shirt",
    handle: "linen-shirt",
    domain: "sacksfashion.com",
    vendor: "Sack's",
    title: "Synthetic Linen Shirt",
    price: 320,
    currency: "ILS",
    url: "https://sacksfashion.com/products/linen-shirt",
    category: "top",
    sizes: [],
    catalog_only: true,
  };
  env.DB.rows.set("u:hydrate:wardrobe", {
    value: JSON.stringify({ items: { [catalogItem.id]: catalogItem } }),
    updated_at: Math.floor(Date.now() / 1000),
  });

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const href = typeof input === "string" ? input : input.url;
    if (href.includes("sacksfashion.com/products/linen-shirt.json")) {
      return new Response(
        JSON.stringify({
          product: {
            handle: "linen-shirt",
            options: [{ name: "מידה", values: ["0", "1", "2", "3"] }],
            variants: [
              { id: 101, title: "1", option1: "1", available: true },
              { id: 102, title: "2", option1: "2", available: true },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response("not found", { status: 404 });
  };
  try {
    const refreshed = await vendors.refreshItems(scoped, [catalogItem]);
    assert.deepEqual(refreshed[0].sizes, ["0", "1", "2", "3"]);
    assert.equal(refreshed[0].catalog_only, undefined);
    assert.equal(refreshed[0].variants.length, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("4. Worker API (/api/bootstrap, /api/profile, /api/search) and Stylist/P2B briefs wire size_summary, clearing, and per-item size_recommendation", async () => {
  const env = createEnv();

  // 1. New guest starts with null measurements & size_summary.has_measurements === false
  const boot = await worker.fetch(new Request("https://ensemble.example.com/api/bootstrap"), env);
  assert.equal(boot.status, 200);
  const sid = extractCookieValue(boot, "ens_sid");
  const bootData = await boot.json();
  assert.equal(bootData.profile.bust_cm, null);
  assert.equal(bootData.profile.waist_cm, null);
  assert.equal(bootData.profile.hips_cm, null);
  assert.equal(bootData.size_summary.has_measurements, false);
  assert.deepEqual(bootData.size_summary.items, []);

  // 2. Save measurements -> returns populated size_summary
  const saveRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
      body: JSON.stringify({
        gender: "female",
        height_cm: 166,
        bust_cm: 88,
        waist_cm: 70,
        hips_cm: 96,
        shoe_size: "38",
        shoe_size_system: "EU",
      }),
    }),
    env,
  );
  assert.equal(saveRes.status, 200);
  const saved = await saveRes.json();
  assert.equal(saved.size_summary.has_measurements, true);
  assert.equal(saved.size_summary.categories.tops.display, "M (EU 38)");
  assert.equal(saved.size_summary.categories.shoes.display, "EU 38 / US 8");

  // 3. Clearing a measurement (bust_cm: null) actually persists null!
  const clearRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
      body: JSON.stringify({ bust_cm: null }),
    }),
    env,
  );
  const cleared = await clearRes.json();
  assert.equal(cleared.profile.bust_cm, null);
  assert.equal(cleared.profile.waist_cm, 70);
  assert.equal(cleared.size_summary.categories.tops, null);
  assert.ok(cleared.size_summary.categories.bottoms);

  // Restore bust_cm for search & prompt tests
  await worker.fetch(
    new Request("https://ensemble.example.com/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
      body: JSON.stringify({ bust_cm: 88 }),
    }),
    env,
  );

  // 4. /api/search attaches size_recommendation (both matched and empty-sizes estimated)
  vendors.clearSearchCache();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const href = typeof input === "string" ? input : input.url;
    if (href.includes("sacksfashion.com/search/suggest.json")) {
      return new Response(
        JSON.stringify({
          resources: {
            results: {
              products: [
                {
                  handle: "silk-blouse",
                  title: "Synthetic Silk Blouse",
                  price: "350.00",
                  type: "Top",
                  image: "https://cdn.example.test/blouse.jpg",
                },
              ],
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response("<html></html>", { status: 200, headers: { "Content-Type": "text/html" } });
  };
  try {
    const searchRes = await worker.fetch(
      new Request("https://ensemble.example.com/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
        body: JSON.stringify({ query: "silk blouse", vendor: "sacksfashion.com" }),
      }),
      env,
    );
    assert.equal(searchRes.status, 200);
    const searchData = await searchRes.json();
    assert.equal(searchData.results.length, 1);
    assert.ok(searchData.results[0].size_recommendation);
    assert.equal(searchData.results[0].size_recommendation.estimated, true);
    assert.equal(searchData.results[0].size_recommendation.size, "M (EU 38)");

    // stylist search_products also returns size_recommendation
    const scopedEnv = Object.assign(Object.create(env), { _scope: `u:${sid}:`, _isOwner: false });
    const prof = await store.loadProfile(scopedEnv);
    const toolOut = await stylist.executeTool(
      scopedEnv,
      "search_products",
      { query: "silk blouse", vendor: "sacksfashion.com" },
      prof,
    );
    assert.equal(toolOut.results.length, 1);
    assert.equal(toolOut.results[0].size_recommendation.size, "M (EU 38)");

    // stylist.systemPrompt & prompt2bot.conversationContext both include size_summary
    // and proactive measurement-offer instructions when has_measurements is false
    const sysPrompt = await stylist.systemPrompt(scopedEnv, prof);
    assert.ok(sysPrompt.includes('"size_summary"'));
    assert.ok(sysPrompt.includes("M (EU 38)"));
    assert.ok(sysPrompt.includes("size_summary.has_measurements"));
    assert.ok(sysPrompt.includes("Fit & Sizes"));
    assert.ok(sysPrompt.includes("מידות והתאמה"));

    const p2bCtx = await p2b.conversationContext(scopedEnv);
    assert.ok(p2bCtx.includes('"size_summary"'));
    assert.ok(p2bCtx.includes("M (EU 38)"));
    assert.ok(p2bCtx.includes("size_summary.has_measurements"));
    assert.ok(p2bCtx.includes("Fit & Sizes"));
    assert.ok(p2bCtx.includes("מידות והתאמה"));

    const p2bStatic = p2b.staticPrompt();
    assert.ok(p2bStatic.includes("size_summary.has_measurements"));
    assert.ok(p2bStatic.includes("Fit & Sizes"));
    assert.ok(p2bStatic.includes("מידות והתאמה"));
  } finally {
    globalThis.fetch = originalFetch;
    vendors.clearSearchCache();
  }
});

test("5. Shoe EU <-> US conversion & frontend Fit & Sizes / Board / Wardrobe sizing UX invariants", () => {
  // Women EU <-> US
  assert.equal(sizing.convertShoeSize("38", "EU", "US", "female"), "8");
  assert.equal(sizing.convertShoeSize("8", "US", "EU", "female"), "38");
  assert.equal(clientSizing.convertShoeSize("38", "EU", "US", "female"), "8");
  assert.equal(clientSizing.convertShoeSize("8", "US", "EU", "female"), "38");

  // Men EU <-> US
  assert.equal(sizing.convertShoeSize("44", "EU", "US", "male"), "10");
  assert.equal(sizing.convertShoeSize("10", "US", "EU", "male"), "44");
  assert.equal(sizing.convertShoeSize("43", "EU", "US", "male"), "9.5");
  assert.equal(clientSizing.convertShoeSize("43", "EU", "US", "male"), "9.5");

  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const root = path.resolve(__dirname, "..");
  const html = fs.readFileSync(path.join(root, "app/index.html"), "utf8");
  const profileJs = fs.readFileSync(path.join(root, "app/js/profile.js"), "utf8");
  const boardJs = fs.readFileSync(path.join(root, "app/js/board.js"), "utf8");
  const wardrobeJs = fs.readFileSync(path.join(root, "app/js/wardrobe.js"), "utf8");

  // Live recommended sizes card in Fit & Sizes modal
  assert.match(html, /id="profile-size-summary"/);
  assert.match(profileJs, /renderSizeSummaryCard/);
  assert.match(profileJs, /convertShoeSize/);
  assert.match(profileJs, /payload\[key\]\s*=\s*null/);
  assert.match(profileJs, /ensemble:open-profile/);

  // Board cards show inline fit note, estimated pill, clickable add-measurements CTA, and auto-open size-block
  assert.match(boardJs, /look-card__fit-note/);
  assert.match(boardJs, /size-pill--est/);
  assert.match(boardJs, /size-pill--prompt/);
  assert.match(boardJs, /sizeBlock\.open\s*=\s*true/);

  // Wardrobe search cards display size pill
  assert.match(wardrobeJs, /result-card__size/);
  assert.match(wardrobeJs, /size_recommendation/);
});
