import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import worker from "../worker/index.js";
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
    async get(key) {
      const entry = store.get(String(key));
      return entry ? String(entry.value) : null;
    },
    async put(key, value, opts = {}) {
      store.set(String(key), { value, metadata: opts.metadata || null });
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
      rates: { USD: 1, ILS: 3.7, EUR: 0.92, GBP: 0.79, CAD: 1.38, AUD: 1.52 },
    }),
    updated_at: Math.floor(Date.now() / 1000),
  });
  return {
    DB: db,
    CACHE: kv,
    APP_PASSWORD: "synthetic-owner-pass",
    APP_SECRET: "synthetic-secret-key",
    ...extra,
  };
}

function requestWithCf(url, init = {}, cf = null) {
  const req = new Request(url, init);
  if (cf) Object.defineProperty(req, "cf", { value: cf, configurable: true });
  return req;
}

function extractCookieValue(res, name) {
  const headers =
    typeof res.headers.getSetCookie === "function"
      ? res.headers.getSetCookie()
      : [res.headers.get("Set-Cookie")].filter(Boolean);
  for (const header of headers) {
    const m = header.match(new RegExp(`^${name}=([^;]+)`));
    if (m) return m[1];
  }
  return "";
}

test("Brand-new IL and US guest sessions receive onboarding_completed: false", async () => {
  const env = createEnv();

  // Brand-new IL guest
  const ilBoot = await worker.fetch(
    requestWithCf("https://ensemble.example.com/api/bootstrap", {}, { country: "IL" }),
    env,
  );
  assert.equal(ilBoot.status, 200);
  const ilSid = extractCookieValue(ilBoot, "ens_sid");
  assert.ok(ilSid);
  const ilData = await ilBoot.json();
  assert.equal(ilData.owner, false);
  assert.equal(ilData.profile.onboarding_completed, false);
  assert.equal(ilData.profile.country, "IL");
  assert.equal(ilData.profile.currency, "ILS");
  assert.equal(ilData.profile.unit, "cm");
  assert.equal(ilData.profile.shoe_size_system, "EU");
  assert.equal(ilData.profile.age_range, "");
  assert.deepEqual(ilData.profile.style_vibes, []);
  assert.deepEqual(ilData.profile.preferred_stores, []);
  assert.equal(ilData.vendors.length, 15);
  assert.equal(ilData.country_stores.IL.length, 15);
  assert.equal(ilData.country_stores.US.length, 13);

  // Subsequent /api/state before completing onboarding stays onboarding_completed: false
  const ilState = await worker.fetch(
    new Request("https://ensemble.example.com/api/state", {
      headers: { Cookie: `ens_sid=${ilSid}` },
    }),
    env,
  );
  const ilStateData = await ilState.json();
  assert.equal(ilStateData.profile.onboarding_completed, false);

  // Brand-new US guest (initGuestProfile writes D1 row with onboarding_completed: false)
  const usBoot = await worker.fetch(
    requestWithCf("https://ensemble.example.com/api/bootstrap", {}, { country: "US" }),
    env,
  );
  assert.equal(usBoot.status, 200);
  const usSid = extractCookieValue(usBoot, "ens_sid");
  assert.ok(usSid);
  const usData = await usBoot.json();
  assert.equal(usData.profile.onboarding_completed, false);
  assert.equal(usData.profile.country, "US");
  assert.equal(usData.profile.currency, "USD");
  assert.equal(usData.profile.unit, "in");
  assert.equal(usData.profile.shoe_size_system, "US");
  assert.deepEqual(usData.profile.preferred_stores, []);
  assert.equal(usData.vendors.length, 13);

  // Confirm D1 row explicitly persisted onboarding_completed: false so reload stays false
  const rawUs = JSON.parse(env.DB.rows.get(`u:${usSid}:profile`).value);
  assert.equal(rawUs.onboarding_completed, false);

  const usState = await worker.fetch(
    new Request("https://ensemble.example.com/api/state", {
      headers: { Cookie: `ens_sid=${usSid}` },
    }),
    env,
  );
  const usStateData = await usState.json();
  assert.equal(usStateData.profile.onboarding_completed, false);
  assert.equal(usStateData.profile.country, "US");
});

test("Legacy D1 profiles without onboarding_completed default to onboarding_completed: true", async () => {
  const env = createEnv();
  const legacySid = "11111111222222223333333344444444";

  // Pre-seed legacy guest & owner rows lacking onboarding_completed
  env.DB.rows.set(`u:${legacySid}:profile`, {
    value: JSON.stringify({
      country: "IL",
      currency: "ILS",
      budget: 650,
      gender: "female",
      fit: "relaxed",
    }),
    updated_at: 1700000000,
  });
  env.DB.rows.set("profile", {
    value: JSON.stringify({
      name: "Synthetic Owner",
      country: "IL",
      currency: "ILS",
      budget: 500,
    }),
    updated_at: 1700000000,
  });

  const legacyGuestRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/bootstrap", {
      headers: { Cookie: `ens_sid=${legacySid}` },
    }),
    env,
  );
  const legacyGuestData = await legacyGuestRes.json();
  assert.equal(legacyGuestData.profile.onboarding_completed, true);
  assert.equal(legacyGuestData.profile.budget, 650);
  assert.equal(legacyGuestData.profile.age_range, "");
  assert.deepEqual(legacyGuestData.profile.style_vibes, []);

  const ownerRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/bootstrap", {
      headers: { Authorization: `Basic ${btoa("owner:synthetic-owner-pass")}` },
    }),
    env,
  );
  const ownerData = await ownerRes.json();
  assert.equal(ownerData.owner, true);
  assert.equal(ownerData.profile.onboarding_completed, true);
});

test("Submitting onboarding saves all fields, preserves explicit budget on country switch, seeds country vendors, and isolates sessions", async () => {
  const env = createEnv();

  // Guest A starts as a US visitor
  const bootA = await worker.fetch(
    requestWithCf("https://ensemble.example.com/api/bootstrap", {}, { country: "US" }),
    env,
  );
  const sidA = extractCookieValue(bootA, "ens_sid");
  const bootAData = await bootA.json();
  assert.equal(bootAData.profile.country, "US");
  assert.equal(bootAData.profile.budget, 150);

  // Guest A switches to Israel in onboarding and sets explicit budget_per_outfit: 500 (should NOT convert $150 -> ₪555)
  const submitRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sidA}` },
      body: JSON.stringify({
        country: "IL",
        currency: "ILS",
        unit: "cm",
        gender: "female",
        age_range: "25–34",
        shoe_size: "38",
        shoe_size_system: "EU",
        fit: "relaxed",
        budget_per_outfit: 500,
        style_vibes: ["Minimalist", "Night out", "Streetwear"],
        onboarding_completed: true,
      }),
    }),
    env,
  );
  assert.equal(submitRes.status, 200);
  const submitted = await submitRes.json();

  assert.equal(submitted.profile.country, "IL");
  assert.equal(submitted.profile.currency, "ILS");
  assert.equal(submitted.profile.unit, "cm");
  assert.equal(submitted.profile.gender, "female");
  assert.equal(submitted.profile.age_range, "25-34");
  assert.equal(submitted.profile.shoe_size, "38");
  assert.equal(submitted.profile.shoe_size_system, "EU");
  assert.equal(submitted.profile.fit, "relaxed");
  assert.equal(submitted.profile.budget, 500);
  assert.deepEqual(submitted.profile.style_vibes, ["Minimalist", "Night out"]);
  assert.equal(submitted.profile.onboarding_completed, true);

  // Omitted optional measurements stay null (never silently filled with fake female defaults)
  assert.equal(submitted.profile.height_cm, null);
  assert.equal(submitted.profile.bust_cm, null);
  assert.equal(submitted.profile.waist_cm, null);
  assert.equal(submitted.profile.hips_cm, null);

  // Israeli vendors are seeded and returned
  assert.equal(submitted.vendors.length, 15);
  assert.ok(submitted.vendors.some((v) => v.domain === "fox.co.il"));
  assert.ok(!submitted.vendors.some((v) => v.domain === "edikted.com"));

  // Guest A later switches to US with explicit budget: 250 and partial optional measurements
  const switchToUs = await worker.fetch(
    new Request("https://ensemble.example.com/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sidA}` },
      body: JSON.stringify({
        country: "US",
        currency: "USD",
        unit: "in",
        shoe_size_system: "US",
        budget: 250,
        height_cm: 172,
        waist_cm: 70,
      }),
    }),
    env,
  );
  assert.equal(switchToUs.status, 200);
  const usSwitched = await switchToUs.json();
  assert.equal(usSwitched.profile.country, "US");
  assert.equal(usSwitched.profile.currency, "USD");
  assert.equal(usSwitched.profile.budget, 250);
  assert.equal(usSwitched.profile.height_cm, 172);
  assert.equal(usSwitched.profile.waist_cm, 70);
  assert.equal(usSwitched.profile.bust_cm, null);
  assert.equal(usSwitched.vendors.length, 13);
  assert.ok(usSwitched.vendors.some((v) => v.domain === "edikted.com"));
  assert.ok(!usSwitched.vendors.some((v) => v.domain === "fox.co.il"));

  // Guest B is completely isolated from Guest A's onboarding answers
  const bootB = await worker.fetch(
    requestWithCf("https://ensemble.example.com/api/bootstrap", {}, { country: "IL" }),
    env,
  );
  const dataB = await bootB.json();
  assert.equal(dataB.profile.onboarding_completed, false);
  assert.equal(dataB.profile.gender, "neutral");
  assert.equal(dataB.profile.age_range, "");
  assert.deepEqual(dataB.profile.style_vibes, []);
  assert.equal(dataB.profile.shoe_size, "");
  assert.equal(dataB.profile.budget, 500);
  assert.equal(dataB.profile.height_cm, null);

  // Owner is also isolated from Guest A
  const ownerBoot = await worker.fetch(
    new Request("https://ensemble.example.com/api/bootstrap", {
      headers: { Authorization: `Basic ${btoa("owner:synthetic-owner-pass")}` },
    }),
    env,
  );
  const ownerData = await ownerBoot.json();
  assert.equal(ownerData.profile.age_range, "");
  assert.deepEqual(ownerData.profile.style_vibes, []);
  assert.equal(ownerData.profile.shoe_size, "");
});

test("Skipping onboarding persists onboarding_completed: true without clobbering defaults", async () => {
  const env = createEnv();

  const boot = await worker.fetch(
    requestWithCf("https://ensemble.example.com/api/bootstrap", {}, { country: "IL" }),
    env,
  );
  const sid = extractCookieValue(boot, "ens_sid");
  const bootData = await boot.json();
  assert.equal(bootData.profile.onboarding_completed, false);

  const skipRes = await worker.fetch(
    new Request("https://ensemble.example.com/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${sid}` },
      body: JSON.stringify({ onboarding_completed: true }),
    }),
    env,
  );
  assert.equal(skipRes.status, 200);
  const skipped = await skipRes.json();
  assert.equal(skipped.profile.onboarding_completed, true);
  assert.equal(skipped.profile.country, "IL");
  assert.equal(skipped.profile.currency, "ILS");
  assert.equal(skipped.profile.budget, 500);
  assert.equal(skipped.profile.height_cm, null);

  // Reload confirms it never shows again
  const reload = await worker.fetch(
    new Request("https://ensemble.example.com/api/bootstrap", {
      headers: { Cookie: `ens_sid=${sid}` },
    }),
    env,
  );
  const reloadData = await reload.json();
  assert.equal(reloadData.profile.onboarding_completed, true);
});

test("worker/stylist.js and worker/prompt2bot.js include age_range and style_vibes in brief and instructions", async () => {
  const env = createEnv();
  const scopedEnv = Object.create(env);
  scopedEnv._scope = "u:synthetic-guest:";
  scopedEnv._isOwner = false;

  const profile = {
    country: "IL",
    currency: "ILS",
    budget: 800,
    unit: "cm",
    gender: "female",
    age_range: "25-34",
    style_vibes: ["Minimalist", "Night out"],
    fit: "relaxed",
    shoe_size: "38",
    shoe_size_system: "EU",
    height_cm: 168,
    bust_cm: 88,
    waist_cm: 68,
    hips_cm: 96,
    inseam_cm: 76,
    shoulder_cm: 38,
    underbust_cm: 74,
    style_notes: "",
    avoid: "",
    onboarding_completed: true,
  };
  env.DB.rows.set("u:synthetic-guest:profile", {
    value: JSON.stringify(profile),
    updated_at: Math.floor(Date.now() / 1000),
  });

  // 1. stylist.systemPrompt
  const sysPrompt = await stylist.systemPrompt(scopedEnv, profile);
  assert.match(sysPrompt, /"age_range":"25-34"/);
  assert.match(sysPrompt, /"style_vibes":\["Minimalist","Night out"\]/);
  assert.match(sysPrompt, /Honor any age_range and style_vibes/i);
  assert.match(sysPrompt, /Never re-ask profile preferences that are already filled/i);

  // 2. stylist update_profile tool schema & execution
  const updateTool = stylist.TOOLS.find((t) => t.name === "update_profile");
  assert.ok(updateTool.parameters.properties.age_range);
  assert.ok(updateTool.parameters.properties.style_vibes);
  const toolOut = await stylist.executeTool(
    scopedEnv,
    "update_profile",
    { age_range: "35-44", style_vibes: ["Smart", "Everyday"] },
    profile,
  );
  assert.equal(toolOut.ok, true);
  assert.equal(toolOut.age_range, "35-44");
  assert.deepEqual(toolOut.style_vibes, ["Smart", "Everyday"]);

  // 3. prompt2bot.conversationContext & staticPrompt
  const ctx = await p2b.conversationContext(scopedEnv);
  assert.match(ctx, /"age_range": "35-44"/);
  assert.match(ctx, /"style_vibes": \[\s*"Smart",\s*"Everyday"\s*\]/);
  assert.match(ctx, /Honor any age_range and style_vibes/i);
  assert.match(ctx, /Do not re-ask profile preferences that are already filled/i);

  const staticP = p2b.staticPrompt();
  assert.match(staticP, /age_range and style_vibes/i);
  assert.match(staticP, /never re-ask/i);
});

test("Frontend onboarding modal and editable profile surface invariants", () => {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const root = path.resolve(__dirname, "..");
  const html = fs.readFileSync(path.join(root, "app/index.html"), "utf8");
  const onboardingJs = fs.readFileSync(path.join(root, "app/js/onboarding.js"), "utf8");
  const profileJs = fs.readFileSync(path.join(root, "app/js/profile.js"), "utf8");
  const mainJs = fs.readFileSync(path.join(root, "app/js/main.js"), "utf8");
  const chatJs = fs.readFileSync(path.join(root, "app/js/chat.js"), "utf8");

  // 4-step onboarding modal markup
  assert.match(html, /id="modal-onboarding"/);
  assert.match(html, /data-ob-step="1"/);
  assert.match(html, /data-ob-step="2"/);
  assert.match(html, /data-ob-step="3"/);
  assert.match(html, /data-ob-step="4"/);
  assert.match(html, /id="ob-stores-list"/);
  assert.match(html, /id="ob-stores-clear"/);
  assert.doesNotMatch(html, /id="profile-stores"/);
  assert.match(html, /id="settings-preferred-stores"/);
  assert.match(html, /data-ob-country="IL"/);
  assert.match(html, /data-ob-country="US"/);
  assert.match(html, /data-ob-gender="female"/);
  assert.match(html, /data-ob-gender="male"/);
  assert.match(html, /data-ob-gender="neutral"/);
  for (const age of ["18-24", "25-34", "35-44", "45+"]) {
    assert.match(html, new RegExp(`data-ob-age="${age.replace("+", "\\+")}"`));
  }
  assert.match(html, /data-ob-shoe-sys="EU"/);
  assert.match(html, /data-ob-shoe-sys="US"/);
  for (const fit of ["fitted", "regular", "relaxed"]) {
    assert.match(html, new RegExp(`data-ob-fit="${fit}"`));
  }
  for (const m of ["height_cm", "bust_cm", "waist_cm", "hips_cm"]) {
    assert.match(html, new RegExp(`data-ob-measure="${m}"`));
  }
  for (const vibe of ["Everyday", "Smart", "Night out", "Minimalist", "Streetwear"]) {
    assert.match(html, new RegExp(`data-ob-vibe="${vibe}"`));
    assert.match(html, new RegExp(`data-profile-vibe="${vibe}"`));
  }
  assert.match(html, /id="ob-skip"[^>]*>Skip for now</);

  // Gating, persistence & stylist focus
  assert.match(onboardingJs, /ens_onboarding_done/);
  assert.match(onboardingJs, /!state\.owner/);
  assert.match(onboardingJs, /onboarding_completed === false/);
  assert.match(onboardingJs, /onboarding_completed:\s*true/);
  assert.match(mainJs, /initOnboarding\(\{\s*openStylist\s*\}\)/);
  assert.match(mainJs, /setMobileTab\("stylist"\)/);
  assert.match(mainJs, /getElementById\("chat-input"\)/);

  // Editable Sizing modal supports age_range and style_vibes
  assert.match(html, /data-profile="age_range"/);
  assert.match(profileJs, /data-profile="age_range"/);
  assert.match(profileJs, /style_vibes/);
  assert.match(chatJs, /modal-onboarding/);
});
