import { promptFromLocation } from "./chat.js";
import { closeModal, escapeHtml } from "./dom.js";
import { getLanguage, isHebrew, t } from "./i18n.js";
import { sharedLookIdFromLocation } from "./share.js";
import { onChange, state } from "./state.js";

export const TOUR_STORAGE_KEY = "ens_tour_done";

export const TOUR_STEPS = [
  {
    id: "stylist",
    target: "#composer",
    fallbackTarget: "#view-stylist",
    view: "stylist",
    mobileTab: "stylist",
    titleKey: "tour.step1_title",
    bodyKey: "tour.step1_body",
  },
  {
    id: "board",
    target: ".board-toggle",
    fallbackTarget: "#col-look",
    view: null,
    mobileTab: "look",
    titleKey: "tour.step2_title",
    bodyKey: "tour.step2_body",
  },
  {
    id: "actions",
    target: ".look-actions",
    fallbackTarget: "#size-block",
    view: null,
    mobileTab: "look",
    titleKey: "tour.step3_title",
    bodyKey: "tour.step3_body",
  },
  {
    id: "wardrobe",
    target: "#search-form",
    fallbackTarget: ".viewnav",
    view: "wardrobe",
    mobileTab: "wardrobe",
    titleKey: "tour.step4_title",
    bodyKey: "tour.step4_body",
  },
  {
    id: "tools",
    target: ".masthead__tools",
    fallbackTarget: "#btn-profile",
    view: "stylist",
    mobileTab: "stylist",
    titleKey: "tour.step5_title",
    bodyKey: "tour.step5_body",
  },
];

let active = false;
let stepIndex = 0;
let initialized = false;
let navHandlers = {
  setView: null,
  setMobileTab: null,
  openStylist: null,
  openLookBoard: null,
};
let previousView = "stylist";
let previousMobileTab = "stylist";
let repositionRaf = 0;
let autoStartTimer = null;
let visualViewportBound = false;

function bindVisualViewport() {
  if (visualViewportBound || typeof window === "undefined") return;
  const vv = window.visualViewport;
  if (!vv || typeof vv.addEventListener !== "function") return;
  vv.addEventListener("resize", schedulePosition);
  vv.addEventListener("scroll", schedulePosition);
  visualViewportBound = true;
}

function unbindVisualViewport() {
  if (!visualViewportBound || typeof window === "undefined") return;
  const vv = window.visualViewport;
  if (vv && typeof vv.removeEventListener === "function") {
    vv.removeEventListener("resize", schedulePosition);
    vv.removeEventListener("scroll", schedulePosition);
  }
  visualViewportBound = false;
}

function clearAutoStartTimer() {
  if (autoStartTimer !== null) {
    clearTimeout(autoStartTimer);
    autoStartTimer = null;
  }
}

function readStorage(storage) {
  try {
    const store = storage || (typeof localStorage !== "undefined" ? localStorage : null);
    return Boolean(store && store.getItem(TOUR_STORAGE_KEY));
  } catch {
    return false;
  }
}

export function markTourDone(storage) {
  try {
    const store = storage || (typeof localStorage !== "undefined" ? localStorage : null);
    if (store) store.setItem(TOUR_STORAGE_KEY, "1");
  } catch {
    /* private browsing */
  }
}

export function shouldAutoStartTour({
  locationSearch = null,
  locationPathname = null,
  navigatorObj = null,
  storage = null,
  owner = null,
  hasOpenModal = null,
} = {}) {
  const search =
    locationSearch !== null
      ? String(locationSearch)
      : typeof window !== "undefined"
        ? window.location.search || ""
        : "";
  let forcedTour = false;
  try {
    const params = new URLSearchParams(search);
    if (params.has("__monitor") && params.get("__monitor") !== "0" && params.get("__monitor") !== "false") {
      return false;
    }
    const tourParam = params.get("tour");
    if (tourParam === "0" || tourParam === "false") return false;
    if (tourParam === "1" || tourParam === "true") forcedTour = true;
    if (!forcedTour) {
      if (params.get("look")) return false;
      if (params.get("prompt")) return false;
    }
  } catch {
    /* ignore malformed search */
  }

  const modalOpen =
    hasOpenModal !== null
      ? Boolean(hasOpenModal)
      : typeof document !== "undefined" && Boolean(document.querySelector(".modal.is-open"));
  if (modalOpen) return false;

  if (forcedTour) return true;

  const isOwner = owner !== null ? Boolean(owner) : Boolean(state.owner);
  if (isOwner) return false;

  const nav = navigatorObj !== null ? navigatorObj : typeof navigator !== "undefined" ? navigator : null;
  if (nav && nav.webdriver) return false;

  if (locationSearch === null && locationPathname === null) {
    if (sharedLookIdFromLocation()) return false;
    if (promptFromLocation()) return false;
  } else if (locationPathname) {
    const m = String(locationPathname).match(/^\/look\/([a-zA-Z0-9_-]{6,32})\/?$/);
    if (m) return false;
  }

  if (readStorage(storage)) return false;

  return true;
}

function isRtlActive() {
  if (typeof document !== "undefined" && document.documentElement?.dir === "rtl") return true;
  return isHebrew(getLanguage());
}

function isMobileViewport() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(max-width: 880px)").matches;
}

function isElementVisible(el) {
  if (!el || typeof el.getBoundingClientRect !== "function") return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function resolveTarget(step) {
  if (typeof document === "undefined" || !step) return null;
  const primary = step.target ? document.querySelector(step.target) : null;
  if (isElementVisible(primary)) return primary;
  const fallback = step.fallbackTarget ? document.querySelector(step.fallbackTarget) : null;
  if (isElementVisible(fallback)) return fallback;
  return primary || fallback || null;
}

function ensureOverlay() {
  if (typeof document === "undefined") return null;
  let root = document.getElementById("site-tour");
  if (root) return root;

  root = document.createElement("div");
  root.id = "site-tour";
  root.className = "tour-root";
  root.setAttribute("aria-hidden", "true");
  root.innerHTML = `
    <div class="tour-backdrop" data-tour-close aria-hidden="true"></div>
    <div class="tour-spotlight" id="tour-spotlight" aria-hidden="true"></div>
    <div class="tour-card" id="tour-card" role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-body" tabindex="-1">
      <div class="tour-card__top">
        <span class="tour-card__counter" id="tour-counter">1 / ${TOUR_STEPS.length}</span>
        <div class="tour-card__dots" id="tour-dots" aria-hidden="true"></div>
        <button type="button" class="tour-card__close" id="tour-close" data-tour-close aria-label="Close">×</button>
      </div>
      <h3 class="tour-card__title" id="tour-title"></h3>
      <p class="tour-card__body" id="tour-body"></p>
      <div class="tour-card__foot">
        <button type="button" class="text-link tour-card__skip" id="tour-skip" data-tour-close></button>
        <div class="tour-card__nav">
          <button type="button" class="btn btn--line btn--sm" id="tour-prev"></button>
          <button type="button" class="btn btn--primary btn--sm" id="tour-next"></button>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(root);

  root.addEventListener("click", (event) => {
    if (event.target.closest("[data-tour-close]")) {
      event.preventDefault();
      closeTour({ markDone: true });
      return;
    }
    if (event.target.closest("#tour-prev")) {
      event.preventDefault();
      prevTourStep();
      return;
    }
    if (event.target.closest("#tour-next")) {
      event.preventDefault();
      nextTourStep();
    }
  });

  return root;
}

function positionTour() {
  if (!active || typeof document === "undefined" || typeof window === "undefined") return;
  const root = document.getElementById("site-tour");
  const spotlight = document.getElementById("tour-spotlight");
  const card = document.getElementById("tour-card");
  if (!root || !spotlight || !card) return;

  const step = TOUR_STEPS[stepIndex];
  const target = resolveTarget(step);
  const vv = window.visualViewport;
  const vw = vv?.width || window.innerWidth || 1024;
  const vh = vv?.height || window.innerHeight || 768;
  const margin = vw <= 560 ? 10 : 16;
  const pad = 6;

  if (target && isElementVisible(target)) {
    const rect = target.getBoundingClientRect();
    const sLeft = Math.max(4, rect.left - pad);
    const sTop = Math.max(4, rect.top - pad);
    const sWidth = Math.min(vw - sLeft - 4, rect.width + pad * 2);
    const sHeight = Math.min(vh - sTop - 4, rect.height + pad * 2);

    spotlight.style.opacity = "1";
    spotlight.style.left = `${Math.round(sLeft)}px`;
    spotlight.style.top = `${Math.round(sTop)}px`;
    spotlight.style.width = `${Math.round(Math.max(24, sWidth))}px`;
    spotlight.style.height = `${Math.round(Math.max(24, sHeight))}px`;

    const cardRect = card.getBoundingClientRect();
    const cardW = cardRect.width || Math.min(360, vw - margin * 2);
    const cardH = cardRect.height || 210;
    const gap = 14;

    const spaceBelow = vh - (sTop + sHeight) - margin;
    const spaceAbove = sTop - margin;

    let top;
    if (spaceBelow >= cardH + gap) {
      top = sTop + sHeight + gap;
    } else if (spaceAbove >= cardH + gap) {
      top = sTop - cardH - gap;
    } else {
      top = Math.max(margin, Math.min(vh - cardH - margin, vh - cardH - margin));
    }

    const rtl = isRtlActive();
    let left;
    if (rtl) {
      left = sLeft + sWidth - cardW;
    } else {
      left = sLeft;
    }
    left = Math.max(margin, Math.min(vw - cardW - margin, left));
    top = Math.max(margin, Math.min(vh - cardH - margin, top));

    card.style.left = `${Math.round(left)}px`;
    card.style.top = `${Math.round(top)}px`;
  } else {
    spotlight.style.opacity = "0";
    const cardRect = card.getBoundingClientRect();
    const cardW = cardRect.width || Math.min(360, vw - margin * 2);
    const cardH = cardRect.height || 210;
    card.style.left = `${Math.round(Math.max(margin, (vw - cardW) / 2))}px`;
    card.style.top = `${Math.round(Math.max(margin, (vh - cardH) / 2))}px`;
  }
}

function schedulePosition() {
  if (!active || typeof requestAnimationFrame !== "function") return;
  if (repositionRaf) cancelAnimationFrame(repositionRaf);
  repositionRaf = requestAnimationFrame(() => {
    repositionRaf = 0;
    positionTour();
  });
}

function activateStepView(step) {
  if (!step) return;
  if (isMobileViewport()) {
    if (step.mobileTab && typeof navHandlers.setMobileTab === "function") {
      navHandlers.setMobileTab(step.mobileTab);
    }
  } else if (step.view && typeof navHandlers.setView === "function") {
    navHandlers.setView(step.view);
  }
}

function renderStep() {
  if (!active) return;
  const step = TOUR_STEPS[stepIndex];
  if (!step) return;

  activateStepView(step);

  if (typeof document === "undefined") return;
  const root = ensureOverlay();
  if (!root) return;

  const lang = getLanguage();
  const total = TOUR_STEPS.length;
  const counterEl = document.getElementById("tour-counter");
  const dotsEl = document.getElementById("tour-dots");
  const titleEl = document.getElementById("tour-title");
  const bodyEl = document.getElementById("tour-body");
  const skipEl = document.getElementById("tour-skip");
  const prevEl = document.getElementById("tour-prev");
  const nextEl = document.getElementById("tour-next");
  const closeEl = document.getElementById("tour-close");

  if (counterEl) {
    counterEl.textContent = t("tour.counter", { current: stepIndex + 1, total }, lang);
  }
  if (dotsEl) {
    dotsEl.innerHTML = TOUR_STEPS.map(
      (_, idx) => `<i class="tour-dot${idx === stepIndex ? " is-active" : idx < stepIndex ? " is-done" : ""}"></i>`,
    ).join("");
  }
  if (titleEl) titleEl.textContent = t(step.titleKey, {}, lang);
  if (bodyEl) bodyEl.textContent = t(step.bodyKey, {}, lang);
  if (skipEl) skipEl.textContent = t("tour.skip", {}, lang);
  if (closeEl) closeEl.setAttribute("aria-label", escapeHtml(t("tour.close_aria", {}, lang)));

  if (prevEl) {
    prevEl.textContent = t("tour.back", {}, lang);
    prevEl.classList.toggle("is-hidden", stepIndex === 0);
  }
  if (nextEl) {
    const isLast = stepIndex === total - 1;
    nextEl.textContent = t(isLast ? "tour.finish" : "tour.next", {}, lang);
  }

  root.classList.add("is-open");
  root.setAttribute("aria-hidden", "false");

  const target = resolveTarget(step);
  if (target && typeof target.scrollIntoView === "function") {
    try {
      target.scrollIntoView({ block: "nearest", inline: "nearest" });
    } catch {
      /* ignore scrollIntoView errors in stub DOMs */
    }
  }

  positionTour();
  schedulePosition();
}

export function startTour({ startIndex = 0 } = {}) {
  clearAutoStartTimer();
  if (typeof document !== "undefined") {
    document.querySelectorAll(".modal.is-open").forEach((modal) => closeModal(modal));
  }
  previousView = state.view || "stylist";
  previousMobileTab = (typeof document !== "undefined" && document.body?.dataset?.mobile) || "stylist";
  stepIndex = Math.max(0, Math.min(TOUR_STEPS.length - 1, Number(startIndex) || 0));
  active = true;
  bindVisualViewport();
  renderStep();
  if (typeof document !== "undefined") {
    const card = document.getElementById("tour-card");
    if (card && typeof card.focus === "function") {
      try {
        card.focus({ preventScroll: true });
      } catch {
        card.focus();
      }
    }
  }
  return getTourState();
}

export function closeTour({ markDone = true, restoreView = true } = {}) {
  clearAutoStartTimer();
  if (markDone) markTourDone();
  active = false;
  unbindVisualViewport();
  if (typeof document !== "undefined") {
    const root = document.getElementById("site-tour");
    if (root) {
      root.classList.remove("is-open");
      root.setAttribute("aria-hidden", "true");
    }
  }
  if (restoreView) {
    if (isMobileViewport() && typeof navHandlers.setMobileTab === "function") {
      navHandlers.setMobileTab(previousMobileTab || "stylist");
    } else if (typeof navHandlers.setView === "function") {
      navHandlers.setView(previousView || "stylist");
    }
  }
  return getTourState();
}

export function nextTourStep() {
  if (!active) return getTourState();
  if (stepIndex >= TOUR_STEPS.length - 1) {
    return closeTour({ markDone: true });
  }
  stepIndex += 1;
  renderStep();
  return getTourState();
}

export function prevTourStep() {
  if (!active) return getTourState();
  if (stepIndex <= 0) return getTourState();
  stepIndex -= 1;
  renderStep();
  return getTourState();
}

export function getTourState() {
  return {
    active,
    stepIndex,
    totalSteps: TOUR_STEPS.length,
    stepId: TOUR_STEPS[stepIndex]?.id || null,
  };
}

export function maybeAutoStartTour(options = {}) {
  if (!shouldAutoStartTour(options)) return false;
  startTour();
  return true;
}

export function handleTourKeydown(event) {
  if (!active || !event) return false;
  if (event.key === "Escape") {
    event.preventDefault?.();
    closeTour({ markDone: true });
    return true;
  }
  const rtl = isRtlActive();
  if (event.key === "ArrowRight") {
    event.preventDefault?.();
    if (rtl) prevTourStep();
    else nextTourStep();
    return true;
  }
  if (event.key === "ArrowLeft") {
    event.preventDefault?.();
    if (rtl) nextTourStep();
    else prevTourStep();
    return true;
  }
  return false;
}

export function initTour({ setView, setMobileTab, openStylist, openLookBoard } = {}) {
  navHandlers = {
    setView: setView || null,
    setMobileTab: setMobileTab || null,
    openStylist: openStylist || null,
    openLookBoard: openLookBoard || null,
  };

  if (typeof document !== "undefined") {
    const headerBtn = document.getElementById("btn-tour");
    if (headerBtn && !headerBtn.dataset.tourBound) {
      headerBtn.dataset.tourBound = "1";
      headerBtn.addEventListener("click", () => startTour());
    }
    const settingsBtn = document.getElementById("btn-settings-tour");
    if (settingsBtn && !settingsBtn.dataset.tourBound) {
      settingsBtn.dataset.tourBound = "1";
      settingsBtn.addEventListener("click", () => {
        closeModal("modal-settings");
        startTour();
      });
    }
  }

  if (initialized) return;
  initialized = true;

  if (typeof document !== "undefined") {
    document.addEventListener("keydown", handleTourKeydown);
  }
  if (typeof window !== "undefined") {
    window.addEventListener("resize", schedulePosition);
    window.addEventListener("scroll", schedulePosition, true);
  }
  onChange(() => {
    if (active) renderStep();
  });

  if (typeof window !== "undefined" && typeof document !== "undefined") {
    const initialSearch = window.location?.search || "";
    const initialPathname = window.location?.pathname || "";
    if (shouldAutoStartTour({ locationSearch: initialSearch, locationPathname: initialPathname })) {
      clearAutoStartTimer();
      autoStartTimer = setTimeout(() => {
        autoStartTimer = null;
        maybeAutoStartTour({ locationSearch: initialSearch, locationPathname: initialPathname });
      }, 380);
    }
  }
}
