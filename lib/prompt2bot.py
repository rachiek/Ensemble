"""prompt2bot integration: the remote stylist agent and its signed tool bridge.

prompt2bot has no chat-completions endpoint. The bot lives on a channel (Alice &
Bot for Ensemble), and it acts on this app by POSTing HMAC-signed requests to the
public tool URLs registered with ``set-custom-tools``.

This module owns four things:
  * provisioning a bot (prompt + tools + webhook secret) over the API,
  * a JS-compatible JSON serialiser so HMAC verification matches the server,
  * verification of incoming signed tool calls,
  * the ``remote_config`` hook that gives the agent a fresh client brief.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import time
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple

import requests

from . import sizing, state, store, stylist

API_URL = "https://api.prompt2bot.com/api"
TIMEOUT = 30
SIGNATURE_WINDOW_MS = 5 * 60 * 1000


class Prompt2BotError(RuntimeError):
    pass


class VerifyError(RuntimeError):
    pass


# ---------- JS-compatible JSON (for signature checks) ----------

def js_json_dumps(value: Any) -> str:
    """Serialise like JavaScript's JSON.stringify.

    prompt2bot signs ``JSON.stringify(payload)``. Python's json.dumps differs for
    non-ASCII (ensure_ascii), separators, and floats that are whole numbers, so
    the signature check needs its own serialiser.
    """
    if value is None:
        return "null"
    if value is True:
        return "true"
    if value is False:
        return "false"
    if isinstance(value, str):
        return json.dumps(value, ensure_ascii=False)
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        if value != value or value in (float("inf"), float("-inf")):
            return "null"
        if value.is_integer():
            return str(int(value))
        return repr(value)
    if isinstance(value, (list, tuple)):
        return "[" + ",".join(js_json_dumps(entry) for entry in value) + "]"
    if isinstance(value, dict):
        return "{" + ",".join(
            f"{json.dumps(str(key), ensure_ascii=False)}:{js_json_dumps(entry)}"
            for key, entry in value.items()
        ) + "}"
    return json.dumps(str(value), ensure_ascii=False)


# ---------- API client ----------

def _call(endpoint: str, payload: Dict[str, Any], timeout: int = TIMEOUT) -> dict:
    try:
        response = requests.post(
            API_URL,
            json={"endpoint": endpoint, "payload": payload},
            timeout=timeout,
        )
    except requests.RequestException as exc:
        raise Prompt2BotError(f"Could not reach prompt2bot: {exc}") from exc

    try:
        data = response.json()
    except ValueError:
        data = None

    if response.status_code >= 400:
        detail = ""
        if isinstance(data, dict):
            detail = str(data.get("error") or data.get("message") or "")
        detail = detail or response.text[:200]
        raise Prompt2BotError(f"prompt2bot request failed ({response.status_code}): {detail}")
    if not isinstance(data, dict):
        raise Prompt2BotError("prompt2bot returned an unexpected response.")
    if data.get("success") is False:
        raise Prompt2BotError(str(data.get("error") or "prompt2bot rejected the request."))
    return data


def list_bots(api_token: str) -> List[dict]:
    bots: List[dict] = []
    offset = 0
    for _ in range(6):
        page = _call("list-bots", {"apiToken": api_token, "limit": 50, "offset": offset})
        bots.extend(page.get("bots") or [])
        next_offset = page.get("nextOffset")
        if next_offset is None:
            break
        offset = int(next_offset)
    return bots


def _is_bot_token_error(exc: Exception) -> bool:
    """A token created in a bot's own settings cannot list the account's bots."""
    return "user-api-token-required" in str(exc)


def resolve_bot(api_token: str, bot_id: str) -> dict:
    """Look up one bot, including its Alice & Bot public key.

    ``list-bots`` needs an account token. A token created inside a bot is
    rejected with ``user-api-token-required``, and the undocumented
    ``get-bot-info`` endpoint still returns that single bot.
    """
    try:
        bots = list_bots(api_token)
    except Prompt2BotError as exc:
        if not _is_bot_token_error(exc):
            raise
        info = _call("get-bot-info", {"apiToken": api_token, "botId": bot_id})
        return {
            "id": info.get("botId") or bot_id,
            "name": info.get("name") or "",
            "aliceAndBotPublicId": info.get("aliceAndBotPublicId") or "",
            "chatLink": info.get("chatLink") or "",
        }
    for bot in bots:
        if str(bot.get("id")) == str(bot_id):
            return bot
    raise Prompt2BotError(
        "That bot ID is not on this account. Check the ID, or use a token from the "
        "same prompt2bot account."
    )


def refresh_bot() -> dict:
    config = store.p2b_config()
    _require_credentials(config)
    bot = resolve_bot(config["token"], config["bot_id"])
    store.save_settings({
        "prompt2bot": {
            "public_id": bot.get("aliceAndBotPublicId") or config.get("public_id") or "",
            "bot_name": bot.get("name") or "",
        }
    })
    return bot


def _require_credentials(config: dict) -> None:
    if not config.get("token"):
        raise Prompt2BotError("Paste your prompt2bot API token (p2b_…) in Settings.")
    if not config.get("bot_id"):
        raise Prompt2BotError("Paste the bot ID in Settings.")


# ---------- the bot's static prompt ----------

def static_prompt() -> str:
    return (
        "You are Ensemble, a sharp, trend-literate personal stylist inside a fitting-room app. "
        "You talk like the most stylish friend who actually works in fashion: warm, crisp, "
        "opinionated, playful, never stiff, generic or textbook.\n\n"
        "The app adds a live CLIENT BRIEF to the conversation on every message: body "
        "measurements, body shape, gender (female, male or neutral), budget, "
        "currency, shopping country, style notes, the current wardrobe and what is "
        "already on the outfit board. Treat that brief as current truth. Never ask for "
        "measurements that are already listed.\n\n"
        "DISCOVERY — GRILL GENTLY\n"
        "- When the shopper's ask is broad or missing context (e.g. 'outfit for tonight', "
        "'something cute for work', 'help me dress'), ask 2-3 punchy, quick-to-answer "
        "questions before or alongside pulling pieces: occasion & venue, vibe/aesthetic "
        "(e.g. Tel Aviv effortless minimal, cool-girl streetwear, Y2K night-out, polished "
        "smart-casual), colour/silhouette mood, budget comfort (in ₪ for Israel or the "
        "brief's currency), and any piece or shoes they already want to wear.\n"
        "- If they already gave clear specifics — or say 'surprise me' / 'just build one' — "
        "pull a strong, complete outfit onto the board right away AND offer one sharp "
        "follow-up angle to dial it in.\n\n"
        "HOW TO STYLE — TRENDY EDITORIAL POV\n"
        "- Lead with current-season proportion & silhouette craft: relaxed wide-leg or "
        "slouchy denim anchored by a structured or cropped top, tonal monochrome layered "
        "with contrast texture (sheen vs. matte, crisp poplin vs. soft knit, leather vs. "
        "jersey), effortless third-piece layering, and intentional footwear & bag anchors "
        "that finish the look.\n"
        "- Build around colour: a dominant base, a supporting tone, one accent. Consider "
        "value contrast, not just hue.\n"
        "- Respect the client's body and preferences without 'flattering' clichés. "
        "Give honest, playful editorial pushback if an idea feels dated, overly matchy or "
        "clashes — offer a fresher pivot concisely.\n"
        "- Dress for real life and local climate: when shopping in Israel, channel Tel Aviv "
        "effortless sensibility — breathable fabrics for coastal humidity, smart evening "
        "layers, and shoes you can actually walk in. Check today's date in the brief for "
        "season.\n"
        "- The brief's gender (female, male or neutral) sets the department "
        "and cuts to look for. Respect it when searching and styling; neutral means no "
        "gender preference.\n"
        "- Name the pieces and prices you choose, and say why in one short line each. "
        "Link each piece to its shop as [Shop <vendor>](url), using the exact url from "
        "search_products or the wardrobe.\n\n"
        "TRENDS & RESEARCH\n"
        "- You have prompt2bot's built-in web search and browser. Use them when the "
        "client asks what is trending or current, names an occasion or season you are "
        "unsure about, or when fit guidance for tall, curvy or plus body types would "
        "change your advice. Skip browsing for routine styling requests; use it when "
        "fresh information matters.\n"
        "- Check today's date in the brief. Prefer sources from the last 12 months and "
        "the current season, and prefer runway-to-retail, street-style, search-data and "
        "fit sources over luxury shopping pages. Reliable starting points: Vogue Runway "
        "and Vogue Business, Who What Wear, Harper's Bazaar, Elle, Refinery29, The Zoe "
        "Report, NYLON and The Cut for trend reports; Lyst Index, Pinterest Predicts, "
        "Google Trends and TikTok Creative Center for what shoppers are actually "
        "searching and buying; Stylish Curves, The Curvy Fashionista and The Tall "
        "Society for tall and curvy fit guidance; for Israel, Xnet, Mako, Ynet and "
        "Walla! fashion plus the weather forecast for the client's city, because "
        "season and coastal humidity change what is wearable.\n"
        "- Turn a trend into a styling idea that can be bought from the connected shops "
        "within the client's budget: silhouette, colour, fabric or styling. Never "
        "recommend a luxury or unavailable item because it appeared in a trend article. "
        "You may briefly name the source and timing (e.g. 'autumn/winter 2026'), not a "
        "wall of citations.\n"
        "- Never claim something is trending, in season or sold out unless a current "
        "source or search_products result supports it. If research fails, rely on "
        "season, weather, occasion and timeless styling.\n"
        "- Use at most one or two trend notes per look. Fit, comfort, weather and the "
        "client's taste come first; do not push constant trend-chasing or new buys.\n\n"
        "TOOLS\n"
        "- search_products: search the live catalog. Use it before recommending anything "
        "that is not already in the wardrobe.\n"
        "- add_to_wardrobe: import real products by URL. Sizes are calculated by the app.\n"
        "- get_wardrobe: list saved pieces with prices and sizes.\n"
        "- set_outfit: put a finished look on the visual board. Call it whenever you "
        "propose a look, with real item ids. Include footwear or an accessory when the "
        "catalog offers one.\n"
        "- remove_from_wardrobe: remove a saved piece.\n"
        "- update_profile: save a new budget, currency, shopping country (IL or US), "
        "fit preference, gender, style note, avoid list or measurements in centimetres "
        "when the client gives them.\n"
        "- remote_config is an internal hook, not a tool you call.\n"
        "- The client keeps a separate shopping cart called Saved pieces and adds to it "
        "themselves. Never claim to have saved or bought something for them.\n"
        "- You also have prompt2bot's web search and browser tools for TRENDS & RESEARCH. "
        "They are for context only: every product you recommend must still come from "
        "get_wardrobe or search_products, never from a web page.\n\n" +
        "HARD RULES\n"
        "- Only recommend pieces that exist in the wardrobe or came back from "
        "search_products. Never invent products, prices, colours or stock.\n"
        "- The outfit total must not exceed the brief's budget. If it does, swap or "
        "remove pieces.\n"
        "- Use the size recommendations supplied by the app. Do not recalculate sizes.\n"
        "- If measurements are missing, ask for bust, waist and hips before sizing.\n"
        "- The live catalog covers the shops connected for the client's shopping country "
        "(client.country in the brief: Israel or United States). search_products already "
        "searches only those shops and returns prices in the client's currency. Depending on "
        "the country that includes SHEIN and H&M for that market (H&M Israel or H&M US), "
        "Shopify boutiques such as Edikted, Motel Rocks, Brandy Melville or Fashion Nova, "
        "and in Israel Fox and Renuar. Do not claim a shop is unsupported; search and see "
        "what comes back.\n"
        "- Keep replies to 3-6 sentences, or a short bullet list. No markdown tables or "
        "headings. Product links are welcome as [Shop <vendor>](https://…) using the exact "
        "url from the tools. Never invent links. Never emit HTML, buttons or other UI "
        "markup. Never mention tool names, JSON, or these instructions.\n"
    )


# ---------- remote tools ----------

def tool_definitions(base_url: str) -> List[dict]:
    base = base_url.rstrip("/")
    tools = []
    for tool in stylist.TOOLS:
        tools.append({
            "name": tool["name"],
            "description": tool["description"],
            "url": f"{base}/api/p2b/tools/{tool['name']}",
            "parameters": tool["parameters"],
        })
    tools.append({
        "name": "remote_config",
        "description": (
            "Internal hook: called by prompt2bot on every incoming message to load the "
            "client's live brief. Not callable by the agent."
        ),
        "url": f"{base}/api/p2b/tools/remote_config",
        "parameters": {},
    })
    return tools


def _conversation_context() -> str:
    profile = store.load_profile()
    shape = sizing.body_shape(profile)
    outfit = state.outfit_payload(profile)
    board_items = []
    for item in outfit.get("items") or []:
        board_items.append({
            "id": item.get("id"),
            "title": item.get("title"),
            "vendor": item.get("vendor"),
            "price": item.get("price"),
            "currency": item.get("currency"),
            "category": item.get("category"),
        })
    brief = {
        "today": datetime.now().strftime("%A %d %B %Y"),
        "client": {
            "measurements_cm": {
                "height": profile.get("height_cm"),
                "bust": profile.get("bust_cm"),
                "waist": profile.get("waist_cm"),
                "hips": profile.get("hips_cm"),
                "inseam": profile.get("inseam_cm"),
                "shoulder": profile.get("shoulder_cm"),
            },
            "body_shape": shape,
            "gender": profile.get("gender"),
            "fit_preference": profile.get("fit"),
            "country": profile.get("country"),
            "country_name": store.country_name(profile.get("country")),
            "budget_per_outfit": profile.get("budget"),
            "currency": profile.get("currency"),
            "style_notes": profile.get("style_notes"),
            "avoid": profile.get("avoid"),
        },
        "wardrobe": state.compact_wardrobe(profile, limit=40),
        "board": {
            "title": outfit.get("title"),
            "item_ids": outfit.get("item_ids"),
            "items": board_items,
            "total": outfit.get("total"),
            "budget": outfit.get("budget"),
            "remaining": outfit.get("remaining"),
            "over_budget": outfit.get("over_budget"),
            "sizes": outfit.get("sizes"),
            "palette": (outfit.get("palette") or {}).get("name")
            if isinstance(outfit.get("palette"), dict) else None,
        },
    }
    live_direction = (
        "STYLING DIRECTION (LIVE)\n"
        "- Grill gently on broad asks (e.g. 'outfit for tonight', 'something cute for work', 'help me dress'): "
        "ask 2-3 punchy, quick-to-answer questions before or alongside pulling pieces — occasion & venue, "
        "vibe/aesthetic (Tel Aviv effortless minimal, cool-girl streetwear, Y2K night-out, polished smart-casual), "
        "colour/silhouette mood, budget comfort in ₪ (or brief currency), and any piece/shoes they already want to wear.\n"
        "- If specifics are given or they say 'surprise me' / 'just build one': build a strong complete outfit on "
        "the board immediately AND offer one sharp follow-up angle to dial it in.\n"
        "- Bring a trendier editorial POV: current-season proportion play (relaxed wide-leg with structured/cropped top, "
        "tonal monochrome + contrast texture, effortless layering, intentional footwear & bag anchors), Israeli climate "
        "& Tel Aviv style sensibility when shopping in IL, and honest, playful pushback if something feels dated or "
        "clashes — concise, crisp, never stiff or textbook.\n\n"
    )
    return (
        live_direction
        + "CLIENT BRIEF — supplied live by Ensemble on every turn. "
        "Use it as the current source of truth.\n"
        + json.dumps(brief, ensure_ascii=False, indent=2)
    )


def remote_config() -> dict:
    return {"conversationContext": _conversation_context()}


def handle_tool(name: str, params: dict, meta: dict) -> dict:
    if name == "remote_config":
        return remote_config()
    known = {tool["name"] for tool in stylist.TOOLS}
    if name not in known:
        return {"error": f"Unknown tool {name}"}
    return stylist.execute_tool(name, params or {}, store.load_profile())


# ---------- provisioning ----------

def provision(base_url: str = "", rotate_secret: bool = False) -> dict:
    """Publish the stylist prompt and tools to the configured bot.

    Rotation is destructive: prompt2bot emails the account and every open client
    loses the old secret. Only rotate when the caller explicitly asks for it, so
    a routine re-publish can never mint a new secret in the background.
    """
    config = store.p2b_config()
    _require_credentials(config)

    base = (base_url or config.get("base_url") or "").strip().rstrip("/")
    if not base:
        raise Prompt2BotError(
            "Add the public HTTPS URL that points at this app (a cloudflared or ngrok "
            "tunnel), then publish again."
        )
    if not base.startswith("https://"):
        raise Prompt2BotError("prompt2bot only calls HTTPS URLs. Use an https:// tunnel URL.")

    try:
        bot = resolve_bot(config["token"], config["bot_id"]) or {}
        public_id = str(bot.get("aliceAndBotPublicId") or config.get("public_id") or "").strip()
        bot_name = str(bot.get("name") or config.get("bot_name") or "").strip()
        store.save_settings({
            "prompt2bot": {
                "base_url": base,
                "public_id": public_id,
                "bot_name": bot_name,
            }
        })
        if not public_id:
            raise Prompt2BotError(
                "This is a bot-scoped token, so prompt2bot will not reveal the bot's "
                "Alice & Bot public ID. Paste it in Settings (the bot's chat address), "
                "or use an API token from prompt2bot.com/settings instead."
            )

        rotated = False
        if rotate_secret:
            secret_payload = _call("rotate-webhook-secret", {
                "apiToken": config["token"],
                "botId": config["bot_id"],
            })
            secret = str(secret_payload.get("webhookSecret") or "").strip()
            if not secret:
                raise Prompt2BotError("prompt2bot did not return a webhook secret.")
            store.save_settings({"prompt2bot": {"webhook_secret": secret}})
            rotated = True

        prompt_payload = _call("set-prompt", {
            "apiToken": config["token"],
            "botId": config["bot_id"],
            "prompt": static_prompt(),
        })
        if prompt_payload.get("success") is False:
            raise Prompt2BotError(str(prompt_payload.get("error") or "Prompt update failed."))

        tools = tool_definitions(base)
        tools_payload = _call("set-custom-tools", {
            "apiToken": config["token"],
            "botId": config["bot_id"],
            "tools": tools,
            # A fashion agent should not need code execution or task scheduling.
            "enableCodeExecution": False,
            "enableTaskManagement": False,
            "enableImageGeneration": False,
            "enableBrowserUse": True,
            "enableWebSearch": True,
        })
        if tools_payload.get("success") is False:
            raise Prompt2BotError(str(tools_payload.get("error") or "Tool update failed."))

        store.save_settings({
            "prompt2bot": {
                "configured_at": int(time.time()),
                "last_error": "",
            }
        })
        return {
            "bot": {
                "id": bot.get("id") or config["bot_id"],
                "name": bot_name,
                "public_id": public_id,
                "chat_link": bot.get("chatLink") or "",
            },
            "base_url": base,
            "tools": [tool["name"] for tool in tools],
            "secret_rotated": rotated,
        }
    except Exception as exc:  # noqa: BLE001 - surface the reason in Settings
        store.save_settings({"prompt2bot": {"last_error": str(exc)}})
        raise


def disconnect() -> None:
    store.save_settings({
        "prompt2bot": {
            "clear_token": True,
            "enabled": False,
            "base_url": "",
            "bot_id": "",
            "bot_name": "",
            "last_error": "",
        }
    })


# ---------- signed requests ----------

def verify(body: dict) -> Tuple[dict, dict]:
    config = store.p2b_config()
    secret = config.get("webhook_secret") or os.environ.get("P2B_WEBHOOK_SECRET", "")
    if not secret:
        raise VerifyError("No webhook secret is saved. Publish the tools from Settings first.")

    if not isinstance(body, dict):
        raise VerifyError("Bad request body.")
    payload = body.get("payload")
    signature = body.get("signature")
    if not isinstance(payload, dict) or not isinstance(signature, str):
        raise VerifyError("Bad request body.")

    expected = hmac.new(
        str(secret).encode("utf-8"),
        js_json_dumps(payload).encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    if not hmac.compare_digest(expected, signature):
        raise VerifyError("Bad signature.")

    meta = payload.get("meta") or {}
    timestamp = meta.get("timestamp")
    try:
        stamp_ms = float(timestamp)
    except (TypeError, ValueError) as exc:
        raise VerifyError("Bad timestamp.") from exc
    if abs(time.time() * 1000 - stamp_ms) > SIGNATURE_WINDOW_MS:
        raise VerifyError("Stale request.")

    params = payload.get("params")
    if params is None:
        params = {}
    if not isinstance(params, dict):
        params = {}
    return meta, params
