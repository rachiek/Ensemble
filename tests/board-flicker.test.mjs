import test from "node:test";
import assert from "node:assert/strict";

function createClassList(initial = "") {
  const set = new Set(String(initial || "").split(/\s+/).filter(Boolean));
  return {
    add(...names) {
      for (const n of names) if (n) set.add(n);
    },
    remove(...names) {
      for (const n of names) set.delete(n);
    },
    toggle(name, force) {
      if (force === undefined) {
        if (set.has(name)) {
          set.delete(name);
          return false;
        }
        set.add(name);
        return true;
      }
      if (force) set.add(name);
      else set.delete(name);
      return Boolean(force);
    },
    contains(name) {
      return set.has(name);
    },
    toString() {
      return [...set].join(" ");
    },
  };
}

function createFakeElement(tag = "div", { id = "", className = "", dataset = {} } = {}) {
  const attrs = new Map();
  const listeners = new Map();
  let _innerHTML = "";
  let _textContent = "";
  let _saveButtons = [];

  const el = {
    tagName: tag.toUpperCase(),
    id,
    dataset: { ...dataset },
    classList: createClassList(className),
    style: {},
    children: [],
    hidden: false,
    disabled: false,
    value: "",
    title: "",
    scrollLeft: 0,
    scrollTop: 0,
    scrollHeight: 0,
    innerHTMLWrites: 0,
    get className() {
      return this.classList.toString();
    },
    set className(val) {
      this.classList = createClassList(val);
    },
    get innerHTML() {
      return _innerHTML;
    },
    set innerHTML(val) {
      this.innerHTMLWrites += 1;
      _innerHTML = String(val ?? "");
      // Parse rendered save buttons so in-place updates can be inspected.
      _saveButtons = [];
      const re =
        /<button[^>]*class="([^"]*look-card__action--save[^"]*)"[^>]*data-save-board="([^"]+)"[^>]*aria-pressed="([^"]+)"[^>]*title="([^"]*)"[^>]*>([^<]*)<\/button>/g;
      let m;
      while ((m = re.exec(_innerHTML)) !== null) {
        const btn = createFakeElement("button", {
          className: m[1],
          dataset: { saveBoard: m[2] },
        });
        btn.setAttribute("aria-pressed", m[3]);
        btn.title = m[4];
        btn.textContent = m[5];
        _saveButtons.push(btn);
      }
    },
    get textContent() {
      return _textContent;
    },
    set textContent(val) {
      _textContent = String(val ?? "");
    },
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    appendChild(child) {
      this.children.push(child);
      if (child.id && globalThis.document?._byId) {
        globalThis.document._byId.set(child.id, child);
      }
      return child;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(event) {
      for (const fn of listeners.get(event.type) || []) fn(event);
      return true;
    },
    click() {
      this.dispatchEvent({ type: "click", target: this, preventDefault() {} });
    },
    querySelectorAll(selector) {
      if (selector === "[data-save-board]") return _saveButtons;
      return [];
    },
    focus() {},
  };
  return el;
}

function setupFakeBrowser() {
  const byId = new Map();
  const docListeners = new Map();
  const storage = new Map();

  const register = (id, tag = "div", opts = {}) => {
    const el = createFakeElement(tag, { id, ...opts });
    byId.set(id, el);
    return el;
  };

  // Board DOM
  register("look-title", "h2");
  register("look-canvas", "div");
  register("look-empty", "div");
  register("look-grid", "div", { className: "look-grid" });
  register("lookbook", "div", { className: "lookbook is-hidden" });
  register("lookbook-rail", "div");
  register("harmony", "div");
  register("harmony-score", "span");
  register("harmony-label", "span");
  register("harmony-note", "div");
  register("palette", "div");
  register("budget-total", "strong");
  register("budget-limit", "span");
  register("budget-bar", "i");
  register("budget-caption", "p");
  register("budget-chip", "button");
  register("budget-chip-value", "span");
  register("size-list", "div");
  register("size-notes-count", "span");
  register("btn-clear-look", "button");
  register("btn-save-look", "button");
  const budgetBlock = createFakeElement("div", { className: "budget-block" });

  // Board view toggle buttons
  const cardsBtn = createFakeElement("button", { dataset: { boardView: "cards" } });
  const mannequinBtn = createFakeElement("button", { dataset: { boardView: "mannequin" } });
  const viewButtons = [cardsBtn, mannequinBtn];

  // Chat DOM
  register("composer", "form");
  register("chat-input", "textarea");
  register("chat-send", "button");
  register("chat-scroll", "div");
  register("chat-intro", "div");
  register("messages", "div");
  register("prompt-chips", "div");
  register("chat-engine", "span");
  register("typing", "div", { className: "typing is-hidden" });
  register("typing-label", "span");
  register("toast", "div");

  globalThis.localStorage = {
    getItem(k) {
      return storage.has(k) ? storage.get(k) : null;
    },
    setItem(k, v) {
      storage.set(k, String(v));
    },
    removeItem(k) {
      storage.delete(k);
    },
    clear() {
      storage.clear();
    },
  };

  globalThis.requestAnimationFrame = (fn) => {
    fn();
    return 1;
  };

  globalThis.document = {
    _byId: byId,
    visibilityState: "visible",
    getElementById(id) {
      return byId.get(id) || null;
    },
    createElement(tag) {
      return createFakeElement(tag);
    },
    querySelector(selector) {
      if (selector === ".budget-block") return budgetBlock;
      return null;
    },
    querySelectorAll(selector) {
      if (selector === "[data-board-view]") return viewButtons;
      return [];
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatchEvent(event) {
      for (const fn of docListeners.get(event.type) || []) fn(event);
      return true;
    },
  };

  globalThis.window = {
    prompt: () => null,
    confirm: () => true,
  };

  return { byId, storage, cardsBtn, mannequinBtn };
}

function makeFixtureOutfit(overrides = {}) {
  return {
    title: "Tel Aviv Evening",
    item_ids: ["shop.test:blazer", "shop.test:trouser"],
    items: [
      {
        id: "shop.test:blazer",
        title: "Synthetic Linen Blazer",
        vendor: "Test Atelier",
        image: "https://cdn.example.test/blazer.jpg",
        url: "https://shop.test/products/blazer",
        price: 320,
        price_overridden: false,
        price_is_from: false,
        size_price: 320,
        cart_url: "https://shop.test/cart/101:1",
        can_cart: true,
        size_recommendation: { size: "M", recommended: "M", confidence: 0.9, note: "True to size" },
      },
      {
        id: "shop.test:trouser",
        title: "Synthetic Tailored Trouser",
        vendor: "Test Atelier",
        image: "https://cdn.example.test/trouser.jpg",
        url: "https://shop.test/products/trouser",
        price: 180,
        price_overridden: false,
        price_is_from: false,
        size_price: 180,
        cart_url: "https://shop.test/cart/202:1",
        can_cart: true,
        size_recommendation: { size: "38", recommended: "38", confidence: 0.85, note: "Relaxed waist" },
      },
    ],
    total: 500,
    budget: 600,
    over_budget: false,
    currency: "ILS",
    palette: {
      score: 88,
      label: "Balanced neutrals",
      notes: "Warm sand pairs effortlessly with charcoal.",
      swatches: [
        { hex: "#d8cbb8", name: "Sand" },
        { hex: "#2f2f31", name: "Charcoal" },
      ],
    },
    sizes: [
      { title: "Synthetic Linen Blazer", size: "M", confidence: 0.9, note: "True to size" },
      { title: "Synthetic Tailored Trouser", size: "38", confidence: 0.85, note: "Relaxed waist" },
    ],
    render: null,
    ...overrides,
  };
}

const env = setupFakeBrowser();
const stateMod = await import("../app/js/state.js");
const p2bMod = await import("../app/js/p2b-chat.js");
const chatMod = await import("../app/js/chat.js");
const boardMod = await import("../app/js/board.js");

test("1. p2bStart initial hydration ending in assistant triggers 0 /api/state calls; live assistant reply triggers syncBoard and skips no-op patch", async () => {
  const originalFetch = globalThis.fetch;
  const botKey = "bot_pub_key_123";
  const userKey = "user_pub_key_456";

  let remoteMessages = [
    { id: "m1", type: "text", text: "Build me a look", publicSignKey: userKey, timestamp: 1700000001 },
    { id: "m2", type: "text", text: "Here is your curated look.", publicSignKey: botKey, timestamp: 1700000002 },
  ];

  const mockSdk = {
    async createIdentity() {
      return {
        publicSignKey: userKey,
        privateSignKey: "priv_sign",
        privateEncryptKey: "priv_enc",
      };
    },
    async getConversations() {
      return [{ id: "conv_synthetic_1" }];
    },
    async createConversation() {
      return { conversationId: "conv_synthetic_1" };
    },
    async getDecryptedMessages() {
      return { messages: remoteMessages };
    },
    async sendMessage() {
      return { ok: true };
    },
  };

  let stateCalls = 0;
  let serverOutfit = makeFixtureOutfit();
  let serverProfile = { country: "IL", currency: "ILS", budget: 600, fit: "regular" };
  let serverSaved = { item_ids: [], items: [], count: 0, total: 0, currency: "ILS" };
  let serverWardrobe = { items: serverOutfit.items, count: 2 };
  let serverSettings = {
    provider: "openai",
    has_key: false,
    prompt2bot: { enabled: true, public_id: botKey, bot_id: "bot_1" },
    image: { ready: true, provider: "gemini" },
  };

  globalThis.fetch = async (url) => {
    if (String(url).includes("/api/state")) {
      stateCalls += 1;
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            profile: structuredClone(serverProfile),
            wardrobe: structuredClone(serverWardrobe),
            outfit: structuredClone(serverOutfit),
            saved: structuredClone(serverSaved),
            settings: structuredClone(serverSettings),
          };
        },
      };
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return { ok: true };
      },
    };
  };

  try {
    p2bMod.__setSdk(mockSdk);
    stateMod.hydrate({
      owner: false,
      profile: structuredClone(serverProfile),
      wardrobe: structuredClone(serverWardrobe),
      outfit: structuredClone(serverOutfit),
      saved: structuredClone(serverSaved),
      looks: { items: [], count: 0 },
      settings: structuredClone(serverSettings),
      vendors: [],
    });

    chatMod.initChat();
    // Wait for async p2bStart() triggered inside initChat() -> maybeStartP2b() to settle
    await p2bMod.start(serverSettings.prompt2bot);
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(p2bMod.snapshot().status, "ready");
    assert.equal(p2bMod.snapshot().thread.length, 2);
    assert.equal(p2bMod.snapshot().thread.at(-1).role, "assistant");
    assert.equal(stateCalls, 0, "Initial p2bStart history hydration must trigger 0 /api/state calls");

    // 2. Repeated poll refresh() with unchanged thread must NOT re-notify listeners
    let notifyCount = 0;
    const unsub = p2bMod.subscribe(() => {
      notifyCount += 1;
    });
    const changed1 = await p2bMod.refresh();
    const changed2 = await p2bMod.refresh();
    assert.equal(changed1, false);
    assert.equal(changed2, false);
    assert.equal(notifyCount, 0, "Unchanged refresh() must not re-notify listeners");
    assert.equal(stateCalls, 0);

    // 3. A genuinely new assistant reply arriving later DOES notify and trigger syncBoard()
    let onChangeCount = 0;
    stateMod.onChange(() => {
      onChangeCount += 1;
    });

    remoteMessages = [
      ...remoteMessages,
      { id: "m3", type: "text", text: "Swapped the blazer for you.", publicSignKey: botKey, timestamp: 1700000010 },
    ];
    const changed3 = await p2bMod.refresh();
    assert.equal(changed3, true);
    assert.equal(notifyCount, 1);
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(stateCalls, 1, "Live assistant reply after ready must trigger syncBoard()");
    assert.equal(onChangeCount, 0, "syncBoard() returning identical state must NOT call patch()/emit()");

    // 4. When server returns a genuinely updated outfit on a subsequent reply, syncBoard() DOES patch state
    serverOutfit = makeFixtureOutfit({ title: "Updated Edit", total: 480 });
    remoteMessages = [
      ...remoteMessages,
      { id: "m4", type: "text", text: "Updated title and price.", publicSignKey: botKey, timestamp: 1700000020 },
    ];
    await p2bMod.refresh();
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(stateCalls, 2);
    assert.equal(onChangeCount, 1, "syncBoard() with changed outfit must call patch()");
    assert.equal(stateMod.state.outfit.title, "Updated Edit");

    unsub();
  } finally {
    // Clear scheduled syncTimers inside chat.js and stop polling cleanly.
    document.dispatchEvent(new CustomEvent("ensemble:chat-reset"));
    p2bMod.stop();
    p2bMod.__setSdk(null);
    globalThis.fetch = originalFetch;
  }
});

test("2. renderBoard preserves #look-grid DOM across no-op renders, saved toggles, and unrelated patches, while re-rendering genuine changes", () => {
  const grid = env.byId.get("look-grid");
  const palette = env.byId.get("palette");
  const sizeList = env.byId.get("size-list");
  const harmonyScore = env.byId.get("harmony-score");
  const budgetCaption = env.byId.get("budget-caption");

  const outfit = makeFixtureOutfit();
  stateMod.hydrate({
    owner: false,
    profile: { country: "IL", currency: "ILS", budget: 600, fit: "regular" },
    wardrobe: { items: outfit.items, count: 2 },
    outfit: structuredClone(outfit),
    saved: { item_ids: [], items: [], count: 0, total: 0, currency: "ILS" },
    looks: { items: [], count: 0 },
    settings: { provider: "openai", has_key: false, image: { ready: true, provider: "gemini" } },
    vendors: [{ domain: "shop.test", name: "Test Atelier" }],
  });

  boardMod.initBoard();

  const initialGridWrites = grid.innerHTMLWrites;
  const initialPaletteWrites = palette.innerHTMLWrites;
  const initialSizeWrites = sizeList.innerHTMLWrites;
  const initialHarmonyWrites = harmonyScore.innerHTMLWrites;
  const initialCaptionWrites = budgetCaption.innerHTMLWrites;

  assert.ok(initialGridWrites >= 1);
  assert.equal(grid.querySelectorAll("[data-save-board]").length, 2);
  assert.equal(grid.querySelectorAll("[data-save-board]")[0].textContent, "Save");
  assert.equal(grid.querySelectorAll("[data-save-board]")[0].getAttribute("aria-pressed"), "false");

  // Repeated renderBoard() with identical state must NOT rewrite innerHTML
  boardMod.renderBoard();
  boardMod.renderBoard();
  assert.equal(grid.innerHTMLWrites, initialGridWrites);
  assert.equal(palette.innerHTMLWrites, initialPaletteWrites);
  assert.equal(sizeList.innerHTMLWrites, initialSizeWrites);
  assert.equal(harmonyScore.innerHTMLWrites, initialHarmonyWrites);
  assert.equal(budgetCaption.innerHTMLWrites, initialCaptionWrites);

  // Unrelated state.settings and state.vendors patches must NOT rebuild #look-grid
  stateMod.patch({ settings: { ...stateMod.state.settings, model: "gpt-4.1-mini" } });
  stateMod.patch({ vendors: [{ domain: "shop.test", name: "Test Atelier" }, { domain: "other.test", name: "Other" }] });
  assert.equal(grid.innerHTMLWrites, initialGridWrites);
  assert.equal(palette.innerHTMLWrites, initialPaletteWrites);
  assert.equal(sizeList.innerHTMLWrites, initialSizeWrites);

  // Toggling state.saved updates save buttons IN PLACE without resetting #look-grid.innerHTML
  const saveBtnsBefore = grid.querySelectorAll("[data-save-board]");
  stateMod.patch({
    saved: {
      item_ids: ["shop.test:blazer"],
      items: [outfit.items[0]],
      count: 1,
      total: 320,
      currency: "ILS",
    },
  });
  assert.equal(grid.innerHTMLWrites, initialGridWrites, "Toggling saved must not rewrite #look-grid.innerHTML");
  const saveBtnsAfter = grid.querySelectorAll("[data-save-board]");
  assert.strictEqual(saveBtnsAfter[0], saveBtnsBefore[0], "Save button DOM node must be preserved");
  assert.equal(saveBtnsAfter[0].textContent, "Saved");
  assert.equal(saveBtnsAfter[0].classList.contains("is-saved"), true);
  assert.equal(saveBtnsAfter[0].getAttribute("aria-pressed"), "true");
  assert.equal(saveBtnsAfter[1].textContent, "Save");
  assert.equal(saveBtnsAfter[1].classList.contains("is-saved"), false);

  // Unsaving updates back in place without resetting #look-grid.innerHTML
  stateMod.patch({
    saved: { item_ids: [], items: [], count: 0, total: 0, currency: "ILS" },
  });
  assert.equal(grid.innerHTMLWrites, initialGridWrites);
  assert.equal(saveBtnsAfter[0].textContent, "Save");
  assert.equal(saveBtnsAfter[0].classList.contains("is-saved"), false);
  assert.equal(saveBtnsAfter[0].getAttribute("aria-pressed"), "false");

  // Genuine change 1: currency changes -> MUST re-render #look-grid
  stateMod.patch({
    profile: { ...stateMod.state.profile, currency: "USD" },
    outfit: { ...stateMod.state.outfit, currency: "USD" },
  });
  assert.equal(grid.innerHTMLWrites, initialGridWrites + 1, "Currency change must re-render #look-grid");
  assert.match(grid.innerHTML, /\$320/);

  // Genuine change 2: outfit item price changes -> MUST re-render #look-grid
  const updatedItems = structuredClone(stateMod.state.outfit.items);
  updatedItems[0].price = 295;
  stateMod.patch({
    outfit: { ...stateMod.state.outfit, items: updatedItems, total: 475 },
  });
  assert.equal(grid.innerHTMLWrites, initialGridWrites + 2, "Item price change must re-render #look-grid");
  assert.match(grid.innerHTML, /\$295/);

  // Genuine change 3: switching boardView to mannequin (static fixture, NO api.renderLook!) -> MUST re-render
  env.mannequinBtn.click();
  assert.equal(grid.innerHTMLWrites, initialGridWrites + 3, "Switching boardView to mannequin must re-render");
  assert.match(grid.innerHTML, /mannequin--setup/);

  // Repeated no-op render in mannequin view must NOT rewrite #look-grid.innerHTML
  boardMod.renderBoard();
  assert.equal(grid.innerHTMLWrites, initialGridWrites + 3);

  // Genuine change 4: static fixture outfit.render arrives -> MUST re-render mannequin view
  stateMod.patch({
    outfit: {
      ...stateMod.state.outfit,
      render: {
        url: "https://cdn.example.test/static-fixture-mannequin.png",
        model: "static-fixture",
        provider: "fixture",
        created_at: Math.floor(Date.now() / 1000),
      },
    },
  });
  assert.equal(grid.innerHTMLWrites, initialGridWrites + 4, "Static render fixture update must re-render mannequin view");
  assert.match(grid.innerHTML, /static-fixture-mannequin\.png/);

  // Genuine change 5: switching back to cards -> MUST re-render
  env.cardsBtn.click();
  assert.equal(grid.innerHTMLWrites, initialGridWrites + 5, "Switching boardView back to cards must re-render");
  assert.match(grid.innerHTML, /look-card/);
});
