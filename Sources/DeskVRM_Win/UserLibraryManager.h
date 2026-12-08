#pragma once
#include <string>
#include <vector>
#include <mutex>
#include <nlohmann/json.hpp>

struct ImportResult {
    bool ok = false;
    bool isMotion = false;
    std::string charCode;
    std::string outfitId;
    std::string errorMsg;
};

class UserLibraryManager {
public:
    static UserLibraryManager& Instance();

    void Initialize(const std::wstring& appDataDir, const std::wstring& exeDir);
    std::wstring LibraryRoot() const { return libraryRoot_; }

    ImportResult ImportFile(const std::wstring& filePath, const std::string& motionKind = "motion", const std::string& targetChar = "cmmn");
    bool RenameCharacter(const std::string& charCode, const std::string& newName);
    bool RemoveOrHideCharacter(const std::string& charCode);
    bool RemoveOrHideOutfit(const std::string& outfitId, const std::string& charCode);
    bool RemoveOrHideMotions(const std::vector<std::string>& bundles, const std::string& kind);
    bool RestoreHiddenBuiltIns();
    bool SaveThumbnailDataURL(const std::string& dataURL, const std::string& charCode);

    std::string GetMergedCatalogJSON();
    bool ContainsCharacter(const std::string& charCode, const std::string& outfitId);
    std::pair<std::string, std::string> FirstAvailableCharacter();

private:
    UserLibraryManager() = default;
    void LoadIndexUnlocked();
    void SaveIndexUnlocked();
    void LoadHiddenUnlocked();
    void SaveHiddenUnlocked();
    std::string BuildMergedCatalogJSONUnlocked();
    void WriteMergedCatalogUnlocked();

    nlohmann::json builtInCatalog_;
    nlohmann::json entries_ = nlohmann::json::array();
    nlohmann::json userMotions_ = nlohmann::json::array();
    nlohmann::json hidden_;

    std::wstring libraryRoot_;
    std::wstring avatarsDir_;
    std::wstring motionsDir_;
    std::wstring indexPath_;
    std::wstring hiddenPath_;
    std::wstring mergedCatalogPath_;
    mutable std::mutex mtx_;
};
