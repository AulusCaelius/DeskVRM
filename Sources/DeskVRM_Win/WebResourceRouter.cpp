#include "WebResourceRouter.h"
#include "StateStore.h"
#include "UserLibraryManager.h"
#include <cstdio>

using Microsoft::WRL::ComPtr;

void WebResourceRouter::AttachToWebView(ICoreWebView2* webview, ICoreWebView2Environment*) {
    if (!webview) return;

    ComPtr<ICoreWebView2_3> wv3;
    HRESULT hrQi = webview->QueryInterface(IID_PPV_ARGS(&wv3));
    if (FAILED(hrQi) || !wv3) {
        char buf[128]{};
        snprintf(buf, sizeof(buf), "QueryInterface ICoreWebView2_3 failed (HRESULT=0x%08lX)", static_cast<unsigned long>(hrQi));
        StateStore::Instance().Log(buf);
        return;
    }

    std::wstring webDir = StateStore::Instance().ExeDir() + L"\\web";
    std::wstring assetsDir = StateStore::Instance().ExeDir() + L"\\assets";
    std::wstring userDir = UserLibraryManager::Instance().LibraryRoot();

    HRESULT hrApp = wv3->SetVirtualHostNameToFolderMapping(
        L"app.deskvrm.example", webDir.c_str(), COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_ALLOW);
    HRESULT hrUser = wv3->SetVirtualHostNameToFolderMapping(
        L"user.deskvrm.example", userDir.c_str(), COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_ALLOW);
    HRESULT hrAssets = wv3->SetVirtualHostNameToFolderMapping(
        L"assets.deskvrm.example", assetsDir.c_str(), COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_ALLOW);

    if (FAILED(hrApp) || FAILED(hrUser) || FAILED(hrAssets)) {
        char buf[160]{};
        snprintf(buf, sizeof(buf), "SetVirtualHostNameToFolderMapping hr=(0x%08lX, 0x%08lX, 0x%08lX)",
                 static_cast<unsigned long>(hrApp),
                 static_cast<unsigned long>(hrUser),
                 static_cast<unsigned long>(hrAssets));
        StateStore::Instance().Log(buf);
    }
}
