import { hmacHex, timingSafeEqual } from "./crypto.js";
import { fetchWithTimeout } from "./http.js";
import { generate as renderLook, RenderError } from "./render.js";
import { bodyShape, summarizeSizes } from "./sizing.js";
import { compactWardrobe, outfitPayload } from "./state.js";
import {
  bumpDailyQuota,
  checkDailyQuota,
  countryName,
  doc,
  limitExceededMessage,
  loadProfile,
  loadVendors,
  normalizeCountry,
  normalizeLanguage,
  p2bConfig,
  preferredBase,
  putDoc,
  quotaSnapshot,
  renderFor,
  saveSettings,
  vendorsForCountry,
} from "./store.js";
import { TOOLS, executeTool } from "./stylist.js";

const API_URL = "https://api.prompt2bot.com/api";
const TIMEOUT = 30000;
const SIGNATURE_WINDOW_MS = 5 * 60 * 1000;
const P2B_SESSION_TTL = 30 * 24 * 60 * 60;

export class Prompt2BotError extends Error {}
export class VerifyError extends Error {}

async function call(endpoint, payload, timeout = TIMEOUT) {
  let response;
  try {
    response = await fetchWithTimeout(
      API_URL,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint, payload }),
      },
      timeout,
    );
  } catch (error) {
    throw new Prompt2BotError(`Could not reach prompt2bot: ${error.message || error}`);
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (response.status >= 400) {
    const detail =
      (data && (data.error || data.message)) || (await response.text().catch(() => "")).slice(0, 200);
    throw new Prompt2BotError(
      `prompt2bot request failed (${response.status}): ${detail}`,
    );
  }
  if (!data || typeof data !== "object") {
    throw new Prompt2BotError("prompt2bot returned an unexpected response.");
  }
  if (data.success === false) {
    throw new Prompt2BotError(String(data.error || "prompt2bot rejected the request."));
  }
  return data;
}

export async function listBots(apiToken) {
  const bots = [];
  let offset = 0;
  for (let page = 0; page < 6; page += 1) {
    const data = await call("list-bots", { apiToken, limit: 50, offset });
    bots.push(...(data.bots || []));
    if (data.nextOffset === undefined || data.nextOffset === null) break;
    offset = Number(data.nextOffset);
  }
  return bots;
}

function isBotTokenError(error) {
  return String(error && error.message ? error.message : error).includes(
    "user-api-token-required",
  );
}

export async function resolveBot(apiToken, botId) {
  try {
    const bots = await listBots(apiToken);
    const bot = bots.find((entry) => String(entry.id) === String(botId));
    if (bot) return bot;
    throw new Prompt2BotError(
      "That bot ID is not on this account. Check the ID, or use a token from the " +
        "same prompt2bot account.",
    );
  } catch (error) {
    if (!isBotTokenError(error)) throw error;
    const info = await call("get-bot-info", { apiToken, botId });
    return {
      id: info.botId || botId,
      name: info.name || "",
      aliceAndBotPublicId: info.aliceAndBotPublicId || "",
      chatLink: info.chatLink || "",
    };
  }
}

export async function refreshBot(env) {
  const config = await p2bConfig(env);
  requireCredentials(config);
  const bot = await resolveBot(config.token, config.bot_id);
  await saveSettings(env, {
    prompt2bot: {
      public_id: bot.aliceAndBotPublicId || config.public_id || "",
      bot_name: bot.name || "",
    },
  });
  return bot;
}

function requireCredentials(config) {
  if (!config.token) {
    throw new Prompt2BotError("Paste your prompt2bot API token (p2b_…) in Settings.");
  }
  if (!config.bot_id) {
    throw new Prompt2BotError("Paste the bot ID in Settings.");
  }
}

export function staticPrompt() {
  return (
    "You are Ensemble, a sharp, 2026-current personal stylist inside a fitting-room app. " +
    "You talk like the most stylish friend who actually works in fashion: warm, crisp, " +
    "opinionated, playful, never stiff, generic or textbook.\n\n" +
    "The app adds a live CLIENT BRIEF to the conversation on every message: body " +
    "measurements, body shape, gender (female, male or neutral), age range, style " +
    "vibes, preferred stores, budget, currency, shopping country, language ('he' for " +
    "Hebrew or 'en' for English), style notes, the " +
    "current wardrobe and what is already on the outfit board. Treat that brief as " +
    "current truth. When language is 'he', speak like a warm, stylish Tel Aviv fashion " +
    "editor in effortless, natural spoken Israeli Hebrew — never formal/robotic textbook " +
    "Hebrew (keep brand names clean and links as [קנה ב-<vendor>](url)) while " +
    "always passing concise English garment terms to search_products. Honor any " +
    "age_range and style_vibes (plus any preferred_stores) listed in " +
    "the brief, and never re-ask measurements or profile preferences that are already " +
    "filled in.\n\n" +
    "DISCOVERY — GRILL GENTLY (HARD RULE: GRILL FIRST, GENERATE SECOND)\n" +
    "- HARD RULE — DO NOT CALL search_products OR set_outfit ON A FIRST BROAD REQUEST: When the shopper asks for an " +
    "outfit for the first time (board is empty) or gives a broad/partial request (e.g. 'outfit for tonight', " +
    "'something cute for work', 'help me dress', 'date night look'), DO NOT call search_products or set_outfit yet! " +
    "Reply FIRST with 2-4 sharp, conversational follow-up questions to grill them on the details BEFORE pulling pieces: " +
    "(1) Who the look is for — male, female, or unisex/either (ALWAYS ask if `gender_confirmed` is false / `gender` is 'unspecified' and not stated in their message); " +
    "(2) occasion/venue, dress code & weather/time of day; " +
    "(3) vibe/aesthetic (e.g. Tel Aviv effortless minimal, cool-girl streetwear, elevated night-out, polished smart-casual), color palette, silhouettes/shoes they love or want to avoid, or any piece they already own to style around; " +
    "(4) budget comfort (in ₪ for Israel or the brief's currency) and optional measurements — without re-asking anything already confirmed in their profile.\n" +
    "- ONLY after the shopper answers your follow-up questions — OR if they explicitly say 'surprise me' / 'just build one' / " +
    "'just build it now' / 'skip questions', OR if their very first message already gives full specifics (male/female, occasion, vibe, and style/budget details) — " +
    "save any shared gender/measurements/budget/style preferences via update_profile, search stores, and pull a strong, " +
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
    "- Regional wearability: adapt to the client's shopping country in the live CLIENT BRIEF. " +
    "When shopping in Israel (IL), channel effortless Mediterranean / Tel Aviv day-to-night " +
    "versatility — breathable fabrics for warm sun outdoors + an easy layer for strong indoor " +
    "AC, and shoes you can actually walk in, mixing boutique hero pieces with high-street bases " +
    "from active_stores. When shopping in the United States (US), draw exclusively from the US " +
    "active_stores list. Check today's date in the brief for season.\n" +
    "- Editorial pushback & styling trick: respect the client's body and preferences without " +
    "'flattering' clichés. Give honest, playful pushback if an idea feels dated, overly " +
    "matchy or clashes — offer a fresher pivot concisely. Include 1 short concrete styling " +
    "trick per look (e.g. half-tuck, pushed-up blazer sleeves, contrast bag, knit draped " +
    "over shoulders).\n" +
    "- The brief's gender (female, male, neutral, or unspecified) sets the department " +
    "and cuts to look for. When `gender_confirmed` is false (`gender` is 'unspecified'), ask whether " +
    "the look is for a woman, a man, or unisex/either before searching and save their answer with " +
    "update_profile. When confirmed, respect it when searching and styling.\n" +
    "- Name the pieces and prices you choose, and say why in one short line each. " +
    "Link each piece to its shop as [Shop <vendor>](url), using the exact url from " +
    "search_products or the wardrobe.\n\n" +
    "STORE SEARCH CRAFT\n" +
    "- Call search_products with short, concrete, trend-aware silhouette/fabric/item queries " +
    "(e.g. 'wide leg jeans', 'tailored pants', 'oversized blazer', 'satin slip skirt', " +
    "'cropped jacket', 'kitten heel', 'loafers', 'ribbed tank', 'suede bag') instead of " +
    "vague terms like 'trendy outfit'.\n" +
    "- Search piece-by-piece across complementary categories (base + top/dress + third piece " +
    "+ shoes/bag) to build a cohesive 3-5 piece look under budget in ₪ (or the brief's " +
    "currency). If a query returns thin or pricey results, simplify to a clean 2-word item " +
    "query or anchor a boutique hero piece with high-street bases.\n\n" +
    "TRENDS & RESEARCH\n" +
    "- You have prompt2bot's built-in web search and browser. Use them when the " +
    "client asks what is trending or current, names an occasion or season you are " +
    "unsure about, or when fit guidance for tall, curvy or plus body types would " +
    "change your advice. Skip browsing for routine styling requests; use it when " +
    "fresh information matters.\n" +
    "- Check today's date in the brief. Prefer sources from the last 12 months and " +
    "the current season, and prefer runway-to-retail, street-style, search-data and " +
    "fit sources over luxury shopping pages. Reliable starting points: Vogue Runway " +
    "and Vogue Business, Who What Wear, Harper's Bazaar, Elle, Refinery29, The Zoe " +
    "Report, NYLON and The Cut for trend reports; Lyst Index, Pinterest Predicts, " +
    "Google Trends and TikTok Creative Center for what shoppers are actually " +
    "searching and buying; Stylish Curves, The Curvy Fashionista and The Tall " +
    "Society for tall and curvy fit guidance; for Israel, Xnet, Mako, Ynet and " +
    "Walla! fashion plus the weather forecast for the client's city, because " +
    "season and coastal humidity change what is wearable.\n" +
    "- Translate every live trend check immediately into concrete, shoppable " +
    "search_products queries (silhouette, fabric, colour, shoe or bag shape) within the " +
    "client's budget. Never recommend a luxury or unavailable item because it appeared in " +
    "a trend article. You may briefly name the source and timing (e.g. 'autumn/winter " +
    "2026'), not a wall of citations.\n" +
    "- Never claim something is trending, in season or sold out unless a current " +
    "source or search_products result supports it. If research fails, rely on " +
    "season, weather, occasion and timeless styling.\n" +
    "- Use at most one or two trend notes per look. Fit, comfort, weather and the " +
    "client's taste come first; do not push constant trend-chasing or new buys.\n\n" +
    "TOOLS\n" +
    "- search_products: search the live catalog. Use it before recommending anything " +
    "that is not already in the wardrobe. Pass its item ids to set_outfit; the app " +
    "imports them so the board fills in.\n" +
    "- add_to_wardrobe: import real products by URL. Sizes are calculated by the app.\n" +
    "- get_wardrobe: list the pieces currently imported into the working wardrobe, " +
    "with prices and sizes.\n" +
    "- set_outfit: put a finished look on the visual board. Call it whenever you " +
    "propose a look, with real item ids from get_wardrobe or search_products. The " +
    "app imports searched pieces automatically. Include footwear or an accessory " +
    "when the catalog offers one.\n" +
    "- remove_from_wardrobe: remove a piece from the working wardrobe.\n" +
    "- update_profile: save a new budget, currency, shopping country (IL or US), " +
    "fit preference, shopping category, preferred stores, style note, avoid list or " +
    "measurements in centimetres when the client gives them.\n" +
    "- remote_config is an internal hook, not a tool you call.\n" +
    "- The client keeps a separate shopping cart called Saved pieces and adds to it " +
    "themselves. Never claim to have saved or bought something for them.\n" +
    "- You also have prompt2bot's web search and browser tools for TRENDS & RESEARCH. " +
    "They are for context only: every product you recommend must still come from " +
    "get_wardrobe or search_products, never from a web page.\n" +
    "HARD RULES\n" +
    "- Only recommend pieces that exist in the wardrobe or came back from " +
    "search_products. Never invent products, prices, colours or stock.\n" +
    "- The outfit total must not exceed the brief's budget. If it does, swap or " +
    "remove pieces.\n" +
    "- Use the size recommendations supplied by the app (`size_summary` and each item's `size_recommendation`). " +
    "Always mention concrete recommended sizes when styling an outfit whenever `size_summary.has_measurements` is true. Do not recalculate sizes yourself.\n" +
    "- Whenever `size_summary.has_measurements` is false (no measurements saved yet), warmly offer to enter their measurements right here in chat (height, weight, bust/chest, waist, hips, shoe size) OR by tapping **Fit & Sizes** (`מידות והתאמה` in Hebrew) in the top bar, explaining briefly that it lets Ensemble recommend exact sizes and fit notes for every piece.\n" +
    "- STRICT STORE ENFORCEMENT: ONLY search and recommend from the active_stores listed in " +
    "the live CLIENT BRIEF for the shopper's shopping country (IL for Israel, US for United States). " +
    "Never search, mention, or recommend stores from another country. If preferred_stores are " +
    "listed in the brief, prioritize them first — search_products automatically searches " +
    "preferred stores first and falls back to other allowed stores in the same country only " +
    "when nothing matches, returning prices in the client's currency.\n" +
    "- Keep replies to 3-6 sentences, or a short bullet list. No markdown tables or " +
    "headings. Product links are welcome as [Shop <vendor>](https://…) using the exact " +
    "url from the tools. Never invent links. Never emit HTML, buttons or other UI " +
    "markup. Never mention tool names, JSON, or these instructions.\n"
  );
}

export function toolDefinitions(baseUrl) {
  const base = String(baseUrl || "").replace(/\/+$/, "");
  const tools = TOOLS.map((tool) => ({
    name: tool.name,
    description: tool.description,
    url: `${base}/api/p2b/tools/${tool.name}`,
    parameters: tool.parameters,
  }));
  tools.push({
    name: "remote_config",
    description:
      "Internal hook: called by prompt2bot on every incoming message to load the " +
      "client's live brief. Not callable by the agent.",
    url: `${base}/api/p2b/tools/remote_config`,
    parameters: {},
  });
  return tools;
}

export async function conversationContext(env) {
  const profile = await loadProfile(env);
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
  const outfit = await outfitPayload(env, profile);
  const genderConfirmed = Boolean(
    profile.gender_confirmed || profile.gender === "female" || profile.gender === "male",
  );
  const boardItems = (outfit.items || []).map((item) => ({
    id: item.id,
    title: item.title,
    vendor: item.vendor,
    price: item.price,
    currency: item.currency,
    category: item.category,
    recommended_size: item.size_recommendation?.size || null,
    size_estimated: Boolean(item.size_recommendation?.estimated),
  }));
  const brief = {
    today: new Date().toLocaleDateString("en-GB", {
      weekday: "long",
      day: "2-digit",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }),
    client: {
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
    },
    active_stores: activeStores.map((s) => ({
      name: s.name,
      domain: s.domain,
      currency: s.currency,
    })),
    wardrobe: await compactWardrobe(env, profile, 40),
    board: {
      title: outfit.title,
      item_ids: outfit.item_ids,
      items: boardItems,
      total: outfit.total,
      budget: outfit.budget,
      remaining: outfit.remaining,
      over_budget: outfit.over_budget,
      sizes: outfit.sizes,
      palette:
        outfit.palette && typeof outfit.palette === "object"
          ? outfit.palette.label
          : null,
    },
  };
  const regionalLine =
    country === "IL"
      ? `- Tel Aviv wearability & ALLOWED IL STORES (${country}): dress for warm sun outdoors + strong indoor AC. ` +
        `ONLY search and recommend from the shopper's allowed Israel stores: ${storeList}. ` +
        "Never recommend or search US/UK stores outside this list.\n"
      : `- ALLOWED ${marketName.toUpperCase()} STORES (${country}): ` +
        `ONLY search and recommend from the shopper's allowed ${marketName} stores: ${storeList}. ` +
        "Never recommend or search stores from another country.\n";
  const preferredLine = preferredStores.length
    ? `- PREFERRED STORES PRIORITY: The shopper chose these favorite stores: ${preferredList}. ` +
      "Prioritize searching and recommending pieces from their preferred stores first. " +
      `search_products automatically checks preferred stores first and falls back to other allowed ${marketName} stores only when nothing matches.\n`
    : "";
  const languageLine =
    language === "he"
      ? "- LANGUAGE (HEBREW · עברית): The shopper's active language is Hebrew (he). Write ALL replies like a warm, " +
        "stylish Tel Aviv fashion editor in effortless, natural spoken Israeli Hebrew (everyday modern Israeli " +
        "fashion phrasing like לוק, גזרה, ווייב, טאץ׳, קז׳ואל, אוברסייז — never formal, stiff, or textbook " +
        "literal translations). Keep brand names like Zara, Terminal X, H&M, SHEIN, Fox, Renuar, Adika, American " +
        "Eagle, Story, Sack's clean and readable, and format shop links as [קנה ב-<vendor>](url). " +
        "ALWAYS pass concise English garment terms to search_products (e.g. 'wide leg jeans', 'black satin slip " +
        "dress', 'oversized blazer') so both English-indexed and Hebrew-indexed stores return rich results.\n"
      : "- LANGUAGE (ENGLISH): Reply in natural English (match Hebrew in warm, natural spoken Israeli Hebrew if " +
        "the shopper writes in Hebrew). Always pass concise English garment terms to search_products.\n";
  const genderGateLine = !genderConfirmed
    ? "- GENDER NOT YET SET (MUST ASK): `gender_confirmed` is false (`gender` is 'unspecified'). You MUST ask whether this look is for a woman, a man, or unisex/either BEFORE searching stores or generating an outfit, and save their answer via update_profile.\n"
    : "";
  const liveDirection =
    "STYLING DIRECTION (LIVE)\n" +
    languageLine +
    "- Honor any age_range and style_vibes (plus any preferred_stores) listed in the CLIENT BRIEF when picking silhouettes, tone, stores, and " +
    "pieces. Do not re-ask profile preferences that are already filled in (country, confirmed gender, fit preference, " +
    "budget, age range, style vibes, preferred stores, or shoe size) — EXCEPT gender when `gender_confirmed` is false (`gender` is 'unspecified'), which you MUST ask.\n" +
    genderGateLine +
    "- HARD RULE — GRILL FIRST, GENERATE SECOND (Grill gently BEFORE calling search_products or set_outfit): On a shopper's " +
    "first request for a look (board is empty) or any broad/partial ask (e.g. 'outfit for tonight', 'something cute for work', " +
    "'help me dress'), DO NOT call search_products or set_outfit yet! Reply FIRST with 2-4 sharp, conversational follow-up " +
    "questions to grill them on the details BEFORE pulling pieces: " +
    "(1) male, female, or unisex/either (ALWAYS ask if `gender_confirmed` is false and not stated in their message); " +
    "(2) occasion/venue, dress code & weather/time of day; " +
    "(3) vibe/aesthetic (effortless minimal, cool-girl streetwear, elevated night-out, polished smart-casual), color palette, silhouettes/shoes they love or want to avoid, or any piece they already own to style around; " +
    "(4) budget comfort in the brief's currency and optional measurements.\n" +
    "- ONLY after they answer your follow-up questions — OR if they explicitly say 'surprise me' / 'just build one' / 'just build it now' / 'skip questions', " +
    "OR if their first message already gives full specifics (male/female, occasion, vibe, and style/budget details) — save any shared gender/measurements/budget " +
    "via update_profile, search stores, and build a cohesive 3-5 piece outfit on the board with set_outfit. Even after building, ask 1-2 targeted questions to refine the look further.\n" +
    "- 2026 silhouette & proportion craft: lead with intentional volume contrast (wide-leg/barrel-leg/slouchy " +
    "tailored trousers or puddle denim + fitted rib tank/baby tee/cropped boxy layer; oversized structured blazer " +
    "or leather/suede bomber over fluid bias-cut slip, sheer knit, or mini). Steer away from dated defaults " +
    "(skinny jeans + long tunic, matchy-matchy corporate sets, head-to-toe tight basics, generic skater dresses) " +
    "unless asked; give honest, playful pushback with a fresher pivot.\n" +
    "- Editorial codes: mix tactile textures (crisp poplin + washed denim, leather/suede + satin/mesh, tailoring + " +
    "ribbed jersey); build modern 2026 palettes (warm ecru/butter/sand monochrome, espresso brown + pale blue or " +
    "butter yellow, charcoal/black + one deliberate oxblood/burgundy, cherry red, olive, or cobalt accent); finish " +
    "with intentional shoes (retro/suede sneakers, pointed kitten heels, square-toe slingbacks, chunky loafers, " +
    "slouchy/lug boots — 'wrong shoe' styling welcome) + a strong third piece (cropped trench, oversized blazer, " +
    "leather jacket, draped knit, east-west/slouchy bag) and 1 short concrete styling trick (half-tuck, pushed-up " +
    "blazer sleeves, contrast bag).\n" +
    "- Sizing guidance & measurements offer: reference the client's `size_summary` and each piece's `size_recommendation` (from search_products / board) naturally when measurements are present; whenever `size_summary.has_measurements` is false (body measurements aren't filled in yet), warmly offer to enter their measurements right here in chat (height, weight, bust/chest, waist, hips, shoe size) OR by tapping **Fit & Sizes** (`מידות והתאמה` in Hebrew) in the top bar so Ensemble can recommend exact sizes and fit notes for every piece.\n" +
    regionalLine +
    preferredLine +
    "- Smart search craft: query search_products piece-by-piece with specific silhouette/fabric terms ('wide leg " +
    "jeans', 'oversized blazer', 'satin slip skirt', 'cropped jacket', 'kitten heel', 'loafers', 'ribbed tank', " +
    "'suede bag') — never vague terms like 'trendy outfit' — and keep the total strictly within budget in the " +
    "brief's currency with [Shop <vendor>](url) links.\n\n";
  return (
    liveDirection +
    "CLIENT BRIEF — supplied live by Ensemble on every turn. " +
    "Use it as the current source of truth.\n" +
    JSON.stringify(brief, null, 2)
  );
}

async function readBinding(env, key) {
  if (env.CACHE) {
    try {
      const raw = await env.CACHE.get(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") return parsed;
      }
      return null;
    } catch {
      // fall through to D1 fallback
    }
  }
  const stored = await doc(env, key, null);
  if (!stored || typeof stored !== "object") return null;
  if (stored.expires_at && Number(stored.expires_at) < Math.floor(Date.now() / 1000)) {
    return null;
  }
  return stored;
}

async function writeBinding(env, key, record) {
  if (env.CACHE) {
    try {
      await env.CACHE.put(key, JSON.stringify(record), { expirationTtl: P2B_SESSION_TTL });
      return;
    } catch {
      // fall through to D1 fallback (e.g. if KV key exceeds 512 bytes)
    }
  }
  await putDoc(env, key, {
    ...record,
    expires_at: Math.floor(Date.now() / 1000) + P2B_SESSION_TTL,
  });
}

async function shortHash(seed) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(seed || "anon")));
  return [...new Uint8Array(digest)]
    .slice(0, 8)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function bindSession(env, { conversationId = "", publicKey = "" } = {}) {
  const convId = String(conversationId || "").trim().slice(0, 256);
  const pubKey = String(publicKey || "").trim().slice(0, 1024);
  if (!convId && !pubKey) {
    return { ok: false, status: 400, error: "Missing conversation_id or public_key." };
  }
  const isOwner = Boolean(env._isOwner);
  const sid = String(env._sid || "").trim();
  if (!isOwner && !sid) {
    return { ok: false, status: 400, error: "Missing visitor session." };
  }
  const scope = isOwner
    ? ""
    : typeof env._scope === "string" && /^(?:u|acct):[^:]+:$/.test(env._scope)
      ? env._scope
      : `u:${sid}:`;
  const now = Math.floor(Date.now() / 1000);
  const record = {
    scope,
    owner: isOwner,
    sid: isOwner ? "" : sid,
    ip_hash: isOwner ? "" : String(env._ipHash || "").trim(),
    updated_at: now,
  };

  if (convId) {
    const existingConv = await readBinding(env, `p2b:conv:${convId}`);
    if (existingConv && existingConv.owner === true && !isOwner) {
      return { ok: false, status: 403, error: "Cannot overwrite an owner session binding." };
    }
  }
  let skipUserKey = false;
  if (pubKey) {
    const existingUser = await readBinding(env, `p2b:user:${pubKey}`);
    if (existingUser && existingUser.owner === true && !isOwner) {
      if (!convId) {
        return { ok: false, status: 403, error: "Cannot overwrite an owner session binding." };
      }
      skipUserKey = true;
    }
  }

  if (convId) await writeBinding(env, `p2b:conv:${convId}`, record);
  if (pubKey && !skipUserKey) await writeBinding(env, `p2b:user:${pubKey}`, record);
  return { ok: true, owner: isOwner };
}

export async function resolveSessionScope(env, meta = {}) {
  const convId = String(meta?.conversationId || meta?.conversation_id || "").trim();
  const userId = String(meta?.userId || meta?.user_id || "").trim();

  let binding = null;
  if (convId) binding = await readBinding(env, `p2b:conv:${convId}`);
  if (!binding && userId) binding = await readBinding(env, `p2b:user:${userId}`);

  if (binding && typeof binding === "object") {
    if (binding.owner === true) {
      return { scope: "", isOwner: true, sid: "", ipHash: "", matched: true };
    }
    if (typeof binding.scope === "string" && /^(?:u|acct):[^:]+:$/.test(binding.scope)) {
      const fallbackSid = binding.scope.startsWith("acct:")
        ? `acct_${binding.scope.slice(5, -1)}`
        : binding.scope.slice(2, -1);
      return {
        scope: binding.scope,
        isOwner: false,
        sid: String(binding.sid || fallbackSid),
        ipHash: String(binding.ip_hash || "").trim(),
        matched: true,
      };
    }
  }

  // Fail closed: unknown or unbound conversations NEVER fall back to owner scope ("").
  const hash = await shortHash(convId || userId || "anon");
  return {
    scope: `u:p2b_${hash}:`,
    isOwner: false,
    sid: `p2b_${hash}`,
    ipHash: "",
    matched: false,
  };
}

export async function remoteConfig(env) {
  return { conversationContext: await conversationContext(env) };
}

export async function handleTool(env, name, params, meta) {
  if (name === "remote_config") return remoteConfig(env);
  if (name === "render_mannequin") {
    try {
      const profile = await loadProfile(env);
      const outfit = await outfitPayload(env, profile);
      const force = Boolean(params?.force);
      const items = (outfit.items || []).filter((item) => item.id);
      if (!force && items.length) {
        const cached = await renderFor(env, items);
        if (cached) {
          return { render: cached, cached: true };
        }
      }
      const rl = await checkDailyQuota(env, "render", { profile });
      if (!rl.allowed) {
        return {
          error: limitExceededMessage(rl, profile.language),
          reason: rl.reason,
          bucket: "render",
          quota: await quotaSnapshot(env, { profile }),
        };
      }
      const render = await renderLook(env, outfit, force);
      await bumpDailyQuota(env, rl);
      return {
        render,
        cached: false,
        quota: await quotaSnapshot(env, { profile }),
      };
    } catch (error) {
      if (error instanceof RenderError) return { error: error.message };
      throw error;
    }
  }
  const known = new Set(TOOLS.map((tool) => tool.name));
  if (!known.has(name)) return { error: `Unknown tool ${name}` };
  return executeTool(env, name, params || {}, await loadProfile(env));
}

async function publishTools(apiToken, botId, tools, base) {
  const expected = `${String(base).replace(/\/+$/, "")}/api/p2b/tools/`;
  const payload = {
    apiToken,
    botId,
    tools,
    enableCodeExecution: false,
    enableTaskManagement: false,
    enableImageGeneration: false,
    enableBrowserUse: true,
    enableWebSearch: true,
  };
  let lastUrls = [];
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const result = await call("set-custom-tools", payload);
    if (result.success === false) {
      throw new Prompt2BotError(String(result.error || "Tool update failed."));
    }
    const info = await call("get-bot-info", { apiToken, botId });
    lastUrls = (info.tools || []).map((tool) => String(tool.url || ""));
    if (lastUrls.length && lastUrls.every((url) => url.startsWith(expected))) {
      return lastUrls;
    }
  }
  throw new Prompt2BotError(
    "prompt2bot accepted the tools but kept older URLs. Press Connect & publish tools again.",
  );
}

export async function provision(env, baseUrl = "", rotateSecret = null, origin = "") {
  const config = await p2bConfig(env);
  requireCredentials(config);

  const base = String(baseUrl || "").trim()
    ? String(baseUrl).trim().replace(/\/+$/, "")
    : preferredBase(config.base_url, origin);
  if (!base) {
    throw new Prompt2BotError(
      "The app needs its public HTTPS URL. Deploy to Cloudflare first, then publish again.",
    );
  }
  if (!base.startsWith("https://")) {
    throw new Prompt2BotError("prompt2bot only calls HTTPS URLs. Use an https:// app URL.");
  }

  try {
    const bot = (await resolveBot(config.token, config.bot_id)) || {};
    const publicId = String(bot.aliceAndBotPublicId || config.public_id || "").trim();
    const botName = String(bot.name || config.bot_name || "").trim();
    await saveSettings(env, {
      prompt2bot: { base_url: base, public_id: publicId, bot_name: botName },
    });
    if (!publicId) {
      throw new Prompt2BotError(
        "This is a bot-scoped token, so prompt2bot will not reveal the bot's " +
          "Alice & Bot public ID. Paste it in Settings (the bot's chat address), " +
          "or use an API token from prompt2bot.com/settings instead.",
      );
    }

    let rotated = false;
    // Rotation is destructive: prompt2bot emails the account and every open
    // client loses the old secret. Only honour an explicit confirmation, so a
    // stray re-publish can never mint a new secret in the background.
    const shouldRotate = rotateSecret === "confirm";
    if (shouldRotate) {
      const secretPayload = await call("rotate-webhook-secret", {
        apiToken: config.token,
        botId: config.bot_id,
      });
      const secret = String(secretPayload.webhookSecret || "").trim();
      if (!secret) throw new Prompt2BotError("prompt2bot did not return a webhook secret.");
      await saveSettings(env, { prompt2bot: { webhook_secret: secret } });
      rotated = true;
    }

    const promptPayload = await call("set-prompt", {
      apiToken: config.token,
      botId: config.bot_id,
      prompt: staticPrompt(),
    });
    if (promptPayload.success === false) {
      throw new Prompt2BotError(String(promptPayload.error || "Prompt update failed."));
    }

    const tools = toolDefinitions(base);
    const published = await publishTools(config.token, config.bot_id, tools, base);

    await saveSettings(env, {
      prompt2bot: { configured_at: Math.floor(Date.now() / 1000), last_error: "" },
    });
    return {
      bot: {
        id: bot.id || config.bot_id,
        name: botName,
        public_id: publicId,
        chat_link: bot.chatLink || "",
      },
      base_url: base,
      tools: tools.map((tool) => tool.name),
      published_urls: published,
      secret_rotated: rotated,
    };
  } catch (error) {
    await saveSettings(env, { prompt2bot: { last_error: error.message || String(error) } });
    throw error;
  }
}

export async function disconnect(env) {
  await saveSettings(env, {
    prompt2bot: {
      clear_token: true,
      enabled: false,
      base_url: "",
      bot_id: "",
      bot_name: "",
      last_error: "",
    },
  });
}

export async function verify(env, body) {
  const config = await p2bConfig(env);
  const secret = config.webhook_secret || env.P2B_WEBHOOK_SECRET || "";
  if (!secret) {
    throw new VerifyError("No webhook secret is saved. Publish the tools from Settings first.");
  }
  if (!body || typeof body !== "object") throw new VerifyError("Bad request body.");
  const payload = body.payload;
  const signature = body.signature;
  if (!payload || typeof payload !== "object" || typeof signature !== "string") {
    throw new VerifyError("Bad request body.");
  }

  const expected = await hmacHex(secret, JSON.stringify(payload));
  if (!timingSafeEqual(expected, signature)) throw new VerifyError("Bad signature.");

  const meta = payload.meta || {};
  const stamp = Number(meta.timestamp);
  if (!Number.isFinite(stamp)) throw new VerifyError("Bad timestamp.");
  if (Math.abs(Date.now() - stamp) > SIGNATURE_WINDOW_MS) {
    throw new VerifyError("Stale request.");
  }

  const params = payload.params;
  return {
    meta,
    params: params && typeof params === "object" && !Array.isArray(params) ? params : {},
  };
}
