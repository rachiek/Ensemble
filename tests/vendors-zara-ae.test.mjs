import test from "node:test";
import assert from "node:assert/strict";

import worker from "../worker/index.js";
import * as cart from "../worker/cart.js";
import {
  COUNTRIES,
  loadVendors,
  mergeDefaultVendors,
  normalizePreferredStores,
  putDoc,
  storesForCountry,
  vendorsForCountry,
} from "../worker/store.js";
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

function createEnv() {
  const db = createMockD1();
  db.rows.set("rates", {
    value: JSON.stringify({
      at: Math.floor(Date.now() / 1000),
      rates: { USD: 1, ILS: 3.7, EUR: 0.92, GBP: 0.79 },
    }),
    updated_at: Math.floor(Date.now() / 1000),
  });
  return {
    DB: db,
    CACHE: {
      async get() { return null; },
      async put() {},
      async delete() {},
    },
    APP_PASSWORD: "synthetic-owner-pass",
    APP_SECRET: "synthetic-secret-key",
  };
}

test("Registry includes Zara & American Eagle for IL (15) and US (13) with strict isolation, auto-seeding, and preferred_stores compatibility", async () => {
  const ilStores = storesForCountry("IL");
  const usStores = storesForCountry("US");

  assert.equal(COUNTRIES.IL.stores.length, 15);
  assert.equal(ilStores.length, 15);
  assert.equal(COUNTRIES.US.stores.length, 13);
  assert.equal(usStores.length, 13);

  const zaraIl = ilStores.find((s) => s.domain === "www.zara.com");
  assert.ok(zaraIl);
  assert.equal(zaraIl.name, "Zara Israel");
  assert.equal(zaraIl.currency, "ILS");
  assert.equal(zaraIl.platform, "zara");
  assert.equal(zaraIl.market, "il");
  assert.equal(zaraIl.storeId, 11747);

  const aeIl = ilStores.find((s) => s.domain === "americaneagle.terminalx.com");
  assert.ok(aeIl);
  assert.equal(aeIl.name, "American Eagle Israel");
  assert.equal(aeIl.currency, "ILS");
  assert.equal(aeIl.platform, "terminalx");
  assert.equal(aeIl.brandQuery, "american eagle");

  const zaraUs = usStores.find((s) => s.domain === "www.zara.com");
  assert.ok(zaraUs);
  assert.equal(zaraUs.name, "Zara US");
  assert.equal(zaraUs.currency, "USD");
  assert.equal(zaraUs.platform, "zara");
  assert.equal(zaraUs.market, "us");
  assert.equal(zaraUs.storeId, 11719);

  const aeUs = usStores.find((s) => s.domain === "www.ae.com");
  assert.ok(aeUs);
  assert.equal(aeUs.name, "American Eagle US");
  assert.equal(aeUs.currency, "USD");
  assert.equal(aeUs.platform, "ae_us");

  // Strict cross-country isolation
  assert.ok(!ilStores.some((s) => s.domain === "www.ae.com"));
  assert.ok(!usStores.some((s) => s.domain === "americaneagle.terminalx.com"));

  // vendorMatches does NOT conflate Terminal X and American Eagle Israel
  const txIl = ilStores.find((s) => s.domain === "www.terminalx.com");
  assert.equal(vendors.vendorMatches(txIl, "americaneagle.terminalx.com"), false);
  assert.equal(vendors.vendorMatches(aeIl, "www.terminalx.com"), false);
  assert.equal(vendors.vendorMatches(aeIl, "American Eagle"), true);
  assert.equal(vendors.vendorMatches(zaraIl, "Zara"), true);
  assert.equal(vendors.vendorMatches(aeUs, "American Eagle"), true);

  // preferred_stores aliases stay strictly inside active country
  assert.deepEqual(
    normalizePreferredStores(["Zara", "American Eagle", "www.ae.com"], "IL"),
    ["www.zara.com", "americaneagle.terminalx.com"],
  );
  assert.deepEqual(
    normalizePreferredStores(["aeo.co.il"], "IL"),
    ["americaneagle.terminalx.com"],
  );
  assert.deepEqual(
    normalizePreferredStores(["Zara", "American Eagle", "americaneagle.terminalx.com"], "US"),
    ["www.zara.com", "www.ae.com"],
  );

  // Returning visitors with legacy 13 IL / 11 US vendor rows auto-merge Zara & AE
  const env = createEnv();
  const legacyIl = ilStores.filter(
    (s) => s.domain !== "www.zara.com" && s.domain !== "americaneagle.terminalx.com",
  );
  assert.equal(legacyIl.length, 13);
  await putDoc(env, "profile", { country: "IL", currency: "ILS" });
  await putDoc(env, "vendors", legacyIl);
  const mergedIl = vendorsForCountry(await loadVendors(env), "IL");
  assert.equal(mergedIl.length, 15);
  assert.ok(mergedIl.some((s) => s.domain === "www.zara.com"));
  assert.ok(mergedIl.some((s) => s.domain === "americaneagle.terminalx.com"));

  const legacyUs = usStores.filter(
    (s) => s.domain !== "www.zara.com" && s.domain !== "www.ae.com",
  );
  assert.equal(legacyUs.length, 11);
  const mergedUs = vendorsForCountry(mergeDefaultVendors(legacyUs, "US"), "US");
  assert.equal(mergedUs.length, 13);
  assert.ok(mergedUs.some((s) => s.domain === "www.zara.com"));
  assert.ok(mergedUs.some((s) => s.domain === "www.ae.com"));

  // Neither Zara nor AE supports Shopify direct cart links
  assert.equal(cart.supportsDirectCart({ domain: "www.zara.com", handle: "123" }), false);
  assert.equal(cart.supportsDirectCart({ domain: "www.ae.com", handle: "0437_6573_482" }), false);
  assert.equal(
    cart.supportsDirectCart({ domain: "americaneagle.terminalx.com", handle: "K290885202" }),
    false,
  );
});

test("parseZaraResult parses IL (ILS) & US (USD) payloads, skips KID/0-price/out-of-stock, and builds real region URLs", () => {
  const ilEntry = storesForCountry("IL").find((s) => s.domain === "www.zara.com");
  const usEntry = storesForCountry("US").find((s) => s.domain === "www.zara.com");

  const sampleRow = {
    content: {
      id: 557823596,
      type: "Product",
      name: "ZW COLLECTION HIGH-WAIST BAGGY-FIT JEANS",
      price: 23900,
      sectionName: "WOMAN",
      familyName: "TROUSERS",
      subfamilyName: "Denim",
      availability: "in_stock",
      seo: {
        keyword: "zw-collection-high-waist-baggy-fit-jeans",
        seoProductId: "06840256",
        discernProductId: 557823596,
      },
      detail: {
        colors: [
          {
            name: "Mid-blue",
            price: 23900,
            xmedia: [
              {
                type: "image",
                url: "https://static.zara.net/assets/public/sample/06840256-p.jpg?ts=1&w={width}",
              },
            ],
          },
        ],
      },
    },
  };

  const ilItem = vendors.parseZaraResult(sampleRow, ilEntry);
  assert.ok(ilItem);
  assert.equal(ilItem.vendor, "Zara Israel");
  assert.equal(ilItem.domain, "www.zara.com");
  assert.equal(ilItem.price, 239);
  assert.equal(ilItem.currency, "ILS");
  assert.equal(
    ilItem.url,
    "https://www.zara.com/il/en/zw-collection-high-waist-baggy-fit-jeans-p06840256.html?v1=557823596",
  );
  assert.equal(
    ilItem.remote_image,
    "https://static.zara.net/assets/public/sample/06840256-p.jpg?ts=1&w=850",
  );
  assert.equal(ilItem.category, "bottom");

  const usRow = structuredClone(sampleRow);
  usRow.content.price = 6993;
  const usItem = vendors.parseZaraResult(usRow, usEntry);
  assert.ok(usItem);
  assert.equal(usItem.vendor, "Zara US");
  assert.equal(usItem.price, 69.93);
  assert.equal(usItem.currency, "USD");
  assert.ok(usItem.url.startsWith("https://www.zara.com/us/en/"));
  assert.ok(!usItem.url.includes("/il/"));

  // Skips kids, 0-price, and out_of_stock
  const kidRow = structuredClone(sampleRow);
  kidRow.content.sectionName = "KID";
  assert.equal(vendors.parseZaraResult(kidRow, ilEntry), null);

  const zeroRow = structuredClone(sampleRow);
  zeroRow.content.price = 0;
  zeroRow.content.detail.colors[0].price = 0;
  assert.equal(vendors.parseZaraResult(zeroRow, ilEntry), null);

  const oosRow = structuredClone(sampleRow);
  oosRow.content.availability = "out_of_stock";
  assert.equal(vendors.parseZaraResult(oosRow, ilEntry), null);
});

test("American Eagle Israel (Terminal X brandQuery) filters strictly to AMERICAN EAGLE and emits clickable terminalx.com ILS URLs", async () => {
  const aeIlEntry = storesForCountry("IL").find(
    (s) => s.domain === "americaneagle.terminalx.com",
  );

  const aeProduct = {
    sku: "K290885202",
    name: "ג'ינס בגזרה ישרה ורחבה",
    url_key: "k290885202",
    defaultColorValueIndex: 9465,
    div_top_code: "1",
    stock_status2: "IN_STOCK",
    tx_labels: { brand: "AMERICAN EAGLE", div_top: "נשים", div: "מכנסיים", color_group: "כחול" },
    image: { url: "https://media.terminalx.com/pub/media/catalog/product/k290885202.jpg" },
    price_range: { minimum_price: { final_price: { value: 179.94, currency: "ILS" } } },
  };
  const nonAeProduct = {
    sku: "W999999999",
    name: "ג'ינס בגזרה גבוהה",
    url_key: "w999999999",
    div_top_code: "1",
    stock_status2: "IN_STOCK",
    tx_labels: { brand: "TERMINAL X", div_top: "נשים", div: "מכנסיים", color_group: "שחור" },
    image: { url: "https://media.terminalx.com/pub/media/catalog/product/w999999999.jpg" },
    price_range: { minimum_price: { final_price: { value: 149.9, currency: "ILS" } } },
  };

  assert.equal(vendors.terminalXMatchesBrand(aeProduct, "american eagle"), true);
  assert.equal(vendors.terminalXMatchesBrand(nonAeProduct, "american eagle"), false);

  const parsed = vendors.terminalXResult(aeProduct, aeIlEntry, aeIlEntry.domain);
  assert.equal(parsed.id, "americaneagle.terminalx.com:K290885202");
  assert.equal(parsed.domain, "americaneagle.terminalx.com");
  assert.equal(parsed.vendor, "American Eagle Israel");
  assert.equal(parsed.price, 179.94);
  assert.equal(parsed.currency, "ILS");
  assert.equal(parsed.url, "https://www.terminalx.com/k290885202?color=9465");

  // Full searchVendor test with mocked Terminal X HTML containing mixed brands
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    const html = `<script>window.__INITIAL_STATE__ = {"listing":{"items":${JSON.stringify([
      nonAeProduct,
      aeProduct,
    ])}}};</script>`;
    return new Response(html, { status: 200, headers: { "Content-Type": "text/html" } });
  };
  try {
    const items = await vendors.searchVendor(aeIlEntry, "jeans", 5, { gender: "female" });
    assert.equal(items.length, 1);
    assert.equal(items[0].id, "americaneagle.terminalx.com:K290885202");
    assert.equal(items[0].url, "https://www.terminalx.com/k290885202?color=9465");
    assert.equal(items[0].currency, "ILS");
    assert.equal(items[0].price, 179.94);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("American Eagle US parses Constructor.io + shoebox PDP prices, emits USD only, and skips 0-price items", async () => {
  const aeUsEntry = storesForCountry("US").find((s) => s.domain === "www.ae.com");

  const validShoeboxHtml = `
    <html><body>
      <script id="shoebox-L2Jyb3dzZS92MS9wcm9kdWN0LzA0MzdfNjU3M180ODI" type="fastboot/shoebox">
        ${JSON.stringify({
          data: {
            id: "0437_6573_482",
            type: "pdp",
            attributes: {
              copySections: {
                details: { longDesc: "Slouchy wide-leg denim jean." },
                material: { bullets: ["100% Cotton"] },
              },
            },
          },
          included: [
            {
              type: "product",
              id: "0437_6573_482",
              attributes: {
                displayName: "AE Lowest Rise Baggy Wide-Leg Jean",
                salePrice: 55.96,
                listPrice: 79.95,
                colorName: "Light Tinted Wash",
                gender: "Women",
                categoryL4: "Baggy Wide-Leg Jeans",
                isSoldOut: false,
              },
            },
            { type: "sku", id: "1", attributes: { sizeName: "4 Regular", salePrice: 55.96, listPrice: 79.95 } },
            { type: "sku", id: "2", attributes: { sizeName: "6 Regular", salePrice: 55.96, listPrice: 79.95 } },
          ],
        })}
      </script>
    </body></html>
  `;

  const zeroShoeboxHtml = `
    <html><body>
      <script id="shoebox-L2Jyb3dzZS92MS9wcm9kdWN0LzAwMDBfMDAwMF8wMDA" type="fastboot/shoebox">
        ${JSON.stringify({
          data: { id: "0000_0000_000", type: "pdp", attributes: {} },
          included: [
            {
              type: "product",
              id: "0000_0000_000",
              attributes: { displayName: "Zero Price Jean", salePrice: 0, listPrice: 0, isSoldOut: false },
            },
          ],
        })}
      </script>
    </body></html>
  `;

  const parsedValid = vendors.parseAeShoebox(validShoeboxHtml, "0437_6573_482");
  assert.ok(parsedValid);
  assert.equal(parsedValid.price, 55.96);
  assert.deepEqual(parsedValid.sizes, ["4 Regular", "6 Regular"]);

  // Zero price shoebox MUST return null
  assert.equal(vendors.parseAeShoebox(zeroShoeboxHtml, "0000_0000_000"), null);

  // Full searchVendor flow with mocked Constructor.io + PDPs
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const href = typeof input === "string" ? input : input.url;
    if (href.includes("pwcdauseo-zone.cnstrc.com/search/")) {
      return new Response(
        JSON.stringify({
          response: {
            results: [
              {
                value: "AE Lowest Rise Baggy Wide-Leg Jean",
                data: {
                  id: "0437_6573_482",
                  url: "/p/women/jeans/baggy-wide-leg-jeans/ae-lowest-rise-baggy-wide-leg-jean/0437_6573_482",
                  image_url: "https://s7d2.scene7.com/is/image/aeo/0437_6573_482_l1",
                  facets: [
                    { name: "enabled_sites", values: ["AEO_US"] },
                    { name: "avail_aeo_us", values: ["IN_STOCK"] },
                  ],
                },
              },
              {
                value: "Zero Price Jean",
                data: {
                  id: "0000_0000_000",
                  url: "/p/women/jeans/zero-price-jean/0000_0000_000",
                  image_url: "https://s7d2.scene7.com/is/image/aeo/0000_0000_000_l1",
                  facets: [
                    { name: "enabled_sites", values: ["AEO_US"] },
                    { name: "avail_aeo_us", values: ["IN_STOCK"] },
                  ],
                },
              },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (href.includes("0437_6573_482")) {
      return new Response(validShoeboxHtml, { status: 200, headers: { "Content-Type": "text/html" } });
    }
    if (href.includes("0000_0000_000")) {
      return new Response(zeroShoeboxHtml, { status: 200, headers: { "Content-Type": "text/html" } });
    }
    return new Response("", { status: 404 });
  };
  try {
    const items = await vendors.searchVendor(aeUsEntry, "jeans", 5, { gender: "female" });
    assert.equal(items.length, 1);
    assert.equal(items[0].id, "www.ae.com:0437_6573_482");
    assert.equal(items[0].vendor, "American Eagle US");
    assert.equal(items[0].price, 55.96);
    assert.equal(items[0].currency, "USD");
    assert.equal(
      items[0].url,
      "https://www.ae.com/p/women/jeans/baggy-wide-leg-jeans/ae-lowest-rise-baggy-wide-leg-jean/0437_6573_482",
    );
    assert.equal(items[0].remote_image, "https://s7d2.scene7.com/is/image/aeo/0437_6573_482_l1");
    assert.deepEqual(items[0].sizes, ["4 Regular", "6 Regular"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Stylist search_products strictly blocks cross-country AE US from IL and AE IL from US", async () => {
  const env = createEnv();
  const ilEnv = Object.assign(Object.create(env), { _scope: "u:zara-il:", _isOwner: false });
  const usEnv = Object.assign(Object.create(env), { _scope: "u:zara-us:", _isOwner: false });
  await putDoc(ilEnv, "profile", { country: "IL", currency: "ILS" });
  await putDoc(usEnv, "profile", { country: "US", currency: "USD" });

  const ilBlocked = await stylist.executeTool(
    ilEnv,
    "search_products",
    { query: "jeans", vendor: "www.ae.com" },
    { country: "IL" },
  );
  assert.equal(ilBlocked.count, 0);
  assert.match(ilBlocked.error, /not available for Israel/i);

  const usBlocked = await stylist.executeTool(
    usEnv,
    "search_products",
    { query: "jeans", vendor: "americaneagle.terminalx.com" },
    { country: "US" },
  );
  assert.equal(usBlocked.count, 0);
  assert.match(usBlocked.error, /not available for United States/i);

  // Also test removing & re-adding American Eagle Israel does NOT remove Terminal X
  const bootIl = await worker.fetch(new Request("https://ensemble.example.com/api/bootstrap"), env);
  const cookies =
    typeof bootIl.headers.getSetCookie === "function"
      ? bootIl.headers.getSetCookie()
      : [bootIl.headers.get("Set-Cookie")].filter(Boolean);
  const sid = cookies.map((h) => h.match(/^ens_sid=([^;]+)/)?.[1]).find(Boolean);

  const remAe = await worker.fetch(
    new Request("https://ensemble.example.com/api/vendors/remove", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
      body: JSON.stringify({ domain: "americaneagle.terminalx.com" }),
    }),
    env,
  );
  const remAeData = await remAe.json();
  assert.equal(remAeData.vendors.length, 14);
  assert.ok(!remAeData.vendors.some((v) => v.domain === "americaneagle.terminalx.com"));
  assert.ok(remAeData.vendors.some((v) => v.domain === "www.terminalx.com"));

  const addAe = await worker.fetch(
    new Request("https://ensemble.example.com/api/vendors/add", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
      body: JSON.stringify({ domain: "americaneagle.terminalx.com" }),
    }),
    env,
  );
  assert.equal(addAe.status, 200);
  const addAeData = await addAe.json();
  assert.equal(addAeData.vendors.length, 15);
  assert.ok(addAeData.vendors.some((v) => v.domain === "americaneagle.terminalx.com"));
});
