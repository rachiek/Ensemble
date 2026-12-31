#!/usr/bin/env python3
"""Ensemble — AI stylist MVP server.

Run with the project virtualenv:
    .venv/bin/python ensemble/server.py
"""
from __future__ import annotations

import json
import mimetypes
import os
import re
import secrets
import subprocess
import sys
import threading
import time
import traceback
import urllib.parse
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
APP_DIR = os.path.join(ROOT, "app")
sys.path.insert(0, ROOT)

from lib import cart, money, prompt2bot, render, state, store, stylist, vendors  # noqa: E402

PORT = int(os.environ.get("PORT", "4175"))
MAX_BODY = 1_500_000


def _json_response(payload, status=200):
    return status, {"Content-Type": "application/json; charset=utf-8"}, json.dumps(payload, ensure_ascii=False).encode("utf-8")


def _bootstrap() -> dict:
    profile = store.load_profile()
    return {
        "profile": profile,
        "wardrobe": state.wardrobe_payload(profile),
        "outfit": state.outfit_payload(profile),
        "looks": state.looks_payload(profile),
        "chat": store.load_chat(),
        "settings": store.public_settings(),
        "vendors": store.vendors_for_country(store.load_vendors(), profile.get("country")),
        "countries": store.COUNTRY_OPTIONS,
        "defaults": {
            "profile": store.DEFAULT_PROFILE,
            "models": {
                "openai": "gpt-4.1-mini",
                "anthropic": "claude-sonnet-4-5",
                "openrouter": "openai/gpt-4.1-mini",
                "gemini": "gemini-2.5-flash",
                "custom": "",
            },
            "image_models": dict(store.IMAGE_MODELS),
        },
    }


class Handler(BaseHTTPRequestHandler):
    server_version = "Ensemble/0.1"

    def log_message(self, fmt, *args):  # quieter console
        if args and str(args[0]).startswith(("4", "5")):
            sys.stderr.write("· %s\n" % (fmt % args))

    # ---------- plumbing ----------

    def _send(self, status, headers, body: bytes, cache: str = "no-store"):
        self.send_response(status)
        for key, value in headers.items():
            self.send_header(key, value)
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.end_headers()
        if body:
            self.wfile.write(body)

    def _json(self, payload, status=200):
        status, headers, body = _json_response(payload, status)
        self._send(status, headers, body)

    def _error(self, message, status=400):
        self._json({"error": str(message)}, status)

    def _read_json(self) -> dict:
        raw = self._read_raw()
        try:
            data = json.loads(raw.decode("utf-8") or "{}")
        except (ValueError, UnicodeDecodeError) as exc:
            raise ValueError("Invalid JSON body.") from exc
        if not isinstance(data, dict):
            raise ValueError("Expected a JSON object.")
        return data

    def _read_raw(self) -> bytes:
        length = int(self.headers.get("Content-Length") or 0)
        if length > MAX_BODY:
            raise ValueError("Request body too large.")
        return self.rfile.read(length) if length else b"{}"

    def _forwarded(self) -> bool:
        """True when the request came through a public tunnel, not this machine.

        The tunnel exposes the whole server, so only the HMAC-signed prompt2bot
        tool endpoints may be reached from outside.
        """
        keys = ("cf-connecting-ip", "cf-ray", "x-forwarded-for", "x-real-ip")
        return any(self.headers.get(key) for key in keys)


    def _serve_file(self, path: str, cache: str = "no-store", extra_headers: dict | None = None):
        try:
            with open(path, "rb") as fh:
                body = fh.read()
        except OSError:
            self._error("File not found.", 404)
            return
        content_type = mimetypes.guess_type(path)[0] or "application/octet-stream"
        headers = {"Content-Type": content_type}
        if extra_headers:
            headers.update(extra_headers)
        self._send(200, headers, body, cache=cache)

    def _safe_path(self, base: str, relative: str) -> str:
        base_real = os.path.realpath(base)
        target = os.path.realpath(os.path.join(base, relative.lstrip("/")))
        if not (target == base_real or target.startswith(base_real + os.sep)):
            raise ValueError("Invalid path.")
        return target

    # ---------- routes ----------

    def do_GET(self):  # noqa: N802
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        query = urllib.parse.parse_qs(parsed.query)

        try:
            if self._forwarded():
                # Public tunnels exist only for prompt2bot's signed tool calls.
                self._error("Not found.", 404)
                return

            if path == "/api/health":
                self._json({"ok": True, "port": PORT})
                return

            if path == "/api/metrics":
                self._json(store.clicks_summary())
                return

            if path == "/api/state":
                profile = store.load_profile()
                self._json({
                    "profile": profile,
                    "wardrobe": state.wardrobe_payload(profile),
                    "outfit": state.outfit_payload(profile),
                    "looks": state.looks_payload(profile),
                    "settings": store.public_settings(),
                    "vendors": store.vendors_for_country(store.load_vendors(), profile.get("country")),
                })
                return

            if path == "/api/p2b/status":
                self._json({"prompt2bot": store.public_settings()["prompt2bot"]})
                return

            if path == "/api/bootstrap":
                self._json(_bootstrap())
                return

            if path == "/api/cart":
                item_id = (query.get("item_id") or [""])[0]
                size = (query.get("size") or [""])[0]
                wardrobe = store.load_wardrobe()
                item = wardrobe["items"].get(item_id)
                if not item:
                    self._error("Item not found.", 404)
                    return
                target = cart.resolve(item, size) or str(item.get("url") or "")
                if not target.startswith(("http://", "https://")):
                    self._error("No shop link for that item.", 404)
                    return
                self._send(302, {"Location": target}, b"")
                return

            if path == "/api/image":
                remote = (query.get("u") or [""])[0]
                if not remote:
                    self._error("Missing image URL.", 400)
                    return
                vendors.assert_public_image_url(remote)
                filename = vendors.ensure_cached_image(remote)
                if not filename:
                    self._error("Image could not be fetched.", 404)
                    return
                self._serve_file(
                    os.path.join(store.MEDIA_DIR, filename),
                    cache="public, max-age=604800",
                    extra_headers={"Content-Security-Policy": "default-src 'none'; sandbox"},
                )
                return

            if path.startswith("/media/"):
                name = os.path.basename(path)
                if not re.fullmatch(r"(?:[a-f0-9]{28}\.jpg|render-[a-f0-9]{16}\.png)", name):
                    self._error("Not found.", 404)
                    return
                self._serve_file(os.path.join(store.MEDIA_DIR, name), cache="public, max-age=604800")
                return

            if path in ("/", "/index.html"):
                self._serve_file(os.path.join(APP_DIR, "index.html"))
                return

            if path == "/favicon.ico":
                self._send(204, {}, b"")
                return

            # static app assets
            if path.startswith(("/css/", "/js/", "/assets/")):
                target = self._safe_path(APP_DIR, path)
                self._serve_file(target)
                return

            self._error("Not found.", 404)
        except ValueError as exc:
            self._error(exc, 400)
        except Exception:  # noqa: BLE001
            traceback.print_exc()
            self._error("Unexpected server error.", 500)

    def _handle_p2b_tool(self, path: str):
        name = path.rsplit("/", 1)[-1]
        if not re.fullmatch(r"[a-z_]{1,64}", name):
            self._json({"error": "Unknown tool."}, 404)
            return
        try:
            raw = self._read_raw()
            body = json.loads(raw.decode("utf-8") or "{}")
        except (ValueError, UnicodeDecodeError):
            self._json({"error": "Invalid JSON body."}, 400)
            return
        try:
            meta, params = prompt2bot.verify(body)
        except prompt2bot.VerifyError as exc:
            self._json({"error": str(exc)}, 401)
            return
        try:
            result = prompt2bot.handle_tool(name, params, meta)
        except Exception as exc:  # noqa: BLE001 - the agent gets the error text
            traceback.print_exc()
            self._json({"error": str(exc)}, 500)
            return
        self._json(result)

    def do_POST(self):  # noqa: N802
        path = urllib.parse.urlparse(self.path).path
        try:
            if path.startswith("/api/p2b/tools/"):
                self._handle_p2b_tool(path)
                return
            if self._forwarded():
                self._error("Not found.", 404)
                return
            body = self._read_json()

            if path == "/api/clicks":
                item_id = str(body.get("item_id") or "").strip()
                kind = str(body.get("kind") or "").strip().lower()
                if not item_id or kind not in store.CLICK_KINDS:
                    self._error("Unknown store click.", 400)
                    return
                item = store.load_wardrobe()["items"].get(item_id)
                if not isinstance(item, dict):
                    # Stale links (item removed from the wardrobe) are ignored.
                    self._send(204, {}, b"")
                    return
                store.record_click(item_id, kind, store.click_store_name(item, body.get("store")))
                self._send(204, {}, b"")
                return

            if path == "/api/profile":
                patch = dict(body)
                if "country" in patch:
                    requested = str(patch.get("country") or "").strip().upper()
                    if requested not in store.COUNTRIES:
                        self._error("Choose Israel or the United States.", 400)
                        return
                    patch["country"] = requested
                current = store.load_profile()
                new_currency = str(patch.get("currency") or "").upper()
                old_currency = str(current.get("currency") or "ILS").upper()
                # A currency-only switch keeps the same real budget; the brief
                # form sends its budget explicitly, so only convert when it is absent.
                if new_currency and new_currency != old_currency and "budget" not in patch:
                    patch["budget"] = round(money.convert(
                        float(current.get("budget") or 0), old_currency, new_currency
                    ))
                profile = store.save_profile(patch)
                self._json({
                    "profile": profile,
                    "wardrobe": state.wardrobe_payload(profile),
                    "outfit": state.outfit_payload(profile),
                    # A country change can seed the new market's shops, so the
                    # client always gets the active list back.
                    "vendors": store.vendors_for_country(store.load_vendors(), profile.get("country")),
                })
                return

            if path == "/api/wardrobe/add":
                url = str(body.get("url") or "").strip()
                if not url:
                    self._error("Paste a product link to add a piece.", 400)
                    return
                item = vendors.add_item(url, str(body.get("vendor") or ""))
                profile = store.load_profile()
                self._json({
                    "item": item,
                    "wardrobe": state.wardrobe_payload(profile),
                    "outfit": state.outfit_payload(profile),
                })
                return

            if path == "/api/wardrobe/price":
                item_id = str(body.get("id") or "").strip()
                if not item_id:
                    self._error("Missing item id.", 400)
                    return
                try:
                    price_value = float(body.get("price") or 0)
                except (TypeError, ValueError):
                    self._error("Enter a valid price.", 400)
                    return
                if price_value < 0:
                    self._error("Enter a valid price.", 400)
                    return
                current_profile = store.load_profile()
                currency = str(body.get("currency") or current_profile.get("currency") or "").strip().upper()
                try:
                    vendors.set_price_override(item_id, price_value, currency)
                except ValueError as exc:
                    self._error(str(exc), 400)
                    return
                profile = store.load_profile()
                self._json({
                    "wardrobe": state.wardrobe_payload(profile),
                    "outfit": state.outfit_payload(profile),
                })
                return

            if path == "/api/wardrobe/remove":
                item_id = str(body.get("id") or "").strip()
                if not item_id:
                    self._error("Missing item id.", 400)
                    return
                vendors.remove_item(item_id)
                profile = store.load_profile()
                self._json({
                    "wardrobe": state.wardrobe_payload(profile),
                    "outfit": state.outfit_payload(profile),
                })
                return

            if path == "/api/search":
                query = str(body.get("query") or "").strip()
                results = vendors.search(
                    query,
                    vendor=str(body.get("vendor") or ""),
                    max_price=float(body.get("max_price") or 0),
                    limit=int(body.get("limit") or 12),
                )
                self._json({"results": results, "query": query})
                return

            if path == "/api/outfit":
                ids = body.get("item_ids")
                if not isinstance(ids, list):
                    self._error("item_ids must be a list.", 400)
                    return
                wardrobe = store.load_wardrobe()
                valid = []
                for item_id in ids:
                    item_id = str(item_id)
                    if item_id in wardrobe["items"] and item_id not in valid:
                        valid.append(item_id)
                outfit = store.load_outfit()
                outfit["item_ids"] = valid[:8]
                if "title" in body:
                    outfit["title"] = str(body.get("title") or "").strip()[:80]
                store.save_outfit(outfit)
                profile = store.load_profile()
                self._json({"outfit": state.outfit_payload(profile)})
                return

            if path == "/api/looks/save":
                profile = store.load_profile()
                wardrobe = store.load_wardrobe()
                outfit = store.load_outfit()
                ids = []
                for raw in outfit.get("item_ids") or []:
                    item_id = str(raw)
                    if item_id in wardrobe["items"] and item_id not in ids:
                        ids.append(item_id)
                if not ids:
                    self._error("Add pieces to the board before saving a look.", 400)
                    return
                data = store.load_looks()
                requested_id = str(body.get("id") or "").strip()
                set_key = "|".join(sorted(ids))
                look = None
                for entry in data["looks"]:
                    if requested_id:
                        if entry.get("id") == requested_id:
                            look = entry
                            break
                    elif "|".join(sorted(str(i) for i in entry.get("item_ids", []))) == set_key:
                        look = entry
                        break
                requested_title = (
                    str(body.get("title") or "").strip()[:60] if "title" in body else ""
                )
                now = int(time.time())
                created = False
                if look is not None:
                    if requested_title:
                        look["title"] = requested_title
                    if not look.get("title"):
                        look["title"] = outfit.get("title") or f"Look {len(data['looks']) + 1}"
                    look["item_ids"] = ids
                    look["updated_at"] = now
                else:
                    if len(data["looks"]) >= 30:
                        self._error("Your saved looks are full (30). Delete one first.", 400)
                        return
                    look = {
                        "id": "lk_" + secrets.token_hex(6),
                        "title": (requested_title or outfit.get("title")
                                  or f"Look {len(data['looks']) + 1}"),
                        "item_ids": ids,
                        "created_at": now,
                        "updated_at": now,
                    }
                    data["looks"].append(look)
                    created = True
                store.save_looks(data)
                if look.get("title") and outfit.get("title") != look.get("title"):
                    outfit["title"] = look["title"]
                    store.save_outfit(outfit)
                self._json({
                    "looks": state.looks_payload(profile),
                    "saved_look_id": look["id"],
                    "created": created,
                    "outfit": state.outfit_payload(profile),
                })
                return

            if path == "/api/looks/load":
                look_id = str(body.get("id") or "").strip()
                if not look_id:
                    self._error("Missing look id.", 400)
                    return
                data = store.load_looks()
                look = next((entry for entry in data["looks"] if entry.get("id") == look_id), None)
                if look is None:
                    self._error("That saved look was not found.", 404)
                    return
                wardrobe = store.load_wardrobe()
                ids = []
                for raw in look.get("item_ids") or []:
                    item_id = str(raw)
                    if item_id in wardrobe["items"] and item_id not in ids:
                        ids.append(item_id)
                if not ids:
                    self._error("The pieces in that saved look are no longer in your wardrobe.", 400)
                    return
                outfit = store.load_outfit()
                outfit["item_ids"] = ids[:8]
                outfit["title"] = look.get("title") or ""
                store.save_outfit(outfit)
                profile = store.load_profile()
                self._json({
                    "outfit": state.outfit_payload(profile),
                    "looks": state.looks_payload(profile),
                    "active_look_id": look_id,
                })
                return

            if path == "/api/looks/delete":
                look_id = str(body.get("id") or "").strip()
                if not look_id:
                    self._error("Missing look id.", 400)
                    return
                data = store.load_looks()
                before = len(data["looks"])
                data["looks"] = [entry for entry in data["looks"] if entry.get("id") != look_id]
                if len(data["looks"]) == before:
                    self._error("That saved look was not found.", 404)
                    return
                store.save_looks(data)
                profile = store.load_profile()
                self._json({"looks": state.looks_payload(profile)})
                return

            if path == "/api/chat":
                message = str(body.get("message") or "").strip()
                if not message:
                    self._error("Write a message first.", 400)
                    return
                chat = store.load_chat()
                chat["messages"].append({"role": "user", "content": message, "ts": int(time.time())})
                store.save_chat(chat["messages"])
                try:
                    result = stylist.run_agent(chat["messages"])
                except stylist.LLMError as exc:
                    self._json({
                        "error": str(exc),
                        "needs_key": "key" in str(exc).lower() or "model name" in str(exc).lower(),
                        "chat": store.load_chat(),
                    }, 400)
                    return
                chat = store.load_chat()
                chat["messages"].append({
                    "role": "assistant",
                    "content": result["reply"],
                    "ts": int(time.time()),
                    "actions": result.get("actions", []),
                })
                store.save_chat(chat["messages"])
                result["chat"] = store.load_chat()
                self._json(result)
                return

            if path == "/api/chat/reset":
                store.save_chat([])
                self._json({"chat": {"messages": []}})
                return

            if path == "/api/settings":
                patch = {}
                for key in ("provider", "model", "base_url"):
                    if key in body:
                        patch[key] = str(body.get(key) or "").strip()
                if body.get("clear_key"):
                    patch["api_key"] = ""
                elif body.get("api_key"):
                    patch["api_key"] = str(body["api_key"]).strip()
                image = body.get("image")
                if isinstance(image, dict):
                    patch["image"] = {
                        key: image.get(key)
                        for key in ("provider", "model", "base_url", "api_key", "clear_key")
                        if key in image
                    }
                p2b = body.get("prompt2bot")
                if isinstance(p2b, dict):
                    patch["prompt2bot"] = {
                        key: p2b.get(key)
                        for key in ("enabled", "api_token", "clear_token", "bot_id", "public_id", "base_url")
                        if key in p2b
                    }
                store.save_settings(patch)
                self._json({"settings": store.public_settings()})
                return

            if path == "/api/settings/test":
                result = stylist.test_connection()
                self._json(result)
                return

            if path == "/api/p2b/provision":
                try:
                    summary = prompt2bot.provision(
                        base_url=str(body.get("base_url") or "").strip(),
                        rotate_secret=body.get("rotate_secret") == "confirm",
                    )
                except prompt2bot.Prompt2BotError as exc:
                    self._json({
                        "error": str(exc),
                        "settings": store.public_settings(),
                    }, 400)
                    return
                self._json({
                    "prompt2bot": summary,
                    "settings": store.public_settings(),
                })
                return

            if path == "/api/p2b/refresh":
                try:
                    bot = prompt2bot.refresh_bot()
                except prompt2bot.Prompt2BotError as exc:
                    self._json({
                        "error": str(exc),
                        "settings": store.public_settings(),
                    }, 400)
                    return
                self._json({
                    "bot": {
                        "id": bot.get("id"),
                        "name": bot.get("name"),
                        "public_id": bot.get("aliceAndBotPublicId"),
                        "chat_link": bot.get("chatLink"),
                    },
                    "settings": store.public_settings(),
                })
                return

            if path == "/api/p2b/disconnect":
                prompt2bot.disconnect()
                self._json({"settings": store.public_settings()})
                return

            if path == "/api/render":
                profile = store.load_profile()
                try:
                    entry = render.generate(
                        state.outfit_payload(profile),
                        force=bool(body.get("force")),
                    )
                except render.RenderError as exc:
                    self._json({
                        "error": str(exc),
                        "needs_image_key": "key" in str(exc).lower() or "provider" in str(exc).lower(),
                        "settings": store.public_settings(),
                    }, 400)
                    return
                self._json({
                    "render": entry,
                    "outfit": state.outfit_payload(profile),
                    "settings": store.public_settings(),
                })
                return

            if path == "/api/vendors/add":
                domain = str(body.get("domain") or "").strip().lower()
                name = str(body.get("name") or "").strip()
                domain = re.sub(r"^https?://", "", domain).split("/")[0].replace("www.", "")
                if not re.fullmatch(r"[a-z0-9.-]+\.[a-z]{2,}", domain):
                    self._error("Enter a shop domain such as shop.example.com.", 400)
                    return
                if vendors._is_hm(domain):
                    domain = "www2.hm.com"
                profile = store.load_profile()
                country = store.normalize_country(profile.get("country"))
                vendors_list = store.load_vendors()
                reg = store.registry_store(domain, country)
                canonical = str((reg or {}).get("domain") or domain).lower()
                if any(v["domain"] == canonical and v.get("country") == country for v in vendors_list):
                    self._error("That store is already connected.", 400)
                    return
                if vendors._is_shein(canonical) or vendors._is_hm(canonical):
                    currency = None
                    if vendors._is_shein(canonical):
                        currency = {"il.shein.com": "ILS", "us.shein.com": "USD",
                                    "uk.shein.com": "GBP", "eu.shein.com": "EUR"}.get(canonical, "USD")
                    entry = store.normalize_vendor(
                        {"name": name, "domain": canonical, "currency": currency, "country": country},
                        country,
                    )
                    vendors_list.append(entry)
                    store.save_vendors(vendors_list)
                    self._json({"vendors": store.vendors_for_country(store.load_vendors(), country)})
                    return
                try:
                    vendors.probe_store(canonical)
                except Exception as exc:  # noqa: BLE001
                    self._error(f"Couldn't connect to that store: {exc}", 400)
                    return
                currency = ((reg or {}).get("currency") or vendors.probe_currency(canonical))
                entry = store.normalize_vendor(
                    {
                        "name": name or canonical.split(".")[0].capitalize(),
                        "domain": canonical,
                        "country": country,
                        "currency": currency,
                    },
                    country,
                )
                vendors_list.append(entry)
                store.save_vendors(vendors_list)
                self._json({"vendors": store.vendors_for_country(store.load_vendors(), country)})
                return

            if path == "/api/vendors/remove":
                domain = str(body.get("domain") or "").strip().lower()
                country = store.normalize_country(store.load_profile().get("country"))
                # Only detach the shop from the active country: H&M (and any shop
                # available in both markets) stays connected for the other country.
                vendors_list = [
                    v for v in store.load_vendors()
                    if not (v["domain"] == domain and v.get("country") == country)
                ]
                store.save_vendors(vendors_list)
                self._json({"vendors": store.vendors_for_country(store.load_vendors(), country)})
                return

            self._error("Not found.", 404)
        except ValueError as exc:
            self._error(exc, 400)
        except Exception as exc:  # noqa: BLE001
            traceback.print_exc()
            self._error(str(exc) or "Unexpected server error.", 500)


def _start_backup_loop():
    """Back the project up to git every so often while the app runs.

    macOS blocks launchd jobs from reading ~/Documents, so the schedule lives
    in the server process, which is already allowed to read the repo. Set
    ENSEMBLE_BACKUP=0 to turn it off or ENSEMBLE_BACKUP_INTERVAL to change the
    period in seconds.
    """
    if os.environ.get("ENSEMBLE_BACKUP", "1") == "0":
        return
    script = os.path.join(ROOT, "dev", "backup.sh")
    if not os.path.isfile(script):
        return
    try:
        interval = max(60, int(os.environ.get("ENSEMBLE_BACKUP_INTERVAL", "1800")))
    except ValueError:
        interval = 1800

    def loop():
        while True:
            try:
                subprocess.run(
                    ["/bin/bash", script],
                    cwd=ROOT,
                    timeout=300,
                    check=False,
                )
            except Exception as exc:  # noqa: BLE001
                print(f"[ensemble backup] failed: {exc}", flush=True)
            time.sleep(interval)

    threading.Thread(target=loop, name="ensemble-backup", daemon=True).start()


def main():
    store.ensure_dirs()
    mimetypes.add_type("application/javascript", ".js")
    mimetypes.add_type("text/css", ".css")
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"Ensemble running at http://127.0.0.1:{PORT}", flush=True)
    _start_backup_loop()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nClosing the fitting room.", flush=True)


if __name__ == "__main__":
    main()
