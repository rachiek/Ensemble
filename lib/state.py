"""Serialisation helpers shared by the API and the stylist agent."""
from __future__ import annotations

from typing import List

from . import cart, colors, money, sizing, store, vendors

BOARD_PRICE_TTL_SECONDS = 5 * 60
LIST_PRICE_TTL_SECONDS = BOARD_PRICE_TTL_SECONDS
BRIEF_PRICE_TTL_SECONDS = 6 * 60 * 60


def _money(value: float) -> float:
    return round(float(value or 0), 2)


def _size_price_for(item: dict, rec_size) -> float:
    prices = item.get("size_prices") or {}
    if not rec_size:
        return 0.0
    if prices.get(rec_size):
        return float(prices[rec_size])
    wanted = sizing.normalise_size(rec_size)
    for label, amount in prices.items():
        if sizing.normalise_size(str(label)) == wanted:
            return float(amount or 0)
    return 0.0


def _price_varies_by_size(item: dict) -> bool:
    values = {float(v or 0) for v in (item.get("size_prices") or {}).values()}
    return len(values) > 1


def present_item(item: dict, profile: dict) -> dict:
    """Add a size recommendation and convert the price into the brief's currency."""
    serialised = sizing.serialise_item(item, profile)
    target = str(profile.get("currency") or "ILS").upper()
    source = str(item.get("currency") or "USD").upper()
    top = float(item.get("price") or 0)

    # SHEIN's product-level price is the amount its search and product pages
    # display (the cheapest size's price when sizes cost differently). That
    # is the headline price here so the board, totals and budget match what
    # the client sees on the site. The recommended size's exact price is
    # still exposed (size_price) for the tooltip, and varying prices are
    # labelled "from" so nobody mistakes the listing amount for a checkout
    # total. A manual price_override (the price in the client's signed-in
    # session, which anonymous APIs cannot reproduce) wins over both.
    rec = serialised.get("size_recommendation") or {}
    rec_size = "" if rec.get("recommended") is None else (rec.get("size") or "")
    size_price = _size_price_for(item, rec_size)
    override = float(item.get("price_override") or 0)
    if override <= 0:
        override = 0.0
    override_currency = (
        str(item.get("price_override_currency") or source).upper()
        if override > 0 else source
    )
    headline = override if override > 0 else top
    headline_currency = override_currency if override > 0 else source

    serialised["original_price"] = _money(top)
    serialised["original_currency"] = source
    serialised["price"] = money.convert(headline, headline_currency, target)
    serialised["currency"] = target
    serialised["from_price"] = money.convert(headline, headline_currency, target) if top > 0 else None
    serialised["size_price"] = (
        money.convert(size_price, source, target)
        if size_price > 0 and not override else None
    )
    serialised["size_price_currency"] = target if size_price > 0 and not override else ""
    serialised["price_is_from"] = not override and _price_varies_by_size(item)
    serialised["price_overridden"] = bool(override)
    serialised["price_override"] = _money(override) if override else None
    serialised["price_override_currency"] = override_currency if override else ""

    serialised["can_cart"] = cart.supports_direct_cart(item)
    serialised["cart_url"] = (
        cart.link_for_item(serialised, rec_size)
        if serialised["can_cart"] else ""
    )
    return serialised


def wardrobe_payload(profile: dict) -> dict:
    wardrobe = store.load_wardrobe()
    items = vendors.refresh_items(
        list(wardrobe["items"].values()), ttl=LIST_PRICE_TTL_SECONDS
    )
    items = [present_item(item, profile) for item in items]
    items.sort(key=lambda entry: entry.get("added_at", 0), reverse=True)
    return {"items": items, "count": len(items)}


def outfit_payload(profile: dict) -> dict:
    outfit = store.load_outfit()
    wardrobe = store.load_wardrobe()
    current = [
        wardrobe["items"][item_id] for item_id in outfit.get("item_ids", [])
        if item_id in wardrobe["items"]
    ]
    refreshed = {
        item.get("id"): item
        for item in vendors.refresh_items(current, ttl=BOARD_PRICE_TTL_SECONDS)
    }
    items: List[dict] = []
    missing = []
    for item_id in outfit.get("item_ids", []):
        item = refreshed.get(item_id)
        if not item:
            missing.append(item_id)
            continue
        items.append(present_item(item, profile))

    total = _money(sum(float(item.get("price") or 0) for item in items))
    budget = _money(profile.get("budget") or 0)
    palette = colors.evaluate_palette(items)
    sizes = []
    for item in items:
        rec = item.get("size_recommendation")
        if rec:
            sizes.append({
                "item_id": item["id"],
                "title": item["title"],
                "vendor": item["vendor"],
                "size": rec["size"],
                "recommended": rec.get("recommended", rec["size"]),
                "alternate": rec.get("alternate", ""),
                "confidence": rec["confidence"],
                "note": rec["note"],
                "basis": rec.get("basis", ""),
            })

    return {
        "item_ids": [item["id"] for item in items],
        "title": outfit.get("title") or "",
        "items": items,
        "missing_ids": missing,
        "total": total,
        "budget": budget,
        "currency": profile.get("currency") or "ILS",
        "remaining": _money(budget - total),
        "over_budget": bool(budget and total > budget),
        "palette": palette,
        "sizes": sizes,
        "render": store.render_for(items),
    }


def looks_payload(profile: dict) -> dict:
    """Saved looks, newest first, with their mannequin render when one exists."""
    data = store.load_looks()
    wardrobe = store.load_wardrobe().get("items") or {}
    # Newest first; reverse before the stable sort so looks saved in the same
    # second still list the latest one at the front.
    saved = sorted(
        reversed(data.get("looks", [])),
        key=lambda entry: int(entry.get("created_at") or 0),
        reverse=True,
    )
    items = []
    for look in saved:
        pieces = [wardrobe[item_id] for item_id in look.get("item_ids", []) if item_id in wardrobe]
        render = store.render_for(pieces) if pieces else None
        covers = [piece.get("image") for piece in pieces if piece.get("image")][:4]
        items.append({
            "id": look["id"],
            "title": look.get("title") or "",
            "item_ids": [piece["id"] for piece in pieces],
            "missing_count": max(0, len(look.get("item_ids", [])) - len(pieces)),
            "piece_count": len(pieces),
            "covers": covers,
            "render": ({
                "url": render.get("url") or "",
                "model": render.get("model") or "",
                "provider": render.get("provider") or "",
                "created_at": int(render.get("created_at") or 0),
            } if render else None),
            "created_at": int(look.get("created_at") or 0),
            "updated_at": int(look.get("updated_at") or 0),
        })
    return {"items": items, "count": len(items)}


def compact_wardrobe(profile: dict, limit: int = 40) -> List[dict]:
    wardrobe = store.load_wardrobe()
    entries = vendors.refresh_items(
        list(wardrobe["items"].values())[-limit:], ttl=BRIEF_PRICE_TTL_SECONDS
    )
    target = str(profile.get("currency") or "ILS").upper()
    compact = []
    for item in entries:
        rec = sizing.recommend(item, profile)
        rec_size = "" if (not rec or rec.get("recommended") is None) else rec.get("size")
        size_price = _size_price_for(item, rec_size)
        source = str(item.get("currency") or "USD").upper()
        top = float(item.get("price") or 0)
        override = float(item.get("price_override") or 0)
        if override <= 0:
            override = 0.0
        override_currency = (
            str(item.get("price_override_currency") or source).upper()
            if override > 0 else source
        )
        headline = override if override > 0 else top
        headline_currency = override_currency if override > 0 else source
        compact.append({
            "id": item["id"],
            "title": item["title"],
            "vendor": item["vendor"],
            "price": money.convert(headline, headline_currency, target),
            "currency": target,
            "from_price": (
                money.convert(headline, headline_currency, target)
                if top > 0 else None
            ),
            "size_price": (
                money.convert(size_price, source, target)
                if size_price > 0 and not override else None
            ),
            "price_is_from": not override and _price_varies_by_size(item),
            "price_overridden": bool(override),
            "category": item.get("category", "other"),
            "url": item.get("url", ""),
            "material": item.get("material", []),
            "colours": [c.get("name") for c in item.get("colors", [])][:2],
            "sizes": item.get("sizes", []),
            "recommended_size": rec["size"] if rec else None,
        })
    return compact
