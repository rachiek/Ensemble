import { api } from "./api.js";
import { closeModal, escapeHtml, openModal, round1, toast } from "./dom.js";
import { money, onChange, patch, state } from "./state.js";

const MEASURES = ["height_cm", "bust_cm", "waist_cm", "hips_cm", "inseam_cm", "shoulder_cm", "underbust_cm"];
const COUNTRY_NAMES = { IL: "Israel", US: "United States" };
let unit = "cm";
let savingProfile = false;

function measureInputs() {
  return Array.from(document.querySelectorAll("[data-measure]"));
}

function updateUnitUI() {
  document.querySelectorAll(".unit-toggle [data-unit]").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.unit === unit);
  });
  document.querySelectorAll("#measurement-fields .unit").forEach((label) => {
    label.textContent = unit;
  });
}

function syncCurrencySwitch() {
  const select = document.getElementById("currency-switch");
  if (!select) return;
  const currency = String(state.profile?.currency || "USD").toUpperCase();
  if (select.value !== currency) select.value = currency;
}

function syncCountrySwitch() {
  const select = document.getElementById("country-switch");
  if (!select) return;
  const country = String(state.profile?.country || "IL").toUpperCase();
  if (select.value !== country) select.value = country;
}

async function switchCountry(event) {
  const select = event.target;
  const next = String(select.value || "").toUpperCase();
  const current = String(state.profile?.country || "IL").toUpperCase();
  if (!next || next === current) {
    syncCountrySwitch();
    return;
  }
  select.disabled = true;
  try {
    // Only the shopping country changes; display currency and budget stay as
    // they are. The server returns the shops active for the new country.
    const result = await api.saveProfile({ country: next });
    patch({
      profile: result.profile,
      wardrobe: result.wardrobe,
      outfit: result.outfit,
      saved: result.saved,
      vendors: result.vendors ?? state.vendors,
    });
    renderVendors();
    toast(`Shops switched to ${COUNTRY_NAMES[next] || next}.`);
  } catch (error) {
    select.value = current;
    toast(error.message, true);
  } finally {
    select.disabled = false;
    syncCountrySwitch();
  }
}

async function switchCurrency(event) {
  const select = event.target;
  const next = String(select.value || "").toUpperCase();
  const current = String(state.profile?.currency || "USD").toUpperCase();
  if (!next || next === current) {
    syncCurrencySwitch();
    return;
  }
  select.disabled = true;
  try {
    // Send only the currency so the server keeps the same real budget and
    // converts it into the new denomination.
    const result = await api.saveProfile({ currency: next });
    patch({ profile: result.profile, wardrobe: result.wardrobe, outfit: result.outfit, saved: result.saved });
    const budgetUnit = document.getElementById("budget-modal-unit");
    if (budgetUnit) budgetUnit.textContent = state.profile?.currency || next;
    toast(`Prices now shown in ${next}.`);
  } catch (error) {
    select.value = current;
    toast(error.message, true);
  } finally {
    select.disabled = false;
    syncCurrencySwitch();
  }
}

function fillProfileForm(profile, preferredUnit) {
  const source = profile || state.profile || {};
  unit = preferredUnit || source.unit || "cm";
  for (const input of measureInputs()) {
    const key = input.dataset.measure;
    const cm = Number(source[key]);
    input.value = cm ? round1(unit === "cm" ? cm : cm / 2.54) : "";
  }
  const fit = document.querySelector('[data-profile="fit"]');
  if (fit) fit.value = source.fit || "regular";
  const gender = document.querySelector('[data-profile="gender"]');
  if (gender) gender.value = source.gender || "neutral";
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
  updateUnitUI();
}

function readProfileForm() {
  const payload = {
    unit,
    fit: document.querySelector('[data-profile="fit"]')?.value || "regular",
    gender: document.querySelector('[data-profile="gender"]')?.value || "neutral",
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
    syncCurrencySwitch();
    closeModal("modal-profile");
    toast("Brief saved — sizes recalculated.");
  } catch (error) {
    toast(error.message, true);
  } finally {
    savingProfile = false;
    if (submit) submit.disabled = false;
  }
}

export function openProfile() {
  fillProfileForm(state.profile);
  updateUnitUI();
  openModal("modal-profile");
}

function budgetCurrency() {
  return String(state.profile?.currency || "USD").toUpperCase();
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
  try {
    const result = await api.saveProfile({ budget: value });
    patch({ profile: result.profile, wardrobe: result.wardrobe, outfit: result.outfit, saved: result.saved });
    closeModal("modal-budget");
    toast(value ? `Budget set to ${money(value, budgetCurrency())}.` : "Budget cleared.");
  } catch (error) {
    toast(error.message, true);
  } finally {
    if (submit) submit.disabled = false;
  }
}

async function clearBudget() {
  try {
    const result = await api.saveProfile({ budget: 0 });
    patch({ profile: result.profile, wardrobe: result.wardrobe, outfit: result.outfit, saved: result.saved });
    closeModal("modal-budget");
    toast("Budget cleared.");
  } catch (error) {
    toast(error.message, true);
  }
}

/* ---------------- settings ---------------- */

let providerDefaults = {};
let imageModels = {};
let savingSettings = false;

function renderVendors() {
  const list = document.getElementById("vendor-list");
  if (!list) return;
  const label = document.getElementById("vendor-country-label");
  if (label) {
    const country = String(state.profile?.country || "IL").toUpperCase();
    label.textContent = COUNTRY_NAMES[country] || "Israel";
  }
  list.innerHTML = state.vendors
    .map(
      (vendor) => `<div class="vendor-row">
        <span>${escapeHtml(vendor.name)} <small>${escapeHtml(vendor.domain)}</small></span>
        <button type="button" data-remove-vendor="${escapeHtml(vendor.domain)}" title="Disconnect">×</button>
      </div>`
    )
    .join("");
}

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
      ? `A key is saved (${settings.key_source || "settings"}). It never leaves this machine except to call your provider.`
      : "No key saved yet. Ensemble calls your provider directly from this machine.";
  }
  const testResult = document.getElementById("settings-test-result");
  if (testResult) {
    testResult.textContent = "";
    testResult.className = "settings-note";
  }
  toggleBaseUrl();
  fillImageSettings(settings);
  fillP2bSettings(settings);
  renderVendors();
}

export function openSettings() {
  fillSettings();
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
    };
    const key = document.getElementById("key-input")?.value.trim();
    if (key) payload.api_key = key;
    const imageKey = document.getElementById("image-key")?.value.trim();
    if (imageKey) payload.image.api_key = imageKey;
    const p2bToken = document.getElementById("p2b-token")?.value.trim();
    if (p2bToken) payload.prompt2bot.api_token = p2bToken;
    const result = await api.saveSettings(payload);
    patch({ settings: result.settings });
    fillImageSettings(result.settings);
    fillP2bSettings(result.settings);
    const keyStatus = document.getElementById("key-status");
    if (keyStatus && result.settings.has_key) {
      keyStatus.textContent = "Key saved. It stays in this folder and is only sent to your provider.";
    }
    if (key) {
      const keyInput = document.getElementById("key-input");
      if (keyInput) {
        keyInput.value = "";
        keyInput.placeholder = "•••••••• saved — leave blank to keep";
      }
    }
    if (!silent) toast("Model settings saved.");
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

async function addVendor(event) {
  event.preventDefault();
  const domainInput = document.getElementById("vendor-domain");
  const nameInput = document.getElementById("vendor-name");
  const domain = domainInput?.value.trim();
  if (!domain) {
    toast("Enter a shop domain.", true);
    return;
  }
  const submit = document.getElementById("btn-add-vendor");
  if (submit) {
    submit.disabled = true;
    submit.textContent = "Checking…";
  }
  try {
    const result = await api.addVendor(domain, nameInput?.value.trim() || "");
    patch({ vendors: result.vendors });
    if (domainInput) domainInput.value = "";
    if (nameInput) nameInput.value = "";
    renderVendors();
    toast("Shop connected.");
  } catch (error) {
    toast(error.message, true);
  } finally {
    if (submit) {
      submit.disabled = false;
      submit.textContent = "Add";
    }
  }
}

async function removeVendor(domain) {
  try {
    const result = await api.removeVendor(domain);
    patch({ vendors: result.vendors });
    renderVendors();
    toast("Shop disconnected.");
  } catch (error) {
    toast(error.message, true);
  }
}

async function resetChat() {
  if (!window.confirm("Clear the whole conversation?")) return;
  try {
    const result = await api.resetChat();
    patch({ chat: result.chat });
    document.dispatchEvent(new CustomEvent("ensemble:chat-reset"));
    toast("Conversation cleared.");
    closeModal("modal-settings");
  } catch (error) {
    toast(error.message, true);
  }
}

export function initProfile() {
  document.getElementById("btn-profile")?.addEventListener("click", () => openProfile());
  document.getElementById("budget-chip")?.addEventListener("click", () => openBudget());
  document.getElementById("btn-settings")?.addEventListener("click", openSettings);
  document.getElementById("btn-banner-settings")?.addEventListener("click", openSettings);
  document.addEventListener("ensemble:open-settings", openSettings);
  document.addEventListener("ensemble:open-budget", () => openBudget());

  document.getElementById("profile-form")?.addEventListener("submit", saveProfile);
  document.querySelectorAll(".unit-toggle [data-unit]").forEach((button) => {
    button.addEventListener("click", () => switchUnit(button.dataset.unit));
  });
  document.getElementById("link-reset-profile")?.addEventListener("click", (event) => {
    event.preventDefault();
    fillProfileForm(state.defaults?.profile || {}, "cm");
    toast("Reset — remember to save.");
  });

  document.getElementById("budget-form")?.addEventListener("submit", saveBudget);
  document.getElementById("btn-budget-clear")?.addEventListener("click", clearBudget);

  document.getElementById("currency-switch")?.addEventListener("change", switchCurrency);
  syncCurrencySwitch();
  document.getElementById("country-switch")?.addEventListener("change", switchCountry);
  syncCountrySwitch();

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
      // Enter inside the settings form would save everything; add the shop instead.
      if (event.key === "Enter") addVendor(event);
    });
  }
  document.getElementById("vendor-list")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-remove-vendor]");
    if (button) removeVendor(button.dataset.removeVendor);
  });

  onChange(() => {
    // Keep the currency controls honest if the profile changes elsewhere.
    const budgetUnit = document.getElementById("budget-modal-unit");
    if (budgetUnit) budgetUnit.textContent = budgetCurrency();
    syncCurrencySwitch();
    syncCountrySwitch();
  });
}
