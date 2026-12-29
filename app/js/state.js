export const state = {
  owner: false,
  owner_auth_configured: false,
  user: null,
  auth: { google_client_id: "" },
  profile: null,
  size_summary: null,
  wardrobe: { items: [], count: 0 },
  outfit: { item_ids: [], items: [], total: 0, budget: 0, currency: "ILS", palette: null, sizes: [] },
  saved: { item_ids: [], items: [], count: 0, total: 0, currency: "ILS" },
  looks: { items: [], count: 0 },
  chat: { messages: [] },
  settings: { provider: "openai", model: "", has_key: false },
  limits: null,
  quota: null,
  vendors: [],
  country_stores: {},
  defaults: { profile: {}, models: {} },
  view: "stylist",
  mobileTab: "stylist",
  ready: false,
};

const listeners = new Set();

let profileEditVersion = 0;
let activeProfileEdits = 0;
let lastProfileEditAt = 0;

export function beginProfileEdit() {
  profileEditVersion += 1;
  activeProfileEdits += 1;
  lastProfileEditAt = Date.now();
  return profileEditVersion;
}

export function endProfileEdit() {
  activeProfileEdits = Math.max(0, activeProfileEdits - 1);
  lastProfileEditAt = Date.now();
}

export function profileEditState() {
  return {
    version: profileEditVersion,
    active: activeProfileEdits > 0,
    lastEditAt: lastProfileEditAt,
  };
}

export function onChange(fn) {
  listeners.add(fn);
  return fn;
}

export function emit() {
  for (const fn of listeners) {
    try {
      fn(state);
    } catch (error) {
      console.error(error);
    }
  }
}

export function patch(partial) {
  Object.assign(state, partial);
  emit();
}

export function hydrate(data) {
  Object.assign(state, {
    owner: Boolean(data.owner),
    owner_auth_configured:
      data.owner_auth_configured === undefined
        ? state.owner_auth_configured
        : Boolean(data.owner_auth_configured),
    user: data.user === undefined ? state.user : data.user || null,
    auth: data.auth ? { ...state.auth, ...data.auth } : state.auth,
    profile: data.profile ?? state.profile,
    size_summary: data.size_summary ?? state.size_summary,
    wardrobe: data.wardrobe || { items: [] },
    outfit: data.outfit || state.outfit,
    saved: data.saved || state.saved,
    looks: data.looks || state.looks,
    chat: data.chat || { messages: [] },
    settings: data.settings || state.settings,
    limits: data.limits ?? data.settings?.limits ?? state.limits,
    quota: data.quota ?? state.quota,
    vendors: data.vendors || [],
    country_stores: data.country_stores || state.country_stores || {},
    defaults: data.defaults || state.defaults,
    ready: true,
  });
}

export function applyChatResult(result) {
  const partial = {};
  for (const key of ["profile", "wardrobe", "outfit", "saved", "chat"]) {
    if (result[key]) partial[key] = result[key];
  }
  patch(partial);
}

export const CURRENCY_SYMBOLS = {
  USD: "$",
  GBP: "£",
  EUR: "€",
  CAD: "C$",
  AUD: "A$",
  ILS: "₪",
};

export function currencySymbol(code) {
  return CURRENCY_SYMBOLS[code] || "₪";
}

export function money(value, code) {
  const amount = Number(value) || 0;
  const symbol = currencySymbol(code || state.profile?.currency || "ILS");
  const rounded = Math.round(amount * 100) / 100;
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
  return `${symbol}${text}`;
}
