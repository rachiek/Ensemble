"""Tiny JSON-backed persistence for the Ensemble MVP.

All mutable state lives in ./data as human-readable JSON so the app can be
inspected, backed up or reset by hand. Writes are synchronous and guarded by a
process-wide lock; the app is single-user and local, so that is plenty.
"""
from __future__ import annotations

import hashlib
import json
import os
import threading
import time
from typing import Any, List

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT, "data")
MEDIA_DIR = os.path.join(DATA_DIR, "media")

_lock = threading.RLock()

DEFAULT_PROFILE = {
    "name": "",
    "unit": "cm",
    "gender": "neutral",       # female | male | neutral
    "gender_confirmed": False,
    "height_cm": 165,
    "bust_cm": 86,
    "waist_cm": 68,
    "hips_cm": 94,
    "inseam_cm": 76,
    "shoulder_cm": 38,
    "underbust_cm": 74,
    "shoe_size": "",
    "shoe_size_system": "EU",
    "age": None,
    "fit": "regular",          # fitted | regular | relaxed | oversized
    "country": "IL",           # IL | US — which shops search fans out over
    "budget": 500,
    "currency": "ILS",
    "style_notes": "",
    "avoid": "",
}

DEFAULT_SETTINGS = {
    "provider": "openai",      # openai | anthropic | openrouter | gemini | custom
    "model": "",
    "base_url": "",
    "api_key": "",
    # Image generation for the mannequin view. An empty provider means "use
    # Nano Banana (Gemini) by default"; pin OpenAI/Custom explicitly to change it.
    "image": {
        "provider": "",
        "model": "",
        "base_url": "",
        "api_key": "",
    },
    # prompt2bot runs the stylist agent. Ensemble exposes its tools over a
    # public HTTPS tunnel and talks to the bot through Alice & Bot.
    "prompt2bot": {
        "enabled": False,
        "api_token": "",
        "bot_id": "",
        "public_id": "",
        "bot_name": "",
        "base_url": "",           # public HTTPS base, e.g. https://…trycloudflare.com
        "webhook_secret": "",
        "configured_at": 0,
        "last_error": "",
    },
}

IMAGE_MODELS = {
    "openai": "gpt-image-1",
    "gemini": "gemini-3.1-flash-image",
    "custom": "",
}

IMAGE_BASE_URLS = {
    "openai": "https://api.openai.com/v1",
    "gemini": "https://generativelanguage.googleapis.com/v1beta",
}

IMAGE_ENV_KEYS = {
    "openai": ("ENSEMBLE_IMAGE_API_KEY", "OPENAI_API_KEY"),
    "gemini": ("ENSEMBLE_IMAGE_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY"),
    "custom": ("ENSEMBLE_IMAGE_API_KEY",),
}

RENDER_PROMPT_VERSION = 1

# ---------- countries & store registry ----------
# profile.country decides which shops search fans out over. It is deliberately
# separate from profile.currency (display denomination). Every vendor entry is
# {name, domain, currency, country, platform, ...} where platform is one of
# "shein" | "hm" | "terminalx" | "shopify" | "shopify_html".
# H&M needs market + locale because the Israeli and US storefronts share
# www2.hm.com. Terminal X renders its search catalog in window.__INITIAL_STATE__
# and is queried in Hebrew ("lang": "he"). Fox, Renuar, Adika, Twentyfourseven,
# Story, Steve Madden IL and Belle & Sue are Israeli Shopify shops queried via
# their storefront search page ("shopify_html") with Hebrew search terms.
# Registry entries are only defaults: the client can remove or add shops per
# country in Settings.
COUNTRIES = {
    "IL": {
        "code": "IL",
        "name": "Israel",
        "currency": "ILS",
        "stores": [
            {"name": "SHEIN", "domain": "il.shein.com", "currency": "ILS", "platform": "shein"},
            {"name": "H&M Israel", "domain": "www2.hm.com", "currency": "ILS", "platform": "hm",
             "market": "hw_il", "locale": ""},
            {"name": "Terminal X", "domain": "www.terminalx.com", "currency": "ILS",
             "platform": "terminalx", "lang": "he"},
            {"name": "Fox", "domain": "fox.co.il", "currency": "ILS", "platform": "shopify_html",
             "lang": "he",
             # Fox's storefront is shared by women/men/kids/baby lines; its search
             # taxonomy has a department filter without which "dress" returns mostly
             # baby clothes.
             "department": {"filter": "filter.p.m.custom.prep1",
                            "female": "נשים", "neutral": "נשים", "male": "גברים"}},
            {"name": "Renuar", "domain": "renuar.co.il", "currency": "ILS",
             "platform": "shopify_html", "lang": "he"},
            {"name": "Adika", "domain": "adikastyle.com", "currency": "ILS",
             "platform": "shopify_html", "lang": "he"},
            {"name": "Twentyfourseven", "domain": "twentyfourseven.co.il", "currency": "ILS",
             "platform": "shopify_html", "lang": "he"},
            {"name": "Story", "domain": "storyonline.co.il", "currency": "ILS",
             "platform": "shopify_html", "lang": "he",
             "department": {"filter": "filter.p.m.custom._gender",
                            "female": "נשים", "neutral": "נשים", "male": "גברים"}},
            {"name": "Steve Madden IL", "domain": "stevemadden.co.il", "currency": "ILS",
             "platform": "shopify_html", "lang": "he"},
            {"name": "Belle & Sue", "domain": "belleandsue.co.il", "currency": "ILS",
             "platform": "shopify_html", "lang": "he"},
            {"name": "Sack's", "domain": "sacksfashion.com", "currency": "ILS", "platform": "shopify"},
            {"name": "Tres", "domain": "trestlv.com", "currency": "ILS", "platform": "shopify"},
            {"name": "Holyland Civilians", "domain": "holylandcivilians.com", "currency": "ILS",
             "platform": "shopify"},
        ],
    },
    "US": {
        "code": "US",
        "name": "United States",
        "currency": "USD",
        "stores": [
            {"name": "SHEIN", "domain": "us.shein.com", "currency": "USD", "platform": "shein"},
            {"name": "H&M US", "domain": "www2.hm.com", "currency": "USD", "platform": "hm",
             "market": "hw_us", "locale": "en_US"},
            {"name": "Edikted", "domain": "edikted.com", "currency": "USD", "platform": "shopify"},
            {"name": "Fashion Nova", "domain": "fashionnova.com", "currency": "USD", "platform": "shopify"},
            {"name": "Oh Polly", "domain": "ohpolly.com", "currency": "USD", "platform": "shopify"},
            {"name": "Gymshark", "domain": "gymshark.com", "currency": "USD", "platform": "shopify"},
            {"name": "White Fox Boutique", "domain": "whitefoxboutique.com", "currency": "USD",
             "platform": "shopify"},
            {"name": "Meshki", "domain": "meshki.com", "currency": "USD", "platform": "shopify"},
            {"name": "Brandy Melville", "domain": "brandymelvilleusa.com", "currency": "USD",
             "platform": "shopify"},
            {"name": "Allbirds", "domain": "allbirds.com", "currency": "USD", "platform": "shopify"},
            {"name": "Motel Rocks", "domain": "motelrocks.com", "currency": "GBP", "platform": "shopify"},
        ],
    },
}

COUNTRY_OPTIONS = [
    {"code": country["code"], "name": country["name"], "currency": country["currency"]}
    for country in COUNTRIES.values()
]


def _clone(value):
    return json.loads(json.dumps(value))


def _bare_domain(value: str) -> str:
    text = str(value or "").strip().lower()
    text = text.replace("https://", "").replace("http://", "")
    text = text.split("/")[0]
    return text[4:] if text.startswith("www.") else text


def normalize_country(value, fallback: str = "IL") -> str:
    code = str(value or "").strip().upper()
    return code if code in COUNTRIES else fallback


def country_name(value) -> str:
    return COUNTRIES[normalize_country(value)]["name"]


def stores_for_country(country) -> list:
    code = normalize_country(country)
    return [dict(_clone(store), country=code) for store in COUNTRIES[code]["stores"]]


def registry_store(domain, country=None):
    wanted = _bare_domain(domain)
    if not wanted:
        return None
    codes = [normalize_country(country)] if country else list(COUNTRIES)
    for code in codes:
        for store in COUNTRIES[code]["stores"]:
            if _bare_domain(store["domain"]) == wanted:
                return dict(_clone(store), country=code)
    return None


def infer_platform(domain) -> str:
    value = _bare_domain(domain)
    if value == "shein.com" or value.endswith(".shein.com"):
        return "shein"
    if value == "hm.com" or value in ("www.hm.com", "www2.hm.com", "m.hm.com"):
        return "hm"
    if value == "terminalx.com" or value.endswith(".terminalx.com"):
        return "terminalx"
    return "shopify"


def normalize_vendor(vendor, fallback_country: str = "IL"):
    """Canonical shop entry, filling platform/market defaults from the registry."""
    if not isinstance(vendor, dict) or not vendor.get("domain"):
        return None
    raw_domain = _bare_domain(vendor["domain"])
    if not raw_domain:
        return None
    country = normalize_country(vendor.get("country") or fallback_country)
    reg = registry_store(raw_domain, country) or registry_store(raw_domain)
    entry_country = normalize_country(reg["country"]) if (reg and not vendor.get("country")) else country
    entry = {
        "name": str(vendor.get("name") or (reg or {}).get("name") or raw_domain).strip(),
        "domain": str(reg["domain"] if reg else raw_domain).strip().lower(),
        "currency": str(vendor.get("currency") or (reg or {}).get("currency") or "USD").upper(),
        "country": entry_country,
        "platform": str(vendor.get("platform") or (reg or {}).get("platform")
                        or infer_platform(raw_domain)),
    }
    market = vendor.get("market") or (reg or {}).get("market")
    if market:
        entry["market"] = str(market)
    if "locale" in vendor:
        entry["locale"] = str(vendor.get("locale") or "")
    elif reg and "locale" in reg:
        entry["locale"] = str(reg.get("locale") or "")
    lang = vendor.get("lang") or vendor.get("search_lang") or (reg or {}).get("lang")
    if lang:
        entry["lang"] = str(lang)
    department = vendor.get("department") or (reg or {}).get("department")
    if isinstance(department, dict) and department.get("filter"):
        entry["department"] = _clone(department)
    return entry


def vendors_for_country(vendors, country) -> list:
    code = normalize_country(country)
    return [entry for entry in (vendors or [])
            if isinstance(entry, dict) and normalize_country(entry.get("country")) == code]


DEFAULT_VENDORS = stores_for_country("IL")


def _path(name: str) -> str:
    return os.path.join(DATA_DIR, f"{name}.json")


def ensure_dirs() -> None:
    os.makedirs(MEDIA_DIR, exist_ok=True)


def read(name: str, default: Any) -> Any:
    ensure_dirs()
    with _lock:
        try:
            with open(_path(name), "r", encoding="utf-8") as fh:
                return json.load(fh)
        except (OSError, ValueError):
            return json.loads(json.dumps(default))


def write(name: str, value: Any) -> Any:
    ensure_dirs()
    with _lock:
        tmp = _path(name) + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(value, fh, indent=2, ensure_ascii=False)
        os.replace(tmp, _path(name))
    return value


_SHOE_SYSTEMS = {"EU", "US", "UK", "CM"}


def default_shoe_system(country: str = "IL") -> str:
    return "US" if normalize_country(country) == "US" else "EU"


def normalize_shoe_system(value, country: str = "IL") -> str:
    code = str(value or "").strip().upper()
    return code if code in _SHOE_SYSTEMS else default_shoe_system(country)


def default_profile_for_country(country: str = "IL") -> dict:
    code = normalize_country(country)
    profile = dict(DEFAULT_PROFILE)
    if code == "US":
        profile.update({
            "country": "US",
            "currency": "USD",
            "budget": 150,
            "unit": "in",
            "shoe_size_system": "US",
        })
    else:
        profile.update({
            "country": "IL",
            "currency": "ILS",
            "budget": 500,
            "unit": "cm",
            "shoe_size_system": "EU",
        })
    return profile


def load_profile() -> dict:
    stored = read("profile", {})
    fallback_country = normalize_country(stored.get("country")) if isinstance(stored, dict) and stored else "IL"
    profile = default_profile_for_country(fallback_country)
    if isinstance(stored, dict):
        profile.update({k: v for k, v in stored.items() if k in DEFAULT_PROFILE or k == "updated_at"})
    profile["country"] = normalize_country(profile.get("country"), fallback_country)
    raw_gender = str(profile.get("gender") or "neutral").strip().lower()
    profile["gender"] = raw_gender if raw_gender in ("female", "male", "neutral") else "neutral"
    if isinstance(stored, dict) and "gender_confirmed" in stored:
        profile["gender_confirmed"] = bool(stored.get("gender_confirmed"))
    else:
        profile["gender_confirmed"] = profile["gender"] in ("female", "male")
    raw_shoe = profile.get("shoe_size")
    profile["shoe_size"] = "" if raw_shoe is None else str(raw_shoe).strip()
    profile["shoe_size_system"] = normalize_shoe_system(profile.get("shoe_size_system"), profile["country"])
    raw_age = profile.get("age")
    if raw_age not in (None, ""):
        try:
            n = float(raw_age)
            profile["age"] = int(round(n)) if n > 0 else None
        except (TypeError, ValueError):
            profile["age"] = None
    else:
        profile["age"] = None
    return profile


def save_profile(patch: dict) -> dict:
    profile = load_profile()
    previous_country = normalize_country(profile.get("country"))
    patch = patch or {}
    for key, value in patch.items():
        if key not in DEFAULT_PROFILE:
            continue
        if key == "country":
            profile[key] = normalize_country(value, previous_country)
        elif key == "gender":
            raw_gender = str(value or "neutral").strip().lower()
            profile["gender"] = raw_gender if raw_gender in ("female", "male", "neutral") else "neutral"
            if "gender_confirmed" not in patch:
                profile["gender_confirmed"] = True
        elif key == "gender_confirmed":
            profile["gender_confirmed"] = bool(value)
        elif key == "shoe_size":
            profile[key] = "" if value is None else str(value).strip()
        elif key == "shoe_size_system":
            profile[key] = normalize_shoe_system(value, profile["country"])
        elif key == "age":
            if value in (None, ""):
                profile[key] = None
            else:
                try:
                    n = float(value)
                    profile[key] = int(round(n)) if n > 0 else None
                except (TypeError, ValueError):
                    profile[key] = None
        else:
            profile[key] = value
    if "shoe_size_system" not in patch and profile.get("country") != previous_country and not profile.get("shoe_size"):
        profile["shoe_size_system"] = default_shoe_system(profile["country"])
    profile["updated_at"] = int(time.time())
    write("profile", profile)
    if profile.get("country") != previous_country:
        seed_country_vendors(profile["country"])
    return profile


def load_settings() -> dict:
    settings = json.loads(json.dumps(DEFAULT_SETTINGS))
    stored = read("settings", {})
    if isinstance(stored, dict):
        image = stored.pop("image", None)
        prompt2bot = stored.pop("prompt2bot", None)
        settings.update(stored)
        if isinstance(image, dict):
            settings["image"].update({k: v for k, v in image.items() if k in settings["image"]})
        if isinstance(prompt2bot, dict):
            settings["prompt2bot"].update({
                k: v for k, v in prompt2bot.items() if k in settings["prompt2bot"]
            })
    return settings


def save_settings(patch: dict) -> dict:
    settings = load_settings()
    for key in ("provider", "model", "base_url", "api_key"):
        if key in patch:
            settings[key] = str(patch.get(key) or "").strip()
    image_patch = patch.get("image")
    if isinstance(image_patch, dict):
        image = settings["image"]
        for key in ("provider", "model", "base_url"):
            if key in image_patch:
                image[key] = str(image_patch.get(key) or "").strip()
        if image_patch.get("clear_key"):
            image["api_key"] = ""
        elif image_patch.get("api_key"):
            image["api_key"] = str(image_patch["api_key"]).strip()
    p2b_patch = patch.get("prompt2bot")
    if isinstance(p2b_patch, dict):
        p2b = settings["prompt2bot"]
        if "enabled" in p2b_patch:
            p2b["enabled"] = bool(p2b_patch.get("enabled"))
        for key in ("bot_id", "public_id", "bot_name"):
            if key in p2b_patch:
                p2b[key] = str(p2b_patch.get(key) or "").strip()
        if "base_url" in p2b_patch:
            p2b["base_url"] = str(p2b_patch.get("base_url") or "").strip().rstrip("/")
        if p2b_patch.get("clear_token"):
            p2b["api_token"] = ""
            p2b["webhook_secret"] = ""
            p2b["public_id"] = ""
            p2b["configured_at"] = 0
        elif p2b_patch.get("api_token"):
            p2b["api_token"] = str(p2b_patch["api_token"]).strip()
        if p2b_patch.get("webhook_secret"):
            p2b["webhook_secret"] = str(p2b_patch["webhook_secret"]).strip()
        if "configured_at" in p2b_patch:
            p2b["configured_at"] = int(p2b_patch.get("configured_at") or 0)
        if "last_error" in p2b_patch:
            p2b["last_error"] = str(p2b_patch.get("last_error") or "")
    write("settings", settings)
    try:
        os.chmod(_path("settings"), 0o600)
    except OSError:
        pass
    return settings


def p2b_config() -> dict:
    """Resolve prompt2bot credentials without ever returning the secrets to the UI."""
    settings = load_settings()
    p2b = settings.get("prompt2bot") or {}
    token = str(p2b.get("api_token") or "").strip()
    token_source = "settings" if token else ""
    if not token:
        token = str(os.environ.get("P2B_API_TOKEN") or os.environ.get("PROMPT2BOT_API_TOKEN") or "").strip()
        token_source = "environment" if token else ""
    bot_id = str(p2b.get("bot_id") or "").strip()
    if not bot_id:
        bot_id = str(os.environ.get("P2B_BOT_ID") or os.environ.get("PROMPT2BOT_BOT_ID") or "").strip()
    base_url = str(p2b.get("base_url") or "").strip().rstrip("/")
    public_id = str(p2b.get("public_id") or "").strip()
    secret = str(p2b.get("webhook_secret") or "").strip()
    return {
        "enabled": bool(p2b.get("enabled")),
        "token": token,
        "token_source": token_source,
        "bot_id": bot_id,
        "public_id": public_id,
        "bot_name": str(p2b.get("bot_name") or "").strip(),
        "base_url": base_url,
        "webhook_secret": secret,
        "configured_at": int(p2b.get("configured_at") or 0),
        "last_error": str(p2b.get("last_error") or ""),
        "ready": bool(token and bot_id and public_id),
        "tools_ready": bool(token and bot_id and public_id and base_url and secret),
        "chat_ready": bool(p2b.get("enabled") and token and bot_id and public_id),
    }


def image_config() -> dict:
    """Resolve the provider, model, endpoint and key used for mannequin renders."""
    settings = load_settings()
    chat_provider = settings.get("provider") or "openai"
    image = settings.get("image") or {}

    raw = str(image.get("provider") or "").strip().lower()
    provider = raw
    if raw == "none":
        provider = ""
    # Nano Banana (Gemini) is the default renderer: it composites several
    # product photos into one scene quickly and at a flat per-image price.
    # An explicit OpenAI/Custom choice is still honored.
    elif not raw:
        provider = "gemini"
    if provider not in IMAGE_MODELS:
        provider = ""

    model = str(image.get("model") or "").strip() or IMAGE_MODELS.get(provider, "")
    base_url = str(image.get("base_url") or "").strip() or IMAGE_BASE_URLS.get(provider, "")

    key = str(image.get("api_key") or "").strip()
    own_key = bool(key)
    if not key and provider and provider == chat_provider:
        key = str(settings.get("api_key") or "").strip()
    key_source = "settings" if key else ""
    if not key:
        for name in IMAGE_ENV_KEYS.get(provider, ()) if provider else ():
            if os.environ.get(name):
                key = os.environ[name]
                key_source = "environment"
                break

    return {
        "choice": raw,
        "provider": provider,
        "model": model,
        "base_url": base_url.rstrip("/"),
        "key": key,
        "key_source": key_source,
        "own_key": own_key,
        "has_key": bool(key),
        "ready": bool(provider and model and base_url and (key or provider == "custom")),
    }


def _env_key_available() -> bool:
    names = ("ENSEMBLE_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "OPENROUTER_API_KEY",
             "GEMINI_API_KEY", "GOOGLE_API_KEY")
    return any(os.environ.get(name) for name in names)


def public_settings() -> dict:
    settings = load_settings()
    image = image_config()
    p2b = p2b_config()
    return {
        "provider": settings.get("provider", "openai"),
        "model": settings.get("model", ""),
        "base_url": settings.get("base_url", ""),
        "has_key": bool(settings.get("api_key")) or _env_key_available(),
        "key_source": "settings" if settings.get("api_key") else ("environment" if _env_key_available() else ""),
        "image": {
            "choice": image["choice"],
            "provider": image["provider"],
            "model": image["model"],
            "base_url": image["base_url"],
            "has_key": image["has_key"],
            "own_key": image["own_key"],
            "key_source": image["key_source"],
            "ready": image["ready"],
            "options": dict(IMAGE_MODELS),
        },
        "prompt2bot": {
            "enabled": p2b["enabled"],
            "has_token": bool(p2b["token"]),
            "token_source": p2b["token_source"],
            "bot_id": p2b["bot_id"],
            "public_id": p2b["public_id"],
            "bot_name": p2b["bot_name"],
            "base_url": p2b["base_url"],
            "has_webhook_secret": bool(p2b["webhook_secret"]),
            "ready": p2b["ready"],
            "tools_ready": p2b["tools_ready"],
            "chat_ready": p2b["chat_ready"],
            "configured_at": p2b["configured_at"],
            "last_error": p2b["last_error"],
        },
    }


def load_wardrobe() -> dict:
    data = read("wardrobe", {"items": {}})
    if not isinstance(data, dict) or not isinstance(data.get("items"), dict):
        return {"items": {}}
    return data


def save_wardrobe(wardrobe: dict) -> dict:
    write("wardrobe", wardrobe)
    return wardrobe


def load_outfit() -> dict:
    data = read("outfit", {"item_ids": [], "title": "", "updated_at": 0})
    if not isinstance(data, dict):
        data = {"item_ids": [], "title": "", "updated_at": 0}
    data.setdefault("item_ids", [])
    data.setdefault("title", "")
    return data


def save_outfit(outfit: dict) -> dict:
    outfit["updated_at"] = int(time.time())
    write("outfit", outfit)
    return outfit


def load_looks() -> dict:
    data = read("looks", {"looks": []})
    if not isinstance(data, dict) or not isinstance(data.get("looks"), list):
        return {"looks": []}
    looks = []
    for entry in data["looks"]:
        if not isinstance(entry, dict) or not entry.get("id"):
            continue
        ids = entry.get("item_ids")
        if not isinstance(ids, list):
            continue
        looks.append({
            "id": str(entry["id"]),
            "title": str(entry.get("title") or ""),
            "item_ids": [str(item_id) for item_id in ids if item_id],
            "created_at": int(entry.get("created_at") or 0),
            "updated_at": int(entry.get("updated_at") or 0),
        })
    return {"looks": looks}


def save_looks(data: dict) -> dict:
    looks = data.get("looks") if isinstance(data, dict) and isinstance(data.get("looks"), list) else []
    payload = {"looks": looks}
    write("looks", payload)
    return payload


CATALOG_TTL_SECONDS = 3 * 60 * 60
CATALOG_MAX = 80


def load_catalog() -> dict:
    """Recent search results, kept so set_outfit can fill the board on one turn."""
    data = read("catalog", {"items": {}, "at": 0})
    if not isinstance(data, dict) or not isinstance(data.get("items"), dict):
        return {"items": {}, "at": 0}
    at = int(data.get("at") or 0)
    if not at or time.time() - at > CATALOG_TTL_SECONDS:
        return {"items": {}, "at": 0}
    return {"items": data["items"], "at": at}


def remember_catalog(items: List[dict]) -> dict:
    data = load_catalog()
    next_items = dict(data["items"])
    for item in items or []:
        if isinstance(item, dict) and item.get("id") and item.get("url"):
            next_items[str(item["id"])] = item
    recent = list(next_items.items())[-CATALOG_MAX:]
    payload = {"items": dict(recent), "at": int(time.time())}
    write("catalog", payload)
    return payload


def load_chat() -> dict:
    data = read("chat", {"messages": []})
    if not isinstance(data, dict) or not isinstance(data.get("messages"), list):
        return {"messages": []}
    return data


def save_chat(messages: list) -> dict:
    data = {"messages": messages[-80:]}
    write("chat", data)
    return data


# ---------- outbound store-link clicks ----------
# Only aggregate counters plus product ids are kept (no IPs, user agents, etc.).

CLICK_KINDS = ("shop", "cart")


def _count(value) -> int:
    try:
        return max(0, int(value or 0))
    except (TypeError, ValueError):
        return 0


def _empty_clicks() -> dict:
    return {
        "total_clicks": 0,
        "clicks_by_kind": {},
        "clicks_by_store": {},
        "clicks_by_day": {},
        "unique_items_clicked": 0,
        "last_click_at": 0,
        "items": {},
    }


def click_store_name(item: dict, fallback: str = "") -> str:
    """Shop name for a click, preferring the wardrobe item over the request."""
    name = str((item or {}).get("vendor") or (item or {}).get("domain") or "").strip()
    if not name:
        name = str(fallback or "").strip()
    return name[:80] or "unknown"


def load_clicks() -> dict:
    data = read("clicks", {})
    clicks = _empty_clicks()
    if not isinstance(data, dict):
        return clicks
    for key in ("total_clicks", "unique_items_clicked", "last_click_at"):
        clicks[key] = _count(data.get(key))
    for key in ("clicks_by_kind", "clicks_by_store", "clicks_by_day", "items"):
        bucket = data.get(key)
        if isinstance(bucket, dict):
            clicks[key] = {str(k): _count(v) for k, v in bucket.items()}
    if clicks["items"]:
        clicks["unique_items_clicked"] = len(clicks["items"])
    return clicks


def clicks_summary(clicks: dict | None = None) -> dict:
    clicks = load_clicks() if clicks is None else clicks
    return {
        key: clicks[key]
        for key in ("total_clicks", "clicks_by_kind", "clicks_by_store",
                    "clicks_by_day", "unique_items_clicked", "last_click_at")
    }


def record_click(item_id: str, kind: str, store_name: str) -> dict:
    now = int(time.time())
    day = time.strftime("%Y-%m-%d", time.gmtime(now))
    with _lock:
        clicks = load_clicks()
        clicks["total_clicks"] += 1
        clicks["clicks_by_kind"][kind] = clicks["clicks_by_kind"].get(kind, 0) + 1
        clicks["clicks_by_store"][store_name] = clicks["clicks_by_store"].get(store_name, 0) + 1
        clicks["clicks_by_day"][day] = clicks["clicks_by_day"].get(day, 0) + 1
        clicks["items"][item_id] = clicks["items"].get(item_id, 0) + 1
        clicks["unique_items_clicked"] = len(clicks["items"])
        clicks["last_click_at"] = now
        write("clicks", clicks)
        return clicks


def _vendor_key(entry: dict) -> str:
    return f"{normalize_country(entry.get('country'))}|{_bare_domain(entry.get('domain'))}|{entry.get('market') or ''}"


def _clean_vendor_list(data) -> list:
    clean, seen = [], set()
    for vendor in data or []:
        entry = normalize_vendor(vendor)
        if not entry:
            continue
        key = _vendor_key(entry)
        if key in seen:
            continue
        seen.add(key)
        clean.append(entry)
    return clean


def merge_default_vendors(vendors, country: str = "IL", removed=None) -> list:
    """Merge newly added registry defaults onto a saved vendor list without
    losing custom stores or re-adding stores the user explicitly removed."""
    clean = _clean_vendor_list(vendors)
    removed_set = {str(k) for k in (removed or [])} if isinstance(removed, (list, set, tuple)) else set()
    seen = {_vendor_key(entry) for entry in clean}
    countries = [normalize_country(country)]
    for entry in clean:
        code = normalize_country(entry.get("country"))
        if code not in countries:
            countries.append(code)

    for code in countries:
        for store in stores_for_country(code):
            key = _vendor_key(store)
            if key in seen or key in removed_set:
                continue
            seen.add(key)
            clean.append(store)
    return clean


def load_vendors() -> list:
    # No stored file yet means the list simply follows the profile's country.
    country = normalize_country(load_profile().get("country"))
    data = read("vendors", None)
    removed = read("vendors_removed", [])
    if not isinstance(data, list) or not data:
        return merge_default_vendors([], country, removed)
    merged = merge_default_vendors(data, country, removed)
    return merged or stores_for_country(country)


def seed_country_vendors(country) -> list:
    """Called when the country changes.

    If the client never customised their shops the defaults follow the new
    country automatically; otherwise the new country's registry stores are
    added alongside whatever is already there, so switching back keeps earlier
    removals and additions intact.
    """
    code = normalize_country(country)
    data = read("vendors", None)
    if not isinstance(data, list) or not data:
        return stores_for_country(code)
    removed = read("vendors_removed", [])
    clean = _clean_vendor_list(data)
    if not any(entry["country"] == code for entry in clean):
        merged = merge_default_vendors(clean, code, removed)
        save_vendors(merged)
        return merged
    return merge_default_vendors(clean, code, removed)


def save_vendors(vendors: list) -> list:
    active_country = normalize_country(load_profile().get("country"))
    prev_raw = read("vendors", None)
    prev_removed = read("vendors_removed", [])
    removed = {str(k) for k in prev_removed} if isinstance(prev_removed, list) else set()
    next_clean = _clean_vendor_list(vendors)
    next_keys = {_vendor_key(entry) for entry in next_clean}

    countries = {active_country}
    if isinstance(prev_raw, list):
        for entry in _clean_vendor_list(prev_raw):
            countries.add(entry["country"])
    for entry in next_clean:
        countries.add(entry["country"])

    for code in countries:
        for store in stores_for_country(code):
            key = _vendor_key(store)
            if key in next_keys:
                removed.discard(key)
            else:
                removed.add(key)

    write("vendors_removed", sorted(removed))
    write("vendors", next_clean)
    return load_vendors()


# ---------- mannequin renders ----------

def outfit_signature(items: list) -> str:
    """A stable key for "these pieces, in this set" plus the prompt revision."""
    ids = sorted(str(item.get("id") or "") for item in items)
    raw = f"v{RENDER_PROMPT_VERSION}|" + "|".join(ids)
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()


def load_renders() -> dict:
    data = read("renders", {})
    return data if isinstance(data, dict) else {}


def render_for(items: list) -> dict:
    """Return the cached render for this exact set of pieces, or None."""
    if not items:
        return None
    entry = load_renders().get(outfit_signature(items))
    if not isinstance(entry, dict) or not entry.get("file"):
        return None
    if not os.path.isfile(os.path.join(MEDIA_DIR, os.path.basename(entry["file"]))):
        return None
    return entry


def save_render(items: list, entry: dict) -> dict:
    renders = load_renders()
    renders[outfit_signature(items)] = entry
    # Keep the cache small, but never evict an image a saved look can jump
    # back to: saved looks protect their render signatures.
    if len(renders) > 24:
        protected = set()
        for look in load_looks().get("looks", []):
            protected.add(outfit_signature([{"id": item_id} for item_id in look.get("item_ids", [])]))
        removable = sorted(
            (key for key in renders if key not in protected),
            key=lambda k: renders[k].get("created_at", 0),
        )
        total = len(renders)
        for key in removable:
            if total <= 24:
                break
            old = renders.pop(key, None)
            total -= 1
            if old and old.get("file"):
                try:
                    os.remove(os.path.join(MEDIA_DIR, os.path.basename(old["file"])))
                except OSError:
                    pass
    write("renders", renders)
    return entry
