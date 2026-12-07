#include "WebResourceRouter.h"
#include "StateStore.h"
#include "UserLibraryManager.h"
#include <shlwapi.h>
#include <filesystem>
#include <fstream>
#include <vector>

namespace fs = std::filesystem;
using Microsoft::WRL::Callback;
using Microsoft::WRL::ComPtr;

static std::wstring MimeTypeForPath(const fs::path& p) {
    std::string ext = StateStore::WideToUtf8(p.extension().wstring());
    for (char& c : ext) c = (char)tolower((unsigned char)c);
    if (ext == ".html" || ext == ".htm") return L"text/html; charset=utf-8";
    if (ext == ".js" || ext == ".mjs") return L"application/javascript; charset=utf-8";
    if (ext == ".css") return L"text/css; charset=utf-8";
    if (ext == ".json") return L"application/json; charset=utf-8";
    if (ext == ".glb" || ext == ".vrm" || ext == ".vrma") return L"model/gltf-binary";
    if (ext == ".png") return L"image/png";
    if (ext == ".svg") return L"image/svg+xml";
    if (ext == ".webp") return L"image/webp";
    return L"application/octet-stream";
}

static HRESULT CreateMemoryStream(const void* data, size_t size, IStream** outStream) {
    *outStream = SHCreateMemStream(reinterpret_cast<const BYTE*>(data), (UINT)size);
    return (*outStream != nullptr) ? S_OK : E_OUTOFMEMORY;
}

void WebResourceRouter::AttachToWebView(ICoreWebView2* webview) {
    if (!webview) return;
    webview->AddWebResourceRequestedFilter(L"https://app.deskvrm.local/*", COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL);

    EventRegistrationToken token{};
    webview->add_WebResourceRequested(
        Callback<ICoreWebView2WebResourceRequestedEventHandler>(
            [](ICoreWebView2* sender, ICoreWebView2WebResourceRequestedEventArgs* args) -> HRESULT {
                ComPtr<ICoreWebView2WebResourceRequest> req;
                args->get_Request(&req);
                LPWSTR rawUri = nullptr;
                req->get_Uri(&rawUri);
                std::wstring uri(rawUri ? rawUri : L"");
                CoTaskMemFree(rawUri);

                const std::wstring prefix = L"https://app.deskvrm.local/";
                if (uri.rfind(prefix, 0) != 0) return S_OK;
                std::wstring rel = uri.substr(prefix.size());
                size_t q = rel.find(L'?');
                if (q != std::wstring::npos) rel = rel.substr(0, q);
                if (rel.empty()) rel = L"stage.html";

                ComPtr<ICoreWebView2Environment> env;
                sender->get_Environment(&env);

                auto sendResp = [&](int status, const wchar_t* reason, const std::wstring& mime, const void* buf, size_t sz) {
                    ComPtr<IStream> stream;
                    CreateMemoryStream(buf, sz, &stream);
                    std::wstring headers = L"Content-Type: " + mime + L"\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-cache";
                    ComPtr<ICoreWebView2WebResourceResponse> resp;
                    env->CreateWebResourceResponse(stream.Get(), status, reason, headers.c_str(), &resp);
                    args->put_Response(resp.Get());
                };

                if (rel.find(L"..") != std::wstring::npos) {
                    const char* msg = "Forbidden";
                    sendResp(403, L"Forbidden", L"text/plain", msg, strlen(msg));
                    return S_OK;
                }

                if (rel == L"api/locale.json") {
                    std::string body = "{\"lang\":\"" + StateStore::Instance().LanguageCode() + "\"}";
                    sendResp(200, L"OK", L"application/json; charset=utf-8", body.data(), body.size());
                    return S_OK;
                }

                if (rel == L"api/catalog.json") {
                    std::string body = UserLibraryManager::Instance().GetMergedCatalogJSON();
                    sendResp(200, L"OK", L"application/json; charset=utf-8", body.data(), body.size());
                    return S_OK;
                }

                fs::path target;
                if (rel.rfind(L"user/", 0) == 0) {
                    fs::path libRoot = fs::weakly_canonical(UserLibraryManager::Instance().LibraryRoot());
                    target = fs::weakly_canonical(libRoot / rel.substr(5));
                    std::wstring rootStr = libRoot.wstring();
                    if (target.wstring().rfind(rootStr, 0) != 0) {
                        const char* msg = "Forbidden";
                        sendResp(403, L"Forbidden", L"text/plain", msg, strlen(msg));
                        return S_OK;
                    }
                } else if (rel.rfind(L"assets/", 0) == 0) {
                    target = fs::path(StateStore::Instance().ExeDir()) / rel;
                } else {
                    target = fs::path(StateStore::Instance().ExeDir()) / L"web" / rel;
                }

                std::ifstream in(target, std::ios::binary | std::ios::ate);
                if (!in.is_open()) {
                    const char* msg = "Not Found";
                    sendResp(404, L"Not Found", L"text/plain", msg, strlen(msg));
                    return S_OK;
                }
                std::streamsize sz = in.tellg();
                in.seekg(0, std::ios::beg);
                std::vector<char> bytes((size_t)sz);
                if (sz > 0) in.read(bytes.data(), sz);
                sendResp(200, L"OK", MimeTypeForPath(target), bytes.data(), bytes.size());
                return S_OK;
            }).Get(),
        &token);
}
