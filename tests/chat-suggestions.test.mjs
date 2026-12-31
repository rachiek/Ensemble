import test from "node:test";
import assert from "node:assert/strict";

function installMinimalBrowserEnv() {
  const elements = new Map();
  const makeEl = (id) => ({
    id,
    innerHTML: "",
    textContent: "",
    scrollTop: 0,
    scrollHeight: 0,
    classList: {
      toggle() {},
      add() {},
      remove() {},
      contains() {
        return false;
      },
    },
    setAttribute() {},
    addEventListener() {},
  });
  for (const id of ["messages", "chat-intro", "prompt-chips", "chat-engine", "chat-scroll"]) {
    elements.set(id, makeEl(id));
  }
  const storage = new Map();
  globalThis.localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
    clear: () => storage.clear(),
  };
  globalThis.window = {
    location: { origin: "http://localhost:8788", pathname: "/", search: "" },
    localStorage: globalThis.localStorage,
  };
  globalThis.document = {
    visibilityState: "visible",
    documentElement: { lang: "en", dir: "ltr", setAttribute() {} },
    addEventListener() {},
    dispatchEvent() {},
    getElementById: (id) => elements.get(id) || null,
    querySelectorAll: () => [],
  };
  globalThis.requestAnimationFrame = (cb) => cb();
  return elements;
}

const elements = installMinimalBrowserEnv();
const { decodeHtmlEntities } = await import("../app/js/dom.js");
const { renderChat, splitSuggestions, suggestionPills } = await import("../app/js/chat.js");
const { state } = await import("../app/js/state.js");
const { buyMarkup } = await import("../app/js/buy.js");

test("decodeHtmlEntities decodes named, decimal, and hex HTML entities without altering plain text", () => {
  assert.equal(decodeHtmlEntities("Style the H&amp;M wide-leg trousers"), "Style the H&M wide-leg trousers");
  assert.equal(decodeHtmlEntities("Try Belle &amp; Sue &mdash; under &#8362;400"), "Try Belle & Sue — under ₪400");
  assert.equal(decodeHtmlEntities("H&#38;M &amp; Belle &#x26; Sue"), "H&M & Belle & Sue");
  assert.equal(decodeHtmlEntities("It&#39;s &quot;smart casual&quot; &apos;26"), "It's \"smart casual\" '26");
  assert.equal(decodeHtmlEntities("H&M & Belle & Sue"), "H&M & Belle & Sue");
  assert.equal(decodeHtmlEntities("keep &unknown; and &#xD800; as-is"), "keep &unknown; and &#xD800; as-is");
});

test("splitSuggestions + suggestionPills do not double-escape & in H&M or Belle & Sue quick-reply chips", () => {
  const reply = [
    "Love this direction — here is a balanced look from H&M and Belle & Sue.",
    "<button>Style the H&amp;M wide-leg trousers</button>",
    "<button>Browse Belle &amp; Sue instead</button>",
    "<button>Keep H&M under &#8362;350</button>",
  ].join("\n");

  const { body, suggestions } = splitSuggestions(reply);
  assert.equal(body, "Love this direction — here is a balanced look from H&M and Belle & Sue.");
  assert.deepEqual(suggestions, [
    "Style the H&M wide-leg trousers",
    "Browse Belle & Sue instead",
    "Keep H&M under ₪350",
  ]);

  const html = suggestionPills(suggestions);
  assert.ok(
    html.includes('data-suggest="Style the H&amp;M wide-leg trousers">Style the H&amp;M wide-leg trousers</button>'),
    `Expected single-escaped H&M chip, got: ${html}`,
  );
  assert.ok(
    html.includes('data-suggest="Browse Belle &amp; Sue instead">Browse Belle &amp; Sue instead</button>'),
    `Expected single-escaped Belle & Sue chip, got: ${html}`,
  );
  assert.doesNotMatch(html, /&amp;amp;/, "Must never double-escape HTML entities into &amp;amp;");
});

test("splitSuggestions + suggestionPills stay XSS-safe when button labels contain tags or encoded HTML", () => {
  const reply = [
    "Pick an option:",
    '<button>Swap for <b>H&amp;M</b> &quot;relaxed&quot; fit</button>',
    "<button>&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;</button>",
    '<button><img src=x onerror=alert(1)>Belle &amp; Sue</button>',
  ].join("\n");

  const { suggestions } = splitSuggestions(reply);
  assert.deepEqual(suggestions, [
    'Swap for H&M "relaxed" fit',
    '<script>alert("xss")</script>',
    "Belle & Sue",
  ]);

  const html = suggestionPills(suggestions);
  assert.doesNotMatch(html, /<script/i, "Must never emit raw <script> tags");
  assert.doesNotMatch(html, /<img/i, "Must never emit raw <img> tags");
  assert.ok(html.includes("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;"));
  assert.ok(html.includes('data-suggest="Swap for H&amp;M &quot;relaxed&quot; fit">Swap for H&amp;M &quot;relaxed&quot; fit</button>'));
  assert.doesNotMatch(html, /&amp;amp;|&amp;quot;|&amp;lt;/, "Must never double-escape entities");
});

test("renderChat renders assistant quick-reply chips with H&M and Belle & Sue cleanly in #messages", () => {
  state.settings = { prompt2bot: { enabled: false } };
  state.profile = { country: "IL", currency: "ILS", language: "en" };
  state.chat = {
    messages: [
      {
        id: "m1",
        role: "assistant",
        content:
          "Here are two pieces from H&M and Belle & Sue.\n\n" +
          "<button>Style the H&amp;M wide-leg trousers</button>\n" +
          "<button>Pair with Belle &amp; Sue knit</button>",
      },
    ],
  };

  renderChat();
  const rendered = elements.get("messages").innerHTML;
  assert.ok(
    rendered.includes('data-suggest="Style the H&amp;M wide-leg trousers">Style the H&amp;M wide-leg trousers</button>'),
    `Expected clean H&M chip in rendered chat HTML, got: ${rendered}`,
  );
  assert.ok(
    rendered.includes('data-suggest="Pair with Belle &amp; Sue knit">Pair with Belle &amp; Sue knit</button>'),
    `Expected clean Belle & Sue chip in rendered chat HTML, got: ${rendered}`,
  );
  assert.doesNotMatch(rendered, /&amp;amp;/, "Rendered chat HTML must never contain &amp;amp;");
});

test("buyMarkup does not double-escape special characters in size tooltip", () => {
  const html = buyMarkup(
    { id: "hm-1", url: "https://www2.hm.com/en_il/productpage.123.html", cart_url: "https://www2.hm.com/cart" },
    "M & L",
  );
  assert.ok(html.includes("M &amp; L"), `Expected single-escaped size in title attribute, got: ${html}`);
  assert.doesNotMatch(html, /&amp;amp;/, "buyMarkup must not double-escape size in title attribute");
});
