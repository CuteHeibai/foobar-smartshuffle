#pragma once
#include "json.hpp"
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <ctime>
#include <limits>
#include <string>
#include <string_view>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

namespace ss {

inline uint64_t hash_sv(std::string_view sv) noexcept {
    uint64_t h = 0x9e3779b97f4a7c15ULL ^ (sv.size() * 0xbf58476d1ce4e5b9ULL);
    const char* p = sv.data();
    size_t n = sv.size();
    while (n >= 8) {
        uint64_t v = 0;
        std::memcpy(&v, p, 8);
        h ^= v;
        h *= 0xbf58476d1ce4e5b9ULL;
        h ^= h >> 31;
        p += 8;
        n -= 8;
    }
    if (n > 0) {
        uint64_t tail = 0;
        for (size_t i = 0; i < n; ++i) {
            tail |= static_cast<uint64_t>(static_cast<unsigned char>(p[i])) << (i * 8);
        }
        h ^= tail;
        h *= 0x94d049bb133111ebULL;
    }
    h ^= h >> 30;
    h *= 0xbf58476d1ce4e5b9ULL;
    h ^= h >> 27;
    return h;
}

template<class V>
struct FlatStringMap {
    struct Entry {
        uint64_t hash = 0;
        std::string key;
        V val{};
    };
    std::vector<Entry> entries;
    std::vector<uint32_t> slots;

    void reserve(size_t n) {
        entries.reserve(n);
        size_t cap = 64;
        while (cap < n * 2) cap <<= 1;
        if (slots.size() < cap) rehash(cap);
    }

    void rehash(size_t new_cap) {
        slots.assign(new_cap, 0);
        const size_t mask = new_cap - 1;
        for (uint32_t i = 0; i < static_cast<uint32_t>(entries.size()); ++i) {
            size_t pos = static_cast<size_t>(entries[i].hash) & mask;
            while (slots[pos] != 0) pos = (pos + 1) & mask;
            slots[pos] = i + 1;
        }
    }

    std::pair<V&, bool> get_or_emplace(std::string_view key, uint64_t h) {
        if (slots.empty()) rehash(64);
        else if ((entries.size() + 1) * 2 > slots.size()) rehash(slots.size() * 2);
        const size_t mask = slots.size() - 1;
        size_t pos = static_cast<size_t>(h) & mask;
        while (slots[pos] != 0) {
            const uint32_t idx = slots[pos] - 1;
            if (entries[idx].hash == h && entries[idx].key == key) {
                return {entries[idx].val, false};
            }
            pos = (pos + 1) & mask;
        }
        const uint32_t new_idx = static_cast<uint32_t>(entries.size());
        entries.push_back(Entry{h, std::string(key), V{}});
        slots[pos] = new_idx + 1;
        return {entries[new_idx].val, true};
    }

    std::pair<V&, bool> get_or_emplace(std::string_view key) {
        return get_or_emplace(key, hash_sv(key));
    }

    V& operator[](std::string_view key) {
        return get_or_emplace(key).first;
    }

    bool contains(std::string_view key) const noexcept {
        if (slots.empty()) return false;
        const uint64_t h = hash_sv(key);
        const size_t mask = slots.size() - 1;
        size_t pos = static_cast<size_t>(h) & mask;
        while (slots[pos] != 0) {
            const uint32_t idx = slots[pos] - 1;
            if (entries[idx].hash == h && entries[idx].key == key) return true;
            pos = (pos + 1) & mask;
        }
        return false;
    }

    bool empty() const noexcept { return entries.empty(); }
    size_t size() const noexcept { return entries.size(); }
};

template<class V>
struct FlatSVMap {
    struct Entry {
        uint64_t hash = 0;
        std::string_view key;
        V val{};
    };
    std::vector<Entry> entries;
    std::vector<uint32_t> slots;

    void reserve(size_t n) {
        entries.reserve(n);
        size_t cap = 64;
        while (cap < n * 2) cap <<= 1;
        if (slots.size() < cap) rehash(cap);
    }

    void rehash(size_t new_cap) {
        slots.assign(new_cap, 0);
        const size_t mask = new_cap - 1;
        for (uint32_t i = 0; i < static_cast<uint32_t>(entries.size()); ++i) {
            size_t pos = static_cast<size_t>(entries[i].hash) & mask;
            while (slots[pos] != 0) pos = (pos + 1) & mask;
            slots[pos] = i + 1;
        }
    }

    std::pair<V&, bool> get_or_emplace(std::string_view key, uint64_t h) {
        if (slots.empty()) rehash(64);
        else if ((entries.size() + 1) * 2 > slots.size()) rehash(slots.size() * 2);
        const size_t mask = slots.size() - 1;
        size_t pos = static_cast<size_t>(h) & mask;
        while (slots[pos] != 0) {
            const uint32_t idx = slots[pos] - 1;
            if (entries[idx].hash == h && entries[idx].key == key) {
                return {entries[idx].val, false};
            }
            pos = (pos + 1) & mask;
        }
        const uint32_t new_idx = static_cast<uint32_t>(entries.size());
        entries.push_back(Entry{h, key, V{}});
        slots[pos] = new_idx + 1;
        return {entries[new_idx].val, true};
    }

    std::pair<V&, bool> get_or_emplace(std::string_view key) {
        return get_or_emplace(key, hash_sv(key));
    }

    V& operator[](std::string_view key) {
        return get_or_emplace(key, hash_sv(key)).first;
    }

    bool contains(std::string_view key) const noexcept {
        if (slots.empty()) return false;
        const uint64_t h = hash_sv(key);
        const size_t mask = slots.size() - 1;
        size_t pos = static_cast<size_t>(h) & mask;
        while (slots[pos] != 0) {
            const uint32_t idx = slots[pos] - 1;
            if (entries[idx].hash == h && entries[idx].key == key) return true;
            pos = (pos + 1) & mask;
        }
        return false;
    }

    size_t size() const noexcept { return entries.size(); }
};

template<class V>
struct FlatSVAlbumMap {
    struct Entry {
        uint64_t hash = 0;
        std::string_view artist;
        std::string_view album;
        V val{};
    };
    std::vector<Entry> entries;
    std::vector<uint32_t> slots;

    void reserve(size_t n) {
        entries.reserve(n);
        size_t cap = 64;
        while (cap < n * 2) cap <<= 1;
        if (slots.size() < cap) rehash(cap);
    }

    void rehash(size_t new_cap) {
        slots.assign(new_cap, 0);
        const size_t mask = new_cap - 1;
        for (uint32_t i = 0; i < static_cast<uint32_t>(entries.size()); ++i) {
            size_t pos = static_cast<size_t>(entries[i].hash) & mask;
            while (slots[pos] != 0) pos = (pos + 1) & mask;
            slots[pos] = i + 1;
        }
    }

    V& get_or_emplace(std::string_view artist, std::string_view album, uint64_t artist_hash) {
        if (slots.empty()) rehash(64);
        else if ((entries.size() + 1) * 2 > slots.size()) rehash(slots.size() * 2);
        const uint64_t h = artist_hash ^ (hash_sv(album) * 0x9e3779b97f4a7c15ULL + 0x517cc1b727220a95ULL);
        const size_t mask = slots.size() - 1;
        size_t pos = static_cast<size_t>(h) & mask;
        while (slots[pos] != 0) {
            const uint32_t idx = slots[pos] - 1;
            if (entries[idx].hash == h && entries[idx].artist == artist && entries[idx].album == album) {
                return entries[idx].val;
            }
            pos = (pos + 1) & mask;
        }
        const uint32_t new_idx = static_cast<uint32_t>(entries.size());
        entries.push_back(Entry{h, artist, album, V{}});
        slots[pos] = new_idx + 1;
        return entries[new_idx].val;
    }

    size_t size() const noexcept { return entries.size(); }
};

inline void append_utf8_codepoint(std::string& out, uint32_t cp) {
    if (cp < 0x80) {
        out.push_back(static_cast<char>(cp));
    } else if (cp < 0x800) {
        out.push_back(static_cast<char>(0xC0 | (cp >> 6)));
        out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
    } else if (cp < 0x10000) {
        out.push_back(static_cast<char>(0xE0 | (cp >> 12)));
        out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
        out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
    } else if (cp <= 0x10FFFF) {
        out.push_back(static_cast<char>(0xF0 | (cp >> 18)));
        out.push_back(static_cast<char>(0x80 | ((cp >> 12) & 0x3F)));
        out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
        out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
    }
}

inline bool is_unicode_whitespace(uint32_t cp) {
    return cp == 0x20 || (cp >= 0x09 && cp <= 0x0D) || cp == 0x0085 ||
           cp == 0x00A0 || cp == 0x1680 || (cp >= 0x2000 && cp <= 0x200A) ||
           cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000;
}

inline bool is_ignored_zero_width_or_control(uint32_t cp) {
    return cp < 0x20 || cp == 0x7F || (cp >= 0x200B && cp <= 0x200D) ||
           cp == 0x2060 || cp == 0xFEFF;
}

inline void normalize_track_text_into(std::string_view input, std::string& out) {
    out.clear();
    out.reserve(input.size());
    bool pending_space = false;
    const size_t n = input.size();
    size_t i = 0;
    while (i < n) {
        const unsigned char b0 = static_cast<unsigned char>(input[i]);
        if(b0>=0x21 && b0<=0x7e){
            if(pending_space && !out.empty()) out.push_back(' ');
            pending_space=false;
            out.push_back(static_cast<char>(b0>='A' && b0<='Z' ? b0+('a'-'A') : b0));
            ++i;
            continue;
        }
        uint32_t cp = 0;
        size_t adv = 1;
        bool valid_utf8 = true;
        if (b0 < 0x80) {
            cp = b0;
        } else if ((b0 & 0xE0) == 0xC0 && i + 1 < n) {
            const unsigned char b1 = static_cast<unsigned char>(input[i + 1]);
            if ((b1 & 0xC0) == 0x80 && b0 >= 0xC2) {
                cp = ((b0 & 0x1FU) << 6) | (b1 & 0x3FU);
                adv = 2;
            } else {
                valid_utf8 = false;
            }
        } else if ((b0 & 0xF0) == 0xE0 && i + 2 < n) {
            const unsigned char b1 = static_cast<unsigned char>(input[i + 1]);
            const unsigned char b2 = static_cast<unsigned char>(input[i + 2]);
            if ((b1 & 0xC0) == 0x80 && (b2 & 0xC0) == 0x80) {
                cp = ((b0 & 0x0FU) << 12) | ((b1 & 0x3FU) << 6) | (b2 & 0x3FU);
                if (cp >= 0x800 && !(cp >= 0xD800 && cp <= 0xDFFF)) adv = 3;
                else valid_utf8 = false;
            } else {
                valid_utf8 = false;
            }
        } else if ((b0 & 0xF8) == 0xF0 && i + 3 < n) {
            const unsigned char b1 = static_cast<unsigned char>(input[i + 1]);
            const unsigned char b2 = static_cast<unsigned char>(input[i + 2]);
            const unsigned char b3 = static_cast<unsigned char>(input[i + 3]);
            if ((b1 & 0xC0) == 0x80 && (b2 & 0xC0) == 0x80 && (b3 & 0xC0) == 0x80) {
                cp = ((b0 & 0x07U) << 18) | ((b1 & 0x3FU) << 12) | ((b2 & 0x3FU) << 6) | (b3 & 0x3FU);
                if (cp >= 0x10000 && cp <= 0x10FFFF) adv = 4;
                else valid_utf8 = false;
            } else {
                valid_utf8 = false;
            }
        } else {
            valid_utf8 = false;
        }

        if (!valid_utf8) {
            if (pending_space && !out.empty()) out.push_back(' ');
            pending_space = false;
            out.push_back(static_cast<char>(b0));
            ++i;
            continue;
        }
        i += adv;

        if (is_unicode_whitespace(cp)) {
            pending_space = true;
            continue;
        }
        if (is_ignored_zero_width_or_control(cp)) {
            continue;
        }
        if (cp >= 0xFF01 && cp <= 0xFF5E) {
            cp -= 0xFEE0;
        }
        if (cp >= 'A' && cp <= 'Z') {
            cp += 0x20;
        } else if ((cp >= 0x00C0 && cp <= 0x00D6) || (cp >= 0x00D8 && cp <= 0x00DE)) {
            cp += 0x20;
        }

        if (pending_space && !out.empty()) out.push_back(' ');
        pending_space = false;
        append_utf8_codepoint(out, cp);
    }
}

inline std::string normalize_track_text(std::string_view input) {
    std::string out;
    normalize_track_text_into(input, out);
    return out;
}

inline std::string normalized_track_key(std::string_view title, std::string_view artist) {
    const std::string norm_title = normalize_track_text(title);
    if (norm_title.empty()) return {};
    const std::string norm_artist = normalize_track_text(artist);
    std::string key;
    key.reserve(norm_title.size() + 1 + norm_artist.size());
    key = norm_title;
    key.push_back('\x1f');
    key += norm_artist;
    return key;
}

inline std::string normalize_file_path_key(const std::string& path) {
    size_t b = 0;
    size_t e = path.size();
    while (b < e && (path[b] == ' ' || path[b] == '\t' || path[b] == '\r' || path[b] == '\n')) ++b;
    while (e > b && (path[e - 1] == ' ' || path[e - 1] == '\t' || path[e - 1] == '\r' || path[e - 1] == '\n')) --e;
    std::string out;
    out.reserve(e - b);
    for (size_t i = b; i < e; ++i) {
        unsigned char ch = static_cast<unsigned char>(path[i]);
        if (ch == '/') ch = '\\';
        else if (ch >= 'A' && ch <= 'Z') ch = static_cast<unsigned char>(ch + 0x20);
        out.push_back(static_cast<char>(ch));
    }
    return out;
}

inline bool has_nonzero_subsong(const std::string& track_id) {
    const size_t sep = track_id.rfind('|');
    if (sep == std::string::npos || sep + 1 >= track_id.size()) return false;
    bool nonzero = false;
    for (size_t i = sep + 1; i < track_id.size(); ++i) {
        const unsigned char c = static_cast<unsigned char>(track_id[i]);
        if (c < '0' || c > '9') return false;
        if (c != '0') nonzero = true;
    }
    return nonzero;
}

struct DuplicateCandidate {
    std::string track_id;
    std::string path;
    std::string title;
    std::string artist;
    std::string format;
    double duration = 0.0;
    double play_count = 0.0;
    bool shared_file = false;
};

struct DuplicateGroup {
    std::string key;
    std::string title;
    std::string artist;
    double duration = 0.0;
    std::vector<DuplicateCandidate> items;
};

struct DuplicateReport {
    std::vector<DuplicateGroup> groups;
    size_t total_groups = 0;
    size_t total_duplicates = 0;
};

inline DuplicateReport find_duplicate_groups(
    const std::vector<DuplicateCandidate>& candidates,
    double tolerance_seconds = 3.0) {
    const double tol = (std::isfinite(tolerance_seconds) && tolerance_seconds >= 0.0) ? tolerance_seconds : 3.0;

    std::unordered_set<std::string> seen_ids;
    seen_ids.reserve(candidates.size());
    std::vector<DuplicateCandidate> unique_items;
    unique_items.reserve(candidates.size());
    std::unordered_map<std::string, size_t> path_counts;
    path_counts.reserve(candidates.size());

    for (const auto& c : candidates) {
        if (c.track_id.empty()) continue;
        if (!seen_ids.insert(c.track_id).second) continue;
        DuplicateCandidate copy = c;
        if (!std::isfinite(copy.play_count) || copy.play_count < 0.0) copy.play_count = 0.0;
        const std::string pkey = normalize_file_path_key(copy.path);
        if (!pkey.empty()) ++path_counts[pkey];
        unique_items.push_back(std::move(copy));
    }

    std::unordered_map<std::string, std::vector<DuplicateCandidate>> buckets;
    buckets.reserve(unique_items.size());
    for (auto& item : unique_items) {
        const std::string pkey = normalize_file_path_key(item.path);
        if (has_nonzero_subsong(item.track_id) || (!pkey.empty() && path_counts[pkey] > 1)) {
            item.shared_file = true;
        }
        if (!std::isfinite(item.duration) || item.duration <= 0.0) continue;
        const std::string key = normalized_track_key(item.title, item.artist);
        if (key.empty()) continue;
        buckets[key].push_back(std::move(item));
    }

    DuplicateReport report;
    for (auto& [key, bucket] : buckets) {
        if (bucket.size() < 2) continue;
        std::sort(bucket.begin(), bucket.end(), [](const DuplicateCandidate& a, const DuplicateCandidate& b) {
            if (a.duration != b.duration) return a.duration < b.duration;
            return a.track_id < b.track_id;
        });

        size_t cluster_idx = 0;
        size_t i = 0;
        while (i < bucket.size()) {
            const double anchor = bucket[i].duration;
            size_t j = i + 1;
            while (j < bucket.size() && (bucket[j].duration - anchor) <= tol) {
                ++j;
            }
            if (j - i >= 2) {
                DuplicateGroup g;
                g.items.reserve(j - i);
                for (size_t k = i; k < j; ++k) {
                    g.duration += (bucket[k].duration - g.duration) / static_cast<double>(k - i + 1);
                    g.items.push_back(std::move(bucket[k]));
                }
                std::sort(g.items.begin(), g.items.end(), [](const DuplicateCandidate& a, const DuplicateCandidate& b) {
                    if (a.play_count != b.play_count) return a.play_count > b.play_count;
                    if (a.format != b.format) return a.format < b.format;
                    if (a.path != b.path) return a.path < b.path;
                    return a.track_id < b.track_id;
                });
                g.title = g.items.front().title;
                g.artist = g.items.front().artist;
                if (g.artist.empty()) {
                    for (const auto& it : g.items) {
                        if (!it.artist.empty()) { g.artist = it.artist; break; }
                    }
                }
                g.key = key + "#" + std::to_string(std::llround(g.duration)) + ":" + std::to_string(cluster_idx++);
                report.groups.push_back(std::move(g));
            }
            i = j;
        }
    }

    std::sort(report.groups.begin(), report.groups.end(), [](const DuplicateGroup& a, const DuplicateGroup& b) {
        if (a.items.size() != b.items.size()) return a.items.size() > b.items.size();
        if (a.artist != b.artist) return a.artist < b.artist;
        if (a.title != b.title) return a.title < b.title;
        if (a.duration != b.duration) return a.duration < b.duration;
        return a.key < b.key;
    });

    report.total_groups = report.groups.size();
    report.total_duplicates = 0;
    for (const auto& g : report.groups) {
        if (g.items.size() > 1) report.total_duplicates += (g.items.size() - 1);
    }
    return report;
}

inline nlohmann::json duplicate_report_json(const DuplicateReport& report) {
    using json = nlohmann::json;
    json groups = json::array();
    for (const auto& g : report.groups) {
        json items = json::array();
        for (const auto& it : g.items) {
            items.push_back({
                {"track_id", it.track_id},
                {"path", it.path},
                {"format", it.format},
                {"duration", it.duration},
                {"play_count", it.play_count},
                {"shared_file", it.shared_file}
            });
        }
        groups.push_back({
            {"key", g.key},
            {"title", g.title},
            {"artist", g.artist},
            {"duration", g.duration},
            {"items", std::move(items)}
        });
    }
    return {
        {"ok", true},
        {"groups", std::move(groups)},
        {"total_groups", report.total_groups},
        {"total_duplicates", report.total_duplicates}
    };
}

struct HeatmapDay {
    std::string date;
    double seconds = 0.0;
    unsigned tracks = 0;
};

struct TopArtistShare {
    std::string artist;
    double seconds = 0.0;
    double share = 0.0;
};

struct ListeningAnalytics {
    double total_seconds = 0.0;
    double daily_avg_seconds = 0.0;
    unsigned active_days = 0;
    std::array<HeatmapDay, 90> heatmap_90d{};
    std::array<double, 24> hourly_24{};
    std::array<unsigned, 24> hourly_24_tracks{};
    std::vector<TopArtistShare> top_artists;
};

inline void add_capped_seconds(double& seconds, double elapsed) {
    seconds = std::min(seconds + elapsed, std::numeric_limits<double>::max());
}

// Keep ordinary sums in seconds. On overflow, 2^-64 leaves room for
// every sample in a 64-bit container and preserves ratios between large sums.
struct ListeningSeconds {
    static constexpr double scale = 0x1p-64;
    double sum = 0;
    bool scaled = false;

    void add(double elapsed) {
        if (scaled) {
            sum += elapsed * scale;
            return;
        }
        const double next = sum + elapsed;
        if (std::isfinite(next)) sum = next;
        else {
            sum = sum * scale + elapsed * scale;
            scaled = true;
        }
    }

    double scaled_sum() const { return scaled ? sum : sum * scale; }
    double seconds() const { return scaled ? std::numeric_limits<double>::max() : sum; }
    double average(unsigned samples) const {
        const double mean = sum / samples;
        return scaled ? std::min(mean / scale, std::numeric_limits<double>::max()) : mean;
    }
    void merge(const ListeningSeconds& other) {
        if (!other.scaled) add(other.sum);
        else {
            sum = scaled_sum() + other.sum;
            scaled = true;
        }
    }
};

template<class ArtistMap>
struct BasicAnalyticsAccumulator {
    ListeningAnalytics out;
    ListeningSeconds total;
    std::array<int64_t, 91> day_bounds{};
    ArtistMap artist_seconds;
    int min_valid_day = 90;
    bool valid = false;

    void init(int64_t now_epoch,size_t expected_artists=1024) {
        out = ListeningAnalytics{};
        total = {};
        day_bounds.fill(-1);
        min_valid_day = 90;
        valid = false;
        if (now_epoch <= 0) now_epoch = static_cast<int64_t>(std::time(nullptr));
        if (now_epoch < 0) return;

        const std::time_t now_t = static_cast<std::time_t>(now_epoch);
        std::tm today_tm{};
        if (localtime_s(&today_tm, &now_t) != 0) return;
        today_tm.tm_hour = 0;
        today_tm.tm_min = 0;
        today_tm.tm_sec = 0;
        today_tm.tm_isdst = -1;

        for (int i = 0; i <= 90; ++i) {
            std::tm d_tm = today_tm;
            d_tm.tm_mday -= (89 - i);
            d_tm.tm_isdst = -1;
            const std::time_t t = std::mktime(&d_tm);
            if (t == static_cast<std::time_t>(-1)) {
                day_bounds[i] = -1;
            } else {
                day_bounds[i] = static_cast<int64_t>(t);
                if (i < 90) {
                    char buf[16]{};
                    std::snprintf(buf, sizeof(buf), "%04d-%02d-%02d",
                        d_tm.tm_year + 1900, d_tm.tm_mon + 1, d_tm.tm_mday);
                    out.heatmap_90d[i].date = buf;
                }
            }
        }
        if (day_bounds[90] > 0) {
            for (int d = 89; d >= 0; --d) {
                if (day_bounds[d] >= 0 && !out.heatmap_90d[d].date.empty() && day_bounds[d + 1] > day_bounds[d]) {
                    min_valid_day = d;
                } else {
                    break;
                }
            }
        }
        if (min_valid_day >= 90 || day_bounds[90] <= day_bounds[min_valid_day]) return;
        artist_seconds.reserve(expected_artists);
        valid = true;
    }

    inline int resolve_day_index(int64_t started) const {
        if (!valid || min_valid_day >= 90) return -1;
        if (started < day_bounds[min_valid_day] || started >= day_bounds[90]) return -1;

        int d = min_valid_day + static_cast<int>((started - day_bounds[min_valid_day]) / 86400);
        if (d < min_valid_day) d = min_valid_day;
        if (d > 89) d = 89;
        while (d > min_valid_day && started < day_bounds[d]) --d;
        while (d < 89 && started >= day_bounds[d + 1]) ++d;
        if (d < min_valid_day || d >= 90 || out.heatmap_90d[d].date.empty()) return -1;
        return d;
    }

    inline int local_hour_for_day(int d, int64_t started) const {
        int hour = 0;
        if (d >= 0 && d < 90 && day_bounds[d + 1] - day_bounds[d] == 86400) {
            hour = static_cast<int>((started - day_bounds[d]) / 3600);
        } else {
            const std::time_t st = static_cast<std::time_t>(started);
            std::tm stm{};
            if (localtime_s(&stm, &st) == 0) hour = stm.tm_hour;
        }
        if (hour < 0) hour = 0;
        if (hour > 23) hour = 23;
        return hour;
    }

    inline void add_event_for_day_hashed(int d, int64_t started, double raw_elapsed, const std::string* artist_ptr, uint64_t artist_hash) {
        if (!valid || d < min_valid_day || d >= 90 || out.heatmap_90d[d].date.empty()) return;
        if (!std::isfinite(raw_elapsed) || raw_elapsed <= 0.0) return;
        const int hour = local_hour_for_day(d, started);
        add_capped_seconds(out.heatmap_90d[d].seconds, raw_elapsed);
        ++out.heatmap_90d[d].tracks;
        add_capped_seconds(out.hourly_24[hour], raw_elapsed);
        ++out.hourly_24_tracks[hour];
        total.add(raw_elapsed);

        if (artist_ptr && !artist_ptr->empty()) {
            artist_seconds.get_or_emplace(*artist_ptr, artist_hash).first.add(raw_elapsed);
        }
    }

    inline void add_event_for_day(int d, int64_t started, double raw_elapsed, const std::string* artist_ptr) {
        const uint64_t h = (artist_ptr && !artist_ptr->empty()) ? hash_sv(*artist_ptr) : 0ULL;
        add_event_for_day_hashed(d, started, raw_elapsed, artist_ptr, h);
    }

    inline void add_event(int64_t started, double raw_elapsed, const std::string* artist_ptr) {
        if (!valid || !std::isfinite(raw_elapsed) || raw_elapsed <= 0.0) return;
        const int d = resolve_day_index(started);
        if (d >= 0) add_event_for_day(d, started, raw_elapsed, artist_ptr);
    }

    ListeningAnalytics finalize() {
        if (!valid) return out;
        out.total_seconds = total.seconds();
        out.daily_avg_seconds = total.scaled ? out.total_seconds : out.total_seconds / 90.0;
        for (const auto& day : out.heatmap_90d) {
            if (day.seconds > 0.0 || day.tracks > 0) ++out.active_days;
        }
        if (artist_seconds.size() != 0) {
            std::vector<const typename ArtistMap::Entry*> ranked;
            ranked.reserve(artist_seconds.size());
            for (const auto& entry : artist_seconds.entries)
                if (entry.val.sum > 0.0) ranked.push_back(&entry);
            const auto count = std::min<size_t>(5, ranked.size());
            std::partial_sort(ranked.begin(), ranked.begin()+count, ranked.end(),
                [](const auto* left,const auto* right) {
                    if(left->val.scaled!=right->val.scaled) return left->val.scaled;
                    if(left->val.sum!=right->val.sum) return left->val.sum>right->val.sum;
                    return left->key<right->key;
                });
            for(size_t i=0;i<count;++i){
                const auto& artist=*ranked[i];
                const double numerator = total.scaled ? artist.val.scaled_sum() : artist.val.sum;
                const double share = std::clamp(numerator / total.sum, 0.0, 1.0);
                out.top_artists.push_back({std::string(artist.key),artist.val.seconds(),share});
            }
        }
        return std::move(out);
    }
};

using AnalyticsAccumulator = BasicAnalyticsAccumulator<FlatStringMap<ListeningSeconds>>;

template<class History>
inline ListeningAnalytics compute_listening_analytics(const History& history, int64_t now_epoch) {
    AnalyticsAccumulator acc;
    acc.init(now_epoch);
    if (!acc.valid) return acc.out;

    for (const auto& e : history) {
        if (!e.is_object()) continue;
        int64_t started = -1;
        double raw_elapsed = 0.0;
        const std::string* artist_ptr = nullptr;
        bool has_started = false, has_listened = false;

        for (auto it = e.begin(); it != e.end(); ++it) {
            const auto& k = it.key();
            if (k == "started_at") {
                if (it->is_number_integer()) {
                    started = it->template get<int64_t>();
                    has_started = true;
                }
            } else if (k == "listened") {
                if (it->is_number()) {
                    raw_elapsed = it->template get<double>();
                    has_listened = true;
                }
            } else if (k == "artist") {
                if (it->is_string()) {
                    artist_ptr = &it->template get_ref<const std::string&>();
                }
            }
        }

        if (has_started && has_listened) {
            acc.add_event(started, raw_elapsed, artist_ptr);
        }
    }

    return acc.finalize();
}

inline void append_analytics_overview(nlohmann::json& overview, const ListeningAnalytics& a) {
    using json = nlohmann::json;
    json heatmap = json::array();
    for (const auto& day : a.heatmap_90d) {
        heatmap.push_back({{"date", day.date}, {"seconds", day.seconds}, {"tracks", day.tracks}});
    }
    json top = json::array();
    for (const auto& art : a.top_artists) {
        top.push_back({{"artist", art.artist}, {"seconds", art.seconds}, {"share", art.share}});
    }
    overview["total_seconds"] = a.total_seconds;
    overview["daily_avg_seconds"] = a.daily_avg_seconds;
    overview["active_days"] = a.active_days;
    overview["heatmap_90d"] = std::move(heatmap);
    overview["hourly_24"] = a.hourly_24;
    overview["hourly_24_tracks"] = a.hourly_24_tracks;
    overview["top_artists"] = std::move(top);
}

}
