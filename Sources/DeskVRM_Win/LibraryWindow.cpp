#include "LibraryWindow.h"
#include "StateStore.h"
#include "UserLibraryManager.h"
#include "WebResourceRouter.h"
#include <commdlg.h>
#include <shellapi.h>
#include <nlohmann/json.hpp>
#include <filesystem>
#include <cstdio>

namespace fs = std::filesystem;

using json = nlohmann::json;
using Microsoft::WRL::Callback;
using Microsoft::WRL::ComPtr;

bool LibraryWindow::Create(HINSTANCE hInst) {
    WNDCLASSEXW wc{};
    wc.cbSize = sizeof(wc);
    wc.lpfnWndProc = WndProc;
    wc.hInstance = hInst;
    wc.lpszClassName = L"DeskVRMLibraryWindow";
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.hbrBackground = CreateSolidBrush(RGB(24, 26, 34));
    RegisterClassExW(&wc);

    std::wstring title = StateStore::Instance().Loc("window.libraryTitle");
    hwnd_ = CreateWindowExW(0, wc.lpszClassName, title.c_str(),
                            WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN, CW_USEDEFAULT, CW_USEDEFAULT, 680, 560,
                            nullptr, nullptr, hInst, this);
    if (!hwnd_) return false;
    DragAcceptFiles(hwnd_, TRUE);
    InitWebView();
    return true;
}

void LibraryWindow::ShowAndFocus() {
    SyncSelection();
    ShowWindow(hwnd_, SW_SHOW);
    SetForegroundWindow(hwnd_);
    if (controller_) {
        controller_->put_IsVisible(TRUE);
        RECT rc{};
        GetClientRect(hwnd_, &rc);
        controller_->put_Bounds(rc);
    }
}

void LibraryWindow::SyncSelection() {
    if (!webview_ || !webReady_) return;
    const auto& st = StateStore::Instance().Settings();
    std::string js = "window.__librarySyncSelection && window.__librarySyncSelection(" +
        json({{"charCode", st.charCode}, {"outfitId", st.outfitId}}).dump() + ");";
    webview_->ExecuteScript(StateStore::Utf8ToWide(js).c_str(), nullptr);
}

void LibraryWindow::ReloadCatalog(const std::string& charCode, const std::string& outfitId) {
    if (!webview_ || !webReady_) return;
    const auto& st = StateStore::Instance().Settings();
    std::string js = "window.__libraryReloadCatalog && window.__libraryReloadCatalog(" +
        json({{"charCode", charCode.empty() ? st.charCode : charCode},
              {"outfitId", outfitId.empty() ? st.outfitId : outfitId}}).dump() + ");";
    webview_->ExecuteScript(StateStore::Utf8ToWide(js).c_str(), nullptr);
}

bool LibraryWindow::ConfirmAlert(const std::string& titleKey, const std::string& msgKey) {
    auto& store = StateStore::Instance();
    int res = MessageBoxW(hwnd_, store.Loc(msgKey).c_str(), store.Loc(titleKey).c_str(), MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2);
    return res == IDYES;
}

void LibraryWindow::SyncStageAfterMutation(const std::string& deletedChar, const std::string& deletedOutfit) {
    auto& st = StateStore::Instance().MutableSettings();
    bool needSwitch = false;
    if (!deletedChar.empty() && st.charCode == deletedChar) {
        if (deletedOutfit.empty() || st.outfitId == deletedOutfit) needSwitch = true;
    }
    if (!UserLibraryManager::Instance().ContainsCharacter(st.charCode, st.outfitId)) {
        needSwitch = true;
    }
    std::string nextChar, nextOutfit;
    if (needSwitch) {
        auto first = UserLibraryManager::Instance().FirstAvailableCharacter();
        nextChar = first.first;
        nextOutfit = first.second;
        st.charCode = nextChar;
        st.outfitId = nextOutfit;
        StateStore::Instance().Save();
    }
    ReloadCatalog(nextChar, nextOutfit);
    if (onLibraryMutated) onLibraryMutated(needSwitch ? nextChar : "__RELOAD_ONLY__", nextOutfit);
}

void LibraryWindow::OpenFileDialog(bool isMotion, const std::string& motionKind, const std::string& targetChar) {
    wchar_t buf[8192]{};
    OPENFILENAMEW ofn{};
    ofn.lStructSize = sizeof(ofn);
    ofn.hwndOwner = hwnd_;
    ofn.lpstrFile = buf;
    ofn.nMaxFile = sizeof(buf) / sizeof(wchar_t);
    ofn.lpstrFilter = isMotion
        ? L"Motion Files (*.vrma;*.glb)\0*.vrma;*.glb\0All Files\0*.*\0"
        : L"3D Avatar Files (*.vrm;*.glb;*.vrmpack)\0*.vrm;*.glb;*.vrmpack\0All Files\0*.*\0";
    ofn.Flags = OFN_EXPLORER | OFN_ALLOWMULTISELECT | OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST;
    if (!GetOpenFileNameW(&ofn)) return;

    std::vector<std::wstring> files;
    std::wstring dir(buf);
    wchar_t* p = buf + dir.size() + 1;
    if (*p == L'\0') {
        files.push_back(dir);
    } else {
        while (*p) {
            std::wstring fn(p);
            files.push_back(dir + L"\\" + fn);
            p += fn.size() + 1;
        }
    }
    if (files.empty()) return;
    if (isMotion) {
        if (onImportMotionFiles) onImportMotionFiles(files, motionKind, targetChar.empty() ? "cmmn" : targetChar);
    } else {
        if (onImportFiles) onImportFiles(files, dropMotionKind_, dropTargetChar_);
    }
}

void LibraryWindow::InitWebView() {
    std::wstring userData = StateStore::Instance().AppDataDir() + L"\\WebView2_Library";
    std::error_code ec;
    fs::create_directories(userData, ec);

    auto reportErr = [this](const char* stage, HRESULT hr) {
        char buf[160]{};
        snprintf(buf, sizeof(buf), "LibraryWindow WebView2 failed at %s (HRESULT=0x%08lX)", stage, static_cast<unsigned long>(hr));
        StateStore::Instance().Log(buf);
        std::wstring msg = StateStore::Utf8ToWide(buf) + L"\n\nPlease ensure Microsoft Edge WebView2 Runtime is installed.";
        MessageBoxW(hwnd_, msg.c_str(), L"DeskVRM", MB_OK | MB_ICONERROR);
    };

    HRESULT hrEnv = CreateCoreWebView2EnvironmentWithOptions(
        nullptr, userData.c_str(), nullptr,
        Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
            [this, reportErr](HRESULT res, ICoreWebView2Environment* env) -> HRESULT {
                if (FAILED(res) || !env) {
                    reportErr("EnvironmentCompleted", res);
                    return res;
                }
                ComPtr<ICoreWebView2Environment> envPtr = env;
                HRESULT hrCtrl = env->CreateCoreWebView2Controller(
                    hwnd_,
                    Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
                        [this, envPtr, reportErr](HRESULT res2, ICoreWebView2Controller* ctrl) -> HRESULT {
                            if (FAILED(res2) || !ctrl) {
                                reportErr("ControllerCompleted", res2);
                                return res2;
                            }
                            controller_ = ctrl;
                            controller_->get_CoreWebView2(&webview_);

                            ComPtr<ICoreWebView2Controller2> ctrl2;
                            if (SUCCEEDED(controller_.As(&ctrl2))) {
                                ctrl2->put_DefaultBackgroundColor({255, 24, 26, 34});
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
                                        snprintf(buf, sizeof(buf), "Library NavigationCompleted ok=%d status=%d", ok ? 1 : 0, (int)status);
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
                                                SyncSelection();
                                            } else if (type == "beginWindowDrag") {
                                                ReleaseCapture();
                                                SendMessageW(hwnd_, WM_NCLBUTTONDOWN, HTCAPTION, 0);
                                            } else if (type == "select") {
                                                if (onSelectCharacter) {
                                                    onSelectCharacter(body.value("charCode", ""), body.value("outfitId", ""));
                                                }
                                            } else if (type == "setDropContext") {
                                                std::string tc = body.value("targetChar", "cmmn");
                                                std::string mk = body.value("motionKind", "motion");
                                                dropTargetChar_ = tc.empty() ? "cmmn" : tc;
                                                dropMotionKind_ = (mk == "idle") ? "idle" : "motion";
                                            } else if (type == "importDialog") {
                                                OpenFileDialog(false, dropMotionKind_, dropTargetChar_);
                                            } else if (type == "importMotionDialog") {
                                                std::string mk = body.value("kind", "motion");
                                                std::string tc = body.value("targetChar", "cmmn");
                                                OpenFileDialog(true, mk, tc.empty() ? "cmmn" : tc);
                                            } else if (type == "previewMotion") {
                                                if (onPreviewMotion) {
                                                    onPreviewMotion(body.value("bundle", ""), body.value("kind", "motion"),
                                                                    body.value("urlPath", ""), body.value("mood", "friendly"),
                                                                    body.value("targetChar", "cmmn"));
                                                }
                                            } else if (type == "stopPreviewMotion") {
                                                if (onStopPreviewMotion) onStopPreviewMotion();
                                            } else if (type == "renameChar") {
                                                std::string cc = body.value("charCode", "");
                                                if (UserLibraryManager::Instance().RenameCharacter(cc, body.value("name", ""))) {
                                                    ReloadCatalog(cc, "");
                                                }
                                            } else if (type == "deleteChar") {
                                                std::string cc = body.value("charCode", "");
                                                if (ConfirmAlert("alert.deleteTitle", "alert.deleteMessage")) {
                                                    if (UserLibraryManager::Instance().RemoveOrHideCharacter(cc)) {
                                                        SyncStageAfterMutation(cc, "");
                                                    }
                                                }
                                            } else if (type == "deleteOutfit") {
                                                std::string cc = body.value("charCode", "");
                                                std::string oid = body.value("outfitId", "");
                                                if (ConfirmAlert("alert.deleteOutfitTitle", "alert.deleteOutfitMessage")) {
                                                    if (UserLibraryManager::Instance().RemoveOrHideOutfit(oid, cc)) {
                                                        SyncStageAfterMutation(cc, oid);
                                                    }
                                                }
                                            } else if (type == "deleteMotions") {
                                                std::vector<std::string> bundles;
                                                for (const auto& b : body.value("bundles", json::array())) {
                                                    if (b.is_string()) bundles.push_back(b.get<std::string>());
                                                }
                                                if (!bundles.empty() && ConfirmAlert("alert.deleteMotionTitle", "alert.deleteMotionMessage")) {
                                                    if (UserLibraryManager::Instance().RemoveOrHideMotions(bundles, body.value("kind", "motion"))) {
                                                        SyncStageAfterMutation("", "");
                                                    }
                                                }
                                            } else if (type == "restoreHidden") {
                                                if (ConfirmAlert("alert.restoreTitle", "alert.restoreMessage")) {
                                                    if (UserLibraryManager::Instance().RestoreHiddenBuiltIns()) {
                                                        SyncStageAfterMutation("", "");
                                                    }
                                                }
                                            }
                                        } catch (...) {}
                                        return S_OK;
                                    }).Get(),
                                &msgTok);

                            webview_->Navigate(L"https://app.deskvrm.example/library.html");
                            return S_OK;
                        }).Get());
                if (FAILED(hrCtrl)) reportErr("CreateController", hrCtrl);
                return S_OK;
            }).Get());
    if (FAILED(hrEnv)) reportErr("CreateEnvironment", hrEnv);
}

LRESULT CALLBACK LibraryWindow::WndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
    LibraryWindow* self = reinterpret_cast<LibraryWindow*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
    if (msg == WM_NCCREATE) {
        auto* cs = reinterpret_cast<CREATESTRUCTW*>(lParam);
        self = reinterpret_cast<LibraryWindow*>(cs->lpCreateParams);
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
    case WM_DROPFILES: {
        HDROP hDrop = reinterpret_cast<HDROP>(wParam);
        UINT cnt = DragQueryFileW(hDrop, 0xFFFFFFFF, nullptr, 0);
        std::vector<std::wstring> files;
        for (UINT i = 0; i < cnt; ++i) {
            wchar_t path[MAX_PATH]{};
            if (DragQueryFileW(hDrop, i, path, MAX_PATH)) files.emplace_back(path);
        }
        DragFinish(hDrop);
        if (!files.empty() && self->onImportFiles) self->onImportFiles(files, self->dropMotionKind_, self->dropTargetChar_);
        return 0;
    }
    case WM_CLOSE:
        if (self->onStopPreviewMotion) self->onStopPreviewMotion();
        if (self->webview_ && self->webReady_) {
            self->webview_->ExecuteScript(L"window.__libraryClearPreviewState && window.__libraryClearPreviewState();", nullptr);
        }
        if (UserLibraryManager::Instance().FirstAvailableCharacter().first.empty()) {
            PostQuitMessage(0);
            return 0;
        }
        if (self->controller_) self->controller_->put_IsVisible(FALSE);
        ShowWindow(hwnd, SW_HIDE);
        return 0;
    }
    return DefWindowProcW(hwnd, msg, wParam, lParam);
}
