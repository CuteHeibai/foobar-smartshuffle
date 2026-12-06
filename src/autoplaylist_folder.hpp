#pragma once

#include <algorithm>
#include <cstdint>
#include <cstring>
#include <cwctype>
#include <filesystem>
#include <fstream>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <shobjidl.h>
#endif

namespace native_ss::autoplaylist_folder {

namespace fs = std::filesystem;

inline constexpr const char* kDefaultSort = "%album% %tracknumber%";

inline std::wstring utf8_to_wide(std::string_view s) {
#ifdef _WIN32
    if (s.empty()) return {};
    const int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0);
    if (n <= 0) return {};
    std::wstring out(static_cast<size_t>(n), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), out.data(), n);
    return out;
#else
    return std::wstring(s.begin(), s.end());
#endif
}

inline std::string wide_to_utf8(std::wstring_view s) {
#ifdef _WIN32
    if (s.empty()) return {};
    const int n = WideCharToMultiByte(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0, nullptr, nullptr);
    if (n <= 0) return {};
    std::string out(static_cast<size_t>(n), '\0');
    WideCharToMultiByte(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), out.data(), n, nullptr, nullptr);
    return out;
#else
    return std::string(s.begin(), s.end());
#endif
}

inline fs::path normalize_folder_path(const fs::path& raw) {
    std::wstring s = raw.lexically_normal().wstring();
    for (auto& ch : s) {
        if (ch == L'/') ch = L'\\';
    }
    while (s.size() > 3 && s.back() == L'\\') {
        s.pop_back();
    }
    if (s.size() == 2 && s[1] == L':') {
        s.push_back(L'\\');
    }
    return fs::path(s);
}

inline std::wstring lower_wide(std::wstring s) {
    std::transform(s.begin(), s.end(), s.begin(), [](wchar_t c) { return static_cast<wchar_t>(std::towlower(c)); });
    return s;
}

inline std::string folder_display_name(const fs::path& folder) {
    const auto norm = normalize_folder_path(folder);
    auto leaf = norm.filename().wstring();
    if (!leaf.empty() && leaf != L"\\" && leaf != L"/") {
        return wide_to_utf8(leaf);
    }
    return wide_to_utf8(norm.wstring());
}

// Builds a foobar2000 query matching every track inside `folder` (and its subfolders),
// using a trailing backslash so "Ave Mujica" never accidentally matches "Ave Mujica 2".
inline std::string build_folder_query(const fs::path& folder) {
    const auto norm = normalize_folder_path(folder);
    std::string utf8 = wide_to_utf8(norm.wstring());
    if (utf8.empty()) return {};
    if (utf8.back() != '\\') utf8.push_back('\\');
    std::string escaped;
    escaped.reserve(utf8.size());
    for (char c : utf8) {
        if (c == '"') escaped += "\"\"";
        else escaped.push_back(c);
    }
    return "%path% HAS \"" + escaped + "\"";
}

inline bool is_folder_in_roots(const fs::path& folder, const std::vector<fs::path>& roots) {
    const std::wstring target = lower_wide(normalize_folder_path(folder).wstring());
    if (target.empty()) return false;
    for (const auto& r : roots) {
        std::wstring root = lower_wide(normalize_folder_path(r).wstring());
        if (root.empty()) continue;
        if (target == root) return true;
        if (root.back() != L'\\') root.push_back(L'\\');
        if (target.size() >= root.size() && target.compare(0, root.size(), root) == 0) {
            return true;
        }
    }
    return false;
}

// Parses foobar2000 v2's profile/library-v2.0/folders binary format:
// uint32_t count; repeated count times: uint32_t byteLen + UTF-8 path (usually "file://...").
inline std::vector<fs::path> parse_library_folders_blob(const std::vector<uint8_t>& data) {
    std::vector<fs::path> roots;
    if (data.size() < 4) return roots;
    uint32_t count = 0;
    std::memcpy(&count, data.data(), 4);
    size_t pos = 4;
    if (count > 4096) return roots;
    for (uint32_t i = 0; i < count && pos + 4 <= data.size(); ++i) {
        uint32_t len = 0;
        std::memcpy(&len, data.data() + pos, 4);
        pos += 4;
        if (len == 0 || pos + len > data.size()) break;
        std::string entry(reinterpret_cast<const char*>(data.data() + pos), len);
        pos += len;
        if (entry.rfind("file://", 0) == 0) entry = entry.substr(7);
        if (!entry.empty()) {
            roots.push_back(normalize_folder_path(fs::path(utf8_to_wide(entry))));
        }
    }
    return roots;
}

inline std::vector<fs::path> read_library_roots(const fs::path& profileDir) {
    const auto foldersFile = profileDir / L"library-v2.0" / L"folders";
    std::ifstream in(foldersFile, std::ios::binary);
    if (!in) return {};
    std::vector<uint8_t> bytes((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
    return parse_library_folders_blob(bytes);
}

#ifdef _WIN32

inline std::optional<fs::path> pick_folder_dialog(HWND owner, const wchar_t* title = L"选择要同步的音乐文件夹（创建智能列表）") {
    const HRESULT initHr = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
    const bool didInit = SUCCEEDED(initHr);
    if (FAILED(initHr) && initHr != RPC_E_CHANGED_MODE) return std::nullopt;

    std::optional<fs::path> result;
    IFileOpenDialog* dialog = nullptr;
    if (SUCCEEDED(CoCreateInstance(CLSID_FileOpenDialog, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&dialog))) && dialog) {
        DWORD opts = 0;
        if (SUCCEEDED(dialog->GetOptions(&opts))) {
            dialog->SetOptions(opts | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST);
        }
        if (title && *title) dialog->SetTitle(title);
        if (SUCCEEDED(dialog->Show(owner))) {
            IShellItem* item = nullptr;
            if (SUCCEEDED(dialog->GetResult(&item)) && item) {
                PWSTR pathStr = nullptr;
                if (SUCCEEDED(item->GetDisplayName(SIGDN_FILESYSPATH, &pathStr)) && pathStr) {
                    result = normalize_folder_path(fs::path(pathStr));
                    CoTaskMemFree(pathStr);
                }
                item->Release();
            }
        }
        dialog->Release();
    }
    if (didInit) CoUninitialize();
    return result;
}

#endif  // _WIN32

}  // namespace native_ss::autoplaylist_folder
