"""Live catalog access for Shopify-backed fashion stores.

H&M and SHEIN sit behind commercial bot protection; their product pages reject
ordinary requests. The reliable, zero-key MVP path is Shopify's public JSON:
/search/suggest.json for discovery and /products/<handle>.json for detail.
That covers Edikted, Motel Rocks, Brandy Melville and many other boutiques, and
a user can add any Shopify store from Settings.
"""
from __future__ import annotations

import hashlib
import html
import io
import ipaddress
import os
import re
import socket
import threading
import time
import urllib.parse
from typing import Iterable, List, Optional

import requests
from PIL import Image

from . import colors, store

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


def search(query: str, vendor: str = "", max_price: float = 0, limit: int = 10) -> List[dict]:
    query = (query or "").strip()
    if not query:
        return []
    cache_key = f"{query.lower()}|{vendor}|{max_price}|{limit}"
    now = time.time()
    with _search_lock:
        hit = _search_cache.get(cache_key)
        if hit and now - hit[0] < 300:
            return hit[1]

    vendors = store.load_vendors()
    if vendor:
        vendors = [v for v in vendors if v["domain"] == vendor or v["name"].lower() == vendor.lower()]

    results: List[dict] = []
    seen_ids = set()
    for entry in vendors:
        domain = entry["domain"]
        try:
            response = _get(
                f"https://{domain}/search/suggest.json",
                attempts=2,
                params={
                    "q": query,
                    "resources[type]": "product",
                    "resources[limit]": max(3, min(limit, 10)),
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
            item_id = f"{domain}:{handle}"
            if item_id in seen_ids:
                continue
            seen_ids.add(item_id)
            try:
                price = float(product.get("price") or 0)
            except (TypeError, ValueError):
                price = 0.0
            if max_price and price > float(max_price):
                continue
            title = _clean_text(str(product.get("title") or ""))
            tags = _tag_list(product.get("tags"))
            category = _infer_category(title, product.get("type") or "", " ".join(tags))
            remote = ((product.get("featured_image") or {}).get("url")
                      or product.get("image") or "")
            results.append({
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

    results.sort(key=lambda item: item["price"] or 10 ** 9)
    results = results[:limit]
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
    if not handle:
        raise ValueError("Could not read a product handle from that link.")
    return {"domain": domain, "handle": handle}


def fetch_product(ref: str, vendor: str = "", force: bool = False) -> dict:
    parts = parse_ref(ref, vendor)
    domain, handle = parts["domain"], parts["handle"]
    item_id = f"{domain}:{handle}"
    wardrobe = store.load_wardrobe()
    if not force and item_id in wardrobe["items"]:
        return wardrobe["items"][item_id]

    response = _get(f"https://{domain}/products/{handle}.json", timeout=18)
    if response.status_code != 200:
        print(f"[catalog] {domain}/{handle} -> {response.status_code}", flush=True)
        if response.status_code == 404:
            raise ValueError("That product page no longer exists — it may have sold out or moved.")
        raise ValueError(
            "This store did not share its product data. H&M and SHEIN block direct reads; "
            "add a Shopify store or a scraping-API key for those vendors."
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
        "added_at": int(time.time()),
    }
    item.update(_material_flags(materials))

    wardrobe["items"][item_id] = item
    store.save_wardrobe(wardrobe)
    return item


def add_item(ref: str, vendor: str = "") -> dict:
    return fetch_product(ref, vendor)


def remove_item(item_id: str) -> dict:
    wardrobe = store.load_wardrobe()
    wardrobe["items"].pop(item_id, None)
    store.save_wardrobe(wardrobe)
    outfit = store.load_outfit()
    if item_id in outfit.get("item_ids", []):
        outfit["item_ids"] = [i for i in outfit["item_ids"] if i != item_id]
        store.save_outfit(outfit)
    return wardrobe
