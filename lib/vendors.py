"""Live catalog access for Shopify-backed fashion stores and SHEIN.

Shopify shops expose public product JSON: /search/suggest.json for discovery
and /products/<handle>.json for detail. That covers Edikted, Motel Rocks,
Brandy Melville and many other boutiques, and a user can add any Shopify store
from Settings.

SHEIN's product pages sit behind a browser challenge, but its search page and
product-detail API answer a Chrome-impersonating request with the
`x-requested-with: XMLHttpRequest` header. Search returns product cards (title,
image, price); the detail API returns sizes and live pricing. Adding a product
by URL is resolved by searching SHEIN for its goods id.
"""
from __future__ import annotations

import hashlib
import html
import io
import ipaddress
import json
import os
import re
import socket
import threading
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor
from typing import Iterable, List, Optional

import requests
from PIL import Image

from . import colors, money, store

try:  # Chrome-impersonating TLS: Shopify rate-limits plain Python HTTP clients.
    from curl_cffi import requests as http_client

    _session = http_client.Session(impersonate="chrome")
except Exception:  # pragma: no cover - graceful fallback for a bare environment
    http_client = requests
    _session = requests.Session()

UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/124.0 Safari/537.36")

_session.headers.update({
    "User-Agent": UA,
    "Accept": "application/json, text/html;q=0.9, */*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
})

_search_cache: dict = {}
_search_lock = threading.Lock()

MAX_IMAGE_BYTES = 9 * 1024 * 1024


def _get(url: str, attempts: int = 3, **kwargs):
    """Shopify rate-limits bursts; back off briefly instead of giving up."""
    response = None
    for attempt in range(attempts):
        response = _session.get(url, **kwargs)
        if response.status_code not in (429, 500, 502, 503, 504):
            return response
        retry_after = response.headers.get("Retry-After") or ""
        delay = float(retry_after) if retry_after.replace(".", "", 1).isdigit() else 0.9 + attempt * 1.3
        time.sleep(min(delay, 4.0))
    return response

SHEIN_CURRENCY_SYMBOLS = (
    ("C$", "CAD"), ("A$", "AUD"), ("₪", "ILS"), ("£", "GBP"), ("€", "EUR"), ("$", "USD"),
)


def _is_shein(domain: str) -> bool:
    domain = (domain or "").lower().replace("www.", "")
    return domain == "shein.com" or domain.endswith(".shein.com")


def _is_hm(domain: str) -> bool:
    value = (domain or "").lower().replace("www.", "")
    return value == "hm.com" or value == "www2.hm.com" or value.endswith(".hm.com")


def _is_terminalx(domain: str) -> bool:
    value = (domain or "").lower()
    if value.startswith("http://") or value.startswith("https://"):
        value = urllib.parse.urlparse(value).hostname or ""
    value = value.split("/")[0].split(":")[0]
    value = value[4:] if value.startswith("www.") else value
    return value == "terminalx.com" or value.endswith(".terminalx.com")


def _shein_headers(domain: str) -> dict:
    """The search page returns the real HTML only for an XHR-flavoured request."""
    return {
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "x-requested-with": "XMLHttpRequest",
        "Referer": f"https://{domain}/",
    }


def _shein_api_headers(domain: str) -> dict:
    return {
        "Accept": "application/json, text/plain, */*",
        "x-requested-with": "XMLHttpRequest",
        "Referer": f"https://{domain}/",
    }


_shein_warm_lock = threading.Lock()
_shein_warmed: dict = {}


def _shein_warm(domain: str, force: bool = False) -> None:
    """Visit the homepage so SHEIN issues the cookies its APIs expect.

    The search gate can reject a session after a few requests, so callers retry
    with ``force=True`` once before giving up.
    """
    now = time.time()
    with _shein_warm_lock:
        if not force and now - float(_shein_warmed.get(domain) or 0) < 1800:
            return
        try:
            response = _session.get(
                f"https://{domain}/",
                timeout=20,
                headers={"Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"},
            )
            if response.status_code == 200:
                _shein_warmed[domain] = time.time()
        except Exception:
            pass


def _shein_api_search(domain: str, query: str, limit: int = 20) -> List[dict]:
    """Current SHEIN search API: /bff-api/product/get_products_by_keywords.

    The old /pdsearch/<query>/ page now answers with a JSON gate
    (``code 836100``) instead of server-rendered cards. This endpoint is the
    one the site itself uses; note the plural ``keywords`` parameter.
    """
    url = f"https://{domain}/bff-api/product/get_products_by_keywords"
    params = {
        "keywords": query,
        "page": 1,
        "limit": max(1, min(int(limit or 20), 20)),
    }
    for attempt in range(2):
        _shein_warm(domain, force=bool(attempt))
        try:
            response = _get(
                url,
                attempts=1,
                timeout=20,
                params=params,
                headers=_shein_api_headers(domain),
            )
        except Exception:
            continue
        if response.status_code != 200:
            continue
        try:
            payload = response.json()
        except ValueError:
            continue
        info = payload.get("info") or {}
        products = info.get("products") or []
        if products:
            return products
    return []


def _shein_search_products(domain: str, query: str, limit: int = 20) -> List[dict]:
    """Search SHEIN, retrying once with a fresh cookie handshake if gated."""
    products = _shein_api_search(domain, query, limit)
    if products:
        return products

    # Fallback for the older server-rendered search page, in case the BFF
    # endpoint moves again.
    url = f"https://{domain}/pdsearch/{urllib.parse.quote(query, safe='')}/"
    for attempt in range(2):
        _shein_warm(domain, force=bool(attempt))
        try:
            response = _get(url, attempts=1, timeout=20, headers=_shein_headers(domain))
        except Exception:
            continue
        if response.status_code == 200:
            products = _shein_products(response.text)
            if products:
                return products
    return []


def _shein_products(page: str) -> List[dict]:
    """Pull the product-card array out of SHEIN's server-rendered search HTML."""
    page = page or ""
    idx = page.find('"goods_name"')
    if idx < 0:
        return []
    start = page.rfind("[", 0, idx)
    for candidate in range(start, max(-1, start - 20000), -1):
        if page[candidate] != "[":
            continue
        try:
            data, _ = json.JSONDecoder().raw_decode(page[candidate:candidate + 900000])
        except ValueError:
            continue
        if isinstance(data, list) and data and isinstance(data[0], dict) and "goods_name" in data[0]:
            return data
    return []


def _shein_goods_id(ref: str) -> str:
    ref = (ref or "").strip()
    patterns = (
        r"-p-(\d+)\.html", r"-g-(\d+)\.html", r"[?&]goods_id=(\d+)",
        r"-p-(\d+)", r"-g-(\d+)",
    )
    for pattern in patterns:
        match = re.search(pattern, ref, re.I)
        if match:
            return match.group(1)
    if re.fullmatch(r"\d{4,}", ref):
        return ref
    return ""


def _shein_image(remote: str) -> str:
    remote = str(remote or "").strip()
    if remote.startswith("//"):
        return "https:" + remote
    return remote


def _shein_amount(price: dict) -> float:
    try:
        return round(float((price or {}).get("amount") or 0), 2)
    except (TypeError, ValueError):
        return 0.0


def _shein_currency(price: dict, fallback: str = "") -> str:
    symbol = str((price or {}).get("amountWithSymbol") or "")
    for prefix, code in SHEIN_CURRENCY_SYMBOLS:
        if symbol.startswith(prefix):
            return code
    return (fallback or "").upper()


def _shein_product_url(product: dict, domain: str, goods_id: str) -> str:
    url = str(product.get("detail_url") or "").strip()
    if url.startswith("/"):
        return f"https://{domain}{url}"
    if url:
        return url
    slug = str(product.get("goods_url_name") or "").strip().strip("/")
    if slug:
        return f"https://{domain}/{slug}-p-{goods_id}.html"
    return f"https://{domain}/-p-{goods_id}.html"


def _shein_result(product: dict, entry: dict, domain: str) -> Optional[dict]:
    goods_id = str(product.get("goods_id") or "").strip()
    if not goods_id:
        return None
    title = _clean_text(str(product.get("goods_name") or ""))
    sale = product.get("salePrice") or {}
    currency = _shein_currency(sale, entry.get("currency") or "USD")
    remote = _shein_image(product.get("goods_img") or "")
    if not remote:
        detail_images = product.get("detail_image") or []
        if isinstance(detail_images, list) and detail_images:
            remote = _shein_image(detail_images[0])
    cate = str(product.get("cate_name") or "")
    return {
        "id": f"{domain}:{goods_id}",
        "handle": goods_id,
        "domain": domain,
        "vendor": entry.get("name") or "SHEIN",
        "title": title,
        "price": _shein_amount(sale),
        "currency": currency,
        "price_is_from": str(product.get("isSkcMultiPrice") or "") == "1",
        "url": _shein_product_url(product, domain, goods_id),
        "image": image_url(remote) if remote else "",
        "remote_image": remote,
        "category": _infer_category(title, cate),
        "tags": [tag for tag in (cate, str(product.get("goods_sn") or "")) if tag],
    }


def _shein_search(entry: dict, query: str, limit: int) -> List[dict]:
    domain = entry["domain"]
    results: List[dict] = []
    seen = set()
    for product in _shein_search_products(domain, query, limit):
        item = _shein_result(product, entry, domain)
        if not item or item["id"] in seen:
            continue
        seen.add(item["id"])
        results.append(item)
        if len(results) >= limit:
            break
    return results


def _shein_card(domain: str, goods_id: str) -> dict:
    """Look up one product card by goods id (searching SHEIN for the id)."""
    for product in _shein_search_products(domain, str(goods_id)):
        if str(product.get("goods_id")) == str(goods_id):
            return product
    return {}


def _shein_detail(domain: str, goods_id: str) -> dict:
    url = (f"https://{domain}/bff-api/product/get_goods_detail_realtime_data"
           f"?_ver=1.1.8&_lang=en&goods_id={urllib.parse.quote(str(goods_id))}")
    for attempt in range(2):
        _shein_warm(domain, force=bool(attempt))
        try:
            response = _get(url, attempts=1, timeout=20, headers=_shein_api_headers(domain))
            if response.status_code != 200:
                continue
            payload = response.json()
        except Exception:
            continue
        info = payload.get("info") or {}
        if info:
            return info
    return {}


_SHEIN_SIZE_NAMES = {
    "size", "sizes", "us size", "size (us)",
    "מידה", "מידות", "taille", "talla", "tamanho", "taglia",
    "größe", "groesse", "grosse", "maat", "storlek", "størrelse",
    "storrelse", "koko", "размер", "サイズ", "尺寸", "尺码",
}
_SHEIN_SIZE_VALUE = re.compile(
    r"^(?:xxs|xs|s|m|l|xl|xxl|xxxl|xxxxl|one size|os|free size|\d{1,3}(?:[.,]\d)?|\d{2,3}/\d{2,3})$",
    re.I,
)
_SHEIN_SIZE_WORD = re.compile(
    r"(?:^|\b)(?:size|taille|talla|tamanho|taglia|gr[öo]ße|maat|storlek|st[øo]rrelse|koko|размер)(?:\b|$)",
    re.I,
)


def _is_shein_size_name(name) -> bool:
    text = str(name or "").strip().lower()
    if not text:
        return False
    if text in _SHEIN_SIZE_NAMES:
        return True
    return bool(_SHEIN_SIZE_WORD.search(text))


def _looks_like_size_values(values) -> bool:
    labels = [str(value or "").strip() for value in values or []]
    labels = [label for label in labels if label]
    return bool(labels) and all(_SHEIN_SIZE_VALUE.match(label) for label in labels)


def _shein_size_groups(info: dict) -> List[tuple]:
    multi = (info.get("saleAttr") or {}).get("multiLevelSaleAttribute") or {}
    groups: dict = {}

    def add(name, value) -> None:
        label = str(name or "").strip()
        entry = str(value or "").strip()
        if not label or not entry:
            return
        bucket = groups.setdefault(label, [])
        if entry not in bucket:
            bucket.append(entry)

    for attribute in multi.get("skc_sale_attr") or []:
        for value in attribute.get("attr_value_list") or []:
            add(attribute.get("attr_name"), value.get("attr_value_name"))
    for sku in multi.get("sku_list") or []:
        for attribute in sku.get("sku_sale_attr") or []:
            add(attribute.get("attr_name"), attribute.get("attr_value_name"))
    return list(groups.items())


def _shein_sizes(info: dict) -> List[str]:
    groups = _shein_size_groups(info)
    for name, values in groups:
        if _is_shein_size_name(name):
            return values
    # Locale fallback: the size attribute is the one whose values look like sizes.
    for _name, values in groups:
        if _looks_like_size_values(values):
            return values
    return []


def _shein_size_prices(info: dict) -> dict:
    multi = (info.get("saleAttr") or {}).get("multiLevelSaleAttribute") or {}
    rows = []
    for sku in multi.get("sku_list") or []:
        attributes = sku.get("sku_sale_attr") or []
        size_attribute = next(
            (entry for entry in attributes if _is_shein_size_name(entry.get("attr_name"))),
            None,
        )
        size = str(size_attribute.get("attr_value_name") or "").strip() if size_attribute else ""
        amount = _shein_amount((sku.get("priceInfo") or {}).get("salePrice") or {})
        if not size or not amount:
            continue
        # Everything but size identifies the colour/variant. Mixing variants
        # would report another colour's price for the recommended size.
        variant = "|".join(
            f"{entry.get('attr_name')}={entry.get('attr_value_name')}"
            for entry in attributes
            if not _is_shein_size_name(entry.get("attr_name"))
        )
        rows.append({"size": size, "amount": amount, "variant": variant})
    if not rows:
        return {}

    # Match the product-level price (what the page opens on) to a SKU, then keep
    # size prices from that same colour only.
    top = _shein_amount((info.get("priceInfo") or {}).get("salePrice") or {})
    variant = ""
    if top:
        match = next((row for row in rows if abs(row["amount"] - top) < 0.01), None)
        if match:
            variant = match["variant"]
    if not variant and rows:
        variant = rows[0]["variant"]

    prices: dict = {}
    for row in rows:
        if variant and row["variant"] != variant:
            continue
        prices.setdefault(row["size"], row["amount"])
    return prices


def _shein_price(info: dict) -> tuple:
    price_info = info.get("priceInfo") or {}
    sale = price_info.get("salePrice") or {}
    amount = _shein_amount(sale)
    if not amount:
        multi = (info.get("saleAttr") or {}).get("multiLevelSaleAttribute") or {}
        for sku in multi.get("sku_list") or []:
            sku_sale = (sku.get("priceInfo") or {}).get("salePrice") or {}
            amount = _shein_amount(sku_sale)
            if amount:
                sale = sku_sale
                break
    return amount, _shein_currency(sale)


def _shein_title_from_ref(ref: str) -> str:
    match = re.search(r"/([^/]+?)-p-\d+\.html", ref or "", re.I)
    if match:
        return _clean_text(match.group(1).replace("-", " "))
    return ""


def _fetch_shein(domain: str, goods_id: str, ref: str = "", entry: Optional[dict] = None) -> dict:
    item_id = f"{domain}:{goods_id}"
    card = _shein_card(domain, goods_id)
    info = _shein_detail(domain, goods_id)
    if not card and not info:
        raise ValueError("SHEIN did not return this product. Check the link or try again.")

    title = (_clean_text(str(card.get("goods_name") or ""))
             or _shein_title_from_ref(ref)
             or f"SHEIN item {goods_id}")
    cate = str(card.get("cate_name") or "")
    card_sale = card.get("salePrice") or {}
    price, currency = _shein_price(info)
    if not price:
        price = _shein_amount(card_sale)
    currency = currency or _shein_currency(card_sale)

    vendor_entry = _vendor_for_domain(domain, entry)
    currency = currency or vendor_entry.get("currency") or "USD"

    remote = _shein_image(card.get("goods_img") or "")
    if not remote:
        detail_images = card.get("detail_image") or []
        if isinstance(detail_images, list) and detail_images:
            remote = _shein_image(detail_images[0])
    local = ensure_cached_image(remote) if remote else None

    materials = _infer_materials(title, cate)
    category = _infer_category(title, cate)
    image_palette = extract_palette_for(remote) if remote else []
    title_colours = _colour_from_text(title)
    palette: List[dict] = []
    seen_hex = set()
    for swatch in image_palette + title_colours:
        hex_value = str(swatch.get("hex") or "").lower()
        if not hex_value or hex_value in seen_hex:
            continue
        seen_hex.add(hex_value)
        palette.append(swatch)
        if len(palette) >= 3:
            break

    size_prices = _shein_size_prices(info)
    price_is_from = (
        len({float(v or 0) for v in size_prices.values()}) > 1
        or str((info.get("priceInfo") or {}).get("shouldShowFromPriceLabel") or "") == "1"
    )

    item = {
        "id": item_id,
        "handle": goods_id,
        "domain": domain,
        "vendor": vendor_entry["name"],
        "title": title,
        "price": round(price, 2),
        "currency": currency,
        "url": _shein_product_url(card, domain, goods_id) if card else (ref or f"https://{domain}/-p-{goods_id}.html"),
        "image": f"/media/{local}" if local else image_url(remote),
        "remote_image": remote,
        "category": category,
        "product_type": cate,
        "material": materials,
        "sizes": _shein_sizes(info),
        "size_prices": size_prices,
        "price_is_from": price_is_from,
        "colour_names": [swatch.get("name") for swatch in title_colours][:3],
        "colors": palette[:3],
        "tags": [tag for tag in (cate, str(card.get("goods_sn") or "")) if tag][:16],
        "description": cate[:700],
        "added_at": int(time.time()),
        "price_checked_at": int(time.time() * 1000),
    }
    item.update(_material_flags(materials))
    return item


# ---------- H&M ----------
# H&M's storefront (www2.hm.com) sits behind Akamai; the public product/search
# API at api.hm.com is not blocked. The API is per-market: Israel is hw_il (no
# locale param), the US is hw_us plus locale=en_US. Both storefronts share
# www2.hm.com, so the vendor entry (not the domain) carries the market.
HM_API = "https://api.hm.com/search-services/v1"
HM_MARKET_DEFAULT = "hw_il"


def _hm_market(entry: dict) -> str:
    return str((entry or {}).get("market") or HM_MARKET_DEFAULT)


def _hm_locale(entry: dict) -> str:
    return str((entry or {}).get("locale") or "")


def _hm_headers(entry: dict) -> dict:
    english = (_hm_locale(entry).lower().startswith("en")
               or _hm_market(entry).endswith("_us"))
    return {
        "Accept": "application/json",
        "Accept-Language": "en-US,en;q=0.9" if english else "he-IL,he;q=0.9,en;q=0.8",
        "Referer": "https://www2.hm.com/",
    }


def _hm_product_id(ref: str) -> str:
    text = str(ref or "").strip()
    for pattern in (
        r"productpage\.(\d+)\.html",
        r"[?&]productId=(\d+)",
        r"[?&]articleId=(\d+)",
        r"/product/(\d+)",
    ):
        match = re.search(pattern, text, re.I)
        if match:
            return match.group(1)
    return text if re.fullmatch(r"\d{7,}", text) else ""


def _hm_api_search(entry: dict, query: str, limit: int = 10, page: int = 1) -> List[dict]:
    params = {
        "query": str(query),
        "page": str(page),
        "page-size": str(max(1, min(limit, 36))),
        "touchPoint": "MOBILE",
        "skipStockCheck": "false",
    }
    locale = _hm_locale(entry)
    if locale:
        params["locale"] = locale
    url = f"{HM_API}/{_hm_market(entry)}/search/resultpage"
    response = _get(url, attempts=2, params=params, headers=_hm_headers(entry), timeout=22)
    if response.status_code != 200:
        raise ValueError(f"H&M search failed ({response.status_code}).")
    payload = response.json() or {}
    return ((payload.get("searchHits") or {}).get("productList") or [])


def _hm_price(product: dict) -> float:
    prices = product.get("prices") if isinstance(product.get("prices"), list) else []
    red = next((p for p in prices if str(p.get("priceType") or "").lower() == "redprice"), None)
    white = next((p for p in prices if str(p.get("priceType") or "").lower() == "whiteprice"), None)
    chosen = red or white or (prices[0] if prices else {})
    try:
        amount = float(chosen.get("price", chosen.get("minPrice", chosen.get("maxPrice", 0))) or 0)
    except (TypeError, ValueError):
        amount = 0.0
    return round(amount, 2)


def _hm_image(product: dict) -> str:
    direct = str(product.get("productImage") or product.get("modelImage") or "").strip()
    if direct:
        return direct
    for image in product.get("images") or []:
        if isinstance(image, dict) and image.get("url"):
            return str(image["url"])
    return ""


def _hm_colours(product: dict) -> List[dict]:
    named = {name.lower(): value for name, value in colors.NAMED}
    found, seen = [], set()
    for swatch in product.get("swatches") or []:
        raw = str(swatch.get("colorCode") or "").lstrip("#").strip()
        hex_value = f"#{raw.lower()}" if re.fullmatch(r"[0-9a-fA-F]{6}", raw) else ""
        name = _clean_text(str(swatch.get("colorName") or ""))
        key = hex_value or name.lower()
        if not key or key in seen:
            continue
        seen.add(key)
        found.append({"hex": hex_value or "#cccccc", "name": name or "Colour"})
        if len(found) >= 3:
            break
    if not found:
        name = _clean_text(str(product.get("colorName") or ""))
        if name:
            found.append({"hex": named.get(name.lower()) or "#cccccc", "name": name})
    return found


def _hm_url(product: dict, domain: str, entry: dict) -> str:
    path = str(product.get("url") or "").strip()
    if path.startswith("http"):
        return path
    if path.startswith("/"):
        return f"https://{domain}{path}"
    segment = "en_us" if _hm_locale(entry).lower().startswith("en") else "hw_il"
    return f"https://{domain}/{segment}/productpage.{product.get('id')}.html"


def _hm_result(product: dict, entry: dict, domain: str) -> Optional[dict]:
    product_id = str(product.get("id") or "").strip()
    if not product_id:
        return None
    title = _clean_text(str(product.get("productName") or "")) or f"H&M item {product_id}"
    product_type = _clean_text(str(product.get("mainCatCode") or ""))
    colour_rows = _hm_colours(product)
    sizes = [_clean_text(str(size.get("label") or ""))
             for size in (product.get("sizes") or []) if isinstance(size, dict)]
    sizes = [size for size in sizes if size]
    tags = [
        _clean_text(str(tag))
        for tag in (
            product_type,
            product.get("colorName"),
            product.get("colourShades"),
            (product.get("availability") or {}).get("stockState"),
        )
        if _clean_text(str(tag or ""))
    ]
    remote = _hm_image(product)
    return {
        "id": f"{domain}:{product_id}",
        "handle": product_id,
        "domain": domain,
        "vendor": (entry or {}).get("name") or "H&M",
        "title": title,
        "price": _hm_price(product),
        "currency": str((entry or {}).get("currency") or "ILS").upper(),
        "url": _hm_url(product, domain, entry),
        "image": image_url(remote),
        "remote_image": remote,
        "category": _infer_category(title, product_type.replace("_", " "), " ".join(tags)),
        "product_type": product_type,
        "sizes": sizes,
        "colour_names": [row["name"] for row in colour_rows][:3],
        "colors": colour_rows[:3],
        "tags": tags[:16],
        "description": title[:700],
    }


def _hm_search(entry: dict, query: str, limit: int) -> List[dict]:
    # Ask for extra rows so skipped children's items do not leave the result short.
    fetch_limit = max(limit, min(int(limit) + 12, 36))
    products = _hm_api_search(entry, query, fetch_limit)
    results, seen = [], set()
    for product in products:
        if _is_hm_kids(product):
            continue
        item = _hm_result(product, entry, entry["domain"])
        if not item or item["id"] in seen:
            continue
        seen.add(item["id"])
        results.append(item)
        if len(results) >= limit:
            break
    return results


def _fetch_hm(domain: str, handle: str, ref: str = "", entry: Optional[dict] = None) -> dict:
    matched = entry if (entry and _is_hm(entry.get("domain") or "")) else _infer_vendor(domain, ref)
    products = _hm_api_search(matched, handle, 5)
    product = next((p for p in products if str(p.get("id")) == str(handle)), None) or (
        products[0] if products else None
    )
    if not product:
        raise ValueError("H&M did not return this product. Check the link or try again.")
    base = _hm_result(product, matched, domain)
    if not base:
        raise ValueError("H&M did not return this product. Check the link or try again.")
    materials = _infer_materials(base["title"], base.get("product_type", ""), " ".join(base.get("tags") or []))
    item = dict(base)
    item["material"] = materials
    item["added_at"] = int(time.time())
    item.update(_material_flags(materials))
    return item


# ---------- Terminal X ----------
TERMINALX_DOMAIN = "www.terminalx.com"
TERMINALX_MEDIA = "https://media.terminalx.com"
_TERMINALX_HEADERS = {
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "he-IL,he;q=0.9,en;q=0.8",
    "Referer": "https://www.terminalx.com/",
}
_HEBREW_COLOURS = {
    "שחור": "Black", "לבן": "White", "שמנת": "Cream", "קרם": "Cream",
    "בז'": "Sand", "חום": "Brown", "אדום": "Red", "בורדו": "Burgundy",
    "ורוד": "Pink", "כחול": "Blue", "נייבי": "Navy", "תכלת": "Blue",
    "ירוק": "Green", "זית": "Olive", "חאקי": "Khaki", "צהוב": "Yellow",
    "כתום": "Orange", "סגול": "Purple", "לילך": "Purple", "אפור": "Grey",
    "זהב": "Gold", "כסף": "Silver",
}


def _extract_balanced_json(text: str, start_idx: int, open_ch: str, close_ch: str) -> str:
    if start_idx < 0 or start_idx >= len(text) or text[start_idx] != open_ch:
        return ""
    depth = 0
    in_str = False
    esc = False
    for idx in range(start_idx, len(text)):
        ch = text[idx]
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
        elif ch == '"':
            in_str = True
        elif ch == open_ch:
            depth += 1
        elif ch == close_ch:
            depth -= 1
            if depth == 0:
                return text[start_idx:idx + 1]
    return ""


def _extract_terminalx_items(page: str) -> List[dict]:
    body = page or ""
    state_idx = body.find("window.__INITIAL_STATE__")
    if state_idx < 0:
        return []
    needle = '"items":['
    pos = state_idx
    while True:
        pos = body.find(needle, pos)
        if pos < 0:
            break
        arr_start = pos + len(needle) - 1
        preview = body[arr_start:arr_start + 400]
        if '"sku"' in preview or "ConfigurableProduct" in preview or "SimpleProduct" in preview:
            raw = _extract_balanced_json(body, arr_start, "[", "]")
            if raw:
                try:
                    parsed = json.loads(raw)
                except ValueError:
                    parsed = None
                if isinstance(parsed, list) and parsed and isinstance(parsed[0], dict) and parsed[0].get("sku"):
                    return parsed
        pos += len(needle)
    return []


def _extract_terminalx_product(page: str) -> Optional[dict]:
    body = page or ""
    state_idx = body.find("window.__INITIAL_STATE__")
    if state_idx < 0:
        return None
    marker = '"mainProduct":{'
    idx = body.find(marker, state_idx)
    if idx >= 0:
        raw = _extract_balanced_json(body, idx + len(marker) - 1, "{", "}")
        if raw:
            try:
                parsed = json.loads(raw)
                if isinstance(parsed, dict) and parsed.get("sku"):
                    return parsed
            except ValueError:
                pass
    items = _extract_terminalx_items(body)
    return items[0] if items else None


def _terminalx_matches_gender(product: dict, gender: str = "neutral") -> bool:
    div_top = str((product or {}).get("div_top_code") or "").strip()
    tx_labels = (product or {}).get("tx_labels") or {}
    brand = str(tx_labels.get("brand") or ((product or {}).get("brand_url") or {}).get("name") or "")
    div_label = str(tx_labels.get("div_top") or "")
    raw = str(gender or "neutral").strip().lower()
    key = "female" if raw in ("women", "woman") else ("male" if raw in ("men", "man") else raw)
    if key == "female":
        return div_top == "1" if div_top else (not _is_kids_vendor(brand) and not _is_kids_vendor(div_label))
    if key == "male":
        return div_top == "2" if div_top else (not _is_kids_vendor(brand) and not _is_kids_vendor(div_label))
    if div_top:
        return div_top in ("1", "2")
    return not _is_kids_vendor(brand) and not _is_kids_vendor(div_label)


def _terminalx_image(product: dict) -> str:
    variants = product.get("variants") if isinstance(product.get("variants"), list) else []
    first_var = (variants[0].get("product") or {}) if variants and isinstance(variants[0], dict) else {}
    gallery = product.get("media_gallery") if isinstance(product.get("media_gallery"), list) else []
    candidates = [
        (product.get("image") or {}).get("url") if isinstance(product.get("image"), dict) else "",
        gallery[0].get("url") if gallery and isinstance(gallery[0], dict) else "",
        (product.get("small_image") or {}).get("url") if isinstance(product.get("small_image"), dict) else "",
        (product.get("thumbnail") or {}).get("url") if isinstance(product.get("thumbnail"), dict) else "",
        (first_var.get("image") or {}).get("url") if isinstance(first_var.get("image"), dict) else "",
        (first_var.get("small_image") or {}).get("url") if isinstance(first_var.get("small_image"), dict) else "",
    ]
    for candidate in candidates:
        raw = str(candidate or "").strip()
        if not raw:
            continue
        if raw.startswith("https://") or raw.startswith("http://"):
            return raw
        if raw.startswith("//"):
            return "https:" + raw
        if raw.startswith("/"):
            return f"{TERMINALX_MEDIA}{raw}"
        return f"{TERMINALX_MEDIA}/pub/media/catalog/product/{raw.lstrip('/')}"
    return ""


def _terminalx_price(product: dict) -> float:
    price_range = (product or {}).get("price_range") or {}
    min_price = price_range.get("minimum_price") or {}
    max_price = price_range.get("maximum_price") or {}
    for bucket in (min_price.get("final_price"), min_price.get("regular_price"),
                   max_price.get("final_price"), max_price.get("regular_price")):
        if isinstance(bucket, dict) and bucket.get("value") is not None:
            try:
                return round(float(bucket["value"]), 2)
            except (TypeError, ValueError):
                continue
    return 0.0


def _terminalx_product_url(product: dict, sku: str, domain: str = TERMINALX_DOMAIN) -> str:
    host = str(domain or TERMINALX_DOMAIN).strip().lower()
    base_host = TERMINALX_DOMAIN if host == "terminalx.com" else host
    raw_url = str((product or {}).get("url_key") or (product or {}).get("url") or "").strip()
    if raw_url.startswith("http://") or raw_url.startswith("https://"):
        return raw_url
    path = raw_url.lstrip("/") if raw_url else urllib.parse.quote(str(sku or "").strip().lower())
    color_idx = (product or {}).get("defaultColorValueIndex")
    suffix = (f"?color={urllib.parse.quote(str(color_idx).strip())}"
              if color_idx is not None and str(color_idx).strip() and "?" not in path else "")
    return f"https://{base_host}/{path}{suffix}"


def _terminalx_sizes(product: dict) -> List[str]:
    options = product.get("configurable_options") if isinstance(product.get("configurable_options"), list) else []
    size_opt = next((opt for opt in options if str(opt.get("attribute_code") or "").lower() == "size"), None)
    if not size_opt or not isinstance(size_opt.get("values"), list):
        return []
    sizes: List[str] = []
    for val in size_opt["values"]:
        label = _clean_text(str(val.get("label") or val.get("store_label") or val.get("default_label") or ""))
        if label and label not in sizes:
            sizes.append(label)
    return sizes


def _terminalx_colours(product: dict, title: str = "") -> tuple:
    raw_names: List[str] = []

    def add_name(value) -> None:
        text = _clean_text(str(value or ""))
        if text and text not in raw_names:
            raw_names.append(text)

    tx_labels = (product or {}).get("tx_labels") or {}
    if tx_labels.get("color_group"):
        add_name(tx_labels["color_group"])
    options = product.get("configurable_options") if isinstance(product.get("configurable_options"), list) else []
    color_opt = next((opt for opt in options if str(opt.get("attribute_code") or "").lower() == "color"), None)
    for val in (color_opt.get("values") or [] if color_opt else []):
        add_name(val.get("store_label") or val.get("label") or val.get("default_label") or "")

    named_map = {name.lower(): hex_val for name, hex_val in colors.NAMED}
    swatches: List[dict] = []
    seen_hex = set()
    for name in raw_names:
        mapped = _HEBREW_COLOURS.get(name, name)
        hex_val = named_map.get(mapped.lower())
        if hex_val and hex_val.lower() not in seen_hex:
            seen_hex.add(hex_val.lower())
            swatches.append({"hex": hex_val, "name": mapped})
    for swatch in _colour_from_text(title, " ".join(raw_names)):
        hex_val = str(swatch.get("hex") or "").lower()
        if hex_val and hex_val not in seen_hex:
            seen_hex.add(hex_val)
            swatches.append(swatch)
    return raw_names[:3], swatches[:3]


def _terminalx_result(product: dict, entry: dict, domain: str = TERMINALX_DOMAIN) -> Optional[dict]:
    sku = str((product or {}).get("sku") or "").strip()
    if not sku:
        return None
    host = str(domain or (entry or {}).get("domain") or TERMINALX_DOMAIN).strip().lower()
    normalized_domain = TERMINALX_DOMAIN if host == "terminalx.com" else host
    tx_labels = product.get("tx_labels") or {}
    brand = _clean_text(str(tx_labels.get("brand") or (product.get("brand_url") or {}).get("name") or ""))
    variants = product.get("variants") if isinstance(product.get("variants"), list) else []
    first_var = (variants[0].get("product") or {}) if variants and isinstance(variants[0], dict) else {}
    parent_prod = ((first_var.get("parent_product") or {}).get("product") or {})
    raw_title = _clean_text(str(
        product.get("name")
        or parent_prod.get("name")
        or first_var.get("name")
        or (product.get("image") or {}).get("label")
        or (product.get("small_image") or {}).get("label")
        or ""
    )) or sku
    title = f"{raw_title} - {brand}" if brand and brand.lower() not in raw_title.lower() else raw_title
    price = _terminalx_price(product)
    min_final = ((product.get("price_range") or {}).get("minimum_price") or {}).get("final_price") or {}
    currency = str(min_final.get("currency") or (entry or {}).get("currency") or "ILS").upper()
    remote = _terminalx_image(product)
    div_label = _clean_text(str(tx_labels.get("div") or ""))
    div_top_label = _clean_text(str(tx_labels.get("div_top") or ""))
    category_names = [_clean_text(str(c.get("name") or "")) for c in (product.get("categories") or [])
                      if isinstance(c, dict) and c.get("name")]
    description = _clean_text(str(
        (product.get("description") or {}).get("html")
        or ((product.get("blocks") or {}).get("description") or {}).get("content")
        or (first_var.get("description") or {}).get("html")
        or title
    ))
    colour_names, swatches = _terminalx_colours(product, title)
    tags = [_clean_text(str(t)) for t in (brand, div_top_label, div_label, tx_labels.get("color_group"))
            if _clean_text(str(t or ""))]

    return {
        "id": f"{normalized_domain}:{sku}",
        "handle": sku,
        "domain": normalized_domain,
        "vendor": (entry or {}).get("name") or "Terminal X",
        "title": title,
        "price": price,
        "currency": currency,
        "url": _terminalx_product_url(product, sku, normalized_domain),
        "image": image_url(remote),
        "remote_image": remote,
        "category": _infer_category(title, div_label, " ".join(category_names)),
        "product_type": div_label,
        "sizes": _terminalx_sizes(product),
        "colour_names": colour_names,
        "colors": swatches,
        "tags": tags[:16],
        "description": description[:700],
    }


def _terminalx_catalog_fetch(query: str) -> List[dict]:
    url = f"https://{TERMINALX_DOMAIN}/catalogsearch/result/"
    response = _get(url, attempts=2, params={"q": str(query or "").strip()},
                    headers=_TERMINALX_HEADERS, timeout=22)
    if response.status_code != 200:
        return []
    return _extract_terminalx_items(response.text or "")


def _terminalx_search(entry: dict, query: str, limit: int = 10, gender: str = "neutral") -> List[dict]:
    max_items = max(1, min(int(limit or 10), 24))
    queries: List[str] = []
    if (entry or {}).get("lang") == "he" or not re.search(r"[א-ת]", str(query or "")):
        full, primary = _hebrew_query(query)
        if full:
            queries.append(full)
        if primary and primary != full:
            queries.append(primary)
    original = (query or "").strip()
    if original and original not in queries:
        queries.append(original)
    if not queries:
        return []

    results: List[dict] = []
    seen = set()
    for candidate in queries:
        if len(results) >= max_items:
            break
        try:
            products = _terminalx_catalog_fetch(candidate)
        except Exception:
            products = []
        for product in products:
            if not _terminalx_matches_gender(product, gender):
                continue
            if str(product.get("stock_status2") or "").upper() == "OUT_OF_STOCK":
                continue
            item = _terminalx_result(product, entry, (entry or {}).get("domain") or TERMINALX_DOMAIN)
            if not item or not item["price"] or not item["remote_image"] or item["id"] in seen:
                continue
            seen.add(item["id"])
            results.append(item)
            if len(results) >= max_items:
                break
    return results


def _terminalx_sku(ref: str) -> str:
    text = str(ref or "").strip()
    if not text:
        return ""
    if text.startswith("http://") or text.startswith("https://"):
        parsed = urllib.parse.urlparse(text)
        segments = [seg for seg in parsed.path.split("/") if seg]
        last = re.sub(r"\.html$", "", segments[-1], flags=re.I) if segments else ""
        if last and len(last) >= 4 and re.fullmatch(r"[a-z0-9_-]*\d[a-z0-9_-]*", last, re.I):
            return last.upper()
        return ""
    clean = re.sub(r"\.html$", "", text.split("?")[0].strip("/"), flags=re.I)
    if clean and len(clean) >= 4 and re.fullmatch(r"[a-z0-9_-]*\d[a-z0-9_-]*", clean, re.I):
        return clean.upper()
    return ""


def _fetch_terminalx(domain: str, handle: str, ref: str = "", entry: Optional[dict] = None) -> dict:
    sku = _terminalx_sku(handle) or _terminalx_sku(ref) or str(handle or "").strip().upper()
    if not sku:
        raise ValueError("That link is not a Terminal X product page.")
    target_url = (ref if (ref.startswith("http://") or ref.startswith("https://")) and _is_terminalx(ref)
                  else f"https://{TERMINALX_DOMAIN}/{urllib.parse.quote(sku.lower())}")
    product = None
    try:
        response = _get(target_url, attempts=2, headers=_TERMINALX_HEADERS, timeout=22)
        if response.status_code == 200:
            product = _extract_terminalx_product(response.text or "")
    except Exception:
        product = None

    if not product:
        try:
            items = _terminalx_catalog_fetch(sku)
            product = next((it for it in items if str(it.get("sku") or "").upper() == sku), None) or (
                items[0] if items else None
            )
        except Exception:
            product = None

    if not product:
        raise ValueError("Terminal X did not return this product. Check the link or try again.")

    matched = entry or _infer_vendor(TERMINALX_DOMAIN, ref)
    base = _terminalx_result(product, matched, TERMINALX_DOMAIN)
    if not base:
        raise ValueError("Terminal X did not return this product. Check the link or try again.")
    local = ensure_cached_image(base["remote_image"]) if base.get("remote_image") else None
    materials = _infer_materials(base["title"], str(product.get("fabric") or ""),
                                 base.get("description", ""), " ".join(base.get("tags") or []))
    item = dict(base)
    if local:
        item["image"] = f"/media/{local}"
    item["material"] = materials
    item["added_at"] = int(time.time())
    item.update(_material_flags(materials))
    return item


CATEGORY_RULES = [
    ("dress", ("dress", "gown", "frock")),
    ("top", ("top", "blouse", "shirt", "tee", "t-shirt", "cami", "corset", "bodysuit",
             "knit", "jumper", "sweater", "cardigan", "halter", "tank", "polo")),
    ("bottom", ("jeans", "trouser", "pants", "skirt", "shorts", "legging", "culotte")),
    ("outerwear", ("jacket", "coat", "blazer", "parka", "trench", "bomber", "shacket")),
    ("shoes", ("shoe", "boot", "sneaker", "heel", "loafer", "sandal", "mule", "flat")),
    ("bag", ("bag", "tote", "clutch", "purse", "backpack", "shoulder bag")),
    ("accessory", ("belt", "scarf", "hat", "cap", "jewel", "necklace", "earring",
                   "ring", "sunglass", "glove", "hair", "tie")),
]

MATERIALS = [
    ("satin", "Satin"), ("silk", "Silk"), ("sequin", "Sequin"), ("lace", "Lace"),
    ("leather", "Leather"), ("suede", "Suede"), ("denim", "Denim"), ("linen", "Linen"),
    ("chiffon", "Chiffon"), ("velvet", "Velvet"), ("mesh", "Mesh"), ("tulle", "Tulle"),
    ("tweed", "Tweed"), ("corduroy", "Corduroy"), ("wool", "Wool"), ("cashmere", "Cashmere"),
    ("knit", "Knit"), ("crochet", "Crochet"), ("cotton", "Cotton"), ("polyester", "Polyester"),
    ("viscose", "Viscose"), ("rayon", "Rayon"), ("nylon", "Nylon"), ("jersey", "Jersey"),
    ("organza", "Organza"), ("metallic", "Metallic"), ("rubber", "Rubber"),
]

SHEEN_MATERIALS = {"Satin", "Silk", "Sequin", "Leather", "Metallic", "Patent", "Organza"}
MATTE_MATERIALS = {"Cotton", "Knit", "Wool", "Denim", "Linen", "Tweed", "Corduroy",
                   "Jersey", "Cashmere", "Crochet"}


VERIFIED_IMAGE_CDN_HOSTS = {
    "cdn.shopify.com",
    "cdn.shopifycdn.net",
    "s7d2.scene7.com",
    "aeo.scene7.com",
}

VERIFIED_IMAGE_CDN_SUFFIXES = {
    "ltwebstatic.com",
    "sheincdn.com",
    "shein.com",
    "zara.net",
    "zara.com",
    "hm.com",
    "terminalx.com",
    "ae.com",
}

_DISALLOWED_CUSTOM_SUFFIXES = {
    "co.il", "org.il", "net.il", "ac.il", "gov.il",
    "co.uk", "org.uk", "ac.uk", "gov.uk",
    "com.au", "net.au", "org.au", "com.br", "co.jp", "co.nz", "com.sg",
}

ALLOWED_IMAGE_MIME_TYPES = {
    "image/jpeg",
    "image/jpg",
    "image/png",
    "image/webp",
    "image/avif",
    "image/gif",
}

_CGNAT_NET = ipaddress.ip_network("100.64.0.0/10")
_MAX_IMAGE_REDIRECTS = 3


def _normalize_allowed_domain(value: str) -> str:
    text = str(value or "").strip().lower()
    text = re.sub(r"^https?://", "", text).split("/", 1)[0]
    text = re.sub(r":\d+$", "", text).rstrip(".")
    return re.sub(r"^www2?\.", "", text)


_BUILTIN_STORE_DOMAINS = {
    _normalize_allowed_domain(s.get("domain", ""))
    for country in store.COUNTRIES.values()
    for s in country.get("stores", [])
    if _normalize_allowed_domain(s.get("domain", ""))
}


def _is_ip_literal_host(host: str) -> bool:
    if not host:
        return True
    if host.startswith("[") or ":" in host:
        return True
    labels = host.split(".")
    if all(re.fullmatch(r"(?:0x[0-9a-f]+|\d+)", part, re.IGNORECASE) for part in labels):
        return True
    if re.fullmatch(r"\d+", labels[-1]):
        return True
    try:
        ipaddress.ip_address(host)
        return True
    except ValueError:
        return False


def _is_safe_public_hostname(host: str) -> bool:
    if not host or len(host) > 253 or "." not in host:
        return False
    if _is_ip_literal_host(host):
        return False
    if host == "localhost" or host.endswith((
        ".localhost", ".local", ".internal", ".localdomain",
        ".arpa", ".home", ".lan", ".corp", ".intranet",
    )):
        return False
    if not re.fullmatch(
        r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+",
        host,
    ):
        return False
    tld = host.rsplit(".", 1)[-1]
    return bool(re.fullmatch(r"(?:[a-z]{2,}|xn--[a-z0-9-]+)", tld))


def _matches_domain_suffix(host: str, suffix: str) -> bool:
    return host == suffix or host.endswith("." + suffix)


def _is_allowed_image_host(host: str, extra_domains: Optional[Iterable[str]] = None) -> bool:
    clean = str(host or "").strip().lower().rstrip(".")
    if not _is_safe_public_hostname(clean):
        return False
    if clean in VERIFIED_IMAGE_CDN_HOSTS:
        return True
    for suffix in VERIFIED_IMAGE_CDN_SUFFIXES:
        if _matches_domain_suffix(clean, suffix):
            return True
    for domain in _BUILTIN_STORE_DOMAINS:
        if _matches_domain_suffix(clean, domain):
            return True
    candidates = list(extra_domains) if extra_domains is not None else [
        v.get("domain", "") for v in store.load_vendors()
    ]
    for raw_extra in candidates:
        extra = _normalize_allowed_domain(raw_extra)
        if not extra or extra in _DISALLOWED_CUSTOM_SUFFIXES or not _is_safe_public_hostname(extra):
            continue
        if _matches_domain_suffix(clean, extra):
            return True
    return False


def _is_blocked_ip(ip) -> bool:
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        if _is_blocked_ip(ip.ipv4_mapped):
            return True
    if isinstance(ip, ipaddress.IPv4Address) and ip in _CGNAT_NET:
        return True
    return bool(
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_reserved
        or ip.is_multicast
        or ip.is_unspecified
    )


def _normalize_allowed_image_mime(raw: str) -> str:
    mime = str(raw or "").split(";", 1)[0].strip().lower()
    if not mime or mime not in ALLOWED_IMAGE_MIME_TYPES:
        return ""
    return "image/jpeg" if mime == "image/jpg" else mime


def _assert_public_url(url: str, extra_domains: Optional[Iterable[str]] = None) -> None:
    raw = str(url or "").strip()
    if not raw or len(raw) > 4096 or any(ord(ch) < 32 or ord(ch) == 127 for ch in raw):
        raise ValueError("Invalid image URL.")
    if re.match(r"^[a-z][a-z0-9+.-]*://[^/?#]*@", raw, re.IGNORECASE):
        raise ValueError("Credentials are not allowed in image URLs.")
    parsed = urllib.parse.urlparse(raw)
    if parsed.scheme not in ("http", "https"):
        raise ValueError("Only http(s) images can be fetched.")
    if parsed.username or parsed.password:
        raise ValueError("Credentials are not allowed in image URLs.")
    try:
        port = parsed.port
    except ValueError as exc:
        raise ValueError("Invalid image URL.") from exc
    if port not in (None, 80, 443):
        raise ValueError("Refusing to fetch images from a non-standard port.")
    raw_host = (parsed.hostname or "").lower()
    if raw_host.endswith(".."):
        raise ValueError("Invalid image host.")
    host = raw_host[:-1] if raw_host.endswith(".") else raw_host
    if not _is_safe_public_hostname(host):
        raise ValueError("Refusing to fetch images from a private or raw IP address.")
    if not _is_allowed_image_host(host, extra_domains=extra_domains):
        raise ValueError("Image host is not in the allowed store list.")
    try:
        infos = socket.getaddrinfo(host, None)
    except socket.gaierror as exc:
        raise ValueError("Image host could not be resolved.") from exc
    for info in infos:
        address = info[4][0]
        try:
            ip = ipaddress.ip_address(address)
        except ValueError:
            continue
        if _is_blocked_ip(ip):
            raise ValueError("Refusing to fetch images from a private address.")


assert_public_image_url = _assert_public_url


def _clean_text(value: str) -> str:
    text = re.sub(r"<[^>]+>", " ", value or "")
    return re.sub(r"\s+", " ", html.unescape(text)).strip()


def _tag_list(value) -> List[str]:
    """Shopify sends tags as a comma string in product.json and a list in suggest.json."""
    if isinstance(value, str):
        return [tag.strip() for tag in value.split(",") if tag.strip()]
    if isinstance(value, (list, tuple)):
        return [str(tag).strip() for tag in value if str(tag).strip()]
    return []


COLOUR_ALIASES = {
    "gray": "Grey", "grey": "Grey", "ivory": "Ivory", "cream": "Cream",
    "off-white": "Ivory", "offwhite": "Ivory", "golden": "Gold", "burgundy": "Burgundy",
    "wine": "Burgundy", "khaki": "Khaki", "beige": "Sand", "nude": "Sand",
    "ecru": "Cream", "charcoal": "Charcoal", "silver": "Silver", "gold": "Gold",
}


def _colour_from_text(*parts: str) -> List[dict]:
    haystack = " ".join(part for part in parts if part).lower()
    found: List[dict] = []
    seen = set()

    def add(name: str, hex_value: str) -> None:
        if name in seen:
            return
        seen.add(name)
        found.append({"hex": hex_value, "name": name})

    for alias, canonical in COLOUR_ALIASES.items():
        if re.search(rf"\b{re.escape(alias)}\b", haystack):
            hex_value = dict(colors.NAMED).get(canonical)
            if hex_value:
                add(canonical, hex_value)

    for name, hex_value in sorted(colors.NAMED, key=lambda entry: -len(entry[0])):
        if re.search(rf"\b{re.escape(name.lower())}s?\b", haystack):
            add(name, hex_value)
        if len(found) >= 3:
            break
    return found[:2]


def _domain_vendor(domain: str) -> str:
    for vendor in store.load_vendors():
        if vendor["domain"] == domain:
            return vendor["name"]
    return domain.replace("www.", "").split(".")[0].capitalize()


HEBREW_CATEGORY_RULES = [
    ("dress", ("שמלה", "שמלת", "שמלות")),
    ("top", ("חולצה", "חולצת", "חולצות", "טופ", "גופייה", "גופיית", "גופיה", "גופית",
             "סריג", "סוודר", "קרדיגן", "טישרט", "טי שירט", "קפוצ'ון", "סווטשירט",
             "בודי", "בגד גוף", "קורסט", "מחוך", "פולו")),
    ("bottom", ("מכנסיים", "מכנסי", "מכנס", "ג'ינס", "חצאית", "שורט", "טייץ")),
    ("outerwear", ("ג'קט", "ז'קט", "מעיל", "בלייזר", "טרנץ", "אפודה", "ווסט", "פוך")),
    ("shoes", ("נעליים", "נעלי", "נעל", "סנדל", "מגף", "מגפי", "מגפיים", "מגפונים",
               "סניקרס", "עקב", "מוקסינ", "בלרינ", "כפכפ")),
    ("bag", ("תיק", "קלאץ'", "ארנק")),
    ("accessory", ("חגורה", "חגורת", "צעיף", "כובע", "שרשרת", "עגילים", "עגיל",
                   "טבעת", "צמיד", "משקפי", "שעון", "כפפות", "תכשיט")),
]


def _infer_category(*parts: str) -> str:
    # Walk the fields in priority order (title, product type, then tags) so a
    # tag like "Shop All Tops" cannot relabel a skirt.
    for part in parts:
        haystack = (part or "").lower()
        if not haystack:
            continue
        for category, words in CATEGORY_RULES:
            # Allow a trailing "s" so product types like "Shoes" and "Boots"
            # match the singular keywords above.
            if any(re.search(rf"\b{re.escape(word)}(?:s|es)?\b", haystack) for word in words):
                return category
        for category, words in HEBREW_CATEGORY_RULES:
            if any(word in haystack for word in words):
                return category
    return "other"


def _infer_materials(*parts: str) -> List[str]:
    haystack = " ".join(p for p in parts if p).lower()
    found = [label for needle, label in MATERIALS if needle in haystack]
    seen, unique = set(), []
    for label in found:
        if label not in seen:
            seen.add(label)
            unique.append(label)
    return unique[:5]


def _material_flags(materials: Iterable[str]) -> dict:
    labels = set(materials or [])
    return {
        "sheen": bool(labels & SHEEN_MATERIALS),
        "matte": bool(labels & MATTE_MATERIALS),
    }


def _colour_from_tags(tags: Iterable[str]) -> List[dict]:
    found = []
    for tag in tags or []:
        text = str(tag)
        if text.lower().startswith("color_"):
            raw = text.split("_", 1)[1].replace("-", " ").replace("_", " ").strip()
            if not raw:
                continue
            name = raw.title()
            hex_lookup = {name.lower(): hex_value for name, hex_value in colors.NAMED}
            hex_value = hex_lookup.get(name.lower())
            if not hex_value:
                for named, named_hex in colors.NAMED:
                    if named.lower() in name.lower():
                        hex_value = named_hex
                        name = named
                        break
            if hex_value:
                found.append({"hex": hex_value, "name": name})
    return found[:3]


def _media_path(url: str) -> str:
    digest = hashlib.sha256(url.encode("utf-8")).hexdigest()[:28]
    return os.path.join(store.MEDIA_DIR, f"{digest}.jpg")


def ensure_cached_image(url: str) -> Optional[str]:
    """Download and normalise an image; return the local filename."""
    if not url:
        return None
    try:
        _assert_public_url(url)
    except Exception:
        return None
    store.ensure_dirs()
    path = _media_path(url)
    if os.path.exists(path) and os.path.getsize(path) > 512:
        return os.path.basename(path)
    try:
        current_url = url
        response = None
        for hop in range(_MAX_IMAGE_REDIRECTS + 1):
            response = _session.get(current_url, timeout=25, stream=True, allow_redirects=False)
            if 300 <= response.status_code < 400:
                if hop >= _MAX_IMAGE_REDIRECTS:
                    return None
                location = response.headers.get("Location", "")
                if not location:
                    return None
                next_url = urllib.parse.urljoin(current_url, location)
                _assert_public_url(next_url)
                current_url = next_url
                continue
            break
        if response is None:
            return None
        response.raise_for_status()
        declared = _normalize_allowed_image_mime(response.headers.get("Content-Type", ""))
        if not declared:
            return None
        chunks, total = [], 0
        for chunk in response.iter_content(64 * 1024):
            total += len(chunk)
            if total > MAX_IMAGE_BYTES:
                return None
            chunks.append(chunk)
        data = b"".join(chunks)
        image = Image.open(io.BytesIO(data))
        if image.mode in ("RGBA", "LA", "P"):
            background = Image.new("RGB", image.size, (247, 245, 242))
            converted = image.convert("RGBA")
            background.paste(converted, mask=converted.split()[-1])
            image = background
        else:
            image = image.convert("RGB")
        image.thumbnail((1400, 1800), Image.LANCZOS)
        image.save(path, "JPEG", quality=86, optimize=True)
        return os.path.basename(path)
    except Exception:
        return None


def extract_palette_for(url: str) -> List[dict]:
    filename = ensure_cached_image(url)
    if not filename:
        return []
    try:
        with Image.open(os.path.join(store.MEDIA_DIR, filename)) as image:
            return colors.extract_palette(image)
    except Exception:
        return []


def image_url(remote: str) -> str:
    value = str(remote or "").strip()
    if not value:
        return ""
    if value.startswith("//"):
        value = "https:" + value
    return "/api/image?u=" + urllib.parse.quote(value, safe="")


def _infer_vendor(domain: str, ref: str = "") -> dict:
    """Fallback entry when a pasted link belongs to a shop outside the active list."""
    value = (domain or "").lower()
    value = value[4:] if value.startswith("www.") else value
    if _is_shein(value):
        sub = value.split(".")[0]
        currency = {"il": "ILS", "us": "USD", "uk": "GBP", "eu": "EUR"}.get(sub, "USD")
        return {"name": "SHEIN", "domain": value, "currency": currency, "platform": "shein"}
    if _is_hm(value):
        us = "/en_us/" in str(ref or "").lower()
        return {
            "name": "H&M US" if us else "H&M Israel",
            "domain": value,
            "currency": "USD" if us else "ILS",
            "platform": "hm",
            "market": "hw_us" if us else "hw_il",
            "locale": "en_US" if us else "",
        }
    if _is_terminalx(value):
        return {
            "name": "Terminal X",
            "domain": TERMINALX_DOMAIN,
            "currency": "ILS",
            "platform": "terminalx",
            "lang": "he",
        }
    return {
        "name": _domain_vendor(value),
        "domain": value,
        "currency": "USD",
        "platform": "shopify",
    }


def _vendor_for_domain(domain: str, entry: Optional[dict] = None) -> dict:
    if entry:
        return entry
    domain = (domain or "").lower().replace("www.", "")
    for vendor in store.load_vendors():
        if str(vendor.get("domain") or "").lower().replace("www.", "") == domain:
            return vendor
    return _infer_vendor(domain)


def _vendor_matches(entry: dict, wanted: str) -> bool:
    """Accept a store name or any sensible domain form.

    The UI sends the exact connected domain (``il.shein.com``), but the stylist
    agent often says ``shein.com``. Treat bare parent domains and ``www.`` as
    the same shop.
    """
    wanted = (wanted or "").strip().lower()
    if not wanted:
        return True
    domain = str(entry.get("domain") or "").strip().lower()
    name = str(entry.get("name") or "").strip().lower()
    if wanted == name:
        return True
    # "H&M" should find "H&M Israel" / "H&M US" (the active country decides which).
    if "." not in wanted and (name.startswith(wanted + " ") or wanted.startswith(name + " ")):
        return True
    wanted = wanted.removeprefix("www.")
    domain = domain.removeprefix("www.")
    if wanted == domain:
        return True
    # "shein.com" should match "il.shein.com" and vice versa.
    return domain.endswith("." + wanted) or wanted.endswith("." + domain)


def _price_in(price: float, currency: str, target: str) -> float:
    try:
        return money.convert(float(price or 0), currency or "USD", target or "USD")
    except Exception:
        return float(price or 0)


# English → Hebrew fashion terms. The stylist searches in English, while
# Israeli shops (Terminal X, Fox, Renuar, Adika, …) title their products in
# Hebrew, so search terms are mapped before hitting the storefront search page.
HEBREW_PHRASES = {
    "mini dress": "שמלת מיני",
    "midi dress": "שמלת מידי",
    "maxi dress": "שמלת מקסי",
    "slip dress": "שמלת סליפ",
    "wrap dress": "שמלת מעטפת",
    "cocktail dress": "שמלת ערב",
    "evening dress": "שמלת ערב",
    "summer dress": "שמלת קיץ",
    "crop top": "טופ קרופ",
    "tank top": "גופייה",
    "tube top": "סטרפלס",
    "halter top": "טופ האלטר",
    "leather jacket": "ג'קט עור",
    "denim jacket": "ג'קט ג'ינס",
    "trench coat": "מעיל טרנץ'",
    "wide leg": "רחב",
    "high waist": "גזרה גבוהה",
    "high waisted": "גזרה גבוהה",
    "straight leg": "ישר",
    "cargo pants": "מכנסי קרגו",
    "linen pants": "מכנסי פשתן",
    "tailored pants": "מכנסיים מחויטים",
    "shoulder bag": "תיק כתף",
    "crossbody bag": "תיק צד",
    "tote bag": "תיק טוט",
    "mini bag": "תיק מיני",
    "ankle boots": "מגפונים",
    "chelsea boots": "מגפוני צ'לסי",
    "combat boots": "מגפי שרוכים",
    "knee boots": "מגפיים גבוהים",
    "platform sandals": "סנדלי פלטפורמה",
    "heeled sandals": "סנדלי עקב",
    "flat sandals": "סנדלים שטוחים",
    "flip flops": "כפכפים",
    "button down": "מכופתרת",
    "button up": "מכופתרת",
    "off shoulder": "כתפיים חשופות",
}

HEBREW_GLOSSARY = {
    "dress": "שמלה", "dresses": "שמלה", "gown": "שמלה", "skirt": "חצאית", "skirts": "חצאית",
    "pants": "מכנסיים", "trousers": "מכנסיים", "jeans": "ג'ינס", "denim": "ג'ינס",
    "shorts": "שורטים", "leggings": "טייץ", "cargo": "קרגו", "chinos": "צ'ינו",
    "joggers": "ג'וגר", "sweatpants": "טרנינג", "culottes": "קולוט", "palazzo": "פלאצו",
    "top": "חולצה", "tops": "חולצה", "shirt": "חולצה", "shirts": "חולצה", "blouse": "חולצה",
    "tee": "טישרט", "tshirt": "טישרט", "tank": "גופייה", "cami": "גופייה", "camisole": "גופייה",
    "bralette": "ברלט", "polo": "פולו", "crop": "קרופ", "tunic": "טוניקה",
    "sweatshirt": "סווטשירט", "hoodie": "קפוצ'ון", "sweater": "סריג", "sweaters": "סריג",
    "jumper": "סריג", "pullover": "סוודר", "knit": "סריג", "knitwear": "סריג",
    "cardigan": "קרדיגן", "cardigans": "קרדיגן", "jacket": "ג'קט", "jackets": "ג'קט",
    "coat": "מעיל", "coats": "מעיל", "overcoat": "מעיל", "blazer": "בלייזר", "blazers": "בלייזר",
    "trench": "טרנץ'", "puffer": "פוך", "vest": "אפודה", "gilet": "אפודה", "kimono": "קימונו",
    "shacket": "שקט", "bomber": "בומבר", "parka": "פרקה", "windbreaker": "מעיל רוח",
    "bodysuit": "בודי", "bodysuits": "בודי", "corset": "קורסט", "jumpsuit": "אוברול",
    "romper": "אוברול", "playsuit": "אוברול", "pajamas": "פיג'מה", "pyjamas": "פיג'מה",
    "swimsuit": "בגד ים", "bikini": "ביקיני",
    "boots": "מגפיים", "boot": "מגפיים", "shoes": "נעליים", "shoe": "נעליים",
    "sneakers": "סניקרס", "sneaker": "סניקרס", "trainers": "סניקרס",
    "sandals": "סנדלים", "sandal": "סנדלים", "heels": "עקבים", "heel": "עקבים",
    "pumps": "עקבים", "stiletto": "עקבים", "stilettos": "עקבים", "wedge": "פלטפורמה",
    "wedges": "פלטפורמה", "platform": "פלטפורמה", "loafers": "מוקסינים", "loafer": "מוקסינים",
    "flats": "בלרינות", "flat": "בלרינות", "ballerinas": "בלרינות",
    "mules": "כפכפים", "mule": "כפכפים", "slides": "כפכפים", "slippers": "כפכפים",
    "espadrilles": "אספדריל",
    "bag": "תיק", "bags": "תיק", "handbag": "תיק", "handbags": "תיק", "purse": "תיק",
    "tote": "תיק טוט", "crossbody": "תיק צד", "satchel": "תיק", "clutch": "קלאץ'",
    "pouch": "קלאץ'", "backpack": "תיק גב", "wallet": "ארנק",
    "belt": "חגורה", "belts": "חגורה", "scarf": "צעיף", "hat": "כובע", "cap": "כובע",
    "beanie": "כובע", "beret": "ברט", "jewelry": "תכשיטים", "jewellery": "תכשיטים",
    "necklace": "שרשרת", "necklaces": "שרשרת", "earrings": "עגילים", "earring": "עגילים",
    "ring": "טבעת", "rings": "טבעת", "bracelet": "צמיד", "bracelets": "צמיד",
    "choker": "צ'וקר", "anklet": "צמיד רגל", "sunglasses": "משקפי שמש",
    "sunglass": "משקפי שמש", "glasses": "משקפי שמש", "watch": "שעון", "gloves": "כפפות",
    "socks": "גרביים", "tights": "גרביונים", "lingerie": "הלבשה תחתונה", "bra": "חזייה",
    "black": "שחור", "white": "לבן", "red": "אדום", "blue": "כחול", "green": "ירוק",
    "pink": "ורוד", "beige": "בז'", "brown": "חום", "cream": "קרם", "ivory": "שמנת",
    "ecru": "שמנת", "grey": "אפור", "gray": "אפור", "yellow": "צהוב", "purple": "סגול",
    "orange": "כתום", "navy": "נייבי", "gold": "זהב", "silver": "כסף",
    "burgundy": "בורדו", "maroon": "בורדו", "olive": "זית", "khaki": "חאקי",
    "camel": "קאמל", "taupe": "טאופ", "tan": "חום", "chocolate": "חום",
    "lilac": "לילך", "lavender": "סגול", "mint": "מנטה", "coral": "קורל",
    "turquoise": "טורקיז", "nude": "ניוד",
    "midi": "מידי", "maxi": "מקסי", "mini": "מיני", "long": "ארוך", "short": "קצר",
    "floral": "פרחוני", "striped": "פסים", "stripes": "פסים", "oversized": "אוברסייז",
    "cropped": "קרופ", "tailored": "מחויט", "baggy": "באגי", "skinny": "סקיני",
    "flared": "מתרחב", "flare": "מתרחב", "relaxed": "רפוי", "basic": "בייסיק",
    "casual": "יומי", "elegant": "אלגנטי", "evening": "ערב", "cocktail": "ערב",
    "formal": "אלגנטי", "office": "מחויט", "work": "מחויט", "beach": "חוף",
    "resort": "קיץ", "winter": "חורף", "summer": "קיץ", "spring": "אביב",
    "autumn": "סתיו", "fall": "סתיו", "party": "מסיבה", "wedding": "חתונה",
    "cotton": "כותנה", "linen": "פשתן", "wool": "צמר", "satin": "סאטן", "silk": "משי",
    "velvet": "קטיפה", "lace": "תחרה", "leather": "עור", "suede": "זמש", "mesh": "רשת",
    "chiffon": "שיפון", "tweed": "טוויד", "corduroy": "קורדרוי", "cashmere": "קשמיר",
    "crochet": "קרושה", "jersey": "ג'רזי", "fleece": "פליז", "metallic": "מטאלי",
    "faux": "דמוי", "ribbed": "צלעות", "sequin": "ספארקל", "sequins": "ספארקל",
    "sparkly": "ספארקל", "glitter": "ספארקל", "wrap": "עטיפה", "pleated": "קפלים",
    "sleeveless": "ללא שרוולים", "turtleneck": "צווארון גולף", "halter": "האלטר",
    "strapless": "סטרפלס", "backless": "גב חשוף", "asymmetrical": "אסימטרי",
    "ruched": "כיווצים", "ruffle": "ולאן", "sheer": "שקוף", "printed": "מודפס",
    "polka": "נקודות", "checkered": "משובץ", "plaid": "משובץ", "leopard": "מנומר",
}

HEBREW_GARMENT_HINTS = {
    "שמלה", "חצאית", "מכנסיים", "ג'ינס", "שורטים", "טייץ", "חולצה", "טישרט",
    "גופייה", "סריג", "סוודר", "קרדיגן", "סווטשירט", "קפוצ'ון", "ג'קט", "מעיל",
    "בלייזר", "טרנץ'", "אפודה", "בודי", "קורסט", "אוברול", "פיג'מה", "מגפיים",
    "מגפונים", "נעליים", "סניקרס", "סנדלים", "עקבים", "מוקסינים", "בלרינות",
    "כפכפים", "תיק", "תיק טוט", "תיק צד", "תיק כתף", "קלאץ'", "תיק גב",
    "חגורה", "צעיף", "כובע", "תכשיטים", "שרשרת", "עגילים", "טבעת", "צמיד",
    "משקפי שמש", "שעון", "סטרפלס", "טרנינג",
}


# ---------- search quality helpers ----------

# Shops like Fox and Renuar mix women/men/kids/baby lines in one catalogue.
# The stylist dresses adults, so children's products are left out of search.
_KIDS_VENDOR_TOKENS = {
    "תינוקות", "תינוק", "ילדים", "ילד", "פעוטות", "פעוט", "בייבי", "בנות", "בנים",
    "minime", "baby", "babies", "kids", "kid", "children", "child", "girls", "girl",
    "boys", "boy", "toddler", "toddlers", "infant", "infants", "newborn", "newborns",
    "nb", "n.b",
}


def _is_kids_vendor(vendor) -> bool:
    tokens = [t for t in re.split(r"[^a-zא-ת0-9.]+", str(vendor or "").lower()) if t]
    return any(token in _KIDS_VENDOR_TOKENS for token in tokens)


def _is_kids_product(product: dict) -> bool:
    return _is_kids_vendor((product or {}).get("vendor"))


def _is_hm_kids(product: dict) -> bool:
    """H&M category codes: ladies_dresses_flared, kids_girls_clothing_dresses_party."""
    code = str((product or {}).get("mainCatCode") or "").lower()
    return bool(re.search(r"(^|_)(kids|baby|children)(_|$)", code))


# Fox's storefront search cards carry the department in the image alt text,
# e.g. alt="FOX תינוקות בנות אחר שמלה ..." vs "FOX נשים חולצה ...".
_KIDS_CARD_PREFIXES = (
    "תינוקות בנים", "תינוקות בנות", "ילדים יוניסקס", "ילדים", "תינוקות",
    "בנות", "בנים", "N.B בנות", "N.B בנים", "N.B", "NB", "MINIME",
)


def _is_kids_card_alt(alt: str) -> bool:
    text = (alt or "").strip()
    if not text.startswith("FOX "):
        return False
    rest = text[4:]
    return any(rest == prefix or rest.startswith(prefix + " ") for prefix in _KIDS_CARD_PREFIXES)


def _department_params(entry: dict, gender: str = "neutral") -> dict:
    department = (entry or {}).get("department")
    if not isinstance(department, dict) or not department.get("filter"):
        return {}
    raw = str(gender or "neutral").strip().lower()
    key = "female" if raw in ("women", "woman") else ("male" if raw in ("men", "man") else raw)
    value = (department.get(key) or department.get("neutral")
             or department.get("female") or department.get("default"))
    return {department["filter"]: str(value)} if value else {}


_QUERY_STOPWORDS = {
    "a", "an", "the", "and", "or", "for", "with", "of", "to", "in", "on", "under",
    "over", "my", "me", "some", "any", "new", "look", "outfit", "outfits", "style",
}
_HEBREW_TO_ENGLISH = {}
for _english, _hebrew in HEBREW_GLOSSARY.items():
    _HEBREW_TO_ENGLISH.setdefault(_hebrew, _english)
del _english, _hebrew


def _query_tokens(query: str) -> List[List[str]]:
    """Expand each query word to the English/Hebrew forms a product title may use."""
    raw = [t for t in re.split(r"[^a-z0-9א-ת-]+", (query or "").lower()) if t]
    tokens: List[List[str]] = []
    seen = set()
    for token in raw:
        clean = token.replace("-", "")
        if len(clean) < 2 or clean in _QUERY_STOPWORDS or clean in seen:
            continue
        seen.add(clean)
        variants = [token, clean]
        hebrew = HEBREW_GLOSSARY.get(token) or HEBREW_GLOSSARY.get(clean)
        if hebrew:
            variants.append(hebrew)
        else:
            english = _HEBREW_TO_ENGLISH.get(token) or _HEBREW_TO_ENGLISH.get(clean)
            if english:
                variants.append(english)
        tokens.append(list(dict.fromkeys(v for v in variants if v)))
    return tokens


def _title_has_term(title: str, term: str) -> bool:
    text = str(title or "").lower()
    value = str(term or "").lower()
    if not value or not text:
        return False
    if value in text:
        return True
    # Hebrew words inflect (שמלה → שמלת/שמלות) and English ones pluralise
    # (dress → dresses); a one-letter stem covers both without matching short words.
    return len(value) >= 4 and value[:-1] in text


def _query_relevance(title: str, tokens: List[List[str]]) -> int:
    return sum(1 for variants in tokens if any(_title_has_term(title, v) for v in variants))


def _hebrew_query(query: str) -> tuple:
    tokens = [t for t in re.sub(r"[^a-z0-9\s-]", " ", (query or "").lower()).split() if t]
    mapped: List[str] = []
    singles: List[str] = []
    i = 0
    while i < len(tokens):
        if i + 1 < len(tokens):
            pair = f"{tokens[i]} {tokens[i + 1]}"
            phrase_hit = HEBREW_PHRASES.get(pair)
            if phrase_hit:
                if phrase_hit not in mapped:
                    mapped.append(phrase_hit)
                for tok in (tokens[i], tokens[i + 1]):
                    s = HEBREW_GLOSSARY.get(tok) or HEBREW_GLOSSARY.get(tok.replace("-", ""))
                    if s and s not in singles:
                        singles.append(s)
                i += 2
                continue
        token = tokens[i]
        hit = HEBREW_GLOSSARY.get(token) or HEBREW_GLOSSARY.get(token.replace("-", ""))
        if hit:
            if hit not in mapped:
                mapped.append(hit)
            if hit not in singles:
                singles.append(hit)
        i += 1
    if not mapped:
        return "", ""
    primary = (
        next((term for term in singles if term in HEBREW_GARMENT_HINTS), None)
        or next((term for term in mapped if term in HEBREW_GARMENT_HINTS), None)
        or (singles[0] if singles else mapped[0])
    )
    return " ".join(mapped), primary


def _parse_shopify_cards(page: str, max_cards: int = 20) -> List[tuple]:
    """Read (handle, alt) pairs from a storefront search results page."""
    cards: List[tuple] = []
    seen = set()

    def add(raw_handle: str, alt: str = "") -> None:
        if not raw_handle or len(cards) >= max_cards:
            return
        handle = urllib.parse.unquote(str(raw_handle)).strip()
        if not handle or handle in seen:
            return
        seen.add(handle)
        cards.append((handle, " ".join((alt or "").split())))

    # Fox theme: <div class="product-grid-item" data-product-block> cards.
    if "data-product-block" in page:
        for block in re.findall(r"data-product-block.*?(?=data-product-block|$)", page, re.S):
            if len(cards) >= max_cards:
                break
            link = re.search(r'href="(?:/(?:he|en|he-il|en-il))?/products/([^"?#]+)', block, re.I)
            if not link:
                continue
            image = re.search(r'<img[^>]*\balt="([^"]*)"', block, re.I)
            add(link.group(1), html.unescape(image.group(1)) if image else "")
        return cards

    # Renuar theme: <product-card handle="…"> custom element cards.
    if "<product-card" in page:
        for block in page.split("<product-card")[1:]:
            if len(cards) >= max_cards:
                break
            link = (re.search(r'\bhandle="([^"]+)"', block, re.I)
                    or re.search(r'href="(?:/(?:he|en|he-il|en-il))?/products/([^"?#]+)', block, re.I))
            if not link:
                continue
            image = re.search(r'<img[^>]*\balt="([^"]*)"', block, re.I)
            add(link.group(1), html.unescape(image.group(1)) if image else "")
        return cards

    # Any other theme: follow the product links in order.
    for raw in re.findall(r'href="(?:/(?:he|en|he-il|en-il))?/products/([^"?#]+)', page, re.I):
        if len(cards) >= max_cards:
            break
        add(raw)
    return cards


def _shopify_search_cards(entry: dict, query: str, max_cards: int = 20,
                          extra_params: Optional[dict] = None) -> List[tuple]:
    headers = {
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "he-IL,he;q=0.9,en;q=0.8" if entry.get("lang") == "he" else "en-US,en;q=0.9",
    }
    params = {"q": query, "type": "product"}
    if extra_params:
        params.update(extra_params)
    try:
        response = _get(
            f"https://{entry['domain']}/search",
            attempts=1,
            params=params,
            headers=headers,
            timeout=15,
        )
        if response.status_code != 200:
            return []
        page = response.text or ""
    except Exception:
        return []
    return _parse_shopify_cards(page, max_cards)


def _shopify_search_item(product: dict, entry: dict, domain: str) -> Optional[dict]:
    handle = str((product or {}).get("handle") or "").strip()
    if not handle:
        return None
    title = _clean_text(str(product.get("title") or "")) or handle
    tags = _tag_list(product.get("tags"))
    variants = product.get("variants") if isinstance(product.get("variants"), list) else []
    prices = []
    for variant in variants:
        try:
            value = float(variant.get("price") or 0)
        except (TypeError, ValueError, AttributeError):
            continue
        if value > 0:
            prices.append(value)
    if prices:
        price = min(prices)
    else:
        try:
            price = float(product.get("price") or 0)
        except (TypeError, ValueError):
            price = 0.0
    images = product.get("images") if isinstance(product.get("images"), list) else []
    remote = ""
    if images and isinstance(images[0], dict):
        remote = str(images[0].get("src") or "")
    if not remote:
        image = product.get("image")
        if isinstance(image, dict):
            remote = str(image.get("src") or image.get("url") or "")
    return {
        "id": f"{domain}:{handle}",
        "handle": handle,
        "domain": domain,
        "vendor": entry["name"],
        "title": title,
        "price": price,
        "currency": entry.get("currency", "USD"),
        "url": f"https://{domain}/products/{handle}",
        "image": image_url(remote),
        "remote_image": remote,
        "category": _infer_category(title, product.get("product_type") or "", " ".join(tags)),
        "tags": [str(tag) for tag in tags][:12],
    }


def _shopify_html_search(entry: dict, query: str, limit: int,
                         gender: str = "neutral") -> List[dict]:
    """Storefront search page → product cards → /products/<handle>.json.

    Some Shopify markets (Fox, Renuar in Israel) close /search/suggest.json
    with HTTP 417, but the search page still renders product cards. Shops with
    a department filter (Fox) are queried inside the right department, and
    children's products are skipped.
    """
    domain = entry["domain"]
    max_items = max(1, min(int(limit or 10), 12))
    queries: List[str] = []
    if entry.get("lang") == "he":
        full, primary = _hebrew_query(query)
        if full:
            queries.append(full)
        if primary and primary != full:
            queries.append(primary)
    original = (query or "").strip()
    if original and original not in queries:
        queries.append(original)
    if not queries:
        return []

    extra = _department_params(entry, gender)
    wanted = min(max_items + 4, 16)
    handles, seen = [], set()
    for candidate in queries:
        if len(handles) >= wanted:
            break
        for handle, alt in _shopify_search_cards(entry, candidate, wanted * 2, extra):
            if handle in seen or _is_kids_card_alt(alt):
                continue
            seen.add(handle)
            handles.append(handle)
            if len(handles) >= wanted:
                break

    def load(handle: str):
        try:
            response = _get(
                f"https://{domain}/products/{urllib.parse.quote(handle)}.json",
                attempts=2,
                timeout=15,
            )
            if response.status_code != 200:
                return None
            product = (response.json() or {}).get("product")
            if not product or _is_kids_product(product):
                return None
            return _shopify_search_item(product, entry, domain)
        except Exception:
            return None

    if not handles:
        return []
    with ThreadPoolExecutor(max_workers=min(8, len(handles))) as pool:
        items = [item for item in pool.map(load, handles) if item]
    return items[:max_items]


def search_vendor(entry: dict, query: str, limit: int = 10, gender: str = "neutral") -> List[dict]:
    if not entry or not entry.get("domain"):
        return []
    domain = entry["domain"]
    if _is_shein(domain) or entry.get("platform") == "shein":
        return _shein_search(entry, query, limit)
    if _is_hm(domain) or entry.get("platform") == "hm":
        return _hm_search(entry, query, limit)
    if _is_terminalx(domain) or entry.get("platform") == "terminalx":
        return _terminalx_search(entry, query, limit, gender)
    if entry.get("platform") == "shopify_html":
        return _shopify_html_search(entry, query, limit, gender)

    response = _get(
        f"https://{domain}/search/suggest.json",
        attempts=2,
        params={
            "q": query,
            "resources[type]": "product",
            "resources[limit]": limit,
        },
        timeout=12,
    )
    if response.status_code != 200:
        return _shopify_html_search(entry, query, limit, gender)
    payload = response.json() or {}
    products = (payload.get("resources", {}).get("results", {}).get("products") or [])
    items: List[dict] = []
    for product in products:
        handle = str(product.get("handle") or "").strip()
        if not handle:
            continue
        try:
            price = float(product.get("price") or 0)
        except (TypeError, ValueError):
            price = 0.0
        title = _clean_text(str(product.get("title") or ""))
        tags = _tag_list(product.get("tags"))
        category = _infer_category(title, product.get("type") or "", " ".join(tags))
        remote = ((product.get("featured_image") or {}).get("url")
                  or product.get("image") or "")
        items.append({
            "id": f"{domain}:{handle}",
            "handle": handle,
            "domain": domain,
            "vendor": entry["name"],
            "title": title,
            "price": price,
            "currency": entry.get("currency", "USD"),
            "url": f"https://{domain}/products/{handle}",
            "image": image_url(remote),
            "remote_image": remote,
            "category": category,
            "tags": [str(t) for t in tags][:12],
        })
    return items


def search(query: str, vendor: str = "", max_price: float = 0, limit: int = 10) -> List[dict]:
    query = (query or "").strip()
    if not query:
        return []
    profile = store.load_profile()
    country = store.normalize_country(profile.get("country"))
    target_currency = str(profile.get("currency") or "ILS").upper()
    gender = str(profile.get("gender") or "neutral").lower()
    cache_key = f"{country}|{query.lower()}|{vendor}|{max_price}|{limit}|{target_currency}|{gender}"
    now = time.time()
    with _search_lock:
        hit = _search_cache.get(cache_key)
        if hit and now - hit[0] < 300:
            return hit[1]

    # Only the shops configured for the client's country are searched.
    vendors = store.vendors_for_country(store.load_vendors(), country)
    if vendor:
        vendors = [v for v in vendors if _vendor_matches(v, vendor)]

    results: List[dict] = []
    seen_ids = set()

    def keep(item: dict) -> bool:
        """Deduplicate and apply the agent's per-item ceiling in the brief's currency."""
        if item["id"] in seen_ids:
            return False
        if max_price and _price_in(item["price"], item.get("currency") or "USD", target_currency) > float(max_price):
            return False
        seen_ids.add(item["id"])
        results.append(item)
        return True

    for entry in vendors:
        per_vendor = max(3, min(limit, 10))
        try:
            for item in search_vendor(entry, query, per_vendor, gender):
                keep(item)
        except Exception:
            continue

    # Products whose title matches the query (in English or Hebrew) come first;
    # otherwise cheap accessories/basics would crowd out the actual garment.
    tokens = _query_tokens(query)
    results.sort(
        key=lambda item: (
            -_query_relevance(item.get("title") or "", tokens),
            _price_in(item["price"], item.get("currency") or "USD", target_currency) or 10 ** 9,
        )
    )
    results = results[:limit]
    # Show every store in the brief's currency, not each shop's native one.
    for item in results:
        source = str(item.get("currency") or "USD").upper()
        if source != target_currency:
            item["price"] = money.convert(float(item.get("price") or 0), source, target_currency)
            item["currency"] = target_currency
    with _search_lock:
        _search_cache[cache_key] = (now, results)
    return results


def parse_ref(ref: str, vendor: str = "", vendors: Optional[list] = None) -> dict:
    """Turn a product URL, /products/handle path, or bare handle into parts."""
    ref = (ref or "").strip()
    if not ref:
        raise ValueError("A product URL or handle is required.")
    domain = ""
    handle = ""

    if ref.startswith("http://") or ref.startswith("https://"):
        parsed = urllib.parse.urlparse(ref)
        # Normalise www so links match the connected shops and their size charts.
        domain = (parsed.hostname or "").lower().replace("www.", "", 1)
        path = parsed.path
        if _is_shein(domain):
            goods_id = _shein_goods_id(ref)
            if not goods_id:
                raise ValueError("That link is not a SHEIN product page.")
            return {"domain": domain, "handle": goods_id, "url": ref}
        if _is_hm(domain):
            product_id = _hm_product_id(ref)
            if not product_id:
                raise ValueError("That link is not an H&M product page.")
            return {"domain": domain, "handle": product_id, "url": ref}
        if _is_terminalx(domain):
            sku = _terminalx_sku(ref)
            if not sku:
                raise ValueError("That link is not a Terminal X product page.")
            return {"domain": TERMINALX_DOMAIN, "handle": sku, "url": ref}
        if "/products/" in path:
            handle = path.split("/products/", 1)[1].split("/")[0]
        else:
            raise ValueError("That link is not a product page.")
    elif ref.startswith("/products/"):
        handle = ref.split("/products/", 1)[1].split("/")[0].split("?")[0]
    else:
        handle = ref.split("?")[0].strip("/")

    if not domain:
        matched = None
        known = vendors if vendors is not None else store.load_vendors()
        if vendor:
            for entry in known:
                entry_domain = str(entry.get("domain") or "").replace("www.", "")
                if (entry_domain == vendor.replace("www.", "")
                        or entry["name"].lower() == vendor.lower()):
                    matched = entry
                    break
        if not matched and len(known) == 1:
            matched = known[0]
        if not matched:
            raise ValueError("Include the full product link so I know which store it is from.")
        domain = matched["domain"]

    handle = urllib.parse.unquote(handle)
    if _is_shein(domain):
        goods_id = _shein_goods_id(handle)
        if not goods_id:
            raise ValueError("That link is not a SHEIN product page.")
        return {"domain": domain, "handle": goods_id}
    if _is_hm(domain):
        product_id = _hm_product_id(handle) or _hm_product_id(ref)
        if not product_id:
            raise ValueError("That link is not an H&M product page.")
        return {"domain": domain, "handle": product_id}
    if _is_terminalx(domain):
        sku = _terminalx_sku(handle) or _terminalx_sku(ref)
        if not sku:
            raise ValueError("That link is not a Terminal X product page.")
        return {"domain": TERMINALX_DOMAIN, "handle": sku}
    if not handle:
        raise ValueError("Could not read a product handle from that link.")
    return {"domain": domain, "handle": handle}


def compact_variants(product: dict) -> List[dict]:
    """Keep only the fields needed to build a Shopify cart permalink."""
    variants = []
    for variant in product.get("variants") or []:
        variant_id = str(variant.get("id") or "").strip()
        if not variant_id:
            continue
        variants.append({
            "id": variant_id,
            "title": _clean_text(str(variant.get("title") or "")),
            "option1": _clean_text(str(variant.get("option1") or "")),
            "option2": _clean_text(str(variant.get("option2") or "")),
            "option3": _clean_text(str(variant.get("option3") or "")),
            # Some single-product JSON responses (Fox, Renuar) omit the flag;
            # only an explicit false means sold out.
            "available": variant.get("available") is not False,
        })
    return variants


def fetch_variants(domain: str, handle: str) -> List[dict]:
    """Read variant ids from a Shopify product's public .js endpoint."""
    if _is_hm(domain) or _is_terminalx(domain):
        return []
    try:
        response = _get(f"https://{domain}/products/{handle}.js", attempts=2, timeout=15)
        if response.status_code != 200:
            return []
        payload = response.json() or {}
    except Exception:
        return []
    return compact_variants(payload)


SHEIN_PRICE_TTL_SECONDS = 15 * 60


def _item_checked_at(item: dict) -> float:
    checked = float(item.get("price_checked_at") or 0)
    if checked:
        return checked / 1000.0
    # Older wardrobe entries only recorded added_at (seconds).
    return float(item.get("added_at") or 0)


def _needs_shein_refresh(item: dict, ttl: float) -> bool:
    if not _is_shein(str(item.get("domain") or "")):
        return False
    if item.get("catalog_only") and not item.get("price_checked_at"):
        return True
    checked = _item_checked_at(item)
    return not checked or time.time() - checked > ttl


def _refresh_shein_item(item: dict) -> dict:
    domain = str(item.get("domain") or "").lower()
    goods_id = str(
        item.get("handle") or _shein_goods_id(item.get("url") or item.get("id") or "")
    )
    if not goods_id:
        return item
    try:
        info = _shein_detail(domain, goods_id)
    except Exception:
        info = {}
    # Record the attempt either way so a CAPTCHA or outage does not make every
    # state request hammer SHEIN.
    next_item = dict(item)
    next_item["price_checked_at"] = int(time.time() * 1000)
    if not info:
        return next_item

    next_item.pop("catalog_only", None)
    price, currency = _shein_price(info)
    if price:
        next_item["price"] = round(price, 2)
        if currency:
            next_item["currency"] = currency
    sizes = _shein_sizes(info)
    if sizes:
        next_item["sizes"] = sizes
    size_prices = _shein_size_prices(info)
    if size_prices:
        next_item["size_prices"] = size_prices
    return next_item


def refresh_items(items, ttl: float = SHEIN_PRICE_TTL_SECONDS, force: bool = False) -> List[dict]:
    """Refresh live SHEIN prices before a board or wardrobe render.

    Search cards and old wardrobe entries carry the price from whenever they
    were first seen, and SHEIN changes prices often. Pass a short ttl for the
    board and a long one for background lists.
    """
    entries = [item for item in (items or []) if isinstance(item, dict)]
    targets = [item for item in entries if force or _needs_shein_refresh(item, ttl)]
    if not targets:
        return entries

    updated = {}
    for item in targets:
        next_item = _refresh_shein_item(item)
        if next_item.get("id"):
            updated[str(next_item["id"])] = next_item

    wardrobe = store.load_wardrobe()
    for item_id, next_item in updated.items():
        if item_id in wardrobe["items"]:
            wardrobe["items"][item_id] = next_item
    if updated:
        store.save_wardrobe(wardrobe)
    return [updated.get(str(item.get("id")), item) for item in entries]


def _find_vendor(domain: str, vendors) -> Optional[dict]:
    wanted = (domain or "").lower().replace("www.", "")
    for vendor in vendors or []:
        if str(vendor.get("domain") or "").lower().replace("www.", "") == wanted:
            return vendor
    return None


def fetch_product(ref: str, vendor: str = "", force: bool = False) -> dict:
    profile = store.load_profile()
    all_vendors = store.load_vendors()
    active_vendors = store.vendors_for_country(all_vendors, profile.get("country"))
    parts = parse_ref(ref, vendor, active_vendors)
    domain, handle = parts["domain"], parts["handle"]
    item_id = f"{domain}:{handle}"
    wardrobe = store.load_wardrobe()
    cached = wardrobe["items"].get(item_id)
    if not force and cached and not cached.get("catalog_only"):
        if not _needs_shein_refresh(cached, SHEIN_PRICE_TTL_SECONDS):
            return cached

    # Prefer the shop's entry in the active country (so www2.hm.com resolves to
    # the right H&M market); fall back to another country's entry for its
    # name/currency when a link is pasted from outside the selected market.
    entry = (_find_vendor(domain, active_vendors)
             or _find_vendor(domain, all_vendors)
             or _infer_vendor(domain, ref))

    if _is_shein(domain):
        item = _fetch_shein(domain, handle, ref, entry)
        wardrobe["items"][item_id] = item
        store.save_wardrobe(wardrobe)
        return item

    if _is_hm(domain):
        item = _fetch_hm(domain, handle, ref, entry)
        wardrobe["items"][item_id] = item
        store.save_wardrobe(wardrobe)
        return item

    if _is_terminalx(domain):
        item = _fetch_terminalx(domain, handle, ref, entry)
        wardrobe["items"][item_id] = item
        store.save_wardrobe(wardrobe)
        return item

    response = _get(f"https://{domain}/products/{handle}.json", timeout=18)
    if response.status_code != 200:
        print(f"[catalog] {domain}/{handle} -> {response.status_code}", flush=True)
        if response.status_code == 404:
            raise ValueError("That product page no longer exists — it may have sold out or moved.")
        raise ValueError(
            "This store did not share its product data. Add a Shopify store, or paste a "
            "SHEIN product link to use the SHEIN connector."
        )
    product = (response.json() or {}).get("product") or {}
    if not product:
        raise ValueError("No product data was returned for that link.")

    variants = product.get("variants") or []
    prices = []
    sizes: List[str] = []
    colour_names: List[str] = []
    for variant in variants:
        try:
            prices.append(float(variant.get("price") or 0))
        except (TypeError, ValueError):
            pass
        for key in ("option1", "option2", "option3"):
            value = str(variant.get(key) or "").strip()
            if value and value.lower() not in ("default title", "default"):
                if re.fullmatch(r"(?i)(xxs|xs|s|m|l|xl|xxl|xxxl|\d{1,2}(\.\d)?|one size|os)", value):
                    if value not in sizes:
                        sizes.append(value)
                elif re.search(r"(?i)(black|white|red|blue|green|pink|grey|gray|beige|brown|cream|navy|purple|orange|yellow|gold|silver|multi|floral|stripe)", value):
                    if value not in colour_names:
                        colour_names.append(value)

    options = product.get("options") or []
    for option in options:
        name = str(option.get("name") or "").lower()
        values = option.get("values") or []
        if "size" in name:
            for value in values:
                value = str(value).strip()
                if value and value not in sizes:
                    sizes.append(value)
        elif "color" in name or "colour" in name:
            for value in values:
                value = str(value).strip()
                if value and value not in colour_names:
                    colour_names.append(value)

    images = product.get("images") or []
    remote = ""
    if images:
        remote = images[0].get("src") or ""
    if not remote:
        remote = ((product.get("image") or {}).get("src") or "")

    local = ensure_cached_image(remote) if remote else None
    tags = _tag_list(product.get("tags"))
    title = _clean_text(str(product.get("title") or "Untitled piece"))
    body = _clean_text(str(product.get("body_html") or ""))
    product_type = str(product.get("product_type") or "")

    image_palette = extract_palette_for(remote) if remote else []
    if not image_palette:
        image_palette = _colour_from_tags(tags)
    if not image_palette and colour_names:
        lookup = {name.lower(): value for name, value in colors.NAMED}
        for name in colour_names[:2]:
            hex_value = lookup.get(name.lower())
            if hex_value:
                image_palette.append({"hex": hex_value, "name": name.title()})

    # The product's own colour language beats a shadow in the studio shot.
    title_colours = _colour_from_text(title)
    detail_colours = _colour_from_text(body, " ".join(tags), " ".join(colour_names))
    palette: List[dict] = []
    seen_hex = set()
    for swatch in title_colours + image_palette + detail_colours:
        hex_value = str(swatch.get("hex") or "").lower()
        if not hex_value or hex_value in seen_hex:
            continue
        seen_hex.add(hex_value)
        palette.append(swatch)
        if len(palette) >= 3:
            break

    materials = _infer_materials(title, body, product_type, " ".join(tags))
    category = _infer_category(title, product_type, " ".join(tags))

    price = min(prices) if prices else 0.0
    vendor_entry = entry
    item = {
        "id": item_id,
        "handle": handle,
        "domain": domain,
        "vendor": vendor_entry["name"],
        "title": title,
        "price": round(price, 2),
        "currency": vendor_entry.get("currency", "USD"),
        "url": f"https://{domain}/products/{handle}",
        "image": f"/media/{local}" if local else image_url(remote),
        "remote_image": remote,
        "category": category,
        "product_type": product_type,
        "material": materials,
        "sizes": sizes,
        "colour_names": colour_names,
        "colors": palette[:3],
        "tags": tags[:16],
        "description": body[:700],
        "variants": compact_variants(product),
        "added_at": int(time.time()),
    }
    item.update(_material_flags(materials))

    wardrobe["items"][item_id] = item
    store.save_wardrobe(wardrobe)
    return item


def add_item(ref: str, vendor: str = "") -> dict:
    return fetch_product(ref, vendor)


def set_price_override(item_id: str, price, currency: str = "") -> dict:
    """Pin a piece to the price seen in the client's signed-in store session.

    SHEIN shows logged-in browsers personalised prices (coupons, estimated
    discounts, A/B buckets) that its anonymous API never returns, so a manual
    override closes that gap. Pass 0/None to clear it.
    """
    wardrobe = store.load_wardrobe()
    item = wardrobe["items"].get(item_id)
    if not item:
        raise ValueError("That piece is not in the wardrobe.")
    value = round(float(price or 0), 2)
    if value > 0:
        clean_currency = str(currency or item.get("currency") or "ILS").strip().upper()
        item["price_override"] = value
        item["price_override_currency"] = (
            clean_currency if len(clean_currency) == 3 and clean_currency.isalpha()
            else str(item.get("currency") or "ILS").upper()
        )
        item["price_overridden_at"] = int(time.time() * 1000)
    else:
        item.pop("price_override", None)
        item.pop("price_override_currency", None)
        item.pop("price_overridden_at", None)
    wardrobe["items"][item_id] = item
    store.save_wardrobe(wardrobe)
    return item


def remove_item(item_id: str) -> dict:
    wardrobe = store.load_wardrobe()
    wardrobe["items"].pop(item_id, None)
    store.save_wardrobe(wardrobe)
    outfit = store.load_outfit()
    if item_id in outfit.get("item_ids", []):
        outfit["item_ids"] = [i for i in outfit["item_ids"] if i != item_id]
        store.save_outfit(outfit)
    return wardrobe


def probe_store(domain: str) -> bool:
    """Check that a domain exposes Shopify's public product feed."""
    try:
        response = _get(f"https://{domain}/products.json", attempts=1, params={"limit": 1}, timeout=12)
        if response.status_code != 200:
            raise ValueError(f"The store answered HTTP {response.status_code}.")
        payload = response.json() or {}
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError(str(exc)) from exc
    if not isinstance(payload, dict) or not isinstance(payload.get("products"), list):
        raise ValueError("This store does not expose product data.")
    return True


def probe_currency(domain: str) -> str:
    """The store's own selling currency, read from Shopify's cart endpoint."""
    try:
        response = _get(f"https://{domain}/cart.js", attempts=1, timeout=8)
        if response.status_code != 200:
            return ""
        payload = response.json() or {}
    except Exception:
        return ""
    code = str(payload.get("currency") or "").strip().upper()
    return code if re.fullmatch(r"[A-Z]{3}", code) else ""
