import assert from "node:assert/strict";
import {
  COUNTRIES,
  loadVendors,
  mergeDefaultVendors,
  putDoc,
  saveVendors,
  storesForCountry,
  vendorsForCountry,
} from "../worker/store.js";
import {
  fetchProduct,
  isTerminalX,
  parseRef,
  searchVendor,
} from "../worker/vendors.js";

function createMockEnv() {
  const rows = new Map();
  return {
    DB: {
      prepare(sql) {
        return {
          bind(...params) {
            return {
              async first() {
                if (/SELECT value FROM kv WHERE key/i.test(sql)) {
                  const key = params[0];
                  return rows.has(key) ? { value: rows.get(key) } : null;
                }
                return null;
              },
              async run() {
                if (/INSERT INTO kv/i.test(sql)) {
                  rows.set(params[0], params[1]);
                }
                return { success: true };
              },
            };
          },
        };
      },
    },
  };
}

const EXISTING_IL_DOMAINS = [
  "il.shein.com",
  "www2.hm.com",
  "fox.co.il",
  "renuar.co.il",
  "edikted.com",
  "motelrocks.com",
  "brandymelvilleusa.com",
  "allbirds.com",
];

const NEW_IL_STORES = [
  { name: "Terminal X", domain: "www.terminalx.com", query: "dress", gender: "female" },
  { name: "Adika", domain: "adikastyle.com", query: "dress", gender: "female" },
  { name: "Twentyfourseven", domain: "twentyfourseven.co.il", query: "dress", gender: "female" },
  { name: "Story", domain: "storyonline.co.il", query: "dress", gender: "female" },
  { name: "Steve Madden IL", domain: "stevemadden.co.il", query: "sandals", gender: "female" },
  { name: "Belle & Sue", domain: "belleandsue.co.il", query: "dress", gender: "female" },
  { name: "Sack's", domain: "sacksfashion.com", query: "dress", gender: "female" },
  { name: "Tres", domain: "trestlv.com", query: "dress", gender: "female" },
  { name: "Holyland Civilians", domain: "holylandcivilians.com", query: "jacket", gender: "neutral" },
];

async function testRegistry() {
  const ilStores = storesForCountry("IL");
  assert.equal(COUNTRIES.IL.stores.length, 17, "COUNTRIES.IL.stores must have 17 stores");
  assert.equal(ilStores.length, 17, "storesForCountry('IL') must return 17 stores");

  const byDomain = new Map(ilStores.map((s) => [s.domain, s]));
  for (const domain of EXISTING_IL_DOMAINS) {
    assert.ok(byDomain.has(domain), `Existing IL store missing: ${domain}`);
  }
  for (const expected of NEW_IL_STORES) {
    const store = byDomain.get(expected.domain);
    assert.ok(store, `New IL store missing: ${expected.domain}`);
    assert.equal(store.currency, "ILS", `${expected.name} must use ILS currency`);
  }

  const story = byDomain.get("storyonline.co.il");
  assert.equal(story.department?.filter, "filter.p.m.custom._gender");
  assert.equal(story.department?.female, "נשים");
  assert.equal(story.department?.male, "גברים");

  const tx = byDomain.get("www.terminalx.com");
  assert.equal(tx.platform, "terminalx");
  assert.equal(tx.lang, "he");
  assert.ok(isTerminalX("www.terminalx.com"));
  assert.ok(isTerminalX("https://terminalx.com/r796450001"));
  console.log("PASS: registry has all 17 IL stores configured cleanly");
}

async function testLoadVendorsMerge() {
  const env = createMockEnv();
  // Simulate a returning Israeli shopper whose D1 still holds the original 8 stores + 1 custom store.
  const oldEightPlusCustom = [
    { name: "SHEIN", domain: "il.shein.com", currency: "ILS", country: "IL", platform: "shein" },
    { name: "H&M Israel", domain: "www2.hm.com", currency: "ILS", country: "IL", platform: "hm", market: "hw_il", locale: "" },
    { name: "Fox", domain: "fox.co.il", currency: "ILS", country: "IL", platform: "shopify_html", lang: "he" },
    { name: "Renuar", domain: "renuar.co.il", currency: "ILS", country: "IL", platform: "shopify_html", lang: "he" },
    { name: "Edikted", domain: "edikted.com", currency: "USD", country: "IL", platform: "shopify" },
    { name: "Motel Rocks", domain: "motelrocks.com", currency: "GBP", country: "IL", platform: "shopify" },
    { name: "Brandy Melville", domain: "brandymelvilleusa.com", currency: "USD", country: "IL", platform: "shopify" },
    { name: "Allbirds", domain: "allbirds.com", currency: "USD", country: "IL", platform: "shopify" },
    { name: "Custom Boutique", domain: "mycustomtlv.co.il", currency: "ILS", country: "IL", platform: "shopify" },
  ];
  await putDoc(env, "profile", { country: "IL", currency: "ILS", gender: "female" });
  await putDoc(env, "vendors", oldEightPlusCustom);

  const loaded = vendorsForCountry(await loadVendors(env), "IL");
  assert.equal(loaded.length, 18, "loadVendors must merge 9 new defaults onto 8 existing + 1 custom store");
  const domains = new Set(loaded.map((s) => s.domain));
  assert.ok(domains.has("mycustomtlv.co.il"), "Custom store must be preserved");
  for (const s of NEW_IL_STORES) {
    assert.ok(domains.has(s.domain), `Newly added IL store not merged: ${s.domain}`);
  }

  // Removing a default store via saveVendors must stay removed on subsequent loadVendors calls.
  const withoutAllbirds = loaded.filter((s) => s.domain !== "allbirds.com");
  await saveVendors(env, withoutAllbirds);
  const afterRemove = vendorsForCountry(await loadVendors(env), "IL");
  assert.equal(afterRemove.length, 17, "Removed default store must stay removed");
  assert.ok(!afterRemove.some((s) => s.domain === "allbirds.com"), "allbirds.com should stay removed");

  // Pure helper check
  const mergedPure = mergeDefaultVendors(oldEightPlusCustom.slice(0, 8), "IL");
  assert.equal(mergedPure.length, 17, "mergeDefaultVendors must merge 8 -> 17 IL stores");
  console.log("PASS: loadVendors merges new IL defaults, preserves custom stores, respects removals");
}

async function testLiveNewStores() {
  const ilStores = storesForCountry("IL");
  const byDomain = new Map(ilStores.map((s) => [s.domain, s]));
  const summary = [];
  let terminalXSampleUrl = "";

  const runs = await Promise.all(
    NEW_IL_STORES.map(async (spec) => {
      const entry = byDomain.get(spec.domain);
      const items = await searchVendor(entry, spec.query, 5, { gender: spec.gender });
      assert.ok(items.length > 0, `${spec.name} (${spec.domain}) returned 0 items for "${spec.query}"`);
      for (const item of items) {
        assert.ok(item.id && item.title, `${spec.name}: missing id/title`);
        assert.ok(
          typeof item.url === "string" && item.url.startsWith("https://"),
          `${spec.name}: invalid url "${item.url}"`,
        );
        assert.equal(item.currency, "ILS", `${spec.name}: expected ILS, got ${item.currency}`);
        assert.ok(
          typeof item.price === "number" && item.price > 0,
          `${spec.name}: expected price > 0, got ${item.price}`,
        );
        assert.ok(
          typeof item.image === "string" && item.image.length > 0,
          `${spec.name}: missing image`,
        );
        assert.ok(
          typeof item.remote_image === "string" && item.remote_image.startsWith("https://"),
          `${spec.name}: invalid remote_image "${item.remote_image}"`,
        );
      }
      if (spec.domain === "www.terminalx.com") {
        assert.ok(
          items[0].url.startsWith("https://www.terminalx.com/"),
          `Terminal X url must start with https://www.terminalx.com/, got ${items[0].url}`,
        );
        assert.ok(
          items[0].remote_image.startsWith("https://media.terminalx.com/"),
          `Terminal X image must start with https://media.terminalx.com/, got ${items[0].remote_image}`,
        );
        terminalXSampleUrl = items[0].url;
      }
      return {
        name: spec.name,
        domain: spec.domain,
        query: spec.query,
        count: items.length,
        sample: `${items[0].title} | ${items[0].price} ${items[0].currency} | ${items[0].url}`,
      };
    }),
  );

  for (const row of runs) {
    summary.push(row);
    console.log(`PASS [live] ${row.name} (${row.domain}, q="${row.query}"): ${row.count} items — ${row.sample}`);
  }

  // Also test Terminal X men gender filter + URL import via fetchProduct!
  const txEntry = byDomain.get("www.terminalx.com");
  const txMen = await searchVendor(txEntry, "jacket", 4, { gender: "male" });
  assert.ok(txMen.length > 0, "Terminal X men jacket search returned 0 items");
  console.log(`PASS [live] Terminal X men (q="jacket"): ${txMen.length} items — ${txMen[0].title} | ${txMen[0].price} ILS`);

  const parsed = parseRef(terminalXSampleUrl);
  assert.equal(parsed.domain, "www.terminalx.com");
  assert.ok(parsed.handle.length >= 4);

  const env = createMockEnv();
  await putDoc(env, "profile", { country: "IL", currency: "ILS", gender: "female" });
  const imported = await fetchProduct(env, terminalXSampleUrl);
  assert.equal(imported.domain, "www.terminalx.com");
  assert.equal(imported.currency, "ILS");
  assert.ok(imported.price > 0, "Imported Terminal X product must have price > 0");
  assert.ok(imported.remote_image.startsWith("https://media.terminalx.com/"));
  console.log(`PASS [live] Terminal X fetchProduct(${terminalXSampleUrl}): ${imported.title} | ${imported.price} ${imported.currency} | sizes=${(imported.sizes || []).join(",")}`);
}

await testRegistry();
await testLoadVendorsMerge();
await testLiveNewStores();
console.log("\nALL ISRAELI VENDOR TESTS PASSED!");
