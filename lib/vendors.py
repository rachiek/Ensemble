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


def _fetch_shein(domain: str, goods_id: str, ref: str = "") -> dict:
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

    vendor_entry = _vendor_for_domain(domain)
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


def _assert_public_url(url: str) -> None:
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("http", "https"):
        raise ValueError("Only http(s) images can be fetched.")
    host = parsed.hostname or ""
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
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
            raise ValueError("Refusing to fetch images from a private address.")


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
            if any(re.search(rf"\b{re.escape(word)}s?\b", haystack) for word in words):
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
    store.ensure_dirs()
    path = _media_path(url)
    if os.path.exists(path) and os.path.getsize(path) > 512:
        return os.path.basename(path)
    try:
        _assert_public_url(url)
        response = _session.get(url, timeout=25, stream=True)
        response.raise_for_status()
        declared = response.headers.get("Content-Type", "")
        if declared and not declared.lower().startswith("image/"):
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
    if not remote:
        return ""
    return "/api/image?u=" + urllib.parse.quote(remote, safe="")


def _vendor_for_domain(domain: str) -> dict:
    domain = domain.lower().replace("www.", "")
    for vendor in store.load_vendors():
        if vendor["domain"].replace("www.", "") == domain:
            return vendor
    return {"name": _domain_vendor(domain), "domain": domain}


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


def search(query: str, vendor: str = "", max_price: float = 0, limit: int = 10) -> List[dict]:
    query = (query or "").strip()
    if not query:
        return []
    target_currency = str(store.load_profile().get("currency") or "USD").upper()
    cache_key = f"{query.lower()}|{vendor}|{max_price}|{limit}|{target_currency}"
    now = time.time()
    with _search_lock:
        hit = _search_cache.get(cache_key)
        if hit and now - hit[0] < 300:
            return hit[1]

    vendors = store.load_vendors()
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
        domain = entry["domain"]
        per_vendor = max(3, min(limit, 10))
        if _is_shein(domain):
            for item in _shein_search(entry, query, per_vendor):
                keep(item)
            continue

        try:
            response = _get(
                f"https://{domain}/search/suggest.json",
                attempts=2,
                params={
                    "q": query,
                    "resources[type]": "product",
                    "resources[limit]": per_vendor,
                },
                timeout=12,
            )
            if response.status_code != 200:
                continue
            payload = response.json()
            products = (payload.get("resources", {}).get("results", {}).get("products") or [])
        except Exception:
            continue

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
            keep({
                "id": f"{domain}:{handle}",
                "handle": handle,                "domain": domain,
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

    results.sort(key=lambda item: _price_in(item["price"], item.get("currency") or "USD", target_currency) or 10 ** 9)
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


def parse_ref(ref: str, vendor: str = "") -> dict:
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
        if vendor:
            for entry in store.load_vendors():
                if entry["domain"] == vendor or entry["name"].lower() == vendor.lower():
                    matched = entry
                    break
        if not matched:
            vendors = store.load_vendors()
            if len(vendors) == 1:
                matched = vendors[0]
        if not matched:
            raise ValueError("Include the full product link so I know which store it is from.")
        domain = matched["domain"]

    handle = urllib.parse.unquote(handle)
    if _is_shein(domain):
        goods_id = _shein_goods_id(handle)
        if not goods_id:
            raise ValueError("That link is not a SHEIN product page.")
        return {"domain": domain, "handle": goods_id}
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
            "available": bool(variant.get("available")),
        })
    return variants


def fetch_variants(domain: str, handle: str) -> List[dict]:
    """Read variant ids from a Shopify product's public .js endpoint."""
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


def fetch_product(ref: str, vendor: str = "", force: bool = False) -> dict:
    parts = parse_ref(ref, vendor)
    domain, handle = parts["domain"], parts["handle"]
    item_id = f"{domain}:{handle}"
    wardrobe = store.load_wardrobe()
    cached = wardrobe["items"].get(item_id)
    if not force and cached and not cached.get("catalog_only"):
        if not _needs_shein_refresh(cached, SHEIN_PRICE_TTL_SECONDS):
            return cached

    if _is_shein(domain):
        item = _fetch_shein(domain, handle, ref)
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
    vendor_entry = _vendor_for_domain(domain)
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


def set_price_override(item_id: str, price) -> dict:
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
        item["price_override"] = value
        item["price_overridden_at"] = int(time.time() * 1000)
    else:
        item.pop("price_override", None)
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
