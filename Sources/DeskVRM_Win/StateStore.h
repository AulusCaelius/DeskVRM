#pragma once
#include <windows.h>
#include <string>

struct AppSettings {
    std::string charCode;
    std::string outfitId;
    int windowX = -1;
    int windowY = -1;
    int windowW = 380;
    int windowH = 520;
    double modelYaw = 0.0;
    bool alwaysOnTop = true;
    bool clickThroughLocked = false;
};

class StateStore {
public:
    static StateStore& Instance();

    void Initialize();
    const AppSettings& Settings() const { return settings_; }
    AppSettings& MutableSettings() { return settings_; }
    void Save();

    std::wstring ExeDir() const { return exeDir_; }
    std::wstring AppDataDir() const { return appDataDir_; }
    std::string LanguageCode() const { return langCode_; }
    std::wstring Loc(const std::string& key) const;
    void Log(const std::string& msg);

    static std::string WideToUtf8(const std::wstring& w);
    static std::wstring Utf8ToWide(const std::string& s);

private:
    StateStore() = default;
    void Load();

    std::wstring exeDir_;
    std::wstring appDataDir_;
    std::wstring settingsPath_;
    std::wstring logPath_;
    std::string langCode_ = "en";
    AppSettings settings_;
};
