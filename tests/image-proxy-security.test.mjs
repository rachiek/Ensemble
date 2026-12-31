import test from "node:test";
import assert from "node:assert/strict";

import worker from "../worker/index.js";
import * as p2b from "../worker/prompt2bot.js";
import * as store from "../worker/store.js";
import * as stylist from "../worker/stylist.js";
import * as vendors from "../worker/vendors.js";
import { formatMessage } from "../app/js/dom.js";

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
    async get(key, type) {
      const entry = map.get(String(key));
      if (!entry) return null;
      if (type === "json") return JSON.parse(String(entry.value));
      if (type === "arrayBuffer") return entry.value;
      return typeof entry.value === "string" ? entry.value : String(entry.value);
    },
    async getWithMetadata(key, type) {
      const entry = map.get(String(key));
      if (!entry) return { value: null, metadata: null };
      let value = entry.value;
      if (type === "arrayBuffer" && value instanceof Uint8Array) {
        value = value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
      }
      return { value, metadata: entry.metadata || null };
    },
    async put(key, value, opts = {}) {
      map.set(String(key), {
        value,
        metadata: opts.metadata || null,
        expirationTtl: opts.expirationTtl || null,
      });
    },
    async delete(key) {
      map.delete(String(key));
    },
  };
}

function createEnv() {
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
  };
}

async function withMockFetch(handler, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  try {
    return await fn();
  } finally {
    globalThis.fetch = original;
  }
}

test("1. Allowlist accepts all 15 IL + 13 US store domains and verified image CDNs while blocking spoofed lookalikes", () => {
  const allStores = [...store.COUNTRIES.IL.stores, ...store.COUNTRIES.US.stores];
  assert.equal(store.COUNTRIES.IL.stores.length, 15);
  assert.equal(store.COUNTRIES.US.stores.length, 13);

  for (const s of allStores) {
    const parsed = vendors.assertPublicImageUrl(`https://${s.domain}/cdn/shop/files/item.jpg`);
    assert.equal(parsed.hostname, s.domain);
  }

  const verifiedCdnSamples = [
    "https://cdn.shopify.com/s/files/1/0638/8252/6908/files/5340050200-1.jpg",
    "https://cdn.shopifycdn.net/s/files/1/0001/files/item.webp",
    "https://image.hm.com/assets/hm/08/bb/sample.jpg",
    "https://lp2.hm.com/hmgoepprod?set=source[/ab/cd.jpg]",
    "https://static.zara.net/assets/public/sample-p.jpg?w=850",
    "https://media.terminalx.com/pub/media/catalog/product/x.jpg",
    "https://img.ltwebstatic.com/images3_pi/2025/01/01/sample.webp",
    "https://sc.ltwebstatic.com/she_dist/images/icon.png",
    "https://s7d2.scene7.com/is/image/aeo/0437_6573_482_l1",
    "https://aeo.scene7.com/is/image/aeo/0437_6573_482_l1",
  ];
  for (const sample of verifiedCdnSamples) {
    const parsed = vendors.assertPublicImageUrl(sample);
    assert.equal(parsed.protocol, "https:");
  }

  const spoofedLookalikes = [
    "https://evilfox.co.il/img.jpg",
    "https://cdn.shopify.com.evil.example/img.jpg",
    "https://evil.scene7.com/is/image/attacker/x.jpg",
    "https://not-zara.net/x.jpg",
    "https://myhm.com/x.jpg",
    "https://faketerminalx.com/x.jpg",
  ];
  for (const bad of spoofedLookalikes) {
    assert.throws(() => vendors.assertPublicImageUrl(bad), /not in the allowed store list/i);
  }
});

test("2. /api/image blocks open proxy, non-http(s), credentials, non-standard ports, raw IPs, and SSRF hosts with zero upstream fetch", async () => {
  const env = createEnv();
  const fetched = [];

  const blockedUrls = [
    "https://example.com/open-proxy.jpg",
    "https://attacker.test/payload.png",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "data:image/png;base64,AAAA",
    "ftp://cdn.shopify.com/item.jpg",
    "https://user:pass@cdn.shopify.com/item.jpg",
    "https://cdn.shopify.com@evil.example/item.jpg",
    "https://@cdn.shopify.com/item.jpg",
    "https://cdn.shopify.com:8443/item.jpg",
    "http://fox.co.il:8080/item.jpg",
    "http://169.254.169.254/latest/meta-data/",
    "http://0.0.0.0/secret",
    "http://100.64.0.1/internal",
    "http://127.0.0.1/admin",
    "http://10.0.0.1/internal",
    "http://172.16.0.1/internal",
    "http://192.168.1.1/router",
    "http://8.8.8.8/raw-public-ip.jpg",
    "http://[::1]/loopback",
    "http://[::ffff:127.0.0.1]/v4mapped",
    "http://[fc00::1]/ula",
    "http://[fd12:3456::1]/ula",
    "http://[fe80::1]/link-local",
    "http://2130706433/decimal-loopback",
    "http://0x7f000001/hex-loopback",
    "http://0177.0.0.1/octal-loopback",
    "http://127.1/shorthand-loopback",
    "http://localhost/local",
    "http://localhost./trailing-dot",
    "http://sub.localhost/sub",
    "http://metadata.google.internal/computeMetadata/v1/",
    "http://printer.local/scan.jpg",
    "http://router.home.arpa/img.jpg",
    "//cdn.shopify.com/protocol-relative.jpg",
  ];

  await withMockFetch(
    async (url) => {
      fetched.push(String(url));
      return new Response("should not be called", { status: 200 });
    },
    async () => {
      for (const target of blockedUrls) {
        const res = await worker.fetch(
          new Request(`https://styledbyensemble.com/api/image?u=${encodeURIComponent(target)}`),
          env,
        );
        assert.equal(res.status, 400, `Expected 400 for ${target}, got ${res.status}`);
      }
    },
  );

  assert.equal(fetched.length, 0, `Blocked URLs must never trigger upstream fetch: ${fetched.join(", ")}`);
});

test("3. /api/image honors custom vendor domains from vendors kv doc while rejecting tainted SSRF/suffix entries", async () => {
  const env = createEnv();
  const customUrl = "https://atelier-boutique.example/cdn/shop/files/coat.jpg";
  const subUrl = "https://cdn.atelier-boutique.example/files/coat.jpg";
  const fetched = [];

  await withMockFetch(
    async (url) => {
      fetched.push(String(url));
      return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), {
        status: 200,
        headers: { "Content-Type": "image/jpeg" },
      });
    },
    async () => {
      // Before adding custom vendor: rejected with 400, zero fetch
      const before = await worker.fetch(
        new Request(`https://styledbyensemble.com/api/image?u=${encodeURIComponent(customUrl)}`),
        env,
      );
      assert.equal(before.status, 400);
      assert.equal(fetched.length, 0);

      // Seed custom vendor plus malicious/tainted entries into scoped guest vendors doc
      const sid = "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4";
      env.DB.rows.set(`u:${sid}:vendors`, {
        value: JSON.stringify([
          { name: "Atelier Boutique", domain: "www.atelier-boutique.example", country: "IL", platform: "shopify" },
          { name: "Evil IP", domain: "169.254.169.254", country: "IL", platform: "shopify" },
          { name: "Evil Local", domain: "localhost", country: "IL", platform: "shopify" },
          { name: "Evil Public Suffix", domain: "co.il", country: "IL", platform: "shopify" },
        ]),
        updated_at: Math.floor(Date.now() / 1000),
      });

      const cookieHeader = { Cookie: `ens_sid=${sid}` };
      const ok1 = await worker.fetch(
        new Request(`https://styledbyensemble.com/api/image?u=${encodeURIComponent(customUrl)}`, {
          headers: cookieHeader,
        }),
        env,
      );
      assert.equal(ok1.status, 200);
      assert.equal(ok1.headers.get("Content-Type"), "image/jpeg");
      assert.equal(ok1.headers.get("X-Content-Type-Options"), "nosniff");
      assert.equal(ok1.headers.get("Content-Security-Policy"), "default-src 'none'; sandbox");

      const ok2 = await worker.fetch(
        new Request(`https://styledbyensemble.com/api/image?u=${encodeURIComponent(subUrl)}`, {
          headers: cookieHeader,
        }),
        env,
      );
      assert.equal(ok2.status, 200);

      // Tainted custom entries must STILL be rejected
      for (const bad of [
        "http://169.254.169.254/latest/meta-data/",
        "http://localhost/secret.jpg",
        "https://random-unrelated.co.il/photo.jpg",
      ]) {
        const res = await worker.fetch(
          new Request(`https://styledbyensemble.com/api/image?u=${encodeURIComponent(bad)}`, {
            headers: cookieHeader,
          }),
          env,
        );
        assert.equal(res.status, 400, `Expected 400 for tainted custom target ${bad}`);
      }
    },
  );
  assert.deepEqual(fetched, [customUrl, subUrl]);
});

test("4. /api/image uses redirect:manual, follows up to 3 allowlisted hops, and blocks SSRF/disallowed redirects", async () => {
  const env = createEnv();

  // (a) Valid 2-hop redirect within allowlist
  const validCalls = [];
  await withMockFetch(
    async (url, init) => {
      assert.equal(init.redirect, "manual");
      validCalls.push(String(url));
      if (String(url) === "https://fox.co.il/cdn/shop/files/dress.jpg") {
        return new Response(null, {
          status: 302,
          headers: { Location: "https://cdn.shopify.com/s/files/1/dress-final.webp" },
        });
      }
      return new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200,
        headers: { "Content-Type": "image/webp" },
      });
    },
    async () => {
      const res = await worker.fetch(
        new Request(
          `https://styledbyensemble.com/api/image?u=${encodeURIComponent("https://fox.co.il/cdn/shop/files/dress.jpg")}`,
        ),
        env,
      );
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("Content-Type"), "image/webp");
    },
  );
  assert.deepEqual(validCalls, [
    "https://fox.co.il/cdn/shop/files/dress.jpg",
    "https://cdn.shopify.com/s/files/1/dress-final.webp",
  ]);

  // (b) Redirect to private IP / non-allowlisted domain is blocked BEFORE second fetch
  for (const maliciousTarget of [
    "http://169.254.169.254/latest/meta-data/iam/security-credentials/",
    "http://127.0.0.1:8080/internal",
    "http://[::ffff:127.0.0.1]/secret",
    "https://evil.example/xss.svg",
  ]) {
    const hopCalls = [];
    const startUrl = `https://cdn.shopify.com/s/files/redirect-${encodeURIComponent(maliciousTarget)}.jpg`;
    await withMockFetch(
      async (url, init) => {
        assert.equal(init.redirect, "manual");
        hopCalls.push(String(url));
        return new Response(null, {
          status: 302,
          headers: { Location: maliciousTarget },
        });
      },
      async () => {
        const res = await worker.fetch(
          new Request(`https://styledbyensemble.com/api/image?u=${encodeURIComponent(startUrl)}`),
          env,
        );
        assert.equal(res.status, 400, `Redirect to ${maliciousTarget} must be rejected`);
      },
    );
    assert.equal(hopCalls.length, 1, `Must not fetch redirected malicious target ${maliciousTarget}`);
  }

  // (c) Redirect loop (> 3 hops) is blocked with 400
  let loopHops = 0;
  await withMockFetch(
    async () => {
      loopHops += 1;
      return new Response(null, {
        status: 302,
        headers: { Location: `https://cdn.shopify.com/s/files/hop-${loopHops}.jpg` },
      });
    },
    async () => {
      const res = await worker.fetch(
        new Request(
          `https://styledbyensemble.com/api/image?u=${encodeURIComponent("https://cdn.shopify.com/s/files/hop-0.jpg")}`,
        ),
        env,
      );
      assert.equal(res.status, 400);
    },
  );
  assert.equal(loopHops, 4, "Should stop after initial request + 3 redirects");
});

test("5. /api/image blocks SVG, HTML, JS, and empty Content-Type XSS, serves safe raster images with CSP+nosniff, and ignores poisoned cache", async () => {
  const env = createEnv();

  const unsafeTypes = [
    "image/svg+xml",
    "image/svg+xml; charset=utf-8",
    "text/html",
    "text/html; charset=utf-8",
    "application/javascript",
    "text/plain",
    "",
  ];

  for (const [idx, badType] of unsafeTypes.entries()) {
    const target = `https://cdn.shopify.com/s/files/xss-${idx}.img`;
    await withMockFetch(
      async () =>
        new Response("<svg onload=alert(1)></svg>", {
          status: 200,
          headers: badType ? { "Content-Type": badType } : {},
        }),
      async () => {
        const res = await worker.fetch(
          new Request(`https://styledbyensemble.com/api/image?u=${encodeURIComponent(target)}`),
          env,
        );
        assert.equal(res.status, 415, `Expected 415 for Content-Type "${badType}", got ${res.status}`);
      },
    );
  }

  // Allowed raster MIME types succeed with strict headers (including image/jpg -> image/jpeg)
  const safeCases = [
    ["image/jpeg", "image/jpeg"],
    ["image/jpg", "image/jpeg"],
    ["image/png; charset=binary", "image/png"],
    ["image/webp", "image/webp"],
    ["image/avif", "image/avif"],
    ["image/gif", "image/gif"],
  ];

  for (const [idx, [upstreamType, expectedType]] of safeCases.entries()) {
    const target = `https://cdn.shopify.com/s/files/safe-${idx}.img`;
    let fetchCount = 0;
    await withMockFetch(
      async () => {
        fetchCount += 1;
        return new Response(new Uint8Array([9, 8, 7, 6]), {
          status: 200,
          headers: { "Content-Type": upstreamType },
        });
      },
      async () => {
        const live = await worker.fetch(
          new Request(`https://styledbyensemble.com/api/image?u=${encodeURIComponent(target)}`),
          env,
        );
        assert.equal(live.status, 200);
        assert.equal(live.headers.get("Content-Type"), expectedType);
        assert.equal(live.headers.get("X-Content-Type-Options"), "nosniff");
        assert.equal(live.headers.get("Content-Security-Policy"), "default-src 'none'; sandbox");

        // Second request hits KV cache and still emits CSP + nosniff
        const cached = await worker.fetch(
          new Request(`https://styledbyensemble.com/api/image?u=${encodeURIComponent(target)}`),
          env,
        );
        assert.equal(cached.status, 200);
        assert.equal(cached.headers.get("Content-Type"), expectedType);
        assert.equal(cached.headers.get("X-Content-Type-Options"), "nosniff");
        assert.equal(cached.headers.get("Content-Security-Policy"), "default-src 'none'; sandbox");
      },
    );
    assert.equal(fetchCount, 1);
  }

  // Poisoned legacy KV cache entry (image/svg+xml) must NOT be served
  const poisonedUrl = "https://cdn.shopify.com/s/files/legacy-svg.jpg";
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(poisonedUrl));
  const sha1 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  env.CACHE.store.set(`img:${sha1}`, {
    value: new TextEncoder().encode("<svg onload=alert(1)/>"),
    metadata: { contentType: "image/svg+xml" },
  });

  await withMockFetch(
    async () =>
      new Response("<svg onload=alert(1)/>", {
        status: 200,
        headers: { "Content-Type": "image/svg+xml" },
      }),
    async () => {
      const res = await worker.fetch(
        new Request(`https://styledbyensemble.com/api/image?u=${encodeURIComponent(poisonedUrl)}`),
        env,
      );
      assert.equal(res.status, 415);
    },
  );
});

test("6. Adjacent bug fixes: protocol-relative image normalization & Shopify handle URL encoding without double-encoding", async () => {
  assert.equal(
    vendors.normalizeRemoteImageUrl("//cdn.shopify.com/s/files/1/photo.jpg"),
    "https://cdn.shopify.com/s/files/1/photo.jpg",
  );
  assert.equal(
    vendors.imageUrl("//image.hm.com/assets/hm/item.jpg"),
    `/api/image?u=${encodeURIComponent("https://image.hm.com/assets/hm/item.jpg")}`,
  );

  // encodeShopifyHandle: plain ASCII, decoded Hebrew, already-encoded Hebrew (no double-encoding), literal %
  assert.equal(vendors.encodeShopifyHandle("linen-midi-dress"), "linen-midi-dress");
  assert.equal(
    vendors.encodeShopifyHandle("שמלה-שחורה"),
    "%D7%A9%D7%9E%D7%9C%D7%94-%D7%A9%D7%97%D7%95%D7%A8%D7%94",
  );
  assert.equal(
    vendors.encodeShopifyHandle("%D7%A9%D7%9E%D7%9C%D7%94-%D7%A9%D7%97%D7%95%D7%A8%D7%94"),
    "%D7%A9%D7%9E%D7%9C%D7%94-%D7%A9%D7%97%D7%95%D7%A8%D7%94",
  );
  assert.equal(vendors.encodeShopifyHandle("100%-cotton-tee"), "100%25-cotton-tee");

  const env = createEnv();
  const encodedHebrew = encodeURIComponent("שמלה-שחורה");

  // (a) H&M protocol-relative productImage normalized
  await withMockFetch(
    async () =>
      new Response(
        JSON.stringify({
          searchHits: {
            productList: [
              {
                id: "1234567001",
                productName: "Linen Shirt",
                productImage: "//image.hm.com/assets/hm/linen.jpg",
                prices: [{ priceType: "whitePrice", price: 149.9 }],
                sizes: [{ label: "M" }],
              },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    async () => {
      vendors.clearSearchCache();
      const out = await vendors.searchWithMeta(env, "linen shirt", "www2.hm.com", 0, 5);
      assert.equal(out.results.length, 1);
      assert.equal(out.results[0].remote_image, "https://image.hm.com/assets/hm/linen.jpg");
      assert.equal(
        out.results[0].image,
        `/api/image?u=${encodeURIComponent("https://image.hm.com/assets/hm/linen.jpg")}`,
      );
    },
  );

  // (b) Shopify suggest.json: protocol-relative image + decoded Hebrew handle encoded cleanly
  await withMockFetch(
    async () =>
      new Response(
        JSON.stringify({
          resources: {
            results: {
              products: [
                {
                  handle: "שמלה-שחורה",
                  title: "Black Midi Dress",
                  price: "320.00",
                  featured_image: { url: "//cdn.shopify.com/s/files/1/sacks.jpg" },
                  tags: ["dress"],
                },
              ],
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    async () => {
      vendors.clearSearchCache();
      const out = await vendors.searchWithMeta(env, "black dress", "sacksfashion.com", 0, 5);
      assert.equal(out.results.length, 1);
      assert.equal(out.results[0].remote_image, "https://cdn.shopify.com/s/files/1/sacks.jpg");
      assert.equal(out.results[0].url, `https://sacksfashion.com/products/${encodedHebrew}`);
    },
  );

  // (c) Shopify HTML search (shopifySearchItem) + fetchProduct (fetchShopify): protocol-relative + Hebrew handle
  await withMockFetch(
    async (url) => {
      const href = String(url);
      if (href.includes("/search?")) {
        return new Response(
          `<div data-product-block><a href="/products/${encodedHebrew}"><img alt="שמלה שחורה" /></a></div>`,
          { status: 200, headers: { "Content-Type": "text/html" } },
        );
      }
      if (href.endsWith(`/products/${encodedHebrew}.json`)) {
        return new Response(
          JSON.stringify({
            product: {
              handle: "שמלה-שחורה",
              title: "שמלה שחורה",
              body_html: "<p>Cotton midi dress</p>",
              product_type: "Dress",
              tags: "dress",
              images: [{ src: "//cdn.shopify.com/s/files/1/fox-dress.jpg" }],
              variants: [{ id: 1, title: "M", option1: "M", price: "199.90", available: true }],
              options: [{ name: "מידה", values: ["M"] }],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    },
    async () => {
      vendors.clearSearchCache();
      const out = await vendors.searchWithMeta(env, "black dress", "fox.co.il", 0, 5);
      assert.equal(out.results.length, 1);
      assert.equal(out.results[0].remote_image, "https://cdn.shopify.com/s/files/1/fox-dress.jpg");
      assert.equal(out.results[0].url, `https://fox.co.il/products/${encodedHebrew}`);

      const fetched = await vendors.fetchProduct(
        env,
        `https://fox.co.il/products/${encodedHebrew}`,
      );
      assert.equal(fetched.remote_image, "https://cdn.shopify.com/s/files/1/fox-dress.jpg");
      assert.equal(fetched.url, `https://fox.co.il/products/${encodedHebrew}`);
      assert.ok(!fetched.url.includes("%25"), "Handle must not be double-encoded");
    },
  );
});

test("7. Adjacent bug fixes: preferred_stores www. normalization in prompt2bot & stylist + formatMessage quoted URLs", async () => {
  const env = createEnv();
  // Store preferred_stores with mixed www. / bare / uppercase forms directly in DB
  env.DB.rows.set("profile", {
    value: JSON.stringify({
      ...store.DEFAULT_PROFILE,
      country: "IL",
      language: "en",
      preferred_stores: ["terminalx.com", "www.fox.co.il", "ZARA.COM"],
    }),
    updated_at: Math.floor(Date.now() / 1000),
  });
  // Also simulate a custom vendor whose stored domain lacks/has www. differently from profile
  env.DB.rows.set("vendors", {
    value: JSON.stringify([
      ...store.storesForCountry("IL"),
      { name: "Studio Tel Aviv", domain: "www.studiotlv.example", currency: "ILS", country: "IL", platform: "shopify" },
    ]),
    updated_at: Math.floor(Date.now() / 1000),
  });

  // Patch profile with bare terminalx.com, www.fox.co.il, and www.studiotlv.example
  // while activeStores holds www.terminalx.com, fox.co.il, and studiotlv.example (normalized by store.js).
  const rawProfile = JSON.parse(env.DB.rows.get("profile").value);
  rawProfile.preferred_stores = ["terminalx.com", "www.fox.co.il", "www.studiotlv.example"];
  env.DB.rows.set("profile", { value: JSON.stringify(rawProfile), updated_at: Math.floor(Date.now() / 1000) });

  const p2bCtx = await p2b.conversationContext(env);
  assert.match(p2bCtx, /Terminal X \(www\.terminalx\.com\)/);
  assert.match(p2bCtx, /Fox \(fox\.co\.il\)/);
  assert.match(p2bCtx, /Studio Tel Aviv \(studiotlv\.example\)/);

  const loadedProfile = {
    ...(await store.loadProfile(env)),
    preferred_stores: ["terminalx.com", "www.fox.co.il", "www.studiotlv.example"],
  };
  const sysPrompt = await stylist.systemPrompt(env, loadedProfile);
  assert.match(sysPrompt, /"domain":"www\.terminalx\.com"/);
  assert.match(sysPrompt, /"domain":"fox\.co\.il"/);
  assert.match(sysPrompt, /"domain":"studiotlv\.example"/);

  // formatMessage: double-quoted, single-quoted, angle-bracketed, and punctuated URLs
  const quoted = formatMessage('Check "https://fox.co.il/products/dress" now');
  assert.equal(
    quoted,
    '<p>Check &quot;<a href="https://fox.co.il/products/dress" target="_blank" rel="noopener noreferrer">fox.co.il/products/dress</a>&quot; now</p>',
  );
  assert.ok(!quoted.includes("&quot<"), "Must not corrupt &quot; into &quot");

  const singleQuoted = formatMessage("Try 'https://fox.co.il/products/dress' today");
  assert.equal(
    singleQuoted,
    '<p>Try &#39;<a href="https://fox.co.il/products/dress" target="_blank" rel="noopener noreferrer">fox.co.il/products/dress</a>&#39; today</p>',
  );

  const angleWrapped = formatMessage("See <https://fox.co.il/products/dress>.");
  assert.equal(
    angleWrapped,
    '<p>See &lt;<a href="https://fox.co.il/products/dress" target="_blank" rel="noopener noreferrer">fox.co.il/products/dress</a>&gt;.</p>',
  );

  const periodInsideQuotes = formatMessage('Link: ("https://fox.co.il/products/dress."),');
  assert.equal(
    periodInsideQuotes,
    '<p>Link: (&quot;<a href="https://fox.co.il/products/dress" target="_blank" rel="noopener noreferrer">fox.co.il/products/dress</a>.&quot;),</p>',
  );

  const queryAndSemi = formatMessage("Visit https://fox.co.il/search?a=1&b=2; great fit");
  assert.equal(
    queryAndSemi,
    '<p>Visit <a href="https://fox.co.il/search?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">fox.co.il/search?a=1&amp;b=2</a>; great fit</p>',
  );
});
