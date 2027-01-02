import { api } from "./api.js";
import { initBoard } from "./board.js";
import { initChat, prefillPrompt, promptFromLocation } from "./chat.js";
import { initOverlays, toast } from "./dom.js";
import {
  applyDocumentLanguage,
  getLanguage,
  initEarlyLanguage,
  languageFromLocation,
  persistLanguageLocal,
  switchLanguage,
  t,
} from "./i18n.js";
import { initOnboarding } from "./onboarding.js";
import { initProfile } from "./profile.js";
import { initSaved } from "./saved.js";
import { initSettings } from "./settings.js";
import { initShare, openSharedLookFromUrl, sharedLookIdFromLocation } from "./share.js";
import { hydrate, onChange, state } from "./state.js";
import { initTour } from "./tour.js";
import { initWardrobe } from "./wardrobe.js";

function updateModelBanner() {
  const banner = document.getElementById("model-banner");
  if (!banner) return;
  const p2b = state.settings?.prompt2bot;
  const connected =
    Boolean(state.settings?.has_key) ||
    Boolean(p2b?.enabled && (p2b?.chat_ready || p2b?.public_id));
  banner.classList.toggle("is-hidden", connected || !state.owner);
}

function updateMobileButtons(tab) {
  document.querySelectorAll(".mobilenav__btn").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.mobile === tab);
  });
}

function setView(view) {
  state.view = view;
  document.querySelectorAll(".view").forEach((node) => {
    node.classList.toggle("is-active", node.id === `view-${view}`);
  });
  document.querySelectorAll(".viewnav__btn").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.view === view);
  });
  if (window.matchMedia("(max-width: 880px)").matches) {
    document.body.dataset.mobile = view;
    updateMobileButtons(view);
  }
}

function setMobileTab(tab) {
  document.body.dataset.mobile = tab;
  updateMobileButtons(tab);
  if (tab !== "look") setView(tab);
}

function openStylist() {
  setView("stylist");
  setMobileTab("stylist");
  requestAnimationFrame(() => {
    const input = document.getElementById("chat-input");
    if (input) input.focus();
  });
}

function openLookBoard() {
  if (window.matchMedia("(max-width: 880px)").matches) {
    setMobileTab("look");
  }
  document.getElementById("look-canvas")?.scrollIntoView({ block: "nearest" });
}

function initNavigation() {
  document.querySelectorAll(".viewnav__btn").forEach((button) => {
    button.addEventListener("click", () => setView(button.dataset.view));
  });
  document.querySelectorAll(".mobilenav__btn").forEach((button) => {
    button.addEventListener("click", () => {
      const tab = button.dataset.mobile;
      if (tab === "look") {
        setMobileTab("look");
        // Close any open modal so the board is actually visible.
        document.querySelectorAll(".modal.is-open").forEach((modal) => modal.classList.remove("is-open"));
        document.getElementById("look-canvas")?.scrollIntoView({ block: "nearest" });
      } else {
        setMobileTab(tab);
      }
    });
  });
}

async function boot() {
  initEarlyLanguage();
  initOverlays();
  initNavigation();

  document.getElementById("btn-lang-toggle")?.addEventListener("click", () => {
    const next = getLanguage() === "he" ? "en" : "he";
    switchLanguage(next);
  });

  const urlLang = languageFromLocation();
  const initialPrompt = promptFromLocation();

  try {
    const data = await api.bootstrap();
    hydrate(data);
    if (urlLang) {
      persistLanguageLocal(urlLang);
      if (state.profile) state.profile = { ...state.profile, language: urlLang };
      applyDocumentLanguage(urlLang);
    } else {
      if (data.profile?.language) {
        persistLanguageLocal(data.profile.language);
      }
      applyDocumentLanguage(data.profile?.language);
    }

    const sharedLookId = sharedLookIdFromLocation();

    initBoard();
    initChat();
    initWardrobe();
    initSaved();
    initProfile();
    initSettings();
    initShare({ openStylist, openLookBoard });
    initTour({ setView, setMobileTab, openStylist, openLookBoard });

    onChange(() => {
      updateModelBanner();
      applyDocumentLanguage();
    });
    updateModelBanner();
    document.body.dataset.mobile = "stylist";
    setView("stylist");
    initOnboarding({ openStylist });
    if (urlLang && data.profile?.language !== urlLang) {
      switchLanguage(urlLang, { persist: true, notify: false });
    }
    if (initialPrompt) {
      openStylist();
      prefillPrompt(initialPrompt);
      try {
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete("prompt");
        cleanUrl.searchParams.delete("occasion");
        cleanUrl.searchParams.delete("lang");
        const nextSearch = cleanUrl.searchParams.toString();
        window.history.replaceState(
          null,
          "",
          `${cleanUrl.pathname}${nextSearch ? `?${nextSearch}` : ""}${cleanUrl.hash}`,
        );
      } catch {
        /* ignore history errors */
      }
    }
    if (sharedLookId) {
      openSharedLookFromUrl(sharedLookId);
    }
  } catch (error) {
    const loader = document.getElementById("loader");
    if (loader) loader.querySelector("p").textContent = t("loader.failed");
    toast(error.message || t("loader.server_error"), true);
    console.error(error);
    return;
  }

  const loader = document.getElementById("loader");
  requestAnimationFrame(() => {
    requestAnimationFrame(() => loader?.classList.add("is-done"));
  });
}

boot();
