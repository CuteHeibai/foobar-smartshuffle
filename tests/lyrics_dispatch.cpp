#include "desktop_lyrics_parser.hpp"
#include <chrono>
#include <future>
#include <iostream>
namespace dl = native_ss::desktop_lyrics;
using Clock = std::chrono::steady_clock;
using namespace std::chrono_literals;
using metadb_handle_ptr = int;
struct playback_control {
    static playback_control* get(){ static playback_control pc; return &pc; }
    bool is_playing(){ return true; }
    bool get_now_playing(int& h){ h=current; return true; }
    int current=1;
};
namespace native_ss {
    int calls=0;
    bool ready=false;
    bool request_eslyric_search(std::string, std::string){ ++calls; return ready; }
}
struct Fixture {
    std::string edition="full";
    dl::Config desktopLyricsConfig;
    int lyricsTrack=0;
    static std::string idof(int h){return std::to_string(h);}
    uint64_t lyricsGeneration=0;
    Clock::time_point lyricsSearchUntil{};
    std::optional<int64_t> lyricsSeekPosition;
    bool lyricsSeeked=false,lyricsLookupPending=false,transition=false,searching=false;
    std::future<int> lyricsLookup;
    nlohmann::json lastTrack={{"title","Fixture"},{"artist","Artist"}};
    Fixture* desktopLyrics=this;
    void set_searching(bool value){ searching=value; }
    void reset_lyrics_lookup(){ ++lyricsGeneration; lyricsMissingSince.reset(); searching=false; }
    bool transition_active(){ return transition; }
    static std::string wide(std::string value){return value;}
    #include "lyrics_dispatch.inc"
};
#define CHECK(expr) if(!(expr)){std::cerr<<"Failed: " #expr "\n";return 1;}
int main(){
    using namespace native_ss;
    Fixture f;
    auto t=Clock::now();
    f.remember_lyrics_track(1);
    f.lyricsMissingSince=t;
    f.maybe_request_eslyric(t+2s);
    f.desktopLyricsConfig.auto_search_eslyric=true;
    f.lastTrack["title"]="Song（伴奏）";
    f.remember_lyrics_track(1);
    f.lyricsMissingSince=t;
    f.maybe_request_eslyric(t+2s);
    CHECK(calls==0);
    f.lastTrack["title"]="Fixture";
    f.remember_lyrics_track(1);
    f.lyricsMissingSince=t;
    f.lyricsPolicies["1"]="instrumental";
    f.remember_lyrics_track(1);
    CHECK(f.lyricsInstrumental && !f.auto_lyrics_search_enabled());
    f.lyricsPolicies.clear();
    f.remember_lyrics_track(1);
    f.lyricsMissingSince=t;
    f.edition="core";
    f.maybe_request_eslyric(t+2s);
    f.edition="full";
    f.maybe_request_eslyric(t+399ms);
    f.transition=true;
    f.maybe_request_eslyric(t+2s);
    f.transition=false;
    f.lyricsLookupPending=true;
    f.maybe_request_eslyric(t+2s);
    f.lyricsLookupPending=false;
    CHECK(calls==0);
    f.maybe_request_eslyric(t+500ms);
    CHECK(calls==1 && !f.searching);
    ready=true;
    f.maybe_request_eslyric(t+2100ms);
    CHECK(calls==1);
    f.maybe_request_eslyric(t+5s);
    CHECK(calls==2 && f.searching);
    f.maybe_request_eslyric(t+60s);
    CHECK(calls==2);
    f.remember_lyrics_track(2);
    f.lyricsMissingSince=t;
    f.maybe_request_eslyric(t+3s);
    CHECK(calls==2 && !f.searching);
    playback_control::get()->current=2;
    ready=false;
    for(int i=2;i<100;i++) f.maybe_request_eslyric(t+std::chrono::seconds(i));
    CHECK(calls==4 && !f.searching);
    f.remember_lyrics_track(2);
    f.lyricsMissingSince=t;
    f.maybe_request_eslyric(t+2s);
    f.lyricsMissingSince.reset(); // A manual LRC arrived before the retry deadline.
    ready=true;
    f.maybe_request_eslyric(t+6s);
    CHECK(calls==5 && !f.searching);
    f.remember_lyrics_track(2);
    f.lyricsMissingSince=t;
    f.maybe_request_eslyric(t+2s);
    f.maybe_request_eslyric(t+20s);
    CHECK(calls==6 && f.searching);
    f.remember_lyrics_track(2);
    f.desktopLyricsConfig.online_lyrics=true;
    f.lyricsUpgradeSince=t;
    f.maybe_request_eslyric(t+1s);
    CHECK(calls==6&&!f.searching);
    native_ss::desktop_lyrics::apply_patch(f.desktopLyricsConfig,{{"experimental_lyrics",true}});
    f.maybe_request_eslyric(t+3s);
    CHECK(calls==7&&!f.searching);
    f.remember_lyrics_track(2);
    f.lyricChoice="local";
    f.lyricsUpgradeSince=t;
    f.maybe_request_eslyric(t+5s);
    CHECK(calls==7);
    std::cout<<"Lyrics dispatch passed\n";
}
