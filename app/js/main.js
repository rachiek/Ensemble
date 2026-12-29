import { api } from "./api.js";
import { initBoard } from "./board.js";
import { initChat } from "./chat.js";
import { initOverlays, toast } from "./dom.js";
import { initOnboarding } from "./onboarding.js";
import { initProfile } from "./profile.js";
import { initSaved } from "./saved.js";
import { initSettings } from "./settings.js";
import { hydrate, onChange, state } from "./state.js";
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
  initOverlays();
  initNavigation();

  try {
    const data = await api.bootstrap();
    hydrate(data);

    initBoard();
    initChat();
    initWardrobe();
    initSaved();
    initProfile();
    initSettings();

    onChange(updateModelBanner);
    updateModelBanner();
    document.body.dataset.mobile = "stylist";
    setView("stylist");
    initOnboarding({ openStylist });
  } catch (error) {
    const loader = document.getElementById("loader");
    if (loader) loader.querySelector("p").textContent = "The fitting room could not open.";
    toast(error.message || "Could not reach the server.", true);
    console.error(error);
    return;
  }

  const loader = document.getElementById("loader");
  requestAnimationFrame(() => {
    requestAnimationFrame(() => loader?.classList.add("is-done"));
  });
}

boot();
