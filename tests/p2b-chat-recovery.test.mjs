import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const p2bSource = readFileSync(
  fileURLToPath(new URL("../app/js/p2b-chat.js", import.meta.url)),
  "utf8",
);

function installMinimalBrowserEnv() {
  const storage = new Map();
  globalThis.localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
    clear: () => storage.clear(),
  };
  globalThis.window = {
    location: { origin: "http://localhost:8788", pathname: "/", search: "" },
    localStorage: globalThis.localStorage,
  };
  globalThis.document = {
    visibilityState: "visible",
    addEventListener() {},
    dispatchEvent() {},
    getElementById() {
      return null;
    },
  };
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  return storage;
}

test("p2b-chat pins a post-quantum capable alice-and-bot SDK (>= 1.0.104)", () => {
  const match = p2bSource.match(/esm\.sh\/alice-and-bot@(\d+)\.(\d+)\.(\d+)/);
  assert.ok(match, "Expected pinned esm.sh/alice-and-bot@x.y.z URL");
  const [, major, minor, patch] = match.map(Number);
  assert.ok(
    major > 1 || (major === 1 && (minor > 0 || patch >= 104)),
    `Expected alice-and-bot >= 1.0.104 for X-Wing PQ encryption, found ${major}.${minor}.${patch}`,
  );
});

test("stale pre-PQ conversation with zero assistant replies auto-rotates to a fresh PQ conversation while healthy threads are preserved", async () => {
  const storage = installMinimalBrowserEnv();
  const p2b = await import("../app/js/p2b-chat.js");
  const botKey = "MIIBIjAN-TEST-BOT-KEY";
  const userKey = "MIIBIjAN-TEST-USER-KEY";

  // 1. Seed a legacy identity (without privatePqEncryptKey) and a dead pre-PQ convo with unanswered user messages.
  storage.set(
    "ensemble.p2b.identity.v1",
    JSON.stringify({
      publicSignKey: userKey,
      privateSignKey: "priv-sign",
      privateEncryptKey: "priv-rsa",
    }),
  );
  storage.set(
    "ensemble.p2b.conversation.v1",
    JSON.stringify({ botKey, id: "dead-rsa-conv" }),
  );

  let createdCount = 0;
  let upgradedCount = 0;
  let getConversationsArgs = null;
  const messagesByConv = {
    "dead-rsa-conv": [
      { id: "u1", type: "text", text: "build me an outfit", publicSignKey: userKey, timestamp: 1700000000000 },
    ],
    "fresh-pq-conv-1": [],
    "healthy-legacy-conv": [
      { id: "u2", type: "text", text: "hello", publicSignKey: userKey, timestamp: 1700000000000 },
      { id: "a2", type: "text", text: "Here is your look!", publicSignKey: botKey, timestamp: 1700000005000 },
    ],
  };

  p2b.__setSdk({
    async createIdentity(name, _alias, kind) {
      return {
        name,
        kind,
        publicSignKey: userKey,
        privateSignKey: "priv-sign",
        privateEncryptKey: "pq1:priv",
        privatePqEncryptKey: "pq1:priv",
      };
    },
    async upgradeCredentialsToPq(creds) {
      upgradedCount += 1;
      return {
        success: true,
        credentials: { ...creds, privatePqEncryptKey: "pq1:upgraded" },
      };
    },
    async getConversations(keys, creds) {
      getConversationsArgs = { keys, creds };
      return [];
    },
    async createConversation() {
      createdCount += 1;
      return { conversationId: `fresh-pq-conv-${createdCount}` };
    },
    async getDecryptedMessages({ conversationId }) {
      return { messages: messagesByConv[conversationId] || [] };
    },
    async sendMessage() {
      return { messageId: "m1" };
    },
  });

  await p2b.start({ enabled: true, public_id: botKey, bot_id: "bot-1" });
  const savedAfterRecovery = JSON.parse(storage.get("ensemble.p2b.conversation.v1"));
  assert.equal(upgradedCount, 1, "Legacy RSA identity should upgrade to PQ when supported");
  assert.equal(createdCount, 1, "Stale unanswered pre-PQ conversation must rotate to a fresh PQ conversation");
  assert.equal(savedAfterRecovery.id, "fresh-pq-conv-1");
  assert.equal(savedAfterRecovery.pq, true);
  p2b.stop();

  // 2. Seed a healthy legacy conversation that ALREADY has assistant replies — must be preserved!
  storage.set(
    "ensemble.p2b.conversation.v1",
    JSON.stringify({ botKey, id: "healthy-legacy-conv" }),
  );
  await p2b.start({ enabled: true, public_id: botKey, bot_id: "bot-1" });
  const savedHealthy = JSON.parse(storage.get("ensemble.p2b.conversation.v1"));
  assert.equal(createdCount, 1, "Healthy conversation with assistant replies must NOT be replaced");
  assert.equal(savedHealthy.id, "healthy-legacy-conv");
  assert.equal(savedHealthy.pq, true);
  assert.equal(p2b.snapshot().thread.length, 2);
  p2b.stop();

  // 3. When no stored conversation exists, getConversations must receive credentials as 2nd arg.
  storage.delete("ensemble.p2b.conversation.v1");
  await p2b.start({ enabled: true, public_id: botKey, bot_id: "bot-1" });
  assert.ok(getConversationsArgs?.creds?.privateSignKey, "getConversations must pass credentials for v1.0.120 auth");
  p2b.stop();
});

test("p2b-chat exposes timedOut=true once reply wait exceeds timeout instead of silently stopping", async () => {
  installMinimalBrowserEnv();
  const p2b = await import("../app/js/p2b-chat.js");
  const botKey = "MIIBIjAN-TIMEOUT-BOT";
  const userKey = "MIIBIjAN-TIMEOUT-USER";
  let fakeNow = 1_700_000_000_000;
  const realDateNow = Date.now;
  Date.now = () => fakeNow;

  try {
    p2b.__setSdk({
      async createIdentity() {
        return {
          publicSignKey: userKey,
          privateSignKey: "priv-sign",
          privateEncryptKey: "pq1:priv",
          privatePqEncryptKey: "pq1:priv",
        };
      },
      async getConversations() {
        return [];
      },
      async createConversation() {
        return { conversationId: "timeout-conv" };
      },
      async getDecryptedMessages() {
        return {
          messages: [
            { id: "u1", type: "text", text: "hi", publicSignKey: userKey, timestamp: fakeNow },
          ],
        };
      },
      async sendMessage() {
        return { messageId: "u1" };
      },
    });

    await p2b.start({ enabled: true, public_id: botKey, bot_id: "bot-timeout" });
    await p2b.send("hi");
    assert.equal(p2b.snapshot().waiting, true);
    assert.equal(p2b.snapshot().timedOut, false);

    fakeNow += 125_000;
    assert.equal(p2b.snapshot().waiting, false);
    assert.equal(p2b.snapshot().timedOut, true);
    p2b.stop();
  } finally {
    Date.now = realDateNow;
  }
});

test("bindSession preserves full 392-char RSA publicKey so resolveSessionScope matches by userId", async () => {
  const { bindSession, resolveSessionScope } = await import("../worker/prompt2bot.js");
  const kv = new Map();
  const env = {
    _isOwner: false,
    _sid: "visitor-rsa-test",
    _scope: "u:visitor-rsa-test:",
    _ipHash: "hash123",
    CACHE: {
      async get(key) {
        return kv.has(key) ? kv.get(key) : null;
      },
      async put(key, value) {
        kv.set(key, value);
      },
    },
  };
  const rsaPubKey = "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA" + "A".repeat(348);
  assert.equal(rsaPubKey.length, 392);

  const bound = await bindSession(env, {
    conversationId: "conv-rsa-test",
    publicKey: rsaPubKey,
  });
  assert.equal(bound.ok, true);
  assert.ok(kv.has(`p2b:user:${rsaPubKey}`), "Expected full 392-char publicKey in KV without 256-char truncation");

  const resolved = await resolveSessionScope(env, { userId: rsaPubKey });
  assert.equal(resolved.matched, true);
  assert.equal(resolved.scope, "u:visitor-rsa-test:");
  assert.equal(resolved.sid, "visitor-rsa-test");
});
