import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import worker from "../worker/index.js";
import * as colors from "../worker/colors.js";
import * as p2b from "../worker/prompt2bot.js";
import * as sizing from "../worker/sizing.js";
import * as store from "../worker/store.js";
import * as stylist from "../worker/stylist.js";
import * as vendors from "../worker/vendors.js";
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
  const map = new Map();
  return {
    store: map,
    async get(key) {
      const entry = map.get(String(key));
      return entry ? String(entry.value) : null;
    },
    async put(key, value, opts = {}) {
      map.set(String(key), { value, metadata: opts.metadata || null });
    },
    async delete(key) {
      map.delete(String(key));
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

test("1. Default language is English (en) for both IL & US (keeping IL stores + ILS), and explicit Hebrew persists", async () => {
  assert.equal(store.DEFAULT_PROFILE.language, "en");
  assert.equal(store.defaultLanguageForCountry("IL"), "en");
  assert.equal(store.defaultLanguageForCountry("US"), "en");
  assert.equal(store.defaultProfileForCountry("IL").language, "en");
  assert.equal(store.defaultProfileForCountry("IL").country, "IL");
  assert.equal(store.defaultProfileForCountry("IL").currency, "ILS");
  assert.equal(store.defaultProfileForCountry("US").language, "en");
  assert.equal(store.defaultProfileForCountry("US").country, "US");
  assert.equal(store.defaultProfileForCountry("US").currency, "USD");
  assert.equal(store.normalizeLanguage("HE", "US"), "he");
  assert.equal(store.normalizeLanguage("EN", "IL"), "en");
  assert.equal(store.normalizeLanguage("fr", "IL"), "en");
  assert.equal(store.normalizeLanguage("fr", "US"), "en");

  const env = createEnv();

  // Brand-new IL visitor lands in English (en), while keeping IL country, ILS currency, and 15 Israeli stores!
  const ilBoot = await worker.fetch(
    requestWithCf("https://ensemble.example.com/api/bootstrap", {}, { country: "IL" }),
    env,
  );
  const ilSid = extractCookieValue(ilBoot, "ens_sid");
  const ilData = await ilBoot.json();
  assert.equal(ilData.profile.country, "IL");
  assert.equal(ilData.profile.currency, "ILS");
  assert.equal(ilData.profile.language, "en");
  assert.equal(ilData.vendors.length, 15);

  // Brand-new US visitor gets language: "en", country: "US", currency: "USD"
  const usBoot = await worker.fetch(
    requestWithCf("https://ensemble.example.com/api/bootstrap", {}, { country: "US" }),
    env,
  );
  const usSid = extractCookieValue(usBoot, "ens_sid");
  const usData = await usBoot.json();
  assert.equal(usData.profile.country, "US");
  assert.equal(usData.profile.currency, "USD");
  assert.equal(usData.profile.language, "en");

  // Switching country US -> IL does NOT unexpectedly force Hebrew
  const usToIl = await worker.fetch(
    new Request("https://ensemble.example.com/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${usSid}` },
      body: JSON.stringify({ country: "IL", currency: "ILS" }),
    }),
    env,
  );
  const usToIlData = await usToIl.json();
  assert.equal(usToIlData.profile.country, "IL");
  assert.equal(usToIlData.profile.language, "en");

  // IL shopper explicitly switches to Hebrew -> stays "he" across partial saves, country switches, and reload!
  const setHe = await worker.fetch(
    new Request("https://ensemble.example.com/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${ilSid}` },
      body: JSON.stringify({ language: "he" }),
    }),
    env,
  );
  assert.equal(setHe.status, 200);
  assert.equal((await setHe.json()).profile.language, "he");

  // Subsequent partial update (budget only) MUST preserve explicit "he"
  const budgetSave = await worker.fetch(
    new Request("https://ensemble.example.com/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${ilSid}` },
      body: JSON.stringify({ budget: 650 }),
    }),
    env,
  );
  const afterBudget = await budgetSave.json();
  assert.equal(afterBudget.profile.country, "IL");
  assert.equal(afterBudget.profile.language, "he");
  assert.equal(afterBudget.profile.budget, 650);

  // Reload still returns "he"
  const ilReload = await worker.fetch(
    new Request("https://ensemble.example.com/api/state", {
      headers: { Cookie: `ens_sid=${ilSid}` },
    }),
    env,
  );
  assert.equal((await ilReload.json()).profile.language, "he");

  // Switching back to English persists cleanly too
  const setEn = await worker.fetch(
    new Request("https://ensemble.example.com/api/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: `ens_sid=${ilSid}` },
      body: JSON.stringify({ language: "en" }),
    }),
    env,
  );
  assert.equal((await setEn.json()).profile.language, "en");
});

test("2. englishQuery() translates Hebrew search terms for English-indexed stores while keeping Hebrew stores native", async () => {
  assert.equal(vendors.englishQuery("שמלה שחורה"), "dress black");
  assert.equal(vendors.englishQuery("ג'ינס"), "jeans");
  assert.equal(vendors.englishQuery("נעלי עקב"), "heels");
  assert.equal(vendors.englishQuery("חולצה לבנה"), "top white");
  assert.equal(vendors.englishQuery("מכנסיים רחבים"), "wide leg pants");
  assert.equal(vendors.englishQuery("ז'קט עור"), "jacket leather");
  assert.equal(vendors.englishQuery("תיק צד"), "crossbody bag");
  assert.equal(vendors.englishQuery("שמלת ערב"), "evening dress");
  assert.equal(vendors.englishQuery("שמלה Zara"), "dress zara");
  assert.equal(vendors.englishQuery("wide leg jeans"), "wide leg jeans");

  // Verify searchVendor sends English query to English-indexed Shopify store (sacksfashion.com)
  // and keeps Hebrew query for Hebrew-indexed store (fox.co.il / shopify_html).
  const originalFetch = globalThis.fetch;
  const seenUrls = [];
  globalThis.fetch = async (input) => {
    const href = typeof input === "string" ? input : input.url;
    seenUrls.push(href);
    if (href.includes("suggest.json")) {
      return new Response(
        JSON.stringify({ resources: { results: { products: [] } } }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response("<html></html>", { status: 200, headers: { "Content-Type": "text/html" } });
  };
  try {
    await vendors.searchVendor(
      { name: "Sack's", domain: "sacksfashion.com", currency: "ILS", platform: "shopify" },
      "שמלה שחורה",
      5,
    );
    assert.ok(
      seenUrls.some((u) => u.includes("sacksfashion.com") && u.includes("dress") && u.includes("black")),
      `Expected English query sent to sacksfashion.com, got: ${seenUrls.join(", ")}`,
    );

    seenUrls.length = 0;
    await vendors.searchVendor(
      { name: "Fox", domain: "fox.co.il", currency: "ILS", platform: "shopify_html", lang: "he" },
      "שמלה שחורה",
      5,
    );
    assert.ok(
      seenUrls.some(
        (u) => u.includes("fox.co.il") && new URL(u).searchParams.get("q") === "שמלה שחורה",
      ),
      `Expected native Hebrew query sent to fox.co.il, got: ${seenUrls.join(", ")}`,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("3. stylist.js and prompt2bot.js inject Hebrew reply + English search instructions when language === 'he'", async () => {
  const env = createEnv();
  const heEnv = Object.assign(Object.create(env), { _scope: "u:he-guest:", _isOwner: false });
  const enEnv = Object.assign(Object.create(env), { _scope: "u:en-guest:", _isOwner: false });

  await store.saveProfile(heEnv, { country: "IL", language: "he", currency: "ILS", budget: 500 });
  await store.saveProfile(enEnv, { country: "US", language: "en", currency: "USD", budget: 150 });

  const heProfile = await store.loadProfile(heEnv);
  const enProfile = await store.loadProfile(enEnv);

  // update_profile tool exposes language enum
  const updateTool = stylist.TOOLS.find((t) => t.name === "update_profile");
  assert.deepEqual(updateTool.parameters.properties.language.enum, ["he", "en"]);
  const updRes = await stylist.executeTool(heEnv, "update_profile", { language: "he" }, heProfile);
  assert.equal(updRes.ok, true);
  assert.equal(updRes.language, "he");

  // stylist.systemPrompt
  const heSys = await stylist.systemPrompt(heEnv, heProfile);
  assert.match(heSys, /"language":"he"/);
  assert.match(heSys, /LANGUAGE \(HEBREW/);
  assert.match(heSys, /Israeli Hebrew/i);
  assert.match(heSys, /\[קנה ב-<vendor>\]\(url\)/);
  assert.match(heSys, /concise English garment/i);

  const enSys = await stylist.systemPrompt(enEnv, enProfile);
  assert.match(enSys, /"language":"en"/);
  assert.match(enSys, /LANGUAGE \(ENGLISH\)/);
  assert.doesNotMatch(enSys, /LANGUAGE \(HEBREW/);

  // prompt2bot.conversationContext & staticPrompt
  const heCtx = await p2b.conversationContext(heEnv);
  assert.match(heCtx, /"language": "he"/);
  assert.match(heCtx, /LANGUAGE \(HEBREW/);
  assert.match(heCtx, /\[קנה ב-<vendor>\]\(url\)/);
  assert.match(heCtx, /concise English garment/i);

  const enCtx = await p2b.conversationContext(enEnv);
  assert.match(enCtx, /"language": "en"/);
  assert.match(enCtx, /LANGUAGE \(ENGLISH\)/);
  assert.doesNotMatch(enCtx, /LANGUAGE \(HEBREW/);

  assert.match(p2b.staticPrompt(), /language \('he' for Hebrew or 'en' for English\)/);
});

test("4. colors.js, sizing.js, and limitExceededMessage localize cleanly into Hebrew when lang === 'he'", () => {
  const sampleItems = [
    { colors: [{ hex: "#171412", name: "Black" }], sheen: true, matte: false },
    { colors: [{ hex: "#6e1f2a", name: "Oxblood" }], sheen: false, matte: true },
  ];
  const hePal = colors.evaluatePalette(sampleItems, "he");
  const enPal = colors.evaluatePalette(sampleItems, "en");
  assert.equal(hePal.score, enPal.score);
  assert.match(hePal.label, /[\u0590-\u05ff]/);
  assert.match(hePal.notes, /[\u0590-\u05ff]/);
  assert.equal(enPal.label, "Neutral with an accent");

  const emptyHePal = colors.evaluatePalette([], "he");
  assert.match(emptyHePal.label, /[\u0590-\u05ff]/);

  const profileHe = {
    language: "he",
    gender: "female",
    height_cm: 168,
    bust_cm: 88,
    waist_cm: 70,
    hips_cm: 96,
    inseam_cm: 78,
    shoulder_cm: 39,
    fit: "regular",
    country: "IL",
    shoe_size: "38",
    shoe_size_system: "EU",
  };
  const shoeHe = sizing.recommend(
    { category: "shoes", domain: "stevemadden.co.il", sizes: ["37", "38", "39"] },
    profileHe,
  );
  assert.equal(shoeHe.size, "38");
  assert.match(shoeHe.note, /[\u0590-\u05ff]/);
  assert.match(shoeHe.note, /EU 38/);
  assert.match(shoeHe.basis, /מידת נעליים/);

  const noShoeHe = sizing.recommend(
    { category: "shoes", domain: "stevemadden.co.il", sizes: ["37", "38", "39"] },
    { ...profileHe, shoe_size: "" },
  );
  assert.equal(noShoeHe.recommended, null);
  assert.equal(noShoeHe.size, "הגדרת מידת נעליים");

  const dressHe = sizing.recommend(
    { category: "dress", domain: "sacksfashion.com", sizes: ["XS", "S", "M", "L"] },
    profileHe,
  );
  assert.ok(["S", "M"].includes(dressHe.size));
  assert.match(dressHe.note, /[\u0590-\u05ff]/);
  assert.match(dressHe.basis, /חזה 88 ס״מ/);

  const bagHe = sizing.recommend({ category: "bag", domain: "sacksfashion.com", sizes: [] }, profileHe);
  assert.equal(bagHe.size, "מידה אחת");
  assert.match(bagHe.note, /[\u0590-\u05ff]/);

  // Localized 429 rate-limit messages (Free + Pro)
  const heLimitMsg = store.limitExceededMessage(
    { bucket: "render", reason: "user_limit", tier: "free", userLimit: 3 },
    "he",
  );
  assert.match(heLimitMsg, /[\u0590-\u05ff]/);
  assert.match(heLimitMsg, /3/);
  assert.match(heLimitMsg, /Ensemble Pro/);

  const heProLimitMsg = store.limitExceededMessage(
    { bucket: "render", reason: "user_limit", tier: "pro", userLimit: 10 },
    "he",
  );
  assert.match(heProLimitMsg, /[\u0590-\u05ff]/);
  assert.match(heProLimitMsg, /10/);
  assert.match(heProLimitMsg, /Pro/);
});

test("5. Frontend i18n completeness, RTL/LTR HTML wiring, Hebrew fonts, and CSS RTL/bidi rules", () => {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const root = path.resolve(__dirname, "..");
  const html = fs.readFileSync(path.join(root, "app/index.html"), "utf8");
  const css = fs.readFileSync(path.join(root, "app/css/styles.css"), "utf8");

  // Every key in en exists in he (non-empty) and vice-versa
  const enKeys = Object.keys(i18n.TRANSLATIONS.en);
  const heKeys = Object.keys(i18n.TRANSLATIONS.he);
  assert.ok(enKeys.length > 150, `Expected comprehensive i18n dictionary, got ${enKeys.length} keys`);
  for (const key of enKeys) {
    assert.ok(
      Object.prototype.hasOwnProperty.call(i18n.TRANSLATIONS.he, key),
      `Missing Hebrew translation for key "${key}"`,
    );
    assert.ok(
      String(i18n.TRANSLATIONS.he[key]).trim().length > 0,
      `Empty Hebrew translation for key "${key}"`,
    );
  }
  for (const key of heKeys) {
    assert.ok(
      Object.prototype.hasOwnProperty.call(i18n.TRANSLATIONS.en, key),
      `Extra Hebrew key "${key}" missing from English dictionary`,
    );
  }

  // Every data-i18n* attribute in app/index.html maps to a real key in BOTH en & he
  const attrRe = /data-i18n(?:-(?:html|placeholder|aria|title))?="([^"]+)"/g;
  let match;
  let attrCount = 0;
  while ((match = attrRe.exec(html)) !== null) {
    attrCount += 1;
    const key = match[1];
    assert.ok(i18n.TRANSLATIONS.en[key], `index.html references missing en key "${key}"`);
    assert.ok(i18n.TRANSLATIONS.he[key], `index.html references missing he key "${key}"`);
  }
  assert.ok(attrCount >= 80, `Expected extensive data-i18n markup in index.html, found ${attrCount}`);

  // Interpolation works in both languages (including Ensemble Pro demand-test copy)
  assert.equal(i18n.t("board.of_budget", { budget: "₪500" }, "he"), "מתוך ₪500");
  assert.equal(i18n.t("board.of_budget", { budget: "₪500" }, "en"), "of ₪500");
  assert.equal(i18n.t("header.upgrade_pro", {}, "en"), "Upgrade to Pro");
  assert.equal(i18n.t("header.upgrade_pro", {}, "he"), "שדרוג ל-Pro");
  assert.equal(i18n.t("header.pro_early_access", {}, "en"), "Pro · Early Access");
  assert.equal(i18n.t("header.pro_early_access", {}, "he"), "Pro · גישה מוקדמת");
  assert.equal(i18n.t("plans.upgrade_cta", { price: "₪19" }, "en"), "Upgrade to Pro — ₪19/mo");
  assert.equal(i18n.t("plans.upgrade_cta", { price: "₪19" }, "he"), "שדרוג ל-Pro — ₪19 לחודש");
  assert.match(i18n.t("plans.early_title", {}, "he"), /Pro.*בחינם/);
  assert.match(i18n.t("plans.active_title", { mannequins: 10, messages: 100 }, "he"), /10.*100/);
  assert.match(i18n.t("plans.active_title", { mannequins: 10, messages: 100 }, "en"), /10.*100/);
  assert.equal(i18n.tCountry("IL", "he"), "ישראל");
  assert.equal(i18n.tCountry("US", "he"), "ארצות הברית");
  assert.notEqual(i18n.t("category.bottom", {}, "he"), "תחתון");

  // HTML includes chic editorial Hebrew Google Fonts (Noto Serif Hebrew + Assistant) alongside Cormorant Garamond + DM Sans,
  // and does NOT load Frank Ruhl Libre or Heebo
  assert.match(html, /family=.*Cormorant\+Garamond/);
  assert.match(html, /family=.*DM\+Sans/);
  assert.match(html, /family=.*Noto\+Serif\+Hebrew:wght@200;300;400;500;600/);
  assert.match(html, /family=.*Assistant:wght@300;400;500;600;700/);
  assert.doesNotMatch(html, /Frank\+Ruhl\+Libre/);
  assert.doesNotMatch(html, /Heebo/);
  assert.match(html, /localStorage\.getItem\("ens_lang"\)/);
  assert.match(html, /id="btn-lang-toggle"/);
  assert.match(html, /id="language-switch"/);
  assert.match(html, /data-ob-lang="he"/);
  assert.match(html, /data-ob-lang="en"/);

  // Onboarding defaults to English and never forces Hebrew on country switch
  const onboardingJs = fs.readFileSync(path.join(root, "app/js/onboarding.js"), "utf8");
  assert.match(onboardingJs, /language:\s*"en"/);
  assert.doesNotMatch(onboardingJs, /selectLanguage\(code === "US" \? "en" : "he"/);

  // CSS includes [dir="rtl"] editorial Hebrew font stack (Cormorant Garamond first + Noto Serif Hebrew, DM Sans first + Assistant),
  // disables synthetic RTL italics, and keeps directional overrides + bidi isolation
  assert.match(css, /\[dir="rtl"\][\s\S]*--serif:\s*"Cormorant Garamond",\s*"Noto Serif Hebrew"/);
  assert.match(css, /\[dir="rtl"\][\s\S]*--sans:\s*"DM Sans",\s*"Assistant"/);
  assert.doesNotMatch(css, /Frank Ruhl Libre/);
  assert.doesNotMatch(css, /Heebo/);
  assert.match(css, /\[dir="rtl"\]\s+em,[\s\S]*font-style:\s*normal/);
  assert.match(css, /\[dir="rtl"\] \.masthead__tools/);
  assert.match(css, /\[dir="rtl"\] \.col--left/);
  assert.match(css, /\[dir="rtl"\] \.field--unit input/);
  assert.match(css, /\[dir="rtl"\] \.look-card__remove/);
  assert.match(css, /\[dir="rtl"\] \.look-card__action--save/);
  assert.match(css, /\[dir="rtl"\] \.plan-features li/);
  assert.match(css, /unicode-bidi:\s*isolate/);

  // UX & redundant-text polish invariants
  const i18nSrc = fs.readFileSync(path.join(root, "app/js/i18n.js"), "utf8");
  const boardJs = fs.readFileSync(path.join(root, "app/js/board.js"), "utf8");
  assert.doesNotMatch(i18nSrc, /prompt2bot/i, "i18n.js must not expose prompt2bot jargon");
  assert.doesNotMatch(i18nSrc, /\bUTC\b/i, "i18n.js must not expose UTC timezone jargon");
  assert.doesNotMatch(i18nSrc, /private to your session/i);
  assert.doesNotMatch(i18nSrc, /פרטי לסשן/);
  assert.doesNotMatch(i18nSrc, /בסשן הפרטי/);

  // Mobile look-tab live count badge, uncluttered footer & mannequin tools, empty static prompt-chips, collapsed Shopify form
  assert.match(html, /data-mobile="look"[^>]*>[\s\S]*?id="mobile-look-count"/);
  assert.match(boardJs, /getElementById\("mobile-look-count"\)/);
  assert.doesNotMatch(html, /id="btn-open-plans"/);
  assert.doesNotMatch(boardJs, /data-save-look/);
  assert.match(html, /id="btn-save-look"/);
  assert.match(html, /<div class="prompt-chips" id="prompt-chips"><\/div>/);
  assert.match(html, /<details[^>]*class="vendor-add"[^>]*>[\s\S]*?id="vendor-form"/);
  assert.match(css, /@media \(max-width: 560px\)[\s\S]*?\.masthead__tools \.budget-chip\s*\{\s*display:\s*none;\s*\}/);
  assert.match(boardJs, /limitEl\.hidden\s*=\s*!budget/);

  // Key EN + HE copy checks
  assert.equal(i18n.t("chat.typing_p2b_0", {}, "en"), "connecting to stylist");
  assert.equal(i18n.t("chat.typing_p2b_0", {}, "he"), "מתחבר לסטייליסטית...");
  assert.equal(i18n.t("saved.visitor_hint", {}, "en"), "Saved in this browser");
  assert.equal(i18n.t("saved.visitor_hint", {}, "he"), "נשמר אצלך בדפדפן");
  assert.equal(i18n.t("nav.saved", {}, "en"), "Wishlist");
  assert.equal(i18n.t("nav.saved", {}, "he"), "רשימת משאלות");
  assert.equal(i18n.t("saved.title", {}, "en"), "Wishlist");
  assert.equal(i18n.t("saved.title", {}, "he"), "רשימת משאלות");
  assert.equal(i18n.t("budget.spend_label", {}, "en"), "Amount");
  assert.equal(i18n.t("budget.spend_label", {}, "he"), "סכום");
  assert.equal(i18n.t("profile.reset_average", {}, "en"), "Fill average sizes");
  assert.equal(i18n.t("profile.reset_average", {}, "he"), "מילוי מידות ממוצעות");
  assert.equal(i18n.t("wardrobe.empty_title", {}, "en"), "Nothing searched yet");
  assert.equal(i18n.t("wardrobe.empty_title", {}, "he"), "עדיין לא חיפשת");
  assert.doesNotMatch(i18n.TRANSLATIONS.en["plans.early_body"], /\{mannequins\}|\{messages\}/);
  assert.doesNotMatch(i18n.TRANSLATIONS.he["plans.early_body"], /\{mannequins\}|\{messages\}/);
  for (let i = 1; i <= 4; i += 1) {
    assert.equal(i18n.t(`ob.step${i}_eyebrow`, {}, "en"), `Step ${i} of 4`);
    assert.equal(i18n.t(`ob.step${i}_eyebrow`, {}, "he"), `שלב ${i} מתוך 4`);
  }
});
