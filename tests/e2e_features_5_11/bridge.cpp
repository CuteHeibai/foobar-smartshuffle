#include "native_cases.hpp"
#include "stats_analytics.hpp"
#include "tag_cover_editor.hpp"
#include <future>
#include <thread>

namespace fs = std::filesystem;
using json = nlohmann::json;
using namespace std::chrono_literals;
const auto caller = std::this_thread::get_id();

struct Gate {
    std::promise<void> entered, release;
    std::shared_future<void> ready = release.get_future();
    bool first = true, fail = false;
};
struct Info {
    const char* meta_get(const char* key, int) const { return !strcmp(key,"TITLE") ? "Track" : "Artist"; }
    double get_length() const { return 180; }
};
struct metadb_info_container {
    using ptr = std::shared_ptr<metadb_info_container>;
    Info info() const { return {}; }
};
struct Handle {
    std::string id, path;
    std::shared_ptr<Gate> gate;
    const char* get_path() const { return path.c_str(); }
    bool get_info_ref(metadb_info_container::ptr& out) const {
        EXPECT(std::this_thread::get_id() != caller);
        if (gate->first) {
            gate->first = false;
            gate->entered.set_value();
            EXPECT(gate->ready.wait_for(5s) == std::future_status::ready);
        }
        if (gate->fail) throw std::runtime_error("fixture scan failed");
        out = std::make_shared<metadb_info_container>();
        return true;
    }
};
struct metadb_handle_ptr : std::shared_ptr<Handle> {
    metadb_handle_ptr(std::shared_ptr<Handle> h = {}) : std::shared_ptr<Handle>(std::move(h)) {}
    bool is_valid() const { return bool(*this); }
};
struct metadb_handle_list : std::vector<metadb_handle_ptr> {
    using std::vector<metadb_handle_ptr>::operator=;
    void add_item(metadb_handle_ptr h) { push_back(h); }
};
std::string idof(const metadb_handle_ptr& h) { return h->id; }
struct Catalog {
    metadb_handle_list library, playlist;
    static Catalog* get() { EXPECT(std::this_thread::get_id() == caller); static Catalog c; return &c; }
    size_t get_playlist_count() { return 1; }
    bool is_client_present(size_t) { return false; }
    void get_all_items(metadb_handle_list& list) { list = library; }
    void playlist_get_all_items(size_t, metadb_handle_list& list) { list = playlist; }
};
using library_manager = Catalog;
using playlist_manager = Catalog;
using autoplaylist_manager = Catalog;
struct playback_control {
    static playback_control* get() { EXPECT(std::this_thread::get_id() == caller); static playback_control pc; return &pc; }
    bool get_now_playing(metadb_handle_ptr&) { return false; }
    double playback_get_length_ex() { return 0; }
};
namespace pfc { using string8 = std::string; }
struct filesystem { static bool g_get_native_path(const char* p, std::string& out) { out = p; return true; } };
std::wstring wide(const std::string& s) { return fs::u8path(s).wstring(); }
std::string narrow(const std::wstring& s) { return native_ss::tag_cover::detail::path_to_utf8(s); }
json readjson(const fs::path& p) { return json::parse(e2e::read(p)); }
#include "bridge_io.inc"

namespace console { void print(const char* msg) { std::cerr << msg << '\n'; } }
namespace core_api { HWND get_main_window() { return nullptr; } }
namespace fb2k {
    std::function<void()> preparation, mainCallback;
    void splitTask(std::function<void()> f) { preparation = std::move(f); }
    void inMainThread(std::function<void()> f) { mainCallback = std::move(f); }
    void drainMain() {
        while (mainCallback) std::exchange(mainCallback, {})();
    }
    int mainAborter() { return 0; }
    auto makeCompletionNotify(std::function<void(unsigned)> cb) { return cb; }
}
using t_uint32 = unsigned;
using t_filestats = int;
struct file_info {
    std::map<std::string, std::string> fields;
    void meta_set(const char* k, const char* v) { EXPECT(std::this_thread::get_id()!=caller); fields[k]=v; }
    void meta_remove_field(const char* k) { EXPECT(std::this_thread::get_id()!=caller); fields.erase(k); }
};
struct file_info_filter {
    struct ptr : std::shared_ptr<file_info_filter> { ptr(file_info_filter* f = nullptr) : std::shared_ptr<file_info_filter>(f) {} };
    virtual ~file_info_filter() = default;
    virtual bool apply_filter(metadb_handle_ptr,t_filestats,file_info&) = 0;
};
template<class T> using service_impl_t = T;
struct metadb_io { enum {update_info_success,update_info_aborted}; };
struct metadb_io_v2 {
    enum {op_flag_silent=1, op_flag_background=2, op_flag_no_errors=4};
    file_info_filter::ptr filter;
    std::function<void(unsigned)> notify;
    static metadb_io_v2* get() { static metadb_io_v2 io; return &io; }
    void update_info_async(const metadb_handle_list& list, file_info_filter::ptr f, HWND, unsigned flags,
                           std::function<void(unsigned)> cb) {
        EXPECT(std::this_thread::get_id()==caller && list.size()==1 && flags==7);
        filter=std::move(f); notify=std::move(cb);
    }
};
namespace native_ss::tag_cover {
    TrackValidationResult validate_sdk_editable_track(const std::string& id, metadb_handle_ptr& h, int) {
        EXPECT(std::this_thread::get_id()!=caller);
        TrackValidationResult v;
        v.parsed=parse_track_id(id);
        h=std::make_shared<Handle>(Handle{id,"song.flac",{}});
        v.native_path=h->path;
        v.ok=true;
        return v;
    }
    void write_embedded_cover(const metadb_handle_ptr&,const ValidatedCover&,bool fail) {
        EXPECT(std::this_thread::get_id()!=caller);
        if (fail) throw std::runtime_error("fixture cover failed");
    }
    void refresh_cover_metadata(const metadb_handle_ptr&) { EXPECT(std::this_thread::get_id()==caller); }
    #include "tag_writer.inc"
}
struct CoverQueue {
    std::packaged_task<json()> job;
    std::future<json> enqueue_cover_edit(std::function<json()> f) {
        job=std::packaged_task<json()>(std::move(f));
        return job.get_future();
    }
};
struct Engine {
    #include "bridge_engine.inc"
    using Clock=std::chrono::steady_clock;
    Clock::time_point lastPublish;
    fs::path root;
    std::optional<ReplyTarget> duplicateRequest,coverRequest,tagRequest;
    std::map<fs::path,json> readyReplies;
    std::shared_ptr<std::atomic_bool> alive=std::make_shared<std::atomic_bool>(true);
    std::future<json> duplicateWork,coverWork;
    std::unique_ptr<CoverQueue> metadata=std::make_unique<CoverQueue>();
    std::string lastRequest="previous-theme",error="theme diagnostic";
    json response={{"ok",true},{"sentinel",1}},tagEdit=nullptr;
    bool changed=false,dispatchBusy=false,profileBlocked=false,coverAbort=false;
    struct Personal { json history() { return {{{"id","a|0"},{"qualified",true}}}; } } personal;
    bool is_real_user_playlist(size_t) { return true; }
    metadb_handle_ptr handle_id(const std::string& id) { return std::make_shared<Handle>(Handle{id,"song.flac",{}}); }
    void refresh_edited_track(const metadb_handle_ptr&) { EXPECT(std::this_thread::get_id()==caller); }
    void submit(const json& request,bool theme) {
        auto id=request.at("id").get<std::string>();
        if (theme) {
            dispatch_theme(request);
            publish();
        } else {
            fs::create_directories(root/"commands");
            writejson(root/"commands"/(id+".json"),request);
            pump_clients();
        }
    }
    fs::path reply(const std::string& id) const { return root/"replies"/(id+".json"); }
};

void checkPacket(const json& packet,const std::string& id,bool ok) {
    EXPECT(packet.at("version")==1 && packet.at("request_id")==id);
    EXPECT(!packet.contains("pending_request_id"));
    EXPECT(packet.at("response").at("ok")==ok);
}

std::shared_ptr<Gate> twoCopies(bool fail) {
    auto gate=std::make_shared<Gate>();
    gate->fail=fail;
    auto catalog=Catalog::get();
    catalog->library={std::make_shared<Handle>(Handle{"a|0","a.flac",gate})};
    catalog->playlist={std::make_shared<Handle>(Handle{"b|1","b.flac",gate})};
    return gate;
}

void singleClient() {
    e2e::FixtureDir fixture("client-reply");
    Engine e;
    e.root=fixture.path;
    const auto prior=e.snapshot();
    const std::string id(32,'a');
    json scan={{"version",1},{"op","library_duplicates"},{"id",id}};
    auto gate=twoCopies(false);
    e.submit(scan,false);
    EXPECT(gate->entered.get_future().wait_for(5s)==std::future_status::ready);
    EXPECT(!fs::exists(e.reply(id)) && e.snapshot()==prior);
    gate->release.set_value();
    e.duplicateWork.wait();
    e.poll_library_duplicates();
    auto packet=readjson(e.reply(id));
    checkPacket(packet,id,true);
    EXPECT(packet.at("response").at("total_duplicates")==1 && e.snapshot()==prior);
    fs::remove(e.reply(id)); // bridge.py consumes the first matching packet.
    scan["id"]="theme-scan";
    e.submit(scan,true);
    e.duplicateWork.wait();
    e.poll_library_duplicates();
    EXPECT(e.snapshot().at("response")==packet.at("response"));
    EXPECT(!fs::exists(e.reply(id)));
}

void lockedDestination(bool theme) {
    e2e::FixtureDir fixture("locked-reply");
    Engine e;
    e.root=fixture.path;
    const std::string id(32,'e');
    auto gate=twoCopies(true);
    e.submit({{"version",1},{"op","library_duplicates"},{"id",id}},theme);
    EXPECT(gate->entered.get_future().wait_for(5s)==std::future_status::ready);
    // Deny replacement of the existing theme state, or creation of the CLI
    // writer's temp file. Release the lock only after the first delivery attempt.
    auto file=theme ? e.root/"state.json" : fs::path(e.reply(id).wstring()+L".tmp");
    HANDLE lock=CreateFileW(file.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_ALWAYS,0,nullptr);
    EXPECT(lock!=INVALID_HANDLE_VALUE);
    gate->release.set_value();
    e.duplicateWork.wait();
    e.poll_library_duplicates();
    CloseHandle(lock);
    if (theme) {
        EXPECT(e.changed && readjson(file).at("pending_request_id")==id);
        e.publish();
    } else {
        EXPECT(!fs::exists(e.reply(id)));
        e.pump_clients();
    }
    auto packet=readjson(theme ? file : e.reply(id));
    checkPacket(packet,id,false);
    EXPECT(packet.at("response").at("error")=="fixture scan failed");
    EXPECT(!e.duplicateWork.valid());
}

void overlap(bool themeCover,bool themeScan,bool scanFirst,bool coverOK,bool scanOK,json& replays) {
    e2e::FixtureDir fixture("bridge");
    Engine e;
    e.root=fixture.path;
    auto cover=readjson("cover-request.json");
    const auto image=fixture.path/"image.png";
    e2e::write(image,"\x89PNG\r\n\x1a\n");
    cover.update({{"browse",false},{"image_path",image.string()}});
    if (!themeCover) cover["id"]=std::string(32,'a');
    const auto coverId=cover.at("id").get<std::string>();
    // Include equal IDs across the two transports to catch ID-only ownership.
    const auto scanId=(!themeCover && themeScan) ? coverId : std::string(32,'b');
    json scan={{"version",1},{"op","library_duplicates"},{"id",scanId}};
    auto gate=twoCopies(!scanOK);
    e.coverAbort=!coverOK;
    e.submit(cover,themeCover);
    if (themeCover) EXPECT(e.snapshot().at("pending_request_id")==coverId);
    else EXPECT(!fs::exists(e.reply(coverId)));
    e.submit(scan,themeScan);
    EXPECT(gate->entered.get_future().wait_for(5s)==std::future_status::ready);

    // Reject new busy requests without taking ownership. A repeated command file
    // for the same pending request must wait for the original result.
    for (auto busy : {scan,cover}) {
        auto original=busy;
        if ((busy==scan && !themeScan) || (busy==cover && !themeCover)) e.submit(original,false);
        std::string busyId(32,busy==scan ? 'c' : 'd');
        busy["id"]=busyId;
        e.submit(busy,false);
        auto packet=readjson(e.reply(busyId));
        checkPacket(packet,busyId,false);
        EXPECT(!packet.at("response").at("error").get<std::string>().empty());
    }

    bool scanDone=false,coverDone=false;
    json states=json::array();
    auto inspect=[&] {
        const auto snap=e.snapshot();
        states.push_back(snap);
        if (!themeScan && !themeCover) {
            EXPECT(snap.at("request_id")=="previous-theme" && snap.at("response").at("sentinel")==1);
            EXPECT(e.error=="theme diagnostic");
        }
        for (bool isScan : {false,true}) {
            const bool isTheme=isScan ? themeScan : themeCover;
            const auto& id=isScan ? scanId : coverId;
            if (isTheme && e.lastRequest!=id) continue; // superseded single-flight theme request
            const bool done=isScan ? scanDone : coverDone;
            if (!done) {
                if (isTheme) EXPECT(snap.at("request_id")=="" && snap.at("pending_request_id")==id);
                else EXPECT(!fs::exists(e.reply(id)));
                continue;
            }
            const auto packet=isTheme ? readjson(e.root/"state.json") : readjson(e.reply(id));
            const bool ok=isScan ? scanOK : coverOK;
            checkPacket(packet,id,ok);
            const auto& result=packet.at("response");
            if (!ok) EXPECT(result.at("error")==(isScan ? "fixture scan failed" : "fixture cover failed"));
            else if (isScan) {
                EXPECT(result.at("total_groups")==1 && result.at("total_duplicates")==1);
                const auto& groups=result.at("groups");
                EXPECT(groups.size()==1 && groups[0].at("title")=="Track" && groups[0].at("artist")=="Artist");
                const auto& items=groups[0].at("items");
                EXPECT(items.size()==2 && items[0].at("track_id")=="a|0" && items[0].at("play_count")==1);
                EXPECT(items[1].at("track_id")=="b|1" && items[1].at("duration")==180);
            } else EXPECT(result.at("updated_track_id")==cover.at("track_id") && result.at("audio_committed")==true);
            if (isTheme) EXPECT(snap==packet);
        }
    };
    inspect();
    for (bool finishScan : {scanFirst,!scanFirst}) {
        if (finishScan) {
            gate->release.set_value();
            EXPECT(e.duplicateWork.wait_for(5s)==std::future_status::ready);
            e.poll_library_duplicates();
            scanDone=true;
        } else {
            std::async(std::launch::async,std::ref(e.metadata->job)).get();
            e.pump_cover_edit();
            coverDone=true;
        }
        // A timer or menu may dispatch a synchronous internal command between
        // completions. Its result must never become the latest theme reply.
        e.dispatch({{"version",1},{"op","state"}});
        inspect();
    }
    if (themeCover && !themeScan) replays.push_back({{"id",coverId},{"coverOK",coverOK},{"states",states}});
}

void tagWrite(bool theme) {
    e2e::FixtureDir fixture("tag-write");
    Engine e;
    e.root=fixture.path;
    const std::string id(32,'f');
    json req={{"version",1},{"op","update_tags"},{"id",id},{"track_id","song.flac|0"},
        {"tags",{{"title"," New "},{"genre",""},{"album_artist","Artist"}}}};
    e.submit(req,theme);
    if (theme) EXPECT(e.response.at("pending")==true && e.snapshot().at("request_id")==id);
    else EXPECT(!fs::exists(e.reply(id)) && e.tagEdit.is_null());
    auto io=metadb_io_v2::get();
    EXPECT(!io->filter);
    std::async(std::launch::async,std::exchange(fb2k::preparation,{})).get();
    fb2k::drainMain();
    EXPECT(bool(io->filter));
    if (!theme) EXPECT(!fs::exists(e.reply(id)));
    file_info info{{{"TITLE","Old"},{"GENRE","Old genre"},{"COMPOSER","Other writer"},{"REPLAYGAIN_TRACK_GAIN","-2 dB"}}};
    std::async(std::launch::async,[&]{ EXPECT(io->filter->apply_filter({},0,info)); }).get();
    EXPECT(info.fields.at("TITLE")=="New" && info.fields.at("ALBUM ARTIST")=="Artist" && !info.fields.count("GENRE"));
    EXPECT(info.fields.at("COMPOSER")=="Other writer" && info.fields.at("REPLAYGAIN_TRACK_GAIN")=="-2 dB");
    io->filter.reset();
    std::exchange(io->notify,{})(metadb_io::update_info_success);
    fb2k::drainMain();
    auto result=theme ? e.tagEdit : readjson(e.reply(id)).at("response");
    EXPECT(result.at("ok")==true && result.at("updated_track_id")=="song.flac|0" && result.at("id")==id);
}

int main(int argc,char** argv) {
    std::vector<std::string> names;
    std::vector<e2e::Case> cases;
    json replays=json::array();
    names.reserve(32);
    cases.push_back({3,"F7 blocked single CLI scan matches the full theme result",singleClient});
    cases.push_back({3,"F7 locked CLI reply retries completed payload",[]{lockedDestination(false);}});
    cases.push_back({3,"F7 locked theme state retries completed payload",[]{lockedDestination(true);}});
    for (bool themeCover : {false,true}) for (bool themeScan : {false,true})
    for (bool scanFirst : {false,true}) for (bool coverOK : {false,true}) for (bool scanOK : {false,true}) {
        names.emplace_back(std::string("F7/F9 cover ")+(themeCover?"theme ":"file ")+(coverOK?"ok, ":"error, ")+
            "scan "+(themeScan?"theme ":"file ")+(scanOK?"ok, ":"error, ")+(scanFirst?"scan first":"cover first"));
        cases.push_back({3,names.back().c_str(),[=,&replays]{overlap(themeCover,themeScan,scanFirst,coverOK,scanOK,replays);}});
    }
    cases.push_back({3,"F9 uncached CLI tag writer preserves unedited fields",[]{tagWrite(false);}});
    cases.push_back({3,"F9 uncached theme tag writer preserves two-stage acknowledgement",[]{tagWrite(true);}});
    int status=e2e::run(cases,argc,argv);
    if (!status && !replays.empty()) writejson("cover-replay.json",replays);
    return status;
}
