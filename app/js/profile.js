import { api } from "./api.js";
import { closeModal, escapeHtml, openModal, round1, toast } from "./dom.js";
import { t, tCountry, tUnit } from "./i18n.js";
import { beginProfileEdit, endProfileEdit, money, onChange, patch, state } from "./state.js";

let unit = "cm";
let shoeSystem = "EU";
let selectedVibes = [];
let selectedStores = [];
let lastStoresCountry = "";
let savingProfile = false;

function availableProfileStores() {
  if (Array.isArray(state.vendors) && state.vendors.length) {
    return state.vendors.map((v) => ({ name: v.name, domain: v.domain }));
  }
  const country = String(state.profile?.country || "IL").toUpperCase();
  const fallback = state.country_stores?.[country];
  return Array.isArray(fallback) ? fallback : [];
}

function renderProfileStores() {
  const wrap = document.getElementById("profile-stores");
  if (!wrap) return;
  const country = String(state.profile?.country || "IL").toUpperCase();
  const stores = availableProfileStores();
  const validSet = new Set(stores.map((s) => s.domain));
  selectedStores = selectedStores.filter((domain) => validSet.has(domain));

  const countryEl = document.getElementById("profile-stores-country");
  if (countryEl) countryEl.textContent = tCountry(country);

  const hintEl = document.getElementById("profile-stores-hint");
  if (hintEl) {
    hintEl.textContent = selectedStores.length
      ? t("profile.stores_hint_selected", { count: selectedStores.length })
      : stores.length
        ? t("profile.stores_hint_all_count", { count: stores.length })
        : t("profile.stores_hint_all");
  }

  const clearBtn = document.getElementById("profile-stores-clear");
  if (clearBtn) clearBtn.classList.toggle("is-hidden", selectedStores.length === 0);

  wrap.innerHTML = stores
    .map((store) => {
      const active = selectedStores.includes(store.domain);
      return `<button type="button" class="vibe-chip${active ? " is-active" : ""}" data-profile-store="${escapeHtml(
        store.domain,
      )}" aria-pressed="${active ? "true" : "false"}">${escapeHtml(store.name)}</button>`;
    })
    .join("");
}

function toggleProfileStore(domain) {
  if (!domain) return;
  const idx = selectedStores.indexOf(domain);
  if (idx >= 0) selectedStores.splice(idx, 1);
  else selectedStores.push(domain);
  renderProfileStores();
}

function renderProfileVibes() {
  document.querySelectorAll("[data-profile-vibe]").forEach((btn) => {
    const active = selectedVibes.includes(btn.dataset.profileVibe);
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  });
}

function toggleProfileVibe(vibe) {
  if (!vibe) return;
  const idx = selectedVibes.indexOf(vibe);
  if (idx >= 0) {
    selectedVibes.splice(idx, 1);
  } else {
    if (selectedVibes.length >= 2) selectedVibes.shift();
    selectedVibes.push(vibe);
  }
  renderProfileVibes();
}

function measureInputs() {
  return Array.from(document.querySelectorAll("[data-measure]"));
}

function shoeSystemFor(preferredUnit, profile) {
  if (preferredUnit === "in") return "US";
  if (preferredUnit === "cm") return "EU";
  const explicit = String(profile?.shoe_size_system || "").toUpperCase();
  if (explicit === "US" || explicit === "EU") return explicit;
  return String(profile?.country || "IL").toUpperCase() === "US" ? "US" : "EU";
}

function updateUnitUI() {
  document.querySelectorAll(".unit-toggle [data-unit]").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.unit === unit);
  });
  document.querySelectorAll("#measurement-fields [data-measure] + .unit").forEach((label) => {
    label.textContent = tUnit(unit);
  });
  const shoeUnitEl = document.getElementById("shoe-size-unit");
  if (shoeUnitEl) shoeUnitEl.textContent = shoeSystem;
  const shoeInput = document.querySelector("[data-shoe-size]");
  if (shoeInput) shoeInput.placeholder = shoeSystem === "US" ? "8" : "38";
}

function fillProfileForm(profile, preferredUnit) {
  const source = profile || state.profile || {};
  unit = preferredUnit || source.unit || "cm";
  shoeSystem = preferredUnit
    ? shoeSystemFor(preferredUnit, source)
    : shoeSystemFor("", source);
  for (const input of measureInputs()) {
    const key = input.dataset.measure;
    const cm = Number(source[key]);
    input.value = cm ? round1(unit === "cm" ? cm : cm / 2.54) : "";
  }
  const shoeInput = document.querySelector("[data-shoe-size]");
  if (shoeInput) shoeInput.value = source.shoe_size ? String(source.shoe_size) : "";
  const fit = document.querySelector('[data-profile="fit"]');
  if (fit) fit.value = source.fit || "regular";
  const gender = document.querySelector('[data-profile="gender"]');
  if (gender) gender.value = source.gender || "neutral";
  const ageRange = document.querySelector('[data-profile="age_range"]');
  if (ageRange) ageRange.value = source.age_range || "";
  selectedVibes = Array.isArray(source.style_vibes) ? [...source.style_vibes].slice(0, 2) : [];
  renderProfileVibes();
  const validDomains = new Set(availableProfileStores().map((s) => s.domain));
  selectedStores = Array.isArray(source.preferred_stores)
    ? source.preferred_stores.filter((domain) => validDomains.has(domain))
    : [];
  lastStoresCountry = String(state.profile?.country || "IL").toUpperCase();
  renderProfileStores();
  const notes = document.querySelector('[data-profile="style_notes"]');
  if (notes) notes.value = source.style_notes || "";
  const avoid = document.querySelector('[data-profile="avoid"]');
  if (avoid) avoid.value = source.avoid || "";
  updateUnitUI();
}

function switchUnit(next) {
  if (next === unit) return;
  const factor = next === "in" ? 1 / 2.54 : 2.54;
  for (const input of measureInputs()) {
    const value = Number(input.value);
    if (value) input.value = round1(value * factor);
  }
  unit = next;
  shoeSystem = next === "in" ? "US" : "EU";
  updateUnitUI();
}

function readProfileForm() {
  const shoeInput = document.querySelector("[data-shoe-size]");
  const payload = {
    unit,
    shoe_size: shoeInput ? shoeInput.value.trim() : "",
    shoe_size_system: shoeSystem,
    fit: document.querySelector('[data-profile="fit"]')?.value || "regular",
    gender: document.querySelector('[data-profile="gender"]')?.value || "neutral",
    age_range: document.querySelector('[data-profile="age_range"]')?.value || "",
    style_vibes: [...selectedVibes],
    preferred_stores: [...selectedStores],
    style_notes: document.querySelector('[data-profile="style_notes"]')?.value?.trim() || "",
    avoid: document.querySelector('[data-profile="avoid"]')?.value?.trim() || "",
  };
  for (const input of measureInputs()) {
    const key = input.dataset.measure;
    const value = Number(input.value);
    if (!value || value <= 0) continue;
    payload[key] = round1(unit === "cm" ? value : value * 2.54);
  }
  return payload;
}

async function saveProfile(event) {
  event.preventDefault();
  if (savingProfile) return;
  savingProfile = true;
  beginProfileEdit();
  const submit = event.target.querySelector('button[type="submit"]');
  if (submit) submit.disabled = true;
  try {
    const result = await api.saveProfile(readProfileForm());
    patch({
      profile: result.profile,
      wardrobe: result.wardrobe,
      outfit: result.outfit,
      saved: result.saved,
      ...(result.vendors ? { vendors: result.vendors } : {}),
    });
    closeModal("modal-profile");
    toast(t("profile.saved_toast"));
  } catch (error) {
    toast(error.message, true);
  } finally {
    savingProfile = false;
    endProfileEdit();
    if (submit) submit.disabled = false;
  }
}

export function openProfile() {
  fillProfileForm(state.profile);
  updateUnitUI();
  openModal("modal-profile");
}

function budgetCurrency() {
  return String(state.profile?.currency || "ILS").toUpperCase();
}

export function openBudget() {
  const input = document.getElementById("budget-amount");
  if (input) input.value = state.profile?.budget ?? "";
  const unitEl = document.getElementById("budget-modal-unit");
  if (unitEl) unitEl.textContent = budgetCurrency();
  openModal("modal-budget");
  setTimeout(() => input?.select(), 120);
}

async function saveBudget(event) {
  event.preventDefault();
  const input = document.getElementById("budget-amount");
  const value = Math.max(0, Math.round(Number(input?.value || 0)));
  const submit = event.target.querySelector('button[type="submit"]');
  if (submit) submit.disabled = true;
  beginProfileEdit();
  try {
    const result = await api.saveProfile({ budget: value });
    patch({ profile: result.profile, wardrobe: result.wardrobe, outfit: result.outfit, saved: result.saved });
    closeModal("modal-budget");
    toast(value ? t("budget.set_toast", { amount: money(value, budgetCurrency()) }) : t("budget.cleared_toast"));
  } catch (error) {
    toast(error.message, true);
  } finally {
    endProfileEdit();
    if (submit) submit.disabled = false;
  }
}

async function clearBudget() {
  beginProfileEdit();
  try {
    const result = await api.saveProfile({ budget: 0 });
    patch({ profile: result.profile, wardrobe: result.wardrobe, outfit: result.outfit, saved: result.saved });
    closeModal("modal-budget");
    toast(t("budget.cleared_toast"));
  } catch (error) {
    toast(error.message, true);
  } finally {
    endProfileEdit();
  }
}

export function initProfile() {
  document.getElementById("btn-profile")?.addEventListener("click", () => openProfile());
  document.getElementById("budget-chip")?.addEventListener("click", () => openBudget());
  document.addEventListener("ensemble:open-budget", () => openBudget());

  document.getElementById("profile-form")?.addEventListener("submit", saveProfile);
  document.querySelectorAll(".unit-toggle [data-unit]").forEach((button) => {
    button.addEventListener("click", () => switchUnit(button.dataset.unit));
  });
  document.getElementById("profile-vibes")?.addEventListener("click", (event) => {
    const chip = event.target.closest("[data-profile-vibe]");
    if (chip) toggleProfileVibe(chip.dataset.profileVibe);
  });
  document.getElementById("profile-stores")?.addEventListener("click", (event) => {
    const chip = event.target.closest("[data-profile-store]");
    if (chip) toggleProfileStore(chip.dataset.profileStore);
  });
  document.getElementById("profile-stores-clear")?.addEventListener("click", () => {
    selectedStores = [];
    renderProfileStores();
    updateUnitUI();
  });
  document.getElementById("link-reset-profile")?.addEventListener("click", (event) => {
    event.preventDefault();
    fillProfileForm(state.defaults?.profile || {}, "cm");
    toast(t("profile.reset_toast"));
  });

  document.getElementById("budget-form")?.addEventListener("submit", saveBudget);
  document.getElementById("btn-budget-clear")?.addEventListener("click", clearBudget);

  onChange(() => {
    const budgetUnit = document.getElementById("budget-modal-unit");
    if (budgetUnit) budgetUnit.textContent = budgetCurrency();
    const country = String(state.profile?.country || "IL").toUpperCase();
    const modalOpen = document.getElementById("modal-profile")?.classList.contains("is-open");
    if (!modalOpen || country !== lastStoresCountry) {
      const validDomains = new Set(availableProfileStores().map((s) => s.domain));
      selectedStores = Array.isArray(state.profile?.preferred_stores)
        ? state.profile.preferred_stores.filter((domain) => validDomains.has(domain))
        : [];
      lastStoresCountry = country;
    }
    renderProfileStores();
    updateUnitUI();
  });
}
