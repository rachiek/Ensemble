"""Palette extraction and colour-harmony scoring.

Product photos are quantised with Pillow to pull out the colours a shopper
would actually read as the garment's palette. A small named-colour table gives
each swatch a human label; an HSL-based harmony pass describes how an outfit's
colours work together.
"""
from __future__ import annotations

import colorsys
from typing import Iterable, List, Tuple

from PIL import Image, ImageStat

NAMED = [
    ("Ivory", "#f3ead9"), ("Cream", "#efe3cc"), ("Sand", "#d8c3a5"),
    ("Camel", "#b98b5e"), ("Tan", "#a97b52"), ("Chocolate", "#5a3b2e"),
    ("Espresso", "#3c2a23"), ("Black", "#171412"), ("Charcoal", "#3a3a3c"),
    ("Slate", "#5b6470"), ("Grey", "#9a9a9a"), ("Silver", "#c9c9c9"),
    ("White", "#f7f5f2"), ("Red", "#c22a2f"), ("Oxblood", "#6e1f2a"),
    ("Burgundy", "#5b1f31"), ("Rose", "#c98d90"), ("Blush", "#e6b7b3"),
    ("Pink", "#df7fa0"), ("Fuchsia", "#b3286b"), ("Coral", "#e2725b"),
    ("Orange", "#d97b29"), ("Rust", "#a34b2a"), ("Mustard", "#c8a13a"),
    ("Gold", "#c6a15b"), ("Yellow", "#e3c74a"), ("Olive", "#6d6b3c"),
    ("Sage", "#a3ab8c"), ("Green", "#3f7a4d"), ("Forest", "#274d33"),
    ("Emerald", "#1e6b52"), ("Mint", "#a9d6c1"), ("Teal", "#2b7a78"),
    ("Cyan", "#5bc8d6"), ("Sky", "#a8c8e8"), ("Blue", "#3b5fa8"),
    ("Cobalt", "#2b49a8"), ("Navy", "#20294a"), ("Denim", "#5a7391"),
    ("Lavender", "#b9a8d6"), ("Lilac", "#c9b3d9"), ("Purple", "#6b3fa0"),
    ("Plum", "#4a2748"), ("Mauve", "#a87e93"), ("Brown", "#7a563c"),
    ("Khaki", "#b3a17a"), ("Bronze", "#8c6239"),
]

_RGB_NAMED = []
for _name, _hex in NAMED:
    _rgb_named = tuple(int(_hex[i:i + 2], 16) for i in (1, 3, 5))
    _RGB_NAMED.append((_name, _hex, _rgb_named))


def _rgb(hex_value: str) -> Tuple[int, int, int]:
    hex_value = hex_value.lstrip("#")
    return tuple(int(hex_value[i:i + 2], 16) for i in (0, 2, 4))  # type: ignore[return-value]


def hex_to_hsl(hex_value: str) -> Tuple[float, float, float]:
    r, g, b = (v / 255.0 for v in _rgb(hex_value))
    h, l, s = colorsys.rgb_to_hls(r, g, b)
    return h * 360.0, s, l


def name_for_rgb(rgb: Tuple[int, int, int]) -> str:
    best = min(_RGB_NAMED, key=lambda entry: sum((a - b) ** 2 for a, b in zip(entry[2], rgb)))
    return best[0]


def _normalise(rgb: Tuple[int, int, int]) -> str:
    return "#%02x%02x%02x" % rgb


def extract_palette(image: Image.Image, limit: int = 3) -> List[dict]:
    """Return up to `limit` dominant garment colours as {hex, name}."""
    try:
        img = image.convert("RGB")
        # Product shots put the garment near the centre; cropping out the edges
        # avoids reading the studio wall or location background as the palette.
        width, height = img.size
        box = (int(width * 0.18), int(height * 0.10), int(width * 0.82), int(height * 0.92))
        img = img.crop(box)
        img.thumbnail((160, 200))
        quant = img.quantize(colors=10, method=Image.MEDIANCUT)
        palette = quant.getpalette() or []
        counts = sorted(quant.getcolors() or [], reverse=True)
    except Exception:
        return []

    picked: List[dict] = []
    for _count, index in counts:
        base = index * 3
        if base + 2 >= len(palette):
            continue
        rgb = (palette[base], palette[base + 1], palette[base + 2])
        hex_value = _normalise(rgb)
        _h, s, l = hex_to_hsl(hex_value)
        # Skip studio backdrops / blown-out highlights.
        if l > 0.93 and s < 0.16:
            continue
        if l < 0.045:
            continue
        if any(sum((a - b) ** 2 for a, b in zip(rgb, _rgb(c["hex"]))) < 900 for c in picked):
            continue
        picked.append({"hex": hex_value, "name": name_for_rgb(rgb)})
        if len(picked) >= limit:
            break

    if not picked:
        # Very flat image: fall back to the mean colour.
        try:
            mean = ImageStat.Stat(img).mean
            rgb = tuple(int(v) for v in mean[:3])
            hex_value = _normalise(rgb)
            picked = [{"hex": hex_value, "name": name_for_rgb(rgb)}]
        except Exception:
            picked = [{"hex": "#8a8a8a", "name": "Grey"}]
    return picked


def _is_neutral(hex_value: str) -> bool:
    _h, s, l = hex_to_hsl(hex_value)
    return s < 0.14 or l > 0.9 or l < 0.1


def _hue_gap(a: float, b: float) -> float:
    gap = abs(a - b) % 360
    return min(gap, 360 - gap)


def evaluate_palette(items: Iterable[dict]) -> dict:
    colours: List[dict] = []
    for item in items:
        for colour in item.get("colors") or []:
            colours.append(colour)
            break  # dominant swatch per item
    if not colours:
        return {"score": 0, "label": "No palette yet", "notes": "Add pieces to see the colour story.", "swatches": []}

    non_neutral = [c for c in colours if not _is_neutral(c["hex"])]
    neutrals = len(colours) - len(non_neutral)
    hues = [hex_to_hsl(c["hex"])[0] for c in non_neutral]
    lightness = [hex_to_hsl(c["hex"])[2] for c in colours]
    contrast = max(lightness) - min(lightness)

    if len(non_neutral) <= 1:
        label = "Neutral with an accent" if neutrals else "Tonal"
        score = 84 + min(8, int(contrast * 22))
        if len(non_neutral) == 0:
            label = "Monochrome neutrals"
            score = 80 + min(12, int(contrast * 30))
        notes = "Quiet base colours let cut and texture do the talking."
    else:
        max_gap = max(_hue_gap(a, b) for i, a in enumerate(hues) for b in hues[i + 1:])
        if max_gap < 16:
            label, score = "Monochrome family", 93
            notes = "One hue carried through the look — vary shade and finish to keep it dimensional."
        elif max_gap < 48:
            label, score = "Analogous blend", 89
            notes = "Neighbouring hues on the colour wheel; an easy, expensive-looking harmony."
        elif max_gap < 110:
            label, score = "Balanced contrast", 76
            notes = "Distinct hues held together by the neutral pieces."
        elif max_gap < 160:
            label, score = "Split contrast", 80
            notes = "Unexpected but workable — keep the third piece quiet."
        else:
            label, score = "Complementary pairing", 86
            notes = "Opposite hues create lift; let one colour lead and the other accent."

    if contrast > 0.5:
        score += 3
        notes += " Strong light-to-dark range."

    sheen = sum(1 for item in items if item.get("sheen"))
    matte = sum(1 for item in items if item.get("matte"))
    if sheen and matte:
        score += 4
        notes += " Mixing a sheen piece with matte texture adds depth."

    return {
        "score": max(55, min(97, int(score))),
        "label": label,
        "notes": notes.strip(),
        "swatches": colours,
    }
