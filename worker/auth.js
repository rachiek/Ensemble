import {
  b64urlDecode,
  hashPassword,
  randomToken,
  sha256Hex,
  verifyPassword,
} from "./crypto.js";
import { fetchWithTimeout } from "./http.js";
import {
  SCOPED_KEYS,
  isProTier,
  isValidEmail,
  normalizeCountry,
  normalizeVendor,
  pruneDailyMap,
  utcDay,
} from "./store.js";

export const USER_COOKIE = "ens_user";
export const USER_COOKIE_MAX_AGE = 2592000; // 30 days
const GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const GOOGLE_JWKS_CACHE_KEY = "auth:google_jwks";
const GOOGLE_JWKS_TTL = 3600;
const decoder = new TextDecoder();

export function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

export function publicUser(record) {
  if (!record || typeof record !== "object" || !record.id || !record.email) return null;
  const hasGoogle = Boolean(record.google_sub);
  const hasPassword = Boolean(record.password_hash);
  const provider = hasGoogle && !hasPassword ? "google" : "email";
  return {
    id: String(record.id),
    email: String(record.email),
    name: String(record.name || ""),
    provider,
  };
}

async function readRaw(env, key, fallback = null) {
  try {
    const row = await env.DB.prepare("SELECT value FROM kv WHERE key = ?1")
      .bind(String(key))
      .first();
    if (!row || !row.value) return fallback;
    return JSON.parse(row.value);
  } catch {
    return fallback;
  }
}

async function writeRaw(env, key, value) {
  await env.DB.prepare(
    `INSERT INTO kv (key, value, updated_at) VALUES (?1, ?2, ?3)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  )
    .bind(String(key), JSON.stringify(value), Math.floor(Date.now() / 1000))
    .run();
  return value;
}

export async function loadAuthStats(env) {
  const data = await readRaw(env, "auth:stats", null);
  const byDay = {};
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const rawByDay = data.by_day;
    if (rawByDay && typeof rawByDay === "object" && !Array.isArray(rawByDay)) {
      for (const [day, val] of Object.entries(rawByDay)) {
        const n = Math.trunc(Number(val) || 0);
        if (n > 0) byDay[String(day)] = n;
      }
    }
    const total = Math.max(0, Math.trunc(Number(data.total) || 0));
    return { total, by_day: byDay };
  }
  return { total: 0, by_day: {} };
}

export async function incrementAuthStats(env, now = Date.now()) {
  const stats = await loadAuthStats(env);
  const day = utcDay(now);
  stats.total += 1;
  stats.by_day[day] = (stats.by_day[day] || 0) + 1;
  stats.by_day = pruneDailyMap(stats.by_day);
  await writeRaw(env, "auth:stats", stats);
  return stats;
}

export async function createUserSession(env, userId) {
  const token = randomToken(32);
  const hash = await sha256Hex(token);
  const now = Math.floor(Date.now() / 1000);
  await writeRaw(env, `auth:sess:${hash}`, {
    user_id: String(userId),
    created_at: now,
    expires_at: now + USER_COOKIE_MAX_AGE,
  });
  return token;
}

export async function revokeUserSession(env, token) {
  const clean = String(token || "").trim();
  if (!/^[a-f0-9]{64}$/.test(clean)) return;
  const hash = await sha256Hex(clean);
  await writeRaw(env, `auth:sess:${hash}`, {
    user_id: "",
    revoked: true,
    created_at: 0,
    expires_at: 0,
  });
}

export async function resolveUserSession(env, token) {
  const clean = String(token || "").trim();
  if (!/^[a-f0-9]{64}$/.test(clean)) return null;
  const hash = await sha256Hex(clean);
  const session = await readRaw(env, `auth:sess:${hash}`, null);
  if (!session || typeof session !== "object" || session.revoked || !session.user_id) {
    return null;
  }
  const now = Math.floor(Date.now() / 1000);
  if (Number(session.expires_at || 0) <= now) return null;
  const user = await readRaw(env, `auth:user:${session.user_id}`, null);
  return publicUser(user);
}

export async function registerUser(env, { email, password, name = "" } = {}) {
  const normalized = normalizeEmail(email);
  if (!isValidEmail(normalized)) {
    const err = new Error("Enter a valid email address.");
    err.status = 400;
    throw err;
  }
  const pw = typeof password === "string" ? password : "";
  if (pw.length < 8) {
    const err = new Error("Password must be at least 8 characters.");
    err.status = 400;
    throw err;
  }
  if (pw.length > 256) {
    const err = new Error("Password is too long.");
    err.status = 400;
    throw err;
  }
  const existing = await readRaw(env, `auth:email:${normalized}`, null);
  if (existing && existing.user_id) {
    const err = new Error("An account with this email already exists.");
    err.status = 409;
    throw err;
  }

  const now = Math.floor(Date.now() / 1000);
  const userId = `usr_${randomToken(12)}`;
  const passwordHash = await hashPassword(pw);
  const cleanName = String(name || "").trim().slice(0, 80);
  const record = {
    id: userId,
    email: normalized,
    name: cleanName,
    password_hash: passwordHash,
    google_sub: "",
    created_at: now,
    updated_at: now,
  };

  await writeRaw(env, `auth:user:${userId}`, record);
  await writeRaw(env, `auth:email:${normalized}`, { user_id: userId });
  await incrementAuthStats(env);

  const token = await createUserSession(env, userId);
  return { user: publicUser(record), token };
}

export async function loginUser(env, { email, password } = {}) {
  const normalized = normalizeEmail(email);
  const pw = typeof password === "string" ? password : "";
  if (!isValidEmail(normalized) || !pw) {
    const err = new Error("Enter your email and password.");
    err.status = 400;
    throw err;
  }
  const lookup = await readRaw(env, `auth:email:${normalized}`, null);
  if (!lookup || !lookup.user_id) {
    const err = new Error("Incorrect email or password.");
    err.status = 401;
    throw err;
  }
  const record = await readRaw(env, `auth:user:${lookup.user_id}`, null);
  if (!record || !record.password_hash) {
    const err = new Error("Incorrect email or password.");
    err.status = 401;
    throw err;
  }
  const valid = await verifyPassword(pw, record.password_hash);
  if (!valid) {
    const err = new Error("Incorrect email or password.");
    err.status = 401;
    throw err;
  }

  const token = await createUserSession(env, record.id);
  return { user: publicUser(record), token };
}

async function fetchGoogleJwks(env, { forceRefresh = false } = {}) {
  if (!forceRefresh && env.CACHE) {
    try {
      const cached = await env.CACHE.get(GOOGLE_JWKS_CACHE_KEY, "json");
      if (cached && Array.isArray(cached.keys) && cached.keys.length) {
        return cached;
      }
    } catch {
      // fall through
    }
  }
  const res = await fetchWithTimeout(GOOGLE_JWKS_URL, { method: "GET" }, 10000);
  if (!res.ok) {
    const err = new Error("Could not verify Google credentials right now.");
    err.status = 502;
    throw err;
  }
  const jwks = await res.json();
  if (!jwks || !Array.isArray(jwks.keys)) {
    const err = new Error("Invalid Google JWKS response.");
    err.status = 502;
    throw err;
  }
  if (env.CACHE) {
    try {
      await env.CACHE.put(GOOGLE_JWKS_CACHE_KEY, JSON.stringify(jwks), {
        expirationTtl: GOOGLE_JWKS_TTL,
      });
    } catch {
      // best effort
    }
  }
  return jwks;
}

export async function verifyGoogleIdToken(env, credential, expectedClientId) {
  const token = String(credential || "").trim();
  const parts = token.split(".");
  if (parts.length !== 3) {
    const err = new Error("Invalid Google credential.");
    err.status = 401;
    throw err;
  }
  const [headerB64, payloadB64, sigB64] = parts;
  let header;
  let payload;
  let sigBytes;
  try {
    header = JSON.parse(decoder.decode(b64urlDecode(headerB64)));
    payload = JSON.parse(decoder.decode(b64urlDecode(payloadB64)));
    sigBytes = b64urlDecode(sigB64);
  } catch {
    const err = new Error("Invalid Google credential.");
    err.status = 401;
    throw err;
  }
  if (!header || header.alg !== "RS256" || typeof header.kid !== "string" || !header.kid) {
    const err = new Error("Unsupported Google token algorithm.");
    err.status = 401;
    throw err;
  }

  let jwks = await fetchGoogleJwks(env, { forceRefresh: false });
  let jwk = jwks.keys.find((k) => k && k.kid === header.kid && k.kty === "RSA");
  if (!jwk) {
    jwks = await fetchGoogleJwks(env, { forceRefresh: true });
    jwk = jwks.keys.find((k) => k && k.kid === header.kid && k.kty === "RSA");
  }
  if (!jwk) {
    const err = new Error("Unrecognized Google signing key.");
    err.status = 401;
    throw err;
  }

  let cryptoKey;
  try {
    cryptoKey = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
  } catch {
    const err = new Error("Invalid Google signing key.");
    err.status = 401;
    throw err;
  }

  const signedBytes = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const ok = await crypto.subtle.verify(
    { name: "RSASSA-PKCS1-v1_5" },
    cryptoKey,
    sigBytes,
    signedBytes,
  );
  if (!ok) {
    const err = new Error("Google token signature verification failed.");
    err.status = 401;
    throw err;
  }

  const iss = String(payload?.iss || "");
  if (iss !== "accounts.google.com" && iss !== "https://accounts.google.com") {
    const err = new Error("Invalid Google token issuer.");
    err.status = 401;
    throw err;
  }
  if (String(payload?.aud || "") !== String(expectedClientId || "").trim()) {
    const err = new Error("Google token audience mismatch.");
    err.status = 401;
    throw err;
  }
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(Number(payload?.exp)) || Number(payload.exp) <= now) {
    const err = new Error("Google credential has expired.");
    err.status = 401;
    throw err;
  }
  if (payload?.email_verified !== true) {
    const err = new Error("Google email address is not verified.");
    err.status = 401;
    throw err;
  }
  const email = normalizeEmail(payload?.email);
  const sub = String(payload?.sub || "").trim();
  if (!isValidEmail(email) || !sub) {
    const err = new Error("Google token is missing required account fields.");
    err.status = 401;
    throw err;
  }

  return {
    sub,
    email,
    name: String(payload?.name || payload?.given_name || "").trim().slice(0, 80),
  };
}

export async function loginWithGoogle(env, credential) {
  const clientId = String(env.GOOGLE_CLIENT_ID || "").trim();
  if (!clientId) {
    const err = new Error("Google sign-in is not configured.");
    err.status = 503;
    throw err;
  }
  const claims = await verifyGoogleIdToken(env, credential, clientId);
  const now = Math.floor(Date.now() / 1000);

  let record = null;
  const bySub = await readRaw(env, `auth:google:${claims.sub}`, null);
  if (bySub && bySub.user_id) {
    record = await readRaw(env, `auth:user:${bySub.user_id}`, null);
  }
  if (!record) {
    const byEmail = await readRaw(env, `auth:email:${claims.email}`, null);
    if (byEmail && byEmail.user_id) {
      record = await readRaw(env, `auth:user:${byEmail.user_id}`, null);
    }
  }

  if (record) {
    let dirty = false;
    if (!record.google_sub) {
      record.google_sub = claims.sub;
      dirty = true;
    }
    if (!record.name && claims.name) {
      record.name = claims.name;
      dirty = true;
    }
    if (dirty) {
      record.updated_at = now;
      await writeRaw(env, `auth:user:${record.id}`, record);
    }
    await writeRaw(env, `auth:google:${claims.sub}`, { user_id: record.id });
  } else {
    const userId = `usr_${randomToken(12)}`;
    record = {
      id: userId,
      email: claims.email,
      name: claims.name,
      password_hash: "",
      google_sub: claims.sub,
      created_at: now,
      updated_at: now,
    };
    await writeRaw(env, `auth:user:${userId}`, record);
    await writeRaw(env, `auth:email:${claims.email}`, { user_id: userId });
    await writeRaw(env, `auth:google:${claims.sub}`, { user_id: userId });
    await incrementAuthStats(env);
  }

  const token = await createUserSession(env, record.id);
  return { user: publicUser(record), token };
}

function vendorDedupKey(entry) {
  const norm = normalizeVendor(entry);
  if (!norm) return "";
  return `${normalizeCountry(norm.country)}|${norm.domain}|${norm.market || ""}`;
}

export async function migrateGuestToAccount(env, sid, userId) {
  const cleanSid = String(sid || "").trim();
  const cleanUserId = String(userId || "").trim();
  if (!/^[a-f0-9]{32}$/.test(cleanSid) || !cleanUserId) return { migrated: [] };

  const srcPrefix = `u:${cleanSid}:`;
  const dstPrefix = `acct:${cleanUserId}:`;
  const migrated = [];

  for (const key of SCOPED_KEYS) {
    const src = await readRaw(env, `${srcPrefix}${key}`, null);
    if (src === null || src === undefined) continue;
    const dst = await readRaw(env, `${dstPrefix}${key}`, null);

    if (dst === null || dst === undefined) {
      await writeRaw(env, `${dstPrefix}${key}`, src);
      migrated.push(key);
      if (key === "renders") {
        await copyRenderCacheEntries(env, srcPrefix, dstPrefix, src);
      }
      continue;
    }

    if (key === "profile" && typeof src === "object" && typeof dst === "object") {
      const merged = { ...dst };
      if (isProTier(src.tier) || isProTier(dst.tier)) {
        merged.tier = "pro";
      }
      if (src.onboarding_completed && !dst.onboarding_completed) {
        merged.onboarding_completed = true;
      }
      await writeRaw(env, `${dstPrefix}${key}`, merged);
      migrated.push(key);
      continue;
    }

    if (key === "wardrobe") {
      const dstItems = dst && typeof dst.items === "object" && !Array.isArray(dst.items) ? { ...dst.items } : {};
      const srcItems = src && typeof src.items === "object" && !Array.isArray(src.items) ? src.items : {};
      const existingUrls = new Set(
        Object.values(dstItems)
          .map((item) => String(item?.url || "").trim().toLowerCase())
          .filter(Boolean),
      );
      let changed = false;
      for (const [id, item] of Object.entries(srcItems)) {
        if (!item || typeof item !== "object") continue;
        const urlKey = String(item.url || "").trim().toLowerCase();
        if (Object.prototype.hasOwnProperty.call(dstItems, id)) continue;
        if (urlKey && existingUrls.has(urlKey)) continue;
        dstItems[id] = item;
        if (urlKey) existingUrls.add(urlKey);
        changed = true;
      }
      if (changed) {
        await writeRaw(env, `${dstPrefix}${key}`, { items: dstItems });
        migrated.push(key);
      }
      continue;
    }

    if (key === "saved") {
      const dstIds = Array.isArray(dst?.item_ids) ? dst.item_ids.map(String) : [];
      const srcIds = Array.isArray(src?.item_ids) ? src.item_ids.map(String) : [];
      const merged = [...new Set([...dstIds, ...srcIds])];
      if (merged.length !== dstIds.length) {
        await writeRaw(env, `${dstPrefix}${key}`, {
          item_ids: merged,
          updated_at: Math.floor(Date.now() / 1000),
        });
        migrated.push(key);
      }
      continue;
    }

    if (key === "looks") {
      const dstLooks = Array.isArray(dst?.looks) ? [...dst.looks] : [];
      const srcLooks = Array.isArray(src?.looks) ? src.looks : [];
      const seenIds = new Set(dstLooks.map((l) => String(l?.id || "")));
      const seenSets = new Set(
        dstLooks.map((l) => [...(Array.isArray(l?.item_ids) ? l.item_ids : [])].map(String).sort().join("|")),
      );
      let changed = false;
      for (const look of srcLooks) {
        if (!look || typeof look !== "object" || !look.id) continue;
        const id = String(look.id);
        const setKey = [...(Array.isArray(look.item_ids) ? look.item_ids : [])].map(String).sort().join("|");
        if (seenIds.has(id) || (setKey && seenSets.has(setKey))) continue;
        if (dstLooks.length >= 30) break;
        dstLooks.push(look);
        seenIds.add(id);
        if (setKey) seenSets.add(setKey);
        changed = true;
      }
      if (changed) {
        await writeRaw(env, `${dstPrefix}${key}`, { looks: dstLooks });
        migrated.push(key);
      }
      continue;
    }

    if (key === "outfit") {
      const dstIds = Array.isArray(dst?.item_ids) ? dst.item_ids : [];
      const srcIds = Array.isArray(src?.item_ids) ? src.item_ids : [];
      if (!dstIds.length && srcIds.length) {
        await writeRaw(env, `${dstPrefix}${key}`, src);
        migrated.push(key);
      }
      continue;
    }

    if (key === "chat") {
      const dstMsgs = Array.isArray(dst?.messages) ? dst.messages : [];
      const srcMsgs = Array.isArray(src?.messages) ? src.messages : [];
      if (!dstMsgs.length && srcMsgs.length) {
        await writeRaw(env, `${dstPrefix}${key}`, src);
        migrated.push(key);
      }
      continue;
    }

    if (key === "catalog") {
      const dstItems = dst && typeof dst.items === "object" && !Array.isArray(dst.items) ? { ...dst.items } : {};
      const srcItems = src && typeof src.items === "object" && !Array.isArray(src.items) ? src.items : {};
      const merged = { ...srcItems, ...dstItems };
      const recent = Object.entries(merged).slice(-80);
      await writeRaw(env, `${dstPrefix}${key}`, {
        items: Object.fromEntries(recent),
        at: Math.max(Number(dst?.at || 0), Number(src?.at || 0)) || Date.now(),
      });
      migrated.push(key);
      continue;
    }

    if (key === "vendors") {
      const dstList = Array.isArray(dst) ? [...dst] : [];
      const srcList = Array.isArray(src) ? src : [];
      const seen = new Set(dstList.map(vendorDedupKey).filter(Boolean));
      let changed = false;
      for (const entry of srcList) {
        const k = vendorDedupKey(entry);
        if (!k || seen.has(k)) continue;
        seen.add(k);
        dstList.push(entry);
        changed = true;
      }
      if (changed) {
        await writeRaw(env, `${dstPrefix}${key}`, dstList);
        migrated.push(key);
      }
      continue;
    }

    if (key === "vendors_removed") {
      const dstList = Array.isArray(dst) ? dst.map(String) : [];
      const srcList = Array.isArray(src) ? src.map(String) : [];
      const merged = [...new Set([...dstList, ...srcList])];
      if (merged.length !== dstList.length) {
        await writeRaw(env, `${dstPrefix}${key}`, merged);
        migrated.push(key);
      }
      continue;
    }

    if (key === "renders") {
      const dstMap = dst && typeof dst === "object" && !Array.isArray(dst) ? { ...dst } : {};
      const srcMap = src && typeof src === "object" && !Array.isArray(src) ? src : {};
      const newlyAdded = {};
      let changed = false;
      for (const [sig, entry] of Object.entries(srcMap)) {
        if (!entry || typeof entry !== "object" || !entry.file) continue;
        if (Object.prototype.hasOwnProperty.call(dstMap, sig)) continue;
        dstMap[sig] = entry;
        newlyAdded[sig] = entry;
        changed = true;
      }
      if (changed) {
        await writeRaw(env, `${dstPrefix}${key}`, dstMap);
        await copyRenderCacheEntries(env, srcPrefix, dstPrefix, newlyAdded);
        migrated.push(key);
      }
    }
  }

  return { migrated };
}

async function copyRenderCacheEntries(env, srcPrefix, dstPrefix, rendersMap) {
  if (!env.CACHE || !rendersMap || typeof rendersMap !== "object") return;
  for (const entry of Object.values(rendersMap)) {
    const file = String(entry?.file || "").trim();
    if (!file) continue;
    const srcKey = `render:${srcPrefix}${file}`;
    const dstKey = `render:${dstPrefix}${file}`;
    try {
      const existing = await env.CACHE.getWithMetadata(dstKey, "arrayBuffer");
      if (existing && existing.value) continue;
      const cached = await env.CACHE.getWithMetadata(srcKey, "arrayBuffer");
      if (cached && cached.value) {
        await env.CACHE.put(dstKey, cached.value, {
          metadata: cached.metadata || { contentType: "image/png" },
        });
      }
    } catch {
      // best effort
    }
  }
}
