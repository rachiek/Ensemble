"""Measurement-driven size matching.

Retailers rarely expose clean size charts, so the MVP ships approximate charts
for its catalog vendors and a generic US chart for everything else. Matching is
deliberately explainable: we compare bust / waist / hip against each size,
apply a small brand and fit adjustment, and report how close the runner-up was.
"""
from __future__ import annotations

import re
from typing import Optional

CM_PER_IN = 2.54

# bust, waist, hip targets in inches
US_CHART = {
    "XXS": (29.5, 22.0, 32.0),
    "XS": (31.5, 24.0, 34.0),
    "S": (33.5, 26.0, 36.0),
    "M": (35.5, 28.0, 38.0),
    "L": (38.0, 31.0, 41.0),
    "XL": (40.5, 33.5, 43.5),
    "XXL": (43.0, 36.0, 46.0),
}

UK_CHART = {
    "6": (31.5, 24.0, 34.0),
    "8": (32.5, 25.0, 35.0),
    "10": (34.0, 26.5, 36.5),
    "12": (36.0, 28.5, 38.5),
    "14": (38.0, 30.5, 40.5),
    "16": (40.0, 32.5, 42.5),
    "18": (42.0, 34.5, 44.5),
}

CHARTS = {
    "edikted.com": {"chart": US_CHART, "ease": 1.0, "runs": "small"},
    "motelrocks.com": {"chart": UK_CHART, "ease": 0.8, "runs": "small", "system": "UK"},
    "brandymelvilleusa.com": {"chart": US_CHART, "ease": 0.0, "runs": "true"},
    "allbirds.com": {"chart": US_CHART, "ease": 0.0, "runs": "true"},
    "il.shein.com": {"chart": US_CHART, "ease": 0.3, "runs": "small"},
}

_GENERIC = {"chart": US_CHART, "ease": 0.4, "runs": "true"}

FIT_EASE = {"fitted": -0.8, "regular": 0.0, "relaxed": 1.3}


def cm_to_in(value: float) -> float:
    return float(value) / CM_PER_IN


def normalise_size(label: str) -> str:
    text = str(label or "").strip().upper()
    for token in ("UK", "US", "EU", "SIZE", "#"):
        text = text.replace(token, "").strip()
    text = re.sub(r"\bTALL\b", "", text)
    text = " ".join(text.split())
    text = text.replace("(", "").replace(")", "").strip()
    aliases = {
        "EXTRA SMALL": "XS", "X-SMALL": "XS", "XSMALL": "XS",
        "EXTRA LARGE": "XL", "X-LARGE": "XL", "XLARGE": "XL",
        "2XL": "XXL", "XX-LARGE": "XXL", "ONE SIZE": "OS", "ONESIZE": "OS",
        "O/S": "OS",
    }
    return aliases.get(text, text)


def body_shape(profile: dict) -> dict:
    bust = float(profile.get("bust_cm") or 0)
    waist = float(profile.get("waist_cm") or 0)
    hips = float(profile.get("hips_cm") or 0)
    if not (bust and waist and hips):
        return {"shape": "unrecorded", "note": ""}

    bust_hips = abs(bust - hips)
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


def recommend(item: dict, profile: dict) -> Optional[dict]:
    sizes = [normalise_size(s) for s in (item.get("sizes") or []) if str(s).strip()]
    if not sizes:
        if str(item.get("category") or "") in ("accessory", "bag"):
            return {
                "size": "One size",
                "confidence": 0.7,
                "note": "Sold as a one-size accessory.",
                "alternate": "",
            }
        return None
    if "OS" in sizes:
        return {
            "size": "One size",
            "confidence": 0.6,
            "note": "This piece is sold in one size — check the listed measurements if you like a precise fit.",
            "alternate": "",
        }

    domain = str(item.get("domain") or "")
    config = CHARTS.get(domain, _GENERIC)
    chart = config["chart"]
    system = config.get("system", "US")

    bust = cm_to_in(profile.get("bust_cm") or 0)
    waist = cm_to_in(profile.get("waist_cm") or 0)
    hips = cm_to_in(profile.get("hips_cm") or 0)
    if not (bust and waist and hips):
        return None

    ease = float(config.get("ease", 0)) + FIT_EASE.get(str(profile.get("fit") or "regular"), 0)
    target = (bust + ease, waist + ease, hips + ease)

    scored = []
    for size in sizes:
        key = normalise_size(size)
        values = chart.get(key)
        if not values and chart is not US_CHART:
            values = US_CHART.get(key)
        if not values:
            # Numeric US sizes such as "2", "4" -> map by range.
            if key.isdigit():
                numeric = int(key)
                key = ("XS" if numeric <= 2 else "S" if numeric <= 6 else
                       "M" if numeric <= 10 else "L" if numeric <= 14 else "XL")
                values = US_CHART.get(key)
            if not values:
                continue
        distance = sum(abs(a - b) for a, b in zip(target, values))
        # Waist is the strongest signal for fit; weight it slightly.
        distance += abs(target[1] - values[1]) * 0.4
        scored.append((distance, key, size))

    if not scored:
        return None

    scored.sort(key=lambda row: row[0])
    best_distance, best_key, best_label = scored[0]
    alternate = scored[1][2] if len(scored) > 1 else ""
    alternate_key = scored[1][1] if len(scored) > 1 else ""
    gap = (scored[1][0] - best_distance) if len(scored) > 1 else 9.0

    confidence = max(0.34, min(0.96, 0.96 - best_distance * 0.055 - max(0.0, 1.6 - gap) * 0.12))
    note_bits = []
    if gap < 1.4 and alternate:
        note_bits.append(f"Between {best_key} and {alternate_key}")
        if str(profile.get("fit")) == "relaxed":
            note_bits.append(f"— take {alternate_key} for the ease you prefer")
        else:
            note_bits.append(f"— {best_key} sits closer to the body, {alternate_key} is roomier")
    else:
        note_bits.append("Closest match across bust, waist and hip")
    if config.get("runs") == "small":
        note_bits.append("this label runs small")
    elif config.get("runs") == "large":
        note_bits.append("this label runs generous")
    if system == "UK":
        note_bits.append("sizing is UK")

    return {
        "size": best_label,
        "key": best_key,
        "confidence": round(confidence, 2),
        "note": "; ".join(note_bits).strip(),
        "alternate": alternate,
        "basis": f"Bust {profile.get('bust_cm')} cm · Waist {profile.get('waist_cm')} cm · Hips {profile.get('hips_cm')} cm",
    }


def serialise_item(item: dict, profile: dict) -> dict:
    out = dict(item)
    out["size_recommendation"] = recommend(item, profile)
    return out
