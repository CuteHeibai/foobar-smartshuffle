#pragma once

#include <algorithm>
#include <array>
#include <atomic>
#include <cctype>
#include <chrono>
#include <climits>
#include <cstdint>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <system_error>
#include <utility>
#include <vector>

#include "json.hpp"

#ifdef _FOOBAR2000_H_
#include <foobar2000/SDK/file_info_filter.h>
#include <foobar2000/SDK/threadsLite.h>
#endif

#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#if !defined(_WINDOWS_) && !defined(_WINSOCKAPI_) && !defined(_WINSOCK2API_)
#include <winsock2.h>
#endif
#include <windows.h>
#include <commdlg.h>
#pragma comment(lib, "comdlg32.lib")
#endif

namespace native_ss::tag_cover {

struct ParsedTrackId {
    std::string uri;
    uint32_t subsong = 0;
};

enum class TrackEditDenyReason {
    None,
    InvalidId,
    RemoteUrl,
    CueOrSubsong,
    NonLocalScheme,
    MissingFile,
    NotRegularFile,
    ReadOnly
};

struct TrackValidationResult {
    bool ok = false;
    TrackEditDenyReason reason = TrackEditDenyReason::None;
    std::string error;
    ParsedTrackId parsed;
    std::filesystem::path native_path;
};

inline constexpr std::array<const char*, 7> kAllowedTagFields = {
    "TITLE",
    "ARTIST",
    "ALBUM",
    "ALBUM ARTIST",
    "GENRE",
    "DATE",
    "TRACKNUMBER"
};

inline constexpr size_t kMaxTagValueBytes = 65536u;
inline constexpr size_t kMaxCoverBytes = 20u * 1024u * 1024u;

struct NormalizedTags {
    std::map<std::string, std::string> fields;
};

enum class CoverFormat {
    Unknown,
    Jpeg,
    Png
};

struct ValidatedCover {
    CoverFormat format = CoverFormat::Unknown;
    std::vector<uint8_t> bytes;
};

namespace detail {

inline std::string to_lower_ascii(std::string_view sv) {
    std::string out;
    out.reserve(sv.size());
    for (unsigned char ch : sv) {
        out.push_back(static_cast<char>(std::tolower(ch)));
    }
    return out;
}

inline bool is_ascii_space(unsigned char ch) {
    return ch == ' ' || ch == '\t' || ch == '\r' || ch == '\n' || ch == '\v' || ch == '\f';
}

inline std::string_view trim_ascii(std::string_view sv) {
    size_t begin = 0;
    size_t end = sv.size();
    while (begin < end && is_ascii_space(static_cast<unsigned char>(sv[begin]))) ++begin;
    while (end > begin && is_ascii_space(static_cast<unsigned char>(sv[end - 1]))) --end;
    return sv.substr(begin, end - begin);
}

inline bool starts_with_ci(std::string_view text, std::string_view prefix) {
    if (text.size() < prefix.size()) return false;
    for (size_t i = 0; i < prefix.size(); ++i) {
        if (std::tolower(static_cast<unsigned char>(text[i])) !=
            std::tolower(static_cast<unsigned char>(prefix[i]))) {
            return false;
        }
    }
    return true;
}

inline bool ends_with_ci(std::string_view text, std::string_view suffix) {
    if (text.size() < suffix.size()) return false;
    const size_t off = text.size() - suffix.size();
    for (size_t i = 0; i < suffix.size(); ++i) {
        if (std::tolower(static_cast<unsigned char>(text[off + i])) !=
            std::tolower(static_cast<unsigned char>(suffix[i]))) {
            return false;
        }
    }
    return true;
}

inline std::filesystem::path utf8_to_path(std::string_view utf8) {
    if (utf8.empty()) return {};
#ifdef _WIN32
    int needed = MultiByteToWideChar(CP_UTF8, 0, utf8.data(), static_cast<int>(utf8.size()), nullptr, 0);
    if (needed <= 0) return {};
    std::wstring wide(static_cast<size_t>(needed), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, utf8.data(), static_cast<int>(utf8.size()), wide.data(), needed);
    return std::filesystem::path(wide);
#else
    return std::filesystem::path(std::string(utf8));
#endif
}

inline std::string path_to_utf8(const std::filesystem::path& p) {
    if (p.empty()) return {};
#ifdef _WIN32
    const std::wstring& w = p.native();
    int needed = WideCharToMultiByte(CP_UTF8, 0, w.data(), static_cast<int>(w.size()), nullptr, 0, nullptr, nullptr);
    if (needed <= 0) return {};
    std::string out(static_cast<size_t>(needed), '\0');
    WideCharToMultiByte(CP_UTF8, 0, w.data(), static_cast<int>(w.size()), out.data(), needed, nullptr, nullptr);
    return out;
#else
    return p.string();
#endif
}

inline bool is_cue_path_or_uri(std::string_view s) {
    return ends_with_ci(trim_ascii(s), ".cue");
}

inline int hex_digit_value(unsigned char ch) {
    if (ch >= '0' && ch <= '9') return ch - '0';
    if (ch >= 'a' && ch <= 'f') return ch - 'a' + 10;
    if (ch >= 'A' && ch <= 'F') return ch - 'A' + 10;
    return -1;
}

inline std::string percent_decode_uri(std::string_view sv) {
    std::string out;
    out.reserve(sv.size());
    for (size_t i = 0; i < sv.size(); ++i) {
        if (sv[i] == '%' && i + 2 < sv.size()) {
            const int hi = hex_digit_value(static_cast<unsigned char>(sv[i + 1]));
            const int lo = hex_digit_value(static_cast<unsigned char>(sv[i + 2]));
            if (hi >= 0 && lo >= 0) {
                const char decoded = static_cast<char>((hi << 4) | lo);
                if (decoded != '\0') {
                    out.push_back(decoded);
                } else {
                    out.append(sv.substr(i, 3));
                }
                i += 2;
                continue;
            }
        }
        out.push_back(sv[i]);
    }
    return out;
}

} // namespace detail

inline ParsedTrackId parse_track_id(const std::string& track_id) {
    const size_t cut = track_id.rfind('|');
    if (cut == std::string::npos || cut == 0 || cut + 1 >= track_id.size()) {
        throw std::runtime_error("歌曲标识无效");
    }
    const std::string uri = track_id.substr(0, cut);
    const std::string sub_text = track_id.substr(cut + 1);
    for (unsigned char ch : sub_text) {
        if (!std::isdigit(ch)) {
            throw std::runtime_error("子曲目标识无效");
        }
    }
    unsigned long long sub = 0;
    try {
        size_t used = 0;
        sub = std::stoull(sub_text, &used, 10);
        if (used != sub_text.size() || sub > UINT_MAX) {
            throw std::runtime_error("子曲目标识无效");
        }
    } catch (...) {
        throw std::runtime_error("子曲目标识无效");
    }
    return ParsedTrackId{uri, static_cast<uint32_t>(sub)};
}

inline bool has_uri_scheme(std::string_view uri) {
    const size_t pos = uri.find("://");
    if (pos == std::string_view::npos || pos == 0) return false;
    const unsigned char first = static_cast<unsigned char>(uri[0]);
    if (!std::isalpha(first)) return false;
    for (size_t i = 1; i < pos; ++i) {
        const unsigned char ch = static_cast<unsigned char>(uri[i]);
        if (!std::isalnum(ch) && ch != '+' && ch != '-' && ch != '.') {
            return false;
        }
    }
    return true;
}

inline std::string extract_uri_scheme(std::string_view uri) {
    if (!has_uri_scheme(uri)) return {};
    const size_t pos = uri.find("://");
    return detail::to_lower_ascii(uri.substr(0, pos));
}

inline bool is_remote_uri(std::string_view uri) {
    const std::string scheme = extract_uri_scheme(uri);
    if (scheme.empty()) return false;
    static constexpr std::array<const char*, 11> kRemoteSchemes = {
        "http", "https", "mms", "mmsh", "rtsp", "rtp", "udp", "icyx", "ftp", "ftps", "smb"
    };
    return std::any_of(kRemoteSchemes.begin(), kRemoteSchemes.end(),
                       [&](const char* s) { return scheme == s; });
}

inline std::optional<std::filesystem::path> resolve_local_path_from_uri(std::string_view uri) {
    if (uri.empty()) return std::nullopt;
    if (has_uri_scheme(uri)) {
        const std::string scheme = extract_uri_scheme(uri);
        if (scheme != "file") {
            return std::nullopt;
        }
        std::string_view rest = uri.substr(7); // after "file://"
        if (detail::starts_with_ci(rest, "localhost/")) {
            rest.remove_prefix(10);
        } else if (detail::starts_with_ci(rest, "localhost\\")) {
            rest.remove_prefix(10);
        }
        std::string decoded = detail::percent_decode_uri(rest);
        std::string_view path_sv = decoded;
        if (path_sv.size() >= 3 && (path_sv[0] == '/' || path_sv[0] == '\\') &&
            std::isalpha(static_cast<unsigned char>(path_sv[1])) && path_sv[2] == ':') {
            path_sv.remove_prefix(1);
        }
        if (path_sv.empty()) return std::nullopt;
        return detail::utf8_to_path(path_sv);
    }
    return detail::utf8_to_path(uri);
}

inline TrackValidationResult validate_editable_track(
    const std::string& track_id,
    const std::optional<std::filesystem::path>& resolved_native_path = std::nullopt) {
    TrackValidationResult res;
    try {
        res.parsed = parse_track_id(track_id);
    } catch (const std::exception& e) {
        res.reason = TrackEditDenyReason::InvalidId;
        res.error = e.what();
        return res;
    }

    if (is_remote_uri(res.parsed.uri)) {
        res.reason = TrackEditDenyReason::RemoteUrl;
        res.error = "不支持编辑远程或流媒体曲目";
        return res;
    }

    std::filesystem::path local_path;
    if (resolved_native_path.has_value() && !resolved_native_path->empty()) {
        if (has_uri_scheme(res.parsed.uri)) {
            const std::string scheme = extract_uri_scheme(res.parsed.uri);
            if (scheme != "file" && scheme != "file-relative") {
                res.reason = TrackEditDenyReason::NonLocalScheme;
                res.error = "仅支持本地音频文件，不支持编辑虚拟或压缩包内曲目";
                return res;
            }
        }
        local_path = *resolved_native_path;
    } else {
        auto resolved = resolve_local_path_from_uri(res.parsed.uri);
        if (!resolved.has_value() || resolved->empty()) {
            res.reason = TrackEditDenyReason::NonLocalScheme;
            res.error = "仅支持本地音频文件，不支持编辑虚拟或压缩包内曲目";
            return res;
        }
        local_path = *resolved;
    }
    res.native_path = local_path;

    if (res.parsed.subsong != 0 ||
        detail::is_cue_path_or_uri(res.parsed.uri) ||
        detail::is_cue_path_or_uri(detail::path_to_utf8(local_path))) {
        res.reason = TrackEditDenyReason::CueOrSubsong;
        res.error = "不支持编辑 CUE 分轨或内嵌子曲目";
        return res;
    }

#ifdef _WIN32
    const DWORD attrs = GetFileAttributesW(local_path.c_str());
    if (attrs == INVALID_FILE_ATTRIBUTES) {
        res.reason = TrackEditDenyReason::MissingFile;
        res.error = "本地音频文件不存在，无法保存修改";
        return res;
    }
    if ((attrs & FILE_ATTRIBUTE_DIRECTORY) != 0) {
        res.reason = TrackEditDenyReason::NotRegularFile;
        res.error = "目标路径不是有效的本地音频文件";
        return res;
    }
#endif

    std::error_code ec;
    const auto st = std::filesystem::status(local_path, ec);
    if (ec || !std::filesystem::exists(st)) {
        res.reason = TrackEditDenyReason::MissingFile;
        res.error = "本地音频文件不存在，无法保存修改";
        return res;
    }
    if (!std::filesystem::is_regular_file(st)) {
        res.reason = TrackEditDenyReason::NotRegularFile;
        res.error = "目标路径不是有效的本地音频文件";
        return res;
    }

#ifdef _WIN32
    if ((attrs & FILE_ATTRIBUTE_READONLY) != 0) {
        res.reason = TrackEditDenyReason::ReadOnly;
        res.error = "文件为只读属性，无法保存修改";
        return res;
    }
#endif
    if ((st.permissions() & std::filesystem::perms::owner_write) == std::filesystem::perms::none) {
        res.reason = TrackEditDenyReason::ReadOnly;
        res.error = "文件为只读属性，无法保存修改";
        return res;
    }

    res.ok = true;
    res.reason = TrackEditDenyReason::None;
    return res;
}

inline std::optional<std::string> normalize_tag_field_name(std::string_view raw_key) {
    const std::string_view trimmed = detail::trim_ascii(raw_key);
    if (trimmed.empty()) return std::nullopt;

    std::string normalized;
    normalized.reserve(trimmed.size());
    bool prev_sep = false;
    for (unsigned char ch : trimmed) {
        if (detail::is_ascii_space(ch) || ch == '_') {
            if (!normalized.empty() && !prev_sep) {
                normalized.push_back(' ');
                prev_sep = true;
            }
        } else {
            normalized.push_back(static_cast<char>(std::toupper(ch)));
            prev_sep = false;
        }
    }
    if (!normalized.empty() && normalized.back() == ' ') {
        normalized.pop_back();
    }

    for (const char* allowed : kAllowedTagFields) {
        if (normalized == allowed) {
            return normalized;
        }
    }
    return std::nullopt;
}

inline std::string normalize_tag_value(std::string_view raw_value) {
    std::string cleaned;
    cleaned.reserve(raw_value.size());
    for (size_t i = 0; i < raw_value.size(); ++i) {
        const unsigned char uch = static_cast<unsigned char>(raw_value[i]);
        if (uch == '\r') {
            if (i + 1 < raw_value.size() && raw_value[i + 1] == '\n') {
                ++i;
            }
            cleaned.push_back('\n');
            continue;
        }
        if (uch == '\n') {
            cleaned.push_back('\n');
            continue;
        }
        if (uch < 0x20 || uch == 0x7F) {
            continue;
        }
        cleaned.push_back(static_cast<char>(uch));
    }
    const auto trimmed = detail::trim_ascii(cleaned);
    const auto begin = static_cast<size_t>(trimmed.data() - cleaned.data());
    cleaned.resize(begin + trimmed.size());
    cleaned.erase(0, begin);
    return cleaned;
}

inline NormalizedTags validate_and_normalize_tags(const nlohmann::json& tags_json) {
    if (!tags_json.is_object() || tags_json.empty()) {
        throw std::runtime_error("请提供有效的标签字段对象");
    }
    NormalizedTags result;
    for (auto it = tags_json.begin(); it != tags_json.end(); ++it) {
        auto canonical = normalize_tag_field_name(it.key());
        if (!canonical.has_value()) {
            throw std::runtime_error("不支持编辑标签字段：" + it.key());
        }
        if (!it.value().is_string()) {
            throw std::runtime_error("标签值必须为有效文本");
        }
        const std::string_view raw_value = it.value().get_ref<const std::string&>();
        if (raw_value.size() > kMaxTagValueBytes) {
            throw std::runtime_error("标签值长度超出限制");
        }
        auto norm_value = normalize_tag_value(raw_value);
        const auto [entry, inserted] = result.fields.try_emplace(std::move(*canonical), std::move(norm_value));
        if (!inserted && entry->second != norm_value) {
            throw std::runtime_error("存在冲突的重复标签字段：" + entry->first);
        }
    }
    return result;
}

inline CoverFormat detect_cover_format(const uint8_t* data, size_t size) {
    if (!data) return CoverFormat::Unknown;
    if (size >= 3 && data[0] == 0xFF && data[1] == 0xD8 && data[2] == 0xFF) {
        return CoverFormat::Jpeg;
    }
    if (size >= 8 &&
        data[0] == 0x89 && data[1] == 0x50 && data[2] == 0x4E && data[3] == 0x47 &&
        data[4] == 0x0D && data[5] == 0x0A && data[6] == 0x1A && data[7] == 0x0A) {
        return CoverFormat::Png;
    }
    return CoverFormat::Unknown;
}

namespace detail {

inline size_t checked_cover_size(const std::filesystem::path& image_path) {
    if (image_path.empty()) {
        throw std::runtime_error("请选择封面图片文件");
    }
    std::error_code ec;
    const auto st = std::filesystem::status(image_path, ec);
    if (ec || !std::filesystem::exists(st)) {
        throw std::runtime_error("封面图片文件不存在");
    }
    if (!std::filesystem::is_regular_file(st)) {
        throw std::runtime_error("封面路径不是有效的图片文件");
    }
    const uintmax_t size = std::filesystem::file_size(image_path, ec);
    if (ec) {
        throw std::runtime_error("无法读取封面图片文件");
    }
    if (size == 0) {
        throw std::runtime_error("封面图片文件为空");
    }
    if (size > kMaxCoverBytes) {
        throw std::runtime_error("封面图片大小不能超过 20 MB");
    }
    return static_cast<size_t>(size);
}

inline std::ifstream open_cover_image(const std::filesystem::path& image_path) {
    std::ifstream in;
#ifndef _MSC_VER
    in.rdbuf()->pubsetbuf(nullptr, 0);
#endif
    in.open(image_path, std::ios::binary);
    if (!in) {
        throw std::runtime_error("无法打开封面图片文件");
    }
#ifdef _MSC_VER
    // MSVC requires an open stream to disable read-ahead.
    in.rdbuf()->pubsetbuf(nullptr, 0);
#endif
    return in;
}

inline CoverFormat read_cover_bytes(std::ifstream& in, uint8_t* bytes, size_t size) {
    if (!in.read(reinterpret_cast<char*>(bytes), static_cast<std::streamsize>(size))) {
        throw std::runtime_error("读取封面图片文件失败");
    }
    const auto format = detect_cover_format(bytes, size);
    if (format == CoverFormat::Unknown) {
        throw std::runtime_error("仅支持有效的 JPG 或 PNG 图片文件");
    }
    return format;
}

} // namespace detail

inline CoverFormat validate_cover_image(const std::filesystem::path& image_path) {
    const auto size = detail::checked_cover_size(image_path);
    auto in = detail::open_cover_image(image_path);
    std::array<uint8_t, 16> header;
    return detail::read_cover_bytes(in, header.data(), std::min(size, header.size()));
}

inline ValidatedCover validate_and_read_cover_image(const std::filesystem::path& image_path) {
    const auto size = detail::checked_cover_size(image_path);
    auto in = detail::open_cover_image(image_path);
    ValidatedCover cover;
    cover.bytes.resize(size);
    cover.format = detail::read_cover_bytes(in, cover.bytes.data(), cover.bytes.size());
    return cover;
}

inline bool invalidate_covers_manifest(
    const std::filesystem::path& covers_json_path,
    const std::vector<std::string>& track_keys) {
    if (track_keys.empty()) return false;
    if (!std::filesystem::exists(covers_json_path)) return false;
    std::ifstream in(covers_json_path, std::ios::binary);
    if (!in) throw std::runtime_error("无法读取封面缓存清单");
    auto j = nlohmann::json::parse(in, nullptr, false);
    in.close();
    if (!j.is_object() || !j.contains("tracks") || !j["tracks"].is_object())
        throw std::runtime_error("封面缓存清单格式无效");
    auto& tracks = j["tracks"];
    bool changed = false;
    for (const auto& key : track_keys) {
        if (!key.empty() && tracks.erase(key) > 0) {
            changed = true;
        }
    }
    if (!changed) return false;

    std::filesystem::path tmp = covers_json_path;
    tmp += ".tmp-" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count());
    {
        const std::string serialized = j.dump(-1, ' ', false, nlohmann::json::error_handler_t::replace);
        std::FILE* out = nullptr;
#ifdef _WIN32
        _wfopen_s(&out, tmp.c_str(), L"wbx");
#else
        out = std::fopen(tmp.c_str(), "wbx");
#endif
        if (!out) throw std::runtime_error("无法创建封面缓存临时文件");
        const auto written = std::fwrite(serialized.data(), 1, serialized.size(), out);
        if (std::fclose(out) != 0 || written != serialized.size()) {
            std::error_code ec;
            std::filesystem::remove(tmp, ec);
            throw std::runtime_error("无法保存封面缓存临时文件");
        }
    }

#ifdef _WIN32
    bool moved = false;
    for (int attempt = 0; attempt < 5; ++attempt) {
        if (MoveFileExW(tmp.c_str(), covers_json_path.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
            moved = true;
            break;
        }
        const DWORD err = GetLastError();
        if (err != ERROR_SHARING_VIOLATION && err != ERROR_ACCESS_DENIED) break;
        Sleep(static_cast<DWORD>(15 * (attempt + 1)));
    }
    if (!moved) {
        std::error_code ec;
        std::filesystem::remove(tmp, ec);
        throw std::runtime_error("无法替换封面缓存清单");
    }
#else
    std::error_code ec;
    std::filesystem::rename(tmp, covers_json_path, ec);
    if (ec) {
        std::filesystem::remove(tmp, ec);
        throw std::runtime_error("无法替换封面缓存清单");
    }
#endif
    return true;
}

// Called only after the embedded front cover has committed.
inline nlohmann::json cover_cache_reply(const std::filesystem::path& manifest,
        const std::string& track_id, const std::vector<std::string>& keys) {
    nlohmann::json reply = {{"ok", true}, {"audio_committed", true}, {"updated_track_id", track_id}};
    try {
        reply["cache_invalidated"] = invalidate_covers_manifest(manifest, keys);
    } catch (const std::exception& e) {
        const std::string message = std::string("封面已写入，缓存更新失败：") + e.what();
        reply.update({{"ok", false}, {"cache_invalidated", false}, {"error", message}, {"message", message}});
    }
    return reply;
}

#ifdef _WIN32
inline std::optional<std::filesystem::path> browse_cover_image_dialog(HWND owner) {
    OPENFILENAMEW ofn{};
    std::vector<wchar_t> file_buf(32768, L'\0');
    ofn.lStructSize = sizeof(ofn);
    ofn.hwndOwner = owner;
    ofn.lpstrFilter = L"图片文件 (*.jpg;*.jpeg;*.png)\0*.jpg;*.jpeg;*.png\0JPG 图片 (*.jpg;*.jpeg)\0*.jpg;*.jpeg\0PNG 图片 (*.png)\0*.png\0\0";
    ofn.lpstrFile = file_buf.data();
    ofn.nMaxFile = static_cast<DWORD>(file_buf.size());
    ofn.lpstrTitle = L"选择封面图片";
    ofn.Flags = OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_HIDEREADONLY | OFN_NOCHANGEDIR;
    if (GetOpenFileNameW(&ofn)) {
        return std::filesystem::path(file_buf.data());
    }
    const DWORD err = CommDlgExtendedError();
    if (err == 0) {
        return std::nullopt;
    }
    throw std::runtime_error("打开封面文件选择框失败");
}
#endif

#ifdef _FOOBAR2000_H_
inline TrackValidationResult validate_sdk_editable_track(
    const std::string& track_id,
    metadb_handle_ptr& out_handle,
    abort_callback& aborter = fb2k::noAbort) {
    out_handle.release();

    ParsedTrackId parsed;
    try {
        parsed = parse_track_id(track_id);
    } catch (const std::exception& e) {
        TrackValidationResult res;
        res.reason = TrackEditDenyReason::InvalidId;
        res.error = e.what();
        return res;
    }

    if (is_remote_uri(parsed.uri)) {
        TrackValidationResult res;
        res.parsed = parsed;
        res.reason = TrackEditDenyReason::RemoteUrl;
        res.error = "不支持编辑远程或流媒体曲目";
        return res;
    }

    if (filesystem::g_is_remote_or_unrecognized(parsed.uri.c_str())) {
        TrackValidationResult res;
        res.parsed = parsed;
        res.reason = TrackEditDenyReason::NonLocalScheme;
        res.error = "仅支持本地音频文件，不支持编辑虚拟或压缩包内曲目";
        return res;
    }

    std::optional<std::filesystem::path> resolved;
    pfc::string8 native_pfc;
    if (filesystem::g_get_native_path(parsed.uri.c_str(), native_pfc, aborter) && !native_pfc.is_empty()) {
        resolved = detail::utf8_to_path(native_pfc.c_str());
    }

    auto res = validate_editable_track(track_id, resolved);
    if (!res.ok) return res;

    bool writeable = false;
    try {
        writeable = filesystem::g_exists_writeable(parsed.uri.c_str(), aborter);
    } catch (...) {
        writeable = false;
    }
    if (!writeable) {
        res.ok = false;
        res.reason = TrackEditDenyReason::ReadOnly;
        res.error = "文件为只读属性或不可写入，无法保存修改";
        return res;
    }

    metadb::get()->handle_create(out_handle, make_playable_location(parsed.uri.c_str(), unsigned(parsed.subsong)));
    if (!out_handle.is_valid()) {
        res.ok = false;
        res.reason = TrackEditDenyReason::InvalidId;
        res.error = "无法定位目标曲目句柄";
        return res;
    }
    return res;
}

// Writability checks can open the target. Only hand the prepared handle back
// to the request thread, where the SDK requires update_info_async to start.
inline void prepare_tag_target_async(
    std::string id, std::shared_ptr<std::atomic_bool> alive,
    std::function<void(metadb_handle_ptr, std::string)> ready) {
    fb2k::splitTask([id = std::move(id), alive, ready = std::move(ready)] {
        metadb_handle_ptr handle;
        std::string error;
        try {
            auto validation = validate_sdk_editable_track(id, handle, fb2k::mainAborter());
            if (!validation.ok) error = validation.error;
        } catch (const std::exception& e) {
            error = e.what();
        }
        fb2k::inMainThread([alive, ready, handle, error] {
            if (alive->load()) ready(handle, error);
        });
    });
}

class TagEditFilter : public file_info_filter {
public:
    explicit TagEditFilter(const NormalizedTags& tags) : tags_(tags) {}

    bool apply_filter(metadb_handle_ptr, t_filestats, file_info& info) override {
        for (const auto& [field, value] : tags_.fields) {
            if (value.empty()) info.meta_remove_field(field.c_str());
            else info.meta_set(field.c_str(), value.c_str());
        }
        return true;
    }

private:
    const NormalizedTags tags_;
};

inline void begin_update_tags_async(
    const metadb_handle_ptr& handle,
    const NormalizedTags& tags,
    std::shared_ptr<std::atomic_bool> alive,
    std::function<void(bool ok, const std::string& error)> on_complete) {
    if (!handle.is_valid()) {
        if (on_complete) on_complete(false, "歌曲句柄无效");
        return;
    }

    metadb_handle_list items;
    items.add_item(handle);
    file_info_filter::ptr filter = new service_impl_t<TagEditFilter>(tags);

    auto notify = fb2k::makeCompletionNotify([alive, on_complete = std::move(on_complete)](unsigned code) {
        if (alive && !alive->load()) return;
        if (code == metadb_io::update_info_success) {
            if (on_complete) on_complete(true, "");
        } else if (code == metadb_io::update_info_aborted) {
            if (on_complete) on_complete(false, "标签保存已取消");
        } else {
            if (on_complete) on_complete(false, "写入音频标签失败，请确认文件未被占用且格式支持写入");
        }
    });

    const t_uint32 flags = metadb_io_v2::op_flag_silent |
                           metadb_io_v2::op_flag_background |
                           metadb_io_v2::op_flag_no_errors;
    metadb_io_v2::get()->update_info_async(
        items, filter, core_api::get_main_window(), flags, notify);
}

inline void write_embedded_cover(
    const metadb_handle_ptr& handle,
    const ValidatedCover& cover,
    abort_callback& aborter) {
    if (!handle.is_valid()) {
        throw std::runtime_error("歌曲句柄无效");
    }
    const char* raw_path = handle->get_path();
    if (!album_art_editor::g_is_supported_path(raw_path)) {
        throw std::runtime_error("该音频格式不支持内嵌封面编辑");
    }

    try {
        const auto write_lock = file_lock_manager::get()->acquire_write(raw_path, aborter);
        auto editor = album_art_editor::g_open(nullptr, raw_path, aborter);
        if (!editor.is_valid()) {
            throw std::runtime_error("无法打开音频封面编辑器");
        }
        auto data = album_art_data_impl::g_create(cover.bytes.data(), cover.bytes.size());
        editor->set(album_art_ids::cover_front, data, aborter);
        editor->commit(aborter);
    } catch (const exception_album_art_unsupported_format&) {
        throw std::runtime_error("该音频格式不支持内嵌封面编辑");
    } catch (const exception_album_art_unsupported_entry&) {
        throw std::runtime_error("该音频格式不支持写入前置封面");
    } catch (const pfc::exception& e) {
        throw std::runtime_error(std::string("写入内嵌封面失败：") + e.what());
    }
}

inline void refresh_cover_metadata(const metadb_handle_ptr& handle) {
    metadb_handle_list items;
    items.add_item(handle);
    const t_uint32 flags = metadb_io_v2::op_flag_silent |
                           metadb_io_v2::op_flag_background |
                           metadb_io_v2::op_flag_no_errors;
    metadb_io_v2::get()->load_info_async(
        items, metadb_io::load_info_check_if_changed, core_api::get_main_window(), flags, nullptr);
    metadb_io::get()->dispatch_refresh(handle);
}
#endif

} // namespace native_ss::tag_cover
