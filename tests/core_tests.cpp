#include "core.hpp"
#include "listening_stats.hpp"
#include <algorithm>
#include <cmath>
#include <iostream>
#include <limits>
#include <map>
#include <set>
#include <stdexcept>
#include <string>
#include <tuple>
#include <vector>

namespace {
int checks = 0;
#define CHECK(expr) do { ++checks; if (!(expr)) throw std::runtime_error(std::string(__func__) + ": " #expr); } while (false)
ss::Track track(std::string id, double count = 0, std::vector<double> features = {}, std::string genre = {}) {
    ss::Track t; t.id = std::move(id); t.play_count = count; t.features = std::move(features); t.genre = std::move(genre); return t;
}
void permutation(const std::vector<std::string>& ids, std::size_t size) {
    CHECK(ids.size() == size); CHECK(std::set<std::string>(ids.begin(), ids.end()).size() == size);
}
void empty_singleton_and_duplicate_ids() {
    CHECK(ss::order({}, {}, 0, "", {}).empty());
    auto a = track("a");
    CHECK(ss::order({a}, {1, -1}, 3, "a", {}) == std::vector<std::string>{"a"});
    CHECK(ss::order({a, a, track("")}, {}, 1, "", {}) == std::vector<std::string>{"a"});
}
void playlist_batch_order() {
    const std::vector<ss::Track> rows{track("a|0",1),track("b|0",99),track("a|0"),track("a|1",12),track("c|0"),track("b|0")};
    CHECK(ss::playlist_queue_order({}, {}, 0, {}, nullptr).empty());
    CHECK(ss::playlist_queue_order({rows[0],rows[0]}, {}, 0, {}, &rows[0]) == (std::vector<size_t>{0,1}));
    int liked=0,rare=0;
    for(unsigned i=0;i<150;++i){
        auto order=ss::playlist_queue_order(rows,{1,0},i,{},&rows[0]);
        CHECK(order.size()==rows.size());
        CHECK(rows[order[0]].id!=rows[0].id);
        std::set<std::string> first;
        for(size_t k=0;k<4;++k)first.insert(rows[order[k]].id);
        CHECK(first.size()==4);
        CHECK(order==ss::playlist_queue_order(rows,{1,0},i,{},&rows[0]));
        liked+=order.front()==1;
        rare+=ss::playlist_queue_order(rows,{-1,0},i,{},&rows[0]).front()==1;
        std::sort(order.begin(),order.end());
        CHECK(order==(std::vector<size_t>{0,1,2,3,4,5}));
    }
    CHECK(liked>rare+30);
}
void reproducibility_and_input_reorder() {
    std::vector<ss::Track> tracks;
    for (int i = 0; i < 40; ++i) tracks.push_back(track(std::to_string(i), i, {double(i), double(i % 4)}));
    const auto ordered = ss::order(tracks, {.4, -.7}, 42, "1", {});
    permutation(ordered, 40);
    CHECK(ss::order(tracks, {.4, -.7}, 42, "1", {}) == ordered);
    std::reverse(tracks.begin(), tracks.end());
    CHECK(ss::order(tracks, {.4, -.7}, 42, "1", {}) == ordered);
    CHECK(ss::order(tracks, {.4, -.7}, 43, "1", {}) != ordered);
}
void center_and_equal_counts_are_neutral() {
    std::vector<ss::Track> tracks{track("a"), track("b"), track("c"), track("d")};
    int first[4]{};
    for (uint64_t seed = 0; seed < 4000; ++seed) {
        const auto neutral = ss::order(tracks, {}, seed, "", {});
        ++first[neutral.front()[0] - 'a'];
        CHECK(ss::order(tracks, {1, 1}, seed, "", {}) == neutral);
        CHECK(ss::order(tracks, {-1, -1}, seed, "", {}) == neutral);
        CHECK(ss::order(tracks, {1, 0}, seed, "", {{"a", 4}, {"b", 4}, {"c", 4}, {"d", 4}}) == neutral);
    }
    for (int value : first) CHECK(value > 800 && value < 1200);
}
void frequency_directions_and_continuity() {
    const std::vector<ss::Track> tracks{track("low", 0), track("middle", 10), track("high", 1000)};
    double means[5]{};
    const double points[]{-1, -.5, 0, .5, 1};
    for (int point = 0; point < 5; ++point) for (uint64_t seed = 0; seed < 3000; ++seed) {
        const auto id = ss::order(tracks, {points[point], 0}, seed, "", {}).front();
        means[point] += id == "high" ? 2 : id == "middle" ? 1 : 0;
    }
    for (int point = 1; point < 5; ++point) CHECK(means[point] > means[point - 1] + 300);
    CHECK(means[0] / 3000 < .3); CHECK(means[4] / 3000 > 1.7);
    int recent_wins = 0;
    for (uint64_t seed = 0; seed < 1000; ++seed)
        recent_wins += ss::order({track("historical", 100), track("recent", 0)}, {1, 0}, seed, "", {{"recent", 20}}).front() == "recent";
    CHECK(recent_wins > 900); // 2*log(21) exceeds log(101).
}
void tied_frequency_is_equal() {
    std::vector<ss::Track> tracks{track("a", 5), track("b", 5), track("c", 100)};
    int a = 0, b = 0;
    for (uint64_t seed = 0; seed < 5000; ++seed) {
        auto result = ss::order(tracks, {-1, 0}, seed, "", {});
        a += result.front() == "a"; b += result.front() == "b";
    }
    CHECK(std::abs(a - b) < 250); CHECK(a + b > 4500);
}
void similarity_audio_labels_and_missing() {
    auto a = track("a", 0, {100, 0, -2}, "Rock"); a.artist = "Alice";
    auto b = a; b.id = "b";
    CHECK(std::abs(ss::similarity(a, b) - 1) < 1e-9);
    b.features = {-100, 1, 20}; b.genre = "Classical"; b.artist = "Bob";
    CHECK(ss::similarity(a, b) >= 0 && ss::similarity(a, b) < .6);
    auto same_audio_other_tags = a; same_audio_other_tags.genre = "Jazz"; same_audio_other_tags.artist = "Bob";
    CHECK(std::abs(ss::similarity(a, same_audio_other_tags) - .8) < 1e-9);
    auto labels_only = track("c", 0, {}, " rock "); labels_only.artist = " ALICE ";
    CHECK(std::abs(ss::similarity(a, labels_only) - 1) < 1e-9);
    auto unknown = track("unknown"); unknown.title = "Rock"; unknown.duration = 300;
    CHECK(std::isnan(ss::similarity(a, unknown)));
    CHECK(std::isnan(ss::similarity(unknown, unknown)));
    auto corrupt = track("bad", 0, {std::numeric_limits<double>::quiet_NaN(), std::numeric_limits<double>::infinity()});
    CHECK(std::isnan(ss::similarity(corrupt, corrupt)));
    CHECK(std::abs(ss::similarity(a, b) - ss::similarity(b, a)) < 1e-12);
}
void vertical_directions_use_previous_track() {
    const std::vector<ss::Track> tracks{
        track("a", 0, {0, 0}), track("b", 0, {.01, 0}),
        track("c", 0, {100, 1}), track("d", 0, {100.01, 1})};
    auto transitions = [](const std::vector<std::string>& ids) {
        int jumps = 0;
        for (std::size_t i = 1; i < ids.size(); ++i) jumps += (ids[i - 1] <= "b") != (ids[i] <= "b");
        return jumps;
    };
    double down = 0, up = 0;
    int down_first_near = 0, up_first_far = 0;
    for (uint64_t seed = 0; seed < 2000; ++seed) {
        const auto d = ss::order(tracks, {0, -1}, seed, "a", {});
        const auto u = ss::order(tracks, {0, 1}, seed, "a", {});
        down += transitions(d); up += transitions(u);
        down_first_near += d.front() <= "b"; up_first_far += u.front() >= "c";
    }
    CHECK(up - down > 1800); CHECK(down_first_near > 1800); CHECK(up_first_far > 1800);
}
void heterogeneous_audio_scale_and_mixed_corner() {
    const std::vector<ss::Track> tracks{
        track("reference", 0, {0, 0, 0}), track("near", 0, {.001, 0, 0}),
        track("far_frequent", 1000, {100000, 1, .01}), track("far_rare", 0, {100001, 1, .01})};
    auto rescaled = tracks;
    for (auto& t : rescaled) t.features[0] *= 10000;
    int corner_wins = 0;
    for (uint64_t seed = 0; seed < 1000; ++seed) {
        const auto original = ss::order(tracks, {1, 1}, seed, "reference", {});
        CHECK(ss::order(rescaled, {1, 1}, seed, "reference", {}) == original);
        corner_wins += original.front() == "far_frequent";
    }
    CHECK(corner_wins > 900);
}
void separate_anchor_is_reference_only() {
    const auto anchor = track("anchor", 1e9, {0, 0}, "Rock");
    const std::vector<ss::Track> pending{track("near", 0, {.01, 0}, "Rock"), track("far", 100, {100, 1}, "Jazz")};
    int down_near = 0, up_far = 0;
    for (uint64_t seed = 0; seed < 2000; ++seed) {
        // Explicit anchor must override the legacy in-corpus reference string.
        const auto down = ss::order(pending, {0, -1}, seed, "far", {}, &anchor);
        const auto up = ss::order(pending, {0, 1}, seed, "", {}, &anchor);
        permutation(down, 2); permutation(up, 2);
        CHECK(std::find(down.begin(), down.end(), "anchor") == down.end());
        down_near += down.front() == "near"; up_far += up.front() == "far";
        CHECK(ss::order(pending, {1, 0}, seed, "", {}, &anchor) == ss::order(pending, {1, 0}, seed, "", {}));
    }
    CHECK(down_near > 1900); CHECK(up_far > 1900);
    const auto distant = track("distant", 0, {100});
    const std::vector<ss::Track> sparse{track("known", 0, {0}), track("unknown")};
    int known_first = 0;
    for (uint64_t seed = 0; seed < 1000; ++seed)
        known_first += ss::order(sparse, {0, -1}, seed, "", {}, &distant).front() == "known";
    CHECK(known_first < 200); // Anchor must join scaling; a constant candidate dimension is not identical to it.
}
void corrupt_numeric_inputs_are_normalized() {
    const double nan = std::numeric_limits<double>::quiet_NaN(), inf = std::numeric_limits<double>::infinity();
    std::vector<ss::Track> tracks{track("a", nan), track("b", inf), track("c", -10)};
    auto clean = tracks; for (auto& t : clean) t.play_count = 0;
    CHECK(ss::order(tracks, {nan, inf}, 99, "", {{"a", -20}}) == ss::order(clean, {}, 99, "", {}));
    CHECK(ss::order(clean, {100, -100}, 89, "", {}) == ss::order(clean, {1, -1}, 89, "", {}));
}
void rounds_preserve_history_and_pending_order() {
    ss::Round r; r.remaining = {"b", "a", "b", "deleted", "seen"}; r.seen = {"seen", "seen"}; r.last = "seen";
    std::vector<ss::Track> tracks{track("a"), track("b"), track("seen"), track("new")};
    ss::reconcile(r, tracks, 20, {});
    CHECK(r.seen == std::vector<std::string>{"seen"}); permutation(r.remaining, 3);
    CHECK(std::find(r.remaining.begin(), r.remaining.end(), "b") < std::find(r.remaining.begin(), r.remaining.end(), "a"));
    const auto pending = r.remaining;
    std::reverse(tracks.begin(), tracks.end()); ss::reconcile(r, tracks, 90, {});
    CHECK(r.remaining == pending); CHECK(r.last == "seen"); CHECK(r.number == 1);
    ss::consume(r, "b"); CHECK(r.last == "b"); CHECK(r.seen == (std::vector<std::string>{"seen", "b"}));
    CHECK(std::find(r.remaining.begin(), r.remaining.end(), "b") == r.remaining.end());
    ss::consume(r, "seen"); CHECK(r.last == "seen"); CHECK(r.seen == (std::vector<std::string>{"seen", "b"}));
    ss::consume(r, ""); CHECK(r.last == "seen");
    ss::reconcile(r, {track("a"), track("new")}, 3, {});
    CHECK(r.seen == (std::vector<std::string>{"seen", "b"}));
}
void consuming_pending_reference_is_safe() {
    ss::Round r; r.remaining = {"a", "b", "c"};
    ss::consume(r, r.remaining.front());
    CHECK(r.last == "a"); CHECK(r.seen == std::vector<std::string>{"a"});
    CHECK(r.remaining == (std::vector<std::string>{"b", "c"}));
}
void newly_added_tracks_receive_weighted_positions() {
    int high_first = 0, low_first = 0;
    for (uint64_t seed = 0; seed < 2000; ++seed) {
        ss::Round high; high.preference = {1, 0}; high.remaining = {"a", "b"};
        auto low = high; low.preference.x = -1;
        const std::vector<ss::Track> tracks{track("a"), track("b"), track("new", 1000)};
        ss::reconcile(high, tracks, seed, {}); ss::reconcile(low, tracks, seed, {});
        high_first += high.remaining.front() == "new"; low_first += low.remaining.front() == "new";
    }
    CHECK(high_first > 1700); CHECK(low_first < 200);
}
void round_boundary_and_exhaustion() {
    ss::Round r; r.last = "a"; r.seen = {"a", "b"};
    const std::vector<ss::Track> tracks{track("a"), track("b")};
    ss::reconcile(r, tracks, 0, {}); CHECK(r.remaining.empty()); CHECK(r.number == 1);
    for (uint64_t seed = 0; seed < 100; ++seed) {
        ss::begin_round(r, tracks, seed, {}); CHECK(r.seen.empty()); CHECK(r.remaining == (std::vector<std::string>{"b", "a"}));
    }
    CHECK(r.number == 101);
    ss::begin_round(r, {track("a")}, 9, {}); CHECK(r.remaining == std::vector<std::string>{"a"});
    ss::begin_round(r, {}, 0, {}); CHECK(r.remaining.empty());
    r.number = std::numeric_limits<uint64_t>::max(); ss::begin_round(r, {}, 0, {}); CHECK(r.number == std::numeric_limits<uint64_t>::max());
}
void json_restart_and_corruption() {
    ss::Round r; r.number = 19; r.preference = {.25, -.75}; r.remaining = {"b", "c"}; r.seen = {"a"}; r.last = "a";
    const auto restored = nlohmann::json::parse(nlohmann::json(r).dump()).get<ss::Round>();
    CHECK(restored.number == 19); CHECK(restored.preference.x == .25 && restored.preference.y == -.75);
    CHECK(restored.remaining == r.remaining && restored.seen == r.seen && restored.last == "a");
    auto resumed = restored; ss::reconcile(resumed, {track("c"), track("a"), track("b")}, 100, {}); CHECK(resumed.remaining == r.remaining);
    ss::Round bad = nlohmann::json::parse(R"({"number":-1,"preference":{"x":99,"y":"bad"},"remaining":["a","a",null,3,"b",""],"seen":["b","b"],"last":true})").get<ss::Round>();
    CHECK(bad.number == 1 && bad.preference.x == 1 && bad.preference.y == 0);
    CHECK(bad.remaining == std::vector<std::string>{"a"}); CHECK(bad.seen == std::vector<std::string>{"b"}); CHECK(bad.last.empty());
    auto nil = nlohmann::json(nullptr).get<ss::Round>(); CHECK(nil.number == 1 && nil.remaining.empty());
    const auto p = nlohmann::json{{"x", std::numeric_limits<double>::infinity()}, {"y", -.5}}.get<ss::Point>();
    CHECK(p.x == 0 && p.y == -.5);
    ss::Point p2{std::numeric_limits<double>::quiet_NaN(), 5};
    CHECK(nlohmann::json(p2).at("x") == 0 && nlohmann::json(p2).at("y") == 1);
}
void large_round_no_replacement() {
    std::vector<ss::Track> tracks;
    for (int i = 0; i < 5000; ++i) tracks.push_back(track(std::to_string(i), i));
    permutation(ss::order(tracks, {1, 0}, 3, "", {}), 5000);
    tracks.resize(300); for (std::size_t i = 0; i < tracks.size(); ++i) tracks[i].features = {double(i), double(i % 5)};
    permutation(ss::order(tracks, {.2, -.4}, 2, "0", {}), 300);
}
void free_mode_cooldown_and_preference_sampling() {
    CHECK(ss::cooldown_size(0) == 0 && ss::cooldown_size(1) == 0 && ss::cooldown_size(2) == 1);
    CHECK(ss::cooldown_size(10) == 5 && ss::cooldown_size(20) == 10 && ss::cooldown_size(30) == 15 && ss::cooldown_size(44) == 22 && ss::cooldown_size(50) == 25);
    CHECK(ss::cooldown_size(100) == 40 && ss::cooldown_size(150) == 55 && ss::cooldown_size(200) == 70);
    CHECK(ss::cooldown_size(300) == 100 && ss::cooldown_size(400) == 120 && ss::cooldown_size(500) == 120);
    CHECK(ss::cooldown_size(std::numeric_limits<std::size_t>::max()) == 120);
    for (std::size_t total = 2; total <= 500; ++total) {
        CHECK(ss::cooldown_size(total) >= ss::cooldown_size(total - 1));
        CHECK(ss::cooldown_size(total) <= total / 2);
    }
    std::vector<ss::Track> tracks;
    for (int i = 0; i < 40; ++i) tracks.push_back(track("t" + std::to_string(i), i == 0 ? 500 : 1));
    // Verify strict cooldown window of 20 (40 / 2): no track repeats within 20 positions
    const auto seq = ss::order_free(tracks, {1, 0}, 77, {"t0", "t1"}, {}, 80);
    CHECK(seq.size() == 80);
    // Neither t0 nor t1 can appear within the remaining cooldown slots at start
    for (std::size_t i = 0; i < 19; ++i) CHECK(seq[i] != "t0" && seq[i] != "t1");
    for (std::size_t i = 0; i < seq.size(); ++i) {
        for (std::size_t j = 1; j <= 20 && i + j < seq.size(); ++j)
            CHECK(seq[i] != seq[i + j]);
    }
    // High-frequency favorite t0 MUST reappear multiple times inside 80 plays (doesn't wait for all 40 songs)
    int t0_hits = 0;
    for (const auto& id : seq) if (id == "t0") ++t0_hits;
    CHECK(t0_hits >= 2);
    // consume_free removes only the first occurrence and updates MRU cooldown tail
    ss::Round r; r.remaining = {"t0", "t2", "t0"}; r.seen = {"t1", "t0"};
    ss::consume_free(r, "t0", 20);
    CHECK(r.remaining == (std::vector<std::string>{"t2", "t0"}));
    CHECK(r.seen == (std::vector<std::string>{"t1", "t0"}));
    CHECK(r.last == "t0");
}
void free_history_retains_recovery_window() {
    for (const auto& [limit, keep] : {std::pair{20, 64}, std::pair{70, 156}}) {
        ss::Round r;
        for (int i = 0; i <= keep; ++i) ss::consume_free(r, std::to_string(i), limit);
        CHECK(r.seen.size() == static_cast<std::size_t>(keep));
        CHECK(r.seen.front() == "1");
        CHECK(r.seen.back() == std::to_string(keep));
    }
}
void free_mode_diversity_and_favorite_bias() {
    constexpr int plays = 100;
    constexpr uint64_t seeds = 64;
    bool cooldown_held = true, enough_unique = true, repeat_limit_held = true, favorites_preferred = true;
    for (const auto& [size, cooldown, min_unique, max_hits] :
         {std::tuple{100, 40, 72, 3}, std::tuple{200, 70, 82, 2}}) {
        std::vector<ss::Track> tracks;
        std::set<std::string> favorites;
        for (int i = 0; i < size; ++i) {
            const bool favorite = i % 10 == 0;
            auto item = track("t" + std::to_string(i), favorite ? 100 : i % 4,
                              {}, "genre " + std::to_string(i % 5));
            item.is_favorite = favorite;
            if (favorite) favorites.insert(item.id);
            tracks.push_back(std::move(item));
        }
        for (bool rolling : {false, true}) {
            int total_unique = 0, favorite_plays = 0, peak_hits = 0, min_gap = plays;
            for (uint64_t seed = 1; seed <= seeds; ++seed) {
                std::vector<std::string> seq;
                const ss::Point pref{0.85, -0.4};
                if (rolling) {
                    ss::Round r;
                    r.remaining = ss::order_free(tracks, pref, seed, {}, {}, 20);
                    for (int play = 0; play < plays; ++play) {
                        seq.push_back(r.remaining.front());
                        ss::consume_free(r, seq.back(), ss::cooldown_size(tracks.size()));
                        auto history = r.seen;
                        history.insert(history.end(), r.remaining.begin(), r.remaining.end());
                        auto next = ss::order_free(tracks, pref, seed * plays + play, history, {}, 1);
                        r.remaining.push_back(next.front());
                    }
                } else {
                    seq = ss::order_free(tracks, pref, seed, {}, {}, plays);
                }
                CHECK(seq.size() == plays);
                std::map<std::string, int> hits, last_play;
                for (int play = 0; play < plays; ++play) {
                    const auto& id = seq[play];
                    if (auto last = last_play.find(id); last != last_play.end())
                        min_gap = std::min(min_gap, play - last->second);
                    last_play[id] = play;
                    peak_hits = std::max(peak_hits, ++hits[id]);
                    if (favorites.count(id)) ++favorite_plays;
                }
                total_unique += static_cast<int>(hits.size());
            }
            const double mean_unique = static_cast<double>(total_unique) / seeds;
            const double favorite_share = static_cast<double>(favorite_plays) / (seeds * plays);
            std::cout << "Free shuffle " << size << (rolling ? " rolling" : " batch")
                      << ": mean unique=" << mean_unique << ", peak hits=" << peak_hits
                      << ", min repeat gap=" << min_gap << ", favorite share=" << favorite_share * 100 << "%\n";
            cooldown_held &= min_gap > cooldown;
            enough_unique &= mean_unique >= min_unique;
            repeat_limit_held &= peak_hits <= max_hits;
            favorites_preferred &= favorite_share > 0.10;
        }
    }
    CHECK(cooldown_held);
    CHECK(enough_unique);
    CHECK(repeat_limit_held);
    CHECK(favorites_preferred);
}
void cross_round_boundary_cooldown() {
    std::vector<ss::Track> tracks;
    for (int i = 0; i < 44; ++i) tracks.push_back(track("t" + std::to_string(i), i >= 22 ? 500 : 1));
    const std::size_t boundary = ss::cooldown_size(tracks.size());
    CHECK(boundary == 22);
    for (uint64_t seed = 1; seed <= 30; ++seed) {
        ss::Round r;
        r.preference = {1, 0}; // strong high-frequency preference toward the tail tracks
        for (int i = 0; i < 44; ++i) r.seen.push_back("t" + std::to_string(i));
        r.last = "t43";
        ss::begin_round(r, tracks, seed, {});
        permutation(r.remaining, 44);
        // None of the last 22 songs from the finished round may appear in the first 22 slots of the new round.
        std::set<std::string> tail;
        for (int i = 22; i < 44; ++i) tail.insert("t" + std::to_string(i));
        for (std::size_t i = 0; i < boundary; ++i) CHECK(!tail.count(r.remaining[i]));
    }
}
void artist_spread_reduces_clumping() {
    std::vector<ss::Track> tracks;
    const char* artists[]{"Alpha", "Beta", "Gamma", "Delta"};
    for (int i = 0; i < 40; ++i) {
        auto t = track("a" + std::to_string(i), (i % 4 == 0) ? 200 : 1);
        t.artist = artists[i % 4];
        tracks.push_back(std::move(t));
    }
    auto count_clumps = [&](const std::vector<std::string>& ids) {
        int clumps = 0;
        for (std::size_t i = 1; i < ids.size(); ++i) {
            const int prev = std::stoi(ids[i - 1].substr(1)) % 4;
            const int cur = std::stoi(ids[i].substr(1)) % 4;
            if (prev == cur) ++clumps;
        }
        return clumps;
    };
    int round_clumps = 0, free_clumps = 0;
    for (uint64_t seed = 1; seed <= 40; ++seed) {
        const auto ord = ss::order(tracks, {.75, 0}, seed, "", {});
        permutation(ord, 40);
        round_clumps += count_clumps(ord);
        const auto free_ord = ss::order_free(tracks, {.75, 0}, seed, {}, {}, 20);
        free_clumps += count_clumps(free_ord);
    }
    // Without artist spread, strong x=.75 heavily clumps Alpha tracks together (~30%+ adjacent pairs).
    CHECK(round_clumps < 80); // < 2 clumps per 40-track round on average
    CHECK(free_clumps < 120); // < 3 clumps per 20-track free sequence even under strong x=.75
}
void similar_tracks_radio_ranking_fallback_and_artist_spread() {
    auto seed = track("seed", 10, {1.0, 0.0, 0.5}, "J-Rock");
    seed.artist = "BandA";
    auto near_diff_artist = track("near_b", 0, {1.012, 0.0, 0.5}, "J-Rock");
    near_diff_artist.artist = "BandB";
    auto near_same_artist_1 = track("near_a1", 0, {1.01, 0.0, 0.5}, "J-Rock");
    near_same_artist_1.artist = "BandA";
    auto near_same_artist_2 = track("near_a2", 0, {1.011, 0.0, 0.5}, "J-Rock");
    near_same_artist_2.artist = "BandA";
    auto near_c = track("near_c", 0, {1.013, 0.0, 0.5}, "J-Rock");
    near_c.artist = "BandC";
    auto far_d = track("far_d", 100, {50.0, -40.0, 12.0}, "Classical");
    far_d.artist = "BandD";
    auto far_e = track("far_e", 80, {46.0, -35.0, 10.0}, "Classical");
    far_e.artist = "BandF";
    auto unanalyzed_same_genre = track("tag_rock", 0, {}, "J-Rock");
    unanalyzed_same_genre.artist = "BandE";
    auto untagged = track("plain");

    std::vector<ss::Track> pool{seed, far_d, far_e, near_same_artist_1, near_same_artist_2, near_diff_artist, near_c, unanalyzed_same_genre, untagged, near_diff_artist};
    const auto ranked = ss::similar_tracks(seed, pool, 10);
    // Strict similarity floor: distant classical & untagged tracks are NEVER force-padded into radio!
    CHECK(ranked.size() >= 4 && ranked.size() <= 5);
    // Excludes seed itself and deduplicates
    CHECK(std::find(ranked.begin(), ranked.end(), "seed") == ranked.end());
    CHECK(std::set<std::string>(ranked.begin(), ranked.end()).size() == ranked.size());
    // Acoustic near match with a different artist beats back-to-back same-artist clump right after seed
    CHECK(ranked[0] == "near_b" || ranked[0] == "near_c");
    // Distant classical / untagged tracks are completely filtered out (never mixed in!)
    CHECK(std::find(ranked.begin(), ranked.end(), "far_d") == ranked.end());
    CHECK(std::find(ranked.begin(), ranked.end(), "far_e") == ranked.end());
    CHECK(std::find(ranked.begin(), ranked.end(), "plain") == ranked.end());
    // Input order independence
    std::reverse(pool.begin(), pool.end());
    CHECK(ss::similar_tracks(seed, pool, 10) == ranked);

    // 65-dim mood/energy consistency: fast loud rock seed rejects slow quiet ballad even if MFCCs are close
    auto make65 = [](double tempo, double onset, double rms, double rms_std, double centroid) {
        std::vector<double> f(65, 1.0);
        f[59] = tempo; f[60] = onset; f[61] = rms; f[62] = rms_std; f[63] = centroid; f[64] = 0.05;
        return f;
    };
    auto rock_seed = track("rock_seed", 0, make65(172, 0.92, 0.34, 0.11, 3300), "Rock"); rock_seed.artist = "BandA";
    auto rock_match = track("rock_match", 0, make65(168, 0.88, 0.32, 0.10, 3200), "Rock"); rock_match.artist = "BandB";
    auto rock_same_art = track("rock_same", 0, make65(170, 0.90, 0.33, 0.11, 3250), "Rock"); rock_same_art.artist = "BandA";
    auto slow_ballad = track("slow_ballad", 0, make65(68, 0.08, 0.04, 0.01, 900), "Ballad"); slow_ballad.artist = "BandC";
    auto slow_ambient = track("slow_amb", 0, make65(62, 0.05, 0.03, 0.01, 800), "Ambient"); slow_ambient.artist = "BandD";
    const auto rock_radio = ss::similar_tracks(rock_seed, {rock_seed, rock_match, rock_same_art, slow_ballad, slow_ambient}, 10);
    CHECK(rock_radio.size() == 2);
    CHECK(rock_radio[0] == "rock_match" && rock_radio[1] == "rock_same");
    CHECK(std::find(rock_radio.begin(), rock_radio.end(), "slow_ballad") == rock_radio.end());

    // Unanalyzed seed smoothly degrades to tag/genre/artist similarity and excludes unrelated 0-similarity tracks
    auto raw_seed = track("raw_seed", 0, {}, "Anime;Rock");
    raw_seed.artist = "MyGO";
    auto t_same_genre = track("g1", 0, {}, "Anime"); t_same_genre.artist = "Toge";
    auto t_both = track("g2", 0, {}, "Anime;Rock"); t_both.artist = "Toge";
    auto t_other = track("g3", 0, {}, "Jazz"); t_other.artist = "Other";
    const auto fallback = ss::similar_tracks(raw_seed, {raw_seed, t_other, t_same_genre, t_both}, 5);
    CHECK(fallback.size() == 2);
    CHECK(fallback[0] == "g2");
    CHECK(fallback[1] == "g1");
    CHECK(std::find(fallback.begin(), fallback.end(), "g3") == fallback.end());
    CHECK(ss::similar_tracks(raw_seed, {raw_seed}, 10).empty());
    CHECK(ss::similar_tracks(raw_seed, {t_other}, 0).empty());
}
void preference_signals_favorites_listening_guard_and_neutrality() {
    // 1. Listening signal aggregation from personal history
    using json = nlohmann::json;
    std::vector<json> history{
        {{"id", "hit"}, {"started_at", 100}, {"duration", 200.0}, {"listened", 200.0}, {"qualified", true}, {"outcome", "completed"}},
        {{"id", "hit"}, {"started_at", 200}, {"duration", 200.0}, {"listened", 195.0}, {"qualified", true}, {"outcome", "completed"}},
        {{"id", "hit"}, {"started_at", 300}, {"duration", 200.0}, {"listened", 200.0}, {"qualified", true}, {"outcome", "completed"}},
        {{"id", "skip"}, {"started_at", 400}, {"duration", 200.0}, {"listened", 8.0}, {"qualified", false}, {"outcome", "switched"}},
        {{"id", "skip"}, {"started_at", 500}, {"duration", 200.0}, {"listened", 10.0}, {"qualified", false}, {"outcome", "switched"}},
        {{"id", "skip"}, {"started_at", 600}, {"duration", 200.0}, {"listened", 5.0}, {"qualified", false}, {"outcome", "switched"}},
        {{"id", "low_sample"}, {"started_at", 700}, {"duration", 200.0}, {"listened", 5.0}, {"qualified", false}, {"outcome", "switched"}},
        {{"id", "low_sample"}, {"started_at", 800}, {"duration", 200.0}, {"listened", 6.0}, {"qualified", false}, {"outcome", "switched"}},
        {{"id", "low_sample"}, {"started_at", 900}, {"duration", 200.0}, {"listened", 1.0}, {"qualified", false}, {"outcome", "playing"}}
    };
    const auto sigs = ss::track_listening_signals(history);
    CHECK(sigs.at("hit").samples == 3 && sigs.at("hit").switches == 0 && sigs.at("hit").score > 0.9);
    CHECK(sigs.at("skip").samples == 3 && sigs.at("skip").switches == 3 && sigs.at("skip").score < 0.1);
    CHECK(sigs.at("low_sample").samples == 2 && sigs.at("low_sample").switches == 2); // ignores active 'playing'

    // 2. Neutrality at (0, 0): signals must be completely inactive
    auto fav = track("fav", 10); fav.is_favorite = true; fav.listening_score = 1.0; fav.listening_samples = 10;
    auto skipped = track("skipped", 10); skipped.listening_score = 0.0; skipped.listening_samples = 20; skipped.confirmed_switches = 20;
    auto plain = track("plain", 10);
    auto fav_off = track("fav", 10);
    auto skipped_off = track("skipped", 10);
    for (uint64_t seed = 1; seed <= 50; ++seed) {
        CHECK(ss::order({fav, skipped, plain}, {0, 0}, seed, "", {}) ==
              ss::order({fav_off, skipped_off, plain}, {0, 0}, seed, "", {}));
        CHECK(ss::order_free({fav, skipped, plain}, {0, 0}, seed, {}, {}, 6) ==
              ss::order_free({fav_off, skipped_off, plain}, {0, 0}, seed, {}, {}, 6));
    }

    // 3. Low-sample anti-false-kill guard (samples < 3 receives zero penalty)
    auto accidental = track("accidental", 10);
    accidental.listening_score = 0.0; accidental.listening_samples = 2; accidental.confirmed_switches = 2;
    auto accidental_clean = track("accidental", 10);
    auto peer = track("peer", 10);
    for (uint64_t seed = 1; seed <= 50; ++seed) {
        CHECK(ss::order({accidental, peer}, {0.6, 0}, seed, "", {}) ==
              ss::order({accidental_clean, peer}, {0.6, 0}, seed, "", {}));
        CHECK(ss::order_free({accidental, peer}, {0.6, 0}, seed, {}, {}, 4) ==
              ss::order_free({accidental_clean, peer}, {0.6, 0}, seed, {}, {}, 4));
    }
    // Also zero penalty if low score has no confirmed manual skips (e.g. only stopped/interrupted)
    auto stopped_only = track("stopped", 10);
    stopped_only.listening_score = 0.1; stopped_only.listening_samples = 5; stopped_only.confirmed_switches = 0;
    auto stopped_clean = track("stopped", 10);
    for (uint64_t seed = 1; seed <= 50; ++seed) {
        CHECK(ss::order({stopped_only, peer}, {0.6, 0}, seed, "", {}) ==
              ss::order({stopped_clean, peer}, {0.6, 0}, seed, "", {}));
    }

    // 4. Favorite boost lifts favorited tracks without overpowering 2D coordinates
    int fav_wins = 0, free_fav_wins = 0;
    auto f_eq = track("fav", 10); f_eq.is_favorite = true;
    auto n_eq = track("norm", 10);
    for (uint64_t seed = 1; seed <= 1000; ++seed) {
        if (ss::order({f_eq, n_eq}, {0.6, 0}, seed, "", {}).front() == "fav") ++fav_wins;
        if (ss::order_free({f_eq, n_eq}, {0.6, 0}, seed, {}, {}, 1).front() == "fav") ++free_fav_wins;
    }
    // exp(0.45)/(1+exp(0.45)) ≈ 61.1%
    CHECK(fav_wins > 560 && fav_wins < 670);
    CHECK(free_fav_wins > 560 && free_fav_wins < 670);

    // Restrained: heavy 2D preference (x = +0.8) still dominates favorite boost
    auto unplayed_fav = track("unplayed_fav", 0); unplayed_fav.is_favorite = true;
    auto heavy_nonfav = track("heavy_nonfav", 200);
    int heavy_wins = 0;
    for (uint64_t seed = 1; seed <= 1000; ++seed)
        if (ss::order({unplayed_fav, heavy_nonfav}, {0.8, 0}, seed, "", {}).front() == "heavy_nonfav") ++heavy_wins;
    CHECK(heavy_wins > 900);

    // 5. High-score boost & high-skip restrained penalty with non-starvation floor
    auto high_sc = track("high", 10); high_sc.listening_score = 0.95; high_sc.listening_samples = 8; high_sc.confirmed_switches = 0;
    auto bad_sc = track("bad", 10); bad_sc.listening_score = 0.05; bad_sc.listening_samples = 8; bad_sc.confirmed_switches = 7;
    int high_vs_peer = 0, bad_vs_peer = 0;
    for (uint64_t seed = 1; seed <= 2000; ++seed) {
        if (ss::order({high_sc, peer}, {0.6, 0}, seed, "", {}).front() == "high") ++high_vs_peer;
        if (ss::order({bad_sc, peer}, {0.6, 0}, seed, "", {}).front() == "bad") ++bad_vs_peer;
    }
    CHECK(high_vs_peer > 1080); // gentle positive lift (~58%)
    CHECK(bad_vs_peer < 900 && bad_vs_peer > 650); // gentle penalty (~39%), never starved!
}
void smart_collections_compute_and_mood_partition() {
    using json = nlohmann::json;
    const int64_t now = 100LL * 86400; // day 100
    auto make_features = [](double tempo, double onset, double rms, double rms_std, double centroid) {
        std::vector<double> f(65, 0.0);
        f[59] = tempo; f[60] = onset; f[61] = rms; f[62] = rms_std; f[63] = centroid; f[64] = 0.05;
        return f;
    };
    std::vector<ss::SmartTrackInput> catalog{
        {"t_hot", "Hot Song", "ArtistA", "AlbumA", 200, 15, make_features(160, 0.90, 0.35, 0.12, 3400)},
        {"t_fav_old", "Forgotten Fav", "ArtistB", "AlbumB", 210, 8, make_features(72, 0.10, 0.06, 0.02, 1100)},
        {"t_fav_recent", "Recent Fav", "ArtistC", "AlbumC", 190, 12, make_features(142, 0.72, 0.28, 0.09, 2900)},
        {"t_gem0", "Zero Gem", "ArtistD", "AlbumD", 180, 0, make_features(68, 0.08, 0.05, 0.015, 950)},
        {"t_gem1", "One Gem", "ArtistE", "AlbumE", 185, 1, {}}, // unanalyzed!
        {"t_mid", "Mid Track", "ArtistF", "AlbumF", 220, 5, make_features(110, 0.40, 0.16, 0.05, 2000)}
    };
    std::vector<json> history{
        // Recent high-score plays for t_hot (2 completed listens within 30d)
        {{"id", "t_hot"}, {"started_at", now - 2 * 86400}, {"duration", 200.0}, {"listened", 200.0}, {"qualified", true}, {"outcome", "completed"}},
        {{"id", "t_hot"}, {"started_at", now - 5 * 86400}, {"duration", 200.0}, {"listened", 195.0}, {"qualified", true}, {"outcome", "completed"}},
        // Recent play for t_fav_recent (within 30d -> must NOT appear in forgotten_favorites)
        {{"id", "t_fav_recent"}, {"started_at", now - 10 * 86400}, {"duration", 190.0}, {"listened", 120.0}, {"qualified", true}, {"outcome", "completed"}},
        // Old play for t_fav_old (45 days ago -> MUST appear in forgotten_favorites, NOT top_recent)
        {{"id", "t_fav_old"}, {"started_at", now - 45 * 86400}, {"duration", 210.0}, {"listened", 210.0}, {"qualified", true}, {"outcome", "completed"}}
    };
    std::vector<json> favorites{
        {{"id", "t_fav_old"}, {"added_at", now - 60 * 86400}},
        {{"id", "t_fav_recent"}, {"added_at", now - 50 * 86400}},
        {{"id", "t_gem0"}, {"added_at", now - 40 * 86400}} // never played -> also forgotten favorite
    };

    const auto res = ss::build_smart_collections(catalog, history, favorites, now, 20, 42);
    CHECK(res.catalog_count == 6);
    CHECK(res.analyzed_count == 5);
    CHECK(res.collections.size() == 5);

    auto findCol = [&](const std::string& id) -> const ss::SmartCollection& {
        for (const auto& c : res.collections) if (c.id == id) return c;
        throw std::runtime_error("missing collection " + id);
    };

    // 1. 最近高分常听
    const auto& top = findCol("top_recent");
    CHECK(top.total == 2 && top.tracks[0].id == "t_hot" && top.tracks[1].id == "t_fav_recent");
    CHECK(top.tracks[0].reason.find("评分") != std::string::npos);

    // 2. 收藏久未听 (never-played t_gem0 + 45d-ago t_fav_old; excludes t_fav_recent)
    const auto& favOld = findCol("forgotten_favorites");
    CHECK(favOld.total == 2);
    CHECK(favOld.tracks[0].id == "t_gem0" && favOld.tracks[1].id == "t_fav_old");
    CHECK(favOld.tracks[1].reason == "45 天未听");

    // 3. 曲库遗珠 (0-play t_gem0 ranked before 1-play t_gem1; excludes high-play tracks)
    const auto& gems = findCol("hidden_gems");
    CHECK(gems.total == 2 && gems.tracks[0].id == "t_gem0" && gems.tracks[1].id == "t_gem1");
    CHECK(gems.tracks[0].reason == "尚未听过");

    // 4. 动感 / 舒缓 (skips unanalyzed t_gem1; separates high-energy from low-energy)
    const auto& energetic = findCol("energetic");
    const auto& chill = findCol("chill");
    CHECK(energetic.mood_ready && chill.mood_ready);
    CHECK(energetic.total == 2 && chill.total == 2);
    CHECK(energetic.tracks[0].id == "t_hot" && energetic.tracks[1].id == "t_fav_recent");
    CHECK(chill.tracks[0].id == "t_gem0" && chill.tracks[1].id == "t_fav_old");
    for (const auto& item : energetic.tracks) CHECK(item.id != "t_gem1");
    for (const auto& item : chill.tracks) CHECK(item.id != "t_gem1");

    // JSON wire shape & < 2 analyzed mood fallback
    const auto wire = ss::smart_collections_json(res, now);
    CHECK(wire.at("analyzed_count") == 5 && wire.at("collections").size() == 5);
    const auto sparse = ss::build_smart_collections({catalog[0], catalog[4]}, std::vector<json>{}, std::vector<json>{}, now, 10, 1);
    CHECK(sparse.analyzed_count == 1);
    CHECK(!sparse.collections[3].mood_ready && sparse.collections[3].tracks.empty());
    CHECK(!sparse.collections[4].mood_ready && sparse.collections[4].tracks.empty());

    // Issue 1: default limit=0 returns ALL matching tracks (e.g. 83 tracks, no 50-item truncation),
    // and total strictly equals tracks.size() for every collection (even when an explicit cap is passed).
    std::vector<ss::SmartTrackInput> big_catalog;
    for (int i = 0; i < 83; ++i) {
        big_catalog.push_back({"gem_" + std::to_string(i), "Gem " + std::to_string(i), "Art", "Alb", 180, 0, {}});
    }
    const auto full_res = ss::build_smart_collections(big_catalog, std::vector<json>{}, std::vector<json>{}, now);
    CHECK(full_res.collections[2].total == 83 && full_res.collections[2].tracks.size() == 83);
    const auto capped_res = ss::build_smart_collections(big_catalog, std::vector<json>{}, std::vector<json>{}, now, 25);
    CHECK(capped_res.collections[2].total == 25 && capped_res.collections[2].tracks.size() == 25);
}
void order_limit_prefix_and_prepared_similarity_match_full() {
    static const char* genre_pool[] = {
        "Rock; Indie", "Electronic; Ambient|IDM", "Jazz, Fusion",
        "Pop; Dance", "Rock; Alternative", "  Classical ; Piano ", ""
    };
    static const char* artist_pool[] = {"Alpha", "Beta", "Gamma", "Delta", "alpha ", "Epsilon", ""};
    auto build_set = [&](int n) {
        std::vector<ss::Track> list;
        list.reserve(n);
        for (int i = 0; i < n; ++i) {
            auto t = track("lim_" + std::to_string(i), static_cast<double>(i % 15),
                           {std::sin(i * 0.7), std::cos(i * 0.4), (i % 7) * 0.25}, genre_pool[i % 7]);
            t.artist = artist_pool[i % 7];
            t.is_favorite = (i % 5 == 0);
            list.push_back(std::move(t));
        }
        return list;
    };
    const std::vector<ss::Point> points{{0, 0}, {0.6, 0}, {-0.8, 0}, {0, 0.75}, {0, -0.75}, {0.5, 0.7}, {-0.4, -0.6}};
    const std::vector<int> sizes{1, 5, 8, 25, 120};
    for (int n : sizes) {
        const auto list = build_set(n);
        std::map<std::string, int> recent;
        for (int i = 0; i < n; i += 4) recent[list[i].id] = i % 5;
        auto ext_anchor = track("ext_anchor", 3, {0.2, -0.3, 0.5}, "Rock; Indie");
        ext_anchor.artist = "Alpha";
        for (const auto& pt : points) {
            for (uint64_t seed : {1ULL, 42ULL, 987654321ULL}) {
                const auto full_no_anc = ss::order(list, pt, seed, list[0].id, recent, nullptr);
                const auto lim_no_anc = ss::order(list, pt, seed, list[0].id, recent, nullptr, 8);
                const std::size_t expected_len = std::min<std::size_t>(8, list.size());
                CHECK(lim_no_anc.size() == expected_len);
                CHECK(std::equal(lim_no_anc.begin(), lim_no_anc.end(), full_no_anc.begin()));

                const auto full_anc = ss::order(list, pt, seed, "", recent, &ext_anchor);
                const auto lim_anc = ss::order(list, pt, seed, "", recent, &ext_anchor, 8);
                CHECK(lim_anc.size() == expected_len);
                CHECK(std::equal(lim_anc.begin(), lim_anc.end(), full_anc.begin()));
            }
        }
    }
    CHECK(ss::order(build_set(20), {0.5, 0.5}, 7, "", {}, nullptr, 0).empty());
    // Verify tag similarity precision on multi-genre/mixed-case/empty inputs
    auto t1 = track("s1", 0, {}, "Rock; Indie;  ALT "); t1.artist = " BandA ";
    auto t2 = track("s2", 0, {}, "alt, pop | rock"); t2.artist = "banda";
    const double expected_sim = 0.75 * (2.0 / 4.0) + 0.25 * 1.0;
    CHECK(std::abs(ss::similarity(t1, t2) - expected_sim) < 1e-12);
}
}
int main() {
    const std::pair<const char*, void(*)()> tests[]{
        {"empty/singleton/duplicates", empty_singleton_and_duplicate_ids},
        {"playlist batch preserves occurrences and uses preference", playlist_batch_order},
        {"reproducibility/reorder", reproducibility_and_input_reorder},
        {"uniform center/equal counts/missing metadata", center_and_equal_counts_are_neutral},
        {"frequency directions/continuity/recent", frequency_directions_and_continuity},
        {"frequency ties", tied_frequency_is_equal},
        {"similarity/audio/labels/missing", similarity_audio_labels_and_missing},
        {"vertical directions/previous selection", vertical_directions_use_previous_track},
        {"acoustic scale/mixed corner", heterogeneous_audio_scale_and_mixed_corner},
        {"separate nonselectable anchor", separate_anchor_is_reference_only},
        {"corrupt numeric values", corrupt_numeric_inputs_are_normalized},
        {"round reconcile/consume", rounds_preserve_history_and_pending_order},
        {"consume aliased pending id", consuming_pending_reference_is_safe},
        {"weighted additions", newly_added_tracks_receive_weighted_positions},
        {"round boundary", round_boundary_and_exhaustion},
        {"JSON restart/corruption", json_restart_and_corruption},
        {"large permutations", large_round_no_replacement},
        {"free mode cooldown & preference sampling", free_mode_cooldown_and_preference_sampling},
        {"free history retention", free_history_retains_recovery_window},
        {"free mode diversity & favorite bias", free_mode_diversity_and_favorite_bias},
        {"cross-round boundary cooldown", cross_round_boundary_cooldown},
        {"artist spread anti-clumping", artist_spread_reduces_clumping},
        {"similar tracks radio ranking & fallback", similar_tracks_radio_ranking_fallback_and_artist_spread},
        {"preference signals favorites/listening/guard/neutral", preference_signals_favorites_listening_guard_and_neutrality},
        {"smart collections compute & mood partition", smart_collections_compute_and_mood_partition},
        {"order(limit) prefix equivalence & tag similarity", order_limit_prefix_and_prepared_similarity_match_full}
    };
    int failures = 0;
    for (const auto& [name, test] : tests) {
        try { test(); std::cout << "PASS " << name << '\n'; }
        catch (const std::exception& e) { ++failures; std::cerr << "FAIL " << name << ": " << e.what() << '\n'; }
    }
    std::cout << std::size(tests) - failures << '/' << std::size(tests) << " test groups, " << checks << " checks\n";
    return failures ? 1 : 0;
}
