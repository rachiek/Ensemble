"""Mannequin renders.

The flat-lay shows real product photography, but each product shot is styled
with *other* clothes, so it cannot show how the selected pieces look together.
This module sends the selected product shots to an image model and asks for one
studio image of a headless dress form wearing exactly those pieces.

Two dialects are supported:

* OpenAI image edits (``gpt-image-1`` and compatible gateways) with multiple
  reference images.
* Gemini image generation (``gemini-3.1-flash-image``) with inline references.

Renders are cached per set of pieces, so switching tabs or reloading never
re-bills the provider.
"""
from __future__ import annotations

import base64
import io
import os
import time
from typing import List, Tuple

import requests

from . import store, vendors

try:  # Pillow ships with the app, but never let it break a request path.
    from PIL import Image
except Exception:  # pragma: no cover - only hit on a broken install
    Image = None


class RenderError(RuntimeError):
    """A render could not be produced; the message is safe to show the user."""


MAX_REFERENCES = 6
MAX_EDGE = 1100
PUBLIC_TIMEOUT = 240


def _clean(text: str) -> str:
    return " ".join(str(text or "").split())


def _swatches(item: dict) -> str:
    names = [str(c.get("name") or "").strip() for c in (item.get("colors") or [])]
    names = [name for name in names if name]
    return ", ".join(dict.fromkeys(names))[:90]


def _reference_line(index: int, item: dict) -> str:
    bits = [f"Reference {index + 1}: a {item.get('category') or 'piece'}"]
    title = _clean(item.get("title"))
    if title:
        bits.append(f"— {title}")
    details = []
    colours = _swatches(item)
    if colours:
        details.append(f"colour {colours}")
    materials = [str(m) for m in (item.get("material") or [])][:3]
    if materials:
        details.append("material " + ", ".join(materials))
    if details:
        bits.append("(" + "; ".join(details) + ")")
    return " ".join(bits)


def build_prompt(items: List[dict]) -> str:
    references = "\n".join(_reference_line(i, item) for i, item in enumerate(items))
    categories = {str(item.get("category") or "other") for item in items}
    staging = []
    if "shoes" in categories:
        staging.append("dress the mannequin's feet in the shoes so both shoes are clearly visible")
    if "bag" in categories:
        staging.append("hang the bag naturally from the mannequin's shoulder or hold it in its hand")
    small = [item for item in items if item.get("category") == "accessory"]
    if small:
        staging.append("style the small accessories naturally on the mannequin or rest them on a low plinth beside it")

    return (
        "A single, photorealistic studio look-book photograph of one outfit on a mannequin. "
        "The mannequin is a headless, featureless, full-body fashion mannequin in matte ivory "
        "with sculpted arms, hands, legs, and feet, standing naturally on a pale warm-grey seamless "
        "studio floor with a soft shadow (supported discreetly by a slim brushed-steel base if needed).\n\n"
        "Dress it in exactly these pieces, taken from the reference product photos:\n"
        f"{references}\n\n"
        "Rules:\n"
        "- Use only the garments in the references. Ignore every other item, human body, background "
        "and person in those photos; extract only the product itself.\n"
        "- Keep each garment's colour, print, fabric, logo-free surface and silhouette faithful to "
        "its reference. Do not restyle, recolour or invent details.\n"
        "- Layer them the way they would be worn: bottoms first, tops over waistbands, outerwear on "
        "top. Every listed piece must be visible.\n"
        + ("- " + "; ".join(staging).capitalize() + ".\n" if staging else "")
        + "- Straight-on full-body head-to-toe front view, centred, nothing cropped, camera at chest height, "
        "portrait 4:5 framing with generous space above and below so the mannequin's arms, hands, legs, "
        "and feet or shoes are completely visible.\n"
        "- No human model, no real skin, no face, no text, no watermark, no collage, no flat lay, "
        "no extra clothing, no extra accessories.\n"
        "The result must look like a real photograph from a fashion e-commerce look book."
    )


def _reference_bytes(item: dict) -> Tuple[str, bytes, str] | None:
    """Return (filename, bytes, mime) for a product image, or None."""
    local = str(item.get("image") or "")
    name = os.path.basename(local)
    path = os.path.join(store.MEDIA_DIR, name)
    data = None
    if name and os.path.isfile(path):
        try:
            with open(path, "rb") as fh:
                data = fh.read()
        except OSError:
            data = None
    if data is None:
        remote = str(item.get("remote_image") or "")
        if remote.startswith("http"):
            cached = vendors.ensure_cached_image(remote)
            if cached:
                try:
                    with open(os.path.join(store.MEDIA_DIR, cached), "rb") as fh:
                        data = fh.read()
                except OSError:
                    data = None
    if not data:
        return None
    if Image is None:
        return (f"{name or 'ref'}.jpg", data, "image/jpeg")
    try:
        with Image.open(io.BytesIO(data)) as img:
            img = img.convert("RGB")
            img.thumbnail((MAX_EDGE, MAX_EDGE))
            buffer = io.BytesIO()
            img.save(buffer, "JPEG", quality=88, optimize=True)
            data = buffer.getvalue()
    except Exception:  # noqa: BLE001 - fall back to the original bytes
        pass
    return (f"{name or 'ref'}.jpg", data, "image/jpeg")


def _collect_references(items: List[dict]) -> List[Tuple[dict, Tuple[str, bytes, str]]]:
    ordered = sorted(
        items,
        key=lambda item: {"outerwear": 0, "dress": 1, "top": 1, "bottom": 2,
                          "shoes": 3, "bag": 4, "accessory": 5}.get(item.get("category"), 6),
    )
    picked = []
    for item in ordered:
        ref = _reference_bytes(item)
        if ref:
            picked.append((item, ref))
        if len(picked) >= MAX_REFERENCES:
            break
    if not picked:
        raise RenderError("None of these pieces has a usable product photo yet.")
    return picked


def _request(method: str, url: str, **kwargs) -> requests.Response:
    """Perform a provider call, turning network faults into a readable message."""
    try:
        return requests.request(method, url, **kwargs)
    except requests.exceptions.Timeout:
        raise RenderError(
            "The image provider took too long to answer. Try again, or pick a faster model."
        ) from None
    except requests.exceptions.RequestException:
        raise RenderError(
            "Could not reach the image provider. Check the image settings and your connection."
        ) from None


def _error_message(response: requests.Response) -> str:
    try:
        payload = response.json()
    except ValueError:
        return f"Image provider returned {response.status_code}."
    if isinstance(payload, dict):
        error = payload.get("error")
        if isinstance(error, dict) and error.get("message"):
            return str(error["message"])
        if isinstance(error, str):
            return error
        if payload.get("message"):
            return str(payload["message"])
    return f"Image provider returned {response.status_code}."


def _openai_edit(cfg: dict, prompt: str, images: List[Tuple[str, bytes, str]]) -> bytes:
    url = f"{cfg['base_url']}/images/edits"
    headers = {"Authorization": f"Bearer {cfg['key']}"} if cfg["key"] else {}
    data = {
        "model": cfg["model"],
        "prompt": prompt,
        "size": "1024x1536",
        "n": "1",
        "quality": "medium",
        "input_fidelity": "high",
    }

    def send(payload: dict) -> requests.Response:
        files = [("image[]", (name, blob, mime)) for name, blob, mime in images]
        return _request("POST", url, headers=headers, data=payload, files=files,
                        timeout=PUBLIC_TIMEOUT)

    response = send(data)
    if response.status_code == 400 and "input_fidelity" in response.text:
        # Some compatible gateways only implement the documented core fields.
        data.pop("input_fidelity", None)
        response = send(data)
    if response.status_code >= 400:
        raise RenderError(_error_message(response))

    try:
        payload = response.json()
    except ValueError:
        raise RenderError("The image provider sent back something that was not an image.") from None
    entry = (payload.get("data") or [{}])[0]
    if entry.get("b64_json"):
        return base64.b64decode(entry["b64_json"])
    if entry.get("url"):
        download = _request("GET", entry["url"], timeout=60)
        if download.status_code == 200:
            return download.content
    raise RenderError("The image provider returned no image.")


def _gemini_image(cfg: dict, prompt: str, images: List[Tuple[str, bytes, str]]) -> bytes:
    model = cfg["model"]
    url = f"{cfg['base_url']}/models/{model}:generateContent"
    parts = [{"text": prompt}]
    for _, blob, mime in images:
        parts.append({
            "inline_data": {
                "mime_type": mime,
                "data": base64.b64encode(blob).decode("ascii"),
            }
        })
    body = {
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": {"responseModalities": ["IMAGE", "TEXT"]},
    }
    response = _request(
        "POST",
        url,
        headers={"x-goog-api-key": cfg["key"], "Content-Type": "application/json"},
        json=body,
        timeout=PUBLIC_TIMEOUT,
    )
    if response.status_code >= 400:
        raise RenderError(_error_message(response))

    try:
        payload = response.json()
    except ValueError:
        raise RenderError("The image model sent back something that was not an image.") from None
    candidates = payload.get("candidates") or []
    for candidate in candidates:
        for part in (candidate.get("content") or {}).get("parts") or []:
            inline = part.get("inlineData") or part.get("inline_data")
            if inline and inline.get("data"):
                return base64.b64decode(inline["data"])
    feedback = (payload.get("promptFeedback") or {}).get("blockReason")
    if feedback:
        raise RenderError(f"The image model blocked this prompt ({feedback}).")
    raise RenderError("The image model returned no image. Try again or change the model.")


def _write_png(raw: bytes, signature: str) -> str:
    filename = f"render-{signature[:16]}.png"
    path = os.path.join(store.MEDIA_DIR, filename)
    if Image is not None:
        try:
            with Image.open(io.BytesIO(raw)) as img:
                img.convert("RGB").save(path, "PNG", optimize=True)
            return filename
        except Exception:  # noqa: BLE001 - keep the provider bytes if Pillow balks
            pass
    with open(path, "wb") as fh:
        fh.write(raw)
    return filename


def generate(outfit: dict, force: bool = False) -> dict:
    items = [item for item in (outfit.get("items") or []) if item.get("id")]
    if not items:
        raise RenderError("Add a piece to the board before rendering the look.")

    cached = store.render_for(items)
    if cached and not force:
        return cached

    cfg = store.image_config()
    if not cfg["provider"]:
        raise RenderError("Choose an image provider in Settings to render this look.")
    if not cfg["model"]:
        raise RenderError("Add an image model name in Settings.")
    if not cfg["key"] and cfg["provider"] != "custom":
        raise RenderError(
            "Add an image key in Settings to render this look. Your chat key is reused when it "
            "comes from the same provider."
        )

    collected = _collect_references(items)
    prompt = build_prompt([item for item, _ in collected])
    references = [ref for _, ref in collected]

    started = time.time()
    if cfg["provider"] == "gemini":
        raw = _gemini_image(cfg, prompt, references)
    else:
        raw = _openai_edit(cfg, prompt, references)

    signature = store.outfit_signature(items)
    filename = _write_png(raw, signature)
    entry = {
        "file": filename,
        "url": f"/media/{filename}?v={int(started)}",
        "provider": cfg["provider"],
        "model": cfg["model"],
        "pieces": [item["id"] for item in items],
        "created_at": int(started),
        "elapsed_ms": int((time.time() - started) * 1000),
    }
    store.save_render(items, entry)
    return entry
