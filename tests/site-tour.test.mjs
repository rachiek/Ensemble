import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { TRANSLATIONS, t } from "../app/js/i18n.js";
import { state } from "../app/js/state.js";
import {
  TOUR_STEPS,
  TOUR_STORAGE_KEY,
  closeTour,
  getTourState,
  handleTourKeydown,
  initTour,
  nextTourStep,
  prevTourStep,
  shouldAutoStartTour,
  startTour,
} from "../app/js/tour.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

test("1. shouldAutoStartTour enforces all suppression guards (?__monitor=1, ?tour=0, ?tour=1, webdriver, ?look=, ?prompt=, ens_tour_done, owner, open modal)", () => {
  const cleanStorage = createMemoryStorage();
  const base = {
    locationSearch: "",
    locationPathname: "/",
    navigatorObj: { webdriver: false },
    storage: cleanStorage,
    owner: false,
    hasOpenModal: false,
  };

  assert.equal(shouldAutoStartTour(base), true, "Clean first-time visitor should auto-start tour");

  // ?__monitor=1
  assert.equal(shouldAutoStartTour({ ...base, locationSearch: "?__monitor=1" }), false);
  // ?tour=0 suppresses tour
  assert.equal(shouldAutoStartTour({ ...base, locationSearch: "?tour=0" }), false);
  // ?tour=1 forces tour even if ens_tour_done or owner is set (still blocked by __monitor=1 or open modal)
  assert.equal(
    shouldAutoStartTour({
      ...base,
      locationSearch: "?tour=1",
      storage: createMemoryStorage({ [TOUR_STORAGE_KEY]: "1" }),
      owner: true,
    }),
    true,
  );
  assert.equal(shouldAutoStartTour({ ...base, locationSearch: "?tour=1&__monitor=1" }), false);
  assert.equal(shouldAutoStartTour({ ...base, locationSearch: "?tour=1", hasOpenModal: true }), false);
  // navigator.webdriver
  assert.equal(shouldAutoStartTour({ ...base, navigatorObj: { webdriver: true } }), false);
  // ?look= deep link & /look/:id path
  assert.equal(shouldAutoStartTour({ ...base, locationSearch: "?look=abc12345" }), false);
  assert.equal(shouldAutoStartTour({ ...base, locationPathname: "/look/abc12345" }), false);
  // ?prompt= deep link
  assert.equal(shouldAutoStartTour({ ...base, locationSearch: "?prompt=wedding+guest" }), false);
  // ens_tour_done persisted
  assert.equal(
    shouldAutoStartTour({
      ...base,
      storage: createMemoryStorage({ [TOUR_STORAGE_KEY]: "1" }),
    }),
    false,
  );
  // owner session
  assert.equal(shouldAutoStartTour({ ...base, owner: true }), false);
  // open modal
  assert.equal(shouldAutoStartTour({ ...base, hasOpenModal: true }), false);
});

test("2. Step progression, boundary clamping, keyboard RTL/LTR handling, and mobile tab switching", () => {
  const originalLocalStorage = globalThis.localStorage;
  const originalWindow = globalThis.window;
  const originalProfile = state.profile;
  const storage = createMemoryStorage();
  const viewCalls = [];
  const mobileTabCalls = [];

  globalThis.localStorage = storage;
  globalThis.window = {
    matchMedia: () => ({ matches: true }),
    innerWidth: 390,
    innerHeight: 844,
    addEventListener() {},
  };

  try {
    state.profile = { ...(state.profile || {}), language: "en" };
    initTour({
      setView: (v) => viewCalls.push(v),
      setMobileTab: (tab) => mobileTabCalls.push(tab),
    });

    assert.equal(TOUR_STEPS.length, 5, "Tour must have 5 core steps");
    assert.deepEqual(
      TOUR_STEPS.map((s) => s.id),
      ["stylist", "board", "actions", "wardrobe", "tools"],
    );

    let s = startTour();
    assert.equal(s.active, true);
    assert.equal(s.stepIndex, 0);
    assert.equal(s.stepId, "stylist");

    // Prev at step 0 stays at 0
    s = prevTourStep();
    assert.equal(s.stepIndex, 0);

    // Next moves to step 1 (board) and switches mobile tab to "look"
    s = nextTourStep();
    assert.equal(s.stepIndex, 1);
    assert.equal(s.stepId, "board");
    assert.equal(mobileTabCalls.at(-1), "look");

    // LTR keyboard: ArrowRight -> next, ArrowLeft -> prev
    assert.equal(handleTourKeydown({ key: "ArrowRight" }), true);
    assert.equal(getTourState().stepIndex, 2);
    assert.equal(handleTourKeydown({ key: "ArrowLeft" }), true);
    assert.equal(getTourState().stepIndex, 1);

    // RTL keyboard (Hebrew): ArrowLeft -> next, ArrowRight -> prev
    state.profile = { ...(state.profile || {}), language: "he" };
    assert.equal(handleTourKeydown({ key: "ArrowLeft" }), true);
    assert.equal(getTourState().stepIndex, 2);
    assert.equal(handleTourKeydown({ key: "ArrowRight" }), true);
    assert.equal(getTourState().stepIndex, 1);

    // Advance through remaining steps to Finish
    nextTourStep(); // 2 (actions)
    nextTourStep(); // 3 (wardrobe)
    assert.equal(getTourState().stepId, "wardrobe");
    assert.equal(mobileTabCalls.at(-1), "wardrobe");
    nextTourStep(); // 4 (tools)
    assert.equal(getTourState().stepId, "tools");

    // Next on last step finishes and marks ens_tour_done
    s = nextTourStep();
    assert.equal(s.active, false);
    assert.equal(storage.getItem(TOUR_STORAGE_KEY), "1");

    // Replay works even after ens_tour_done is set, and Escape closes cleanly
    s = startTour();
    assert.equal(s.active, true);
    assert.equal(s.stepIndex, 0);
    assert.equal(handleTourKeydown({ key: "Escape" }), true);
    assert.equal(getTourState().active, false);
  } finally {
    closeTour({ markDone: false, restoreView: false });
    state.profile = originalProfile;
    if (originalLocalStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = originalLocalStorage;
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
});

test("3. Tour & upgraded button i18n keys exist in both EN and HE", () => {
  const requiredKeys = [
    "header.tour",
    "header.tour_title",
    "settings.tour_label",
    "settings.tour_title",
    "settings.tour_sub",
    "settings.tour_btn",
    "tour.counter",
    "tour.close_aria",
    "tour.skip",
    "tour.back",
    "tour.next",
    "tour.finish",
    ...TOUR_STEPS.flatMap((step) => [step.titleKey, step.bodyKey]),
  ];

  for (const key of requiredKeys) {
    assert.ok(
      typeof TRANSLATIONS.en[key] === "string" && TRANSLATIONS.en[key].trim().length > 0,
      `Missing EN key: ${key}`,
    );
    assert.ok(
      typeof TRANSLATIONS.he[key] === "string" && TRANSLATIONS.he[key].trim().length > 0,
      `Missing HE key: ${key}`,
    );
  }

  assert.equal(t("tour.counter", { current: 2, total: 5 }, "en"), "2 / 5");
  assert.equal(t("tour.counter", { current: 2, total: 5 }, "he"), "2 / 5");
});

test("4. HTML, JS, and CSS wire tour replay buttons and prominent main action controls", () => {
  const html = fs.readFileSync(path.join(root, "app/index.html"), "utf8");
  const css = fs.readFileSync(path.join(root, "app/css/styles.css"), "utf8");
  const mainJs = fs.readFileSync(path.join(root, "app/js/main.js"), "utf8");
  const tourJs = fs.readFileSync(path.join(root, "app/js/tour.js"), "utf8");

  // Header & Settings replay triggers exist in HTML
  assert.match(html, /id="btn-tour"[^>]*class="tour-chip"/);
  assert.match(html, /id="btn-settings-tour"/);

  // Main & direct auto-start wiring (no onboarding dependency)
  assert.match(mainJs, /initTour\(/);
  assert.doesNotMatch(tourJs, /ensemble:onboarding-done/);
  assert.match(tourJs, /setTimeout\([\s\S]*?maybeAutoStartTour/);

  // Upgraded controls have icons + data-i18n on inner spans (never wiped by applyDocumentLanguage)
  assert.match(html, /data-board-view="cards"[\s\S]*?<svg[\s\S]*?data-i18n="board\.view_cards"/);
  assert.match(html, /data-board-view="mannequin"[\s\S]*?<svg[\s\S]*?data-i18n="board\.view_mannequin"/);
  assert.match(html, /id="btn-save-look"[\s\S]*?<svg[\s\S]*?data-i18n="board\.save_look"/);
  assert.match(html, /id="btn-clear-look"[\s\S]*?<svg[\s\S]*?data-i18n="board\.clear"/);
  assert.match(html, /id="btn-profile"[\s\S]*?<svg[\s\S]*?data-i18n="header\.fit_sizes"/);

  // Prominent button CSS invariants
  assert.match(css, /\.board-toggle button\s*\{[\s\S]*?font-size:\s*11px;/);
  assert.match(css, /\.result-card__add\s*\{[\s\S]*?opacity:\s*1;/);
  assert.match(css, /\.tour-spotlight\s*\{/);
  assert.match(css, /\.tour-card\s*\{/);
  assert.match(css, /\[dir="rtl"\]\s*\.tour-card__dots/);
});
