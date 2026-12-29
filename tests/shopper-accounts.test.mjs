import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import worker from "../worker/index.js";
import {
  b64encode,
  hashPassword,
  hmacHex,
  randomToken,
  sha256Hex,
  verifyPassword,
} from "../worker/crypto.js";
import * as p2b from "../worker/prompt2bot.js";
import { outfitSignature, setShopperTier } from "../worker/store.js";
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
  db.rows.set("settings", {
    value: JSON.stringify({
      provider: "openai",
      model: "gpt-4.1-mini",
      prompt2bot: {
        enabled: true,
        api_token: "p2b_synth_token",
        bot_id: "bot_synth_1",
        public_id: "ensemble_public_bot",
        bot_name: "Ensemble",
        base_url: "https://ensemble.example.com",
        webhook_secret: "whsec_acct_test_123",
      },
    }),
    updated_at: 1700000000,
  });
  return {
    env: {
      DB: db,
      CACHE: kv,
      APP_PASSWORD: "owner-secret-password-99",
      APP_SECRET: "app-secret-key-99",
      ...extra,
    },
    db,
    kv,
  };
}

function makeSampleItem(suffix = "001") {
  return {
    id: `synth:acct-${suffix}`,
    title: `Synthetic Jacket ${suffix}`,
    vendor: "Synthetic Studio",
    domain: "synthetic.example",
    url: `https://synthetic.example/products/jacket-${suffix}`,
    image: `/api/image?u=https%3A%2F%2Fsynthetic.example%2Fj-${suffix}.jpg`,
    remote_image: `https://synthetic.example/j-${suffix}.jpg`,
    price: 220,
    currency: "ILS",
    category: "outerwear",
    sizes: ["S", "M", "L"],
    colors: [{ name: "espresso" }],
    material: ["cotton"],
    added_at: 1700000000,
    price_checked_at: Date.now(),
  };
}

function b64urlEncodeBytes(bytes) {
  return b64encode(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function b64urlEncodeJson(obj) {
  return b64urlEncodeBytes(new TextEncoder().encode(JSON.stringify(obj)));
}

test("1. PBKDF2-SHA256 password hashing/verification, sha256Hex, and randomToken", async () => {
  const h1 = await hashPassword("correct-horse-battery-staple");
  const h2 = await hashPassword("correct-horse-battery-staple");
  assert.match(h1, /^pbkdf2_sha256\$100000\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
  assert.notEqual(h1, h2, "Each hash must use a fresh random 16-byte salt");

  assert.equal(await verifyPassword("correct-horse-battery-staple", h1), true);
  assert.equal(await verifyPassword("correct-horse-battery-staple", h2), true);
  assert.equal(await verifyPassword("wrong-password", h1), false);
  assert.equal(await verifyPassword("", h1), false);
  assert.equal(await verifyPassword("correct-horse-battery-staple", "malformed$hash"), false);

  const digest = await sha256Hex("hello");
  assert.equal(digest, "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824");
  const tok = randomToken(32);
  assert.match(tok, /^[a-f0-9]{64}$/);
});

test("2. Register, duplicate 409, login, wrong password 401, /api/auth/me, logout leaves ens_owner intact", async () => {
  const { env, db } = createEnv();

  // Guest /api/auth/me returns { user: null }
  const meGuest = await worker.fetch(new Request("https://ensemble.example.com/api/auth/me"), env);
  assert.equal(meGuest.status, 200);
  assert.deepEqual(await meGuest.json(), { user: null });

  // Validation: bad email -> 400; short password -> 400
  const badEmail = await worker.fetch(
    new Request("https://ensemble.example.com/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "invalid", password: "password123" }),
    }),
    env,
  );
  assert.equal(badEmail.status, 400);

  const shortPw = await worker.fetch(
    new Request("https://ensemble.example.com/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "shopper@example.com", password: "short" }),
    }),
    env,
  );
  assert.equal(shortPw.status, 400);

  // Successful registration sets HttpOnly Secure SameSite=Lax ens_user cookie and never exposes password_hash
  const regRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "Shopper@Example.com",
        password: "strong-password-123",
        name: "Noa Levi",
      }),
    }),
    env,
  );
  assert.equal(regRes.status, 200);
  const regCookies = getSetCookies(regRes);
  const userCookieHeader = regCookies.find((c) => c.startsWith("ens_user="));
  assert.ok(userCookieHeader, "ens_user cookie should be issued");
  assert.match(userCookieHeader, /HttpOnly/);
  assert.match(userCookieHeader, /SameSite=Lax/);
  assert.match(userCookieHeader, /Path=\//);
  assert.match(userCookieHeader, /Max-Age=2592000/);
  assert.match(userCookieHeader, /Secure/);
  const userToken = extractCookieValue(regCookies, "ens_user");
  const regBody = await regRes.json();
  assert.equal(regBody.ok, true);
  assert.equal(regBody.user.email, "shopper@example.com");
  assert.equal(regBody.user.name, "Noa Levi");
  assert.equal(regBody.user.provider, "email");
  assert.equal("password_hash" in regBody.user, false);

  // Duplicate email (case-insensitive) -> 409
  const dupRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "SHOPPER@example.com", password: "another-password-123" }),
    }),
    env,
  );
  assert.equal(dupRes.status, 409);

  // GET /api/auth/me with ens_user returns sanitized user (never password_hash)
  const meAuthed = await worker.fetch(
    new Request("https://ensemble.example.com/api/auth/me", {
      headers: { Cookie: `ens_user=${userToken}` },
    }),
    env,
  );
  assert.equal(meAuthed.status, 200);
  const meData = await meAuthed.json();
  assert.equal(meData.user.id, regBody.user.id);
  assert.equal(meData.user.email, "shopper@example.com");
  assert.equal("password_hash" in meData.user, false);

  // Wrong password login -> 401
  const badLogin = await worker.fetch(
    new Request("https://ensemble.example.com/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "shopper@example.com", password: "wrong-password-123" }),
    }),
    env,
  );
  assert.equal(badLogin.status, 401);

  // Valid login -> 200 + fresh session token
  const goodLogin = await worker.fetch(
    new Request("https://ensemble.example.com/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "shopper@example.com", password: "strong-password-123" }),
    }),
    env,
  );
  assert.equal(goodLogin.status, 200);
  const loginToken = extractCookieValue(getSetCookies(goodLogin), "ens_user");
  assert.notEqual(loginToken, userToken);

  // Owner cookie takes precedence over ens_user, and /api/auth/logout NEVER clears ens_owner
  const ownerLogin = await worker.fetch(
    new Request("https://ensemble.example.com/api/owner/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "owner-secret-password-99" }),
    }),
    env,
  );
  assert.equal(ownerLogin.status, 200);
  const ownerCookie = extractCookieValue(getSetCookies(ownerLogin), "ens_owner");

  const combinedState = await worker.fetch(
    new Request("https://ensemble.example.com/api/state", {
      headers: { Cookie: `ens_owner=${ownerCookie}; ens_user=${loginToken}` },
    }),
    env,
  );
  const combinedData = await combinedState.json();
  assert.equal(combinedData.owner, true, "Owner session must take precedence over ens_user");
  assert.equal(combinedData.user, null);

  const logoutRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/auth/logout", {
      method: "POST",
      headers: { Cookie: `ens_owner=${ownerCookie}; ens_user=${loginToken}` },
    }),
    env,
  );
  assert.equal(logoutRes.status, 200);
  const logoutCookies = getSetCookies(logoutRes);
  assert.ok(logoutCookies.some((c) => c.startsWith("ens_user=;") && c.includes("Max-Age=0")));
  assert.ok(!logoutCookies.some((c) => c.startsWith("ens_owner=")), "Logout must leave ens_owner untouched");

  // Revoked token no longer authenticates
  const meAfterLogout = await worker.fetch(
    new Request("https://ensemble.example.com/api/auth/me", {
      headers: { Cookie: `ens_user=${loginToken}` },
    }),
    env,
  );
  assert.deepEqual(await meAfterLogout.json(), { user: null });

  // Owner cookie still works independently!
  const ownerStillActive = await worker.fetch(
    new Request("https://ensemble.example.com/api/state", {
      headers: { Cookie: `ens_owner=${ownerCookie}` },
    }),
    env,
  );
  assert.equal((await ownerStillActive.json()).owner, true);

  // Verify auth:stats recorded 1 account and /api/metrics exposes counts with ZERO PII
  const metricsRes = await worker.fetch(new Request("https://ensemble.example.com/api/metrics"), env);
  const metricsText = await metricsRes.text();
  assert.ok(!metricsText.includes("shopper@example.com"));
  assert.ok(!metricsText.includes("Noa Levi"));
  assert.ok(!metricsText.includes("pbkdf2_sha256"));
  const metrics = JSON.parse(metricsText);
  const today = new Date().toISOString().slice(0, 10);
  assert.equal(metrics.accounts_total, 1);
  assert.equal(metrics.accounts_by_day[today], 1);
  assert.ok(db.rows.has(`auth:user:${regBody.user.id}`));
});

test("3. Guest-to-account migration (profile, board, saved, looks, renders + CACHE PNG) & strict account isolation", async () => {
  const { env, db, kv } = createEnv();

  // Guest builds a profile, wardrobe, outfit, saved list, saved look, and cached mannequin render
  const boot = await worker.fetch(new Request("https://ensemble.example.com/api/bootstrap"), env);
  const sid = extractCookieValue(getSetCookies(boot), "ens_sid");

  const itemA = makeSampleItem("mig1");
  const itemB = makeSampleItem("mig2");
  const sig = await outfitSignature([itemA]);
  const renderFile = `render-${sig.slice(0, 16)}.png`;
  const renderBytes = new Uint8Array([137, 80, 78, 71, 9, 8, 7, 6]);

  await worker.fetch(
    new Request("https://ensemble.example.com/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
      body: JSON.stringify({ budget: 720, fit: "relaxed", onboarding_completed: true }),
    }),
    env,
  );
  // Seed guest scoped docs + KV render image
  db.rows.set(`u:${sid}:wardrobe`, {
    value: JSON.stringify({ items: { [itemA.id]: itemA } }),
    updated_at: 1700000000,
  });
  db.rows.set(`u:${sid}:outfit`, {
    value: JSON.stringify({ item_ids: [itemA.id], title: "Tel Aviv Evening", updated_at: 1700000000 }),
    updated_at: 1700000000,
  });
  db.rows.set(`u:${sid}:saved`, {
    value: JSON.stringify({ item_ids: [itemA.id], updated_at: 1700000000 }),
    updated_at: 1700000000,
  });
  db.rows.set(`u:${sid}:looks`, {
    value: JSON.stringify({
      looks: [{ id: "lk_guest_1", title: "Tel Aviv Evening", item_ids: [itemA.id], created_at: 1700000000, updated_at: 1700000000 }],
    }),
    updated_at: 1700000000,
  });
  db.rows.set(`u:${sid}:renders`, {
    value: JSON.stringify({
      [sig]: {
        file: renderFile,
        url: `/media/${renderFile}?v=1700000000`,
        provider: "gemini",
        model: "gemini-3.1-flash-image",
        pieces: [itemA.id],
        created_at: 1700000000,
      },
    }),
    updated_at: 1700000000,
  });
  await kv.put(`render:u:${sid}:${renderFile}`, renderBytes, {
    metadata: { contentType: "image/png" },
  });

  // Register Account 1 while carrying ens_sid -> migrates all guest state & CACHE PNG!
  const reg1 = await worker.fetch(
    new Request("https://ensemble.example.com/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
      body: JSON.stringify({ email: "acct1@example.com", password: "password1234", name: "Maya" }),
    }),
    env,
  );
  assert.equal(reg1.status, 200);
  const cookie1 = extractCookieValue(getSetCookies(reg1), "ens_user");
  const { user: user1 } = await reg1.json();

  // Verify migrated state on Account 1 WITHOUT ens_sid cookie (simulating a brand-new device!)
  const boot1 = await worker.fetch(
    new Request("https://ensemble.example.com/api/bootstrap", {
      headers: { Cookie: `ens_user=${cookie1}` },
    }),
    env,
  );
  const data1 = await boot1.json();
  assert.equal(data1.user.email, "acct1@example.com");
  assert.equal(data1.profile.budget, 720);
  assert.equal(data1.profile.fit, "relaxed");
  assert.equal(data1.wardrobe.count, 1);
  assert.equal(data1.outfit.title, "Tel Aviv Evening");
  assert.deepEqual(data1.outfit.item_ids, [itemA.id]);
  assert.deepEqual(data1.saved.item_ids, [itemA.id]);
  assert.equal(data1.looks.count, 1);
  assert.equal(data1.outfit.render.file, renderFile);

  // Migrated mannequin PNG is served under Account 1's scope!
  const renderRes1 = await worker.fetch(
    new Request(`https://ensemble.example.com/media/${renderFile}`, {
      headers: { Cookie: `ens_user=${cookie1}` },
    }),
    env,
  );
  assert.equal(renderRes1.status, 200);
  assert.deepEqual(new Uint8Array(await renderRes1.arrayBuffer()), renderBytes);
  assert.ok(kv.store.has(`render:acct:${user1.id}:${renderFile}`));

  // Merge check: a second guest session adds itemB & upgrades to Pro, then logs into Account 1 -> merges cleanly!
  const bootGuest2 = await worker.fetch(new Request("https://ensemble.example.com/api/bootstrap"), env);
  const sid2 = extractCookieValue(getSetCookies(bootGuest2), "ens_sid");
  const guest2Env = Object.assign(Object.create(env), { _scope: `u:${sid2}:`, _isOwner: false, _sid: sid2 });
  await setShopperTier(guest2Env, "pro");
  db.rows.set(`u:${sid2}:wardrobe`, {
    value: JSON.stringify({ items: { [itemA.id]: itemA, [itemB.id]: itemB } }),
    updated_at: 1700000100,
  });
  db.rows.set(`u:${sid2}:saved`, {
    value: JSON.stringify({ item_ids: [itemA.id, itemB.id], updated_at: 1700000100 }),
    updated_at: 1700000100,
  });

  const loginMerge = await worker.fetch(
    new Request("https://ensemble.example.com/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid2}` },
      body: JSON.stringify({ email: "acct1@example.com", password: "password1234" }),
    }),
    env,
  );
  assert.equal(loginMerge.status, 200);
  const cookie1Merged = extractCookieValue(getSetCookies(loginMerge), "ens_user");
  const mergedState = await (
    await worker.fetch(
      new Request("https://ensemble.example.com/api/state", {
        headers: { Cookie: `ens_user=${cookie1Merged}` },
      }),
      env,
    )
  ).json();
  assert.equal(mergedState.wardrobe.count, 2, "Merged wardrobe should contain both deduplicated items");
  assert.deepEqual(mergedState.saved.item_ids.sort(), [itemA.id, itemB.id].sort());
  assert.equal(mergedState.profile.tier, "pro", "Pro tier from either guest or account must be preserved");
  assert.equal(mergedState.profile.budget, 720, "Existing account profile fields must be preserved");

  // Strict isolation: Account 2 sees ZERO of Account 1's data or renders!
  const reg2 = await worker.fetch(
    new Request("https://ensemble.example.com/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "acct2@example.com", password: "password1234" }),
    }),
    env,
  );
  assert.equal(reg2.status, 200);
  const cookie2 = extractCookieValue(getSetCookies(reg2), "ens_user");
  const data2 = await (
    await worker.fetch(
      new Request("https://ensemble.example.com/api/bootstrap", {
        headers: { Cookie: `ens_user=${cookie2}` },
      }),
      env,
    )
  ).json();
  assert.equal(data2.user.email, "acct2@example.com");
  assert.equal(data2.wardrobe.count, 0);
  assert.equal(data2.outfit.items.length, 0);
  assert.equal(data2.saved.count, 0);
  assert.equal(data2.looks.count, 0);
  assert.equal(data2.profile.tier, "free");

  const renderRes2 = await worker.fetch(
    new Request(`https://ensemble.example.com/media/${renderFile}`, {
      headers: { Cookie: `ens_user=${cookie2}` },
    }),
    env,
  );
  assert.equal(renderRes2.status, 404, "Account 2 must NOT access Account 1's mannequin render");
});

test("4. prompt2bot bindSession & resolveSessionScope accept acct:<id>: and reject invalid scopes", async () => {
  const { env, kv } = createEnv();

  // Register shopper and bind a prompt2bot conversation
  const reg = await worker.fetch(
    new Request("https://ensemble.example.com/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "p2b.shopper@example.com", password: "password1234" }),
    }),
    env,
  );
  const userCookie = extractCookieValue(getSetCookies(reg), "ens_user");
  const { user } = await reg.json();

  // Save a custom budget on the account
  await worker.fetch(
    new Request("https://ensemble.example.com/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_user=${userCookie}` },
      body: JSON.stringify({ budget: 890 }),
    }),
    env,
  );

  // Bind p2b session via HTTP endpoint
  const bindRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/p2b/session", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_user=${userCookie}` },
      body: JSON.stringify({ conversation_id: "conv_acct_1", public_key: "pk_acct_1" }),
    }),
    env,
  );
  assert.equal(bindRes.status, 200);

  const resolved = await p2b.resolveSessionScope(env, { conversationId: "conv_acct_1" });
  assert.equal(resolved.matched, true);
  assert.equal(resolved.isOwner, false);
  assert.equal(resolved.scope, `acct:${user.id}:`);
  assert.equal(resolved.sid, `acct_${user.id}`);

  // Signed remote_config tool webhook reads Account's scoped budget (890)!
  const payload = { params: {}, meta: { timestamp: Date.now(), conversationId: "conv_acct_1" } };
  const signature = await hmacHex("whsec_acct_test_123", JSON.stringify(payload));
  const rcRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/p2b/tools/remote_config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ payload, signature }),
    }),
    env,
  );
  assert.equal(rcRes.status, 200);
  const rcData = await rcRes.json();
  assert.match(rcData.conversationContext, /"budget_per_outfit": 890/);

  // Poisoned / invalid scopes still fail closed (never resolve to owner "")
  for (const badScope of ["", "owner:", "admin:123:", "acct:a:b:", "acct::"]) {
    await kv.put(
      `p2b:conv:bad_${badScope}`,
      JSON.stringify({ scope: badScope, owner: false, sid: "evil" }),
    );
    const badResolved = await p2b.resolveSessionScope(env, { conversationId: `bad_${badScope}` });
    assert.equal(badResolved.matched, false, `Invalid scope "${badScope}" must fail closed`);
    assert.equal(badResolved.isOwner, false);
    assert.match(badResolved.scope, /^u:p2b_[a-f0-9]{16}:$/);
  }
});

test("5. POST /api/auth/google returns 503 when unconfigured, and verifies RS256 Google ID tokens via JWKS when configured", async () => {
  // Unconfigured -> 503
  const { env: noGoogleEnv } = createEnv();
  const unconfigured = await worker.fetch(
    new Request("https://ensemble.example.com/api/auth/google", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ credential: "a.b.c" }),
    }),
    noGoogleEnv,
  );
  assert.equal(unconfigured.status, 503);

  // Configured -> generate real RSA-2048 RS256 keypair, sign JWT, mock JWKS fetch
  const clientId = "1234567890-synth.apps.googleusercontent.com";
  const { env, kv } = createEnv({ GOOGLE_CLIENT_ID: clientId });
  const keyPair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const pubJwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
  pubJwk.kid = "synth-google-kid-1";
  pubJwk.use = "sig";
  pubJwk.alg = "RS256";

  async function signJwt(claims, headerOverride = {}) {
    const header = { alg: "RS256", typ: "JWT", kid: "synth-google-kid-1", ...headerOverride };
    const h = b64urlEncodeJson(header);
    const p = b64urlEncodeJson(claims);
    const sig = await crypto.subtle.sign(
      { name: "RSASSA-PKCS1-v1_5" },
      keyPair.privateKey,
      new TextEncoder().encode(`${h}.${p}`),
    );
    return `${h}.${p}.${b64urlEncodeBytes(new Uint8Array(sig))}`;
  }

  let jwksFetches = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).startsWith("https://www.googleapis.com/oauth2/v3/certs")) {
      jwksFetches += 1;
      return new Response(JSON.stringify({ keys: [pubJwk] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  try {
    const now = Math.floor(Date.now() / 1000);
    // Valid token succeeds
    const validJwt = await signJwt({
      iss: "https://accounts.google.com",
      aud: clientId,
      sub: "google-sub-synth-42",
      email: "google.shopper@example.com",
      email_verified: true,
      name: "Tamar Cohen",
      exp: now + 3600,
    });
    const res = await worker.fetch(
      new Request("https://ensemble.example.com/api/auth/google", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ credential: validJwt }),
      }),
      env,
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.user.email, "google.shopper@example.com");
    assert.equal(body.user.name, "Tamar Cohen");
    assert.equal(body.user.provider, "google");
    assert.ok(extractCookieValue(getSetCookies(res), "ens_user"));
    assert.equal(jwksFetches, 1);
    assert.ok(kv.store.has("auth:google_jwks"), "Google JWKS should be cached in KV");

    // Second call uses cached JWKS (no refetch) and returns same user id
    const res2 = await worker.fetch(
      new Request("https://ensemble.example.com/api/auth/google", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ credential: validJwt }),
      }),
      env,
    );
    assert.equal(res2.status, 200);
    assert.equal((await res2.json()).user.id, body.user.id);
    assert.equal(jwksFetches, 1);

    // Reject wrong aud, expired token, unverified email, tampered signature
    const badTokens = [
      await signJwt({
        iss: "https://accounts.google.com",
        aud: "wrong-client-id",
        sub: "s1",
        email: "a@example.com",
        email_verified: true,
        exp: now + 3600,
      }),
      await signJwt({
        iss: "https://accounts.google.com",
        aud: clientId,
        sub: "s1",
        email: "a@example.com",
        email_verified: true,
        exp: now - 10,
      }),
      await signJwt({
        iss: "https://accounts.google.com",
        aud: clientId,
        sub: "s1",
        email: "a@example.com",
        email_verified: false,
        exp: now + 3600,
      }),
      `${validJwt.slice(0, -4)}AAAA`,
    ];
    for (const bad of badTokens) {
      const badRes = await worker.fetch(
        new Request("https://ensemble.example.com/api/auth/google", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ credential: bad }),
        }),
        env,
      );
      assert.equal(badRes.status, 401);
    }

    // bootstrap exposes auth.google_client_id
    const bootData = await (
      await worker.fetch(new Request("https://ensemble.example.com/api/bootstrap"), env)
    ).json();
    assert.equal(bootData.auth.google_client_id, clientId);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("6. Pro Demand Gate (#2030) & Frontend Account UI invariants + 100% EN/HE key parity", () => {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(__dirname, "..");
  const html = fs.readFileSync(path.join(repoRoot, "app/index.html"), "utf8");
  const settingsJs = fs.readFileSync(path.join(repoRoot, "app/js/settings.js"), "utf8");

  // Account modal, masthead button, Settings account card
  assert.match(html, /id="btn-header-account"/);
  assert.match(html, /id="modal-auth"/);
  assert.match(html, /id="auth-tabs"/);
  assert.match(html, /id="auth-form"/);
  assert.match(html, /id="auth-user-view"/);
  assert.match(html, /id="btn-auth-logout"/);
  assert.match(html, /id="settings-account-section"/);
  assert.match(html, /id="btn-settings-open-auth"/);
  assert.match(html, /id="btn-settings-signout"/);

  // #plans-step-auth MUST exist before #plans-step-early-access, and #btn-pro-skip-email MUST be gone!
  const pricingIdx = html.indexOf('id="plans-step-pricing"');
  const authIdx = html.indexOf('id="plans-step-auth"');
  const earlyIdx = html.indexOf('id="plans-step-early-access"');
  assert.ok(pricingIdx > -1, "Missing #plans-step-pricing");
  assert.ok(authIdx > pricingIdx, "#plans-step-auth must come after #plans-step-pricing");
  assert.ok(earlyIdx > authIdx, "#plans-step-early-access must come after #plans-step-auth");
  assert.doesNotMatch(html, /id="btn-pro-skip-email"/, "#btn-pro-skip-email must be removed");

  // Steps 1 and 2 must contain ZERO hint that Pro is free or early access
  const gatedHtml = html.slice(pricingIdx, earlyIdx).replace(/<!--[\s\S]*?-->/g, "");
  assert.doesNotMatch(gatedHtml, /free during early access/i);
  assert.doesNotMatch(gatedHtml, /early access/i);
  assert.doesNotMatch(gatedHtml, /no credit card/i);

  // settings.js calls p2bRebindSession / p2bStop / p2bReset on auth transitions
  assert.match(settingsJs, /api\.authRegister/);
  assert.match(settingsJs, /api\.authLogin/);
  assert.match(settingsJs, /api\.authLogout/);
  assert.match(settingsJs, /api\.authGoogle/);
  assert.match(settingsJs, /p2bRebindSession/);
  assert.match(settingsJs, /p2bStop\(\);\s*p2bReset\(\);/);

  // 100% EN/HE i18n key parity
  const enKeys = Object.keys(i18n.TRANSLATIONS.en).sort();
  const heKeys = Object.keys(i18n.TRANSLATIONS.he).sort();
  assert.deepEqual(enKeys, heKeys, "EN and HE translation dictionaries must have 100% key parity");

  // Verify Pro Gate copy has zero mention of free/early-access in Step 2 (both EN & HE)
  for (const key of [
    "plans.auth_title_register",
    "plans.auth_title_login",
    "plans.auth_sub",
    "plans.auth_sub_login",
    "plans.auth_cta",
  ]) {
    assert.doesNotMatch(i18n.TRANSLATIONS.en[key], /free|early access/i, `EN ${key} must not spoil free early access`);
    assert.doesNotMatch(i18n.TRANSLATIONS.he[key], /חינם|גישה מוקדמת|השקה/i, `HE ${key} must not spoil free early access`);
  }
});
