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
let authSubmitting = false;
let ownerWaitlistLoaded = false;
let ownerStatsLoaded = false;
let ownerStatsLoading = false;
let ownerStatsData = null;
let ownerStatsSeries = "sessions"; // "sessions" | "renders" | "clicks" | "pro_clicks"
let ownerStatsUpdatedAt = 0;
let plansStep = "pricing"; // "pricing" | "auth" | "early_access" | "active"
let proAuthMode = "register"; // "register" | "login"
let authModalMode = "login"; // "register" | "login"
let plansOpenSource = "plans_modal";
let lastActivationJoinedWaitlist = false;
let lastActivatedEmail = "";
let googleScriptPromise = null;
let googleActiveContext = "modal"; // "modal" | "pro"

function isProTier(tier) {
  return tier === "pro" || tier === "plus";
}

function shopperHasPro() {
  if (state.owner || state.quota?.unlimited) return false;
  return isProTier(state.quota?.tier) || isProTier(state.profile?.tier);
}

function userDisplayName(user) {
  if (!user) return "";
  const rawName = String(user.name || "").trim();
  if (rawName) return rawName.split(/\s+/)[0].slice(0, 16);
  const email = String(user.email || "").trim();
  if (email.includes("@")) return email.split("@")[0].slice(0, 16);
  return email.slice(0, 16);
}

function userInitial(user) {
  const source = String(user?.name || user?.email || "E").trim();
  return (source[0] || "E").toUpperCase();
}

function isEmailFormat(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(email || "").trim());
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

function renderHeaderAccount() {
  const btn = document.getElementById("btn-header-account");
  const avatar = document.getElementById("btn-header-account-avatar");
  const label = document.getElementById("btn-header-account-label");
  if (!btn || !label) return;
  btn.classList.toggle("is-hidden", Boolean(state.owner));
  if (state.owner) return;
  const user = state.user;
  const signedIn = Boolean(user && user.email);
  btn.classList.toggle("is-signed-in", signedIn);
  if (avatar) {
    avatar.classList.toggle("is-hidden", !signedIn);
    avatar.textContent = signedIn ? userInitial(user) : "";
  }
  label.textContent = signedIn ? userDisplayName(user) : t("header.sign_in");
  btn.title = signedIn ? `${t("header.account_title")} (${user.email})` : t("header.sign_in_title");
}

function renderSettingsAccount() {
  const section = document.getElementById("settings-account-section");
  const titleEl = document.getElementById("settings-account-title");
  const subEl = document.getElementById("settings-account-sub");
  const signInBtn = document.getElementById("btn-settings-open-auth");
  const signOutBtn = document.getElementById("btn-settings-signout");
  const visitorHint = document.getElementById("visitor-hint");

  const user = state.user;
  const signedIn = Boolean(!state.owner && user && user.email);
  if (visitorHint) {
    visitorHint.textContent = signedIn ? t("saved.account_hint") : t("saved.visitor_hint");
  }
  if (section) section.classList.toggle("is-hidden", Boolean(state.owner));
  if (!titleEl || !subEl) return;
  if (signedIn) {
    titleEl.textContent = user.name ? user.name : user.email;
    subEl.textContent = t("settings.account_synced_note", { email: user.email });
    signInBtn?.classList.add("is-hidden");
    signOutBtn?.classList.remove("is-hidden");
  } else {
    titleEl.textContent = t("settings.account_guest_title");
    subEl.textContent = t("settings.account_guest_sub");
    signInBtn?.classList.remove("is-hidden");
    signOutBtn?.classList.add("is-hidden");
  }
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
      email: lastActivatedEmail || state.user?.email || "",
    });
  }

  const proAuthTitle = document.getElementById("pro-auth-title");
  if (proAuthTitle) {
    proAuthTitle.textContent =
      proAuthMode === "register" ? t("plans.auth_title_register") : t("plans.auth_title_login");
  }
  const proAuthSub = document.getElementById("pro-auth-sub");
  if (proAuthSub) {
    proAuthSub.textContent =
      proAuthMode === "register" ? t("plans.auth_sub") : t("plans.auth_sub_login");
  }
  const proAuthNameField = document.getElementById("pro-auth-name-field");
  proAuthNameField?.classList.toggle("is-hidden", proAuthMode !== "register");
  const proAuthPassword = document.getElementById("pro-auth-password");
  if (proAuthPassword) {
    proAuthPassword.autocomplete = proAuthMode === "register" ? "new-password" : "current-password";
    proAuthPassword.placeholder =
      proAuthMode === "register"
        ? t("auth.password_placeholder_register")
        : t("auth.password_placeholder_login");
  }
  const proAuthSubmit = document.getElementById("btn-pro-auth-submit");
  if (proAuthSubmit && !proActivating) {
    proAuthSubmit.textContent = t("plans.auth_cta");
  }
  const proAuthToggle = document.getElementById("btn-pro-auth-toggle");
  if (proAuthToggle) {
    proAuthToggle.textContent =
      proAuthMode === "register"
        ? t("plans.auth_toggle_to_login")
        : t("plans.auth_toggle_to_register");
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
    activeSub.textContent =
      lastActivationJoinedWaitlist || state.user?.email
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

  const pricingEl = document.getElementById("plans-step-pricing");
  const authEl = document.getElementById("plans-step-auth");
  const earlyEl = document.getElementById("plans-step-early-access");
  const activeEl = document.getElementById("plans-step-active");
  pricingEl?.classList.toggle("is-hidden", plansStep !== "pricing");
  authEl?.classList.toggle("is-hidden", plansStep !== "auth");
  earlyEl?.classList.toggle("is-hidden", plansStep !== "early_access");
  activeEl?.classList.toggle("is-hidden", plansStep !== "active");

  if (plansStep === "auth") {
    mountGoogleButton("pro-auth-google-wrap", "pro-auth-google-btn", "pro");
  }
}

export function openPlans(source = "plans_modal") {
  plansOpenSource = typeof source === "string" && source ? source : "plans_modal";
  plansStep = shopperHasPro() ? "active" : "pricing";
  proAuthMode = "register";
  const statusEl = document.getElementById("pro-auth-status");
  if (statusEl) {
    statusEl.className = "waitlist-status is-hidden";
    statusEl.textContent = "";
  }
  renderPlansModal();
  openModal("modal-plans");
}

function setStatusLine(id, message = "", kind = "") {
  const el = document.getElementById(id);
  if (!el) return;
  if (!message) {
    el.className = "waitlist-status is-hidden";
    el.textContent = "";
    return;
  }
  el.className = `waitlist-status${kind ? ` ${kind}` : ""}`;
  el.textContent = message;
}

async function refreshAfterShopperAuth({ resetP2b = false } = {}) {
  const boot = await api.bootstrap();
  hydrate(boot);
  if (resetP2b) {
    p2bStop();
    p2bReset();
    emit();
    if (state.settings?.prompt2bot?.enabled && state.settings?.prompt2bot?.public_id) {
      p2bStart(state.settings.prompt2bot);
    }
  } else {
    emit();
    await p2bRebindSession();
  }
  renderHeaderAccount();
  renderSettingsAccount();
  renderHeaderPro();
  renderSettingsPlanSummary();
  renderAuthModal();
  renderPlansModal();
}

async function activateProForAuthedUser() {
  if (proActivating) return;
  proActivating = true;
  const upgradeBtn = document.getElementById("btn-pro-upgrade");
  const authSubmitBtn = document.getElementById("btn-pro-auth-submit");
  if (upgradeBtn) upgradeBtn.disabled = true;
  if (authSubmitBtn) {
    authSubmitBtn.disabled = true;
    authSubmitBtn.textContent = t("plans.auth_submitting");
  }
  try {
    const result = await api.activatePro({
      country: state.profile?.country || "IL",
      source: plansOpenSource || "pro_early_access",
    });
    lastActivationJoinedWaitlist = Boolean(result.waitlist?.joined);
    lastActivatedEmail = result.email || state.user?.email || "";
    plansStep = "early_access";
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
    if (error.status === 401 && error.data?.auth_required) {
      plansStep = "auth";
      renderPlansModal();
      setStatusLine("pro-auth-status", error.message || t("auth.failed_toast"), "is-error");
      return;
    }
    setStatusLine("pro-auth-status", error.message || t("plans.unlock_failed_toast"), "is-error");
    toast(error.message || t("plans.unlock_failed_toast"), true);
  } finally {
    proActivating = false;
    if (upgradeBtn) upgradeBtn.disabled = false;
    if (authSubmitBtn) {
      authSubmitBtn.disabled = false;
      authSubmitBtn.textContent = t("plans.auth_cta");
    }
  }
}

async function onClickProUpgrade() {
  const country = state.profile?.country || "IL";
  const lang = getLanguage();
  api.proIntent(plansOpenSource, country, lang).catch(() => {
    /* non-blocking demand telemetry */
  });
  setStatusLine("pro-auth-status");
  if (state.user && state.user.email) {
    await activateProForAuthedUser();
    return;
  }
  plansStep = "auth";
  proAuthMode = "register";
  renderPlansModal();
  requestAnimationFrame(() => {
    document.getElementById("pro-auth-email")?.focus();
  });
}

async function submitProAuth(event) {
  event.preventDefault();
  if (proActivating || authSubmitting) return;
  const nameInput = document.getElementById("pro-auth-name");
  const emailInput = document.getElementById("pro-auth-email");
  const passwordInput = document.getElementById("pro-auth-password");
  const submitBtn = document.getElementById("btn-pro-auth-submit");

  const email = String(emailInput?.value || "").trim();
  const password = String(passwordInput?.value || "");
  const name = String(nameInput?.value || "").trim();

  if (!isEmailFormat(email)) {
    setStatusLine("pro-auth-status", t("auth.invalid_email"), "is-error");
    emailInput?.focus();
    return;
  }
  if (proAuthMode === "register" && password.length < 8) {
    setStatusLine("pro-auth-status", t("auth.password_too_short"), "is-error");
    passwordInput?.focus();
    return;
  }
  if (proAuthMode === "login" && !password) {
    setStatusLine("pro-auth-status", t("auth.missing_password"), "is-error");
    passwordInput?.focus();
    return;
  }

  authSubmitting = true;
  setStatusLine("pro-auth-status");
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = t("plans.auth_submitting");
  }
  try {
    if (proAuthMode === "register") {
      await api.authRegister({ email, password, name });
    } else {
      await api.authLogin({ email, password });
    }
    if (passwordInput) passwordInput.value = "";
    await refreshAfterShopperAuth({ resetP2b: false });
    await activateProForAuthedUser();
  } catch (error) {
    setStatusLine("pro-auth-status", error.message || t("auth.failed_toast"), "is-error");
    toast(error.message || t("auth.failed_toast"), true);
  } finally {
    authSubmitting = false;
    if (submitBtn && !proActivating) {
      submitBtn.disabled = false;
      submitBtn.textContent = t("plans.auth_cta");
    }
  }
}

/* ---------------- shopper account modal (#modal-auth) ---------------- */

function setAuthModalMode(mode) {
  authModalMode = mode === "register" ? "register" : "login";
  setStatusLine("auth-status");
  renderAuthModal();
}

function renderAuthModal() {
  const user = state.user;
  const signedIn = Boolean(!state.owner && user && user.email);
  const titleEl = document.getElementById("auth-modal-title");
  const guestView = document.getElementById("auth-guest-view");
  const userView = document.getElementById("auth-user-view");

  guestView?.classList.toggle("is-hidden", signedIn);
  userView?.classList.toggle("is-hidden", !signedIn);

  if (signedIn) {
    if (titleEl) titleEl.textContent = t("auth.title_account");
    const avatarEl = document.getElementById("auth-user-avatar");
    const nameEl = document.getElementById("auth-user-name");
    const emailEl = document.getElementById("auth-user-email");
    if (avatarEl) avatarEl.textContent = userInitial(user);
    if (nameEl) nameEl.textContent = user.name || userDisplayName(user);
    if (emailEl) emailEl.textContent = user.email;
    return;
  }

  if (titleEl) {
    titleEl.textContent =
      authModalMode === "register" ? t("auth.title_register") : t("auth.title_login");
  }
  document.querySelectorAll("#auth-tabs [data-auth-tab]").forEach((btn) => {
    const active = btn.dataset.authTab === authModalMode;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
  document.getElementById("auth-name-field")?.classList.toggle("is-hidden", authModalMode !== "register");
  document.getElementById("auth-password-hint")?.classList.toggle("is-hidden", authModalMode !== "register");

  const pwInput = document.getElementById("auth-password");
  if (pwInput) {
    pwInput.autocomplete = authModalMode === "register" ? "new-password" : "current-password";
    pwInput.placeholder =
      authModalMode === "register"
        ? t("auth.password_placeholder_register")
        : t("auth.password_placeholder_login");
  }
  const submitBtn = document.getElementById("btn-auth-submit");
  if (submitBtn && !authSubmitting) {
    submitBtn.textContent =
      authModalMode === "register" ? t("auth.submit_register") : t("auth.submit_login");
  }

  mountGoogleButton("auth-google-wrap", "auth-google-btn", "modal");
}

export function openAuth(mode = "login") {
  authModalMode = mode === "register" ? "register" : "login";
  setStatusLine("auth-status");
  renderAuthModal();
  openModal("modal-auth");
  if (!state.user) {
    requestAnimationFrame(() => {
      document.getElementById("auth-email")?.focus();
    });
  }
}

async function submitAuthForm(event) {
  event.preventDefault();
  if (authSubmitting) return;
  const nameInput = document.getElementById("auth-name");
  const emailInput = document.getElementById("auth-email");
  const passwordInput = document.getElementById("auth-password");
  const submitBtn = document.getElementById("btn-auth-submit");

  const email = String(emailInput?.value || "").trim();
  const password = String(passwordInput?.value || "");
  const name = String(nameInput?.value || "").trim();

  if (!isEmailFormat(email)) {
    setStatusLine("auth-status", t("auth.invalid_email"), "is-error");
    emailInput?.focus();
    return;
  }
  if (authModalMode === "register" && password.length < 8) {
    setStatusLine("auth-status", t("auth.password_too_short"), "is-error");
    passwordInput?.focus();
    return;
  }
  if (authModalMode === "login" && !password) {
    setStatusLine("auth-status", t("auth.missing_password"), "is-error");
    passwordInput?.focus();
    return;
  }

  authSubmitting = true;
  setStatusLine("auth-status");
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent =
      authModalMode === "register" ? t("auth.submitting_register") : t("auth.submitting_login");
  }
  try {
    const isRegister = authModalMode === "register";
    if (isRegister) {
      await api.authRegister({ email, password, name });
    } else {
      await api.authLogin({ email, password });
    }
    if (passwordInput) passwordInput.value = "";
    await refreshAfterShopperAuth({ resetP2b: false });
    closeModal("modal-auth");
    toast(isRegister ? t("auth.welcome_toast") : t("auth.signed_in_toast"));
  } catch (error) {
    setStatusLine("auth-status", error.message || t("auth.failed_toast"), "is-error");
    toast(error.message || t("auth.failed_toast"), true);
  } finally {
    authSubmitting = false;
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent =
        authModalMode === "register" ? t("auth.submit_register") : t("auth.submit_login");
    }
  }
}

async function shopperLogout() {
  const modalBtn = document.getElementById("btn-auth-logout");
  const settingsBtn = document.getElementById("btn-settings-signout");
  if (modalBtn) {
    modalBtn.disabled = true;
    modalBtn.textContent = t("auth.signing_out_btn");
  }
  if (settingsBtn) settingsBtn.disabled = true;
  try {
    await api.authLogout();
    await refreshAfterShopperAuth({ resetP2b: true });
    closeModal("modal-auth");
    toast(t("auth.signed_out_toast"));
  } catch (error) {
    toast(error.message || t("auth.failed_toast"), true);
  } finally {
    if (modalBtn) {
      modalBtn.disabled = false;
      modalBtn.textContent = t("auth.sign_out_btn");
    }
    if (settingsBtn) settingsBtn.disabled = false;
  }
}

function loadGoogleScript() {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.resolve(false);
  }
  if (window.google?.accounts?.id) return Promise.resolve(true);
  if (googleScriptPromise) return googleScriptPromise;
  googleScriptPromise = new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(Boolean(window.google?.accounts?.id));
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });
  return googleScriptPromise;
}

async function handleGoogleCredential(response) {
  const credential = String(response?.credential || "").trim();
  if (!credential || authSubmitting || proActivating) return;
  const fromPro = googleActiveContext === "pro";
  authSubmitting = true;
  setStatusLine(fromPro ? "pro-auth-status" : "auth-status");
  try {
    await api.authGoogle(credential);
    await refreshAfterShopperAuth({ resetP2b: false });
    if (fromPro) {
      await activateProForAuthedUser();
    } else {
      closeModal("modal-auth");
      toast(t("auth.signed_in_toast"));
    }
  } catch (error) {
    setStatusLine(
      fromPro ? "pro-auth-status" : "auth-status",
      error.message || t("auth.failed_toast"),
      "is-error",
    );
    toast(error.message || t("auth.failed_toast"), true);
  } finally {
    authSubmitting = false;
  }
}

function mountGoogleButton(wrapId, btnId, context) {
  const wrap = document.getElementById(wrapId);
  const target = document.getElementById(btnId);
  const clientId = String(state.auth?.google_client_id || "").trim();
  if (!wrap || !target) return;
  if (!clientId) {
    wrap.classList.add("is-hidden");
    return;
  }
  wrap.classList.remove("is-hidden");
  googleActiveContext = context;
  loadGoogleScript().then((ok) => {
    if (!ok || !window.google?.accounts?.id) return;
    window.google.accounts.id.initialize({
      client_id: clientId,
      callback: handleGoogleCredential,
    });
    target.innerHTML = "";
    window.google.accounts.id.renderButton(target, {
      theme: "outline",
      size: "large",
      width: 320,
      text: "continue_with",
    });
  });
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

function recentUtcDays(days = 14) {
  const out = [];
  const now = new Date();
  const baseUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(baseUtc - i * 86400000);
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

function renderOwnerStatsChart(stats) {
  const chartEl = document.getElementById("owner-stats-chart");
  const totalEl = document.getElementById("owner-stats-chart-total");
  const tabsEl = document.getElementById("owner-stats-series-tabs");
  if (tabsEl) {
    tabsEl.querySelectorAll("[data-stats-series]").forEach((btn) => {
      const active = btn.dataset.statsSeries === ownerStatsSeries;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
  }
  if (!chartEl) return;

  const seriesMap = {
    sessions: stats?.sessions_by_day || {},
    renders: stats?.renders_by_day || {},
    clicks: stats?.clicks_by_day || {},
    pro_clicks: stats?.pro_clicks_by_day || {},
  };
  const map = seriesMap[ownerStatsSeries] || {};
  const days = recentUtcDays(14);
  const values = days.map((day) => Number(map[day] || 0));
  const maxVal = Math.max(1, ...values);
  const sum14 = values.reduce((acc, n) => acc + n, 0);

  if (totalEl) {
    totalEl.textContent = t("owner_stats.chart_total_14d", { count: sum14 });
  }

  chartEl.innerHTML = days
    .map((day, idx) => {
      const val = values[idx];
      const pct = val > 0 ? Math.max(8, Math.round((val / maxVal) * 100)) : 2;
      const showLabel = idx === 0 || idx === 6 || idx === days.length - 1;
      const shortDay = day.slice(5);
      const isProSeries = ownerStatsSeries === "pro_clicks";
      return `<div class="owner-chart__col${val > 0 ? " has-value" : ""}${isProSeries ? " is-accent" : ""}" title="${escapeHtml(`${day}: ${val}`)}">
        <span class="owner-chart__val">${val > 0 ? escapeHtml(String(val)) : ""}</span>
        <div class="owner-chart__track">
          <div class="owner-chart__bar" style="height:${pct}%"></div>
        </div>
        <span class="owner-chart__day">${showLabel ? escapeHtml(shortDay) : ""}</span>
      </div>`;
    })
    .join("");
}

function renderOwnerSplitRows(countsObj, preferredOrder = []) {
  const entries = Object.entries(countsObj || {})
    .map(([code, n]) => [String(code), Number(n || 0)])
    .filter(([, n]) => n > 0);
  if (!entries.length) return "";
  const total = entries.reduce((sum, [, n]) => sum + n, 0);
  entries.sort((a, b) => {
    const ai = preferredOrder.indexOf(a[0]);
    const bi = preferredOrder.indexOf(b[0]);
    if (ai !== -1 && bi !== -1) return ai - bi;
    if (ai !== -1) return -1;
    if (bi !== -1) return 1;
    return b[1] - a[1] || a[0].localeCompare(b[0]);
  });
  return entries
    .slice(0, 5)
    .map(([code, n]) => {
      const pct = total > 0 ? Math.round((n / total) * 100) : 0;
      return `<div class="owner-split-row">
        <div class="owner-split-row__meta">
          <span class="owner-split-row__code">${escapeHtml(code.toUpperCase())}</span>
          <span class="owner-split-row__num" dir="ltr">${escapeHtml(String(n))} (${pct}%)</span>
        </div>
        <div class="owner-split-row__bar"><i style="width:${Math.max(4, pct)}%"></i></div>
      </div>`;
    })
    .join("");
}

function renderOwnerStatsDashboard() {
  const root = document.getElementById("owner-stats-dashboard");
  if (!root) return;
  root.classList.toggle("is-hidden", !state.owner);
  if (!state.owner) {
    const clearHtml = (id) => {
      const el = document.getElementById(id);
      if (el) el.innerHTML = "";
    };
    clearHtml("owner-stats-chart");
    clearHtml("owner-stats-top-stores");
    clearHtml("owner-stats-audience");
    return;
  }

  const stats = ownerStatsData;
  const updatedEl = document.getElementById("owner-stats-updated");
  if (!stats) {
    if (updatedEl && !ownerStatsLoading) {
      updatedEl.textContent = t("owner_stats.loading");
    }
    return;
  }

  if (updatedEl && ownerStatsUpdatedAt) {
    const timeStr = new Date(ownerStatsUpdatedAt).toLocaleTimeString(undefined, {
      hour: "2-digit",
      minute: "2-digit",
    });
    updatedEl.textContent = t("owner_stats.updated_at", { time: timeStr });
  }

  const today = stats.today || {};
  const todayDay = today.day || new Date().toISOString().slice(0, 10);
  const setText = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(value);
  };

  const sessionsToday = Number(stats.sessions_by_day?.[todayDay] || 0);
  const accountsToday = Number(stats.accounts_by_day?.[todayDay] || 0);
  const looksToday = Number(stats.looks_by_day?.[todayDay] || 0);
  const clicksToday = Number(stats.clicks_by_day?.[todayDay] || 0);
  const mToday = Number(today.renders ?? 0);
  const mCap = Number(today.renders_cap ?? currentLimits().global_mannequins_per_day);
  const cToday = Number(today.chats ?? 0);
  const cCap = Number(today.chats_cap ?? currentLimits().global_messages_per_day);

  setText("stat-sessions", Number(stats.visitor_sessions_total || 0));
  setText("stat-sessions-sub", t("owner_stats.sub_today", { count: sessionsToday }));

  setText("stat-accounts", Number(stats.accounts_total || 0));
  setText("stat-accounts-sub", t("owner_stats.sub_today", { count: accountsToday }));

  setText("stat-mannequins-today", `${mToday} / ${mCap}`);
  setText("stat-mannequins-sub", t("owner_stats.sub_all_time", { count: Number(stats.renders_total || 0) }));

  setText("stat-chats-today", `${cToday} / ${cCap}`);
  setText("stat-chats-sub", t("owner_stats.sub_all_time", { count: Number(stats.chats_total || 0) }));

  setText("stat-looks", Number(stats.looks_saved_total || 0));
  setText("stat-looks-sub", t("owner_stats.sub_today", { count: looksToday }));

  setText("stat-clicks", Number(stats.total_clicks || 0));
  setText("stat-clicks-sub", t("owner_stats.sub_today", { count: clicksToday }));

  setText("stat-pro-clicks", Number(stats.pro_clicks_unique || 0));
  setText("stat-pro-clicks-sub", t("owner_stats.sub_pro_total", { total: Number(stats.pro_clicks_total || 0) }));

  setText("stat-pro-activations", Number(stats.pro_activations_total || 0));
  setText("stat-pro-activations-sub", t("owner_stats.sub_waitlist", { count: Number(stats.pro_waitlist_count || 0) }));

  setText("stat-shares", Number(stats.shares_total || 0));
  setText("stat-shares-sub", t("owner_stats.sub_share_views", { count: Number(stats.shared_views_total || 0) }));

  renderOwnerStatsChart(stats);

  const topStoresEl = document.getElementById("owner-stats-top-stores");
  if (topStoresEl) {
    const stores = Array.isArray(stats.top_stores) ? stats.top_stores.slice(0, 6) : [];
    if (!stores.length) {
      topStoresEl.innerHTML = `<p class="settings-note">${escapeHtml(t("owner_stats.no_clicks_yet"))}</p>`;
    } else {
      const topMax = Math.max(1, Number(stores[0]?.clicks || 1));
      topStoresEl.innerHTML = stores
        .map((entry) => {
          const pct = Math.max(6, Math.round((Number(entry.clicks || 0) / topMax) * 100));
          return `<div class="owner-split-row">
            <div class="owner-split-row__meta">
              <span class="owner-split-row__name">${escapeHtml(entry.store)}</span>
              <span class="owner-split-row__num" dir="ltr">${escapeHtml(String(entry.clicks))}</span>
            </div>
            <div class="owner-split-row__bar"><i style="width:${pct}%"></i></div>
          </div>`;
        })
        .join("");
    }
  }

  const audienceEl = document.getElementById("owner-stats-audience");
  if (audienceEl) {
    const regionHtml = renderOwnerSplitRows(stats.visitors_by_country, ["IL", "US"]);
    const langHtml = renderOwnerSplitRows(stats.visitors_by_lang, ["en", "he"]);
    if (!regionHtml && !langHtml) {
      audienceEl.innerHTML = `<p class="settings-note">${escapeHtml(t("owner_stats.no_sessions_yet"))}</p>`;
    } else {
      audienceEl.innerHTML = `
        ${regionHtml ? `<div class="owner-audience__group"><span class="owner-audience__label">${escapeHtml(t("owner_stats.regions_label"))}</span>${regionHtml}</div>` : ""}
        ${langHtml ? `<div class="owner-audience__group"><span class="owner-audience__label">${escapeHtml(t("owner_stats.languages_label"))}</span>${langHtml}</div>` : ""}
      `;
    }
  }

  renderOwnerDemandStats({
    pro_clicks_unique: stats.pro_clicks_unique,
    pro_clicks_total: stats.pro_clicks_total,
    pro_activations_total: stats.pro_activations_total,
    waitlist_count: stats.pro_waitlist_count,
  });
}

async function loadOwnerStats({ force = false } = {}) {
  if (!state.owner) return;
  if (ownerStatsLoading || (ownerStatsLoaded && !force)) return;
  ownerStatsLoading = true;
  const btn = document.getElementById("btn-owner-stats-refresh");
  const updatedEl = document.getElementById("owner-stats-updated");
  if (btn) {
    btn.disabled = true;
    btn.textContent = t("owner_stats.refreshing");
  }
  if (updatedEl && !ownerStatsData) {
    updatedEl.textContent = t("owner_stats.loading");
  }
  try {
    const data = await api.getOwnerStats();
    ownerStatsData = data;
    ownerStatsLoaded = true;
    ownerStatsUpdatedAt = Date.now();
    renderOwnerStatsDashboard();
  } catch (error) {
    if (updatedEl) {
      updatedEl.textContent = error.message || t("owner_stats.load_error");
    }
  } finally {
    ownerStatsLoading = false;
    if (btn) {
      btn.disabled = false;
      btn.textContent = t("owner_stats.refresh");
    }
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
    if (activeTab === "engine" && !ownerStatsLoaded) {
      loadOwnerStats();
    }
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
    ownerStatsLoaded = false;
    ownerWaitlistLoaded = false;
    ownerStatsData = null;
    fillSettings();
    setSettingsTab("shops");
    loadOwnerStats({ force: true });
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
    ownerStatsLoaded = false;
    ownerWaitlistLoaded = false;
    ownerStatsData = null;
    ownerStatsUpdatedAt = 0;
    fillSettings();
    setSettingsTab("shops");
    renderOwnerStatsDashboard();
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
  if (state.owner) {
    renderOwnerStatsDashboard();
    loadOwnerStats({ force: true });
    if (!ownerWaitlistLoaded) {
      loadOwnerWaitlist();
    }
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

  document.getElementById("btn-header-account")?.addEventListener("click", () => {
    openAuth(state.user ? "login" : "login");
  });
  document.getElementById("btn-settings-open-auth")?.addEventListener("click", () => {
    closeModal("modal-settings");
    openAuth("register");
  });
  document.getElementById("btn-settings-signout")?.addEventListener("click", shopperLogout);
  document.getElementById("auth-tabs")?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-auth-tab]");
    if (btn) setAuthModalMode(btn.dataset.authTab);
  });
  document.getElementById("auth-form")?.addEventListener("submit", submitAuthForm);
  document.getElementById("btn-auth-logout")?.addEventListener("click", shopperLogout);

  document.getElementById("btn-header-pro")?.addEventListener("click", () => openPlans("header"));
  document.getElementById("btn-settings-open-plans")?.addEventListener("click", () => {
    closeModal("modal-settings");
    openPlans("settings");
  });
  document.addEventListener("ensemble:open-plans", (event) => {
    openPlans(event?.detail?.source || "limit_cta");
  });
  document.getElementById("btn-pro-upgrade")?.addEventListener("click", onClickProUpgrade);
  document.getElementById("pro-auth-form")?.addEventListener("submit", submitProAuth);
  document.getElementById("btn-pro-auth-toggle")?.addEventListener("click", () => {
    proAuthMode = proAuthMode === "register" ? "login" : "register";
    setStatusLine("pro-auth-status");
    renderPlansModal();
  });
  document.getElementById("btn-pro-back")?.addEventListener("click", () => {
    plansStep = "pricing";
    setStatusLine("pro-auth-status");
    renderPlansModal();
  });
  document.getElementById("owner-waitlist-details")?.addEventListener("toggle", (event) => {
    if (event.target.open && state.owner) loadOwnerWaitlist();
  });
  document.getElementById("btn-owner-stats-refresh")?.addEventListener("click", () => {
    if (state.owner) loadOwnerStats({ force: true });
  });
  document.getElementById("owner-stats-series-tabs")?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-stats-series]");
    if (!btn) return;
    ownerStatsSeries = btn.dataset.statsSeries || "sessions";
    if (ownerStatsData) renderOwnerStatsChart(ownerStatsData);
  });

  syncCountrySwitch();
  syncCurrencySwitch();
  syncLanguageSwitch();
  setSettingsTab("shops");
  renderHeaderAccount();
  renderSettingsAccount();
  renderHeaderPro();
  renderSettingsPlanSummary();
  renderAuthModal();
  renderPlansModal();

  onChange(() => {
    syncCurrencySwitch();
    syncCountrySwitch();
    syncLanguageSwitch();
    renderVendors();
    renderHeaderAccount();
    renderSettingsAccount();
    renderHeaderPro();
    renderSettingsPlanSummary();
    renderAuthModal();
    renderPlansModal();
    if (state.owner) {
      fillLimitsSettings();
      renderOwnerStatsDashboard();
    }
    setSettingsTab(activeTab);
  });
}
