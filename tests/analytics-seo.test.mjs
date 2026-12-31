import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import worker, { isSyntheticRequest } from "../worker/index.js";
import { utcDay } from "../worker/store.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INDEX_HTML = fs.readFileSync(path.resolve(__dirname, "../app/index.html"), "utf8");

const REAL_BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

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
    env: {
      DB: db,
      CACHE: kv,
      APP_PASSWORD: "seo-analytics-password-42",
      APP_SECRET: "seo-analytics-secret-42",
      ASSETS: {
        async fetch(req) {
          const p = new URL(req.url).pathname;
          if (p === "/" || p === "/index.html") {
            return new Response(INDEX_HTML, {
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

function requestWithCf(url, init = {}, cf = null) {
  const req = new Request(url, init);
  if (cf) Object.defineProperty(req, "cf", { value: cf, configurable: true });
  return req;
}

function makeSampleItem(id, vendor) {
  return {
    id,
    title: `Sample Item ${id}`,
    vendor,
    domain: `${vendor.toLowerCase().replace(/[^a-z0-9]/g, "")}.example`,
    url: `https://example.test/products/${id}`,
    image: `/api/image?u=https%3A%2F%2Fexample.test%2F${id}.jpg`,
    remote_image: `https://example.test/${id}.jpg`,
    price: 210,
    currency: "ILS",
    category: "top",
    sizes: ["S", "M", "L"],
    colors: [{ name: "ecru" }],
    material: ["cotton"],
    added_at: 1700000000,
    price_checked_at: Date.now(),
  };
}

test("1. Synthetic header, ?__monitor=1 cookie, bot UAs, and empty UAs are excluded from sessions, chats, clicks, and share views while normal shoppers count", async () => {
  const { env, db } = createEnv();
  const today = utcDay();

  // Direct isSyntheticRequest classification checks
  assert.equal(
    isSyntheticRequest(new Request("https://styledbyensemble.com/api/bootstrap")),
    true,
    "Missing User-Agent must be classified as synthetic",
  );
  assert.equal(
    isSyntheticRequest(
      new Request("https://styledbyensemble.com/api/bootstrap", {
        headers: { "User-Agent": "   " },
      }),
    ),
    true,
    "Whitespace-only User-Agent must be classified as synthetic",
  );
  assert.equal(
    isSyntheticRequest(
      new Request("https://styledbyensemble.com/api/bootstrap", {
        headers: { "User-Agent": "curl/8.5.0" },
      }),
    ),
    true,
  );
  assert.equal(
    isSyntheticRequest(
      new Request("https://styledbyensemble.com/api/bootstrap", {
        headers: { "User-Agent": REAL_BROWSER_UA, "X-Ensemble-Synthetic": "1" },
      }),
    ),
    true,
  );
  assert.equal(
    isSyntheticRequest(
      new Request("https://styledbyensemble.com/?__monitor=1", {
        headers: { "User-Agent": REAL_BROWSER_UA },
      }),
    ),
    true,
  );
  assert.equal(
    isSyntheticRequest(
      new Request("https://styledbyensemble.com/api/bootstrap", {
        headers: { "User-Agent": REAL_BROWSER_UA, Cookie: "ens_monitor=1" },
      }),
    ),
    true,
  );
  assert.equal(
    isSyntheticRequest(
      new Request("https://styledbyensemble.com/api/bootstrap", {
        headers: { "User-Agent": REAL_BROWSER_UA },
      }),
    ),
    false,
  );

  // Seed a public share so we can also verify shared_views_total exclusion
  const shareId = "MonitorSh1";
  db.rows.set(`share:${shareId}`, {
    value: JSON.stringify({
      id: shareId,
      title: "Studio Edit",
      currency: "ILS",
      country: "IL",
      total: 210,
      items: [
        {
          title: "Cotton Shirt",
          vendor: "Terminal X",
          domain: "terminalx.com",
          price: 210,
          currency: "ILS",
          image_url: "https://example.test/shirt.jpg",
          product_url: "https://www.terminalx.com/shirt",
          category: "top",
        },
      ],
      created_at: 1700000000,
    }),
    updated_at: 1700000000,
  });

  // (a) Page load with ?__monitor=1 sets short-lived ens_monitor=1 cookie (HttpOnly, SameSite=Lax, Max-Age=600)
  const monitorPage = await worker.fetch(
    new Request("https://styledbyensemble.com/?__monitor=1", {
      headers: { "User-Agent": REAL_BROWSER_UA },
    }),
    env,
  );
  assert.equal(monitorPage.status, 200);
  const monitorSetCookies = getSetCookies(monitorPage);
  const monitorCookieHeader = monitorSetCookies.find((c) => c.startsWith("ens_monitor=1"));
  assert.ok(monitorCookieHeader, "Page load with ?__monitor=1 must set ens_monitor=1 cookie");
  assert.match(monitorCookieHeader, /Path=\//);
  assert.match(monitorCookieHeader, /HttpOnly/i);
  assert.match(monitorCookieHeader, /SameSite=Lax/i);
  assert.match(monitorCookieHeader, /Max-Age=600/);

  // Follow-up /api/bootstrap with ens_monitor=1 does NOT count as a visitor session
  const monitorBoot = await worker.fetch(
    requestWithCf(
      "https://styledbyensemble.com/api/bootstrap",
      {
        headers: {
          "User-Agent": REAL_BROWSER_UA,
          "Accept-Language": "he-IL,he;q=0.9",
          Cookie: "ens_monitor=1",
        },
      },
      { country: "IL" },
    ),
    env,
  );
  assert.equal(monitorBoot.status, 200);
  const monitorSid = extractCookieValue(getSetCookies(monitorBoot), "ens_sid");
  assert.match(monitorSid, /^[a-f0-9]{32}$/);

  // Follow-up /api/limits/chat with ens_monitor=1 STILL enforces 25/day quota, while NOT incrementing chats_total
  for (let i = 0; i < 25; i += 1) {
    const res = await worker.fetch(
      new Request("https://styledbyensemble.com/api/limits/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": REAL_BROWSER_UA,
          Cookie: `ens_sid=${monitorSid}; ens_monitor=1`,
          "CF-Connecting-IP": "198.51.100.200",
        },
        body: "{}",
      }),
      env,
    );
    assert.equal(res.status, 200, `Monitor chat ${i + 1} should pass quota`);
  }
  const monitorChatBlocked = await worker.fetch(
    new Request("https://styledbyensemble.com/api/limits/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": REAL_BROWSER_UA,
        Cookie: `ens_sid=${monitorSid}; ens_monitor=1`,
        "CF-Connecting-IP": "198.51.100.200",
      },
      body: "{}",
    }),
    env,
  );
  assert.equal(monitorChatBlocked.status, 429, "Synthetic/monitor non-owner must still be rate-limited at 25/day");

  // Follow-up /api/clicks (wardrobe item + shared item) and /api/share/:id with ens_monitor=1 skip metrics
  const item = makeSampleItem("mon:1", "Zara Israel");
  db.rows.set(`u:${monitorSid}:wardrobe`, {
    value: JSON.stringify({ items: { [item.id]: item } }),
    updated_at: 1700000000,
  });
  const monClick1 = await worker.fetch(
    new Request("https://styledbyensemble.com/api/clicks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": REAL_BROWSER_UA,
        Cookie: `ens_sid=${monitorSid}; ens_monitor=1`,
      },
      body: JSON.stringify({ item_id: item.id, kind: "shop" }),
    }),
    env,
  );
  assert.equal(monClick1.status, 204);

  const monClick2 = await worker.fetch(
    new Request("https://styledbyensemble.com/api/clicks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": REAL_BROWSER_UA,
        Cookie: `ens_sid=${monitorSid}; ens_monitor=1`,
      },
      body: JSON.stringify({ share_id: shareId, item_index: 0, kind: "shop" }),
    }),
    env,
  );
  assert.equal(monClick2.status, 204);

  const monShareView = await worker.fetch(
    new Request(`https://styledbyensemble.com/api/share/${shareId}`, {
      headers: { "User-Agent": REAL_BROWSER_UA, Cookie: "ens_monitor=1" },
    }),
    env,
  );
  assert.equal(monShareView.status, 200);

  // (b) Synthetic header, bot UAs, and empty/whitespace UAs are ALL excluded across sessions, chats, clicks, share views
  const syntheticCases = [
    { label: "X-Ensemble-Synthetic", headers: { "User-Agent": REAL_BROWSER_UA, "X-Ensemble-Synthetic": "1" }, ip: "198.51.100.201" },
    { label: "Googlebot", headers: { "User-Agent": "Googlebot/2.1 (+http://www.google.com/bot.html)" }, ip: "198.51.100.202" },
    { label: "HeadlessChrome", headers: { "User-Agent": "Mozilla/5.0 HeadlessChrome/131.0.0.0 Safari/537.36" }, ip: "198.51.100.203" },
    { label: "Empty UA", headers: {}, ip: "198.51.100.204" },
    { label: "Whitespace UA", headers: { "User-Agent": "   \t  " }, ip: "198.51.100.205" },
  ];

  for (const tc of syntheticCases) {
    const boot = await worker.fetch(
      requestWithCf(
        "https://styledbyensemble.com/api/bootstrap",
        { headers: { ...tc.headers, "Accept-Language": "en-US" } },
        { country: "US" },
      ),
      env,
    );
    assert.equal(boot.status, 200, `${tc.label} /api/bootstrap`);
    const sid = extractCookieValue(getSetCookies(boot), "ens_sid");
    db.rows.set(`u:${sid}:wardrobe`, {
      value: JSON.stringify({ items: { [item.id]: item } }),
      updated_at: 1700000000,
    });

    const chat = await worker.fetch(
      new Request("https://styledbyensemble.com/api/limits/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...tc.headers,
          Cookie: `ens_sid=${sid}`,
          "CF-Connecting-IP": tc.ip,
        },
        body: "{}",
      }),
      env,
    );
    assert.equal(chat.status, 200, `${tc.label} /api/limits/chat`);

    const click = await worker.fetch(
      new Request("https://styledbyensemble.com/api/clicks", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...tc.headers,
          Cookie: `ens_sid=${sid}`,
        },
        body: JSON.stringify({ item_id: item.id, kind: "shop" }),
      }),
      env,
    );
    assert.equal(click.status, 204, `${tc.label} /api/clicks`);

    const shareView = await worker.fetch(
      new Request(`https://styledbyensemble.com/api/share/${shareId}`, {
        headers: tc.headers,
      }),
      env,
    );
    assert.equal(shareView.status, 200, `${tc.label} /api/share/:id`);
  }

  // Verify ZERO analytics pollution from all synthetic/bot/empty-UA traffic above
  const cleanMetrics = await (
    await worker.fetch(new Request("https://styledbyensemble.com/api/metrics"), env)
  ).json();
  assert.equal(cleanMetrics.visitor_sessions_total, 0);
  assert.deepEqual(cleanMetrics.sessions_by_day, {});
  assert.deepEqual(cleanMetrics.visitors_by_country, {});
  assert.deepEqual(cleanMetrics.visitors_by_lang, {});
  assert.equal(cleanMetrics.chats_total, 0);
  assert.deepEqual(cleanMetrics.chats_by_day, {});
  assert.equal(cleanMetrics.total_clicks, 0);
  assert.equal(cleanMetrics.shared_views_total, 0);

  // (c) Normal real shopper (normal browser UA, no synthetic header/param/cookie) counts identically
  const normalHome = await worker.fetch(
    new Request("https://styledbyensemble.com/", {
      headers: { "User-Agent": REAL_BROWSER_UA },
    }),
    env,
  );
  assert.equal(normalHome.status, 200);
  assert.equal(
    extractCookieValue(getSetCookies(normalHome), "ens_monitor"),
    "",
    "Normal page load without ?__monitor=1 must not set ens_monitor",
  );

  const realBoot = await worker.fetch(
    requestWithCf(
      "https://styledbyensemble.com/api/bootstrap",
      {
        headers: {
          "User-Agent": REAL_BROWSER_UA,
          "Accept-Language": "he-IL,he;q=0.9",
        },
      },
      { country: "IL" },
    ),
    env,
  );
  assert.equal(realBoot.status, 200);
  const realSid = extractCookieValue(getSetCookies(realBoot), "ens_sid");
  db.rows.set(`u:${realSid}:wardrobe`, {
    value: JSON.stringify({ items: { [item.id]: item } }),
    updated_at: 1700000000,
  });

  const realChat = await worker.fetch(
    new Request("https://styledbyensemble.com/api/limits/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": REAL_BROWSER_UA,
        Cookie: `ens_sid=${realSid}`,
        "CF-Connecting-IP": "198.51.100.210",
      },
      body: "{}",
    }),
    env,
  );
  assert.equal(realChat.status, 200);

  const realClick = await worker.fetch(
    new Request("https://styledbyensemble.com/api/clicks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": REAL_BROWSER_UA,
        Cookie: `ens_sid=${realSid}`,
      },
      body: JSON.stringify({ item_id: item.id, kind: "shop" }),
    }),
    env,
  );
  assert.equal(realClick.status, 204);

  const realShareView = await worker.fetch(
    new Request(`https://styledbyensemble.com/api/share/${shareId}`, {
      headers: { "User-Agent": REAL_BROWSER_UA },
    }),
    env,
  );
  assert.equal(realShareView.status, 200);

  const afterReal = await (
    await worker.fetch(new Request("https://styledbyensemble.com/api/metrics"), env)
  ).json();
  assert.equal(afterReal.visitor_sessions_total, 1);
  assert.equal(afterReal.sessions_by_day[today], 1);
  assert.deepEqual(afterReal.visitors_by_country, { IL: 1 });
  assert.deepEqual(afterReal.visitors_by_lang, { he: 1 });
  assert.equal(afterReal.chats_total, 1);
  assert.equal(afterReal.chats_by_day[today], 1);
  assert.equal(afterReal.total_clicks, 1);
  assert.equal(afterReal.clicks_by_store["Zara Israel"], 1);
  assert.equal(afterReal.shared_views_total, 1);
});

test("2. Canonical www.styledbyensemble.com redirects 301 to apex preserving path and query", async () => {
  const { env } = createEnv();

  const cases = [
    {
      from: "https://www.styledbyensemble.com/",
      to: "https://styledbyensemble.com/",
    },
    {
      from: "https://www.styledbyensemble.com/look/AbCd12345?utm_source=ig&v=2",
      to: "https://styledbyensemble.com/look/AbCd12345?utm_source=ig&v=2",
    },
    {
      from: "http://www.styledbyensemble.com/robots.txt",
      to: "https://styledbyensemble.com/robots.txt",
    },
    {
      from: "https://www.styledbyensemble.com/?__monitor=1",
      to: "https://styledbyensemble.com/?__monitor=1",
    },
  ];

  for (const tc of cases) {
    const res = await worker.fetch(
      new Request(tc.from, { headers: { "User-Agent": REAL_BROWSER_UA } }),
      env,
    );
    assert.equal(res.status, 301, `Expected 301 for ${tc.from}`);
    assert.equal(res.headers.get("Location"), tc.to);
    assert.equal(extractCookieValue(getSetCookies(res), "ens_sid"), "");
  }
});

test("3. /robots.txt, /sitemap.xml, homepage SEO/OG/JSON-LD tags, and clean /look/:id deduping", async () => {
  const { env, db } = createEnv();

  // /robots.txt
  const robotsRes = await worker.fetch(
    new Request("https://styledbyensemble.com/robots.txt", {
      headers: { "User-Agent": "Googlebot/2.1 (+http://www.google.com/bot.html)" },
    }),
    env,
  );
  assert.equal(robotsRes.status, 200);
  assert.match(robotsRes.headers.get("Content-Type") || "", /^text\/plain;\s*charset=utf-8$/i);
  assert.equal(extractCookieValue(getSetCookies(robotsRes), "ens_sid"), "");
  const robotsBody = await robotsRes.text();
  assert.ok(robotsBody.includes("User-agent: *"));
  assert.ok(robotsBody.includes("Allow: /"));
  assert.ok(robotsBody.includes("Disallow: /api/"));
  assert.ok(robotsBody.includes("Sitemap: https://styledbyensemble.com/sitemap.xml"));

  const robotsHead = await worker.fetch(
    new Request("https://styledbyensemble.com/robots.txt", { method: "HEAD" }),
    env,
  );
  assert.equal(robotsHead.status, 200);
  assert.equal(await robotsHead.text(), "");

  // /sitemap.xml
  const sitemapRes = await worker.fetch(
    new Request("https://styledbyensemble.com/sitemap.xml", {
      headers: { "User-Agent": "Googlebot/2.1 (+http://www.google.com/bot.html)" },
    }),
    env,
  );
  assert.equal(sitemapRes.status, 200);
  assert.match(sitemapRes.headers.get("Content-Type") || "", /^application\/xml;\s*charset=utf-8$/i);
  assert.equal(extractCookieValue(getSetCookies(sitemapRes), "ens_sid"), "");
  const sitemapBody = await sitemapRes.text();
  assert.ok(sitemapBody.includes('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(sitemapBody.includes("<loc>https://styledbyensemble.com/</loc>"));
  assert.ok(sitemapBody.includes("<changefreq>weekly</changefreq>"));
  assert.ok(sitemapBody.includes("<priority>1.0</priority>"));

  const sitemapHead = await worker.fetch(
    new Request("https://styledbyensemble.com/sitemap.xml", { method: "HEAD" }),
    env,
  );
  assert.equal(sitemapHead.status, 200);
  assert.equal(await sitemapHead.text(), "");

  // Homepage SEO, OG, Twitter, and JSON-LD tags
  const homeRes = await worker.fetch(
    new Request("https://styledbyensemble.com/", {
      headers: { "User-Agent": REAL_BROWSER_UA },
    }),
    env,
  );
  assert.equal(homeRes.status, 200);
  const html = await homeRes.text();

  assert.match(html, /<link\s+rel="canonical"\s+href="https:\/\/styledbyensemble\.com\/"\s*\/>/);
  assert.match(
    html,
    /<meta\s+name="description"\s+content="Ensemble is an AI personal stylist that builds shoppable outfits from real Israeli and US stores in local currency \(₪ \/ \$\) with personalized sizing\."\s*\/>/,
  );
  assert.match(html, /<meta\s+property="og:type"\s+content="website"\s*\/>/);
  assert.match(html, /<meta\s+property="og:site_name"\s+content="Ensemble"\s*\/>/);
  assert.match(html, /<meta\s+property="og:title"\s+content="Ensemble — AI Stylist"\s*\/>/);
  assert.match(html, /<meta\s+property="og:description"\s+content="Ensemble is an AI personal stylist/);
  assert.match(html, /<meta\s+property="og:url"\s+content="https:\/\/styledbyensemble\.com\/"\s*\/>/);
  assert.match(html, /<meta\s+name="twitter:card"\s+content="summary"\s*\/>/);
  assert.match(html, /<meta\s+name="twitter:title"\s+content="Ensemble — AI Stylist"\s*\/>/);
  assert.match(html, /<meta\s+name="twitter:description"\s+content="Ensemble is an AI personal stylist/);

  const ldMatch = html.match(/<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/i);
  assert.ok(ldMatch, "Homepage must include a JSON-LD script block");
  const ld = JSON.parse(ldMatch[1]);
  assert.equal(ld["@context"], "https://schema.org");
  assert.equal(ld["@type"], "WebApplication");
  assert.equal(ld.name, "Ensemble");
  assert.equal(ld.url, "https://styledbyensemble.com/");

  // Shared look page (/look/:id) must NOT emit duplicate canonical / OG / Twitter tags
  db.rows.set("share:SeoLook12", {
    value: JSON.stringify({
      id: "SeoLook12",
      title: "Evening Linen",
      currency: "ILS",
      country: "IL",
      total: 350,
      items: [
        {
          title: "Linen Dress",
          vendor: "Castro",
          domain: "castro.com",
          price: 350,
          currency: "ILS",
          image_url: "https://example.test/dress.jpg",
          product_url: "https://www.castro.com/dress",
          category: "dress",
        },
      ],
      created_at: 1700000000,
    }),
    updated_at: 1700000000,
  });
  const lookRes = await worker.fetch(
    new Request("https://styledbyensemble.com/look/SeoLook12", {
      headers: { "User-Agent": "WhatsApp/2.23.20.0" },
    }),
    env,
  );
  assert.equal(lookRes.status, 200);
  const lookHtml = await lookRes.text();
  assert.equal((lookHtml.match(/property="og:title"/g) || []).length, 1);
  assert.equal((lookHtml.match(/property="og:url"/g) || []).length, 1);
  assert.equal((lookHtml.match(/rel="canonical"/g) || []).length, 1);
  assert.equal((lookHtml.match(/name="description"/g) || []).length, 1);
  assert.ok(lookHtml.includes('<link rel="canonical" href="https://styledbyensemble.com/look/SeoLook12" />'));
});
