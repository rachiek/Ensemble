export const ERROR_ALERT_COOLDOWN_MS = 15 * 60 * 1000; // 15 minutes
export const ERROR_ALERT_MAX_PER_WINDOW = 5;
const WEBHOOK_TIMEOUT_MS = 3000;
const MAX_FINGERPRINT_CACHE = 500;

const fingerprintLastSent = new Map();
let recentAlertTimestamps = [];
let dedupEpoch = 0;

const EXTENSION_URL_RE = /(?:chrome|moz|safari|safari-web)-extension:\/\//i;
const RESIZE_OBSERVER_RE = /ResizeObserver loop/i;
const BARE_SCRIPT_ERROR_RE = /^script error\.?$/i;
const ABORT_ERROR_RE = /\bAbortError\b/i;

export function resetErrorAlertCooldowns() {
  fingerprintLastSent.clear();
  recentAlertTimestamps = [];
  dedupEpoch += 1;
}

export function redactPii(text) {
  let out = String(text ?? "");
  if (!out) return "";
  // Strip query strings from inline HTTP(S) URLs while preserving :line:col stack suffixes.
  out = out.replace(
    /(https?:\/\/[^\s"'<>?#)]+)\?[^\s"'<>#:)]+/gi,
    "$1",
  );
  // Redact email addresses.
  out = out.replace(
    /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
    "[redacted-email]",
  );
  // Redact Bearer / Basic authorization tokens.
  out = out.replace(
    /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi,
    "$1 [redacted-token]",
  );
  // Redact JWTs.
  out = out.replace(
    /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
    "[redacted-jwt]",
  );
  // Redact prompt2bot / LLM / cloud API keys.
  out = out.replace(/\bp2b_[A-Za-z0-9_-]{4,}/gi, "[redacted-key]");
  out = out.replace(/\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{8,}/g, "[redacted-key]");
  out = out.replace(/\bAIza[A-Za-z0-9_-]{12,}/g, "[redacted-key]");
  // Redact sensitive cookie/header/key=value pairs.
  out = out.replace(
    /\b(ens_sid|ens_owner|ens_user|cookie|authorization|password|passwd|secret|api_?key|access_?token|refresh_?token)\s*([:=])\s*[^\s;,&"']+/gi,
    "$1$2[redacted]",
  );
  return out;
}

export function sanitizeRoute(raw) {
  const input = String(raw ?? "").trim();
  if (!input) return "/";
  try {
    const parsed = new URL(input, "https://ensemble.local");
    const pathname = redactPii(parsed.pathname || "/");
    return (pathname.startsWith("/") ? pathname : `/${pathname}`).slice(0, 160);
  } catch {
    const clean = redactPii(input.split("?")[0].split("#")[0]).trim();
    if (!clean) return "/";
    return (clean.startsWith("/") ? clean : `/${clean}`).slice(0, 160);
  }
}

export function sanitizeFilename(raw) {
  const input = String(raw ?? "").trim();
  if (!input) return "";
  try {
    const parsed = new URL(input, "https://ensemble.local");
    const base = /^https?:\/\//i.test(input)
      ? `${parsed.origin}${parsed.pathname}`
      : parsed.pathname;
    return redactPii(base).slice(0, 200);
  } catch {
    return redactPii(input.split("?")[0].split("#")[0]).trim().slice(0, 200);
  }
}

export function sanitizeText(raw, maxLen) {
  const clean = redactPii(String(raw ?? ""))
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .trim();
  return clean.slice(0, maxLen);
}

function sanitizeMethod(raw) {
  const clean = String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z]/g, "");
  return (clean || "GET").slice(0, 12);
}

function sanitizeCountry(raw) {
  const clean = String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z]/g, "");
  return clean.length === 2 ? clean : "";
}

function toPositiveInt(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(Math.trunc(n), 1_000_000);
}

export function normalizeMessageForFingerprint(message) {
  return String(message || "")
    .replace(/\b0x[0-9a-f]+\b/gi, "#")
    .replace(/\b[0-9a-f]{8,}(?:-[0-9a-f]{4,}){0,4}\b/gi, "#")
    .replace(/\d+/g, "#")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
    .slice(0, 120);
}

export function buildErrorFingerprint({ source, route, error_name, message }) {
  const normalizedMessage = normalizeMessageForFingerprint(message);
  return `${source}|${route}|${error_name}|${normalizedMessage}`;
}

export function shouldIgnoreClientError(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return true;
  const message = String(payload.message ?? "").trim();
  const errorName = String(payload.error_name ?? payload.name ?? "").trim();
  const filename = String(payload.filename ?? "").trim();
  const stack = String(payload.stack ?? "").trim();

  if (!message) return true;
  if (BARE_SCRIPT_ERROR_RE.test(message) && !filename && !stack) return true;
  if (RESIZE_OBSERVER_RE.test(message)) return true;
  if (errorName === "AbortError" || ABORT_ERROR_RE.test(message)) return true;
  if (
    EXTENSION_URL_RE.test(filename) ||
    EXTENSION_URL_RE.test(stack) ||
    EXTENSION_URL_RE.test(message)
  ) {
    return true;
  }
  return false;
}

async function sha1Hex(text) {
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function pruneFingerprintMap(now) {
  if (fingerprintLastSent.size <= MAX_FINGERPRINT_CACHE) return;
  for (const [key, ts] of fingerprintLastSent.entries()) {
    if (now - ts >= ERROR_ALERT_COOLDOWN_MS) {
      fingerprintLastSent.delete(key);
    }
  }
  if (fingerprintLastSent.size > MAX_FINGERPRINT_CACHE) {
    const excess = fingerprintLastSent.size - MAX_FINGERPRINT_CACHE;
    let removed = 0;
    for (const key of fingerprintLastSent.keys()) {
      fingerprintLastSent.delete(key);
      removed += 1;
      if (removed >= excess) break;
    }
  }
}

export function reportRuntimeError(env, ctx, info = {}) {
  try {
    const webhookUrl = String(
      env?.DECLARE_ERROR_WEBHOOK_URL || env?.DECLARE_WEBHOOK_URL || "",
    ).trim();
    if (!webhookUrl) return { sent: false, reason: "no_webhook" };

    const err = info.error;
    const event =
      info.event === "frontend_exception" ? "frontend_exception" : "worker_exception";
    const source = info.source === "browser" ? "browser" : "worker";
    const route = sanitizeRoute(info.route);
    const method = sanitizeMethod(info.method || (source === "browser" ? "CLIENT" : "GET"));
    const errorName =
      sanitizeText(info.error_name || err?.name || "Error", 80) || "Error";
    const message =
      sanitizeText(
        info.message !== undefined
          ? info.message
          : err?.message !== undefined
            ? err.message
            : err !== undefined
              ? String(err)
              : "Unexpected error",
        300,
      ) || "Unexpected error";
    const stack = sanitizeText(
      info.stack !== undefined ? info.stack : err?.stack || "",
      1200,
    );
    const filename = sanitizeFilename(info.filename);
    const lineno = toPositiveInt(info.lineno);
    const colno = toPositiveInt(info.colno);
    const country = sanitizeCountry(info.country);

    const now = Number.isFinite(Number(info.now)) ? Number(info.now) : Date.now();
    const fingerprint = buildErrorFingerprint({
      source,
      route,
      error_name: errorName,
      message,
    });

    recentAlertTimestamps = recentAlertTimestamps.filter(
      (ts) => now - ts < ERROR_ALERT_COOLDOWN_MS,
    );
    if (recentAlertTimestamps.length >= ERROR_ALERT_MAX_PER_WINDOW) {
      return { sent: false, reason: "global_cap", fingerprint };
    }

    const lastSent = fingerprintLastSent.get(fingerprint);
    if (lastSent !== undefined && now - lastSent < ERROR_ALERT_COOLDOWN_MS) {
      return { sent: false, reason: "cooldown", fingerprint };
    }

    pruneFingerprintMap(now);
    fingerprintLastSent.set(fingerprint, now);
    recentAlertTimestamps.push(now);

    const payload = {
      event,
      source,
      route,
      method,
      error_name: errorName,
      message,
      stack,
      ...(filename ? { filename } : {}),
      ...(lineno !== null ? { lineno } : {}),
      ...(colno !== null ? { colno } : {}),
      ...(country ? { country } : {}),
      timestamp: new Date(now).toISOString(),
    };

    const currentEpoch = dedupEpoch;
    const task = (async () => {
      try {
        if (
          env?.CACHE &&
          typeof env.CACHE.get === "function" &&
          typeof env.CACHE.put === "function"
        ) {
          try {
            const kvKey = `err_dedup:${currentEpoch}:${await sha1Hex(fingerprint)}`;
            const existing = await env.CACHE.get(kvKey);
            if (existing) return;
            await env.CACHE.put(kvKey, "1", {
              expirationTtl: Math.ceil(ERROR_ALERT_COOLDOWN_MS / 1000),
            });
          } catch {
            // Never let KV failure prevent or break error reporting.
          }
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), WEBHOOK_TIMEOUT_MS);
        try {
          await fetch(webhookUrl, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "User-Agent": "ensemble-worker",
            },
            body: JSON.stringify(payload),
            signal: controller.signal,
          });
        } catch {
          // Swallow webhook network/timeout errors cleanly.
        } finally {
          clearTimeout(timer);
        }
      } catch {
        // Never allow unhandled rejections from background error reporting.
      }
    })();

    if (ctx && typeof ctx.waitUntil === "function") {
      ctx.waitUntil(task);
    }
    return { sent: true, fingerprint, payload };
  } catch {
    return { sent: false, reason: "internal_error" };
  }
}
