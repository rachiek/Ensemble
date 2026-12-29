"""Measurement-driven, category-aware size matching.

Mirrors worker/sizing.js:
- Shoes use shoe-size conversion tables (EU / US Women / US Men / UK / CM),
  never bust/waist/hip.
- Bags & accessories return one-size / accessory guidance, never bust/waist/hip.
- Tops & outerwear score bust & shoulder; bottoms score waist & hips (plus
  inseam/height length notes); dresses/other score bust, waist & hips.
"""
from __future__ import annotations

import math
import re
from typing import Optional

CM_PER_IN = 2.54

# (bust, waist, hips, shoulder) targets in inches
US_CHART = {
    "XXS": (29.5, 22.0, 32.0, 13.8),
    "XS": (31.5, 24.0, 34.0, 14.4),
    "S": (33.5, 26.0, 36.0, 15.0),
    "M": (35.5, 28.0, 38.0, 15.6),
    "L": (38.0, 31.0, 41.0, 16.3),
    "XL": (40.5, 33.5, 43.5, 17.0),
    "XXL": (43.0, 36.0, 46.0, 17.8),
}

UK_CHART = {
    "6": (31.5, 24.0, 34.0, 14.4),
    "8": (32.5, 25.0, 35.0, 14.7),
    "10": (34.0, 26.5, 36.5, 15.2),
    "12": (36.0, 28.5, 38.5, 15.8),
    "14": (38.0, 30.5, 40.5, 16.4),
    "16": (40.0, 32.5, 42.5, 17.0),
    "18": (42.0, 34.5, 44.5, 17.6),
}

SIZE_RANK = {
    "XXS": 0, "XS": 1, "S": 2, "M": 3, "L": 4, "XL": 5, "XXL": 6,
    "6": 1, "8": 2, "10": 3, "12": 4, "14": 5, "16": 6, "18": 7,
}

CHARTS = {
    "edikted.com": {"chart": US_CHART, "ease": 1.0, "runs": "small"},
    "motelrocks.com": {"chart": UK_CHART, "ease": 0.8, "runs": "small", "system": "UK"},
    "brandymelvilleusa.com": {"chart": US_CHART, "ease": 0.0, "runs": "true"},
    "allbirds.com": {"chart": US_CHART, "ease": 0.0, "runs": "true"},
    "il.shein.com": {"chart": US_CHART, "ease": 0.3, "runs": "small"},
    "us.shein.com": {"chart": US_CHART, "ease": 0.3, "runs": "small"},
}

_GENERIC = {"chart": US_CHART, "ease": 0.4, "runs": "true"}

FIT_EASE = {"fitted": -0.8, "regular": 0.0, "relaxed": 1.3, "oversized": 2.2}

# Standard shoe conversion tables: (EU, US, UK, CM)
SHOE_TABLE_WOMEN = (
    (34.0, 4.0, 2.0, 21.3),
    (35.0, 5.0, 2.5, 22.0),
    (35.5, 5.5, 3.0, 22.5),
    (36.0, 6.0, 3.5, 23.0),
    (36.5, 6.5, 4.0, 23.5),
    (37.0, 7.0, 4.5, 23.8),
    (37.5, 7.5, 5.0, 24.1),
    (38.0, 8.0, 5.5, 24.5),
    (38.5, 8.5, 6.0, 25.0),
    (39.0, 9.0, 6.5, 25.4),
    (40.0, 9.5, 7.0, 25.7),
    (40.5, 10.0, 7.5, 26.0),
    (41.0, 10.5, 8.0, 26.5),
    (42.0, 11.0, 8.5, 27.0),
    (42.5, 11.5, 9.0, 27.5),
    (43.0, 12.0, 9.5, 28.0),
    (44.0, 13.0, 10.5, 28.7),
    (45.0, 14.0, 11.5, 29.5),
)

SHOE_TABLE_MEN = (
    (38.5, 6.0, 5.0, 24.0),
    (39.0, 6.5, 5.5, 24.5),
    (40.0, 7.0, 6.0, 25.0),
    (40.5, 7.5, 6.5, 25.5),
    (41.0, 8.0, 7.0, 26.0),
    (42.0, 8.5, 7.5, 26.5),
    (42.5, 9.0, 8.0, 27.0),
    (43.0, 9.5, 8.5, 27.5),
    (44.0, 10.0, 9.0, 28.0),
    (44.5, 10.5, 9.5, 28.5),
    (45.0, 11.0, 10.0, 29.0),
    (45.5, 11.5, 10.5, 29.5),
    (46.0, 12.0, 11.0, 30.0),
    (47.0, 13.0, 12.0, 30.5),
    (48.0, 14.0, 13.0, 31.0),
    (49.0, 15.0, 14.0, 31.5),
)

UK_SHOE_DOMAINS = {"motelrocks.com", "uk.shein.com"}
US_SHOE_DOMAINS = {
    "us.shein.com",
    "edikted.com",
    "fashionnova.com",
    "ohpolly.com",
    "gymshark.com",
    "whitefoxboutique.com",
    "meshki.com",
    "brandymelvilleusa.com",
    "allbirds.com",
}


def cm_to_in(value: float) -> float:
    return float(value) / CM_PER_IN


def _shoe_table(gender: str):
    return SHOE_TABLE_MEN if str(gender or "").lower() == "male" else SHOE_TABLE_WOMEN


def _interpolate_to_eu(value: float, col: int, table) -> Optional[float]:
    if not math.isfinite(value):
        return None
    if value <= table[0][col]:
        slope = (table[1][0] - table[0][0]) / (table[1][col] - table[0][col])
        return table[0][0] + (value - table[0][col]) * slope
    last = len(table) - 1
    if value >= table[last][col]:
        slope = (table[last][0] - table[last - 1][0]) / (table[last][col] - table[last - 1][col])
        return table[last][0] + (value - table[last][col]) * slope
    for i in range(last):
        lo = table[i][col]
        hi = table[i + 1][col]
        if lo <= value <= hi:
            ratio = 0.0 if hi == lo else (value - lo) / (hi - lo)
            return table[i][0] + ratio * (table[i + 1][0] - table[i][0])
    return None


def _to_eu_shoe(value: float, system: str, gender: str) -> Optional[float]:
    sys = str(system or "EU").upper()
    if sys in ("EU", "EUR", "CN", "FR", "IT"):
        return value
    table = _shoe_table(gender)
    if sys == "US":
        return _interpolate_to_eu(value, 1, table)
    if sys == "UK":
        return _interpolate_to_eu(value, 2, table)
    if sys in ("CM", "JP"):
        return _interpolate_to_eu(value, 3, table)
    return value


def _parse_shoe_size(raw: str, fallback_system: str = "EU", gender: str = "neutral") -> Optional[dict]:
    text = str(raw or "").strip()
    if not text:
        return None
    upper = text.upper().replace(",", ".")

    explicit = (
        re.search(r"\b(EU|EUR|CN|FR|IT)\s*[-:]?\s*(\d{2}(?:\.\d)?)(?:\s*[-/]\s*(\d{2}(?:\.\d)?))?", upper)
        or re.search(r"\b(US|UK)\s*[WM]?\s*[-:]?\s*(\d{1,2}(?:\.\d)?)(?:\s*[-/]\s*(\d{1,2}(?:\.\d)?))?", upper)
        or re.search(r"(\d{2}(?:\.\d)?)\s*(CM|EU|EUR)\b", upper)
        or re.search(r"(\d{1,2}(?:\.\d)?)\s*(US|UK)\b", upper)
        or re.search(r"\b([WM])\s*(\d{1,2}(?:\.\d)?)\b", upper)
    )

    system = ""
    num = float("nan")
    effective_gender = gender

    if explicit:
        g1 = explicit.group(1)
        if g1 in ("W", "M"):
            system = "US"
            effective_gender = "male" if g1 == "M" else "female"
            num = float(explicit.group(2))
        elif g1[0].isdigit():
            num = float(g1)
            system = explicit.group(2)
        else:
            system = g1
            first = float(explicit.group(2))
            second_raw = explicit.group(3) if explicit.lastindex and explicit.lastindex >= 3 else None
            if second_raw:
                second = float(second_raw)
                num = (first + second) / 2.0 if abs(second - first) <= 2 else first
            else:
                num = first
    else:
        bare = re.search(r"(\d{1,2}(?:\.\d)?)(?:\s*[-/]\s*(\d{1,2}(?:\.\d)?))?", upper)
        if not bare:
            return None
        first = float(bare.group(1))
        second_raw = bare.group(2)
        if second_raw:
            second = float(second_raw)
            num = (first + second) / 2.0 if abs(second - first) <= 2 else first
        else:
            num = first
        if 33 <= num <= 50:
            system = "EU"
        elif 20 <= num <= 32.5:
            system = "CM"
        elif 2 <= num <= 16:
            fb = str(fallback_system or "US").upper()
            system = "UK" if fb == "UK" else "US"
        else:
            return None

    if system in ("EUR", "CN", "FR", "IT"):
        system = "EU"
    if not math.isfinite(num):
        return None
    if system == "EU" and not (32 <= num <= 51):
        return None
    if system == "US" and not (3 <= num <= 17):
        return None
    if system == "UK" and not (1.5 <= num <= 16):
        return None
    if system == "CM" and not (19 <= num <= 34):
        return None

    eu = _to_eu_shoe(num, system, effective_gender)
    if eu is None or not math.isfinite(eu):
        return None
    return {"eu": eu, "system": system, "value": num}


def _fmt_num(n: float) -> str:
    return str(int(n)) if float(n).is_integer() else str(round(n, 1))


def _recommend_shoes(item: dict, profile: dict) -> dict:
    raw_shoe = str(profile.get("shoe_size") or "").strip()
    country = str(profile.get("country") or "IL").upper()
    profile_system = str(profile.get("shoe_size_system") or ("US" if country == "US" else "EU")).upper()
    gender = str(profile.get("gender") or "neutral").lower()

    if not raw_shoe:
        return {
            "size": "Set shoe size",
            "recommended": None,
            "confidence": 0.0,
            "note": "Add your shoe size in Sizing for a tailored shoe fit",
            "alternate": "",
            "basis": "Shoe size not set",
        }

    parsed_shopper = _parse_shoe_size(raw_shoe, profile_system, gender)
    if not parsed_shopper:
        return {
            "size": "Set shoe size",
            "recommended": None,
            "confidence": 0.0,
            "note": "Add your shoe size in Sizing for a tailored shoe fit",
            "alternate": "",
            "basis": "Shoe size not set",
        }

    shopper_label = f"{parsed_shopper['system']} {_fmt_num(parsed_shopper['value'])}"
    raw_sizes = [str(s).strip() for s in (item.get("sizes") or []) if str(s or "").strip()]
    if not raw_sizes:
        return {
            "size": shopper_label,
            "recommended": shopper_label,
            "confidence": 0.7,
            "note": f"Matches your {shopper_label} shoe size — check store availability",
            "alternate": "",
            "basis": f"Shoe size {shopper_label}",
        }

    domain = str(item.get("domain") or "").lower().removeprefix("www.")
    store_default = (
        "UK" if domain in UK_SHOE_DOMAINS
        else "US" if domain in US_SHOE_DOMAINS
        else profile_system
    )

    candidates = []
    for raw in raw_sizes:
        parsed = _parse_shoe_size(raw, store_default, gender)
        if not parsed:
            continue
        diff = abs(parsed["eu"] - parsed_shopper["eu"])
        candidates.append((diff, parsed["eu"], raw))

    if not candidates:
        if any(normalise_size(s) == "OS" for s in raw_sizes):
            return {
                "size": "One size",
                "recommended": "One size",
                "confidence": 0.6,
                "note": "Listed as one size — check store fit details.",
                "alternate": "",
                "basis": f"Shoe size {shopper_label}",
            }
        return {
            "size": shopper_label,
            "recommended": shopper_label,
            "confidence": 0.55,
            "note": f"Could not map store shoe labels automatically — look for {shopper_label}",
            "alternate": "",
            "basis": f"Shoe size {shopper_label}",
        }

    candidates.sort(key=lambda row: (row[0], row[1]))
    best_diff, _, best_raw = candidates[0]
    runner = candidates[1] if len(candidates) > 1 else None
    alternate = runner[2] if (runner and runner[0] <= 1.25 and runner[2] != best_raw) else ""

    if best_diff <= 0.25:
        confidence = 0.94
        note = f"Matches your {shopper_label} shoe size"
    elif best_diff <= 0.75:
        confidence = 0.82
        note = f"Closest available to your {shopper_label} shoe size"
    elif best_diff <= 1.5:
        confidence = 0.62
        note = f"Closest available to your {shopper_label} shoe size"
    else:
        confidence = 0.4
        note = f"Nearest listed size — {shopper_label} may be out of stock"

    return {
        "size": best_raw,
        "recommended": best_raw,
        "key": best_raw,
        "confidence": confidence,
        "note": note,
        "alternate": alternate,
        "basis": f"Shoe size {shopper_label}",
    }


def normalise_size(label: str) -> str:
    text = " ".join(str(label or "").strip().upper().split())
    if text in ("מידה אחת", "ONE SIZE", "ONE-SIZE", "ONESIZE", "O/S", "OS", "FREE", "FREE SIZE", "F"):
        return "OS"
    for token in ("UK", "US", "EU", "EUR", "SIZE"):
        text = re.sub(rf"\b{token}\b", "", text).strip()
    text = text.replace("#", "").strip()
    text = re.sub(r"\bTALL\b", "", text)
    text = " ".join(text.split())
    text = text.replace("(", "").replace(")", "").strip()
    aliases = {
        "EXTRA SMALL": "XS", "X-SMALL": "XS", "XSMALL": "XS",
        "EXTRA LARGE": "XL", "X-LARGE": "XL", "XLARGE": "XL",
        "2XL": "XXL", "XX-LARGE": "XXL",
        "ONE": "OS", "ONE SIZE": "OS", "ONE-SIZE": "OS", "ONESIZE": "OS", "O/S": "OS",
        "FREE": "OS", "FREE SIZE": "OS", "F": "OS",
    }
    return aliases.get(text, text)


def body_shape(profile: dict) -> dict:
    bust = float(profile.get("bust_cm") or 0)
    waist = float(profile.get("waist_cm") or 0)
    hips = float(profile.get("hips_cm") or 0)
    if not (bust and waist and hips):
        return {"shape": "unrecorded", "note": ""}

    if hips - bust >= 5:
        shape = "pear"
        note = "Hips read wider than the bust — balanced looks often add interest up top."
    elif bust - hips >= 5:
        shape = "inverted triangle"
        note = "Shoulder and bust line lead — volume through the lower half balances the line."
    elif waist <= min(bust, hips) - 18:
        shape = "hourglass"
        note = "A defined waist — pieces that follow it will flatter most."
    elif waist >= bust - 4:
        shape = "apple"
        note = "A softer waistline — open necklines and straight or fluid cuts skim nicely."
    else:
        shape = "rectangle"
        note = "A straight through-line — layering and belts create shape."
    return {"shape": shape, "note": note}


def _map_eu_clothing_numeric(numeric: int) -> str:
    if numeric <= 32:
        return "XXS"
    if numeric <= 34:
        return "XS"
    if numeric <= 36:
        return "S"
    if numeric <= 38:
        return "M"
    if numeric <= 40:
        return "L"
    if numeric <= 42:
        return "XL"
    return "XXL"


def _map_us_clothing_numeric(numeric: int) -> str:
    if numeric <= 0:
        return "XXS"
    if numeric <= 2:
        return "XS"
    if numeric <= 6:
        return "S"
    if numeric <= 10:
        return "M"
    if numeric <= 14:
        return "L"
    if numeric <= 18:
        return "XL"
    return "XXL"


def _looks_like_waist_inches(sizes: list, category: str) -> bool:
    if category != "bottom":
        return False
    nums = []
    for s in sizes:
        m = re.match(r"^W?(\d{2})(?:/\d{2})?$", str(s))
        if m:
            nums.append(int(m.group(1)))
    if not nums:
        return False
    in_band = [n for n in nums if 23 <= n <= 33]
    has_under_32 = any(23 <= n <= 31 for n in nums)
    has_odd = any(23 <= n <= 35 and n % 2 == 1 for n in nums)
    return bool(in_band) and (has_under_32 or has_odd)


def _size_order_value(key: str, raw_label: str) -> float:
    if key in SIZE_RANK:
        return float(SIZE_RANK[key])
    digits = re.sub(r"[^\d.]", "", str(raw_label or key))
    try:
        return float(digits) if digits else 0.0
    except ValueError:
        return 0.0


def recommend(item: dict, profile: dict) -> Optional[dict]:
    profile = profile or {}
    category = str(item.get("category") or "other").lower()

    if category == "shoes":
        return _recommend_shoes(item, profile)

    raw_sizes = [str(s).strip() for s in (item.get("sizes") or []) if str(s or "").strip()]
    sizes = [normalise_size(s) for s in raw_sizes if normalise_size(s)]

    if category in ("bag", "accessory"):
        if not sizes or "OS" in sizes:
            label = "bag" if category == "bag" else "accessory"
            return {
                "size": "One size",
                "recommended": "One size",
                "confidence": 0.8,
                "note": f"Sold as a one-size {label}.",
                "alternate": "",
                "basis": f"One-size {label}",
            }
        return {
            "size": raw_sizes[0],
            "recommended": raw_sizes[0],
            "confidence": 0.65,
            "note": "Standard accessory sizing — check the store's strap or length details.",
            "alternate": raw_sizes[1] if len(raw_sizes) > 1 else "",
            "basis": "Accessory sizing",
        }

    if not sizes:
        return None
    if "OS" in sizes:
        return {
            "size": "One size",
            "recommended": "One size",
            "confidence": 0.6,
            "note": "This piece is sold in one size — check the listed measurements if you like a precise fit.",
            "alternate": "",
            "basis": "One size",
        }

    domain = str(item.get("domain") or "").lower().removeprefix("www.")
    config = CHARTS.get(domain, _GENERIC)
    chart = config["chart"]
    system = config.get("system", "US")

    bust = cm_to_in(profile.get("bust_cm") or 0)
    waist = cm_to_in(profile.get("waist_cm") or 0)
    hips = cm_to_in(profile.get("hips_cm") or 0)
    shoulder = cm_to_in(profile.get("shoulder_cm") or 0)
    inseam_cm = float(profile.get("inseam_cm") or 0)
    height_cm = float(profile.get("height_cm") or 0)

    is_top = category in ("top", "outerwear")
    is_bottom = category == "bottom"

    if is_top and not bust:
        return None
    if is_bottom and not (waist or hips):
        return None
    if not is_top and not is_bottom and not (bust and waist and hips):
        return None

    fit = str(profile.get("fit") or "regular").lower()
    ease = float(config.get("ease", 0)) + FIT_EASE.get(fit, 0.0)
    waist_inch_mode = _looks_like_waist_inches(sizes, category)

    scored = []
    for idx, size in enumerate(sizes):
        raw_label = raw_sizes[idx] if idx < len(raw_sizes) else size
        key = size

        if waist_inch_mode:
            m = re.match(r"^W?(\d{2})(?:/\d{2})?$", size)
            if m:
                w_in = float(m.group(1))
                target_waist = (waist if waist > 0 else hips - 10.0) + ease
                distance = abs(target_waist - w_in) * 1.4
                scored.append((distance, str(int(w_in)), raw_label, w_in))
                continue

        values = chart.get(key)
        if not values and chart is not US_CHART:
            values = US_CHART.get(key)
        if not values and key.isdigit():
            numeric = int(key)
            if 32 <= numeric <= 48:
                key = _map_eu_clothing_numeric(numeric)
            elif numeric <= 20:
                key = _map_us_clothing_numeric(numeric)
            values = US_CHART.get(key)
        if not values:
            continue

        distance = 0.0
        if is_top:
            distance += abs(bust + ease - values[0]) * 1.35
            if shoulder > 0 and len(values) > 3:
                distance += abs(shoulder + ease * 0.3 - values[3]) * 0.85
        elif is_bottom:
            if waist > 0:
                distance += abs(waist + ease - values[1]) * 1.25
            if hips > 0:
                distance += abs(hips + ease - values[2]) * 1.05
        else:
            distance += abs(bust + ease - values[0])
            distance += abs(waist + ease - values[1]) * 1.3
            distance += abs(hips + ease - values[2])

        scored.append((distance, key, raw_label, _size_order_value(key, raw_label)))

    if not scored:
        return None

    scored.sort(key=lambda row: row[0])
    best_distance, best_key, best_label, best_order = scored[0]
    runner = scored[1] if len(scored) > 1 else None
    alternate = runner[2] if runner else ""
    alternate_key = runner[1] if runner else ""
    alternate_order = runner[3] if runner else best_order
    gap = (runner[0] - best_distance) if runner else 9.0

    confidence = max(0.34, min(0.96, 0.96 - best_distance * 0.055 - max(0.0, 1.6 - gap) * 0.12))
    note_bits = []
    if gap < 1.4 and alternate and alternate_key != best_key:
        smaller = best_key if best_order <= alternate_order else alternate_key
        larger = alternate_key if best_order <= alternate_order else best_key
        note_bits.append(f"Between {best_key} and {alternate_key}")
        if fit in ("relaxed", "oversized"):
            note_bits.append(f"— take {larger} for the roomier fit you prefer")
        elif fit == "fitted":
            note_bits.append(f"— take {smaller} for a closer fit")
        else:
            note_bits.append(f"— {smaller} sits closer to the body, {larger} is roomier")
    elif is_top:
        note_bits.append("Closest match for your bust and shoulder" if shoulder > 0 else "Closest match for your bust")
    elif is_bottom:
        note_bits.append("Closest match for your waist and hips")
    else:
        note_bits.append("Closest match across bust, waist and hips")

    if is_bottom:
        if inseam_cm >= 81 or height_cm >= 175:
            note_bits.append("look for tall/long inseam")
        elif (0 < inseam_cm <= 70) or (0 < height_cm <= 158):
            note_bits.append("may run long — check petite or cropped lengths")
    elif category == "dress":
        if height_cm >= 175:
            note_bits.append("check hem length for your height")
        elif 0 < height_cm <= 158:
            note_bits.append("midi/maxi hems may sit longer")

    if config.get("runs") == "small":
        note_bits.append("this label runs small")
    elif config.get("runs") == "large":
        note_bits.append("this label runs generous")
    if system == "UK":
        note_bits.append("sizing is UK")

    if is_top:
        parts = [f"Bust {profile.get('bust_cm')} cm"]
        if profile.get("shoulder_cm"):
            parts.append(f"Shoulder {profile.get('shoulder_cm')} cm")
        basis = " · ".join(parts)
    elif is_bottom:
        parts = []
        if profile.get("waist_cm"):
            parts.append(f"Waist {profile.get('waist_cm')} cm")
        if profile.get("hips_cm"):
            parts.append(f"Hips {profile.get('hips_cm')} cm")
        if profile.get("inseam_cm"):
            parts.append(f"Inseam {profile.get('inseam_cm')} cm")
        basis = " · ".join(parts)
    else:
        parts = [
            f"Bust {profile.get('bust_cm')} cm",
            f"Waist {profile.get('waist_cm')} cm",
            f"Hips {profile.get('hips_cm')} cm",
        ]
        if profile.get("height_cm") and category == "dress":
            parts.append(f"Height {profile.get('height_cm')} cm")
        basis = " · ".join(parts)

    return {
        "size": best_label,
        "recommended": best_label,
        "key": best_key,
        "confidence": round(confidence, 2),
        "note": "; ".join(note_bits).strip(),
        "alternate": alternate,
        "basis": basis,
    }


def serialise_item(item: dict, profile: dict) -> dict:
    out = dict(item)
    out["size_recommendation"] = recommend(item, profile)
    return out
