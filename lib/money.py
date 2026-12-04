"""Approximate currency conversion so a GBP boutique and a USD budget can coexist.

Rates come from the free open.er-api.com feed and are cached for 12 hours. If
the feed is unavailable we fall back to a static table: good enough for a
styling board, not for checkout.
"""
from __future__ import annotations

import time

import requests

from . import store

FALLBACK = {
    "USD": 1.0, "GBP": 0.78, "EUR": 0.91, "CAD": 1.38, "AUD": 1.52,
    "ILS": 3.62, "SEK": 10.4, "DKK": 6.8, "NOK": 10.6, "CHF": 0.88,
    "JPY": 154.0, "CNY": 7.2, "INR": 84.0, "BRL": 5.6, "MXN": 18.4,
}

_CACHE_SECONDS = 12 * 60 * 60
_rates_cache = {"at": 0.0, "rates": {}}


def _valid(rates: dict) -> bool:
    return isinstance(rates, dict) and "USD" in rates and len(rates) > 5


def rates() -> dict:
    now = time.time()
    if _rates_cache["rates"] and now - _rates_cache["at"] < _CACHE_SECONDS:
        return _rates_cache["rates"]

    stored = store.read("rates", {})
    if isinstance(stored, dict) and _valid(stored.get("rates")) and now - float(stored.get("at") or 0) < _CACHE_SECONDS:
        _rates_cache.update({"at": float(stored.get("at") or now), "rates": stored["rates"]})
        return stored["rates"]

    try:
        response = requests.get("https://open.er-api.com/v6/latest/USD", timeout=6)
        if response.status_code == 200:
            payload = response.json()
            fetched = payload.get("rates") or {}
            if _valid(fetched):
                store.write("rates", {"at": now, "rates": fetched})
                _rates_cache.update({"at": now, "rates": fetched})
                return fetched
    except Exception:
        pass

    if isinstance(stored, dict) and _valid(stored.get("rates")):
        return stored["rates"]
    return FALLBACK


def convert(amount: float, source: str, target: str) -> float:
    source = (source or "USD").upper()
    target = (target or "USD").upper()
    amount = float(amount or 0)
    if source == target:
        return round(amount, 2)
    table = rates()
    source_rate = float(table.get(source) or FALLBACK.get(source) or 1)
    target_rate = float(table.get(target) or FALLBACK.get(target) or 1)
    if not source_rate:
        return round(amount, 2)
    return round(amount / source_rate * target_rate, 2)
