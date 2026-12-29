/**
 * Alice & Bot transport for the stylist chat.
 *
 * prompt2bot has no chat-completions endpoint, so the conversation lives on an
 * Alice & Bot channel. This module keeps an encrypted identity in localStorage,
 * opens (or reuses) a conversation with the bot's public key, and polls for
 * decrypted messages. Board changes arrive through the bot's signed tools, so
 * chat.js refreshes app state whenever a new message lands.
 */

import { api } from "./api.js";

const SDK_URL = "https://esm.sh/alice-and-bot@1.0.120";
const IDENTITY_KEY = "ensemble.p2b.identity.v1";
const CONVO_KEY = "ensemble.p2b.conversation.v1";
const POLL_MS = 2500;
const REPLY_TIMEOUT_MS = 120000;

let sdk = null;
let credentials = null;
let botKey = "";
let conversationId = null;
let boundConversationId = "";
let startedKey = "";
let startPromise = null;
let pollTimer = null;
let polling = false;
let status = "idle"; // idle | loading | ready | error
let error = "";
let thread = [];
let pendingSince = 0;
let pendingCount = 0;
let forceNewConversation = false;
let lastNotifiedKey = "";
const listeners = new Set();

function loadJson(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode or quota — the session still works until refresh */
  }
}

function snapshotKey(snap = snapshot()) {
  return JSON.stringify([
    snap.status,
    snap.error,
    snap.waiting,
    snap.timedOut,
    (snap.thread || []).map((m) => [m.id, m.role, m.content, m.ts]),
  ]);
}

function notify() {
  const snap = snapshot();
  lastNotifiedKey = snapshotKey(snap);
  for (const fn of listeners) {
    try {
      fn(snap);
    } catch (err) {
      console.error(err);
    }
  }
}

export function snapshot() {
  const elapsed = pendingSince ? Date.now() - pendingSince : 0;
  return {
    status,
    error,
    thread,
    waiting: Boolean(pendingSince) && elapsed < REPLY_TIMEOUT_MS,
    timedOut: Boolean(pendingSince) && elapsed >= REPLY_TIMEOUT_MS,
  };
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function isStarted() {
  return status !== "idle";
}

async function ensureIdentity() {
  const stored = loadJson(IDENTITY_KEY);
  if (
    stored &&
    stored.publicSignKey &&
    stored.privateSignKey &&
    stored.privateEncryptKey
  ) {
    if (!stored.privatePqEncryptKey && typeof sdk.upgradeCredentialsToPq === "function") {
      try {
        const upgraded = await sdk.upgradeCredentialsToPq(stored);
        if (upgraded?.success && upgraded.credentials) {
          saveJson(IDENTITY_KEY, upgraded.credentials);
          return upgraded.credentials;
        }
      } catch (err) {
        console.warn("Could not upgrade stored chat identity to PQ", err);
      }
    }
    return stored;
  }
  const created = await sdk.createIdentity("Ensemble client", undefined, "person");
  saveJson(IDENTITY_KEY, created);
  return created;
}

function identityPublicKey() {
  return String(credentials?.publicKey || credentials?.publicSignKey || "").trim();
}

async function bindSession(convId = conversationId) {
  const id = String(convId || "").trim();
  const publicKey = identityPublicKey();
  if (!id || !publicKey) return false;
  try {
    await api.p2bSession(id, publicKey);
    boundConversationId = id;
    return true;
  } catch (err) {
    console.warn("Could not bind prompt2bot session", err);
    return false;
  }
}

export async function rebindSession() {
  boundConversationId = "";
  if (!conversationId || !credentials) return false;
  return bindSession(conversationId);
}

async function createConversation() {
  const created = await sdk.createConversation(
    [credentials.publicSignKey, botKey],
    "Ensemble styling",
    credentials,
  );
  if (!created || created.error) {
    throw new Error(created?.error || "Could not start the Alice & Bot conversation.");
  }
  conversationId = created.conversationId;
  saveJson(CONVO_KEY, { botKey, id: conversationId, pq: true });
  await bindSession(conversationId);
  return conversationId;
}

async function ensureConversation() {
  if (forceNewConversation) {
    forceNewConversation = false;
    return createConversation();
  }
  const stored = loadJson(CONVO_KEY);
  if (stored && stored.botKey === botKey && stored.id) {
    conversationId = stored.id;
    await bindSession(conversationId);
    return conversationId;
  }
  const existing = await sdk.getConversations(
    [credentials.publicSignKey, botKey],
    credentials,
  );
  let id = Array.isArray(existing) && existing.length ? existing[0].id : "";
  if (!id) {
    return createConversation();
  }
  conversationId = id;
  saveJson(CONVO_KEY, { botKey, id });
  await bindSession(conversationId);
  return id;
}

function normalise(messages) {
  const seen = new Set();
  return (messages || [])
    .filter((message) => message && message.type === "text" && String(message.text || "").trim())
    .map((message) => {
      const stamp = Number(message.timestamp) || 0;
      return {
        id: message.id,
        role: message.publicSignKey === botKey ? "assistant" : "user",
        content: String(message.text || ""),
        ts: stamp > 1e12 ? stamp / 1000 : stamp,
      };
    })
    .filter((message) => {
      if (seen.has(message.id)) return false;
      seen.add(message.id);
      return true;
    })
    .sort((a, b) => a.ts - b.ts);
}

export async function refresh({ silent = false } = {}) {
  if (!conversationId || !credentials || !sdk) return false;
  const result = await sdk.getDecryptedMessages({
    conversationId,
    limit: 100,
    credentials,
  });
  if (!result || result.error) {
    throw new Error(result?.error || "Could not read the encrypted conversation.");
  }
  const next = normalise(result.messages);
  const assistantCount = next.filter((message) => message.role === "assistant").length;
  if (pendingSince && assistantCount > pendingCount) pendingSince = 0;
  thread = next;
  if (silent) return false;
  if (snapshotKey() === lastNotifiedKey) return false;
  notify();
  return true;
}

async function resolveBotKey(raw) {
  const value = String(raw || "").trim();
  if (!value) throw new Error("No prompt2bot bot public ID is saved.");
  if (/^[a-z0-9_]{1,15}$/.test(value) && typeof sdk.aliasToPublicSignKey === "function") {
    const resolved = await sdk.aliasToPublicSignKey(value);
    if (resolved && resolved.publicSignKey) return resolved.publicSignKey;
  }
  return value;
}

export function __setSdk(customSdk) {
  sdk = customSdk || null;
}

export async function start(config) {
  if (!config?.enabled || !config?.public_id) return false;
  const key = `${config.public_id}|${config.bot_id || ""}`;
  if (startedKey === key && status !== "error") return Boolean(startPromise);
  if (startedKey !== key) {
    stopPolling();
    startedKey = key;
    conversationId = null;
    thread = [];
    pendingSince = 0;
    pendingCount = 0;
  }
  status = "loading";
  error = "";
  notify();

  startPromise = (async () => {
    try {
      sdk = sdk || (await import(/* @vite-ignore */ SDK_URL));
      credentials = await ensureIdentity();
      botKey = await resolveBotKey(config.public_id);
      await ensureConversation();
      // Hydrate history silently before flipping to "ready" so listeners see
      // one loading -> ready transition instead of treating history as a new turn.
      await refresh({ silent: true });
      const storedConvo = loadJson(CONVO_KEY);
      if (storedConvo && storedConvo.id === conversationId && !storedConvo.pq) {
        const hasAssistantReply = thread.some((m) => m.role === "assistant");
        if (hasAssistantReply) {
          saveJson(CONVO_KEY, { botKey, id: conversationId, pq: true });
        } else {
          // Pre-PQ conversations wrapped with legacy RSA cannot be read by PQ-only bots.
          await createConversation();
          await refresh({ silent: true });
        }
      }
      status = "ready";
      error = "";
      notify();
      startPolling();
      return true;
    } catch (err) {
      status = "error";
      error = err?.message || String(err);
      notify();
      return false;
    }
  })();
  return startPromise;
}

export async function send(text) {
  const content = String(text || "").trim();
  if (!content) return false;
  if (status !== "ready") throw new Error(error || "The prompt2bot chat is not connected yet.");
  if (!conversationId) await ensureConversation();
  if (boundConversationId !== String(conversationId)) {
    await bindSession(conversationId);
  }
  await sdk.sendMessage({
    credentials,
    conversation: conversationId,
    message: { type: "text", text: content },
  });
  pendingSince = Date.now();
  pendingCount = thread.filter((message) => message.role === "assistant").length;
  await refresh();
  return true;
}

export function resetConversation() {
  try {
    localStorage.removeItem(CONVO_KEY);
  } catch {
    /* ignore */
  }
  conversationId = null;
  boundConversationId = "";
  forceNewConversation = true;
  thread = [];
  pendingSince = 0;
  pendingCount = 0;
  notify();
}

export function stop() {
  stopPolling();
  startedKey = "";
  startPromise = null;
  conversationId = null;
  boundConversationId = "";
  thread = [];
  pendingSince = 0;
  pendingCount = 0;
  status = "idle";
  error = "";
  lastNotifiedKey = "";
  notify();
}

function startPolling() {
  stopPolling();
  pollTimer = setInterval(async () => {
    if ((typeof document !== "undefined" && document.visibilityState === "hidden") || polling) return;
    polling = true;
    try {
      await refresh();
    } catch (err) {
      // A transient relay hiccup should not tear down the thread.
      console.warn("prompt2bot chat poll failed", err);
    } finally {
      polling = false;
    }
  }, POLL_MS);
  if (typeof pollTimer?.unref === "function") pollTimer.unref();
}

function stopPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}
