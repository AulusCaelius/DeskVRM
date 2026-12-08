#include "StageWindow.h"
#include "StateStore.h"
#include "UserLibraryManager.h"
#include "WebResourceRouter.h"
#include <dwmapi.h>
#include <nlohmann/json.hpp>
#include <algorithm>
#include <cmath>
#include <filesystem>
#include <cstdio>

namespace fs = std::filesystem;

using json = nlohmann::json;
using Microsoft::WRL::Callback;
using Microsoft::WRL::ComPtr;

static constexpr UINT WM_TRAY_ICON = WM_APP + 101;
static constexpr UINT_PTR TIMER_HIT_POLL = 1;
static constexpr UINT IDM_WARDROBE = 1001;
static constexpr UINT IDM_INTERACT = 1002;
static constexpr UINT IDM_ONTOP = 1003;
static constexpr UINT IDM_LOCK = 1004;
static constexpr UINT IDM_RESET = 1005;
static constexpr UINT IDM_TOGGLE_VIS = 1006;
static constexpr UINT IDM_QUIT = 1007;

bool StageWindow::Create(HINSTANCE hInst) {
    WNDCLASSEXW wc{};
    wc.cbSize = sizeof(wc);
    wc.lpfnWndProc = WndProc;
    wc.hInstance = hInst;
    wc.lpszClassName = L"DeskVRMStageWindow";
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    RegisterClassExW(&wc);

    const auto& s = StateStore::Instance().Settings();
    int w = s.windowW, h = s.windowH;
    int x = s.windowX, y = s.windowY;
    if (x < 0 || y < 0) {
        RECT work{};
        SystemParametersInfoW(SPI_GETWORKAREA, 0, &work, 0);
        x = work.right - w - 36;
        y = work.bottom - h - 24;
    }

    DWORD exStyle = WS_EX_TOOLWINDOW | WS_EX_LAYERED | WS_EX_TRANSPARENT | (s.alwaysOnTop ? WS_EX_TOPMOST : 0);
    hwnd_ = CreateWindowExW(exStyle, wc.lpszClassName, L"DeskVRM", WS_POPUP | WS_CLIPCHILDREN,
                            x, y, w, h, nullptr, nullptr, hInst, this);
    if (!hwnd_) return false;

    SetLayeredWindowAttributes(hwnd_, 0, 255, LWA_ALPHA);
    MARGINS m{-1, -1, -1, -1};
    DwmExtendFrameIntoClientArea(hwnd_, &m);
    DragAcceptFiles(hwnd_, TRUE);
    SetupTrayIcon();
    InitWebView();
    SetTimer(hwnd_, TIMER_HIT_POLL, 30, nullptr);
    return true;
}

void StageWindow::SetupTrayIcon() {
    nid_.cbSize = sizeof(nid_);
    nid_.hWnd = hwnd_;
    nid_.uID = 1;
    nid_.uFlags = NIF_ICON | NIF_MESSAGE | NIF_TIP;
    nid_.uCallbackMessage = WM_TRAY_ICON;
    nid_.hIcon = LoadIconW(nullptr, IDI_APPLICATION);
    wcscpy_s(nid_.szTip, L"DeskVRM");
    Shell_NotifyIconW(NIM_ADD, &nid_);
}

void StageWindow::RemoveTrayIcon() {
    if (nid_.hWnd) Shell_NotifyIconW(NIM_DELETE, &nid_);
}

void StageWindow::Show() {
    ShowWindow(hwnd_, SW_SHOWNOACTIVATE);
    if (controller_) {
        controller_->put_IsVisible(TRUE);
        RECT rc{};
        GetClientRect(hwnd_, &rc);
        controller_->put_Bounds(rc);
    }
}
void StageWindow::Hide() {
    if (controller_) controller_->put_IsVisible(FALSE);
    ShowWindow(hwnd_, SW_HIDE);
}
bool StageWindow::IsVisible() const { return IsWindowVisible(hwnd_) != FALSE; }
void StageWindow::ToggleVisibility() { IsVisible() ? Hide() : Show(); }

void StageWindow::ApplyAlwaysOnTop() {
    bool onTop = StateStore::Instance().Settings().alwaysOnTop;
    SetWindowPos(hwnd_, onTop ? HWND_TOPMOST : HWND_NOTOPMOST, 0, 0, 0, 0,
                 SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
}

void StageWindow::UpdateMouseIgnoreState() {
    bool lock = StateStore::Instance().Settings().clickThroughLocked;
    bool transparent = lock || (!isDragging_ && !isRotating_ && !isModelHit_);
    LONG_PTR ex = GetWindowLongPtrW(hwnd_, GWL_EXSTYLE);
    if (transparent) ex |= WS_EX_TRANSPARENT;
    else ex &= ~WS_EX_TRANSPARENT;
    SetWindowLongPtrW(hwnd_, GWL_EXSTYLE, ex);
}

void StageWindow::InitWebView() {
    std::wstring userData = StateStore::Instance().AppDataDir() + L"\\WebView2_Stage";
    std::error_code ec;
    fs::create_directories(userData, ec);

    auto logErr = [](const char* stage, HRESULT hr) {
        char buf[160]{};
        snprintf(buf, sizeof(buf), "StageWindow WebView2 failed at %s (HRESULT=0x%08lX)", stage, static_cast<unsigned long>(hr));
        StateStore::Instance().Log(buf);
    };

    HRESULT hrEnv = CreateCoreWebView2EnvironmentWithOptions(
        nullptr, userData.c_str(), nullptr,
        Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
            [this, logErr](HRESULT res, ICoreWebView2Environment* env) -> HRESULT {
                if (FAILED(res) || !env) {
                    logErr("EnvironmentCompleted", res);
                    return res;
                }
                ComPtr<ICoreWebView2Environment> envPtr = env;
                HRESULT hrCtrl = env->CreateCoreWebView2Controller(
                    hwnd_,
                    Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
                        [this, envPtr, logErr](HRESULT res2, ICoreWebView2Controller* ctrl) -> HRESULT {
                            if (FAILED(res2) || !ctrl) {
                                logErr("ControllerCompleted", res2);
                                return res2;
                            }
                            controller_ = ctrl;
                            controller_->get_CoreWebView2(&webview_);

                            ComPtr<ICoreWebView2Controller2> ctrl2;
                            if (SUCCEEDED(controller_.As(&ctrl2))) {
                                ctrl2->put_DefaultBackgroundColor({0, 0, 0, 0});
                            }

                            RECT rc{};
                            GetClientRect(hwnd_, &rc);
                            controller_->put_Bounds(rc);
                            controller_->put_IsVisible(IsWindowVisible(hwnd_) ? TRUE : FALSE);

                            std::wstring langScript = L"window.__DESKVRM_LANG = '" +
                                StateStore::Utf8ToWide(StateStore::Instance().LanguageCode()) + L"';";
                            webview_->AddScriptToExecuteOnDocumentCreated(langScript.c_str(), nullptr);

                            WebResourceRouter::AttachToWebView(webview_.Get(), envPtr.Get());

                            EventRegistrationToken navTok{};
                            webview_->add_NavigationCompleted(
                                Callback<ICoreWebView2NavigationCompletedEventHandler>(
                                    [this](ICoreWebView2*, ICoreWebView2NavigationCompletedEventArgs* navArgs) -> HRESULT {
                                        BOOL ok = FALSE;
                                        COREWEBVIEW2_WEB_ERROR_STATUS status = COREWEBVIEW2_WEB_ERROR_STATUS_UNKNOWN;
                                        navArgs->get_IsSuccess(&ok);
                                        navArgs->get_WebErrorStatus(&status);
                                        char buf[128]{};
                                        snprintf(buf, sizeof(buf), "Stage NavigationCompleted ok=%d status=%d", ok ? 1 : 0, (int)status);
                                        StateStore::Instance().Log(buf);
                                        if (controller_ && IsWindowVisible(hwnd_)) {
                                            controller_->put_IsVisible(TRUE);
                                            RECT rc{};
                                            GetClientRect(hwnd_, &rc);
                                            controller_->put_Bounds(rc);
                                        }
                                        return S_OK;
                                    }).Get(),
                                &navTok);

                            EventRegistrationToken msgTok{};
                            webview_->add_WebMessageReceived(
                                Callback<ICoreWebView2WebMessageReceivedEventHandler>(
                                    [this](ICoreWebView2*, ICoreWebView2WebMessageReceivedEventArgs* args) -> HRESULT {
                                        LPWSTR raw = nullptr;
                                        args->get_WebMessageAsJson(&raw);
                                        std::string s = StateStore::WideToUtf8(raw ? raw : L"");
                                        CoTaskMemFree(raw);
                                        try {
                                            json body = json::parse(s);
                                            std::string type = body.value("type", "");
                                            if (type == "ready") {
                                                webReady_ = true;
                                                const auto& st = StateStore::Instance().Settings();
                                                json boot = {{"charCode", st.charCode}, {"outfitId", st.outfitId}, {"modelYaw", st.modelYaw}};
                                                CallJS("window.__stageBootstrap", boot.dump());
                                            } else if (type == "hitState") {
                                                isModelHit_ = body.value("hit", false);
                                                UpdateMouseIgnoreState();
                                            } else if (type == "beginDrag") {
                                                isDragging_ = true;
                                                UpdateMouseIgnoreState();
                                                GetCursorPos(&dragStartMouse_);
                                                RECT wr{};
                                                GetWindowRect(hwnd_, &wr);
                                                dragStartWin_ = {wr.left, wr.top};
                                                lastDragMouse_ = dragStartMouse_;
                                                lastImpulseTick_ = GetTickCount64();
                                            } else if (type == "endDrag") {
                                                isDragging_ = false;
                                                UpdateMouseIgnoreState();
                                                RECT wr{};
                                                GetWindowRect(hwnd_, &wr);
                                                auto& st = StateStore::Instance().MutableSettings();
                                                st.windowX = wr.left;
                                                st.windowY = wr.top;
                                                StateStore::Instance().Save();
                                            } else if (type == "rotateState") {
                                                if (body.contains("active")) {
                                                    isRotating_ = body.value("active", false);
                                                    UpdateMouseIgnoreState();
                                                }
                                                if (body.contains("yaw")) {
                                                    StateStore::Instance().MutableSettings().modelYaw = body.value("yaw", 0.0);
                                                    StateStore::Instance().Save();
                                                }
                                            } else if (type == "zoom") {
                                                double dy = body.value("deltaY", 0.0);
                                                dy = std::max(-60.0, std::min(60.0, dy));
                                                double factor = std::exp(-dy * 0.0022);
                                                RECT wr{};
                                                GetWindowRect(hwnd_, &wr);
                                                int oldW = wr.right - wr.left;
                                                int newW = std::max(220, std::min(760, (int)std::lround(oldW * factor)));
                                                int newH = (int)std::lround(newW / (380.0 / 520.0));
                                                int newX = (wr.left + wr.right) / 2 - newW / 2;
                                                int newY = wr.bottom - newH;
                                                SetWindowPos(hwnd_, nullptr, newX, newY, newW, newH, SWP_NOZORDER | SWP_NOACTIVATE);
                                                auto& st = StateStore::Instance().MutableSettings();
                                                st.windowX = newX; st.windowY = newY; st.windowW = newW; st.windowH = newH;
                                                StateStore::Instance().Save();
                                            } else if (type == "contextMenu") {
                                                if (!StateStore::Instance().Settings().clickThroughLocked) {
                                                    POINT pt{};
                                                    GetCursorPos(&pt);
                                                    ShowContextMenu(pt);
                                                }
                                            } else if (type == "activeModelChanged") {
                                                auto& st = StateStore::Instance().MutableSettings();
                                                st.charCode = body.value("charCode", "");
                                                st.outfitId = body.value("outfitId", "");
                                                StateStore::Instance().Save();
                                            } else if (type == "thumbnailCaptured") {
                                                std::string cc = body.value("charCode", "");
                                                std::string du = body.value("dataUrl", "");
                                                if (UserLibraryManager::Instance().SaveThumbnailDataURL(du, cc)) {
                                                    if (onCatalogChanged) onCatalogChanged();
                                                }
                                            }
                                        } catch (...) {}
                                        return S_OK;
                                    }).Get(),
                                &msgTok);

                            webview_->Navigate(L"https://app.deskvrm.example/stage.html");
                            return S_OK;
                        }).Get());
                if (FAILED(hrCtrl)) logErr("CreateController", hrCtrl);
                return S_OK;
            }).Get());
    if (FAILED(hrEnv)) logErr("CreateEnvironment", hrEnv);
}

void StageWindow::CallJS(const std::string& fn, const std::string& jsonPayload) {
    if (!webview_ || !webReady_) return;
    std::string js = fn + " && " + fn + "(" + jsonPayload + ");";
    webview_->ExecuteScript(StateStore::Utf8ToWide(js).c_str(), nullptr);
}

void StageWindow::SwitchCharacter(const std::string& charCode, const std::string& outfitId) {
    auto& st = StateStore::Instance().MutableSettings();
    st.charCode = charCode;
    st.outfitId = outfitId;
    StateStore::Instance().Save();
    CallJS("window.__stageSwitchCharacter", json({{"charCode", charCode}, {"outfitId", outfitId}}).dump());
}

void StageWindow::ReloadCatalogAndSwitch(const std::string& charCode, const std::string& outfitId) {
    auto& st = StateStore::Instance().MutableSettings();
    if (!charCode.empty()) { st.charCode = charCode; st.outfitId = outfitId; StateStore::Instance().Save(); }
    CallJS("window.__stageReloadCatalog", json({{"charCode", charCode.empty() ? st.charCode : charCode}, {"outfitId", outfitId.empty() ? st.outfitId : outfitId}}).dump());
}

void StageWindow::PreviewMotion(const std::string& bundle, const std::string& kind, const std::string& urlPath, const std::string& mood, const std::string& targetChar) {
    CallJS("window.__stagePreviewMotion", json({{"bundle", bundle}, {"kind", kind}, {"urlPath", urlPath}, {"mood", mood}, {"targetChar", targetChar.empty() ? "cmmn" : targetChar}}).dump());
}

void StageWindow::StopPreviewMotion() {
    if (!webview_ || !webReady_) return;
    webview_->ExecuteScript(L"window.__stageStopPreviewMotion && window.__stageStopPreviewMotion();", nullptr);
}

void StageWindow::TriggerInteract() {
    if (!webview_ || !webReady_) return;
    webview_->ExecuteScript(L"window.__stageInteract && window.__stageInteract();", nullptr);
}

void StageWindow::ResetViewAndSize() {
    StateStore::Instance().MutableSettings().modelYaw = 0.0;
    RECT wr{};
    GetWindowRect(hwnd_, &wr);
    int w = 380, h = 520;
    int newX = (wr.left + wr.right) / 2 - w / 2;
    int newY = wr.bottom - h;
    SetWindowPos(hwnd_, nullptr, newX, newY, w, h, SWP_NOZORDER | SWP_NOACTIVATE);
    auto& st = StateStore::Instance().MutableSettings();
    st.windowX = newX; st.windowY = newY; st.windowW = w; st.windowH = h;
    StateStore::Instance().Save();
    if (webview_ && webReady_) {
        webview_->ExecuteScript(L"window.__stageResetRotation && window.__stageResetRotation();", nullptr);
    }
}

void StageWindow::ShowContextMenu(POINT screenPt) {
    HMENU menu = CreatePopupMenu();
    const auto& st = StateStore::Instance().Settings();
    auto& store = StateStore::Instance();

    AppendMenuW(menu, MF_STRING, IDM_WARDROBE, store.Loc("menu.wardrobe").c_str());
    AppendMenuW(menu, MF_STRING, IDM_INTERACT, store.Loc("menu.interact").c_str());
    AppendMenuW(menu, MF_SEPARATOR, 0, nullptr);
    AppendMenuW(menu, MF_STRING | (st.alwaysOnTop ? MF_CHECKED : 0), IDM_ONTOP, store.Loc("menu.alwaysOnTop").c_str());
    AppendMenuW(menu, MF_STRING | (st.clickThroughLocked ? MF_CHECKED : 0), IDM_LOCK, store.Loc("menu.clickThroughLock").c_str());
    AppendMenuW(menu, MF_STRING, IDM_RESET, store.Loc("menu.resetView").c_str());
    AppendMenuW(menu, MF_STRING, IDM_TOGGLE_VIS, store.Loc(IsVisible() ? "menu.hideStage" : "menu.showStage").c_str());
    AppendMenuW(menu, MF_SEPARATOR, 0, nullptr);
    AppendMenuW(menu, MF_STRING, IDM_QUIT, store.Loc("menu.quit").c_str());

    SetForegroundWindow(hwnd_);
    TrackPopupMenu(menu, TPM_RIGHTBUTTON, screenPt.x, screenPt.y, 0, hwnd_, nullptr);
    DestroyMenu(menu);
}

void StageWindow::OnTimer() {
    if (!IsVisible()) return;
    if (isDragging_) {
        POINT cur{};
        GetCursorPos(&cur);
        int nx = dragStartWin_.x + (cur.x - dragStartMouse_.x);
        int ny = dragStartWin_.y + (cur.y - dragStartMouse_.y);
        SetWindowPos(hwnd_, nullptr, nx, ny, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);

        ULONGLONG now = GetTickCount64();
        double dt = (now - lastImpulseTick_) / 1000.0;
        if (webReady_ && dt >= 0.015) {
            double stepX = (double)(cur.x - lastDragMouse_.x);
            double stepY = (double)(lastDragMouse_.y - cur.y);
            lastDragMouse_ = cur;
            lastImpulseTick_ = now;
            if (std::abs(stepX) > 0.3 || std::abs(stepY) > 0.3) {
                RECT wr{};
                GetWindowRect(hwnd_, &wr);
                double refH = std::max(220.0, (double)(wr.bottom - wr.top));
                double scale = 1.95 / (refH * std::max(dt, 0.016));
                double vx = std::max(-6.0, std::min(6.0, stepX * scale));
                double vy = std::max(-5.0, std::min(5.0, stepY * scale));
                char buf[128]{};
                snprintf(buf, sizeof(buf), "window.__stageWindowImpulse && window.__stageWindowImpulse(%.3f, %.3f);", vx, vy);
                webview_->ExecuteScript(StateStore::Utf8ToWide(buf).c_str(), nullptr);
            }
        }
        return;
    }

    if (StateStore::Instance().Settings().clickThroughLocked || isRotating_) return;

    POINT pt{};
    GetCursorPos(&pt);
    RECT wr{};
    GetWindowRect(hwnd_, &wr);
    bool inside = PtInRect(&wr, pt) != FALSE;
    if (!inside) {
        if (pointerInside_ || isModelHit_) {
            pointerInside_ = false;
            isModelHit_ = false;
            UpdateMouseIgnoreState();
            if (webReady_) webview_->ExecuteScript(L"window.__stagePointerLeave && window.__stagePointerLeave();", nullptr);
        }
        return;
    }

    pointerInside_ = true;
    if (webReady_) {
        int lx = pt.x - wr.left;
        int ly = pt.y - wr.top;
        char buf[128]{};
        snprintf(buf, sizeof(buf), "window.__stageUpdatePointer && window.__stageUpdatePointer(%d, %d);", lx, ly);
        webview_->ExecuteScript(StateStore::Utf8ToWide(buf).c_str(), nullptr);
    }
}

LRESULT CALLBACK StageWindow::WndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
    StageWindow* self = reinterpret_cast<StageWindow*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
    if (msg == WM_NCCREATE) {
        auto* cs = reinterpret_cast<CREATESTRUCTW*>(lParam);
        self = reinterpret_cast<StageWindow*>(cs->lpCreateParams);
        SetWindowLongPtrW(hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(self));
        return DefWindowProcW(hwnd, msg, wParam, lParam);
    }
    if (!self) return DefWindowProcW(hwnd, msg, wParam, lParam);

    switch (msg) {
    case WM_ERASEBKGND:
        if (self->controller_) return 1;
        break;
    case WM_SIZE:
        if (self->controller_) {
            RECT rc{};
            GetClientRect(hwnd, &rc);
            self->controller_->put_Bounds(rc);
        }
        return 0;
    case WM_TIMER:
        if (wParam == TIMER_HIT_POLL) self->OnTimer();
        return 0;
    case WM_TRAY_ICON:
        if (LOWORD(lParam) == WM_RBUTTONUP || LOWORD(lParam) == WM_CONTEXTMENU) {
            POINT pt{};
            GetCursorPos(&pt);
            self->ShowContextMenu(pt);
        } else if (LOWORD(lParam) == WM_LBUTTONDBLCLK) {
            if (self->onOpenLibrary) self->onOpenLibrary();
        }
        return 0;
    case WM_DROPFILES: {
        HDROP hDrop = reinterpret_cast<HDROP>(wParam);
        UINT cnt = DragQueryFileW(hDrop, 0xFFFFFFFF, nullptr, 0);
        std::vector<std::wstring> files;
        for (UINT i = 0; i < cnt; ++i) {
            wchar_t path[MAX_PATH]{};
            if (DragQueryFileW(hDrop, i, path, MAX_PATH)) files.emplace_back(path);
        }
        DragFinish(hDrop);
        if (!files.empty() && self->onDroppedFiles) self->onDroppedFiles(files);
        return 0;
    }
    case WM_COMMAND:
        switch (LOWORD(wParam)) {
        case IDM_WARDROBE: if (self->onOpenLibrary) self->onOpenLibrary(); break;
        case IDM_INTERACT: if (!self->IsVisible()) self->Show(); self->TriggerInteract(); break;
        case IDM_ONTOP: {
            auto& st = StateStore::Instance().MutableSettings();
            st.alwaysOnTop = !st.alwaysOnTop;
            StateStore::Instance().Save();
            self->ApplyAlwaysOnTop();
            break;
        }
        case IDM_LOCK: {
            auto& st = StateStore::Instance().MutableSettings();
            st.clickThroughLocked = !st.clickThroughLocked;
            StateStore::Instance().Save();
            self->UpdateMouseIgnoreState();
            break;
        }
        case IDM_RESET: self->ResetViewAndSize(); break;
        case IDM_TOGGLE_VIS: self->ToggleVisibility(); break;
        case IDM_QUIT: PostQuitMessage(0); break;
        }
        return 0;
    case WM_DESTROY:
        self->RemoveTrayIcon();
        PostQuitMessage(0);
        return 0;
    }
    return DefWindowProcW(hwnd, msg, wParam, lParam);
}
