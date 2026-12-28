#pragma once
#include <cstdint>
#include <limits>
#include <map>
#include <string>
#include <vector>
#include "json.hpp"

namespace ss {
struct Track {
    std::string id, title, artist, genre;
    double duration = 0, play_count = 0;
    std::vector<double> features;
    bool is_favorite = false;
    double listening_score = -1.0; // normalized [0, 1]; < 0 means unknown/disabled
    unsigned listening_samples = 0; // ended listening samples
    unsigned confirmed_switches = 0; // confirmed manual 'switched' outcomes
};
// Coordinates are continuous in [-1,1]: right=frequent, up=style jumps.
struct Point { double x = 0, y = 0; };
struct Round { uint64_t number = 1; Point preference; std::vector<std::string> remaining, seen; std::string last; };
// Optional anchor is a nonselectable first reference, also used for audio scaling.
// Only tracks supplies candidates and frequency ranks; anchor overrides reference.
std::size_t cooldown_size(std::size_t total);
std::vector<std::string> order(const std::vector<Track>& tracks, Point p, uint64_t seed, const std::string& reference, const std::map<std::string, int>& recent, const Track* anchor = nullptr, std::size_t limit = std::numeric_limits<std::size_t>::max());
// An explicit playlist batch preserves each occurrence, including repeated tracks.
std::vector<std::size_t> playlist_queue_order(const std::vector<Track>& tracks, Point preference,
        uint64_t seed, const std::map<std::string,int>& recent, const Track* anchor);
std::vector<std::string> order_free(const std::vector<Track>& tracks, Point p, uint64_t seed, const std::vector<std::string>& cooldown, const std::map<std::string, int>& recent, std::size_t count, const Track* anchor = nullptr);
std::vector<std::string> similar_tracks(const Track& seed_track, const std::vector<Track>& candidates, std::size_t limit = 25);
void reconcile(Round& round, const std::vector<Track>& tracks, uint64_t seed, const std::map<std::string, int>& recent);
// Fresh Round starts at 1 via reconcile; begin_round advances to the next round.
void begin_round(Round& round, const std::vector<Track>& tracks, uint64_t seed, const std::map<std::string, int>& recent);
void consume(Round& round, const std::string& id);
void consume_free(Round& round, const std::string& id, std::size_t cooldown_limit);
double similarity(const Track&, const Track&);
void to_json(nlohmann::json&, const Point&);
void from_json(const nlohmann::json&, Point&);
void to_json(nlohmann::json&, const Round&);
void from_json(const nlohmann::json&, Round&);
}
