import { b64encode } from "./crypto.js";
import { fetchWithTimeout } from "./http.js";
import {
  imageConfig,
  incrementMetric,
  outfitSignature,
  renderCacheKey,
  renderFor,
  saveRender,
} from "./store.js";

export class RenderError extends Error {}

const MAX_REFERENCES = 6;
const PUBLIC_TIMEOUT = 240000;

const clean = (text) => String(text || "").replace(/\s+/g, " ").trim();

function swatches(item) {
  return [
    ...new Set(
      (item.colors || [])
        .map((colour) => String(colour.name || "").trim())
        .filter(Boolean),
    ),
  ]
    .join(", ")
    .slice(0, 90);
}

function referenceLine(index, item) {
  const bits = [`Reference ${index + 1}: a ${item.category || "piece"}`];
  const title = clean(item.title);
  if (title) bits.push(`— ${title}`);
  const details = [];
  const colours = swatches(item);
  if (colours) details.push(`colour ${colours}`);
  const materials = (item.material || []).slice(0, 3).map(String);
  if (materials.length) details.push(`material ${materials.join(", ")}`);
  if (details.length) bits.push(`(${details.join("; ")})`);
  return bits.join(" ");
}

export function buildPrompt(items) {
  const references = items.map((item, index) => referenceLine(index, item)).join("\n");
  const categories = new Set(items.map((item) => item.category || "other"));
  const staging = [];
  if (categories.has("shoes")) {
    staging.push("dress the mannequin's feet in the shoes so both shoes are clearly visible");
  }
  if (categories.has("bag")) {
    staging.push("hang the bag naturally from the mannequin's shoulder or hold it in its hand");
  }
  if (items.some((item) => item.category === "accessory")) {
    staging.push("style the small accessories naturally on the mannequin or rest them on a low plinth beside it");
  }

  return (
    "A single, photorealistic studio look-book photograph of one outfit on a mannequin. " +
    "The mannequin is a headless, featureless, full-body fashion mannequin in matte ivory " +
    "with sculpted arms, hands, legs, and feet, standing naturally on a pale warm-grey seamless " +
    "studio floor with a soft shadow (supported discreetly by a slim brushed-steel base if needed).\n\n" +
    "Dress it in exactly these pieces, taken from the reference product photos:\n" +
    `${references}\n\n` +
    "Rules:\n" +
    "- Use only the garments in the references. Ignore every other item, human body, background " +
    "and person in those photos; extract only the product itself.\n" +
    "- Keep each garment's colour, print, fabric, logo-free surface and silhouette faithful to " +
    "its reference. Do not restyle, recolour or invent details.\n" +
    "- Layer them the way they would be worn: bottoms first, tops over waistbands, outerwear on " +
    "top. Every listed piece must be visible.\n" +
    (staging.length ? `- ${staging.join("; ").charAt(0).toUpperCase()}${staging.join("; ").slice(1)}.\n` : "") +
    "- Straight-on full-body head-to-toe front view, centred, nothing cropped, camera at chest height, " +
    "portrait 4:5 framing with generous space above and below so the mannequin's arms, hands, legs, " +
    "and feet or shoes are completely visible.\n" +
    "- No human model, no real skin, no face, no text, no watermark, no collage, no flat lay, " +
    "no extra clothing, no extra accessories.\n" +
    "The result must look like a real photograph from a fashion e-commerce look book."
  );
}

function remoteFromItem(item) {
  const remote = String(item.remote_image || "");
  if (/^https?:\/\//i.test(remote)) return remote;
  const image = String(item.image || "");
  try {
    const url = new URL(image, "https://ensemble.local");
    const raw = url.searchParams.get("u");
    if (raw) return raw;
  } catch {
    // ignore
  }
  return "";
}

async function referenceBytes(item, index) {
  const remote = remoteFromItem(item);
  if (!remote) return null;
  try {
    const response = await fetchWithTimeout(
      remote,
      { headers: { "User-Agent": "Mozilla/5.0", Accept: "image/*,*/*;q=0.8" } },
      25000,
    );
    if (!response.ok) return null;
    const type = response.headers.get("Content-Type") || "";
    if (type && !type.toLowerCase().startsWith("image/")) return null;
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength > 8 * 1024 * 1024) return null;
    return {
      name: `reference-${index + 1}.jpg`,
      bytes,
      mime: type || "image/jpeg",
    };
  } catch {
    return null;
  }
}

async function collectReferences(items) {
  const order = { outerwear: 0, dress: 1, top: 1, bottom: 2, shoes: 3, bag: 4, accessory: 5 };
  const ordered = [...items].sort(
    (a, b) => (order[a.category] ?? 6) - (order[b.category] ?? 6),
  );
  const picked = [];
  for (let index = 0; index < ordered.length && picked.length < MAX_REFERENCES; index += 1) {
    const ref = await referenceBytes(ordered[index], picked.length);
    if (ref) picked.push({ item: ordered[index], ref });
  }
  if (!picked.length) {
    throw new RenderError("None of these pieces has a usable product photo yet.");
  }
  return picked;
}

async function errorMessage(response) {
  try {
    const payload = await response.json();
    if (payload && typeof payload === "object") {
      if (payload.error && typeof payload.error === "object" && payload.error.message) {
        return String(payload.error.message);
      }
      if (typeof payload.error === "string") return payload.error;
      if (payload.message) return String(payload.message);
    }
  } catch {
    // fall through
  }
  return `Image provider returned ${response.status}.`;
}

async function openaiEdit(cfg, prompt, references) {
  const send = async (includeFidelity) => {
    const form = new FormData();
    form.append("model", cfg.model);
    form.append("prompt", prompt);
    form.append("size", "1024x1536");
    form.append("n", "1");
    form.append("quality", "medium");
    if (includeFidelity) form.append("input_fidelity", "high");
    for (const { ref } of references) {
      form.append("image[]", new Blob([ref.bytes], { type: ref.mime }), ref.name);
    }
    return fetchWithTimeout(
      `${cfg.base_url}/images/edits`,
      {
        method: "POST",
        headers: cfg.key ? { Authorization: `Bearer ${cfg.key}` } : {},
        body: form,
      },
      PUBLIC_TIMEOUT,
    );
  };

  let response = await send(true);
  if (response.status === 400) {
    const text = await response.clone().text();
    if (text.includes("input_fidelity")) response = await send(false);
  }
  if (response.status >= 400) throw new RenderError(await errorMessage(response));

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new RenderError("The image provider sent back something that was not an image.");
  }
  const entry = (payload.data || [{}])[0];
  if (entry.b64_json) {
    const binary = atob(entry.b64_json);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }
  if (entry.url) {
    const download = await fetchWithTimeout(entry.url, {}, 60000);
    if (download.ok) return new Uint8Array(await download.arrayBuffer());
  }
  throw new RenderError("The image provider returned no image.");
}

async function geminiImage(cfg, prompt, references) {
  const parts = [{ text: prompt }];
  for (const { ref } of references) {
    parts.push({
      inline_data: {
        mime_type: ref.mime,
        data: b64encode(new Uint8Array(ref.bytes)),
      },
    });
  }
  const response = await fetchWithTimeout(
    `${cfg.base_url}/models/${cfg.model}:generateContent`,
    {
      method: "POST",
      headers: { "x-goog-api-key": cfg.key, "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: { responseModalities: ["IMAGE", "TEXT"] },
      }),
    },
    PUBLIC_TIMEOUT,
  );
  if (response.status >= 400) throw new RenderError(await errorMessage(response));

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new RenderError("The image model sent back something that was not an image.");
  }
  for (const candidate of payload.candidates || []) {
    for (const part of candidate?.content?.parts || []) {
      const inline = part.inlineData || part.inline_data;
      if (inline && inline.data) {
        const binary = atob(inline.data);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
        return bytes;
      }
    }
  }
  const blocked = payload?.promptFeedback?.blockReason;
  if (blocked) throw new RenderError(`The image model blocked this prompt (${blocked}).`);
  throw new RenderError("The image model returned no image. Try again or change the model.");
}

export async function generate(env, outfit, force = false) {
  const items = (outfit.items || []).filter((item) => item.id);
  if (!items.length) {
    throw new RenderError("Add a piece to the board before rendering the look.");
  }

  const cached = await renderFor(env, items);
  if (cached && !force) return cached;

  const cfg = await imageConfig(env);
  if (!cfg.provider) {
    throw new RenderError("Choose an image provider in Settings to render this look.");
  }
  if (!cfg.model) throw new RenderError("Add an image model name in Settings.");
  if (!cfg.key && cfg.provider !== "custom") {
    throw new RenderError(
      "Add an image key in Settings to render this look. Your chat key is reused when it " +
        "comes from the same provider.",
    );
  }

  const collected = await collectReferences(items);
  const prompt = buildPrompt(collected.map(({ item }) => item));
  const references = collected.map(({ ref }) => ({ ref }));

  const started = Date.now();
  const raw =
    cfg.provider === "gemini"
      ? await geminiImage(cfg, prompt, references)
      : await openaiEdit(cfg, prompt, references);

  const signature = await outfitSignature(items);
  const filename = `render-${signature.slice(0, 16)}.png`;
  await env.CACHE.put(renderCacheKey(env, filename), raw, {
    metadata: { contentType: "image/png" },
  });
  const entry = {
    file: filename,
    url: `/media/${filename}?v=${Math.floor(started / 1000)}`,
    provider: cfg.provider,
    model: cfg.model,
    pieces: items.map((item) => item.id),
    created_at: Math.floor(started / 1000),
    elapsed_ms: Date.now() - started,
  };
  await saveRender(env, items, entry);
  try {
    await incrementMetric(env, "renders_total");
  } catch {
    // best effort
  }
  return entry;
}

export async function serveRender(env, name) {
  if (!/^render-[a-f0-9]{16}\.png$/.test(name)) {
    return new Response("Not found", { status: 404 });
  }
  const { value, metadata } = await env.CACHE.getWithMetadata(
    renderCacheKey(env, name),
    "arrayBuffer",
  );
  if (!value) return new Response("Not found", { status: 404 });
  return new Response(value, {
    status: 200,
    headers: {
      "Content-Type": (metadata && metadata.contentType) || "image/png",
      "Cache-Control": "private, max-age=604800",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
