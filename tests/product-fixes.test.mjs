import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import worker from "../worker/index.js";
import * as cart from "../worker/cart.js";
import * as p2b from "../worker/prompt2bot.js";
import * as sizing from "../worker/sizing.js";
import * as state from "../worker/state.js";
import { COUNTRIES, storesForCountry } from "../worker/store.js";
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
  const store = new Map();
  return {
    store,
    async get(key) {
      const entry = store.get(String(key));
      return entry ? String(entry.value) : null;
    },
    async put(key, value, opts = {}) {
      store.set(String(key), { value, metadata: opts.metadata || null });
    },
    async delete(key) {
      store.delete(String(key));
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

test("Strict IL (15 ILS stores) vs US (13 stores) store separation", () => {
  const il = storesForCountry("IL");
  const us = storesForCountry("US");

  assert.equal(COUNTRIES.IL.stores.length, 15);
  assert.equal(il.length, 15);
  assert.equal(COUNTRIES.US.stores.length, 13);
  assert.equal(us.length, 13);

  const expectedIlDomains = [
    "il.shein.com",
    "www2.hm.com",
    "www.zara.com",
    "www.terminalx.com",
    "americaneagle.terminalx.com",
    "fox.co.il",
    "renuar.co.il",
    "adikastyle.com",
    "twentyfourseven.co.il",
    "storyonline.co.il",
    "stevemadden.co.il",
    "belleandsue.co.il",
    "sacksfashion.com",
    "trestlv.com",
    "holylandcivilians.com",
  ];
  assert.deepEqual(il.map((s) => s.domain), expectedIlDomains);
  for (const store of il) {
    assert.equal(store.currency, "ILS", `${store.name} in IL must use ILS`);
  }

  const expectedUsDomains = [
    "us.shein.com",
    "www2.hm.com",
    "www.zara.com",
    "www.ae.com",
    "edikted.com",
    "fashionnova.com",
    "ohpolly.com",
    "gymshark.com",
    "whitefoxboutique.com",
    "meshki.com",
    "brandymelvilleusa.com",
    "allbirds.com",
    "motelrocks.com",
  ];
  assert.deepEqual(us.map((s) => s.domain), expectedUsDomains);

  const ilSet = new Set(il.map((s) => s.domain));
  for (const usOnly of ["www.ae.com", "edikted.com", "motelrocks.com", "brandymelvilleusa.com", "allbirds.com", "fashionnova.com"]) {
    assert.ok(!ilSet.has(usOnly), `${usOnly} must NOT be in IL`);
  }
  const usSet = new Set(us.map((s) => s.domain));
  for (const ilOnly of ["americaneagle.terminalx.com", "fox.co.il", "renuar.co.il", "www.terminalx.com", "adikastyle.com", "sacksfashion.com"]) {
    assert.ok(!usSet.has(ilOnly), `${ilOnly} must NOT be in US`);
  }
});

test("Cloudflare request.cf.country geo defaults for brand-new guests without clobbering saved profiles or owner", async () => {
  const env = createEnv();
  env.DB.rows.set("profile", {
    value: JSON.stringify({
      name: "Synthetic Owner",
      country: "IL",
      currency: "ILS",
      budget: 600,
      unit: "cm",
      shoe_size: "38",
      shoe_size_system: "EU",
    }),
    updated_at: 1700000000,
  });

  // 1. Brand-new US guest gets US / USD / 150 / in / US shoe system + 13 US stores
  const usBoot = await worker.fetch(
    requestWithCf("https://ensemble.example.com/api/bootstrap", {}, { country: "US" }),
    env,
  );
  assert.equal(usBoot.status, 200);
  const usSid = extractCookieValue(usBoot, "ens_sid");
  const usData = await usBoot.json();
  assert.equal(usData.profile.country, "US");
  assert.equal(usData.profile.currency, "USD");
  assert.equal(usData.profile.budget, 150);
  assert.equal(usData.profile.unit, "in");
  assert.equal(usData.profile.shoe_size_system, "US");
  assert.equal(usData.vendors.length, 13);
  assert.ok(usData.vendors.some((v) => v.domain === "edikted.com"));
  assert.ok(!usData.vendors.some((v) => v.domain === "fox.co.il"));

  // Subsequent request without cf still preserves the US guest's saved profile
  const usState = await worker.fetch(
    new Request("https://ensemble.example.com/api/state", {
      headers: { Cookie: `ens_sid=${usSid}` },
    }),
    env,
  );
  const usStateData = await usState.json();
  assert.equal(usStateData.profile.country, "US");
  assert.equal(usStateData.profile.currency, "USD");
  assert.equal(usStateData.profile.budget, 150);

  // 2. Brand-new non-US guest defaults to IL / ILS / 500 / cm / EU + 15 IL stores
  const ilBoot = await worker.fetch(
    requestWithCf("https://ensemble.example.com/api/bootstrap", {}, { country: "IL" }),
    env,
  );
  const ilSid = extractCookieValue(ilBoot, "ens_sid");
  const ilData = await ilBoot.json();
  assert.equal(ilData.profile.country, "IL");
  assert.equal(ilData.profile.currency, "ILS");
  assert.equal(ilData.profile.budget, 500);
  assert.equal(ilData.profile.unit, "cm");
  assert.equal(ilData.profile.shoe_size_system, "EU");
  assert.equal(ilData.vendors.length, 15);

  // 3. Returning guest who explicitly saved IL profile is NOT clobbered when visiting from US
  await worker.fetch(
    new Request("https://ensemble.example.com/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${ilSid}` },
      body: JSON.stringify({ country: "IL", currency: "ILS", budget: 777 }),
    }),
    env,
  );
  const ilFromUs = await worker.fetch(
    requestWithCf(
      "https://ensemble.example.com/api/state",
      { headers: { Cookie: `ens_sid=${ilSid}` } },
      { country: "US" },
    ),
    env,
  );
  const ilFromUsData = await ilFromUs.json();
  assert.equal(ilFromUsData.profile.country, "IL");
  assert.equal(ilFromUsData.profile.currency, "ILS");
  assert.equal(ilFromUsData.profile.budget, 777);

  // 4. Owner visiting from US is NOT clobbered
  const ownerRes = await worker.fetch(
    requestWithCf(
      "https://ensemble.example.com/api/bootstrap",
      { headers: { Authorization: `Basic ${btoa("owner:synthetic-owner-pass")}` } },
      { country: "US" },
    ),
    env,
  );
  const ownerData = await ownerRes.json();
  assert.equal(ownerData.owner, true);
  assert.equal(ownerData.profile.country, "IL");
  assert.equal(ownerData.profile.budget, 600);
});

test("Dynamic Stylist AI prompts, brief fields, and strict out-of-region search rejection", async () => {
  const env = createEnv();
  const ilEnv = Object.assign(Object.create(env), { _scope: "u:ilguest:", _isOwner: false });
  const usEnv = Object.assign(Object.create(env), { _scope: "u:usguest:", _isOwner: false });

  // Save synthetic profiles including underbust_cm, shoe_size, shoe_size_system, age
  const updIl = await stylist.executeTool(
    ilEnv,
    "update_profile",
    { country: "IL", currency: "ILS", underbust_cm: 73, shoe_size: "38", shoe_size_system: "EU", age: 29 },
    { country: "IL" },
  );
  assert.equal(updIl.ok, true);
  assert.equal(updIl.underbust_cm, 73);
  assert.equal(updIl.shoe_size, "38");
  assert.equal(updIl.shoe_size_system, "EU");
  assert.equal(updIl.age, 29);

  await stylist.executeTool(
    usEnv,
    "update_profile",
    { country: "US", currency: "USD", budget: 150, underbust_cm: 75, shoe_size: "8", shoe_size_system: "US", age: 31 },
    { country: "US" },
  );

  // Check IL prompts & context: contain IL stores + brief fields, ZERO US-only stores
  const ilSys = await stylist.systemPrompt(ilEnv, {
    country: "IL",
    currency: "ILS",
    budget: 500,
    underbust_cm: 73,
    shoe_size: "38",
    shoe_size_system: "EU",
    age: 29,
  });
  assert.ok(ilSys.includes("Terminal X (www.terminalx.com)"));
  assert.ok(ilSys.includes("Belle & Sue (belleandsue.co.il)"));
  assert.ok(ilSys.includes('"underbust":73'));
  assert.ok(ilSys.includes('"shoe_size":"38"'));
  assert.ok(ilSys.includes('"age":29'));
  for (const usOnly of ["edikted.com", "fashionnova.com", "motelrocks.com", "brandymelvilleusa.com", "allbirds.com"]) {
    assert.ok(!ilSys.includes(usOnly), `IL systemPrompt leaked US store: ${usOnly}`);
  }

  const ilCtx = await p2b.conversationContext(ilEnv);
  assert.ok(ilCtx.includes("Terminal X (www.terminalx.com)"));
  assert.ok(ilCtx.includes('"underbust": 73'));
  assert.ok(ilCtx.includes('"shoe_size": "38"'));
  assert.ok(ilCtx.includes('"age": 29'));
  assert.ok(!ilCtx.includes("edikted.com"));

  // Check US prompts & context: contain US stores, ZERO IL-only stores
  const usSys = await stylist.systemPrompt(usEnv, {
    country: "US",
    currency: "USD",
    budget: 150,
    underbust_cm: 75,
    shoe_size: "8",
    shoe_size_system: "US",
    age: 31,
  });
  assert.ok(usSys.includes("Edikted (edikted.com)"));
  assert.ok(usSys.includes("Fashion Nova (fashionnova.com)"));
  for (const ilOnly of ["fox.co.il", "renuar.co.il", "www.terminalx.com", "belleandsue.co.il", "sacksfashion.com"]) {
    assert.ok(!usSys.includes(ilOnly), `US systemPrompt leaked IL store: ${ilOnly}`);
  }

  const usCtx = await p2b.conversationContext(usEnv);
  assert.ok(usCtx.includes("Edikted (edikted.com)"));
  assert.ok(!usCtx.includes("fox.co.il"));
  assert.ok(!usCtx.includes("www.terminalx.com"));

  // Strict out-of-region search rejection (no network needed)
  const ilBlocked = await stylist.executeTool(
    ilEnv,
    "search_products",
    { query: "dress", vendor: "edikted.com" },
    { country: "IL" },
  );
  assert.equal(ilBlocked.count, 0);
  assert.deepEqual(ilBlocked.results, []);
  assert.match(ilBlocked.error, /not available for Israel/i);

  const usBlocked = await stylist.executeTool(
    usEnv,
    "search_products",
    { query: "dress", vendor: "fox.co.il" },
    { country: "US" },
  );
  assert.equal(usBlocked.count, 0);
  assert.deepEqual(usBlocked.results, []);
  assert.match(usBlocked.error, /not available for United States/i);

  // Direct vendors.search() also blocks out-of-region vendor cleanly
  const directIlBlocked = await vendors.search(ilEnv, "dress", "edikted.com", 0, 5);
  assert.deepEqual(directIlBlocked, []);
  const directUsBlocked = await vendors.search(usEnv, "dress", "fox.co.il", 0, 5);
  assert.deepEqual(directUsBlocked, []);
});

test("Category-aware sizing: shoes (EU/US/empty), accessories/bags, and tops vs bottoms vs dresses", () => {
  const baseProfile = {
    gender: "female",
    height_cm: 168,
    bust_cm: 88,
    waist_cm: 70,
    hips_cm: 96,
    inseam_cm: 78,
    shoulder_cm: 39,
    fit: "regular",
    country: "IL",
    shoe_size: "",
    shoe_size_system: "EU",
  };

  // 1. Shoes with NO shoe_size entered -> never bust/waist/hip
  const shoeItemEu = {
    category: "shoes",
    domain: "stevemadden.co.il",
    sizes: ["36", "37", "38", "39", "40"],
  };
  const noShoeRec = sizing.recommend(shoeItemEu, baseProfile);
  assert.equal(noShoeRec.recommended, null);
  assert.equal(noShoeRec.basis, "Shoe size not set");
  assert.match(noShoeRec.note, /shoe size/i);
  assert.doesNotMatch(`${noShoeRec.note} ${noShoeRec.basis}`, /bust|waist|hip/i);

  // 2. Shoes with EU 38 on EU store
  const euRec = sizing.recommend(shoeItemEu, { ...baseProfile, shoe_size: "38", shoe_size_system: "EU" });
  assert.equal(euRec.size, "38");
  assert.equal(euRec.recommended, "38");
  assert.equal(euRec.basis, "Shoe size EU 38");
  assert.match(euRec.note, /Matches your EU 38 shoe size/i);
  assert.doesNotMatch(`${euRec.note} ${euRec.basis}`, /bust|waist|hip/i);

  // 3. Shoes with US 8 (female) against EU store sizes -> maps US 8W to EU 38
  const usWToEu = sizing.recommend(shoeItemEu, {
    ...baseProfile,
    gender: "female",
    shoe_size: "8",
    shoe_size_system: "US",
  });
  assert.equal(usWToEu.size, "38");
  assert.equal(usWToEu.basis, "Shoe size US 8");

  // 4. Shoes with US 10 (male) against EU store sizes -> maps US 10M to EU 44
  const usMToEu = sizing.recommend(
    { category: "shoes", domain: "storyonline.co.il", sizes: ["41", "42", "43", "44", "45"] },
    { ...baseProfile, gender: "male", shoe_size: "10", shoe_size_system: "US" },
  );
  assert.equal(usMToEu.size, "44");
  assert.equal(usMToEu.basis, "Shoe size US 10");

  // 5. Shoes with EU 38 against US store (allbirds.com) sizes ["6","7","8","9"]
  const euToUs = sizing.recommend(
    { category: "shoes", domain: "allbirds.com", sizes: ["6", "7", "8", "9"] },
    { ...baseProfile, gender: "female", shoe_size: "38", shoe_size_system: "EU" },
  );
  assert.equal(euToUs.size, "8");
  assert.equal(euToUs.basis, "Shoe size EU 38");

  // 6. Bags & accessories -> One size, never bust/waist/hip
  const bagRec = sizing.recommend({ category: "bag", domain: "sacksfashion.com", sizes: [] }, baseProfile);
  assert.equal(bagRec.size, "One size");
  assert.doesNotMatch(`${bagRec.note} ${bagRec.basis}`, /bust|waist|hip/i);

  const accRec = sizing.recommend({ category: "accessory", domain: "fox.co.il", sizes: ["One Size"] }, baseProfile);
  assert.equal(accRec.size, "One size");
  assert.doesNotMatch(`${accRec.note} ${accRec.basis}`, /bust|waist|hip/i);

  // 7. Tops & outerwear -> bust & shoulder only, NEVER hips or waist in basis
  const topRec = sizing.recommend(
    { category: "top", domain: "sacksfashion.com", sizes: ["XS", "S", "M", "L"] },
    baseProfile,
  );
  assert.ok(["S", "M"].includes(topRec.size));
  assert.match(topRec.basis, /Bust 88 cm/i);
  assert.match(topRec.basis, /Shoulder 39 cm/i);
  assert.doesNotMatch(topRec.basis, /Hips|Waist/i);

  // 8. Bottoms -> waist & hips (+ inseam), NEVER bust in basis; handles EU numeric & denim waist
  const bottomRec = sizing.recommend(
    { category: "bottom", domain: "renuar.co.il", sizes: ["34", "36", "38", "40", "42"] },
    baseProfile,
  );
  assert.ok(["36", "38"].includes(bottomRec.size));
  assert.match(bottomRec.basis, /Waist 70 cm/i);
  assert.match(bottomRec.basis, /Hips 96 cm/i);
  assert.doesNotMatch(bottomRec.basis, /Bust/i);

  const denimRec = sizing.recommend(
    { category: "bottom", domain: "www.terminalx.com", sizes: ["25", "26", "27", "28", "29", "30"] },
    baseProfile,
  );
  assert.ok(["27", "28"].includes(denimRec.size));
  assert.doesNotMatch(denimRec.basis, /Bust/i);

  // 9. Dress -> bust, waist & hips; relaxed/oversized shifts size up cleanly
  const dressRegular = sizing.recommend(
    { category: "dress", domain: "sacksfashion.com", sizes: ["XS", "S", "M", "L", "XL"] },
    { ...baseProfile, fit: "regular" },
  );
  const dressOversized = sizing.recommend(
    { category: "dress", domain: "sacksfashion.com", sizes: ["XS", "S", "M", "L", "XL"] },
    { ...baseProfile, fit: "oversized" },
  );
  assert.match(dressRegular.basis, /Bust 88 cm/i);
  assert.match(dressRegular.basis, /Waist 70 cm/i);
  assert.match(dressRegular.basis, /Hips 96 cm/i);
  const order = ["XS", "S", "M", "L", "XL"];
  assert.ok(order.indexOf(dressOversized.size) >= order.indexOf(dressRegular.size));
});

test("Accurate can_cart: false for shopify_html / hm / terminalx / shein, true for real Shopify JSON stores", async () => {
  const env = createEnv();
  const profile = { country: "IL", currency: "ILS", bust_cm: 88, waist_cm: 70, hips_cm: 96 };

  const foxItem = await state.presentItem(
    env,
    {
      id: "fox.co.il:linen-shirt",
      handle: "linen-shirt",
      domain: "fox.co.il",
      vendor: "Fox",
      title: "Synthetic Linen Shirt",
      price: 129,
      currency: "ILS",
      url: "https://fox.co.il/products/linen-shirt",
      category: "top",
      sizes: ["S", "M"],
      variants: [{ id: "111", option1: "M", available: true }],
    },
    profile,
  );
  assert.equal(foxItem.can_cart, false);
  assert.equal(foxItem.cart_url, "");

  const hmItem = await state.presentItem(
    env,
    {
      id: "www2.hm.com:123456",
      handle: "123456",
      domain: "www2.hm.com",
      vendor: "H&M Israel",
      title: "Synthetic Knit",
      price: 149,
      currency: "ILS",
      url: "https://www2.hm.com/he_il/productpage.123456.html",
      category: "top",
      sizes: ["S", "M"],
    },
    profile,
  );
  assert.equal(hmItem.can_cart, false);
  assert.equal(hmItem.cart_url, "");

  const txItem = await state.presentItem(
    env,
    {
      id: "www.terminalx.com:tx123",
      handle: "tx123",
      domain: "www.terminalx.com",
      vendor: "Terminal X",
      title: "Synthetic Jeans",
      price: 199,
      currency: "ILS",
      url: "https://www.terminalx.com/tx123",
      category: "bottom",
      sizes: ["S", "M"],
    },
    profile,
  );
  assert.equal(txItem.can_cart, false);
  assert.equal(txItem.cart_url, "");

  const sheinItem = await state.presentItem(
    env,
    {
      id: "il.shein.com:98765",
      handle: "98765",
      domain: "il.shein.com",
      vendor: "SHEIN",
      title: "Synthetic Dress",
      price: 89,
      currency: "ILS",
      url: "https://il.shein.com/p-98765.html",
      category: "dress",
      sizes: ["S", "M"],
    },
    profile,
  );
  assert.equal(sheinItem.can_cart, false);

  const emptyShopifyItem = await state.presentItem(
    env,
    {
      id: "sacksfashion.com:no-vars",
      handle: "no-vars",
      domain: "sacksfashion.com",
      vendor: "Sack's",
      title: "Synthetic Blazer",
      price: 390,
      currency: "ILS",
      url: "https://sacksfashion.com/products/no-vars",
      category: "outerwear",
      sizes: ["S", "M"],
      variants: [],
    },
    profile,
  );
  assert.equal(emptyShopifyItem.can_cart, false);

  const realShopifyItem = await state.presentItem(
    env,
    {
      id: "sacksfashion.com:linen-blazer",
      handle: "linen-blazer",
      domain: "sacksfashion.com",
      vendor: "Sack's",
      title: "Synthetic Linen Blazer",
      price: 390,
      currency: "ILS",
      url: "https://sacksfashion.com/products/linen-blazer",
      category: "outerwear",
      sizes: ["S", "M"],
      variants: [
        { id: "9001", option1: "S", available: true },
        { id: "9002", option1: "M", available: true },
      ],
    },
    profile,
  );
  assert.equal(realShopifyItem.can_cart, true);
  assert.match(realShopifyItem.cart_url, /^https:\/\/sacksfashion\.com\/cart\/900[12]:1$/);
});

test("Manual price override respects currency without double-conversion", async () => {
  const env = createEnv();
  const scoped = Object.assign(Object.create(env), { _scope: "u:price:", _isOwner: false });

  env.DB.rows.set("u:price:wardrobe", {
    value: JSON.stringify({
      items: {
        "edikted.com:tee": {
          id: "edikted.com:tee",
          handle: "tee",
          domain: "edikted.com",
          vendor: "Edikted",
          title: "Synthetic Rib Tee",
          price: 40,
          currency: "USD",
          url: "https://edikted.com/products/tee",
          category: "top",
          sizes: ["S", "M"],
          price_checked_at: Date.now(),
        },
      },
    }),
    updated_at: Math.floor(Date.now() / 1000),
  });

  // Override in ILS -> displaying in ILS shows exact 150 (NOT 150 * 3.7 = 555!)
  const updated = await vendors.setPriceOverride(scoped, "edikted.com:tee", 150, "ILS");
  const inIls = await state.presentItem(scoped, updated, { currency: "ILS", bust_cm: 86 });
  assert.equal(inIls.price, 150);
  assert.equal(inIls.currency, "ILS");
  assert.equal(inIls.price_overridden, true);
  assert.equal(inIls.price_override_currency, "ILS");

  // Switching display to USD converts 150 ILS -> USD once
  const inUsd = await state.presentItem(scoped, updated, { currency: "USD", bust_cm: 86 });
  assert.equal(inUsd.currency, "USD");
  assert.equal(inUsd.price, Math.round((150 / 3.7) * 100) / 100);
});

test("wrapAffiliateUrl: pass-through when unset, query-param and template wrapping, applied in presentItem & /api/cart", async () => {
  const raw = "https://sacksfashion.com/products/linen-blazer";
  // 1. Clean pass-through when unset or invalid
  assert.equal(cart.wrapAffiliateUrl(raw, "sacksfashion.com", {}), raw);
  assert.equal(
    cart.wrapAffiliateUrl(raw, "sacksfashion.com", { AFFILIATE_CONFIG_JSON: "not-json" }),
    raw,
  );

  // 2. Query-param wrapping (vendor-specific and wildcard)
  const envParam = createEnv({
    AFFILIATE_CONFIG_JSON: JSON.stringify({
      "sacksfashion.com": { param: "ref", value: "ensemble_il" },
      "*": { param: "utm_source", value: "ensemble" },
    }),
  });
  assert.equal(
    cart.wrapAffiliateUrl(raw, "sacksfashion.com", envParam),
    "https://sacksfashion.com/products/linen-blazer?ref=ensemble_il",
  );
  assert.equal(
    cart.wrapAffiliateUrl("https://fox.co.il/products/shirt", "fox.co.il", envParam),
    "https://fox.co.il/products/shirt?utm_source=ensemble",
  );

  // 3. Template wrapping
  const envTpl = createEnv({
    AFFILIATE_CONFIG_JSON: JSON.stringify({
      "sacksfashion.com": { template: "https://go.ensemble.test/out?u={url}&v={vendor}" },
    }),
  });
  assert.equal(
    cart.wrapAffiliateUrl(raw, "sacksfashion.com", envTpl),
    `https://go.ensemble.test/out?u=${encodeURIComponent(raw)}&v=sacksfashion.com`,
  );

  // 4. Applied in presentItem and /api/cart redirect
  const item = {
    id: "sacksfashion.com:linen-blazer",
    handle: "linen-blazer",
    domain: "sacksfashion.com",
    vendor: "Sack's",
    title: "Synthetic Linen Blazer",
    price: 390,
    currency: "ILS",
    url: raw,
    category: "outerwear",
    sizes: ["S", "M"],
    variants: [{ id: "9001", option1: "S", available: true }],
  };
  const presented = await state.presentItem(envParam, item, { currency: "ILS", bust_cm: 86 });
  assert.equal(presented.url, "https://sacksfashion.com/products/linen-blazer?ref=ensemble_il");
  assert.equal(presented.cart_url, "https://sacksfashion.com/cart/9001:1?ref=ensemble_il");

  // /api/cart redirect wraps Location header
  const boot = await worker.fetch(new Request("https://ensemble.example.com/api/bootstrap"), envParam);
  const sid = extractCookieValue(boot, "ens_sid");
  envParam.DB.rows.set(`u:${sid}:wardrobe`, {
    value: JSON.stringify({ items: { [item.id]: item } }),
    updated_at: Math.floor(Date.now() / 1000),
  });
  const cartRes = await worker.fetch(
    new Request(
      `https://ensemble.example.com/api/cart?item_id=${encodeURIComponent(item.id)}&size=S`,
      { headers: { Cookie: `ens_sid=${sid}` } },
    ),
    envParam,
  );
  assert.equal(cartRes.status, 302);
  assert.equal(cartRes.headers.get("Location"), "https://sacksfashion.com/cart/9001:1?ref=ensemble_il");
});

test("Frontend UX & CSS polish invariants (no ₪0 flash, shoe size input, unit padding, RTL dir=auto, no SHEIN hardcode, image fallback)", () => {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const root = path.resolve(__dirname, "..");
  const html = fs.readFileSync(path.join(root, "app/index.html"), "utf8");
  const css = fs.readFileSync(path.join(root, "app/css/styles.css"), "utf8");
  const savedJs = fs.readFileSync(path.join(root, "app/js/saved.js"), "utf8");
  const domJs = fs.readFileSync(path.join(root, "app/js/dom.js"), "utf8");
  const boardJs = fs.readFileSync(path.join(root, "app/js/board.js"), "utf8");
  const chatJs = fs.readFileSync(path.join(root, "app/js/chat.js"), "utf8");
  const wardrobeJs = fs.readFileSync(path.join(root, "app/js/wardrobe.js"), "utf8");

  // No initial ₪0 flash on saved-total or budget-total
  assert.doesNotMatch(html, /id="saved-total">₪0</);
  assert.doesNotMatch(html, /id="budget-total">₪0</);

  // Shoe size input in #measurement-fields
  assert.match(html, /data-shoe-size/);
  assert.match(html, /id="shoe-size-unit"/);

  // No hardcoded SHEIN copy or "Saved in this browser"
  assert.doesNotMatch(savedJs, /at SHEIN|your SHEIN app/);
  assert.doesNotMatch(html, /Saved in this browser/);
  assert.match(html, /Saved to your private session/);

  // Unit overlap protection & number spinner hiding
  assert.match(css, /\.field--unit input[\s\S]*padding-right:\s*54px/);
  assert.match(css, /-webkit-outer-spin-button/);

  // Hebrew/RTL dir="auto"
  assert.match(html, /id="chat-input"[^>]*dir="auto"/);
  assert.match(html, /id="search-input"[^>]*dir="auto"/);
  assert.match(boardJs, /class="look-card__title"[^>]*dir="auto"/);
  assert.match(wardrobeJs, /class="result-card__title"[^>]*dir="auto"/);
  assert.match(savedJs, /class="saved-row__title"[^>]*dir="auto"/);
  assert.match(chatJs, /class="msg__text"[^>]*dir="auto"/);

  // No opacity=0 blank broken image fallback
  assert.doesNotMatch(domJs, /this\.style\.opacity=0/);
  assert.doesNotMatch(boardJs, /this\.style\.opacity=0/);
  assert.match(domJs, /img-fallback/);
});
