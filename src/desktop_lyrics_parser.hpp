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
    bool auto_search_eslyric = false;
    bool experimental_lyrics = false;
    bool online_lyrics = false;
    bool align_lyrics = false;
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
    else if (key == "experimental_lyrics") config.experimental_lyrics = config_bool(value, key);
    else if (key == "online_lyrics") config.online_lyrics = config_bool(value, key);
    else if (key == "align_lyrics") config.align_lyrics = config_bool(value, key);
    else if (key == "auto_search_eslyric") config.auto_search_eslyric = config_bool(value, key);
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
            if (!one_of(text, {"apple_blue", "apple_white", "cover", "gold", "mint", "netease_red"})) invalid_field(key);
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
        {"enabled", config.enabled}, {"auto_search_eslyric", config.auto_search_eslyric},
        {"experimental_lyrics",config.experimental_lyrics},
        {"online_lyrics",config.online_lyrics},{"align_lyrics",config.align_lyrics},
        {"locked", config.locked}, {"font_bold", config.font_bold},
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
    size_t visible_chars = 0;
    bool operator==(const WordTiming&) const = default;
};

struct LyricsLine {
    std::string text;
    std::string translation;
    int64_t start_ms = 0;
    int64_t end_ms = 0;
    std::vector<WordTiming> words;
    bool ai_timed=false;
    bool has_word_timing() const {
        int64_t first=-1,last=-1;
        size_t visible=0,timed=0;
        for(const auto& w:words){
            visible+=w.visible_chars;
            if(!w.visible_chars||w.end_ms<=w.start_ms)continue;
            timed+=w.visible_chars;
            if(first<0)first=w.start_ms;
            last=w.start_ms;
        }
        return first>=0&&last-first>=80&&timed*5>=visible*4;
    }
    bool operator==(const LyricsLine&) const = default;
};

struct LyricsDocument {
    std::vector<LyricsLine> lines;
    bool synced = false;
    bool has_translation = false;
    int lrc_offset_ms = 0;
    std::string source;
    struct Coverage {size_t total=0,timed=0,ai=0;};
    void use_line_timing() {
        for(auto& line:lines){
            line.words.clear();
            line.ai_timed=false;
        }
    }
    Coverage coverage() const {
        Coverage c;
        for(const auto& l:lines)if(!l.text.empty()){
            ++c.total;
            if(l.has_word_timing()){++c.timed;if(l.ai_timed)++c.ai;}
        }
        return c;
    }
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

inline std::string_view skip_lyric_spaces(std::string_view text) {
    // Recognize Unicode White_Space alongside ASCII spaces in decoded LRC text.
    for (text = trim(text); !text.empty(); text = trim(text)) {
        if (text.starts_with("\xc2\x85") || text.starts_with("\xc2\xa0")) {
            text.remove_prefix(2);
        } else if (text.starts_with("\xe1\x9a\x80") || text.starts_with("\xe3\x80\x80") ||
                   text.starts_with("\xe2\x80\xa8") || text.starts_with("\xe2\x80\xa9") ||
                   text.starts_with("\xe2\x80\xaf") || text.starts_with("\xe2\x81\x9f") ||
                   (text.starts_with("\xe2\x80") && text.size() >= 3 &&
                    static_cast<unsigned char>(text[2]) >= 0x80 && static_cast<unsigned char>(text[2]) <= 0x8a)) {
            text.remove_prefix(3);
        } else {
            return text;
        }
    }
    return {};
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
    if (colon <= 1 || close == text.npos || colon > close ||
        !skip_lyric_spaces(text.substr(close + 1)).empty()) return false;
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

// Count once while decoding. Rests, punctuation and spaces must not supply
// the second onset for a single timed phrase. Keep all characters for drawing.
inline size_t lyric_characters(std::string_view text) {
    auto wide=from_codepage(text,CP_UTF8,MB_ERR_INVALID_CHARS);
    if(wide.empty())return 0;
    std::vector<WORD> types(wide.size());
    if(!GetStringTypeW(CT_CTYPE1,wide.data(),static_cast<int>(wide.size()),types.data()))return 0;
    size_t count=0;
    for(size_t i=0;i<wide.size();++i){
        if(IS_LOW_SURROGATE(wide[i]))continue;
        if((types[i]&(C1_SPACE|C1_CNTRL|C1_PUNCT))==0)++count;
    }
    return count;
}

inline LyricsLine parse_lyric(std::string_view text, int64_t line_start) {
    LyricsLine line;
    auto segment_start = line_start;
    size_t char_start = 0;
    auto append_segment = [&](std::string_view part, int64_t end) {
        if (part.empty()) return;
        const size_t count = count_characters(part);
        line.text.append(part);
        line.words.push_back({char_start, count, segment_start, end, lyric_characters(part)});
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

// Plain YRC rows carry absolute milliseconds and explicit token durations.
inline std::optional<LyricsLine> yrc_line(std::string_view row) {
    if(!row.starts_with('['))return {};
    const auto close=row.find(']');
    if(close==row.npos)return {};
    auto header=row.substr(1,close-1);
    auto comma=header.find(',');
    if(comma==header.npos)return {};
    auto first=parse_digits(header.substr(0,comma)), span=parse_digits(header.substr(comma+1));
    if(!first||!span||!*span)return {};
    LyricsLine line;
    line.start_ms=*first;
    row.remove_prefix(close+1);
    size_t chars=0;
    while(!row.empty()){
        auto end=row.find(')');
        if(!row.starts_with('(')||end==row.npos||end>40)return {};
        auto fields=row.substr(1,end-1);
        auto a=fields.find(','),b=fields.rfind(',');
        if(a==b||!parse_digits(fields.substr(b+1)))return {};
        auto start=parse_digits(fields.substr(0,a)), length=parse_digits(fields.substr(a+1,b-a-1));
        if(!start||!length||*start<*first||*start>int64_t(*first)+*span||
           (!line.words.empty()&&*start<line.words.back().start_ms))return {};
        row.remove_prefix(end+1);
        // Parentheses in vocals are literal unless followed by a timing tuple.
        size_t next=0;
        while((next=row.find('(',next))!=row.npos){
            const auto n=row.substr(next+1,40);
            const auto comma=n.find(',');
            if(comma!=n.npos&&parse_digits(n.substr(0,comma)))break;
            ++next;
        }
        auto token=row.substr(0,next);
        // A final, textless tuple marks the trailing rest. It has no glyphs to time.
        if(token.empty()&&row.empty()&&!line.words.empty())break;
        if(token.empty())return {};
        auto count=count_characters(token);
        line.words.push_back({chars,count,*start,int64_t(*start)+*length,lyric_characters(token)});
        chars+=count;
        line.text.append(token);
        row.remove_prefix(token.size());
    }
    if(line.words.empty())return {};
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
        auto syntax = detail::skip_lyric_spaces(row);
        if (syntax.empty() || detail::metadata(syntax, doc.lrc_offset_ms)) continue;

        std::vector<int64_t> times;
        auto yrc=detail::yrc_line(syntax);
        if(yrc)times.push_back(yrc->start_ms);
        while (!yrc && syntax.starts_with('[')) {
            const auto close = syntax.find(']');
            if (close == syntax.npos) break;
            const auto stamp = detail::timestamp(syntax.substr(1, close - 1));
            if (!stamp) break;
            times.push_back(*stamp);
            row = detail::trim(syntax.substr(close + 1));
            syntax = detail::skip_lyric_spaces(row);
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
        auto line = yrc ? std::move(*yrc) : detail::parse_lyric(row, first);
        if (detail::skip_lyric_spaces(line.text).empty()) {
            line.text.clear();
            line.words.clear();
        }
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

    if (std::all_of(doc.lines.begin(), doc.lines.end(), [](const auto& line) { return line.text.empty(); }))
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
            // Some bilingual sources put the untimed translation first.
            if(original.words.empty()&&!line.words.empty())std::swap(original,line);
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
        if(!line.has_word_timing())line.words.clear();
    }
    return doc;
}

// Some files place the English vocal and Chinese translation on one line.
// Require a repeated bilingual pattern and a verbatim match of the sung words.
inline std::string inline_translation(std::string_view local,std::string_view vocal){
    auto key=[](std::string_view s){
        std::string value;
        for(unsigned char c:s){
            if(c>=128)return std::string{};
            if(c>='A'&&c<='Z')c+='a'-'A';
            if((c>='a'&&c<='z')||(c>='0'&&c<='9'))value.push_back(static_cast<char>(c));
        }
        return value;
    };
    const auto first=std::find_if(local.begin(),local.end(),[](unsigned char c){return c>=128;});
    if(first==local.end()||first==local.begin()||(first[-1]!=' '&&first[-1]!='\t'))return {};
    const auto index=static_cast<size_t>(first-local.begin());
    auto original=key(vocal);
    if(original.size()<5||original!=key(local.substr(0,index)))return {};
    const auto tail=detail::trim(local.substr(index));
    auto wide=detail::from_codepage(tail,CP_UTF8,MB_ERR_INVALID_CHARS);
    if(std::count_if(wide.begin(),wide.end(),[](wchar_t w){return w>=L'一'&&w<=L'鿿';})<2)return {};
    return std::string(tail);
}

// Only ignore an explicit production role during the excerpt check. Never
// remove lines from a local document or turn a sung sentence into a credit.
inline bool production_credit(std::string_view text){
    const auto split=std::min(text.find(':'),text.find("："));
    if(split==std::string_view::npos||split>80)return false;
    const auto label=detail::trim(text.substr(0,split));
    const auto space=label.find(' ');
    const auto role=label.substr(0,space);
    if(space!=std::string_view::npos){
        const auto english=label.substr(space+1);
        if(english.find_first_not_of("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ &/-")!=std::string_view::npos)return false;
    }
    for(const auto name:{"作词","作詞","作曲","词","詞","曲","编曲","編曲","混音","演唱","合唱","和声","原声吉他",
                         "电吉他","乐队","录音棚","录音师","混音师","母带制作","出品","制作人","製作人"})
        if(role==name)return true;
    return false;
}

inline bool timed_excerpt(LyricsDocument::Coverage next,LyricsDocument::Coverage old){
    return old.total>=5&&next.total*3<old.total*2;
}

// Match the entire vocal in order, independently of where a provider wraps it.
// A production header must precede multiple explicit credits. Keep the original
// document intact and attach each translation to its first word only once.
inline std::vector<std::string> matching_vocals(const LyricsDocument& candidate,const LyricsDocument& current){
    const auto next=candidate.coverage(),old=current.coverage();
    if(!current.synced||!candidate.synced||old.timed||next.timed<5||next.timed*5<next.total*4||
       next.total>=old.total||old.total>512||candidate.lines.size()>512)return {};
    auto key=[](std::string_view text){
        auto s=detail::from_codepage(text,CP_UTF8,MB_ERR_INVALID_CHARS);
        std::erase_if(s,[](wchar_t c){return std::wstring_view(L" ,.!?;:'\"-’“”，。？！、…　\t").find(c)!=std::wstring_view::npos;});
        return s;
    };
    auto first=current.lines.begin();
    if(current.lines.size()>=3&&first->start_ms<=2000&&first->text.find(" - ")!=std::string::npos&&
       production_credit(first[1].text)&&production_credit(first[2].text))++first;
    std::wstring original;
    std::vector<std::pair<size_t,const std::string*>> translations;
    for(auto it=first;it!=current.lines.end();++it){
        if(it->text.empty()||production_credit(it->text))continue;
        auto s=key(it->text);
        if(s.empty()||s.size()+original.size()>20000)return {};
        if(!it->translation.empty())translations.emplace_back(original.size(),&it->translation);
        original+=s;
    }
    std::vector<std::string> mapped(candidate.lines.size());
    size_t offset=0,index=0;
    auto translation=translations.begin();
    for(const auto& line:candidate.lines){
        auto& target=mapped[index++];
        if(line.text.empty())continue;
        auto s=key(line.text);
        if(s.empty()||offset+s.size()>original.size()||
           CompareStringOrdinal(s.data(),static_cast<int>(s.size()),original.data()+offset,
                                static_cast<int>(s.size()),TRUE)!=CSTR_EQUAL)return {};
        offset+=s.size();
        while(translation!=translations.end()&&translation->first<offset){
            if(!target.empty())target+=" ";
            target+=*translation->second;
            ++translation;
        }
    }
    if(offset!=original.size())return {};
    return mapped;
}

inline void keep_translations(LyricsDocument& candidate,const LyricsDocument& current,int applied_offset=0){
    if(!candidate.synced||!current.synced||current.lines.empty())return;
    if(auto translations=matching_vocals(candidate,current);!translations.empty()){
        for(size_t i=0;i<candidate.lines.size();++i){
            auto& line=candidate.lines[i];
            if(line.translation.empty()&&!translations[i].empty()){
                line.translation=std::move(translations[i]);
                candidate.has_translation=true;
            }
        }
        return;
    }
    const int64_t shift=int64_t(current.lrc_offset_ms)-applied_offset-candidate.lrc_offset_ms;
    std::vector<std::pair<LyricsLine*,std::string>> joined;
    for(auto& line:candidate.lines){
        if(!line.translation.empty()||line.text.empty())continue;
        const auto time=line.start_ms+shift;
        auto it=std::lower_bound(current.lines.begin(),current.lines.end(),time-1200,
            [](const auto& l,int64_t t){return l.start_ms<t;});
        std::string suffix;
        int64_t best=1201;
        for(;it!=current.lines.end()&&it->start_ms<=time+1200;++it){
            if(line.text==it->text&&!it->translation.empty()){
                line.translation=it->translation;
                candidate.has_translation=true;
                break;
            }
            if(it->translation.empty()&&std::abs(it->start_ms-time)<best){
                auto translated=inline_translation(it->text,line.text);
                if(!translated.empty()){
                    best=std::abs(it->start_ms-time);
                    suffix=std::move(translated);
                }
            }
        }
        if(!suffix.empty()&&line.translation.empty())joined.emplace_back(&line,std::move(suffix));
    }
    if(joined.size()>=3&&joined.size()*2>=candidate.coverage().total){
        for(auto& [line,text]:joined)line->translation=std::move(text);
        candidate.has_translation=true;
    }
}

// Preserve a full synchronized transcript while adding independently timed
// fragments. Word positions are character indices, so require exact text and
// nearly identical audio time. Caller applies the user's per-track offset once.
inline bool enrich_lyrics(LyricsDocument& candidate,const LyricsDocument& current,int applied_offset=0){
    if(!current.synced||!candidate.synced)return true;
    const auto old=current.coverage(),next=candidate.coverage();
    if(!next.timed||!old.total)return true;
    const bool excerpt=timed_excerpt(next,old);
    if(next.total<old.total&&!matching_vocals(candidate,current).empty())return true;
    if(!excerpt&&!old.timed&&next.total>=old.total)return true;
    if(!excerpt&&!old.ai&&old.total==old.timed&&next.total<=old.total)return true;
    const auto original_offset=int64_t(current.lrc_offset_ms)-applied_offset;
    const auto shift=original_offset-candidate.lrc_offset_ms;
    auto merged=current;
    size_t added=0;
    for(const auto& line:candidate.lines){
        if(!line.has_word_timing())continue;
        const auto start=line.start_ms+shift;
        auto it=std::lower_bound(merged.lines.begin(),merged.lines.end(),start-350,
            [](const auto& l,int64_t time){return l.start_ms<time;});
        for(;it!=merged.lines.end()&&it->start_ms<=start+350;++it){
            if(it->text!=line.text||(it->has_word_timing()&&(!it->ai_timed||line.ai_timed))||
               line.words.front().start_ms+shift<it->start_ms-150||
               line.words.back().end_ms+shift>it->end_ms+150)continue;
            auto words=line.words;
            for(auto& word:words){
                word.start_ms=std::clamp(word.start_ms+shift,it->start_ms,it->end_ms);
                word.end_ms=std::clamp(word.end_ms+shift,word.start_ms,it->end_ms);
            }
            it->words.swap(words);
            if(!it->has_word_timing()){it->words.swap(words);continue;}
            it->ai_timed=line.ai_timed;
            if(it->translation.empty()&&!line.translation.empty()){
                it->translation=line.translation;
                merged.has_translation=true;
            }
            ++added;
            break;
        }
    }
    if(added&&(excerpt||(old.total>=next.total&&old.timed+added>=next.timed))){
        merged.lrc_offset_ms=static_cast<int>(std::clamp<int64_t>(original_offset,INT_MIN,INT_MAX));
        merged.source=candidate.source;
        candidate=std::move(merged);
        return true;
    }
    return !excerpt;
}

// The analyzer can report a run of remeasured line starts, in audio time.
// Check every mapping against the input and output before changing any start.
// Only the in-memory playback copy changes. A timing already supplied by a
// recording is immutable, including the end of an adjacent timed line.
inline void adjust_line_starts(LyricsDocument& original,const LyricsDocument& result,
                               const std::vector<std::pair<int64_t,int64_t>>& boundaries,int64_t offset){
    if(boundaries.size()<3||boundaries.size()>512||!original.synced||!result.synced)return;
    std::vector<int64_t> starts;
    for(const auto& line:original.lines)starts.push_back(line.start_ms);
    std::vector<std::pair<size_t,int64_t>> run;
    auto finish=[&]{
        if(run.size()>=3){
            const size_t i=run.front().first;
            if(i==0||(!original.lines[i-1].has_word_timing()&&starts[i-1]<run.front().second)){
                for(const auto& [pos,time]:run)starts[pos]=time;
            }
        }
        run.clear();
    };
    int64_t previous=-1,previous_shift=0;
    for(const auto& [from,to]:boundaries){
        if(from<0||from>600000||to<0||to>600000||from<=previous)return;
        previous=from;
        const auto shift=to-from;
        auto at=[](const auto& line,int64_t t){return line.start_ms<t;};
        const auto old=std::lower_bound(original.lines.begin(),original.lines.end(),from+offset,at);
        const auto hit=std::lower_bound(result.lines.begin(),result.lines.end(),to,at);
        if(old==original.lines.end()||old->start_ms!=from+offset||old->has_word_timing()||
           hit==result.lines.end()||hit->start_ms!=to||!hit->has_word_timing()||hit->text!=old->text||
           shift < -750||shift>1900||to+offset<0||to+offset>old->end_ms-250){
            finish();
            continue;
        }
        const auto index=static_cast<size_t>(old-original.lines.begin());
        if(!run.empty()&&(index!=run.back().first+1||std::abs(shift-previous_shift)>650||
                         to+offset-run.back().second<300))finish();
        run.emplace_back(index,to+offset);
        previous_shift=shift;
    }
    finish();
    for(size_t i=1;i<starts.size();++i)
        if(starts[i]<=starts[i-1])return;
    for(size_t i=0;i<starts.size();++i){
        original.lines[i].start_ms=starts[i];
        if(i)original.lines[i-1].end_ms=starts[i];
    }
}

inline bool apply_alignment(LyricsDocument& merged,LyricsDocument doc,
                            const std::vector<std::pair<int64_t,int64_t>>& boundaries,int lyricsOffsetMs){
    const auto offset=int64_t(merged.lrc_offset_ms)-lyricsOffsetMs;
    adjust_line_starts(merged,doc,boundaries,offset);
    bool applied=false;
    for(auto& timed:doc.lines){
        auto start=timed.start_ms+offset;
        for(auto& line:merged.lines){
            if(line.text!=timed.text||line.has_word_timing()||timed.words.empty()||
               start<line.start_ms-350||start>=line.end_ms||
               timed.words.back().end_ms+offset>line.end_ms+200)continue;
            for(auto& word:timed.words){
                word.start_ms=std::clamp(word.start_ms+offset,line.start_ms,line.end_ms);
                word.end_ms=std::clamp(word.end_ms+offset,word.start_ms,line.end_ms);
            }
            if(!timed.has_word_timing())continue;
            line.words=std::move(timed.words);
            line.ai_timed=true;
            applied=true;
            break;
        }
    }
    return applied;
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

inline std::wstring filename_fragment(std::string_view text) {
    text = trim(text);
    if (text.empty() || text.size() > 4 * 255) return {};
    auto name = from_codepage(text, CP_UTF8, MB_ERR_INVALID_CHARS);
    if (name.empty() || name.size() > 255 || name == L"." || name == L".." ||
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

inline bool instrumental_title(std::string_view title) {
    std::string s(trim(title));
    for(auto& c:s) if(c>='A' && c<='Z') c+=32;
    for(std::string_view tag:{"instrumental","instrumental ver.","instrumental version","off vocal","伴奏","伴奏版","纯音乐","純音樂","カラオケ"}){
        const std::string key(tag);
        if(s==tag || s.ends_with("("+key+")") || s.ends_with("（"+key+"）") ||
           s.ends_with("["+key+"]") || s.ends_with(" - "+key)) return true;
    }
    return false;
}

inline bool profile_matches(std::string_view text, std::string_view artist, std::string_view title, bool bare){
    auto equal=[](std::string_view a,std::string_view b){
        auto x=nfc(from_codepage(trim(a),CP_UTF8,MB_ERR_INVALID_CHARS));
        auto y=nfc(from_codepage(trim(b),CP_UTF8,MB_ERR_INVALID_CHARS));
        return !x.empty() && CompareStringOrdinal(x.c_str(),-1,y.c_str(),-1,TRUE)==CSTR_EQUAL;
    };
    if(text.starts_with("\xef\xbb\xbf"))text.remove_prefix(3);
    bool verified=false;
    while(!text.empty()){
        auto end=text.find_first_of("\r\n");
        auto row=trim(text.substr(0,end));
        if(row.size()>5 && row.back()==']'){
            const auto value=row.substr(4,row.size()-5);
            if(row.starts_with("[ar:")||row.starts_with("[AR:")){
                if(!equal(value,artist))return false;
                verified=true;
            }
            if((row.starts_with("[ti:")||row.starts_with("[TI:"))&&!equal(value,title))return false;
        }
        if(end==text.npos)break;
        text.remove_prefix(end+1);
    }
    return !bare || verified || artist.empty();
}

inline bool valid_timeline(const LyricsDocument& doc,int64_t duration_ms){
    if(!doc.synced||duration_ms<=0)return true;
    for(const auto& line:doc.lines){
        const auto limit=duration_ms+3000+int64_t(doc.lrc_offset_ms);
        if(line.start_ms>limit||(!line.words.empty()&&line.words.back().end_ms>limit))return false;
    }
    return true;
}

inline LyricsDocument read_lyrics(const fs::path& file, int64_t duration_ms, std::string_view source,
                                  std::string_view artist={}, std::string_view title={}, bool bare=false) {
    if (file.empty() || !entry_matches(file, false)) return {};
    std::error_code error;
    const auto size = fs::file_size(file, error);
    if (error || size == 0 || size > max_lyrics_bytes) return {};
    std::ifstream input(file, std::ios::binary);
    std::string bytes(static_cast<size_t>(size), '\0');
    if (!input.read(bytes.data(), static_cast<std::streamsize>(size)) || input.peek() != std::char_traits<char>::eof())
        return {};
    auto text=decode_text_bytes(bytes);
    std::string translation;
    bool yrc=file.extension()==L".yrc"||file.extension()==L".yrcjson";
    const auto trimmed=trim(text);
    if(file.extension()==L".yrcjson"||(!trimmed.empty()&&trimmed.front()=='{'&&(trimmed.find("\"yrc\"")!=trimmed.npos||trimmed.find("\"klyric\"")!=trimmed.npos))){
        auto obj=nlohmann::json::parse(text,[](int depth,auto,auto&){return depth<12;},false);
        if(!obj.is_object())return {};
        auto extract=[&](const char* k)->std::string{
            auto it=obj.find(k);
            if(it==obj.end()||!it->is_object())return {};
            auto val=it->find("lyric");
            return val!=it->end()&&val->is_string()?val->get<std::string>():std::string{};
        };
        text=extract("yrc");
        auto legacy=extract("klyric");
        if(!legacy.empty()&&(text.empty()||!parse_lrc(text,duration_ms).coverage().timed))
            text=std::move(legacy);
        if(text.empty())return {};
        translation=extract("ytlrc");
        if(translation.empty())translation=extract("tlyric");
        yrc=true;
    }
    if(source=="profile_lyrics" && !profile_matches(text,artist,title,bare))return {};
    auto doc = parse_lrc(text, duration_ms);
    if((source=="profile_lyrics"||yrc)&&!valid_timeline(doc,duration_ms))return {};
    if(!translation.empty()){
        // Only attach exact timestamp matches, never turn stray translations into vocals.
        auto translated=parse_lrc(translation,duration_ms);
        if(translated.synced)for(auto& line:doc.lines){
            auto it=std::lower_bound(translated.lines.begin(),translated.lines.end(),line.start_ms,
                [](const auto& t,int64_t ms){return t.start_ms<ms;});
            if(it!=translated.lines.end()&&it->start_ms==line.start_ms&&!it->text.empty()){
                line.translation=it->text;doc.has_translation=true;
            }
        }
    }
    if(yrc&&!doc.coverage().timed)return {};
    if (!doc.lines.empty()) doc.source = yrc&&source=="profile_lyrics"?"netease_yrc":source;
    return doc;
}

} // namespace detail

// A saved search is not identified by its filename alone. Require a near-full
// transcript in the same order and, if available, a compatible recording clock.
inline bool saved_search_agrees(const LyricsDocument& found,const LyricsDocument& original){
    const auto a=found.coverage(),b=original.coverage();
    if(!found.synced||a.total<3||b.total<3||a.total*4<b.total*3||b.total*4<a.total*3)return false;
    const int64_t shift=int64_t(original.lrc_offset_ms)-found.lrc_offset_ms;
    size_t cursor=0,matched=0;
    std::vector<std::string_view> distinct;
    for(const auto& line:found.lines){
        if(line.text.empty())continue;
        const auto time=line.start_ms+shift;
        if(original.synced)
            while(cursor<original.lines.size()&&original.lines[cursor].start_ms<time-1500)++cursor;
        for(size_t i=cursor;i<original.lines.size()&&i-cursor<8;++i){
            const auto& ref=original.lines[i];
            if(original.synced&&ref.start_ms>time+1500)break;
            if(line.text!=ref.text)continue;
            if(distinct.size()<3&&std::find(distinct.begin(),distinct.end(),line.text)==distinct.end())
                distinct.emplace_back(line.text);
            ++matched;
            cursor=i+1;
            break;
        }
    }
    return distinct.size()>=3&&matched*4>=3*std::max(a.total,b.total);
}

inline LyricsDocument resolve_local_lyrics(const std::filesystem::path& audio_path,
                                           const std::filesystem::path& profile_lyrics_dir,
                                           std::string_view artist, std::string_view title,
                                           const std::vector<std::string>& embedded, int64_t duration_ms = 0,
                                           const std::function<std::vector<std::string>()>& load_embedded = {},
                                           const std::function<bool()>& cancelled = {}, bool allow_vocal=false,
                                           bool upgrade=true,
                                           const std::function<LyricsDocument(const std::filesystem::path&)>& qq={},
                                           bool word_sources=true,bool prefer_saved=false) {
    try {
        auto primary=[&]() -> LyricsDocument {
            if (audio_path.has_filename()) {
                const auto dir = audio_path.parent_path();
                const auto stem = audio_path.stem().native();
                if(word_sources){
                    auto doc=detail::read_lyrics(dir/(stem+L".yrcjson"),duration_ms,"netease_yrc");
                    if(doc.coverage().timed)return doc;
                    doc = detail::read_lyrics(dir/(stem+L".yrc"),duration_ms,"sidecar_yrc");
                    if(doc.synced && std::any_of(doc.lines.begin(),doc.lines.end(),[](const auto& l){return !l.words.empty();}))return doc;
                }
                auto doc = detail::read_lyrics(detail::matching_entry(dir, stem + L".lrc", cancelled), duration_ms, "sidecar_lrc");
                if (!doc.lines.empty()) return doc;
                doc = detail::read_lyrics(detail::matching_entry(dir, stem + L".txt", cancelled), duration_ms, "sidecar_txt");
                if (!doc.lines.empty()) return doc;
            }
            const auto read_tags = [&](const std::vector<std::string>& tags) -> LyricsDocument {
                LyricsDocument best;
                for (const auto& tag : tags) {
                    if (cancelled && cancelled()) return {};
                    auto doc = parse_lrc(decode_text_bytes(tag), duration_ms);
                    // Some audio files store the literal None as a missing lyric tag.
                    if (!doc.synced && doc.lines.size() == 1 && doc.lines.front().text == "None") continue;
                    if (!doc.lines.empty()) {
                        doc.source = "embedded";
                        if(!word_sources||!upgrade)return doc;
                        if(!detail::valid_timeline(doc,duration_ms))continue;
                        if(best.lines.empty()||(!best.synced&&doc.synced))best=std::move(doc);
                        else if(doc.coverage().timed&&enrich_lyrics(doc,best)&&doc.coverage().timed>best.coverage().timed){
                            keep_translations(doc,best);
                            best=std::move(doc);
                        }
                    }
                }
                return best;
            };
            auto doc = read_tags(embedded);
            if (!doc.lines.empty()) return doc;
            if (load_embedded && !(cancelled && cancelled())) {
                doc = read_tags(load_embedded());
                if (!doc.lines.empty()) return doc;
            }
            return {};
        }();
        const auto primary_coverage=primary.coverage();
        const bool compare_saved=prefer_saved&&(!word_sources||!primary_coverage.timed);
        if(!primary.lines.empty()&&!compare_saved&&(!upgrade||!word_sources||
           (primary_coverage.timed&&primary_coverage.timed==primary_coverage.total)))return primary;
        auto profile=[&]() -> LyricsDocument {
            LyricsDocument doc;
            if ((!allow_vocal && detail::instrumental_title(title)) || profile_lyrics_dir.empty() || (cancelled && cancelled())) return {};
            const auto title_name = detail::filename_fragment(title);
            if (title_name.empty()) return {};
            const auto artist_name = detail::filename_fragment(artist);
            const auto load_profile = [&](const std::filesystem::path& dir, const std::wstring& name, bool bare=false) {
                if(word_sources)for(auto ext:{L".yrcjson",L".yrc"}){
                    auto timed=detail::read_lyrics(dir/(name+ext),duration_ms,"profile_lyrics",artist,title,bare);
                    if(timed.coverage().timed)return timed;
                }
                if(word_sources&&qq&&(!bare||artist.empty()))for(auto ext:{L".qrcjson",L".qrc"}){
                    auto file=dir/(name+ext);
                    if(detail::entry_matches(file,false)&&!(cancelled&&cancelled())){
                        auto timed=qq(file);
                        if(timed.coverage().timed)return timed;
                    }
                }
                return detail::read_lyrics(detail::matching_entry(dir, name + L".lrc", cancelled), duration_ms, "profile_lyrics",artist,title,bare);
            };
            auto consider=[&](LyricsDocument candidate){
                if(doc.lines.empty()||candidate.coverage().timed)doc=std::move(candidate);
                return word_sources?doc.coverage().timed>0:!doc.lines.empty();
            };
            if (!artist_name.empty()) {
                for (const auto* separator : {L" - ", L"-"}) {
                    auto candidate = load_profile(profile_lyrics_dir, artist_name + separator + title_name);
                    if(consider(std::move(candidate)))return doc;
                }
            }
            if(consider(load_profile(profile_lyrics_dir,title_name,true)))return doc;
            // A period before .lrc is literal. Windows normalizes trailing periods on directory names.
            if (!artist_name.empty() && artist_name.back() != L'.') {
                const auto subdir = detail::matching_entry(profile_lyrics_dir, artist_name, cancelled, true);
                if (!subdir.empty())consider(load_profile(subdir,title_name));
            }
            return doc;
        }();
        if(primary.lines.empty())return profile;
        if(compare_saved&&profile.source=="profile_lyrics"&&(!word_sources||!profile.coverage().timed)&&
           saved_search_agrees(profile,primary)){
            keep_translations(profile,primary);
            return profile;
        }
        if(!word_sources||!upgrade)return primary;
        if(!profile.coverage().timed||!enrich_lyrics(profile,primary)||
           profile.coverage().timed<=primary_coverage.timed)return primary;
        keep_translations(profile,primary);
        return profile;
    } catch (const std::filesystem::filesystem_error&) {
        // A missing, inaccessible or concurrently changed directory is not a playback failure.
    }
    return {};
}

} // namespace native_ss::desktop_lyrics
