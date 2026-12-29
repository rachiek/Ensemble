const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function b64encode(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function b64decode(text) {
  const binary = atob(String(text || ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function b64urlDecode(text) {
  const normalized = String(text || "")
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const pad = normalized.length % 4;
  const padded = pad ? normalized + "=".repeat(4 - pad) : normalized;
  return b64decode(padded);
}

export async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(String(value ?? "")));
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export function randomToken(bytes = 32) {
  const length = Math.max(8, Math.min(128, Math.trunc(Number(bytes) || 32)));
  const buf = new Uint8Array(length);
  crypto.getRandomValues(buf);
  return [...buf].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

const PBKDF2_ITERATIONS = 100_000;
const PBKDF2_HASH_BITS = 256;

export async function hashPassword(password) {
  const pw = String(password ?? "");
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(pw),
    { name: "PBKDF2" },
    false,
    ["deriveBits"],
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt,
      iterations: PBKDF2_ITERATIONS,
    },
    keyMaterial,
    PBKDF2_HASH_BITS,
  );
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${b64encode(salt)}$${b64encode(new Uint8Array(derived))}`;
}

export async function verifyPassword(password, stored) {
  const text = String(stored || "");
  if (!text) return false;
  const parts = text.split("$");
  if (parts.length !== 4) return false;
  const [algo, iterStr, saltB64, expectedB64] = parts;
  if (algo !== "pbkdf2_sha256" || !/^\d+$/.test(iterStr) || !saltB64 || !expectedB64) {
    return false;
  }
  const iterations = Number(iterStr);
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > 1_000_000) {
    return false;
  }
  try {
    const salt = b64decode(saltB64);
    const expectedBytes = b64decode(expectedB64);
    if (salt.length < 8 || expectedBytes.length < 16) return false;
    const keyMaterial = await crypto.subtle.importKey(
      "raw",
      encoder.encode(String(password ?? "")),
      { name: "PBKDF2" },
      false,
      ["deriveBits"],
    );
    const derived = await crypto.subtle.deriveBits(
      {
        name: "PBKDF2",
        hash: "SHA-256",
        salt,
        iterations,
      },
      keyMaterial,
      expectedBytes.length * 8,
    );
    const actualB64 = b64encode(new Uint8Array(derived));
    return timingSafeEqual(actualB64, expectedB64);
  } catch {
    return false;
  }
}

async function aesKey(secret) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(String(secret)));
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}

export async function encrypt(value, secret) {
  const text = String(value || "");
  if (!text) return "";
  if (!secret) return text;
  const key = await aesKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    encoder.encode(text),
  );
  return `v1:${b64encode(iv)}:${b64encode(new Uint8Array(ciphertext))}`;
}

export async function decrypt(value, secret) {
  const text = String(value || "");
  if (!text) return "";
  if (!text.startsWith("v1:") || !secret) return text;
  try {
    const [, ivText, dataText] = text.split(":");
    const key = await aesKey(secret);
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: b64decode(ivText) },
      key,
      b64decode(dataText),
    );
    return decoder.decode(plain);
  } catch {
    return "";
  }
}

export async function hmacHex(secret, data) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(String(secret)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(String(data)));
  return [...new Uint8Array(signature)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export function timingSafeEqual(left, right) {
  const a = String(left || "");
  const b = String(right || "");
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}
