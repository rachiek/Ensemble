(function () {
  "use strict";
  if (typeof window === "undefined") return;
  if (window.__ensembleErrorMonitorInstalled) return;
  window.__ensembleErrorMonitorInstalled = true;

  var ENDPOINT = "/api/client-error";
  var MAX_REPORTS = 3;
  var EXT_RE = /(?:chrome|moz|safari|safari-web)-extension:\/\//i;
  var RESIZE_OBSERVER_RE = /ResizeObserver loop/i;
  var BARE_SCRIPT_ERROR_RE = /^script error\.?$/i;
  var ABORT_RE = /\bAbortError\b/i;

  var seen = Object.create(null);
  var sentCount = 0;

  function cleanUrl(raw) {
    if (!raw) return "";
    try {
      var str = String(raw).trim();
      if (!str) return "";
      var parsed = new URL(str, window.location.origin);
      return (parsed.origin + parsed.pathname).slice(0, 200);
    } catch (_) {
      return String(raw).split("?")[0].split("#")[0].slice(0, 200);
    }
  }

  function shouldIgnore(name, message, filename, stack) {
    if (!message) return true;
    if (BARE_SCRIPT_ERROR_RE.test(message) && !filename && !stack) return true;
    if (RESIZE_OBSERVER_RE.test(message)) return true;
    if (name === "AbortError" || ABORT_RE.test(message)) return true;
    if (EXT_RE.test(filename) || EXT_RE.test(stack) || EXT_RE.test(message)) {
      return true;
    }
    return false;
  }

  function report(info) {
    try {
      if (sentCount >= MAX_REPORTS) return;
      var name = String((info && info.error_name) || "Error").trim().slice(0, 80) || "Error";
      var message = String((info && info.message) || "").trim().slice(0, 300);
      var rawFilename = String((info && info.filename) || "").trim();
      var stack = String((info && info.stack) || "").trim().slice(0, 1200);
      if (shouldIgnore(name, message, rawFilename, stack)) return;

      var filename = cleanUrl(rawFilename);
      var lineno = Number(info && info.lineno);
      var colno = Number(info && info.colno);
      var safeLine = Number.isFinite(lineno) && lineno > 0 ? Math.trunc(lineno) : 0;
      var safeCol = Number.isFinite(colno) && colno > 0 ? Math.trunc(colno) : 0;

      var key = message.slice(0, 120) + "|" + filename.slice(0, 120) + "|" + safeLine;
      if (seen[key]) return;
      seen[key] = true;
      sentCount += 1;

      var route = "/";
      try {
        route = String((window.location && window.location.pathname) || "/").slice(0, 160);
      } catch (_) {}

      var body = JSON.stringify({
        error_name: name,
        message: message,
        stack: stack,
        filename: filename,
        lineno: safeLine || undefined,
        colno: safeCol || undefined,
        route: route,
      });

      if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
        try {
          var blob = new Blob([body], { type: "application/json" });
          if (navigator.sendBeacon(ENDPOINT, blob)) return;
        } catch (_) {}
      }

      if (typeof fetch === "function") {
        fetch(ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: body,
          keepalive: true,
          credentials: "same-origin",
        }).catch(function () {});
      }
    } catch (_) {
      // Never throw a secondary error from the monitor itself.
    }
  }

  window.addEventListener("error", function (event) {
    try {
      var err = event && event.error;
      report({
        error_name: (err && err.name) || "Error",
        message: (err && err.message) || (event && event.message) || "",
        stack: (err && err.stack) || "",
        filename: (event && event.filename) || "",
        lineno: event && event.lineno,
        colno: event && event.colno,
      });
    } catch (_) {}
  });

  window.addEventListener("unhandledrejection", function (event) {
    try {
      var reason = event && event.reason;
      var name = "UnhandledRejection";
      var message = "";
      var stack = "";
      if (reason && typeof reason === "object") {
        name = reason.name || name;
        message = reason.message || String(reason);
        stack = reason.stack || "";
      } else if (reason !== undefined && reason !== null) {
        message = String(reason);
      }
      report({
        error_name: name,
        message: message,
        stack: stack,
      });
    } catch (_) {}
  });
})();
