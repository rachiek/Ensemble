import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildPrompt } from "../worker/render.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

test("worker/render.js buildPrompt specifies a full-body mannequin with hands and feet (offline)", () => {
  const prompt = buildPrompt([
    { category: "top", title: "Linen Shirt", colors: [{ name: "Ivory" }], material: ["linen"] },
    { category: "bottom", title: "Wide-Leg Trousers", colors: [{ name: "Olive" }], material: ["cotton"] },
    { category: "shoes", title: "Leather Loafers", colors: [{ name: "Black" }], material: ["leather"] },
    { category: "bag", title: "Mini Tote", colors: [{ name: "Tan" }], material: ["leather"] },
  ]);

  assert.match(prompt, /sculpted arms, hands, legs, and feet/i);
  assert.match(prompt, /head-to-toe/i);
  assert.match(prompt, /arms, hands, legs,\s*and feet or shoes are completely visible/i);
  assert.match(prompt, /dress the mannequin's feet in the shoes/i);
  assert.match(prompt, /hold it in its hand/i);
  assert.doesNotMatch(prompt, /\bno hands\b/i, "Must not forbid mannequin hands");
});

test("lib/render.py prompt and frontend mannequin SVGs include arms, hands, legs, and feet", () => {
  const renderPy = fs.readFileSync(path.join(root, "lib/render.py"), "utf8");
  const boardJs = fs.readFileSync(path.join(root, "app/js/board.js"), "utf8");
  const html = fs.readFileSync(path.join(root, "app/index.html"), "utf8");

  assert.match(renderPy, /sculpted arms, hands, legs, and feet/i);
  assert.match(renderPy, /head-to-toe/i);
  assert.match(renderPy, /dress the mannequin's feet in the shoes/i);
  assert.doesNotMatch(renderPy, /\bno hands\b/i);

  // Full-body GHOST_SVG in board.js (taller 96x180 viewBox with arms/hands & legs/feet paths)
  assert.match(boardJs, /const GHOST_SVG = `[\s\S]*viewBox="0 0 96 180"/);

  // Mannequin toggle icon in index.html has arms and legs/feet
  assert.match(html, /data-board-view="mannequin"[\s\S]*?<path d="M9 8\.5l-2\.5 5\.5"[\s\S]*?<path d="M10\.3 14\.5L9\.5 21h-1\.2"/);
});
