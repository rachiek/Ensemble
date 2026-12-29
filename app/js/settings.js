import { api } from "./api.js";
import { closeModal, escapeHtml, openModal, toast } from "./dom.js";
import { getLanguage, switchLanguage, t, tCountry } from "./i18n.js";
import {
  rebindSession as p2bRebindSession,
  resetConversation as p2bReset,
  start as p2bStart,
  stop as p2bStop,
} from "./p2b-chat.js";
import { beginProfileEdit, emit, endProfileEdit, hydrate, onChange, patch, state } from "./state.js";

const COUNTRY_DEFAULTS = {
  IL: { currency: "ILS", budget: 500 },
  US: { currency: "USD", budget: 150 },
};

let providerDefaults = {};
let imageModels = {};
let savingSettings = false;
let savingPreferredStores = false;
let activeTab = "shops";
let proActivating = false;
let ownerWaitlistLoaded = false;
let plansStep = "pricing"; // "pricing" | "early_access" | "active"
let plansOpenSource = "plans_modal";
let lastActivationJoinedWaitlist = false;

function isProTier(tier) {
  return tier === "pro" || tier === "plus";
}

function shopperHasPro() {
  if (state.owner || state.quota?.unlimited) return false;
  return isProTier(state.quota?.tier) || isProTier(state.profile?.tier);
}

function currentLimits() {
  const fromQuotaFree = state.quota?.plans?.free;
  const fromQuotaPro = state.quota?.plans?.pro || state.quota?.plans?.plus;
  const raw = state.limits || state.settings?.limits || {};
  return {
    free_mannequins_per_day: Number(raw.free_mannequins_per_day ?? fromQuotaFree?.mannequins_per_day ?? 3),
    free_messages_per_day: Number(raw.free_messages_per_day ?? fromQuotaFree?.messages_per_day ?? 25),
    plus_mannequins_per_day: Number(raw.plus_mannequins_per_day ?? fromQuotaPro?.mannequins_per_day ?? 10),
    plus_messages_per_day: Number(raw.plus_messages_per_day ?? fromQuotaPro?.messages_per_day ?? 100),
    global_mannequins_per_day: Number(raw.global_mannequins_per_day ?? state.quota?.mannequins?.global_limit ?? 20),
    global_messages_per_day: Number(raw.global_messages_per_day ?? state.quota?.messages?.global_limit ?? 500),
    plus_price_ils: Number(raw.plus_price_ils ?? fromQuotaPro?.price_ils ?? 19),
    plus_price_usd: Number(raw.plus_price_usd ?? fromQuotaPro?.price_usd ?? 5),
  };
}

function renderHeaderPro() {
  const btn = document.getElementById("btn-header-pro");
  const label = document.getElementById("btn-header-pro-label");
  if (!btn || !label) return;
  const activePro = shopperHasPro();
  btn.classList.toggle("is-active-pro", activePro);
  label.textContent = activePro ? t("header.pro_early_access") : t("header.upgrade_pro");
  btn.title = activePro ? t("header.pro_active_title") : t("header.pro_title");
}

function renderSettingsPlanSummary() {
  const tierEl = document.getElementById("settings-plan-tier");
  const quotaEl = document.getElementById("settings-plan-quota");
  if (!tierEl && !quotaEl) return;
  const quota = state.quota;
  const limits = currentLimits();
  if (state.owner || quota?.unlimited) {
    if (tierEl) tierEl.textContent = t("settings.plan_owner");
    if (quotaEl) {
      const globalUsed = quota?.mannequins?.global_used ?? 0;
      const globalLimit = quota?.mannequins?.global_limit ?? limits.global_mannequins_per_day;
      quotaEl.textContent = t("settings.plan_owner_quota", { used: globalUsed, limit: globalLimit });
    }
    return;
  }
  const activePro = shopperHasPro();
  if (tierEl) {
    tierEl.textContent = activePro
      ? t("settings.plan_pro_early")
      : t("settings.plan_tier", { tier: "Free" });
  }
  if (quotaEl) {
    const defaultM = activePro ? limits.plus_mannequins_per_day : limits.free_mannequins_per_day;
    const defaultC = activePro ? limits.plus_messages_per_day : limits.free_messages_per_day;
    const mRem = quota?.mannequins?.remaining ?? defaultM;
    const mLim = quota?.mannequins?.limit ?? defaultM;
    const cRem = quota?.messages?.remaining ?? defaultC;
    const cLim = quota?.messages?.limit ?? defaultC;
    quotaEl.textContent = t("settings.plan_quota", { mRem, mLim, cRem, cLim });
  }
}

function renderPlansModal() {
  const limits = currentLimits();
  const quota = state.quota;
  const country = String(state.profile?.country || "IL").toUpperCase();
  const currency = String(state.profile?.currency || (country === "US" ? "USD" : "ILS")).toUpperCase();
  const useUsd = country === "US" || currency === "USD";
  const proPrice = useUsd ? `$${limits.plus_price_usd}` : `₪${limits.plus_price_ils}`;
  const zeroPrice = useUsd ? "$0" : "₪0";
  const activePro = shopperHasPro();

  const freePriceEl = document.getElementById("plan-free-price");
  const plusPriceEl = document.getElementById("plan-plus-price");
  if (freePriceEl) freePriceEl.textContent = zeroPrice;
  if (plusPriceEl) plusPriceEl.textContent = proPrice;

  const setNum = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(value);
  };
  setNum("plan-free-mannequins", limits.free_mannequins_per_day);
  setNum("plan-free-messages", limits.free_messages_per_day);
  setNum("plan-plus-mannequins", limits.plus_mannequins_per_day);
  setNum("plan-plus-messages", limits.plus_messages_per_day);

  const freeBadge = document.getElementById("plan-badge-free");
  const plusBadge = document.getElementById("plan-badge-plus");
  if (activePro) {
    if (freeBadge) freeBadge.textContent = t("plans.badge_starter");
    if (plusBadge) plusBadge.textContent = t("plans.badge_active_early");
  } else {
    if (freeBadge) freeBadge.textContent = state.owner ? t("plans.badge_default") : t("plans.badge_current");
    if (plusBadge) plusBadge.textContent = t("plans.badge_recommended");
  }

  const upgradeBtn = document.getElementById("btn-pro-upgrade");
  if (upgradeBtn) {
    upgradeBtn.textContent = t("plans.upgrade_cta", { price: proPrice });
  }

  const earlyBody = document.getElementById("pro-early-body");
  if (earlyBody) {
    earlyBody.textContent = t("plans.early_body", {
      zero: zeroPrice,
      mannequins: limits.plus_mannequins_per_day,
      messages: limits.plus_messages_per_day,
    });
  }

  const mUsed = quota?.mannequins?.used ?? 0;
  const mLim = quota?.mannequins?.limit ?? (activePro ? limits.plus_mannequins_per_day : limits.free_mannequins_per_day);
  const cUsed = quota?.messages?.used ?? 0;
  const cLim = quota?.messages?.limit ?? (activePro ? limits.plus_messages_per_day : limits.free_messages_per_day);

  const activeTitle = document.getElementById("pro-active-title");
  if (activeTitle) {
    activeTitle.textContent = t("plans.active_title", {
      mannequins: limits.plus_mannequins_per_day,
      messages: limits.plus_messages_per_day,
    });
  }
  const activeSub = document.getElementById("pro-active-sub");
  if (activeSub) {
    activeSub.textContent = lastActivationJoinedWaitlist
      ? t("plans.active_sub_email", { mUsed, mLim, cUsed, cLim })
      : t("plans.active_sub", { mUsed, mLim, cUsed, cLim });
  }

  const usageEl = document.getElementById("plans-usage-summary");
  if (usageEl) {
    if (state.owner || quota?.unlimited) {
      const globalUsed = quota?.mannequins?.global_used ?? 0;
      const globalLimit = quota?.mannequins?.global_limit ?? limits.global_mannequins_per_day;
      usageEl.textContent = t("plans.usage_owner", { used: globalUsed, limit: globalLimit });
    } else if (activePro) {
      usageEl.textContent = t("plans.usage_pro", { mUsed, mLim, cUsed, cLim });
    } else if (quota) {
      usageEl.textContent = t("plans.usage_shopper", { mUsed, mLim, cUsed, cLim });
    } else {
      usageEl.textContent = t("plans.usage_default", {
        mLim: limits.free_mannequins_per_day,
        cLim: limits.free_messages_per_day,
      });
    }
  }

  const effectiveStep = activePro && plansStep !== "pricing" ? "active" : plansStep;
  const pricingEl = document.getElementById("plans-step-pricing");
  const earlyEl = document.getElementById("plans-step-early-access");
  const activeEl = document.getElementById("plans-step-active");
  pricingEl?.classList.toggle("is-hidden", effectiveStep !== "pricing");
  earlyEl?.classList.toggle("is-hidden", effectiveStep !== "early_access");
  activeEl?.classList.toggle("is-hidden", effectiveStep !== "active");
}

export function openPlans(source = "plans_modal") {
  plansOpenSource = typeof source === "string" && source ? source : "plans_modal";
  plansStep = shopperHasPro() ? "active" : "pricing";
  const statusEl = document.getElementById("waitlist-status");
  if (statusEl) {
    statusEl.className = "waitlist-status is-hidden";
    statusEl.textContent = "";
  }
  renderPlansModal();
  openModal("modal-plans");
}

function onClickProUpgrade() {
  const country = state.profile?.country || "IL";
  const lang = getLanguage();
  api.proIntent(plansOpenSource, country, lang).catch(() => {
    /* non-blocking demand telemetry */
  });
  plansStep = "early_access";
  const statusEl = document.getElementById("waitlist-status");
  if (statusEl) {
    statusEl.className = "waitlist-status is-hidden";
    statusEl.textContent = "";
  }
  renderPlansModal();
  requestAnimationFrame(() => {
    document.getElementById("waitlist-email")?.focus();
  });
}

async function activateProEarlyAccess({ email = "", requireEmail = false } = {}) {
  if (proActivating) return;
  const input = document.getElementById("waitlist-email");
  const submitBtn = document.getElementById("btn-waitlist-submit");
  const skipBtn = document.getElementById("btn-pro-skip-email");
  const statusEl = document.getElementById("waitlist-status");
  const cleanedEmail = String(email || "").trim();

  if (requireEmail && !cleanedEmail) {
    if (statusEl) {
      statusEl.className = "waitlist-status is-error";
      statusEl.textContent = t("plans.waitlist_invalid");
    }
    input?.focus();
    return;
  }

  proActivating = true;
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = t("plans.unlocking_btn");
  }
  if (skipBtn) skipBtn.disabled = true;
  if (statusEl) {
    statusEl.className = "waitlist-status is-hidden";
    statusEl.textContent = "";
  }
  try {
    const result = await api.activatePro({
      email: cleanedEmail,
      country: state.profile?.country || "IL",
      source: plansOpenSource || "pro_early_access",
    });
    lastActivationJoinedWaitlist = Boolean(result.waitlist?.joined);
    if (input && cleanedEmail) input.value = "";
    plansStep = "active";
    patch({
      ...(result.profile ? { profile: result.profile } : {}),
      ...(result.limits ? { limits: result.limits } : {}),
      ...(result.quota ? { quota: result.quota } : {}),
    });
    document.dispatchEvent(new CustomEvent("ensemble:pro-activated", { detail: result }));
    renderHeaderPro();
    renderSettingsPlanSummary();
    renderPlansModal();
    toast(t("plans.unlocked_toast"));
  } catch (error) {
    if (statusEl) {
      statusEl.className = "waitlist-status is-error";
      statusEl.textContent = error.message || t("plans.waitlist_invalid");
    }
    toast(error.message || t("plans.unlock_failed_toast"), true);
  } finally {
    proActivating = false;
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = t("plans.unlock_free_btn");
    }
    if (skipBtn) skipBtn.disabled = false;
  }
}

async function submitProEmailUnlock(event) {
  event.preventDefault();
  const input = document.getElementById("waitlist-email");
  await activateProEarlyAccess({ email: input?.value || "", requireEmail: true });
}

function renderOwnerDemandStats(demand) {
  if (!demand || typeof demand !== "object") return;
  const clicksEl = document.getElementById("owner-pro-clicks");
  if (clicksEl) {
    const uniq = Number(demand.pro_clicks_unique ?? demand.clicks_unique ?? 0);
    const total = Number(demand.pro_clicks_total ?? demand.clicks_total ?? 0);
    clicksEl.textContent = `${uniq} unique · ${total} total`;
  }
  const actEl = document.getElementById("owner-pro-activations");
  if (actEl) {
    actEl.textContent = String(Number(demand.pro_activations_total ?? demand.activations_total ?? 0));
  }
  const countEl = document.getElementById("owner-waitlist-count");
  if (countEl && demand.waitlist_count !== undefined) {
    countEl.textContent = String(demand.waitlist_count);
  }
}

function fillLimitsSettings() {
  if (!state.owner) return;
  const limits = currentLimits();
  const setVal = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.value = String(value);
  };
  setVal("limit-free-mannequins", limits.free_mannequins_per_day);
  setVal("limit-free-messages", limits.free_messages_per_day);
  setVal("limit-global-mannequins", limits.global_mannequins_per_day);
  setVal("limit-plus-mannequins", limits.plus_mannequins_per_day);
  setVal("limit-plus-messages", limits.plus_messages_per_day);
  setVal("limit-pro-price-ils", limits.plus_price_ils);
  setVal("limit-pro-price-usd", limits.plus_price_usd);

  const usageEl = document.getElementById("owner-global-usage");
  if (usageEl) {
    const mUsed = state.quota?.mannequins?.global_used ?? 0;
    const mCap = state.quota?.mannequins?.global_limit ?? limits.global_mannequins_per_day;
    const cUsed = state.quota?.messages?.global_used ?? 0;
    usageEl.textContent = `Today site-wide: ${mUsed} / ${mCap} mannequins · ${cUsed} messages.`;
  }

  const countEl = document.getElementById("owner-waitlist-count");
  if (countEl && state.settings?.waitlist_count !== undefined) {
    countEl.textContent = String(state.settings.waitlist_count);
  }
  if (state.settings?.pro_demand) {
    renderOwnerDemandStats(state.settings.pro_demand);
  }
}

async function loadOwnerWaitlist() {
  if (!state.owner) return;
  const listEl = document.getElementById("owner-waitlist-list");
  const countEl = document.getElementById("owner-waitlist-count");
  try {
    const data = await api.getWaitlist();
    ownerWaitlistLoaded = true;
    const entries = Array.isArray(data.entries) ? data.entries : [];
    if (countEl) countEl.textContent = String(data.count ?? entries.length);
    if (data.pro_demand) renderOwnerDemandStats(data.pro_demand);
    if (!listEl) return;
    if (!entries.length) {
      listEl.innerHTML = '<p class="settings-note">No waitlist signups yet.</p>';
      return;
    }
    listEl.innerHTML = entries
      .slice()
      .reverse()
      .map((entry) => {
        const when = entry.created_at
          ? new Date(entry.created_at * 1000).toLocaleDateString(undefined, {
              month: "short",
              day: "numeric",
            })
          : "";
        return `<div class="owner-waitlist__row">
          <span>${escapeHtml(entry.email)}</span>
          <small>${escapeHtml(entry.country || "IL")}${when ? ` · ${escapeHtml(when)}` : ""}</small>
        </div>`;
      })
      .join("");
  } catch (error) {
    if (listEl) {
      listEl.innerHTML = `<p class="settings-note is-error">${escapeHtml(error.message || "Could not load waitlist.")}</p>`;
    }
  }
}

function syncLanguageSwitch() {
  const select = document.getElementById("language-switch");
  if (!select) return;
  const lang = getLanguage();
  if (select.value !== lang) select.value = lang;
}

function syncCurrencySwitch() {
  const select = document.getElementById("currency-switch");
  if (!select) return;
  const currency = String(state.profile?.currency || "ILS").toUpperCase();
  if (select.value !== currency) select.value = currency;
}

function syncCountrySwitch() {
  const select = document.getElementById("country-switch");
  if (!select) return;
  const country = String(state.profile?.country || "IL").toUpperCase();
  if (select.value !== country) select.value = country;
}

async function onLanguageSwitchChange(event) {
  const next = String(event.target?.value || "").toLowerCase();
  if (next !== "he" && next !== "en") return;
  await switchLanguage(next);
}

async function switchCountry(event) {
  const select = event.target;
  const next = String(select.value || "").toUpperCase();
  const current = String(state.profile?.country || "IL").toUpperCase();
  if (!next || next === current) {
    syncCountrySwitch();
    return;
  }
  const prevDefaults = COUNTRY_DEFAULTS[current] || COUNTRY_DEFAULTS.IL;
  const nextDefaults = COUNTRY_DEFAULTS[next] || COUNTRY_DEFAULTS.IL;
  const payload = { country: next, currency: nextDefaults.currency };
  if (Number(state.profile?.budget) === prevDefaults.budget) {
    payload.budget = nextDefaults.budget;
  }
  select.disabled = true;
  beginProfileEdit();
  try {
    const result = await api.saveProfile(payload);
    patch({
      profile: result.profile,
      wardrobe: result.wardrobe,
      outfit: result.outfit,
      saved: result.saved,
      vendors: result.vendors ?? state.vendors,
    });
    const budgetUnit = document.getElementById("budget-modal-unit");
    if (budgetUnit) budgetUnit.textContent = result.profile?.currency || nextDefaults.currency;
    syncCurrencySwitch();
    renderVendors();
    toast(
      t("settings.country_switched_toast", {
        country: tCountry(next),
        currency: result.profile?.currency || nextDefaults.currency,
      }),
    );
  } catch (error) {
    select.value = current;
    toast(error.message, true);
  } finally {
    endProfileEdit();
    select.disabled = false;
    syncCountrySwitch();
    syncCurrencySwitch();
  }
}

async function switchCurrency(event) {
  const select = event.target;
  const next = String(select.value || "").toUpperCase();
  const current = String(state.profile?.currency || "ILS").toUpperCase();
  if (!next || next === current) {
    syncCurrencySwitch();
    return;
  }
  select.disabled = true;
  beginProfileEdit();
  try {
    const result = await api.saveProfile({ currency: next });
    patch({ profile: result.profile, wardrobe: result.wardrobe, outfit: result.outfit, saved: result.saved });
    const budgetUnit = document.getElementById("budget-modal-unit");
    if (budgetUnit) budgetUnit.textContent = state.profile?.currency || next;
    toast(t("settings.currency_switched_toast", { currency: next }));
  } catch (error) {
    select.value = current;
    toast(error.message, true);
  } finally {
    endProfileEdit();
    select.disabled = false;
    syncCurrencySwitch();
  }
}

/* ---------------- tabs & role gating ---------------- */

function setSettingsTab(tab) {
  const isOwner = Boolean(state.owner);
  const allowed = isOwner ? ["shops", "engine", "region"] : ["shops", "region"];
  activeTab = allowed.includes(tab) ? tab : "shops";

  const tabsNav = document.getElementById("settings-tabs");
  if (tabsNav) {
    tabsNav.classList.toggle("is-hidden", !isOwner);
    tabsNav.querySelectorAll("[data-settings-tab]").forEach((btn) => {
      const match = btn.dataset.settingsTab === activeTab;
      btn.classList.toggle("is-active", match);
      btn.setAttribute("aria-selected", match ? "true" : "false");
    });
  }

  const shopsPanel = document.getElementById("settings-panel-shops");
  const enginePanel = document.getElementById("settings-panel-engine");
  const regionPanel = document.getElementById("settings-panel-region");

  if (isOwner) {
    shopsPanel?.classList.toggle("is-hidden", activeTab !== "shops");
    enginePanel?.classList.toggle("is-hidden", activeTab !== "engine");
    regionPanel?.classList.toggle("is-hidden", activeTab !== "region");
  } else {
    // Visitors see a single calm view: Region + Connected Shops + collapsible Owner sign in.
    shopsPanel?.classList.remove("is-hidden");
    regionPanel?.classList.remove("is-hidden");
    enginePanel?.classList.add("is-hidden");
  }

  const ownerLoginSection = document.getElementById("owner-login-section");
  if (ownerLoginSection) {
    const showLogin = !isOwner && state.owner_auth_configured !== false;
    ownerLoginSection.classList.toggle("is-hidden", !showLogin);
  }

  const ownerFooter = document.getElementById("owner-session-bar");
  if (ownerFooter) {
    const showLogout = isOwner && state.owner_auth_configured !== false;
    ownerFooter.classList.toggle("is-hidden", !showLogout);
  }

  const eyebrow = document.getElementById("settings-eyebrow");
  const title = document.getElementById("settings-title");
  if (eyebrow) eyebrow.textContent = isOwner ? t("settings.eyebrow_owner") : t("settings.eyebrow_visitor");
  if (title) title.textContent = isOwner ? t("settings.title_owner") : t("settings.title_visitor");
}

/* ---------------- vendors & preferred stores ---------------- */

function renderPreferredStores() {
  const wrap = document.getElementById("settings-preferred-stores");
  if (!wrap) return;
  const country = String(state.profile?.country || "IL").toUpperCase();
  const countryEl = document.getElementById("settings-preferred-country");
  if (countryEl) countryEl.textContent = tCountry(country);

  const vendors = Array.isArray(state.vendors) ? state.vendors : [];
  const validDomains = new Set(vendors.map((v) => v.domain));
  const preferred = Array.isArray(state.profile?.preferred_stores)
    ? state.profile.preferred_stores.filter((d) => validDomains.has(d))
    : [];

  const clearBtn = document.getElementById("settings-preferred-clear");
  if (clearBtn) clearBtn.classList.toggle("is-hidden", preferred.length === 0);

  const noteEl = document.getElementById("settings-preferred-note");
  if (noteEl) {
    noteEl.textContent = preferred.length
      ? preferred.length === 1
        ? t("settings.preferred_note_selected_one")
        : t("settings.preferred_note_selected_many", { count: preferred.length })
      : vendors.length === 1
        ? t("settings.preferred_note_all_one")
        : t("settings.preferred_note_all_many", { count: vendors.length });
  }

  wrap.innerHTML = vendors
    .map((vendor) => {
      const active = preferred.includes(vendor.domain);
      return `<button type="button" class="vibe-chip${active ? " is-active" : ""}" data-settings-preferred-store="${escapeHtml(
        vendor.domain,
      )}" aria-pressed="${active ? "true" : "false"}">${escapeHtml(vendor.name)}</button>`;
    })
    .join("");
}

async function savePreferredStores(nextDomains) {
  if (savingPreferredStores) return;
  savingPreferredStores = true;
  beginProfileEdit();
  try {
    const result = await api.saveProfile({ preferred_stores: nextDomains });
    patch({
      profile: result.profile,
      wardrobe: result.wardrobe,
      outfit: result.outfit,
      saved: result.saved,
      ...(result.vendors ? { vendors: result.vendors } : {}),
    });
    renderPreferredStores();
  } catch (error) {
    toast(error.message || t("settings.preferred_error_toast"), true);
  } finally {
    endProfileEdit();
    savingPreferredStores = false;
  }
}

function togglePreferredStore(domain) {
  if (!domain) return;
  const validDomains = new Set((state.vendors || []).map((v) => v.domain));
  const current = Array.isArray(state.profile?.preferred_stores)
    ? state.profile.preferred_stores.filter((d) => validDomains.has(d))
    : [];
  const next = current.includes(domain)
    ? current.filter((d) => d !== domain)
    : [...current, domain];
  savePreferredStores(next);
}

function renderVendors() {
  renderPreferredStores();
  const list = document.getElementById("vendor-list");
  if (!list) return;
  const label = document.getElementById("vendor-country-label");
  if (label) {
    const country = String(state.profile?.country || "IL").toUpperCase();
    label.textContent = tCountry(country);
  }
  const disconnectTitle = escapeHtml(t("settings.disconnect_title"));
  list.innerHTML = state.vendors
    .map(
      (vendor) => `<div class="vendor-row">
        <span>${escapeHtml(vendor.name)} <small dir="ltr">${escapeHtml(vendor.domain)}</small></span>
        <button type="button" data-remove-vendor="${escapeHtml(vendor.domain)}" title="${disconnectTitle}" aria-label="${disconnectTitle}: ${escapeHtml(vendor.name)}">×</button>
      </div>`
    )
    .join("");
}

async function addVendor(event) {
  event.preventDefault();
  const domainInput = document.getElementById("vendor-domain");
  const nameInput = document.getElementById("vendor-name");
  const domain = domainInput?.value.trim();
  if (!domain) {
    toast(t("settings.enter_domain_toast"), true);
    return;
  }
  const submit = document.getElementById("btn-add-vendor");
  if (submit) {
    submit.disabled = true;
    submit.textContent = t("settings.checking_btn");
  }
  try {
    const result = await api.addVendor(domain, nameInput?.value.trim() || "");
    patch({ vendors: result.vendors });
    if (domainInput) domainInput.value = "";
    if (nameInput) nameInput.value = "";
    renderVendors();
    toast(t("settings.shop_connected_toast"));
  } catch (error) {
    toast(error.message, true);
  } finally {
    if (submit) {
      submit.disabled = false;
      submit.textContent = t("settings.add_btn");
    }
  }
}

async function removeVendor(domain) {
  try {
    const result = await api.removeVendor(domain);
    patch({
      vendors: result.vendors,
      ...(result.profile ? { profile: result.profile } : {}),
    });
    renderVendors();
    toast(t("settings.shop_disconnected_toast"));
  } catch (error) {
    toast(error.message, true);
  }
}

/* ---------------- owner auth ---------------- */

async function submitOwnerLogin(event) {
  event.preventDefault();
  const input = document.getElementById("owner-password");
  const button = document.getElementById("btn-owner-login");
  const errorEl = document.getElementById("owner-login-error");
  const password = input?.value || "";
  if (!password.trim()) {
    if (errorEl) {
      errorEl.textContent = t("settings.enter_owner_pw");
      errorEl.classList.remove("is-hidden");
    }
    input?.focus();
    return;
  }
  if (errorEl) {
    errorEl.textContent = "";
    errorEl.classList.add("is-hidden");
  }
  if (button) {
    button.disabled = true;
    button.textContent = t("settings.signing_in_btn");
  }
  try {
    const result = await api.ownerLogin(password);
    if (result && result.profile) {
      hydrate(result);
    } else {
      const boot = await api.bootstrap();
      hydrate(boot);
    }
    emit();
    await p2bRebindSession();
    if (input) input.value = "";
    const disclosure = document.getElementById("owner-login-section");
    if (disclosure) disclosure.open = false;
    fillSettings();
    setSettingsTab("shops");
    toast(t("settings.signed_in_toast"));
  } catch (error) {
    if (errorEl) {
      errorEl.textContent = error.message || t("settings.incorrect_pw");
      errorEl.classList.remove("is-hidden");
    }
    input?.focus();
    input?.select();
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = t("settings.signin_btn");
    }
  }
}

async function ownerLogout() {
  const button = document.getElementById("btn-owner-logout");
  if (button) {
    button.disabled = true;
    button.textContent = t("settings.signing_out_btn");
  }
  try {
    await api.ownerLogout();
    const boot = await api.bootstrap();
    hydrate(boot);
    p2bStop();
    p2bReset();
    emit();
    if (state.settings?.prompt2bot?.enabled && state.settings?.prompt2bot?.public_id) {
      p2bStart(state.settings.prompt2bot);
    }
    fillSettings();
    setSettingsTab("shops");
    toast(t("settings.signed_out_toast"));
  } catch (error) {
    toast(error.message, true);
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = t("settings.signout_owner");
    }
  }
}

/* ---------------- owner engine settings ---------------- */

function toggleBaseUrl() {
  const provider = document.getElementById("provider-select")?.value;
  const field = document.getElementById("base-url-field");
  if (!field) return;
  field.classList.toggle("is-hidden", provider !== "custom");
}

function fillImageSettings(settings) {
  const image = settings?.image || {};
  const provider = document.getElementById("image-provider");
  if (provider) provider.value = image.choice || "";
  const model = document.getElementById("image-model");
  if (model) {
    model.value = image.model || "";
    model.placeholder = imageModels[image.provider] || "gpt-image-1";
  }
  const base = document.getElementById("image-base-url");
  if (base) base.value = image.base_url || "";
  const key = document.getElementById("image-key");
  if (key) {
    key.value = "";
    key.placeholder = image.own_key
      ? "•••••••• saved — leave blank to keep"
      : settings?.prompt2bot?.enabled
      ? "Paste your Google AI Studio key"
      : "Leave blank to reuse your chat key";
  }
  updateImageUI();
}

function updateImageUI() {
  const image = state.settings?.image || {};
  const choice = document.getElementById("image-provider")?.value ?? image.choice ?? "";
  const baseField = document.getElementById("image-base-field");
  if (baseField) baseField.classList.toggle("is-hidden", choice !== "custom");

  const status = document.getElementById("image-status");
  if (status) {
    let text;
    if (choice !== (image.choice || "")) {
      text = "Save to apply the new image provider.";
    } else if (choice === "none") {
      text = "Mannequin renders are off.";
    } else if (!image.provider) {
      text = "Auto is Nano Banana (Google Gemini image) by default. Pick OpenAI or Custom to use a different renderer.";
    } else if (!image.ready) {
      const chatProvider = state.settings?.provider || "openai";
      const name = image.provider === "gemini" ? "Nano Banana (Gemini)" : "OpenAI";
      const article = image.provider === "gemini" ? "a" : "an";
      if (image.provider === chatProvider) {
        text =
          image.choice === ""
            ? `Add ${article} ${name} key above — the chat key renders the look too.`
            : `Add ${article} ${name} key below, or set the image provider to Auto to reuse your chat key.`;
      } else {
        text = `Add ${article} ${name} key below, or switch the chat provider to ${name} to reuse its key.`;
      }
    } else {
      const source = image.own_key
        ? "separate image key"
        : image.key_source === "environment"
        ? "key from the environment"
        : image.has_key
        ? "chat key"
        : "no key needed";
      text = `Ready · ${image.model} · ${source}.`;
    }
    status.textContent = text;
    status.className = "settings-note";
  }

  const clear = document.getElementById("btn-clear-image-key");
  if (clear) clear.hidden = !image.own_key;
}

function onImageProviderChange() {
  const choice = document.getElementById("image-provider")?.value || "";
  const model = document.getElementById("image-model");
  if (model) {
    const known = Object.values(imageModels);
    if (!model.value.trim() || known.includes(model.value)) {
      model.value = imageModels[choice] || "";
    }
    model.placeholder =
      imageModels[choice] || (choice === "custom" ? "local model name" : "gpt-image-1");
  }
  updateImageUI();
}

function fillP2bSettings(settings) {
  const p2b = settings?.prompt2bot || {};
  const enabled = document.getElementById("p2b-enabled");
  if (enabled) enabled.checked = Boolean(p2b.enabled);
  const token = document.getElementById("p2b-token");
  if (token) {
    token.value = "";
    token.placeholder = p2b.has_token ? "•••••••• saved — leave blank to keep" : "p2b_…";
  }
  const botId = document.getElementById("p2b-bot-id");
  if (botId) botId.value = p2b.bot_id || "";
  const publicId = document.getElementById("p2b-public-id");
  if (publicId) publicId.value = p2b.public_id || "";
  const base = document.getElementById("p2b-base-url");
  if (base) base.value = p2b.base_url || "";
  updateP2bUI();
}

function updateP2bUI() {
  const p2b = state.settings?.prompt2bot || {};
  const status = document.getElementById("p2b-status");
  if (!status) return;
  const typedToken = document.getElementById("p2b-token")?.value.trim() || "";
  const typedBot = document.getElementById("p2b-bot-id")?.value.trim() || "";
  const typedPublic = document.getElementById("p2b-public-id")?.value.trim() || "";
  const typedBase = document.getElementById("p2b-base-url")?.value.trim() || "";
  const enabled = Boolean(document.getElementById("p2b-enabled")?.checked);
  let text = "";
  let kind = "";

  if (!p2b.has_token && !typedToken) {
    text = "Paste the API token from prompt2bot → Settings → API.";
  } else if (!p2b.bot_id && !typedBot) {
    text = "Add the bot ID from the bot's dashboard.";
  } else if (!p2b.public_id && !typedPublic) {
    text = "Add the bot's Alice & Bot public ID, then press Connect & publish.";
  } else if (!p2b.base_url && !typedBase) {
    text = "Add the public HTTPS app URL, then publish the tools.";
  } else if (p2b.last_error) {
    text = p2b.last_error;
    kind = "is-error";
  } else if (!p2b.tools_ready) {
    text = "Press Connect & publish tools to finish setup.";
  } else {
    const when = p2b.configured_at
      ? new Date(p2b.configured_at * 1000).toLocaleString(undefined, {
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        })
      : "";
    const name = p2b.bot_name || "your bot";
    text = `Connected to ${name} · tools published${when ? ` ${when}` : ""}.`;
    kind = "is-ok";
    if (!enabled) {
      text += " Switched off — the chat still uses the model above.";
    }
  }
  status.textContent = text;
  status.className = `settings-note${kind ? ` ${kind}` : ""}`;
}

async function provisionP2b() {
  if (!window.confirm("This replaces your bot's system prompt and custom tools. Continue?")) return;
  const button = document.getElementById("btn-p2b-publish");
  const status = document.getElementById("p2b-status");
  const saved = await saveSettings({ silent: true });
  if (!saved) return;
  const p2b = saved.settings.prompt2bot || {};
  if (!p2b.has_token) {
    toast("Add the prompt2bot API token first.", true);
    return;
  }
  if (!p2b.bot_id) {
    toast("Add the bot ID first.", true);
    return;
  }
  if (!p2b.base_url) {
    toast("Add the public HTTPS app URL first.", true);
    return;
  }
  if (button) {
    button.disabled = true;
    button.textContent = "Publishing…";
  }
  if (status) {
    status.className = "settings-note";
    status.textContent = p2b.has_webhook_secret
      ? "Publishing tools…"
      : "Creating the webhook secret and publishing tools…";
  }
  try {
    const result = await api.p2bProvision(
      p2b.has_webhook_secret ? {} : { rotate_secret: "confirm" },
    );
    patch({ settings: result.settings });
    fillP2bSettings(result.settings);
    const name = result.prompt2bot?.bot?.name || "your bot";
    const count = result.prompt2bot?.tools?.length || 0;
    if (status) {
      status.className = "settings-note is-ok";
      status.textContent = `Published ${count} tools to ${name}. The chat is ready.`;
    }
    toast("prompt2bot connected.");
  } catch (error) {
    if (error.data?.settings) {
      patch({ settings: error.data.settings });
      fillP2bSettings(error.data.settings);
    }
    if (status) {
      status.className = "settings-note is-error";
      status.textContent = error.message;
    }
    toast(error.message, true);
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "Connect & publish tools";
    }
  }
}

async function disconnectP2b() {
  if (!window.confirm("Disconnect prompt2bot and forget the saved token?")) return;
  try {
    const result = await api.p2bDisconnect();
    patch({ settings: result.settings });
    fillP2bSettings(result.settings);
    toast("prompt2bot disconnected.");
  } catch (error) {
    toast(error.message, true);
  }
}

function fillSettings() {
  const settings = state.settings || {};
  providerDefaults = state.defaults?.models || {};
  imageModels = state.defaults?.image_models || {
    openai: "gpt-image-1",
    gemini: "gemini-3.1-flash-image",
    custom: "",
  };

  syncCountrySwitch();
  syncCurrencySwitch();
  syncLanguageSwitch();
  renderVendors();

  if (!state.owner) return;

  const provider = document.getElementById("provider-select");
  if (provider) provider.value = settings.provider || "openai";
  const model = document.getElementById("model-input");
  if (model) {
    model.value = settings.model || "";
    model.placeholder = providerDefaults[settings.provider || "openai"] || "model name";
  }
  const key = document.getElementById("key-input");
  if (key) {
    key.value = "";
    key.placeholder = settings.has_key ? "•••••••• saved — leave blank to keep" : "sk-…";
  }
  const base = document.getElementById("base-url-input");
  if (base) base.value = settings.base_url || "";

  const hint = document.getElementById("model-hint");
  if (hint) hint.textContent = `Suggested: ${providerDefaults[settings.provider || "openai"] || "your provider's model name"}`;
  const keyStatus = document.getElementById("key-status");
  if (keyStatus) {
    keyStatus.textContent = settings.has_key
      ? `A key is saved (${settings.key_source || "settings"}). It never leaves this server except to call your provider.`
      : "No key saved yet. Ensemble calls your provider directly from this server.";
  }
  const testResult = document.getElementById("settings-test-result");
  if (testResult) {
    testResult.textContent = "";
    testResult.className = "settings-note";
  }
  toggleBaseUrl();
  fillImageSettings(settings);
  fillP2bSettings(settings);
  fillLimitsSettings();
  renderSettingsPlanSummary();
}

export function openSettings(tab = "shops") {
  fillSettings();
  setSettingsTab(tab);
  if (state.owner && !ownerWaitlistLoaded) {
    loadOwnerWaitlist();
  }
  openModal("modal-settings");
}

function onProviderChange() {
  const provider = document.getElementById("provider-select")?.value;
  const model = document.getElementById("model-input");
  const previousDefault = Object.values(providerDefaults).some((value) => value === model?.value);
  if (model && (!model.value.trim() || previousDefault)) {
    model.value = providerDefaults[provider] || "";
  }
  if (model) model.placeholder = providerDefaults[provider] || "model name";
  const hint = document.getElementById("model-hint");
  if (hint) hint.textContent = `Suggested: ${providerDefaults[provider] || "your provider's model name"}`;
  toggleBaseUrl();
}

async function saveSettings({ silent = false } = {}) {
  if (savingSettings) return null;
  savingSettings = true;
  try {
    const payload = {
      provider: document.getElementById("provider-select")?.value || "openai",
      model: document.getElementById("model-input")?.value.trim() || "",
      base_url: document.getElementById("base-url-input")?.value.trim() || "",
      image: {
        provider: document.getElementById("image-provider")?.value ?? "",
        model: document.getElementById("image-model")?.value.trim() || "",
        base_url: document.getElementById("image-base-url")?.value.trim() || "",
      },
      prompt2bot: {
        enabled: Boolean(document.getElementById("p2b-enabled")?.checked),
        bot_id: document.getElementById("p2b-bot-id")?.value.trim() || "",
        public_id: document.getElementById("p2b-public-id")?.value.trim() || "",
        base_url: document.getElementById("p2b-base-url")?.value.trim() || "",
      },
      limits: {
        free_mannequins_per_day: Number(document.getElementById("limit-free-mannequins")?.value ?? 3),
        free_messages_per_day: Number(document.getElementById("limit-free-messages")?.value ?? 25),
        global_mannequins_per_day: Number(document.getElementById("limit-global-mannequins")?.value ?? 20),
        plus_mannequins_per_day: Number(document.getElementById("limit-plus-mannequins")?.value ?? 10),
        plus_messages_per_day: Number(document.getElementById("limit-plus-messages")?.value ?? 100),
        plus_price_ils: Number(document.getElementById("limit-pro-price-ils")?.value ?? 19),
        plus_price_usd: Number(document.getElementById("limit-pro-price-usd")?.value ?? 5),
      },
    };
    const key = document.getElementById("key-input")?.value.trim();
    if (key) payload.api_key = key;
    const imageKey = document.getElementById("image-key")?.value.trim();
    if (imageKey) payload.image.api_key = imageKey;
    const p2bToken = document.getElementById("p2b-token")?.value.trim();
    if (p2bToken) payload.prompt2bot.api_token = p2bToken;
    const result = await api.saveSettings(payload);
    patch({
      settings: result.settings,
      ...(result.limits ? { limits: result.limits } : {}),
      ...(result.quota ? { quota: result.quota } : {}),
    });
    fillImageSettings(result.settings);
    fillP2bSettings(result.settings);
    fillLimitsSettings();
    renderSettingsPlanSummary();
    renderPlansModal();
    const keyStatus = document.getElementById("key-status");
    if (keyStatus && result.settings.has_key) {
      keyStatus.textContent = "Key saved. It stays on this server and is only sent to your provider.";
    }
    if (key) {
      const keyInput = document.getElementById("key-input");
      if (keyInput) {
        keyInput.value = "";
        keyInput.placeholder = "•••••••• saved — leave blank to keep";
      }
    }
    if (!silent) toast("Settings saved.");
    return result;
  } catch (error) {
    toast(error.message, true);
    return null;
  } finally {
    savingSettings = false;
  }
}

async function testConnection() {
  const button = document.getElementById("btn-test-key");
  const resultEl = document.getElementById("settings-test-result");
  const saved = await saveSettings({ silent: true });
  if (!saved) return;
  if (button) {
    button.disabled = true;
    button.textContent = "Testing…";
  }
  if (resultEl) {
    resultEl.className = "settings-note";
    resultEl.textContent = "Calling the model…";
  }
  try {
    const result = await api.testKey();
    if (resultEl) {
      resultEl.className = "settings-note is-ok";
      resultEl.textContent = `Connected to ${result.provider} · ${result.model} · ${result.ms}ms`;
    }
    toast("Model connected.");
  } catch (error) {
    if (resultEl) {
      resultEl.className = "settings-note is-error";
      resultEl.textContent = error.message;
    }
    toast(error.message, true);
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "Test connection";
    }
  }
}

async function clearKey() {
  if (!window.confirm("Remove the saved API key?")) return;
  try {
    const result = await api.saveSettings({ clear_key: true });
    patch({ settings: result.settings });
    const key = document.getElementById("key-input");
    if (key) key.placeholder = "sk-…";
    const keyStatus = document.getElementById("key-status");
    if (keyStatus) keyStatus.textContent = "Key removed.";
    toast("API key removed.");
  } catch (error) {
    toast(error.message, true);
  }
}

async function clearImageKey() {
  if (!window.confirm("Remove the separate image key?")) return;
  try {
    const result = await api.saveSettings({ image: { clear_key: true } });
    patch({ settings: result.settings });
    fillImageSettings(result.settings);
    toast("Image key removed.");
  } catch (error) {
    toast(error.message, true);
  }
}

async function resetChat() {
  if (!window.confirm(t("settings.reset_chat_confirm"))) return;
  try {
    const result = await api.resetChat();
    patch({ chat: result.chat });
    document.dispatchEvent(new CustomEvent("ensemble:chat-reset"));
    toast(t("settings.chat_cleared_toast"));
    closeModal("modal-settings");
  } catch (error) {
    toast(error.message, true);
  }
}

export function initSettings() {
  document.getElementById("btn-settings")?.addEventListener("click", () => openSettings("shops"));
  document.getElementById("btn-banner-settings")?.addEventListener("click", () => openSettings("engine"));
  document.addEventListener("ensemble:open-settings", (event) => {
    openSettings(event?.detail?.tab || (state.owner ? "engine" : "shops"));
  });

  document.getElementById("settings-tabs")?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-settings-tab]");
    if (btn) setSettingsTab(btn.dataset.settingsTab);
  });

  document.getElementById("currency-switch")?.addEventListener("change", switchCurrency);
  document.getElementById("country-switch")?.addEventListener("change", switchCountry);
  document.getElementById("language-switch")?.addEventListener("change", onLanguageSwitchChange);

  document.getElementById("owner-login-form")?.addEventListener("submit", submitOwnerLogin);
  document.getElementById("btn-owner-logout")?.addEventListener("click", ownerLogout);

  document.getElementById("settings-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    saveSettings();
  });
  document.getElementById("provider-select")?.addEventListener("change", onProviderChange);
  document.getElementById("btn-test-key")?.addEventListener("click", testConnection);
  document.getElementById("btn-clear-key")?.addEventListener("click", clearKey);
  document.getElementById("image-provider")?.addEventListener("change", onImageProviderChange);
  document.getElementById("btn-clear-image-key")?.addEventListener("click", clearImageKey);
  document.getElementById("p2b-enabled")?.addEventListener("change", updateP2bUI);
  for (const id of ["p2b-token", "p2b-bot-id", "p2b-public-id", "p2b-base-url"]) {
    document.getElementById(id)?.addEventListener("input", updateP2bUI);
  }
  document.getElementById("btn-p2b-publish")?.addEventListener("click", provisionP2b);
  document.getElementById("btn-p2b-disconnect")?.addEventListener("click", disconnectP2b);
  document.getElementById("btn-reset-chat")?.addEventListener("click", resetChat);
  document.getElementById("btn-clear-chat")?.addEventListener("click", resetChat);

  document.getElementById("btn-add-vendor")?.addEventListener("click", addVendor);
  for (const id of ["vendor-domain", "vendor-name"]) {
    document.getElementById(id)?.addEventListener("keydown", (event) => {
      if (event.key === "Enter") addVendor(event);
    });
  }
  document.getElementById("vendor-list")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-remove-vendor]");
    if (button) removeVendor(button.dataset.removeVendor);
  });
  document.getElementById("settings-preferred-stores")?.addEventListener("click", (event) => {
    const chip = event.target.closest("[data-settings-preferred-store]");
    if (chip) togglePreferredStore(chip.dataset.settingsPreferredStore);
  });
  document.getElementById("settings-preferred-clear")?.addEventListener("click", () => {
    savePreferredStores([]);
  });

  document.getElementById("btn-header-pro")?.addEventListener("click", () => openPlans("header"));
  document.getElementById("btn-open-plans")?.addEventListener("click", () => openPlans("composer_foot"));
  document.getElementById("btn-settings-open-plans")?.addEventListener("click", () => {
    closeModal("modal-settings");
    openPlans("settings");
  });
  document.addEventListener("ensemble:open-plans", (event) => {
    openPlans(event?.detail?.source || "limit_cta");
  });
  document.getElementById("btn-pro-upgrade")?.addEventListener("click", onClickProUpgrade);
  document.getElementById("waitlist-form")?.addEventListener("submit", submitProEmailUnlock);
  document.getElementById("btn-pro-skip-email")?.addEventListener("click", () => {
    activateProEarlyAccess({ email: "", requireEmail: false });
  });
  document.getElementById("btn-pro-back")?.addEventListener("click", () => {
    plansStep = "pricing";
    renderPlansModal();
  });
  document.getElementById("owner-waitlist-details")?.addEventListener("toggle", (event) => {
    if (event.target.open && state.owner) loadOwnerWaitlist();
  });

  syncCountrySwitch();
  syncCurrencySwitch();
  syncLanguageSwitch();
  setSettingsTab("shops");
  renderHeaderPro();
  renderSettingsPlanSummary();
  renderPlansModal();

  onChange(() => {
    syncCurrencySwitch();
    syncCountrySwitch();
    syncLanguageSwitch();
    renderVendors();
    renderHeaderPro();
    renderSettingsPlanSummary();
    renderPlansModal();
    if (state.owner) fillLimitsSettings();
    setSettingsTab(activeTab);
  });
}
