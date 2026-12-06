#pragma once
#include "json.hpp"
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <deque>
#include <limits>
#include <random>
#include <stdexcept>
#include <string>
#include <unordered_set>
#include <vector>

namespace ss {
class PersonalStore {
public:
    using json = nlohmann::json;
    // Loading is transactional. Unknown versions and malformed records never
    // replace an existing library. A persisted playing event is interrupted;
    // downtime is deliberately not counted as listening.
    void load(const json& document, int64_t now) {
        valid_time(now);
        if (!document.is_object() || !document.contains("version") || unsigned_value(document.at("version")) != 1)
            invalid("unsupported personal library version");
        for (const auto* key : {"revision", "next_event_id", "history", "favorites", "later"})
            if (!document.contains(key)) invalid("incomplete personal library");
        PersonalStore fresh;
        fresh.revision_ = unsigned_value(document.at("revision"));
        fresh.next_event_id_ = unsigned_value(document.at("next_event_id"));
        if (!fresh.next_event_id_) invalid("invalid next event id");
        fresh.load_members(document.at("favorites"), fresh.favorites_, fresh.favorite_ids_);
        fresh.load_members(document.at("later"), fresh.later_, fresh.later_ids_);
        if (!document.at("history").is_array()) invalid("history must be an array");
        std::unordered_set<uint64_t> event_ids;
        Ids play_uuids;
        bool recovered = false;
        auto previous_started_at = (std::numeric_limits<int64_t>::max)();
        for (const auto& source : document.at("history")) {
            auto event = normalized_track(source);
            for (const auto* key : {"event_id", "started_at", "ended_at", "listened", "outcome", "qualified"})
                if (!source.contains(key)) invalid("incomplete history event");
            auto event_id = unsigned_value(source.at("event_id"));
            if (!event_id || event_id >= fresh.next_event_id_ || !event_ids.insert(event_id).second)
                invalid("invalid or duplicate event id");
            auto started = timestamp(source.at("started_at"));
            if (started > previous_started_at) fresh.monotonic_history_ = false;
            previous_started_at = started;
            if (source.contains("play_uuid")) {
                if (!source.at("play_uuid").is_string()) invalid("invalid play UUID");
                const auto& uuid = source.at("play_uuid").get_ref<const std::string&>();
                if (uuid.size() != 32 || uuid.find_first_not_of("0123456789abcdef") != std::string::npos ||
                    !play_uuids.insert(uuid).second) invalid("invalid or duplicate play UUID");
                event["play_uuid"] = uuid;
            }
            if (source.contains("origin_event_id")) {
                auto origin = unsigned_value(source.at("origin_event_id"));
                if (!origin) invalid("invalid legacy origin event id");
                if (!source.contains("play_uuid")) event["origin_event_id"] = origin;
            }
            auto listened = nonnegative_number(source.at("listened"));
            if (!source.at("outcome").is_string() || !source.at("qualified").is_boolean()) invalid("invalid history status");
            auto outcome = source.at("outcome").get<std::string>();
            if (outcome.empty()) invalid("empty history outcome");
            json ended;
            if (outcome == "playing") {
                if (!source.at("ended_at").is_null()) invalid("playing event has an end time");
                outcome = "interrupted"; ended = (std::max)(now, started); recovered = true;
                event["estimated_end"] = true;
            } else {
                auto value = timestamp(source.at("ended_at"));
                if (value < started) invalid("end time precedes start time");
                ended = value;
                if (source.value("estimated_end", false)) {
                    if (outcome != "interrupted") invalid("estimated end on completed play");
                    event["estimated_end"] = true;
                }
            }
            event.update({{"event_id", event_id}, {"started_at", started}, {"ended_at", ended},
                {"listened", listened}, {"outcome", outcome}, {"qualified", qualifies(event, listened)}});
            fresh.history_.push_back(std::move(event));
        }
        if (fresh.prune(now) || recovered) fresh.bump();
        *this = std::move(fresh);
    }

    json dump() const {
        return {{"version", 1}, {"revision", revision_}, {"next_event_id", next_event_id_},
            {"history", history_}, {"favorites", favorites_}, {"later", later_}};
    }
    uint64_t revision() const { return revision_; }
    json summary(const std::string& nowId) const {
        auto result = json::object();
        result.emplace("revision", revision_);
        result.emplace("history_count", history_.size());
        result.emplace("favorites_count", favorites_.size());
        result.emplace("later_count", later_.size());
        result.emplace("now_favorite", favorite_ids_.contains(nowId));
        result.emplace("now_later", later_ids_.contains(nowId));
        return result;
    }
    json page(const std::string& kind, size_t offset, size_t limit) const {
        const auto& collection = kind == "history" ? history_ : members(kind);
        auto items = json::array();
        append_page(collection, offset, (std::min)(limit, size_t(100)), items);
        auto result = json::object();
        result.emplace("kind", kind);
        result.emplace("offset", offset);
        result.emplace("total", collection.size());
        result.emplace("revision", revision_);
        result.emplace("items", std::move(items));
        return result;
    }
    json flags(const std::vector<std::string>& ids) const {
        if (ids.size() > 256) invalid("personal flags accepts at most 256 tracks");
        auto result = json::array();
        result.get_ref<json::array_t&>().reserve(ids.size());
        for (const auto& id : ids) {
            auto entry = json::object();
            entry.emplace("id", id);
            entry.emplace("favorite", favorite_ids_.contains(id));
            entry.emplace("later", later_ids_.contains(id));
            result.push_back(std::move(entry));
        }
        return result;
    }

    // Validate the complete batch before changing anything. Repeating an
    // explicit true preserves the existing metadata, added_at and order.
    bool set(const std::string& kind, const std::vector<json>& tracks, bool value, int64_t now) {
        auto& collection = members(kind); auto& ids = member_ids(kind); valid_time(now);
        std::vector<json> normalized;
        Ids seen;
        normalized.reserve(tracks.size());
        seen.reserve(tracks.size());
        for (const auto& source : tracks) {
            auto entry = normalized_track(source);
            const auto& id = entry.at("id").get_ref<const std::string&>();
            if (seen.insert(id).second) normalized.push_back(std::move(entry));
        }
        bool changed = false;
        for (const auto& entry : normalized) {
            if (ids.contains(entry.at("id").get_ref<const std::string&>()) != value) {
                changed = true;
                break;
            }
        }
        if (!changed) return false;
        bump();
        if (value) {
            for (auto& entry : normalized) {
                const auto& id = entry.at("id").get_ref<const std::string&>();
                if (ids.insert(id).second) { entry["added_at"] = now; collection.push_front(std::move(entry)); }
            }
        } else {
            for (const auto& entry : normalized) ids.erase(entry.at("id").get_ref<const std::string&>());
            std::erase_if(collection, [&](const json& entry) {
                return !ids.contains(entry.at("id").get_ref<const std::string&>());
            });
        }
        prune(now);
        return true;
    }
    bool contains(const std::string& kind, const std::string& id) const { return member_ids(kind).contains(id); }

    void begin(const json& track, int64_t now) {
        auto event = normalized_track(track); valid_time(now);
        if (next_event_id_ == (std::numeric_limits<uint64_t>::max)()) throw std::overflow_error("personal event id exhausted");
        event["play_uuid"] = new_play_uuid();
        if (active_) finish("interrupted", now);
        bump();
        event.update({{"event_id", next_event_id_++}, {"started_at", now}, {"ended_at", nullptr},
            {"listened", 0.0}, {"outcome", "playing"}, {"qualified", false}});
        const bool monotonic = monotonic_history_ &&
            (history_.empty() || now >= history_.front().at("started_at").get<int64_t>());
        history_.push_front(std::move(event)); active_ = true;
        monotonic_history_ = monotonic;
        prune(now);
    }
    // Caller supplies actual unpaused elapsed time, never playback position.
    // Sampling deliberately leaves revision stable; begin/finish publish it.
    void listen(double seconds) {
        if (!active_ || !std::isfinite(seconds) || seconds <= 0) return;
        auto& event = history_.front(); auto total = event.at("listened").get<double>() + seconds;
        if (!std::isfinite(total)) return;
        event["listened"] = total; event["qualified"] = qualifies(event, total);
    }
    void finish(const std::string& outcome, int64_t now) {
        valid_time(now);
        if (outcome.empty() || outcome == "playing") invalid("invalid completed outcome");
        if (!active_) return;
        bump();
        auto& event = history_.front(); event["outcome"] = outcome;
        event["ended_at"] = (std::max)(now, event.at("started_at").get<int64_t>());
        event["qualified"] = qualifies(event, event.at("listened").get<double>());
        active_ = false; prune(now);
    }
    bool active() const { return active_; }
    const auto& history() const { return history_; }
    const auto& favorites() const { return favorites_; }
    double active_seconds() const { return active_ ? history_.front().at("listened").get<double>() : 0; }
    bool expire(int64_t now) { if (!prune(now)) return false; bump(); return true; }

private:
    using Collection = std::deque<json>;
    using Ids = std::unordered_set<std::string>;
    Collection history_, favorites_, later_;
    Ids favorite_ids_, later_ids_;
    uint64_t revision_ = 0, next_event_id_ = 1;
    bool active_ = false;
    bool monotonic_history_ = true;
    // RFC 4122 version 4, stored as 32 lowercase hexadecimal digits.
    static std::string new_play_uuid() {
        static thread_local std::random_device random;
        std::uniform_int_distribution<uint32_t> word;
        constexpr char hex[] = "0123456789abcdef";
        std::string uuid(32, '0');
        for (size_t i = 0; i < uuid.size(); i += 8) {
            auto bits = word(random);
            if (i == 16) bits = (bits & ~12u) | 8u;
            for (size_t j = 0; j < 8; ++j, bits >>= 4) uuid[i+j] = hex[bits & 15];
        }
        uuid[12] = '4';
        return uuid;
    }
    [[noreturn]] static void invalid(const char* message) { throw std::invalid_argument(message); }
    static void valid_time(int64_t value) { if (value < 0) invalid("negative personal timestamp"); }
    static uint64_t unsigned_value(const json& value) {
        if (value.is_number_unsigned()) return value.get<uint64_t>();
        if (value.is_number_integer()) { auto number = value.get<int64_t>(); if (number >= 0) return static_cast<uint64_t>(number); }
        invalid("expected nonnegative integer");
    }
    static int64_t timestamp(const json& value) {
        auto number = unsigned_value(value);
        if (number > static_cast<uint64_t>((std::numeric_limits<int64_t>::max)())) invalid("timestamp out of range");
        return static_cast<int64_t>(number);
    }
    static double nonnegative_number(const json& value) {
        if (!value.is_number()) invalid("expected numeric duration");
        auto number = value.get<double>();
        if (!std::isfinite(number) || number < 0) invalid("invalid duration or listening time");
        return number;
    }
    static json normalized_track(const json& source) {
        if (!source.is_object() || !source.contains("id") || !source.at("id").is_string() || source.at("id").get_ref<const std::string&>().empty())
            invalid("track requires nonempty id");
        json result = {{"id", source.at("id")}};
        for (const auto* key : {"title", "artist", "album"}) {
            if (source.contains(key) && !source.at(key).is_string()) invalid("invalid track metadata");
            result[key] = source.value(key, std::string{});
        }
        result["duration"] = source.contains("duration") ? nonnegative_number(source.at("duration")) : 0.0;
        return result;
    }
    static bool qualifies(const json& event, double listened) {
        auto duration = event.at("duration").get<double>();
        return listened >= (duration > 0 ? (std::min)(60.0, duration / 2.0) : 60.0);
    }
    static void load_members(const json& source, Collection& collection, Ids& ids) {
        if (!source.is_array()) invalid("personal collection must be an array");
        for (const auto& record : source) {
            auto entry = normalized_track(record);
            if (!record.contains("added_at")) invalid("missing added_at");
            entry["added_at"] = timestamp(record.at("added_at"));
            if (!ids.insert(entry.at("id").get_ref<const std::string&>()).second) invalid("duplicate personal member");
            collection.push_back(std::move(entry));
        }
    }
    Collection& members(const std::string& kind) {
        if (kind == "favorites") return favorites_;
        if (kind == "later") return later_;
        invalid("invalid personal collection kind");
    }
    const Collection& members(const std::string& kind) const {
        if (kind == "favorites") return favorites_;
        if (kind == "later") return later_;
        invalid("invalid personal collection kind");
    }
    Ids& member_ids(const std::string& kind) {
        if (kind == "favorites") return favorite_ids_;
        if (kind == "later") return later_ids_;
        invalid("invalid personal collection kind");
    }
    const Ids& member_ids(const std::string& kind) const {
        if (kind == "favorites") return favorite_ids_;
        if (kind == "later") return later_ids_;
        invalid("invalid personal collection kind");
    }
    static void append_page(const Collection& collection, size_t offset, size_t limit, json& result) {
        if (offset >= collection.size()) return;
        auto count = (std::min)(limit, collection.size() - offset);
        result.get_ref<json::array_t&>().reserve(count);
        for (size_t i = 0; i < count; ++i) result.push_back(collection[offset + i]);
    }
    void bump() {
        if (revision_ == (std::numeric_limits<uint64_t>::max)()) throw std::overflow_error("personal revision exhausted");
        ++revision_;
    }
    bool prune(int64_t now) {
        constexpr int64_t retention = 90LL * 24 * 60 * 60;
        constexpr size_t max_events = 10000;
        const auto cutoff = now > retention ? now - retention : 0;
        const auto previous = history_.size();
        const auto expired = [&](const json& event) { return event.at("started_at").get<int64_t>() < cutoff; };
        if (monotonic_history_) {
            while (!history_.empty() && (history_.size() > max_events || expired(history_.back()))) {
                history_.pop_back();
            }
        } else {
            // Clock jumps can leave expired events anywhere in insertion order.
            std::erase_if(history_, expired);
            if (history_.size() > max_events) history_.resize(max_events);
            if (history_.size() < 2) monotonic_history_ = true;
        }
        if (active_ && (history_.empty() || history_.front().at("outcome").get_ref<const std::string&>() != "playing"))
            active_ = false;
        return previous != history_.size();
    }
};
}
