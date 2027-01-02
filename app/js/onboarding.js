import { api } from "./api.js";
import { promptFromLocation } from "./chat.js";
import { closeModal, escapeHtml, openModal, round1, toast } from "./dom.js";
import {
  applyDocumentLanguage,
  getLanguage,
  persistLanguageLocal,
  t,
  tCountry,
  tUnit,
} from "./i18n.js";
import { sharedLookIdFromLocation } from "./share.js";
import { beginProfileEdit, emit, endProfileEdit, onChange, patch, state } from "./state.js";

const STORAGE_KEY = "ens_onboarding_done";
const TOTAL_STEPS = 4;

const COUNTRY_META = {
  IL: {
    name: "Israel",
    currency: "ILS",
    symbol: "₪",
    unit: "cm",
    shoeSystem: "EU",
    defaultBudget: 500,
    presets: [300, 500, 800, 1200],
    placeholders: {
      height_cm: "168",
      bust_cm: "88",
      waist_cm: "68",
      hips_cm: "96",
    },
  },
  US: {
    name: "United States",
    currency: "USD",
    symbol: "$",
    unit: "in",
    shoeSystem: "US",
    defaultBudget: 150,
    presets: [100, 150, 250, 400],
    placeholders: {
      height_cm: "66",
      bust_cm: "35",
      waist_cm: "27",
      hips_cm: "38",
    },
  },
};

let step = 1;
let budgetEdited = false;
let shoeSystemTouched = false;
let langTouched = false;
let busy = false;
let onDoneNavigate = null;

function notifyOnboardingDone() {
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    try {
      window.dispatchEvent(new CustomEvent("ensemble:onboarding-done"));
    } catch {
      /* ignore in minimal stubs */
    }
  }
}

const draft = {
  country: "IL",
  language: "en",
  currency: "ILS",
  unit: "cm",
  gender: "neutral",
  age_range: "",
  fit: "regular",
  shoe_size: "",
  shoe_size_system: "EU",
  budget: 500,
  style_vibes: [],
  preferred_stores: [],
};

function isDoneInStorage() {
  try {
    return Boolean(localStorage.getItem(STORAGE_KEY));
  } catch {
    return false;
  }
}

function markDoneInStorage() {
  try {
    localStorage.setItem(STORAGE_KEY, "1");
  } catch {
    /* private mode */
  }
}

function modalEl() {
  return document.getElementById("modal-onboarding");
}

function isOpen() {
  return Boolean(modalEl()?.classList.contains("is-open"));
}

function metaFor(country) {
  return COUNTRY_META[country] || COUNTRY_META.IL;
}

function formatPreset(amount, symbol) {
  return `${symbol}${Number(amount).toLocaleString("en-US")}`;
}

function measureInputs() {
  return Array.from(document.querySelectorAll("#modal-onboarding [data-ob-measure]"));
}

function renderCountryUI() {
  document.querySelectorAll("#modal-onboarding [data-ob-country]").forEach((btn) => {
    const active = btn.dataset.obCountry === draft.country;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  });
}

function renderGenderUI() {
  document.querySelectorAll("#modal-onboarding [data-ob-gender]").forEach((btn) => {
    const active = btn.dataset.obGender === draft.gender;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  });
}

function renderAgeUI() {
  document.querySelectorAll("#modal-onboarding [data-ob-age]").forEach((btn) => {
    const active = btn.dataset.obAge === draft.age_range;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  });
}

function renderFitUI() {
  document.querySelectorAll("#modal-onboarding [data-ob-fit]").forEach((btn) => {
    const active = btn.dataset.obFit === draft.fit;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  });
}

function renderShoeUI() {
  document.querySelectorAll("#modal-onboarding [data-ob-shoe-sys]").forEach((btn) => {
    const active = btn.dataset.obShoeSys === draft.shoe_size_system;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  });
  const shoeInput = document.getElementById("ob-shoe-size");
  if (shoeInput) {
    shoeInput.placeholder = draft.shoe_size_system === "US" ? "8" : "38";
  }
}

function renderLanguageUI() {
  document.querySelectorAll("#modal-onboarding [data-ob-lang]").forEach((btn) => {
    const active = btn.dataset.obLang === draft.language;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  });
}

function selectLanguage(nextLang, { userTriggered = true } = {}) {
  const code = nextLang === "en" ? "en" : "he";
  if (userTriggered) langTouched = true;
  draft.language = code;
  persistLanguageLocal(code);
  if (state.profile) {
    state.profile = { ...state.profile, language: code };
  }
  applyDocumentLanguage(code);
  renderLanguageUI();
  renderMeasurementUnitsUI();
  renderStoresUI();
  emit();
}

function renderMeasurementUnitsUI() {
  const meta = metaFor(draft.country);
  const unitLabel = tUnit(draft.unit);
  const unitHint = document.getElementById("ob-measure-unit-hint");
  if (unitHint) unitHint.textContent = t("ob.in_unit", { unit: unitLabel });
  document.querySelectorAll("#modal-onboarding [data-ob-unit]").forEach((el) => {
    el.textContent = unitLabel;
  });
  for (const input of measureInputs()) {
    const key = input.dataset.obMeasure;
    if (meta.placeholders[key]) input.placeholder = meta.placeholders[key];
  }
}

function renderBudgetUI() {
  const meta = metaFor(draft.country);
  const symEl = document.getElementById("ob-budget-symbol");
  const codeEl = document.getElementById("ob-budget-code");
  const input = document.getElementById("ob-budget-input");
  const presetsEl = document.getElementById("ob-budget-presets");
  if (symEl) symEl.textContent = meta.symbol;
  if (codeEl) codeEl.textContent = meta.currency;
  if (input && document.activeElement !== input) {
    input.value = draft.budget !== "" && draft.budget !== null ? String(draft.budget) : "";
  }
  if (presetsEl) {
    const currentNum = Number(draft.budget);
    presetsEl.innerHTML = meta.presets
      .map((amount) => {
        const active = Number.isFinite(currentNum) && currentNum === amount;
        return `<button type="button" class="ob-preset${active ? " is-active" : ""}" data-ob-budget-preset="${amount}" aria-pressed="${active ? "true" : "false"}">${escapeHtml(
          formatPreset(amount, meta.symbol),
        )}</button>`;
      })
      .join("");
  }
}

function renderVibesUI() {
  document.querySelectorAll("#modal-onboarding [data-ob-vibe]").forEach((btn) => {
    const active = draft.style_vibes.includes(btn.dataset.obVibe);
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  });
  const countEl = document.getElementById("ob-vibe-count");
  if (countEl) countEl.textContent = `${draft.style_vibes.length} / 2`;
}

function storesForCountry(country) {
  const code = country === "US" ? "US" : "IL";
  const fromMap = state.country_stores?.[code];
  if (Array.isArray(fromMap) && fromMap.length) return fromMap;
  const profileCountry = String(state.profile?.country || "IL").toUpperCase();
  if (code === profileCountry && Array.isArray(state.vendors) && state.vendors.length) {
    return state.vendors.map((v) => ({ name: v.name, domain: v.domain }));
  }
  return [];
}

function renderStoresUI() {
  const stores = storesForCountry(draft.country);
  const validSet = new Set(stores.map((s) => s.domain));
  draft.preferred_stores = draft.preferred_stores.filter((domain) => validSet.has(domain));

  const total = stores.length;
  const selectedCount = draft.preferred_stores.length;

  const countryEl = document.getElementById("ob-stores-country");
  if (countryEl) countryEl.textContent = tCountry(draft.country);

  const noteEl = document.getElementById("ob-stores-note");
  if (noteEl) {
    noteEl.textContent = total
      ? t("ob.stores_note", { count: total })
      : t("ob.stores_note_generic");
  }

  const countEl = document.getElementById("ob-stores-count");
  if (countEl) {
    countEl.textContent = selectedCount
      ? t("ob.stores_selected", { count: selectedCount })
      : total
        ? t("ob.stores_all_count", { count: total })
        : t("ob.stores_all");
  }

  const clearBtn = document.getElementById("ob-stores-clear");
  if (clearBtn) clearBtn.classList.toggle("is-hidden", selectedCount === 0);

  const listEl = document.getElementById("ob-stores-list");
  if (listEl) {
    listEl.innerHTML = stores
      .map((store) => {
        const active = draft.preferred_stores.includes(store.domain);
        return `<button type="button" class="ob-chip ob-store-chip${active ? " is-active" : ""}" data-ob-store="${escapeHtml(
          store.domain,
        )}" aria-pressed="${active ? "true" : "false"}">${escapeHtml(store.name)}</button>`;
      })
      .join("");
  }
}

function renderStep() {
  const bar = document.getElementById("ob-progress-bar");
  if (bar) bar.style.width = `${(step / TOTAL_STEPS) * 100}%`;

  document.querySelectorAll("#modal-onboarding [data-ob-step]").forEach((pane) => {
    const active = Number(pane.dataset.obStep) === step;
    pane.classList.toggle("is-active", active);
    pane.hidden = !active;
  });

  document.querySelectorAll("#modal-onboarding [data-ob-jump]").forEach((btn) => {
    const idx = Number(btn.dataset.obJump);
    btn.classList.toggle("is-active", idx === step);
    btn.classList.toggle("is-done", idx < step);
    btn.setAttribute("aria-current", idx === step ? "step" : "false");
  });

  const backBtn = document.getElementById("ob-back");
  const nextBtn = document.getElementById("ob-next");
  const finishBtn = document.getElementById("ob-finish");
  if (backBtn) backBtn.classList.toggle("is-hidden", step === 1);
  if (nextBtn) nextBtn.classList.toggle("is-hidden", step === TOTAL_STEPS);
  if (finishBtn) finishBtn.classList.toggle("is-hidden", step !== TOTAL_STEPS);

  const body = modalEl()?.querySelector(".ob-body");
  if (body) body.scrollTop = 0;
}

function setStep(next) {
  const clamped = Math.max(1, Math.min(TOTAL_STEPS, Number(next) || 1));
  step = clamped;
  renderStep();
}

function selectCountry(nextCountry) {
  const code = nextCountry === "US" ? "US" : "IL";
  if (code === draft.country) return;
  const prevUnit = draft.unit;
  const nextMeta = metaFor(code);

  // Convert any already-typed optional measurements so values stay sane if the
  // shopper steps back and switches region.
  if (prevUnit !== nextMeta.unit) {
    const factor = nextMeta.unit === "in" ? 1 / 2.54 : 2.54;
    for (const input of measureInputs()) {
      const val = Number(input.value);
      if (input.value.trim() !== "" && Number.isFinite(val) && val > 0) {
        input.value = String(round1(val * factor));
      }
    }
  }

  draft.country = code;
  draft.currency = nextMeta.currency;
  draft.unit = nextMeta.unit;
  // Clear store selections when region changes so incompatible stores never linger.
  draft.preferred_stores = [];

  const shoeInput = document.getElementById("ob-shoe-size");
  if (!shoeSystemTouched && !(shoeInput && shoeInput.value.trim())) {
    draft.shoe_size_system = nextMeta.shoeSystem;
  }

  if (!budgetEdited) {
    draft.budget = nextMeta.defaultBudget;
    const budgetInput = document.getElementById("ob-budget-input");
    if (budgetInput) budgetInput.value = String(nextMeta.defaultBudget);
  }

  renderCountryUI();
  renderShoeUI();
  renderMeasurementUnitsUI();
  renderBudgetUI();
  renderStoresUI();
}

function hydrateDraftFromProfile() {
  const source = state.profile || {};
  const country = String(source.country || "IL").toUpperCase() === "US" ? "US" : "IL";
  const meta = metaFor(country);

  draft.country = country;
  draft.language =
    source.language === "he" || source.language === "en"
      ? source.language
      : "en";
  draft.currency = meta.currency;
  draft.unit = meta.unit;
  draft.gender = ["female", "male", "neutral"].includes(source.gender) ? source.gender : "neutral";
  draft.age_range = source.age_range || "";
  draft.fit = ["fitted", "regular", "relaxed"].includes(source.fit) ? source.fit : "regular";
  draft.shoe_size = source.shoe_size ? String(source.shoe_size) : "";
  draft.shoe_size_system =
    source.shoe_size_system === "US" || source.shoe_size_system === "EU"
      ? source.shoe_size_system
      : meta.shoeSystem;
  const existingBudget = Number(source.budget);
  draft.budget =
    Number.isFinite(existingBudget) && existingBudget > 0 ? Math.round(existingBudget) : meta.defaultBudget;
  draft.style_vibes = Array.isArray(source.style_vibes) ? [...source.style_vibes].slice(0, 2) : [];
  const validStoreDomains = new Set(storesForCountry(country).map((s) => s.domain));
  draft.preferred_stores = Array.isArray(source.preferred_stores)
    ? source.preferred_stores.filter((d) => validStoreDomains.has(d))
    : [];

  budgetEdited = false;
  shoeSystemTouched = false;
  langTouched = false;
  step = 1;

  const shoeInput = document.getElementById("ob-shoe-size");
  if (shoeInput) shoeInput.value = draft.shoe_size;
  for (const input of measureInputs()) {
    input.value = "";
  }
  const budgetInput = document.getElementById("ob-budget-input");
  if (budgetInput) budgetInput.value = String(draft.budget);

  renderCountryUI();
  renderLanguageUI();
  renderGenderUI();
  renderAgeUI();
  renderFitUI();
  renderShoeUI();
  renderMeasurementUnitsUI();
  renderBudgetUI();
  renderVibesUI();
  renderStoresUI();
  renderStep();
}

function buildSubmitPayload() {
  const payload = {
    country: draft.country,
    language: draft.language,
    currency: draft.currency,
    unit: draft.unit,
    gender: draft.gender,
    age_range: draft.age_range,
    fit: draft.fit,
    shoe_size_system: draft.shoe_size_system,
    style_vibes: [...draft.style_vibes],
    preferred_stores: [...draft.preferred_stores],
    onboarding_completed: true,
  };

  const shoeInput = document.getElementById("ob-shoe-size");
  const shoeVal = shoeInput ? shoeInput.value.trim() : "";
  if (shoeVal) payload.shoe_size = shoeVal;

  const budgetInput = document.getElementById("ob-budget-input");
  const rawBudget = budgetInput ? budgetInput.value.trim() : "";
  if (rawBudget !== "") {
    const parsed = Number(rawBudget);
    if (Number.isFinite(parsed) && parsed >= 0) {
      payload.budget = Math.round(parsed);
    }
  } else if (Number.isFinite(Number(draft.budget)) && Number(draft.budget) >= 0) {
    payload.budget = Math.round(Number(draft.budget));
  }

  for (const input of measureInputs()) {
    const key = input.dataset.obMeasure;
    const raw = input.value.trim();
    if (!raw) continue;
    const val = Number(raw);
    if (!Number.isFinite(val) || val <= 0) continue;
    payload[key] = round1(draft.unit === "cm" ? val : val * 2.54);
  }

  return payload;
}

async function skipOnboarding() {
  if (busy || !isOpen()) return;
  busy = true;
  markDoneInStorage();
  closeModal("modal-onboarding");
  if (typeof onDoneNavigate === "function") onDoneNavigate();
  setTimeout(notifyOnboardingDone, 320);
  beginProfileEdit();
  try {
    const result = await api.saveProfile({
      onboarding_completed: true,
      preferred_stores: [],
      ...(langTouched ? { language: draft.language } : {}),
    });
    patch({
      profile: result.profile,
      wardrobe: result.wardrobe,
      outfit: result.outfit,
      saved: result.saved,
      ...(result.vendors ? { vendors: result.vendors } : {}),
    });
  } catch (error) {
    console.warn("Could not persist onboarding skip.", error);
  } finally {
    endProfileEdit();
    busy = false;
  }
}

async function completeOnboarding() {
  if (busy || !isOpen()) return;
  busy = true;
  const finishBtn = document.getElementById("ob-finish");
  const originalLabel = finishBtn?.textContent || t("ob.finish");
  if (finishBtn) {
    finishBtn.disabled = true;
    finishBtn.textContent = t("ob.saving");
  }

  markDoneInStorage();
  beginProfileEdit();
  try {
    const result = await api.saveProfile(buildSubmitPayload());
    patch({
      profile: result.profile,
      wardrobe: result.wardrobe,
      outfit: result.outfit,
      saved: result.saved,
      ...(result.vendors ? { vendors: result.vendors } : {}),
    });
    closeModal("modal-onboarding");
    if (typeof onDoneNavigate === "function") onDoneNavigate();
    toast(t("ob.ready_toast"));
    setTimeout(notifyOnboardingDone, 360);
  } catch (error) {
    toast(error.message || t("ob.save_error_toast"), true);
  } finally {
    endProfileEdit();
    busy = false;
    if (finishBtn) {
      finishBtn.disabled = false;
      finishBtn.textContent = t("ob.finish") || originalLabel;
    }
  }
}

export function shouldShowOnboarding() {
  return (
    !state.owner &&
    state.profile?.onboarding_completed === false &&
    !isDoneInStorage() &&
    !sharedLookIdFromLocation() &&
    !promptFromLocation()
  );
}

export function initOnboarding({ openStylist } = {}) {
  const modal = modalEl();
  if (!modal) return;
  onDoneNavigate = openStylist || null;

  modal.addEventListener("click", (event) => {
    if (event.target.closest("[data-ob-skip]")) {
      event.preventDefault();
      skipOnboarding();
      return;
    }
    const countryBtn = event.target.closest("[data-ob-country]");
    if (countryBtn) {
      selectCountry(countryBtn.dataset.obCountry);
      return;
    }
    const langBtn = event.target.closest("[data-ob-lang]");
    if (langBtn) {
      selectLanguage(langBtn.dataset.obLang, { userTriggered: true });
      return;
    }
    const genderBtn = event.target.closest("[data-ob-gender]");
    if (genderBtn) {
      draft.gender = genderBtn.dataset.obGender;
      renderGenderUI();
      return;
    }
    const ageBtn = event.target.closest("[data-ob-age]");
    if (ageBtn) {
      const picked = ageBtn.dataset.obAge;
      draft.age_range = draft.age_range === picked ? "" : picked;
      renderAgeUI();
      return;
    }
    const fitBtn = event.target.closest("[data-ob-fit]");
    if (fitBtn) {
      draft.fit = fitBtn.dataset.obFit;
      renderFitUI();
      return;
    }
    const shoeSysBtn = event.target.closest("[data-ob-shoe-sys]");
    if (shoeSysBtn) {
      draft.shoe_size_system = shoeSysBtn.dataset.obShoeSys === "US" ? "US" : "EU";
      shoeSystemTouched = true;
      renderShoeUI();
      return;
    }
    const presetBtn = event.target.closest("[data-ob-budget-preset]");
    if (presetBtn) {
      const amount = Number(presetBtn.dataset.obBudgetPreset);
      if (Number.isFinite(amount) && amount >= 0) {
        draft.budget = Math.round(amount);
        budgetEdited = true;
        const input = document.getElementById("ob-budget-input");
        if (input) input.value = String(draft.budget);
        renderBudgetUI();
      }
      return;
    }
    const vibeBtn = event.target.closest("[data-ob-vibe]");
    if (vibeBtn) {
      const vibe = vibeBtn.dataset.obVibe;
      const idx = draft.style_vibes.indexOf(vibe);
      if (idx >= 0) {
        draft.style_vibes.splice(idx, 1);
      } else {
        if (draft.style_vibes.length >= 2) draft.style_vibes.shift();
        draft.style_vibes.push(vibe);
      }
      renderVibesUI();
      return;
    }
    const storeBtn = event.target.closest("[data-ob-store]");
    if (storeBtn) {
      const domain = storeBtn.dataset.obStore;
      if (domain) {
        const idx = draft.preferred_stores.indexOf(domain);
        if (idx >= 0) draft.preferred_stores.splice(idx, 1);
        else draft.preferred_stores.push(domain);
        renderStoresUI();
      }
      return;
    }
    if (event.target.closest("#ob-stores-clear")) {
      draft.preferred_stores = [];
      renderStoresUI();
      return;
    }
    const jumpBtn = event.target.closest("[data-ob-jump]");
    if (jumpBtn) {
      setStep(Number(jumpBtn.dataset.obJump));
    }
  });

  document.getElementById("ob-budget-input")?.addEventListener("input", (event) => {
    budgetEdited = true;
    const raw = event.target.value.trim();
    draft.budget = raw === "" ? "" : Math.max(0, Math.round(Number(raw) || 0));
    renderBudgetUI();
  });

  document.getElementById("ob-back")?.addEventListener("click", () => setStep(step - 1));
  document.getElementById("ob-next")?.addEventListener("click", () => setStep(step + 1));
  document.getElementById("ob-finish")?.addEventListener("click", () => completeOnboarding());

  modal.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && event.target.tagName === "INPUT") {
      event.preventDefault();
      if (step < TOTAL_STEPS) setStep(step + 1);
      else completeOnboarding();
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && isOpen()) {
      event.preventDefault();
      skipOnboarding();
    }
  });

  onChange(() => {
    if (!isOpen()) return;
    const currentLang = getLanguage();
    if (currentLang !== draft.language) {
      draft.language = currentLang;
      renderLanguageUI();
      renderMeasurementUnitsUI();
      renderStoresUI();
    }
  });

  if (shouldShowOnboarding()) {
    hydrateDraftFromProfile();
    openModal("modal-onboarding");
  }
}
