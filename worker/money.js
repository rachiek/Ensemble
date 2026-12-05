import { fetchWithTimeout } from "./http.js";
import { doc, putDoc } from "./store.js";

export const FALLBACK = {
  USD: 1.0,
  GBP: 0.78,
  EUR: 0.91,
  CAD: 1.38,
  AUD: 1.52,
  ILS: 3.62,
  SEK: 10.4,
  DKK: 6.8,
  NOK: 10.6,
  CHF: 0.88,
  JPY: 154.0,
  CNY: 7.2,
  INR: 84.0,
  BRL: 5.6,
  MXN: 18.4,
};

const CACHE_SECONDS = 12 * 60 * 60;
let memory = { at: 0, rates: null };

function valid(rates) {
  return (
    rates &&
    typeof rates === "object" &&
    !Array.isArray(rates) &&
    "USD" in rates &&
    Object.keys(rates).length > 5
  );
}

export async function rates(env) {
  const now = Date.now() / 1000;
  if (valid(memory.rates) && now - memory.at < CACHE_SECONDS) return memory.rates;

  const stored = await doc(env, "rates", {});
  if (valid(stored.rates) && now - Number(stored.at || 0) < CACHE_SECONDS) {
    memory = { at: Number(stored.at) || now, rates: stored.rates };
    return stored.rates;
  }

  try {
    const response = await fetchWithTimeout(
      "https://open.er-api.com/v6/latest/USD",
      {},
      6000,
    );
    if (response.status === 200) {
      const payload = await response.json();
      const fetched = payload.rates || {};
      if (valid(fetched)) {
        await putDoc(env, "rates", { at: now, rates: fetched });
        memory = { at: now, rates: fetched };
        return fetched;
      }
    }
  } catch {
    // fall through to the cached or static table
  }

  if (valid(stored.rates)) return stored.rates;
  return FALLBACK;
}

export async function convert(env, amount, source, target) {
  source = String(source || "USD").toUpperCase();
  target = String(target || "USD").toUpperCase();
  amount = Number(amount || 0);
  if (source === target) return Math.round(amount * 100) / 100;
  const table = await rates(env);
  const sourceRate = Number(table[source] || FALLBACK[source] || 1);
  const targetRate = Number(table[target] || FALLBACK[target] || 1);
  if (!sourceRate) return Math.round(amount * 100) / 100;
  return Math.round((amount / sourceRate) * targetRate * 100) / 100;
}
