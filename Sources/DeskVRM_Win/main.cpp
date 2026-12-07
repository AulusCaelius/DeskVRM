#include <windows.h>
#include <objbase.h>
#include "StateStore.h"
#include "UserLibraryManager.h"
#include "StageWindow.h"
#include "LibraryWindow.h"

int WINAPI wWinMain(HINSTANCE hInst, HINSTANCE, PWSTR, int) {
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);

    StateStore::Instance().Initialize();
    UserLibraryManager::Instance().Initialize(
        StateStore::Instance().AppDataDir(),
        StateStore::Instance().ExeDir());

    StageWindow stage;
    LibraryWindow library;

    if (!stage.Create(hInst) || !library.Create(hInst)) {
        CoUninitialize();
        return 1;
    }

    auto handleImport = [&](const std::vector<std::wstring>& files, const std::string& motionKind) {
        ImportResult lastModel;
        bool importedMotion = false;
        for (const auto& f : files) {
            ImportResult res = UserLibraryManager::Instance().ImportFile(f, motionKind);
            if (res.ok) {
                if (res.isMotion) importedMotion = true;
                else lastModel = res;
            }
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
    stage.onDroppedFiles = [&](const std::vector<std::wstring>& files) { handleImport(files, "motion"); };
    stage.onCatalogChanged = [&]() { library.ReloadCatalog("", ""); };

    library.onSelectCharacter = [&](const std::string& cc, const std::string& oid) {
        if (!stage.IsVisible()) stage.Show();
        stage.SwitchCharacter(cc, oid);
    };
    library.onImportFiles = [&](const std::vector<std::wstring>& files) { handleImport(files, "motion"); };
    library.onImportMotionFiles = [&](const std::vector<std::wstring>& files, const std::string& kind) { handleImport(files, kind); };
    library.onPreviewMotion = [&](const std::string& b, const std::string& k, const std::string& u, const std::string& m) {
        if (!stage.IsVisible()) stage.Show();
        stage.PreviewMotion(b, k, u, m);
    };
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
