import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

import worker, {
  reportRuntimeError,
  resetErrorAlertCooldowns,
} from "../worker/index.js";
import {
  ERROR_ALERT_COOLDOWN_MS,
  ERROR_ALERT_MAX_PER_WINDOW,
  redactPii,
  sanitizeRoute,
} from "../worker/error-reporter.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const INDEX_HTML = fs.readFileSync(path.join(REPO_ROOT, "app/index.html"), "utf8");
const ERROR_MONITOR_JS = fs.readFileSync(
  path.join(REPO_ROOT, "app/js/error-monitor.js"),
  "utf8",
);

const REAL_BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function createMockD1({ throwOnPrepare = null } = {}) {
  const rows = new Map();
  return {
    rows,
    prepare(sql) {
      if (throwOnPrepare) {
        const err = typeof throwOnPrepare === "function" ? throwOnPrepare(sql) : throwOnPrepare;
        if (err) throw err;
      }
      return {
        bind(...args) {
          return {
            async first() {
              if (/SELECT value FROM kv WHERE key = \?1/i.test(sql)) {
                const entry = rows.get(String(args[0]));
                return entry ? { value: entry.value } : null;
              }
              throw new Error(`Unsupported D1 first SQL: ${sql}`);
            },
            async run() {
              if (/INSERT INTO kv/i.test(sql)) {
                rows.set(String(args[0]), {
                  value: String(args[1]),
                  updated_at: Number(args[2] || 0),
                });
                return { success: true };
              }
              throw new Error(`Unsupported D1 run SQL: ${sql}`);
            },
          };
        },
      };
    },
  };
}

function createMockKV() {
  const store = new Map();
  return {
    store,
    async get(key, type) {
      const entry = store.get(String(key));
      if (!entry) return null;
      if (type === "json") return JSON.parse(String(entry.value));
      if (type === "arrayBuffer") return entry.value;
      return typeof entry.value === "string" ? entry.value : String(entry.value);
    },
    async put(key, value, opts = {}) {
      store.set(String(key), {
        value,
        metadata: opts.metadata || null,
        expirationTtl: opts.expirationTtl || null,
      });
    },
    async delete(key) {
      store.delete(String(key));
    },
  };
}

function createEnv(extra = {}, dbOpts = {}) {
  const db = createMockD1(dbOpts);
  const kv = createMockKV();
  db.rows.set("rates", {
    value: JSON.stringify({
      at: Math.floor(Date.now() / 1000),
      rates: { USD: 1, ILS: 3.7, EUR: 0.92, GBP: 0.79 },
    }),
    updated_at: Math.floor(Date.now() / 1000),
  });
  return {
    env: {
      DB: db,
      CACHE: kv,
      APP_PASSWORD: "error-test-owner-password",
      APP_SECRET: "error-test-owner-secret",
      DECLARE_WEBHOOK_URL: "https://webhook.declare.test/runtime-alerts",
      ASSETS: {
        async fetch(req) {
          const p = new URL(req.url).pathname;
          if (p === "/" || p === "/index.html") {
            return new Response(INDEX_HTML, {
              status: 200,
              headers: { "Content-Type": "text/html; charset=utf-8" },
            });
          }
          if (p === "/js/error-monitor.js") {
            return new Response(ERROR_MONITOR_JS, {
              status: 200,
              headers: { "Content-Type": "application/javascript; charset=utf-8" },
            });
          }
          return new Response("Not found", { status: 404 });
        },
      },
      ...extra,
    },
    db,
    kv,
  };
}

function makeWaitUntilCtx() {
  const pending = [];
  return {
    ctx: {
      waitUntil(promise) {
        pending.push(Promise.resolve(promise));
      },
    },
    async flush() {
      while (pending.length) {
        await Promise.all(pending.splice(0));
      }
    },
  };
}

function requestWithCf(url, init = {}, cf = null) {
  const req = new Request(url, init);
  if (cf) Object.defineProperty(req, "cf", { value: cf, configurable: true });
  return req;
}

async function withMockFetch(fn, impl = null) {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const rawBody = typeof init.body === "string" ? init.body : "";
    let jsonBody = null;
    try {
      jsonBody = rawBody ? JSON.parse(rawBody) : null;
    } catch {
      jsonBody = null;
    }
    calls.push({ url: String(url), init, rawBody, jsonBody });
    if (impl) return impl(url, init, calls);
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    return await fn(calls);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test("1. Unexpected Worker exception triggers sanitized webhook (event: worker_exception) and returns clean 500", async () => {
  resetErrorAlertCooldowns();

  await withMockFetch(async (calls) => {
    const leakyErr = new TypeError(
      "Crash for shopper alice.cohen@example.com with Bearer superSecretToken999 and p2b_live_secret_42 at https://styledbyensemble.com/api/profile?email=bob@example.com&token=xyz",
    );
    leakyErr.stack = [
      "TypeError: Crash for shopper alice.cohen@example.com",
      "    at saveProfile (https://styledbyensemble.com/worker/store.js?api_key=sk-proj-1234567890abcdef:88:14)",
      "    at handlePost (worker/index.js:420:9) ens_sid=0123456789abcdef0123456789abcdef",
    ].join("\n");

    const { env } = createEnv(
      { DECLARE_ERROR_WEBHOOK_URL: "https://webhook.declare.test/dedicated-errors" },
      { throwOnPrepare: (sql) => (/INSERT INTO kv/i.test(sql) ? leakyErr : null) },
    );
    const { ctx, flush } = makeWaitUntilCtx();

    const res = await worker.fetch(
      requestWithCf(
        "https://styledbyensemble.com/api/profile?secret=should_strip&email=alice@example.com",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "User-Agent": REAL_BROWSER_UA,
          },
          body: JSON.stringify({ currency: "ILS" }),
        },
        { country: "IL" },
      ),
      env,
      ctx,
    );
    await flush();

    assert.equal(res.status, 500);
    const resJson = await res.json();
    assert.equal(resJson.error, "Internal server error.");
    assert.ok(!JSON.stringify(resJson).includes("alice.cohen@example.com"));
    assert.ok(!JSON.stringify(resJson).includes("superSecretToken999"));

    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://webhook.declare.test/dedicated-errors");
    const payload = calls[0].jsonBody;
    assert.equal(payload.event, "worker_exception");
    assert.equal(payload.source, "worker");
    assert.equal(payload.route, "/api/profile");
    assert.equal(payload.method, "POST");
    assert.equal(payload.error_name, "TypeError");
    assert.equal(payload.country, "IL");
    assert.ok(Date.parse(payload.timestamp) > 0);

    // Zero PII in serialized webhook payload
    const raw = calls[0].rawBody;
    assert.ok(!raw.includes("should_strip"), "Query string must be stripped from route");
    assert.ok(!raw.includes("alice.cohen@example.com"), "Email must be redacted");
    assert.ok(!raw.includes("bob@example.com"), "Query email must be redacted");
    assert.ok(!raw.includes("superSecretToken999"), "Bearer token must be redacted");
    assert.ok(!raw.includes("p2b_live_secret_42"), "p2b_ key must be redacted");
    assert.ok(!raw.includes("sk-proj-1234567890abcdef"), "sk- key must be redacted");
    assert.ok(!raw.includes("0123456789abcdef0123456789abcdef"), "Cookie value must be redacted");
    assert.ok(payload.message.includes("[redacted-email]"));
    assert.ok(payload.message.includes("Bearer [redacted-token]"));
    assert.ok(payload.message.includes("[redacted-key]"));
    assert.ok(payload.stack.includes(":88:14"), "Stack line:col should be preserved after query stripping");
  });

  // Also verify unexpected GET non-API exception returns clean 500 text and reports via DECLARE_WEBHOOK_URL fallback
  resetErrorAlertCooldowns();
  await withMockFetch(async (calls) => {
    const { env } = createEnv({
      ASSETS: {
        async fetch() {
          throw new Error("ASSETS binding unavailable");
        },
      },
    });
    const { ctx, flush } = makeWaitUntilCtx();

    const res = await worker.fetch(
      requestWithCf(
        "https://styledbyensemble.com/?secret=dropme",
        {
          method: "GET",
          headers: { "User-Agent": REAL_BROWSER_UA },
        },
        { country: "US" },
      ),
      env,
      ctx,
    );
    await flush();

    assert.equal(res.status, 500);
    assert.equal(await res.text(), "Internal server error.");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://webhook.declare.test/runtime-alerts");
    assert.equal(calls[0].jsonBody.event, "worker_exception");
    assert.equal(calls[0].jsonBody.route, "/");
    assert.equal(calls[0].jsonBody.method, "GET");
    assert.equal(calls[0].jsonBody.country, "US");
    assert.ok(!calls[0].rawBody.includes("dropme"));
  });
});

test("2. Duplicate Worker exceptions within cooldown are deduplicated and global cap prevents alert storms", async () => {
  resetErrorAlertCooldowns();

  await withMockFetch(async (calls) => {
    const { env } = createEnv();
    const { ctx, flush } = makeWaitUntilCtx();
    const baseNow = Date.UTC(2026, 11, 31, 12, 0, 0);

    // Same route/error differing only by numeric/hex IDs -> deduplicated into 1 alert
    const r1 = reportRuntimeError(env, ctx, {
      event: "worker_exception",
      source: "worker",
      route: "/api/outfit",
      method: "POST",
      error_name: "TypeError",
      message: "Cannot read item 10421 for session a1b2c3d4e5f67890",
      now: baseNow,
    });
    const r2 = reportRuntimeError(env, ctx, {
      event: "worker_exception",
      source: "worker",
      route: "/api/outfit",
      method: "POST",
      error_name: "TypeError",
      message: "Cannot read item 99877 for session deadbeef12345678",
      now: baseNow + 60_000,
    });
    await flush();

    assert.equal(r1.sent, true);
    assert.equal(r2.sent, false);
    assert.equal(r2.reason, "cooldown");
    assert.equal(calls.length, 1);

    // Global cap: send distinct errors up to ERROR_ALERT_MAX_PER_WINDOW (5 total), 6th+ must be dropped
    for (let i = 1; i <= ERROR_ALERT_MAX_PER_WINDOW + 3; i += 1) {
      reportRuntimeError(env, ctx, {
        event: "worker_exception",
        source: "worker",
        route: `/api/route-${i}`,
        method: "GET",
        error_name: "RangeError",
        message: `Distinct failure alpha-${String.fromCharCode(65 + i)}`,
        now: baseNow + 120_000 + i * 1000,
      });
    }
    await flush();

    assert.equal(
      calls.length,
      ERROR_ALERT_MAX_PER_WINDOW,
      `Global cap must limit alerts to ${ERROR_ALERT_MAX_PER_WINDOW} per 15-minute window`,
    );

    // After cooldown expires, alerting resumes cleanly
    const afterWindow = reportRuntimeError(env, ctx, {
      event: "worker_exception",
      source: "worker",
      route: "/api/outfit",
      method: "POST",
      error_name: "TypeError",
      message: "Cannot read item 55555 for session cafebabe12345678",
      now: baseNow + ERROR_ALERT_COOLDOWN_MS + 10_000,
    });
    await flush();
    assert.equal(afterWindow.sent, true);
    // Still deduped by KV unless KV expired or reset; calling resetErrorAlertCooldowns clears both
  });

  // Verify webhook fetch failure is swallowed and never throws
  resetErrorAlertCooldowns();
  await withMockFetch(
    async () => {
      const { env } = createEnv();
      const { ctx, flush } = makeWaitUntilCtx();
      const res = reportRuntimeError(env, ctx, {
        event: "worker_exception",
        source: "worker",
        route: "/api/test",
        error: new Error("Boom"),
      });
      assert.equal(res.sent, true);
      await assert.doesNotReject(flush);
    },
    async () => {
      throw new Error("Simulated webhook outage");
    },
  );
});

test("3. Normal 4xx responses and expected needs_key 400 errors do NOT trigger exception alerts", async () => {
  resetErrorAlertCooldowns();

  await withMockFetch(async (calls) => {
    const { env } = createEnv();
    const { ctx, flush } = makeWaitUntilCtx();

    // 404 unknown API route
    const r404 = await worker.fetch(
      new Request("https://styledbyensemble.com/api/does-not-exist", {
        headers: { "User-Agent": REAL_BROWSER_UA },
      }),
      env,
      ctx,
    );
    assert.equal(r404.status, 404);

    // 400 invalid JSON body
    const rBadJson = await worker.fetch(
      new Request("https://styledbyensemble.com/api/profile", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": REAL_BROWSER_UA,
        },
        body: "{not-json",
      }),
      env,
      ctx,
    );
    assert.equal(rBadJson.status, 400);

    // 403 owner-only endpoint as shopper
    const r403 = await worker.fetch(
      new Request("https://styledbyensemble.com/api/owner/stats", {
        headers: { "User-Agent": REAL_BROWSER_UA },
      }),
      env,
      ctx,
    );
    assert.equal(r403.status, 403);

    // 401 bad shopper login credentials
    const r401 = await worker.fetch(
      new Request("https://styledbyensemble.com/api/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": REAL_BROWSER_UA,
        },
        body: JSON.stringify({ email: "nobody@example.test", password: "wrong-password" }),
      }),
      env,
      ctx,
    );
    assert.equal(r401.status, 401);

    // 400 expected needs_key response on /api/chat when no model key configured
    const rNeedsKey = await worker.fetch(
      new Request("https://styledbyensemble.com/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": REAL_BROWSER_UA,
        },
        body: JSON.stringify({ message: "Build a dinner outfit" }),
      }),
      env,
      ctx,
    );
    assert.equal(rNeedsKey.status, 400);
    const chatJson = await rNeedsKey.json();
    assert.equal(chatJson.needs_key, true);

    // 400 invalid waitlist email
    const rWaitlist = await worker.fetch(
      new Request("https://styledbyensemble.com/api/waitlist", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": REAL_BROWSER_UA,
        },
        body: JSON.stringify({ email: "not-an-email" }),
      }),
      env,
      ctx,
    );
    assert.equal(rWaitlist.status, 400);

    await flush();
    assert.equal(calls.length, 0, "Expected 4xx responses must NEVER send error webhooks");
  });
});

test("4. POST /api/client-error forwards valid same-origin browser exceptions, drops noise/bots/cross-origin, sanitizes PII, and deduplicates", async () => {
  resetErrorAlertCooldowns();

  await withMockFetch(async (calls) => {
    const { env } = createEnv();
    const { ctx, flush } = makeWaitUntilCtx();

    const postClientError = (body, headers = {}, cf = { country: "IL" }, url = "https://styledbyensemble.com/api/client-error") =>
      worker.fetch(
        requestWithCf(
          url,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "User-Agent": REAL_BROWSER_UA,
              Origin: "https://styledbyensemble.com",
              ...headers,
            },
            body: typeof body === "string" ? body : JSON.stringify(body),
          },
          cf,
        ),
        env,
        ctx,
      );

    // (a) Valid same-origin error with PII in route/message/filename -> forwarded & sanitized
    const validRes = await postClientError({
      error_name: "TypeError",
      message: "Cannot render board for user@example.com with Bearer tok_secret_123456",
      stack: "TypeError: Cannot render board\n    at renderBoard (https://styledbyensemble.com/js/board.js?sid=abc:42:10)",
      filename: "https://styledbyensemble.com/js/board.js?v=123&token=secret",
      lineno: 42,
      colno: 10,
      route: "/look/abc123?utm_source=wa&email=leak@example.com",
    });
    assert.equal(validRes.status, 204);
    assert.equal(validRes.headers.get("Set-Cookie"), null, "/api/client-error must not mint ens_sid");
    await flush();

    assert.equal(calls.length, 1);
    const alert = calls[0].jsonBody;
    assert.equal(alert.event, "frontend_exception");
    assert.equal(alert.source, "browser");
    assert.equal(alert.route, "/look/abc123");
    assert.equal(alert.error_name, "TypeError");
    assert.equal(alert.filename, "https://styledbyensemble.com/js/board.js");
    assert.equal(alert.lineno, 42);
    assert.equal(alert.colno, 10);
    assert.equal(alert.country, "IL");
    assert.ok(!calls[0].rawBody.includes("user@example.com"));
    assert.ok(!calls[0].rawBody.includes("tok_secret_123456"));
    assert.ok(!calls[0].rawBody.includes("leak@example.com"));
    assert.ok(!calls[0].rawBody.includes("utm_source"));

    // (b) Duplicate repeat -> dropped by cooldown
    const dupRes = await postClientError({
      error_name: "TypeError",
      message: "Cannot render board for user@example.com with Bearer tok_secret_999999",
      filename: "https://styledbyensemble.com/js/board.js",
      lineno: 42,
      colno: 10,
      route: "/look/abc123",
    });
    assert.equal(dupRes.status, 204);
    await flush();
    assert.equal(calls.length, 1, "Duplicate browser error must be deduplicated");

    // (c) Valid Referer fallback (no Origin header) + real ChunkLoadError on our own host -> forwarded
    const refererRes = await worker.fetch(
      requestWithCf(
        "https://styledbyensemble.com/api/client-error",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "User-Agent": REAL_BROWSER_UA,
            Referer: "https://styledbyensemble.com/",
          },
          body: JSON.stringify({
            error_name: "ChunkLoadError",
            message: "Loading module /js/chat.js failed",
            filename: "https://styledbyensemble.com/js/main.js",
            lineno: 15,
            colno: 3,
            route: "/",
          }),
        },
        { country: "US" },
      ),
      env,
      ctx,
    );
    assert.equal(refererRes.status, 204);
    await flush();
    assert.equal(calls.length, 2);
    assert.equal(calls[1].jsonBody.error_name, "ChunkLoadError");
    assert.equal(calls[1].jsonBody.country, "US");

    // (d) Noisy / unauthorized / bot / synthetic / oversized requests must all return 204 and trigger ZERO webhooks
    const droppedCases = [
      // Cross-origin Origin header
      postClientError({ message: "Cross origin attack" }, { Origin: "https://evil.example.com" }),
      // Cross-origin Referer without Origin
      worker.fetch(
        new Request("https://styledbyensemble.com/api/client-error", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "User-Agent": REAL_BROWSER_UA,
            Referer: "https://evil.example.com/page",
          },
          body: JSON.stringify({ message: "Cross origin referer" }),
        }),
        env,
        ctx,
      ),
      // Missing both Origin and Referer
      worker.fetch(
        new Request("https://styledbyensemble.com/api/client-error", {
          method: "POST",
          headers: { "Content-Type": "application/json", "User-Agent": REAL_BROWSER_UA },
          body: JSON.stringify({ message: "No origin or referer" }),
        }),
        env,
        ctx,
      ),
      // Bot User-Agent
      postClientError({ message: "Bot error" }, { "User-Agent": "curl/8.5.0" }),
      // Empty User-Agent
      postClientError({ message: "Empty UA error" }, { "User-Agent": "" }),
      // Synthetic header
      postClientError({ message: "Synthetic probe error" }, { "X-Ensemble-Synthetic": "1" }),
      // Monitor cookie
      postClientError({ message: "Monitor cookie error" }, { Cookie: "ens_monitor=1" }),
      // Empty message
      postClientError({ message: "   " }),
      // Bare Script error. with no stack/filename
      postClientError({ message: "Script error." }),
      // ResizeObserver noise
      postClientError({ message: "ResizeObserver loop limit exceeded" }),
      postClientError({ message: "ResizeObserver loop completed with undelivered notifications." }),
      // AbortError noise
      postClientError({ error_name: "AbortError", message: "The user aborted a request." }),
      postClientError({ message: "AbortError: signal is aborted without reason" }),
      // Browser extension noise
      postClientError({
        message: "Extension failed",
        filename: "chrome-extension://abcdef/content.js",
      }),
      postClientError({
        message: "Extension failed 2",
        stack: "Error\n  at moz-extension://1234/script.js:1:1",
      }),
      postClientError({
        message: "Extension failed 3",
        filename: "safari-extension://xyz/injected.js",
      }),
      postClientError({
        message: "Extension failed 4",
        filename: "safari-web-extension://xyz/injected.js",
      }),
      // Oversized body (> 8 KB)
      postClientError({ message: "Huge error", stack: "x".repeat(9000) }),
      // Malformed JSON
      postClientError("{broken json"),
    ];

    const droppedResponses = await Promise.all(droppedCases);
    await flush();
    for (const r of droppedResponses) {
      assert.equal(r.status, 204);
    }
    assert.equal(calls.length, 2, "All noise, bot, synthetic, oversized, and cross-origin reports must be dropped");
  });
});

test("5. app/js/error-monitor.js is wired in app/index.html, serves cleanly, and works fail-safe in a browser-like runtime", async () => {
  // Wired in app/index.html
  assert.match(
    INDEX_HTML,
    /<script\s+src="\/js\/error-monitor\.js"(?:\s+defer)?><\/script>/,
    "app/index.html must load /js/error-monitor.js",
  );

  // Serves cleanly via Worker ASSETS route with no-store Cache-Control
  const { env } = createEnv();
  const res = await worker.fetch(
    new Request("https://styledbyensemble.com/js/error-monitor.js", {
      headers: { "User-Agent": REAL_BROWSER_UA },
    }),
    env,
  );
  assert.equal(res.status, 200);
  assert.match(res.headers.get("Content-Type") || "", /javascript/i);
  assert.match(res.headers.get("Cache-Control") || "", /no-store/i);
  const servedBody = await res.text();
  assert.equal(servedBody, ERROR_MONITOR_JS);

  // Execute in an isolated VM simulating a browser window (verifies valid syntax + runtime behavior)
  const listeners = new Map();
  const beaconCalls = [];
  const fetchCalls = [];

  class FakeBlob {
    constructor(parts, opts = {}) {
      this.text = parts.join("");
      this.type = opts.type || "";
    }
  }

  let sendBeaconResult = true;
  const fakeWindow = {
    location: {
      origin: "https://styledbyensemble.com",
      pathname: "/look/test123",
    },
    addEventListener(type, handler) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(handler);
    },
  };

  const sandbox = {
    window: fakeWindow,
    navigator: {
      sendBeacon(url, blob) {
        beaconCalls.push({ url, payload: JSON.parse(blob.text), type: blob.type });
        return sendBeaconResult;
      },
    },
    fetch(url, init) {
      fetchCalls.push({ url, init, payload: JSON.parse(init.body) });
      return Promise.resolve({ ok: true });
    },
    Blob: FakeBlob,
    URL,
  };

  vm.runInNewContext(ERROR_MONITOR_JS, sandbox, { filename: "app/js/error-monitor.js" });

  assert.equal(listeners.get("error")?.length, 1);
  assert.equal(listeners.get("unhandledrejection")?.length, 1);

  const emitError = (evt) => listeners.get("error").forEach((fn) => fn(evt));
  const emitRejection = (evt) => listeners.get("unhandledrejection").forEach((fn) => fn(evt));

  // Noise events must be ignored
  emitError({ message: "Script error." });
  emitError({ message: "ResizeObserver loop limit exceeded" });
  emitError({ message: "Ext boom", filename: "chrome-extension://abc/x.js", lineno: 1 });
  emitRejection({ reason: Object.assign(new Error("aborted"), { name: "AbortError" }) });
  assert.equal(beaconCalls.length, 0);

  // Real error #1 -> sent via sendBeacon; query stripped from filename
  emitError({
    error: Object.assign(new TypeError("Cannot read board"), { stack: "TypeError: Cannot read board\n at board.js:12:5" }),
    filename: "https://styledbyensemble.com/js/board.js?v=99",
    lineno: 12,
    colno: 5,
  });
  assert.equal(beaconCalls.length, 1);
  assert.equal(beaconCalls[0].url, "/api/client-error");
  assert.equal(beaconCalls[0].payload.filename, "https://styledbyensemble.com/js/board.js");
  assert.equal(beaconCalls[0].payload.route, "/look/test123");
  assert.equal(beaconCalls[0].payload.lineno, 12);

  // Duplicate of #1 -> deduplicated
  emitError({
    error: new TypeError("Cannot read board"),
    filename: "https://styledbyensemble.com/js/board.js",
    lineno: 12,
    colno: 5,
  });
  assert.equal(beaconCalls.length, 1);

  // Real unhandledrejection #2 -> sendBeacon returns false -> falls back to fetch(keepalive: true)
  sendBeaconResult = false;
  emitRejection({ reason: new Error("Failed to hydrate look") });
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url, "/api/client-error");
  assert.equal(fetchCalls[0].init.keepalive, true);
  assert.equal(fetchCalls[0].payload.message, "Failed to hydrate look");

  // Error #3 -> allowed (reaches cap of 3)
  sendBeaconResult = true;
  emitError({ message: "Third distinct error", filename: "/js/chat.js", lineno: 50, colno: 2 });
  assert.equal(beaconCalls.length + fetchCalls.length, 4); // beacon called 3 times (one returned false -> 1 fetch) = 3 total reports

  // Error #4 -> blocked by MAX_REPORTS = 3 per page load
  const beforeCount = beaconCalls.length + fetchCalls.length;
  emitError({ message: "Fourth distinct error", filename: "/js/chat.js", lineno: 99, colno: 1 });
  assert.equal(beaconCalls.length + fetchCalls.length, beforeCount, "Must cap at 3 reports per page load");

  // Unit sanity check on helpers
  assert.equal(sanitizeRoute("https://styledbyensemble.com/api/chat?token=123#frag"), "/api/chat");
  assert.equal(
    redactPii("email a@b.com Bearer xyz123456 p2b_abc12345"),
    "email [redacted-email] Bearer [redacted-token] [redacted-key]",
  );
});
