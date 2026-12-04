"""A tiny OpenAI-compatible mock used to exercise the agent loop without a key.

Run:  python ensemble/dev/mock_llm.py
Then point Settings → Custom at http://127.0.0.1:4180/v1 with any key.
"""
from __future__ import annotations

import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ITEM = "motelrocks.com:muriela-skirt-satin-orgnza-lght-blue-37"
TOP = "motelrocks.com:ayaka-lace-up-corset-top-satin-black-1"


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        body = json.loads(self.rfile.read(length) or b"{}")
        messages = body.get("messages") or []
        rounds = sum(1 for m in messages if m.get("role") == "assistant" and m.get("tool_calls"))

        if rounds == 0:
            message = {
                "role": "assistant",
                "content": "Let me pull a couple of pieces and put them on the board.",
                "tool_calls": [
                    {
                        "id": "call_search",
                        "type": "function",
                        "function": {
                            "name": "search_products",
                            "arguments": json.dumps({"query": "satin midi skirt", "max_price": 60}),
                        },
                    },
                    {
                        "id": "call_add",
                        "type": "function",
                        "function": {
                            "name": "add_to_wardrobe",
                            "arguments": json.dumps({"items": [
                                {"url": "https://motelrocks.com/products/muriela-skirt-satin-orgnza-lght-blue-37"},
                            ]}),
                        },
                    },
                ],
            }
        elif rounds == 1:
            message = {
                "role": "assistant",
                "content": None,
                "tool_calls": [
                    {
                        "id": "call_outfit",
                        "type": "function",
                        "function": {
                            "name": "set_outfit",
                            "arguments": json.dumps({
                                "title": "Blue hour",
                                "item_ids": [TOP, ITEM],
                            }),
                        },
                    }
                ],
            }
        else:
            message = {
                "role": "assistant",
                "content": (
                    "I kept the palette quiet and let the satin do the work: the black corset "
                    "grounds the light-blue organza skirt, and the sheen-on-sheen mix reads "
                    "deliberate rather than flat. Both sit inside your budget, and I've sized "
                    "the corset in M with S as the roomier alternative. Add a slim sandal and "
                    "you're done."
                ),
            }

        payload = {
            "id": "mock-1",
            "object": "chat.completion",
            "choices": [{"index": 0, "message": message, "finish_reason": "stop"}],
        }
        raw = json.dumps(payload).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


if __name__ == "__main__":
    print("Mock model on http://127.0.0.1:4180/v1", flush=True)
    ThreadingHTTPServer(("127.0.0.1", 4180), Handler).serve_forever()
