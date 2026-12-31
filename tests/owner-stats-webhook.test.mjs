import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import worker, { isBotUserAgent, notifyDeclareWebhook } from "../worker/index.js";
import {
  DEFAULT_LIMITS,
  incrementMetric,
  pruneDailyMap,
  utcDay,
} from "../worker/store.js";
import * as i18n from "../app/js/i18n.js";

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
      APP_PASSWORD: "owner-stats-password-42",
      APP_SECRET: "owner-stats-secret-42",
      ...extra,
    },
    db,
    kv,
  };
}

function makeWaitUntilCtx() {
  const pending = [];
  return {
    ctx: {
      waitUntil(promise) {
        pending.push(Promise.resolve(promise));
      },
    },
    flush() {
      return Promise.all(pending.splice(0));
    },
  };
}

function makeSampleItem(id, vendor) {
  return {
    id,
    title: `Synthetic Piece ${id}`,
    vendor,
    domain: `${vendor.toLowerCase().replace(/[^a-z0-9]/g, "")}.example`,
    url: `https://example.test/products/${id}`,
    image: `/api/image?u=https%3A%2F%2Fexample.test%2F${id}.jpg`,
    remote_image: `https://example.test/${id}.jpg`,
    price: 199,
    currency: "ILS",
    category: "top",
    sizes: ["S", "M", "L"],
    colors: [{ name: "ivory" }],
    material: ["cotton"],
    added_at: 1700000000,
    price_checked_at: Date.now(),
  };
}

test("1. Daily counters, region/language split, today live cap usage, and 90-day pruning in GET /api/metrics (zero PII)", async () => {
  const { env, db, kv } = createEnv();
  const today = utcDay();

  // Verify 90-day pruning keeps the 90 most recent valid YYYY-MM-DD entries
  const manyDays = {};
  const baseMs = Date.UTC(2026, 0, 1);
  for (let i = 0; i < 110; i += 1) {
    manyDays[utcDay(baseMs + i * 86400000)] = i + 1;
  }
  manyDays["invalid-key"] = 99;
  const pruned = pruneDailyMap(manyDays);
  assert.equal(Object.keys(pruned).length, 90);
  assert.equal("invalid-key" in pruned, false);
  assert.equal(pruned[utcDay(baseMs)], undefined, "Oldest days beyond 90 must be pruned");
  assert.equal(pruned[utcDay(baseMs + 109 * 86400000)], 110, "Most recent day must be preserved");

  // 3 distinct visitor sessions: 1 IL (Hebrew), 1 IL (English), 1 US (English)
  const browserUA =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
  const bootIlHe = await worker.fetch(
    requestWithCf(
      "https://ensemble.example.com/api/bootstrap",
      { headers: { "Accept-Language": "he-IL,he;q=0.9,en;q=0.5", "User-Agent": browserUA } },
      { country: "IL" },
    ),
    env,
  );
  const sid1 = extractCookieValue(getSetCookies(bootIlHe), "ens_sid");

  const bootIlEn = await worker.fetch(
    requestWithCf(
      "https://ensemble.example.com/api/bootstrap",
      { headers: { "Accept-Language": "en-US,en;q=0.9", "User-Agent": browserUA } },
      { country: "IL" },
    ),
    env,
  );
  const sid2 = extractCookieValue(getSetCookies(bootIlEn), "ens_sid");

  const bootUsEn = await worker.fetch(
    requestWithCf(
      "https://ensemble.example.com/api/bootstrap",
      { headers: { "Accept-Language": "en-US,en;q=0.9", "User-Agent": browserUA } },
      { country: "US" },
    ),
    env,
  );
  const sid3 = extractCookieValue(getSetCookies(bootUsEn), "ens_sid");

  // Simulate 2 shopper chats via /api/limits/chat (updates chats_total, chats_by_day, and rl:chat:global:<day>)
  for (let i = 0; i < 2; i += 1) {
    const chatRes = await worker.fetch(
      new Request("https://ensemble.example.com/api/limits/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": browserUA,
          Cookie: `ens_sid=${sid1}`,
          "CF-Connecting-IP": "198.51.100.11",
        },
        body: "{}",
      }),
      env,
    );
    assert.equal(chatRes.status, 200);
  }

  // Save a look on sid1 (updates looks_saved_total & looks_by_day)
  const itemA = makeSampleItem("synth:a1", "Zara Israel");
  db.rows.set(`u:${sid1}:wardrobe`, {
    value: JSON.stringify({ items: { [itemA.id]: itemA } }),
    updated_at: 1700000000,
  });
  db.rows.set(`u:${sid1}:outfit`, {
    value: JSON.stringify({ item_ids: [itemA.id], title: "Synth Look", updated_at: 1700000000 }),
    updated_at: 1700000000,
  });
  const saveLookRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/looks/save", {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": browserUA, Cookie: `ens_sid=${sid1}` },
      body: JSON.stringify({ title: "Synth Look" }),
    }),
    env,
  );
  assert.equal(saveLookRes.status, 200);

  // Record a render metric + today global render counter directly (NEVER triggers real image generation!)
  await incrementMetric(env, "renders_total");
  await kv.put(`rl:render:global:${today}`, "4");

  // Register a shopper account & activate Pro (updates accounts_by_day & pro_activations_by_day)
  const regRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "metrics.shopper@example.test",
        password: "strong-password-123",
        name: "Synthetic Shopper",
      }),
    }),
    env,
  );
  const userCookie = extractCookieValue(getSetCookies(regRes), "ens_user");
  const actRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/pro-activate", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_user=${userCookie}` },
      body: JSON.stringify({ country: "IL", source: "header" }),
    }),
    env,
  );
  assert.equal(actRes.status, 200);

  // GET /api/metrics returns all new daily series, audience splits, and today's cap usage with ZERO PII
  const metricsRes = await worker.fetch(new Request("https://ensemble.example.com/api/metrics"), env);
  assert.equal(metricsRes.status, 200);
  const rawText = await metricsRes.text();
  for (const forbidden of [
    "metrics.shopper@example.test",
    "Synthetic Shopper",
    "strong-password-123",
    "pbkdf2_sha256",
    sid1,
    sid2,
    sid3,
    "198.51.100.11",
    "waitlist_entries",
  ]) {
    assert.ok(!rawText.includes(forbidden), `GET /api/metrics must NEVER expose "${forbidden}"`);
  }

  const metrics = JSON.parse(rawText);
  assert.equal(metrics.visitor_sessions_total, 3);
  assert.equal(metrics.sessions_by_day[today], 3);
  assert.equal(metrics.renders_total, 1);
  assert.equal(metrics.renders_by_day[today], 1);
  assert.equal(metrics.chats_total, 2);
  assert.equal(metrics.chats_by_day[today], 2);
  assert.equal(metrics.looks_saved_total, 1);
  assert.equal(metrics.looks_by_day[today], 1);
  assert.equal(metrics.pro_activations_total, 1);
  assert.equal(metrics.pro_activations_by_day[today], 1);
  assert.equal(metrics.accounts_total, 1);
  assert.equal(metrics.accounts_by_day[today], 1);
  assert.deepEqual(metrics.visitors_by_country, { IL: 2, US: 1 });
  assert.deepEqual(metrics.visitors_by_lang, { he: 1, en: 2 });
  assert.deepEqual(metrics.today, {
    day: today,
    renders: 4,
    renders_cap: DEFAULT_LIMITS.global_mannequins_per_day,
    chats: 2,
    chats_cap: DEFAULT_LIMITS.global_messages_per_day,
  });
});

test("2. GET /api/owner/stats enforces 403 for guests & shopper accounts, returns full stats + top_stores + waitlist_entries + limits for owner", async () => {
  const { env, db } = createEnv();

  // Guest -> 403 (and does not count as a visitor session)
  const guestRes = await worker.fetch(new Request("https://ensemble.example.com/api/owner/stats"), env);
  assert.equal(guestRes.status, 403);

  // Regular signed-in shopper account -> 403
  const reg = await worker.fetch(
    new Request("https://ensemble.example.com/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "regular.shopper@example.test", password: "password1234" }),
    }),
    env,
  );
  const userCookie = extractCookieValue(getSetCookies(reg), "ens_user");
  const shopperRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/owner/stats", {
      headers: { Cookie: `ens_user=${userCookie}` },
    }),
    env,
  );
  assert.equal(shopperRes.status, 403);

  // Seed clicks across multiple stores + 2 waitlist entries
  const browserUA =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
  const boot = await worker.fetch(
    new Request("https://ensemble.example.com/api/bootstrap", {
      headers: { "User-Agent": browserUA },
    }),
    env,
  );
  const sid = extractCookieValue(getSetCookies(boot), "ens_sid");
  const itemZara = makeSampleItem("synth:z1", "Zara Israel");
  const itemTx = makeSampleItem("synth:tx1", "Terminal X");
  const itemFox = makeSampleItem("synth:fx1", "Fox");
  db.rows.set(`u:${sid}:wardrobe`, {
    value: JSON.stringify({
      items: {
        [itemZara.id]: itemZara,
        [itemTx.id]: itemTx,
        [itemFox.id]: itemFox,
      },
    }),
    updated_at: 1700000000,
  });

  const clicksToRecord = [
    itemTx.id,
    itemTx.id,
    itemTx.id,
    itemZara.id,
    itemZara.id,
    itemFox.id,
  ];
  for (const itemId of clicksToRecord) {
    const clickRes = await worker.fetch(
      new Request("https://ensemble.example.com/api/clicks", {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": browserUA, Cookie: `ens_sid=${sid}` },
        body: JSON.stringify({ item_id: itemId, kind: "shop" }),
      }),
      env,
    );
    assert.equal(clickRes.status, 204);
  }

  // Add 2 waitlist entries (second is most recent)
  await worker.fetch(
    new Request("https://ensemble.example.com/api/waitlist", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
      body: JSON.stringify({ email: "first.waitlist@example.test", country: "IL", source: "plans_modal" }),
    }),
    env,
  );
  await worker.fetch(
    new Request("https://ensemble.example.com/api/waitlist", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
      body: JSON.stringify({ email: "second.waitlist@example.test", country: "US", source: "header" }),
    }),
    env,
  );

  // Owner cookie -> 200 with full metrics + sorted top_stores + newest-first waitlist_entries + limits
  const ownerLogin = await worker.fetch(
    new Request("https://ensemble.example.com/api/owner/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "owner-stats-password-42" }),
    }),
    env,
  );
  assert.equal(ownerLogin.status, 200);
  const ownerCookie = extractCookieValue(getSetCookies(ownerLogin), "ens_owner");

  const ownerRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/owner/stats", {
      headers: { Cookie: `ens_owner=${ownerCookie}` },
    }),
    env,
  );
  assert.equal(ownerRes.status, 200);
  const stats = await ownerRes.json();

  assert.equal(stats.visitor_sessions_total, 1, "403 probe on /api/owner/stats must not inflate sessions");
  assert.equal(stats.total_clicks, 6);
  assert.deepEqual(stats.top_stores, [
    { store: "Terminal X", clicks: 3 },
    { store: "Zara Israel", clicks: 2 },
    { store: "Fox", clicks: 1 },
  ]);
  assert.equal(stats.waitlist_entries.length, 2);
  assert.equal(stats.waitlist_entries[0].email, "second.waitlist@example.test", "Waitlist must be newest first");
  assert.equal(stats.waitlist_entries[1].email, "first.waitlist@example.test");
  assert.deepEqual(stats.limits, DEFAULT_LIMITS);
  assert.equal(stats.today.renders_cap, DEFAULT_LIMITS.global_mannequins_per_day);
  assert.equal(stats.accounts_total, 1);

  // Basic Auth owner also works
  const basicAuth = "Basic " + btoa("owner:owner-stats-password-42");
  const ownerBasicRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/owner/stats", {
      headers: { Authorization: basicAuth },
    }),
    env,
  );
  assert.equal(ownerBasicRes.status, 200);
});

test("3. DECLARE_WEBHOOK_URL fires on first unique pro_intent (not duplicates) & pro_activate, leaks zero PII, and survives fetch errors", async () => {
  const webhookUrl = "https://webhooks.declare.example/hook/ensemble-pro";
  const { env } = createEnv({ DECLARE_WEBHOOK_URL: webhookUrl });
  const { ctx, flush } = makeWaitUntilCtx();

  const calls = [];
  let shouldFailFetch = false;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    calls.push({
      url: String(url),
      method: init.method,
      headers: init.headers,
      body: init.body ? JSON.parse(String(init.body)) : null,
      rawBody: String(init.body || ""),
    });
    if (shouldFailFetch) {
      throw new Error("Simulated webhook outage");
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  try {
    // Guest 1 boots and clicks Pro upgrade twice -> webhook fires ONLY on the first unique click!
    const boot1 = await worker.fetch(new Request("https://ensemble.example.com/api/bootstrap"), env, ctx);
    const sid1 = extractCookieValue(getSetCookies(boot1), "ens_sid");

    const intent1 = await worker.fetch(
      new Request("https://ensemble.example.com/api/pro-intent", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid1}` },
        body: JSON.stringify({ source: "header", country: "IL", lang: "he" }),
      }),
      env,
      ctx,
    );
    assert.equal(intent1.status, 200);
    await flush();
    assert.equal(calls.length, 1, "First unique pro_intent must trigger webhook");
    assert.equal(calls[0].url, webhookUrl);
    assert.equal(calls[0].method, "POST");
    assert.equal(calls[0].headers["User-Agent"], "ensemble-worker");
    assert.equal(calls[0].body.event, "pro_intent");
    assert.equal(calls[0].body.country, "IL");
    assert.equal(calls[0].body.lang, "he");
    assert.equal(calls[0].body.source, "header");
    assert.equal(calls[0].body.has_email, false);
    assert.equal(calls[0].body.pro_clicks_unique, 1);
    assert.equal(calls[0].body.pro_clicks_total, 1);
    assert.ok(typeof calls[0].body.timestamp === "string" && calls[0].body.timestamp.includes("T"));

    // Duplicate click from the SAME session -> must NOT spam webhook!
    const intent1Dup = await worker.fetch(
      new Request("https://ensemble.example.com/api/pro-intent", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid1}` },
        body: JSON.stringify({ source: "plans_modal", country: "IL", lang: "he" }),
      }),
      env,
      ctx,
    );
    assert.equal(intent1Dup.status, 200);
    await flush();
    assert.equal(calls.length, 1, "Repeat pro_intent from same session must NOT trigger duplicate webhook");

    // Unauthenticated pro_activate -> 401 and ZERO webhook call
    const guestAct = await worker.fetch(
      new Request("https://ensemble.example.com/api/pro-activate", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid1}` },
        body: JSON.stringify({ country: "IL" }),
      }),
      env,
      ctx,
    );
    assert.equal(guestAct.status, 401);
    await flush();
    assert.equal(calls.length, 1);

    // Authenticated shopper registers, clicks Pro intent, then activates Pro -> webhook fires with ZERO email/password!
    const secretEmail = "private.shopper@example.test";
    const secretPassword = "very-secret-password-999";
    const regRes = await worker.fetch(
      new Request("https://ensemble.example.com/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: secretEmail, password: secretPassword, name: "Yael" }),
      }),
      env,
      ctx,
    );
    assert.equal(regRes.status, 200);
    const userCookie = extractCookieValue(getSetCookies(regRes), "ens_user");

    // Authenticated pro_intent sets has_email: true and leaks zero email
    const intentAuthed = await worker.fetch(
      new Request("https://ensemble.example.com/api/pro-intent", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `ens_user=${userCookie}` },
        body: JSON.stringify({ source: "mannequin_limit", country: "US", lang: "en" }),
      }),
      env,
      ctx,
    );
    assert.equal(intentAuthed.status, 200);
    await flush();
    assert.equal(calls.length, 2);
    assert.equal(calls[1].body.event, "pro_intent");
    assert.equal(calls[1].body.country, "US");
    assert.equal(calls[1].body.lang, "en");
    assert.equal(calls[1].body.has_email, true);
    assert.equal(calls[1].body.pro_clicks_unique, 2);
    assert.equal(calls[1].body.pro_clicks_total, 3);
    assert.ok(!calls[1].rawBody.includes(secretEmail), "Webhook payload must NEVER leak email");
    assert.ok(!calls[1].rawBody.includes(secretPassword), "Webhook payload must NEVER leak password");

    // Authenticated pro_activate fires pro_activate webhook with exact fields & zero PII
    const actRes = await worker.fetch(
      new Request("https://ensemble.example.com/api/pro-activate", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `ens_user=${userCookie}` },
        body: JSON.stringify({ country: "US", lang: "en", source: "mannequin_limit" }),
      }),
      env,
      ctx,
    );
    assert.equal(actRes.status, 200);
    await flush();
    assert.equal(calls.length, 3);
    assert.equal(calls[2].headers["User-Agent"], "ensemble-worker");
    assert.equal(calls[2].body.event, "pro_activate");
    assert.equal(calls[2].body.country, "US");
    assert.equal(calls[2].body.lang, "en");
    assert.equal(calls[2].body.tier, "pro");
    assert.equal(calls[2].body.has_email, true);
    assert.equal(calls[2].body.pro_activations_total, 1);
    assert.equal(calls[2].body.pro_clicks_unique, 2);
    assert.equal(calls[2].body.accounts_total, 1);
    assert.ok(typeof calls[2].body.timestamp === "string" && calls[2].body.timestamp.includes("T"));
    assert.ok(!calls[2].rawBody.includes(secretEmail), "pro_activate webhook must NEVER leak email");
    assert.ok(!calls[2].rawBody.includes(secretPassword), "pro_activate webhook must NEVER leak password");
    assert.equal("email" in calls[2].body, false);

    // Defensive sanitizer strips email/password even if passed directly to helper
    notifyDeclareWebhook(env, ctx, {
      event: "pro_activate",
      email: secretEmail,
      password: secretPassword,
      tier: "pro",
    });
    await flush();
    assert.equal(calls.length, 4);
    assert.equal("email" in calls[3].body, false);
    assert.equal("password" in calls[3].body, false);

    // Webhook network failure MUST NOT break the shopper's response!
    shouldFailFetch = true;
    const boot3 = await worker.fetch(new Request("https://ensemble.example.com/api/bootstrap"), env, ctx);
    const sid3 = extractCookieValue(getSetCookies(boot3), "ens_sid");
    const resilientIntent = await worker.fetch(
      new Request("https://ensemble.example.com/api/pro-intent", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid3}` },
        body: JSON.stringify({ source: "header", country: "IL", lang: "en" }),
      }),
      env,
      ctx,
    );
    assert.equal(resilientIntent.status, 200);
    assert.deepEqual(await resilientIntent.json(), { ok: true });
    await assert.doesNotReject(() => flush());
    assert.equal(calls.length, 5);

    // When DECLARE_WEBHOOK_URL is unset, no outbound webhook fetch is attempted
    const { env: envNoWebhook } = createEnv();
    const beforeCalls = calls.length;
    const boot4 = await worker.fetch(new Request("https://ensemble.example.com/api/bootstrap"), envNoWebhook, ctx);
    const sid4 = extractCookieValue(getSetCookies(boot4), "ens_sid");
    const noHookIntent = await worker.fetch(
      new Request("https://ensemble.example.com/api/pro-intent", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid4}` },
        body: JSON.stringify({ source: "header", country: "IL" }),
      }),
      envNoWebhook,
      ctx,
    );
    assert.equal(noHookIntent.status, 200);
    await flush();
    assert.equal(calls.length, beforeCalls);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("4. Frontend Owner Stats Dashboard DOM invariants, owner-only placement, API wiring, and 100% EN/HE key parity", () => {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(__dirname, "..");
  const html = fs.readFileSync(path.join(repoRoot, "app/index.html"), "utf8");
  const apiJs = fs.readFileSync(path.join(repoRoot, "app/js/api.js"), "utf8");
  const settingsJs = fs.readFileSync(path.join(repoRoot, "app/js/settings.js"), "utf8");
  const css = fs.readFileSync(path.join(repoRoot, "app/css/styles.css"), "utf8");

  // #owner-stats-dashboard MUST sit inside #settings-panel-engine (owner-only!) and above #owner-limits-section
  const engineIdx = html.indexOf('id="settings-panel-engine"');
  const dashIdx = html.indexOf('id="owner-stats-dashboard"');
  const limitsIdx = html.indexOf('id="owner-limits-section"');
  assert.ok(engineIdx > -1, "Missing #settings-panel-engine");
  assert.ok(dashIdx > engineIdx, "#owner-stats-dashboard must live inside owner-only #settings-panel-engine");
  assert.ok(limitsIdx > dashIdx, "#owner-stats-dashboard must appear above #owner-limits-section");

  // All KPI cards, 14-day chart, refresh button, top stores, and audience split IDs exist
  for (const id of [
    "owner-stats-dashboard",
    "owner-stats-updated",
    "btn-owner-stats-refresh",
    "owner-stats-kpis",
    "stat-sessions",
    "stat-accounts",
    "stat-mannequins-today",
    "stat-chats-today",
    "stat-looks",
    "stat-clicks",
    "stat-pro-clicks",
    "stat-pro-activations",
    "owner-stats-chart-box",
    "owner-stats-series-tabs",
    "owner-stats-chart",
    "owner-stats-top-stores",
    "owner-stats-audience",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `app/index.html missing id="${id}"`);
  }

  for (const series of ["sessions", "renders", "clicks", "pro_clicks"]) {
    assert.ok(
      html.includes(`data-stats-series="${series}"`),
      `Missing 14-day chart series tab "${series}"`,
    );
  }

  // API & settings wiring
  assert.match(apiJs, /getOwnerStats:\s*\(\)\s*=>\s*request\("\/api\/owner\/stats"\)/);
  assert.match(settingsJs, /api\.getOwnerStats\(\)/);
  assert.match(settingsJs, /renderOwnerStatsDashboard/);
  assert.match(settingsJs, /btn-owner-stats-refresh/);
  assert.match(settingsJs, /owner-stats-series-tabs/);

  // Pure CSS bar chart styles exist (zero external chart library!)
  assert.match(css, /\.owner-kpi-grid/);
  assert.match(css, /\.owner-chart__bar/);
  assert.match(css, /\.owner-stats-split/);
  assert.doesNotMatch(html, /chart\.js|echarts|recharts|plotly/i);

  // 100% EN/HE i18n key parity including all owner_stats.* keys
  const enKeys = Object.keys(i18n.TRANSLATIONS.en).sort();
  const heKeys = Object.keys(i18n.TRANSLATIONS.he).sort();
  assert.deepEqual(enKeys, heKeys, "EN and HE dictionaries must have 100% key parity");

  const ownerStatsKeys = enKeys.filter((k) => k.startsWith("owner_stats."));
  assert.ok(ownerStatsKeys.length >= 20, `Expected >=20 owner_stats.* i18n keys, found ${ownerStatsKeys.length}`);
  for (const key of ownerStatsKeys) {
    assert.ok(i18n.TRANSLATIONS.en[key].trim().length > 0, `Empty EN translation for ${key}`);
    assert.ok(i18n.TRANSLATIONS.he[key].trim().length > 0, `Empty HE translation for ${key}`);
    assert.match(i18n.TRANSLATIONS.he[key], /[\u0590-\u05ff]/, `Expected Hebrew copy for ${key}`);
  }
});

test("5. Visitor session counting ignores non-bootstrap paths, 404 probes, and bots/crawlers/CLI clients while counting real browser /api/bootstrap once", async () => {
  const { env, db } = createEnv({
    ASSETS: {
      async fetch(req) {
        const pathname = new URL(req.url).pathname;
        if (pathname === "/" || pathname === "/index.html") {
          return new Response("<!doctype html><title>Ensemble</title>", {
            status: 200,
            headers: { "Content-Type": "text/html; charset=utf-8" },
          });
        }
        return new Response("Not found", { status: 404 });
      },
    },
  });
  const today = utcDay();
  const realBrowserUA =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

  // isBotUserAgent unit checks
  assert.equal(isBotUserAgent(""), false, "Empty UA must return false for unit-test compatibility");
  assert.equal(isBotUserAgent(null), false);
  assert.equal(isBotUserAgent(realBrowserUA), false);
  for (const botUa of [
    "Googlebot/2.1 (+http://www.google.com/bot.html)",
    "curl/8.5.0",
    "python-requests/2.31",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/120.0.0.0 Safari/537.36",
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.0",
  ]) {
    assert.equal(isBotUserAgent(botUa), true, `Expected bot UA to match: ${botUa}`);
  }

  // Non-bootstrap routes, probes, and /api/state MUST NOT increment visitor_sessions_total
  const nonCookieProbes = [
    new Request("https://ensemble.example.com/", { method: "GET", headers: { "User-Agent": realBrowserUA } }),
    new Request("https://ensemble.example.com/", { method: "HEAD", headers: { "User-Agent": realBrowserUA } }),
    new Request("https://ensemble.example.com/robots.txt", { method: "GET", headers: { "User-Agent": realBrowserUA } }),
    new Request("https://ensemble.example.com/definitely-missing-404", {
      method: "GET",
      headers: { "User-Agent": realBrowserUA },
    }),
    new Request("https://ensemble.example.com/api/p2b/status", {
      method: "GET",
      headers: { "User-Agent": realBrowserUA },
    }),
  ];
  for (const req of nonCookieProbes) {
    const res = await worker.fetch(req, env);
    assert.equal(
      extractCookieValue(getSetCookies(res), "ens_sid"),
      "",
      `${req.method} ${new URL(req.url).pathname} must NOT set ens_sid`,
    );
  }

  // Direct GET /api/state sets ens_sid and initializes US guest profile, without inflating visitor_sessions_total
  const directStateRes = await worker.fetch(
    requestWithCf(
      "https://ensemble.example.com/api/state",
      { headers: { "User-Agent": realBrowserUA } },
      { country: "US" },
    ),
    env,
  );
  assert.equal(directStateRes.status, 200);
  const directStateSid = extractCookieValue(getSetCookies(directStateRes), "ens_sid");
  assert.match(directStateSid, /^[a-f0-9]{32}$/, "GET /api/state should still issue ens_sid");
  assert.ok(db.rows.has(`u:${directStateSid}:profile`), "US guest hitting /api/state directly still gets initGuestProfile");

  // Bot/crawler/CLI requests directly to GET /api/bootstrap MUST NOT increment visitor_sessions_total
  for (const botUa of [
    "Googlebot/2.1 (+http://www.google.com/bot.html)",
    "curl/8.5.0",
    "python-requests/2.31",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/120.0.0.0 Safari/537.36",
    "GPTBot/1.0 (+https://openai.com/gptbot)",
  ]) {
    const botRes = await worker.fetch(
      requestWithCf(
        "https://ensemble.example.com/api/bootstrap",
        { headers: { "User-Agent": botUa } },
        { country: "US" },
      ),
      env,
    );
    assert.equal(botRes.status, 200);
  }

  const metricsBeforeBrowser = await (
    await worker.fetch(new Request("https://ensemble.example.com/api/metrics"), env)
  ).json();
  assert.equal(metricsBeforeBrowser.visitor_sessions_total, 0);
  assert.equal(metricsBeforeBrowser.sessions_by_day[today], undefined);

  // Real browser GET /api/bootstrap (cookieless) increments visitor_sessions_total once and sets ens_sid
  const browserBoot1 = await worker.fetch(
    requestWithCf(
      "https://ensemble.example.com/api/bootstrap",
      { headers: { "User-Agent": realBrowserUA, "Accept-Language": "he-IL,he;q=0.9" } },
      { country: "IL" },
    ),
    env,
  );
  assert.equal(browserBoot1.status, 200);
  const browserSid = extractCookieValue(getSetCookies(browserBoot1), "ens_sid");
  assert.match(browserSid, /^[a-f0-9]{32}$/);

  // Repeat GET /api/bootstrap with the issued ens_sid cookie MUST NOT double-count
  const browserBoot2 = await worker.fetch(
    requestWithCf(
      "https://ensemble.example.com/api/bootstrap",
      {
        headers: {
          "User-Agent": realBrowserUA,
          "Accept-Language": "he-IL,he;q=0.9",
          Cookie: `ens_sid=${browserSid}`,
        },
      },
      { country: "IL" },
    ),
    env,
  );
  assert.equal(browserBoot2.status, 200);
  assert.equal(extractCookieValue(getSetCookies(browserBoot2), "ens_sid"), "");

  const metricsAfterBrowser = await (
    await worker.fetch(new Request("https://ensemble.example.com/api/metrics"), env)
  ).json();
  assert.equal(metricsAfterBrowser.visitor_sessions_total, 1);
  assert.equal(metricsAfterBrowser.sessions_by_day[today], 1);
  assert.deepEqual(metricsAfterBrowser.visitors_by_country, { IL: 1 });
  assert.deepEqual(metricsAfterBrowser.visitors_by_lang, { he: 1 });
});
