#pragma once
#include <windows.h>
#include <objbase.h>
#include <shellapi.h>
#include <WebView2.h>
#include <wrl.h>
#include <functional>
#include <string>
#include <vector>

class StageWindow {
public:
    bool Create(HINSTANCE hInst);
    void Show();
    void Hide();
    void ToggleVisibility();
    bool IsVisible() const;

    void ApplyAlwaysOnTop();
    void UpdateMouseIgnoreState();
    void SwitchCharacter(const std::string& charCode, const std::string& outfitId);
    void ReloadCatalogAndSwitch(const std::string& charCode, const std::string& outfitId);
    void PreviewMotion(const std::string& bundle, const std::string& kind, const std::string& urlPath, const std::string& mood, const std::string& targetChar = "cmmn");
    void StopPreviewMotion();
    void TriggerInteract();
    void ResetViewAndSize();

    std::function<void()> onOpenLibrary;
    std::function<void(const std::vector<std::wstring>&)> onDroppedFiles;
    std::function<void()> onCatalogChanged;

private:
    static LRESULT CALLBACK WndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam);
    void InitWebView();
    void CallJS(const std::string& fn, const std::string& jsonPayload);
    void ShowContextMenu(POINT screenPt);
    void SetupTrayIcon();
    void RemoveTrayIcon();
    void OnTimer();

    HWND hwnd_ = nullptr;
    NOTIFYICONDATAW nid_{};
    Microsoft::WRL::ComPtr<ICoreWebView2Controller> controller_;
    Microsoft::WRL::ComPtr<ICoreWebView2> webview_;

    bool webReady_ = false;
    bool isModelHit_ = false;
    bool isDragging_ = false;
    bool isRotating_ = false;
    bool pointerInside_ = false;
    POINT dragStartMouse_{};
    POINT dragStartWin_{};
    POINT lastDragMouse_{};
    ULONGLONG lastImpulseTick_ = 0;
};
