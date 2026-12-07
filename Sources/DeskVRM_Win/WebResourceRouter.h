#pragma once
#include <WebView2.h>
#include <wrl.h>

class WebResourceRouter {
public:
    static void AttachToWebView(ICoreWebView2* webview);
};
