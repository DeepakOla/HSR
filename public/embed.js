/* global document, URL, window */
(function () {
  var scriptEl = document.currentScript;
  if (!scriptEl) return;

  var stationId = scriptEl.getAttribute('data-hsr-station') || '';
  if (!stationId) return;

  var FALLBACK_ORIGIN = 'https://hsrcng.app';
  var resolveSafeHttpOrigin = function (candidate, fallback, allowRelative) {
    if (!candidate) return fallback;
    try {
      var trimmed = String(candidate).trim();
      if (!allowRelative && !/^https?:\/\//i.test(trimmed)) {
        return fallback;
      }
      var parsed = allowRelative
        ? new URL(trimmed, window.location.origin)
        : new URL(trimmed);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.origin;
      }
    } catch {
      // Ignore malformed or relative origin overrides and fall back safely
    }
    return fallback;
  };
  var scriptOrigin = resolveSafeHttpOrigin(scriptEl.src, FALLBACK_ORIGIN, true);
  var rawBaseUrl = scriptEl.getAttribute('data-hsr-origin');
  var baseUrl = rawBaseUrl ? resolveSafeHttpOrigin(rawBaseUrl, FALLBACK_ORIGIN, false) : scriptOrigin;
  var buildSafeUrl = function (path) {
    try {
      var target = new URL(path, baseUrl);
      if (target.protocol === 'https:' || target.protocol === 'http:') {
        return target.href;
      }
    } catch {
      // Fall back to canonical https origin below
    }
    return FALLBACK_ORIGIN + path;
  };
  var containerId = scriptEl.getAttribute('data-hsr-target') || '';
  var host = containerId ? document.getElementById(containerId) : document.createElement('div');
  if (!host) return;
  if (!containerId && scriptEl.parentNode) {
    scriptEl.parentNode.insertBefore(host, scriptEl.nextSibling);
  }

  // Use the same first-party checkout, keeping owner and driver data off partner pages.
  if (!/^[a-z0-9-]+$/.test(stationId)) return;
  var link = document.createElement('a');
  link.href = buildSafeUrl('/book/' + encodeURIComponent(stationId) + '/');
  link.textContent = 'Book a testing slot';
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.style.cssText = 'display:inline-block;padding:14px 20px;background:#047857;color:white;border-radius:8px;font:600 16px system-ui';
  host.replaceChildren(link);
})();
