"""Serialisation helpers shared by the API and the stylist agent."""
from __future__ import annotations

from typing import List

from . import cart, colors, money, sizing, store


def _money(value: float) -> float:
    return round(float(value or 0), 2)


def present_item(item: dict, profile: dict) -> dict:
    """Add a size recommendation and convert the price into the brief's currency."""
    serialised = sizing.serialise_item(item, profile)
    target = str(profile.get("currency") or "USD").upper()
    source = str(item.get("currency") or "USD").upper()
    original_price = float(item.get("price") or 0)
    serialised["original_price"] = _money(original_price)
    serialised["original_currency"] = source
    serialised["price"] = money.convert(original_price, source, target)
    serialised["currency"] = target

    domain = str(item.get("domain") or "").lower()
    serialised["can_cart"] = bool(domain) and not domain.endswith("shein.com")
    recommendation = serialised.get("size_recommendation") or {}
    serialised["cart_url"] = (
        cart.link_for_item(serialised, recommendation.get("size", ""))
        if serialised["can_cart"] else ""
    )
    return serialised


def wardrobe_payload(profile: dict) -> dict:
    wardrobe = store.load_wardrobe()
    items = []
    for item in wardrobe["items"].values():
        items.append(present_item(item, profile))
    items.sort(key=lambda entry: entry.get("added_at", 0), reverse=True)
    return {"items": items, "count": len(items)}


def outfit_payload(profile: dict) -> dict:
    outfit = store.load_outfit()
    wardrobe = store.load_wardrobe()
    items: List[dict] = []
    missing = []
    for item_id in outfit.get("item_ids", []):
        item = wardrobe["items"].get(item_id)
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
                "alternate": rec.get("alternate", ""),
                "confidence": rec["confidence"],
                "note": rec["note"],
            })

    return {
        "item_ids": [item["id"] for item in items],
        "title": outfit.get("title") or "",
        "items": items,
        "missing_ids": missing,
        "total": total,
        "budget": budget,
        "currency": profile.get("currency") or "USD",
        "remaining": _money(budget - total),
        "over_budget": bool(budget and total > budget),
        "palette": palette,
        "sizes": sizes,
        "render": store.render_for(items),
    }


def compact_wardrobe(profile: dict, limit: int = 40) -> List[dict]:
    wardrobe = store.load_wardrobe()
    entries = list(wardrobe["items"].values())[-limit:]
    target = str(profile.get("currency") or "USD").upper()
    compact = []
    for item in entries:
        rec = sizing.recommend(item, profile)
        compact.append({
            "id": item["id"],
            "title": item["title"],
            "vendor": item["vendor"],
            "price": money.convert(float(item.get("price") or 0), item.get("currency") or "USD", target),
            "currency": target,
            "category": item.get("category", "other"),
            "url": item.get("url", ""),
            "material": item.get("material", []),
            "colours": [c.get("name") for c in item.get("colors", [])][:2],
            "sizes": item.get("sizes", []),
            "recommended_size": rec["size"] if rec else None,
        })
    return compact
