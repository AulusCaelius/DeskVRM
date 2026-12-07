#pragma once
#include <windows.h>
#include <objbase.h>
#include <WebView2.h>
#include <wrl.h>

class WebResourceRouter {
public:
    static void AttachToWebView(ICoreWebView2* webview, ICoreWebView2Environment* env);
};
