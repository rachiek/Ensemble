# Ensemble

An AI stylist that builds outfits from **live shop catalogs**, sizes each piece from your
**body measurements**, keeps the look inside a **per-outfit budget**, and lays the pieces out
as **cards** on a board with colour-palette harmony and texture notes. A header toggle switches
between the card list — prices, sizes and shop links — and a **generated mannequin** that wears
the whole outfit in one photograph.

The cards use the shops' own photography, so they are faithful but fragmented: each product
shot shows one piece on its own. The mannequin view sends the selected product shots to an
image model and asks for one studio picture of a dress form wearing exactly those pieces.

The app has three tabs: **Stylist** for the conversation, **Wardrobe** for free search across
the live shops, and **Saved pieces** for a shopping-cart-style list. Search results can go onto
the look for comparison or be saved; only pieces the user actively saves land in the cart, which
shows a running total and can be cleared in one press.

---

## Run it

```bash
cd "/Users/rachiek/Documents/Default Project"

# one-off, if the virtualenv is missing
python3 -m venv .venv
.venv/bin/pip install -r ensemble/requirements.txt

.venv/bin/python ensemble/server.py
```

Open **http://127.0.0.1:4175**.

Set `PORT` to use another port: `PORT=4300 .venv/bin/python ensemble/server.py`.

## Run it on Cloudflare (no Mac required)

The `worker/` directory is the same app rewritten for **Cloudflare Workers + Pages
assets**. It needs no Python process and keeps running when your Mac is asleep. State
lives in **D1**, mannequin images and the product-image cache live in **KV**, and the
existing `app/` frontend is served as static assets.

Free plan only: a `https://ensemble.<your-subdomain>.workers.dev` address, no domain
and no card. D1/KV free tiers are plenty for a personal stylist.

**Prerequisites:** Node 18+ and a free Cloudflare account.

```bash
cd ensemble
npm install

# local database + optional seed from the Python app's ./data JSON
npx wrangler d1 execute ensemble --local --file=./schema.sql
node scripts/seed-d1.mjs          # writes seed.sql from ./data
npx wrangler d1 execute ensemble --local --file=./seed.sql

# .dev.vars holds local secrets
printf 'APP_SECRET=%s\n' "$(openssl rand -hex 32)" > .dev.vars
npx wrangler dev
```

Open **http://127.0.0.1:8788**. The Worker reads the same API paths as the Python server.

**Deploy**

```bash
npx wrangler login

# once: create the database and cache, then paste the ids into wrangler.jsonc
npx wrangler d1 create ensemble
npx wrangler kv namespace create CACHE

npx wrangler d1 execute ensemble --remote --file=./schema.sql
npx wrangler d1 execute ensemble --remote --file=./seed.sql   # first deploy only
npx wrangler secret put APP_SECRET
npx wrangler deploy
```

Then open the `*.workers.dev` URL, add your model key in **Settings**, and press
**Connect & publish tools** under the prompt2bot section. The public app URL fills
itself in, so there is no tunnel to keep alive.

**Secrets and privacy**

| Name | Purpose |
|---|---|
| `APP_SECRET` | Encrypts model keys, the prompt2bot token and its webhook secret in D1 (AES-GCM). Set it once and keep it. |
| `APP_PASSWORD` | Optional HTTP Basic Auth for the whole app. The signed prompt2bot tool endpoints still work without it; everything else asks for a username (any) and this password. |

Provider keys and the prompt2bot secrets are encrypted at rest, but `APP_SECRET` itself
lives in Cloudflare's secret store, so treat the Worker as the trust boundary.

**Free-plan notes**

- Workers allow ~10 ms CPU per request. Time spent waiting on shops and model APIs does
  not count; the JSON work here is small.
- Cloudflare egress IPs are shared, and Shopify sometimes answers them with a bot
  challenge instead of product JSON. The Worker retries, falls back to Shopify's
  `search/suggest.json` endpoint, and finally fetches the same public JSON through
  [Jina Reader](https://r.jina.ai) (`https://r.jina.ai/<url>`), which is stateless and
  needs no key. SHEIN's BFF endpoints answer Cloudflare directly today, so no proxy is
  configured.
- `APP_PASSWORD` is recommended while the URL is public. Without it anyone who finds the
  URL can use your saved model keys.

## Connect a model

Click the gear icon → **Model & shops**.

| Field | Notes |
|---|---|
| Provider | OpenAI, Anthropic, Google Gemini, OpenRouter, or any OpenAI-compatible gateway |
| Model | Exact model name, e.g. `gpt-4.1-mini`, `claude-sonnet-4-5`, `gemini-2.5-flash` |
| API key | Stored in `ensemble/data/settings.json` (chmod 600) — never sent anywhere but your provider |
| Base URL | Only shown for the **Custom** provider |

**Test connection** makes a tiny call so you know the key works before you start styling.

Keys can also come from the environment instead of the UI:
`ENSEMBLE_API_KEY` (any provider), or `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`,
`OPENROUTER_API_KEY`, `GEMINI_API_KEY`.

Everything runs locally in the Python app: there is no account, no cloud sync, and no
telemetry. The Cloudflare Worker version above keeps state in your own D1 database.

## Run the stylist on prompt2bot

Ensemble can hand the stylist role to a [prompt2bot](https://prompt2bot.com) bot. The bot
keeps the personality and the reasoning; Ensemble keeps the wardrobe, the measurements, the
budget and the board. The conversation is end-to-end encrypted through **Alice & Bot**, and
the bot changes the board by calling Ensemble's tools over a public HTTPS tunnel.

prompt2bot has no chat-completions endpoint, so there is one architectural difference from
the local-model mode: the chat lives on an Alice & Bot channel rather than in a
`/chat/completions` call. Ensemble's chat panel becomes the client for that channel.

**Setup**

1. Create a bot at [prompt2bot.com/bots](https://prompt2bot.com/bots) and copy its **bot ID**.
2. Create an **API token** (`p2b_…`) at [prompt2bot.com/settings](https://prompt2bot.com/settings).
3. Start a tunnel to the app. With cloudflared:

   ```bash
   cloudflared tunnel --url http://127.0.0.1:4175
   ```

   Copy the `https://…trycloudflare.com` URL. ngrok works the same way.
4. Open **Settings → Stylist agent · prompt2bot**, paste the token, bot ID and tunnel URL,
   tick **Use prompt2bot for the stylist chat**, then press **Connect & publish tools**.

Publishing looks up the bot, replaces the system prompt with Ensemble's stylist rules, and
registers the stylist tools plus the `remote_config` hook. It only mints a webhook secret
when the request explicitly confirms a rotation; otherwise it keeps the existing secret,
which is encrypted in the Worker's D1 store and used to verify every callback. Re-publishing
the tools is therefore safe and does not invalidate the chat.

For the deployed Worker, always publish against its stable `https://…workers.dev` URL. Quick
tunnels are disposable: when one expires the hostname changes, the bot keeps calling the old
URL, and tool calls such as `set_outfit` silently stop reaching the app. The optional local
`dev/tunnel*.sh` scripts are only for the Python server; they no longer rotate the secret and
only republish tools when `ENSEMBLE_PUBLISH_TUNNEL=1` is set.

The tools are:

| Tool | Effect |
|---|---|
| `search_products` | Search the live catalog |
| `add_to_wardrobe` | Import a real product by URL |
| `get_wardrobe` | List the working wardrobe, prices and sizes |
| `set_outfit` | Put a look on the board |
| `remove_from_wardrobe` | Remove a piece from the working wardrobe |
| `update_profile` | Save budget, fit, gender, notes or measurements |
| `remote_config` | Internal hook; injects the live client brief on every message |

**Tunnel security.** The tunnel points at the whole server, so Ensemble rejects every
forwarded request except `POST /api/p2b/tools/*`. Those endpoints only accept requests whose
HMAC-SHA256 signature matches the saved webhook secret and whose timestamp is within five
minutes. Everything else — wardrobe, settings, media — returns 404 through the tunnel.

**Chat identity.** The browser creates an Alice & Bot keypair on first use and keeps it in
`localStorage` (`ensemble.p2b.identity.v1`). The conversation ID is stored beside it, so a
reload keeps the thread. **Clear conversation** starts a fresh encrypted thread; old messages
stay on Alice & Bot's servers until their 30-day retention window expires. The private keys
never leave the browser.

**Notes**

- Publishing **replaces the bot's existing prompt and custom tools**. If you have other tools
  on that bot, use a dedicated bot.
- Publishing reuses the stored webhook secret, so a routine republish does not break the live
  bot. A new secret is minted only on first setup or when you explicitly ask for a rotation.
- A `trycloudflare.com` URL changes when the tunnel restarts. Paste the new URL and publish
  again, or run `dev/tunnel.sh`, which restarts the tunnel and republishes in one step.
- The token and bot ID can also come from `P2B_API_TOKEN` and `P2B_BOT_ID`.
- Tokens created inside a single bot cannot call `list-bots`; Ensemble falls back to
  prompt2bot's `get-bot-info` to read the bot's name and Alice & Bot public key, so both an
  account token and a bot token work. An account token can also browse every bot on the
  account.
- prompt2bot sometimes returns quick replies as `<button>…</button>` text. The chat pulls
  those out and renders them as tappable chips, so raw tags never appear in a reply.
- `set-custom-tools` turns off code execution, task management and image generation for this
  bot, but leaves web search and browser use on so it can read product pages that block the
  JSON feed.
- The published prompt has a **Trends & research** section that tells the agent when to use
  web search (trend questions, unfamiliar occasions or seasons, tall/curvy fit guidance) and
  where to start: Vogue Runway and Vogue Business, Who What Wear, Harper's Bazaar, Elle,
  Refinery29, The Zoe Report, NYLON and The Cut for trend reports; the Lyst Index, Pinterest
  Predicts, Google Trends and TikTok Creative Center for what shoppers are actually searching
  and buying; Stylish Curves, The Curvy Fashionista and The Tall Society for tall and curvy
  fit advice; and Xnet, Mako, Ynet, Walla! fashion plus the local weather forecast for Israel.
  Research only shapes styling advice: product picks, prices and links must still come from
  `search_products` or the wardrobe, and the agent must not claim something is trending
  without a current source. Re-publish tools after changing the prompt in `prompt2bot.js` or
  `lib/prompt2bot.py`.

### Keeping the bridge alive

Quick tunnels are disposable: Cloudflare expires them server-side and the hostname changes.
When that happens the bot's replies stop, because its tool calls hit dead URLs — the chat
transport itself is fine. Three scripts make this a non-event:

| Script | What it does |
|---|---|
| `dev/start.sh` | One-command bring-up: server, tunnel, publish, watchdog |
| `dev/tunnel.sh` | Fresh tunnel, then republish tools and rotate the secret |
| `dev/tunnel-watch.sh` | Every 60s: restart the server if it died, restart the tunnel and republish if it expired |

Run `./dev/start.sh` after a reboot or whenever the chat goes quiet. It starts the watchdog
inside a detached `screen` session (`screen -ls` / `screen -r ensemble-watch`), so the server
and tunnel keep running after the terminal or agent session that launched them closes. The
watchdog logs to `/tmp/ensemble-watch.log`; if you see repeated restarts there, the network is
probably blocking `trycloudflare.com` and a named tunnel or a different provider is the better
fix.

The tunnel URL is read from cloudflared's log with NUL bytes stripped (`tr -d '\000'`), because
a binary-looking log otherwise makes `grep` print `Binary file … matches` and the republish
step would receive that string instead of a URL.

## The mannequin render

The **Mannequin** view is the third toggle above the board. It sends the outfit's product
photos to an image model with one instruction: a headless dress form wearing exactly these
pieces, layered the way they would be worn, shoes at the base, bag on the stand.

Configure it in **Settings → Mannequin renders**:

| Field | Notes |
|---|---|
| Image provider | **Auto** (the default) renders with Nano Banana (`gemini-3.1-flash-image`). Can also be pinned to OpenAI, Gemini, or a custom OpenAI-compatible endpoint — or switched **Off** |
| Image model | `gpt-image-1` for OpenAI, `gemini-3.1-flash-image` for Google; anything your gateway exposes for Custom |
| Image key | Optional. Leave blank to reuse your chat key when the image provider is the same; set one to bill image calls to a different key |
| Image base URL | Only shown for Custom |

Image calls are **billed by the image provider, not the chat model**, and only run when you
press Generate. Renders are cached per set of pieces (`data/renders.json` plus
`data/media/render-*.png`), so switching tabs, reloading, or reopening the app never re-bills
the provider. **Regenerate** forces a fresh call; **Download** saves the PNG.

The prompt and reference selection live in `lib/render.py`. Up to six product shots are sent,
ordered outerwear → top → bottom → shoes → bag → accessory and downscaled to 1100px before
upload. Renders are keyed by the sorted piece IDs plus a prompt version, so changing the prompt
invalidates old images.

Privacy: the selected product photos are uploaded to whichever image provider you choose —
nothing else. Keys stay in `ensemble/data/settings.json` (chmod 600) or the environment:
`ENSEMBLE_IMAGE_API_KEY` for any image provider, or `OPENAI_API_KEY` / `GEMINI_API_KEY` /
`GOOGLE_API_KEY`.

## Saved looks

The **Save look** button under the board (and in the mannequin toolbar) keeps the current
outfit under a name, so you can build several looks and jump between them later. Saved looks
appear in a strip between the board header and the outfit cards, newest first:

- Each tile shows the look's **generated mannequin** when one exists (badged **AI look**),
  otherwise a collage of its first four product shots. The active look — the one whose
  pieces are currently on the board — is outlined in ink.
- **Tap a tile** to put that look back on the board: its pieces, title and cached mannequin
  render return exactly as saved. Pressing **Save look** on the same set again renames it
  instead of duplicating it; a changed set becomes a new saved look.
- **×** deletes a saved look. Deleting a look never changes the board, your wardrobe or the
  **Saved pieces** cart, and a look that references pieces later removed from the wardrobe
  reports how many are missing.
- Up to 30 looks are kept (`data/looks.json` locally, the `looks` document in D1/KV on
  Cloudflare). Renders belonging to saved looks are protected from the 24-image cache
  eviction, so jumping back to a saved look keeps its mannequin image instead of re-billing
  the image provider. Generating a mannequin for the current look while it is saved updates
  its tile immediately.

## What the agent can do

The stylist talks to a real model with tool calling, so it acts on the app rather than just
describing outfits:

| Tool | Effect |
|---|---|
| `search_products` | Searches the connected shops for real, purchasable pieces |
| `add_to_wardrobe` | Imports products by URL into the working wardrobe |
| `get_wardrobe` | Lists the working wardrobe with recommended sizes |
| `set_outfit` | Puts a finished look on the board |
| `remove_from_wardrobe` | Removes a piece from the working wardrobe and board |
| `update_profile` | Changes budget, fit preference, gender, style notes or measurements |

Every reply is grounded in the tool results; the system prompt forbids inventing products,
prices or stock, and requires the outfit total to stay within budget.

## Live catalogs

### Countries and shops

The **Country** selector in the header (next to Currency) decides which shops search fans
out over. It is separate from the display **Currency**: prices are always converted to the
currency you pick, while the country decides where you can actually buy. Switching country
never touches saved pieces, the outfit board or the display currency.

| Country | Default shops |
| --- | --- |
| **Israel** (default) | SHEIN (`il.shein.com`, ILS), H&M Israel (`hw_il`, ILS), Fox (`fox.co.il`, ILS), Renuar (`renuar.co.il`, ILS), Edikted, Motel Rocks, Brandy Melville, Allbirds |
| **United States** | SHEIN (`us.shein.com`, USD), H&M US (`hw_us`, USD), Edikted, Fashion Nova, Oh Polly, Gymshark, White Fox Boutique, Meshki, Brandy Melville, Allbirds, Motel Rocks (GBP) |

The registry lives in `worker/store.js` (`COUNTRIES`) and `lib/store.py` (`COUNTRIES`).
Existing installs with an older saved vendor list are migrated to Israel automatically.
Settings → **Connected shops** always shows the shops for the current country. Removing
or adding a shop affects only that country; if you never customised the list, switching
country simply swaps in that country's defaults. Any other Shopify store can be added in
**Settings → Connected shops** (paste its domain; Ensemble verifies the feed before saving
it and reads the shop's own selling currency from `/cart.js`).

The MVP reads **Shopify's public product JSON**, which requires no API key:

- `/search/suggest.json` for discovery
- `/products/<handle>.json` for full product data

**Fox** and **Renuar** are Shopify stores whose `/search/suggest.json` answers HTTP 417
("Unsupported buyer locale"). Their storefront search page (`/search?q=…&type=product`)
still renders product links, so Ensemble reads the `/products/<handle>` links there and
hydrates each one from `/products/<handle>.json`. Because their catalogues are titled in
Hebrew while the stylist searches in English, the query is translated with a small
English → Hebrew fashion glossary first (e.g. "black dress" → "שחור שמלה", falling back to
"שמלה" and then the original query). Any Shopify store whose suggest endpoint is closed
falls back to the same HTML search path. Some single-product JSON responses omit the
`available` flag on variants; missing means available, only an explicit `false` is treated
as sold out.

Fox's storefront is shared by women, men, kids and baby lines. Its search page accepts a
department filter (`filter.p.m.custom.prep1=נשים` or `גברים`), so Ensemble asks for the
women's department for a female or neutral brief and the men's department for a male brief,
then skips any children's/baby card or product that still slips through. H&M results are
filtered the same way using the `mainCatCode` prefix (`kids_`, `baby_`). Across all shops,
results are ranked by how many query words the title matches (English/Hebrew glossary
forms and simple stems such as dress/dresses or שמלה/שמלת), then by price, so a cheap
accessory from one shop no longer pushes the requested garment off the list. When no title
matches, the order falls back to price alone.

**SHEIN** uses its own connector. Product pages are challenge-protected, but its search page
and product-detail API answer a Chrome-impersonating request that carries
`x-requested-with: XMLHttpRequest`:

- `/bff-api/product/get_products_by_keywords` (note the plural `keywords`) for discovery
- `/bff-api/product/get_goods_detail_realtime_data` for live sizes and pricing

The old `/pdsearch/<query>/` page now answers with a JSON anti-bot gate
(`code 836100`), so it is only kept as a fallback if the BFF endpoint moves again.
A pasted SHEIN product link is resolved by extracting its goods id and looking that id up
through search. Prices stay in the store's own currency (ILS on `il.shein.com`) and are
converted to your brief's currency for the board. SHEIN prices are re-checked live when
the board renders. The board shows SHEIN's displayed product price (the amount on its
search and product pages); when a product's sizes are priced differently that amount is
labelled "from", and the exact price for the recommended size is kept in the size tooltip.
Prices that depend on the signed-in account (extra coupons, estimated discounts) cannot be
reproduced without that account, so those can still differ from what a logged-in browser shows.

H&M is supported through H&M's public search API at
`https://api.hm.com/search-services/v1/<market>/search/resultpage`, with one market per
country: **H&M Israel** uses `hw_il` (no `locale` parameter; prices in ILS,
`/hw_il/productpage.<id>.html` links) and **H&M US** uses `hw_us` with `locale=en_US`
(prices in USD, `/en_us/productpage.<id>.html` links). Both storefronts share
`www2.hm.com`, which blocks Cloudflare's egress with Akamai, but the API is reachable:
search returns live names, prices, sizes and colours. A pasted H&M link is resolved by its
product id and looked up in the active country's market, so the same product id can resolve
to the right regional price. The same connector is available in both the Worker and the
local Python mirror.

Requests are made with `curl_cffi` impersonating Chrome. Plain Python HTTP gets rate-limited
by Shopify's TLS fingerprinting; the browser-impersonating client does not.

## Buying the pieces

Every product image, board card and chat recommendation links to the shop's product page.
For Shopify stores, **Add to cart** uses the shop's public cart permalink
(`/cart/<variant_id>:1`) with the size Ensemble recommended, so one click lands in the
store's cart at the right size. If a product has no variants (sold out, removed, or a
non-Shopify shop) the link falls back to the product page.

SHEIN has no public cart permalink, so SHEIN pieces open their product page; the rest of
that checkout stays on SHEIN. The stylist is asked to include a `[Shop <vendor>](url)`
link for each piece it recommends, and the chat renders those links as clickable.

## How sizing works

`lib/sizing.py` holds approximate US and UK charts. For each item Ensemble compares your
bust / waist / hips against every available size, adds a small brand offset and your fit
preference (fitted / true-to-size / relaxed), and reports:

- the closest size,
- the runner-up ("also consider S"),
- a confidence score,
- a plain-language note (e.g. "this label runs small; sizing is UK").

Prices in GBP are converted to your brief's currency using live rates from
`open.er-api.com`, cached for 12 hours, with a static fallback when offline.

## Project layout

```
ensemble/
├── server.py            HTTP server, API routes, static/media serving
├── lib/
│   ├── stylist.py       LLM clients, tools, system prompt, agent loop
│   ├── vendors.py       Shopify + SHEIN + H&M search/fetch, image cache, palette, inference
│   ├── cart.py          Shopify cart permalinks from stored variants
│   ├── sizing.py        Size charts and measurement matching
│   ├── state.py         Serialisation, currency conversion
│   ├── colors.py        Palette extraction and HSL harmony scoring
│   ├── money.py         FX rates, cache, fallback
│   ├── render.py        Mannequin prompt, provider calls, render cache
│   ├── prompt2bot.py    prompt2bot provisioning, signed tool bridge, remote_config
│   └── store.py         JSON persistence and defaults
├── app/                 Vanilla ES-module frontend
│   ├── index.html
│   ├── css/styles.css
│   └── js/              api, state, dom, buy, board, wardrobe, saved, chat, p2b-chat, profile, main
├── dev/backup.sh        Git auto-backup: secret-free data snapshot, commit, push
├── dev/mock_llm.py      Keyless mock model for testing the agent loop
├── dev/mock_image.py    Keyless mock image endpoint for testing the mannequin view
├── backups/             Auto-backup snapshots of local state (secrets redacted)
└── data/                Runtime state (git-ignored): profile, wardrobe, outfit, saved, looks, chat, media cache
```

State is human-readable JSON in `ensemble/data/`, so you can inspect, back it up, or reset it
by deleting files there.

The Cloudflare runtime mirrors those modules in `worker/`:

```
worker/
├── index.js         Router, Basic Auth, image proxy, static-asset fallback
├── store.js         D1 documents, encrypted settings, render metadata
├── vendors.js       Shopify + SHEIN + H&M search/fetch, image URL normalising
├── cart.js          Shopify cart permalinks and variant matching
├── sizing.js        Size charts and measurement matching
├── state.js         Serialisation and outfit/wardrobe/saved-look payloads
├── colors.js        Tag/text-derived palettes and HSL harmony
├── money.js         FX rates, D1 cache, fallback table
├── render.js        Mannequin prompt, provider calls, KV render cache
├── stylist.js       LLM clients, tools, system prompt, agent loop
├── prompt2bot.js    Provisioning, HMAC verification, remote brief
├── http.js          Timeouts, retries, JSON helpers
└── crypto.js        AES-GCM settings encryption and HMAC helpers

schema.sql           D1 `kv` table
wrangler.jsonc       Assets, D1 and KV bindings
scripts/seed-d1.mjs  Convert ./data JSON into seed.sql for D1
```

The Worker has no `server.py` equivalent: the `fetch` handler in `worker/index.js` is the
server. See **Run it on Cloudflare** above for setup.

## Backups

Ensemble backs itself up to git. While the local server is running, a background loop runs
`dev/backup.sh` every 30 minutes (set `ENSEMBLE_BACKUP_INTERVAL` in seconds to change it, or
`ENSEMBLE_BACKUP=0` to turn it off):

1. It snapshots state to `backups/`, replacing API keys, tokens and webhook secrets with
   `<redacted>` before writing:
   - `backups/local-state.json` — the local JSON in `data/` (`data/settings.json` itself stays
     out of git via `.gitignore`);
   - `backups/live-state.json` — the deployed Worker's `/api/state`: profile, board, saved
     pieces, saved looks and wardrobe, so changes made from any device are captured (skipped
     quietly when offline).
   Each file is only rewritten when its contents actually changed.
2. It commits any pending changes with an `Auto-backup <date> <time>` message and pushes to
   `origin/main`. If the machine is offline the push fails quietly and the next run retries.
   Product images in `data/media/` are a re-downloadable cache and stay out of git.

Run it by hand any time:

```bash
bash ensemble/dev/backup.sh
# or: npm run backup --prefix ensemble
```

The schedule lives in the server rather than launchd because macOS privacy protection blocks
launchd jobs from reading files in `~/Documents` without Full Disk Access. If the server is not
running, nothing is backed up automatically — run the script manually or keep the server up.

## Testing without an API key

A small OpenAI-compatible mock exercises the full tool loop:

```bash
.venv/bin/python ensemble/dev/mock_llm.py
```

Then in **Settings** choose **Custom**, model `mock-model`, base URL
`http://127.0.0.1:4180/v1`, any API key. Send a message and watch it search, import a piece,
set the outfit and reply.

A second stub stands in for the image provider, so the mannequin view can be exercised offline:

```bash
.venv/bin/python ensemble/dev/mock_image.py
```

Then in **Settings → Mannequin renders** pick **Custom**, base URL `http://127.0.0.1:4181/v1`,
model `mock-image`. It returns a drawn placeholder labelled *DEMO RENDER* — useful for testing
the busy, error and caching paths, not for judging a look. `MOCK_DELAY=4` makes it slow enough
to watch the spinner.

## Limitations (MVP)

- Single user, local only; no auth. If you expose the app through a tunnel, only the signed
  prompt2bot tool endpoints are reachable from outside.
- prompt2bot runs are billed by prompt2bot, not by the chat key in Settings. The local model
  is only used when prompt2bot is off.
- Size charts are approximate, not scraped per product.
- Product images are cached locally on first view; the first search can take 10–45s while
  four stores respond and retries resolve.
- The board holds up to eight pieces.
- Mannequin renders need a paid image key and cost roughly $0.02–0.19 per image depending on
  provider and quality; the free tiers of both providers are not reliable enough for regular use.
  Generated images are plausible, not guaranteed: small logos or fine prints can drift.
- No checkout or stock checks — this is a styling tool, not a storefront.
