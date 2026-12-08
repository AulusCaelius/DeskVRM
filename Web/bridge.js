export const isWindows =
  (typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent || '')) ||
  (typeof window !== 'undefined' && Boolean(window.chrome?.webview));

export function catalogUrl() {
  return isWindows
    ? `https://user.deskvrm.example/merged_catalog.json?t=${Date.now()}`
    : '/api/catalog.json';
}

export function assetUrl(urlPath) {
  const clean = String(urlPath || '').replace(/^\/+/, '');
  if (isWindows) {
    if (clean.startsWith('user/')) {
      return 'https://user.deskvrm.example/' + clean.slice(5);
    }
    if (clean.startsWith('assets/')) {
      return 'https://assets.deskvrm.example/' + clean.slice(7);
    }
  }
  return '/' + clean;
}

export function postNativeMessage(channel, payload) {
  try {
    if (window.webkit?.messageHandlers?.[channel]) {
      window.webkit.messageHandlers[channel].postMessage(payload);
      return;
    }
    if (window.chrome?.webview) {
      window.chrome.webview.postMessage({ __channel: channel, ...payload });
    }
  } catch (_) {}
}
