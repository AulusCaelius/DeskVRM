#include <windows.h>
#include <objbase.h>
#include <filesystem>
#include "StateStore.h"
#include "UserLibraryManager.h"
#include "StageWindow.h"
#include "LibraryWindow.h"

int WINAPI wWinMain(HINSTANCE hInst, HINSTANCE, PWSTR, int) {
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);

    StateStore::Instance().Initialize();

    std::filesystem::path webEntry = std::filesystem::path(StateStore::Instance().ExeDir()) / L"web" / L"library.html";
    if (!std::filesystem::exists(webEntry)) {
        StateStore::Instance().Log("Missing web/library.html next to DeskVRM.exe");
        MessageBoxW(nullptr,
            L"DeskVRM resources (web/library.html) were not found.\n\nPlease extract the entire DeskVRM-win64.zip archive to a folder before running DeskVRM.exe.",
            L"DeskVRM", MB_OK | MB_ICONERROR);
        CoUninitialize();
        return 1;
    }

    UserLibraryManager::Instance().Initialize(
        StateStore::Instance().AppDataDir(),
        StateStore::Instance().ExeDir());

    StageWindow stage;
    LibraryWindow library;

    if (!stage.Create(hInst) || !library.Create(hInst)) {
        CoUninitialize();
        return 1;
    }

    auto handleImport = [&](const std::vector<std::wstring>& files, const std::string& motionKind, const std::string& targetChar) {
        std::string normTarget = targetChar.empty() ? "cmmn" : targetChar;
        std::vector<std::wstring> modelFiles;
        std::vector<std::wstring> motionFiles;
        for (const auto& f : files) {
            std::wstring ext;
            size_t dot = f.find_last_of(L'.');
            if (dot != std::wstring::npos) {
                ext = f.substr(dot + 1);
                for (auto& c : ext) c = towlower(c);
            }
            if (ext == L"vrma") motionFiles.push_back(f);
            else modelFiles.push_back(f);
        }

        ImportResult lastModel;
        for (const auto& f : modelFiles) {
            ImportResult res = UserLibraryManager::Instance().ImportFile(f, motionKind, normTarget);
            if (res.ok && !res.isMotion) lastModel = res;
        }
        std::string attachTarget = lastModel.ok ? lastModel.charCode : normTarget;
        bool importedMotion = false;
        for (const auto& f : motionFiles) {
            ImportResult res = UserLibraryManager::Instance().ImportFile(f, motionKind, attachTarget);
            if (res.ok && res.isMotion) importedMotion = true;
        }

        if (lastModel.ok) {
            if (!stage.IsVisible()) stage.Show();
            stage.ReloadCatalogAndSwitch(lastModel.charCode, lastModel.outfitId);
            library.ReloadCatalog(lastModel.charCode, lastModel.outfitId);
        } else if (importedMotion) {
            stage.ReloadCatalogAndSwitch("", "");
            library.ReloadCatalog("", "");
        }
    };

    stage.onOpenLibrary = [&]() { library.ShowAndFocus(); };
    stage.onDroppedFiles = [&](const std::vector<std::wstring>& files) {
        std::string activeChar = StateStore::Instance().Settings().charCode;
        handleImport(files, "motion", activeChar.empty() ? "cmmn" : activeChar);
    };
    stage.onCatalogChanged = [&]() { library.ReloadCatalog("", ""); };

    library.onSelectCharacter = [&](const std::string& cc, const std::string& oid) {
        if (!stage.IsVisible()) stage.Show();
        stage.SwitchCharacter(cc, oid);
    };
    library.onImportFiles = [&](const std::vector<std::wstring>& files, const std::string& kind, const std::string& targetChar) {
        handleImport(files, kind, targetChar);
    };
    library.onImportMotionFiles = [&](const std::vector<std::wstring>& files, const std::string& kind, const std::string& targetChar) {
        handleImport(files, kind, targetChar);
    };
    library.onPreviewMotion = [&](const std::string& b, const std::string& k, const std::string& u, const std::string& m, const std::string& tc) {
        if (!stage.IsVisible()) stage.Show();
        stage.PreviewMotion(b, k, u, m, tc);
    };
    library.onStopPreviewMotion = [&]() { stage.StopPreviewMotion(); };
    library.onLibraryMutated = [&](const std::string& nextChar, const std::string& nextOutfit) {
        if (nextChar == "__RELOAD_ONLY__") stage.ReloadCatalogAndSwitch("", "");
        else if (!nextChar.empty()) stage.ReloadCatalogAndSwitch(nextChar, nextOutfit);
        else stage.ReloadCatalogAndSwitch("", "");
    };

    stage.Show();
    if (UserLibraryManager::Instance().FirstAvailableCharacter().first.empty()) {
        library.ShowAndFocus();
    }

    MSG msg{};
    while (GetMessageW(&msg, nullptr, 0, 0)) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }

    CoUninitialize();
    return 0;
}
