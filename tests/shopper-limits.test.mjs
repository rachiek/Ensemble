import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import worker from "../worker/index.js";
import { hmacHex } from "../worker/crypto.js";
import { DEFAULT_LIMITS, hashIp, setShopperTier } from "../worker/store.js";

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

function makeSampleItem(suffix = "001") {
  return {
    id: `synth:item-${suffix}`,
    title: `Synthetic Tailored Piece ${suffix}`,
    vendor: "Synthetic Studio",
    domain: "synthetic.example",
    url: `https://synthetic.example/products/piece-${suffix}`,
    image: `/api/image?u=https%3A%2F%2Fsynthetic.example%2Fimg-${suffix}.jpg`,
    remote_image: `https://synthetic.example/img-${suffix}.jpg`,
    price: 180,
    currency: "ILS",
    category: "bottom",
    sizes: ["S", "M", "L"],
    colors: [{ name: "charcoal" }],
    material: ["wool"],
    added_at: 1700000000,
    price_checked_at: Date.now(),
  };
}

function createFixtureEnv({ withCache = true } = {}) {
  const db = createMockD1();
  const kv = withCache ? createMockKV() : undefined;
  const ownerSettings = {
    provider: "openai",
    model: "gpt-4.1-mini",
    base_url: "https://api.openai.com/v1",
    api_key: "sk-synthetic-key",
    image: {
      provider: "gemini",
      model: "gemini-3.1-flash-image",
      base_url: "https://generativelanguage.googleapis.com/v1beta",
      api_key: "gm-synthetic-key",
    },
    prompt2bot: {
      enabled: true,
      api_token: "p2b_synthetic_token",
      bot_id: "bot_synth_1",
      public_id: "ensemble_public_bot",
      bot_name: "Ensemble",
      base_url: "https://ensemble.example.com",
      webhook_secret: "whsec_synth_limits_42",
      configured_at: 1700000000,
      last_error: "",
    },
  };
  db.rows.set("settings", { value: JSON.stringify(ownerSettings), updated_at: 1700000000 });
  db.rows.set("rates", {
    value: JSON.stringify({ at: Math.floor(Date.now() / 1000), rates: { USD: 1, ILS: 3.7 } }),
    updated_at: Math.floor(Date.now() / 1000),
  });
  const env = {
    DB: db,
    CACHE: kv,
    APP_PASSWORD: "owner-test-password-77",
    APP_SECRET: "owner-test-secret-88",
  };
  return { env, db, kv, ownerSettings };
}

function seedVisitorOutfit(db, sid, item) {
  const scope = sid ? `u:${sid}:` : "";
  db.rows.set(`${scope}wardrobe`, {
    value: JSON.stringify({ items: { [item.id]: item } }),
    updated_at: 1700000000,
  });
  db.rows.set(`${scope}outfit`, {
    value: JSON.stringify({ item_ids: [item.id], title: "Synthetic Look", updated_at: 1700000000 }),
    updated_at: 1700000000,
  });
}

function mockImageFetch() {
  const origFetch = globalThis.fetch;
  let generateCalls = 0;
  const fakePngBase64 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 4, 5, 6, 7]).toString("base64");
  globalThis.fetch = async (url) => {
    const href = String(url);
    if (href.includes("synthetic.example/img")) {
      return new Response(new Uint8Array([255, 216, 255, 224]), {
        status: 200,
        headers: { "Content-Type": "image/jpeg" },
      });
    }
    if (href.includes(":generateContent")) {
      generateCalls += 1;
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ inlineData: { mimeType: "image/png", data: fakePngBase64 } }],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    throw new Error(`Unexpected external fetch in shopper-limits test: ${href}`);
  };
  return {
    get calls() {
      return generateCalls;
    },
    restore() {
      globalThis.fetch = origFetch;
    },
  };
}

async function signP2bBody(secret, params, meta) {
  const payload = {
    params: params || {},
    meta: { timestamp: Date.now(), ...(meta || {}) },
  };
  const signature = await hmacHex(secret, JSON.stringify(payload));
  return { payload, signature };
}

test("1. Default limits, quota payload shape, and tier self-escalation protection", async () => {
  const { env, db } = createFixtureEnv();

  const boot = await worker.fetch(new Request("https://ensemble.example.com/api/bootstrap"), env);
  assert.equal(boot.status, 200);
  const sid = extractCookieValue(getSetCookies(boot), "ens_sid");
  const data = await boot.json();

  assert.deepEqual(data.limits, DEFAULT_LIMITS);
  assert.equal(data.limits.free_mannequins_per_day, 3);
  assert.equal(data.limits.free_messages_per_day, 25);
  assert.equal(data.limits.plus_mannequins_per_day, 10);
  assert.equal(data.limits.plus_messages_per_day, 100);
  assert.equal(data.limits.global_mannequins_per_day, 20);
  assert.equal(data.limits.global_messages_per_day, 500);
  assert.equal(data.limits.plus_price_ils, 19);
  assert.equal(data.limits.plus_price_usd, 5);

  assert.equal(data.profile.tier, "free");
  assert.equal(data.quota.tier, "free");
  assert.equal(data.quota.unlimited, false);
  assert.deepEqual(data.quota.mannequins, {
    used: 0,
    limit: 3,
    remaining: 3,
    global_used: 0,
    global_limit: 20,
    global_remaining: 20,
  });
  assert.equal(data.quota.messages.used, 0);
  assert.equal(data.quota.messages.limit, 25);
  assert.equal(data.quota.messages.remaining, 25);
  assert.deepEqual(data.quota.plans, {
    free: { mannequins_per_day: 3, messages_per_day: 25 },
    pro: { mannequins_per_day: 10, messages_per_day: 100, price_ils: 19, price_usd: 5 },
    plus: { mannequins_per_day: 10, messages_per_day: 100, price_ils: 19, price_usd: 5 },
  });

  // Shopper tries to self-upgrade via POST /api/profile -> tier MUST be ignored!
  const upgradeAttempt = await worker.fetch(
    new Request("https://ensemble.example.com/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
      body: JSON.stringify({ tier: "pro", fit: "relaxed" }),
    }),
    env,
  );
  assert.equal(upgradeAttempt.status, 200);
  const upgraded = await upgradeAttempt.json();
  assert.equal(upgraded.profile.fit, "relaxed");
  assert.equal(upgraded.profile.tier, "free", "POST /api/profile must ignore tier escalation");

  const storedProfile = JSON.parse(db.rows.get(`u:${sid}:profile`).value);
  assert.equal(storedProfile.tier, "free");

  // Backward compatibility: legacy stored tier "plus" and setShopperTier("plus") map seamlessly to Pro (10/100)
  const scopedEnv = Object.assign(Object.create(env), { _scope: `u:${sid}:`, _isOwner: false, _sid: sid });
  await setShopperTier(scopedEnv, "plus");
  const stateRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/state", {
      headers: { Cookie: `ens_sid=${sid}` },
    }),
    env,
  );
  const stateData = await stateRes.json();
  assert.equal(stateData.profile.tier, "pro");
  assert.equal(stateData.quota.tier, "pro");
  assert.equal(stateData.quota.mannequins.limit, 10);
  assert.equal(stateData.quota.messages.limit, 100);

  // Legacy raw DB row with tier: "plus" is also recognized as Pro
  const rawStored = JSON.parse(db.rows.get(`u:${sid}:profile`).value);
  rawStored.tier = "plus";
  db.rows.set(`u:${sid}:profile`, { value: JSON.stringify(rawStored), updated_at: 1700000000 });
  const legacyRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/limits", {
      headers: { Cookie: `ens_sid=${sid}` },
    }),
    env,
  );
  assert.equal(legacyRes.status, 200);
  const legacyData = await legacyRes.json();
  assert.equal(legacyData.quota.tier, "pro");
  assert.equal(legacyData.quota.mannequins.limit, 10);
  assert.equal(legacyData.quota.messages.limit, 100);

  // Subsequent normal profile save preserves server-set Pro tier
  const editAgain = await worker.fetch(
    new Request("https://ensemble.example.com/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
      body: JSON.stringify({ fit: "fitted", tier: "free" }),
    }),
    env,
  );
  assert.equal((await editAgain.json()).profile.tier, "pro");
});

test("2. Session + IP enforcement blocks incognito/cookie-clear bypass and never stores raw IP", async () => {
  const { env, db, kv } = createFixtureEnv();
  const mock = mockImageFetch();
  const sharedIp = "203.0.113.42";
  const expectedHash = await hashIp(sharedIp);
  assert.equal(expectedHash.length, 16);

  try {
    const item = makeSampleItem("ip1");
    // Session 1 consumes all 3 free mannequin renders from sharedIp
    const boot1 = await worker.fetch(
      new Request("https://ensemble.example.com/api/bootstrap", {
        headers: { "CF-Connecting-IP": sharedIp },
      }),
      env,
    );
    const sid1 = extractCookieValue(getSetCookies(boot1), "ens_sid");
    seedVisitorOutfit(db, sid1, item);

    for (let i = 0; i < 3; i += 1) {
      const r = await worker.fetch(
        new Request("https://ensemble.example.com/api/render", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: `ens_sid=${sid1}`,
            "CF-Connecting-IP": sharedIp,
          },
          body: JSON.stringify({ force: true }),
        }),
        env,
      );
      assert.equal(r.status, 200, `Render ${i + 1} should succeed`);
      const body = await r.json();
      assert.equal(body.quota.mannequins.used, i + 1);
      assert.equal(body.quota.mannequins.remaining, 3 - (i + 1));
    }

    // 4th render on same session is blocked with structured 429
    const r4 = await worker.fetch(
      new Request("https://ensemble.example.com/api/render", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `ens_sid=${sid1}`,
          "CF-Connecting-IP": sharedIp,
        },
        body: JSON.stringify({ force: true }),
      }),
      env,
    );
    assert.equal(r4.status, 429);
    const r4Data = await r4.json();
    assert.equal(r4Data.reason, "user_limit");
    assert.equal(r4Data.bucket, "render");
    assert.equal(r4Data.quota.mannequins.remaining, 0);

    // Incognito / cleared cookies: brand-new ens_sid from the SAME IP is STILL blocked!
    const boot2 = await worker.fetch(
      new Request("https://ensemble.example.com/api/bootstrap", {
        headers: { "CF-Connecting-IP": sharedIp },
      }),
      env,
    );
    const sid2 = extractCookieValue(getSetCookies(boot2), "ens_sid");
    assert.notEqual(sid2, sid1);
    seedVisitorOutfit(db, sid2, item);

    const bypassAttempt = await worker.fetch(
      new Request("https://ensemble.example.com/api/render", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `ens_sid=${sid2}`,
          "CF-Connecting-IP": sharedIp,
        },
        body: JSON.stringify({ force: true }),
      }),
      env,
    );
    assert.equal(bypassAttempt.status, 429, "New cookie from same IP must still be blocked");
    const bypassBody = await bypassAttempt.json();
    assert.equal(bypassBody.reason, "user_limit");
    assert.equal(bypassBody.bucket, "render");
    assert.equal(mock.calls, 3, "Blocked render must never invoke image generator");

    // Raw IP address must NEVER appear in KV keys/values or D1 rows
    for (const [k, v] of kv.store.entries()) {
      assert.ok(!k.includes(sharedIp), `Raw IP leaked in KV key: ${k}`);
      assert.ok(!String(v.value).includes(sharedIp), `Raw IP leaked in KV value`);
    }
    for (const [k, v] of db.rows.entries()) {
      assert.ok(!k.includes(sharedIp), `Raw IP leaked in D1 key: ${k}`);
      assert.ok(!String(v.value).includes(sharedIp), `Raw IP leaked in D1 value`);
    }
    assert.ok(
      [...kv.store.keys()].some((k) => k.includes(`:ip:${expectedHash}:`)),
      "Hashed IP counter key should exist in KV",
    );
  } finally {
    mock.restore();
  }
});

test("3. Global daily cap (20 mannequins across distinct sessions & IPs) blocks 21st, while owner stays unlimited", async () => {
  const { env, db } = createFixtureEnv();
  const mock = mockImageFetch();

  try {
    const item = makeSampleItem("global");
    // 7 distinct shoppers (distinct cookies & IPs): 6*3 + 2 = 20 mannequins total
    let totalRendered = 0;
    for (let u = 1; u <= 7; u += 1) {
      const ip = `198.51.100.${u}`;
      const boot = await worker.fetch(
        new Request("https://ensemble.example.com/api/bootstrap", {
          headers: { "X-Forwarded-For": `${ip}, 10.0.0.1` },
        }),
        env,
      );
      const sid = extractCookieValue(getSetCookies(boot), "ens_sid");
      seedVisitorOutfit(db, sid, item);
      const countForUser = u < 7 ? 3 : 2;
      for (let i = 0; i < countForUser; i += 1) {
        const res = await worker.fetch(
          new Request("https://ensemble.example.com/api/render", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Cookie: `ens_sid=${sid}`,
              "X-Forwarded-For": ip,
            },
            body: JSON.stringify({ force: true }),
          }),
          env,
        );
        assert.equal(res.status, 200, `Global render #${totalRendered + 1} should succeed`);
        totalRendered += 1;
      }
    }
    assert.equal(totalRendered, 20);
    assert.equal(mock.calls, 20);

    // 8th brand-new shopper (fresh session + fresh IP) attempts 21st render -> blocked by global_limit!
    const boot8 = await worker.fetch(
      new Request("https://ensemble.example.com/api/bootstrap", {
        headers: { "CF-Connecting-IP": "198.51.100.88" },
      }),
      env,
    );
    const sid8 = extractCookieValue(getSetCookies(boot8), "ens_sid");
    seedVisitorOutfit(db, sid8, item);

    const blocked21 = await worker.fetch(
      new Request("https://ensemble.example.com/api/render", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `ens_sid=${sid8}`,
          "CF-Connecting-IP": "198.51.100.88",
        },
        body: JSON.stringify({ force: true }),
      }),
      env,
    );
    assert.equal(blocked21.status, 429);
    const blockedData = await blocked21.json();
    assert.equal(blockedData.reason, "global_limit");
    assert.equal(blockedData.bucket, "render");
    assert.equal(blockedData.quota.mannequins.global_used, 20);
    assert.equal(blockedData.quota.mannequins.global_remaining, 0);
    assert.equal(mock.calls, 20);

    // Owner ALWAYS bypasses global & personal limits
    seedVisitorOutfit(db, "", item);
    const basicAuth = "Basic " + btoa("owner:owner-test-password-77");
    const ownerRender = await worker.fetch(
      new Request("https://ensemble.example.com/api/render", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: basicAuth,
          "CF-Connecting-IP": "198.51.100.88",
        },
        body: JSON.stringify({ force: true }),
      }),
      env,
    );
    assert.equal(ownerRender.status, 200);
    const ownerData = await ownerRender.json();
    assert.equal(ownerData.quota.tier, "owner");
    assert.equal(ownerData.quota.unlimited, true);
    assert.equal(mock.calls, 21);
  } finally {
    mock.restore();
  }
});

test("4. Cached mannequin renders are FREE (do not check or consume quota) on /api/render and p2b render_mannequin", async () => {
  const { env, db, ownerSettings } = createFixtureEnv();
  const mock = mockImageFetch();

  try {
    const item = makeSampleItem("cache");
    const ip = "203.0.113.99";
    const boot = await worker.fetch(
      new Request("https://ensemble.example.com/api/bootstrap", {
        headers: { "CF-Connecting-IP": ip },
      }),
      env,
    );
    const sid = extractCookieValue(getSetCookies(boot), "ens_sid");
    seedVisitorOutfit(db, sid, item);

    // 1st render generates & caches (uses 1 of 3)
    const r1 = await worker.fetch(
      new Request("https://ensemble.example.com/api/render", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}`, "CF-Connecting-IP": ip },
        body: JSON.stringify({ force: false }),
      }),
      env,
    );
    assert.equal(r1.status, 200);
    const d1 = await r1.json();
    assert.equal(d1.cached, false);
    assert.equal(d1.quota.mannequins.used, 1);
    assert.equal(mock.calls, 1);

    // Repeat 5 cached calls -> all 200, cached: true, used stays 1, generator NOT called!
    for (let i = 0; i < 5; i += 1) {
      const rc = await worker.fetch(
        new Request("https://ensemble.example.com/api/render", {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}`, "CF-Connecting-IP": ip },
          body: JSON.stringify({ force: false }),
        }),
        env,
      );
      assert.equal(rc.status, 200);
      const dc = await rc.json();
      assert.equal(dc.cached, true);
      assert.equal(dc.quota.mannequins.used, 1);
    }
    assert.equal(mock.calls, 1);

    // Consume remaining 2 forced renders to hit 3/3 limit
    for (let i = 0; i < 2; i += 1) {
      const rf = await worker.fetch(
        new Request("https://ensemble.example.com/api/render", {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}`, "CF-Connecting-IP": ip },
          body: JSON.stringify({ force: true }),
        }),
        env,
      );
      assert.equal(rf.status, 200);
    }
    assert.equal(mock.calls, 3);

    // Even at 3/3 limit, unforced cached render STILL succeeds for free!
    const cachedAtLimit = await worker.fetch(
      new Request("https://ensemble.example.com/api/render", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}`, "CF-Connecting-IP": ip },
        body: JSON.stringify({ force: false }),
      }),
      env,
    );
    assert.equal(cachedAtLimit.status, 200);
    assert.equal((await cachedAtLimit.json()).cached, true);
    assert.equal(mock.calls, 3);

    // Bind prompt2bot session (persisting ip_hash!) -> cached p2b render_mannequin is free, forced is blocked
    await worker.fetch(
      new Request("https://ensemble.example.com/api/p2b/session", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}`, "CF-Connecting-IP": ip },
        body: JSON.stringify({ conversation_id: "conv-quota-1" }),
      }),
      env,
    );
    const p2bCachedBody = await signP2bBody(
      ownerSettings.prompt2bot.webhook_secret,
      { force: false },
      { conversationId: "conv-quota-1" },
    );
    const p2bCached = await worker.fetch(
      new Request("https://ensemble.example.com/api/p2b/tools/render_mannequin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(p2bCachedBody),
      }),
      env,
    );
    assert.equal(p2bCached.status, 200);
    assert.equal((await p2bCached.json()).cached, true);

    const p2bForcedBody = await signP2bBody(
      ownerSettings.prompt2bot.webhook_secret,
      { force: true },
      { conversationId: "conv-quota-1" },
    );
    const p2bForced = await worker.fetch(
      new Request("https://ensemble.example.com/api/p2b/tools/render_mannequin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(p2bForcedBody),
      }),
      env,
    );
    const p2bForcedData = await p2bForced.json();
    assert.equal(p2bForcedData.reason, "user_limit");
    assert.equal(p2bForcedData.bucket, "render");
    assert.equal(mock.calls, 3);
  } finally {
    mock.restore();
  }
});

test("5. POST /api/limits/chat blocks at 25 messages (including D1 fallback without CACHE & IP enforcement)", async () => {
  const { env } = createFixtureEnv({ withCache: false });
  const ip = "203.0.113.55";

  const boot = await worker.fetch(
    new Request("https://ensemble.example.com/api/bootstrap", {
      headers: { "CF-Connecting-IP": ip },
    }),
    env,
  );
  const sid = extractCookieValue(getSetCookies(boot), "ens_sid");

  for (let i = 0; i < 25; i += 1) {
    const res = await worker.fetch(
      new Request("https://ensemble.example.com/api/limits/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}`, "CF-Connecting-IP": ip },
        body: "{}",
      }),
      env,
    );
    assert.equal(res.status, 200, `Chat quota ${i + 1} should succeed`);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.quota.messages.used, i + 1);
    assert.equal(body.quota.messages.remaining, 25 - (i + 1));
  }

  // 26th message returns structured 429
  const blocked = await worker.fetch(
    new Request("https://ensemble.example.com/api/limits/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}`, "CF-Connecting-IP": ip },
      body: "{}",
    }),
    env,
  );
  assert.equal(blocked.status, 429);
  const blockedBody = await blocked.json();
  assert.equal(blockedBody.reason, "user_limit");
  assert.equal(blockedBody.bucket, "chat");
  assert.equal(blockedBody.quota.messages.remaining, 0);

  // New cookie from same IP is also blocked!
  const boot2 = await worker.fetch(
    new Request("https://ensemble.example.com/api/bootstrap", {
      headers: { "CF-Connecting-IP": ip },
    }),
    env,
  );
  const sid2 = extractCookieValue(getSetCookies(boot2), "ens_sid");
  const ipBlocked = await worker.fetch(
    new Request("https://ensemble.example.com/api/limits/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid2}`, "CF-Connecting-IP": ip },
      body: "{}",
    }),
    env,
  );
  assert.equal(ipBlocked.status, 429);

  // Owner always passes POST /api/limits/chat
  const basicAuth = "Basic " + btoa("owner:owner-test-password-77");
  const ownerChat = await worker.fetch(
    new Request("https://ensemble.example.com/api/limits/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: basicAuth, "CF-Connecting-IP": ip },
      body: "{}",
    }),
    env,
  );
  assert.equal(ownerChat.status, 200);
  const ownerBody = await ownerChat.json();
  assert.equal(ownerBody.quota.unlimited, true);
});

test("6. Owner POST /api/settings updates limits unscoped and applies to visitors", async () => {
  const { env } = createFixtureEnv();
  const basicAuth = "Basic " + btoa("owner:owner-test-password-77");

  const updateRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: basicAuth },
      body: JSON.stringify({
        limits: {
          free_mannequins_per_day: 5,
          free_messages_per_day: 40,
          global_mannequins_per_day: 35,
          plus_mannequins_per_day: 30,
          plus_messages_per_day: 250,
        },
      }),
    }),
    env,
  );
  assert.equal(updateRes.status, 200);
  const updateData = await updateRes.json();
  assert.equal(updateData.limits.free_mannequins_per_day, 5);
  assert.equal(updateData.limits.free_messages_per_day, 40);
  assert.equal(updateData.limits.global_mannequins_per_day, 35);
  assert.equal(updateData.limits.plus_mannequins_per_day, 30);
  assert.equal(updateData.limits.plus_messages_per_day, 250);

  // Visitor immediately sees the updated unscoped limits
  const visitorBoot = await worker.fetch(new Request("https://ensemble.example.com/api/bootstrap"), env);
  assert.equal(visitorBoot.status, 200);
  const visitorData = await visitorBoot.json();
  assert.equal(visitorData.limits.free_mannequins_per_day, 5);
  assert.equal(visitorData.quota.mannequins.limit, 5);
  assert.equal(visitorData.quota.mannequins.global_limit, 35);
  assert.equal(visitorData.quota.messages.limit, 40);
  assert.equal(visitorData.quota.plans.plus.mannequins_per_day, 30);
  assert.equal(visitorData.quota.plans.plus.messages_per_day, 250);
});

test("7. Plus waitlist: POST /api/waitlist validates & deduplicates; GET /api/waitlist is owner-only", async () => {
  const { env } = createFixtureEnv();
  const basicAuth = "Basic " + btoa("owner:owner-test-password-77");

  const boot = await worker.fetch(new Request("https://ensemble.example.com/api/bootstrap"), env);
  const sid = extractCookieValue(getSetCookies(boot), "ens_sid");

  // Invalid email rejected with 400
  const invalid = await worker.fetch(
    new Request("https://ensemble.example.com/api/waitlist", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
      body: JSON.stringify({ email: "not-an-email" }),
    }),
    env,
  );
  assert.equal(invalid.status, 400);

  // Valid email saved
  const join1 = await worker.fetch(
    new Request("https://ensemble.example.com/api/waitlist", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
      body: JSON.stringify({ email: "Shopper.One@Example.Test", country: "IL", source: "plans_modal" }),
    }),
    env,
  );
  assert.equal(join1.status, 200);
  const j1 = await join1.json();
  assert.deepEqual(j1, { ok: true, already_joined: false, count: 1 });

  // Duplicate email (case-insensitive) deduplicated
  const joinDup = await worker.fetch(
    new Request("https://ensemble.example.com/api/waitlist", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
      body: JSON.stringify({ email: "shopper.one@example.test", country: "US" }),
    }),
    env,
  );
  assert.equal(joinDup.status, 200);
  assert.deepEqual(await joinDup.json(), { ok: true, already_joined: true, count: 1 });

  // Second distinct email increments count
  const join2 = await worker.fetch(
    new Request("https://ensemble.example.com/api/waitlist", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
      body: JSON.stringify({ email: "shopper.two@example.test", country: "US" }),
    }),
    env,
  );
  assert.equal(join2.status, 200);
  assert.deepEqual(await join2.json(), { ok: true, already_joined: false, count: 2 });

  // Non-owner GET /api/waitlist is strictly blocked with 403
  const visitorGet = await worker.fetch(
    new Request("https://ensemble.example.com/api/waitlist", {
      headers: { Cookie: `ens_sid=${sid}` },
    }),
    env,
  );
  assert.equal(visitorGet.status, 403);

  // Visitor bootstrap must NOT expose waitlist emails or waitlist_count
  const visitorBoot = await worker.fetch(
    new Request("https://ensemble.example.com/api/bootstrap", {
      headers: { Cookie: `ens_sid=${sid}` },
    }),
    env,
  );
  const visitorBootText = await visitorBoot.text();
  assert.ok(!visitorBootText.includes("shopper.one@example.test"));
  assert.ok(!visitorBootText.includes("waitlist_count"));

  // Owner GET /api/waitlist returns count & entries, and owner settings includes waitlist_count
  const ownerGet = await worker.fetch(
    new Request("https://ensemble.example.com/api/waitlist", {
      headers: { Authorization: basicAuth },
    }),
    env,
  );
  assert.equal(ownerGet.status, 200);
  const ownerList = await ownerGet.json();
  assert.equal(ownerList.count, 2);
  assert.equal(ownerList.entries.length, 2);
  assert.equal(ownerList.entries[0].email, "shopper.one@example.test");
  assert.equal(ownerList.entries[0].country, "IL");
  assert.equal(ownerList.entries[1].email, "shopper.two@example.test");
  assert.equal(ownerList.entries[1].country, "US");

  const ownerBoot = await worker.fetch(
    new Request("https://ensemble.example.com/api/bootstrap", {
      headers: { Authorization: basicAuth },
    }),
    env,
  );
  const ownerBootData = await ownerBoot.json();
  assert.equal(ownerBootData.settings.waitlist_count, 2);
});

test("8. Frontend Pro demand-test modal, header button, sendWithP2b quota gate, board limit CTA, and Owner Settings controls are cleanly wired", () => {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(__dirname, "..");
  const html = fs.readFileSync(path.join(repoRoot, "app/index.html"), "utf8");
  const apiJs = fs.readFileSync(path.join(repoRoot, "app/js/api.js"), "utf8");
  const chatJs = fs.readFileSync(path.join(repoRoot, "app/js/chat.js"), "utf8");
  const boardJs = fs.readFileSync(path.join(repoRoot, "app/js/board.js"), "utf8");
  const settingsJs = fs.readFileSync(path.join(repoRoot, "app/js/settings.js"), "utf8");

  // Header Upgrade to Pro button + 3-step account-gated Pro demand-test modal + active state
  assert.match(html, /id="btn-header-pro"/);
  assert.match(html, /id="modal-plans"/);
  assert.match(html, /id="plans-step-pricing"/);
  assert.match(html, /id="btn-pro-upgrade"/);
  assert.match(html, /id="plans-step-auth"/);
  assert.match(html, /id="pro-auth-form"/);
  assert.match(html, /id="pro-auth-email"/);
  assert.match(html, /id="pro-auth-password"/);
  assert.match(html, /id="btn-pro-auth-submit"/);
  assert.match(html, /id="plans-step-early-access"/);
  assert.match(html, /id="plans-step-active"/);
  assert.match(html, /Ensemble Pro/);
  assert.match(html, /Continue to Pro/);
  assert.doesNotMatch(html, /id="btn-pro-skip-email"/);

  // Steps 1 & 2 (pricing + account gate) must NOT reveal free early access before signup/login
  const step1Start = html.indexOf('id="plans-step-pricing"');
  const step2Start = html.indexOf('id="plans-step-auth"');
  const step3Start = html.indexOf('id="plans-step-early-access"');
  assert.ok(step1Start > -1 && step2Start > step1Start && step3Start > step2Start);
  const beforeSurpriseHtml = html.slice(step1Start, step3Start);
  assert.match(beforeSurpriseHtml, /Upgrade to Pro/);
  assert.match(beforeSurpriseHtml, /Continue to Pro/);
  assert.doesNotMatch(beforeSurpriseHtml, /free during early access/i);

  // Owner Settings limits, price inputs, Pro demand counters, & waitlist viewer
  for (const id of [
    "owner-limits-section",
    "limit-free-mannequins",
    "limit-free-messages",
    "limit-global-mannequins",
    "limit-plus-mannequins",
    "limit-plus-messages",
    "limit-pro-price-ils",
    "limit-pro-price-usd",
    "owner-waitlist-details",
    "owner-waitlist-count",
    "owner-waitlist-list",
    "owner-pro-clicks",
    "owner-pro-activations",
    "btn-settings-open-plans",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `app/index.html missing id="${id}"`);
  }

  // API client endpoints
  assert.match(apiJs, /checkChatQuota:\s*\(\)\s*=>\s*request\("\/api\/limits\/chat"/);
  assert.match(apiJs, /joinWaitlist:/);
  assert.match(apiJs, /getWaitlist:\s*\(\)\s*=>\s*request\("\/api\/waitlist"\)/);
  assert.match(apiJs, /proIntent:/);
  assert.match(apiJs, /\/api\/pro-intent/);
  assert.match(apiJs, /activatePro:/);
  assert.match(apiJs, /\/api\/pro-activate/);

  // sendWithP2b enforces api.checkChatQuota() BEFORE p2bSend(content)
  const fnStart = chatJs.indexOf("async function sendWithP2b");
  const fnEnd = chatJs.indexOf("async function sendMessage", fnStart);
  assert.ok(fnStart > -1 && fnEnd > fnStart);
  const sendWithP2bBody = chatJs.slice(fnStart, fnEnd);
  const checkIdx = sendWithP2bBody.indexOf("api.checkChatQuota()");
  const sendIdx = sendWithP2bBody.indexOf("p2bSend(content)");
  assert.ok(checkIdx > -1 && sendIdx > checkIdx, "sendWithP2b must call api.checkChatQuota() before p2bSend(content)");
  assert.match(sendWithP2bBody, /error\.status === 429/);
  assert.match(chatJs, /data-open-plans/);
  assert.match(chatJs, /ensemble:pro-activated/);

  // board.js opens #modal-plans from limit state and listens for Pro activation
  assert.match(boardJs, /data-open-plans/);
  assert.match(boardJs, /Upgrade to Pro/);
  assert.match(boardJs, /ensemble:open-plans/);
  assert.match(boardJs, /ensemble:pro-activated/);

  // settings.js wires header Pro pill, Pro intent, Pro activation, owner limits/prices, and demand stats
  assert.match(settingsJs, /ensemble:open-plans/);
  assert.match(settingsJs, /api\.proIntent/);
  assert.match(settingsJs, /api\.activatePro/);
  assert.match(settingsJs, /api\.getWaitlist/);
  assert.match(settingsJs, /limit-free-mannequins/);
  assert.match(settingsJs, /limit-global-mannequins/);
  assert.match(settingsJs, /limit-pro-price-ils/);
  assert.match(settingsJs, /owner-pro-clicks/);
});

test("9. POST /api/pro-intent logs total, deduplicated unique sessions, and daily clicks cleanly without PII", async () => {
  const { env } = createFixtureEnv();
  const basicAuth = "Basic " + btoa("owner:owner-test-password-77");

  // Shopper 1 boots and clicks Upgrade to Pro twice
  const boot1 = await worker.fetch(new Request("https://ensemble.example.com/api/bootstrap"), env);
  const sid1 = extractCookieValue(getSetCookies(boot1), "ens_sid");

  for (let i = 0; i < 2; i += 1) {
    const res = await worker.fetch(
      new Request("https://ensemble.example.com/api/pro-intent", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid1}` },
        body: JSON.stringify({ source: "header", country: "IL", lang: "he" }),
      }),
      env,
    );
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
  }

  // Shopper 2 clicks Upgrade to Pro once
  const boot2 = await worker.fetch(new Request("https://ensemble.example.com/api/bootstrap"), env);
  const sid2 = extractCookieValue(getSetCookies(boot2), "ens_sid");
  const res2 = await worker.fetch(
    new Request("https://ensemble.example.com/api/pro-intent", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid2}` },
      body: JSON.stringify({ source: "mannequin_limit", country: "US", lang: "en" }),
    }),
    env,
  );
  assert.equal(res2.status, 200);

  // GET /api/metrics returns aggregate Pro intent counts and ZERO session IDs or PII
  const metricsRes = await worker.fetch(new Request("https://ensemble.example.com/api/metrics"), env);
  assert.equal(metricsRes.status, 200);
  const metricsText = await metricsRes.text();
  assert.ok(!metricsText.includes(sid1), "GET /api/metrics must never leak session IDs");
  assert.ok(!metricsText.includes(sid2), "GET /api/metrics must never leak session IDs");
  const metrics = JSON.parse(metricsText);
  const today = new Date().toISOString().slice(0, 10);
  assert.equal(metrics.pro_clicks_total, 3);
  assert.equal(metrics.pro_clicks_unique, 2);
  assert.equal(metrics.pro_clicks_by_day[today], 3);
  assert.equal(metrics.pro_activations_total, 0);
  assert.equal(metrics.pro_waitlist_count, 0);

  // Visitor bootstrap does NOT expose pro_demand
  const visitorBoot = await worker.fetch(
    new Request("https://ensemble.example.com/api/bootstrap", {
      headers: { Cookie: `ens_sid=${sid1}` },
    }),
    env,
  );
  assert.ok(!(await visitorBoot.text()).includes("pro_demand"));

  // Owner bootstrap & GET /api/waitlist expose pro_demand
  const ownerBoot = await worker.fetch(
    new Request("https://ensemble.example.com/api/bootstrap", {
      headers: { Authorization: basicAuth },
    }),
    env,
  );
  const ownerData = await ownerBoot.json();
  assert.equal(ownerData.settings.pro_demand.pro_clicks_total, 3);
  assert.equal(ownerData.settings.pro_demand.pro_clicks_unique, 2);
  assert.equal(ownerData.settings.pro_demand.pro_activations_total, 0);
});

test("10. POST /api/pro-activate requires authenticated shopper (401 for guests), unlocks Pro with account email, and leaks zero PII", async () => {
  const { env } = createFixtureEnv();
  const basicAuth = "Basic " + btoa("owner:owner-test-password-77");

  // Anonymous guest attempting POST /api/pro-activate is strictly blocked with 401 auth_required: true
  const bootGuest = await worker.fetch(new Request("https://ensemble.example.com/api/bootstrap"), env);
  const sidGuest = extractCookieValue(getSetCookies(bootGuest), "ens_sid");
  const anonActivate = await worker.fetch(
    new Request("https://ensemble.example.com/api/pro-activate", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sidGuest}` },
      body: JSON.stringify({ email: "pro.shopper@example.com" }),
    }),
    env,
  );
  assert.equal(anonActivate.status, 401);
  const anonData = await anonActivate.json();
  assert.equal(anonData.auth_required, true);
  const limitsBefore = await (
    await worker.fetch(
      new Request("https://ensemble.example.com/api/limits", { headers: { Cookie: `ens_sid=${sidGuest}` } }),
      env,
    )
  ).json();
  assert.equal(limitsBefore.quota.tier, "free");

  // Shopper A registers an account -> activates Pro using their account email automatically
  const regA = await worker.fetch(
    new Request("https://ensemble.example.com/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sidGuest}` },
      body: JSON.stringify({ email: "pro.shopper@example.com", password: "password1234", name: "Dana" }),
    }),
    env,
  );
  assert.equal(regA.status, 200);
  const userCookieA = extractCookieValue(getSetCookies(regA), "ens_user");
  assert.ok(userCookieA);

  const actA = await worker.fetch(
    new Request("https://ensemble.example.com/api/pro-activate", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_user=${userCookieA}` },
      body: JSON.stringify({ country: "IL", source: "header" }),
    }),
    env,
  );
  assert.equal(actA.status, 200);
  const actAData = await actA.json();
  assert.equal(actAData.ok, true);
  assert.equal(actAData.tier, "pro");
  assert.equal(actAData.early_access, true);
  assert.equal(actAData.email, "pro.shopper@example.com");
  assert.equal(actAData.profile.tier, "pro");
  assert.equal(actAData.quota.tier, "pro");
  assert.equal(actAData.quota.mannequins.limit, 10);
  assert.equal(actAData.quota.messages.limit, 100);
  assert.deepEqual(actAData.waitlist, { joined: true, already_joined: false });

  // Repeat activation on same account does NOT double-count activations or waitlist
  const actARepeat = await worker.fetch(
    new Request("https://ensemble.example.com/api/pro-activate", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_user=${userCookieA}` },
      body: JSON.stringify({}),
    }),
    env,
  );
  assert.equal(actARepeat.status, 200);
  assert.deepEqual((await actARepeat.json()).waitlist, { joined: true, already_joined: true });

  // GET /api/limits reflects Pro limits for Shopper A
  const limitsAfter = await (
    await worker.fetch(
      new Request("https://ensemble.example.com/api/limits", { headers: { Cookie: `ens_user=${userCookieA}` } }),
      env,
    )
  ).json();
  assert.equal(limitsAfter.quota.tier, "pro");
  assert.equal(limitsAfter.quota.mannequins.limit, 10);
  assert.equal(limitsAfter.quota.messages.limit, 100);

  // Shopper B registers and activates Pro
  const regB = await worker.fetch(
    new Request("https://ensemble.example.com/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "shopper.b@example.com", password: "password1234" }),
    }),
    env,
  );
  assert.equal(regB.status, 200);
  const userCookieB = extractCookieValue(getSetCookies(regB), "ens_user");
  const actB = await worker.fetch(
    new Request("https://ensemble.example.com/api/pro-activate", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_user=${userCookieB}` },
      body: JSON.stringify({ country: "US", source: "plans_modal" }),
    }),
    env,
  );
  assert.equal(actB.status, 200);
  const actBData = await actB.json();
  assert.equal(actBData.tier, "pro");
  assert.equal(actBData.email, "shopper.b@example.com");
  assert.equal(actBData.quota.mannequins.limit, 10);

  // GET /api/metrics exposes aggregate counts and NEVER leaks emails
  const metricsRes = await worker.fetch(new Request("https://ensemble.example.com/api/metrics"), env);
  const metricsText = await metricsRes.text();
  assert.ok(!metricsText.includes("pro.shopper@example.com"), "GET /api/metrics must NEVER leak emails");
  assert.ok(!metricsText.includes("shopper.b@example.com"), "GET /api/metrics must NEVER leak emails");
  const metrics = JSON.parse(metricsText);
  assert.equal(metrics.pro_activations_total, 2);
  assert.equal(metrics.pro_waitlist_count, 2);
  assert.equal(metrics.accounts_total, 2);

  // Owner GET /api/waitlist shows the saved emails and pro_demand summary
  const ownerWl = await (
    await worker.fetch(
      new Request("https://ensemble.example.com/api/waitlist", { headers: { Authorization: basicAuth } }),
      env,
    )
  ).json();
  assert.equal(ownerWl.count, 2);
  assert.equal(ownerWl.entries[0].email, "pro.shopper@example.com");
  assert.equal(ownerWl.entries[1].email, "shopper.b@example.com");
  assert.equal(ownerWl.pro_demand.pro_activations_total, 2);
  assert.equal(ownerWl.pro_demand.waitlist_count, 2);
});

test("11. Pro shoppers get 10 mannequins/day & 100 messages/day, and STILL obey global 20/day site-wide cap", async () => {
  const { env, db } = createFixtureEnv();
  const mock = mockImageFetch();

  try {
    const item = makeSampleItem("procap");

    // Helper to register & activate an authenticated Pro shopper on a distinct IP
    let idx = 0;
    async function createProShopper(ip) {
      idx += 1;
      const reg = await worker.fetch(
        new Request("https://ensemble.example.com/api/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip },
          body: JSON.stringify({ email: `pro${idx}@example.com`, password: "password1234" }),
        }),
        env,
      );
      assert.equal(reg.status, 200);
      const userCookie = extractCookieValue(getSetCookies(reg), "ens_user");
      const { user } = await reg.json();
      const act = await worker.fetch(
        new Request("https://ensemble.example.com/api/pro-activate", {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: `ens_user=${userCookie}`, "CF-Connecting-IP": ip },
          body: JSON.stringify({}),
        }),
        env,
      );
      assert.equal(act.status, 200);
      const scope = `acct:${user.id}:`;
      db.rows.set(`${scope}wardrobe`, {
        value: JSON.stringify({ items: { [item.id]: item } }),
        updated_at: 1700000000,
      });
      db.rows.set(`${scope}outfit`, {
        value: JSON.stringify({ item_ids: [item.id], title: "Synthetic Look", updated_at: 1700000000 }),
        updated_at: 1700000000,
      });
      return userCookie;
    }

    // Pro Shopper 1 renders 10 mannequins -> 10 succeed, 11th blocked by user_limit (10/day)
    const cookie1 = await createProShopper("198.51.100.101");
    for (let i = 0; i < 10; i += 1) {
      const r = await worker.fetch(
        new Request("https://ensemble.example.com/api/render", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: `ens_user=${cookie1}`,
            "CF-Connecting-IP": "198.51.100.101",
          },
          body: JSON.stringify({ force: true }),
        }),
        env,
      );
      assert.equal(r.status, 200, `Pro shopper 1 render #${i + 1} should succeed`);
    }
    const r11 = await worker.fetch(
      new Request("https://ensemble.example.com/api/render", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `ens_user=${cookie1}`,
          "CF-Connecting-IP": "198.51.100.101",
        },
        body: JSON.stringify({ force: true }),
      }),
      env,
    );
    assert.equal(r11.status, 429);
    const r11Data = await r11.json();
    assert.equal(r11Data.reason, "user_limit");
    assert.equal(r11Data.quota.tier, "pro");
    assert.equal(r11Data.quota.mannequins.limit, 10);

    // Pro Shopper 2 renders 10 more mannequins -> global reaches 20/20
    const cookie2 = await createProShopper("198.51.100.102");
    for (let i = 0; i < 10; i += 1) {
      const r = await worker.fetch(
        new Request("https://ensemble.example.com/api/render", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: `ens_user=${cookie2}`,
            "CF-Connecting-IP": "198.51.100.102",
          },
          body: JSON.stringify({ force: true }),
        }),
        env,
      );
      assert.equal(r.status, 200, `Pro shopper 2 render #${i + 1} should succeed`);
    }
    assert.equal(mock.calls, 20);

    // Pro Shopper 3 (0/10 personal used!) attempts 21st site-wide render -> BLOCKED by global_limit!
    const cookie3 = await createProShopper("198.51.100.103");
    const blockedGlobal = await worker.fetch(
      new Request("https://ensemble.example.com/api/render", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `ens_user=${cookie3}`,
          "CF-Connecting-IP": "198.51.100.103",
        },
        body: JSON.stringify({ force: true }),
      }),
      env,
    );
    assert.equal(blockedGlobal.status, 429);
    const blockedGlobalData = await blockedGlobal.json();
    assert.equal(blockedGlobalData.reason, "global_limit");
    assert.equal(blockedGlobalData.quota.tier, "pro");
    assert.equal(blockedGlobalData.quota.mannequins.used, 0);
    assert.equal(blockedGlobalData.quota.mannequins.global_used, 20);
    assert.equal(mock.calls, 20, "Blocked global_limit render must never call image generator");

    // Pro Shopper 3 gets 100 chat messages on /api/limits/chat, blocked on 101st
    for (let i = 0; i < 100; i += 1) {
      const c = await worker.fetch(
        new Request("https://ensemble.example.com/api/limits/chat", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: `ens_user=${cookie3}`,
            "CF-Connecting-IP": "198.51.100.103",
          },
          body: "{}",
        }),
        env,
      );
      assert.equal(c.status, 200, `Pro chat #${i + 1} should succeed`);
    }
    const c101 = await worker.fetch(
      new Request("https://ensemble.example.com/api/limits/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `ens_user=${cookie3}`,
          "CF-Connecting-IP": "198.51.100.103",
        },
        body: "{}",
      }),
      env,
    );
    assert.equal(c101.status, 429);
    assert.equal((await c101.json()).reason, "user_limit");
  } finally {
    mock.restore();
  }
});
