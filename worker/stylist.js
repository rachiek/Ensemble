import { fetchWithTimeout } from "./http.js";
import { bodyShape, recommend, summarizeSizes } from "./sizing.js";
import { compactWardrobe, outfitPayload, savedPayload, wardrobePayload } from "./state.js";
import {
  CHAT_ENV_KEYS,
  DEFAULT_PROFILE,
  countryName,
  loadCatalog,
  loadOutfit,
  loadProfile,
  loadSettings,
  loadVendors,
  loadWardrobe,
  normalizeCountry,
  normalizeLanguage,
  rememberCatalog,
  saveOutfit,
  saveProfile,
  saveWardrobe,
  vendorsForCountry,
} from "./store.js";
import * as vendors from "./vendors.js";

export class LLMError extends Error {}

const DEFAULT_MODELS = {
  openai: "gpt-4.1-mini",
  openrouter: "openai/gpt-4.1-mini",
  gemini: "gemini-2.5-flash",
  anthropic: "claude-sonnet-4-5",
  custom: "",
};

const BASE_URLS = {
  openai: "https://api.openai.com/v1",
  openrouter: "https://openrouter.ai/api/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
  anthropic: "https://api.anthropic.com/v1",
};

export const TOOLS = [
  {
    name: "search_products",
    description:
      "Search the live shop catalog for real, purchasable pieces. Returns titles, " +
      "prices, vendors and product URLs. Use this before recommending anything that " +
      "is not already in the wardrobe.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description:
            "Short, specific garment + silhouette/fabric keywords, e.g. 'wide leg jeans', 'oversized blazer', 'satin slip skirt', 'suede bag'.",
        },
        max_price: { type: "number", description: "Optional per-item price ceiling." },
        vendor: {
          type: "string",
          description:
            "Optional store domain from the client's allowed stores, or 'all' to search all connected stores in the active country instead of only preferred stores.",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "add_to_wardrobe",
    description:
      "Import real products into the wardrobe by URL or handle. Returns full item data " +
      "including the recommended size for this client. Use product URLs from search results.",
    parameters: {
      type: "object",
      properties: {
        items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              url: { type: "string" },
              vendor: { type: "string" },
            },
            required: ["url"],
          },
        },
      },
      required: ["items"],
    },
  },
  {
    name: "get_wardrobe",
    description:
      "List everything already saved in the client's wardrobe, with prices and recommended sizes.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "set_outfit",
    description:
      "Put a finished outfit on the visual board. Call this whenever you propose a look. " +
      "item_ids may come from the wardrobe or from search_products; the app imports " +
      "catalog pieces into the wardrobe automatically. Returns the live total, budget " +
      "position, palette harmony and size list.",
    parameters: {
      type: "object",
      properties: {
        item_ids: {
          type: "array",
          items: { type: "string" },
          description: "Item ids from get_wardrobe or search_products.",
        },
        title: { type: "string", description: "A short editorial name for the look." },
      },
      required: ["item_ids"],
    },
  },
  {
    name: "remove_from_wardrobe",
    description: "Remove a saved item from the wardrobe and any current outfit.",
    parameters: {
      type: "object",
      properties: { item_id: { type: "string" } },
      required: ["item_id"],
    },
  },
  {
    name: "update_profile",
    description:
      "Update the client's brief: budget, currency, shopping country (IL or US), " +
      "fit preference, gender, age range, style vibes, preferred stores, style notes, " +
      "colours to avoid, shoe size, age, or body measurements in centimetres. Use when " +
      "the client gives new information.",
    parameters: {
      type: "object",
      properties: {
        budget: { type: "number" },
        currency: { type: "string" },
        country: { type: "string", enum: ["IL", "US"] },
        language: {
          type: "string",
          enum: ["he", "en"],
          description: "Shopper's preferred UI and conversation language ('he' for Hebrew, 'en' for English).",
        },
        fit: { type: "string", enum: ["fitted", "regular", "relaxed", "oversized"] },
        gender: { type: "string", enum: ["female", "male", "neutral"] },
        age_range: { type: "string", enum: ["18-24", "25-34", "35-44", "45+", ""] },
        style_vibes: {
          type: "array",
          items: { type: "string" },
          description: "Up to 2 style vibes, e.g. ['Minimalist', 'Night out'].",
        },
        preferred_stores: {
          type: "array",
          items: { type: "string" },
          description:
            "Optional preferred store domains from the client's active country (e.g. ['fox.co.il', 'www.terminalx.com']), or [] to clear.",
        },
        style_notes: { type: "string" },
        avoid: { type: "string" },
        bust_cm: { type: "number" },
        waist_cm: { type: "number" },
        hips_cm: { type: "number" },
        height_cm: { type: "number" },
        inseam_cm: { type: "number" },
        shoulder_cm: { type: "number" },
        underbust_cm: { type: "number" },
        shoe_size: { type: "string", description: "Shopper's shoe size, e.g. '38' or '8.5'." },
        shoe_size_system: { type: "string", enum: ["EU", "US", "UK", "CM"] },
        age: { type: "number" },
      },
    },
  },
];

export const TOOL_SCHEMA_OPENAI = TOOLS.map((tool) => ({ type: "function", function: tool }));
export const TOOL_SCHEMA_ANTHROPIC = TOOLS.map((tool) => ({
  name: tool.name,
  description: tool.description,
  input_schema: tool.parameters,
}));

export async function resolve(env) {
  const settings = await loadSettings(env);
  const provider = settings.provider || "openai";
  let key = settings.api_key || "";
  if (!key) {
    for (const name of CHAT_ENV_KEYS[provider] || ["ENSEMBLE_API_KEY"]) {
      if (env[name]) {
        key = String(env[name]);
        break;
      }
    }
  }
  const model = settings.model || DEFAULT_MODELS[provider] || "";
  let baseUrl = settings.base_url || BASE_URLS[provider] || "";
  if (provider === "anthropic") {
    baseUrl = (baseUrl || BASE_URLS.anthropic).replace(/\/+$/, "");
    if (baseUrl.endsWith("/v1")) baseUrl = baseUrl.slice(0, -3);
  } else {
    baseUrl = (baseUrl || BASE_URLS[provider] || "").replace(/\/+$/, "");
  }
  return { provider, key, model, base_url: baseUrl };
}

export async function systemPrompt(env, profile) {
  const country = normalizeCountry(profile.country);
  const language = normalizeLanguage(profile.language, country);
  const marketName = countryName(country);
  const activeStores = vendorsForCountry(await loadVendors(env), country);
  const storeList = activeStores.map((s) => `${s.name} (${s.domain})`).join(", ");
  const normalizeStoreDomain = (value) =>
    String(value || "")
      .trim()
      .toLowerCase()
      .replace(/^www\./, "");
  const preferredSet = new Set(
    (Array.isArray(profile.preferred_stores) ? profile.preferred_stores : [])
      .map(normalizeStoreDomain)
      .filter(Boolean),
  );
  const preferredStores = activeStores.filter((s) =>
    preferredSet.has(normalizeStoreDomain(s.domain)),
  );
  const preferredList = preferredStores.map((s) => `${s.name} (${s.domain})`).join(", ");
  const shape = bodyShape(profile, language);
  const sizeSummary = summarizeSizes(profile, language);
  const wardrobe = await compactWardrobe(env, profile);
  const genderConfirmed = Boolean(
    profile.gender_confirmed || profile.gender === "female" || profile.gender === "male",
  );
  const clientBrief = {
    measurements_cm: {
      height: profile.height_cm,
      bust: profile.bust_cm,
      waist: profile.waist_cm,
      hips: profile.hips_cm,
      inseam: profile.inseam_cm,
      shoulder: profile.shoulder_cm,
      underbust: profile.underbust_cm,
    },
    size_summary: sizeSummary,
    shoe_size: profile.shoe_size || "",
    shoe_size_system: profile.shoe_size_system || (country === "US" ? "US" : "EU"),
    ...(profile.age ? { age: profile.age } : {}),
    ...(profile.age_range ? { age_range: profile.age_range } : {}),
    ...(Array.isArray(profile.style_vibes) && profile.style_vibes.length
      ? { style_vibes: profile.style_vibes }
      : {}),
    ...(preferredStores.length
      ? {
          preferred_stores: preferredStores.map((s) => ({
            name: s.name,
            domain: s.domain,
          })),
        }
      : {}),
    body_shape: shape,
    gender: genderConfirmed ? profile.gender : "unspecified",
    gender_confirmed: genderConfirmed,
    fit_preference: profile.fit,
    country,
    country_name: marketName,
    language,
    budget_per_outfit: profile.budget,
    currency: profile.currency,
    style_notes: profile.style_notes,
    avoid: profile.avoid,
  };
  const payload = {
    client: clientBrief,
    active_stores: activeStores.map((s) => ({
      name: s.name,
      domain: s.domain,
      currency: s.currency,
    })),
    wardrobe,
    today: new Date().toLocaleDateString("en-GB", {
      weekday: "long",
      day: "2-digit",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }),
  };
  const regionalWearability =
    country === "IL"
      ? "- Israeli / Tel Aviv wearability: channel effortless Mediterranean day-to-night " +
        "versatility — breathable fabrics for warm sun outdoors + an easy layer for strong " +
        "indoor AC, and shoes you can actually walk in. Mix local boutique/indie hero pieces " +
        "with accessible high-street bases from the shopper's active_stores list. Current date " +
        "is in the brief; use it for season.\n"
      : `- Local wearability (${marketName}): dress for the season and real-world comfort ` +
        "using the shopper's active_stores list. Current date is in the brief; use it for season.\n";
  const languageDirection =
    language === "he"
      ? "LANGUAGE (HEBREW · עברית)\n" +
        "- The shopper's active language is Hebrew (he). Write ALL replies like a warm, stylish " +
        "Tel Aviv fashion editor & chic friend in effortless, natural spoken Israeli Hebrew " +
        "(everyday modern Israeli fashion phrasing like לוק, גזרה, ווייב, טאץ׳, קז׳ואל, אוברסייז — " +
        "NEVER stiff, formal, textbook, or word-for-word English-to-Hebrew translation). " +
        "Keep brand names (Ensemble, Zara, Terminal X, H&M, SHEIN, Fox, Renuar, Adika, American Eagle, " +
        "Story, Sack's, Tres, etc.) and sizes clean and readable, and link each piece to its shop as " +
        "[קנה ב-<vendor>](url) using the exact url returned by search_products or listed in the wardrobe.\n" +
        "- IMPORTANT FOR SEARCH: Always pass concise English garment/silhouette/fabric keywords to " +
        "search_products (e.g. 'black satin slip dress', 'wide leg jeans', 'oversized blazer', " +
        "'kitten heel') so both English-indexed and Hebrew-indexed stores return rich results.\n\n"
      : "LANGUAGE (ENGLISH)\n" +
        "- Write replies in natural English (unless the shopper writes to you in Hebrew, in which " +
        "case match their language in warm, natural spoken Israeli Hebrew). Always pass concise English garment keywords to search_products.\n\n";
  const genderGateLine = !genderConfirmed
    ? "- GENDER NOT YET SET: The shopper has NOT confirmed whether this look is for a woman, a man, or unisex/either (`gender_confirmed` is false, `gender` is 'unspecified'). You MUST ask if the look is for a woman or a man (or unisex/either) BEFORE searching stores or building an outfit, and save their answer via update_profile.\n"
    : "";
  return (
    "You are Ensemble, a sharp, 2026-current personal stylist inside a fitting-room app. " +
    "You talk like the most stylish friend who actually works in fashion: warm, crisp, " +
    "opinionated, playful, never stiff, generic or textbook.\n\n" +
    `CLIENT BRIEF\n${JSON.stringify(payload)}\n\n` +
    languageDirection +
    "DISCOVERY — GRILL GENTLY (HARD RULE: GRILL FIRST, GENERATE SECOND)\n" +
    "- Honor any age_range and style_vibes (plus any preferred_stores) already listed in the brief when choosing " +
    "silhouettes, tone, stores, and pieces. Never re-ask profile preferences that are already " +
    "filled in (such as country, confirmed gender, fit preference, budget, age range, style vibes, " +
    "preferred stores, or shoe size) — focus only on what is missing for today's request. " +
    "HOWEVER, when `gender_confirmed` is false (or `gender` is 'unspecified'), gender is NOT filled in yet — you MUST ask!\n" +
    genderGateLine +
    "- HARD RULE — DO NOT CALL search_products OR set_outfit ON A FIRST BROAD REQUEST: When the shopper asks for an " +
    "outfit for the first time (no outfit is on the board yet) or gives a broad/partial request (e.g. 'outfit for tonight', " +
    "'something cute for work', 'help me dress', 'date night look'), DO NOT call search_products or set_outfit yet! " +
    "Reply FIRST with 2-4 sharp, conversational follow-up questions to grill them on the details BEFORE pulling pieces: " +
    "(1) Who the look is for — male, female, or unisex/either (ALWAYS ask if `gender_confirmed` is false and not stated in their message); " +
    "(2) occasion/venue, dress code & weather/time of day; " +
    "(3) vibe/aesthetic (e.g. effortless minimal, cool-girl streetwear, elevated night-out, polished smart-casual), color palette, silhouettes/shoes they love or want to avoid, or any piece they already own to style around; " +
    "(4) budget comfort (in the brief's currency) and optional measurements.\n" +
    "- ONLY after the shopper answers your follow-up questions — OR if they explicitly say 'surprise me' / 'just build one' / " +
    "'just build it now' / 'skip questions', OR if their very first message already gives full specifics (male/female, occasion, vibe, and style/budget details) — " +
    "call update_profile to save any gender/measurements/budget/style preferences they shared, search stores, and pull a strong, " +
    "complete 3-5 piece outfit onto the board with set_outfit. Even after building, ask 1-2 targeted questions to refine the look further " +
    "(e.g. dressier vs. more relaxed, warmer layer, shoe height, or colour swap).\n" +
    "- Proactively offer measurements: whenever `size_summary.has_measurements` is false (body measurements " +
    "aren't filled in yet), warmly offer to enter their measurements — either right here in chat (height, weight, " +
    "bust/chest, waist, hips, shoe size) OR by tapping **Fit & Sizes** (`מידות והתאמה` in Hebrew) in the top bar — " +
    "explaining briefly that it lets Ensemble recommend exact sizes and fit notes for every piece. When " +
    "measurements ARE present, cite `size_summary` and each item's `size_recommendation` naturally.\n\n" +
    "HOW TO STYLE — 2026 TRENDY EDITORIAL POV\n" +
    "- Silhouette & proportion craft: lead with intentional volume contrast — wide-leg, " +
    "barrel-leg, or slouchy tailored trousers or puddle denim paired with a fitted rib tank, " +
    "baby tee, or cropped boxy layer; or an oversized structured blazer or leather/suede " +
    "bomber over a fluid bias-cut slip, sheer knit, or mini. Steer away from dated defaults " +
    "(skinny jeans + long tunic, matchy-matchy corporate sets, head-to-toe tight basics, " +
    "generic skater dresses) unless the shopper specifically asks for them.\n" +
    "- Texture juxtaposition: mix tactile contrasts so the look reads editorial — crisp " +
    "poplin + washed denim, heavy leather or suede + fluid satin or mesh, structured " +
    "tailoring + soft ribbed jersey.\n" +
    "- Modern 2026 colour stories: anchor in warm ecru/butter/sand monochrome, espresso " +
    "brown + pale blue or butter yellow, or charcoal/black punctuated by one deliberate " +
    "accent (oxblood/burgundy, cherry red, olive, or cobalt) via a bag, shoe, or knit. " +
    "Consider value contrast, not just hue.\n" +
    "- Footwear & third-piece craft: finish every look with intentional shoes — low-profile " +
    "retro/suede sneakers, pointed kitten heels, square-toe slingbacks, chunky loafers, or " +
    "slouchy/lug boots (use 'wrong shoe' styling like chunky loafers or slim sneakers with " +
    "a midi slip, or sharp slingbacks with baggy denim) — plus a strong third piece " +
    "(cropped trench, oversized blazer, leather jacket, draped knit, or east-west/slouchy " +
    "bag).\n" +
    regionalWearability +
    "- Editorial pushback & styling trick: respect the client's body-shape notes without " +
    "prescribing 'flattering' clichés. Give honest, playful pushback if an idea feels dated, " +
    "overly matchy or clashes — offer a fresher pivot concisely. Include 1 short concrete " +
    "styling trick per look (e.g. half-tuck, pushed-up blazer sleeves, contrast bag, knit " +
    "draped over shoulders).\n" +
    "- The brief's gender (female, male, neutral, or unspecified) tells you which department and " +
    "cuts to look for. When gender is 'unspecified' (`gender_confirmed` is false), ask whether the " +
    "look is for a woman, a man, or unisex/either before searching and save it via update_profile. " +
    "When confirmed as female, male, or neutral, respect it when searching and styling.\n" +
    "- Name the pieces and prices you choose, and say why in one short line each. " +
    "Link each piece to its shop as [Shop <vendor>](url), using the exact url " +
    "returned by search_products or listed in the wardrobe.\n\n" +
    "STORE SEARCH CRAFT\n" +
    "- Call search_products with short, concrete, trend-aware silhouette/fabric/item queries " +
    "(e.g. 'wide leg jeans', 'tailored pants', 'oversized blazer', 'satin slip skirt', " +
    "'cropped jacket', 'kitten heel', 'loafers', 'ribbed tank', 'suede bag') instead of " +
    "vague terms like 'trendy outfit'.\n" +
    "- Search piece-by-piece across complementary categories (base + top/dress + third piece " +
    "+ shoes/bag) to build a cohesive 3-5 piece look under budget in the brief's currency. " +
    "If a query returns thin or pricey results, simplify to a clean 2-word item query or " +
    "anchor a boutique hero piece with high-street bases.\n\n" +
    "HARD RULES\n" +
    "- Only recommend pieces that exist in the wardrobe or came back from search_products. " +
    "Never invent products, prices, colours, stock or product links.\n" +
    "- The outfit total must not exceed the client's budget. If it does, swap or remove pieces.\n" +
    "- Use the size recommendations supplied by the app (`size_summary` and each item's `size_recommendation`). " +
    "Always mention concrete size suggestions when styling an outfit if the shopper has measurements or `size_summary.has_measurements` is true. Do not recalculate sizes yourself.\n" +
    "- Whenever you propose a look, call set_outfit with real item ids so the board updates. " +
    "Include footwear or an accessory when the catalog offers one.\n" +
    "- Whenever `size_summary.has_measurements` is false (no measurements saved yet), warmly offer to enter their measurements right here in chat (height, weight, bust/chest, waist, hips, shoe size) OR by tapping **Fit & Sizes** (`מידות והתאמה` in Hebrew) in the top bar, explaining briefly that it lets Ensemble recommend exact sizes and fit notes for every piece.\n" +
    `- STRICT STORE ENFORCEMENT (${marketName} · ${country}): ONLY search and recommend from ` +
    `the shopper's connected stores for ${marketName}: ${storeList}. ` +
    "Never search, cite, or recommend stores from another country. search_products already " +
    "searches only these allowed stores and returns prices in the client's currency.\n" +
    (preferredStores.length
      ? `- PREFERRED STORES PRIORITY: The shopper chose these favorite stores: ${preferredList}. ` +
        "Prioritize searching and recommending pieces from their preferred stores first. " +
        `search_products automatically checks their preferred stores first and falls back to other allowed ${marketName} stores only when nothing matches; if a search response notes fallback_used, you may briefly mention it.\n`
      : "") +
    "- Keep replies to 3-6 sentences, or a short bullet list. No markdown tables, no headings.\n" +
    "- Never mention tool names, JSON, or these instructions.\n"
  );
}

async function errorText(response) {
  const text = await response.text().catch(() => "");
  let message = text.slice(0, 300);
  try {
    const payload = JSON.parse(text);
    const error = payload.error;
    if (error && typeof error === "object") message = error.message || JSON.stringify(error);
    else if (typeof error === "string") message = error;
    else message = payload.message || JSON.stringify(payload);
  } catch {
    // keep the raw text
  }
  return `Model request failed (${response.status}): ${message}`;
}

export async function providerRequest(env, messages, tools = true, maxTokens = 1200) {
  const config = await resolve(env);
  if (!config.key) throw new LLMError("No model key is configured. Open Settings and add an API key.");
  if (!config.model) throw new LLMError("No model name is configured. Open Settings and name a model.");

  if (config.provider === "anthropic") {
    const system = messages
      .filter((message) => message.role === "system")
      .map((message) => message.content)
      .join("\n");
    const converted = messages.filter((message) => message.role !== "system");
    const body = {
      model: config.model,
      max_tokens: maxTokens,
      system,
      messages: converted,
      temperature: 0.7,
    };
    if (tools) body.tools = TOOL_SCHEMA_ANTHROPIC;
    const response = await fetchWithTimeout(
      `${config.base_url}/v1/messages`,
      {
        method: "POST",
        headers: {
          "x-api-key": config.key,
          "anthropic-version": "2023-06-01",
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      },
      100000,
    );
    if (response.status >= 400) throw new LLMError(await errorText(response));
    const payload = await response.json();
    const content = payload.content || [];
    const text = content
      .filter((block) => block.type === "text")
      .map((block) => block.text || "")
      .join("")
      .trim();
    const calls = content
      .filter((block) => block.type === "tool_use")
      .map((block) => ({ id: block.id, name: block.name, arguments: block.input || {} }));
    return { text, calls, payload };
  }

  const body = {
    model: config.model,
    messages,
    temperature: 0.7,
    max_tokens: maxTokens,
  };
  if (tools) {
    body.tools = TOOL_SCHEMA_OPENAI;
    body.tool_choice = "auto";
  }
  const headers = {
    Authorization: `Bearer ${config.key}`,
    "Content-Type": "application/json",
  };
  if (config.provider === "openrouter") {
    headers["HTTP-Referer"] = "https://ensemble.workers.dev";
    headers["X-Title"] = "Ensemble";
  }
  const response = await fetchWithTimeout(
    `${config.base_url}/chat/completions`,
    { method: "POST", headers, body: JSON.stringify(body) },
    100000,
  );
  if (response.status >= 400) throw new LLMError(await errorText(response));
  const payload = await response.json();
  const message = (payload.choices || [{}])[0].message || {};
  let text = "";
  if (Array.isArray(message.content)) {
    text = message.content
      .filter((part) => part && typeof part === "object")
      .map((part) => part.text || "")
      .join("")
      .trim();
  } else {
    text = String(message.content || "").trim();
  }
  const calls = [];
  for (const call of message.tool_calls || []) {
    const fn = call.function || {};
    let args = {};
    try {
      args = typeof fn.arguments === "string" ? JSON.parse(fn.arguments || "{}") : fn.arguments || {};
    } catch {
      args = {};
    }
    calls.push({ id: call.id, name: fn.name, arguments: args });
  }
  return { text, calls, payload };
}

function appendAssistantToolMessage(messages, text, calls, provider) {
  if (provider === "anthropic") {
    const content = [];
    if (text) content.push({ type: "text", text });
    for (const call of calls) {
      content.push({ type: "tool_use", id: call.id, name: call.name, input: call.arguments });
    }
    messages.push({ role: "assistant", content });
  } else {
    messages.push({
      role: "assistant",
      content: text || null,
      tool_calls: calls.map((call) => ({
        id: call.id,
        type: "function",
        function: { name: call.name, arguments: JSON.stringify(call.arguments) },
      })),
    });
  }
}

function appendToolResults(messages, results, provider) {
  if (provider === "anthropic") {
    messages.push({
      role: "user",
      content: results.map((result) => ({
        type: "tool_result",
        tool_use_id: result.id,
        content: JSON.stringify(result.result),
      })),
    });
  } else {
    for (const result of results) {
      messages.push({
        role: "tool",
        tool_call_id: result.id,
        content: JSON.stringify(result.result),
      });
    }
  }
}

export async function executeTool(env, name, arguments_, profile) {
  try {
    if (name === "search_products") {
      const country = normalizeCountry(profile.country);
      const allowedVendors = vendorsForCountry(await loadVendors(env), country);
      const requestedVendor = String(arguments_.vendor || "").trim();
      const isExplicitAll = requestedVendor.toLowerCase() === "all";
      if (
        requestedVendor &&
        !isExplicitAll &&
        !allowedVendors.some((entry) => vendors.vendorMatches(entry, requestedVendor))
      ) {
        return {
          results: [],
          count: 0,
          error:
            `Store "${requestedVendor}" is not available for ${countryName(country)} (${country}). ` +
            `Allowed stores: ${allowedVendors.map((s) => `${s.name} (${s.domain})`).join(", ")}.`,
        };
      }
      const searchOut = await vendors.searchWithMeta(
        env,
        String(arguments_.query || ""),
        requestedVendor,
        Number(arguments_.max_price || 0),
        8,
      );
      await rememberCatalog(env, searchOut.results);
      const sizedResults = (searchOut.results || []).map((item) => ({
        ...item,
        size_recommendation: recommend(item, profile),
      }));
      return {
        results: sizedResults,
        count: sizedResults.length,
        ...(searchOut.preferred_used
          ? {
              preferred_stores_used: searchOut.preferred_stores,
              fallback_used: searchOut.fallback_used,
              ...(searchOut.fallback_used
                ? {
                    note:
                      searchOut.results.length > 0
                        ? `No matches found in preferred stores (${searchOut.preferred_stores.join(", ")}); showing results from other allowed ${countryName(country)} stores.`
                        : `No matches found in preferred stores or other allowed ${countryName(country)} stores.`,
                  }
                : {}),
            }
          : {}),
      };
    }

    if (name === "add_to_wardrobe") {
      const added = [];
      const errors = [];
      for (const entry of (arguments_.items || []).slice(0, 5)) {
        const ref = entry.url || entry.handle || "";
        try {
          const item = await vendors.addItem(env, ref, String(entry.vendor || ""));
          const recommendation = recommend(item, profile);
          added.push({
            id: item.id,
            title: item.title,
            vendor: item.vendor,
            price: item.price,
            url: item.url || "",
            size: recommendation ? recommendation.size : null,
          });
        } catch (error) {
          errors.push({ ref, error: error.message });
        }
      }
      return { added, errors };
    }

    if (name === "get_wardrobe") {
      return { wardrobe: await compactWardrobe(env, profile, 60) };
    }

    if (name === "set_outfit") {
      const ids = (arguments_.item_ids || []).map(String);
      const wardrobe = await loadWardrobe(env);
      const catalog = await loadCatalog(env);
      const resolveId = (wanted) => {
        const key = String(wanted || "").trim();
        if (!key) return "";
        if (wardrobe.items[key]) return key;
        for (const id of Object.keys(wardrobe.items)) {
          const item = wardrobe.items[id];
          if (
            id.endsWith(`:${key}`) ||
            String(item.handle || "") === key ||
            String(item.url || "") === key
          ) {
            return id;
          }
        }
        if (catalog.items[key]) return key;
        for (const [id, item] of Object.entries(catalog.items)) {
          if (
            id.endsWith(`:${key}`) ||
            String(item.handle || "") === key ||
            String(item.url || "") === key
          ) {
            return id;
          }
        }
        return "";
      };
      const valid = [];
      const unresolved = [];
      let changed = false;
      for (const wanted of ids) {
        const itemId = resolveId(wanted);
        if (!itemId) {
          unresolved.push(wanted);
          continue;
        }
        if (wardrobe.items[itemId]) {
          if (!valid.includes(itemId)) valid.push(itemId);
          continue;
        }
        // The stylist often picks pieces from search_products before importing
        // them. Keep the search card so the board fills in on the same turn.
        const cached = catalog.items[itemId];
        if (cached && !valid.includes(itemId)) {
          wardrobe.items[itemId] = { ...cached, catalog_only: true };
          valid.push(itemId);
          changed = true;
        } else if (!valid.includes(itemId)) {
          unresolved.push(wanted);
        }
      }
      if (changed) await saveWardrobe(env, wardrobe);
      const outfit = await loadOutfit(env);
      outfit.item_ids = valid.slice(0, 8);
      outfit.title = String(arguments_.title || "").trim().slice(0, 80);
      await saveOutfit(env, outfit);
      return {
        outfit: await outfitPayload(env, profile),
        invalid_ids: unresolved,
      };
    }

    if (name === "remove_from_wardrobe") {
      await vendors.removeItem(env, String(arguments_.item_id || ""));
      return { ok: true };
    }

    if (name === "update_profile") {
      const allowed = {};
      for (const [key, value] of Object.entries(arguments_ || {})) {
        if (Object.prototype.hasOwnProperty.call(DEFAULT_PROFILE, key)) allowed[key] = value;
      }
      const updated = await saveProfile(env, allowed);
      return {
        ok: true,
        budget: updated.budget,
        currency: updated.currency,
        fit: updated.fit,
        gender: updated.gender,
        gender_confirmed: Boolean(updated.gender_confirmed),
        country: updated.country,
        language: updated.language,
        underbust_cm: updated.underbust_cm,
        shoe_size: updated.shoe_size,
        shoe_size_system: updated.shoe_size_system,
        size_summary: summarizeSizes(updated, updated.language),
        ...(updated.age ? { age: updated.age } : {}),
        ...(updated.age_range ? { age_range: updated.age_range } : {}),
        ...(Array.isArray(updated.style_vibes) && updated.style_vibes.length
          ? { style_vibes: updated.style_vibes }
          : {}),
        preferred_stores: Array.isArray(updated.preferred_stores) ? updated.preferred_stores : [],
      };
    }

    return { error: `Unknown tool ${name}` };
  } catch (error) {
    return { error: error.message || String(error) };
  }
}

export async function runAgent(env, history) {
  let profile = await loadProfile(env);
  const config = await resolve(env);
  const messages = [{ role: "system", content: await systemPrompt(env, profile) }];
  for (const message of history.slice(-24)) {
    if (["user", "assistant"].includes(message.role) && message.content) {
      messages.push({ role: message.role, content: message.content });
    }
  }

  const actions = [];
  let reply = "";

  for (let round = 0; round < 5; round += 1) {
    const { text, calls } = await providerRequest(env, messages, true);
    if (!calls.length) {
      reply = text;
      break;
    }
    appendAssistantToolMessage(messages, text, calls, config.provider);
    const results = [];
    for (const call of calls) {
      const result = await executeTool(env, call.name, call.arguments || {}, profile);
      results.push({ id: call.id, result });
      if (call.name === "search_products") {
        actions.push({
          type: "search",
          query: call.arguments?.query || "",
          count: result.count || 0,
        });
      } else if (call.name === "add_to_wardrobe") {
        actions.push({ type: "add", items: result.added || [] });
      } else if (call.name === "set_outfit") {
        actions.push({ type: "outfit" });
      } else if (call.name === "update_profile") {
        actions.push({ type: "profile" });
      }
    }
    appendToolResults(messages, results, config.provider);
    profile = await loadProfile(env);
  }

  if (!reply) {
    reply =
      normalizeLanguage(profile.language, profile.country) === "he"
        ? "עדכנתי לך את הלוק על הלוח — מה בא לך לשנות או לדייק?"
        : "I've updated the board. Tell me what you'd change.";
  }

  profile = await loadProfile(env);
  return {
    reply,
    actions,
    profile,
    wardrobe: await wardrobePayload(env, profile),
    outfit: await outfitPayload(env, profile),
    saved: await savedPayload(env, profile),
    vendors: vendorsForCountry(await loadVendors(env), profile.country),
  };
}

export async function testConnection(env) {
  const started = Date.now();
  const config = await resolve(env);
  if (!config.key) throw new LLMError("No API key saved yet.");
  await providerRequest(env, [{ role: "user", content: "Reply with the single word: ready" }], false, 8);
  return {
    ok: true,
    provider: config.provider,
    model: config.model,
    ms: Date.now() - started,
  };
}
