export const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/124.0 Safari/537.36";

const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

export function json(payload, status = 200, extra = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...JSON_HEADERS, ...extra },
  });
}

export function fail(message, status = 400) {
  return json({ error: String(message) }, status);
}

export async function readJson(request) {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > 1_500_000) throw new Error("Request body too large.");
  let data;
  try {
    data = await request.json();
  } catch {
    throw new Error("Invalid JSON body.");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Expected a JSON object.");
  }
  return data;
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function fetchWithTimeout(url, init = {}, ms = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function retryFetch(url, init = {}, attempts = 3) {
  let response;
  const tries = Math.max(1, attempts);
  for (let attempt = 0; attempt < tries; attempt += 1) {
    response = await fetchWithTimeout(url, init, init.timeout || 20000);
    if (![429, 500, 502, 503, 504].includes(response.status)) return response;
    const retryAfter = response.headers.get("Retry-After") || "";
    const delay = /^\d+(\.\d+)?$/.test(retryAfter)
      ? Number(retryAfter) * 1000
      : 900 + attempt * 1300;
    await sleep(Math.min(delay, 4000));
  }
  return response;
}

export async function fetchJson(url, init = {}, attempts = 2) {
  const response = await retryFetch(url, init, attempts);
  if (!response.ok) throw new Error(`Request failed (${response.status})`);
  return response.json();
}
