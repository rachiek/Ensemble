"""One-click cart links for Shopify stores.

Shopify accepts ``/cart/<variant_id>:<quantity>`` URLs that add the variant and
open the cart. We store each imported product's variants and pick the one that
matches the app's size recommendation, so a single click lands in the shop's
cart at the right size. SHEIN has no public equivalent, so those items fall
back to their normal product page.
"""
from __future__ import annotations

import re
import threading
import time
from typing import List, Optional

from . import store, vendors

_lock = threading.RLock()
_cache: dict = {}
_CACHE_SECONDS = 6 * 60 * 60


def _clean(value) -> str:
    return re.sub(r"\s+", " ", str(value or "")).strip()


def _domain_handle(url: str):
    match = re.match(r"https?://([^/]+)/products/([^/?#]+)", url or "", re.I)
    if not match:
        return "", ""
    domain = match.group(1).lower()
    if domain.startswith("www."):
        domain = domain[4:]
    return domain, match.group(2)


def _is_shein(domain: str) -> bool:
    return domain.endswith("shein.com")


def supports_direct_cart(item: dict) -> bool:
    if not isinstance(item, dict):
        return False
    domain = _clean(item.get("domain")).lower().replace("https://", "").replace("http://", "").split("/")[0]
    if domain.startswith("www."):
        domain = domain[4:]
    if not domain or _is_shein(domain):
        return False
    reg = store.registry_store(domain)
    inferred = store.infer_platform(domain)
    if inferred in ("shein", "hm", "terminalx"):
        return False
    platform = str(item.get("platform") or (reg or {}).get("platform") or inferred).lower()
    if platform != "shopify":
        return False
    if "variants" in item and isinstance(item.get("variants"), list):
        return any(isinstance(v, dict) and _clean(v.get("id")) for v in item["variants"])
    return bool(_clean(item.get("handle")))


def _variant_options(variant: dict) -> List[str]:
    values = [variant.get("option1"), variant.get("option2"), variant.get("option3")]
    return [_clean(value).upper() for value in values if _clean(value)]


def _pick_variant(variants: List[dict], size: str = "") -> Optional[dict]:
    if not variants:
        return None
    target = _clean(size).upper()
    available = [variant for variant in variants if variant.get("available") is not False]
    pool = available or variants

    if target:
        for variant in pool:
            if target in _variant_options(variant):
                return variant
        for variant in pool:
            pieces = [_clean(part).upper() for part in str(variant.get("title") or "").split("/")]
            if target in pieces:
                return variant
        for variant in pool:
            joined = " ".join(_variant_options(variant) + [_clean(variant.get("title")).upper()])
            if re.search(rf"(?<![A-Z0-9]){re.escape(target)}(?![A-Z0-9])", joined):
                return variant

    return pool[0]


def link_from_variants(domain: str, variants: List[dict], size: str = "") -> str:
    variant = _pick_variant(variants or [], size)
    if not variant:
        return ""
    return f"https://{domain}/cart/{variant['id']}:1"


def _fetch_variants(domain: str, handle: str) -> List[dict]:
    key = f"{domain}/{handle}"
    now = time.time()
    with _lock:
        hit = _cache.get(key)
        if hit and now - hit[0] < _CACHE_SECONDS:
            return hit[1]
    variants = vendors.fetch_variants(domain, handle)
    with _lock:
        _cache[key] = (now, variants)
    return variants


def link_for_item(item: dict, size: str = "") -> str:
    """Cheap link for API payloads: use only variants already stored."""
    if not supports_direct_cart(item):
        return ""
    domain = _clean(item.get("domain")).lower()
    if domain.startswith("www."):
        domain = domain[4:]
    return link_from_variants(domain, item.get("variants") or [], size)


def resolve(item: dict, size: str = "") -> str:
    """Return a cart URL, fetching and saving variants for older items if needed."""
    if not supports_direct_cart(item):
        return ""
    domain = _clean(item.get("domain")).lower()
    if domain.startswith("www."):
        domain = domain[4:]

    variants = item.get("variants") or []
    if not variants:
        variants = _fetch_variants(domain, str(item.get("handle") or ""))
        if variants:
            wardrobe = store.load_wardrobe()
            stored = wardrobe["items"].get(item.get("id"))
            if stored:
                stored["variants"] = variants
                store.save_wardrobe(wardrobe)
    return link_from_variants(domain, variants, size)
