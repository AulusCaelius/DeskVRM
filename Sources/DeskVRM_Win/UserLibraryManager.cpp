#include "UserLibraryManager.h"
#include "StateStore.h"
#include <windows.h>
#include <shlwapi.h>
#include <filesystem>
#include <fstream>
#include <random>
#include <regex>
#include <sstream>
#include <unordered_map>
#include <unordered_set>

namespace fs = std::filesystem;
using json = nlohmann::json;

UserLibraryManager& UserLibraryManager::Instance() {
    static UserLibraryManager inst;
    return inst;
}

static std::string GenerateShortId() {
    std::random_device rd;
    std::mt19937 gen(rd());
    std::uniform_int_distribution<uint32_t> dist(0, 0xFFFFFFFF);
    char buf[16]{};
    snprintf(buf, sizeof(buf), "%08x", dist(gen));
    return std::string(buf);
}

static std::string SanitizeFilename(const std::string& raw, const std::string& fallback) {
    std::string out;
    for (unsigned char c : raw) {
        if (c == '/' || c == '\\' || c == ':' || c == '?' || c == '%' || c == '*' || c == '|' || c == '"' || c == '<' || c == '>') {
            out.push_back('_');
        } else {
            out.push_back((char)c);
        }
    }
    return out.empty() ? fallback : out;
}

static std::string LowerExt(const fs::path& p) {
    std::string ext = StateStore::WideToUtf8(p.extension().wstring());
    for (char& c : ext) c = (char)tolower((unsigned char)c);
    if (!ext.empty() && ext[0] == '.') ext.erase(0, 1);
    return ext;
}

static json ParseGlbHeaderJSON(const fs::path& p) {
    std::ifstream in(p, std::ios::binary);
    if (!in.is_open()) return nullptr;
    uint8_t hdr[20]{};
    in.read(reinterpret_cast<char*>(hdr), 20);
    if (in.gcount() < 20) return nullptr;
    uint32_t magic = *reinterpret_cast<uint32_t*>(hdr);
    uint32_t cLen = *reinterpret_cast<uint32_t*>(hdr + 12);
    uint32_t cType = *reinterpret_cast<uint32_t*>(hdr + 16);
    if (magic != 0x46546C67 || cType != 0x4E4F534A || cLen == 0 || cLen > 32 * 1024 * 1024) return nullptr;
    std::string jStr(cLen, '\0');
    in.read(jStr.data(), cLen);
    if ((uint32_t)in.gcount() != cLen) return nullptr;
    try {
        return json::parse(jStr);
    } catch (...) {
        return nullptr;
    }
}

static std::string NormalizeMotionVerbFromClipName(const std::string& clipName) {
    if (clipName.empty()) return "";
    std::string s = clipName;
    if (s.rfind("cmmn_live-", 0) == 0) {
        s.erase(0, 10);
    } else if (s.rfind("cmmn-", 0) == 0) {
        s.erase(0, 5);
    }
    const std::string addSuffix = "-add_in";
    if (s.size() >= addSuffix.size() && s.compare(s.size() - addSuffix.size(), addSuffix.size(), addSuffix) == 0) {
        s.replace(s.size() - addSuffix.size(), addSuffix.size(), "_in");
    }
    static const std::regex reNum("-\\d+_(in|lp)$");
    static const std::regex reVar("-[a-d]$");
    s = std::regex_replace(s, reNum, "");
    s = std::regex_replace(s, reVar, "");
    return s;
}

static std::string MoodForMotionVerb(const std::string& verb) {
    static const std::unordered_map<std::string, std::string> verbMap = {
        {"angry", "playful_angry"}, {"kuyashigaru", "playful_angry"}, {"niramu", "playful_angry"},
        {"odoroku", "surprised"},
        {"komaru", "troubled"}, {"akireru", "troubled"},
        {"tereru", "shy"}, {"mojimoji", "shy"},
        {"glad", "happy"}, {"warau", "happy"}, {"koufun", "happy"}, {"anshin", "happy"},
        {"kiss", "happy"}, {"kobiru", "happy"}, {"uttori", "happy"}, {"fansa", "happy"},
        {"doya", "proud"}, {"piece", "proud"}, {"janken", "proud"}, {"stand-react", "proud"},
        {"yaruki", "energetic"}, {"henji", "energetic"}, {"step", "energetic"}, {"ketsui", "energetic"},
        {"think", "thinking"}, {"ask", "thinking"}, {"look", "thinking"}, {"no", "thinking"},
        {"yubisasi", "thinking"}, {"search", "thinking"},
        {"talk", "friendly"}, {"yes", "friendly"}, {"tsubuyaku", "friendly"}, {"ojigi", "friendly"},
        {"bye", "friendly"}, {"hisohiso", "friendly"}, {"oneoff", "friendly"}, {"stand", "friendly"},
        {"check", "friendly"}, {"kohon", "friendly"}, {"hand", "friendly"}, {"inoru", "friendly"},
        {"stand-idle", "friendly"}, {"idle-low", "friendly"}, {"vo-idle", "friendly"},
        {"da-idle", "friendly"}, {"vi-idle-ac", "energetic"}, {"vi-idle-bd", "friendly"},
        {"sing", "happy"},
    };
    auto it = verbMap.find(verb);
    return (it != verbMap.end()) ? it->second : "";
}

struct InferredMotionMeta {
    std::string verb;
    std::string mood;
    double duration = 0.0;
};

static InferredMotionMeta InferMotionMetadata(const fs::path& filePath, const std::string& stem) {
    InferredMotionMeta res;
    json gltf = ParseGlbHeaderJSON(filePath);
    std::string clipName;
    if (gltf.is_object()) {
        auto anims = gltf.value("animations", json::array());
        if (!anims.empty() && anims[0].is_object()) {
            clipName = anims[0].value("name", "");
            auto samplers = anims[0].value("samplers", json::array());
            auto accessors = gltf.value("accessors", json::array());
            for (const auto& s : samplers) {
                if (!s.is_object() || !s.contains("input") || !s["input"].is_number_integer()) continue;
                size_t idx = s["input"].get<size_t>();
                if (idx < accessors.size() && accessors[idx].is_object()) {
                    auto mx = accessors[idx].value("max", json::array());
                    if (!mx.empty() && mx[0].is_number()) {
                        double val = mx[0].get<double>();
                        if (val > res.duration) res.duration = val;
                    }
                }
            }
        }
    }

    res.verb = NormalizeMotionVerbFromClipName(clipName);
    res.mood = MoodForMotionVerb(res.verb);

    if (res.mood.empty() && !stem.empty()) {
        auto has = [&](const char* sub) { return stem.find(sub) != std::string::npos; };
        if (has("傲娇") || has("生气")) res.mood = "playful_angry";
        else if (has("惊讶") || has("喷嚏")) res.mood = "surprised";
        else if (has("困扰") || has("无奈")) res.mood = "troubled";
        else if (has("害羞") || has("扭捏")) res.mood = "shy";
        else if (has("开心") || has("甜美") || has("粉丝福利")) res.mood = "happy";
        else if (has("得意") || has("摆拍")) res.mood = "proud";
        else if (has("元气") || has("干劲")) res.mood = "energetic";
        else if (has("思考") || has("好奇") || has("张望")) res.mood = "thinking";
    }

    if (res.mood.empty() && gltf.is_object()) {
        if (gltf.contains("extensions") && gltf["extensions"].contains("VRMC_vrm_animation")) {
            auto vrma = gltf["extensions"]["VRMC_vrm_animation"];
            if (vrma.contains("expressions") && vrma["expressions"].contains("preset") && vrma["expressions"]["preset"].is_object()) {
                const auto& p = vrma["expressions"]["preset"];
                if (p.contains("angry")) res.mood = "playful_angry";
                else if (p.contains("surprised")) res.mood = "surprised";
                else if (p.contains("sad")) res.mood = "troubled";
                else if (p.contains("happy")) res.mood = "happy";
            }
        }
    }

    if (res.mood.empty()) res.mood = "friendly";
    if (res.verb.empty()) res.verb = "custom";
    res.duration = std::round(res.duration * 100.0) / 100.0;
    return res;
}

void UserLibraryManager::Initialize(const std::wstring& appDataDir, const std::wstring& exeDir) {
    std::lock_guard<std::mutex> lk(mtx_);
    libraryRoot_ = appDataDir + L"\\Library";
    avatarsDir_ = libraryRoot_ + L"\\avatars";
    motionsDir_ = libraryRoot_ + L"\\motions";
    indexPath_ = libraryRoot_ + L"\\index.json";
    hiddenPath_ = libraryRoot_ + L"\\hidden.json";
    mergedCatalogPath_ = libraryRoot_ + L"\\merged_catalog.json";

    fs::create_directories(avatarsDir_);
    fs::create_directories(motionsDir_);

    fs::path builtInPath = fs::path(exeDir) / L"assets" / L"stage_catalog.json";
    std::ifstream binIn(builtInPath);
    if (binIn.is_open()) {
        try { binIn >> builtInCatalog_; } catch (...) {}
    }
    if (!builtInCatalog_.is_object()) {
        builtInCatalog_ = json{
            {"schema_version", 2},
            {"default_char", ""},
            {"default_outfit", ""},
            {"characters", json::array()},
            {"idle_loops", json::array()},
            {"motions", json::array()}
        };
    }

    LoadIndexUnlocked();
    LoadHiddenUnlocked();
    WriteMergedCatalogUnlocked();
}

void UserLibraryManager::LoadIndexUnlocked() {
    entries_ = json::array();
    userMotions_ = json::array();
    std::ifstream in(indexPath_);
    if (!in.is_open()) return;
    try {
        json j;
        in >> j;
        if (j.contains("characters") && j["characters"].is_array()) entries_ = j["characters"];
        if (j.contains("motions") && j["motions"].is_array()) {
            userMotions_ = j["motions"];
            bool needsSave = false;
            const std::string prefix = "user/motions/";
            for (auto& m : userMotions_) {
                if (!m.is_object()) continue;
                std::string verb = m.value("verb", "");
                std::string mood = m.value("mood", "");
                double dur = m.value("duration", 0.0);
                if ((verb == "custom" || verb.empty()) && (mood == "friendly" || mood.empty()) && dur <= 0.0) {
                    std::string urlPath = m.value("url_path", "");
                    if (urlPath.rfind(prefix, 0) == 0) {
                        fs::path fPath = fs::path(motionsDir_) / StateStore::Utf8ToWide(urlPath.substr(prefix.size()));
                        if (fs::exists(fPath)) {
                            InferredMotionMeta meta = InferMotionMetadata(fPath, m.value("short_name", m.value("label_zh", "")));
                            m["verb"] = meta.verb;
                            m["mood"] = meta.mood;
                            m["duration"] = meta.duration;
                            needsSave = true;
                        }
                    }
                }
            }
            if (needsSave) SaveIndexUnlocked();
        }
    } catch (...) {}
}

void UserLibraryManager::SaveIndexUnlocked() {
    json root = {{"schemaVersion", 1}, {"characters", entries_}, {"motions", userMotions_}};
    std::ofstream out(indexPath_, std::ios::trunc);
    if (out.is_open()) out << root.dump(2);
    WriteMergedCatalogUnlocked();
}

void UserLibraryManager::LoadHiddenUnlocked() {
    hidden_ = json{{"characters", json::array()}, {"outfits", json::array()}, {"motions", json::array()}, {"idle_loops", json::array()}};
    std::ifstream in(hiddenPath_);
    if (!in.is_open()) return;
    try {
        json j;
        in >> j;
        for (const char* k : {"characters", "outfits", "motions", "idle_loops"}) {
            if (j.contains(k) && j[k].is_array()) hidden_[k] = j[k];
        }
    } catch (...) {}
}

void UserLibraryManager::SaveHiddenUnlocked() {
    std::ofstream out(hiddenPath_, std::ios::trunc);
    if (out.is_open()) out << hidden_.dump(2);
    WriteMergedCatalogUnlocked();
}

ImportResult UserLibraryManager::ImportFile(const std::wstring& filePath, const std::string& motionKind, const std::string& targetChar) {
    ImportResult res;
    fs::path src(filePath);
    std::string ext = LowerExt(src);
    if (ext == "vrma") {
        std::lock_guard<std::mutex> lk(mtx_);
        std::string stem = StateStore::WideToUtf8(src.stem().wstring());
        std::string safeName = SanitizeFilename(stem, "motion") + ".vrma";
        std::string normKind = (motionKind == "idle") ? "idle" : "motion";
        std::string normTarget = targetChar.empty() ? "cmmn" : targetChar;

        auto toLowerAscii = [](std::string s) {
            for (char& c : s) {
                if (c >= 'A' && c <= 'Z') c = (char)(c - 'A' + 'a');
            }
            return s;
        };
        std::string stemLow = toLowerAscii(stem);

        json* existingPtr = nullptr;
        for (auto& m : userMotions_) {
            std::string eTarget = m.value("target_char", "");
            if (eTarget.empty()) eTarget = "cmmn";
            std::string eKind = m.value("kind", "");
            if (eKind.empty()) eKind = "motion";
            if (eTarget != normTarget || eKind != normKind) continue;
            if (toLowerAscii(m.value("short_name", "")) == stemLow ||
                toLowerAscii(m.value("label_zh", "")) == stemLow) {
                existingPtr = &m;
                break;
            }
        }

        std::string bundle = existingPtr ? existingPtr->value("bundle", "") : "";
        if (bundle.empty()) bundle = "usr_mot_" + GenerateShortId();

        fs::path destDir = fs::path(motionsDir_) / StateStore::Utf8ToWide(bundle);
        std::error_code ec;
        if (existingPtr) {
            fs::remove_all(destDir, ec);
        }
        fs::create_directories(destDir, ec);
        fs::path destFile = destDir / StateStore::Utf8ToWide(safeName);
        fs::copy_file(src, destFile, fs::copy_options::overwrite_existing, ec);
        if (ec) {
            fs::remove_all(destDir, ec);
            res.errorMsg = "Failed to copy motion file";
            return res;
        }
        InferredMotionMeta meta = InferMotionMetadata(destFile, stem);
        std::string urlPath = "user/motions/" + bundle + "/" + safeName;
        if (existingPtr) {
            (*existingPtr)["short_name"] = stem;
            (*existingPtr)["label_zh"] = stem;
            (*existingPtr)["verb"] = meta.verb;
            (*existingPtr)["mood"] = meta.mood;
            (*existingPtr)["duration"] = meta.duration;
            (*existingPtr)["format"] = "vrma";
            (*existingPtr)["url_path"] = urlPath;
        } else {
            json entry = {
                {"bundle", bundle},
                {"category", "user_motion"},
                {"target_char", normTarget},
                {"short_name", stem},
                {"verb", meta.verb},
                {"mood", meta.mood},
                {"label_zh", stem},
                {"duration", meta.duration},
                {"kind", normKind},
                {"format", "vrma"},
                {"is_user_imported", true},
                {"url_path", urlPath}
            };
            userMotions_.insert(userMotions_.begin(), entry);
        }
        SaveIndexUnlocked();
        res.ok = true;
        res.isMotion = true;
        return res;
    }

    if (ext != "vrm" && ext != "glb" && ext != "vrmpack") {
        res.errorMsg = "Unsupported file format";
        return res;
    }

    std::lock_guard<std::mutex> lk(mtx_);
    std::string charCode = "usr_" + GenerateShortId();
    fs::path destDir = fs::path(avatarsDir_) / StateStore::Utf8ToWide(charCode);
    fs::create_directories(destDir);
    std::string stem = StateStore::WideToUtf8(src.stem().wstring());

    if (ext == "vrmpack") {
        // Use Windows built-in tar.exe to extract ZIP archive
        std::wstring cmd = L"tar.exe -xf \"" + src.wstring() + L"\" -C \"" + destDir.wstring() + L"\"";
        STARTUPINFOW si{};
        si.cb = sizeof(si);
        si.dwFlags = STARTF_USESHOWWINDOW;
        si.wShowWindow = SW_HIDE;
        PROCESS_INFORMATION pi{};
        if (!CreateProcessW(nullptr, cmd.data(), nullptr, nullptr, FALSE, CREATE_NO_WINDOW, nullptr, nullptr, &si, &pi)) {
            fs::remove_all(destDir);
            res.errorMsg = "Failed to extract .vrmpack";
            return res;
        }
        WaitForSingleObject(pi.hProcess, 30000);
        DWORD exitCode = 1;
        GetExitCodeProcess(pi.hProcess, &exitCode);
        CloseHandle(pi.hProcess);
        CloseHandle(pi.hThread);
        if (exitCode != 0) {
            fs::remove_all(destDir);
            res.errorMsg = "Failed to extract .vrmpack archive";
            return res;
        }

        fs::path manifestPath = destDir / L"manifest.json";
        std::ifstream mIn(manifestPath);
        if (!mIn.is_open()) {
            fs::remove_all(destDir);
            res.errorMsg = "Invalid .vrmpack manifest.json";
            return res;
        }
        json manifest;
        try { mIn >> manifest; } catch (...) {
            fs::remove_all(destDir);
            res.errorMsg = "Corrupt manifest.json";
            return res;
        }

        json names = manifest.value("names", json::object());
        std::string dispName = names.value("zh-Hans", names.value("en", names.value("ja", stem)));
        json outfits = json::array();
        std::string exprRel = manifest.value("expressions", "expressions.json");
        bool hasExpr = fs::exists(destDir / StateStore::Utf8ToWide(exprRel));

        for (const auto& o : manifest.value("outfits", json::array())) {
            if (!o.is_object()) continue;
            std::string oid = o.value("id", "default");
            std::string relFile = o.value("file", "");
            if (relFile.empty() || relFile.find("..") != std::string::npos) continue;
            if (!fs::exists(destDir / StateStore::Utf8ToWide(relFile))) continue;
            json oDict = {
                {"id", oid},
                {"category", o.value("category", "casl")},
                {"ui_group", o.value("category", "casl")},
                {"names", o.value("names", json{{"zh-Hans", oid}, {"zh-Hant", oid}, {"ja", oid}, {"en", oid}})},
                {"format", o.value("format", "")},
                {"url_path", "user/avatars/" + charCode + "/" + relFile}
            };
            std::string physRel = o.value("physics", "");
            if (!physRel.empty() && physRel.find("..") == std::string::npos && fs::exists(destDir / StateStore::Utf8ToWide(physRel))) {
                oDict["physics_url"] = "user/avatars/" + charCode + "/" + physRel;
            }
            if (hasExpr) {
                oDict["expressions_url"] = "user/avatars/" + charCode + "/" + exprRel;
            }
            outfits.push_back(oDict);
        }

        if (outfits.empty()) {
            fs::remove_all(destDir);
            res.errorMsg = "No valid outfits in .vrmpack";
            return res;
        }

        bool hasThumb = fs::exists(destDir / L"preview.png");
        json entry = {
            {"code", charCode},
            {"role_group", "custom"},
            {"is_user_imported", true},
            {"format", "pack"},
            {"needs_thumbnail", !hasThumb},
            {"thumbnail_url", hasThumb ? ("user/avatars/" + charCode + "/preview.png") : ""},
            {"name_zh", names.value("zh-Hans", dispName)},
            {"name_ja", names.value("ja", dispName)},
            {"name_en", names.value("en", dispName)},
            {"license", manifest.value("license", json::object())},
            {"default_outfit_id", outfits[0]["id"]},
            {"outfits", outfits}
        };
        entries_.insert(entries_.begin(), entry);
        SaveIndexUnlocked();
        res.ok = true;
        res.charCode = charCode;
        res.outfitId = outfits[0]["id"];
        return res;
    }

    // Single .vrm or .glb
    std::string safeName = SanitizeFilename(stem, "avatar") + "." + ext;
    fs::path destFile = destDir / StateStore::Utf8ToWide(safeName);
    std::error_code ec;
    fs::copy_file(src, destFile, fs::copy_options::overwrite_existing, ec);
    if (ec) {
        fs::remove_all(destDir, ec);
        res.errorMsg = "Failed to copy model file";
        return res;
    }

    std::string fmt = ext;
    std::string title = stem;
    json license = json::object();
    json gltf = ParseGlbHeaderJSON(destFile);
    if (gltf.is_object()) {
        json exts = gltf.value("extensions", json::object());
        if (exts.contains("VRMC_vrm")) {
            fmt = "vrm";
            json meta = exts["VRMC_vrm"].value("meta", json::object());
            if (meta.contains("name") && meta["name"].is_string() && !meta["name"].get<std::string>().empty()) {
                title = meta["name"];
            }
            license = {
                {"authors", meta.value("authors", json::array())},
                {"licenseName", meta.value("licenseUrl", "VRM 1.0")},
                {"licenseUrl", meta.value("otherLicenseUrl", meta.value("licenseUrl", ""))}
            };
        } else if (exts.contains("VRM")) {
            fmt = "vrm";
            json meta = exts["VRM"].value("meta", json::object());
            if (meta.contains("title") && meta["title"].is_string() && !meta["title"].get<std::string>().empty()) {
                title = meta["title"];
            }
            std::string author = meta.value("author", "");
            license = {
                {"authors", author.empty() ? json::array() : json::array({author})},
                {"licenseName", meta.value("licenseName", "VRM 0.x")},
                {"licenseUrl", meta.value("otherLicenseUrl", "")}
            };
        }
    }

    json entry = {
        {"code", charCode},
        {"role_group", "custom"},
        {"is_user_imported", true},
        {"format", fmt},
        {"needs_thumbnail", true},
        {"thumbnail_url", ""},
        {"name_zh", title},
        {"name_ja", title},
        {"name_en", title},
        {"license", license},
        {"default_outfit_id", "default"},
        {"outfits", json::array({
            {
                {"id", "default"},
                {"category", "casl"},
                {"ui_group", "casl"},
                {"format", fmt},
                {"names", {{"zh-Hans", title}, {"zh-Hant", title}, {"ja", title}, {"en", title}}},
                {"url_path", "user/avatars/" + charCode + "/" + safeName}
            }
        })}
    };
    entries_.insert(entries_.begin(), entry);
    SaveIndexUnlocked();
    res.ok = true;
    res.charCode = charCode;
    res.outfitId = "default";
    return res;
}

bool UserLibraryManager::RenameCharacter(const std::string& charCode, const std::string& newName) {
    if (charCode.empty() || newName.empty()) return false;
    std::lock_guard<std::mutex> lk(mtx_);
    for (auto& e : entries_) {
        if (e.value("code", "") == charCode) {
            e["name_zh"] = newName;
            e["name_ja"] = newName;
            e["name_en"] = newName;
            if (e.contains("outfits") && e["outfits"].size() == 1) {
                e["outfits"][0]["names"] = {{"zh-Hans", newName}, {"zh-Hant", newName}, {"ja", newName}, {"en", newName}};
            }
            SaveIndexUnlocked();
            return true;
        }
    }
    return false;
}

bool UserLibraryManager::RemoveOrHideCharacter(const std::string& charCode) {
    if (charCode.empty()) return false;
    std::lock_guard<std::mutex> lk(mtx_);
    for (size_t i = 0; i < entries_.size(); ++i) {
        if (entries_[i].value("code", "") == charCode) {
            entries_.erase(entries_.begin() + i);
            std::error_code ec;
            fs::remove_all(fs::path(avatarsDir_) / StateStore::Utf8ToWide(charCode), ec);
            for (size_t j = userMotions_.size(); j > 0; --j) {
                size_t idx = j - 1;
                if (userMotions_[idx].value("target_char", "") == charCode) {
                    std::string b = userMotions_[idx].value("bundle", "");
                    if (!b.empty()) {
                        fs::remove_all(fs::path(motionsDir_) / StateStore::Utf8ToWide(b), ec);
                    }
                    userMotions_.erase(userMotions_.begin() + idx);
                }
            }
            SaveIndexUnlocked();
            return true;
        }
    }
    hidden_["characters"].push_back(charCode);
    SaveHiddenUnlocked();
    return true;
}

bool UserLibraryManager::RemoveOrHideOutfit(const std::string& outfitId, const std::string& charCode) {
    if (outfitId.empty() || charCode.empty()) return false;
    std::lock_guard<std::mutex> lk(mtx_);
    for (size_t i = 0; i < entries_.size(); ++i) {
        if (entries_[i].value("code", "") == charCode) {
            auto& outfits = entries_[i]["outfits"];
            for (size_t j = 0; j < outfits.size(); ++j) {
                if (outfits[j].value("id", "") == outfitId) {
                    outfits.erase(outfits.begin() + j);
                    if (outfits.empty()) {
                        entries_.erase(entries_.begin() + i);
                        std::error_code ec;
                        fs::remove_all(fs::path(avatarsDir_) / StateStore::Utf8ToWide(charCode), ec);
                    } else if (entries_[i].value("default_outfit_id", "") == outfitId) {
                        entries_[i]["default_outfit_id"] = outfits[0]["id"];
                    }
                    SaveIndexUnlocked();
                    return true;
                }
            }
            return false;
        }
    }
    hidden_["outfits"].push_back(charCode + "::" + outfitId);
    SaveHiddenUnlocked();
    return true;
}

bool UserLibraryManager::RemoveOrHideMotions(const std::vector<std::string>& bundles, const std::string& kind) {
    if (bundles.empty()) return false;
    std::lock_guard<std::mutex> lk(mtx_);
    bool idxDirty = false, hidDirty = false;
    bool isIdle = (kind == "idle");
    for (const auto& b : bundles) {
        bool foundUser = false;
        for (size_t i = 0; i < userMotions_.size(); ++i) {
            if (userMotions_[i].value("bundle", "") == b) {
                userMotions_.erase(userMotions_.begin() + i);
                std::error_code ec;
                fs::remove_all(fs::path(motionsDir_) / StateStore::Utf8ToWide(b), ec);
                idxDirty = true;
                foundUser = true;
                break;
            }
        }
        if (!foundUser) {
            hidden_[isIdle ? "idle_loops" : "motions"].push_back(b);
            hidDirty = true;
        }
    }
    if (idxDirty) SaveIndexUnlocked();
    if (hidDirty) SaveHiddenUnlocked();
    return idxDirty || hidDirty;
}

bool UserLibraryManager::RestoreHiddenBuiltIns() {
    std::lock_guard<std::mutex> lk(mtx_);
    hidden_ = json{{"characters", json::array()}, {"outfits", json::array()}, {"motions", json::array()}, {"idle_loops", json::array()}};
    SaveHiddenUnlocked();
    return true;
}

static std::vector<uint8_t> DecodeBase64(const std::string& in) {
    static const int T[256] = {
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,62,-1,-1,-1,63,52,53,54,55,56,57,58,59,60,61,-1,-1,-1,-1,-1,-1,
        -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,-1,-1,-1,-1,-1,
        -1,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1
    };
    std::vector<uint8_t> out;
    int val = 0, valb = -8;
    for (unsigned char c : in) {
        if (T[c] == -1) continue;
        val = (val << 6) + T[c];
        valb += 6;
        if (valb >= 0) {
            out.push_back((uint8_t)((val >> valb) & 0xFF));
            valb -= 8;
        }
    }
    return out;
}

bool UserLibraryManager::SaveThumbnailDataURL(const std::string& dataURL, const std::string& charCode) {
    const std::string prefix = "data:image/png;base64,";
    if (dataURL.rfind(prefix, 0) != 0 || charCode.empty()) return false;
    auto png = DecodeBase64(dataURL.substr(prefix.size()));
    if (png.size() < 32) return false;

    std::lock_guard<std::mutex> lk(mtx_);
    for (auto& e : entries_) {
        if (e.value("code", "") == charCode) {
            fs::path thumb = fs::path(avatarsDir_) / StateStore::Utf8ToWide(charCode) / L"thumb.png";
            std::ofstream out(thumb, std::ios::binary | std::ios::trunc);
            if (out.is_open()) {
                out.write(reinterpret_cast<const char*>(png.data()), png.size());
                e["thumbnail_url"] = "user/avatars/" + charCode + "/thumb.png";
                e["needs_thumbnail"] = false;
                SaveIndexUnlocked();
                return true;
            }
            break;
        }
    }
    return false;
}

std::string UserLibraryManager::GetMergedCatalogJSON() {
    std::lock_guard<std::mutex> lk(mtx_);
    return BuildMergedCatalogJSONUnlocked();
}

void UserLibraryManager::WriteMergedCatalogUnlocked() {
    if (mergedCatalogPath_.empty()) return;
    std::string payload = BuildMergedCatalogJSONUnlocked();
    std::ofstream out(mergedCatalogPath_, std::ios::binary | std::ios::trunc);
    if (out.is_open()) {
        out.write(payload.data(), payload.size());
    }
}

std::string UserLibraryManager::BuildMergedCatalogJSONUnlocked() {
    json merged = builtInCatalog_;
    std::unordered_set<std::string> hidChars, hidOutfits, hidMots, hidIdles;
    for (const auto& s : hidden_["characters"]) if (s.is_string()) hidChars.insert(s);
    for (const auto& s : hidden_["outfits"]) if (s.is_string()) hidOutfits.insert(s);
    for (const auto& s : hidden_["motions"]) if (s.is_string()) hidMots.insert(s);
    for (const auto& s : hidden_["idle_loops"]) if (s.is_string()) hidIdles.insert(s);

    json allChars = entries_;
    for (const auto& rawCh : builtInCatalog_.value("characters", json::array())) {
        std::string code = rawCh.value("code", "");
        if (code.empty() || hidChars.count(code)) continue;
        json keptOutfits = json::array();
        for (const auto& o : rawCh.value("outfits", json::array())) {
            std::string oid = o.value("id", "");
            if (!hidOutfits.count(code + "::" + oid)) keptOutfits.push_back(o);
        }
        if (keptOutfits.empty()) continue;
        json chCopy = rawCh;
        chCopy["outfits"] = keptOutfits;
        allChars.push_back(chCopy);
    }
    merged["characters"] = allChars;

    json allMots = json::array(), allIdles = json::array();
    for (const auto& um : userMotions_) {
        if (um.value("kind", "motion") == "idle") allIdles.push_back(um);
        else allMots.push_back(um);
    }
    for (const auto& m : builtInCatalog_.value("motions", json::array())) {
        if (!hidMots.count(m.value("bundle", ""))) allMots.push_back(m);
    }
    for (const auto& il : builtInCatalog_.value("idle_loops", json::array())) {
        if (!hidIdles.count(il.value("bundle", ""))) allIdles.push_back(il);
    }
    merged["motions"] = allMots;
    merged["idle_loops"] = allIdles;
    merged["hidden_builtin_count"] = hidChars.size() + hidOutfits.size() + hidMots.size() + hidIdles.size();

    if (!allChars.empty()) {
        merged["default_char"] = allChars[0].value("code", "");
        merged["default_outfit"] = allChars[0].value("default_outfit_id", "");
    } else {
        merged["default_char"] = "";
        merged["default_outfit"] = "";
    }
    return merged.dump();
}

bool UserLibraryManager::ContainsCharacter(const std::string& charCode, const std::string& outfitId) {
    if (charCode.empty()) return false;
    json cat = json::parse(GetMergedCatalogJSON());
    for (const auto& ch : cat.value("characters", json::array())) {
        if (ch.value("code", "") == charCode) {
            if (outfitId.empty()) return true;
            for (const auto& o : ch.value("outfits", json::array())) {
                if (o.value("id", "") == outfitId) return true;
            }
            return !ch.value("outfits", json::array()).empty();
        }
    }
    return false;
}

std::pair<std::string, std::string> UserLibraryManager::FirstAvailableCharacter() {
    json cat = json::parse(GetMergedCatalogJSON());
    auto chars = cat.value("characters", json::array());
    if (chars.empty()) return {"", ""};
    return {chars[0].value("code", ""), chars[0].value("default_outfit_id", "")};
}
