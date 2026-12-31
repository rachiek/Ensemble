import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import worker, { renderSharedLookHtml } from "../worker/index.js";
import { outfitSignature, renderCacheKey, utcDay } from "../worker/store.js";
import * as i18n from "../app/js/i18n.js";
import { sharedLookIdFromLocation } from "../app/js/share.js";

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
    async get(key, type) {
      const entry = store.get(String(key));
      if (!entry) return null;
      if (type === "json") return JSON.parse(String(entry.value));
      if (type === "arrayBuffer") return entry.value;
      return typeof entry.value === "string" ? entry.value : String(entry.value);
    },
    async getWithMetadata(key, type) {
      const entry = store.get(String(key));
      if (!entry) return { value: null, metadata: null };
      let value = entry.value;
      if (type === "arrayBuffer" && value instanceof Uint8Array) {
        value = value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
      }
      return { value, metadata: entry.metadata || null };
    },
    async put(key, value, opts = {}) {
      store.set(String(key), {
        value,
        metadata: opts.metadata || null,
        expirationTtl: opts.expirationTtl || null,
      });
    },
    async delete(key) {
      store.delete(String(key));
    },
  };
}

function getSetCookies(response) {
  if (typeof response.headers.getSetCookie === "function") {
    return response.headers.getSetCookie();
  }
  const single = response.headers.get("Set-Cookie");
  return single ? [single] : [];
}

function extractCookieValue(setCookies, name) {
  for (const header of setCookies) {
    const match = header.match(new RegExp(`^${name}=([^;]+)`));
    if (match) return match[1];
  }
  return "";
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
  const baseHtml = fs.readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../app/index.html"),
    "utf8",
  );
  return {
    env: {
      DB: db,
      CACHE: kv,
      APP_PASSWORD: "share-owner-password-42",
      APP_SECRET: "share-app-secret-42",
      ASSETS: {
        async fetch(req) {
          const p = new URL(req.url).pathname;
          if (p === "/" || p === "/index.html") {
            return new Response(baseHtml, {
              status: 200,
              headers: { "Content-Type": "text/html; charset=utf-8" },
            });
          }
          return new Response("Not found", { status: 404 });
        },
      },
      ...extra,
    },
    db,
    kv,
  };
}

function makeRichSyntheticItem(id, { vendor, domain, price, currency = "ILS", category = "top", color = "ivory" }) {
  return {
    id,
    title: `Synthetic ${vendor} Piece`,
    vendor,
    domain,
    url: `https://${domain}/products/${id}`,
    image: `/api/image?u=${encodeURIComponent(`https://${domain}/images/${id}.jpg`)}`,
    remote_image: `https://${domain}/images/${id}.jpg`,
    price,
    currency,
    price_override: 77,
    price_override_currency: "ILS",
    category,
    sizes: ["XS", "S", "M", "L"],
    size_prices: { XS: price, S: price, M: price + 20 },
    variants: [{ id: "var_secret_999", title: "M / Ivory", option1: "M", available: true }],
    colors: [{ name: color, hex: "#f5f0e6" }],
    material: ["linen"],
    added_at: 1700000000,
    price_checked_at: Date.now(),
  };
}

test("1. POST /api/share & /api/looks/share sanitize strictly, strip ALL PII/measurements/sizes, and never trigger image generation", async () => {
  const { env, db } = createEnv({
    AFFILIATE_CONFIG_JSON: JSON.stringify({
      "zara.com": { param: "ref", value: "ensemble_share" },
    }),
  });
  const realUA =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

  // Register a synthetic shopper with full measurements, email, private notes, wishlist, and session
  const regRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": realUA },
      body: JSON.stringify({
        email: "private.shopper@example.test",
        password: "synthetic-password-99",
        name: "Private Synthetic User",
      }),
    }),
    env,
  );
  assert.equal(regRes.status, 200);
  const regData = await regRes.json();
  const userCookie = extractCookieValue(getSetCookies(regRes), "ens_user");
  const acctScope = `acct:${regData.user.id}:`;

  // Save sensitive measurements & private style notes on shopper profile
  const profileRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_user=${userCookie}` },
      body: JSON.stringify({
        name: "Private Synthetic User",
        gender: "female",
        height_cm: 168,
        bust_cm: 89,
        waist_cm: 67,
        hips_cm: 95,
        inseam_cm: 78,
        shoulder_cm: 39,
        underbust_cm: 74,
        shoe_size: "38",
        budget: 650,
        currency: "ILS",
        country: "IL",
        style_notes: "SUPER SECRET FIT NOTE 42",
        avoid: "SUPER SECRET AVOID 99",
      }),
    }),
    env,
  );
  assert.equal(profileRes.status, 200);

  // Sharing an empty board returns 400
  const emptyShareRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/share", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_user=${userCookie}` },
      body: "{}",
    }),
    env,
  );
  assert.equal(emptyShareRes.status, 400);

  // Unknown saved look_id returns 404
  const missingLookRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/share", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_user=${userCookie}` },
      body: JSON.stringify({ look_id: "lk_doesnotexist" }),
    }),
    env,
  );
  assert.equal(missingLookRes.status, 404);

  // Seed shopper wardrobe, private wishlist item, and active board outfit
  const item1 = makeRichSyntheticItem("zara-001", {
    vendor: "Zara Israel",
    domain: "www.zara.com",
    price: 220,
    currency: "ILS",
    category: "top",
    color: "ivory",
  });
  const item2 = makeRichSyntheticItem("tx-002", {
    vendor: "Terminal X",
    domain: "www.terminalx.com",
    price: 200,
    currency: "ILS",
    category: "bottom",
    color: "black",
  });
  const secretWishlistItem = makeRichSyntheticItem("secret-wish-003", {
    vendor: "Private Boutique",
    domain: "private.example.test",
    price: 999,
    currency: "ILS",
    category: "bag",
    color: "oxblood",
  });

  db.rows.set(`${acctScope}wardrobe`, {
    value: JSON.stringify({
      items: {
        [item1.id]: item1,
        [item2.id]: item2,
        [secretWishlistItem.id]: secretWishlistItem,
      },
    }),
    updated_at: 1700000000,
  });
  db.rows.set(`${acctScope}saved`, {
    value: JSON.stringify({ item_ids: [secretWishlistItem.id] }),
    updated_at: 1700000000,
  });
  db.rows.set(`${acctScope}outfit`, {
    value: JSON.stringify({
      item_ids: [item1.id, item2.id],
      title: "Tel Aviv Date Night",
      updated_at: 1700000000,
    }),
    updated_at: 1700000000,
  });

  // Guard: global fetch must NEVER be invoked (no mannequin image generation!)
  const origFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error("Network/image generation must never be called during share!");
  };

  try {
    const shareRes = await worker.fetch(
      new Request("https://ensemble.example.com/api/share", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `ens_user=${userCookie}` },
        body: "{}",
      }),
      env,
    );
    assert.equal(shareRes.status, 200);
    assert.equal(fetchCalls, 0, "POST /api/share must NEVER trigger network or image generation");

    const rawBody = await shareRes.text();
    const payload = JSON.parse(rawBody);
    assert.match(payload.id, /^[A-Za-z0-9]{8,12}$/, "Share ID must be 8-12 URL-safe chars");
    assert.equal(payload.path, `/look/${payload.id}`);
    assert.equal(payload.url, `https://ensemble.example.com/look/${payload.id}`);

    const snap = payload.share;
    assert.equal(snap.id, payload.id);
    assert.equal(snap.title, "Tel Aviv Date Night");
    assert.equal(snap.currency, "ILS");
    assert.equal(snap.country, "IL");
    assert.equal(snap.total, 420);
    assert.equal(snap.items.length, 2);
    assert.equal(snap.render_url, undefined, "No cached render -> no render_url");

    // Verify affiliate wrapping on product_url and strict item field allowlist
    assert.equal(
      snap.items[0].product_url,
      "https://www.zara.com/products/zara-001?ref=ensemble_share",
    );
    assert.equal(snap.items[0].vendor, "Zara Israel");
    assert.equal(snap.items[0].price, 220);
    assert.equal(snap.items[0].color, "ivory");
    assert.equal(snap.items[0].category, "top");

    const allowedTopKeys = new Set(["id", "title", "currency", "country", "total", "items", "created_at"]);
    assert.deepEqual(new Set(Object.keys(snap)), allowedTopKeys);

    const allowedItemKeys = new Set([
      "title",
      "vendor",
      "domain",
      "price",
      "currency",
      "image_url",
      "product_url",
      "category",
      "color",
    ]);
    for (const it of snap.items) {
      for (const k of Object.keys(it)) {
        assert.ok(allowedItemKeys.has(k), `Unexpected item field leaked in shared outfit: ${k}`);
      }
      assert.equal("size" in it, false);
      assert.equal("sizes" in it, false);
      assert.equal("size_recommendation" in it, false);
      assert.equal("variants" in it, false);
      assert.equal("price_override" in it, false);
    }

    // Check BOTH HTTP response and stored D1 snapshot for ZERO PII / measurements / session leaks
    const storedRaw = db.rows.get(`share:${payload.id}`)?.value || "";
    assert.ok(storedRaw.length > 0, "Sanitized share must be persisted in D1 kv");
    for (const corpus of [rawBody, storedRaw]) {
      for (const forbidden of [
        "private.shopper@example.test",
        "Private Synthetic User",
        "synthetic-password-99",
        regData.user.id,
        userCookie,
        "height_cm",
        "bust_cm",
        "waist_cm",
        "hips_cm",
        "inseam_cm",
        "shoulder_cm",
        "underbust_cm",
        "shoe_size",
        "SUPER SECRET FIT NOTE 42",
        "SUPER SECRET AVOID 99",
        "secret-wish-003",
        "Private Boutique",
        "var_secret_999",
        "size_recommendation",
        "price_override",
        "650",
      ]) {
        assert.ok(!corpus.includes(forbidden), `Shared outfit MUST NOT contain "${forbidden}"`);
      }
    }

    // Save the look and share via /api/looks/share with look_id
    const saveLookRes = await worker.fetch(
      new Request("https://ensemble.example.com/api/looks/save", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `ens_user=${userCookie}` },
        body: JSON.stringify({ title: "Saved Evening Edit" }),
      }),
      env,
    );
    assert.equal(saveLookRes.status, 200);
    const savedLookId = (await saveLookRes.json()).saved_look_id;

    const shareSavedRes = await worker.fetch(
      new Request("https://ensemble.example.com/api/looks/share", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `ens_user=${userCookie}` },
        body: JSON.stringify({ look_id: savedLookId }),
      }),
      env,
    );
    assert.equal(shareSavedRes.status, 200);
    const savedShare = await shareSavedRes.json();
    assert.equal(savedShare.share.title, "Saved Evening Edit");
    assert.equal(savedShare.share.items.length, 2);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("2. Already-cached mannequin render is copied to a public share key (no session leak, never generated)", async () => {
  const { env, db, kv } = createEnv();

  const bootRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/bootstrap", {
      headers: { "User-Agent": "Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36" },
    }),
    env,
  );
  const sid = extractCookieValue(getSetCookies(bootRes), "ens_sid");
  const scope = `u:${sid}:`;
  const item = makeRichSyntheticItem("fox-101", {
    vendor: "Fox",
    domain: "fox.co.il",
    price: 149,
    currency: "ILS",
    category: "dress",
    color: "olive",
  });

  const sig = await outfitSignature([item]);
  const scopedRenderFile = `render-${sig.slice(0, 16)}.png`;
  const fakePng = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);

  db.rows.set(`${scope}wardrobe`, {
    value: JSON.stringify({ items: { [item.id]: item } }),
    updated_at: 1700000000,
  });
  db.rows.set(`${scope}outfit`, {
    value: JSON.stringify({ item_ids: [item.id], title: "Olive Dress Look", updated_at: 1700000000 }),
    updated_at: 1700000000,
  });
  db.rows.set(`${scope}renders`, {
    value: JSON.stringify({
      [sig]: {
        file: scopedRenderFile,
        url: `/media/${scopedRenderFile}?v=1700000000`,
        provider: "gemini",
        model: "gemini-3.1-flash-image",
        pieces: [item.id],
        created_at: 1700000000,
      },
    }),
    updated_at: 1700000000,
  });
  await kv.put(renderCacheKey({ _scope: scope }, scopedRenderFile), fakePng, {
    metadata: { contentType: "image/png" },
  });

  const shareRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/share", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
      body: "{}",
    }),
    env,
  );
  assert.equal(shareRes.status, 200);
  const { id, share } = await shareRes.json();
  assert.equal(share.render_url, `/api/share/${id}/image`);
  assert.ok(!share.render_url.includes(sid), "Public render_url must never contain session id");
  assert.ok(!share.render_url.includes(scopedRenderFile), "Public render_url must not expose scoped render filename");

  // Anonymous visitor can fetch the public share image without cookies
  const imgRes = await worker.fetch(
    new Request(`https://ensemble.example.com/api/share/${id}/image`),
    env,
  );
  assert.equal(imgRes.status, 200);
  assert.equal(imgRes.headers.get("Content-Type"), "image/png");
  const bytes = new Uint8Array(await imgRes.arrayBuffer());
  assert.deepEqual([...bytes], [...fakePng]);

  // Meanwhile the original private /media/<file> remains inaccessible to another visitor
  const privateMediaRes = await worker.fetch(
    new Request(`https://ensemble.example.com/media/${scopedRenderFile}`),
    env,
  );
  assert.equal(privateMediaRes.status, 404);

  // Unknown share image returns 404
  const missingImgRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/share/NoSuchId99/image"),
    env,
  );
  assert.equal(missingImgRes.status, 404);
});

test("3. GET /api/share/:id returns 404 for unknown IDs, increments shared_views_total for real browsers, and excludes bots", async () => {
  const { env, db } = createEnv();
  const today = utcDay();
  const realUA =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

  // 404 for unknown or malformed IDs
  const notFound = await worker.fetch(
    new Request("https://ensemble.example.com/api/share/Unknown999", {
      headers: { "User-Agent": realUA },
    }),
    env,
  );
  assert.equal(notFound.status, 404);

  const malformed = await worker.fetch(
    new Request("https://ensemble.example.com/api/share/x", {
      headers: { "User-Agent": realUA },
    }),
    env,
  );
  assert.equal(malformed.status, 404);

  // Create a real share
  const bootRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/bootstrap", { headers: { "User-Agent": realUA } }),
    env,
  );
  const sid = extractCookieValue(getSetCookies(bootRes), "ens_sid");
  const item = makeRichSyntheticItem("adika-55", {
    vendor: "Adika",
    domain: "adikastyle.com",
    price: 180,
    currency: "ILS",
    category: "top",
    color: "cream",
  });
  db.rows.set(`u:${sid}:wardrobe`, {
    value: JSON.stringify({ items: { [item.id]: item } }),
    updated_at: 1700000000,
  });
  db.rows.set(`u:${sid}:outfit`, {
    value: JSON.stringify({ item_ids: [item.id], title: "Weekend Coffee", updated_at: 1700000000 }),
    updated_at: 1700000000,
  });

  const shareRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/share", {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": realUA, Cookie: `ens_sid=${sid}` },
      body: "{}",
    }),
    env,
  );
  const { id } = await shareRes.json();

  // Bot UAs receive 200 JSON but MUST NOT increment shared_views_total or mint ens_sid
  for (const botUa of [
    "WhatsApp/2.23.20.0",
    "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
    "Twitterbot/1.0",
    "Googlebot/2.1 (+http://www.google.com/bot.html)",
    "curl/8.5.0",
  ]) {
    const res = await worker.fetch(
      new Request(`https://ensemble.example.com/api/share/${id}`, {
        headers: { "User-Agent": botUa },
      }),
      env,
    );
    assert.equal(res.status, 200);
    assert.equal(extractCookieValue(getSetCookies(res), "ens_sid"), "");
  }

  let metrics = await (
    await worker.fetch(new Request("https://ensemble.example.com/api/metrics"), env)
  ).json();
  assert.equal(metrics.shares_total, 1);
  assert.equal(metrics.shares_by_day[today], 1);
  assert.equal(metrics.shared_views_total, 0, "Bots must not increment shared_views_total");

  // Real browsers increment shared_views_total without minting ens_sid
  for (let i = 0; i < 2; i += 1) {
    const res = await worker.fetch(
      new Request(`https://ensemble.example.com/api/share/${id}`, {
        headers: { "User-Agent": realUA },
      }),
      env,
    );
    assert.equal(res.status, 200);
    assert.equal(extractCookieValue(getSetCookies(res), "ens_sid"), "");
    const data = await res.json();
    assert.equal(data.id, id);
    assert.equal(data.title, "Weekend Coffee");
    assert.equal(data.total, 180);
  }

  metrics = await (
    await worker.fetch(new Request("https://ensemble.example.com/api/metrics"), env)
  ).json();
  assert.equal(metrics.shares_total, 1);
  assert.equal(metrics.shares_by_day[today], 1);
  assert.equal(metrics.shared_views_total, 2);
  assert.equal(metrics.shared_views_by_day[today], 2);

  // Owner stats also expose shares_total & shared_views_total
  const basicAuth = `Basic ${btoa("owner:share-owner-password-42")}`;
  const ownerStatsRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/owner/stats", {
      headers: { Authorization: basicAuth },
    }),
    env,
  );
  assert.equal(ownerStatsRes.status, 200);
  const ownerStats = await ownerStatsRes.json();
  assert.equal(ownerStats.shares_total, 1);
  assert.equal(ownerStats.shared_views_total, 2);
});

test("4. GET /look/:id renders dynamic OG/Twitter meta tags safely (XSS-escaped) and serves root-relative assets", async () => {
  const { env, db } = createEnv();

  const xssTitle = 'Date Night <script>alert("xss")</script> & \'Quotes\'';
  const xssVendor = 'Zara "Israel" <b>Bold</b>';
  const shareId = "AbCd12345";
  db.rows.set(`share:${shareId}`, {
    value: JSON.stringify({
      id: shareId,
      title: xssTitle,
      currency: "ILS",
      country: "IL",
      total: 420,
      items: [
        {
          title: "Silk Blouse",
          vendor: xssVendor,
          domain: "zara.com",
          price: 220,
          currency: "ILS",
          image_url: "/api/image?u=https%3A%2F%2Fexample.test%2Fblouse.jpg",
          product_url: "https://www.zara.com/il/en/silk-blouse-p1.html",
          category: "top",
          color: "ivory",
        },
        {
          title: "Tailored Pant",
          vendor: "Terminal X",
          domain: "terminalx.com",
          price: 200,
          currency: "ILS",
          image_url: "https://cdn.example.test/pant.jpg",
          product_url: "https://www.terminalx.com/pant",
          category: "bottom",
        },
      ],
      created_at: 1700000000,
    }),
    updated_at: 1700000000,
  });

  const res = await worker.fetch(
    new Request(`https://ensemble.example.com/look/${shareId}`, {
      headers: { "User-Agent": "WhatsApp/2.23.20.0" },
    }),
    env,
  );
  assert.equal(res.status, 200);
  assert.match(res.headers.get("Content-Type") || "", /text\/html/i);
  const html = await res.text();

  // Verify OG & Twitter meta tags
  assert.match(html, /<meta property="og:title" content="Date Night &lt;script&gt;alert\(&quot;xss&quot;\)&lt;\/script&gt; &amp; &#39;Quotes&#39; · ₪420 \(2 items\) — Ensemble" \/>/);
  assert.match(html, /<meta property="og:description" content="Zara &quot;Israel&quot; &lt;b&gt;Bold&lt;\/b&gt;, Terminal X — Shop the look or style your own outfit on Ensemble" \/>/);
  assert.match(html, /<meta property="og:url" content="https:\/\/ensemble\.example\.com\/look\/AbCd12345" \/>/);
  assert.match(html, /<meta property="og:image" content="https:\/\/ensemble\.example\.com\/api\/image\?u=https%3A%2F%2Fexample\.test%2Fblouse\.jpg" \/>/);
  assert.match(html, /<meta name="twitter:card" content="summary_large_image" \/>/);

  // Strictly NO unescaped XSS script tag anywhere in output!
  assert.ok(!html.includes('<script>alert("xss")</script>'), "Raw XSS script tag must be escaped!");
  assert.ok(!html.includes("<b>Bold</b>"), "Raw HTML tag in vendor must be escaped!");

  // Static assets remain root-relative so /look/:id loads CSS & JS cleanly
  assert.ok(html.includes('href="/css/styles.css"'));
  assert.ok(html.includes('src="/js/main.js"'));

  // GET /look/:id must NOT double-count shared_views_total or visitor_sessions_total
  const metrics = await (
    await worker.fetch(new Request("https://ensemble.example.com/api/metrics"), env)
  ).json();
  assert.equal(metrics.shared_views_total, 0);
  assert.equal(metrics.visitor_sessions_total, 0);

  // Unknown /look/:id returns 404 HTML with safe fallback title
  const missingPage = await worker.fetch(
    new Request("https://ensemble.example.com/look/Missing999"),
    env,
  );
  assert.equal(missingPage.status, 404);
  const missingHtml = await missingPage.text();
  assert.ok(missingHtml.includes('<meta property="og:title" content="Ensemble — AI Stylist" />'));

  // Direct renderSharedLookHtml test with render_url prioritized for og:image
  const directHtml = renderSharedLookHtml(
    "<html><head><title>Old</title></head><body></body></html>",
    {
      id: "Rndr12345",
      title: "Mannequin Edit",
      currency: "USD",
      country: "US",
      total: 125.5,
      render_url: "/api/share/Rndr12345/image",
      items: [
        {
          title: "Denim Jacket",
          vendor: "American Eagle US",
          price: 125.5,
          currency: "USD",
          image_url: "https://cdn.example.test/jacket.jpg",
          product_url: "https://www.ae.com/jacket",
          category: "outerwear",
        },
      ],
      created_at: 1700000000,
    },
    "https://ensemble.example.com",
  );
  assert.ok(
    directHtml.includes('<meta property="og:image" content="https://ensemble.example.com/api/share/Rndr12345/image" />'),
  );
  assert.ok(
    directHtml.includes('<meta property="og:title" content="Mannequin Edit · $125.50 (1 item) — Ensemble" />'),
  );
});

test("5. Shared outfit outbound clicks track via POST /api/clicks, and viewing never overwrites visitor board or measurements", async () => {
  const { env, db } = createEnv();
  const realUA =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

  // Seed a public shared look
  const shareId = "ShareClick1";
  db.rows.set(`share:${shareId}`, {
    value: JSON.stringify({
      id: shareId,
      title: "Summer Dinner",
      currency: "ILS",
      country: "IL",
      total: 350,
      items: [
        {
          title: "Linen Shirt",
          vendor: "Fox",
          domain: "fox.co.il",
          price: 150,
          currency: "ILS",
          image_url: "https://fox.co.il/shirt.jpg",
          product_url: "https://fox.co.il/products/linen-shirt",
          category: "top",
          color: "white",
        },
        {
          title: "Midi Skirt",
          vendor: "Renuar",
          domain: "renuar.co.il",
          price: 200,
          currency: "ILS",
          image_url: "https://renuar.co.il/skirt.jpg",
          product_url: "https://renuar.co.il/products/midi-skirt",
          category: "bottom",
        },
      ],
      created_at: 1700000000,
    }),
    updated_at: 1700000000,
  });

  // Visitor has their own existing measurements and private board
  const vBoot = await worker.fetch(
    new Request("https://ensemble.example.com/api/bootstrap", { headers: { "User-Agent": realUA } }),
    env,
  );
  const vSid = extractCookieValue(getSetCookies(vBoot), "ens_sid");
  await worker.fetch(
    new Request("https://ensemble.example.com/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${vSid}` },
      body: JSON.stringify({ height_cm: 175, waist_cm: 72, budget: 800 }),
    }),
    env,
  );
  const ownItem = makeRichSyntheticItem("own-piece-1", {
    vendor: "Story",
    domain: "storyonline.co.il",
    price: 310,
    currency: "ILS",
  });
  db.rows.set(`u:${vSid}:wardrobe`, {
    value: JSON.stringify({ items: { [ownItem.id]: ownItem } }),
    updated_at: 1700000000,
  });
  db.rows.set(`u:${vSid}:outfit`, {
    value: JSON.stringify({ item_ids: [ownItem.id], title: "My Private Board", updated_at: 1700000000 }),
    updated_at: 1700000000,
  });

  // Viewing the shared look MUST NOT touch visitor's private board or measurements
  const viewRes = await worker.fetch(
    new Request(`https://ensemble.example.com/api/share/${shareId}`, {
      headers: { "User-Agent": realUA, Cookie: `ens_sid=${vSid}` },
    }),
    env,
  );
  assert.equal(viewRes.status, 200);

  const stateAfterView = await (
    await worker.fetch(
      new Request("https://ensemble.example.com/api/state", { headers: { Cookie: `ens_sid=${vSid}` } }),
      env,
    )
  ).json();
  assert.equal(stateAfterView.outfit.title, "My Private Board");
  assert.deepEqual(stateAfterView.outfit.item_ids, [ownItem.id]);
  assert.equal(stateAfterView.profile.height_cm, 175);
  assert.equal(stateAfterView.profile.waist_cm, 72);

  // Clicking Shop on a shared look item tracks via POST /api/clicks
  const clickRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/clicks", {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": realUA, Cookie: `ens_sid=${vSid}` },
      body: JSON.stringify({ share_id: shareId, item_index: 0, kind: "shop" }),
    }),
    env,
  );
  assert.equal(clickRes.status, 204);

  // Out-of-bounds item_index is safely ignored (no phantom click recorded)
  const badClickRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/clicks", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${vSid}` },
      body: JSON.stringify({ share_id: shareId, item_index: 99, kind: "shop", store: "FakeStore" }),
    }),
    env,
  );
  assert.equal(badClickRes.status, 204);

  const metrics = await (
    await worker.fetch(new Request("https://ensemble.example.com/api/metrics"), env)
  ).json();
  assert.equal(metrics.total_clicks, 1);
  assert.equal(metrics.clicks_by_store.Fox, 1);
  assert.equal(metrics.clicks_by_store.FakeStore, undefined);

  // Explicitly clicking "Try on my board" loads pieces onto visitor's board WITHOUT touching measurements
  const loadRes = await worker.fetch(
    new Request(`https://ensemble.example.com/api/share/${shareId}/load`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${vSid}` },
      body: "{}",
    }),
    env,
  );
  assert.equal(loadRes.status, 200);
  const loaded = await loadRes.json();
  assert.equal(loaded.outfit.title, "Summer Dinner");
  assert.equal(loaded.outfit.items.length, 2);

  const stateAfterLoad = await (
    await worker.fetch(
      new Request("https://ensemble.example.com/api/state", { headers: { Cookie: `ens_sid=${vSid}` } }),
      env,
    )
  ).json();
  assert.equal(stateAfterLoad.profile.height_cm, 175);
  assert.equal(stateAfterLoad.profile.waist_cm, 72);
  assert.equal(stateAfterLoad.profile.budget, 800);
});

test("6. Frontend share UI invariants, URL routing helper, and 100% EN/HE i18n parity", () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const html = fs.readFileSync(path.join(repoRoot, "app/index.html"), "utf8");
  const boardJs = fs.readFileSync(path.join(repoRoot, "app/js/board.js"), "utf8");
  const shareJs = fs.readFileSync(path.join(repoRoot, "app/js/share.js"), "utf8");
  const buyJs = fs.readFileSync(path.join(repoRoot, "app/js/buy.js"), "utf8");
  const css = fs.readFileSync(path.join(repoRoot, "app/css/styles.css"), "utf8");

  // URL parser supports both /look/:id and /?look=:id and ignores invalid inputs
  assert.equal(sharedLookIdFromLocation({ pathname: "/look/AbCd12345", search: "" }), "AbCd12345");
  assert.equal(sharedLookIdFromLocation({ pathname: "/look/AbCd12345/", search: "" }), "AbCd12345");
  assert.equal(sharedLookIdFromLocation({ pathname: "/", search: "?look=XyZ987654" }), "XyZ987654");
  assert.equal(sharedLookIdFromLocation({ pathname: "/", search: "" }), "");
  assert.equal(sharedLookIdFromLocation({ pathname: "/look/bad", search: "" }), "");

  // DOM IDs & wiring
  for (const id of [
    "btn-share-look",
    "modal-share",
    "share-link-input",
    "btn-share-copy",
    "btn-share-whatsapp",
    "modal-shared-look",
    "shared-look-title",
    "shared-look-content",
    "btn-shared-style-own",
    "btn-shared-load-board",
    "stat-shares",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `app/index.html missing id="${id}"`);
  }

  assert.match(boardJs, /data-share-look=/);
  assert.match(boardJs, /btn-share-look/);
  assert.match(shareJs, /navigator\.share/);
  assert.match(shareJs, /https:\/\/wa\.me\/\?text=/);
  assert.match(buyJs, /data-share-buy-id/);
  assert.match(css, /\.look-tile__share/);
  assert.match(css, /\.shared-look-item/);
  assert.match(css, /\[dir="rtl"\] \.look-tile__share/);

  // 100% EN/HE i18n parity & Hebrew coverage for all share.* keys
  const enKeys = Object.keys(i18n.TRANSLATIONS.en).sort();
  const heKeys = Object.keys(i18n.TRANSLATIONS.he).sort();
  assert.deepEqual(enKeys, heKeys, "EN and HE dictionaries must have 100% key parity");

  const shareKeys = enKeys.filter((k) => k.startsWith("share."));
  assert.ok(shareKeys.length >= 18, `Expected >=18 share.* keys, found ${shareKeys.length}`);
  for (const key of shareKeys) {
    assert.ok(i18n.TRANSLATIONS.en[key].trim().length > 0);
    assert.ok(i18n.TRANSLATIONS.he[key].trim().length > 0);
    assert.match(i18n.TRANSLATIONS.he[key], /[\u0590-\u05ff]/, `Expected Hebrew copy for ${key}`);
  }
});
