const JSON_HEADERS = { "Content-Type": "application/json" };

async function request(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { ...JSON_HEADERS, ...(options.headers || {}) },
  });
  let data = {};
  try {
    data = await response.json();
  } catch {
    data = {};
  }
  if (!response.ok) {
    const error = new Error(data.error || `Request failed (${response.status})`);
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

export const api = {
  bootstrap: () => request("/api/bootstrap"),
  state: () => request("/api/state"),
  saveProfile: (profile) => request("/api/profile", { method: "POST", body: JSON.stringify(profile) }),
  addItem: (url, vendor = "") => request("/api/wardrobe/add", { method: "POST", body: JSON.stringify({ url, vendor }) }),
  removeItem: (id) => request("/api/wardrobe/remove", { method: "POST", body: JSON.stringify({ id }) }),
  setPrice: (id, price, currency = "") =>
    request("/api/wardrobe/price", {
      method: "POST",
      body: JSON.stringify({ id, price, ...(currency ? { currency } : {}) }),
    }),
  saved: (payload) => request("/api/saved", { method: "POST", body: JSON.stringify(payload) }),
  search: (query, vendor = "", maxPrice = 0) =>
    request("/api/search", { method: "POST", body: JSON.stringify({ query, vendor, max_price: maxPrice }) }),
  chat: (message) => request("/api/chat", { method: "POST", body: JSON.stringify({ message }) }),
  setOutfit: (itemIds, title) =>
    request("/api/outfit", { method: "POST", body: JSON.stringify({ item_ids: itemIds, ...(title !== undefined ? { title } : {}) }) }),
  saveLook: (payload) => request("/api/looks/save", { method: "POST", body: JSON.stringify(payload) }),
  loadLook: (id) => request("/api/looks/load", { method: "POST", body: JSON.stringify({ id }) }),
  deleteLook: (id) => request("/api/looks/delete", { method: "POST", body: JSON.stringify({ id }) }),
  shareOutfit: ({ look_id = "", title = "" } = {}) =>
    request("/api/share", {
      method: "POST",
      body: JSON.stringify({
        ...(look_id ? { look_id } : {}),
        ...(title ? { title } : {}),
      }),
    }),
  getSharedLook: (id) => request(`/api/share/${encodeURIComponent(id)}`),
  loadSharedLook: (id) =>
    request(`/api/share/${encodeURIComponent(id)}/load`, { method: "POST", body: "{}" }),
  saveSettings: (settings) => request("/api/settings", { method: "POST", body: JSON.stringify(settings) }),
  testKey: () => request("/api/settings/test", { method: "POST", body: "{}" }),
  addVendor: (domain, name) => request("/api/vendors/add", { method: "POST", body: JSON.stringify({ domain, name }) }),
  removeVendor: (domain) => request("/api/vendors/remove", { method: "POST", body: JSON.stringify({ domain }) }),
  resetChat: () => request("/api/chat/reset", { method: "POST", body: "{}" }),
  p2bProvision: (payload = {}) => request("/api/p2b/provision", { method: "POST", body: JSON.stringify(payload) }),
  p2bRefresh: () => request("/api/p2b/refresh", { method: "POST", body: "{}" }),
  p2bDisconnect: () => request("/api/p2b/disconnect", { method: "POST", body: "{}" }),
  p2bSession: (conversationId, publicKey) =>
    request("/api/p2b/session", {
      method: "POST",
      body: JSON.stringify({ conversation_id: String(conversationId), public_key: String(publicKey) }),
    }),
  ownerLogin: (password) =>
    request("/api/owner/login", { method: "POST", body: JSON.stringify({ password }) }),
  ownerLogout: () => request("/api/owner/logout", { method: "POST", body: "{}" }),
  authMe: () => request("/api/auth/me"),
  authRegister: ({ email, password, name = "" } = {}) =>
    request("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ email, password, ...(name ? { name } : {}) }),
    }),
  authLogin: ({ email, password } = {}) =>
    request("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  authLogout: () => request("/api/auth/logout", { method: "POST", body: "{}" }),
  authGoogle: (credential) =>
    request("/api/auth/google", {
      method: "POST",
      body: JSON.stringify({ credential }),
    }),
  renderLook: (force = false) => request("/api/render", { method: "POST", body: JSON.stringify({ force: !!force }) }),
  checkChatQuota: () => request("/api/limits/chat", { method: "POST", body: "{}" }),
  joinWaitlist: (email, country = "", source = "plans_modal") =>
    request("/api/waitlist", {
      method: "POST",
      body: JSON.stringify({ email, ...(country ? { country } : {}), source }),
    }),
  getWaitlist: () => request("/api/waitlist"),
  getOwnerStats: () => request("/api/owner/stats"),
  proIntent: (source = "plans_modal", country = "", lang = "") =>
    request("/api/pro-intent", {
      method: "POST",
      body: JSON.stringify({
        source,
        ...(country ? { country } : {}),
        ...(lang ? { lang } : {}),
      }),
    }),
  activatePro: ({ country = "", source = "pro_early_access" } = {}) =>
    request("/api/pro-activate", {
      method: "POST",
      body: JSON.stringify({
        ...(country ? { country } : {}),
        source,
      }),
    }),
};
