import { api } from "./api.js";
import { closeModal, escapeHtml, openModal, round1, toast } from "./dom.js";
import { getLanguage, t, tUnit } from "./i18n.js";
import { AVERAGE_MEASUREMENTS, convertShoeSize, summarizeSizes } from "./sizing.js";
import { beginProfileEdit, endProfileEdit, money, onChange, patch, state } from "./state.js";

let unit = "cm";
let shoeSystem = "EU";
let selectedVibes = [];
let savingProfile = false;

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

function renderSizeSummaryCard(overrideSummary = null) {
  const card = document.getElementById("profile-size-summary");
  const body = document.getElementById("profile-size-summary-body");
  const badge = document.getElementById("profile-size-summary-badge");
  if (!card || !body) return;

  const lang = getLanguage();
  const summary =
    overrideSummary && typeof overrideSummary === "object"
      ? overrideSummary
      : summarizeSizes(readProfileForm(), lang);

  const hasSizes = Boolean(summary?.has_measurements && Array.isArray(summary.items) && summary.items.length);
  card.classList.toggle("is-empty", !hasSizes);

  if (badge) {
    if (!hasSizes) {
      badge.classList.add("is-hidden");
    } else {
      badge.classList.remove("is-hidden");
      badge.textContent = summary.approximate
        ? t("profile.summary_approx_badge")
        : t("profile.summary_live_badge");
    }
  }

  if (!hasSizes) {
    body.innerHTML = `<p class="size-summary-card__empty">${escapeHtml(t("profile.summary_empty"))}</p>`;
    return;
  }

  const tiles = summary.items
    .map(
      (entry) => `
      <div class="size-summary-item" data-size-cat="${escapeHtml(entry.key || "")}">
        <span class="size-summary-item__label">${escapeHtml(entry.label)}</span>
        <strong class="size-summary-item__val" dir="ltr">${escapeHtml(entry.display)}</strong>
        ${entry.note ? `<span class="size-summary-item__sub">${escapeHtml(entry.note)}</span>` : ""}
      </div>`,
    )
    .join("");

  const noteMarkup = summary.fit_note
    ? `<p class="size-summary-card__note">${escapeHtml(summary.fit_note)}</p>`
    : "";

  body.innerHTML = `<div class="size-summary-grid">${tiles}</div>${noteMarkup}`;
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
    input.value = Number.isFinite(cm) && cm > 0 ? round1(unit === "cm" ? cm : cm / 2.54) : "";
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
  const notes = document.querySelector('[data-profile="style_notes"]');
  if (notes) notes.value = source.style_notes || "";
  const avoid = document.querySelector('[data-profile="avoid"]');
  if (avoid) avoid.value = source.avoid || "";
  updateUnitUI();
}

export function switchUnit(next) {
  if (next === unit) return;
  const prevShoeSystem = shoeSystem;
  const nextShoeSystem = next === "in" ? "US" : "EU";
  const factor = next === "in" ? 1 / 2.54 : 2.54;
  for (const input of measureInputs()) {
    const raw = input.value.trim();
    const value = Number(raw);
    if (raw && Number.isFinite(value) && value > 0) input.value = round1(value * factor);
  }
  const shoeInput = document.querySelector("[data-shoe-size]");
  const gender = document.querySelector('[data-profile="gender"]')?.value || "neutral";
  if (shoeInput && shoeInput.value.trim()) {
    const converted = convertShoeSize(shoeInput.value.trim(), prevShoeSystem, nextShoeSystem, gender);
    if (converted) shoeInput.value = converted;
  }
  unit = next;
  shoeSystem = nextShoeSystem;
  updateUnitUI();
  renderSizeSummaryCard();
}

export function readProfileForm() {
  const shoeInput = document.querySelector("[data-shoe-size]");
  const payload = {
    unit,
    shoe_size: shoeInput ? shoeInput.value.trim() : "",
    shoe_size_system: shoeSystem,
    fit: document.querySelector('[data-profile="fit"]')?.value || "regular",
    gender: document.querySelector('[data-profile="gender"]')?.value || "neutral",
    age_range: document.querySelector('[data-profile="age_range"]')?.value || "",
    style_vibes: [...selectedVibes],
    style_notes: document.querySelector('[data-profile="style_notes"]')?.value?.trim() || "",
    avoid: document.querySelector('[data-profile="avoid"]')?.value?.trim() || "",
  };
  for (const input of measureInputs()) {
    const key = input.dataset.measure;
    const raw = input.value.trim();
    if (!raw) {
      payload[key] = null;
      continue;
    }
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0) {
      payload[key] = null;
      continue;
    }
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
      ...(result.size_summary ? { size_summary: result.size_summary } : {}),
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
  renderSizeSummaryCard(state.size_summary && state.profile?.language === getLanguage() ? state.size_summary : null);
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
    patch({
      profile: result.profile,
      ...(result.size_summary ? { size_summary: result.size_summary } : {}),
      wardrobe: result.wardrobe,
      outfit: result.outfit,
      saved: result.saved,
    });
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
    patch({
      profile: result.profile,
      ...(result.size_summary ? { size_summary: result.size_summary } : {}),
      wardrobe: result.wardrobe,
      outfit: result.outfit,
      saved: result.saved,
    });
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
  document.addEventListener("ensemble:open-profile", () => openProfile());

  const profileForm = document.getElementById("profile-form");
  profileForm?.addEventListener("submit", saveProfile);
  profileForm?.addEventListener("input", () => renderSizeSummaryCard());
  profileForm?.addEventListener("change", () => renderSizeSummaryCard());

  document.querySelectorAll(".unit-toggle [data-unit]").forEach((button) => {
    button.addEventListener("click", () => switchUnit(button.dataset.unit));
  });
  document.getElementById("profile-vibes")?.addEventListener("click", (event) => {
    const chip = event.target.closest("[data-profile-vibe]");
    if (chip) toggleProfileVibe(chip.dataset.profileVibe);
  });
  document.getElementById("link-reset-profile")?.addEventListener("click", (event) => {
    event.preventDefault();
    const currentGender = document.querySelector('[data-profile="gender"]')?.value || state.profile?.gender || "neutral";
    const averages =
      state.defaults?.average_measurements?.[currentGender] ||
      AVERAGE_MEASUREMENTS[currentGender] ||
      AVERAGE_MEASUREMENTS.neutral;
    const base = {
      ...(state.defaults?.profile || {}),
      ...(state.profile || {}),
      ...averages,
      gender: currentGender,
      fit: document.querySelector('[data-profile="fit"]')?.value || state.profile?.fit || "regular",
    };
    fillProfileForm(base, unit);
    renderSizeSummaryCard();
    toast(t("profile.reset_toast"));
  });

  document.getElementById("budget-form")?.addEventListener("submit", saveBudget);
  document.getElementById("btn-budget-clear")?.addEventListener("click", clearBudget);

  onChange(() => {
    const budgetUnit = document.getElementById("budget-modal-unit");
    if (budgetUnit) budgetUnit.textContent = budgetCurrency();
    updateUnitUI();
    if (document.getElementById("modal-profile")?.classList.contains("is-open")) {
      renderSizeSummaryCard();
    }
  });
}
