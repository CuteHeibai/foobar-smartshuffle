#include "stats_analytics.hpp"
#include "listening_stats.hpp"
#include "personal_store.hpp"
#include <array>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <ctime>
#include <functional>
#include <iostream>
#include <limits>
#include <stdexcept>
#include <string>
#include <vector>

using nlohmann::json;
using ss::DuplicateCandidate;
using ss::PersonalStore;

namespace {
int passed = 0, failed = 0;

void expect(bool ok, const char* message) {
    if (!ok) throw std::runtime_error(message);
}

void test(const char* name, const std::function<void()>& body) {
    try {
        body();
        ++passed;
        std::cout << "PASS " << name << '\n';
    } catch (const std::exception& e) {
        ++failed;
        std::cerr << "FAIL " << name << ": " << e.what() << '\n';
    }
}

int64_t make_local_epoch(int year, int month, int day, int hour, int min, int sec) {
    std::tm tm{};
    tm.tm_year = year - 1900;
    tm.tm_mon = month - 1;
    tm.tm_mday = day;
    tm.tm_hour = hour;
    tm.tm_min = min;
    tm.tm_sec = sec;
    tm.tm_isdst = -1;
    const std::time_t t = std::mktime(&tm);
    expect(t != static_cast<std::time_t>(-1), "mktime failed");
    return static_cast<int64_t>(t);
}

std::string local_day_str(int64_t epoch_seconds) {
    std::time_t t = static_cast<std::time_t>(epoch_seconds);
    std::tm local{};
    if (localtime_s(&local, &t) != 0) return {};
    char buf[16]{};
    return std::strftime(buf, sizeof(buf), "%Y-%m-%d", &local) ? std::string(buf) : std::string{};
}

json make_track(const std::string& id, const std::string& title, const std::string& artist, const std::string& album, double duration) {
    return {{"id", id}, {"title", title}, {"artist", artist}, {"album", album}, {"duration", duration}};
}

std::map<std::string, ss::TrackListeningSignal> reference_listening_signals(const json& history) {
    std::map<std::string, ss::ListeningRow> rows;
    for (const auto& event : history) {
        if (!event.is_object() || !event.contains("id") || !event["id"].is_string()) continue;
        const auto& id = event.at("id").get_ref<const std::string&>();
        if (id.empty()) continue;
        auto& row = rows[id];
        row.id = id;
        row.add(event);
    }
    unsigned maxPlays = 0;
    for (const auto& entry : rows) maxPlays = std::max(maxPlays, entry.second.plays);
    std::map<std::string, ss::TrackListeningSignal> result;
    for (const auto& [id, row] : rows) {
        if (row.ended == 0) continue;
        const auto score = row.positive ? std::clamp(row.score(maxPlays) / 100.0, 0.0, 1.0) : 0.0;
        result.emplace(id, ss::TrackListeningSignal{score, row.ended, row.switches});
    }
    return result;
}
}

int main() {
    test("track listening signals exactly match the reference across 10000 events", [] {
        constexpr size_t eventCount = 10000;
        json history = json::array({123, json::object(), {{"id", ""}}, {{"id", 42}}});
        auto& events = history.get_ref<json::array_t&>();
        events.reserve(eventCount);
        auto add = [&](const std::string& id, const char* outcome, double elapsed, double duration, bool qualified) {
            auto event = make_track(id, "A long title that exceeds inline string storage",
                "An artist name that exceeds inline string storage", "An album name that exceeds inline string storage", duration);
            event.update({{"started_at", 1781539200 + static_cast<int64_t>(events.size())},
                {"outcome", outcome}, {"listened", elapsed}, {"qualified", qualified}});
            events.push_back(std::move(event));
        };
        for (int i = 0; i < 32; ++i) add("playing-only", "playing", 120, 120, true);
        events.back().erase("duration");
        add("zero-duration", "completed", 15, 0, true);
        add("no-positive", "switched", 0, 50, false);
        add("no-positive", "playing", 25, 50, true);
        add("lower-clamp", "switched", -1000, 100, false);
        add("lower-clamp", "completed", 1, 100, false);
        for (size_t i = 0; events.size() < eventCount; ++i) {
            constexpr std::array outcomes{"completed", "switched", "skipped", "playing"};
            const auto variant = (i / 512 + i % 512) % outcomes.size();
            add("D:\\music\\listening-benchmark-" + std::to_string(i % 512) + ".flac|0",
                outcomes[variant], variant == 0 ? 180.0 : 11.0, 120.0, variant != 1);
        }

        const auto expected = reference_listening_signals(history);
        const auto actual = ss::track_listening_signals(history);
        expect(actual.size() == expected.size(), "same number of signals");
        for (const auto& [id, want] : expected) {
            const auto& got = actual.at(id);
            expect(got.score == want.score && got.samples == want.samples && got.switches == want.switches,
                "score, ended samples and confirmed switches must match exactly");
        }
        expect(!actual.contains("playing-only"), "playing-only track has no ended signal");
        expect(actual.at("no-positive").score == 0.0 && actual.at("no-positive").samples == 1 &&
            actual.at("no-positive").switches == 1, "playing time does not make an ended sample positive");
        const double zeroDurationScore = (50 * std::log1p(1.0) / std::log1p(32.0) + 25) / .75 / 100.0;
        expect(actual.at("zero-duration").score == zeroDurationScore,
            "zero duration uses the no-ratio formula and qualified playing events still normalize it");
        expect(actual.at("lower-clamp").score == 0.0, "negative aggregate score is clamped");

        std::array<double, 7> times{};
        for (auto& elapsed : times) {
            const auto begin = std::chrono::steady_clock::now();
            const auto result = ss::track_listening_signals(history);
            elapsed = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - begin).count();
            expect(result.size() == expected.size(), "timed query returns all signals");
        }
        std::sort(times.begin(), times.end());
        std::cout << "  [10000-event track signals] median of " << times.size() << " queries: "
                  << times[times.size() / 2] << " ms\n";
    });

    test("duplicate report preserves large finite mean duration on the wire", [] {
        DuplicateCandidate a{"A","a.flac","Song","Artist","FLAC",1e308,1,false};
        DuplicateCandidate b{"B","b.flac","Song","Artist","FLAC",1e308,1,false};
        const auto report = ss::find_duplicate_groups({a, b});
        expect(report.total_groups == 1, "equal durations should form one group");
        const auto wire = json::parse(ss::duplicate_report_json(report).dump());
        expect(wire.at("groups").at(0).at("duration") == 1e308, "serialized mean must equal the finite input");
    });

    test("duplicate duration tolerance includes exactly three seconds", [] {
        DuplicateCandidate a{"A","a.flac","Song","Artist","FLAC",100,1,false};
        DuplicateCandidate b{"B","b.flac","Song","Artist","FLAC",103,1,false};
        expect(ss::find_duplicate_groups({a,b}).total_groups == 1, "exact boundary groups");
        b.duration = 103.0000005;
        expect(ss::find_duplicate_groups({a,b}).total_groups == 0, "half a microsecond outside boundary");
    });

    test("empty track ID or outcome contributes to no ranking or overview", [] {
        const int64_t now = 1781539200;
        json event = {{"id",""},{"outcome","completed"},{"started_at",now},{"qualified",true},{"listened",1}};
        auto query = [&](const json& history) {
            return ss::listening_stats(history, {}, "2025", "2027", "plays", false, 0, 20, ss::LocalListeningDay{}, false, now);
        };
        const auto empty = query(json::array());
        expect(query(json::array({event})) == empty, "anonymous event must match empty history");
        event["id"] = "A";
        event["outcome"] = "";
        expect(query(json::array({event})) == empty, "empty outcome must match empty history");
    });

    test("finite oversized samples preserve row averages, artist shares and finite totals", [] {
        const int64_t now = make_local_epoch(2026, 6, 15, 12, 0, 0);
        const double cap = std::numeric_limits<double>::max();
        json event = {{"id","A"},{"title","Song"},{"artist","Artist"},{"album","Album"},{"outcome","completed"},
            {"started_at",now},{"qualified",true},{"listened",1e308},{"duration",1e308}};
        json history = json::array({event,event});
        auto query = [&](bool merge) {
            return json::parse(ss::listening_stats(history, {}, "2025", "2027", "average", false,
                0, 20, ss::LocalListeningDay{}, merge, now).dump());
        };
        const auto result = query(false);
        const auto& row = result.at("rows").at(0);
        const auto& ov = result.at("overview");
        expect(row.at("average") == 1e308, "two finite identical samples retain their mean");
        expect(row.at("seconds") == cap && ov.at("seconds") == cap && ov.at("total_seconds") == cap &&
            ov.at("daily_avg_seconds") == cap && ov.at("heatmap_90d").at(89).at("seconds") == cap &&
            ov.at("hourly_24").at(12) == cap && ov.at("daily").at(local_day_str(now)) == cap,
            "duration fields saturate at double max");
        for (auto key : {"artists","albums","top_artists"})
            expect(ov.at(key).at(0).at("seconds") == cap, "group seconds saturate");
        expect(ov.at("top_artists").at(0).at("share") == 1.0, "sole artist owns all listening time");
        history[1]["id"] = "B";
        expect(query(true).at("rows").at(0).at("average") == 1e308, "merged row retains its mean");
        event["artist"] = "Second";
        history.push_back(event);
        const auto artists = query(false).at("overview").at("top_artists");
        expect(std::abs(artists.at(0).at("share").get<double>() - 2.0/3) < 1e-15 &&
            std::abs(artists.at(1).at("share").get<double>() - 1.0/3) < 1e-15, "shares retain relative totals");
    });

    test("overview follows the selected dates without changing v1 rolling data", [] {
        const auto now = make_local_epoch(2026, 6, 15, 17, 0, 0);
        const auto recent = make_local_epoch(2026, 6, 1, 9, 0, 0);
        const auto old = make_local_epoch(2026, 1, 15, 23, 0, 0);
        const json events = json::array({
            {{"id","A"},{"artist","Today"},{"outcome","completed"},{"started_at",now},{"listened",70}},
            {{"id","B"},{"artist","June"},{"outcome","completed"},{"started_at",recent},{"listened",95}},
            {{"id","C"},{"artist","January"},{"outcome","completed"},{"started_at",old},{"listened",20}}
        });
        auto query = [&](std::string from, std::string to) {
            return ss::listening_stats(events, {}, from, to, "plays", false, 0, 10,
                ss::LocalListeningDay{}, false, now).at("overview");
        };
        const auto week = query("2026-06-09","2026-06-15");
        expect(week.at("total_seconds") == 165 && week.at("hourly_24").at(9) == 95, "v1 still uses 90 days");
        const auto& p = week.at("period");
        expect(p.at("from") == "2026-06-09" && p.at("to") == "2026-06-15", "period is explicit");
        expect(p.at("hourly_24").at(9) == 0 && p.at("hourly_24").at(17) == 70, "hourly distribution is filtered");
        expect(p.at("daily_tracks") == json{{"2026-06-15",1}}, "only active dates included");
        expect(p.at("top_artists").at(0).at("artist") == "Today", "shares exclude other days");
        const auto month = query("2026-05-17","2026-06-15").at("period");
        expect(month.at("hourly_24_tracks").at(9) == 1 && month.at("top_artists").at(0).at("artist") == "June", "monthly totals");
        const auto prior = query("2026-01-15","2026-01-15").at("period");
        expect(prior.at("hourly_24").at(23) == 20 && prior.at("daily_tracks").at("2026-01-15") == 1, "historical day");
    });

    test("recent selected dates honor the Day callback independently of the local heatmap", [] {
        const int64_t start = make_local_epoch(2026, 6, 14, 23, 0, 0);
        const json events = json::array({{{"id","A"},{"outcome","completed"},{"started_at",start},{"listened",20}}});
        auto shifted_day = [](int64_t t) { return local_day_str(t + 2 * 3600); };
        const auto stats = ss::listening_stats(events, {}, "2026-06-15", "2026-06-15", "plays", false,
            0, 10, shifted_day, false, start + 86400);
        expect(stats.at("total") == 1 && stats.at("first") == "2026-06-15" && stats.at("last") == "2026-06-15",
            "recent callback controls filter and extrema");
        expect(stats.at("overview").at("daily") == json{{"2026-06-15",20}}, "selected day follows callback");
        const auto& cell = stats.at("overview").at("heatmap_90d").at(88);
        expect(cell.at("date") == "2026-06-14" && cell.at("seconds") == 20, "heatmap retains local date");
    });

    test("historical Day callbacks can disagree inside an otherwise ordinary local day", [] {
        const int64_t midnight = make_local_epoch(2026, 1, 15, 0, 0, 0);
        json events = json::array();
        for (int offset : {1,2,3,4,3600,46800,61200}) {
            events.push_back({{"id","A"},{"outcome","completed"},{"started_at",midnight + offset},{"listened",10}});
        }
        auto split_day = [midnight](int64_t t) {
            return t >= midnight + 12*3600 && t < midnight + 15*3600 ? "2026-01-16" : local_day_str(t);
        };
        const auto stats = ss::listening_stats(events, {}, "2026-01-01", "2026-02-01", "plays", false,
            0, 10, split_day, false, make_local_epoch(2027, 7, 1, 0, 0, 0));
        expect(stats.at("overview").at("daily") == json{{"2026-01-15",60},{"2026-01-16",10}},
            "interior event must use supplied day");
    });
    test("normalization handles ASCII, fullwidth, NBSP, Latin-1, ZWSP, and empty titles", [] {
        expect(ss::normalize_track_text("  Hello\t\tWorld  ") == "hello world", "collapse ASCII whitespace and case");
        expect(ss::normalize_track_text("\xEF\xBB\xBF\xE2\x80\x8B\xE3\x80\x80\xEF\xBC\xA1\xEF\xBC\xA2\xEF\xBC\xA3\xC2\xA0\xC3\x89\xE3\x80\x80") == "abc \xC3\xA9",
            "strip BOM/ZWSP, fold fullwidth ABC, NBSP/fullwidth space, and Latin-1 E-acute");
        expect(ss::normalized_track_key("   \xE2\x80\x8B\xE3\x80\x80  ", "Artist") == "", "empty title yields empty key");
        expect(ss::normalized_track_key("Song A", "Artist B") == ss::normalized_track_key("  song\xC2\xA0" "a ", "ARTIST\xE3\x80\x80" "b"),
            "normalized keys match across whitespace and case");
        expect(ss::normalize_file_path_key("  D:/Music/FLAC/Track.flac  ") == "d:\\music\\flac\\track.flac",
            "path key normalizes slashes and ASCII case");
    });

    test("duplicate grouping enforces +-3s anchor clustering, deduplication, shared_file, and unique keys", [] {
        std::vector<DuplicateCandidate> cands = {
            {"D:\\Music\\a.flac|0", "D:\\Music\\a.flac", "Night Drive", "Synth Boy", "FLAC", 200.0, 8.0, false},
            // Exact duplicate track_id from a playlist must be deduplicated out
            {"D:\\Music\\a.flac|0", "D:\\Music\\a.flac", "Night Drive", "Synth Boy", "FLAC", 200.0, 8.0, false},
            // Same track within 2.9s and 3.0s
            {"D:\\Music\\a.mp3|0", "D:\\Music\\a.mp3", "  night\xC2\xA0" "drive ", "SYNTH BOY", "MP3", 202.9, 2.0, false},
            {"D:\\Music\\a.m4a|0", "D:\\Music\\a.m4a", "Night Drive", "Synth Boy", "AAC", 203.0, 5.0, false},
            // Separate extended mix cluster (260s and 262s) for same (title, artist)
            {"D:\\Music\\a_ext1.flac|0", "D:\\Music\\a_ext1.flac", "Night Drive", "Synth Boy", "FLAC", 260.0, 1.0, false},
            {"D:\\Music\\a_ext2.mp3|0", "D:\\Music\\a_ext2.mp3", "Night Drive", "Synth Boy", "MP3", 262.0, 4.0, false},
            // Non-chained anchor test: 100s, 102.5s, 105s -> [100, 102.5] group, 105s singleton dropped!
            {"D:\\Music\\c1.flac|0", "D:\\Music\\c1.flac", "Chain Test", "Artist C", "FLAC", 100.0, 3.0, false},
            {"D:\\Music\\c2.mp3|0", "D:\\Music\\c2.mp3", "Chain Test", "Artist C", "MP3", 102.5, 1.0, false},
            {"D:\\Music\\c3.ogg|0", "D:\\Music\\c3.ogg", "Chain Test", "Artist C", "OGG", 105.0, 9.0, false},
            // Shared physical file via subsong != 0 and duplicate path
            {"D:\\Music\\cue_image.flac|1", "D:\\Music\\cue_image.flac", "Cue Song", "Artist Q", "FLAC", 180.0, 4.0, false},
            {"D:\\Music\\cue_image.flac|2", "D:\\Music\\cue_image.flac", "Cue Song", "Artist Q", "FLAC", 181.0, 1.0, false},
            // Empty title or <= 0 duration ignored
            {"D:\\Music\\empty.mp3|0", "D:\\Music\\empty.mp3", "   ", "Artist Q", "MP3", 180.0, 0.0, false},
            {"D:\\Music\\empty2.mp3|0", "D:\\Music\\empty2.mp3", "", "Artist Q", "MP3", 180.0, 0.0, false},
            {"D:\\Music\\zero.mp3|0", "D:\\Music\\zero.mp3", "Zero Dur", "Artist Q", "MP3", 0.0, 0.0, false},
            {"D:\\Music\\zero2.mp3|0", "D:\\Music\\zero2.mp3", "Zero Dur", "Artist Q", "MP3", 0.0, 0.0, false}
        };

        const auto report = ss::find_duplicate_groups(cands, 3.0);
        expect(report.total_groups == 4, "4 duplicate groups formed (2 clusters for Night Drive, 1 Chain Test, 1 Cue Song)");
        expect(report.total_duplicates == 5, "total_duplicates = (3-1)+(2-1)+(2-1)+(2-1) = 5");

        const auto j = ss::duplicate_report_json(report);
        expect(j.at("ok") == true && j.at("total_groups") == 4 && j.at("total_duplicates") == 5, "json report counts");
        const auto& groups = j.at("groups");
        expect(groups.at(0).at("items").size() == 3, "largest group sorted first (Night Drive 3 items)");
        expect(groups.at(0).at("items").at(0).at("track_id") == "D:\\Music\\a.flac|0", "items sorted by play_count desc");

        std::unordered_set<std::string> keys;
        bool saw_chain = false, saw_cue_shared = false;
        for (const auto& g : groups) {
            expect(keys.insert(g.at("key").get<std::string>()).second, "all group keys are unique");
            if (g.at("title") == "Chain Test") {
                saw_chain = true;
                expect(g.at("items").size() == 2, "105s item is NOT transitively merged with 100s");
            }
            if (g.at("title") == "Cue Song") {
                saw_cue_shared = true;
                expect(g.at("items").at(0).at("shared_file") == true && g.at("items").at(1).at("shared_file") == true,
                    "shared_file flagged for CUE/same-path tracks");
            }
        }
        expect(saw_chain && saw_cue_shared, "chain and cue groups present");
    });

    test("90-day heatmap, 24h distribution, and top 5 artists exclude out-of-window and zero-listened events", [] {
        const int64_t now = make_local_epoch(2026, 6, 15, 15, 30, 0);
        const int64_t day0_noon = make_local_epoch(2026, 3, 18, 12, 0, 0); // 89 days before 2026-06-15
        const int64_t day_minus_90 = make_local_epoch(2026, 3, 17, 23, 59, 0); // 90 days before -> excluded
        const int64_t future = make_local_epoch(2026, 6, 16, 0, 10, 0); // tomorrow -> excluded

        std::vector<json> history = {
            // Today hour 15: two plays
            {{"id", "t1"}, {"artist", "Artist A"}, {"started_at", make_local_epoch(2026, 6, 15, 15, 5, 0)}, {"listened", 180.0}},
            {{"id", "t2"}, {"artist", "Artist B"}, {"started_at", make_local_epoch(2026, 6, 15, 15, 10, 0)}, {"listened", 120.0}},
            // Today hour 15 zero-listened failed event -> must NOT increment tracks/active_days
            {{"id", "t_zero"}, {"artist", "Artist Z"}, {"started_at", make_local_epoch(2026, 6, 15, 15, 20, 0)}, {"listened", 0.0}},
            // 89 days ago (day 0) hour 9 -> zero-listened only -> day 0 must stay inactive!
            {{"id", "t_day0_zero"}, {"artist", "Artist Z"}, {"started_at", day0_noon}, {"listened", 0.0}},
            // 88 days ago (day 1) hour 9 -> active
            {{"id", "t3"}, {"artist", "Artist A"}, {"started_at", make_local_epoch(2026, 3, 19, 9, 15, 0)}, {"listened", 240.0}},
            // More artists to test Top 5 limit & ordering
            {{"id", "t4"}, {"artist", "Artist C"}, {"started_at", make_local_epoch(2026, 5, 1, 20, 0, 0)}, {"listened", 90.0}},
            {{"id", "t5"}, {"artist", "Artist D"}, {"started_at", make_local_epoch(2026, 5, 2, 21, 0, 0)}, {"listened", 60.0}},
            {{"id", "t6"}, {"artist", "Artist E"}, {"started_at", make_local_epoch(2026, 5, 3, 22, 0, 0)}, {"listened", 30.0}},
            {{"id", "t7"}, {"artist", "Artist F"}, {"started_at", make_local_epoch(2026, 5, 4, 23, 0, 0)}, {"listened", 10.0}},
            // Out of window -> excluded
            {{"id", "old"}, {"artist", "Artist Old"}, {"started_at", day_minus_90}, {"listened", 999.0}},
            {{"id", "fut"}, {"artist", "Artist Future"}, {"started_at", future}, {"listened", 999.0}}
        };

        const auto a = ss::compute_listening_analytics(history, now);
        expect(a.heatmap_90d.size() == 90, "90 heatmap days");
        expect(a.heatmap_90d[0].date == "2026-03-18", "day 0 is 89 days ago");
        expect(a.heatmap_90d[89].date == "2026-06-15", "day 89 is today");
        expect(a.heatmap_90d[0].seconds == 0.0 && a.heatmap_90d[0].tracks == 0, "zero-listened does not mark day 0 active");
        expect(a.heatmap_90d[1].seconds == 240.0 && a.heatmap_90d[1].tracks == 1, "day 1 captured");
        expect(a.heatmap_90d[89].seconds == 300.0 && a.heatmap_90d[89].tracks == 2, "today captured without zero-listened");
        expect(std::abs(a.total_seconds - 730.0) < 1e-9, "total_seconds = 730");
        expect(std::abs(a.daily_avg_seconds - 730.0 / 90.0) < 1e-9, "daily_avg_seconds = total / 90");
        expect(a.active_days == 6, "6 active days");
        expect(std::abs(a.hourly_24[15] - 300.0) < 1e-9 && a.hourly_24_tracks[15] == 2, "hour 15 stats");
        expect(std::abs(a.hourly_24[9] - 240.0) < 1e-9 && a.hourly_24_tracks[9] == 1, "hour 9 stats");
        expect(a.top_artists.size() == 5, "top_artists capped at 5");
        expect(a.top_artists[0].artist == "Artist A" && std::abs(a.top_artists[0].seconds - 420.0) < 1e-9, "top artist A = 420s");
        expect(a.top_artists[4].artist == "Artist E", "6th artist F excluded");
        double share_sum = 0.0;
        for (const auto& art : a.top_artists) share_sum += art.share;
        expect(share_sum <= 1.0 + 1e-9 && share_sum > 0.98, "shares in valid [0,1] range");
    });

    test("listening_stats merge_by_track, zeroIds, analytics overview, and Features 1-3 smoke check", [] {
        const int64_t now = make_local_epoch(2026, 6, 15, 16, 0, 0);
        PersonalStore s;
        s.begin(make_track("D:\\lib\\song.flac|0", "  Blue   Sky ", "Mika", "Old Album", 200.0), now - 3600);
        s.listen(180.0);
        s.finish("completed", now - 3420);

        s.begin(make_track("D:\\lib\\song.mp3|0", "blue sky", "MIKA", "New Album", 200.0), now - 1800);
        s.listen(40.0);
        s.finish("switched", now - 1760);

        s.begin(make_track("D:\\lib\\other.flac|0", "Other Song", "Other Artist", "Other Album", 180.0), now - 900);
        s.listen(150.0);
        s.finish("completed", now - 750);

        const std::set<std::string> zeroIds = {"D:\\lib\\song.flac|0", "D:\\lib\\unplayed.flac|0"};
        const std::string today = local_day_str(now);

        const auto unmerged = ss::listening_stats(s.history(), zeroIds, today, today, "plays", true, 0, 20, local_day_str, false, now);
        expect(unmerged.at("total") == 4, "unmerged includes 3 played IDs + 1 unplayed zeroId");

        const auto merged = ss::listening_stats(s.history(), zeroIds, today, today, "plays", true, 0, 20, local_day_str, true, now);
        expect(merged.at("total") == 3, "merged collapses song.flac + song.mp3 + suppresses already-played zeroId, keeping unplayed zeroId");
        expect(merged.at("overview").at("unique") == 2, "merged overview.unique counts 2 unique merged songs");
        expect(merged.at("overview").at("heatmap_90d").size() == 90, "overview includes 90d heatmap");
        expect(merged.at("overview").at("hourly_24").size() == 24, "overview includes 24h distribution");
        expect(merged.at("overview").at("top_artists").size() == 3, "overview includes top artists (Mika, MIKA, Other Artist)");

        const auto merged_score = ss::listening_stats(s.history(), zeroIds, today, today, "score", false, 0, 20, local_day_str, true, now);
        expect(merged_score.at("total") == 2, "score drops unplayed zeroId");
        bool saw_merged_song = false;
        for (const auto& r : merged_score.at("rows")) {
            if (r.at("album") == "New Album") {
                saw_merged_song = true;
                expect(r.at("id") == "D:\\lib\\song.mp3|0", "latest id preserved");
                expect(r.at("samples") == 2 && r.at("plays") == 1 && r.at("switches") == 1, "merged counters");
                expect(std::abs(r.at("average").get<double>() - 110.0) < 1e-9, "merged average (180+40)/2 = 110");
                expect(r.at("score").get<double>() >= 0.0 && r.at("score").get<double>() <= 100.0, "clamped score");
            }
        }
        expect(saw_merged_song, "merged song row present");

        // Features 1-3 smoke check: track_listening_signals + build_smart_collections remain intact
        const auto signals = ss::track_listening_signals(s.history());
        expect(signals.size() == 3 && signals.at("D:\\lib\\other.flac|0").score > 0.5, "Features 1-3 track_listening_signals works");
        std::vector<ss::SmartTrackInput> cat = {
            {"D:\\lib\\song.mp3|0", "blue sky", "MIKA", "New Album", 200.0, 2.0, {}},
            {"D:\\lib\\other.flac|0", "Other Song", "Other Artist", "Other Album", 180.0, 1.0, {}},
            {"D:\\lib\\unplayed.flac|0", "Unplayed", "Artist U", "Album U", 180.0, 0.0, {}}
        };
        const auto sc = ss::build_smart_collections(cat, s.history(), std::vector<json>{}, now, 10, 42);
        expect(sc.collections.size() == 5, "Features 1-3 build_smart_collections works");
    });

    test("10,000 distinct multilingual tracks, artists and albums with merge on and off", [] {

    using json=nlohmann::json;
    constexpr int64_t now=1781539200;
    std::vector<json> events;
    events.reserve(10000);
    for (int i=0;i<10000;++i) {
        auto num=std::to_string(i);
        auto tag=" \xE6\x84\x9B\xE6\xA5\xBD " + num;
        events.push_back({{"id","file://D:/Synthetic/Track"+num+".flac|0"},{"title","Since the album release"+tag},
            {"artist","Compilations artist"+tag},{"album","Collection"+tag},{"started_at",now-i*333},
            {"listened",90},{"duration",196},{"qualified",true},{"outcome","completed"}});
    }
    for (bool merge : {false,true}) {
        auto start=std::chrono::steady_clock::now();
        auto result=ss::listening_stats(events,{},"2026-01-01","2026-08-01","score",false,0,20,ss::LocalListeningDay{},merge,now);
        auto end=std::chrono::steady_clock::now();
        expect(result.at("total")==10000 && result.at("rows").size()==20,"high-cardinality page");
        std::cout << "merge=" << merge << " rows=" << result.at("total") << " ms=" <<
            std::chrono::duration<double,std::milli>(end-start).count() << "\n";
        expect(std::chrono::duration<double,std::milli>(end-start).count()<15.0,"distinct-track query exceeded 15 ms");
    }
    });

    test("zero-play metadata is merged before ranking and pagination", [] {
        std::set<std::string> ids{"a","b","c","d"};
        std::map<std::string,ss::ListeningCandidateMetadata> meta{
            {"a",{"Song","Artist","Album"}},{"b",{"song","ARTIST","Other"}},
            {"c",{"Third","Different","Album"}},{"d",{"Third","Different","Album"}}
        };
        json events=json::array({{{"id","a"},{"title","Song"},{"artist","Artist"},{"album","Album"},
            {"started_at",1700000000},{"duration",200},{"listened",120},{"qualified",true},{"outcome","completed"}}});
        auto page=[&](size_t start){return ss::listening_stats(events,ids,"2000-01-01","2099-01-01","plays",true,
             start,1,ss::LocalListeningDay{},true,1700000000,&meta);};
        auto low=page(0),high=page(1);
        expect(low.at("total")==2 && low.at("rows")[0].at("id")=="c" && low.at("rows")[0].at("title")=="Third","distinct zero groups");
        expect(high.at("rows")[0].at("id")=="a" && high.at("rows")[0].at("plays")==1,"played and zero copies merged");
    });

    test("10,000-event analytics and listening_stats benchmark runs in < 15ms under /O2", [] {
        const int64_t now = make_local_epoch(2026, 6, 15, 18, 0, 0);
        json hist = json::array();
        for (int i = 0; i < 10000; ++i) {
            const int day_back = i % 90;
            const int hour_offset = (i * 7) % 24;
            const int64_t ts = now - static_cast<int64_t>(day_back) * 86400 - static_cast<int64_t>(hour_offset) * 3600;
            const std::string id = "D:\\Lib\\track_" + std::to_string(i % 400) + ".flac|0";
            const std::string artist = "Artist " + std::to_string(i % 200);
            hist.push_back({
                {"event_id", static_cast<uint64_t>(10000 - i)},
                {"id", id},
                {"title", "Track " + std::to_string(i % 400)},
                {"artist", artist},
                {"album", "Album " + std::to_string(i % 80)},
                {"duration", 210.0},
                {"started_at", ts},
                {"ended_at", ts + 100},
                {"listened", 45.0 + (i % 120)},
                {"outcome", i % 5 == 0 ? "switched" : "completed"},
                {"qualified", true}
            });
        }
        PersonalStore s;
        s.load({
            {"version", 1},
            {"revision", 1},
            {"next_event_id", 10001},
            {"history", std::move(hist)},
            {"favorites", json::array()},
            {"later", json::array()}
        }, now);
        expect(s.history().size() == 10000, "10,000 events populated");

        const auto t0 = std::chrono::steady_clock::now();
        const auto analytics = ss::compute_listening_analytics(s.history(), now);
        const auto t1 = std::chrono::steady_clock::now();
        const double analytics_ms = std::chrono::duration<double, std::milli>(t1 - t0).count();

        const std::string from = local_day_str(now - 89LL * 86400);
        const std::string to = local_day_str(now);
        const auto t2 = std::chrono::steady_clock::now();
        const auto full = ss::listening_stats(s.history(), {}, from, to, "score", false, 0, 20, ss::LocalListeningDay{}, true, now);
        const auto t3 = std::chrono::steady_clock::now();
        const double full_ms = std::chrono::duration<double, std::milli>(t3 - t2).count();

        std::cout << "  [benchmark] compute_listening_analytics(10k) = " << analytics_ms << " ms; listening_stats(10k, merge=true) = " << full_ms << " ms\n";
        expect(analytics.total_seconds > 0.0 && analytics.heatmap_90d.size() == 90 && analytics.top_artists.size() == 5, "analytics sanity");
        expect(full.at("rows").size() == 20 && full.at("overview").at("heatmap_90d").size() == 90, "full listening_stats sanity");
        expect(analytics_ms < 15.0, "compute_listening_analytics 10k events must finish in < 15ms");
        expect(full_ms < 15.0, "listening_stats 10k events must finish in < 15ms");
    });

    test("worst-case 10,000 events (1200 Unicode tracks, 560 artists, merge=false and true) runs < 15ms under /O2", [] {
        const int64_t now = make_local_epoch(2026, 6, 15, 18, 0, 0);
        json hist = json::array();
        for (int i = 0; i < 10000; ++i) {
            const int day_back = i % 90;
            const int hour_offset = (i * 7) % 24;
            const int64_t ts = now - static_cast<int64_t>(day_back) * 86400 - static_cast<int64_t>(hour_offset) * 3600;
            const int tid = i % 1200;
            const int aid = i % 560;
            hist.push_back({
                {"event_id", static_cast<uint64_t>(10000 - i)},
                {"id", "D:\\Music\\Library\\日本語トラック_長い名前_" + std::to_string(tid) + ".flac|0"},
                {"title", "夜明けのメロディ — Extended Mix 第" + std::to_string(tid) + "番"},
                {"artist", "アーティスト・グループ_" + std::to_string(aid)},
                {"album", "コンピレーション・アルバム_" + std::to_string(i % 200)},
                {"duration", 240.0},
                {"started_at", ts},
                {"ended_at", ts + 100},
                {"listened", 45.0 + (i % 150)},
                {"outcome", i % 5 == 0 ? "switched" : "completed"},
                {"qualified", true}
            });
        }
        const std::string from = local_day_str(now - 89LL * 86400);
        const std::string to = local_day_str(now);
        // Warmup once
        (void)ss::listening_stats(hist, {}, from, to, "score", false, 0, 20, ss::LocalListeningDay{}, true, now);

        const auto t0 = std::chrono::steady_clock::now();
        const auto unmerged = ss::listening_stats(hist, {}, from, to, "score", false, 0, 20, ss::LocalListeningDay{}, false, now);
        const auto t1 = std::chrono::steady_clock::now();
        const auto merged = ss::listening_stats(hist, {}, from, to, "score", false, 0, 20, ss::LocalListeningDay{}, true, now);
        const auto t2 = std::chrono::steady_clock::now();

        const double unmerged_ms = std::chrono::duration<double, std::milli>(t1 - t0).count();
        const double merged_ms = std::chrono::duration<double, std::milli>(t2 - t1).count();
        std::cout << "  [worst-case benchmark] merge=false: " << unmerged_ms << " ms; merge=true: " << merged_ms << " ms\n";
        expect(unmerged.at("total") == 1200 && merged.at("total") == 1200, "1200 unique tracks counted");
        expect(unmerged_ms < 15.0, "worst-case listening_stats(merge=false) must finish in < 15ms");
        expect(merged_ms < 15.0, "worst-case listening_stats(merge=true) must finish in < 15ms");
    });

    test("mixed 5,000 out-of-90d + 5,000 in-90d 10k-event cold benchmark runs < 15ms and matches uncached results", [] {
        const int64_t now = make_local_epoch(2026, 6, 15, 23, 30, 0);
        // Precompute exact local midnights (DST-safe) for 0..220 days back
        std::vector<int64_t> midnights(221, 0);
        for (int d = 0; d <= 220; ++d) {
            std::tm tm{};
            tm.tm_year = 2026 - 1900;
            tm.tm_mon = 6 - 1;
            tm.tm_mday = 15 - d;
            tm.tm_hour = 0;
            tm.tm_min = 0;
            tm.tm_sec = 0;
            tm.tm_isdst = -1;
            const std::time_t mt = std::mktime(&tm);
            expect(mt != static_cast<std::time_t>(-1), "mktime midnight failed");
            midnights[d] = static_cast<int64_t>(mt);
        }
        json hist = json::array();
        for (int i = 0; i < 10000; ++i) {
            const bool out = i < 5000;
            const int day_back = out ? (120 + (i % 91)) : (i % 90);
            const int hour_offset = (i * 7) % 23;
            const int64_t ts = midnights[day_back] + static_cast<int64_t>(hour_offset) * 3600 + 1800;
            const int tid = i % 1000;
            const int aid = i % 500;
            hist.push_back({
                {"event_id", static_cast<uint64_t>(10000 - i)},
                {"id", "D:\\Music\\Mix\\Track_" + std::to_string(tid) + ".flac|0"},
                {"title", "Mixed Song " + std::to_string(tid)},
                {"artist", "Mixed Artist " + std::to_string(aid)},
                {"album", "Mixed Album " + std::to_string(i % 150)},
                {"duration", 220.0},
                {"started_at", ts},
                {"ended_at", ts + 90},
                {"listened", 50.0 + (i % 140)},
                {"outcome", i % 5 == 0 ? "switched" : "completed"},
                {"qualified", true}
            });
        }
        const std::string from90 = local_day_str(midnights[89]);
        const std::string fromAll = local_day_str(midnights[220]);
        const std::string to = local_day_str(midnights[0]);

        // Cold Run 0 (no warmup!) for both rangeAll and range90
        const auto c0 = std::chrono::steady_clock::now();
        const auto resAll = ss::listening_stats(hist, {}, fromAll, to, "score", false, 0, 20, ss::LocalListeningDay{}, true, now);
        const auto c1 = std::chrono::steady_clock::now();
        const auto res90 = ss::listening_stats(hist, {}, from90, to, "score", false, 0, 20, ss::LocalListeningDay{}, false, now);
        const auto c2 = std::chrono::steady_clock::now();

        const double coldAll_ms = std::chrono::duration<double, std::milli>(c1 - c0).count();
        const double cold90_ms = std::chrono::duration<double, std::milli>(c2 - c1).count();
        std::cout << "  [mixed 5k+5k cold benchmark] rangeAll(merge=true): " << coldAll_ms
                  << " ms; range90(merge=false): " << cold90_ms << " ms\n";
        expect(coldAll_ms < 15.0, "cold mixed 5k+5k rangeAll must finish in < 15ms");
        expect(cold90_ms < 15.0, "cold mixed 5k+5k range90 must finish in < 15ms");

        expect(resAll.at("overview").at("plays") == 10000 && res90.at("overview").at("plays") == 5000,
            "mixed 5k+5k counts 10k plays in rangeAll and 5k plays in range90");
        expect(resAll.at("first") == local_day_str(midnights[210]) && resAll.at("last") == to,
            "mixed 5k+5k first/last span full range");
        expect(res90.at("first") == local_day_str(midnights[210]) && res90.at("last") == to,
            "mixed 5k+5k range90 still tracks earliest first across out-of-window events");

        // Compare every response field with the independent per-event calendar path.
        expect(resAll == ss::listening_stats(hist, {}, fromAll, to, "score", false, 0, 20, local_day_str, true, now),
            "local calendar policy matches generic exact callback for all dates, merged");
        expect(res90 == ss::listening_stats(hist, {}, from90, to, "score", false, 0, 20, local_day_str, false, now),
            "local calendar policy matches generic exact callback for 90 days, unmerged");

        // Soundness check 1: UTC Day callback (differs from local time on non-UTC hosts!)
        auto utc_day_str = [](int64_t epoch_seconds) -> std::string {
            std::time_t t = static_cast<std::time_t>(epoch_seconds);
            std::tm u{};
            if (gmtime_s(&u, &t) != 0) return {};
            char buf[16]{};
            return std::strftime(buf, sizeof(buf), "%Y-%m-%d", &u) ? std::string(buf) : std::string{};
        };
        json utc_hist = json::array();
        const int64_t utc_base = make_local_epoch(2026, 1, 10, 12, 0, 0);
        for (int i = 0; i < 40; ++i) {
            // Mix noon UTC (matches local CST) and 01:00 UTC (crosses midnight in UTC-6!)
            const int64_t ts = (i < 20)
                ? (utc_base - static_cast<int64_t>(i) * 86400)
                : (utc_base - static_cast<int64_t>(i - 20) * 86400 - 11 * 3600);
            utc_hist.push_back({
                {"id", "u" + std::to_string(i)}, {"title", "U"}, {"artist", "A"}, {"album", "B"},
                {"duration", 100.0}, {"started_at", ts}, {"listened", 25.0},
                {"outcome", "completed"}, {"qualified", true}
            });
        }
        const auto utc_res = ss::listening_stats(utc_hist, {}, "2025-01-01", "2026-02-01", "plays", false, 0, 50, utc_day_str, false, now);
        std::map<std::string, double> expected_utc_daily;
        for (const auto& ev : utc_hist) {
            expected_utc_daily[utc_day_str(ev.at("started_at").get<int64_t>())] += 25.0;
        }
        expect(utc_res.at("overview").at("daily").get<std::map<std::string, double>>() == expected_utc_daily,
            "UTC Day callback produces exact daily buckets even after local-matching initial events");

        // Soundness check 2: Piecewise Day callback (starts like local_day_str, then switches below cutoff)
        const int64_t cutoff = 1000000000LL;
        auto piecewise_day = [cutoff](int64_t t) -> std::string {
            return t < cutoff ? "2020-01-01" : local_day_str(t);
        };
        json pw_hist = json::array();
        for (int i = 0; i < 30; ++i) {
            const int64_t ts = (i < 15) ? (cutoff + 500000 + i * 86400) : (cutoff - 500000 - i * 86400);
            pw_hist.push_back({
                {"id", "p" + std::to_string(i)}, {"title", "P"}, {"artist", "A"}, {"album", "B"},
                {"duration", 100.0}, {"started_at", ts}, {"listened", 10.0},
                {"outcome", "completed"}, {"qualified", true}
            });
        }
        const auto pw_res = ss::listening_stats(pw_hist, {}, "2020-01-01", "2020-01-01", "plays", false, 0, 50, piecewise_day, false, now);
        expect(pw_res.at("total") == 15 && std::abs(pw_res.at("overview").at("seconds").get<double>() - 150.0) < 1e-9,
            "piecewise Day callback is never mis-bucketed by prior local-time matches");

        // Soundness check 3: Synthetic non-calendar Day callback with > 20 out-of-window events
        auto synthetic_day = [](int64_t t) -> std::string {
            return (t % 200 < 100) ? "2020-01-01" : "2020-01-02";
        };
        json synth_hist = json::array();
        for (int i = 0; i < 40; ++i) {
            synth_hist.push_back({
                {"id", "s" + std::to_string(i)}, {"title", "S"}, {"artist", "A"}, {"album", "B"},
                {"duration", 100.0}, {"started_at", 500000 + i * 50}, {"listened", 10.0},
                {"outcome", "completed"}, {"qualified", true}
            });
        }
        const auto synth_res = ss::listening_stats(synth_hist, {}, "2020-01-01", "2020-01-01", "plays", false, 0, 50, synthetic_day, false, now);
        expect(synth_res.at("total") == 20 && std::abs(synth_res.at("overview").at("seconds").get<double>() - 200.0) < 1e-9,
            "custom non-calendar Day callback remains exact past 20 out-of-window events");
    });

    test("malformed JSON events and NaN/Inf/negative values do not throw or poison overview", [] {
        const int64_t now = make_local_epoch(2026, 6, 15, 12, 0, 0);
        const std::string today = local_day_str(now);
        const double nan_val = std::numeric_limits<double>::quiet_NaN();
        const double inf_val = std::numeric_limits<double>::infinity();

        json hist = json::array();
        hist.push_back(123);
        hist.push_back(nullptr);
        hist.push_back("bad");
        hist.push_back(json::array({1, 2}));
        hist.push_back({{"id", 42}, {"outcome", "completed"}, {"started_at", now}, {"listened", 50.0}});
        hist.push_back({{"id", "missing_outcome"}, {"outcome", nullptr}, {"started_at", now}, {"listened", 50.0}});
        hist.push_back({{"id", "nan_track"}, {"outcome", "completed"}, {"started_at", now}, {"listened", nan_val}, {"duration", inf_val}, {"qualified", "yes"}, {"title", 99}});
        hist.push_back({{"id", "neg_track"}, {"outcome", "completed"}, {"started_at", now}, {"listened", -20.0}, {"duration", -10.0}, {"qualified", false}});
        hist.push_back({{"id", "bad_types"}, {"outcome", "completed"}, {"started_at", "bad"}, {"listened", "bad"}, {"duration", nullptr}, {"qualified", 1}});
        hist.push_back({{"id", "valid_track"}, {"title", "Valid"}, {"artist", "ValidArtist"}, {"album", "ValidAlbum"},
            {"outcome", "completed"}, {"started_at", now}, {"listened", 120.0}, {"duration", 240.0}, {"qualified", true}});

        const auto res = ss::listening_stats(hist, {}, today, today, "score", false, 0, 20, local_day_str, true, now);
        const auto& ov = res.at("overview");
        expect(std::isfinite(ov.at("seconds").get<double>()) && std::abs(ov.at("seconds").get<double>() - 120.0) < 1e-9,
            "overview.seconds ignores NaN/Inf/negative");
        expect(std::isfinite(ov.at("total_seconds").get<double>()) && std::abs(ov.at("total_seconds").get<double>() - 120.0) < 1e-9,
            "overview.total_seconds ignores NaN/Inf/negative");
        expect(ov.at("plays") == 1, "only valid qualified play counted");
    });

    test("negative started_at preserves metadata, near-1970 skips empty-date cells, and subsong avoids ULL overflow", [] {
        auto custom_day = [](int64_t t) -> std::string { return t < 0 ? "1969-12-31" : local_day_str(t); };
        const json neg_hist = json::array({
            {{"id", "pre70"}, {"title", "Old Title"}, {"artist", "Old Artist"}, {"album", "Old Album"},
             {"outcome", "completed"}, {"started_at", -100}, {"listened", 60.0}, {"duration", 120.0}, {"qualified", true}}
        });
        const auto neg_unmerged = ss::listening_stats(neg_hist, {}, "1969-12-31", "1969-12-31", "plays", false, 0, 10, custom_day, false, 1000000);
        const auto neg_merged = ss::listening_stats(neg_hist, {}, "1969-12-31", "1969-12-31", "plays", false, 0, 10, custom_day, true, 1000000);
        expect(neg_unmerged.at("rows").at(0).at("title") == "Old Title" && neg_merged.at("rows").at(0).at("album") == "Old Album",
            "negative started_at retains title/artist/album in both unmerged and merged modes");

        const int64_t near_1970 = 30LL * 86400;
        const json hist_1970 = json::array({
            {{"id", "ep0"}, {"artist", "A0"}, {"outcome", "completed"}, {"started_at", 0}, {"listened", 50.0}, {"duration", 100.0}, {"qualified", true}},
            {{"id", "ep30"}, {"artist", "A30"}, {"outcome", "completed"}, {"started_at", near_1970 - 3600}, {"listened", 40.0}, {"duration", 100.0}, {"qualified", true}}
        });
        const auto a1970 = ss::compute_listening_analytics(hist_1970, near_1970);
        for (const auto& cell : a1970.heatmap_90d) {
            if (cell.date.empty()) {
                expect(cell.seconds == 0.0 && cell.tracks == 0, "empty-date heatmap cell must never accumulate data");
            }
        }
        expect(std::abs(a1970.heatmap_90d[89].seconds - 40.0) < 1e-9, "valid 1970-01-30 day still buckets normally");

        expect(ss::has_nonzero_subsong("D:\\ov.flac|18446744073709551616") == true, "ULL overflow subsong is nonzero");
        expect(ss::has_nonzero_subsong("D:\\ov.flac|00000000000000000000000") == false, "all-zero subsong is false");
        expect(ss::has_nonzero_subsong("D:\\ov.flac|0") == false, "zero subsong is false");
        expect(ss::has_nonzero_subsong("D:\\ov.flac|") == false, "empty subsong is false");
        expect(ss::has_nonzero_subsong("D:\\ov.flac|12x") == false, "non-digit subsong is false");
    });

    std::cout << passed << " stats analytics checks passed; " << failed << " failed\n";
    return failed ? 1 : 0;
}
