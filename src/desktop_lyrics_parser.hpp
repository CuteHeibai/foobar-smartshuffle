#pragma once

#include <windows.h>

#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <functional>
#include <initializer_list>
#include <limits>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <system_error>
#include <utility>
#include <vector>

#include "../vendor/json.hpp"

namespace native_ss::desktop_lyrics {

struct Config {
    bool enabled = false;
    bool locked = false;
    bool font_bold = true;
    bool karaoke_fill = true;
    std::string mode = "bilingual";
    std::string color_preset = "apple_blue";
    int font_size = 28;
    double opacity = .95;
    int offset_ms = 0;
    int width = 760;
    std::optional<int> x;
    std::optional<int> y;
};

inline Config default_config() { return {}; }

namespace detail {

using nlohmann::json;

[[noreturn]] inline void invalid_field(std::string_view field) {
    throw std::invalid_argument("Invalid desktop lyrics setting: " + std::string(field));
}

inline bool config_bool(const json& value, std::string_view key) {
    if (!value.is_boolean()) invalid_field(key);
    return value.get<bool>();
}

inline int config_int(const json& value, std::string_view key, int minimum, int maximum) {
    if (value.is_number_unsigned()) {
        const auto number = value.get<uint64_t>();
        if (number > static_cast<uint64_t>(maximum)) return maximum;
        return std::max(minimum, static_cast<int>(number));
    }
    if (!value.is_number_integer()) invalid_field(key);
    return static_cast<int>(std::clamp<int64_t>(value.get<int64_t>(), minimum, maximum));
}

inline bool one_of(std::string_view value, std::initializer_list<std::string_view> choices) {
    return std::find(choices.begin(), choices.end(), value) != choices.end();
}

inline void set_config_field(Config& config, std::string_view key, const json& value) {
    if (key == "enabled") config.enabled = config_bool(value, key);
    else if (key == "locked") config.locked = config_bool(value, key);
    else if (key == "font_bold") config.font_bold = config_bool(value, key);
    else if (key == "karaoke_fill") config.karaoke_fill = config_bool(value, key);
    else if (key == "font_size") config.font_size = config_int(value, key, 18, 56);
    else if (key == "offset_ms") config.offset_ms = config_int(value, key, -10000, 10000);
    else if (key == "width") config.width = config_int(value, key, 420, 1400);
    else if (key == "opacity") {
        if (!value.is_number() || !std::isfinite(value.get<double>())) invalid_field(key);
        config.opacity = std::clamp(value.get<double>(), .3, 1.);
    } else if (key == "mode" || key == "color_preset") {
        if (!value.is_string()) invalid_field(key);
        const auto& text = value.get_ref<const std::string&>();
        if (key == "mode") {
            if (!one_of(text, {"bilingual", "double", "single"})) invalid_field(key);
            config.mode = text;
        } else {
            if (!one_of(text, {"apple_blue", "apple_white", "gold", "mint", "netease_red"})) invalid_field(key);
            config.color_preset = text;
        }
    } else if (key == "x" || key == "y") {
        auto& coordinate = key == "x" ? config.x : config.y;
        if (value.is_null()) coordinate.reset();
        else coordinate = config_int(value, key, std::numeric_limits<int>::min(), std::numeric_limits<int>::max());
    }
}

} // namespace detail

inline Config load_config(const nlohmann::json& stored) {
    auto config = default_config();
    if (!stored.is_object()) return config;
    for (const auto& [key, value] : stored.items()) {
        try {
            detail::set_config_field(config, key, value);
        } catch (const std::invalid_argument&) {
            // One malformed stored setting should not erase the other preferences.
        }
    }
    return config;
}

inline nlohmann::json save_config(const Config& config) {
    using nlohmann::json;
    return {
        {"enabled", config.enabled}, {"locked", config.locked}, {"font_bold", config.font_bold},
        {"karaoke_fill", config.karaoke_fill}, {"mode", config.mode}, {"color_preset", config.color_preset},
        {"font_size", config.font_size}, {"opacity", config.opacity}, {"offset_ms", config.offset_ms},
        {"width", config.width}, {"x", config.x ? json(*config.x) : json(nullptr)},
        {"y", config.y ? json(*config.y) : json(nullptr)}
    };
}

inline void apply_patch(Config& config, const nlohmann::json& patch) {
    if (!patch.is_object()) throw std::invalid_argument("Desktop lyrics settings must be an object");
    auto updated = config;
    for (const auto& [key, value] : patch.items()) detail::set_config_field(updated, key, value);
    const auto reset = patch.find("reset_position");
    if (reset != patch.end() && detail::config_bool(*reset, "reset_position")) {
        updated.x.reset();
        updated.y.reset();
    }
    config = std::move(updated);
}

struct WordTiming {
    size_t char_start = 0;
    size_t char_count = 0;
    int64_t start_ms = 0;
    int64_t end_ms = 0;
    bool operator==(const WordTiming&) const = default;
};

struct LyricsLine {
    std::string text;
    std::string translation;
    int64_t start_ms = 0;
    int64_t end_ms = 0;
    std::vector<WordTiming> words;
    bool operator==(const LyricsLine&) const = default;
};

struct LyricsDocument {
    std::vector<LyricsLine> lines;
    bool synced = false;
    bool has_translation = false;
    int lrc_offset_ms = 0;
    std::string source;
    bool operator==(const LyricsDocument&) const = default;
};

struct Frame {
    int active_index = -1;
    std::string_view current_line;
    std::string_view translation_line;
    std::string_view next_line;
    double progress = 0.;
};

namespace detail {

inline constexpr size_t max_lyrics_bytes = 1024 * 1024;
inline constexpr size_t max_expanded_bytes = 8 * max_lyrics_bytes;

inline std::wstring from_codepage(std::string_view bytes, UINT codepage, DWORD flags) {
    const int length = static_cast<int>(bytes.size());
    const int count = MultiByteToWideChar(codepage, flags, bytes.data(), length, nullptr, 0);
    if (count <= 0) return {};
    std::wstring result(count, L'\0');
    if (MultiByteToWideChar(codepage, flags, bytes.data(), length, result.data(), count) != count) return {};
    return result;
}

inline std::string to_utf8(std::wstring_view text) {
    if (text.empty() || text.find(L'\0') != text.npos) return {};
    const int length = static_cast<int>(text.size());
    const int count = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, text.data(), length,
                                         nullptr, 0, nullptr, nullptr);
    if (count <= 0) return {};
    std::string result(count, '\0');
    if (WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, text.data(), length,
                            result.data(), count, nullptr, nullptr) != count) return {};
    return result;
}

inline std::string_view trim(std::string_view text) {
    constexpr std::string_view space = " \t\r\n\v\f";
    const auto start = text.find_first_not_of(space);
    if (start == text.npos) return {};
    return text.substr(start, text.find_last_not_of(space) - start + 1);
}

inline std::optional<int> parse_integer(std::string_view text) {
    if (text.empty()) return {};
    int result = 0;
    const char* end = text.data() + text.size();
    const auto conversion = std::from_chars(text.data(), end, result);
    if (conversion.ec != std::errc{} || conversion.ptr != end) return {};
    return result;
}

inline std::optional<int> parse_digits(std::string_view text) {
    if (text.empty() || text.find_first_not_of("0123456789") != text.npos) return {};
    return parse_integer(text);
}

inline std::optional<int64_t> timestamp(std::string_view text) {
    const auto colon = text.find(':');
    if (colon == text.npos) return {};
    auto minutes = parse_digits(text.substr(0, colon));
    text.remove_prefix(colon + 1);
    const auto dot = text.find('.');
    auto seconds = parse_digits(text.substr(0, dot));
    if (!minutes || !seconds || *seconds >= 60) return {};
    int milliseconds = 0;
    if (dot != text.npos) {
        auto fraction = text.substr(dot + 1);
        auto digits = parse_digits(fraction);
        if (!digits || fraction.size() > 3) return {};
        milliseconds = *digits;
        for (size_t i = fraction.size(); i < 3; ++i) milliseconds *= 10;
    }
    return int64_t(*minutes) * 60000 + *seconds * 1000 + milliseconds;
}

inline bool metadata(std::string_view text, int& offset_ms) {
    if (!text.starts_with('[')) return false;
    const auto colon = text.find(':');
    const auto close = text.find(']');
    if (colon == text.npos || close != text.size() - 1 || colon <= 1 || colon > close) return false;
    const auto key = text.substr(1, colon - 1);
    constexpr std::string_view letters = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_";
    if (key.find_first_not_of(letters) != key.npos) return false;
    if (key == "offset") {
        auto value = trim(text.substr(colon + 1, close - colon - 1));
        if (value.starts_with('+')) {
            if (auto number = parse_digits(value.substr(1))) offset_ms = *number;
        } else if (auto number = parse_integer(value)) {
            offset_ms = *number;
        }
    }
    return true;
}

inline size_t count_characters(std::string_view text) {
    return static_cast<size_t>(std::count_if(text.begin(), text.end(),
        [](unsigned char byte) { return (byte & 0xc0) != 0x80; }));
}

inline LyricsLine parse_lyric(std::string_view text, int64_t line_start) {
    LyricsLine line;
    auto segment_start = line_start;
    size_t char_start = 0;
    auto append_segment = [&](std::string_view part, int64_t end) {
        if (part.empty()) return;
        const size_t count = count_characters(part);
        line.text.append(part);
        line.words.push_back({char_start, count, segment_start, end});
        char_start += count;
    };

    size_t start = 0;
    bool enhanced = false;
    for (size_t open = text.find('<'); open != text.npos; open = text.find('<', open + 1)) {
        const auto close = text.find_first_of("<>", open + 1);
        if (close == text.npos || text[close] != '>') continue;
        const auto stamp = timestamp(text.substr(open + 1, close - open - 1));
        if (!stamp) continue;
        enhanced = true;
        const int64_t time = std::max(segment_start, *stamp);
        append_segment(text.substr(start, open - start), time);
        segment_start = time;
        start = close + 1;
    }
    if (enhanced) append_segment(text.substr(start), -1);
    else line.text = text;
    return line;
}

inline int64_t shifted_position(int64_t position, int64_t offset) {
    if (offset > 0 && position > std::numeric_limits<int64_t>::max() - offset)
        return std::numeric_limits<int64_t>::max();
    if (offset < 0 && position < std::numeric_limits<int64_t>::min() - offset)
        return std::numeric_limits<int64_t>::min();
    return position + offset;
}

inline double segment_progress(int64_t position, int64_t start, int64_t end) {
    if (position >= end) return 1.;
    if (position <= start) return 0.;
    return double(position - start) / double(end - start);
}

} // namespace detail

inline std::string decode_text_bytes(std::string_view bytes, UINT fallback_codepage = CP_ACP) {
    if (bytes.empty() || bytes.size() > detail::max_lyrics_bytes) return {};
    const bool little_endian = bytes.starts_with("\xff\xfe");
    if (little_endian || bytes.starts_with("\xfe\xff")) {
        bytes.remove_prefix(2);
        if (bytes.size() % 2 != 0) return {};
        std::wstring text;
        text.reserve(bytes.size() / 2);
        for (size_t i = 0; i < bytes.size(); i += 2) {
            const auto low = static_cast<unsigned char>(bytes[i + (little_endian ? 0 : 1)]);
            const auto high = static_cast<unsigned char>(bytes[i + (little_endian ? 1 : 0)]);
            text.push_back(static_cast<wchar_t>((high << 8) | low));
        }
        return detail::to_utf8(text);
    }
    if (bytes.starts_with("\xef\xbb\xbf")) bytes.remove_prefix(3);
    if (bytes.empty() || bytes.find('\0') != bytes.npos) return {};
    if (MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, bytes.data(), static_cast<int>(bytes.size()),
                            nullptr, 0) > 0)
        return std::string(bytes);
    return detail::to_utf8(detail::from_codepage(bytes, fallback_codepage, 0));
}

inline LyricsDocument parse_lrc(std::string_view text, int64_t duration_ms = 0) {
    LyricsDocument doc;
    // UTF-16 and legacy code pages can expand when decoded. Repeated LRC timestamps
    // can expand further when one lyric is copied into multiple timeline entries.
    if (text.size() > 3 * detail::max_lyrics_bytes) return doc;
    if (text.starts_with("\xef\xbb\xbf")) text.remove_prefix(3);
    std::vector<LyricsLine> plain;
    size_t expanded_bytes = 0;
    while (!text.empty()) {
        const auto newline = text.find_first_of("\r\n");
        auto row = detail::trim(text.substr(0, newline));
        text.remove_prefix(newline == text.npos ? text.size() : newline + 1);
        if (row.empty() || detail::metadata(row, doc.lrc_offset_ms)) continue;

        std::vector<int64_t> times;
        while (row.starts_with('[')) {
            const auto close = row.find(']');
            if (close == row.npos) break;
            const auto stamp = detail::timestamp(row.substr(1, close - 1));
            if (!stamp) break;
            times.push_back(*stamp);
            row = detail::trim(row.substr(close + 1));
        }
        if (times.empty()) {
            if (doc.lines.empty()) {
                expanded_bytes += sizeof(LyricsLine) + row.size();
                if (expanded_bytes > detail::max_expanded_bytes) return {};
                plain.push_back({std::string(row)});
            }
            continue;
        }

        if (!plain.empty()) {
            plain.clear();
            expanded_bytes = 0;
        }
        const auto first = times.front();
        auto line = detail::parse_lyric(row, first);
        const size_t entry_bytes = sizeof(LyricsLine) + line.text.size() + line.words.size() * sizeof(WordTiming);
        for (const auto time : times) {
            expanded_bytes += entry_bytes;
            if (expanded_bytes > detail::max_expanded_bytes) return {};
            line.start_ms = time;
            doc.lines.push_back(line);
            for (auto& word : doc.lines.back().words) {
                word.start_ms += time - first;
                if (word.end_ms >= 0) word.end_ms += time - first;
            }
        }
    }
    if (doc.lines.empty()) {
        doc.lines = std::move(plain);
        return doc;
    }

    if (std::none_of(doc.lines.begin(), doc.lines.end(),
                     [](const auto& line) { return !detail::trim(line.text).empty(); }))
        return {};
    std::stable_sort(doc.lines.begin(), doc.lines.end(),
                     [](const auto& a, const auto& b) { return a.start_ms < b.start_ms; });
    std::vector<LyricsLine> grouped;
    grouped.reserve(doc.lines.size());
    for (auto& line : doc.lines) {
        if (grouped.empty() || line.start_ms != grouped.back().start_ms) {
            grouped.push_back(std::move(line));
            continue;
        }
        auto& original = grouped.back();
        if (line.text.empty()) continue;
        if (original.text.empty()) original = std::move(line);
        else if (original.text == line.text && original.words.empty()) original.words = std::move(line.words);
        else if (original.text != line.text && original.translation.empty()) {
            original.translation = std::move(line.text);
            doc.has_translation = true;
        }
    }
    doc.lines = std::move(grouped);
    doc.synced = true;

    for (size_t i = 0; i < doc.lines.size(); ++i) {
        auto& line = doc.lines[i];
        if (i + 1 < doc.lines.size()) line.end_ms = doc.lines[i + 1].start_ms;
        else if (duration_ms > line.start_ms) line.end_ms = duration_ms;
        else {
            constexpr int64_t default_line_duration = 4000;
            line.end_ms = line.start_ms + default_line_duration;
            if (!line.words.empty()) {
                const auto& last_word = line.words.back();
                const auto word_end = last_word.end_ms < 0
                    ? last_word.start_ms + default_line_duration : last_word.end_ms;
                line.end_ms = std::max(line.end_ms, word_end);
            }
        }
        for (auto& word : line.words) {
            word.start_ms = std::clamp(word.start_ms, line.start_ms, line.end_ms);
            word.end_ms = word.end_ms < 0 ? line.end_ms : std::clamp(word.end_ms, word.start_ms, line.end_ms);
        }
    }
    return doc;
}

// Text views remain valid until the document changes.
inline Frame evaluate_at(const LyricsDocument& doc, int64_t position_ms, int offset_ms = 0) {
    if (doc.lines.empty()) return {};
    size_t index = 0;
    const auto position = detail::shifted_position(position_ms, int64_t(doc.lrc_offset_ms) + offset_ms);
    if (doc.synced) {
        const auto next = std::upper_bound(doc.lines.begin(), doc.lines.end(), position,
            [](int64_t time, const LyricsLine& line) { return time < line.start_ms; });
        if (next == doc.lines.begin()) {
            Frame frame;
            frame.next_line = next->text;
            return frame;
        }
        index = static_cast<size_t>(next - doc.lines.begin() - 1);
    }
    const auto& line = doc.lines[index];
    Frame frame;
    frame.active_index = static_cast<int>(index);
    frame.current_line = line.text;
    frame.translation_line = line.translation;
    if (index + 1 < doc.lines.size()) frame.next_line = doc.lines[index + 1].text;
    if (!doc.synced) return frame;
    if (line.words.empty()) {
        frame.progress = detail::segment_progress(position, line.start_ms, line.end_ms);
    } else {
        const auto next = std::upper_bound(line.words.begin(), line.words.end(), position,
            [](int64_t time, const WordTiming& word) { return time < word.start_ms; });
        if (next != line.words.begin()) {
            const auto& word = *(next - 1);
            const auto fraction = detail::segment_progress(position, word.start_ms, word.end_ms);
            const auto& last = line.words.back();
            frame.progress = (double(word.char_start) + double(word.char_count) * fraction)
                             / double(last.char_start + last.char_count);
        }
    }
    return frame;
}

namespace detail {

namespace fs = std::filesystem;

inline std::wstring nfc(std::wstring_view name) {
    if (name.empty()) return {};
    const int size = static_cast<int>(name.size());
    int count = NormalizeString(NormalizationC, name.data(), size, nullptr, 0);
    while (count > 0) {
        std::wstring normalized(count, L'\0');
        const int result = NormalizeString(NormalizationC, name.data(), size, normalized.data(), count);
        if (result > 0) {
            normalized.resize(result);
            return normalized;
        }
        if (result >= -count) break;
        count = -result;
    }
    return std::wstring(name);
}

inline std::wstring filename_component(std::string_view text) {
    text = trim(text);
    if (text.empty() || text.size() > 4 * 255) return {};
    auto name = from_codepage(text, CP_UTF8, MB_ERR_INVALID_CHARS);
    if (name.empty() || name.size() > 255 || name.back() == L'.' ||
        name.find_first_of(L"\\/:*?\"<>|") != name.npos ||
        std::any_of(name.begin(), name.end(), [](wchar_t ch) { return ch < L' '; }))
        return {};
    return name;
}

inline bool entry_matches(const fs::path& path, bool directory) {
    DWORD attrs = GetFileAttributesW(path.c_str());
    return attrs != INVALID_FILE_ATTRIBUTES && (attrs & FILE_ATTRIBUTE_REPARSE_POINT) == 0 &&
           ((attrs & FILE_ATTRIBUTE_DIRECTORY) != 0) == directory;
}

inline fs::path matching_entry(const fs::path& dir, std::wstring_view name,
                              const std::function<bool()>& cancelled, bool directory = false) {
    if (cancelled && cancelled()) return {};
    const auto exact = dir / name;
    if (entry_matches(exact, directory)) return exact;

    const auto expected = nfc(name);
    std::error_code error;
    fs::directory_iterator iter(dir.empty() ? fs::path(L".") : dir,
                                fs::directory_options::skip_permission_denied, error), end;
    constexpr size_t max_directory_entries = 32768;
    for (size_t i = 0; !error && iter != end && i < max_directory_entries; ++i, iter.increment(error)) {
        if (cancelled && cancelled()) return {};
        const auto actual = nfc(iter->path().filename().native());
        if (CompareStringOrdinal(actual.c_str(), -1, expected.c_str(), -1, TRUE) == CSTR_EQUAL &&
            entry_matches(iter->path(), directory))
            return iter->path();
    }
    return {};
}

inline LyricsDocument read_lyrics(const fs::path& file, int64_t duration_ms, std::string_view source) {
    if (file.empty() || !entry_matches(file, false)) return {};
    std::error_code error;
    const auto size = fs::file_size(file, error);
    if (error || size == 0 || size > max_lyrics_bytes) return {};
    std::ifstream input(file, std::ios::binary);
    std::string bytes(static_cast<size_t>(size), '\0');
    if (!input.read(bytes.data(), static_cast<std::streamsize>(size)) || input.peek() != std::char_traits<char>::eof())
        return {};
    auto doc = parse_lrc(decode_text_bytes(bytes), duration_ms);
    if (!doc.lines.empty()) doc.source = source;
    return doc;
}

} // namespace detail

inline LyricsDocument resolve_local_lyrics(const std::filesystem::path& audio_path,
                                           const std::filesystem::path& profile_lyrics_dir,
                                           std::string_view artist, std::string_view title,
                                           const std::vector<std::string>& embedded, int64_t duration_ms = 0,
                                           const std::function<std::vector<std::string>()>& load_embedded = {},
                                           const std::function<bool()>& cancelled = {}) {
    try {
        if (audio_path.has_filename()) {
            const auto dir = audio_path.parent_path();
            const auto stem = audio_path.stem().native();
            auto doc = detail::read_lyrics(detail::matching_entry(dir, stem + L".lrc", cancelled), duration_ms, "sidecar_lrc");
            if (!doc.lines.empty()) return doc;
            doc = detail::read_lyrics(detail::matching_entry(dir, stem + L".txt", cancelled), duration_ms, "sidecar_txt");
            if (!doc.lines.empty()) return doc;
        }
        const auto read_tags = [&](const std::vector<std::string>& tags) -> LyricsDocument {
            for (const auto& tag : tags) {
                if (cancelled && cancelled()) return {};
                auto doc = parse_lrc(decode_text_bytes(tag), duration_ms);
                if (!doc.lines.empty()) {
                    doc.source = "embedded";
                    return doc;
                }
            }
            return {};
        };
        auto doc = read_tags(embedded);
        if (!doc.lines.empty()) return doc;
        if (load_embedded && !(cancelled && cancelled())) {
            doc = read_tags(load_embedded());
            if (!doc.lines.empty()) return doc;
        }
        if (profile_lyrics_dir.empty() || (cancelled && cancelled())) return {};
        const auto title_name = detail::filename_component(title);
        if (title_name.empty()) return {};
        const auto artist_name = detail::filename_component(artist);
        const auto load_profile = [&](const std::filesystem::path& dir, const std::wstring& name) {
            return detail::read_lyrics(detail::matching_entry(dir, name + L".lrc", cancelled), duration_ms, "profile_lyrics");
        };
        if (!artist_name.empty()) {
            for (const auto* separator : {L" - ", L"-"}) {
                auto doc = load_profile(profile_lyrics_dir, artist_name + separator + title_name);
                if (!doc.lines.empty()) return doc;
            }
        }
        doc = load_profile(profile_lyrics_dir, title_name);
        if (!doc.lines.empty()) return doc;
        if (!artist_name.empty()) {
            const auto subdir = detail::matching_entry(profile_lyrics_dir, artist_name, cancelled, true);
            if (!subdir.empty()) return load_profile(subdir, title_name);
        }
    } catch (const std::filesystem::filesystem_error&) {
        // A missing, inaccessible or concurrently changed directory is not a playback failure.
    }
    return {};
}

} // namespace native_ss::desktop_lyrics
