#include "desktop_lyrics_parser.hpp"
#include <future>
#include <cassert>
#include <iostream>
namespace dl=native_ss::desktop_lyrics;
using Clock=std::chrono::steady_clock;
struct Track {
    std::string id;
    bool is_valid() const {return !id.empty();}
    bool operator==(const Track&) const=default;
};
struct Pipeline {
    struct LyricExtra {std::string id; struct {std::vector<int> lines{1};} doc; bool instrumental=false,cached=false;std::vector<int> versions;};
    std::future<LyricExtra> lyricExtra;
    std::shared_ptr<int> extraAbort;
    std::future<int> lyricsLookup;
    std::string edition="full",prefetchId,accepted,alignmentStatus;
    bool changed=false,extraIsNext=false,extraIsAI=false,lyricsLookupPending=false,onlineAttempted=false;
    bool lyricsInstrumental=false,alignmentAttempted=false;
    unsigned extraGeneration=1,lyricsGeneration=1,extraRevision=2,lyricsRevision=2;
    std::optional<Clock::time_point> lyricsMissingSince;
    Clock::time_point nextLyricProbe{};
    Track lyricsTrack{"A|0"},nextTrack{"B|0"};
    LyricExtra prefetched;
    native_ss::desktop_lyrics::Config desktopLyricsConfig;
    Pipeline* desktopLyrics=this;
    bool local=false,refreshVersions=false;
    std::string lyricChoice;
    dl::LyricsDocument current;
    const auto& document() const{return current;}
    bool has_lyrics()const{return local||!current.lines.empty();}
    bool wait_for_lyric_boundary(){return false;}
    bool transition_active(){return false;}
    Track upcoming_lyric_track(){return nextTrack;}
    std::string idof(const Track& t){return t.id;}
    void accept_lyric_extra(LyricExtra r){accepted=r.id;}
    std::vector<std::string> requests;
    void start_lyric_extra(Track t,bool next,bool){
        requests.push_back(t.id);
        extraGeneration=lyricsGeneration;extraIsNext=next;
        std::promise<LyricExtra> job;
        lyricExtra=job.get_future();job.set_value({t.id});
    }
    #include "lyrics_prefetch.inc"
};
int main(){
    const auto previous=dl::parse_lrc("[00:01]A B\n[00:05]C D\n[00:10]E F\n[00:15]G H\n[00:20]I J");
    const auto snippet=dl::parse_lrc("[1000,3000](1000,300,0)A (2500,500,0)B");
    if(Pipeline::better_lyrics(snippet,previous)){
        std::cerr<<"One timed phrase discarded a complete transcript\n";
        return 1;
    }
    const auto whole=dl::parse_lrc("[1000,3000](1000,300,0)A (2500,500,0)B\n[5000,3000](5000,300,0)C (6500,500,0)D\n"
                                  "[10000,2900](10000,300,0)E (11200,430,0)F\n[15000,3100](15000,460,0)G (16400,830,0)H\n"
                                  "[20000,3100](20000,460,0)I (21400,830,0)J");
    // Production lists can be longer than the vocal. A complete timed
    // recording has the exact same sung text in order even after a credit roll.
    auto credited=dl::parse_lrc("[00:00]作词 Lyricist: Demo\n[00:00.1]录音师 Recording Engineer：Studio\n"
        "[00:00.2]曲：Composer\n[00:00.3]合唱 Choir: Duo\n[00:00.4]母带制作 Mastering Engineer: Studio\n"
        "[00:01]A B!\n[00:01]第一句\n[00:05]c D\n[00:10]E F\n[00:15]G H\n[00:20]I J\n[00:25]出品 Produced by: Demo");
    auto sung=whole;
    sung.source="lrclib";
    if(!dl::enrich_lyrics(sung,credited)||!Pipeline::better_lyrics(sung,credited)||sung.coverage().total!=5){
        std::cerr<<"Credit roll hid a complete timed vocal\n";return 1;
    }
    dl::keep_translations(sung,credited);
    if(sung.lines.front().translation!="第一句")return 1;
    for(const std::string text:{"One more verse","Verse: a spoken line","制作人和我：故事"}){
        auto more=credited;
        more.lines.back().text=text;
        auto all=whole;
        if(Pipeline::better_lyrics(all,more))return 1;
    }
    // The new release wraps the very same text using fewer, longer lines.
    auto split=dl::parse_lrc("[00:00]Title - Artist\n[00:00.2]词：Writer\n[00:00.4]曲：Composer\n"
        "[00:01]A\n[00:01]一\n[00:02.50]B\n[00:02.50]二\n[00:05]C\n[00:06.5]D\n"
        "[00:10]E\n[00:11.20]F\n[00:15]G\n[00:16.40]H\n[00:20]I\n[00:21.40]J");
    auto rewrapped=whole;
    rewrapped.source="qq";
    if(!dl::enrich_lyrics(rewrapped,split)||!Pipeline::better_lyrics(rewrapped,split)||
       rewrapped.coverage().timed!=5||rewrapped.coverage().total!=5){
        std::cerr<<"Equivalent wrapping blocks the provider's complete timestamps\n";return 1;
    }
    dl::keep_translations(rewrapped,split);
    if(rewrapped.lines.front().translation.find("一")==std::string::npos||
       rewrapped.lines.front().translation.find("二")==std::string::npos)return 1;
    auto dots=split;
    dots.lines.back().text+="…";
    if(!Pipeline::better_lyrics(whole,dots))return 1;
    auto extra=split;
    extra.lines.back().text="Missing verse";
    if(Pipeline::better_lyrics(whole,extra))return 1;
    auto longer=credited;
    longer.lines.front().text="Never - lose this";
    longer.lines[1].text="One more line";
    if(Pipeline::better_lyrics(whole,longer))return 1;
    auto plain=whole;
    auto header=dl::parse_lrc("[00:00]Song - Artist\n[00:00.25]词：Demo\n[00:00.50]曲：Demo\n"
        "[00:01]A B\n[00:05]C D\n[00:10]E F\n[00:15]G H\n[00:20]I J");
    if(!dl::enrich_lyrics(plain,header)||plain.coverage().total!=5)return 1;
    auto wrong=whole;
    wrong.lines.back().text="I X";
    if(Pipeline::better_lyrics(wrong,credited))return 1;
    if(!Pipeline::better_lyrics(whole,snippet)){
        std::cerr<<"A fully timed preview prevents upgrading to the complete recording\n";
        return 1;
    }
    auto partial=dl::parse_lrc("[1000,3000](1000,300,0)A (2500,500,0)B\n[00:05]C D\n[00:10]E F\n[00:15]G H\n[00:20]I J");
    if(!Pipeline::better_lyrics(partial,previous)||Pipeline::better_lyrics(snippet,partial))return 1;
    auto complement=dl::parse_lrc("[5000,2500](5000,350,0)C (6200,700,0)D");
    partial.lrc_offset_ms=200;
    if(!dl::enrich_lyrics(complement,partial,200)||!Pipeline::better_lyrics(complement,partial)||
       complement.lrc_offset_ms!=0||complement.lines[1].words[0].start_ms!=5000)return 1;
    // Automatic mode prefers verified search results to an equally precise
    // embedded copy. Never let a short preview or a later local save demote it.
    auto localLine=previous,webLine=previous,remote=whole,ai=whole;
    localLine.source="embedded";webLine.source="netease";remote.source="amll";ai.source="local_ai";
    for(auto& l:ai.lines)l.ai_timed=true;
    auto shortLine=dl::parse_lrc("[00:01]A B\n[00:05]C D");
    shortLine.source="netease";
    if(!Pipeline::better_lyrics(webLine,localLine)||Pipeline::better_lyrics(localLine,webLine)||
       Pipeline::better_lyrics(shortLine,localLine)||Pipeline::better_lyrics(webLine,whole)){
        std::cerr<<"A verified line version should win ties without dropping words or verses\n";return 1;
    }
    if(!Pipeline::better_lyrics(remote,ai)||!Pipeline::better_lyrics(remote,whole)||
       Pipeline::better_lyrics(whole,remote)||Pipeline::better_lyrics(ai,remote)){
        std::cerr<<"Prefer authored timing to estimates and local ties\n";return 1;
    }
    auto revised=webLine;
    revised.source="qq";
    if(!Pipeline::better_lyrics(revised,webLine,true)||Pipeline::better_lyrics(revised,webLine)||
       Pipeline::better_lyrics(shortLine,webLine,true)||Pipeline::better_lyrics(revised,remote,true)){
        std::cerr<<"A refreshed search winner should replace its stale equal-quality version\n";return 1;
    }
    auto supplied=snippet;
    supplied.source="qq";
    if(!dl::enrich_lyrics(supplied,ai)||!Pipeline::better_lyrics(supplied,ai)||
       supplied.coverage().timed!=5||supplied.coverage().ai!=4||supplied.lines[0].ai_timed){
        std::cerr<<"The provider should own the matched word times without erasing the rest\n";return 1;
    }
    Pipeline policy;
    policy.desktopLyricsConfig.experimental_lyrics=true;
    policy.current=whole;
    if(policy.should_lookup_versions())return 1;
    policy.desktopLyricsConfig.online_lyrics=true;
    if(!policy.should_lookup_versions())return 1;
    policy.lyricChoice="local";
    if(policy.should_lookup_versions())return 1;
    Pipeline off;
    off.local=true;
    off.desktopLyricsConfig.online_lyrics=off.desktopLyricsConfig.align_lyrics=true;
    off.tick_lyric_pipeline(true);
    off.tick_lyric_pipeline(true);
    if(!off.requests.empty())throw std::runtime_error("Disabled experiment issued an online or AI request");
    off.desktopLyricsConfig.experimental_lyrics=true;
    off.tick_lyric_pipeline(true);
    assert(off.requests.size()==1);
    off.desktopLyricsConfig.experimental_lyrics=false;
    off.tick_lyric_pipeline(true);
    assert(off.accepted.empty()&&off.requests.size()==1&&!off.lyricExtra.valid());
    Pipeline l;
    l.desktopLyricsConfig.experimental_lyrics=true;
    l.local=true;l.desktopLyricsConfig.online_lyrics=true;
    l.tick_lyric_pipeline(true);
    assert(l.requests.front()=="A|0");
    Pipeline p;
    p.desktopLyricsConfig.experimental_lyrics=true;
    p.tick_lyric_pipeline(true);
    assert(p.requests.empty());
    p.desktopLyricsConfig.online_lyrics=true;
    p.tick_lyric_pipeline(true);
    p.tick_lyric_pipeline(true);
    assert(p.requests.size()==1 && p.prefetched.id=="B|0" && p.accepted.empty());
    p.lyricsTrack={"B|0"};p.lyricsMissingSince=Clock::now();
    p.tick_lyric_pipeline(true);
    assert(p.requests.size()==1 && p.accepted=="B|0");
    Pipeline single;
    single.desktopLyricsConfig.experimental_lyrics=single.desktopLyricsConfig.online_lyrics=true;
    single.current=localLine;
    single.prefetched.id="A|0";single.prefetched.versions={1};single.prefetched.cached=true;
    single.tick_lyric_pipeline(true);
    if(!single.accepted.empty()||single.requests.size()!=1||single.requests.front()!="A|0"){
        std::cerr<<"A single prefetched result also needs to pass local transcript checks\n";return 1;
    }
    Pipeline late;
    late.desktopLyricsConfig.experimental_lyrics=true;
    late.desktopLyricsConfig.online_lyrics=true;
    late.lyricsMissingSince=Clock::now();
    late.tick_lyric_pipeline(true);
    ++late.lyricsRevision;late.local=true;late.lyricsMissingSince.reset();
    late.tick_lyric_pipeline(true);
    assert(late.accepted=="A|0");
    Pipeline q;
    q.desktopLyricsConfig.experimental_lyrics=true;
    q.desktopLyricsConfig.online_lyrics=true;
    q.tick_lyric_pipeline(true);q.tick_lyric_pipeline(true);
    q.lyricsTrack={"B|1"};q.lyricsMissingSince=Clock::now();
    q.tick_lyric_pipeline(true);
    assert(q.requests.back()=="B|1"&&q.accepted.empty());
    ++q.lyricsGeneration;q.tick_lyric_pipeline(true);
    assert(q.accepted.empty());
    Pipeline r;
    r.desktopLyricsConfig.experimental_lyrics=true;
    r.desktopLyricsConfig.online_lyrics=true;
    r.tick_lyric_pipeline(true);r.tick_lyric_pipeline(true);
    r.nextTrack={"C|0"};r.nextLyricProbe={};
    r.tick_lyric_pipeline(true);r.tick_lyric_pipeline(true);
    assert(r.prefetched.id=="C|0"&&r.requests.size()==2);
    std::cout<<"Lyric prefetch passed\n";
}
