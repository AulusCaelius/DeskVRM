#include "StateStore.h"
#include <shlobj.h>
#include <nlohmann/json.hpp>
#include <fstream>
#include <mutex>
#include <ctime>
#include <cstdio>
#include <unordered_map>

using json = nlohmann::json;

StateStore& StateStore::Instance() {
    static StateStore inst;
    return inst;
}

std::string StateStore::WideToUtf8(const std::wstring& w) {
    if (w.empty()) return {};
    int sz = WideCharToMultiByte(CP_UTF8, 0, w.c_str(), (int)w.size(), nullptr, 0, nullptr, nullptr);
    std::string out(sz, '\0');
    WideCharToMultiByte(CP_UTF8, 0, w.c_str(), (int)w.size(), out.data(), sz, nullptr, nullptr);
    return out;
}

std::wstring StateStore::Utf8ToWide(const std::string& s) {
    if (s.empty()) return {};
    int sz = MultiByteToWideChar(CP_UTF8, 0, s.c_str(), (int)s.size(), nullptr, 0);
    std::wstring out(sz, L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.c_str(), (int)s.size(), out.data(), sz);
    return out;
}

void StateStore::Initialize() {
    wchar_t exeBuf[MAX_PATH]{};
    GetModuleFileNameW(nullptr, exeBuf, MAX_PATH);
    std::wstring exePath(exeBuf);
    size_t slash = exePath.find_last_of(L"\\/");
    exeDir_ = (slash != std::wstring::npos) ? exePath.substr(0, slash) : L".";

    PWSTR appData = nullptr;
    if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_RoamingAppData, 0, nullptr, &appData)) && appData) {
        appDataDir_ = std::wstring(appData) + L"\\DeskVRM";
        CoTaskMemFree(appData);
    } else {
        appDataDir_ = exeDir_ + L"\\DeskVRMData";
    }
    CreateDirectoryW(appDataDir_.c_str(), nullptr);
    settingsPath_ = appDataDir_ + L"\\settings.json";
    logPath_ = appDataDir_ + L"\\deskvrm_win.log";
    {
        std::ofstream truncLog(logPath_, std::ios::trunc);
    }

    LANGID lid = GetUserDefaultUILanguage();
    WORD primary = PRIMARYLANGID(lid);
    WORD sub = SUBLANGID(lid);
    if (primary == LANG_CHINESE) {
        langCode_ = (sub == SUBLANG_CHINESE_TRADITIONAL || sub == SUBLANG_CHINESE_HONGKONG || sub == SUBLANG_CHINESE_MACAU)
            ? "zh-Hant" : "zh-Hans";
    } else if (primary == LANG_JAPANESE) {
        langCode_ = "ja";
    } else {
        langCode_ = "en";
    }

    Load();
}

void StateStore::Load() {
    std::ifstream in(settingsPath_);
    if (!in.is_open()) return;
    try {
        json j;
        in >> j;
        settings_.charCode = j.value("charCode", "");
        settings_.outfitId = j.value("outfitId", "");
        settings_.windowX = j.value("windowX", -1);
        settings_.windowY = j.value("windowY", -1);
        settings_.windowW = std::max(220, std::min(760, j.value("windowW", 380)));
        settings_.windowH = std::max(300, std::min(1040, j.value("windowH", 520)));
        settings_.modelYaw = j.value("modelYaw", 0.0);
        settings_.alwaysOnTop = j.value("alwaysOnTop", true);
        settings_.clickThroughLocked = j.value("clickThroughLocked", false);
    } catch (...) {}
}

void StateStore::Save() {
    json j = {
        {"charCode", settings_.charCode},
        {"outfitId", settings_.outfitId},
        {"windowX", settings_.windowX},
        {"windowY", settings_.windowY},
        {"windowW", settings_.windowW},
        {"windowH", settings_.windowH},
        {"modelYaw", settings_.modelYaw},
        {"alwaysOnTop", settings_.alwaysOnTop},
        {"clickThroughLocked", settings_.clickThroughLocked},
    };
    std::ofstream out(settingsPath_, std::ios::trunc);
    if (out.is_open()) {
        out << j.dump(2);
    }
}

std::wstring StateStore::Loc(const std::string& key) const {
    static const std::unordered_map<std::string, std::unordered_map<std::string, std::wstring>> table = {
        {"zh-Hans", {
            {"app.name", L"DeskVRM"},
            {"menu.wardrobe", L"打开模型库（角色与换装）…"},
            {"menu.interact", L"轻点互动"},
            {"menu.alwaysOnTop", L"始终置顶"},
            {"menu.clickThroughLock", L"鼠标穿透锁定（防误触）"},
            {"menu.resetView", L"重置视角与默认大小"},
            {"menu.hideStage", L"隐藏角色"},
            {"menu.showStage", L"显示角色"},
            {"menu.quit", L"退出 DeskVRM"},
            {"window.libraryTitle", L"模型库 · DeskVRM"},
            {"alert.importFailedTitle", L"导入模型失败"},
            {"alert.deleteTitle", L"移除已导入模型？"},
            {"alert.deleteMessage", L"确定从 DeskVRM 本地库移除该角色吗？此操作不会影响原始文件。"},
            {"alert.deleteOutfitTitle", L"移除服装？"},
            {"alert.deleteOutfitMessage", L"确定移除该服装吗？内置项目可随时在模型库底部恢复。"},
            {"alert.deleteMotionTitle", L"移除动作？"},
            {"alert.deleteMotionMessage", L"确定移除所选动作吗？"},
            {"alert.restoreTitle", L"恢复已移除的内置项目？"},
            {"alert.restoreMessage", L"将恢复所有之前隐藏的内置模型、服装与动作，是否继续？"},
        }},
        {"zh-Hant", {
            {"app.name", L"DeskVRM"},
            {"menu.wardrobe", L"開啟模型庫（角色與換裝）…"},
            {"menu.interact", L"輕點互動"},
            {"menu.alwaysOnTop", L"永遠置頂"},
            {"menu.clickThroughLock", L"滑鼠穿透鎖定（防誤觸）"},
            {"menu.resetView", L"重設視角與預設大小"},
            {"menu.hideStage", L"隱藏角色"},
            {"menu.showStage", L"顯示角色"},
            {"menu.quit", L"結束 DeskVRM"},
            {"window.libraryTitle", L"模型庫 · DeskVRM"},
            {"alert.importFailedTitle", L"匯入模型失敗"},
            {"alert.deleteTitle", L"移除已匯入模型？"},
            {"alert.deleteMessage", L"確定從 DeskVRM 本機庫移除該角色嗎？此操作不會影響原始檔案。"},
            {"alert.deleteOutfitTitle", L"移除服裝？"},
            {"alert.deleteOutfitMessage", L"確定移除該服裝嗎？內建項目可隨時在模型庫底部復原。"},
            {"alert.deleteMotionTitle", L"移除動作？"},
            {"alert.deleteMotionMessage", L"確定移除所選動作嗎？"},
            {"alert.restoreTitle", L"復原已移除的內建項目？"},
            {"alert.restoreMessage", L"將復原所有先前隱藏的內建模型、服裝與動作，是否繼續？"},
        }},
        {"ja", {
            {"app.name", L"DeskVRM"},
            {"menu.wardrobe", L"ライブラリを開く…"},
            {"menu.interact", L"ふれあい"},
            {"menu.alwaysOnTop", L"常に最前面に表示"},
            {"menu.clickThroughLock", L"クリック透過ロック"},
            {"menu.resetView", L"視点とサイズをリセット"},
            {"menu.hideStage", L"キャラクターを非表示"},
            {"menu.showStage", L"キャラクターを表示"},
            {"menu.quit", L"DeskVRM を終了"},
            {"window.libraryTitle", L"ライブラリ · DeskVRM"},
            {"alert.importFailedTitle", L"モデルの読み込みに失敗しました"},
            {"alert.deleteTitle", L"モデルを削除しますか？"},
            {"alert.deleteMessage", L"ローカルライブラリから削除しますか？（元のファイルは削除されません）"},
            {"alert.deleteOutfitTitle", L"衣装を削除しますか？"},
            {"alert.deleteOutfitMessage", L"この衣装を削除しますか？"},
            {"alert.deleteMotionTitle", L"モーションを削除しますか？"},
            {"alert.deleteMotionMessage", L"選択したモーションを削除しますか？"},
            {"alert.restoreTitle", L"削除した内蔵アイテムを復元しますか？"},
            {"alert.restoreMessage", L"非表示にした内蔵アイテムをすべて復元しますか？"},
        }},
        {"en", {
            {"app.name", L"DeskVRM"},
            {"menu.wardrobe", L"Open Library…"},
            {"menu.interact", L"Interact"},
            {"menu.alwaysOnTop", L"Always on Top"},
            {"menu.clickThroughLock", L"Lock Click-Through"},
            {"menu.resetView", L"Reset View & Default Size"},
            {"menu.hideStage", L"Hide Avatar"},
            {"menu.showStage", L"Show Avatar"},
            {"menu.quit", L"Quit DeskVRM"},
            {"window.libraryTitle", L"Library — DeskVRM"},
            {"alert.importFailedTitle", L"Import Failed"},
            {"alert.deleteTitle", L"Remove Model?"},
            {"alert.deleteMessage", L"Remove this model from DeskVRM's local library? Your original file is untouched."},
            {"alert.deleteOutfitTitle", L"Remove Outfit?"},
            {"alert.deleteOutfitMessage", L"Remove this outfit? Hidden built-in items can be restored anytime."},
            {"alert.deleteMotionTitle", L"Remove Motion?"},
            {"alert.deleteMotionMessage", L"Remove the selected motion(s) from DeskVRM?"},
            {"alert.restoreTitle", L"Restore Hidden Built-in Items?"},
            {"alert.restoreMessage", L"Restore all previously hidden built-in models, outfits, and motions?"},
        }}
    };

    auto itLang = table.find(langCode_);
    if (itLang == table.end()) itLang = table.find("en");
    auto itKey = itLang->second.find(key);
    if (itKey != itLang->second.end()) return itKey->second;
    return Utf8ToWide(key);
}

void StateStore::Log(const std::string& msg) {
    if (logPath_.empty()) return;
    static std::mutex sLogMtx;
    std::lock_guard<std::mutex> lk(sLogMtx);
    std::ofstream out(logPath_, std::ios::app);
    if (!out.is_open()) return;
    std::time_t now = std::time(nullptr);
    std::tm tmBuf{};
    localtime_s(&tmBuf, &now);
    char ts[32]{};
    snprintf(ts, sizeof(ts), "%02d:%02d:%02d", tmBuf.tm_hour, tmBuf.tm_min, tmBuf.tm_sec);
    out << "[" << ts << "] " << msg << "\n";
}
