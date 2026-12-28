#include "core.hpp"
#include <algorithm>
#include <cmath>
#include <cctype>
#include <deque>
#include <limits>
#include <numeric>
#include <random>
#include <set>
#include <unordered_map>
#include <unordered_set>

namespace ss {
namespace {
constexpr double unknown = std::numeric_limits<double>::quiet_NaN();
double coordinate(double value) { return std::isfinite(value) ? std::clamp(value, -1.0, 1.0) : 0.0; }
Point normalized(Point p) { return {coordinate(p.x), coordinate(p.y)}; }
double count(double value) { return std::isfinite(value) && value > 0 ? value : 0; }

std::string label(std::string text) {
    const auto first = text.find_first_not_of(" \t\r\n");
    if (first == std::string::npos) return {};
    text = text.substr(first, text.find_last_not_of(" \t\r\n") - first + 1);
    for (char& c : text) if (static_cast<unsigned char>(c) < 128) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    return text;
}
std::set<std::string> genres(const std::string& text) {
    std::set<std::string> result;
    std::size_t start = 0;
    while (start < text.size()) {
        const auto end = text.find_first_of(";,|", start);
        auto token = label(text.substr(start, end == std::string::npos ? end : end - start));
        if (!token.empty()) result.insert(std::move(token));
        if (end == std::string::npos) break;
        start = end + 1;
    }
    return result;
}
struct PreparedTrack {
    const Track* track = nullptr;
    std::string artist;
    std::vector<std::string> genres; // sorted, unique
};
PreparedTrack prepare_track(const Track* t) {
    PreparedTrack out;
    out.track = t;
    if (!t) return out;
    out.artist = label(t->artist);
    const auto g = genres(t->genre);
    out.genres.assign(g.begin(), g.end());
    return out;
}
double tag_similarity_prepared(const PreparedTrack& a, const PreparedTrack& b) {
    double total = 0, weight = 0;
    if (!a.genres.empty() && !b.genres.empty()) {
        std::size_t common = 0, i = 0, j = 0;
        while (i < a.genres.size() && j < b.genres.size()) {
            if (a.genres[i] == b.genres[j]) { ++common; ++i; ++j; }
            else if (a.genres[i] < b.genres[j]) ++i;
            else ++j;
        }
        total += .75 * static_cast<double>(common) / static_cast<double>(a.genres.size() + b.genres.size() - common);
        weight += .75;
    }
    if (!a.artist.empty() && !b.artist.empty()) {
        total += .25 * (a.artist == b.artist ? 1.0 : 0.0);
        weight += .25;
    }
    return weight > 0 ? total / weight : unknown;
}
double tag_similarity(const Track& a, const Track& b) {
    return tag_similarity_prepared(prepare_track(&a), prepare_track(&b));
}

struct Scale { double magnitude = 1, spread = 0; };
using Corpus = std::vector<Scale>;
double quantile(const std::vector<double>& values, double fraction) {
    const double position = static_cast<double>(values.size() - 1) * fraction;
    const auto lower = static_cast<std::size_t>(position);
    const auto upper = std::min(lower + 1, values.size() - 1);
    return values[lower] + (values[upper] - values[lower]) * (position - static_cast<double>(lower));
}
Corpus scales(const std::vector<const Track*>& tracks) {
    std::size_t dimensions = 0;
    for (const auto* t : tracks) dimensions = std::max(dimensions, t->features.size());
    Corpus result(dimensions);
    for (std::size_t d = 0; d < dimensions; ++d) {
        auto& scale = result[d];
        scale.magnitude = 0;
        std::vector<double> values;
        for (const auto* t : tracks) if (d < t->features.size() && std::isfinite(t->features[d])) {
            values.push_back(t->features[d]);
            scale.magnitude = std::max(scale.magnitude, std::abs(t->features[d]));
        }
        if (scale.magnitude == 0) scale.magnitude = 1;
        if (values.size() < 2) continue;
        // Work in [-1,1] first, preventing overflow even for finite extreme inputs.
        for (auto& value : values) value /= scale.magnitude;
        std::sort(values.begin(), values.end());
        scale.spread = quantile(values, .75) - quantile(values, .25);
        if (scale.spread <= 0) scale.spread = values.back() - values.front();
    }
    return result;
}
double audio_similarity(const Track& a, const Track& b, const Corpus* corpus) {
    if (a.features.empty() || a.features.size() != b.features.size()) return unknown;
    double squared = 0;
    std::size_t valid = 0, varied = 0;
    for (std::size_t d = 0; d < a.features.size(); ++d) {
        const double av = a.features[d], bv = b.features[d];
        if (!std::isfinite(av) || !std::isfinite(bv)) continue;
        ++valid;
        double difference = 0;
        if (corpus) {
            const auto& s = (*corpus)[d];
            if (s.spread <= 0) continue; // Constant dimensions carry no style information.
            difference = (av / s.magnitude - bv / s.magnitude) / s.spread;
        } else {
            const double magnitude = std::max({1.0, std::abs(av), std::abs(bv)});
            difference = 2 * std::abs(av / magnitude - bv / magnitude)
                / (1 / magnitude + std::abs(av / magnitude) + std::abs(bv / magnitude));
        }
        difference = std::clamp(difference, -10.0, 10.0);
        squared += difference * difference;
        ++varied;
    }
    if (valid == 0) return unknown;
    return varied == 0 ? 1.0 : std::exp(-std::sqrt(squared / static_cast<double>(varied)));
}
double combined_prepared(const PreparedTrack& a, const PreparedTrack& b, const Corpus* corpus) {
    const double audio = audio_similarity(*a.track, *b.track, corpus), tags = tag_similarity_prepared(a, b);
    if (std::isfinite(audio)) return std::isfinite(tags) ? .8 * audio + .2 * tags : audio;
    return tags;
}
double combined(const Track& a, const Track& b, const Corpus* corpus) {
    const double audio = audio_similarity(a, b, corpus), tags = tag_similarity(a, b);
    if (std::isfinite(audio)) return std::isfinite(tags) ? .8 * audio + .2 * tags : audio;
    return tags;
}
std::vector<const Track*> canonical(const std::vector<Track>& tracks) {
    std::map<std::string, const Track*> by_id;
    for (const auto& t : tracks) if (!t.id.empty()) by_id.emplace(t.id, &t);
    std::vector<const Track*> result;
    result.reserve(by_id.size());
    for (const auto& [id, t] : by_id) result.push_back(t);
    return result;
}
bool has_style_evidence(const std::vector<const Track*>& tracks) {
    std::size_t artists = 0, tagged_genres = 0;
    std::set<std::pair<std::size_t, std::size_t>> audio_dimensions;
    for (const auto* t : tracks) {
        if (!label(t->artist).empty() && ++artists > 1) return true;
        if (!genres(t->genre).empty() && ++tagged_genres > 1) return true;
        for (std::size_t d = 0; d < t->features.size(); ++d) if (std::isfinite(t->features[d]))
            if (!audio_dimensions.emplace(t->features.size(), d).second) return true;
    }
    return false;
}
std::vector<double> frequency_scores(const std::vector<const Track*>& tracks, const std::map<std::string, int>& recent) {
    std::vector<std::pair<double, std::size_t>> ranks;
    for (std::size_t i = 0; i < tracks.size(); ++i) {
        const auto it = recent.find(tracks[i]->id);
        const double r30 = it == recent.end() ? 0 : std::max(0, it->second);
        ranks.emplace_back(std::log1p(count(tracks[i]->play_count)) + 2 * std::log1p(r30), i);
    }
    std::sort(ranks.begin(), ranks.end());
    std::vector<double> result(tracks.size());
    if (tracks.size() < 2 || ranks.front().first == ranks.back().first) return result;
    for (std::size_t begin = 0; begin < ranks.size();) {
        std::size_t end = begin + 1;
        while (end < ranks.size() && ranks[end].first == ranks[begin].first) ++end;
        const double percentile = static_cast<double>(begin + end - 1) / static_cast<double>(tracks.size() - 1) - 1;
        for (auto i = begin; i < end; ++i) result[ranks[i].second] = percentile;
        begin = end;
    }
    return result;
}
// Restrained, deadlock-safe preference signal bonus added to the log-weight exponent.
// Returns exact 0.0 when 2D preference is at neutral (0, 0), and smoothly ramps outside
// center. Low-sample tracks (< 3 ended samples) never incur a skip penalty; penalties are
// hard-floored so no track can ever be starved out.
double signal_bonus(const Track& t, Point p) {
    const double mag = std::hypot(p.x, p.y);
    if (!(mag > 0.0)) return 0.0;
    const double strength = std::min(1.0, mag / 0.25);
    double bonus = 0.0;
    if (t.is_favorite) bonus += 0.45;
    if (std::isfinite(t.listening_score) && t.listening_score >= 0.0 && t.listening_samples >= 3) {
        const double s = std::clamp(t.listening_score, 0.0, 1.0);
        if (s > 0.55) {
            bonus += 0.35 * ((s - 0.55) / 0.45);
        } else if (s < 0.45 && t.confirmed_switches > 0) {
            const double skip_rate = std::clamp(
                static_cast<double>(t.confirmed_switches) / static_cast<double>(t.listening_samples), 0.0, 1.0);
            if (skip_rate >= 0.35) {
                const double severity = std::clamp((0.45 - s) / 0.45, 0.0, 1.0) * skip_rate;
                bonus -= std::min(0.45, 0.55 * severity);
            }
        }
    }
    return std::clamp(bonus, -0.45, 0.75) * strength;
}
double uniform(std::mt19937_64& rng) {
    // Exactly 52 random bits, strictly inside (0,1), independent of STL distributions.
    return (static_cast<double>(rng() >> 12) + .5) / 4503599627370496.0;
}
void unique_ids(std::vector<std::string>& ids) {
    std::unordered_set<std::string> present;
    ids.erase(std::remove_if(ids.begin(), ids.end(), [&](const auto& id) {
        return id.empty() || !present.insert(id).second;
    }), ids.end());
}
std::vector<std::string> read_ids(const nlohmann::json& object, const char* key) {
    std::vector<std::string> ids;
    const auto it = object.find(key);
    if (it != object.end() && it->is_array()) for (const auto& item : *it) if (item.is_string()) ids.push_back(item.get<std::string>());
    unique_ids(ids);
    return ids;
}
double read_coordinate(const nlohmann::json& object, const char* key) {
    const auto it = object.find(key);
    return it != object.end() && it->is_number() ? coordinate(it->get<double>()) : 0;
}
bool has_multiple_artists(const std::vector<const Track*>& tracks) {
    std::string first;
    for (const auto* t : tracks) {
        const auto a = label(t->artist);
        if (a.empty()) continue;
        if (first.empty()) first = a;
        else if (a != first) return true;
    }
    return false;
}
void spread_artists_local(std::vector<std::string>& ids,
                          const std::unordered_map<std::string, std::string>& artist_by_id,
                          const std::string& initial_artist) {
    if (ids.size() < 2) return;
    constexpr std::size_t lookahead = 8;
    std::string prev = initial_artist;
    for (std::size_t i = 0; i < ids.size(); ++i) {
        const auto cur_it = artist_by_id.find(ids[i]);
        const std::string& cur = cur_it != artist_by_id.end() ? cur_it->second : std::string{};
        if (!prev.empty() && !cur.empty() && cur == prev) {
            std::size_t swap_at = ids.size();
            const std::size_t end = std::min(ids.size(), i + 1 + lookahead);
            for (std::size_t j = i + 1; j < end; ++j) {
                const auto cand_it = artist_by_id.find(ids[j]);
                const std::string& cand = cand_it != artist_by_id.end() ? cand_it->second : std::string{};
                if (cand != prev) { swap_at = j; break; }
            }
            if (swap_at < ids.size()) std::swap(ids[i], ids[swap_at]);
        }
        const auto updated = artist_by_id.find(ids[i]);
        prev = updated != artist_by_id.end() ? updated->second : std::string{};
    }
}
}

double similarity(const Track& a, const Track& b) { return combined(a, b, nullptr); }

double mood_style_similarity(const Track& a, const Track& b, const Corpus& corpus) {
    // Emphasize key style dimensions in the 65-dim analyzer vector:
    // [59] tempo (BPM), [60] onset_std (rhythm punch), [61] rms_mean (energy),
    // [62] rms_std (dynamics), [63] centroid_mean (brightness).
    if (a.features.size() < 64 || a.features.size() != b.features.size() || corpus.size() < 64) return unknown;
    constexpr std::size_t dims[5] = {59, 60, 61, 62, 63};
    constexpr double weights[5] = {0.22, 0.24, 0.28, 0.12, 0.14};
    double weighted_sq = 0.0, total_w = 0.0;
    for (std::size_t k = 0; k < 5; ++k) {
        const auto d = dims[k];
        const double av = a.features[d], bv = b.features[d];
        if (!std::isfinite(av) || !std::isfinite(bv)) continue;
        double diff = 0.0;
        if (d == 59 && av >= 40.0 && bv >= 40.0) {
            // Octave-tolerant log BPM difference (penalizes fast rock vs slow ballad).
            const double log_ratio = std::abs(std::log2(av / bv));
            diff = std::min(log_ratio, std::abs(log_ratio - 1.0) + 0.55) / 0.28;
        } else {
            const auto& s = corpus[d];
            if (s.spread <= 0) continue;
            diff = (av / s.magnitude - bv / s.magnitude) / s.spread;
        }
        diff = std::clamp(diff, -6.0, 6.0);
        weighted_sq += weights[k] * diff * diff;
        total_w += weights[k];
    }
    if (total_w <= 0.0) return unknown;
    return std::exp(-std::sqrt(weighted_sq / total_w));
}

std::vector<std::string> similar_tracks(const Track& seed_track, const std::vector<Track>& candidates, std::size_t limit) {
    if (limit == 0 || candidates.empty()) return {};
    const auto all_items = canonical(candidates);
    std::vector<const Track*> pool;
    pool.reserve(all_items.size());
    for (const auto* t : all_items) if (t->id != seed_track.id) pool.push_back(t);
    if (pool.empty()) return {};

    auto acoustic_items = pool;
    acoustic_items.push_back(&seed_track);
    const auto corpus = scales(acoustic_items);

    bool has_audio_matches = false;
    for (const auto* t : pool) {
        if (std::isfinite(audio_similarity(seed_track, *t, &corpus))) {
            has_audio_matches = true;
            break;
        }
    }

    struct Scored {
        const Track* track;
        std::string artist;
        double base;
        bool used = false;
    };
    const auto seed_prep = prepare_track(&seed_track);
    std::vector<Scored> scored;
    scored.reserve(pool.size());
    for (const auto* t : pool) {
        const auto cand_prep = prepare_track(t);
        const double audio = audio_similarity(seed_track, *t, &corpus);
        const double mood = mood_style_similarity(seed_track, *t, corpus);
        const double tags = tag_similarity_prepared(seed_prep, cand_prep);
        double base = -1.0;
        if (std::isfinite(audio)) {
            if (std::isfinite(mood) && mood < 0.30) continue; // Reject starkly incompatible energy/tempo/brightness.
            const double acoustic = std::isfinite(mood) ? (0.55 * audio + 0.45 * mood) : audio;
            base = std::isfinite(tags) ? (0.82 * acoustic + 0.18 * tags) : acoustic;
        } else if (std::isfinite(tags) && tags > 0.0) {
            base = has_audio_matches ? (0.45 * tags) : tags;
        } else {
            continue; // Never pad radio with tracks having zero audio & zero tag similarity.
        }
        const double min_floor = has_audio_matches ? 0.36 : 0.25;
        if (base < min_floor) continue;
        scored.push_back({t, label(t->artist), base, false});
    }
    if (scored.empty()) return {};

    std::sort(scored.begin(), scored.end(), [](const Scored& a, const Scored& b) {
        if (std::abs(a.base - b.base) > 1e-12) return a.base > b.base;
        return a.track->id < b.track->id;
    });

    // Relative drop-off threshold: better to return fewer cohesive tracks than force-fill with off-style songs.
    const double rel_floor = scored.front().base * (has_audio_matches ? 0.62 : 0.50);
    scored.erase(std::remove_if(scored.begin(), scored.end(), [&](const Scored& s) {
        return s.base < rel_floor;
    }), scored.end());
    if (scored.empty()) return {};

    // Restrict artist spreading strictly inside the cohesive high-similarity candidate pool.
    const std::size_t cohesive_cap = std::min(scored.size(), std::max(limit * 2, limit + 10));
    scored.resize(cohesive_cap);

    std::vector<const Track*> cohesive_tracks;
    cohesive_tracks.reserve(scored.size());
    for (const auto& s : scored) cohesive_tracks.push_back(s.track);
    const bool spread = has_multiple_artists(cohesive_tracks);
    const std::size_t target = std::min(limit, scored.size());
    std::vector<std::string> result;
    result.reserve(target);
    std::string prev_artist_1 = label(seed_track.artist), prev_artist_2;
    std::unordered_map<std::string, int> artist_counts;

    for (std::size_t step = 0; step < target; ++step) {
        std::size_t best = scored.size();
        double best_score = -std::numeric_limits<double>::infinity();
        for (std::size_t i = 0; i < scored.size(); ++i) {
            if (scored[i].used) continue;
            double s = scored[i].base;
            if (spread && !scored[i].artist.empty()) {
                // Gentle tie-breaking spread within the already-filtered cohesive pool so off-style tracks
                // can never jump ahead of strong style matches.
                if (scored[i].artist == prev_artist_1) s -= 0.08;
                else if (scored[i].artist == prev_artist_2) s -= 0.035;
                const auto it = artist_counts.find(scored[i].artist);
                if (it != artist_counts.end()) s -= 0.015 * static_cast<double>(it->second);
            }
            if (best == scored.size() || s > best_score + 1e-12 ||
                (std::abs(s - best_score) <= 1e-12 && scored[i].track->id < scored[best].track->id)) {
                best = i;
                best_score = s;
            }
        }
        if (best == scored.size()) break;
        scored[best].used = true;
        result.push_back(scored[best].track->id);
        prev_artist_2 = prev_artist_1;
        prev_artist_1 = scored[best].artist;
        if (!prev_artist_1.empty()) ++artist_counts[prev_artist_1];
    }
    return result;
}

std::size_t cooldown_size(std::size_t total) {
    if (total <= 1) return 0;
    if (total <= 50) return std::min(total - 1, std::max<std::size_t>(1, total / 2));
    if (total >= 400) return 120;
    return std::min<std::size_t>(120, 25 + (total - 50) * 3 / 10);
}

std::vector<std::size_t> playlist_queue_order(const std::vector<Track>& tracks, Point preference,
        uint64_t seed, const std::map<std::string,int>& recent, const Track* anchor) {
    // Use the same weighted engine as a source round, without consuming that round.
    auto ranked = order(tracks, preference, seed, anchor ? anchor->id : std::string{}, recent, anchor);
    if (anchor && ranked.size() > 1 && ranked.front() == anchor->id)
        std::swap(ranked[0], ranked[1]);
    std::unordered_map<std::string, std::vector<std::size_t>> positions;
    for (std::size_t i = 0; i < tracks.size(); ++i) positions[tracks[i].id].push_back(i);
    std::vector<std::size_t> result;
    result.reserve(tracks.size());
    // Keep occurrence order within each ID. A second copy never takes the
    // place of an unplayed identity in the first pass.
    std::vector<const std::vector<std::size_t>*> active;
    for (const auto& id : ranked) active.push_back(&positions.at(id));
    for (std::size_t pass = 0; !active.empty(); ++pass) {
        std::size_t count = 0;
        for (const auto* rows : active) {
            result.push_back((*rows)[pass]);
            if (rows->size() > pass + 1) active[count++] = rows;
        }
        active.resize(count);
    }
    return result;
}

std::vector<std::string> order_free(const std::vector<Track>& tracks, Point p, uint64_t seed,
                                    const std::vector<std::string>& cooldown, const std::map<std::string, int>& recent,
                                    std::size_t count, const Track* anchor) {
    const auto items = canonical(tracks);
    if (items.empty() || count == 0) return {};
    std::unordered_map<std::string, std::size_t> by_id;
    by_id.reserve(items.size());
    std::vector<PreparedTrack> prepared;
    prepared.reserve(items.size());
    for (std::size_t i = 0; i < items.size(); ++i) {
        by_id.emplace(items[i]->id, i);
        prepared.push_back(prepare_track(items[i]));
    }
    auto acoustic_items = items;
    if (anchor && !by_id.count(anchor->id)) acoustic_items.push_back(anchor);
    const Point pref = normalized(p);
    p = pref;
    if (p.y != 0 && !has_style_evidence(acoustic_items)) p.y = 0;
    std::mt19937_64 rng(seed);
    const auto frequencies = frequency_scores(items, recent);
    const auto corpus = p.y != 0 ? scales(acoustic_items) : Corpus{};
    const std::size_t limit = cooldown_size(items.size());
    const std::size_t soft_span = limit;
    const std::size_t history_cap = limit + soft_span;
    const bool spread = has_multiple_artists(items);
    const double spread_strength = spread ? std::clamp(1.0 + p.y, 0.0, 1.0) : 0.0;

    // Keep (hard cooldown + soft recovery) MRU history so favorites return smoothly
    // rather than snapping back mechanically right at cooldown + 1.
    std::deque<std::string> history;
    auto push_history = [&](const std::string& id) {
        if (history_cap == 0 || !by_id.count(id)) return;
        auto it = std::find(history.begin(), history.end(), id);
        if (it != history.end()) history.erase(it);
        history.push_back(id);
        while (history.size() > history_cap) history.pop_front();
    };
    std::unordered_map<std::string, int> session_hits;
    for (const auto& id : cooldown) {
        push_history(id);
        ++session_hits[id];
    }
    if (anchor) push_history(anchor->id);

    PreparedTrack anchor_prep;
    const PreparedTrack* previous = nullptr;
    if (anchor) {
        anchor_prep = prepare_track(anchor);
        previous = &anchor_prep;
    } else if (!history.empty()) {
        auto it = by_id.find(history.back());
        if (it != by_id.end()) previous = &prepared[it->second];
    }
    std::string prev_artist_1 = previous ? previous->artist : std::string{};
    std::string prev_artist_2;
    if (history.size() >= 2) {
        auto it = by_id.find(history[history.size() - 2]);
        if (it != by_id.end()) prev_artist_2 = prepared[it->second].artist;
    }

    std::vector<std::string> result;
    result.reserve(count);
    std::vector<std::size_t> candidates;
    std::vector<double> weights;
    candidates.reserve(items.size());
    weights.reserve(items.size());
    for (std::size_t step = 0; step < count; ++step) {
        const std::size_t hard_begin = history.size() > limit ? history.size() - limit : 0;
        std::unordered_set<std::string> blocked(history.begin() + static_cast<std::ptrdiff_t>(hard_begin), history.end());
        std::unordered_map<std::string, double> soft_factor;
        if (soft_span > 0 && hard_begin > 0) {
            for (std::size_t h = 0; h < hard_begin; ++h) {
                const std::size_t age = (hard_begin - 1) - h;
                const double t = static_cast<double>(age + 1) / static_cast<double>(soft_span + 1);
                soft_factor[history[h]] = 0.06 + 0.94 * t * t;
            }
        }
        candidates.clear();
        for (std::size_t i = 0; i < items.size(); ++i)
            if (!blocked.count(items[i]->id)) candidates.push_back(i);
        if (candidates.empty()) {
            candidates.resize(items.size());
            std::iota(candidates.begin(), candidates.end(), 0);
        }
        weights.resize(candidates.size());
        double total = 0;
        for (std::size_t c = 0; c < candidates.size(); ++c) {
            const auto i = candidates[c];
            const double style = (p.y != 0 && previous) ? combined_prepared(*previous, prepared[i], &corpus) : unknown;
            double exponent = 1.65 * p.x * frequencies[i] + signal_bonus(*items[i], pref) -
                (std::isfinite(style) ? 2.1 * p.y * (2 * style - 1) : 0);
            if (auto hit = session_hits.find(items[i]->id); hit != session_hits.end())
                exponent -= 1.25 * std::min(hit->second, 4);
            if (spread_strength > 0 && !prepared[i].artist.empty()) {
                if (prepared[i].artist == prev_artist_1) exponent -= 2.2 * spread_strength;
                else if (prepared[i].artist == prev_artist_2) exponent -= 0.7 * spread_strength;
            }
            double w = std::exp(exponent);
            if (auto sf = soft_factor.find(items[i]->id); sf != soft_factor.end()) w *= sf->second;
            total += weights[c] = w;
        }
        double target = uniform(rng) * total;
        std::size_t selected = candidates.size() - 1;
        for (std::size_t c = 0; c < candidates.size(); ++c) {
            target -= weights[c];
            if (target < 0) { selected = c; break; }
        }
        const auto picked = candidates[selected];
        previous = &prepared[picked];
        prev_artist_2 = prev_artist_1;
        prev_artist_1 = prepared[picked].artist;
        result.push_back(previous->track->id);
        push_history(previous->track->id);
        ++session_hits[previous->track->id];
    }
    return result;
}

std::vector<std::string> order(const std::vector<Track>& tracks, Point p, uint64_t seed,
                             const std::string& reference, const std::map<std::string, int>& recent, const Track* anchor,
                             std::size_t limit) {
    const auto items = canonical(tracks);
    const std::size_t target_count = std::min(limit, items.size());
    if (items.empty() || target_count == 0) return {};
    auto acoustic_items = items;
    if (anchor && std::none_of(items.begin(), items.end(), [&](const auto* item) { return item->id == anchor->id; }))
        acoustic_items.push_back(anchor);
    const Point pref = normalized(p);
    p = pref;
    if (p.y != 0 && !has_style_evidence(acoustic_items)) p.y = 0;
    std::mt19937_64 rng(seed);
    const auto frequencies = frequency_scores(items, recent);
    const Track* initial_prev = anchor;
    if (!initial_prev) for (const auto* item : items) if (item->id == reference) { initial_prev = item; break; }
    const auto corpus = p.y != 0 ? scales(acoustic_items) : Corpus{};
    const bool spread = has_multiple_artists(items);
    const double spread_strength = spread ? std::clamp(1.0 + p.y, 0.0, 1.0) : 0.0;
    std::vector<std::string> result;
    result.reserve(target_count);
    // Exponential race: exact weighted sampling without replacement for static x.
    if (p.y == 0) {
        std::vector<std::pair<double, std::size_t>> keys;
        keys.reserve(items.size());
        for (std::size_t i = 0; i < items.size(); ++i)
            keys.emplace_back(-std::log(uniform(rng)) / std::exp(2.5 * p.x * frequencies[i] + signal_bonus(*items[i], pref)), i);
        const std::size_t prefix_len = target_count >= items.size()
            ? items.size()
            : std::min(items.size(), target_count + 8);
        if (prefix_len < items.size())
            std::partial_sort(keys.begin(), keys.begin() + static_cast<std::ptrdiff_t>(prefix_len), keys.end());
        else
            std::sort(keys.begin(), keys.end());
        result.reserve(prefix_len);
        for (std::size_t k = 0; k < prefix_len; ++k) result.push_back(items[keys[k].second]->id);
        if (spread) {
            std::unordered_map<std::string, std::string> artist_by_id;
            artist_by_id.reserve(prefix_len);
            for (std::size_t k = 0; k < prefix_len; ++k) {
                const auto* t = items[keys[k].second];
                artist_by_id.emplace(t->id, label(t->artist));
            }
            spread_artists_local(result, artist_by_id, initial_prev ? label(initial_prev->artist) : std::string{});
        }
        if (result.size() > target_count) result.resize(target_count);
        return result;
    }
    // Style weights change after each choice; resample the live distribution with precomputed tags.
    std::vector<PreparedTrack> prepared;
    prepared.reserve(items.size());
    for (const auto* t : items) prepared.push_back(prepare_track(t));
    PreparedTrack anchor_prep;
    const PreparedTrack* previous = nullptr;
    if (initial_prev) {
        anchor_prep = prepare_track(initial_prev);
        previous = &anchor_prep;
    }
    std::string prev_artist_1 = previous ? previous->artist : std::string{};
    std::string prev_artist_2;
    std::vector<std::size_t> candidates(items.size());
    std::iota(candidates.begin(), candidates.end(), 0);
    std::vector<double> weights(items.size());
    while (!candidates.empty() && result.size() < target_count) {
        double total = 0;
        for (std::size_t c = 0; c < candidates.size(); ++c) {
            const auto i = candidates[c];
            const double style = previous ? combined_prepared(*previous, prepared[i], &corpus) : unknown;
            double exponent = 2.5 * p.x * frequencies[i] + signal_bonus(*items[i], pref) - (std::isfinite(style) ? 3 * p.y * (2 * style - 1) : 0);
            if (spread_strength > 0 && !prepared[i].artist.empty()) {
                if (prepared[i].artist == prev_artist_1) exponent -= 2.2 * spread_strength;
                else if (prepared[i].artist == prev_artist_2) exponent -= 0.7 * spread_strength;
            }
            total += weights[c] = std::exp(exponent);
        }
        double target = uniform(rng) * total;
        std::size_t selected = candidates.size() - 1;
        for (std::size_t c = 0; c < candidates.size(); ++c) {
            target -= weights[c];
            if (target < 0) { selected = c; break; }
        }
        const auto picked = candidates[selected];
        previous = &prepared[picked];
        prev_artist_2 = prev_artist_1;
        prev_artist_1 = prepared[picked].artist;
        result.push_back(previous->track->id);
        candidates.erase(candidates.begin() + static_cast<std::ptrdiff_t>(selected));
    }
    return result;
}

void reconcile(Round& round, const std::vector<Track>& tracks, uint64_t seed, const std::map<std::string, int>& recent) {
    round.preference = normalized(round.preference);
    if (round.number == 0) round.number = 1;
    unique_ids(round.seen);
    unique_ids(round.remaining);
    const std::unordered_set<std::string> seen(round.seen.begin(), round.seen.end());
    std::unordered_set<std::string> live;
    for (const auto& t : tracks) if (!t.id.empty()) live.insert(t.id);
    round.remaining.erase(std::remove_if(round.remaining.begin(), round.remaining.end(), [&](const auto& id) {
        return !live.count(id) || seen.count(id);
    }), round.remaining.end());
    const std::unordered_set<std::string> pending(round.remaining.begin(), round.remaining.end());
    bool has_new = false;
    for (const auto& id : live) if (!pending.count(id) && !seen.count(id)) { has_new = true; break; }
    if (!has_new) return;
    const auto weighted = order(tracks, round.preference, seed, round.last, recent);
    std::vector<std::vector<std::string>> gaps(round.remaining.size() + 1);
    std::size_t gap = 0;
    for (const auto& id : weighted) {
        if (pending.count(id)) ++gap;
        else if (!seen.count(id)) gaps[gap].push_back(id);
    }
    std::vector<std::string> merged;
    merged.reserve(live.size());
    for (std::size_t i = 0; i < gaps.size(); ++i) {
        merged.insert(merged.end(), gaps[i].begin(), gaps[i].end());
        if (i < round.remaining.size()) merged.push_back(round.remaining[i]);
    }
    round.remaining = std::move(merged);
}

void begin_round(Round& round, const std::vector<Track>& tracks, uint64_t seed, const std::map<std::string, int>& recent) {
    if (round.number < std::numeric_limits<uint64_t>::max()) ++round.number;
    round.preference = normalized(round.preference);
    const auto items = canonical(tracks);
    std::unordered_map<std::string, const Track*> by_id;
    by_id.reserve(items.size());
    for (const auto* t : items) by_id.emplace(t->id, t);

    // Preserve the tail of the finished round as a cross-round boundary cooldown
    // so recently heard tracks never collide right at the start of the new round.
    std::vector<std::string> recent_tail;
    for (const auto& id : round.seen) if (by_id.count(id)) recent_tail.push_back(id);
    if (!round.last.empty() && by_id.count(round.last)) {
        recent_tail.erase(std::remove(recent_tail.begin(), recent_tail.end(), round.last), recent_tail.end());
        recent_tail.push_back(round.last);
    }
    unique_ids(recent_tail);
    round.seen.clear();

    const std::size_t boundary = std::min(recent_tail.size(), cooldown_size(items.size()));
    if (boundary == 0 || items.size() <= 1) {
        round.remaining = order(tracks, round.preference, seed, round.last, recent);
        if (round.remaining.size() > 1 && round.remaining.front() == round.last) std::swap(round.remaining[0], round.remaining[1]);
        return;
    }

    const std::unordered_set<std::string> cooling(
        recent_tail.end() - static_cast<std::ptrdiff_t>(boundary), recent_tail.end());
    std::vector<Track> fresh;
    fresh.reserve(items.size() - boundary);
    for (const auto* t : items) if (!cooling.count(t->id)) fresh.push_back(*t);

    const Track* last_anchor = by_id.count(round.last) ? by_id[round.last] : nullptr;
    const auto fresh_ordered = order(fresh, round.preference, seed, round.last, recent, last_anchor);
    const std::size_t opening_count = std::min(boundary, fresh_ordered.size());
    std::vector<std::string> result(fresh_ordered.begin(), fresh_ordered.begin() + static_cast<std::ptrdiff_t>(opening_count));

    const std::unordered_set<std::string> placed(result.begin(), result.end());
    std::vector<Track> rest;
    rest.reserve(items.size() - placed.size());
    for (const auto* t : items) if (!placed.count(t->id)) rest.push_back(*t);

    if (!rest.empty()) {
        const std::string tail_ref = !result.empty() ? result.back() : round.last;
        const Track* tail_anchor = by_id.count(tail_ref) ? by_id[tail_ref] : nullptr;
        const auto tail_ordered = order(rest, round.preference, seed ^ 0x9e3779b97f4a7c15ULL, tail_ref, recent, tail_anchor);
        result.insert(result.end(), tail_ordered.begin(), tail_ordered.end());
    }
    round.remaining = std::move(result);
    if (round.remaining.size() > 1 && round.remaining.front() == round.last) std::swap(round.remaining[0], round.remaining[1]);
}

void consume(Round& round, const std::string& id) {
    if (id.empty()) return;
    const std::string chosen = id; // The caller may pass round.remaining.front().
    round.remaining.erase(std::remove(round.remaining.begin(), round.remaining.end(), chosen), round.remaining.end());
    if (std::find(round.seen.begin(), round.seen.end(), chosen) == round.seen.end()) round.seen.push_back(chosen);
    round.last = chosen;
}

void consume_free(Round& round, const std::string& id, std::size_t cooldown_limit) {
    if (id.empty()) return;
    const std::string chosen = id;
    auto rem = std::find(round.remaining.begin(), round.remaining.end(), chosen);
    if (rem != round.remaining.end()) round.remaining.erase(rem);
    auto seen = std::find(round.seen.begin(), round.seen.end(), chosen);
    if (seen != round.seen.end()) round.seen.erase(seen);
    round.seen.push_back(chosen);
    const std::size_t keep = std::max<std::size_t>(cooldown_limit * 2 + 16, 64);
    if (round.seen.size() > keep)
        round.seen.erase(round.seen.begin(), round.seen.begin() + static_cast<std::ptrdiff_t>(round.seen.size() - keep));
    round.last = chosen;
}

void to_json(nlohmann::json& j, const Point& point) {
    const auto p = normalized(point);
    j = nlohmann::json{{"x", p.x}, {"y", p.y}};
}
void from_json(const nlohmann::json& j, Point& p) {
    p = {};
    if (j.is_object()) p = {read_coordinate(j, "x"), read_coordinate(j, "y")};
}
void to_json(nlohmann::json& j, const Round& round) {
    j = nlohmann::json{{"number", std::max(uint64_t{1}, round.number)}, {"preference", round.preference},
        {"remaining", round.remaining}, {"seen", round.seen}, {"last", round.last}};
}
void from_json(const nlohmann::json& j, Round& round) {
    round = {};
    if (!j.is_object()) return;
    const auto number = j.find("number");
    if (number != j.end()) {
        if (number->is_number_unsigned()) round.number = std::max(uint64_t{1}, number->get<uint64_t>());
        else if (number->is_number_integer() && number->get<int64_t>() > 0) round.number = static_cast<uint64_t>(number->get<int64_t>());
    }
    const auto p = j.find("preference");
    if (p != j.end()) from_json(*p, round.preference);
    round.seen = read_ids(j, "seen");
    round.remaining = read_ids(j, "remaining");
    const std::unordered_set<std::string> seen(round.seen.begin(), round.seen.end());
    round.remaining.erase(std::remove_if(round.remaining.begin(), round.remaining.end(), [&](const auto& id) { return seen.count(id) != 0; }), round.remaining.end());
    const auto last = j.find("last");
    if (last != j.end() && last->is_string()) round.last = last->get<std::string>();
}
}
