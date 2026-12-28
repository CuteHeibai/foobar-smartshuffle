#pragma once
#include "json.hpp"
#include "stats_analytics.hpp"
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <ctime>
#include <execution>
#include <iterator>
#include <map>
#include <set>
#include <string>
#include <type_traits>
#include <unordered_map>
#include <vector>

namespace ss {
struct ListeningRow {
    std::string id, title, artist, album;
    unsigned samples=0, plays=0, switches=0, ended=0, positive=0, ratios=0;
    double seconds=0, endedSeconds=0, ratioSum=0;
    bool hasLatest=false;
    int64_t latest=0;

    void add(const nlohmann::json& event) {
        double elapsed=event.at("listened").get<double>();
        auto start=event.at("started_at").get<int64_t>();
        if(!hasLatest||start>latest){
            hasLatest=true;
            latest=start;
            auto read_s=[&](const char* k,std::string& dst){
                auto it=event.find(k);
                if(it!=event.end()&&it->is_string())dst=it->template get_ref<const std::string&>();
                else dst.clear();
            };
            read_s("title",title);read_s("artist",artist);read_s("album",album);
        }
        ++samples;seconds+=elapsed;
        if(event.at("qualified").get<bool>())++plays;
        const auto& outcome=event.at("outcome").template get_ref<const std::string&>();
        if(outcome=="playing")return;
        ++ended;endedSeconds+=elapsed;
        if(elapsed>0)++positive;
        if(outcome=="switched")++switches;
        double duration=event.at("duration").get<double>();
        if(duration>0){ratioSum+=std::min(1.0,elapsed/duration);++ratios;}
    }

    void add_parsed(int64_t start,double elapsed,bool qualified,const std::string& outcome,double duration,
        const std::string& tTitle,const std::string& tArtist,const std::string& tAlbum) {
        if(!hasLatest||start>latest){
            hasLatest=true;
            latest=start;title=tTitle;artist=tArtist;album=tAlbum;
        }
        ++samples;seconds+=elapsed;
        if(qualified)++plays;
        if(outcome=="playing")return;
        ++ended;endedSeconds+=elapsed;
        if(elapsed>0)++positive;
        if(outcome=="switched")++switches;
        if(duration>0){ratioSum+=std::min(1.0,elapsed/duration);++ratios;}
    }

    void merge(const ListeningRow& other) {
        if(other.hasLatest&&(!hasLatest||other.latest>latest||(other.latest==latest&&!other.id.empty()&&(id.empty()||other.id<id)))){
            hasLatest=true;
            latest=other.latest;
            if(!other.id.empty())id=other.id;
            title=other.title;
            artist=other.artist;
            album=other.album;
        }else if(id.empty()&&!other.id.empty()){
            id=other.id;
        }
        samples+=other.samples;
        plays+=other.plays;
        switches+=other.switches;
        ended+=other.ended;
        positive+=other.positive;
        ratios+=other.ratios;
        seconds+=other.seconds;
        endedSeconds+=other.endedSeconds;
        ratioSum+=other.ratioSum;
    }

    double score(unsigned maxPlays) const {
        double result=maxPlays?50*std::log1p(plays)/std::log1p(maxPlays):0;
        result+=25*(1.0-double(switches)/ended);
        return ratios?result+25*ratioSum/ratios:result/.75;
    }
};

struct TrackListeningSignal {
    double score=-1.0; // normalized [0, 1], < 0 means unknown/disabled
    unsigned samples=0; // ended samples (outcome != "playing")
    unsigned switches=0; // confirmed manual skips (outcome == "switched")
};

template<class History>
std::map<std::string,TrackListeningSignal> track_listening_signals(const History& history) {
    struct SignalAcc {
        unsigned plays=0, switches=0, ended=0, positive=0, ratios=0;
        double ratioSum=0;
    };
    FlatStringMap<SignalAcc> songs;
    for(const auto& e:history){
        const auto idField=e.find("id");
        if(idField==e.end()||!idField->is_string())continue;
        const auto& id=idField->template get_ref<const std::string&>();
        if(id.empty())continue;
        const double elapsed=e.at("listened").template get<double>();
        // Keep the same timestamp field validation as ListeningRow::add.
        (void)e.at("started_at").template get<int64_t>();
        auto& row=songs[id];
        if(e.at("qualified").template get<bool>())++row.plays;
        const auto& outcome=e.at("outcome").template get_ref<const std::string&>();
        if(outcome=="playing")continue;
        ++row.ended;
        if(elapsed>0)++row.positive;
        if(outcome=="switched")++row.switches;
        const double duration=e.at("duration").template get<double>();
        if(duration>0){row.ratioSum+=std::min(1.0,elapsed/duration);++row.ratios;}
    }
    unsigned maxPlays=0;
    for(const auto& entry:songs.entries)maxPlays=std::max(maxPlays,entry.val.plays);
    const double maxPlayLog=maxPlays?std::log1p(maxPlays):0.0;
    std::map<std::string,TrackListeningSignal> out;
    for(auto& entry:songs.entries){
        const auto& row=entry.val;
        if(row.ended==0)continue;
        double score=0.0;
        if(row.positive){
            double result=maxPlays?50*std::log1p(row.plays)/maxPlayLog:0;
            result+=25*(1.0-double(row.switches)/row.ended);
            result=row.ratios?result+25*row.ratioSum/row.ratios:result/.75;
            score=std::clamp(result/100.0,0.0,1.0);
        }
        out.emplace(std::move(entry.key),TrackListeningSignal{score,row.ended,row.switches});
    }
    return out;
}

// Explicitly selects the machine's local calendar for the date filter. Other
// callables can label arbitrary instants differently, even inside one local day.
struct LocalListeningDay {
    std::string operator()(int64_t timestamp) const {
        std::time_t seconds = static_cast<std::time_t>(timestamp);
        std::tm local{};
        if (localtime_s(&local, &seconds) != 0) return {};
        char date[16]{};
        return std::strftime(date, sizeof(date), "%Y-%m-%d", &local) ? date : std::string{};
    }
};

struct ListeningCandidateMetadata {
    std::string title,artist,album;
};

// String fields borrow from the immutable history for the duration of a query.
struct ListeningEventView {
    const std::string* id=nullptr;
    const std::string* outcome=nullptr;
    std::string_view title, album;
    const std::string* artist=nullptr;
    int64_t started=0;
    double elapsed=0, duration=0;
    bool qualified=false;

    static ListeningEventView read(const nlohmann::json& event) {
        ListeningEventView fields;
        if (!event.is_object()) return fields;
        for (const auto& [key,value] : event.get_ref<const nlohmann::json::object_t&>()) {
            if (value.is_string()) {
                const auto& text=value.get_ref<const std::string&>();
                if (key=="id") fields.id=&text;
                else if (key=="outcome") fields.outcome=&text;
                else if (key=="title") fields.title=text;
                else if (key=="artist") fields.artist=&text;
                else if (key=="album") fields.album=text;
            } else if (key=="started_at" && value.is_number_integer()) {
                fields.started=value.get<int64_t>();
            } else if (key=="qualified" && value.is_boolean()) {
                fields.qualified=value.get<bool>();
            } else if ((key=="listened" || key=="duration") && value.is_number()) {
                const double seconds=value.get<double>();
                if (std::isfinite(seconds) && seconds>=0) {
                    if (key=="listened") fields.elapsed=seconds;
                    else fields.duration=seconds;
                }
            }
        }
        return fields;
    }
};

template<class History,class Day>
nlohmann::json listening_stats(const History& history,const std::set<std::string>& zeroIds,
    const std::string& from,const std::string& to,const std::string& order,
    bool ascending,size_t offset,size_t limit,Day day,
    bool merge_by_track=false,int64_t now_epoch=0,
    const std::map<std::string,ListeningCandidateMetadata>* candidateMetadata=nullptr) {
    using json=nlohmann::json;
    const int64_t effectiveNow=now_epoch>0?now_epoch:static_cast<int64_t>(std::time(nullptr));
    // All metadata views refer to the immutable history for this query.
    BasicAnalyticsAccumulator<FlatSVMap<ListeningSeconds>> analyticsAcc;
    analyticsAcc.init(effectiveNow,std::min<size_t>(history.size(),10000));
    struct GroupStat {
        unsigned plays=0;
        double seconds=0;
    };
    struct FastRow {
        std::string_view id,title,artist,album;
        unsigned samples=0,plays=0,switches=0,ended=0,positive=0,ratios=0;
        ListeningSeconds seconds;
        double ratioSum=0;
        bool hasLatest=false;
        int64_t latest=0;

        void add_parsed(int64_t start,double elapsed,bool qualified,std::string_view outcome,double duration,
            std::string_view tTitle,std::string_view tArtist,std::string_view tAlbum) {
            if(!hasLatest||start>latest){
                hasLatest=true;latest=start;title=tTitle;artist=tArtist;album=tAlbum;
            }
            ++samples;seconds.add(elapsed);
            if(qualified)++plays;
            if(outcome=="playing")return;
            ++ended;
            if(elapsed>0)++positive;
            if(outcome=="switched")++switches;
            if(duration>0){ratioSum+=std::min(1.0,elapsed/duration);++ratios;}
        }

        void merge(const FastRow& other) {
            if(other.hasLatest&&(!hasLatest||other.latest>latest||(other.latest==latest&&!other.id.empty()&&(id.empty()||other.id<id)))){
                hasLatest=true;latest=other.latest;
                if(!other.id.empty())id=other.id;
                title=other.title;artist=other.artist;album=other.album;
            }else if(!hasLatest && !other.id.empty() && (id.empty() || other.id<id)){
                id=other.id;title=other.title;artist=other.artist;album=other.album;
            }
            samples+=other.samples;plays+=other.plays;switches+=other.switches;
            ended+=other.ended;positive+=other.positive;ratios+=other.ratios;
            seconds.merge(other.seconds);ratioSum+=other.ratioSum;
        }

        double score(unsigned maxPlays) const {
            double result=maxPlays?50*std::log1p(plays)/std::log1p(maxPlays):0;
            result+=25*(1.0-double(switches)/ended);
            return ratios?result+25*ratioSum/ratios:result/.75;
        }
    };
    FlatSVMap<FastRow> byId;
    FlatSVMap<GroupStat> artists;
    FlatSVAlbumMap<GroupStat> albums;
    byId.reserve(std::min<size_t>(history.size(),10000));
    artists.reserve(std::min<size_t>(history.size(),10000));
    albums.reserve(std::min<size_t>(history.size(),10000));
    std::array<double,90> dailyBuckets{};
    std::array<bool,90> dailySeen{};
    // Keep bridge v1's rolling 90-day overview intact. These counts follow the rank filter.
    std::map<std::string,unsigned> periodTracks;
    std::array<double,24> periodHours{};
    std::array<unsigned,24> periodHourTracks{};
    std::array<bool,90> dayInRange{};
    for(int di=analyticsAcc.min_valid_day;di<90;++di){
        const auto& dt=analyticsAcc.out.heatmap_90d[di].date;
        dayInRange[di]=!dt.empty()&&dt>=from&&dt<=to;
    }
    std::map<std::string,double> daily;
    struct LocalDaySpan {
        int64_t begin;
        std::string date;
    };
    // Historical events can arrive in any order. Cache proven intervals between
    // consecutive local midnights, including 23/25-hour DST days.
    std::map<int64_t,LocalDaySpan> historicalDays;
    auto historicalLocalDate = [&](int64_t timestamp) -> std::string {
        auto found = historicalDays.upper_bound(timestamp);
        if (found != historicalDays.end() && found->second.begin <= timestamp) return found->second.date;
        const std::time_t seconds = static_cast<std::time_t>(timestamp);
        std::tm local{};
        if (localtime_s(&local, &seconds) != 0) return {};
        char date[16]{};
        if (!std::strftime(date, sizeof(date), "%Y-%m-%d", &local)) return {};
        local.tm_hour = local.tm_min = local.tm_sec = 0;
        local.tm_isdst = -1;
        auto tomorrow = local;
        ++tomorrow.tm_mday;
        const auto begin = std::mktime(&local);
        const auto end = std::mktime(&tomorrow);
        if (begin != -1 && end != -1 && begin <= timestamp && timestamp < end) {
            historicalDays.emplace(end, LocalDaySpan{begin, date});
        }
        return date;
    };
    unsigned plays=0,unique=0,maxPlays=0;
    double seconds=0;
    int minDaySeen=90,maxDaySeen=-1;
    std::string first,last,dateFallback;
    constexpr bool localCalendar = std::is_same_v<Day,LocalListeningDay>;
    auto accumulate=[&](const ListeningEventView& e){
        if (!e.id || e.id->empty() || !e.outcome || e.outcome->empty()) return;
        const auto started=e.started;
        const auto elapsed=e.elapsed;
        const auto duration=e.duration;
        const auto qualified=e.qualified;
        const auto* artistPtr=e.artist;
        const std::string_view artist=artistPtr ? std::string_view(*artistPtr) : std::string_view{};
        const auto artHash=artist.empty() ? 0ULL : hash_sv(artist);
        const int d=analyticsAcc.resolve_day_index(started);
        if(d>=0&&elapsed>0.0){
            analyticsAcc.add_event_for_day_hashed(d,started,elapsed,artistPtr,artHash);
        }
        bool needsDate = true;
        if constexpr (localCalendar) {
            if (d >= 0) {
                minDaySeen = std::min(minDaySeen, d);
                maxDaySeen = std::max(maxDaySeen, d);
                if (!dayInRange[d]) return;
                add_capped_seconds(dailyBuckets[d], elapsed);
                dailySeen[d] = true;
                needsDate = false;
            }
        }
        if (needsDate) {
            if constexpr (localCalendar) dateFallback = historicalLocalDate(started);
            else dateFallback = day(started);
            if (dateFallback.empty()) return;
            if (first.empty() || dateFallback < first) first = dateFallback;
            if (last.empty() || dateFallback > last) last = dateFallback;
            if (dateFallback < from || dateFallback > to) return;
            add_capped_seconds(daily[dateFallback], elapsed);
            if (elapsed > 0) ++periodTracks[dateFallback];
        }
        if (elapsed > 0) {
            const int hour = analyticsAcc.local_hour_for_day(d, started);
            add_capped_seconds(periodHours[hour], elapsed);
            ++periodHourTracks[hour];
        }
        auto [row,inserted]=byId.get_or_emplace(*e.id);
        if(inserted)row.id=*e.id;
        row.add_parsed(started,elapsed,qualified,*e.outcome,duration,e.title,artist,e.album);
        if(!artist.empty()){
            auto& ag=artists.get_or_emplace(artist,artHash).first;
            add_capped_seconds(ag.seconds, elapsed);if(qualified)++ag.plays;
        }
        if(!e.album.empty()){
            auto& bg=albums.get_or_emplace(artist,e.album,artHash);
            add_capped_seconds(bg.seconds, elapsed);if(qualified)++bg.plays;
        }
        add_capped_seconds(seconds, elapsed);
        if(qualified)++plays;
    };

    // Decode independent JSON objects concurrently. Consume them in input order
    // so date callbacks, equal-time metadata and floating-point sums stay stable.
    if (history.size() >= 4096 && std::is_same_v<Day,LocalListeningDay>) {
        std::vector<ListeningEventView> decoded(history.size());
        using Iterator=decltype(history.begin());
        struct Block { Iterator begin, end; size_t offset; };
        std::vector<Block> blocks;
        auto firstEvent=history.begin();
        const size_t blockSize=(decoded.size()+7)/8;
        for (size_t blockOffset=0; blockOffset<decoded.size(); blockOffset+=blockSize) {
            const auto count=std::min(blockSize,decoded.size()-blockOffset);
            auto end=std::next(firstEvent,count);
            blocks.push_back({firstEvent,end,blockOffset});
            firstEvent=end;
        }
        std::for_each(std::execution::par,blocks.begin(),blocks.end(),[&](const Block& block){
            auto output=decoded.begin()+block.offset;
            for (auto it=block.begin; it!=block.end; ++it)
                *output++=ListeningEventView::read(*it);
        });
        for (const auto& event:decoded) accumulate(event);
    } else {
        for (const auto& event:history) accumulate(ListeningEventView::read(event));
    }
    if(minDaySeen<=maxDaySeen){
        const auto& minDate=analyticsAcc.out.heatmap_90d[minDaySeen].date;
        const auto& maxDate=analyticsAcc.out.heatmap_90d[maxDaySeen].date;
        if(first.empty()||minDate<first)first=minDate;
        if(last.empty()||maxDate>last)last=maxDate;
    }
    for(int di=0;di<90;++di){
        if (!dailySeen[di]) continue;
        const auto& cell = analyticsAcc.out.heatmap_90d[di];
        add_capped_seconds(daily[cell.date], dailyBuckets[di]);
        if (cell.tracks) periodTracks[cell.date] = cell.tracks;
    }
    if(order=="plays" && ascending){
        for(const auto& id:zeroIds){
            auto [row,inserted]=byId.get_or_emplace(id,hash_sv(id));
            if(!inserted)continue;
            row.id=id;
            if(candidateMetadata){
                const auto found=candidateMetadata->find(id);
                if(found!=candidateMetadata->end()){
                    row.title=found->second.title;
                    row.artist=found->second.artist;
                    row.album=found->second.album;
                }
            }
        }
    }
    struct RankedRow { const FastRow* row; double value; };
    std::vector<RankedRow> ordered;
    ordered.reserve(byId.size());
    auto collect=[&](const FastRow& row){
        if(row.seconds.sum>0)++unique;
        maxPlays=std::max(maxPlays,row.plays);
        if((order!="score"||row.positive)&&(order!="average"||row.samples))
            ordered.push_back({&row,0});
    };
    if(merge_by_track){
        // Each normalized pair fits in its source bytes plus the separator.
        // Empty titles use the original ID instead. Reserve once to keep views stable.
        std::string keys;
        size_t capacity=0;
        for(const auto& entry:byId.entries)
            capacity+=1+std::max(entry.key.size(),entry.val.title.size()+entry.val.artist.size());
        keys.reserve(capacity);
        FlatSVMap<FastRow*> groups;
        groups.reserve(byId.size());
        std::string normalized;
        for(auto& entry:byId.entries){
            auto& row=entry.val;
            const auto start=keys.size();
            normalize_track_text_into(row.title,normalized);
            if(normalized.empty()){
                keys.push_back('\x1e');
                keys+=entry.key;
            }else{
                keys+=normalized;
                keys.push_back('\x1f');
                normalize_track_text_into(row.artist,normalized);
                keys+=normalized;
            }
            auto key=std::string_view(keys).substr(start);
            auto [representative,inserted]=groups.get_or_emplace(key);
            if(inserted)representative=&row;
            else representative->merge(row);
        }
        for(const auto& group:groups.entries)collect(*group.val);
    }else{
        for(const auto& entry:byId.entries)collect(entry.val);
    }
    auto metric=[&](const FastRow& row){
        if(order=="score")return row.score(maxPlays);
        if(order=="average")return row.seconds.average(row.samples);
        if(order=="switches")return double(row.switches);
        return double(row.plays);
    };
    for(auto& entry:ordered)entry.value=metric(*entry.row);
    // Only the requested prefix can contribute rows to this page. The rest
    // still counts towards total and the global score normalization.
    const auto pageStart = std::min(offset, ordered.size());
    const auto pageEnd = pageStart + std::min(limit, ordered.size() - pageStart);
    std::partial_sort(ordered.begin(),ordered.begin()+pageEnd,ordered.end(),[ascending](const RankedRow& a,const RankedRow& b){
        auto left=a.value,right=b.value;
        if(left!=right)return ascending?left<right:left>right;
        return a.row->id<b.row->id;
    });
    json rows=json::array();
    for(size_t i=pageStart;i<pageEnd;++i){
        const auto& row=*ordered[i].row;
        rows.push_back({{"id",row.id},{"title",row.title},
            {"artist",row.artist},{"album",row.album},
            {"samples",row.samples},{"plays",row.plays},{"switches",row.switches},
            {"seconds",row.seconds.seconds()},
            {"average",row.samples?json(row.seconds.average(row.samples)):json(nullptr)},
            {"score",row.positive?json(row.score(maxPlays)):json(nullptr)}});
    }
    auto topArtists=[&](bool byTime=false){
        std::vector<const FlatSVMap<GroupStat>::Entry*> rank;
        rank.reserve(artists.size());
        for(const auto& e:artists.entries)if(!byTime || e.val.seconds>0)rank.push_back(&e);
        const size_t n=std::min<size_t>(byTime?5:10,rank.size());
        std::partial_sort(rank.begin(),rank.begin()+n,rank.end(),[byTime](auto a,auto b){
            if(!byTime && a->val.plays!=b->val.plays)return a->val.plays>b->val.plays;
            if(a->val.seconds!=b->val.seconds)return a->val.seconds>b->val.seconds;
            return a->key<b->key;
        });
        json result=json::array();
        for(size_t i=0;i<n;++i){
            if(byTime){
                result.push_back({{"artist",rank[i]->key},{"seconds",rank[i]->val.seconds}});
                continue;
            }
            result.push_back({{"name",rank[i]->key},{"artist",""},
                {"plays",rank[i]->val.plays},{"seconds",rank[i]->val.seconds}});
        }
        return result;
    };
    auto topAlbums=[&](){
        std::vector<const FlatSVAlbumMap<GroupStat>::Entry*> rank;
        rank.reserve(albums.size());
        for(const auto& e:albums.entries)rank.push_back(&e);
        const size_t n=std::min<size_t>(10,rank.size());
        std::partial_sort(rank.begin(),rank.begin()+n,rank.end(),[](auto a,auto b){
            if(a->val.plays!=b->val.plays)return a->val.plays>b->val.plays;
            if(a->val.seconds!=b->val.seconds)return a->val.seconds>b->val.seconds;
            if(a->artist!=b->artist)return a->artist<b->artist;
            return a->album<b->album;
        });
        json result=json::array();
        for(size_t i=0;i<n;++i){
            result.push_back({{"name",rank[i]->album},{"artist",rank[i]->artist},
                {"plays",rank[i]->val.plays},{"seconds",rank[i]->val.seconds}});
        }
        return result;
    };
    const auto analytics=analyticsAcc.finalize();
    json overview={{"seconds",seconds},{"plays",plays},{"unique",unique},{"daily",daily},
        {"artists",topArtists()},{"albums",topAlbums()}};
    append_analytics_overview(overview,analytics);
    overview["period"]={{"from",from},{"to",to},{"daily_tracks",periodTracks},
        {"hourly_24",periodHours},{"hourly_24_tracks",periodHourTracks},{"top_artists",topArtists(true)}};
    return {{"rows",std::move(rows)},{"total",ordered.size()},{"first",first},{"last",last},
        {"overview",std::move(overview)}};
}

struct SmartTrackInput {
    std::string id, title, artist, album;
    double duration = 0;
    double play_count = 0;
    std::vector<double> features;
};

struct SmartCollectionItem {
    std::string id, title, artist, album;
    double duration = 0;
    std::string reason;
    double metric = 0;
};

struct SmartCollection {
    std::string id, title, subtitle, group;
    std::vector<SmartCollectionItem> tracks;
    size_t total = 0;
    bool mood_ready = true;
};

struct SmartCollectionsResult {
    size_t catalog_count = 0;
    size_t analyzed_count = 0;
    std::vector<SmartCollection> collections;
};

inline uint64_t smart_mix64(const std::string& text, uint64_t seed) {
    uint64_t h = 14695981039346656037ULL ^ seed;
    for (unsigned char c : text) {
        h ^= c;
        h *= 1099511628211ULL;
    }
    h ^= h >> 30;
    h *= 0xbf58476d1ce4e5b9ULL;
    h ^= h >> 27;
    h *= 0x94d049bb133111ebULL;
    return h ^ (h >> 31);
}

inline std::vector<double> percentile_ranks(const std::vector<double>& values) {
    const size_t n = values.size();
    std::vector<double> out(n, 0.5);
    if (n < 2) return out;
    std::vector<std::pair<double, size_t>> sorted;
    sorted.reserve(n);
    for (size_t i = 0; i < n; ++i) sorted.emplace_back(values[i], i);
    std::sort(sorted.begin(), sorted.end());
    if (sorted.front().first == sorted.back().first) return out;
    for (size_t b = 0; b < n;) {
        size_t e = b + 1;
        while (e < n && sorted[e].first == sorted[b].first) ++e;
        const double rank = static_cast<double>(b + e - 1) / static_cast<double>(2 * (n - 1));
        for (size_t i = b; i < e; ++i) out[sorted[i].second] = rank;
        b = e;
    }
    return out;
}

template<class History, class Favorites>
SmartCollectionsResult build_smart_collections(
    const std::vector<SmartTrackInput>& catalog,
    const History& history,
    const Favorites& favorites,
    int64_t now,
    size_t limit = 0,
    uint64_t rotation_seed = 0) {
    const size_t effectiveLimit = limit == 0 ? std::numeric_limits<size_t>::max() : limit;
    constexpr int64_t kWindow30d = 30LL * 24 * 60 * 60;
    const int64_t cutoff30 = now > kWindow30d ? now - kWindow30d : 0;

    std::unordered_map<std::string, const SmartTrackInput*> byId;
    byId.reserve(catalog.size());
    for (const auto& t : catalog) {
        if (!t.id.empty()) byId.emplace(t.id, &t);
    }

    // Aggregate 30-day listening stats, latest play timestamps, and total history plays.
    std::map<std::string, ListeningRow> recent30;
    std::unordered_map<std::string, int64_t> lastPlayed;
    std::unordered_map<std::string, unsigned> histPlays;
    std::unordered_map<std::string, unsigned> histListens;
    for (const auto& e : history) {
        if (!e.is_object() || !e.contains("id") || !e["id"].is_string()) continue;
        const auto& id = e.at("id").template get_ref<const std::string&>();
        if (id.empty()) continue;
        const int64_t started = e.value("started_at", int64_t(0));
        const double listened = e.value("listened", 0.0);
        const bool qualified = e.value("qualified", false);
        if (listened > 0 || qualified) {
            auto& lp = lastPlayed[id];
            if (started > lp) lp = started;
            ++histListens[id];
        }
        if (qualified) ++histPlays[id];
        if (started >= cutoff30) {
            auto& row = recent30[id];
            row.id = id;
            row.add(e);
        }
    }

    auto makeItem = [&](const SmartTrackInput& t, std::string reason, double metric) {
        return SmartCollectionItem{t.id, t.title, t.artist, t.album, t.duration, std::move(reason), metric};
    };

    // 1. 最近高分常听 (last 30 days, high score & completion)
    unsigned maxPlays30 = 0;
    for (const auto& [id, row] : recent30) maxPlays30 = std::max(maxPlays30, row.plays);
    SmartCollection topRecent{"top_recent", "最近高分常听", "近 30 天高评分与高完播率曲目", "top_recent", {}, 0, true};
    {
        struct Cand { SmartCollectionItem item; unsigned plays; double ratio; };
        std::vector<Cand> cands;
        for (const auto& [id, row] : recent30) {
            auto it = byId.find(id);
            if (it == byId.end()) continue;
            if (row.ended == 0 || row.positive == 0 || row.plays == 0) continue;
            const double sc = std::clamp(row.score(maxPlays30), 0.0, 100.0);
            const double avgRatio = row.ratios ? std::clamp(row.ratioSum / row.ratios, 0.0, 1.0) : 0.0;
            std::string reason = "评分 " + std::to_string(static_cast<int>(std::lround(sc)));
            if (row.ratios) reason += " · 完播 " + std::to_string(static_cast<int>(std::lround(avgRatio * 100.0))) + "%";
            else reason += " · " + std::to_string(row.plays) + " 次有效播放";
            cands.push_back({makeItem(*it->second, std::move(reason), sc), row.plays, avgRatio});
        }
        std::sort(cands.begin(), cands.end(), [](const Cand& a, const Cand& b) {
            if (std::abs(a.item.metric - b.item.metric) > 1e-9) return a.item.metric > b.item.metric;
            if (a.plays != b.plays) return a.plays > b.plays;
            if (std::abs(a.ratio - b.ratio) > 1e-9) return a.ratio > b.ratio;
            return a.item.id < b.item.id;
        });
        for (size_t i = 0; i < cands.size() && i < effectiveLimit; ++i) topRecent.tracks.push_back(std::move(cands[i].item));
        topRecent.total = topRecent.tracks.size();
    }

    // 2. 收藏久未听 (in favorites, not played in last 30 days)
    SmartCollection forgottenFavs{"forgotten_favorites", "收藏久未听", "收藏夹中近 30 天未播放的曲目", "forgotten_favorites", {}, 0, true};
    {
        struct Cand { SmartCollectionItem item; int64_t lastAt; int64_t addedAt; };
        std::vector<Cand> cands;
        for (const auto& fav : favorites) {
            if (!fav.is_object() || !fav.contains("id") || !fav["id"].is_string()) continue;
            const auto& id = fav.at("id").template get_ref<const std::string&>();
            auto it = byId.find(id);
            if (it == byId.end()) continue;
            auto lpIt = lastPlayed.find(id);
            const int64_t lp = lpIt == lastPlayed.end() ? 0 : lpIt->second;
            if (lp >= cutoff30 && lp > 0) continue;
            const int64_t addedAt = fav.value("added_at", int64_t(0));
            std::string reason;
            if (lp > 0 && now > lp) {
                const int64_t days = std::max<int64_t>(30, (now - lp) / 86400);
                reason = std::to_string(days) + " 天未听";
            } else {
                reason = "近 30 天未听";
            }
            cands.push_back({makeItem(*it->second, std::move(reason), static_cast<double>(lp)), lp, addedAt});
        }
        std::sort(cands.begin(), cands.end(), [](const Cand& a, const Cand& b) {
            if (a.lastAt != b.lastAt) return a.lastAt < b.lastAt; // oldest / never played first
            if (a.addedAt != b.addedAt) return a.addedAt < b.addedAt;
            return a.item.id < b.item.id;
        });
        for (size_t i = 0; i < cands.size() && i < effectiveLimit; ++i) forgottenFavs.tracks.push_back(std::move(cands[i].item));
        forgottenFavs.total = forgottenFavs.tracks.size();
    }

    // 3. 曲库遗珠 (0 or <= 1 plays across lifetime & history)
    SmartCollection hiddenGems{"hidden_gems", "曲库遗珠", "曲库中未听过或极少播放的曲目", "hidden_gems", {}, 0, true};
    {
        struct Cand { SmartCollectionItem item; double plays; uint64_t tie; };
        std::vector<Cand> cands;
        for (const auto& t : catalog) {
            if (t.id.empty()) continue;
            const double hp = histPlays.count(t.id) ? static_cast<double>(histPlays[t.id]) : 0.0;
            const double effective = std::max(std::max(0.0, std::isfinite(t.play_count) ? t.play_count : 0.0), hp);
            if (effective > 1.0) continue;
            const bool zero = (effective == 0.0 && !histListens.count(t.id));
            std::string reason = zero ? "尚未听过" : "极少播放";
            cands.push_back({makeItem(t, std::move(reason), effective), zero ? 0.0 : 1.0, smart_mix64(t.id, rotation_seed)});
        }
        std::sort(cands.begin(), cands.end(), [](const Cand& a, const Cand& b) {
            if (a.plays != b.plays) return a.plays < b.plays;
            if (a.tie != b.tie) return a.tie < b.tie;
            return a.item.id < b.item.id;
        });
        for (size_t i = 0; i < cands.size() && i < effectiveLimit; ++i) hiddenGems.tracks.push_back(std::move(cands[i].item));
        hiddenGems.total = hiddenGems.tracks.size();
    }

    // 4. 动感 / 舒缓 (partitioned by analyzed acoustic energy & rhythm dims [59..63]; unanalyzed skipped)
    SmartCollection energetic{"energetic", "动感节奏", "按音频能量、鼓点冲击与节奏速度筛选的高能曲目", "mood", {}, 0, false};
    SmartCollection chill{"chill", "舒缓轻听", "按音频能量、动态与频谱明亮度筛选的柔和曲目", "mood", {}, 0, false};
    std::vector<const SmartTrackInput*> analyzed;
    std::vector<double> tempo, onsetStd, rmsMean, rmsStd, centroid;
    for (const auto& t : catalog) {
        if (t.id.empty() || t.features.size() < 64) continue;
        bool ok = true;
        for (size_t idx = 59; idx <= 63; ++idx) {
            if (!std::isfinite(t.features[idx])) { ok = false; break; }
        }
        if (!ok) continue;
        analyzed.push_back(&t);
        tempo.push_back(t.features[59]);
        onsetStd.push_back(t.features[60]);
        rmsMean.push_back(t.features[61]);
        rmsStd.push_back(t.features[62]);
        centroid.push_back(t.features[63]);
    }

    if (analyzed.size() >= 2) {
        energetic.mood_ready = true;
        chill.mood_ready = true;
        const auto rTempo = percentile_ranks(tempo);
        const auto rOnset = percentile_ranks(onsetStd);
        const auto rRms = percentile_ranks(rmsMean);
        const auto rRmsStd = percentile_ranks(rmsStd);
        const auto rCentroid = percentile_ranks(centroid);

        struct MoodRow { const SmartTrackInput* track; double energy; double bpm; };
        std::vector<MoodRow> scored;
        scored.reserve(analyzed.size());
        for (size_t i = 0; i < analyzed.size(); ++i) {
            const double e = 0.35 * rRms[i] + 0.25 * rOnset[i] + 0.20 * rTempo[i] + 0.10 * rRmsStd[i] + 0.10 * rCentroid[i];
            scored.push_back({analyzed[i], e, tempo[i]});
        }
        std::sort(scored.begin(), scored.end(), [](const MoodRow& a, const MoodRow& b) {
            if (std::abs(a.energy - b.energy) > 1e-12) return a.energy > b.energy;
            return a.track->id < b.track->id;
        });

        // Non-overlapping top & bottom partitions (up to 40% each, at least 1 each when >= 2 tracks).
        const size_t part = std::max<size_t>(1, std::min<size_t>(scored.size() / 2, static_cast<size_t>(std::ceil(scored.size() * 0.40))));
        for (size_t i = 0; i < part && i < effectiveLimit; ++i) {
            const auto& m = scored[i];
            std::string reason = "能量 " + std::to_string(static_cast<int>(std::lround(m.energy * 100.0)));
            if (m.bpm >= 40.0) reason += " · " + std::to_string(static_cast<int>(std::lround(m.bpm))) + " BPM";
            energetic.tracks.push_back(makeItem(*m.track, std::move(reason), m.energy));
        }
        energetic.total = energetic.tracks.size();

        for (size_t i = 0; i < part && i < effectiveLimit; ++i) {
            const auto& m = scored[scored.size() - 1 - i];
            std::string reason = "舒缓 " + std::to_string(static_cast<int>(std::lround((1.0 - m.energy) * 100.0)));
            if (m.bpm >= 40.0) reason += " · " + std::to_string(static_cast<int>(std::lround(m.bpm))) + " BPM";
            chill.tracks.push_back(makeItem(*m.track, std::move(reason), 1.0 - m.energy));
        }
        chill.total = chill.tracks.size();
    }

    SmartCollectionsResult out;
    out.catalog_count = catalog.size();
    out.analyzed_count = analyzed.size();
    out.collections = {std::move(topRecent), std::move(forgottenFavs), std::move(hiddenGems), std::move(energetic), std::move(chill)};
    return out;
}

inline nlohmann::json smart_collections_json(const SmartCollectionsResult& res, int64_t generated_at) {
    using json = nlohmann::json;
    json cols = json::array();
    for (const auto& c : res.collections) {
        json tracks = json::array();
        for (const auto& t : c.tracks) {
            tracks.push_back({{"id", t.id}, {"title", t.title}, {"artist", t.artist}, {"album", t.album},
                {"duration", t.duration}, {"reason", t.reason}});
        }
        cols.push_back({{"id", c.id}, {"title", c.title}, {"subtitle", c.subtitle}, {"group", c.group},
            {"total", c.total}, {"mood_ready", c.mood_ready}, {"tracks", std::move(tracks)}});
    }
    return {{"generated_at", generated_at}, {"catalog_count", res.catalog_count},
        {"analyzed_count", res.analyzed_count}, {"collections", std::move(cols)}};
}
}
