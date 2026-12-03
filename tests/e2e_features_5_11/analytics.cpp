#include "native_cases.hpp"
#include "listening_stats.hpp"
#include "personal_store.hpp"
#include "stats_analytics.hpp"
#include "tag_cover_editor.hpp"

#include <ctime>
#include <limits>
#include <numeric>
#include <set>

using namespace e2e;

namespace {
int64_t today() {
    std::tm time{};
    time.tm_year = 126;
    time.tm_mon = 10;
    time.tm_mday = 28;
    time.tm_hour = 12;
    time.tm_isdst = -1;
    return std::mktime(&time);
}

json heard(std::string id = "A", std::string title = "Song", std::string artist = "Artist",
    double seconds = 60, int64_t offset = 0, std::string outcome = "completed",
    bool qualified = true) {
    const auto start = today() + offset;
    return {{"id", id}, {"title", title}, {"artist", artist}, {"album", "Fixture Album"},
        {"duration", 180}, {"started_at", start}, {"ended_at", start + 180},
        {"event_id", 1}, {"listened", seconds}, {"outcome", outcome}, {"qualified", qualified}};
}

json stats(const std::vector<json>& history, bool merge = false) {
    return ss::listening_stats(history, std::set<std::string>{},
        "2026-09-01", "2026-11-28", "plays", false, 0, 20, ss::LocalListeningDay{}, merge, today());
}

ss::DuplicateCandidate copy(std::string id, double duration = 180,
    std::string title = "Song", std::string artist = "Artist") {
    return {id + "|0", id, title, artist, id.ends_with(".mp3") ? "MP3" : "FLAC", duration, 7};
}

json duplicates(const std::vector<ss::DuplicateCandidate>& candidates) {
    return ss::duplicate_report_json(ss::find_duplicate_groups(candidates));
}
}

int main(int argc, char** argv) {
    return run({
        {1, "F7 default ranking preserves two physical track identities", [] {
            const auto result = stats({heard("A"), heard("B")});
            EXPECT(result.at("total") == 2 && result.at("rows").size() == 2);
        }},
        {1, "F7 normalized title and artist merge across copies", [] {
            const auto result = stats({heard("A", " SONG "), heard("B", "song", "  artist ")}, true);
            EXPECT(result.at("total") == 1);
            EXPECT(result.at("rows").at(0).at("plays") == 2);
        }},
        {1, "F7 scan groups matching copies across formats and preserves play counts", [] {
            const auto result = duplicates({copy("A.flac"), copy("B.mp3", 182)});
            const auto& items = result.at("groups").at(0).at("items");
            EXPECT(result.at("total_groups") == 1 && result.at("total_duplicates") == 1);
            std::set<std::string> formats;
            for (const auto& item : items) {
                formats.insert(item.at("format").get<std::string>());
                EXPECT(item.at("play_count") == 7 && !item.at("path").get<std::string>().empty());
            }
            const std::set<std::string> expected{"FLAC", "MP3"};
            EXPECT(formats == expected);
        }},
        {1, "F7 duplicate duration tolerance includes exactly three seconds", [] {
            EXPECT(duplicates({copy("A.flac"), copy("B.flac", 183)}).at("total_groups") == 1);
        }},
        {1, "F7 scan marks shared_file true for CUE subsongs and shared container paths", [] {
            const ss::DuplicateCandidate cueSubsong{"file://P:\\Album\\image.flac|1", "P:\\Album\\image.flac",
                "Shared Song", "Artist", "FLAC", 180, 3};
            const ss::DuplicateCandidate standalone{"file://P:\\Single\\track.mp3|0", "P:\\Single\\track.mp3",
                "Shared Song", "Artist", "MP3", 180, 2};
            const ss::DuplicateCandidate sharedA{"file://P:\\Multi\\disc.wav|0", "P:\\Multi\\disc.wav",
                "Shared Path Song", "Artist", "WAV", 200, 1};
            const ss::DuplicateCandidate sharedB{"file://P:\\Multi\\disc.wav|2", "P:\\Multi\\disc.wav",
                "Other Song", "Artist", "WAV", 210, 1};
            const ss::DuplicateCandidate sharedMatch{"file://P:\\Multi\\other.mp3|0", "P:\\Multi\\other.mp3",
                "Shared Path Song", "Artist", "MP3", 200, 1};
            const auto report = duplicates({cueSubsong, standalone, sharedA, sharedB, sharedMatch});
            EXPECT(report.at("total_groups") == 2);
            bool sawCueTrue = false, sawStandaloneFalse = false, sawSharedContainerTrue = false;
            for (const auto& group : report.at("groups")) {
                for (const auto& item : group.at("items")) {
                    const auto id = item.at("track_id").get<std::string>();
                    if (id == cueSubsong.track_id) sawCueTrue = item.at("shared_file") == true;
                    if (id == standalone.track_id) sawStandaloneFalse = item.at("shared_file") == false;
                    if (id == sharedA.track_id) sawSharedContainerTrue = item.at("shared_file") == true;
                }
            }
            EXPECT(sawCueTrue && sawStandaloneFalse && sawSharedContainerTrue);
        }},
        {2, "F7 songs by different artists are separate in both consumers", [] {
            EXPECT(stats({heard("A"), heard("B", "Song", "Artist B")}, true).at("total") == 2);
            EXPECT(duplicates({copy("A.flac"), copy("B.flac", 180, "Song", "Artist B")})
                .at("total_groups") == 0);
        }},
        {2, "F7 replayed library and playlist identity is not a second copy", [] {
            EXPECT(duplicates({copy("A.flac"), copy("A.flac")}).at("total_duplicates") == 0);
        }},
        {2, "F7 duration outside tolerance is excluded", [] {
            EXPECT(duplicates({copy("A.flac"), copy("B.flac", 183.01)}).at("total_groups") == 0);
        }},
        {2, "F7 empty catalog returns an empty groups array and zero counts", [] {
            const auto result = duplicates({});
            EXPECT(result.at("groups").is_array() && result.at("groups").empty());
            EXPECT(result.at("total_groups") == 0 && result.at("total_duplicates") == 0);
        }},
        {2, "F7 one artist's distinct song titles cannot collapse into the same ranking", [] {
            const auto result = stats({heard("A", "First recording"),
                heard("B", "Second recording")}, true);
            EXPECT(result.at("total") == 2);
        }},
        {3, "F7 combining duplicate metadata and durations keeps longer live version separate", [] {
            const auto result = duplicates({copy("studio-a.flac"), copy("studio-b.mp3", 182, " song ", "ARTIST"),
                copy("live.flac", 252), copy("different.flac", 180, "Song", "Other artist")});
            const auto& items = result.at("groups").at(0).at("items");
            EXPECT(items.size() == 2);
            EXPECT(items.at(0).at("path").get<std::string>().starts_with("studio-"));
            EXPECT(items.at(1).at("path").get<std::string>().starts_with("studio-"));
        }},
        {3, "F7+F9 a normalized tag edit makes an existing copy discoverable by its RawPath", [] {
            const auto original = copy("original.flac", 180, "Fixture Recording", "Fixture Artist");
            auto edited = copy("portable.mp3", 181, "Unknown", "Unknown");
            EXPECT(duplicates({original, edited}).at("total_groups") == 0);
            const auto tags = native_ss::tag_cover::validate_and_normalize_tags(
                {{"title", " Fixture Recording "}, {"artist", " Fixture Artist "}}).fields;
            edited.title = tags.at("TITLE");
            edited.artist = tags.at("ARTIST");
            const auto report = duplicates({original, edited});
            EXPECT(report.at("total_groups") == 1 && report.at("total_duplicates") == 1);
            const auto& group = report.at("groups").front();
            EXPECT(group.at("title") == "Fixture Recording" && group.at("artist") == "Fixture Artist");
            std::set<std::string> found;
            for (const auto& item : group.at("items"))
                found.insert(item.at("track_id").get<std::string>());
            const std::set<std::string> expected{original.track_id, edited.track_id};
            EXPECT(found == expected);
        }},
        {3, "F7+F8 listening to a located duplicate preserves both copies in the recap", [] {
            const auto original = copy("studio.flac");
            const auto alternate = copy("portable.mp3", 181);
            ss::PersonalStore personal;
            auto listen = [&](const std::string& id, double seconds, int offset) {
                const auto start = today() + offset;
                personal.begin(heard(id), start);
                personal.listen(seconds);
                personal.finish("completed", start + static_cast<int>(seconds));
            };
            listen(original.track_id, 80, -3600);
            EXPECT(ss::compute_listening_analytics(personal.history(), today()).total_seconds == 80);
            const auto report = duplicates({original, alternate});
            const auto& items = report.at("groups").front().at("items");
            const auto located = std::find_if(items.begin(), items.end(),
                [](const json& item) { return item.at("format") == "MP3"; });
            EXPECT(located != items.end());
            listen(located->at("track_id").get<std::string>(), 120, -1800);
            const auto recap = ss::compute_listening_analytics(personal.history(), today());
            EXPECT(recap.heatmap_90d.back().tracks == 2 && recap.heatmap_90d.back().seconds == 200);
            EXPECT(recap.hourly_24.at(11) == 200 && recap.top_artists.front().seconds == 200);
            EXPECT(personal.page("history", 0, 1).at("items").front().at("id") == alternate.track_id);
        }},
        {4, "F7 full catalog scan counts copies across 1,500 distinct songs", [] {
            std::vector<ss::DuplicateCandidate> catalog;
            for (int i = 0; i < 1500; ++i) {
                const auto name = "Recording " + std::to_string(i);
                catalog.push_back(copy(name + ".flac", 200, name));
                catalog.push_back(copy(name + ".mp3", 201, name));
            }
            const auto result = duplicates(catalog);
            EXPECT(result.at("total_groups") == 1500 && result.at("total_duplicates") == 1500);
            EXPECT(result.at("groups").size() == 1500);
        }},
        {4, "F9+F7+F8 normalized tag edit drives duplicate report and merged listening recap", [] {
            const auto original = copy("studio.flac", 180, "Blue Hour", "Fixture Artist");
            auto edited = copy("studio-copy.mp3", 181, "Untitled", "Unknown");
            EXPECT(duplicates({original, edited}).at("total_groups") == 0);
            const auto tags = native_ss::tag_cover::validate_and_normalize_tags(
                {{"title", " Blue Hour "}, {"artist", " Fixture Artist "}}).fields;
            edited.title = tags.at("TITLE");
            edited.artist = tags.at("ARTIST");
            const auto report = duplicates({original, edited});
            EXPECT(report.at("total_groups") == 1 && report.at("total_duplicates") == 1);
            const auto& group = report.at("groups").at(0);
            const auto title = group.at("title").get<std::string>();
            const auto artist = group.at("artist").get<std::string>();
            const auto& items = group.at("items");
            ss::PersonalStore personal;
            for (const auto& item : items) {
                const auto elapsed = item.at("format") == "FLAC" ? 150 : 80;
                const auto start = today() - 2 * elapsed;
                personal.begin(heard(item.at("track_id").get<std::string>(), title, artist), start);
                personal.listen(elapsed);
                personal.finish("completed", start + elapsed);
            }
            const auto& stored = personal.history();
            const std::vector<json> history(stored.begin(), stored.end());
            EXPECT(stats(history).at("total") == 2);
            const auto merged = stats(history, true);
            EXPECT(merged.at("total") == 1 && merged.at("rows").at(0).at("plays") == 2);
            const auto& recap = merged.at("overview");
            EXPECT(recap.at("heatmap_90d").back().at("seconds") == 230);
            EXPECT(recap.at("top_artists").front().at("artist") == "Fixture Artist");
            EXPECT(recap.at("top_artists").front().at("seconds") == 230);
        }},
        {1, "F8 heatmap contains 90 local dates and ends today", [] {
            const auto data = ss::compute_listening_analytics(std::vector{heard()}, today());
            EXPECT(data.heatmap_90d.size() == 90);
            EXPECT(data.heatmap_90d.front().date == "2026-08-31");
            EXPECT(data.heatmap_90d.back().date == "2026-11-28");
        }},
        {1, "F8 effective minutes accumulate across distinct days", [] {
            const auto data = ss::compute_listening_analytics(std::vector{heard(),
                heard("B", "Second song", "Artist", 30, -24 * 3600)}, today());
            EXPECT(data.total_seconds == 90 && data.active_days == 2 && data.daily_avg_seconds == 1);
            EXPECT(data.heatmap_90d.at(88).seconds == 30);
        }},
        {1, "F8 listening episodes populate the local-hour duration and track count", [] {
            const auto data = ss::compute_listening_analytics(std::vector{heard(), heard("B")}, today());
            EXPECT(data.hourly_24.at(12) == 120 && data.hourly_24_tracks.at(12) == 2);
            EXPECT(std::accumulate(data.hourly_24.begin(), data.hourly_24.end(), 0.0) == 120);
        }},
        {1, "F8 artist shares sort by effective duration instead of event count", [] {
            const auto data = ss::compute_listening_analytics(std::vector{heard("A", "Song", "Time leader", 90),
                heard("B", "Song", "Play leader", 30), heard("C", "Song", "Play leader", 30)}, today());
            EXPECT(data.top_artists.at(0).artist == "Time leader");
            EXPECT(std::abs(data.top_artists.at(0).share - 0.6) < 0.00001);
        }},
        {1, "F8 analytics data is additive to overview and ranking wire data", [] {
            const auto result = stats({heard()});
            EXPECT(result.at("rows").at(0).at("id") == "A");
            const auto& overview = result.at("overview");
            EXPECT(overview.at("heatmap_90d").size() == 90 && overview.at("hourly_24").size() == 24);
            EXPECT(overview.at("seconds") == 60 && overview.at("total_seconds") == 60);
        }},
        {2, "F8 empty history emits finite zeroes and empty rankings", [] {
            const auto data = ss::compute_listening_analytics(std::vector<json>{}, today());
            EXPECT(data.total_seconds == 0 && data.daily_avg_seconds == 0 && data.active_days == 0);
            EXPECT(data.top_artists.empty() && data.heatmap_90d.back().tracks == 0);
        }},
        {2, "F8 90-day window includes oldest date and excludes the day before", [] {
            const auto data = ss::compute_listening_analytics(std::vector{
                heard("A", "Oldest", "Artist", 60, -89 * 86400),
                heard("B", "Expired", "Artist", 90, -90 * 86400)}, today());
            EXPECT(data.heatmap_90d.front().seconds == 60 && data.total_seconds == 60);
        }},
        {2, "F8 short skips contribute only actual listened time without becoming qualified plays", [] {
            const std::vector history{heard(),
                heard("B", "Skip", "Artist", 2, 0, "skipped", false)};
            const auto data = ss::compute_listening_analytics(history, today());
            EXPECT(data.total_seconds == 62 && data.heatmap_90d.back().tracks == 2);
            EXPECT(stats(history).at("overview").at("plays") == 1);
        }},
        {2, "F8 recap ignores time between start and end beyond actual listening", [] {
            auto event = heard("A", "Paused for a break", "Artist", 65);
            event["ended_at"] = today() + 6 * 3600;
            const auto data = ss::compute_listening_analytics(std::vector{event}, today());
            EXPECT(data.total_seconds == 65 && data.hourly_24.at(12) == 65);
        }},
        {2, "F8 top artist list caps at five while shares use total time", [] {
            std::vector<json> events;
            for (int i = 0; i < 6; ++i) {
                events.push_back(heard(std::to_string(i), "Song", "Artist " + std::to_string(i), 30 + 10 * i));
            }
            const auto data = ss::compute_listening_analytics(events, today());
            EXPECT(data.top_artists.size() == 5 && data.total_seconds == 330);
            EXPECT(std::abs(data.top_artists.front().share - 80.0 / 330) < 0.00001);
        }},
        {2, "F8 zero elapsed qualified entry does not create listening activity", [] {
            const auto data = ss::compute_listening_analytics(std::vector{
                heard("A", "Silent", "Artist", 0)}, today());
            EXPECT(data.total_seconds == 0 && data.active_days == 0 && data.heatmap_90d.back().tracks == 0);
        }},
        {2, "F8 analytics sanitizes NaN, negative duration, and future timestamps", [] {
            auto nanEvent = heard("N", "NaN", "Bad Artist", std::numeric_limits<double>::quiet_NaN());
            auto infEvent = heard("I", "Inf", "Bad Artist", std::numeric_limits<double>::infinity());
            auto negEvent = heard("G", "Neg", "Bad Artist", -45.0);
            auto futureEvent = heard("F", "Future", "Bad Artist", 120.0, 2 * 86400);
            auto missingFields = json{{"id", "M"}, {"artist", "Bad Artist"}};
            const auto data = ss::compute_listening_analytics(
                std::vector{heard("V", "Valid", "Good Artist", 60.0),
                    nanEvent, infEvent, negEvent, futureEvent, missingFields}, today());
            EXPECT(data.total_seconds == 60.0 && std::isfinite(data.daily_avg_seconds));
            EXPECT(data.active_days == 1 && data.heatmap_90d.back().tracks == 1);
            EXPECT(data.hourly_24.at(12) == 60.0);
            EXPECT(data.top_artists.size() == 1 && data.top_artists.front().artist == "Good Artist");
        }},
        {3, "F8+F9 corrected artist attribution shifts the recap share on the next listen", [] {
            const auto past = heard("A", "Recording", "Old credit", 60, -3600);
            const auto tags = native_ss::tag_cover::validate_and_normalize_tags(
                {{"artist", " Corrected credit "}}).fields;
            const auto next = heard("A", "Recording", tags.at("ARTIST"), 90, -1800);
            const auto old = ss::compute_listening_analytics(std::vector{past}, today());
            EXPECT(old.top_artists.size() == 1 && old.top_artists.front().artist == "Old credit");
            const auto recap = ss::compute_listening_analytics(std::vector{past, next}, today());
            EXPECT(recap.total_seconds == 150 && recap.top_artists.size() == 2);
            EXPECT(recap.top_artists[0].artist == "Corrected credit" && recap.top_artists[0].seconds == 90);
            EXPECT(std::abs(recap.top_artists[0].share - 0.6) < 0.000001);
            EXPECT(recap.top_artists[1].artist == "Old credit" && recap.top_artists[1].seconds == 60);
        }},
        {3, "F8 toggling merged ranking preserves recap totals and bins", [] {
            const std::vector history{heard("A"), heard("B", "song", "ARTIST", 45, -3600)};
            const auto distinct = stats(history);
            const auto merged = stats(history, true);
            EXPECT(distinct.at("total") == 2 && merged.at("total") == 1);
            for (const auto* key : {"heatmap_90d", "hourly_24", "total_seconds", "top_artists"})
                EXPECT(distinct.at("overview").at(key) == merged.at("overview").at(key));
        }},
        {4, "F8 10,000-event Bridge-ready summary completes under 15 ms", [] {
            std::vector<json> history;
            history.reserve(10000);
            for (int i = 0; i < 10000; ++i) {
                const auto id = std::to_string(i % 500);
                history.push_back(heard(id, "Song " + id, "Artist " + std::to_string(i % 50),
                    60, -(i % 76) * 86400 - (i % 12) * 3600));
            }
            EXPECT(stats(history).at("overview").at("total_seconds") == 600000);
            std::vector<double> durations;
            for (int trial = 0; trial < 5; ++trial) {
                const auto start = std::chrono::steady_clock::now();
                const auto result = stats(history);
                durations.push_back(std::chrono::duration<double, std::milli>(
                    std::chrono::steady_clock::now() - start).count());
                EXPECT(result.at("overview").at("heatmap_90d").size() == 90);
            }
            std::sort(durations.begin(), durations.end());
            std::cout << "F8 median of 5 warm runs: " << durations.at(2) << " ms\n";
            EXPECT(durations.at(2) < 15);
        }}
    }, argc, argv);
}
