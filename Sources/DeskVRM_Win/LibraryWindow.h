#pragma once
#include <windows.h>
#include <objbase.h>
#include <WebView2.h>
#include <wrl.h>
#include <functional>
#include <string>
#include <vector>

class LibraryWindow {
public:
    bool Create(HINSTANCE hInst);
    void ShowAndFocus();
    void SyncSelection();
    void ReloadCatalog(const std::string& charCode = "", const std::string& outfitId = "");

    std::function<void(const std::string&, const std::string&)> onSelectCharacter;
    std::function<void(const std::vector<std::wstring>&, const std::string&, const std::string&)> onImportFiles;
    std::function<void(const std::vector<std::wstring>&, const std::string&, const std::string&)> onImportMotionFiles;
    std::function<void(const std::string&, const std::string&, const std::string&, const std::string&, const std::string&)> onPreviewMotion;
    std::function<void()> onStopPreviewMotion;
    std::function<void(const std::string&, const std::string&)> onLibraryMutated;

private:
    static LRESULT CALLBACK WndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam);
    void InitWebView();
    void OpenFileDialog(bool isMotion, const std::string& motionKind, const std::string& targetChar);
    bool ConfirmAlert(const std::string& titleKey, const std::string& msgKey);
    void SyncStageAfterMutation(const std::string& deletedChar, const std::string& deletedOutfit);

    HWND hwnd_ = nullptr;
    Microsoft::WRL::ComPtr<ICoreWebView2Controller> controller_;
    Microsoft::WRL::ComPtr<ICoreWebView2> webview_;
    bool webReady_ = false;
    std::string dropTargetChar_ = "cmmn";
    std::string dropMotionKind_ = "motion";
};
