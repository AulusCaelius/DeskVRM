export const isWindows =
  (typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent || '')) ||
  (typeof window !== 'undefined' && Boolean(window.chrome?.webview));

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
