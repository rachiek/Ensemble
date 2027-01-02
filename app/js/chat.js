import { api } from "./api.js";
import { decodeHtmlEntities, escapeHtml, formatMessage, toast, truncate } from "./dom.js";
import { getLanguage, t } from "./i18n.js";
import { onChange, patch, profileEditState, state } from "./state.js";
import {
  refresh as p2bRefresh,
  resetConversation as p2bReset,
  send as p2bSend,
  snapshot as p2bSnapshot,
  start as p2bStart,
  stop as p2bStop,
  subscribe as p2bSubscribe,
} from "./p2b-chat.js";

let busy = false;
let typingTimer = null;
let lastSignature = "";
let lastP2bKey = "";
let syncing = false;
let syncAgain = false;
let syncTimers = [];
let chatLimitNotice = "";
let p2bState = p2bSnapshot();
let mobileKeyboardBound = false;

function isCoarseOrMobile() {
  if (typeof window === "undefined") return false;
  return Boolean(
    window.matchMedia?.("(pointer: coarse)")?.matches || window.innerWidth <= 880,
  );
}

function isTextInputElement(el) {
  if (!el || !el.tagName) return false;
  const tag = String(el.tagName).toUpperCase();
  if (tag === "TEXTAREA") return true;
  if (tag === "INPUT") {
    const type = String(el.type || "text").toLowerCase();
    return !["checkbox", "radio", "button", "submit", "reset", "file", "range", "color"].includes(type);
  }
  return false;
}

function scrollChatToBottom(smooth = false) {
  const scroll = document.getElementById("chat-scroll");
  if (!scroll) return;
  if (smooth && typeof scroll.scrollTo === "function") {
    try {
      scroll.scrollTo({ top: scroll.scrollHeight, behavior: "smooth" });
      return;
    } catch {
      /* fall back to direct assignment */
    }
  }
  scroll.scrollTop = scroll.scrollHeight;
}

function updateMobileKeyboardState() {
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  const isMobile = window.innerWidth <= 880;
  const active = document.activeElement;
  const inputFocused = isTextInputElement(active);
  const vv = window.visualViewport;
  const viewportShrank = Boolean(
    vv && Number(window.innerHeight) > 0 && vv.height < window.innerHeight * 0.78,
  );
  const keyboardOpen = isMobile && inputFocused && viewportShrank;
  document.body?.classList?.toggle("keyboard-open", keyboardOpen);
  return keyboardOpen;
}

function initMobileKeyboardHandling(input) {
  if (mobileKeyboardBound || typeof window === "undefined" || typeof document === "undefined") return;
  mobileKeyboardBound = true;

  const scheduleScroll = () => {
    if (window.innerWidth > 880) return;
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => scrollChatToBottom(true));
    } else {
      scrollChatToBottom(true);
    }
  };

  input?.addEventListener("focus", () => {
    updateMobileKeyboardState();
    scheduleScroll();
  });

  input?.addEventListener("blur", () => {
    setTimeout(updateMobileKeyboardState, 50);
  });

  document.addEventListener("focusin", () => {
    updateMobileKeyboardState();
  });

  document.addEventListener("focusout", () => {
    setTimeout(updateMobileKeyboardState, 50);
  });

  const vv = window.visualViewport;
  if (vv && typeof vv.addEventListener === "function") {
    vv.addEventListener("resize", () => {
      updateMobileKeyboardState();
      if (window.innerWidth <= 880 && document.activeElement === input) {
        scheduleScroll();
      }
    });
  }
}

function clearSyncTimers() {
  for (const timer of syncTimers) clearTimeout(timer);
  syncTimers = [];
}

function sameJson(a, b) {
  if (a === b) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

function typingLabels() {
  return [
    t("chat.typing_0"),
    t("chat.typing_1"),
    t("chat.typing_2"),
    t("chat.typing_3"),
    t("chat.typing_4"),
  ];
}

function p2bEnabled() {
  return Boolean(state.settings?.prompt2bot?.enabled);
}

function p2bReady() {
  return p2bEnabled() && Boolean(state.settings?.prompt2bot?.public_id);
}

function p2bActive() {
  return p2bReady() && p2bState.status !== "idle";
}

function actionPills(actions) {
  if (!Array.isArray(actions) || !actions.length) return "";
  const pills = actions
    .map((action) => {
      if (action.type === "search") {
        return `<span class="action-pill">${escapeHtml(
          t("chat.action_searched", { query: truncate(action.query, 30) }),
        )}</span>`;
      }
      if (action.type === "add") {
        const count = Array.isArray(action.items) ? action.items.length : 0;
        const label =
          count === 1 ? t("chat.action_added_one") : t("chat.action_added_many", { count });
        return `<span class="action-pill">${escapeHtml(label)}</span>`;
      }
      if (action.type === "outfit") {
        return `<span class="action-pill">${escapeHtml(t("chat.action_outfit"))}</span>`;
      }
      if (action.type === "profile") {
        return `<span class="action-pill">${escapeHtml(t("chat.action_profile"))}</span>`;
      }
      return "";
    })
    .filter(Boolean);
  return pills.length ? `<div class="msg__actions">${pills.join("")}</div>` : "";
}

const SUGGESTION_RE = /<button[^>]*>([\s\S]*?)<\/button>/gi;

/**
 * prompt2bot sometimes appends quick replies as `<button>…</button>` text.
 * Pull them out of the body so they become chips instead of literal markup.
 */
export function splitSuggestions(text) {
  const suggestions = [];
  const body = String(text || "")
    .replace(SUGGESTION_RE, (_, label) => {
      const clean = decodeHtmlEntities(String(label).replace(/<[^>]*>/g, "")).trim();
      if (clean) suggestions.push(clean);
      return "";
    })
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { body, suggestions };
}

export function suggestionPills(suggestions) {
  if (!suggestions.length) return "";
  const pills = suggestions.map(
    (label) => `<button type="button" class="action-pill" data-suggest="${escapeHtml(label)}">${escapeHtml(label)}</button>`,
  );
  return `<div class="msg__actions">${pills.join("")}</div>`;
}

function messageMarkup(message) {
  const isUser = message.role === "user";
  if (isUser) {
    return `<div class="msg msg--user">
      <div class="msg__body">
        <span class="msg__label">${escapeHtml(t("chat.you"))}</span>
        <div class="msg__text" dir="auto">${formatMessage(message.content)}</div>
      </div>
    </div>`;
  }
  const { body, suggestions } = splitSuggestions(message.content);
  return `<div class="msg msg--assistant">
    <span class="msg__avatar" aria-hidden="true">E</span>
    <div class="msg__body">
      <span class="msg__label">Ensemble</span>
      <div class="msg__text" dir="auto">${formatMessage(body)}</div>
      ${actionPills(message.actions)}
      ${suggestionPills(suggestions)}
    </div>
  </div>`;
}

function noticeMarkup(title, text, retry = false, reset = false) {
  const actions = [
    state.owner
      ? `<button type="button" class="action-pill" data-open-settings="engine">${escapeHtml(t("chat.open_settings"))}</button>`
      : "",
    retry ? `<button type="button" class="action-pill" data-retry-chat>${escapeHtml(t("chat.retry"))}</button>` : "",
    reset ? `<button type="button" class="action-pill" data-reset-chat>${escapeHtml(t("chat.new_chat_retry"))}</button>` : "",
  ]
    .filter(Boolean)
    .join("");
  return `<div class="msg msg--assistant">
    <span class="msg__avatar" aria-hidden="true">E</span>
    <div class="msg__body">
      <span class="msg__label">${escapeHtml(title)}</span>
      <div class="msg__text" dir="auto">${escapeHtml(text)}</div>
      ${actions ? `<div class="msg__actions">${actions}</div>` : ""}
    </div>
  </div>`;
}

function limitNoticeMarkup(text) {
  return `<div class="msg msg--assistant msg--limit">
    <span class="msg__avatar" aria-hidden="true">E</span>
    <div class="msg__body">
      <span class="msg__label">${escapeHtml(t("chat.daily_limit_label"))}</span>
      <div class="msg__text" dir="auto">${escapeHtml(text)}</div>
      <div class="msg__actions">
        <button type="button" class="action-pill action-pill--accent" data-open-plans>${escapeHtml(t("chat.see_pro"))}</button>
      </div>
    </div>
  </div>`;
}

function threadMessages() {
  if (p2bActive()) return p2bState.thread || [];
  if (p2bEnabled()) return [];
  return state.chat?.messages || [];
}

export function renderChat() {
  p2bState = p2bSnapshot();
  const messages = threadMessages();
  const el = document.getElementById("messages");
  const intro = document.getElementById("chat-intro");
  if (!el) return;

  let html = messages.map(messageMarkup).join("");
  if (p2bEnabled() && !p2bReady()) {
    html += noticeMarkup(
      t("chat.stylist_label"),
      state.owner ? t("chat.p2b_owner_setup") : t("chat.p2b_visitor_wait"),
    );
  } else if (p2bEnabled() && p2bState.status === "error") {
    html += noticeMarkup(
      t("chat.stylist_label"),
      p2bState.error || t("chat.p2b_error"),
      true,
    );
  } else if (p2bEnabled() && p2bState.timedOut) {
    html += noticeMarkup(
      t("chat.stylist_label"),
      t("chat.p2b_timeout"),
      false,
      true,
    );
  }
  if (chatLimitNotice) {
    html += limitNoticeMarkup(chatLimitNotice);
  }
  if (el.__lastMessagesHtml !== html) {
    el.__lastMessagesHtml = html;
    el.innerHTML = html;
  }

  const signature = `${p2bState.status}:${Boolean(p2bState.timedOut)}:${messages.length}:${messages[messages.length - 1]?.id || ""}:${chatLimitNotice}`;
  if (intro) intro.classList.toggle("is-hidden", messages.length > 0 || Boolean(chatLimitNotice) || (p2bEnabled() && !p2bReady()));
  renderPromptChips();
  updateEngineLabel();

  if (signature !== lastSignature) {
    lastSignature = signature;
    requestAnimationFrame(() => {
      const scroll = document.getElementById("chat-scroll");
      if (scroll) scroll.scrollTop = scroll.scrollHeight;
    });
  }
}

function updateEngineLabel() {
  const el = document.getElementById("chat-engine");
  if (!el) return;
  if (p2bReady()) el.textContent = state.settings?.prompt2bot?.bot_name || "Ensemble AI";
  else if (p2bEnabled()) el.textContent = t("chat.p2b_setup_needed");
  else el.textContent = "Ensemble";
}

function setTyping(show, labels = null) {
  const el = document.getElementById("typing");
  if (!el) return;
  const activeLabels = Array.isArray(labels) && labels.length ? labels : typingLabels();
  el.classList.toggle("is-hidden", !show);
  el.setAttribute("aria-hidden", show ? "false" : "true");
  clearInterval(typingTimer);
  if (show) {
    let index = 0;
    const label = document.getElementById("typing-label");
    if (label) label.textContent = activeLabels[0];
    typingTimer = setInterval(() => {
      index = (index + 1) % activeLabels.length;
      if (label) label.textContent = activeLabels[index];
    }, 2200);
    const scroll = document.getElementById("chat-scroll");
    if (scroll) scroll.scrollTop = scroll.scrollHeight;
  }
}

function updateTyping() {
  if (p2bEnabled() && p2bState.status === "loading") {
    setTyping(true, [t("chat.typing_p2b_0"), t("chat.typing_p2b_1")]);
    return;
  }
  if (p2bActive() && p2bState.waiting) {
    setTyping(true);
    return;
  }
  if (busy && !p2bEnabled()) return;
  setTyping(false);
}

function autoGrow(textarea) {
  if (!textarea) return;
  textarea.style.height = "auto";
  textarea.style.height = `${Math.min(150, textarea.scrollHeight)}px`;
}

const PROMPT_CHIPS_BY_MARKET = {
  en: {
    IL: [
      {
        label: "Tel Aviv night out · ₪450",
        prompt: "Build a sharp, effortless Tel Aviv night-out outfit under ₪450.",
      },
      {
        label: "Friday brunch · ₪350",
        prompt: "Put together a breezy Friday brunch look under ₪350.",
      },
      {
        label: "Smart-casual office · ₪500",
        prompt: "Build a polished, comfortable smart-casual office outfit under ₪500.",
      },
      {
        label: "Weekend casual · ₪350",
        prompt: "Build a relaxed weekend look with one standout piece under ₪350.",
      },
    ],
    US: [
      {
        label: "Night out · $150",
        prompt: "Build a sharp, effortless night-out outfit under $150.",
      },
      {
        label: "Weekend brunch · $120",
        prompt: "Put together a breezy weekend brunch look under $120.",
      },
      {
        label: "Smart-casual office · $180",
        prompt: "Build a polished, comfortable smart-casual office outfit under $180.",
      },
      {
        label: "Weekend casual · $120",
        prompt: "Build a relaxed weekend look with one standout piece under $120.",
      },
    ],
  },
  he: {
    IL: [
      {
        label: "יציאה בתל אביב · \u2066₪450\u2069",
        prompt: "בא לי לוק מדויק ולא מתאמץ ליציאה בתל אביב עד ₪450.",
      },
      {
        label: "בראנץ׳ של שישי · \u2066₪350\u2069",
        prompt: "תבני לי לוק קליל לבראנץ׳ של שישי עד ₪350.",
      },
      {
        label: "סמארט-קז׳ואל למשרד · \u2066₪500\u2069",
        prompt: "בא לי לוק סמארט-קז׳ואל נקי ונוח למשרד עד ₪500.",
      },
      {
        label: "קז׳ואל לסופ״ש · \u2066₪350\u2069",
        prompt: "תרכיבי לי לוק סופ״ש נינוח עם פריט אחד בולט עד ₪350.",
      },
    ],
    US: [
      {
        label: "יציאה בערב · \u2066$150\u2069",
        prompt: "בא לי לוק מדויק ולא מתאמץ ליציאה בערב עד $150.",
      },
      {
        label: "בראנץ׳ בסופ״ש · \u2066$120\u2069",
        prompt: "תבני לי לוק קליל לבראנץ׳ בסופ״ש עד $120.",
      },
      {
        label: "סמארט-קז׳ואל למשרד · \u2066$180\u2069",
        prompt: "בא לי לוק סמארט-קז׳ואל נקי ונוח למשרד עד $180.",
      },
      {
        label: "קז׳ואל לסופ״ש · \u2066$120\u2069",
        prompt: "תרכיבי לי לוק סופ״ש נינוח עם פריט אחד בולט עד $120.",
      },
    ],
  },
};

let lastPromptMarket = "";

function renderPromptChips() {
  const wrap = document.getElementById("prompt-chips");
  if (!wrap) return;
  const currency = String(state.profile?.currency || "ILS").toUpperCase();
  const country = String(state.profile?.country || "IL").toUpperCase();
  const market = currency === "USD" || (country === "US" && currency !== "ILS") ? "US" : "IL";
  const lang = getLanguage();
  const key = `${lang}:${market}`;
  if (key === lastPromptMarket) return;
  lastPromptMarket = key;
  const byLang = PROMPT_CHIPS_BY_MARKET[lang] || PROMPT_CHIPS_BY_MARKET.en;
  const chips = byLang[market] || byLang.IL;
  wrap.innerHTML = chips
    .map(
      (item) =>
        `<button class="chip" data-prompt="${escapeHtml(item.prompt)}">${escapeHtml(item.label)}</button>`,
    )
    .join("");
}

function isEditingProfileModal() {
  for (const id of ["modal-profile", "modal-budget", "modal-settings"]) {
    if (document.getElementById(id)?.classList.contains("is-open")) return true;
  }
  return false;
}

async function syncBoard() {
  if (syncing) {
    syncAgain = true;
    return;
  }
  syncing = true;
  const startEdit = profileEditState();
  try {
    const data = await api.state();
    const endEdit = profileEditState();
    const editInterrupted =
      endEdit.active ||
      endEdit.version !== startEdit.version ||
      Date.now() - endEdit.lastEditAt < 2000;
    if (editInterrupted) {
      // A local profile/currency/budget edit ran while this background poll was
      // in flight — do not clobber the user's newer currency or profile state.
      return;
    }
    const editingModal = isEditingProfileModal();
    const candidate = {
      ...(editingModal ? {} : { profile: data.profile }),
      wardrobe: data.wardrobe,
      outfit: data.outfit,
      saved: data.saved,
      ...(data.looks ? { looks: data.looks } : {}),
      ...(data.vendors && !editingModal ? { vendors: data.vendors } : {}),
      ...(data.settings ? { settings: data.settings } : {}),
      ...(data.limits ? { limits: data.limits } : {}),
      ...(data.quota ? { quota: data.quota } : {}),
    };
    const updates = {};
    for (const [key, value] of Object.entries(candidate)) {
      if (!sameJson(state[key], value)) {
        updates[key] = value;
      }
    }
    if (Object.keys(updates).length > 0) {
      patch(updates);
    }
  } catch (error) {
    console.warn("Could not refresh the board after a bot turn.", error);
  } finally {
    syncing = false;
    if (syncAgain) {
      syncAgain = false;
      syncBoard();
    }
  }
}

function openSettings(tab = "engine") {
  document.dispatchEvent(new CustomEvent("ensemble:open-settings", { detail: { tab } }));
}

function openPlans(source = "chat_limit") {
  document.dispatchEvent(new CustomEvent("ensemble:open-plans", { detail: { source } }));
}

async function sendWithP2b(content, input) {
  busy = true;
  const sendButton = document.getElementById("chat-send");
  if (sendButton) sendButton.disabled = true;
  if (input) {
    input.value = "";
    autoGrow(input);
  }
  setTyping(true);
  try {
    const quotaResult = await api.checkChatQuota();
    if (quotaResult?.quota) patch({ quota: quotaResult.quota });
    chatLimitNotice = "";
    await p2bSend(content);
    await syncBoard();
  } catch (error) {
    if (input) {
      input.value = content;
      autoGrow(input);
    }
    if (error.status === 429) {
      if (error.data?.quota) patch({ quota: error.data.quota });
      chatLimitNotice = error.message || t("chat.limit_fallback");
      renderChat();
      toast(chatLimitNotice, true);
    } else {
      toast(error.message, true);
      if (state.owner && /not connected|not ready/i.test(error.message)) openSettings("engine");
    }
  } finally {
    busy = false;
    if (sendButton) sendButton.disabled = false;
    updateTyping();
    const chatInput = document.getElementById("chat-input");
    if (!isCoarseOrMobile()) {
      chatInput?.focus();
    } else if (document.activeElement === chatInput) {
      chatInput?.blur?.();
    }
  }
}

async function sendMessage(text) {
  const input = document.getElementById("chat-input");
  const content = String(text ?? input?.value ?? "").trim();
  if (!content || busy) return;

  if (p2bEnabled()) {
    if (!p2bReady()) {
      toast(state.owner ? t("chat.p2b_owner_toast") : t("chat.p2b_visitor_toast"), true);
      if (state.owner) openSettings("engine");
      return;
    }
    if (p2bState.status === "loading") {
      toast(t("chat.p2b_connecting"));
      return;
    }
    if (p2bState.status !== "ready") {
      toast(t("chat.p2b_reconnecting"), true);
      p2bStart(state.settings?.prompt2bot || {});
      return;
    }
    await sendWithP2b(content, input);
    return;
  }

  busy = true;
  const sendButton = document.getElementById("chat-send");
  if (sendButton) sendButton.disabled = true;

  state.chat.messages.push({ role: "user", content, ts: Date.now() / 1000 });
  renderChat();
  if (input) {
    input.value = "";
    autoGrow(input);
  }
  setTyping(true);

  try {
    const result = await api.chat(content);
    chatLimitNotice = "";
    patch({
      chat: result.chat,
      wardrobe: result.wardrobe,
      outfit: result.outfit,
      profile: result.profile,
      ...(result.saved ? { saved: result.saved } : {}),
      ...(result.vendors ? { vendors: result.vendors } : {}),
      ...(result.quota ? { quota: result.quota } : {}),
    });
  } catch (error) {
    // Roll back the optimistic message so the thread matches the server.
    const messages = state.chat.messages;
    if (messages.length && messages[messages.length - 1].role === "user") messages.pop();
    if (error.status === 429) {
      if (error.data?.quota) patch({ quota: error.data.quota });
      chatLimitNotice = error.message || t("chat.limit_fallback");
    }
    renderChat();
    if (input) {
      input.value = content;
      autoGrow(input);
    }
    if (error.data?.needs_key) openSettings();
    toast(error.message, true);
  } finally {
    busy = false;
    if (sendButton) sendButton.disabled = false;
    setTyping(false);
    requestAnimationFrame(() => {
      const scroll = document.getElementById("chat-scroll");
      if (scroll) scroll.scrollTop = scroll.scrollHeight;
    });
    const chatInput = document.getElementById("chat-input");
    if (!isCoarseOrMobile()) {
      chatInput?.focus();
    } else if (document.activeElement === chatInput) {
      chatInput?.blur?.();
    }
  }
}

function maybeStartP2b() {
  const config = state.settings?.prompt2bot || {};
  const key = `${Boolean(config.enabled)}|${config.public_id || ""}|${config.bot_id || ""}`;
  if (key === lastP2bKey) return;
  lastP2bKey = key;
  if (config.enabled && config.public_id) {
    p2bStart(config);
  } else {
    p2bStop();
  }
}

export function promptFromLocation(search = null) {
  try {
    const raw =
      search !== null
        ? String(search)
        : typeof window !== "undefined"
          ? window.location.search || ""
          : "";
    if (!raw) return "";
    return String(new URLSearchParams(raw).get("prompt") || "")
      .trim()
      .slice(0, 1600);
  } catch {
    return "";
  }
}

export function prefillPrompt(text) {
  const value = String(text || "").trim().slice(0, 1600);
  if (!value || typeof document === "undefined") return false;
  const input = document.getElementById("chat-input");
  if (!input) return false;
  input.value = value;
  autoGrow(input);
  try {
    input.focus();
  } catch {
    /* headless / non-focusable */
  }
  return true;
}

export function initChat() {
  const form = document.getElementById("composer");
  const input = document.getElementById("chat-input");

  form?.addEventListener("submit", (event) => {
    event.preventDefault();
    sendMessage();
  });

  input?.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      sendMessage();
    }
  });
  input?.addEventListener("input", () => autoGrow(input));
  initMobileKeyboardHandling(input);

  document.getElementById("prompt-chips")?.addEventListener("click", (event) => {
    const chip = event.target.closest("[data-prompt]");
    if (!chip) return;
    sendMessage(chip.dataset.prompt);
  });

  document.getElementById("messages")?.addEventListener("click", (event) => {
    const settingsBtn = event.target.closest("[data-open-settings]");
    if (settingsBtn) openSettings(settingsBtn.dataset.openSettings || "engine");
    if (event.target.closest("[data-open-plans]")) openPlans();
    if (event.target.closest("[data-retry-chat]")) {
      p2bStart(state.settings?.prompt2bot || {});
    }
    if (event.target.closest("[data-reset-chat]")) {
      document.dispatchEvent(new CustomEvent("ensemble:chat-reset"));
    }
    const suggestion = event.target.closest("[data-suggest]");
    if (suggestion) sendMessage(suggestion.dataset.suggest || "");
  });

  p2bSubscribe((next) => {
    const previous = p2bState;
    p2bState = next;
    renderChat();
    updateTyping();
    // Only sync the board when a new assistant reply arrives AFTER initial
    // history hydration has already settled into "ready".
    if (previous.status !== "ready" || next.status !== "ready") return;
    const prevThread = previous.thread || [];
    const nextThread = next.thread || [];
    const prevLast = prevThread[prevThread.length - 1];
    const last = nextThread[nextThread.length - 1];
    const hasNewMessage =
      nextThread.length > prevThread.length ||
      (Boolean(last?.id) && last.id !== prevLast?.id);
    if (hasNewMessage && last?.role === "assistant") {
      clearSyncTimers();
      syncBoard();
      // A tool write can land a beat after the reply; read again as it settles.
      syncTimers.push(setTimeout(syncBoard, 1200));
      syncTimers.push(setTimeout(syncBoard, 3500));
    }
  });

  document.addEventListener("ensemble:chat-reset", () => {
    clearSyncTimers();
    chatLimitNotice = "";
    p2bReset();
    renderChat();
    toast(t("chat.p2b_reset_toast"));
  });

  document.addEventListener("ensemble:pro-activated", () => {
    if ((state.quota?.messages?.remaining ?? 0) > 0) {
      chatLimitNotice = "";
      renderChat();
    }
  });

  onChange(() => {
    p2bState = p2bSnapshot();
    maybeStartP2b();
    renderChat();
    updateTyping();
  });

  maybeStartP2b();
  renderChat();
}
