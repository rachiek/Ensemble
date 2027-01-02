import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import worker from "../worker/index.js";
import { hmacHex } from "../worker/crypto.js";
import { COUNTRIES, outfitSignature, renderCacheKey } from "../worker/store.js";
import * as store from "../worker/store.js";
import * as p2b from "../worker/prompt2bot.js";
import * as stylist from "../worker/stylist.js";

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

async function seedFixtureEnv({ appPassword = "test-owner-password-42", appSecret = "test-app-secret-99" } = {}) {
  const db = createMockD1();
  const kv = createMockKV();

  const ownerProfile = {
    name: "Synthetic Owner",
    unit: "cm",
    gender: "female",
    height_cm: 171,
    bust_cm: 91,
    waist_cm: 70,
    hips_cm: 98,
    inseam_cm: 80,
    shoulder_cm: 40,
    underbust_cm: 76,
    fit: "regular",
    country: "IL",
    budget: 450,
    currency: "ILS",
    style_notes: "Synthetic minimalist notes",
    avoid: "neon yellow",
    updated_at: 1700000000,
  };

  const sampleItem = {
    id: "synth:item-001",
    title: "Synthetic Tailored Trouser",
    vendor: "Synthetic Studio",
    domain: "synthetic.example",
    url: "https://synthetic.example/products/trouser-001",
    image: "/api/image?u=https%3A%2F%2Fsynthetic.example%2Fimg.jpg",
    remote_image: "https://synthetic.example/img.jpg",
    price: 180,
    currency: "ILS",
    category: "bottom",
    sizes: ["S", "M", "L"],
    colors: [{ name: "charcoal" }],
    material: ["wool"],
    added_at: 1700000000,
    price_checked_at: Date.now(),
  };

  const ownerSettings = {
    provider: "openai",
    model: "gpt-4.1-mini",
    base_url: "https://api.openai.com/v1",
    api_key: "sk-synthetic-secret-chat-key",
    image: {
      provider: "gemini",
      model: "gemini-3.1-flash-image",
      base_url: "https://generativelanguage.googleapis.com/v1beta",
      api_key: "gm-synthetic-secret-image-key",
    },
    prompt2bot: {
      enabled: true,
      api_token: "p2b_synthetic_secret_token",
      bot_id: "bot_synthetic_999",
      public_id: "ensemble_public_bot",
      bot_name: "Ensemble Stylist",
      base_url: "https://ensemble.example.com",
      webhook_secret: "whsec_synthetic_secret_123",
      configured_at: 1700000000,
      last_error: "",
    },
  };

  const sig = await outfitSignature([sampleItem]);
  const ownerRenderFile = `render-${sig.slice(0, 16)}.png`;
  const ownerRenderBytes = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]);

  db.rows.set("profile", { value: JSON.stringify(ownerProfile), updated_at: 1700000000 });
  db.rows.set("wardrobe", {
    value: JSON.stringify({ items: { [sampleItem.id]: sampleItem } }),
    updated_at: 1700000000,
  });
  db.rows.set("outfit", {
    value: JSON.stringify({ item_ids: [sampleItem.id], title: "Owner Private Look", updated_at: 1700000000 }),
    updated_at: 1700000000,
  });
  db.rows.set("renders", {
    value: JSON.stringify({
      [sig]: {
        file: ownerRenderFile,
        url: `/media/${ownerRenderFile}?v=1700000000`,
        provider: "gemini",
        model: "gemini-3.1-flash-image",
        pieces: [sampleItem.id],
        created_at: 1700000000,
      },
    }),
    updated_at: 1700000000,
  });
  db.rows.set("settings", { value: JSON.stringify(ownerSettings), updated_at: 1700000000 });
  db.rows.set("rates", {
    value: JSON.stringify({ at: Math.floor(Date.now() / 1000), rates: { USD: 1, ILS: 3.7, EUR: 0.92, GBP: 0.79 } }),
    updated_at: Math.floor(Date.now() / 1000),
  });

  await kv.put(`render:${ownerRenderFile}`, ownerRenderBytes, {
    metadata: { contentType: "image/png" },
  });

  const env = {
    DB: db,
    CACHE: kv,
    APP_PASSWORD: appPassword,
    APP_SECRET: appSecret,
  };

  return { env, db, kv, ownerProfile, sampleItem, ownerRenderFile, ownerSettings };
}

async function signP2bBody(secret, params, meta) {
  const payload = {
    params: params || {},
    meta: { timestamp: Date.now(), ...(meta || {}) },
  };
  const signature = await hmacHex(secret, JSON.stringify(payload));
  return { payload, signature };
}

test("(a) Visitor isolation: ens_sid cookie, redacted public settings, isolated board & renders", async () => {
  const { env, db, ownerRenderFile, ownerProfile } = await seedFixtureEnv();

  // HTTPS request gets Secure cookie
  const res = await worker.fetch(new Request("https://ensemble.example.com/api/bootstrap"), env);
  assert.equal(res.status, 200);
  const cookies = getSetCookies(res);
  const sidHeader = cookies.find((c) => c.startsWith("ens_sid="));
  assert.ok(sidHeader, "ens_sid Set-Cookie should be issued");
  assert.match(sidHeader, /^ens_sid=[a-f0-9]{32};/);
  assert.match(sidHeader, /HttpOnly/);
  assert.match(sidHeader, /SameSite=Lax/);
  assert.match(sidHeader, /Path=\//);
  assert.match(sidHeader, /Max-Age=31536000/);
  assert.match(sidHeader, /Secure/);

  const sid = extractCookieValue(cookies, "ens_sid");
  const data = await res.json();

  assert.equal(data.owner, false);
  assert.equal(data.owner_auth_configured, true);

  // Visitor sees clean default board in Israel / ILS, NOT owner's measurements or wardrobe
  assert.equal(data.profile.country, "IL");
  assert.equal(data.profile.currency, "ILS");
  assert.equal(data.profile.budget, 500);
  assert.equal(data.outfit.currency, "ILS");
  assert.equal(data.saved.currency, "ILS");
  assert.notEqual(data.profile.name, ownerProfile.name);
  assert.notEqual(data.profile.bust_cm, ownerProfile.bust_cm);
  assert.notEqual(data.profile.style_notes, ownerProfile.style_notes);
  assert.equal(data.wardrobe.count, 0);
  assert.equal(data.outfit.items.length, 0);

  // Safe public capability flags exposed, ZERO secrets leaked
  assert.equal(data.settings.has_key, false);
  assert.equal(data.settings.image.ready, true);
  assert.equal(data.settings.image.api_key, undefined);
  assert.equal(data.settings.image.provider, undefined);
  assert.equal(data.settings.image.model, undefined);
  assert.equal(data.settings.image.base_url, undefined);
  assert.equal(data.settings.prompt2bot.enabled, true);
  assert.equal(data.settings.prompt2bot.chat_ready, true);
  assert.equal(data.settings.prompt2bot.tools_ready, true);
  assert.equal(data.settings.prompt2bot.public_id, "ensemble_public_bot");
  assert.equal(data.settings.prompt2bot.bot_name, "Ensemble Stylist");
  assert.equal(data.settings.prompt2bot.api_token, undefined);
  assert.equal(data.settings.prompt2bot.has_token, undefined);
  assert.equal(data.settings.prompt2bot.webhook_secret, undefined);
  assert.equal(data.settings.prompt2bot.bot_id, undefined);
  assert.equal(data.settings.prompt2bot.base_url, undefined);

  const rawJson = JSON.stringify(data);
  assert.ok(!rawJson.includes("sk-synthetic"));
  assert.ok(!rawJson.includes("gm-synthetic"));
  assert.ok(!rawJson.includes("p2b_synthetic"));
  assert.ok(!rawJson.includes("whsec_synthetic"));
  assert.ok(!rawJson.includes("bot_synthetic_999"));

  // Local dev http://localhost omits Secure
  const localRes = await worker.fetch(new Request("http://localhost:8787/api/state"), env);
  assert.equal(localRes.status, 200);
  const localSidHeader = getSetCookies(localRes).find((c) => c.startsWith("ens_sid="));
  assert.ok(localSidHeader);
  assert.ok(!localSidHeader.includes("Secure"), "Local http://localhost should omit Secure");
  const localState = await localRes.json();
  assert.equal(localState.owner, false);
  assert.equal(localState.owner_auth_configured, true);

  // GET /api/p2b/status works for visitor and redacts secrets
  const p2bStatusRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/p2b/status", {
      headers: { Cookie: `ens_sid=${sid}` },
    }),
    env,
  );
  assert.equal(p2bStatusRes.status, 200);
  const p2bStatus = await p2bStatusRes.json();
  assert.equal(p2bStatus.prompt2bot.chat_ready, true);
  assert.equal(p2bStatus.prompt2bot.public_id, "ensemble_public_bot");
  assert.equal(p2bStatus.prompt2bot.bot_id, undefined);
  assert.equal(p2bStatus.prompt2bot.webhook_secret, undefined);

  // Visitor updating profile writes to u:<sid>:profile and leaves owner's unprefixed profile intact
  const profRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
      body: JSON.stringify({ name: "Visitor One", bust_cm: 82, budget: 250 }),
    }),
    env,
  );
  assert.equal(profRes.status, 200);
  assert.ok(db.rows.has(`u:${sid}:profile`));
  const storedOwnerProfile = JSON.parse(db.rows.get("profile").value);
  assert.equal(storedOwnerProfile.name, "Synthetic Owner");
  assert.equal(storedOwnerProfile.bust_cm, 91);

  // Visitor CANNOT read owner's cached mannequin render via /media/:file or /api/renders/:file
  const mediaRes = await worker.fetch(
    new Request(`https://ensemble.example.com/media/${ownerRenderFile}`, {
      headers: { Cookie: `ens_sid=${sid}` },
    }),
    env,
  );
  assert.equal(mediaRes.status, 404);

  const apiRenderRes = await worker.fetch(
    new Request(`https://ensemble.example.com/api/renders/${ownerRenderFile}`, {
      headers: { Cookie: `ens_sid=${sid}` },
    }),
    env,
  );
  assert.equal(apiRenderRes.status, 404);
});

test("(b) prompt2bot session routing is strictly fail-closed & isolates visitor vs owner", async () => {
  const { env, ownerSettings, ownerProfile } = await seedFixtureEnv();
  const secret = ownerSettings.prompt2bot.webhook_secret;

  // Visitor gets session and sets custom synthetic profile
  const boot = await worker.fetch(new Request("https://ensemble.example.com/api/bootstrap"), env);
  const visitorSid = extractCookieValue(getSetCookies(boot), "ens_sid");

  await worker.fetch(
    new Request("https://ensemble.example.com/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${visitorSid}` },
      body: JSON.stringify({ style_notes: "Visitor street minimal", budget: 220 }),
    }),
    env,
  );

  // Bind visitor conversationId
  const bindVisitor = await worker.fetch(
    new Request("https://ensemble.example.com/api/p2b/session", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${visitorSid}` },
      body: JSON.stringify({ conversation_id: "conv-visitor-01", public_key: "pub-visitor-01" }),
    }),
    env,
  );
  assert.equal(bindVisitor.status, 200);
  const bindVisitorJson = await bindVisitor.json();
  assert.equal(bindVisitorJson.ok, true);
  assert.equal(bindVisitorJson.owner, false);

  // remote_config for visitor conversation returns visitor brief (NOT owner's!) + live styling direction
  const visitorWebhook = await signP2bBody(secret, {}, { conversationId: "conv-visitor-01" });
  const rcVisitor = await worker.fetch(
    new Request("https://ensemble.example.com/api/p2b/tools/remote_config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(visitorWebhook),
    }),
    env,
  );
  assert.equal(rcVisitor.status, 200);
  const rcVisitorData = await rcVisitor.json();
  assert.ok(rcVisitorData.conversationContext.includes("Visitor street minimal"));
  assert.ok(rcVisitorData.conversationContext.includes("STYLING DIRECTION (LIVE)"));
  assert.ok(rcVisitorData.conversationContext.includes("Grill gently"));
  assert.ok(!rcVisitorData.conversationContext.includes(ownerProfile.style_notes));
  assert.ok(!rcVisitorData.conversationContext.includes("Owner Private Look"));

  // FAIL-CLOSED: unknown conversationId NEVER returns owner's measurements or board!
  const unknownWebhook = await signP2bBody(secret, {}, { conversationId: "conv-unknown-999" });
  const rcUnknown = await worker.fetch(
    new Request("https://ensemble.example.com/api/p2b/tools/remote_config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(unknownWebhook),
    }),
    env,
  );
  assert.equal(rcUnknown.status, 200);
  const rcUnknownData = await rcUnknown.json();
  assert.ok(!rcUnknownData.conversationContext.includes(ownerProfile.style_notes));
  assert.ok(!rcUnknownData.conversationContext.includes("Owner Private Look"));
  assert.ok(!rcUnknownData.conversationContext.includes(`"bust": ${ownerProfile.bust_cm}`));

  // Owner logs in and binds owner conversationId
  const loginRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/owner/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "test-owner-password-42" }),
    }),
    env,
  );
  assert.equal(loginRes.status, 200);
  const ownerCookie = extractCookieValue(getSetCookies(loginRes), "ens_owner");

  const bindOwner = await worker.fetch(
    new Request("https://ensemble.example.com/api/p2b/session", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_owner=${ownerCookie}` },
      body: JSON.stringify({ conversation_id: "conv-owner-01", public_key: "pub-owner-01" }),
    }),
    env,
  );
  assert.equal(bindOwner.status, 200);

  // Non-owner CANNOT overwrite owner's binding!
  const hijackAttempt = await worker.fetch(
    new Request("https://ensemble.example.com/api/p2b/session", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${visitorSid}` },
      body: JSON.stringify({ conversation_id: "conv-owner-01", public_key: "pub-owner-01" }),
    }),
    env,
  );
  assert.equal(hijackAttempt.status, 403);

  // Owner's bound conversationId returns owner's brief
  const ownerWebhook = await signP2bBody(secret, {}, { conversationId: "conv-owner-01" });
  const rcOwner = await worker.fetch(
    new Request("https://ensemble.example.com/api/p2b/tools/remote_config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(ownerWebhook),
    }),
    env,
  );
  assert.equal(rcOwner.status, 200);
  const rcOwnerData = await rcOwner.json();
  assert.ok(rcOwnerData.conversationContext.includes(ownerProfile.style_notes));
  assert.ok(rcOwnerData.conversationContext.includes("Owner Private Look"));

  // Tool mutation via p2b (update_profile) on visitor conv only mutates visitor scope
  const updateWebhook = await signP2bBody(
    secret,
    { budget: 333 },
    { conversationId: "conv-visitor-01" },
  );
  const updRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/p2b/tools/update_profile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updateWebhook),
    }),
    env,
  );
  assert.equal(updRes.status, 200);
  const ownerProfAfter = JSON.parse(env.DB.rows.get("profile").value);
  assert.equal(ownerProfAfter.budget, 450, "Owner budget must be untouched");
  const visitorProfAfter = JSON.parse(env.DB.rows.get(`u:${visitorSid}:profile`).value);
  assert.equal(visitorProfAfter.budget, 333);
});

test("(c) Owner login, logout, Basic Auth fallback, and owner render access", async () => {
  // 503 when APP_PASSWORD is not configured
  const unconfigured = await seedFixtureEnv({ appPassword: "" });
  const res503 = await worker.fetch(
    new Request("https://ensemble.example.com/api/owner/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "anything" }),
    }),
    unconfigured.env,
  );
  assert.equal(res503.status, 503);
  const bootUnconf = await worker.fetch(new Request("https://ensemble.example.com/api/bootstrap"), unconfigured.env);
  const bootUnconfJson = await bootUnconf.json();
  assert.equal(bootUnconfJson.owner, false);
  assert.equal(bootUnconfJson.owner_auth_configured, false);

  // Configured env
  const { env, ownerProfile, ownerRenderFile } = await seedFixtureEnv();

  // Wrong password -> 401
  const badLogin = await worker.fetch(
    new Request("https://ensemble.example.com/api/owner/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "wrong-password" }),
    }),
    env,
  );
  assert.equal(badLogin.status, 401);

  // Valid password -> 200 + ens_owner cookie + owner bootstrap payload
  const goodLogin = await worker.fetch(
    new Request("https://ensemble.example.com/api/owner/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "test-owner-password-42" }),
    }),
    env,
  );
  assert.equal(goodLogin.status, 200);
  const loginCookies = getSetCookies(goodLogin);
  const ownerHeader = loginCookies.find((c) => c.startsWith("ens_owner="));
  assert.ok(ownerHeader);
  assert.match(ownerHeader, /Max-Age=2592000/);
  assert.match(ownerHeader, /HttpOnly/);
  assert.match(ownerHeader, /SameSite=Lax/);
  assert.match(ownerHeader, /Secure/);

  const loginData = await goodLogin.json();
  assert.equal(loginData.ok, true);
  assert.equal(loginData.owner, true);
  assert.equal(loginData.profile.name, ownerProfile.name);
  assert.equal(loginData.wardrobe.count, 1);
  assert.equal(loginData.settings.has_key, true);
  assert.equal(loginData.settings.prompt2bot.bot_id, "bot_synthetic_999");

  const ownerToken = extractCookieValue(loginCookies, "ens_owner");

  // Owner can access existing render under unprefixed KV key
  const ownerMedia = await worker.fetch(
    new Request(`https://ensemble.example.com/media/${ownerRenderFile}`, {
      headers: { Cookie: `ens_owner=${ownerToken}` },
    }),
    env,
  );
  assert.equal(ownerMedia.status, 200);

  // Basic Auth fallback works as owner
  const basicAuth = "Basic " + btoa("owner:test-owner-password-42");
  const basicState = await worker.fetch(
    new Request("https://ensemble.example.com/api/state", {
      headers: { Authorization: basicAuth },
    }),
    env,
  );
  assert.equal(basicState.status, 200);
  const basicData = await basicState.json();
  assert.equal(basicData.owner, true);
  assert.equal(basicData.profile.name, ownerProfile.name);

  // Logout clears ens_owner cookie
  const logoutRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/owner/logout", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_owner=${ownerToken}` },
      body: "{}",
    }),
    env,
  );
  assert.equal(logoutRes.status, 200);
  const logoutData = await logoutRes.json();
  assert.equal(logoutData.ok, true);
  assert.equal(logoutData.owner, false);
  const clearHeader = getSetCookies(logoutRes).find((c) => c.startsWith("ens_owner="));
  assert.ok(clearHeader);
  assert.match(clearHeader, /Max-Age=0/);
});

test("(d) Visitor rate limits (render & chat), owner unlimited, and owner-only 403 guards", async () => {
  const { env, db, sampleItem } = await seedFixtureEnv();

  // Stub global fetch so Gemini render & OpenAI chat succeed cleanly without external calls
  const origFetch = globalThis.fetch;
  const fakePngBase64 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]).toString("base64");
  globalThis.fetch = async (url) => {
    const href = String(url);
    if (href.includes("synthetic.example/img.jpg")) {
      return new Response(new Uint8Array([255, 216, 255, 224]), {
        status: 200,
        headers: { "Content-Type": "image/jpeg" },
      });
    }
    if (href.includes(":generateContent")) {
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
    if (href.includes("/chat/completions")) {
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "Love that silhouette — what's the venue?" } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    throw new Error(`Unexpected external fetch in test: ${href}`);
  };

  try {
    const browserUA =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
    const boot = await worker.fetch(
      new Request("https://ensemble.example.com/api/bootstrap", {
        headers: { "User-Agent": browserUA },
      }),
      env,
    );
    const sid = extractCookieValue(getSetCookies(boot), "ens_sid");

    // Seed visitor wardrobe + outfit directly in visitor scope
    db.rows.set(`u:${sid}:wardrobe`, {
      value: JSON.stringify({ items: { [sampleItem.id]: sampleItem } }),
      updated_at: 1700000000,
    });
    db.rows.set(`u:${sid}:outfit`, {
      value: JSON.stringify({ item_ids: [sampleItem.id], title: "Visitor Look", updated_at: 1700000000 }),
      updated_at: 1700000000,
    });

    // Visitor blocked (403) on all owner-only mutations
    for (const route of [
      "/api/settings",
      "/api/settings/test",
      "/api/p2b/provision",
      "/api/p2b/refresh",
      "/api/p2b/disconnect",
      "/api/p2b/reset",
    ]) {
      const blocked = await worker.fetch(
        new Request(`https://ensemble.example.com${route}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
          body: "{}",
        }),
        env,
      );
      assert.equal(blocked.status, 403, `Expected 403 on ${route}`);
      const body = await blocked.json();
      assert.equal(body.error, "Owner sign-in required.");
    }

    // Visitor /api/render: 3 allowed (default free limit), 4th returns 429
    for (let i = 0; i < 3; i += 1) {
      const r = await worker.fetch(
        new Request("https://ensemble.example.com/api/render", {
          method: "POST",
          headers: { "Content-Type": "application/json", "User-Agent": browserUA, Cookie: `ens_sid=${sid}` },
          body: JSON.stringify({ force: true }),
        }),
        env,
      );
      assert.equal(r.status, 200, `Visitor render ${i + 1} should succeed`);
    }
    const r4 = await worker.fetch(
      new Request("https://ensemble.example.com/api/render", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
        body: JSON.stringify({ force: true }),
      }),
      env,
    );
    assert.equal(r4.status, 429);

    // Visitor render was stored under scoped KV key, leaving owner's render untouched
    const sig = await outfitSignature([sampleItem]);
    const file = `render-${sig.slice(0, 16)}.png`;
    assert.ok(env.CACHE.store.has(`render:u:${sid}:${file}`));
    assert.ok(env.CACHE.store.has(`render:${file}`));
    assert.equal(
      env.CACHE.store.get(`render:${file}`).value[4],
      1,
      "Owner render bytes must not be overwritten by visitor render",
    );

    // Owner /api/render: unlimited (6 calls all succeed)
    const basicAuth = "Basic " + btoa("owner:test-owner-password-42");
    for (let i = 0; i < 6; i += 1) {
      const r = await worker.fetch(
        new Request("https://ensemble.example.com/api/render", {
          method: "POST",
          headers: { "Content-Type": "application/json", "User-Agent": browserUA, Authorization: basicAuth },
          body: JSON.stringify({ force: true }),
        }),
        env,
      );
      assert.equal(r.status, 200, `Owner render ${i + 1} should succeed`);
    }

    // Visitor /api/chat: 25 allowed (default free limit), 26th returns 429
    for (let i = 0; i < 25; i += 1) {
      const c = await worker.fetch(
        new Request("https://ensemble.example.com/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
          body: JSON.stringify({ message: `Hello ${i + 1}` }),
        }),
        env,
      );
      assert.equal(c.status, 200, `Visitor chat ${i + 1} should succeed`);
    }
    const c26 = await worker.fetch(
      new Request("https://ensemble.example.com/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
        body: JSON.stringify({ message: "One too many" }),
      }),
      env,
    );
    assert.equal(c26.status, 429);

    // Save a look as visitor and verify extended GET /api/metrics
    const saveLook = await worker.fetch(
      new Request("https://ensemble.example.com/api/looks/save", {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": browserUA, Cookie: `ens_sid=${sid}` },
        body: JSON.stringify({ title: "Tel Aviv Night" }),
      }),
      env,
    );
    assert.equal(saveLook.status, 200);

    const metricsRes = await worker.fetch(new Request("https://ensemble.example.com/api/metrics"), env);
    assert.equal(metricsRes.status, 200);
    const metrics = await metricsRes.json();
    assert.equal(metrics.total_clicks, 0);
    assert.deepEqual(metrics.clicks_by_kind, {});
    assert.deepEqual(metrics.clicks_by_store, {});
    assert.deepEqual(metrics.clicks_by_day, {});
    assert.equal(metrics.unique_items_clicked, 0);
    assert.equal(metrics.last_click_at, 0);
    assert.equal(metrics.visitor_sessions_total, 1);
    assert.equal(metrics.looks_saved_total, 1);
    assert.equal(metrics.renders_total, 9); // 3 visitor + 6 owner
    assert.equal(metrics.stores_count, COUNTRIES.IL.stores.length);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("(e) Stylist prompts include gentle grilling, 2026 editorial craft, and smart store search", async () => {
  const { env } = await seedFixtureEnv();
  const staticText = p2b.staticPrompt();
  for (const needle of [
    "GRILL GENTLY",
    "2-4 sharp, conversational",
    "dress code",
    "weather/time of day",
    "surprise me",
    "1-2 targeted questions",
    "size_summary.has_measurements",
    "Fit & Sizes",
    "מידות והתאמה",
    "2026 TRENDY EDITORIAL POV",
    "wide-leg",
    "barrel-leg",
    "skinny jeans + long tunic",
    "Texture juxtaposition",
    "espresso brown",
    "oxblood/burgundy",
    "wrong shoe",
    "Tel Aviv",
    "active_stores",
    "STRICT STORE ENFORCEMENT",
    "STORE SEARCH CRAFT",
    "wide leg jeans",
    "oversized blazer",
    "satin slip skirt",
    "suede bag",
    "styling trick",
    "Translate every live trend check",
  ]) {
    assert.ok(staticText.includes(needle), `staticPrompt missing: ${needle}`);
  }
  // Static prompt must NOT hardcode store lists
  for (const forbidden of ["Edikted", "Motel Rocks", "Brandy Melville", "Terminal X", "Fashion Nova"]) {
    assert.ok(!staticText.includes(forbidden), `staticPrompt should not hardcode store: ${forbidden}`);
  }

  const ctx = await p2b.conversationContext(Object.assign(Object.create(env), { _scope: "u:test:", _isOwner: false }));
  for (const needle of [
    "STYLING DIRECTION (LIVE)",
    "Grill gently",
    "2-4 sharp, conversational",
    "dress code",
    "weather/time of day",
    "1-2 targeted questions",
    "size_summary.has_measurements",
    "Fit & Sizes",
    "מידות והתאמה",
    "2026 silhouette & proportion craft",
    "barrel-leg",
    "skinny jeans + long tunic",
    "espresso brown",
    "wrong shoe",
    "Tel Aviv",
    "Belle & Sue",
    "Terminal X",
    "Smart search craft",
    "wide leg jeans",
    "oversized blazer",
    "suede bag",
    "styling trick",
  ]) {
    assert.ok(ctx.includes(needle), `conversationContext missing: ${needle}`);
  }
  for (const usOnly of ["Edikted", "Motel Rocks", "Brandy Melville", "Allbirds", "Fashion Nova"]) {
    assert.ok(!ctx.includes(usOnly), `IL conversationContext must not list US-only store: ${usOnly}`);
  }

  const sys = await stylist.systemPrompt(
    Object.assign(Object.create(env), { _scope: "u:test:", _isOwner: false }),
    { country: "IL", currency: "ILS", budget: 300, gender: "female", fit: "regular" },
  );
  for (const needle of [
    "GRILL GENTLY",
    "2-4 sharp, conversational",
    "dress code",
    "weather/time of day",
    "1-2 targeted questions",
    "size_summary.has_measurements",
    "Fit & Sizes",
    "מידות והתאמה",
    "TRENDY EDITORIAL POV",
    "2026 TRENDY EDITORIAL POV",
    "barrel-leg",
    "skinny jeans + long tunic",
    "Texture juxtaposition",
    "espresso brown",
    "oxblood/burgundy",
    "wrong shoe",
    "Tel Aviv",
    "Belle & Sue",
    "Terminal X",
    "STORE SEARCH CRAFT",
    "wide leg jeans",
    "oversized blazer",
    "satin slip skirt",
    "suede bag",
    "styling trick",
  ]) {
    assert.ok(sys.includes(needle), `systemPrompt missing: ${needle}`);
  }
  for (const usOnly of ["Edikted", "Motel Rocks", "Brandy Melville", "Allbirds", "Fashion Nova"]) {
    assert.ok(!sys.includes(usOnly), `IL systemPrompt must not list US-only store: ${usOnly}`);
  }

  // Grill-first & male/female discovery rules across all prompt surfaces
  for (const [label, text] of [
    ["staticPrompt", staticText],
    ["conversationContext", ctx],
    ["systemPrompt", sys],
  ]) {
    assert.ok(text.includes("GRILL FIRST, GENERATE SECOND"), `${label} missing GRILL FIRST, GENERATE SECOND`);
    assert.ok(
      text.includes("DO NOT call search_products or set_outfit yet"),
      `${label} must forbid calling search_products/set_outfit before grilling`,
    );
    assert.ok(
      !text.includes("before or alongside pulling pieces"),
      `${label} must not allow pulling pieces alongside first-turn grilling`,
    );
    assert.ok(text.includes("male, female, or unisex/either"), `${label} must instruct asking male/female/unisex`);
  }

  // New unconfirmed guest starts with gender_confirmed: false -> prompts show unspecified + GENDER NOT YET SET
  const freshEnv = Object.assign(Object.create(env), { _scope: "u:fresh-gender:", _isOwner: false });
  const freshProfile = await store.loadProfile(freshEnv);
  assert.equal(freshProfile.gender, "neutral");
  assert.equal(freshProfile.gender_confirmed, false);

  const freshSys = await stylist.systemPrompt(freshEnv, freshProfile);
  assert.ok(freshSys.includes('"gender":"unspecified"'));
  assert.ok(freshSys.includes('"gender_confirmed":false'));
  assert.ok(freshSys.includes("GENDER NOT YET SET"));

  const freshCtx = await p2b.conversationContext(freshEnv);
  assert.ok(freshCtx.includes('"gender": "unspecified"'));
  assert.ok(freshCtx.includes('"gender_confirmed": false'));
  assert.ok(freshCtx.includes("GENDER NOT YET SET"));

  // Once stylist saves gender via update_profile, gender_confirmed flips to true and callout disappears
  const updateRes = await stylist.executeTool(freshEnv, "update_profile", { gender: "male" }, freshProfile);
  assert.equal(updateRes.ok, true);
  assert.equal(updateRes.gender, "male");
  assert.equal(updateRes.gender_confirmed, true);

  const confirmedProfile = await store.loadProfile(freshEnv);
  assert.equal(confirmedProfile.gender, "male");
  assert.equal(confirmedProfile.gender_confirmed, true);

  const confirmedSys = await stylist.systemPrompt(freshEnv, confirmedProfile);
  assert.ok(confirmedSys.includes('"gender":"male"'));
  assert.ok(confirmedSys.includes('"gender_confirmed":true'));
  assert.ok(!confirmedSys.includes("GENDER NOT YET SET"));

  const confirmedCtx = await p2b.conversationContext(freshEnv);
  assert.ok(confirmedCtx.includes('"gender": "male"'));
  assert.ok(confirmedCtx.includes('"gender_confirmed": true'));
  assert.ok(!confirmedCtx.includes("GENDER NOT YET SET"));
});

test("(f) p2b render_mannequin operates in scoped toolEnv and p2b session works with D1 fallback", async () => {
  const { env, db, sampleItem, ownerSettings } = await seedFixtureEnv();
  const secret = ownerSettings.prompt2bot.webhook_secret;

  const origFetch = globalThis.fetch;
  const fakePngBase64 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 9, 9, 9, 9]).toString("base64");
  globalThis.fetch = async (url) => {
    const href = String(url);
    if (href.includes("synthetic.example/img.jpg")) {
      return new Response(new Uint8Array([255, 216, 255, 224]), {
        status: 200,
        headers: { "Content-Type": "image/jpeg" },
      });
    }
    if (href.includes(":generateContent")) {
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
    throw new Error(`Unexpected fetch: ${href}`);
  };

  try {
    // Visitor session + board
    const boot = await worker.fetch(new Request("https://ensemble.example.com/api/bootstrap"), env);
    const sid = extractCookieValue(getSetCookies(boot), "ens_sid");
    db.rows.set(`u:${sid}:wardrobe`, {
      value: JSON.stringify({ items: { [sampleItem.id]: sampleItem } }),
      updated_at: 1700000000,
    });
    db.rows.set(`u:${sid}:outfit`, {
      value: JSON.stringify({ item_ids: [sampleItem.id], title: "P2B Visitor Look", updated_at: 1700000000 }),
      updated_at: 1700000000,
    });

    await worker.fetch(
      new Request("https://ensemble.example.com/api/p2b/session", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
        body: JSON.stringify({ conversation_id: "conv-render-v1" }),
      }),
      env,
    );

    const renderBody = await signP2bBody(secret, { force: true }, { conversationId: "conv-render-v1" });
    const renderRes = await worker.fetch(
      new Request("https://ensemble.example.com/api/p2b/tools/render_mannequin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(renderBody),
      }),
      env,
    );
    assert.equal(renderRes.status, 200);
    const renderData = await renderRes.json();
    assert.ok(renderData.render && renderData.render.file);
    assert.ok(env.CACHE.store.has(`render:u:${sid}:${renderData.render.file}`));
    assert.equal(
      env.CACHE.store.get(`render:${renderData.render.file}`).value[4],
      1,
      "Owner render in KV must remain untouched by p2b visitor render_mannequin",
    );

    // D1 fallback when CACHE is absent
    const envNoCache = { ...env, CACHE: undefined };
    const bindD1 = await worker.fetch(
      new Request("https://ensemble.example.com/api/p2b/session", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
        body: JSON.stringify({ conversation_id: "conv-d1-fallback" }),
      }),
      envNoCache,
    );
    assert.equal(bindD1.status, 200);
    assert.ok(db.rows.has("p2b:conv:conv-d1-fallback"));

    const d1RcBody = await signP2bBody(secret, {}, { conversationId: "conv-d1-fallback" });
    const d1Rc = await worker.fetch(
      new Request("https://ensemble.example.com/api/p2b/tools/remote_config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(d1RcBody),
      }),
      envNoCache,
    );
    assert.equal(d1Rc.status, 200);
    const d1RcData = await d1Rc.json();
    assert.ok(d1RcData.conversationContext.includes("P2B Visitor Look"));
    assert.ok(!d1RcData.conversationContext.includes("Owner Private Look"));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("vendors_removed is per-visitor scoped and Terminal X / shopify_html stores can be removed and re-added", async () => {
  const { env, db } = await seedFixtureEnv();

  // Visitor A bootstraps and sees all 15 IL stores including Terminal X and Fox
  const bootA = await worker.fetch(new Request("https://ensemble.example.com/api/bootstrap"), env);
  const sidA = extractCookieValue(getSetCookies(bootA), "ens_sid");
  const dataA = await bootA.json();
  assert.equal(dataA.vendors.length, 15);
  assert.ok(dataA.vendors.some((v) => v.domain === "www.terminalx.com"));
  assert.ok(dataA.vendors.some((v) => v.domain === "fox.co.il"));

  // Visitor A removes Terminal X and Fox
  const remTx = await worker.fetch(
    new Request("https://ensemble.example.com/api/vendors/remove", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sidA}` },
      body: JSON.stringify({ domain: "www.terminalx.com" }),
    }),
    env,
  );
  assert.equal(remTx.status, 200);
  const remTxData = await remTx.json();
  assert.equal(remTxData.vendors.length, 14);
  assert.ok(!remTxData.vendors.some((v) => v.domain === "www.terminalx.com"));

  const remFox = await worker.fetch(
    new Request("https://ensemble.example.com/api/vendors/remove", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sidA}` },
      body: JSON.stringify({ domain: "fox.co.il" }),
    }),
    env,
  );
  assert.equal(remFox.status, 200);
  assert.equal((await remFox.json()).vendors.length, 13);

  // Scoped key check: vendors_removed is stored under u:<sidA>:vendors_removed, NEVER bare vendors_removed
  assert.ok(db.rows.has(`u:${sidA}:vendors_removed`));
  assert.ok(!db.rows.has("vendors_removed"));

  // Visitor B still sees all 15 IL stores
  const bootB = await worker.fetch(new Request("https://ensemble.example.com/api/bootstrap"), env);
  const dataB = await bootB.json();
  assert.equal(dataB.vendors.length, 15);
  assert.ok(dataB.vendors.some((v) => v.domain === "www.terminalx.com"));
  assert.ok(dataB.vendors.some((v) => v.domain === "fox.co.il"));

  // Owner still sees all 15 IL stores
  const login = await worker.fetch(
    new Request("https://ensemble.example.com/api/owner/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "test-owner-password-42" }),
    }),
    env,
  );
  const ownerData = await login.json();
  assert.equal(ownerData.vendors.length, 15);
  assert.ok(ownerData.vendors.some((v) => v.domain === "www.terminalx.com"));

  // Visitor A re-adds Terminal X (without www.) and Fox without network probing
  const addTx = await worker.fetch(
    new Request("https://ensemble.example.com/api/vendors/add", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sidA}` },
      body: JSON.stringify({ domain: "terminalx.com" }),
    }),
    env,
  );
  assert.equal(addTx.status, 200);
  const addTxData = await addTx.json();
  assert.equal(addTxData.vendors.length, 14);
  assert.ok(addTxData.vendors.some((v) => v.domain === "www.terminalx.com"));

  const addFox = await worker.fetch(
    new Request("https://ensemble.example.com/api/vendors/add", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sidA}` },
      body: JSON.stringify({ domain: "fox.co.il" }),
    }),
    env,
  );
  assert.equal(addFox.status, 200);
  assert.equal((await addFox.json()).vendors.length, 15);

  // Metrics reports stores_count === 15
  const metrics = await (await worker.fetch(new Request("https://ensemble.example.com/api/metrics"), env)).json();
  assert.equal(metrics.stores_count, 15);
});

test("first-time Israeli visitor /api/search returns native ILS prices, while explicit USD preference converts to USD", async () => {
  const { env } = await seedFixtureEnv();

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const href = String(url);
    if (href.includes("open.er-api.com/v6/latest/USD")) {
      return new Response(
        JSON.stringify({
          rates: { USD: 1, ILS: 3.7, EUR: 0.92, GBP: 0.79, CAD: 1.38, AUD: 1.52 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (href.includes("sacksfashion.com/search/suggest.json")) {
      return new Response(
        JSON.stringify({
          resources: {
            results: {
              products: [
                {
                  handle: "synthetic-linen-blazer",
                  title: "Synthetic Linen Blazer",
                  price: "370.00",
                  type: "jacket",
                  tags: ["linen", "blazer"],
                  featured_image: { url: "https://sacksfashion.com/cdn/synthetic-blazer.jpg" },
                },
              ],
            },
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    throw new Error(`Unexpected external fetch in search test: ${href}`);
  };

  try {
    // First-time visitor (no saved profile row in D1) gets default IL / ILS / 500
    const boot = await worker.fetch(new Request("https://ensemble.example.com/api/bootstrap"), env);
    assert.equal(boot.status, 200);
    const sid = extractCookieValue(getSetCookies(boot), "ens_sid");
    const bootData = await boot.json();
    assert.equal(bootData.profile.country, "IL");
    assert.equal(bootData.profile.currency, "ILS");
    assert.equal(bootData.profile.budget, 500);
    assert.equal(bootData.outfit.currency, "ILS");
    assert.equal(bootData.saved.currency, "ILS");

    // Searching an Israeli ILS store returns unconverted ILS price
    const ilsSearchRes = await worker.fetch(
      new Request("https://ensemble.example.com/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
        body: JSON.stringify({ query: "linen blazer", vendor: "sacksfashion.com", limit: 5 }),
      }),
      env,
    );
    assert.equal(ilsSearchRes.status, 200);
    const ilsSearch = await ilsSearchRes.json();
    assert.equal(ilsSearch.results.length, 1);
    assert.equal(ilsSearch.results[0].currency, "ILS");
    assert.equal(ilsSearch.results[0].price, 370);

    // Switching explicitly to USD converts both profile budget and search prices to USD
    const prefRes = await worker.fetch(
      new Request("https://ensemble.example.com/api/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
        body: JSON.stringify({ currency: "USD" }),
      }),
      env,
    );
    assert.equal(prefRes.status, 200);
    const prefData = await prefRes.json();
    assert.equal(prefData.profile.currency, "USD");
    assert.equal(prefData.outfit.currency, "USD");
    assert.equal(prefData.saved.currency, "USD");
    assert.equal(prefData.profile.budget, Math.round(500 / 3.7));

    const usdSearchRes = await worker.fetch(
      new Request("https://ensemble.example.com/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
        body: JSON.stringify({ query: "linen blazer", vendor: "sacksfashion.com", limit: 5 }),
      }),
      env,
    );
    assert.equal(usdSearchRes.status, 200);
    const usdSearch = await usdSearchRes.json();
    assert.equal(usdSearch.results.length, 1);
    assert.equal(usdSearch.results[0].currency, "USD");
    assert.equal(usdSearch.results[0].price, 100);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("mobile stylist chat composer layout invariants (no 100vh clipping behind mobilenav)", () => {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(__dirname, "..");
  const html = fs.readFileSync(path.join(repoRoot, "app/index.html"), "utf8");
  const css = fs.readFileSync(path.join(repoRoot, "app/css/styles.css"), "utf8");

  // Viewport meta enables dynamic keyboard resize and safe-area cover
  const viewportMatch = html.match(/<meta\s+name="viewport"\s+content="([^"]+)"/i);
  assert.ok(viewportMatch, "viewport meta tag should exist");
  assert.match(viewportMatch[1], /viewport-fit=cover/);
  assert.match(viewportMatch[1], /interactive-widget=resizes-content/);

  // #composer and #chat-input live inside #view-stylist, and .mobilenav follows .workspace
  const stylistStart = html.indexOf('id="view-stylist"');
  const wardrobeStart = html.indexOf('id="view-wardrobe"');
  assert.ok(stylistStart > -1 && wardrobeStart > stylistStart, "#view-stylist precedes #view-wardrobe");
  const stylistSection = html.slice(stylistStart, wardrobeStart);
  assert.match(stylistSection, /<form[^>]+id="composer"/);
  assert.match(stylistSection, /<textarea[^>]+id="chat-input"/);
  const workspaceClose = html.indexOf("</main>");
  const mobileNavStart = html.indexOf('<nav class="mobilenav"');
  assert.ok(workspaceClose > -1 && mobileNavStart > workspaceClose, ".mobilenav follows </main>");

  // Helper to extract a single top-level or scoped CSS rule block
  const extractRule = (source, selectorRegex) => {
    const match = source.match(new RegExp(`${selectorRegex}\\s*\\{([^}]*)\\}`));
    return match ? match[1] : "";
  };

  // body is a 100dvh flex column; masthead doesn't shrink; workspace flexes with no 100vh math
  const bodyRule = extractRule(css, "\\nbody");
  assert.match(bodyRule, /height:\s*100dvh/);
  assert.match(bodyRule, /display:\s*flex/);
  assert.match(bodyRule, /flex-direction:\s*column/);

  const mastheadRule = extractRule(css, "\\.masthead");
  assert.match(mastheadRule, /flex-shrink:\s*0/);

  const workspaceRule = extractRule(css, "\\.workspace");
  assert.match(workspaceRule, /flex:\s*1\s+1\s+auto/);
  assert.match(workspaceRule, /min-height:\s*0/);
  assert.doesNotMatch(workspaceRule, /100vh/);

  // Chat scroll shrinks cleanly while composer and footer stay pinned
  const chatScrollRule = extractRule(css, "\\.chat-scroll");
  assert.match(chatScrollRule, /min-height:\s*0/);

  const composerRule = extractRule(css, "\\.composer");
  assert.match(composerRule, /flex-shrink:\s*0/);

  const composerFootRule = extractRule(css, "\\.composer__foot");
  assert.match(composerFootRule, /flex-shrink:\s*0/);

  // Mobile media query keeps workspace flex-sized (no 100vh) and mobilenav in-flow with safe area
  const mobileStart = css.indexOf("@media (max-width: 880px)");
  const smallMobileStart = css.indexOf("@media (max-width: 560px)");
  assert.ok(mobileStart > -1 && smallMobileStart > mobileStart, "mobile @media (max-width: 880px) block exists");
  const mobileCss = css.slice(mobileStart, smallMobileStart);

  const mobileWorkspaceRule = extractRule(mobileCss, "\\.workspace");
  assert.match(mobileWorkspaceRule, /flex:\s*1\s+1\s+auto/);
  assert.match(mobileWorkspaceRule, /min-height:\s*0/);
  assert.doesNotMatch(mobileWorkspaceRule, /100vh/);

  const mobileNavRule = extractRule(mobileCss, "\\n\\s*\\.mobilenav");
  assert.match(mobileNavRule, /position:\s*static/);
  assert.match(mobileNavRule, /flex-shrink:\s*0/);
  assert.match(mobileNavRule, /padding-bottom:\s*env\(safe-area-inset-bottom\)/);
  assert.doesNotMatch(mobileNavRule, /position:\s*fixed/);

  const mobileTextareaRule = extractRule(mobileCss, "\\.composer textarea");
  assert.match(mobileTextareaRule, /font-size:\s*16px/);
});

test("Android mobile fit & layout safeguards (header overflow, keyboard-open, modal scroll, tour visualViewport)", () => {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(__dirname, "..");
  const css = fs.readFileSync(path.join(repoRoot, "app/css/styles.css"), "utf8");
  const chatJs = fs.readFileSync(path.join(repoRoot, "app/js/chat.js"), "utf8");
  const domJs = fs.readFileSync(path.join(repoRoot, "app/js/dom.js"), "utf8");
  const tourJs = fs.readFileSync(path.join(repoRoot, "app/js/tour.js"), "utf8");

  const extractRule = (source, selectorRegex) => {
    const match = source.match(new RegExp(`${selectorRegex}\\s*\\{([^}]*)\\}`));
    return match ? match[1] : "";
  };

  // 1. Header overflow safeguards at <=560px, <=440px, <=380px (LTR & RTL)
  const smallMobileIdx = css.indexOf("@media (max-width: 560px)");
  assert.ok(smallMobileIdx > -1, "@media (max-width: 560px) exists");
  const smallMobileSlice = css.slice(smallMobileIdx, smallMobileIdx + 1200);
  assert.match(smallMobileSlice, /\.masthead__tools\s+\.pro-chip\s*\{\s*display:\s*none;\s*\}/);
  assert.match(css, /@media\s*\(max-width:\s*440px\)/);
  assert.match(css, /@media\s*\(max-width:\s*380px\)/);
  assert.match(css, /\[dir="rtl"\]\s+\.masthead__tools\s+\.pro-chip\s*\{\s*display:\s*none;\s*\}/);

  // 2. Android soft keyboard & visualViewport handling
  assert.match(css, /body\.keyboard-open\s+\.mobilenav[\s\S]*?display:\s*none;/);
  assert.match(chatJs, /visualViewport/);
  assert.match(chatJs, /keyboard-open/);
  assert.match(chatJs, /0\.78/);
  assert.match(chatJs, /pointer:\s*coarse/);
  assert.match(chatJs, /if\s*\(!isCoarseOrMobile\(\)\)/);

  // 3. Modals on Android: modal__head & modal__foot flex-shrink: 0, skip auto-focusing text inputs on touch mobile
  const modalHeadRule = extractRule(css, "\\.modal__head");
  assert.match(modalHeadRule, /flex-shrink:\s*0/);
  const modalFootRule = extractRule(css, "\\.modal__foot");
  assert.match(modalFootRule, /flex-shrink:\s*0/);
  assert.match(domJs, /pointer:\s*coarse/);
  assert.match(domJs, /innerWidth\s*<=\s*880/);

  // 4. Tour popover on Android: visualViewport dimensions + resize/scroll + max-height
  assert.match(tourJs, /window\.visualViewport/);
  assert.match(tourJs, /addEventListener\("resize",\s*schedulePosition\)/);
  assert.match(tourJs, /addEventListener\("scroll",\s*schedulePosition\)/);
  const tourCardRule = extractRule(css, "\\.tour-card");
  assert.match(tourCardRule, /max-height:\s*calc\(100dvh\s*-\s*32px\)/);
  assert.match(tourCardRule, /overflow-y:\s*auto/);
});
