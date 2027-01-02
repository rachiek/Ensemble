export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const HTML_NAMED_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  hellip: "…",
  middot: "·",
};

export function decodeHtmlEntities(value) {
  return String(value ?? "").replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
    (match, entity) => {
      const lower = entity.toLowerCase();
      if (Object.prototype.hasOwnProperty.call(HTML_NAMED_ENTITIES, lower)) {
        return HTML_NAMED_ENTITIES[lower];
      }
      if (lower.startsWith("#x") || lower.startsWith("#")) {
        const isHex = lower.startsWith("#x");
        const code = Number.parseInt(lower.slice(isHex ? 2 : 1), isHex ? 16 : 10);
        if (
          Number.isFinite(code) &&
          code > 0 &&
          code <= 0x10ffff &&
          (code < 0xd800 || code > 0xdfff)
        ) {
          try {
            return String.fromCodePoint(code);
          } catch {
            return match;
          }
        }
      }
      return match;
    },
  );
}

const LINK_SENTINEL = "\u0000";

function linkify(text) {
  const anchors = [];
  const keep = (html) => {
    anchors.push(html);
    return `${LINK_SENTINEL}${anchors.length - 1}${LINK_SENTINEL}`;
  };

  let out = text.replace(
    /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
    (_, label, url) => keep(`<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`)
  );

  out = out.replace(/(https?:\/\/(?:(?!&quot;|&#39;|&lt;|&gt;)[^\s<])+)/g, (match) => {
    let url = match;
    let trailing = "";
    while (url) {
      // Never split a valid HTML entity (e.g. '&amp;') by stripping its trailing ';'.
      if (/&(?:#x[0-9a-f]+|#\d+|[a-z]+);$/i.test(url)) {
        break;
      }
      if (/[.,;:!?)\]}'"]$/.test(url)) {
        trailing = url.slice(-1) + trailing;
        url = url.slice(0, -1);
        continue;
      }
      break;
    }
    if (!url || /^https?:\/\/?$/i.test(url)) return match;
    const label = url.replace(/^https?:\/\//, "");
    return keep(`<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`) + trailing;
  });

  return out.replace(/\u0000(\d+)\u0000/g, (_, index) => anchors[Number(index)] || "");
}

function inline(text) {
  return linkify(
    text
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
      .replace(/`([^`]+)`/g, "<em>$1</em>")
  );
}

export function formatMessage(text) {
  const escaped = escapeHtml(text || "").replace(/\r\n/g, "\n");
  const blocks = escaped.split(/\n{2,}/);
  return blocks
    .map((block) => {
      const lines = block.split("\n");
      const bulletLines = lines.filter((line) => /^\s*[-*•]\s+/.test(line));
      if (bulletLines.length && bulletLines.length >= lines.filter((l) => l.trim()).length) {
        const items = bulletLines
          .map((line) => `<li>${inline(line.replace(/^\s*[-*•]\s+/, ""))}</li>`)
          .join("");
        return `<ul>${items}</ul>`;
      }
      return `<p>${inline(lines.join("<br>"))}</p>`;
    })
    .join("");
}

let toastTimer = null;
export function toast(message, isError = false) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = message;
  el.classList.toggle("is-error", Boolean(isError));
  el.classList.add("is-visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("is-visible"), 3400);
}

export function openModal(id) {
  const el = typeof id === "string" ? document.getElementById(id) : id;
  if (!el) return;
  el.classList.add("is-open");
  el.setAttribute("aria-hidden", "false");
  const isTouchMobile =
    typeof window !== "undefined" &&
    Boolean(window.matchMedia?.("(pointer: coarse)")?.matches || window.innerWidth <= 880);
  const focusable = isTouchMobile
    ? el.querySelector("button, [tabindex]:not([tabindex='-1'])")
    : el.querySelector("input, select, textarea, button");
  if (focusable) setTimeout(() => focusable.focus(), 60);
}

export function closeModal(id) {
  const el = typeof id === "string" ? document.getElementById(id) : id;
  if (!el) return;
  el.classList.remove("is-open");
  el.setAttribute("aria-hidden", "true");
}

export function initOverlays() {
  document.querySelectorAll("[data-close-modal]").forEach((node) => {
    node.addEventListener("click", () => closeModal(node.closest(".modal")));
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      document.querySelectorAll(".modal.is-open").forEach((modal) => {
        if (modal.dataset.customEscape === "true") return;
        closeModal(modal);
      });
    }
  });
}

export function round1(value) {
  return Math.round(Number(value) * 10) / 10;
}

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function truncate(value, length = 46) {
  const text = String(value || "");
  return text.length > length ? `${text.slice(0, length - 1)}…` : text;
}

export function imageTag(src, alt, className = "") {
  const initial = escapeHtml((String(alt || "?").trim() || "?").slice(0, 1).toUpperCase());
  const cls = className ? ` ${escapeHtml(className)}` : "";
  if (!src) {
    return `<div class="img-fallback${cls}" aria-hidden="true">${initial}</div>`;
  }
  return `<img class="${escapeHtml(className)}" src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" loading="lazy" data-fallback-letter="${initial}" onerror="var d=document.createElement('div');d.className='img-fallback${cls}';d.setAttribute('aria-hidden','true');d.textContent=this.dataset.fallbackLetter||'?';this.replaceWith(d);" />`;
}
