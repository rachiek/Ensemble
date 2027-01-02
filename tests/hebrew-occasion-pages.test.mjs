import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import worker from "../worker/index.js";
import { OCCASION_PAGES, OCCASION_PATHS } from "../worker/occasions.js";
import { COUNTRIES } from "../worker/store.js";
import * as vendors from "../worker/vendors.js";
import * as i18n from "../app/js/i18n.js";
import * as chat from "../app/js/chat.js";
import { shouldAutoStartTour } from "../app/js/tour.js";
import { state } from "../app/js/state.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const INDEX_HTML = fs.readFileSync(path.join(ROOT, "app/index.html"), "utf8");

function getSetCookies(response) {
  if (typeof response.headers.getSetCookie === "function") {
    return response.headers.getSetCookie();
  }
  const single = response.headers.get("Set-Cookie");
  return single ? [single] : [];
}

function createEnv() {
  return {
    DB: {
      prepare() {
        throw new Error("Occasion pages must not hit D1");
      },
    },
    CACHE: {
      async get() {
        return null;
      },
    },
    ASSETS: {
      async fetch() {
        return new Response("Not found", { status: 404 });
      },
    },
  };
}

function extractJsonLdBlocks(html) {
  const blocks = [];
  const re = /<script\s+type="application\/ld\+json">([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = re.exec(html)) !== null) {
    blocks.push(JSON.parse(match[1]));
  }
  return blocks;
}

test("1. All 3 Hebrew occasion routes render 200 RTL HTML with full SEO, JSON-LD, ₪ bidi, and no ens_sid cookie", async () => {
  const env = createEnv();
  const expectedRoutes = [
    { path: "/he/wedding-guest", heading: "מה ללבוש לחתונה" },
    { path: "/he/work-outfits", heading: "לוקים לעבודה" },
    { path: "/he/date-night", heading: "מה ללבוש לדייט" },
  ];

  for (const route of expectedRoutes) {
    const res = await worker.fetch(
      new Request(`https://styledbyensemble.com${route.path}`, {
        headers: {
          "User-Agent": "Googlebot/2.1 (+http://www.google.com/bot.html)",
          "X-Ensemble-Synthetic": "1",
        },
      }),
      env,
    );
    assert.equal(res.status, 200, `Expected 200 for ${route.path}`);
    assert.match(res.headers.get("Content-Type") || "", /^text\/html;\s*charset=utf-8$/i);
    assert.equal(res.headers.get("Content-Language"), "he-IL");
    assert.match(res.headers.get("Cache-Control") || "", /public,\s*max-age=3600/);
    assert.equal(
      getSetCookies(res).some((c) => c.startsWith("ens_sid=")),
      false,
      `${route.path} must NOT set ens_sid cookie`,
    );

    const html = await res.text();
    assert.match(html, /<html\s+lang="he"\s+dir="rtl">/);
    assert.ok(html.includes(`<h1>${route.heading}</h1>`));
    assert.ok(
      html.includes(`<link rel="canonical" href="https://styledbyensemble.com${route.path}" />`),
    );
    assert.ok(
      html.includes(
        `<link rel="alternate" hreflang="he-IL" href="https://styledbyensemble.com${route.path}" />`,
      ),
    );
    assert.match(html, /<meta\s+property="og:locale"\s+content="he_IL"\s*\/>/);
    assert.match(html, /<meta\s+property="og:url"\s+content="https:\/\/styledbyensemble\.com\/he\//);
    assert.match(html, /<meta\s+name="twitter:card"\s+content="summary_large_image"\s*\/>/);
    assert.match(html, /direction:\s*ltr;\s*unicode-bidi:\s*isolate;/);
    assert.match(html, /<span class="price" dir="ltr">₪/);
    assert.match(html, /\/api\/image\?u=https%3A%2F%2F/);
    assert.match(html, /href="\/\?lang=he&amp;occasion=/);

    // JSON-LD: CollectionPage, BreadcrumbList, FAQPage with 3 Hebrew Q&As
    const blocks = extractJsonLdBlocks(html);
    const byType = new Map(blocks.map((b) => [b["@type"], b]));
    assert.ok(byType.has("CollectionPage"), `${route.path} missing CollectionPage JSON-LD`);
    assert.ok(byType.has("BreadcrumbList"), `${route.path} missing BreadcrumbList JSON-LD`);
    assert.ok(byType.has("FAQPage"), `${route.path} missing FAQPage JSON-LD`);
    assert.equal(byType.get("CollectionPage").url, `https://styledbyensemble.com${route.path}`);
    assert.equal(byType.get("FAQPage").mainEntity.length, 3);
    for (const q of byType.get("FAQPage").mainEntity) {
      assert.match(q.name, /[\u0590-\u05FF]/);
      assert.match(q.acceptedAnswer.text, /[\u0590-\u05FF]/);
    }

    // Cross-links to the other 2 occasion pages
    for (const other of expectedRoutes) {
      if (other.path !== route.path) {
        assert.ok(html.includes(`href="${other.path}"`), `${route.path} must link to ${other.path}`);
      }
    }

    // HEAD request works cleanly without body
    const headRes = await worker.fetch(
      new Request(`https://styledbyensemble.com${route.path}`, { method: "HEAD" }),
      env,
    );
    assert.equal(headRes.status, 200);
    assert.equal(await headRes.text(), "");
  }

  // Unknown /he/ slug returns 404
  const missing = await worker.fetch(
    new Request("https://styledbyensemble.com/he/does-not-exist"),
    env,
  );
  assert.equal(missing.status, 404);
});

test("2. /sitemap.xml includes homepage and all 3 Hebrew occasion pages; /robots.txt allows /he/", async () => {
  const env = createEnv();

  const sitemapRes = await worker.fetch(
    new Request("https://styledbyensemble.com/sitemap.xml"),
    env,
  );
  assert.equal(sitemapRes.status, 200);
  const sitemap = await sitemapRes.text();
  assert.ok(sitemap.includes("<loc>https://styledbyensemble.com/</loc>"));
  for (const p of OCCASION_PATHS) {
    assert.ok(
      sitemap.includes(`<loc>https://styledbyensemble.com${p}</loc>`),
      `/sitemap.xml missing ${p}`,
    );
  }
  assert.match(sitemap, /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);

  const robotsRes = await worker.fetch(
    new Request("https://styledbyensemble.com/robots.txt"),
    env,
  );
  assert.equal(robotsRes.status, 200);
  const robots = await robotsRes.text();
  assert.ok(robots.includes("Allow: /"));
  assert.ok(robots.includes("Sitemap: https://styledbyensemble.com/sitemap.xml"));
  assert.doesNotMatch(robots, /Disallow:\s*\/he/i);
});

test("3. Every curated item is strictly from an Israeli store with allowed image URL, positive ILS price, and cross-store looks", () => {
  const INTERNATIONAL_STORES = new Set([
    "Zara Israel",
    "H&M Israel",
    "Steve Madden IL",
    "American Eagle Israel",
    "SHEIN",
  ]);
  const INTERNATIONAL_DOMAINS = new Set([
    "zara.com",
    "www2.hm.com",
    "hm.com",
    "stevemadden.co.il",
    "americaneagle.terminalx.com",
    "il.shein.com",
  ]);
  const ilStoreNames = new Set(COUNTRIES.IL.stores.map((s) => s.name));
  const ilStoreDomains = new Set(
    COUNTRIES.IL.stores.map((s) => s.domain.replace(/^www\./, "")),
  );
  ilStoreDomains.add("terminalx.com");

  assert.equal(OCCASION_PAGES.length, 3);
  for (const page of OCCASION_PAGES) {
    assert.ok(page.looks.length >= 2 && page.looks.length <= 3);
    const pageText = JSON.stringify(page);
    assert.doesNotMatch(
      pageText,
      /\b(Zara|H&M|Steve Madden|American Eagle|SHEIN)\b/i,
      `Page ${page.slug} must not reference international chains`,
    );
    for (const look of page.looks) {
      const distinctStores = new Set(look.items.map((i) => i.store));
      assert.ok(
        distinctStores.size >= 2,
        `Look ${page.slug}/${look.id} should mix multiple Israeli stores`,
      );
      for (const item of look.items) {
        assert.ok(ilStoreNames.has(item.store), `Unknown IL store: ${item.store}`);
        assert.equal(
          INTERNATIONAL_STORES.has(item.store),
          false,
          `International store not allowed on Hebrew occasion pages: ${item.store}`,
        );
        assert.equal(item.currency, "ILS");
        assert.ok(Number(item.price) > 0, `Invalid price for ${item.title}`);

        const productUrl = new URL(item.url);
        assert.equal(productUrl.protocol, "https:");
        const host = productUrl.hostname.replace(/^www\./, "");
        assert.equal(
          INTERNATIONAL_DOMAINS.has(host) || INTERNATIONAL_DOMAINS.has(productUrl.hostname),
          false,
          `International domain not allowed: ${productUrl.hostname}`,
        );
        assert.ok(
          ilStoreDomains.has(host) || ilStoreDomains.has(productUrl.hostname),
          `Product host ${productUrl.hostname} not in IL stores`,
        );

        // Image URL must pass Ensemble's /api/image allowlist
        const validated = vendors.assertPublicImageUrl(item.image);
        assert.equal(validated.protocol, "https:");
      }
    }
  }
});

test("4. Homepage links to Hebrew occasion pages and ?lang=he&prompt= deep-link skips auto-tour & pre-fills without auto-sending", () => {
  // Homepage static HTML exposes all 3 occasion pages for Googlebot
  for (const p of OCCASION_PATHS) {
    assert.ok(INDEX_HTML.includes(`href="${p}"`), `app/index.html missing internal link to ${p}`);
  }
  assert.match(INDEX_HTML, /URLSearchParams\(location\.search\)\.get\("lang"\)/);

  // Query param parsing
  const query =
    "?lang=he&occasion=wedding-guest&prompt=%D7%9C%D7%95%D7%A7+%D7%9C%D7%97%D7%AA%D7%95%D7%A0%D7%AA+%D7%92%D7%9F";
  assert.equal(i18n.languageFromLocation(query), "he");
  assert.equal(i18n.languageFromLocation("?lang=en"), "en");
  assert.equal(i18n.languageFromLocation("?lang=fr"), "");
  assert.equal(chat.promptFromLocation(query), "לוק לחתונת גן");
  assert.equal(chat.promptFromLocation(""), "");

  // Simulate browser globals for tour skip & chat prefill
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;
  const origOwner = state.owner;

  try {
    state.owner = false;

    assert.equal(
      shouldAutoStartTour({ locationSearch: "", locationPathname: "/", navigatorObj: {}, storage: { getItem: () => null }, owner: false, hasOpenModal: false }),
      true,
      "Normal new visitor auto-starts site tour",
    );

    assert.equal(
      shouldAutoStartTour({ locationSearch: query, locationPathname: "/", navigatorObj: {}, storage: { getItem: () => null }, owner: false, hasOpenModal: false }),
      false,
      "Visitor arriving with ?prompt= must skip auto-starting site tour",
    );

    let focused = false;
    const fakeInput = {
      value: "",
      style: { height: "" },
      scrollHeight: 48,
      focus() {
        focused = true;
      },
    };
    globalThis.document = {
      getElementById(id) {
        return id === "chat-input" ? fakeInput : null;
      },
    };
    const ok = chat.prefillPrompt("לוק לחתונת גן");
    assert.equal(ok, true);
    assert.equal(fakeInput.value, "לוק לחתונת גן");
    assert.equal(focused, true);
  } finally {
    globalThis.window = origWindow;
    globalThis.document = origDocument;
    state.owner = origOwner;
  }
});
