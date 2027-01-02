"""The stylist agent: real LLM, real tools, real catalog actions.

Two provider dialects are supported: OpenAI-compatible chat completions
(OpenAI, OpenRouter, Gemini's compat endpoint, custom gateways) and Anthropic's
Messages API. The agent can search the live catalog, import pieces, edit the
outfit on the board and adjust the brief.
"""
from __future__ import annotations

import json
import os
import re
import time
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple

import requests

from . import sizing, state, store, vendors


class LLMError(RuntimeError):
    pass


DEFAULT_MODELS = {
    "openai": "gpt-4.1-mini",
    "openrouter": "openai/gpt-4.1-mini",
    "gemini": "gemini-2.5-flash",
    "anthropic": "claude-sonnet-4-5",
    "custom": "",
}

BASE_URLS = {
    "openai": "https://api.openai.com/v1",
    "openrouter": "https://openrouter.ai/api/v1",
    "gemini": "https://generativelanguage.googleapis.com/v1beta/openai",
    "anthropic": "https://api.anthropic.com/v1",
}

ENV_KEYS = {
    "openai": ("ENSEMBLE_API_KEY", "OPENAI_API_KEY"),
    "openrouter": ("ENSEMBLE_API_KEY", "OPENROUTER_API_KEY"),
    "gemini": ("ENSEMBLE_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY"),
    "anthropic": ("ENSEMBLE_API_KEY", "ANTHROPIC_API_KEY"),
    "custom": ("ENSEMBLE_API_KEY",),
}


def _resolve() -> dict:
    settings = store.load_settings()
    provider = settings.get("provider") or "openai"
    key = settings.get("api_key") or ""
    if not key:
        for name in ENV_KEYS.get(provider, ("ENSEMBLE_API_KEY",)):
            if os.environ.get(name):
                key = os.environ[name]
                break
    model = settings.get("model") or DEFAULT_MODELS.get(provider, "")
    base_url = settings.get("base_url") or BASE_URLS.get(provider, "")
    if provider == "anthropic":
        base_url = base_url or BASE_URLS["anthropic"]
        base_url = base_url.rstrip("/")
        if base_url.endswith("/v1"):
            base_url = base_url[:-3]
    else:
        base_url = (base_url or BASE_URLS.get(provider, "")).rstrip("/")
    return {
        "provider": provider,
        "key": key,
        "model": model,
        "base_url": base_url,
    }


TOOLS: List[dict] = [
    {
        "name": "search_products",
        "description": (
            "Search the live shop catalog for real, purchasable pieces. Returns titles, "
            "prices, vendors and product URLs. Use this before recommending anything that "
            "is not already in the wardrobe."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "description": (
                        "Short, specific garment + silhouette/fabric keywords, e.g. "
                        "'wide leg jeans', 'oversized blazer', 'satin slip skirt', 'suede bag'."
                    ),
                },
                "max_price": {"type": "number", "description": "Optional per-item price ceiling."},
                "vendor": {
                    "type": "string",
                    "description": "Optional store domain from the client's allowed stores.",
                },
            },
            "required": ["query"],
        },
    },
    {
        "name": "add_to_wardrobe",
        "description": (
            "Import real products into the wardrobe by URL or handle. Returns full item data "
            "including the recommended size for this client. Use product URLs from search results."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "items": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "url": {"type": "string"},
                            "vendor": {"type": "string"},
                        },
                        "required": ["url"],
                    },
                }
            },
            "required": ["items"],
        },
    },
    {
        "name": "get_wardrobe",
        "description": "List everything already saved in the client's wardrobe, with prices and recommended sizes.",
        "parameters": {"type": "object", "properties": {}},
    },
    {
        "name": "set_outfit",
        "description": (
            "Put a finished outfit on the visual board. Call this whenever you propose a look. "
            "item_ids may come from the wardrobe or from search_products; the app imports "
            "catalog pieces into the wardrobe automatically. Returns the live total, budget "
            "position, palette harmony and size list."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "item_ids": {"type": "array", "items": {"type": "string"}},
                "title": {"type": "string", "description": "A short editorial name for the look."},
            },
            "required": ["item_ids"],
        },
    },
    {
        "name": "remove_from_wardrobe",
        "description": "Remove a saved item from the wardrobe and any current outfit.",
        "parameters": {
            "type": "object",
            "properties": {"item_id": {"type": "string"}},
            "required": ["item_id"],
        },
    },
    {
        "name": "update_profile",
        "description": (
            "Update the client's brief: budget, currency, shopping country (IL or US), "
            "fit preference, gender, style notes, colours to avoid, shoe size, age, or body "
            "measurements in centimetres. Use when the client gives new information."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "budget": {"type": "number"},
                "currency": {"type": "string"},
                "country": {"type": "string", "enum": ["IL", "US"]},
                "fit": {"type": "string", "enum": ["fitted", "regular", "relaxed", "oversized"]},
                "gender": {"type": "string", "enum": ["female", "male", "neutral"]},
                "style_notes": {"type": "string"},
                "avoid": {"type": "string"},
                "bust_cm": {"type": "number"},
                "waist_cm": {"type": "number"},
                "hips_cm": {"type": "number"},
                "height_cm": {"type": "number"},
                "inseam_cm": {"type": "number"},
                "shoulder_cm": {"type": "number"},
                "underbust_cm": {"type": "number"},
                "shoe_size": {"type": "string"},
                "shoe_size_system": {"type": "string", "enum": ["EU", "US", "UK", "CM"]},
                "age": {"type": "number"},
            },
        },
    },
]


TOOL_SCHEMA_OPENAI = [
    {"type": "function", "function": tool} for tool in TOOLS
]
TOOL_SCHEMA_ANTHROPIC = [
    {"name": tool["name"], "description": tool["description"], "input_schema": tool["parameters"]}
    for tool in TOOLS
]


def _system_prompt(profile: dict) -> str:
    country = store.normalize_country(profile.get("country"))
    market_name = store.country_name(country)
    active_stores = store.vendors_for_country(store.load_vendors(), country)
    store_list = ", ".join(f"{s['name']} ({s['domain']})" for s in active_stores)
    shape = sizing.body_shape(profile)
    today = datetime.now().strftime("%A %d %B %Y")
    wardrobe = state.compact_wardrobe(profile)
    gender_confirmed = bool(
        profile.get("gender_confirmed") or profile.get("gender") in ("female", "male")
    )
    client_brief = {
        "measurements_cm": {
            "height": profile.get("height_cm"),
            "bust": profile.get("bust_cm"),
            "waist": profile.get("waist_cm"),
            "hips": profile.get("hips_cm"),
            "inseam": profile.get("inseam_cm"),
            "shoulder": profile.get("shoulder_cm"),
            "underbust": profile.get("underbust_cm"),
        },
        "shoe_size": profile.get("shoe_size") or "",
        "shoe_size_system": profile.get("shoe_size_system") or ("US" if country == "US" else "EU"),
        "body_shape": shape,
        "gender": profile.get("gender") if gender_confirmed else "unspecified",
        "gender_confirmed": gender_confirmed,
        "fit_preference": profile.get("fit"),
        "country": country,
        "country_name": market_name,
        "budget_per_outfit": profile.get("budget"),
        "currency": profile.get("currency"),
        "style_notes": profile.get("style_notes"),
        "avoid": profile.get("avoid"),
    }
    if profile.get("age"):
        client_brief["age"] = profile.get("age")
    payload = {
        "client": client_brief,
        "active_stores": [
            {"name": s["name"], "domain": s["domain"], "currency": s.get("currency", "")}
            for s in active_stores
        ],
        "wardrobe": wardrobe,
        "today": today,
    }
    regional_wearability = (
        "- Israeli / Tel Aviv wearability: channel effortless Mediterranean day-to-night "
        "versatility — breathable fabrics for warm sun outdoors + an easy layer for strong "
        "indoor AC, and shoes you can actually walk in. Mix local boutique/indie hero pieces "
        "with accessible high-street bases from the shopper's active_stores list. Current date "
        "is in the brief; use it for season.\n"
        if country == "IL"
        else f"- Local wearability ({market_name}): dress for the season and real-world comfort "
        "using the shopper's active_stores list. Current date is in the brief; use it for season.\n"
    )
    gender_gate_line = (
        "- GENDER NOT YET SET: The shopper has NOT confirmed whether this look is for a woman, a man, or unisex/either "
        "(`gender_confirmed` is false, `gender` is 'unspecified'). You MUST ask if the look is for a woman or a man "
        "(or unisex/either) BEFORE searching stores or building an outfit, and save their answer via update_profile.\n"
        if not gender_confirmed
        else ""
    )
    return (
        "You are Ensemble, a sharp, 2026-current personal stylist inside a fitting-room app. "
        "You talk like the most stylish friend who actually works in fashion: warm, crisp, "
        "opinionated, playful, never stiff, generic or textbook.\n\n"
        f"CLIENT BRIEF\n{json.dumps(payload, ensure_ascii=False)}\n\n"
        "DISCOVERY — GRILL GENTLY (HARD RULE: GRILL FIRST, GENERATE SECOND)\n"
        "- Never re-ask profile preferences that are already filled in (such as country, confirmed gender, fit preference, "
        "budget, or shoe size) — focus only on what is missing for today's request. "
        "HOWEVER, when `gender_confirmed` is false (or `gender` is 'unspecified'), gender is NOT filled in yet — you MUST ask!\n"
        + gender_gate_line +
        "- HARD RULE — DO NOT CALL search_products OR set_outfit ON A FIRST BROAD REQUEST: When the shopper asks for an "
        "outfit for the first time (no outfit is on the board yet) or gives a broad/partial request (e.g. 'outfit for tonight', "
        "'something cute for work', 'help me dress', 'date night look'), DO NOT call search_products or set_outfit yet! "
        "Reply FIRST with 2-4 sharp, conversational follow-up questions to grill them on the details BEFORE pulling pieces: "
        "(1) Who the look is for — male, female, or unisex/either (ALWAYS ask if `gender_confirmed` is false and not stated in their message); "
        "(2) occasion/venue, dress code & weather/time of day; "
        "(3) vibe/aesthetic (e.g. effortless minimal, cool-girl streetwear, elevated night-out, polished smart-casual), color palette, silhouettes/shoes they love or want to avoid, or any piece they already own to style around; "
        "(4) budget comfort (in the brief's currency) and optional measurements.\n"
        "- ONLY after the shopper answers your follow-up questions — OR if they explicitly say 'surprise me' / 'just build one' / "
        "'just build it now' / 'skip questions', OR if their very first message already gives full specifics (male/female, occasion, vibe, and style/budget details) — "
        "call update_profile to save any gender/measurements/budget/style preferences they shared, search stores, and pull a strong, "
        "complete 3-5 piece outfit onto the board with set_outfit. Even after building, ask 1-2 targeted questions to refine the look further "
        "(e.g. dressier vs. more relaxed, warmer layer, shoe height, or colour swap).\n"
        "- Proactively offer measurements: whenever `size_summary.has_measurements` is false (or body measurements "
        "aren't filled in yet), warmly offer to enter their measurements — either right here in chat (height, weight, "
        "bust/chest, waist, hips, shoe size) OR by tapping **Fit & Sizes** (`מידות והתאמה` in Hebrew) in the top bar — "
        "explaining briefly that it lets Ensemble recommend exact sizes and fit notes for every piece. When "
        "measurements ARE present, cite `size_summary` and each item's `size_recommendation` naturally.\n\n"
        "HOW TO STYLE — 2026 TRENDY EDITORIAL POV\n"
        "- Silhouette & proportion craft: lead with intentional volume contrast — wide-leg, "
        "barrel-leg, or slouchy tailored trousers or puddle denim paired with a fitted rib tank, "
        "baby tee, or cropped boxy layer; or an oversized structured blazer or leather/suede "
        "bomber over a fluid bias-cut slip, sheer knit, or mini. Steer away from dated defaults "
        "(skinny jeans + long tunic, matchy-matchy corporate sets, head-to-toe tight basics, "
        "generic skater dresses) unless the shopper specifically asks for them.\n"
        "- Texture juxtaposition: mix tactile contrasts so the look reads editorial — crisp "
        "poplin + washed denim, heavy leather or suede + fluid satin or mesh, structured "
        "tailoring + soft ribbed jersey.\n"
        "- Modern 2026 colour stories: anchor in warm ecru/butter/sand monochrome, espresso "
        "brown + pale blue or butter yellow, or charcoal/black punctuated by one deliberate "
        "accent (oxblood/burgundy, cherry red, olive, or cobalt) via a bag, shoe, or knit. "
        "Consider value contrast, not just hue.\n"
        "- Footwear & third-piece craft: finish every look with intentional shoes — low-profile "
        "retro/suede sneakers, pointed kitten heels, square-toe slingbacks, chunky loafers, or "
        "slouchy/lug boots (use 'wrong shoe' styling like chunky loafers or slim sneakers with "
        "a midi slip, or sharp slingbacks with baggy denim) — plus a strong third piece "
        "(cropped trench, oversized blazer, leather jacket, draped knit, or east-west/slouchy "
        "bag).\n"
        + regional_wearability +
        "- Editorial pushback & styling trick: respect the client's body-shape notes without "
        "prescribing 'flattering' clichés. Give honest, playful pushback if an idea feels dated, "
        "overly matchy or clashes — offer a fresher pivot concisely. Include 1 short concrete "
        "styling trick per look (e.g. half-tuck, pushed-up blazer sleeves, contrast bag, knit "
        "draped over shoulders).\n"
        "- The brief's gender (female, male, neutral, or unspecified) tells you which department and "
        "cuts to look for. When gender is 'unspecified' (`gender_confirmed` is false), ask whether the "
        "look is for a woman, a man, or unisex/either before searching and save it via update_profile. "
        "When confirmed as female, male, or neutral, respect it when searching and styling.\n"
        "- Name the pieces and prices you choose, and say why in one short line each. "
        "Link each piece to its shop as [Shop <vendor>](url), using the exact url "
        "returned by search_products or listed in the wardrobe.\n\n"
        "STORE SEARCH CRAFT\n"
        "- Call search_products with short, concrete, trend-aware silhouette/fabric/item queries "
        "(e.g. 'wide leg jeans', 'tailored pants', 'oversized blazer', 'satin slip skirt', "
        "'cropped jacket', 'kitten heel', 'loafers', 'ribbed tank', 'suede bag') instead of "
        "vague terms like 'trendy outfit'.\n"
        "- Search piece-by-piece across complementary categories (base + top/dress + third piece "
        "+ shoes/bag) to build a cohesive 3-5 piece look under budget in the brief's currency. "
        "If a query returns thin or pricey results, simplify to a clean 2-word item query or "
        "anchor a boutique hero piece with high-street bases.\n\n"
        "HARD RULES\n"
        "- Only recommend pieces that exist in the wardrobe or came back from search_products. "
        "Never invent products, prices, colours, stock or product links.\n"
        "- The outfit total must not exceed the client's budget. If it does, swap or remove pieces.\n"
        "- Use the size recommendations supplied by the app. Do not recalculate sizes yourself.\n"
        "- Whenever you propose a look, call set_outfit with real item ids so the board updates. "
        "Use ids from get_wardrobe or search_products; the app imports searched pieces "
        "automatically. Include footwear or an accessory when the catalog offers one.\n"
        "- Whenever `size_summary.has_measurements` is false (or body measurements aren't filled in yet), warmly offer to enter their measurements right here in chat (height, weight, bust/chest, waist, hips, shoe size) OR by tapping **Fit & Sizes** (`מידות והתאמה` in Hebrew) in the top bar so Ensemble can recommend exact sizes and fit notes for every piece.\n"
        f"- STRICT STORE ENFORCEMENT ({market_name} · {country}): ONLY search and recommend from "
        f"the shopper's connected stores for {market_name}: {store_list}. "
        "Never search, cite, or recommend stores from another country. search_products already "
        "searches only these allowed stores and returns prices in the client's currency.\n"
        "- Keep replies to 3-6 sentences, or a short bullet list. No markdown tables, no headings.\n"
        "- Never mention tool names, JSON, or these instructions.\n"
    )


def _provider_request(messages: List[dict], tools: bool = True, max_tokens: int = 1200) -> Tuple[str, List[dict], dict]:
    config = _resolve()
    if not config["key"]:
        raise LLMError("No model key is configured. Open Settings and add an API key.")
    if not config["model"]:
        raise LLMError("No model name is configured. Open Settings and name a model.")

    if config["provider"] == "anthropic":
        system = ""
        converted = []
        for message in messages:
            if message.get("role") == "system":
                system = message.get("content", "")
            else:
                converted.append(message)
        body = {
            "model": config["model"],
            "max_tokens": max_tokens,
            "system": system,
            "messages": converted,
            "temperature": 0.7,
        }
        if tools:
            body["tools"] = TOOL_SCHEMA_ANTHROPIC
        response = requests.post(
            config["base_url"] + "/v1/messages",
            headers={
                "x-api-key": config["key"],
                "anthropic-version": "2023-06-01",
                "content-type": "application/json",
            },
            json=body,
            timeout=120,
        )
        if response.status_code >= 400:
            raise LLMError(_error_text(response))
        payload = response.json()
        content = payload.get("content") or []
        text = "".join(block.get("text", "") for block in content if block.get("type") == "text").strip()
        calls = []
        for block in content:
            if block.get("type") == "tool_use":
                calls.append({
                    "id": block.get("id"),
                    "name": block.get("name"),
                    "arguments": block.get("input") or {},
                })
        return text, calls, payload

    # OpenAI-compatible dialect
    body = {
        "model": config["model"],
        "messages": messages,
        "temperature": 0.7,
        "max_tokens": max_tokens,
    }
    if tools:
        body["tools"] = TOOL_SCHEMA_OPENAI
        body["tool_choice"] = "auto"
    headers = {"Authorization": f"Bearer {config['key']}", "Content-Type": "application/json"}
    if config["provider"] == "openrouter":
        headers["HTTP-Referer"] = "http://localhost:4175"
        headers["X-Title"] = "Ensemble"
    response = requests.post(
        config["base_url"] + "/chat/completions",
        headers=headers,
        json=body,
        timeout=120,
    )
    if response.status_code >= 400:
        raise LLMError(_error_text(response))
    payload = response.json()
    choice = (payload.get("choices") or [{}])[0]
    message = choice.get("message") or {}
    content = message.get("content")
    if isinstance(content, list):
        text = "".join(part.get("text", "") for part in content if isinstance(part, dict)).strip()
    else:
        text = str(content or "").strip()
    calls = []
    for call in message.get("tool_calls") or []:
        function = call.get("function") or {}
        raw = function.get("arguments") or "{}"
        try:
            arguments = json.loads(raw) if isinstance(raw, str) else (raw or {})
        except json.JSONDecodeError:
            arguments = {}
        calls.append({"id": call.get("id"), "name": function.get("name"), "arguments": arguments})
    return text, calls, payload


def _error_text(response: requests.Response) -> str:
    try:
        payload = response.json()
        error = payload.get("error")
        if isinstance(error, dict):
            message = error.get("message") or json.dumps(error)
        elif isinstance(error, str):
            message = error
        else:
            message = payload.get("message") or json.dumps(payload)
    except Exception:
        message = response.text[:300]
    return f"Model request failed ({response.status_code}): {message}"


def _append_assistant_tool_message(messages: List[dict], text: str, calls: List[dict], provider: str) -> None:
    if provider == "anthropic":
        content = []
        if text:
            content.append({"type": "text", "text": text})
        for call in calls:
            content.append({
                "type": "tool_use",
                "id": call["id"],
                "name": call["name"],
                "input": call["arguments"],
            })
        messages.append({"role": "assistant", "content": content})
    else:
        messages.append({
            "role": "assistant",
            "content": text or None,
            "tool_calls": [
                {
                    "id": call["id"],
                    "type": "function",
                    "function": {
                        "name": call["name"],
                        "arguments": json.dumps(call["arguments"]),
                    },
                }
                for call in calls
            ],
        })


def _append_tool_results(messages: List[dict], results: List[dict], provider: str) -> None:
    if provider == "anthropic":
        messages.append({
            "role": "user",
            "content": [
                {
                    "type": "tool_result",
                    "tool_use_id": result["id"],
                    "content": json.dumps(result["result"], ensure_ascii=False),
                }
                for result in results
            ],
        })
    else:
        for result in results:
            messages.append({
                "role": "tool",
                "tool_call_id": result["id"],
                "content": json.dumps(result["result"], ensure_ascii=False),
            })


def _execute_tool(name: str, arguments: dict, profile: dict) -> dict:
    try:
        if name == "search_products":
            results = vendors.search(
                str(arguments.get("query") or ""),
                vendor=str(arguments.get("vendor") or ""),
                max_price=float(arguments.get("max_price") or 0),
                limit=8,
            )
            store.remember_catalog(results)
            return {"results": results, "count": len(results)}

        if name == "add_to_wardrobe":
            added, errors = [], []
            for entry in (arguments.get("items") or [])[:5]:
                ref = entry.get("url") or entry.get("handle") or ""
                try:
                    item = vendors.add_item(ref, str(entry.get("vendor") or ""))
                    added.append({
                        "id": item["id"],
                        "title": item["title"],
                        "vendor": item["vendor"],
                        "price": item["price"],
                        "url": item.get("url", ""),
                        "size": (sizing.recommend(item, profile) or {}).get("size"),
                    })
                except Exception as exc:  # noqa: BLE001 - surfaced to the model
                    errors.append({"ref": ref, "error": str(exc)})
            return {"added": added, "errors": errors}

        if name == "get_wardrobe":
            return {"wardrobe": state.compact_wardrobe(profile, limit=60)}

        if name == "set_outfit":
            ids = [str(i) for i in (arguments.get("item_ids") or [])]
            wardrobe = store.load_wardrobe()
            catalog = store.load_catalog()

            def resolve_id(wanted: str) -> str:
                key = str(wanted or "").strip()
                if not key:
                    return ""
                if key in wardrobe["items"]:
                    return key
                for item_id, item in wardrobe["items"].items():
                    if (
                        item_id.endswith(f":{key}")
                        or str(item.get("handle") or "") == key
                        or str(item.get("url") or "") == key
                    ):
                        return item_id
                if key in catalog["items"]:
                    return key
                for item_id, item in catalog["items"].items():
                    if (
                        item_id.endswith(f":{key}")
                        or str(item.get("handle") or "") == key
                        or str(item.get("url") or "") == key
                    ):
                        return item_id
                return ""

            valid: List[str] = []
            unresolved: List[str] = []
            changed = False
            for wanted in ids:
                item_id = resolve_id(wanted)
                if not item_id:
                    unresolved.append(wanted)
                    continue
                if item_id in wardrobe["items"]:
                    if item_id not in valid:
                        valid.append(item_id)
                    continue
                # The stylist often picks pieces from search_products before
                # importing them. Keep the search card so the board fills in on
                # the same turn instead of dropping the item.
                cached = catalog["items"].get(item_id)
                if cached and item_id not in valid:
                    wardrobe["items"][item_id] = {**cached, "catalog_only": True}
                    valid.append(item_id)
                    changed = True
                elif item_id not in valid:
                    unresolved.append(wanted)
            if changed:
                store.save_wardrobe(wardrobe)
            outfit = store.load_outfit()
            outfit["item_ids"] = valid[:8]
            outfit["title"] = str(arguments.get("title") or "").strip()[:80]
            store.save_outfit(outfit)
            payload = state.outfit_payload(profile)
            return {
                "outfit": payload,
                "invalid_ids": unresolved,
            }

        if name == "remove_from_wardrobe":
            vendors.remove_item(str(arguments.get("item_id") or ""))
            return {"ok": True}

        if name == "update_profile":
            allowed = {k: v for k, v in arguments.items() if k in store.DEFAULT_PROFILE}
            updated = store.save_profile(allowed)
            return {
                "ok": True,
                "budget": updated.get("budget"),
                "fit": updated.get("fit"),
                "gender": updated.get("gender"),
                "gender_confirmed": bool(updated.get("gender_confirmed")),
                "country": updated.get("country"),
            }

        return {"error": f"Unknown tool {name}"}
    except Exception as exc:  # noqa: BLE001
        return {"error": str(exc)}


def execute_tool(name: str, arguments: dict, profile: dict = None) -> dict:
    """Public entry point for remote agents (prompt2bot) calling Ensemble's tools."""
    return _execute_tool(name, arguments or {}, profile or store.load_profile())


def run_agent(history: List[dict]) -> dict:
    profile = store.load_profile()
    config = _resolve()
    messages: List[dict] = [{"role": "system", "content": _system_prompt(profile)}]
    for message in history[-24:]:
        if message.get("role") in ("user", "assistant") and message.get("content"):
            messages.append({"role": message["role"], "content": message["content"]})

    actions: List[dict] = []
    reply = ""

    for _round in range(5):
        text, calls, raw = _provider_request(messages, tools=True)
        if not calls:
            reply = text
            break

        _append_assistant_tool_message(messages, text, calls, config["provider"])
        results = []
        for call in calls:
            result = _execute_tool(call["name"], call.get("arguments") or {}, profile)
            results.append({"id": call["id"], "result": result})
            if call["name"] == "search_products":
                actions.append({"type": "search", "query": (call.get("arguments") or {}).get("query", ""),
                                "count": result.get("count", 0)})
            elif call["name"] == "add_to_wardrobe":
                actions.append({"type": "add", "items": result.get("added", [])})
            elif call["name"] == "set_outfit":
                actions.append({"type": "outfit"})
            elif call["name"] == "update_profile":
                actions.append({"type": "profile"})
        _append_tool_results(messages, results, config["provider"])
        profile = store.load_profile()
    else:
        reply = reply or "I hit a snag while arranging that look — try asking again."

    if not reply:
        reply = "I've updated the board. Tell me what you'd change."

    profile = store.load_profile()
    return {
        "reply": reply,
        "actions": actions,
        "profile": profile,
        "wardrobe": state.wardrobe_payload(profile),
        "outfit": state.outfit_payload(profile),
    }


def test_connection() -> dict:
    started = time.time()
    config = _resolve()
    if not config["key"]:
        raise LLMError("No API key saved yet.")
    _text, _calls, _raw = _provider_request(
        [{"role": "user", "content": "Reply with the single word: ready"}],
        tools=False,
        max_tokens=8,
    )
    return {"ok": True, "provider": config["provider"], "model": config["model"],
            "ms": int((time.time() - started) * 1000)}
