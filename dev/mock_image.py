#!/usr/bin/env python3
"""A throwaway image endpoint for testing the mannequin pipeline offline.

It speaks just enough of OpenAI's ``POST /v1/images/edits`` to satisfy
``lib/render.py`` and returns a drawn placeholder — clearly marked as a demo,
not a real render. Never use this for actual styling decisions.

    .venv/bin/python ensemble/dev/mock_image.py
    # then point Settings → Mannequin renders at http://127.0.0.1:4181/v1
"""
from __future__ import annotations

import base64
import io
import json
import os
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from PIL import Image, ImageDraw, ImageFont

PORT = 4181
WIDTH, HEIGHT = 1024, 1536


def _font(size: int) -> ImageFont.ImageFont:
    try:
        return ImageFont.truetype("/System/Library/Fonts/Supplemental/Georgia.ttf", size)
    except OSError:
        return ImageFont.load_default()


def draw_placeholder() -> bytes:
    img = Image.new("RGB", (WIDTH, HEIGHT), "#efe9df")
    draw = ImageDraw.Draw(img)

    # Soft floor gradient
    for y in range(1120, HEIGHT):
        shade = int(239 - (y - 1120) * 0.05)
        draw.line([(0, y), (WIDTH, y)], fill=(shade, shade - 6, shade - 16))

    # Dress form
    taupe, outline = "#c9bda9", "#a99a83"
    cx = WIDTH // 2
    draw.rounded_rectangle([cx - 120, 300, cx + 120, 420], radius=60, fill=taupe, outline=outline, width=3)
    draw.polygon(
        [(cx - 100, 400), (cx + 100, 400), (cx + 168, 700), (cx + 120, 1110), (cx - 120, 1110), (cx - 168, 700)],
        fill=taupe,
        outline=outline,
    )
    draw.line([(cx, 1110), (cx, 1260)], fill=outline, width=8)
    draw.ellipse([cx - 90, 1240, cx + 90, 1290], fill=outline)
    draw.line([(cx - 115, 540), (cx + 115, 540)], fill=outline, width=2)

    # Garment hints so the placeholder reads as clothing, not a form
    draw.polygon([(cx - 92, 430), (cx + 92, 430), (cx + 104, 560), (cx - 104, 560)], fill="#2b2724")
    draw.polygon([(cx - 120, 590), (cx + 120, 590), (cx + 150, 1050), (cx - 150, 1050)], fill="#b9c4a4")
    draw.rectangle([cx - 60, 1040, cx + 60, 1090], fill="#1f1c19")

    draw.text((cx, 1340), "DEMO RENDER", font=_font(30), fill="#7b7166", anchor="mm")
    draw.text(
        (cx, 1384),
        "mock image model · not a real generation",
        font=_font(20),
        fill="#9a9084",
        anchor="mm",
    )

    buffer = io.BytesIO()
    img.save(buffer, "PNG")
    return buffer.getvalue()


class Handler(BaseHTTPRequestHandler):
    server_version = "EnsembleMockImage/0.1"

    def log_message(self, fmt, *args):
        sys.stderr.write("· mock image %s\n" % (fmt % args))

    def do_POST(self):  # noqa: N802
        if not self.path.startswith("/v1/images/edits"):
            self.send_error(404)
            return
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length) if length else b""
        refs = body.count(b'name="image[]"')
        print(f"[mock image] edits request · {len(body)} bytes · {refs} references", flush=True)

        delay = float(os.environ.get("MOCK_DELAY") or 0)
        if delay:
            time.sleep(delay)

        png = draw_placeholder()
        payload = {
            "created": 0,
            "data": [{"b64_json": base64.b64encode(png).decode("ascii")}],
        }
        data = json.dumps(payload).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def main():
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"Mock image model on http://127.0.0.1:{PORT}/v1", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
