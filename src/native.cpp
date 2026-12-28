#include <foobar2000/SDK/foobar2000.h>
#include <mutex>
#include "core.hpp"
#include "scanner.hpp"
#include "lyrics_host.hpp"
#include "desktop_lyrics.hpp"
#include "menu_bridge.hpp"
#include "settings.hpp"
#include "recycle.hpp"
#include "metadata_worker.hpp"
#include "hover_focus.hpp"
#include "reader.hpp"
#include "version.hpp"
#include "updater.hpp"
#include "native_dialogs.hpp"
#include "integration_switch.hpp"
#include "personal_store.hpp"
#include "listening_stats.hpp"
#include "stats_analytics.hpp"
#include "tag_cover_editor.hpp"
#include "dsp_panel.hpp"
#include "backup_manager.hpp"
#include "mini_player.hpp"
#include "async_writer.hpp"
#include "hotkeys.hpp"
#include "autoplaylist_folder.hpp"
#include "web_frontend.hpp"
#include <pfc/base64.h>
#include <cstdio>
#include <ctime>
#include <fstream>
#include <map>
#include <set>
#include <unordered_set>
#include <deque>
#include <chrono>
#include <random>
#include <filesystem>
#include <optional>
#include <future>
#include <shlobj.h>

DECLARE_COMPONENT_VERSION("Smart Shuffle · 二维随机偏好",SS_VERSION,"本地随机偏好：每轮全覆盖，听歌频率与音频风格二维调节。\n源码随本机安装包提供。")
VALIDATE_COMPONENT_FILENAME("foo_smartshuffle.dll")

namespace {
using json=nlohmann::json;
namespace fs=std::filesystem;
namespace dl=native_ss::desktop_lyrics;
using Clock=std::chrono::steady_clock;
unsigned privateFontCount=0;
constexpr auto Managed="__smartshuffle__";
constexpr auto Library="__smartshuffle_library__";
constexpr auto Artist="__smartshuffle_artist__";
constexpr auto Album="__smartshuffle_album__";
constexpr auto Radio="__smartshuffle_radio__";
constexpr auto SmartCollection="__smartshuffle_smart__";
bool temporary_source_name(const pfc::string8& name){return name=="__verdant_np__"||name==Library||name==Artist||name==Album||name==Radio||name==SmartCollection;}
std::wstring wide(const std::string& s){if(s.empty())return {};int n=MultiByteToWideChar(CP_UTF8,0,s.data(),int(s.size()),nullptr,0);std::wstring r(n,0);MultiByteToWideChar(CP_UTF8,0,s.data(),int(s.size()),r.data(),n);return r;}
std::string narrow(const std::wstring& s){if(s.empty())return {};int n=WideCharToMultiByte(CP_UTF8,0,s.data(),int(s.size()),nullptr,0,nullptr,nullptr);std::string r(n,0);WideCharToMultiByte(CP_UTF8,0,s.data(),int(s.size()),r.data(),n,nullptr,nullptr);return r;}
fs::path local_path(const char* s){
    wchar_t exe[MAX_PATH*4]{};GetModuleFileNameW(nullptr,exe,MAX_PATH*4);const auto base=fs::path(exe).parent_path();
    std::string text=s;if(text.rfind("file-relative://",0)==0)return (base/fs::path(wide(text.substr(16)))).lexically_normal();
    pfc::string8 out;fs::path path;if(filesystem::g_get_native_path(s,out))path=fs::path(wide(out.c_str()));else path=fs::path(wide(s));
    return path.is_relative()?(base/path).lexically_normal():path;
}
void load_private_fonts(){
    try{
    if(native_ss::integration_original())return;
    auto folder=local_path(core_api::get_profile_path())/L"smartshuffle"/L"fonts";
    wchar_t module[32768]{};GetModuleFileNameW(core_api::get_my_instance(),module,32768);
    auto component=fs::path(module).parent_path()/L"fonts";
    for(auto name:{L"Inter-Regular.ttf",L"Inter-Medium.ttf",L"Inter-SemiBold.ttf"}){
        auto path=folder/name;if(!fs::exists(path))path=component/name;
        if(fs::exists(path))privateFontCount+=AddFontResourceExW(path.c_str(),FR_PRIVATE,nullptr);
    }
    }catch(...){/* Missing font resources use Windows font fallback. */}
}
FB2K_ON_INIT_STAGE(load_private_fonts,init_stages::before_config_read);
std::string idof(const metadb_handle_ptr& h){return std::string(h->get_path())+"|"+std::to_string(h->get_subsong_index());}
std::string guidstr(GUID g){wchar_t b[40]{};StringFromGUID2(g,b,40);return narrow(b);}
GUID parseguid(const std::string& s){GUID g{};CLSIDFromString(wide(s).c_str(),&g);return g;}
#include "playlist_edit.hpp"
bool created_during_this_process(const fs::path& p){FILETIME created,exited,kernel,user;WIN32_FILE_ATTRIBUTE_DATA data{};return GetProcessTimes(GetCurrentProcess(),&created,&exited,&kernel,&user)&&GetFileAttributesExW(p.c_str(),GetFileExInfoStandard,&data)&&CompareFileTime(&data.ftLastWriteTime,&created)>=0;}
json readjson(const fs::path& p,bool required=false){
    std::ifstream f(p,std::ios::binary);
    if(!f){
        if(required)throw std::runtime_error("无法读取 "+native_ss::backup::utf8(p));
        return json::object();
    }
    std::string s((std::istreambuf_iterator<char>(f)),{});
    if(s.rfind("\xEF\xBB\xBF",0)==0)s.erase(0,3);
    return json::parse(s);
}
void writejson(const fs::path& p,const json& j){
    native_ss::io::write_atomic_bytes(p,j.dump(-1,' ',false,json::error_handler_t::replace));
}
#include "localization.hpp"
int64_t epoch(){return std::chrono::duration_cast<std::chrono::seconds>(std::chrono::system_clock::now().time_since_epoch()).count();}
struct FingerprintCacheEntry {
    uint64_t size = 0;
    uint64_t mtime = 0;
    bool isCue = false;
    std::string fp;
    std::vector<std::pair<std::string, fs::path>> cueFiles;
};
bool stat_file(const fs::path& f, uint64_t& outSize, uint64_t& outMtime) {
    WIN32_FILE_ATTRIBUTE_DATA data{};
    if (!GetFileAttributesExW(f.c_str(), GetFileExInfoStandard, &data)) return false;
    ULARGE_INTEGER sz{}, mt{};
    sz.LowPart = data.nFileSizeLow; sz.HighPart = data.nFileSizeHigh;
    mt.LowPart = data.ftLastWriteTime.dwLowDateTime; mt.HighPart = data.ftLastWriteTime.dwHighDateTime;
    outSize = sz.QuadPart; outMtime = mt.QuadPart;
    return true;
}
std::unordered_map<std::string, FingerprintCacheEntry>& fp_cache() {
    static std::unordered_map<std::string, FingerprintCacheEntry> instance;
    return instance;
}
std::string fingerprint(const metadb_handle_ptr& h){try{
    const auto id = idof(h);
    const auto p = local_path(h->get_path());
    uint64_t fsize = 0, fmtime = 0;
    if (!stat_file(p, fsize, fmtime)) return {};
    auto& table = fp_cache();
    if (table.size() > 100000) table.clear();
    auto it = table.find(id);
    if (it != table.end() && it->second.size == fsize && it->second.mtime == fmtime) {
        if (!it->second.isCue) return it->second.fp;
        std::string result = it->second.fp;
        for (const auto& [name, file] : it->second.cueFiles) {
            uint64_t cs = 0, cm = 0;
            if (stat_file(file, cs, cm))
                result += "|" + name + "|" + std::to_string(cs) + "|" + std::to_string(cm);
        }
        return result;
    }
    auto stamp = [](const fs::path& f) {
        return std::to_string(fs::file_size(f)) + "|" + std::to_string(fs::last_write_time(f).time_since_epoch().count());
    };
    const auto baseFp = id + "|" + stamp(p) + "|v1";
    auto ext = p.extension().wstring();
    for (auto& c : ext) c = towlower(c);
    FingerprintCacheEntry entry;
    entry.size = fsize;
    entry.mtime = fmtime;
    entry.isCue = (ext == L".cue");
    entry.fp = baseFp;
    std::string result = baseFp;
    if (entry.isCue) {
        std::ifstream cue(p); std::string line;
        while (std::getline(cue, line)) {
            auto first = line.find_first_not_of(" \t"); if (first == std::string::npos) continue;
            auto prefix = line.substr(first, 4);
            for (auto& c : prefix) c = char(toupper(static_cast<unsigned char>(c)));
            if (prefix != "FILE") continue;
            auto a = line.find('"', first + 4), b = a == std::string::npos ? a : line.find('"', a + 1);
            if (a == std::string::npos || b == std::string::npos) continue;
            auto name = line.substr(a + 1, b - a - 1);
            auto file = p.parent_path() / wide(name);
            entry.cueFiles.emplace_back(name, file);
            uint64_t cs = 0, cm = 0;
            if (stat_file(file, cs, cm))
                result += "|" + name + "|" + std::to_string(cs) + "|" + std::to_string(cm);
        }
    }
    table[id] = std::move(entry);
    return result;
}catch(...){return {};}}
uint64_t seed(){static std::mt19937_64 r(std::random_device{}());return r();}

const char* const shortcutLabels[] = {"智能随机：播放","智能随机：播放／暂停","智能随机：下一首","智能随机：上一首",
    "收藏／取消收藏当前曲目","加入／移出稍后听","切换整轮／自由偏好"};
json shortcut_list();
json export_profile_backup(const fs::path& root,const fs::path& path,int64_t now){
    namespace backup=native_ss::backup;
    if(_wcsicmp(path.extension().c_str(),L".ssbak")!=0||!fs::exists(path))
        return backup::export_backup(root,path,now);
    // M3 permits replacement of .json and .ssbackup. Replace an existing .ssbak
    // only when it contains a Smart Shuffle bundle with an intact checksum.
    backup::check_target(path);
    auto existing=backup::parse(backup::read_bytes(path,backup::bundle_limit),98);
    const auto digest=existing.at("sha256").get<std::string>();
    existing.erase("sha256");
    backup::require(existing.at("format")=="smartshuffle-backup"&&existing.at("version")==1&&
        digest==backup::sha256(existing.dump()),"无法替换其他文件或损坏的备份");
    backup::Scratch stage(fs::absolute(path).parent_path());
    const auto temp=stage.path/L"portable.json";
    // Staging in the same parent preserves the exporter's profile ancestry check.
    auto reply=backup::export_backup(root,temp,now);
    reply["path"]=backup::utf8(path);
    backup::check_target(path);
    backup::replace(temp,path);
    return reply;
}
std::optional<fs::path> backup_dialog(bool exporting){
    std::vector<wchar_t> name(32768);
    if(exporting)wcscpy_s(name.data(),name.size(),L"smartshuffle-backup.ssbak");
    OPENFILENAMEW dialog{sizeof(dialog)};
    dialog.hwndOwner=core_api::get_main_window();
    dialog.lpstrFile=name.data();dialog.nMaxFile=DWORD(name.size());
    dialog.lpstrFilter=L"Smart Shuffle 备份 (*.ssbak;*.json)\0*.ssbak;*.json\0\0";
    dialog.lpstrDefExt=L"ssbak";
    dialog.Flags=OFN_PATHMUSTEXIST|OFN_NOCHANGEDIR|OFN_HIDEREADONLY|(exporting?OFN_OVERWRITEPROMPT:OFN_FILEMUSTEXIST);
    if(exporting?GetSaveFileNameW(&dialog):GetOpenFileNameW(&dialog))return fs::path(name.data());
    if(auto e=CommDlgExtendedError())throw std::system_error(e,std::system_category(),"选择备份文件失败");
    return std::nullopt;
}
struct NewTrack {metadb_handle_ptr handle;std::string playlist;size_t index=~size_t(0);bool queued=false,historyReplay=false;play_control::t_track_command command=play_control::track_command_default;};
struct Preview {
    uint64_t seed=0,revision=0;
    std::string token,source;
    ss::Point point;
    std::vector<std::string> order;
    size_t total=0;
    bool full=true,includeQueue=false;
    // Keep occurrence indices, not just track IDs. A user can queue a song twice.
    std::vector<std::string> queueBefore;
    std::vector<size_t> queueOrder;
    json queueRows=json::array();
};
struct ApplyResult {std::string token;std::vector<std::string> order;};
class Engine:public play_callback_impl_base,public playlist_callback_impl_base {
public:
    fs::path root;
    native_ss::io::AsyncWriter asyncWriter;
    ss::PersonalStore personal;
    native_ss::mini_player::Controller miniPlayer;
    native_ss::hotkeys::Config hotkeyConfig=native_ss::hotkeys::default_config();
    native_ss::hotkeys::GlobalHotkeys globalHotkeys;
    dl::Config desktopLyricsConfig;
    std::unique_ptr<dl::DesktopLyricsWindow> desktopLyrics;
    HANDLE lyricsWatch=INVALID_HANDLE_VALUE;
    struct LyricsTrack {
        fs::path audio;
        std::string artist,title;
        std::vector<std::string> embedded;
        metadb_handle_ptr fullMetadata;
        int64_t durationMs=0;
    };
    metadb_handle_ptr lyricsTrack;
    std::future<dl::LyricsDocument> lyricsLookup;
    struct LyricExtra {
        dl::LyricsDocument doc;
        std::string id, status;
        bool instrumental=false,cached=false;
        std::vector<std::pair<int64_t,int64_t>> boundaries;
        json versions=json::array(),report=json::object();
        std::string selected;
    };
    json lyricVersions=json::array(),lyricSearch=json::object();
    std::string lyricSelected;
    bool lyricCached=false,refreshVersions=false;
    std::optional<LyricExtra> lyricUpgrade;
    int64_t upgradeAt=0;
    Clock::time_point upgradeDeadline{};
    std::future<LyricExtra> lyricExtra;
    std::shared_ptr<abort_callback_impl> extraAbort;
    LyricExtra prefetched;
    std::string prefetchId,alignmentStatus;
    uint64_t extraGeneration=0,extraRevision=0;
    bool extraIsNext=false,extraIsAI=false,onlineAttempted=false,alignmentAttempted=false;
    Clock::time_point nextLyricProbe{};
    std::future<uint32_t> lyricsCoverWork;
    album_art_data::ptr lyricsCover;
    uint64_t lyricsCoverGeneration = 0;
    std::shared_ptr<abort_callback_impl> lyricsAbort;
    uint64_t lyricsGeneration=0,lookupGeneration=0;
    uint64_t lyricsRevision=0;
    Clock::time_point lyricsSearchUntil{};
    bool lyricsLookupPending=false,lyricsSeeked=false;
    bool lyricsSearchRequested=false, lyricsInstrumental=false;
    nlohmann::json lyricChoices=nlohmann::json::object();
    std::string lyricChoice;
    nlohmann::json lyricsPolicies=nlohmann::json::object();
    std::string lyricsPolicy="auto";
    nlohmann::json lyricsOffsets=nlohmann::json::object();
    int lyricsOffsetMs=0;
    std::optional<Clock::time_point> lyricsUpgradeSince;
    std::string esLyricStatus;
    std::optional<Clock::time_point> lyricsSearchRetry;
    std::optional<Clock::time_point> lyricsMissingSince;
    std::optional<int64_t> lyricsSeekPosition;
    Clock::time_point nextWatchAttempt{},lyricsLookupDue{};
    uint64_t hotkeyNoticeSeq=0;
    json hotkeyNotice=nullptr;
    std::shared_ptr<std::atomic_bool> alive=std::make_shared<std::atomic_bool>(true);
    json tagEdit=nullptr;
    std::string lastBackupAt,lastBackupPath,lastRestoreAt;
    bool profileBlocked=false,storeReady=true,dispatchBusy=false;
    json backup_status() const {
        return {{"last_backup_at",lastBackupAt},{"last_backup_path",lastBackupPath},{"last_restore_at",lastRestoreAt}};
    }
    void load_store(const json& j,bool loadBackupStatus=true){
        if(j.value("version",1)!=1)throw std::runtime_error("未知的设置版本");
        temporarySources=j.value("temporary_sources",decltype(temporarySources){});
        lifetime=j.value("lifetime",decltype(lifetime){});
        roundAudio=j.value("round_audio",decltype(roundAudio){});
        enabled=j.value("enabled",true);
        shuffleStrategy=j.value("shuffle_strategy",std::string("round"))=="free"?"free":"round";
        source=j.value("source",std::string{});
        returnSource=j.value("return_source",std::string{});
        returnSourceName=j.value("return_source_name",std::string{});
        rounds=j.value("rounds",decltype(rounds){});
        recent=j.value("recent",decltype(recent){});
        scanPaused=j.value("scanPaused",false);
        const auto signals=j.find("preference_signals");
        auto signal_enabled=[&](const char* name){
            if(signals==j.end()||!signals->is_object())return true;
            const auto field=signals->find(name);
            return field==signals->end()||!field->is_boolean()||field->get<bool>();
        };
        sigFavorites=signal_enabled("favorites");
        sigListening=signal_enabled("listening");
        themeAppearance=j.value("appearance",std::string("light"))=="dark"?"dark":"light";
        uiLayoutReset=j.value("layout_reset",uint64_t(0));
        hotkeyConfig=native_ss::hotkeys::load_config(j);
        lyricsOffsets=nlohmann::json::object();
        if(j.contains("lyrics_offsets")&&j.at("lyrics_offsets").is_object())
            for(const auto& [id,ms]:j.at("lyrics_offsets").items())
                if(ms.is_number_integer()&&ms>=-10000&&ms<=10000)lyricsOffsets[id]=ms;
        lyricChoices=nlohmann::json::object();
        if(j.contains("lyric_choices")&&j.at("lyric_choices").is_object())
            for(const auto& [id,v]:j.at("lyric_choices").items())
                if(v.is_string()&&v.get_ref<const std::string&>().size()<=24)lyricChoices[id]=v;
        lyricsPolicies=nlohmann::json::object();
        if(j.contains("lyrics_policies")&&j.at("lyrics_policies").is_object())
            for(const auto& [id,policy]:j.at("lyrics_policies").items())
                if(policy=="instrumental"||policy=="hide"||policy=="vocal")lyricsPolicies[id]=policy;
        desktopLyricsConfig=dl::load_config(j.value("desktop_lyrics",json::object()));
        if(!loadBackupStatus)return; // A restore keeps the local export timestamp and destination.
        const auto backup=j.find("backup");
        auto status=[&](const char* key)->std::string{
            if(backup!=j.end()&&backup->is_object()){
                const auto field=backup->find(key);
                if(field!=backup->end()&&field->is_string())return field->get<std::string>();
            }
            return {};
        };
        lastBackupAt=status("last_backup_at");lastBackupPath=status("last_backup_path");lastRestoreAt=status("last_restore_at");
    }
    bool personalReady=true,personalDirty=false,personalHistory=false,personalAwaitingStart=false;
    std::string personalError;
    std::future<void> personalWrite;
    Clock::time_point personalCheckpoint=Clock::now(),personalRetryAfter=Clock::time_point::min();
    bool storeDirty=false;
    Clock::time_point storeDirtySince=Clock::now(),storeRetryAfter=Clock::time_point::min();
    HANDLE rootWatch=INVALID_HANDLE_VALUE,commandsWatch=INVALID_HANDLE_VALUE;
    uint64_t lastRequestSize=~uint64_t(0),lastRequestMtime=~uint64_t(0);
    Clock::time_point lastRequestFallback=Clock::now(),lastClientsFallback=Clock::now();

    bool enabled=true,scanPaused=false,changed=true,dirty=false,quitting=false,inside=false;
    bool sigFavorites=true,sigListening=true;
    uint64_t revision=1,uiOpen=0,scanRevision=0,uiLayoutReset=0;
    std::string source,lastRequest,error,nowId,shuffleStrategy="round";
    std::string radioSeedId,radioSeedTitle,radioSeedArtist;
    std::string smartCollectionId,smartCollectionTitle;
    std::string returnSource,returnSourceName;
    std::map<std::string,ss::Round> rounds;
    std::set<std::string> temporarySources;
    std::map<std::string,std::vector<int64_t>> recent;
    json cache=json::object(),response=json::object();
    bool featuresDirty=false;
    Clock::time_point lastFeaturesFlush=Clock::now();
    std::string lastStatePayload;
    std::vector<ss::Track> tracks;
    std::unordered_map<std::string,size_t> trackIndex;
    std::vector<std::string> trackFingerprints;
    size_t scanCompleted=0,scanFailed=0,stateQueueLimit=50;
    std::map<std::string,metadb_handle_ptr> handles;
    std::optional<Preview> preview;
    std::future<Preview> previewWork;bool previewDirty=false,autoApply=false;
    std::future<ApplyResult> applyWork;
    std::future<json> duplicateWork;
    struct ReplyTarget {
        std::string id;
        fs::path replyFile; // Empty for the shared theme state.json channel.
        uint64_t webSession=0, webId=0;
        bool operator==(const ReplyTarget&) const = default;
    };
    std::optional<ReplyTarget> duplicateRequest,coverRequest,tagRequest,applyRequest,statsRequest,playlistQueueRequest;
    titleformat_object::ptr playCountScript;
    std::map<fs::path,json> readyReplies;
    struct SeekTarget {std::string id;double seconds;Clock::time_point expires;};
    std::optional<SeekTarget> pendingSeek;
    json lastTrack=nullptr;
    bool resumeReady=false;
    play_control::t_track_command startCommand=play_control::track_command_default;
    std::map<std::string,double> lifetime;double countAtStart=0;
    std::map<std::string,bool> roundAudio;
    bool accountingPlaying=false,accountingPaused=false;
    std::unique_ptr<native_ss::Scanner> scanner;
    std::unique_ptr<native_ss::LyricsHost> lyrics;
    abort_callback_impl coverAbort;
    std::unique_ptr<native_ss::MetadataWorker> metadata;json metadataState=json::object();
    std::future<json> coverWork;
    std::unique_ptr<LocalLabels> localLabels;
    HoverFocus hoverFocus;
    native_ss::reader::Host reader;
    json readerAction=nullptr;
    std::unique_ptr<native_ss::Updater> updater;
    std::string edition="core";bool updateNotified=false;
    std::string themeVersion;
    std::string themeAppearance="light";
    std::string themeRenderedAppearance;
    uint64_t themeWindow=0;
    bool themeUIWizard=false,themeChromeReady=false,nativeAppearanceSynced=false;
    json themeLayout=json::object();
    native_ss::MenuBridge nativeMenus;
    native_ss::RecycleManager recycle;
    std::optional<size_t> pendingMode;
    std::optional<t_playback_queue_item> nativeBridge;
    std::string nativeBridgeSource;
    // A loose queue handle has no reliable playlist position. Keep the last
    // source position separately, including duplicate occurrences.
    struct SourceCursor {std::string guid,id;size_t item=~size_t(0);};
    SourceCursor nativeCursor,returnCursor;
    bool playingRequest=false;
    std::string continuingSource;
    size_t native_position(const metadb_handle_list& list){
        const auto& id=resumeReady?lastTrack.at("id").get_ref<const std::string&>():
            (playingRequest&&nativeCursor.guid==source?nativeCursor.id:nowId);
        if(!resumeReady){
            size_t pi=~size_t(0),item=~size_t(0);
            auto pm=playlist_manager_v5::get();
            metadb_handle_ptr current;
            if(pm->get_playing_item_location(&pi,&item)&&pi==index_of_source()&&item<list.get_count()&&
               playback_control::get()->get_now_playing(current)&&current==list[item]&&
               (!playingRequest||nativeCursor.guid!=source||nativeCursor.id==idof(current))){
                nativeCursor={source,idof(current),item};
                return item;
            }
        }
        if(resumeReady&&lastTrack.value("playlist",std::string{})==source){
            const auto saved=lastTrack.value("item",~size_t(0));
            if(saved<list.get_count()&&idof(list[saved])==id)return saved;
        }
        if(nativeCursor.guid==source&&nativeCursor.item<list.get_count()&&idof(list[nativeCursor.item])==id)return nativeCursor.item;
        for(size_t i=0;i<list.get_count();++i)if(idof(list[i])==id)return i;
        return ~size_t(0);
    }
    // The status snapshot and paged queue must agree, including duplicate playlist rows.
    size_t native_queue_page(json& items,size_t offset,size_t limit){
        const auto pm=playlist_manager::get();
        const size_t pi=index_of_source();
        if(pi>=pm->get_playlist_count())return 0;
        metadb_handle_list list;pm->playlist_get_all_items(pi,list);
        const size_t count=list.get_count();
        if(!count)return 0;
        const size_t at=native_position(list);
        const auto order=pm->playback_order_get_active();
        const size_t first=at>=count?0:(order==2?at:at+1);
        const size_t total=order==2?1:(order==1?count:count-first);
        for(size_t k=offset;k<total&&items.size()<limit;++k){
            const size_t i=(first+k)%count;
            auto row=track_json(idof(list[i]));
            row["playlist"]=pi;row["item"]=i;
            items.push_back(std::move(row));
        }
        return total;
    }
    void continue_native_source(){
        if(enabled||continuingSource.empty()||continuingSource!=source)return;
        auto pm=playlist_manager::get();const auto pi=index_of_source();
        if(pi>=pm->get_playlist_count()||pm->queue_get_count())return;
        metadb_handle_list list;pm->playlist_get_all_items(pi,list);
        if(!list.get_count()){continuingSource.clear();return;}
        const auto at=native_position(list);const auto order=pm->playback_order_get_active();
        size_t next=at==~size_t(0)?0:(order==2?at:at+1);
        if(next==list.get_count()&&order==1)next=0;
        pm->set_playing_playlist(pi);
        if(next<list.get_count()&&order<=2){
            t_playback_queue_item bridge{};bridge.m_playlist=pi;bridge.m_item=next;
            bridge.m_handle=list[next];nativeBridge=bridge;nativeBridgeSource=source;
            pm->queue_add_item_playlist(pi,next);
        }else continuingSource.clear();
    }
    std::deque<NewTrack> events;
    std::vector<metadb_handle_ptr> played;
    size_t playedCursor=0;
    std::optional<size_t> historyTarget;
    Clock::time_point historyDeadline;
    std::set<std::string> externalQueue,queuedStarts;
    bool appendingPlaylists=false;
    // foobar2000 accepts 256 pending entries. Only the Engine owns the continuation.
    static constexpr size_t queueWindow=256;
    std::deque<metadb_handle_ptr> queueTail;
    std::vector<std::pair<std::string,bool>> queueSnapshot;
    bool queueFixScheduled=false;
    bool ended=false,statsCounted=false;
    bool managedContext=false,managedRequested=false,eofManaged=false;
    bool trackStarting=false,rebuildDeferred=false;
    Clock::time_point trackStartingSince=Clock::now();
    bool transition_active() const {
        return trackStarting && (Clock::now()-trackStartingSince)<std::chrono::seconds(5);
    }
    uint64_t eofRevision=0,eofRound=0;
    std::string eofSource;
    std::vector<std::string> eofRemaining;
    double listened=0,duration=0;
    Clock::time_point clock=Clock::now(),lastScan=Clock::now()-std::chrono::seconds(30),lastPublish=Clock::now();
    Engine():play_callback_impl_base(flag_on_playback_starting|flag_on_playback_new_track|flag_on_playback_stop|flag_on_playback_seek|flag_on_playback_pause),playlist_callback_impl_base(playlist_callback::flag_on_items_added|playlist_callback::flag_on_items_removed|playlist_callback::flag_on_items_reordered|playlist_callback::flag_on_playlist_renamed|playlist_callback::flag_on_playlists_removed|playlist_callback::flag_on_playback_order_changed){
        root=local_path(core_api::get_profile_path())/L"smartshuffle";
        fs::create_directories(root);
        fs::create_directories(root/L"commands");
        fs::create_directories(root/L"replies");
        rootWatch=FindFirstChangeNotificationW(root.c_str(),FALSE,FILE_NOTIFY_CHANGE_FILE_NAME|FILE_NOTIFY_CHANGE_LAST_WRITE|FILE_NOTIFY_CHANGE_SIZE);
        commandsWatch=FindFirstChangeNotificationW((root/L"commands").c_str(),FALSE,FILE_NOTIFY_CHANGE_FILE_NAME|FILE_NOTIFY_CHANGE_LAST_WRITE);
        // A failed rollback aborts construction before any profile writes are queued.
        native_ss::backup::recover_interrupted_restore(root);
        try{if(fs::exists(root/L"store.json"))load_store(readjson(root/L"store.json",true));}
        catch(const std::exception& e){storeReady=false;error=std::string("恢复轮次失败，已保留原文件：")+e.what();}
        try{auto j=readjson(root/L"features.json");if(j.is_object())cache=std::move(j);}catch(...){error="音频特征缓存无法读取，将重新分析";}
        lyrics=std::make_unique<native_ss::LyricsHost>();
        dl::Callbacks lyricsCallbacks;
        lyricsCallbacks.on_transport=[this](const std::string& command){
            using native_ss::Transport;
            if(command=="previous"||command=="prev")transport(Transport::previous);
            else if(command=="play_pause")transport(Transport::play_pause);
            else if(command=="next")transport(Transport::next);
            changed=true;publish();
        };
        lyricsCallbacks.on_config_changed=[this](const dl::Config& config){
            apply_desktop_lyrics_config(config);
            publish();
        };
        lyricsCallbacks.on_close_requested=[this]{
            dispatch({{"version",1},{"op","desktop_lyrics"},{"enabled",false}});
            publish();
        };
        desktopLyrics=std::make_unique<dl::DesktopLyricsWindow>(std::move(lyricsCallbacks),core_api::get_main_window());
        desktopLyrics->apply_config(desktopLyricsConfig);

        metadata=std::make_unique<native_ss::MetadataWorker>(root);
        auto hasTheme=fs::exists(root.parent_path()/L"verdant"/L"main.js");
        try{edition=native_ss::installation_edition(readjson(root/L"installation.json"),hasTheme);}catch(...){edition=hasTheme?"full":"core";}
        if(edition!="full")edition="core";
        personalHistory=edition=="full"&&native_ss::listening_stats_enabled();
        try{if(fs::exists(root/L"personal.json")){personal.load(readjson(root/L"personal.json",true),epoch());personalDirty=true;}}
        catch(const std::exception& e){personalReady=false;personalError=std::string("个人音乐记录无法读取，已保留原文件：")+e.what();}

        lyrics->set_light(themeAppearance=="light");
        if(edition=="full"){
            native_ss::set_settings_dark_mode(themeAppearance=="dark");
            localLabels=std::make_unique<LocalLabels>(root.parent_path()/L"verdant"/L"locale"/L"zh-CN.json");
        }
        wchar_t componentFile[32768]{};GetModuleFileNameW(core_api::get_my_instance(),componentFile,32768);
        updater=std::make_unique<native_ss::Updater>(root,SS_VERSION,edition,fs::path(componentFile).parent_path()/L"update-helper");
        native_ss::set_dialog_handlers([this](json req){auto result=dispatch(req);changed=true;publish();return result;},[this]{return dialog_state();});
        scanner=std::make_unique<native_ss::Scanner>(root);scanner->pause(scanPaused);
        if(!fs::exists(root/L"request.json"))lastRequest.clear();else try{auto pending=readjson(root/L"request.json");if(!created_during_this_process(root/L"request.json"))lastRequest=pending.value("id",std::string{});}catch(...){}
        restore_session();
        if(index_of_source()==~size_t(0))source.clear();
        if(source.empty())select_fallback_source();else refresh();
        metadb_handle_ptr h;if(playback_control::get()->get_now_playing(h)){on_playback_new_track(h);accountingPaused=playback_control::get()->is_paused();}

        native_ss::set_layout_reset_handler([this]{++uiLayoutReset;save(true);changed=true;publish();});
        native_ss::set_personal_library_handler([this](bool){changed=true;publish();});
        native_ss::set_listening_stats_handler([this](bool value){
            accrue();close_personal("stopped");personalAwaitingStart=false;
            personalHistory=edition=="full"&&value;
            metadb_handle_ptr h;
            if(personalHistory&&personalReady&&playback_control::get()->get_now_playing(h)){
                personal.begin(personal_track(h),epoch());personalDirty=true;
            }
            changed=true;publish();
        });
        globalHotkeys.set_callback([this](const std::string& action){trigger_global_hotkey(action);});
        globalHotkeys.apply(hotkeyConfig);
        publish(true);
    }
    ~Engine(){
        web.close();
        alive->store(false);
        globalHotkeys.shutdown();
        if(lyricsAbort)lyricsAbort->abort();
        if(extraAbort)extraAbort->abort();
        close_lyrics_watch();
        desktopLyrics->shutdown();
        coverAbort.abort();
        if(miniPlayer.enabled())try{miniPlayer.apply(core_api::get_main_window(),false,{});}
        catch(const std::exception& e){console::print(e.what());}
        save_session();quitting=true;accrue();close_personal("interrupted");save_personal(true);
        native_ss::set_personal_library_handler({});
        native_ss::set_listening_stats_handler({});
        native_ss::close_native_dialogs();
        native_ss::set_dialog_handlers({},{});
        native_ss::set_layout_reset_handler({});
        remove_owned_queue();
        lyrics.reset();
        metadata.reset();
        scanner->stop();
        try{collect_scan_results();flush_features();}
        catch(const std::exception& e){console::print(e.what());}
        scanner.reset();
        asyncWriter.flush_all();
        if(rootWatch!=INVALID_HANDLE_VALUE){FindCloseChangeNotification(rootWatch);rootWatch=INVALID_HANDLE_VALUE;}
        if(commandsWatch!=INVALID_HANDLE_VALUE){FindCloseChangeNotification(commandsWatch);commandsWatch=INVALID_HANDLE_VALUE;}
        try{save(true);}
        catch(const std::exception& e){console::print(e.what());}
    }
    json personal_track(const metadb_handle_ptr& h){
        file_info_impl info;std::string title,artist,album;double length=0;
        if(h->get_info(info)){
            auto get=[&](const char* key){auto v=info.meta_get(key,0);return v?std::string(v):std::string{};};
            title=get("TITLE");artist=get("ARTIST");album=get("ALBUM");length=info.get_length();
        }
        if(title.empty())title=narrow(local_path(h->get_path()).stem().wstring());
        if(!(length>0)){
            metadb_handle_ptr current;auto pc=playback_control::get();
            if(pc->get_now_playing(current)&&current==h)length=pc->playback_get_length_ex();
        }
        return {{"id",idof(h)},{"title",title},{"artist",artist},{"album",album},{"duration",std::isfinite(length)&&length>0?length:0}};
    }
    metadb_handle_ptr session_handle(const std::string& id){
        auto cut=id.rfind('|');
        if(cut==std::string::npos)throw std::runtime_error("Invalid saved track");
        metadb_handle_ptr h;
        metadb::get()->handle_create(h,make_playable_location(id.substr(0,cut).c_str(),std::stoul(id.substr(cut+1))));
        return h;
    }
    void restore_session(){
        try{
            auto data=readjson(root/L"playback-session.json");
            lastTrack=data.value("track",json(nullptr));
            resumeReady=lastTrack.is_object()&&lastTrack.contains("id")&&lastTrack["id"].is_string()&&!lastTrack["id"].get_ref<const std::string&>().empty();
            auto pm=playlist_manager::get();
            const auto ids=data.value("queue",std::vector<std::string>{});
            if(!pm->queue_get_count()){
                for(const auto& id:ids){
                    auto h=session_handle(id);
                    if(pm->queue_get_count()<queueWindow)pm->queue_add_item(h);
                    else queueTail.push_back(h);
                }
            }else if(ids.size()>queueWindow&&pm->queue_get_count()==queueWindow){
                // Only reattach to the exact same prefix if the host restored it.
                pfc::list_t<t_playback_queue_item> live;pm->queue_get_contents(live);
                for(size_t i=0;i<queueWindow;++i)if(idof(live[i].m_handle)!=ids[i])return;
                for(size_t i=queueWindow;i<ids.size();++i)queueTail.push_back(session_handle(ids[i]));
            }
        }catch(const std::exception& e){error=e.what();}
    }
    void save_session(){
        try{
            auto pm=playlist_manager::get();
            pfc::list_t<t_playback_queue_item> q;pm->queue_get_contents(q);
            std::vector<std::string> ids;bool bridgeUsed=false;
            for(auto& item:q)if(!owned_queue(item,bridgeUsed))ids.push_back(idof(item.m_handle));
            for(auto& h:queueTail)ids.push_back(idof(h));
            writejson(root/L"playback-session.json",{{"track",lastTrack},{"queue",ids}});
        }catch(const std::exception& e){error=e.what();}
    }
    bool find_track_in_playlist(size_t pi,const metadb_handle_ptr& target,const std::string& id,size_t hint,size_t& outAt) const {
        auto pm=playlist_manager::get();
        if(pi>=pm->get_playlist_count())return false;
        const size_t count=pm->playlist_get_item_count(pi);
        if(!count)return false;
        if(hint<count){
            metadb_handle_ptr row;pm->playlist_get_item_handle(row,pi,hint);
            if(row.is_valid()&&(row==target||idof(row)==id)){outAt=hint;return true;}
        }
        size_t found=~size_t(0);
        if(target.is_valid()&&pm->playlist_find_item(pi,target,found)&&found<count){outAt=found;return true;}
        metadb_handle_list items;pm->playlist_get_all_items(pi,items);
        for(size_t i=0;i<items.get_count();++i){
            if(items[i].is_valid()&&idof(items[i])==id){outAt=i;return true;}
        }
        return false;
    }
    bool resume_session(std::optional<double> seekOverride=std::nullopt){
        if(!resumeReady||!lastTrack.is_object()||!lastTrack.contains("id")||!lastTrack["id"].is_string())return false;
        auto pm=playlist_manager_v5::get();
        const auto id=lastTrack.at("id").get<std::string>();
        if(id.empty())return false;
        auto h=session_handle(id);
        const std::string savedGuid=(lastTrack.contains("playlist")&&lastTrack["playlist"].is_string())?lastTrack["playlist"].get<std::string>():std::string{};
        const size_t savedPi=savedGuid.empty()?~size_t(0):pm->find_playlist_by_guid(parseguid(savedGuid));
        const size_t savedHint=(lastTrack.contains("item")&&lastTrack["item"].is_number_unsigned())?lastTrack["item"].get<size_t>():~size_t(0);
        size_t pi=~size_t(0),at=~size_t(0);
        const size_t srcPi=index_of_source();
        // A track played via the queue can also belong to an ordinary playlist.
        // Resume the selected full library when that track belongs to it.
        const bool useLibrary=source_name()==Library||temporarySources.count(source)!=0;
        const size_t preferred=useLibrary?srcPi:savedPi;
        const size_t fallback=useLibrary?savedPi:srcPi;
        for(size_t candidate:{preferred,fallback==preferred?~size_t(0):fallback}){
            if(candidate<pm->get_playlist_count()&&!internal(candidate)&&
               find_track_in_playlist(candidate,h,id,candidate==savedPi?savedHint:~size_t(0),at)){
                pi=candidate;
                break;
            }
        }
        if(pi==~size_t(0)&&(srcPi==~size_t(0)||!enabled)){
            for(size_t cand=0;cand<pm->get_playlist_count();++cand){
                if(is_real_user_playlist(cand)&&find_track_in_playlist(cand,h,id,~size_t(0),at)){
                    pi=cand;break;
                }
            }
        }
        if(pi==~size_t(0)){
            if(savedPi<pm->get_playlist_count()&&internal(savedPi)&&find_track_in_playlist(savedPi,h,id,savedHint,at)){
                pi=savedPi;
            }else{
                pi=pm->find_or_create_playlist(Managed);at=pm->playlist_get_item_count(pi);
                metadb_handle_list one;one.add_item(h);pm->playlist_insert_items(pi,at,one,pfc::bit_array_false());
            }
        }
        double seekSeconds=seekOverride?*seekOverride:((lastTrack.contains("seconds")&&lastTrack["seconds"].is_number())?lastTrack["seconds"].get<double>():0.0);
        if(!std::isfinite(seekSeconds)||seekSeconds<0)seekSeconds=0.0;
        if(seekOverride)lastTrack["seconds"]=seekSeconds;
        pendingSeek=SeekTarget{idof(h),seekSeconds,Clock::now()+std::chrono::seconds(15)};
        managedRequested=enabled&&internal(pi);
        start_preserving_queue(pi,at);
        return true;
    }
    void close_personal(const char* outcome){
        if(!personalHistory||!personalReady||!personal.active())return;
        personal.finish(outcome,epoch());personalDirty=true;changed=true;
    }
    bool finish_personal_write(bool wait){
        if(!personalWrite.valid())return true;
        if(!wait && personalWrite.wait_for(std::chrono::seconds(0))!=std::future_status::ready)return false;
        try{personalWrite.get();personalError.clear();}
        catch(const std::exception& e){
            personalError=std::string("个人音乐记录保存失败：")+e.what();personalDirty=true;
            personalRetryAfter=Clock::now()+std::chrono::seconds(1);changed=true;
        }
        return true;
    }
    void save_personal(bool force=false){
        if(profileBlocked||!finish_personal_write(force))return;
        if(!personalReady||!personalDirty||(!force&&Clock::now()<personalRetryAfter))return;
        auto data=personal.dump();auto path=root/L"personal.json";personalDirty=false;
        if(force){try{writejson(path,data);personalError.clear();}catch(const std::exception& e){personalDirty=true;personalError=e.what();console::print(e.what());}return;}
        personalWrite=std::async(std::launch::async,[path,data=std::move(data)]{writejson(path,data);});
    }
    size_t index_of_source() const {if(source.empty())return ~size_t(0);return playlist_manager_v5::get()->find_playlist_by_guid(parseguid(source));}
    std::string source_name() const {auto p=index_of_source();pfc::string8 s;if(p!=~size_t(0))playlist_manager::get()->playlist_get_name(p,s);return s.c_str();}
    bool internal(size_t p) const {pfc::string8 n;return p!=~size_t(0)&&playlist_manager::get()->playlist_get_name(p,n)&&n==Managed;}
    ss::Round& round(){return rounds[source];}
    bool free_mode() const {return shuffleStrategy=="free"&&source_name()!=Radio;}
    size_t free_lookahead() const {return tracks.empty()?0:(tracks.size()==1?1:std::min<size_t>(20,std::max<size_t>(1,ss::cooldown_size(tracks.size()))));}
    std::vector<std::string> free_cooldown(const std::vector<std::string>& extra={}) const {
        std::vector<std::string> history;
        if(!source.empty()){
            auto it=rounds.find(source);
            if(it!=rounds.end())history=it->second.seen;
        }
        if(!nowId.empty()&&(history.empty()||history.back()!=nowId))history.push_back(nowId);
        history.insert(history.end(),extra.begin(),extra.end());
        return history;
    }
    const ss::Track* track_by_id(const std::string& id) const {
        if(id.empty())return nullptr;
        auto it=trackIndex.find(id);
        return (it!=trackIndex.end()&&it->second<tracks.size())?&tracks[it->second]:nullptr;
    }
    void rebuild_track_index(){
        trackIndex.clear();
        trackIndex.reserve(tracks.size());
        for(size_t i=0;i<tracks.size();++i)trackIndex[tracks[i].id]=i;
    }
    void recompute_scan_counts(){
        scanCompleted=0;scanFailed=0;
        for(const auto& fp:trackFingerprints){
            if(fp.empty())continue;
            auto it=cache.find(fp);
            if(it!=cache.end()){
                if(it->contains("features"))++scanCompleted;
                else ++scanFailed;
            }
        }
    }
    void clear_tracks_state(){
        tracks.clear();handles.clear();trackIndex.clear();trackFingerprints.clear();
        scanCompleted=0;scanFailed=0;
    }
    void topup_free(bool reset=false){
        if(!free_mode()||source.empty()||tracks.empty())return;
        auto& r=round();
        r.remaining.erase(std::remove_if(r.remaining.begin(),r.remaining.end(),[&](const auto& id){return !handles.count(id);}),r.remaining.end());
        if(reset)r.remaining.clear();
        const auto target=free_lookahead();
        if(r.remaining.size()>=target)return;
        const ss::Track* anchor=!r.remaining.empty()?track_by_id(r.remaining.back()):track_by_id(!nowId.empty()?nowId:r.last);
        auto more=ss::order_free(tracks,r.preference,seed(),free_cooldown(r.remaining),recent_counts(),target-r.remaining.size(),anchor);
        r.remaining.insert(r.remaining.end(),more.begin(),more.end());
    }
    void next_round(){
        refresh_track_signals();
        if(free_mode()){topup_free(true);roundAudio[source]=false;return;}
        if(!nowId.empty()&&handles.count(nowId)){
            auto& r=round();
            if(r.last!=nowId)r.last=nowId;
        }
        ss::begin_round(round(),tracks,seed(),recent_counts());roundAudio[source]=false;
    }
    std::map<std::string,int> recent_counts(){std::map<std::string,int> counts;int64_t cutoff=epoch()-30*86400;for(auto& [id,times]:recent){times.erase(std::remove_if(times.begin(),times.end(),[&](int64_t t){return t<cutoff;}),times.end());counts[id]=int(times.size());}return counts;}
    void inject_signals(ss::Track& t,const std::map<std::string,ss::TrackListeningSignal>* signals){
        t.is_favorite=sigFavorites&&personalReady&&personal.contains("favorites",t.id);
        t.listening_score=-1.0;t.listening_samples=0;t.confirmed_switches=0;
        if(sigListening&&signals){
            if(auto it=signals->find(t.id);it!=signals->end()){
                t.listening_score=it->second.score;
                t.listening_samples=it->second.samples;
                t.confirmed_switches=it->second.switches;
            }
        }
    }
    void refresh_track_signals(){
        if(tracks.empty())return;
        const auto signals=(sigListening&&personalReady)?ss::track_listening_signals(personal.history()):std::map<std::string,ss::TrackListeningSignal>{};
        for(auto& t:tracks)inject_signals(t,sigListening&&personalReady?&signals:nullptr);
    }
    ss::Track describe(metadb_handle_ptr h,const std::map<std::string,ss::TrackListeningSignal>* signals=nullptr,std::string* outFp=nullptr,bool cachedOnly=false){
        ss::Track t;t.id=idof(h);file_info_impl info;
        if(h->get_info(info)){t.duration=info.get_length();auto get=[&](const char* k){auto p=info.meta_get(k,0);return p?std::string(p):std::string{};};t.title=get("TITLE");t.artist=get("ARTIST");t.genre=get("GENRE");}
        if(t.title.empty())t.title=narrow(local_path(h->get_path()).stem().wstring());
        try{
            if(!playCountScript.is_valid())titleformat_compiler::get()->compile_safe(playCountScript,"$if2(%play_count%,0)");
            if(playCountScript.is_valid()){pfc::string8 count;h->format_title(nullptr,count,playCountScript,nullptr);t.play_count=std::max(0.0,std::stod(count.c_str()));}
        }catch(...){}
        t.play_count=std::max(t.play_count,lifetime[t.id]);lifetime[t.id]=t.play_count;
        std::string fp;
        if(cachedOnly){
            // Queue preparation uses only in-memory analysis. Do not stat an
            // arbitrary playlist's files or start scans from the UI thread.
            const auto& known=fp_cache();
            auto hit=known.find(t.id);
            if(hit!=known.end()&&!hit->second.isCue)fp=hit->second.fp;
        }else fp=fingerprint(h);
        if(cache.contains(fp)&&cache[fp].contains("features"))try{t.features=cache[fp]["features"].get<std::vector<double>>();}catch(...){}
        if(outFp)*outFp=std::move(fp);
        inject_signals(t,signals);
        return t;
    }
    void refresh(){
        auto pi=index_of_source();clear_tracks_state();if(pi==~size_t(0))return;
        metadb_handle_list list;playlist_manager::get()->playlist_get_all_items(pi,list);
        const auto signals=(sigListening&&personalReady)?ss::track_listening_signals(personal.history()):std::map<std::string,ss::TrackListeningSignal>{};
        tracks.reserve(list.get_count());
        trackFingerprints.reserve(list.get_count());
        for(auto& h:list){
            auto id=idof(h);if(handles.count(id))continue;
            handles[id]=h;
            std::string fp;
            tracks.push_back(describe(h,sigListening&&personalReady?&signals:nullptr,&fp));
            trackFingerprints.push_back(std::move(fp));
        }
        rebuild_track_index();
        recompute_scan_counts();
        if(free_mode())topup_free(false);else ss::reconcile(round(),tracks,seed(),recent_counts());
    }
    bool is_real_user_playlist(size_t pi){
        auto pm=playlist_manager::get();
        if(pi>=pm->get_playlist_count()||internal(pi))return false;
        pfc::string8 nm;pm->playlist_get_name(pi,nm);
        return !temporary_source_name(nm);
    }
    void remember_return_source(){
        // Preserve the last real user playlist across nested temporary sources (e.g. radio -> radio).
        auto pi=index_of_source();
        if(!source.empty()&&is_real_user_playlist(pi)){
            returnSource=source;
            returnSourceName=source_name();
            returnCursor=nativeCursor;
        }
    }
    bool return_to_previous_source(bool startPlaying){
        auto pm=playlist_manager_v5::get();
        size_t pi=~size_t(0);
        if(!returnSource.empty()){
            size_t cand=pm->find_playlist_by_guid(parseguid(returnSource));
            if(is_real_user_playlist(cand)&&pm->playlist_get_item_count(cand)>0)pi=cand;
            else if(source_name()=="__verdant_np__")return false;
        }
        if(pi==~size_t(0)){
            for(size_t i=0;i<pm->get_playlist_count();++i){
                if(is_real_user_playlist(i)&&pm->playlist_get_item_count(i)>0){pi=i;break;}
            }
        }
        if(pi==~size_t(0))return false;
        returnSource.clear();returnSourceName.clear();
        radioSeedId.clear();radioSeedTitle.clear();radioSeedArtist.clear();
        smartCollectionId.clear();smartCollectionTitle.clear();
        if(startPlaying){
            play_source_playlist(pi,false,true);
        }else{
            select_source(pi);
            if(!enabled){
                nativeCursor=returnCursor;playingRequest=true;continuingSource=source;
                continue_native_source();
            }else if(handles.count(nowId)){
                // This track started in a different list. Account for it in the
                // restored round without treating any preceding entries as skipped.
                if(free_mode()){
                    ss::consume_free(round(),nowId,ss::cooldown_size(tracks.size()));
                    topup_free(false);
                }else ss::consume(round(),nowId);
            }
            invalidate();rebuild();
        }
        return true;
    }
    void select_source(size_t pi){
        auto pm=playlist_manager_v5::get();
        if(pi>=pm->get_playlist_count()||internal(pi))return;
        auto nextSource=guidstr(pm->playlist_get_guid(pi));
        if(nextSource!=source){
            continuingSource.clear();
            if(nativeBridge)remove_owned_queue();
        }
        source=nextSource;
        pfc::string8 name;pm->playlist_get_name(pi,name);if(temporary_source_name(name))temporarySources.insert(source);else{returnSource.clear();returnSourceName.clear();radioSeedId.clear();radioSeedTitle.clear();radioSeedArtist.clear();smartCollectionId.clear();smartCollectionTitle.clear();}refresh();lastScan=Clock::now()-std::chrono::seconds(30);changed=true;}
    void select_fallback_source(){
        if(!source.empty()&&index_of_source()!=~size_t(0))return;
        source.clear();
        auto pm=playlist_manager_v5::get();
        const size_t count=pm->get_playlist_count();
        auto try_guid=[&](const std::string& g,bool requireReal){
            if(g.empty())return false;
            const size_t cand=pm->find_playlist_by_guid(parseguid(g));
            if(cand>=count||internal(cand))return false;
            if(requireReal&&!is_real_user_playlist(cand))return false;
            select_source(cand);
            return !source.empty();
        };
        if(try_guid(returnSource,true))return;
        if(lastTrack.is_object()&&lastTrack.contains("playlist")&&lastTrack["playlist"].is_string()&&try_guid(lastTrack["playlist"].get<std::string>(),true))return;
        const size_t active=pm->get_active_playlist();
        if(active<count&&!internal(active)){select_source(active);if(!source.empty())return;}
        size_t firstReal=~size_t(0);
        for(size_t i=0;i<count;++i){
            if(!is_real_user_playlist(i))continue;
            if(firstReal==~size_t(0))firstReal=i;
            if(pm->playlist_get_item_count(i)>0){select_source(i);return;}
        }
        if(firstReal!=~size_t(0))select_source(firstReal);
    }
    std::vector<ss::Track> remaining_tracks(){std::set<std::string> ids(round().remaining.begin(),round().remaining.end());std::vector<ss::Track> ret;for(auto& t:tracks)if(ids.count(t.id))ret.push_back(t);return ret;}
    json track_json(const std::string& id){
        if(auto it=trackIndex.find(id);it!=trackIndex.end()&&it->second<tracks.size()){
            const auto& t=tracks[it->second];
            return {{"id",id},{"title",t.title},{"artist",t.artist},{"duration",t.duration},{"analyzed",!t.features.empty()}};
        }
        return {{"id",id},{"title",id},{"artist",""}};
    }
    json buffered_track_json(const metadb_handle_ptr& h){
        // The theme cannot resolve handles that are not in the SDK queue yet.
        const auto id=idof(h);
        if(track_by_id(id))return track_json(id);
        std::string title,artist;
        metadb_info_container::ptr cached;
        if(h->get_info_ref(cached)){
            const auto& info=cached->info();
            if(auto value=info.meta_get("TITLE",0))title=value;
            if(auto value=info.meta_get("ARTIST",0))artist=value;
        }
        if(title.empty())title=narrow(local_path(h->get_path()).stem().wstring());
        if(title.empty())title="未知曲目";
        return {{"id",id},{"title",title},{"artist",artist}};
    }
    json list_json(const std::vector<std::string>& ids,size_t limit=SIZE_MAX){json a=json::array();for(size_t i=0;i<ids.size()&&i<limit;++i)a.push_back(track_json(ids[i]));return a;}
    json store_document() const {
        return {{"version",1},{"backup",backup_status()},{"enabled",enabled},{"shuffle_strategy",shuffleStrategy},
            {"preference_signals",{{"favorites",sigFavorites},{"listening",sigListening}}},{"source",source},
            {"return_source",returnSource},{"return_source_name",returnSourceName},{"rounds",rounds},
            {"temporary_sources",temporarySources},{"layout_reset",uiLayoutReset},{"recent",recent},
            {"lifetime",lifetime},{"round_audio",roundAudio},{"scanPaused",scanPaused},{"appearance",themeAppearance},
            {"lyric_choices",lyricChoices},{"lyrics_offsets",lyricsOffsets},{"lyrics_policies",lyricsPolicies},{"desktop_lyrics",dl::save_config(desktopLyricsConfig)},
            {"global_hotkeys",native_ss::hotkeys::save_config(hotkeyConfig)}};
    }
    void save(bool strict=false){
        if(profileBlocked||!storeReady)return;
        try{
            const auto path=root/L"store.json";
            if(strict){
                storeDirty=false;
                asyncWriter.flush(path);
                writejson(path,store_document());
                asyncWriter.clear_error(path);
            }else{
                if(!storeDirty)storeDirtySince=Clock::now();
                storeDirty=true;
            }
        }catch(const std::exception& e){error=e.what();changed=true;if(strict)throw;}
    }
    void pump_store_save(Clock::time_point now){
        if(profileBlocked||!storeReady)return;
        const auto path=root/L"store.json";
        if(!storeDirty&&!asyncWriter.last_error(path).empty()&&now>=storeRetryAfter){
            storeDirty=true;
            storeDirtySince=now-std::chrono::seconds(2);
        }
        if(!storeDirty||now-storeDirtySince<std::chrono::seconds(2))return;
        storeDirty=false;
        storeRetryAfter=now+std::chrono::seconds(2);
        auto doc=store_document();
        asyncWriter.enqueue_lazy(path,[doc=std::move(doc)]{
            return doc.dump(-1,' ',false,json::error_handler_t::replace);
        },true);
    }
    json preview_json(){
        if(!preview)return nullptr;
        const auto& p=*preview;
        const bool queued=p.includeQueue&&!p.queueBefore.empty();
        return {{"token",p.token},{"revision",p.revision},{"point",p.point},
            {"include_queue",p.includeQueue},{"queue_count",p.queueBefore.size()},
            {"tracks",queued?p.queueRows:list_json(p.order,8)},
            {"total",queued?p.queueBefore.size():(p.total?p.total:p.order.size())}};
    }
    json dialog_state(){
        json j={{"component",SS_VERSION},{"revision",revision},{"preview_pending",previewDirty||previewWork.valid()},{"shuffle_strategy",shuffleStrategy},{"preference_signals",{{"favorites",sigFavorites},{"listening",sigListening}}},{"cooldown",ss::cooldown_size(tracks.size())},{"point",source.empty()?ss::Point{}:round().preference},{"update",updater->status()}};
        j["preview"]=preview_json();return j;
    }
    json bridge_snapshot() const {
        json j={{"version",1},{"request_id",lastRequest},{"response",response}};
        if(pending_reply({lastRequest,{}})){
            j["request_id"]="";
            j["pending_request_id"]=lastRequest;
        }
        return j;
    }
    json snapshot(){
        auto j=bridge_snapshot();
        j.update({{"pid",GetCurrentProcessId()},{"component",SS_VERSION},{"revision",revision},{"enabled",enabled},{"shuffle_strategy",shuffleStrategy},{"preference_signals",{{"favorites",sigFavorites},{"listening",sigListening}}},{"cooldown",ss::cooldown_size(tracks.size())},{"source",source},{"source_name",source_name()},{"ui_open",uiOpen},{"error",error},{"managed_playlist",Managed}});
        if(error.empty()){
            auto writeError=asyncWriter.last_error(root/L"store.json");
            if(writeError.empty())writeError=asyncWriter.last_error(root/L"features.json");
            j["error"]=std::move(writeError);
        }
        j["radio"]=(source_name()==Radio&&!radioSeedTitle.empty())?json{{"id",radioSeedId},{"title",radioSeedTitle},{"artist",radioSeedArtist}}:json(nullptr);
        j["smart_collection"]=(source_name()==SmartCollection&&!smartCollectionTitle.empty())?json{{"id",smartCollectionId},{"title",smartCollectionTitle}}:json(nullptr);
        {
            json retSrc=nullptr;
            const auto curName=source_name();
            if((curName==Radio||curName==SmartCollection||curName=="__verdant_np__")&&!returnSource.empty()){
                auto pm5=playlist_manager_v5::get();
                auto rpi=pm5->find_playlist_by_guid(parseguid(returnSource));
                if(is_real_user_playlist(rpi)){
                    pfc::string8 rnm;pm5->playlist_get_name(rpi,rnm);
                    retSrc={{"guid",returnSource},{"name",rnm.c_str()},{"index",rpi}};
                }
            }
            j["return_source"]=std::move(retSrc);
        }
        if(!source.empty()){
            const auto& rem=round().remaining;
            j["point"]=round().preference;j["round"]=round().number;
            j["remaining_count"]=rem.size();
            j["remaining"]=list_json(rem,stateQueueLimit);
            j["remaining_truncated"]=rem.size()>stateQueueLimit;
            j["round_audio"]=roundAudio[source];
        }else{
            j["point"]={{"x",0},{"y",0}};j["round"]=1;j["remaining_count"]=0;
            j["remaining"]=json::array();j["remaining_truncated"]=false;
            j["round_audio"]=false;
        }
        j["ui_layout_reset"]=uiLayoutReset;j["preview_pending"]=previewDirty||previewWork.valid();j["seek_pending"]=pendingSeek.has_value();j["resume"]=resumeReady?lastTrack:json(nullptr);j["now_id"]=nowId;j["queue"]=json::array();
        auto pm=playlist_manager::get();pfc::list_t<t_playback_queue_item> q;pm->queue_get_contents(q);
        j["playlists"]=json::array();for(size_t i=0;i<pm->get_playlist_count();++i){pfc::string8 name;pm->playlist_get_name(i,name);j["playlists"].push_back({{"index",i},{"guid",guidstr(playlist_manager_v5::get()->playlist_get_guid(i))},{"name",name.c_str()},{"writable",playlist_writable(i)},{"reorderable",playlist_reorderable(i)},{"autoplaylist",autoplaylist_manager::get()->is_client_present(i)}});}
        bool bridgeUsed=false;for(auto& v:q)if(!owned_queue(v,bridgeUsed))j["queue"].push_back(track_json(idof(v.m_handle)));
        for(auto& h:queueTail)j["queue"].push_back(buffered_track_json(h));
        j["queue_buffered"]=queueTail.size();
        j["queue_insert_next"]=true;
        j["native_next"]=json::array();
        const size_t nativeNextTotal=enabled?0:native_queue_page(j["native_next"],0,stateQueueLimit);
        j["native_next_count"]=nativeNextTotal;
        j["native_next_truncated"]=nativeNextTotal>stateQueueLimit;
        j["scan"]={{"paused",scanPaused},{"completed",scanCompleted},{"failed",scanFailed},{"total",tracks.size()},{"pending",scanner?scanner->pending():0},{"revision",scanRevision}};
        j["theme"]={{"version",themeVersion},{"window",themeWindow},{"ui_wizard",themeUIWizard},{"chrome_ready",themeChromeReady},{"appearance",themeAppearance},{"rendered_appearance",themeRenderedAppearance},{"layout",themeLayout}};
        if(edition=="full")j["web_frontend"]={{"active",web.active()},{"visible",web.visible()},{"error",web.error()},
            {"session",webSession},{"destination",webDestination},{"immersive",web.visible()&&webImmersive},{"reduce",webReduce}};
        if(!readerAction.is_null())j["theme"]["accessibility_action"]=readerAction;
        MONITORINFO display{sizeof(display)};
        if(GetMonitorInfoW(MonitorFromWindow(core_api::get_main_window(),MONITOR_DEFAULTTONEAREST),&display)){
            auto work=display.rcWork;
            j["display"]={{"work_left",work.left},{"work_top",work.top},{"work_width",work.right-work.left},{"work_height",work.bottom-work.top}};
        }
        j["playlist_queue_modes"]=true;
        j["queue_preference"]=true;
        j["native_order"]=pm->playback_order_get_active();j["order_name"]=pm->playback_order_get_name(pm->playback_order_get_active());j["orders"]=json::array();
        for(size_t i=0;i<pm->playback_order_get_count();++i)j["orders"].push_back({{"index",i},{"name",pm->playback_order_get_name(i)}});
        j["personal"]=personal.summary(nowId);j["personal"]["error"]=personalError;j["personal"]["history_enabled"]=personalHistory;j["listening_stats"]=edition=="full";
        j["personal"]["enabled"]=edition=="full"&&native_ss::personal_library_enabled();
        j["personal"]["current"]=personal.active()?personal.page("history",0,1).at("items").at(0):json(nullptr);
        const auto target=current_personal_id();
        j["personal"]["resume_favorite"]=personal.contains("favorites",target);
        j["personal"]["resume_later"]=personal.contains("later",target);
        j["mini_player"]=miniPlayer.snapshot();
        j["desktop_lyrics"]=desktopLyrics->snapshot();
        if(edition=="full"){
            j["lyrics_revision"]=lyricsRevision;
            j["lyrics_offset_ms"]=lyricsOffsetMs;
            j["lyrics_versions"]=lyricVersions;
            j["lyrics_search"]=lyricSearch;
            j["lyrics_eslyric"]=esLyricStatus;
            auto coverage=desktopLyrics->document().coverage();
            j["lyrics_coverage"]={{"total",coverage.total},{"timed",coverage.timed},{"ai",coverage.ai}};
            j["lyrics_quality"]=lyric_quality(desktopLyrics->document());
            j["lyrics_choice"]=lyricChoice=="cache"?"":lyricChoice;
            j["lyrics_selected"]=lyricSelected;
            j["lyrics_cached"]=lyricCached;
            j["lyrics_upgrading"]=lyricUpgrade.has_value();
            j["lyrics_policy"]=lyricsPolicy;
            j["lyrics_instrumental"]=lyricsTrack.is_valid()&&lyricsInstrumental;
            j["lyrics_alignment"]=alignmentStatus;
            j["lyrics_loading"]=(lyricExtra.valid()&&!extraIsNext&&extraGeneration==lyricsGeneration)||lyricsLookupPending||lyricsLookup.valid()||
                (lyricsMissingSince&&auto_lyrics_search_enabled()&&
                 (!lyricsSearchRequested||Clock::now()<lyricsSearchUntil));
        }
        j["shortcuts"]=shortcut_list();
        j["global_hotkeys"]=globalHotkeys.snapshot();
        if(!hotkeyNotice.is_null())j["hotkey_notice"]=hotkeyNotice;
        j["tag_edit"]=tagEdit;
        j["backup"]=backup_status();
        try{j["dsp"]=native_ss::dsp_panel::query_state();}catch(...){j["dsp"]=native_ss::dsp_panel::describe({},{});}
        j["metadata"]=metadataState;
        j["update"]=updater?updater->status():json::object();j["edition"]=edition;j["fonts"]={{"family","Inter"},{"private_resources",privateFontCount}};
        j["hover_focus"]={{"installed",hoverFocus.installed()},{"surface",hoverFocus.surface()},{"focused",hoverFocus.focused()},{"routed_wheel",hoverFocus.routed()}};
        j["lyrics_panel"]=lyrics?lyrics->status():json::object();
        j["preview"]=preview_json();
        return j;
    }
    void publish(bool sync=false){
        if(dispatchBusy){changed=true;return;}
        try{
            auto payload=snapshot().dump(-1,' ',false,json::error_handler_t::replace);
            if(!lastStatePayload.empty()&&payload==lastStatePayload&&asyncWriter.last_error(root/L"state.json").empty()){
                changed=false;lastPublish=Clock::now();return;
            }
            lastStatePayload=payload;
            const auto path=root/L"state.json";
            if(sync){
                asyncWriter.flush(path);
                native_ss::io::write_atomic_bytes(path,payload,false);
            }else{
                asyncWriter.enqueue(path,std::move(payload),false);
            }
        }catch(const std::exception& e){
            console::print((std::string("Smart Shuffle: ")+e.what()).c_str());
            changed=true;return;
        }
        changed=false;lastPublish=Clock::now();
    }
    std::string current_personal_id() const {
        if(!nowId.empty())return nowId;
        return resumeReady&&lastTrack.is_object()?lastTrack.value("id",std::string{}):std::string{};
    }
    bool pending_reply(const ReplyTarget& target) const {
        // Theme tag saves have a v1 two-stage acknowledgement in tag_edit.
        return playlistQueueRequest==target || statsRequest==target || duplicateRequest==target || coverRequest==target || applyRequest==target ||
            (!target.replyFile.empty() && tagRequest==target);
    }
    void flush_command_replies(){
        for(auto it=readyReplies.begin();it!=readyReplies.end();){
            try{
                auto packet=snapshot();
                packet.erase("pending_request_id");
                packet["request_id"]=narrow(it->first.stem().wstring());
                packet["response"]=it->second;
                packet["error"]=it->second.value("error",std::string{});
                native_ss::io::write_atomic_bytes(it->first,packet.dump(-1,' ',false,json::error_handler_t::replace),false);
                it=readyReplies.erase(it);
            }catch(const std::exception& e){
                console::print(e.what());
                ++it; // Keep the completed payload for retry without rerunning the edit.
            }
        }
    }
    static bool watch_signaled(HANDLE& handle){
        if(handle==INVALID_HANDLE_VALUE)return false;
        if(WaitForSingleObject(handle,0)!=WAIT_OBJECT_0)return false;
        while(WaitForSingleObject(handle,0)==WAIT_OBJECT_0){
            if(!FindNextChangeNotification(handle)){
                FindCloseChangeNotification(handle);
                handle=INVALID_HANDLE_VALUE;
                break;
            }
        }
        return true;
    }
    void poll_theme_request(Clock::time_point now){
        const bool signaled=watch_signaled(rootWatch);
        const bool fallbackDue=(rootWatch==INVALID_HANDLE_VALUE)||(now-lastRequestFallback>=std::chrono::milliseconds(500));
        if(!signaled&&!fallbackDue)return;
        lastRequestFallback=now;
        const auto reqPath=root/L"request.json";
        uint64_t sz=0,mt=0;
        if(!stat_file(reqPath,sz,mt)){lastRequestSize=~uint64_t(0);lastRequestMtime=~uint64_t(0);return;}
        if(sz==lastRequestSize&&mt==lastRequestMtime)return;
        try{
            // A sharing violation must not mark an unread request as consumed.
            auto req=readjson(reqPath,true);
            if(!req.is_object()||!req.contains("id")||!req["id"].is_string())return;
            lastRequestSize=sz;lastRequestMtime=mt;
            dispatch_theme(req);
        }catch(...){/* A concurrent request write is retried on the next tick. */}
    }
    void pump_clients(Clock::time_point now){
        // Independent command files keep CLI clients from overwriting the theme's
        // single-flight request or losing a response to a subsequent UI refresh.
        const bool signaled=watch_signaled(commandsWatch);
        const bool fallbackDue=(commandsWatch==INVALID_HANDLE_VALUE&&now-lastClientsFallback>=std::chrono::milliseconds(200))||
            (now-lastClientsFallback>=std::chrono::milliseconds(1000));
        if(!signaled&&!fallbackDue&&readyReplies.empty())return;
        lastClientsFallback=now;
        auto commands=root/L"commands",replies=root/L"replies";
        std::error_code ec;
        for(fs::directory_iterator it(commands,ec),end;!ec&&it!=end;it.increment(ec)){
            const auto& entry=*it;
            if(entry.path().extension()!=L".json")continue;
            auto id=narrow(entry.path().stem().wstring());
            if(id.size()!=32||id.find_first_not_of("0123456789abcdef")!=std::string::npos)continue;
            auto reply=replies/(wide(id)+L".json");
            ReplyTarget target{id,reply};
            if(!fs::exists(reply) && !readyReplies.contains(reply) &&
               !pending_reply(target) && created_during_this_process(entry.path())){
                json result;
                try{
                    auto request=readjson(entry.path());
                    if(request.value("id",std::string{})!=id)throw std::runtime_error("请求标识不一致");
                    dispatch(request,reply,result);
                }catch(const std::exception& e){
                    result={{"ok",false},{"message",e.what()},{"error",e.what()}};
                }
                if(!pending_reply(target))readyReplies.emplace(reply,std::move(result));
                changed=true;
            }
            fs::remove(entry.path(),ec);
        }
        flush_command_replies();
    }
    void invalidate(){++revision;if(preview){previewBatch.reset();preview->revision=revision;preview->source=source;preview->token.clear();previewDirty=true;}autoApply=false;changed=true;save();}
    bool owned_queue(const t_playback_queue_item& q,bool& bridgeUsed){
        if(internal(q.m_playlist))return true;
        if(!bridgeUsed&&nativeBridge&&q.m_handle==nativeBridge->m_handle&&q.m_playlist<playlist_manager::get()->get_playlist_count()&&guidstr(playlist_manager_v5::get()->playlist_get_guid(q.m_playlist))==nativeBridgeSource){bridgeUsed=true;return true;}
        return false;
    }
    void remove_owned_queue(){auto pm=playlist_manager::get();pfc::list_t<t_playback_queue_item> q;pm->queue_get_contents(q);pfc::bit_array_bittable mask(q.get_count());bool any=false,bridgeUsed=false;for(size_t i=0;i<q.get_count();++i)if(owned_queue(q[i],bridgeUsed)){mask.set(i,true);any=true;}nativeBridge.reset();nativeBridgeSource.clear();if(any)pm->queue_remove_mask(mask);}
    void rebuild(bool ensureNext=true){
        if(!enabled||source.empty()||inside)return;
        if(transition_active()){
            // Never clear or mutate Managed while foobar2000 is mid-opening a track
            // (between on_playback_starting and on_playback_new_track): doing so resets
            // the host's internal playlist cursor to index 0 and causes EOF self-repeat.
            rebuildDeferred=true;
            return;
        }
        rebuildDeferred=false;
        inside=true;
        try{
            auto pm=playlist_manager::get();size_t pi=pm->find_or_create_playlist(Managed),playing=~size_t(0),at=~size_t(0);pm->get_playing_item_location(&playing,&at);
            remove_owned_queue();
            const bool inManaged=playing==pi && at<pm->playlist_get_item_count(pi);
            metadb_handle_list target;
            const bool guardSelf=tracks.size()>1 && !nowId.empty() && playback_control::get()->is_playing();
            for(auto& id:round().remaining){
                if(!handles.count(id))continue;
                if(guardSelf && target.get_count()==0 && id==nowId)continue;
                target.add_item(handles[id]);
            }
            metadb_handle_list current;
            pm->playlist_get_all_items(pi,current);
            if(inManaged){
                // Diff Managed[at+1 .. end] against target[0 .. end]:
                // On normal track advance, only the played head [0 .. at-1] is removed;
                // the matching upcoming tail stays untouched to protect gapless/lookahead.
                const size_t existingTail=current.get_count()-(at+1);
                size_t common=0;
                while(common<existingTail && common<target.get_count() && current[at+1+common]==target[common])++common;
                const bool removeHead=at>0;
                const bool removeTail=common<existingTail;
                if(removeHead||removeTail){
                    pfc::bit_array_bittable remove(current.get_count());
                    for(size_t i=0;i<at;++i)remove.set(i,true);
                    for(size_t i=at+1+common;i<current.get_count();++i)remove.set(i,true);
                    pm->playlist_remove_items(pi,remove);
                }
                if(common<target.get_count()){
                    metadb_handle_list suffix;
                    for(size_t i=common;i<target.get_count();++i)suffix.add_item(target[i]);
                    pm->playlist_insert_items(pi,pm->playlist_get_item_count(pi),suffix,pfc::bit_array_false());
                }
            }else{
                // Playing outside Managed: keep Managed[0 .. end] synced by prefix diff.
                size_t common=0;
                while(common<current.get_count() && common<target.get_count() && current[common]==target[common])++common;
                if(common<current.get_count()){
                    pfc::bit_array_bittable remove(current.get_count());
                    for(size_t i=common;i<current.get_count();++i)remove.set(i,true);
                    pm->playlist_remove_items(pi,remove);
                }
                if(common<target.get_count()){
                    metadb_handle_list suffix;
                    for(size_t i=common;i<target.get_count();++i)suffix.add_item(target[i]);
                    pm->playlist_insert_items(pi,pm->playlist_get_item_count(pi),suffix,pfc::bit_array_false());
                }
            }
            // One owned queue entry bridges a manual source/queued track directly to Managed[0] (the next track).
            // All user queue entries retain priority; internal playback naturally follows its tail.
            if(ensureNext && playback_control::get()->is_playing() && !inManaged && pm->queue_get_count()==0 && target.get_count()>0){
                pm->queue_add_item_playlist(pi,0);
            }
            if(inManaged && pm->playback_order_get_active()!=2 && pm->playback_order_get_active()!=0)pm->playback_order_set_active(0);
        }catch(const std::exception& e){error=e.what();}
        inside=false;changed=true;
    }
    void queue_changed(playback_queue_callback::t_change_origin origin){
        ++webQueueRevision;
        if(appendingPlaylists)return; // Refresh once after the SDK's per-item notifications.
        auto pm=playlist_manager::get();pfc::list_t<t_playback_queue_item> q;pm->queue_get_contents(q);
        std::vector<std::pair<std::string,bool>> next;
        bool own=false,user=false,bridgeUsed=false;
        for(auto& v:q){bool isOwn=owned_queue(v,bridgeUsed);next.emplace_back(idof(v.m_handle),isOwn);own|=isOwn;user|=!isOwn;}
        if(!inside&&origin==playback_queue_callback::changed_user_removed&&!q.get_count())queueTail.clear();
        if(origin==playback_queue_callback::changed_playback_advance && !queueSnapshot.empty() && !queueSnapshot.front().second){queuedStarts.insert(queueSnapshot.front().first);}
        // A priority edit can happen without changing the source revision. This
        // callback also runs for changes entirely beyond the SDK queue window.
        if(preview&&preview->includeQueue&&(user||!queueTail.empty()||
                std::any_of(queueSnapshot.begin(),queueSnapshot.end(),[](const auto& item){return !item.second;}))){
            preview->token.clear();previewDirty=true;autoApply=false;previewBatch.reset();
        }
        queueSnapshot=std::move(next);
        if(own&&user&&!queueFixScheduled){queueFixScheduled=true;fb2k::inMainThread([this,life=alive]{if(!life->load())return;queueFixScheduled=false;if(!quitting){remove_owned_queue();changed=true;}});}
        changed=true;
    }
    void queue_event(metadb_handle_ptr h){
        NewTrack e;e.handle=h;e.command=startCommand;size_t pi=~size_t(0),item=~size_t(0);auto pm=playlist_manager_v5::get();pm->get_playing_item_location(&pi,&item);e.index=item;e.queued=queuedStarts.erase(idof(h))>0;
        if(historyTarget&&idof(played[*historyTarget])==idof(h)){
            playedCursor=*historyTarget;e.historyReplay=true;
        }else if(played.empty()||played[playedCursor]!=h){
            if(!played.empty())played.resize(playedCursor+1);
            played.push_back(h);
            if(played.size()>256)played.erase(played.begin());
            playedCursor=played.size()-1;
        }
        historyTarget.reset();
        if(pi!=~size_t(0)&&pi<pm->get_playlist_count())e.playlist=internal(pi)?Managed:guidstr(pm->playlist_get_guid(pi));
        events.push_back(std::move(e));
    }
    void close_lyrics_watch(){
        if(lyricsWatch!=INVALID_HANDLE_VALUE)FindCloseChangeNotification(lyricsWatch);
        lyricsWatch=INVALID_HANDLE_VALUE;
    }
    bool auto_lyrics_search_enabled() const {
        return edition=="full" && (lyricChoice.empty()||lyricChoice=="cache") && lyricsPolicy!="hide" && !lyricsInstrumental && desktopLyricsConfig.auto_search_eslyric;
    }
    bool lyrics_lookup_enabled() const {
        return (desktopLyricsConfig.enabled || edition=="full") && lyricsPolicy!="instrumental" && lyricsPolicy!="hide";
    }
    void reset_lyrics_lookup(){
        if(extraAbort)extraAbort->abort();
        onlineAttempted=alignmentAttempted=false;
        alignmentStatus.clear();
        lyricsUpgradeSince.reset();esLyricStatus.clear();
        lyricUpgrade.reset();lyricVersions=json::array();lyricSelected.clear();
        lyricCached=false;refreshVersions=false;lyricSearch=json::object();
        prefetchId.clear();
        nextLyricProbe=Clock::now()+std::chrono::seconds(3);
        ++lyricsGeneration;
        ++lyricsRevision;
        lyricsSearchUntil={};
        if(lyricsAbort)lyricsAbort->abort();
        lyricsLookupPending=lyrics_lookup_enabled() && lyricsTrack.is_valid();
        lyricsMissingSince.reset();
        nextWatchAttempt={};
        lyricsLookupDue={};
        close_lyrics_watch();
        desktopLyrics->set_searching(false);
        desktopLyrics->set_document({});
        lyricsCover.release();
        desktopLyrics->set_cover_accent(0);
    }
    static int64_t lyrics_milliseconds(double seconds){
        if(!std::isfinite(seconds)||seconds<=0)return 0;
        return static_cast<int64_t>(std::min(seconds,1e12)*1000);
    }
    static std::vector<std::string> lyrics_tags(const file_info& info,bool words){
        std::vector<std::string> values;
        size_t bytes=0;
        auto append=[&](const char* key){
            const auto count=words?std::min<t_size>(info.meta_get_count_by_name(key),4):1;
            for(t_size i=0;i<count;++i){
                const auto* value=info.meta_get(key,i);
                if(!value||!*value)continue;
                const std::string_view text=value;
                if(text.size()>dl::detail::max_lyrics_bytes||bytes+text.size()>4*dl::detail::max_lyrics_bytes)continue;
                bytes+=text.size();
                values.emplace_back(text);
            }
        };
        for(auto key:{"LYRICS","UNSYNCEDLYRICS","UNSYNCED LYRICS"})append(key);
        if(words)for(auto key:{"SYNCEDLYRICS","SYNCED LYRICS"})append(key);
        return values;
    }
    static bool local_lyrics_path(const fs::path& path){
        if(path.empty())return false;
        auto root=path.root_path().native();
        const auto& native=path.native();
        if(native.starts_with(L"\\\\?\\")&&native.size()>=7&&native[5]==L':'&&native[6]==L'\\')
            root=native.substr(4,3);
        const auto type=GetDriveTypeW(root.c_str());
        return type==DRIVE_FIXED||type==DRIVE_REMOVABLE||type==DRIVE_CDROM||type==DRIVE_RAMDISK;
    }
    LyricsTrack lyrics_track_data(const metadb_handle_ptr& handle) const {
        LyricsTrack track;
        const std::string path=handle->get_path();
        if(path.starts_with("file://")||path.starts_with("file-relative://")||path.find("://")==std::string::npos)
            track.audio=local_path(path.c_str());
        track.title=lastTrack.value("title",std::string{});
        track.artist=lastTrack.value("artist",std::string{});
        track.durationMs=lyrics_milliseconds(lastTrack.value("duration",0.0));
        metadb_info_container::ptr cached;
        if(handle->get_info_ref(cached)){
            track.embedded=lyrics_tags(cached->info(),desktopLyricsConfig.experimental_lyrics);
            if(cached->isInfoPartial())track.fullMetadata=handle;
        }else{
            track.fullMetadata=handle;
        }
        return track;
    }
    void remember_lyrics_track(const metadb_handle_ptr& handle){
        lyricsTrack=handle;
        lyricsOffsetMs=lyricsOffsets.value(idof(handle),0);
        lyricChoice=lyricChoices.value(idof(handle),std::string{});
        // Preserve the saved pin, including an explicit refusal of remote lyrics.
        if(!desktopLyricsConfig.experimental_lyrics&&lyricChoice!="local")lyricChoice.clear();
        lyricsPolicy=lyricsPolicies.value(idof(handle),std::string("auto"));
        lyricsInstrumental=lyricsPolicy=="instrumental" || (lyricsPolicy=="auto" &&
            dl::detail::instrumental_title(lastTrack.value("title",std::string{})));
        lyricsSearchRequested=false;
        lyricsUpgradeSince.reset();esLyricStatus.clear();
        lyricsSearchRetry.reset();
        lyricsSeeked=true;
        lyricsSeekPosition.reset();
        reset_lyrics_lookup();
    }
    void maybe_request_eslyric(Clock::time_point now){
        const auto since=lyricsMissingSince?lyricsMissingSince:
            (desktopLyricsConfig.experimental_lyrics&&desktopLyricsConfig.online_lyrics?lyricsUpgradeSince:std::nullopt);
        if(!auto_lyrics_search_enabled() || lyricsSearchRequested ||
           (lyricsSearchRetry && now<*lyricsSearchRetry) ||
           !since || now-*since<std::chrono::milliseconds(400) ||
           lyricsLookupPending || lyricsLookup.valid() || transition_active())return;
        auto playback=playback_control::get();
        metadb_handle_ptr playing;
        if(!playback->is_playing() || !playback->get_now_playing(playing) || playing!=lyricsTrack)return;
        // Reserve the attempt before entering COM, which can re-enter playback callbacks.
        const auto generation=lyricsGeneration;
        lyricsSearchRequested=true;
        const bool requested=native_ss::request_eslyric_search(wide(lastTrack.value("title",std::string{})),
                                                             wide(lastTrack.value("artist",std::string{})));
        if(generation!=lyricsGeneration)return;
        if(requested){
            lyricsSearchUntil=now+std::chrono::seconds(12);
            esLyricStatus="running";
            if(lyricsMissingSince)desktopLyrics->set_searching(true);
        }
        else if(!lyricsSearchRetry){
            // Retry dispatch once. An accepted search without a match must never repeat.
            lyricsSearchRetry=now+std::chrono::seconds(2);
            lyricsSearchRequested=false;
        }else esLyricStatus="unavailable";
    }
    void tick_lyrics_cover(){
        if(lyricsCoverWork.valid()){
            if(lyricsCoverWork.wait_for(std::chrono::seconds(0))!=std::future_status::ready)return;
            try {
                auto color=lyricsCoverWork.get();
                if(lyricsCoverGeneration==lyricsGeneration)desktopLyrics->set_cover_accent(color);
            } catch(const std::exception&) { /* Keep the default blue. */ }
        }
        if(!desktopLyricsConfig.enabled || desktopLyricsConfig.color_preset!="cover" ||
           !desktopLyrics->has_lyrics())return;
        // Reuse the host's in-memory front cover; never reopen the track or wait for image decoding.
        auto art=now_playing_album_art_notify_manager::get()->current();
        if(art==lyricsCover)return;
        lyricsCover=art;
        desktopLyrics->set_cover_accent(0);
        if(!art.is_valid())return;
        lyricsCoverGeneration=lyricsGeneration;
        lyricsCoverWork=std::async(std::launch::async,[art]{
            return dl::cover_accent(art->data(),art->size());
        });
    }
    #include "lyrics_pipeline.inl"
    void tick_desktop_lyrics(){
        if(lyricsSearchUntil!=Clock::time_point{}&&Clock::now()>=lyricsSearchUntil){
            lyricsSearchUntil={};changed=true;
            if(esLyricStatus=="running")esLyricStatus="no_save";
        }
        const bool resolveLyrics=lyrics_lookup_enabled() && lyricsTrack.is_valid();
        if(resolveLyrics){
            auto pc=playback_control::get();
            const auto seek=std::exchange(lyricsSeekPosition,std::nullopt);
            const auto time=seek?*seek:lyrics_milliseconds(pc->playback_get_position());
            desktopLyrics->set_playback(pc->is_playing(),pc->is_paused(),time,std::exchange(lyricsSeeked,false));
        }
        if(lyricsLookup.valid() && lyricsLookup.wait_for(std::chrono::seconds(0))==std::future_status::ready){
            lyricsAbort.reset();
            try{
                auto doc=lyricsLookup.get();
                if(lyricsGeneration==lookupGeneration){
                    const auto& showing=desktopLyrics->document();
                    if(doc.source=="netease_yrc"||doc.source=="qq_qrc"||doc.source=="profile_lyrics"){
                        esLyricStatus=doc.coverage().timed?"word":"line";changed=true;
                    }
                    if((searched_lyrics(showing)||showing.source=="local_ai")&&
                       (!allow_alignment()||!dl::enrich_lyrics(doc,showing,lyricsOffsetMs)||!better_lyrics(doc,showing)))return;
                    if(desktopLyricsConfig.experimental_lyrics&&!doc.lines.empty()&&!doc.coverage().timed){
                        if(!lyricsUpgradeSince)lyricsUpgradeSince=Clock::now();
                    }else lyricsUpgradeSince.reset();
                    if(!doc.lines.empty()){
                        lyricsMissingSince.reset();
                        if(!desktopLyrics->has_lyrics())alignmentAttempted=false;
                    }
                    else if(!lyricsMissingSince)lyricsMissingSince=Clock::now();
                    if(!doc.lines.empty())doc.lrc_offset_ms=static_cast<int>(std::clamp<int64_t>(
                        int64_t(doc.lrc_offset_ms)+lyricsOffsetMs,INT_MIN,INT_MAX));
                    if(desktopLyrics->document()!=doc){
                        ++lyricsRevision;
                        lyricSelected.clear();
                        alignmentStatus.clear();
                        alignmentAttempted=false;
                    }
                    changed=true;
                    desktopLyrics->set_document(std::move(doc));
                }
            }catch(const std::exception& e){console::print((std::string("Smart Shuffle lyrics: ")+e.what()).c_str());}
        }
        tick_lyric_pipeline(resolveLyrics);
        tick_lyrics_cover();
        if(desktopLyrics->take_state_changed())changed=true;
        if(!resolveLyrics)return;
        // In full mode a later provider save can upgrade a sidecar or embedded lyric.
        const bool watchUpgrade=auto_lyrics_search_enabled()||
            (edition=="full"&&desktopLyricsConfig.experimental_lyrics&&allow_alignment()&&!lyricsInstrumental);
        if(!desktopLyrics->needs_profile_watch()&&!watchUpgrade){
            close_lyrics_watch();
            lyricsLookupPending=false;
            return;
        }
        const auto dir=root.parent_path()/L"lyrics";
        const auto now=Clock::now();
        if(lyricsWatch==INVALID_HANDLE_VALUE && now>=nextWatchAttempt){
            lyricsWatch=FindFirstChangeNotificationW(dir.c_str(),TRUE,
                FILE_NOTIFY_CHANGE_FILE_NAME|FILE_NOTIFY_CHANGE_DIR_NAME|FILE_NOTIFY_CHANGE_LAST_WRITE|FILE_NOTIFY_CHANGE_SIZE);
            nextWatchAttempt=now+std::chrono::seconds(1);
            // A downloader can create the directory and its first file between ticks.
            if(lyricsWatch!=INVALID_HANDLE_VALUE)lyricsLookupPending=true;
        }
        if(lyricsWatch!=INVALID_HANDLE_VALUE && WaitForSingleObject(lyricsWatch,0)==WAIT_OBJECT_0){
            if(!FindNextChangeNotification(lyricsWatch))close_lyrics_watch();
            if(!lyricsLookupPending)lyricsLookupDue=now+std::chrono::milliseconds(150);
            lyricsLookupPending=true;
        }
        if(lyricsLookupPending && now>=lyricsLookupDue && !lyricsLookup.valid()){
            lookupGeneration=lyricsGeneration;
            lyricsAbort=std::make_shared<abort_callback_impl>();
            lyricsLookup=std::async(std::launch::async,[track=lyrics_track_data(lyricsTrack),dir,workRoot=root,
                vocal=lyricsPolicy=="vocal",words=desktopLyricsConfig.experimental_lyrics,upgrade=allow_alignment(),
                preferSaved=auto_lyrics_search_enabled(),abort=lyricsAbort]{
                const bool local=local_lyrics_path(track.audio);
                auto load_embedded=[&]() -> std::vector<std::string> {
                    if(!local||!track.fullMetadata.is_valid())return {};
                    try{return lyrics_tags(track.fullMetadata->get_full_info_ref(*abort)->info(),words);}
                    catch(const std::exception&){return {};}
                };
                if(local&&words){
                    for(auto ext:{L".krc",L".qrc",L".qrcjson"}){
                        auto file=track.audio;file.replace_extension(ext);
                        if(!dl::detail::entry_matches(file,false))continue;
                        try{
                            auto data=native_ss::MetadataWorker::lyric_job(workRoot,
                                {{"task","lyrics"},{"audio",narrow(track.audio.wstring())}},[&]{return abort->is_aborting();});
                            auto doc=dl::parse_lrc(data.value("lyrics",std::string{}),track.durationMs);
                            if(doc.synced&&!doc.lines.empty()&&dl::detail::valid_timeline(doc,track.durationMs)){
                                doc.source=data.at("source").get<std::string>();return doc;
                            }
                        }catch(const std::exception&){}
                        break;
                    }
                }
                auto qq=[&](const fs::path& file)->dl::LyricsDocument{
                    if(!local_lyrics_path(file)||abort->is_aborting())return {};
                    try{
                        auto result=native_ss::MetadataWorker::lyric_job(workRoot,
                            {{"task","lyrics"},{"qq_file",narrow(file.wstring())}},[&]{return abort->is_aborting();});
                        auto doc=dl::parse_lrc(result.value("lyrics",std::string{}),track.durationMs);
                        if(!doc.coverage().timed||!dl::detail::valid_timeline(doc,track.durationMs))return {};
                        doc.source="qq_qrc";return doc;
                    }catch(const std::exception&){return {};}
                };
                auto doc=dl::resolve_local_lyrics(local?track.audio:fs::path{},dir,track.artist,track.title,
                    track.embedded,track.durationMs,load_embedded,[&]{return abort->is_aborting();},vocal,words&&upgrade,qq,words,preferSaved);
                if(!words)doc.use_line_timing();
                return doc;
            });
            lyricsLookupPending=false;
        }
        // Let a local write from ESLyric's own playback search settle before requesting one.
        maybe_request_eslyric(now);
    }
    void on_playback_starting(play_control::t_track_command c,bool paused)override{trackStarting=true;trackStartingSince=Clock::now();accrue();startCommand=c;accountingPaused=paused;if(managedRequested){managedContext=true;managedRequested=false;}else if(c!=play_control::track_command_default&&c!=play_control::track_command_next)managedContext=false;}
    void on_playback_new_track(metadb_handle_ptr h)override{trackStarting=false;accrue();close_personal(startCommand==play_control::track_command_default?"completed":idof(h)==nowId?"replayed":"switched");personalAwaitingStart=false;if(personalHistory&&personalReady){personal.begin(personal_track(h),epoch());personalDirty=true;}nowId=idof(h);resumeReady=false;lastTrack=personal_track(h);
        remember_lyrics_track(h);
        size_t pi,at;auto pm=playlist_manager_v5::get();
        if(pm->get_playing_item_location(&pi,&at)&&pi<pm->get_playlist_count()){
            size_t savedPi=pi,savedAt=at;
            if(internal(pi)){
                const size_t srcPi=index_of_source();size_t srcAt=~size_t(0);
                if(srcPi<pm->get_playlist_count()&&!internal(srcPi)&&find_track_in_playlist(srcPi,h,nowId,~size_t(0),srcAt)){
                    savedPi=srcPi;savedAt=srcAt;
                }
            }
            lastTrack["playlist"]=guidstr(pm->playlist_get_guid(savedPi));lastTrack["item"]=savedAt;
        }
        lastTrack["seconds"]=(pendingSeek&&pendingSeek->id==nowId)?pendingSeek->seconds:playback_control::get()->playback_get_position();
        if(pendingSeek&&pendingSeek->id!=nowId)pendingSeek.reset();listened=0;statsCounted=false;auto t=describe(h);duration=t.duration;countAtStart=t.play_count;clock=Clock::now();queue_event(h);startCommand=play_control::track_command_default;accountingPlaying=true;accountingPaused=playback_control::get()->is_paused();}
    void on_playback_stop(play_control::t_stop_reason r)override{
        lyricsTrack.release();
        lyricsSeekPosition.reset();
        reset_lyrics_lookup();
        desktopLyrics->set_playback(false,false,0);
        if(r!=play_control::stop_reason_starting_another){trackStarting=false;queuedStarts.clear();continuingSource.clear();}
        accrue();
        if(r==play_control::stop_reason_starting_another)personalAwaitingStart=personal.active();
        else{
            close_personal(r==play_control::stop_reason_eof?(personalAwaitingStart||personal.active_seconds()<.1?"failed":"completed"):r==play_control::stop_reason_shutting_down?"interrupted":"stopped");
            personalAwaitingStart=false;
            pendingSeek.reset();
        }
        accountingPlaying=false;
        if(r==play_control::stop_reason_eof){ended=true;eofManaged=managedContext&&!historyTarget;eofRevision=revision;eofSource=source;eofRound=source.empty()?0:round().number;eofRemaining=source.empty()?std::vector<std::string>{}:round().remaining;}
    }
    void on_playback_seek(double seconds)override{
        accrue();if(lastTrack.is_object())lastTrack["seconds"]=seconds;
        lyricsSeeked=true;
        lyricsSeekPosition=lyrics_milliseconds(seconds);
    }
    void on_playback_pause(bool p)override{accrue();accountingPaused=p;}
    void on_items_added(t_size p,t_size,const pfc::list_base_const_t<metadb_handle_ptr>&,const bit_array&)override{markdirty(p);}
    void on_items_removed(t_size p,const bit_array&,t_size,t_size)override{markdirty(p);}
    void on_items_reordered(t_size p,const t_size*,t_size)override{markdirty(p);}
    void on_playlist_renamed(t_size p,const char*,t_size)override{if(!inside&&!internal(p))changed=true;}
    void on_playback_order_changed(t_size p)override{if(!inside&&enabled&&p!=0)pendingMode=p;changed=true;}
    void on_playlists_removed(const bit_array&,t_size,t_size)override{if(inside)return;if(!source.empty()&&index_of_source()==~size_t(0))dirty=true;else changed=true;}
    void markdirty(size_t p){if(inside||internal(p))return;if(!source.empty()&&p==index_of_source())dirty=true;else changed=true;}
    void process_new(NewTrack e){
        nowId=idof(e.handle);
        if(!e.queued && queuedStarts.erase(nowId)>0)e.queued=true;
        if(e.playlist.empty()){
            size_t pi=~size_t(0),item=~size_t(0);auto pm=playlist_manager_v5::get();
            if(pm->get_playing_item_location(&pi,&item)&&pi<pm->get_playlist_count()){
                e.index=item;
                e.playlist=internal(pi)?Managed:guidstr(pm->playlist_get_guid(pi));
                if(lastTrack.is_object()&&lastTrack.value("id",std::string{})==nowId&&!lastTrack.contains("playlist")){
                    size_t savedPi=pi,savedAt=item;
                    if(internal(pi)){
                        const size_t srcPi=index_of_source();size_t srcAt=~size_t(0);
                        if(srcPi<pm->get_playlist_count()&&!internal(srcPi)&&find_track_in_playlist(srcPi,e.handle,nowId,~size_t(0),srcAt)){
                            savedPi=srcPi;savedAt=srcAt;
                        }
                    }
                    lastTrack["playlist"]=guidstr(pm->playlist_get_guid(savedPi));
                    lastTrack["item"]=savedAt;
                }
            }
        }
        if(nativeBridge&&nativeBridge->m_handle==e.handle){nativeBridge.reset();nativeBridgeSource.clear();}
        managedContext=e.playlist==Managed;
        if(!e.queued&&!e.playlist.empty()&&e.playlist!=Managed&&e.playlist!=source&&(enabled||source_name()==Library)){
            auto pi=playlist_manager_v5::get()->find_playlist_by_guid(parseguid(e.playlist));
            select_source(pi);
        }
        playingRequest=e.queued;
        if(!e.queued){
            continuingSource.clear();
            if(!enabled&&e.playlist==source)nativeCursor={source,nowId,e.index};
        }else continue_native_source();
        if(!enabled){changed=true;return;}
        if(source.empty()){changed=true;return;}
        if(!e.historyReplay&&handles.count(nowId)){
            const auto consume_one=[&](const std::string& id){
                if(free_mode())ss::consume_free(round(),id,ss::cooldown_size(tracks.size()));
                else ss::consume(round(),id);
            };
            // Items bypassed by the host decoder in the managed sequence were attempted failures.
            if(e.playlist==Managed&&!e.queued&&(e.command==play_control::track_command_next||e.command==play_control::track_command_default)){auto it=std::find(round().remaining.begin(),round().remaining.end(),nowId);if(it!=round().remaining.end()){std::vector<std::string> skipped(round().remaining.begin(),it);for(auto& id:skipped)consume_one(id);}}
            consume_one(nowId);
            if(free_mode())topup_free(false);
        }
        invalidate();rebuild();
    }
    void make_preview(const json& request,bool fresh){
        if(source.empty()){auto pi=playlist_manager::get()->get_active_playlist();select_source(pi);}
        if(source.empty())throw std::runtime_error("请先选择一个歌单");
        refresh_track_signals();
        if(fresh||!preview){Preview p;p.seed=seed();p.revision=revision;p.source=source;p.point=round().preference;preview=p;}
        auto& p=*preview;if(p.revision!=revision||p.source!=source){p.revision=revision;p.source=source;}
        p.includeQueue=request.value("include_queue",p.includeQueue);
        previewBatch.reset();
        p.point.x=std::clamp(request.value("x",p.point.x),-1.0,1.0);p.point.y=std::clamp(request.value("y",p.point.y),-1.0,1.0);
        if(!std::isfinite(p.point.x)||!std::isfinite(p.point.y))throw std::runtime_error("无效的偏好位置");
        p.token.clear();previewDirty=true;changed=true;
    }
    void pump_preview(){
        if(previewWork.valid()&&previewWork.wait_for(std::chrono::seconds(0))==std::future_status::ready){
            auto result=previewWork.get();
            if(preview && !previewDirty && result.includeQueue==preview->includeQueue && result.revision==revision && result.source==source && result.seed==preview->seed && result.point.x==preview->point.x && result.point.y==preview->point.y){
                preview=std::move(result);changed=true;
                if(autoApply){autoApply=false;auto token=preview->token;dispatch({{"version",1},{"op","apply"},{"token",token}});}
            }
        }
        if(previewDirty && preview && !previewWork.valid()){
            std::vector<ss::Track> queued;
            std::optional<ss::Track> queueAnchor;
            if(preview->includeQueue){
                if(!previewBatch){
                    previewBatch=std::make_unique<PlaylistBatch>();
                    auto& batch=*previewBatch;
                    for(const auto& row:priority_items())batch.items.add_item(row.m_handle);
                    if(batch.items.get_count()){
                        if(sigListening&&personalReady)batch.signals=ss::track_listening_signals(personal.history());
                        metadb_handle_ptr now;
                        if(playback_control::get()->get_now_playing(now))batch.anchor=describe(now,&batch.signals,nullptr,true);
                        batch.rows.reserve(batch.items.get_count());
                    }
                }
                if(!prepare_batch_rows(*previewBatch))return;
                queued=std::move(previewBatch->rows);
                queueAnchor=std::move(previewBatch->anchor);
                previewBatch.reset();
            }
            Preview p;
            p.seed=preview->seed;p.source=source;p.revision=revision;p.point=preview->point;p.includeQueue=preview->includeQueue;
            p.token=std::to_string(p.seed)+":"+std::to_string(revision)+":"+std::to_string(seed());
            const bool free=free_mode();
            auto candidates=free?tracks:remaining_tracks();std::optional<ss::Track> anchor;
            for(auto& t:tracks)if(t.id==nowId){anchor=t;break;}
            auto counts=recent_counts();auto cooldown=free?free_cooldown():std::vector<std::string>{};
            const auto lookahead=free?free_lookahead():size_t(0);
            previewDirty=false;
            previewWork=std::async(std::launch::async,[p=std::move(p),free,candidates=std::move(candidates),anchor=std::move(anchor),
                    counts=std::move(counts),cooldown=std::move(cooldown),lookahead,queued=std::move(queued),queueAnchor=std::move(queueAnchor)]()mutable{
                if(!queued.empty()){
                    p.queueOrder=ss::playlist_queue_order(queued,p.point,p.seed,counts,queueAnchor?&*queueAnchor:nullptr);
                    p.queueBefore.reserve(queued.size());
                    for(const auto& row:queued)p.queueBefore.push_back(row.id);
                    for(size_t i=0;i<std::min<size_t>(8,p.queueOrder.size());++i){
                        const auto& t=queued.at(p.queueOrder[i]);
                        p.queueRows.push_back({{"id",t.id},{"title",t.title},{"artist",t.artist},
                            {"duration",t.duration},{"analyzed",!t.features.empty()}});
                    }
                }
                if(free){
                    p.order=ss::order_free(candidates,p.point,p.seed,cooldown,counts,lookahead,anchor?&*anchor:nullptr);
                    p.total=p.order.size();
                    p.full=true;
                }else{
                    p.total=candidates.size();
                    p.order=ss::order(candidates,p.point,p.seed,anchor?anchor->id:std::string{},counts,anchor?&*anchor:nullptr,size_t(8));
                    if(anchor&&p.order.size()>1&&p.order.front()==anchor->id)std::swap(p.order[0],p.order[1]);
                    p.full=(candidates.size()<=8);
                }
                return p;
            });
        }
    }
    json commit_preview(const std::string& token,std::vector<std::string> order){
        auto stale=[&]()->json{
            return {{"ok",false},{"code","stale_preview"},{"message","歌单或待播已变化，请核对新预览后再应用"}};
        };
        if(!preview||previewDirty||previewWork.valid()||preview->token.empty()||preview->token!=token)return stale();
        if(preview->revision!=revision||preview->source!=source||order.size()<preview->order.size()||
                !std::equal(preview->order.begin(),preview->order.end(),order.begin())){
            make_preview(json::object(),false);
            return stale();
        }
        if(preview->includeQueue){
            const auto current=priority_items();
            const auto& expected=preview->queueBefore;
            if(current.size()!=expected.size()||preview->queueOrder.size()!=expected.size()||
                    !std::equal(current.begin(),current.end(),expected.begin(),[](const auto& row,const auto& id){
                        return idof(row.m_handle)==id;
                    })){
                make_preview(json::object(),false);
                return stale();
            }
            // Commit the exact permutation shown. The host queue is replaced
            // before changing the source, so a rejected queue leaves it intact.
            if(!current.empty()){
                PriorityList reordered;
                reordered.reserve(current.size());
                for(auto index:preview->queueOrder)reordered.push_back(current.at(index));
                set_priority(reordered);
            }
        }
        round().preference=preview->point;
        round().remaining=std::move(order);
        preview.reset();previewDirty=false;
        set_mode(true);
        return {{"ok",true}};
    }
    void poll_apply(){
        if(!applyWork.valid()||applyWork.wait_for(std::chrono::seconds(0))!=std::future_status::ready)return;
        json result={{"ok",true}};
        try{
            auto done=applyWork.get();
            result=commit_preview(done.token,std::move(done.order));
        }catch(const std::exception& e){
            result={{"ok",false},{"error",e.what()},{"message",e.what()}};
        }
        if(applyRequest){
            if(applyRequest->id.empty()&&applyRequest->replyFile.empty()){applyRequest.reset();changed=true;publish();}
            else finish_deferred(applyRequest,std::move(result));
        }
    }
    void accrue(bool persistCounts=true){
        auto now=Clock::now();double delta=std::chrono::duration<double>(now-clock).count();clock=now;
        if(personalHistory&&personalReady&&personal.active()&&accountingPlaying&&!accountingPaused){
            auto elapsed=std::max(0.0,delta);personal.listen(elapsed);
            if(now-personalCheckpoint>=std::chrono::seconds(15)){personalCheckpoint=now;personalDirty=true;}
        }
        if(accountingPlaying&&!accountingPaused&&!statsCounted&&!nowId.empty()&&duration>0){
            listened+=std::max(0.0,delta);
            if(!source.empty()&&handles.count(nowId)&&listened>=std::min(2.0,duration/4))roundAudio[source]=true;
            if(listened>=std::min(60.0,duration/2)){
                recent[nowId].push_back(epoch());lifetime[nowId]=std::max(lifetime[nowId],countAtStart+1);
                if(auto it=trackIndex.find(nowId);it!=trackIndex.end()&&it->second<tracks.size())tracks[it->second].play_count=std::max(tracks[it->second].play_count,lifetime[nowId]);
                statsCounted=true;
                if(persistCounts)save();
            }
        }
    }

    void set_mode(bool smart,size_t order=0){
        auto pm=playlist_manager::get();
        if(order>=pm->playback_order_get_count())throw std::runtime_error("未知播放顺序");
        inside=true;enabled=smart;remove_owned_queue();
        if(smart||order>2)continuingSource.clear();
        pm->playback_order_set_active(smart?0:order);
        auto sourceIndex=index_of_source();
        if(!smart&&sourceIndex!=~size_t(0)){
            size_t playing=~size_t(0),current=~size_t(0);pm->get_playing_item_location(&playing,&current);
            // The SDK cannot rebind a playing item to another playlist without restarting
            // audio. A single queue entry rejoins the source at its real successor.
            // Random native modes choose freely; sequential modes must retain position.
            if(internal(playing)&&order<=2){
                metadb_handle_ptr h;size_t at=~size_t(0),count=pm->playlist_get_item_count(sourceIndex);
                if(playback_control::get()->get_now_playing(h)&&pm->playlist_find_item(sourceIndex,h,at)&&count){
                    nativeCursor={source,idof(h),at};
                    if(order!=0||at+1<count){
                        continuingSource=source;
                        continue_native_source();
                    }else{
                        continuingSource.clear();
                        // Last track in non-looping order: leave no managed successors.
                        pfc::bit_array_bittable tail(pm->playlist_get_item_count(playing));
                        for(size_t i=current+1;i<pm->playlist_get_item_count(playing);++i)tail.set(i,true);
                        pm->playlist_remove_items(playing,tail);pm->set_playing_playlist(playing);
                    }
                }else pm->set_playing_playlist(sourceIndex);
            }else pm->set_playing_playlist(sourceIndex);
        }
        inside=false;pendingMode.reset();invalidate();save(true);if(smart)rebuild();
    }
    void apply_native_appearance(){
        if(edition!="full"||!themeChromeReady)return;
        // Columns UI's View > Mode commands apply the setting through its live colour callbacks.
        constexpr GUID light{0x18f3f46b,0xb2ad,0x49b0,{0xa9,0x78,0x62,0x07,0xc0,0xd1,0x35,0x5b}};
        constexpr GUID dark{0x39913e3f,0xab8e,0x4678,{0x86,0x16,0x59,0x99,0x73,0x6f,0xe9,0xe0}};
        nativeAppearanceSynced=mainmenu_commands::g_execute(themeAppearance=="light"?light:dark);
    }
    void darken_frame(){
        auto panel=reinterpret_cast<HWND>(static_cast<uintptr_t>(themeWindow));DWORD process=0;
        if(!panel||!IsWindow(panel)||!GetWindowThreadProcessId(panel,&process)||process!=GetCurrentProcessId())return;
        auto rootWindow=GetAncestor(panel,GA_ROOT);
        for(auto w=panel;w&&w!=rootWindow;w=GetParent(w)){
            auto ex=GetWindowLongPtrW(w,GWL_EXSTYLE);auto style=GetWindowLongPtrW(w,GWL_STYLE);
            if(ex&(WS_EX_CLIENTEDGE|WS_EX_STATICEDGE)||style&WS_BORDER){
                SetWindowLongPtrW(w,GWL_EXSTYLE,ex&~(WS_EX_CLIENTEDGE|WS_EX_STATICEDGE));SetWindowLongPtrW(w,GWL_STYLE,style&~WS_BORDER);
                SetWindowPos(w,nullptr,0,0,0,0,SWP_NOMOVE|SWP_NOSIZE|SWP_NOZORDER|SWP_NOACTIVATE|SWP_FRAMECHANGED);
            }
        }
        if(auto module=LoadLibraryW(L"dwmapi.dll")){
            using SetAttribute=HRESULT(WINAPI*)(HWND,DWORD,LPCVOID,DWORD);
            if(auto set=reinterpret_cast<SetAttribute>(GetProcAddress(module,"DwmSetWindowAttribute"))){BOOL dark=themeAppearance!="light";COLORREF color=dark?RGB(0,0,0):RGB(238,242,240);set(rootWindow,20,&dark,sizeof(dark));set(rootWindow,34,&color,sizeof(color));}
            FreeLibrary(module);
        }
    }

    void cleanup_temporary_playlists(){
        auto pm=playlist_manager_v5::get();auto pc=playback_control::get();
        if(!pc->is_playing())remove_owned_queue();
        size_t playing=~size_t(0),item=~size_t(0);pm->get_playing_item_location(&playing,&item);
        pfc::list_t<t_playback_queue_item> queue;pm->queue_get_contents(queue);
        inside=true;
        for(size_t i=pm->get_playlist_count();i-->0;){
            pfc::string8 name;pm->playlist_get_name(i,name);
            bool managed=name==Managed,route=temporary_source_name(name);
            if(!managed&&!route)continue;
            auto guid=guidstr(pm->playlist_get_guid(i));
            if(route&&!temporarySources.count(guid))continue;
            // Preserve the selected source and its round across stop, shutdown and cold start.
            // Managed is a separate staging list and can still be discarded.
            if(route&&guid==source)continue;
            if(pc->is_playing()&&(i==playing||(managed&&enabled)||(route&&i==index_of_source())))continue;
            bool queued=false;for(auto& q:queue)if(q.m_playlist==i){queued=true;break;}
            if(queued)continue;
            if(pm->get_active_playlist()==i){
                for(size_t j=0;j<pm->get_playlist_count();++j){pfc::string8 other;pm->playlist_get_name(j,other);if(other!=Managed&&!temporary_source_name(other)){pm->set_active_playlist(j);break;}}
            }
            if(pm->remove_playlist(i)){
                if(route){temporarySources.erase(guid);rounds.erase(guid);roundAudio.erase(guid);if(name==Radio){radioSeedId.clear();radioSeedTitle.clear();radioSeedArtist.clear();}if(source==guid){source.clear();clear_tracks_state();previewBatch.reset();preview.reset();previewDirty=false;}}
                changed=true;
            }
        }
        inside=false;
        if(source.empty())select_fallback_source();
    }

    void remove_source_queue_duplicates(bool includeCurrent=false){
        auto pm=playlist_manager::get();
        pfc::list_t<t_playback_queue_item> queue;pm->queue_get_contents(queue);
        pfc::bit_array_bittable overlaps(queue.get_count());
        std::set<std::string> scheduled;
        if(enabled){
            const auto& remaining=round().remaining;
            scheduled.insert(remaining.begin(),remaining.end());
            if(includeCurrent&&handles.count(nowId))scheduled.insert(nowId);
        }
        bool any=false,bridgeUsed=false;
        for(size_t i=0;i<queue.get_count();++i){
            if(owned_queue(queue[i],bridgeUsed))continue;
            auto id=idof(queue[i].m_handle);
            if(enabled?scheduled.count(id):handles.count(id)){overlaps.set(i,true);any=true;}
        }
        std::erase_if(queueTail,[&](const auto& h){auto id=idof(h);return enabled?scheduled.count(id)>0:handles.count(id)>0;});
        if(any){
            pfc::vartoggle_t<bool> guard(inside,true);
            pm->queue_remove_mask(overlaps);
            refill_priority();
        }
    }

    void start_preserving_queue(size_t target,size_t index=0){
        auto pm=playlist_manager::get();
        pfc::list_t<t_playback_queue_item> queue;pm->queue_get_contents(queue);
        // Flush before the default action so it cannot start the old queue head
        // and then have that same entry restored as a future track.
        std::deque<metadb_handle_ptr> savedTail;
        savedTail.swap(queueTail);
        try{
            if(queue.get_count())pm->queue_flush();
            pm->playlist_execute_default_action(target,index);
        }catch(...){savedTail.swap(queueTail);restore_queue(queue);throw;}
        savedTail.swap(queueTail);
        restore_queue(queue);
    }
    void restore_queue(pfc::list_t<t_playback_queue_item>& queue){
        auto pm=playlist_manager::get();
        if(queue.get_count()){
            for(auto& item:queue){
                if(item.m_playlist<pm->get_playlist_count()&&item.m_item<pm->playlist_get_item_count(item.m_playlist)){
                    metadb_handle_ptr at;pm->playlist_get_item_handle(at,item.m_playlist,item.m_item);
                    if(at==item.m_handle){pm->queue_add_item_playlist(item.m_playlist,item.m_item);continue;}
                }
                pm->queue_add_item(item.m_handle);
            }
        }
    }

    bool replay_history(bool backwards){
        if(played.empty())return false;
        // Wait for the host to confirm the previous navigation before moving again.
        if(historyTarget)return true;
        size_t target=playedCursor;
        for(;;){
            if(backwards){if(target==0)return false;--target;}
            else if(++target>=played.size())return false;
            auto file=local_path(played[target]->get_path());
            std::error_code ec;
            if(filesystem::g_is_remote(played[target]->get_path())||fs::exists(file,ec))break;
        }
        auto pm=playlist_manager::get();
        auto managed=pm->find_or_create_playlist(Managed);
        remove_owned_queue();
        // Keep the currently playing row valid while the host changes tracks.
        metadb_handle_list one;one.add_item(played[target]);
        pm->playlist_insert_items(managed,0,one,pfc::bit_array_false());
        historyTarget=target;
        historyDeadline=Clock::now()+std::chrono::seconds(3);
        pendingSeek.reset();
        managedRequested=true;
        start_preserving_queue(managed);
        return true;
    }

    void play_source_playlist(size_t pi,bool allowResume=true,bool dedupeQueue=false){
        auto pm=playlist_manager_v5::get();auto pc=playback_control::get();
        auto chosen=guidstr(pm->playlist_get_guid(pi));
        size_t playing=~size_t(0),at=~size_t(0);pm->get_playing_item_location(&playing,&at);
        metadb_handle_ptr current;
        // Clicking the current smart source is a resume, never a replay or new round.
        if(allowResume&&enabled&&source==chosen&&pc->is_playing()&&(playing==pi||internal(playing))&&pc->get_now_playing(current)&&handles.count(idof(current))){
            if(dedupeQueue)remove_source_queue_duplicates(true);
            if(pc->is_paused())pc->pause(false);changed=true;return;
        }
        pendingSeek.reset();select_source(pi);remove_owned_queue();
        if(!enabled){if(dedupeQueue)remove_source_queue_duplicates();invalidate();start_preserving_queue(pi);return;}
        if(round().remaining.empty())next_round();
        metadb_handle_list all;for(auto& id:round().remaining)if(handles.count(id))all.add_item(handles[id]);
        if(!all.get_count())throw std::runtime_error("歌单中没有可播放的歌曲");
        if(dedupeQueue)remove_source_queue_duplicates();
        // Only the managed projection is replaced; user queue entries and saved seen/order survive.
        auto owned=pm->find_or_create_playlist(Managed);pm->playlist_clear(owned);
        pm->playlist_insert_items(owned,0,all,pfc::bit_array_false());pm->playback_order_set_active(0);
        invalidate();managedRequested=true;start_preserving_queue(owned);
    }

    void play_collection(const char* name,const metadb_handle_list& input,bool preserveOrder,const char* emptyMessage){
        metadb_handle_list all;
        std::set<std::string> identities;
        for(auto& handle:input)if(identities.insert(idof(handle)).second)all.add_item(handle);
        if(!all.get_count())throw std::runtime_error(emptyMessage);
        auto pm=playlist_manager_v5::get();auto pc=playback_control::get();
        auto pi=pm->find_playlist(name);
        bool unchanged=false;
        if(pi<pm->get_playlist_count()){
            metadb_handle_list previous;pm->playlist_get_all_items(pi,previous);
            if(previous.get_count()==all.get_count()){
                if(preserveOrder){
                    unchanged=true;
                    for(size_t i=0;i<all.get_count();++i)if(idof(previous[i])!=idof(all[i])){unchanged=false;break;}
                }else{
                    // The SDK does not promise a stable order for library enumeration.
                    std::set<std::string> previousIds;
                    for(auto& handle:previous)previousIds.insert(idof(handle));
                    unchanged=previousIds==identities;
                }
            }
            if(unchanged&&source==guidstr(pm->playlist_get_guid(pi))&&pc->is_playing()){
                remove_source_queue_duplicates(true);
                if(pc->is_paused())pc->pause(false);
                changed=true;
                return;
            }
        }
        if(!unchanged){
            pfc::vartoggle_t<bool> guard(inside,true);
            if(pi>=pm->get_playlist_count())pi=pm->find_or_create_playlist(name);
            pm->playlist_clear(pi);
            pm->playlist_insert_items(pi,0,all,pfc::bit_array_false());
        }
        play_source_playlist(pi,false,true);
    }

    void transport(native_ss::Transport action){
        using native_ss::Transport;
        auto pc=playback_control::get();
        if(action==Transport::previous){
            pendingSeek.reset();
            if(!enabled)pc->previous();
            else replay_history(true);
            return;
        }
        if(action==Transport::next&&enabled&&pc->is_playing()&&playedCursor+1<played.size()){
            pfc::list_t<t_playback_queue_item> queue;
            playlist_manager::get()->queue_get_contents(queue);
            bool bridgeUsed=false,userQueue=false;
            for(auto& item:queue)if(!owned_queue(item,bridgeUsed)){userQueue=true;break;}
            if(!userQueue&&replay_history(false))return;
        }
        if(!pc->is_playing()&&(action==Transport::play||action==Transport::play_pause)&&resume_session())return;
        if(action==Transport::next)pendingSeek.reset();
        if(pc->is_playing()||!enabled){
            if(action==Transport::next)pc->next();
            else if(action==Transport::play_pause)pc->play_or_pause();
            else pc->play_or_unpause();
            return;
        }
        // A transport command does not select a specific track.
        auto pm=playlist_manager::get();
        if(source.empty())select_source(pm->get_active_playlist());
        remove_owned_queue();
        if(pm->queue_get_count()){pc->next();return;}
        auto pi=index_of_source();
        if(pi>=pm->get_playlist_count()||internal(pi))throw std::runtime_error("请先选择一个可播放的歌单");
        play_source_playlist(pi);
    }

    auto library_sources(bool includeAutomatic=false){
        // Only the SDK's bulk handle enumeration belongs on the main thread.
        std::vector<std::unique_ptr<metadb_handle_list>> lists;
        auto new_list=[&]() -> metadb_handle_list& {
            return *lists.emplace_back(std::make_unique<metadb_handle_list>());
        };
        library_manager::get()->get_all_items(new_list());
        auto pm=playlist_manager::get();
        for(size_t p=0;p<pm->get_playlist_count();++p){
            if(!is_real_user_playlist(p)||(!includeAutomatic&&autoplaylist_manager::get()->is_client_present(p)))continue;
            pm->playlist_get_all_items(p,new_list());
        }
        return lists;
    }
    template<class Visitor> void visit_library_tracks(Visitor visit){
        std::unordered_set<std::string> seen;
        for(auto& items:library_sources())for(auto& h:*items){
            auto id=idof(h);
            if(seen.insert(id).second)visit(id,h);
        }
    }
    void finish_deferred(std::optional<ReplyTarget>& owner,json result){
        auto target=std::move(owner.value());
        owner.reset();
        if(target.webSession){
            if(web.visible()&&target.webSession==webSession)web_reply(target.webId,result);
            changed=true;
            return;
        }
        if(!target.replyFile.empty()){
            readyReplies.emplace(std::move(target.replyFile),std::move(result));
            flush_command_replies();
        }else if(lastRequest==target.id){
            response=std::move(result);
            changed=true;
            publish();
        }
    }
    using PriorityList=std::vector<t_playback_queue_item>;
    PriorityList priority_items(){
        PriorityList user;
        auto pm=playlist_manager::get();
        pfc::list_t<t_playback_queue_item> q;pm->queue_get_contents(q);
        user.reserve(q.get_count()+queueTail.size());
        bool bridge=false;
        for(auto& v:q)if(!owned_queue(v,bridge))user.push_back(v);
        for(auto& h:queueTail)user.push_back({h,~size_t(0),~size_t(0)});
        return user;
    }
    void set_priority(const PriorityList& user,bool append=false){
        const size_t front=std::min(queueWindow,user.size());
        std::deque<metadb_handle_ptr> tail;
        for(size_t i=front;i<user.size();++i)tail.push_back(user[i].m_handle);
        auto pm=playlist_manager::get();
        pfc::vartoggle_t<bool> guard(inside,true);
        std::exception_ptr failure;
        {
            pfc::vartoggle_t<bool> qguard(appendingPlaylists,true);
            remove_owned_queue();
            pfc::list_t<t_playback_queue_item> old,head;pm->queue_get_contents(old);
            for(size_t i=append?old.get_count():0;i<front;++i)head.add_item(user[i]);
            try{
                if(!append)pm->queue_flush();
                restore_queue(head);
                if(pm->queue_get_count()!=front)throw std::runtime_error("foobar2000 未接受全部歌曲");
                queueTail.swap(tail);
            }catch(...){
                failure=std::current_exception();
                if(!append){
                    pm->queue_flush();restore_queue(old);
                }else if(pm->queue_get_count()>old.get_count()){
                    pm->queue_remove_mask(pfc::bit_array_range(old.get_count(),pm->queue_get_count()-old.get_count()));
                }
            }
        }
        queue_changed(playback_queue_callback::changed_user_added);
        if(failure)std::rethrow_exception(failure);
    }
    void add_priority(const metadb_handle_list& items,bool next,const std::vector<size_t>* order=nullptr){
        auto existing=priority_items();
        PriorityList added;added.reserve(items.get_count());
        for(size_t i=0;i<items.get_count();++i)
            added.push_back({items[order?order->at(i):i],~size_t(0),~size_t(0)});
        existing.insert(next?existing.begin():existing.end(),added.begin(),added.end());
        set_priority(existing,!next);
    }
    void refill_priority(){
        if(queueTail.empty())return;
        auto pm=playlist_manager::get();
        if(pm->queue_get_count()>=queueWindow)return;
        // Do not reinsert the head or move any already queued manual pick.
        {
            pfc::vartoggle_t<bool> qguard(appendingPlaylists,true);
            remove_owned_queue();
            while(!queueTail.empty()&&pm->queue_get_count()<queueWindow){
                auto before=pm->queue_get_count();
                pm->queue_add_item(queueTail.front());
                if(pm->queue_get_count()<=before)break;
                queueTail.pop_front();
            }
        }
        queue_changed(playback_queue_callback::changed_user_added);
    }
    struct PlaylistBatch {
        metadb_handle_list items;
        std::vector<std::string> guids;
        bool next=false;
        ss::Point point{};
        std::optional<ss::Track> anchor;
        std::map<std::string,ss::TrackListeningSignal> signals;
        std::vector<ss::Track> rows;
        std::future<std::vector<size_t>> work;
    };
    std::unique_ptr<PlaylistBatch> playlistBatch,previewBatch;
    void collect_playlist_batch(PlaylistBatch& batch,const std::vector<std::string>& guids){
        auto pm=playlist_manager::get();
        std::set<size_t> seen;
        for(const auto& guid:guids){
            const auto index=edit_playlist_guid(guid);
            if(!seen.insert(index).second)continue;
            metadb_handle_list items;
            pm->playlist_get_all_items(index,items);
            batch.guids.push_back(guid);
            batch.items.add_items(items);
        }
        if(!batch.items.get_count())throw std::runtime_error("所选歌单没有歌曲");
    }
    json commit_playlist_batch(PlaylistBatch& batch,const std::vector<size_t>* order){
        const auto count=batch.items.get_count();
        if(order){
            PlaylistBatch current;
            collect_playlist_batch(current,batch.guids);
            if(order->size()!=count||current.items.get_count()!=count)
                throw std::runtime_error("歌单已变化，请重新加入");
            for(size_t i=0;i<count;++i)if(current.items[i]!=batch.items[i])
                throw std::runtime_error("歌单已变化，请重新加入");
        }
        // Commit against the live queue, so picks played during sorting stay consumed.
        auto before=priority_items();
        const auto total=before.size()+count;
        add_priority(batch.items,batch.next,order);
        if(web.visible()){webUndo=std::move(before);webUndoAt=webQueueRevision;webLast={};}
        return {{"ok",true},{"count",count},{"total",total},{"first",batch.next?1:total-count+1},
                {"queue_order",order?"smart":"native"},{"position",batch.next?"next":"tail"}};
    }
    void start_playlist_batch(const json& req,ReplyTarget owner,json& reply){
        if(playlistQueueRequest)throw std::runtime_error("上一批歌单仍在加入待播");
        // The v1 command without fields retains its original FIFO semantics.
        const auto mode=req.value("queue_order",std::string{"native"});
        const auto position=req.value("position",std::string{"tail"});
        if((mode!="native"&&mode!="follow"&&mode!="smart")||(position!="tail"&&position!="next"))
            throw std::runtime_error("不支持的待播方式");
        auto batch=std::make_unique<PlaylistBatch>();
        batch->next=position=="next";
        collect_playlist_batch(*batch,req.at("playlist_guids").get<std::vector<std::string>>());
        if(!(mode=="smart"||(mode=="follow"&&enabled))){
            reply=commit_playlist_batch(*batch,nullptr);
            return;
        }
        if(!source.empty())batch->point=round().preference;
        if(sigListening&&personalReady)batch->signals=ss::track_listening_signals(personal.history());
        metadb_handle_ptr anchor;
        playback_control::get()->get_now_playing(anchor);
        if(!batch->next){
            pfc::list_t<t_playback_queue_item> q;
            playlist_manager::get()->queue_get_contents(q);
            bool bridge=false;
            for(auto& row:q)if(!owned_queue(row,bridge))anchor=row.m_handle;
            if(!queueTail.empty())anchor=queueTail.back();
        }
        if(anchor.is_valid())batch->anchor=describe(anchor,&batch->signals,nullptr,true);
        batch->rows.reserve(batch->items.get_count());
        playlistBatch=std::move(batch);
        playlistQueueRequest=std::move(owner);
    }
    bool prepare_batch_rows(PlaylistBatch& batch){
        const auto until=Clock::now()+std::chrono::milliseconds(2);
        while(batch.rows.size()<batch.items.get_count()){
            auto h=batch.items[batch.rows.size()];
            if(const auto* known=track_by_id(idof(h))){
                batch.rows.push_back(*known);
                inject_signals(batch.rows.back(),&batch.signals);
            }else batch.rows.push_back(describe(h,&batch.signals,nullptr,true));
            if(batch.rows.size()%16==0&&Clock::now()>=until)return false;
        }
        return true;
    }
    void poll_playlist_batch(){
        if(!playlistQueueRequest)return;
        auto& batch=*playlistBatch;
        json reply;
        try{
            if(!batch.work.valid()){
                if(!prepare_batch_rows(batch))return;
                batch.work=std::async(std::launch::async,[rows=std::move(batch.rows),point=batch.point,
                        anchor=std::move(batch.anchor),randomSeed=seed(),counts=recent_counts()]{
                    return ss::playlist_queue_order(rows,point,randomSeed,counts,anchor?&*anchor:nullptr);
                });
                return;
            }
            if(batch.work.wait_for(std::chrono::seconds(0))!=std::future_status::ready)return;
            auto order=batch.work.get();
            reply=commit_playlist_batch(batch,&order);
        }catch(const std::exception& e){reply={{"ok",false},{"error",e.what()},{"message",e.what()}};}
        playlistBatch.reset();
        finish_deferred(playlistQueueRequest,std::move(reply));
    }
    void start_library_duplicates(ReplyTarget target){
        if(duplicateWork.valid())throw std::runtime_error("曲库体检正在进行");
        std::vector<std::string> qualified;
        for(const auto& event:personal.history())
            if(event.at("qualified").get<bool>())qualified.push_back(event.at("id").get_ref<const std::string&>());
        metadb_handle_ptr playing;
        auto pc=playback_control::get();
        const double length=pc->get_now_playing(playing)?pc->playback_get_length_ex():0;
        duplicateWork=std::async(std::launch::async,[lists=library_sources(),qualified=std::move(qualified),playing,length,life=alive]{
            std::unordered_map<std::string,unsigned> plays;
            for(const auto& id:qualified)++plays[id];
            std::unordered_set<std::string> seen;
            std::vector<ss::DuplicateCandidate> candidates;
            for(auto& list:lists)for(auto& h:*list){
                if(!life->load())return json{};
                const auto id=idof(h);
                if(!seen.insert(id).second)continue;
                ss::DuplicateCandidate row;
                row.track_id=id;
                metadb_info_container::ptr cached;
                if(h->get_info_ref(cached)){
                    const auto& info=cached->info();
                    if(auto title=info.meta_get("TITLE",0))row.title=title;
                    if(auto artist=info.meta_get("ARTIST",0))row.artist=artist;
                    row.duration=info.get_length();
                }
                if(!(row.duration>0)&&h==playing)row.duration=length;
                pfc::string8 path;
                row.path=filesystem::g_get_native_path(h->get_path(),path)?path.c_str():h->get_path();
                const fs::path file=wide(row.path);
                if(row.title.empty())row.title=narrow(file.stem().wstring());
                row.format=narrow(file.extension().wstring());
                if(!row.format.empty())row.format.erase(0,1);
                if(auto it=plays.find(id);it!=plays.end())row.play_count=it->second;
                candidates.push_back(std::move(row));
            }
            return ss::duplicate_report_json(ss::find_duplicate_groups(candidates));
        });
        duplicateRequest=std::move(target);
    }
    void poll_library_duplicates(){
        if(!duplicateWork.valid()||duplicateWork.wait_for(std::chrono::seconds(0))!=std::future_status::ready)return;
        json result;
        try{result=duplicateWork.get();}
        catch(const std::exception& e){result={{"ok",false},{"error",e.what()},{"message",e.what()}};}
        finish_deferred(duplicateRequest,std::move(result));
    }
    static bool valid_listening_day(const std::string& date){
        if(date.size()!=10||date[4]!='-'||date[7]!='-')return false;
        for(size_t i=0;i<date.size();++i)if(i!=4&&i!=7&&(date[i]<'0'||date[i]>'9'))return false;
        using namespace std::chrono;
        return year_month_day{year{std::stoi(date.substr(0,4))},month{unsigned(std::stoi(date.substr(5,2)))},
            day{unsigned(std::stoi(date.substr(8,2)))}}.ok();
    }
    void collect_smart_catalog(std::vector<ss::SmartTrackInput>& catalog,std::map<std::string,metadb_handle_ptr>& handleMap){
        catalog.clear();handleMap.clear();
        auto pm=playlist_manager::get();
        titleformat_object::ptr countScript;
        try{titleformat_compiler::get()->compile_safe(countScript,"$if2(%play_count%,0)");}catch(...){}
        auto addList=[&](const metadb_handle_list& list){
            for(auto& h:list){
                auto id=idof(h);
                if(id.empty()||handleMap.count(id))continue;
                handleMap.emplace(id,h);
                ss::SmartTrackInput item;item.id=id;
                file_info_impl info;
                if(h->get_info(info)){
                    item.duration=std::isfinite(info.get_length())&&info.get_length()>0?info.get_length():0.0;
                    auto get=[&](const char* k){auto p=info.meta_get(k,0);return p?std::string(p):std::string{};};
                    item.title=get("TITLE");item.artist=get("ARTIST");item.album=get("ALBUM");
                }
                if(item.title.empty())item.title=narrow(local_path(h->get_path()).stem().wstring());
                double pc=0.0;
                if(countScript.is_valid()){
                    try{pfc::string8 c;h->format_title(nullptr,c,countScript,nullptr);pc=std::max(0.0,std::stod(c.c_str()));}catch(...){}
                }
                if(auto lt=lifetime.find(id);lt!=lifetime.end())pc=std::max(pc,lt->second);
                item.play_count=pc;
                auto fp=fingerprint(h);
                if(cache.contains(fp)&&cache[fp].contains("features")){
                    try{item.features=cache[fp]["features"].get<std::vector<double>>();}catch(...){}
                }
                catalog.push_back(std::move(item));
            }
        };
        metadb_handle_list lib;library_manager::get()->get_all_items(lib);addList(lib);
        for(size_t i=0;i<pm->get_playlist_count();++i){
            pfc::string8 nm;pm->playlist_get_name(i,nm);
            if(nm==Managed||temporary_source_name(nm))continue;
            metadb_handle_list plItems;pm->playlist_get_all_items(i,plItems);addList(plItems);
        }
    }
    json smart_collections_query(const json& req){
        const auto limit=req.value("limit",size_t(0));
        const int64_t now=epoch();
        std::vector<ss::SmartTrackInput> catalog;std::map<std::string,metadb_handle_ptr> handleMap;
        collect_smart_catalog(catalog,handleMap);
        const uint64_t daySeed=static_cast<uint64_t>(now/86400);
        auto res=ss::build_smart_collections(catalog,personal.history(),personal.favorites(),now,limit,daySeed);
        return ss::smart_collections_json(res,now);
    }

    struct StatsSnapshot {
        std::deque<json> history;
        std::set<std::string> candidates;
        std::map<std::string,ss::ListeningCandidateMetadata> candidateMetadata;
        json context;
        int64_t now;
        json stats_query(const json& req){
            const auto from=req.at("from").get<std::string>(),to=req.at("to").get<std::string>();
            const auto order=req.value("order",std::string("score"));
            if(!valid_listening_day(from)||!valid_listening_day(to)||from>to)throw std::runtime_error("日期无效，请使用 YYYY-MM-DD");
            if(order!="score"&&order!="plays"&&order!="average"&&order!="switches")throw std::runtime_error("未知排行指标");
            auto offset=req.value("offset",size_t(0));
            auto limit=std::clamp(req.value("limit",size_t(20)),size_t(1),size_t(50));
            const bool ascending=req.value("ascending",false);
            const bool merge_by_track=req.value("merge_by_track",false);
            auto result=ss::listening_stats(history,candidates,from,to,order,ascending,offset,limit,
                ss::LocalListeningDay{},merge_by_track,now,&candidateMetadata);
            result.update(context);
            return result;
        }
    };
    std::future<json> statsWork;
    std::unique_ptr<StatsSnapshot> statsSnapshot;
    json statsParams;
    uint64_t statsRevision=0;
    void start_stats(const json& req,ReplyTarget target){
        if(edition!="full")throw std::runtime_error("此功能仅适用于完整版");
        if(!personalReady)throw std::runtime_error(personalError);
        if(statsRequest)throw std::runtime_error("聆听统计正在计算");
        auto input=std::make_unique<StatsSnapshot>();
        input->now=epoch();
        if(personal.expire(input->now))personalDirty=true;
        auto& result=input->context;
        result["recording"]=personalHistory;
        result["progress"]=nullptr;
        if(enabled&&!source.empty()&&!tracks.empty()){
            auto counts=recent_counts();
            std::array<unsigned,3> first{},remaining{};
            size_t index=0;
            for(auto& id:round().remaining){
                auto count=counts.find(id);
                auto bucket=count==counts.end()?0:std::min(2,count->second);
                ++remaining[bucket];
                if(index++<8)++first[bucket];
            }
            const auto pending=round().remaining.size();
            result["progress"]={{"source",source_name()},{"strategy",shuffleStrategy},{"cooldown",ss::cooldown_size(tracks.size())},{"total",tracks.size()},
                {"attempted",tracks.size()-std::min(tracks.size(),pending)},{"remaining",pending},
                {"point",round().preference},{"first",first},{"distribution",remaining}};
        }
        result["smart"]=enabled;
        statsParams=req;
        statsRevision=personal.revision();
        statsSnapshot=std::move(input);
        statsRequest=std::move(target);
    }
    void poll_stats(){
        if(!statsRequest)return;
        json reply;
        try{
            if(statsSnapshot){
                // Copy bounded batches on the owner thread. Never mix history revisions.
                auto& copy=statsSnapshot->history;
                if(statsRevision!=personal.revision()){
                    copy.clear();
                    statsRevision=personal.revision();
                    statsSnapshot->now=epoch();
                }
                const auto& history=personal.history();
                const auto until=Clock::now()+std::chrono::milliseconds(2);
                while(copy.size()<history.size()){
                    copy.push_back(history[copy.size()]);
                    if(copy.size()%64==0&&Clock::now()>=until)return;
                }
                std::vector<std::unique_ptr<metadb_handle_list>> lists;
                if(statsParams.value("ascending",false)&&statsParams.value("order",std::string{})=="plays")
                    lists=library_sources();
                statsWork=std::async(std::launch::async,[input=std::move(statsSnapshot),params=std::move(statsParams),
                    sources=std::move(lists),life=alive]()mutable{
                    auto owned=std::move(input);
                    auto handles=std::move(sources);
                    for(auto& items:handles)for(auto& h:*items){
                        if(!life->load())throw std::runtime_error("Cancelled");
                        auto id=idof(h);
                        if(!owned->candidates.insert(id).second)continue;
                        file_info_impl info;
                        ss::ListeningCandidateMetadata row;
                        if(h->get_info(info)){
                            if(auto v=info.meta_get("TITLE",0))row.title=v;
                            if(auto v=info.meta_get("ARTIST",0))row.artist=v;
                            if(auto v=info.meta_get("ALBUM",0))row.album=v;
                        }
                        if(row.title.empty())row.title=narrow(local_path(h->get_path()).stem().wstring());
                        owned->candidateMetadata.emplace(id,std::move(row));
                    }
                    return owned->stats_query(params);
                });
            }
            if(statsWork.wait_for(std::chrono::seconds(0))!=std::future_status::ready)return;
            reply={{"ok",true},{"stats",statsWork.get()}};
        }catch(const std::exception& e){
            statsSnapshot.reset();
            reply={{"ok",false},{"error",e.what()},{"message",e.what()}};
        }
        finish_deferred(statsRequest,std::move(reply));
    }

    void reload_lyrics_preferences(){
        prefetched={};
        if(lyricsTrack.is_valid()){
            const auto track=lyricsTrack;
            remember_lyrics_track(track);
        }else reset_lyrics_lookup();
    }
    void reload_after_restore(){
        desktopLyrics->apply_config(desktopLyricsConfig);
        reload_lyrics_preferences();
        lastStatePayload.clear();
        personalDirty=true;personalError.clear();
        metadb_handle_ptr playing;
        if(playback_control::get()->get_now_playing(playing)){
            if(personalHistory){personal.begin(personal_track(playing),epoch());personalDirty=true;}
            if(!statsCounted)countAtStart=describe(playing).play_count;
        }
        personalAwaitingStart=false;
        clock=Clock::now();
        metadataState=json::object();recycle.cancel();
        radioSeedId.clear();radioSeedTitle.clear();radioSeedArtist.clear();
        smartCollectionId.clear();smartCollectionTitle.clear();
        pendingMode.reset();eofManaged=false;
        previewBatch.reset();preview.reset();previewDirty=false;autoApply=false;++revision;
        scanner->pause(scanPaused);lastScan=Clock::now()-std::chrono::seconds(30);
        if(index_of_source()==~size_t(0))source.clear();
        if(source.empty())select_source(playlist_manager::get()->get_active_playlist());
        refresh();remove_owned_queue();rebuild();
        lyrics->set_light(themeAppearance=="light");
        if(edition=="full"){native_ss::set_settings_dark_mode(themeAppearance=="dark");apply_native_appearance();}
        globalHotkeys.apply(hotkeyConfig);
    }
    void emit_hotkey_notice(const std::string& action,const std::string& message,const char* level="info"){
        hotkeyNotice={{"seq",++hotkeyNoticeSeq},{"action",action},{"message",message},{"level",level}};
        changed=true;
    }
    void trigger_global_hotkey(const std::string& action){
        if(quitting||dispatchBusy)return;
        try{
            if(action=="favorite"||action=="later"){
                if(profileBlocked){emit_hotkey_notice(action,"请先恢复个人配置","error");publish();return;}
                if(edition!="full"||!native_ss::personal_library_enabled()){
                    emit_hotkey_notice(action,"请先在「设置 → 个人与统计」中启用收藏和稍后听","error");
                    publish();return;
                }
                const auto id=current_personal_id();
                if(id.empty()){emit_hotkey_notice(action,"当前没有可操作的曲目","error");publish();return;}
                const char* kind=action=="favorite"?"favorites":"later";
                const bool targetValue=!personal.contains(kind,id);
                dispatch({{"version",1},{"op","personal_set"},{"kind",kind},{"tracks",{id}},{"value",targetValue}});
                save_personal(true);save();
                emit_hotkey_notice(action,action=="favorite"?(targetValue?"已收藏":"已取消收藏"):(targetValue?"已加入稍后听":"已移出稍后听"));
                publish();return;
            }
            if(action=="shuffle_strategy"){
                if(profileBlocked)return;
                const std::string nextStrat=shuffleStrategy=="round"?"free":"round";
                dispatch({{"version",1},{"op","shuffle_strategy"},{"strategy",nextStrat}});
                emit_hotkey_notice(action,nextStrat=="free"?"已切换为自由随机":"已切换为整轮随机");
                publish();return;
            }
            if(action=="desktop_lyrics_toggle"||action=="desktop_lyrics_lock"){
                toggle_desktop_lyrics(action=="desktop_lyrics_lock");
                const char* message=action=="desktop_lyrics_lock"
                    ? (desktopLyricsConfig.locked?"已锁定桌面歌词":"已解锁桌面歌词")
                    : (desktopLyricsConfig.enabled?"已开启桌面歌词":"已关闭桌面歌词");
                emit_hotkey_notice(action,message);
                publish();return;
            }
            if(action=="play_pause"||action=="next"||action=="previous"){
                using native_ss::Transport;
                auto t=action=="play_pause"?Transport::play_pause:action=="next"?Transport::next:Transport::previous;
                transport(t);publish();return;
            }
        }catch(const std::exception& e){
            emit_hotkey_notice(action,e.what(),"error");
            publish();
        }
    }
    void require_readable_profile() const {
        if(profileBlocked||!storeReady||!personalReady)throw std::runtime_error("配置文件无法读取，请选择覆盖恢复");
    }
    void apply_desktop_lyrics_config(const dl::Config& config){
        if(profileBlocked||!storeReady)throw std::runtime_error("配置文件无法读取，请选择覆盖恢复");
        if(dl::save_config(config)==dl::save_config(desktopLyricsConfig))return;
        const bool wasResolving=lyrics_lookup_enabled();
        auto previous=desktopLyricsConfig;
        desktopLyricsConfig=config;
        try{save(true);}
        catch(...){desktopLyricsConfig=std::move(previous);save();throw;}
        if(config.experimental_lyrics!=previous.experimental_lyrics){
            reload_lyrics_preferences();
        }else if(config.experimental_lyrics&&(config.online_lyrics!=previous.online_lyrics||config.align_lyrics!=previous.align_lyrics)){
            prefetched={};
            reset_lyrics_lookup();
        }else if(wasResolving!=lyrics_lookup_enabled())reset_lyrics_lookup();
        else if(auto_lyrics_search_enabled()&&!previous.auto_search_eslyric&&!desktopLyrics->has_lyrics()){
            lyricsLookupPending=lyricsTrack.is_valid();
            lyricsMissingSince.reset();
        }
        desktopLyrics->apply_config(config);
        changed=true;
    }
    void toggle_desktop_lyrics(bool lock){
        dispatch({{"version",1},{"op","desktop_lyrics"},
            {lock?"locked":"enabled",lock?!desktopLyricsConfig.locked:!desktopLyricsConfig.enabled}});
    }
    void flush_profile_for_export(){
        require_readable_profile();
        accrue();personalDirty=true;save_personal(true);
        if(personalDirty)throw std::runtime_error(personalError);
        asyncWriter.flush_all();
        save(true);
    }
    void quiesce_metadata(){
        if(coverWork.valid())throw std::runtime_error("封面正在写入，请在完成后重试");
        // Joining the old worker also waits for its external cache-writing process to exit.
        auto idle=std::make_unique<native_ss::MetadataWorker>(root);
        metadata.swap(idle);
        idle.reset();
        for(auto& result:metadataState)if(result.value("pending",false))
            result.update({{"pending",false},{"ok",false},{"error","缓存操作已中断，请重试"}});
    }
    void refresh_edited_track(const metadb_handle_ptr& h){
        const auto id=idof(h);
        const auto row=personal_track(h);
        if(lastTrack.is_object()&&lastTrack.value("id",std::string{})==id)lastTrack.update(row);
        if(auto it=trackIndex.find(id);it!=trackIndex.end()&&it->second<tracks.size()){
            auto& track=tracks[it->second];
            track.title=row.at("title");track.artist=row.at("artist");track.duration=row.at("duration");
            file_info_impl info;
            if(h->get_info(info)){auto genre=info.meta_get("GENRE",0);track.genre=genre?genre:"";}
        }
    }
    void start_cover_edit(const json& req,const std::string& id,ReplyTarget target,json& response){
        namespace tc=native_ss::tag_cover;
        if(coverWork.valid())throw std::runtime_error("已有封面正在保存");
        auto path=fs::path(wide(req.value("image_path",std::string{})));
        if(req.value("browse",false)||path.empty()){
            auto choice=tc::browse_cover_image_dialog(core_api::get_main_window());
            if(!choice){response["cancelled"]=true;return;}
            path=*choice;
        }
        coverWork=metadata->enqueue_cover_edit([id,path,manifest=root/L"covers.json",aborter=&coverAbort]{
            metadb_handle_ptr handle;
            const auto valid=tc::validate_sdk_editable_track(id,handle,*aborter);
            if(!valid.ok)throw std::runtime_error(valid.error);
            const auto image=tc::validate_and_read_cover_image(path);
            const std::vector<std::string> keys{id,tc::detail::path_to_utf8(valid.native_path)+"|"+std::to_string(valid.parsed.subsong)};
            tc::write_embedded_cover(handle,image,*aborter);
            return tc::cover_cache_reply(manifest,id,keys);
        });
        coverRequest=std::move(target);
    }
    void pump_cover_edit(){
        if(!coverWork.valid()||coverWork.wait_for(std::chrono::seconds(0))!=std::future_status::ready)return;
        json result;
        try{
            result=coverWork.get();
            auto handle=handle_id(result.at("updated_track_id").get<std::string>());
            native_ss::tag_cover::refresh_cover_metadata(handle);
            refresh_edited_track(handle);
        }catch(const std::exception& e){
            std::string message=e.what();
            if(result.is_object()&&result.value("audio_committed",false)){
                message=result.value("error",std::string("封面已写入"))+"，曲目信息刷新失败："+message;
            }else result=json::object();
            result.update({{"ok",false},{"error",message},{"message",message}});
        }
        finish_deferred(coverRequest,std::move(result));
    }
    void finish_tag_edit(const metadb_handle_ptr& handle,const std::string& id,
                         const native_ss::tag_cover::NormalizedTags& tags,bool ok,const std::string& why){
        json result={{"id",tagRequest->id},{"request_id",tagRequest->id},{"track_id",id},{"pending",false},{"ok",ok}};
        if(ok){
            result.update({{"updated_track_id",id},{"tags",tags.fields}});
            try{refresh_edited_track(handle);}catch(const std::exception& e){console::print(e.what());}
        }else result.update({{"error",why},{"message",why}});
        if(tagRequest->replyFile.empty()){
            tagEdit=std::move(result);
            tagRequest.reset();
            publish();
        }else finish_deferred(tagRequest,std::move(result));
    }
    void edit_track(const json& req,bool cover,const fs::path& replyFile,json& response){
        namespace tc=native_ss::tag_cover;
        if(profileBlocked)throw std::runtime_error("请先恢复个人配置");
        const auto id=req.at("track_id").get<std::string>();
        ReplyTarget target{req.at("id").get<std::string>(),replyFile};
        if(cover){start_cover_edit(req,id,std::move(target),response);return;}
        if(tagRequest)throw std::runtime_error("已有标签正在保存");
        auto tags=tc::validate_and_normalize_tags(req.at("tags"));
        tagRequest=target;
        if(replyFile.empty())tagEdit={{"id",target.id},{"request_id",target.id},{"track_id",id},{"pending",true}};
        response.update({{"pending",true},{"track_id",id}});
        try{
            tc::prepare_tag_target_async(id,alive,[this,id,tags=std::move(tags)](metadb_handle_ptr handle,const std::string& error){
                if(!error.empty()){finish_tag_edit(handle,id,tags,false,error);return;}
                try{
                    tc::begin_update_tags_async(handle,tags,alive,[this,life=alive,handle,id,tags](bool ok,const std::string& why){
                        fb2k::inMainThread([this,life,handle,id,tags,ok,why]{
                            if(life->load())finish_tag_edit(handle,id,tags,ok,why);
                        });
                    });
                }catch(const std::exception& e){finish_tag_edit(handle,id,tags,false,e.what());}
            });
        }catch(...){tagRequest.reset();if(replyFile.empty())tagEdit=nullptr;throw;}
    }
    struct DialogGuard {
        bool& busy;
        explicit DialogGuard(bool& flag):busy(flag){busy=true;}
        ~DialogGuard(){busy=false;}
    };
    void play_matched_list(const metadb_handle_list& list,size_t item,std::optional<double> seek,
                           const fs::path& replyFile,json& response){
        remember_return_source();
        auto pm=playlist_manager::get();auto pi=pm->find_or_create_playlist("__verdant_np__");
        pm->playlist_clear(pi);
        pm->playlist_insert_items(pi,0,list,pfc::bit_array_false());
        json play={{"version",1},{"op","play"},{"playlist",pi},{"item",item}};
        if(seek)play["seek_seconds"]=*seek;
        dispatch(play,replyFile,response);
    }
    void dispatch(const json& req,const fs::path& replyFile,json& response){
        if(dispatchBusy)throw std::runtime_error("请先完成当前操作");
        const auto op=req.value("op",std::string("state"));response={{"ok",true}};
        if(req.value("version",0)!=1)throw std::runtime_error("不支持的接口版本");
        if(req.contains("theme_version")){
            const auto previousWindow = themeWindow;
            themeVersion = req.at("theme_version").get<std::string>();
            themeWindow = req.value("theme_window", uint64_t(0));
            if(themeWindow!=previousWindow)nativeAppearanceSynced=false;
            themeUIWizard = req.value("ui_wizard", false);
            const auto panel = reinterpret_cast<HWND>(static_cast<uintptr_t>(themeWindow));
            hoverFocus.set_surface(web.visible()?nullptr:panel);
            // A state handshake can reinitialize chrome for the same window.
            if (previousWindow != themeWindow || op == "state") darken_frame();
            reader.attach(panel);
            readerAction=nullptr;
        }
        if(!readerAction.is_null()&&req.contains("theme_accessibility_ack")&&req.at("theme_accessibility_ack")==readerAction.at("serial"))
            readerAction=nullptr;
        if(req.contains("theme_accessibility"))reader.update(req.at("theme_accessibility"));
        if(req.contains("theme_chrome_ready")){
            const bool ready = req.at("theme_chrome_ready").get<bool>();
            const bool readinessChanged = themeChromeReady != ready;
            themeChromeReady = ready;
            if(!ready)nativeAppearanceSynced=false;
            const bool needsAppearanceSync = ready && !nativeAppearanceSynced;
            if (needsAppearanceSync) apply_native_appearance();
            if (readinessChanged || op == "state" || (needsAppearanceSync && nativeAppearanceSynced))
                darken_frame();
        }
        if(req.contains("theme_color")){
            auto mode=req.at("theme_color").get<std::string>();
            if(mode=="light"||mode=="dark")themeRenderedAppearance=mode;
        }
        if(req.contains("theme_layout")){auto input=req.at("theme_layout");for(auto key:{"width","height","nav","right","info","tools","density","row_height","cover_size","reset"})if(input.contains(key)&&input[key].is_number())themeLayout[key]=input[key];}
        if(req.contains("queue_limit")&&req["queue_limit"].is_number_unsigned()){
            stateQueueLimit=std::clamp(req["queue_limit"].get<size_t>(),size_t(1),size_t(500));
        }
        if(op=="web_frontend"){
            if(edition!="full")throw std::runtime_error("新版界面仅适用于完整版");
            if(!req.at("enabled").get<bool>())web_close();
            else if(!web.active()){
                web.open(web_panel(),req.value("top",44),root);
                webDestination.clear();
                webImmersive=false;
                ++webSession;
                webReduce=req.value("reduce",false);
                webWatch=std::make_unique<WebWatch>();
                webLast={};
            }
        }
        else if(op=="theme_appearance"){
            if(edition!="full")throw std::runtime_error("外观切换仅适用于完整主题版");
            auto mode=req.at("appearance").get<std::string>();
            if(mode!="light"&&mode!="dark")throw std::runtime_error("不支持的主题外观");
            themeAppearance=mode;native_ss::set_settings_dark_mode(mode=="dark");apply_native_appearance();lyrics->set_light(mode=="light");darken_frame();save(true);response["appearance"]=mode;
        }
        else if(op=="open"){++uiOpen;make_preview(req,true);}
        else if(op=="metadata"){
            auto task=req.value("task",std::string{});if(task!="search"&&task!="artist_lookup"&&task!="artist_confirm"&&task!="artist_auto"&&task!="covers")throw std::runtime_error("未知信息任务");
            if(profileBlocked)throw std::runtime_error("请先恢复个人配置");
            if(task=="covers"&&coverWork.valid()){
                const std::string message="封面正在写入，稍后可重新查询";
                metadataState[task]={{"pending",false},{"ok",false},{"id",req.at("id")},{"error",message}};
                throw std::runtime_error(message);
            }
            metadataState[task]={{"pending",true},{"id",req.value("id",std::string{})}};metadata->enqueue(req);
        }
        else if(op=="preview")make_preview(req,false);
        else if(op=="apply"){
            if(applyWork.valid()){response={{"ok",false},{"code","stale_preview"},{"message","正在应用预览，请稍候"}};changed=true;return;}
            if(!preview||previewDirty||previewWork.valid()||preview->token.empty()||req.value("token",std::string{})!=preview->token){if(!preview)make_preview(req,true);response={{"ok",false},{"code","stale_preview"},{"message","预览已更新，请等待刷新后再次应用"}};changed=true;return;}
            if(preview->revision!=revision||preview->source!=source){auto p=preview->point;make_preview({{"x",p.x},{"y",p.y}},false);response={{"ok",false},{"code","stale_preview"},{"message","播放状态已变化，预览已刷新，请再次应用"}};return;}
            if(preview->full){
                response=commit_preview(preview->token,preview->order);
            }else{
                const auto token=preview->token;
                const auto point=preview->point;
                const auto randomSeed=preview->seed;
                auto candidates=remaining_tracks();
                std::optional<ss::Track> anchor;
                if(const auto* t=track_by_id(nowId))anchor=*t;
                auto counts=recent_counts();
                applyRequest=ReplyTarget{req.value("id",std::string{}),replyFile};
                applyWork=std::async(std::launch::async,[token,point,randomSeed,candidates=std::move(candidates),anchor=std::move(anchor),counts=std::move(counts)]()mutable{
                    ApplyResult r;r.token=token;
                    r.order=ss::order(candidates,point,randomSeed,anchor?anchor->id:std::string{},counts,anchor?&*anchor:nullptr);
                    if(anchor&&r.order.size()>1&&r.order.front()==anchor->id)std::swap(r.order[0],r.order[1]);
                    return r;
                });
            }
        }
        else if(op=="cancel"){previewBatch.reset();preview.reset();previewDirty=false;autoApply=false;}
        else if(op=="preset"){make_preview(req,true);autoApply=true;}
        else if(op=="personal_config"){
            if(edition!="full")throw std::runtime_error("此功能仅适用于完整版");
            native_ss::set_personal_library_enabled(req.at("enabled").get<bool>());
        }
        else if(op=="open_shortcuts"||op=="keyboard_shortcuts"){
            ui_control::get()->show_preferences(preferences_page::guid_keyboard_shortcuts);
        }
        else if(op=="autoplaylist_folder"){
            namespace af=native_ss::autoplaylist_folder;
            DialogGuard guard(dispatchBusy);
            fs::path folder=wide(req.value("path",std::string{}));
            if(req.value("browse",false)||folder.empty()){
                auto picked=af::pick_folder_dialog(core_api::get_main_window());
                if(!picked){response["cancelled"]=true;return;}
                folder=*picked;
            }
            folder=af::normalize_folder_path(folder);
            if(!folder.is_absolute()||!fs::is_directory(folder))throw std::runtime_error("所选文件夹不存在");
            const std::string query=af::build_folder_query(folder);
            if(query.empty())throw std::runtime_error("无法生成智能列表规则");
            const std::string sort=req.value("sort",std::string(af::kDefaultSort));
            auto pm=playlist_manager_v5::get();
            auto apm=autoplaylist_manager::get();
            auto unique_name=[&](std::string base,size_t skipIdx){
                if(base.empty()||base==Managed||base=="__verdant_np__"||base==Library||base==Artist||base==Album||base==Radio||base==SmartCollection)
                    base="智能歌单";
                auto exists=[&](const std::string& candidate){
                    for(size_t i=0;i<pm->get_playlist_count();++i){
                        if(i==skipIdx)continue;
                        pfc::string8 nm;pm->playlist_get_name(i,nm);
                        if(candidate==nm.c_str())return true;
                    }
                    return false;
                };
                if(!exists(base))return base;
                for(int k=2;k<1000;++k){
                    auto cand=base+" "+std::to_string(k);
                    if(!exists(cand))return cand;
                }
                return base;
            };
            size_t pi=~size_t(0);
            bool created=false;
            if(req.contains("playlist_guid")&&req["playlist_guid"].is_string()&&!req["playlist_guid"].get_ref<const std::string&>().empty()){
                pi=edit_playlist_guid(req["playlist_guid"].get<std::string>());
                pfc::string8 curName;pm->playlist_get_name(pi,curName);
                std::string curStr=curName.c_str();
                if(req.contains("name")&&req["name"].is_string()&&!req["name"].get_ref<const std::string&>().empty()){
                    auto renamed=unique_name(req["name"].get<std::string>(),pi);
                    pm->playlist_rename(pi,renamed.c_str(),renamed.size());
                }else if(curStr.rfind("新建歌单",0)==0){
                    auto renamed=unique_name(af::folder_display_name(folder),pi);
                    pm->playlist_rename(pi,renamed.c_str(),renamed.size());
                }
                if(apm->is_client_present(pi))apm->remove_client(pi);
            }else{
                std::string desired=req.value("name",std::string{});
                if(desired.empty())desired=af::folder_display_name(folder);
                desired=unique_name(std::move(desired),~size_t(0));
                pi=pm->create_playlist(desired.c_str(),desired.size(),pm->get_playlist_count());
                created=true;
            }
            try{
                apm->add_client_simple(query.c_str(),sort.c_str(),pi,0);
            }catch(const std::exception& e){
                if(created)pm->remove_playlist(pi);
                throw std::runtime_error(std::string("创建智能列表失败：")+e.what());
            }
            pm->set_active_playlist(pi);
            pfc::string8 finalName;pm->playlist_get_name(pi,finalName);
            const auto roots=af::read_library_roots(root.parent_path());
            const bool inLibrary=af::is_folder_in_roots(folder,roots);
            const size_t count=pm->playlist_get_item_count(pi);
            std::string warning;
            if(!inLibrary&&count==0){
                warning="该文件夹尚未加入音乐库监控目录，请在「设置 → 高级 → 音乐库监控目录」添加后自动同步";
            }
            response["playlist"]=pi;
            response["guid"]=guidstr(pm->playlist_get_guid(pi));
            response["name"]=finalName.c_str();
            response["path"]=af::wide_to_utf8(folder.wstring());
            response["query"]=query;
            response["count"]=count;
            response["in_library"]=inLibrary;
            response["warning"]=warning;
            changed=true;
        }
        else if(op=="desktop_lyrics"){
            auto config=desktopLyricsConfig;
            dl::apply_patch(config,req);
            apply_desktop_lyrics_config(config);
            response["desktop_lyrics"]=desktopLyrics->snapshot();
        }
        else if(op=="global_hotkeys"){
            auto next=hotkeyConfig;
            if(req.value("reset",false))next=native_ss::hotkeys::default_config();
            if(req.contains("enabled")&&req["enabled"].is_boolean())next.enabled=req["enabled"].get<bool>();
            auto apply_binding=[&](const std::string& action,const std::string& raw){
                if(!native_ss::hotkeys::is_known_action(action))throw std::runtime_error("未知快捷键动作");
                auto parsed=native_ss::hotkeys::parse_hotkey(raw);
                if(!parsed)throw std::runtime_error("快捷键格式无效，请使用 Ctrl / Alt / Win 组合键或功能键");
                next.bindings[action]=native_ss::hotkeys::format_hotkey(*parsed);
            };
            if(req.contains("action")&&req["action"].is_string()){
                apply_binding(req["action"].get<std::string>(),req.value("key",std::string{}));
            }
            if(req.contains("bindings")&&req["bindings"].is_object()){
                for(const auto& [k,v]:req["bindings"].items()){
                    if(v.is_string())apply_binding(k,v.get<std::string>());
                }
            }
            hotkeyConfig=std::move(next);
            globalHotkeys.apply(hotkeyConfig);
            hotkeyConfig=globalHotkeys.config();
            save(true);
            response["global_hotkeys"]=globalHotkeys.snapshot();
            changed=true;
        }
        else if(op=="mini_player"){
            const auto options=native_ss::mini_player::parse_request(req);
            miniPlayer.apply(core_api::get_main_window(),options.enabled,options.pin);
            response["mini_player"]=miniPlayer.snapshot();
        }
        else if(op=="library_duplicates"){start_library_duplicates({req.at("id").get<std::string>(),replyFile});}
        else if(op=="open_folder"||op=="reveal_track"){
            fs::path path;
            if(req.contains("track_id")){
                auto h=handle_id(req.at("track_id").get<std::string>());
                pfc::string8 local;
                if(!filesystem::g_get_native_path(h->get_path(),local))throw std::runtime_error("仅支持定位本地文件");
                path=wide(local.c_str());
            }else path=wide(req.at("path").get<std::string>());
            if(!path.is_absolute()||!fs::is_regular_file(path))throw std::runtime_error("本地文件不存在");
            PIDLIST_ABSOLUTE pidl=nullptr;
            auto hr=SHParseDisplayName(path.c_str(),nullptr,&pidl,0,nullptr);
            if(SUCCEEDED(hr)){hr=SHOpenFolderAndSelectItems(pidl,0,nullptr,0);CoTaskMemFree(pidl);}
            if(FAILED(hr))throw std::runtime_error("无法在资源管理器中定位文件");
        }
        else if(op=="update_tags"||op=="update_cover"){
            DialogGuard guard(dispatchBusy);
            edit_track(req,op=="update_cover",replyFile,response);
        }
        else if(op=="dsp_state")response["dsp"]=native_ss::dsp_panel::query_state();
        else if(op=="dsp_update"){response["dsp"]=native_ss::dsp_panel::apply_update(req);changed=true;}
        else if(op=="backup_export"||op=="backup_import"){
            DialogGuard guard(dispatchBusy);
            bool exporting=op=="backup_export";
            auto mode=exporting?std::string{}:req.at("mode").get<std::string>();
            if(!exporting&&mode!="merge"&&mode!="overwrite")throw std::runtime_error("未知的恢复模式");
            fs::path path=wide(req.value("path",std::string{}));
            if(req.value("browse",false)||path.empty()){
                auto selected=backup_dialog(exporting);
                if(!selected){response["cancelled"]=true;return;}
                path=*selected;
            }
            if(exporting){
                flush_profile_for_export();
                quiesce_metadata();
                response=export_profile_backup(root,path,epoch());
                lastBackupAt=response.at("created_at");lastBackupPath=response.at("path");
            }else{
                try{
                    response=native_ss::backup::import_backup(root,path,mode,epoch(),[&]{
                        quiesce_metadata();
                        asyncWriter.flush_all();
                        finish_personal_write(true);
                        if(mode=="overwrite")return json::object();
                        require_readable_profile();
                        accrue(false);
                        return json{{"personal.json",personal.dump()},{"store.json",store_document()}};
                    });
                }
                catch(...){std::error_code ec;profileBlocked=profileBlocked||fs::exists(root/native_ss::backup::journal_name,ec)||bool(ec);throw;}
                profileBlocked=true; // Do not overwrite the restored files if reloading fails.
                auto document=readjson(root/L"personal.json",true);
                // A different collection can have the same revision as a cached UI page.
                if(document.at("revision")==personal.revision()){
                    const auto old=personal.revision();
                    document["revision"]=old==UINT64_MAX?uint64_t(0):old+1;
                }
                personal.load(document,epoch());
                load_store(readjson(root/L"store.json",true),false);
                personalReady=true;
                storeReady=true;
                reload_after_restore();
                profileBlocked=false;
                lastRestoreAt=response.at("restored_at");
            }
            save(true);publish();
        }
        else if(op=="listening_stats"){start_stats(req,{req.at("id").get<std::string>(),replyFile});}
        else if(op=="listening_stats_config"){
            if(edition!="full")throw std::runtime_error("此功能仅适用于完整版");
            native_ss::set_listening_stats_enabled(req.at("enabled").get<bool>());
        }
        else if(op=="personal_list"){
            if(!personalReady)throw std::runtime_error(personalError);
            response["personal"]=personal.page(req.at("kind").get<std::string>(),req.value("offset",size_t(0)),req.value("limit",size_t(50)));
        }
        else if(op=="personal_flags"){
            if(!personalReady)throw std::runtime_error(personalError);
            response["personal_flags"]=personal.flags(req.at("tracks").get<std::vector<std::string>>());
        }
        else if(op=="personal_set"){
            if(edition!="full"||!native_ss::personal_library_enabled())throw std::runtime_error("请先在插件设置中启用播放历史、收藏和稍后听");
            if(!personalReady||profileBlocked)throw std::runtime_error(personalError.empty()?"请先恢复个人配置":personalError);
            auto kind=req.at("kind").get<std::string>();auto list=selected_handles(req);
            if(list.get_count()>1024)throw std::runtime_error("每次最多操作1024首歌曲");
            std::vector<json> rows;for(auto& h:list)rows.push_back(personal_track(h));
            bool value;if(req.contains("value")){value=req.at("value").get<bool>();}
            else{if(rows.size()!=1)throw std::runtime_error("批量操作需要明确添加或移除");value=!personal.contains(kind,rows.front().at("id").get<std::string>());}
            if(personal.set(kind,rows,value,epoch())){
                personalDirty=true;
                if(kind=="favorites"){
                    refresh_track_signals();
                    invalidate();
                }
                changed=true;
            }
        }
        else if(op=="scan_retry"){
            for(auto it=cache.begin();it!=cache.end();){if(!it.value().contains("features"))it=cache.erase(it);else ++it;}
            recompute_scan_counts();
            lastScan=Clock::now()-std::chrono::seconds(30);
            featuresDirty=true;changed=true;
            flush_features();
        }
        else if(op=="restart"){if(source.empty())select_source(playlist_manager::get()->get_active_playlist());if(!source.empty()){next_round();if(!nowId.empty()){if(free_mode()){ss::consume_free(round(),nowId,ss::cooldown_size(tracks.size()));topup_free(false);}else ss::consume(round(),nowId);}invalidate();rebuild();}}
        else if(op=="enable"){enabled=req.value("enabled",true);if(enabled){if(source.empty())select_source(playlist_manager::get()->get_active_playlist());rebuild();}else remove_owned_queue();invalidate();}
        else if(op=="playback_mode")set_mode(req.value("mode",std::string("smart"))=="smart",req.value("order",size_t(0)));
        else if(op=="shuffle_strategy"){
            auto strat=req.at("strategy").get<std::string>();
            if(strat!="round"&&strat!="free")throw std::runtime_error("未知的随机策略");
            if(shuffleStrategy!=strat){
                shuffleStrategy=strat;
                if(!source.empty()&&!tracks.empty()){
                    if(free_mode())topup_free(true);
                    else{
                        std::unordered_set<std::string> seenSet(round().seen.begin(),round().seen.end()),used;
                        auto& rem=round().remaining;
                        rem.erase(std::remove_if(rem.begin(),rem.end(),[&](const auto& id){return seenSet.count(id)||!used.insert(id).second;}),rem.end());
                        ss::reconcile(round(),tracks,seed(),recent_counts());
                        if(rem.empty())next_round();
                    }
                }
                invalidate();save(true);rebuild();
            }
            response["shuffle_strategy"]=shuffleStrategy;
        }
        else if(op=="preference_signals"){
            bool nextFav=sigFavorites,nextListen=sigListening;
            if(req.contains("enabled")&&req["enabled"].is_boolean()){
                const bool v=req["enabled"].get<bool>();
                nextFav=v;nextListen=v;
            }
            if(req.contains("favorites")&&req["favorites"].is_boolean())nextFav=req["favorites"].get<bool>();
            if(req.contains("listening")&&req["listening"].is_boolean())nextListen=req["listening"].get<bool>();
            const bool updated=(nextFav!=sigFavorites)||(nextListen!=sigListening);
            sigFavorites=nextFav;sigListening=nextListen;
            if(updated){
                refresh_track_signals();
                if(!source.empty()&&!tracks.empty()){
                    if(free_mode())topup_free(true);
                    else if(round().preference.x!=0||round().preference.y!=0){
                        auto rem=remaining_tracks();
                        const ss::Track* anchor=track_by_id(!nowId.empty()?nowId:round().last);
                        if(!rem.empty()){
                            round().remaining=ss::order(rem,round().preference,seed(),anchor?anchor->id:std::string{},recent_counts(),anchor);
                            if(anchor&&round().remaining.size()>1&&round().remaining.front()==anchor->id)std::swap(round().remaining[0],round().remaining[1]);
                        }
                    }
                }
                invalidate();save(true);rebuild();
            }
            response["preference_signals"]={{"favorites",sigFavorites},{"listening",sigListening}};
        }
        else if(op=="scan_pause"){scanPaused=req.value("paused",!scanPaused);scanner->pause(scanPaused);if(!scanPaused)lastScan=Clock::now()-std::chrono::seconds(30);save(true);}
        else if(op=="playlist_reorder"){
            auto pm=playlist_manager_v5::get();auto expected=req.at("expected").get<std::vector<std::string>>();
            if(expected.size()!=pm->get_playlist_count())throw std::runtime_error("歌单列表已变化");
            for(size_t i=0;i<expected.size();++i)if(expected[i]!=guidstr(pm->playlist_get_guid(i)))throw std::runtime_error("歌单列表已变化");
            auto order=checked_order(req.at("order"),expected.size());if(!pm->reorder(order.data(),order.size()))throw std::runtime_error("歌单排序未被接受");
        }
        else if(op=="track_reorder"){
            auto pi=edit_playlist(req);auto pm=playlist_manager::get();if(!playlist_reorderable(pi))throw std::runtime_error("此歌单已锁定歌曲顺序");
            metadb_handle_list list;pm->playlist_get_all_items(pi,list);auto expected=req.at("expected").get<std::vector<std::string>>();
            if(expected.size()!=list.get_count())throw std::runtime_error("歌曲列表已变化");for(size_t i=0;i<expected.size();++i)if(expected[i]!=idof(list[i]))throw std::runtime_error("歌曲列表已变化");
            auto order=checked_order(req.at("order"),list.get_count());pm->playlist_undo_backup(pi);if(!pm->playlist_reorder_items(pi,order.data(),order.size()))throw std::runtime_error("歌曲排序未被接受");
        }
        else if(op=="tracks_transfer"){
            auto pm=playlist_manager::get();auto list=selected_handles(req);bool move=req.value("move",false);size_t from=~size_t(0);
            if(move){from=edit_playlist(req);if(!playlist_writable(from))throw std::runtime_error("智能或锁定歌单只能复制歌曲");}
            bool create=req.value("new_playlist",false);size_t target;
            if(create){auto name=req.value("name",std::string("所选歌曲"));if(name.empty()||name==Managed||name=="__verdant_np__"||name==Library||name==Artist||name==Album||name==Radio||name==SmartCollection)throw std::runtime_error("歌单名称无效");target=pm->create_playlist(name.c_str(),name.size(),pm->get_playlist_count());}
            else target=edit_playlist(req,"target_guid");
            if(target==from)throw std::runtime_error("来源和目标歌单相同");if(!playlist_writable(target))throw std::runtime_error("目标歌单不接受添加歌曲");
            auto beforeCount=pm->playlist_get_item_count(target);pm->playlist_undo_backup(target);pm->playlist_insert_items(target,beforeCount,list,pfc::bit_array_false());
            if(pm->playlist_get_item_count(target)!=beforeCount+list.get_count()){pm->playlist_undo_restore(target);if(create)pm->remove_playlist(target);throw std::runtime_error("添加歌曲失败，已还原目标歌单");}
            if(move){pfc::bit_array_bittable mask(pm->playlist_get_item_count(from));for(auto i:req.at("items").get<std::vector<size_t>>())mask.set(i,true);pm->playlist_undo_backup(from);if(!pm->playlist_remove_items(from,mask)){pm->playlist_undo_restore(target);if(create)pm->remove_playlist(target);throw std::runtime_error("来源歌单拒绝移除，已还原目标歌单");}}
            response["target_playlist"]=target;response["count"]=list.get_count();
        }
        else if(op=="tracks_remove"){
            auto list=selected_handles(req);auto pi=edit_playlist(req);auto pm=playlist_manager::get();if(!playlist_writable(pi))throw std::runtime_error("智能或锁定歌单不能手动移除歌曲");
            pfc::bit_array_bittable mask(pm->playlist_get_item_count(pi));for(auto i:req.at("items").get<std::vector<size_t>>())mask.set(i,true);pm->playlist_undo_backup(pi);
            if(!pm->playlist_remove_items(pi,mask))throw std::runtime_error("歌单拒绝移除歌曲");response["count"]=list.get_count();
        }
        else if(op=="queue_add"){
            auto list=selected_handles(req);bool play=req.value("play",false);
            const bool prepend=play||req.value("position",std::string{})=="next";
            if(play)pendingSeek.reset();
            add_priority(list,prepend);
            if(play)playback_control::get()->next();
        }
        else if(op=="queue_add_playlists"){
            start_playlist_batch(req,{req.at("id").get<std::string>(),replyFile},response);
        }
        else if(op=="queue_page"){
            const auto scope=req.at("scope").get<std::string>();
            const auto offset=req.value("offset",size_t(0));
            const auto limit=std::clamp(req.value("limit",size_t(50)),size_t(1),size_t(100));
            json items=json::array();
            size_t total=0;
            if(scope=="remaining"){
                if(!source.empty()){
                    const auto& rem=round().remaining;
                    total=rem.size();
                    for(size_t i=offset;i<total&&items.size()<limit;++i)items.push_back(track_json(rem[i]));
                }
            }else if(scope=="priority"){
                auto pm=playlist_manager::get();pfc::list_t<t_playback_queue_item> q;pm->queue_get_contents(q);
                bool bridgeUsed=false;size_t userIdx=0;
                for(auto& v:q){
                    if(owned_queue(v,bridgeUsed))continue;
                    if(userIdx>=offset&&items.size()<limit)items.push_back(track_json(idof(v.m_handle)));
                    ++userIdx;
                }
                for(auto& h:queueTail){
                    if(userIdx>=offset&&items.size()<limit)items.push_back(buffered_track_json(h));
                    ++userIdx;
                }
                total=userIdx;
            }else if(scope=="native"){
                total=native_queue_page(items,offset,limit);
            }else throw std::runtime_error("未知待播队列");
            response["queue_page"]={{"scope",scope},{"items",std::move(items)},{"total",total},
                {"offset",offset},{"limit",limit},{"revision",revision},{"source",source}};
        }
        else if(op=="queue_reorder"){
            auto scope=req.at("scope").get<std::string>();auto expected=req.at("expected").get<std::vector<std::string>>();auto order=checked_order(req.at("order"),expected.size());
            if(scope=="remaining"){
                const auto& rem=round().remaining;
                const bool prefixMatch=expected.size()<=rem.size()&&std::equal(expected.begin(),expected.end(),rem.begin());
                if(!enabled||source.empty()||req.at("source").get<std::string>()!=source||!prefixMatch)throw std::runtime_error("待播队列已变化");
                auto old=rem;for(size_t i=0;i<order.size();++i)round().remaining[i]=old[order[i]];invalidate();rebuild();
            }else if(scope=="priority"){
                auto user=priority_items();
                if(user.size()!=expected.size())throw std::runtime_error("优先队列已变化");
                for(size_t i=0;i<expected.size();++i)if(idof(user[i].m_handle)!=expected[i])throw std::runtime_error("优先队列已变化");
                PriorityList reordered;reordered.reserve(user.size());
                for(auto i:order)reordered.push_back(user[i]);
                set_priority(reordered);
            }else throw std::runtime_error("未知待播队列");
        }
        else if(op=="queue_remove"||op=="queue_play"){
            const auto scope=op=="queue_play"?std::string("priority"):req.at("scope").get<std::string>();
            const auto trackId=req.at("track_id").get<std::string>();
            const auto index=req.at("index").get<size_t>();
            if(scope=="priority"){
                auto user=priority_items();
                if(index>=user.size()||idof(user[index].m_handle)!=trackId)
                    throw std::runtime_error("优先待播曲目已变化");
                auto selected=user[index];
                user.erase(user.begin()+index);
                if(op=="queue_play")user.insert(user.begin(),selected);
                set_priority(user);
                if(op=="queue_play"){pendingSeek.reset();playback_control::get()->next();}
                else if(enabled)rebuild();
            }else if(scope=="remaining"){
                if(!enabled||source.empty())throw std::runtime_error("当前未处于智能随机待播状态");
                auto& rem=round().remaining;
                if(index>=rem.size()||rem[index]!=trackId)throw std::runtime_error("待播队列已变化");
                rem.erase(rem.begin()+static_cast<std::ptrdiff_t>(index));
                invalidate();rebuild();
            }else throw std::runtime_error("未知待播队列");
        }
        else if(op=="queue_clear"){
            const auto scope=req.value("scope",std::string("priority"));
            if(scope!="priority")throw std::runtime_error("仅支持清空手动待播队列");
            queueTail.clear();changed=true;
            auto pm=playlist_manager::get();pfc::list_t<t_playback_queue_item> q;pm->queue_get_contents(q);
            pfc::bit_array_bittable mask(q.get_count());bool any=false,bridge=false;
            for(size_t i=0;i<q.get_count();++i){
                if(!owned_queue(q[i],bridge)){mask.set(i,true);any=true;}
            }
            if(any)pm->queue_remove_mask(mask);
            if(enabled)rebuild();
        }
        else if(op=="play_start"||op=="play_pause"||op=="next"){
            transport(op=="play_start"?native_ss::Transport::play:
                op=="play_pause"?native_ss::Transport::play_pause:native_ss::Transport::next);
        }
        else if(op=="play_playlist"){
            auto pm=playlist_manager_v5::get();
            size_t pi=req.contains("playlist_guid")?edit_playlist(req):req.at("playlist").get<size_t>();
            if(pi>=pm->get_playlist_count()||internal(pi))throw std::runtime_error("歌单已变化，请重新选择");
            pfc::string8 name;pm->playlist_get_name(pi,name);if(temporary_source_name(name))throw std::runtime_error("内部歌单不能播放");
            if(!pm->playlist_get_item_count(pi))throw std::runtime_error("歌单中没有可播放的歌曲");
            play_source_playlist(pi,true,true);
        }
        else if(op=="play_library"){
            metadb_handle_list library;library_manager::get()->get_all_items(library);
            play_collection(Library,library,false,"音乐库中没有可播放的歌曲");
        }
        else if(op=="play_artist"||op=="play_album"){
            play_collection(op=="play_artist"?Artist:Album,selected_handles(req),true,"页面没有可播放的歌曲");
        }
        else if(op=="play_similar"){
            auto seedId=req.at("track_id").get<std::string>();
            const auto limit=std::clamp(req.value("limit",size_t(25)),size_t(1),size_t(100));
            auto pm=playlist_manager_v5::get();auto pc=playback_control::get();
            std::map<std::string,metadb_handle_ptr> poolHandles;
            auto collect=[&](const metadb_handle_list& list){
                for(auto& h:list){auto id=idof(h);if(!poolHandles.count(id))poolHandles.emplace(id,h);}
            };
            metadb_handle_list lib;library_manager::get()->get_all_items(lib);collect(lib);
            for(size_t i=0;i<pm->get_playlist_count();++i){
                pfc::string8 nm;pm->playlist_get_name(i,nm);
                if(nm==Managed||temporary_source_name(nm))continue;
                metadb_handle_list plItems;pm->playlist_get_all_items(i,plItems);collect(plItems);
            }
            metadb_handle_ptr seedHandle;
            if(auto it=poolHandles.find(seedId);it!=poolHandles.end())seedHandle=it->second;
            else seedHandle=handle_id(seedId);
            if(!seedHandle.is_valid())throw std::runtime_error("无法定位种子曲目");
            const auto seedTrack=describe(seedHandle);
            std::vector<ss::Track> candidateTracks;candidateTracks.reserve(poolHandles.size());
            for(auto& [id,h]:poolHandles)if(id!=seedId)candidateTracks.push_back(describe(h));
            const auto similarIds=ss::similar_tracks(seedTrack,candidateTracks,limit);
            if(similarIds.empty())throw std::runtime_error("曲库中暂未找到与该曲目风格接近的歌曲");
            metadb_handle_list radioList;radioList.add_item(seedHandle);
            for(const auto& id:similarIds)if(poolHandles.count(id))radioList.add_item(poolHandles[id]);

            // Create or reuse the dedicated temporary radio playlist without disturbing
            // any existing user playlist's saved round state.
            remember_return_source();
            size_t pi=pm->find_playlist(Radio);
            {
                pfc::vartoggle_t<bool> guard(inside,true);
                if(pi>=pm->get_playlist_count())pi=pm->find_or_create_playlist(Radio);
                pm->playlist_clear(pi);
                pm->playlist_insert_items(pi,0,radioList,pfc::bit_array_false());
            }
            const auto radioGuid=guidstr(pm->playlist_get_guid(pi));
            pendingSeek.reset();remove_owned_queue();
            source=radioGuid;temporarySources.insert(radioGuid);
            radioSeedId=seedId;radioSeedTitle=seedTrack.title;radioSeedArtist=seedTrack.artist;
            clear_tracks_state();
            std::string seedFp;
            handles[seedId]=seedHandle;tracks.push_back(describe(seedHandle,nullptr,&seedFp));trackFingerprints.push_back(std::move(seedFp));
            for(const auto& id:similarIds){
                if(!poolHandles.count(id))continue;
                handles[id]=poolHandles[id];
                std::string fp;
                tracks.push_back(describe(poolHandles[id],nullptr,&fp));
                trackFingerprints.push_back(std::move(fp));
            }
            rebuild_track_index();recompute_scan_counts();
            enabled=true;
            auto& r=round();
            r.number=1;r.seen={seedId};r.remaining=similarIds;r.last=seedId;
            roundAudio[source]=false;
            lastScan=Clock::now()-std::chrono::seconds(30);
            remove_source_queue_duplicates(true);

            metadb_handle_ptr current;
            const bool alreadyPlayingSeed=pc->is_playing()&&!pc->is_paused()&&pc->get_now_playing(current)&&idof(current)==seedId&&!req.value("restart_seed",false);
            if(alreadyPlayingSeed){
                roundAudio[source]=true;
                invalidate();rebuild();
            }else{
                auto owned=pm->find_or_create_playlist(Managed);
                {
                    pfc::vartoggle_t<bool> guard(inside,true);
                    pm->playlist_clear(owned);
                    pm->playlist_insert_items(owned,0,radioList,pfc::bit_array_false());
                    pm->playback_order_set_active(0);
                }
                invalidate();managedRequested=true;start_preserving_queue(owned);
            }
            response["radio"]={{"id",seedId},{"title",seedTrack.title},{"artist",seedTrack.artist},{"count",similarIds.size()}};
        }
        else if(op=="smart_collections"){
            response["smart_collections"]=smart_collections_query(req);
        }
        else if(op=="play_smart_collection"){
            const auto colId=req.at("collection").get<std::string>();
            if(colId!="top_recent"&&colId!="forgotten_favorites"&&colId!="hidden_gems"&&colId!="energetic"&&colId!="chill")
                throw std::runtime_error("未知的智能合集类型");
            const auto limit=req.value("limit",size_t(0));
            std::string colTitle=req.value("title",std::string{});
            metadb_handle_list list;
            if(req.contains("tracks")&&req["tracks"].is_array()&&!req["tracks"].empty()){
                list=selected_handles(req);
                if(colTitle.empty()){
                    colTitle=colId=="top_recent"?"最近高分常听":colId=="forgotten_favorites"?"收藏久未听":
                        colId=="hidden_gems"?"曲库遗珠":colId=="energetic"?"动感节奏":"舒缓轻听";
                }
            }else{
                const int64_t now=epoch();
                std::vector<ss::SmartTrackInput> catalog;std::map<std::string,metadb_handle_ptr> handleMap;
                collect_smart_catalog(catalog,handleMap);
                auto res=ss::build_smart_collections(catalog,personal.history(),personal.favorites(),now,limit,static_cast<uint64_t>(now/86400));
                for(const auto& c:res.collections){
                    if(c.id!=colId)continue;
                    if(colTitle.empty())colTitle=c.title;
                    for(const auto& item:c.tracks)if(auto it=handleMap.find(item.id);it!=handleMap.end())list.add_item(it->second);
                    break;
                }
            }
            if(!list.get_count())throw std::runtime_error("该智能合集暂无可播放的歌曲");
            remember_return_source();
            auto pm=playlist_manager_v5::get();
            auto existing=pm->find_playlist(SmartCollection);
            if(existing<pm->get_playlist_count()&&smartCollectionId!=colId){
                rounds.erase(guidstr(pm->playlist_get_guid(existing)));
            }
            smartCollectionId=colId;smartCollectionTitle=colTitle;
            play_collection(SmartCollection,list,true,"该智能合集暂无可播放的歌曲");
            response["smart_collection"]={{"id",smartCollectionId},{"title",smartCollectionTitle},{"count",list.get_count()}};
        }
        else if(op=="return_source"){
            const bool playNow=req.value("play",false)||!playback_control::get()->is_playing();
            if(!return_to_previous_source(playNow))throw std::runtime_error("没有可返回的用户歌单");
            response["source"]=source;response["source_name"]=source_name();
        }
        else if(op=="set_source"){
            auto pm=playlist_manager_v5::get();
            size_t pi=req.contains("playlist_guid")?edit_playlist(req):req.at("playlist").get<size_t>();
            if(!is_real_user_playlist(pi))throw std::runtime_error("请选择有效的用户歌单");
            if(!pm->playlist_get_item_count(pi))throw std::runtime_error("歌单中没有可播放的歌曲");
            const bool playNow=req.value("play",false);
            if(playNow){
                play_source_playlist(pi,true,true);
            }else{
                select_source(pi);
                if(enabled&&round().remaining.empty())next_round();
                invalidate();
                if(enabled)rebuild();
            }
            response["source"]=source;response["source_name"]=source_name();
        }
        else if(op=="save_source_playlist"){
            auto pm=playlist_manager_v5::get();
            auto srcPi=index_of_source();
            if(srcPi>=pm->get_playlist_count())throw std::runtime_error("当前没有可保存的播放来源");
            metadb_handle_list items;pm->playlist_get_all_items(srcPi,items);
            if(!items.get_count())throw std::runtime_error("当前播放来源没有歌曲");
            std::string name=req.value("name",std::string{});
            if(name.empty()){
                const auto cur=source_name();
                if(cur==Radio&&!radioSeedTitle.empty())name="相似电台 · "+radioSeedTitle;
                else if(cur==SmartCollection&&!smartCollectionTitle.empty())name="智能合集 · "+smartCollectionTitle;
                else name=cur+" (副本)";
            }
            if(name.empty()||name==Managed||name=="__verdant_np__"||name==Library||name==Artist||name==Album||name==Radio||name==SmartCollection)
                throw std::runtime_error("歌单名称无效");
            size_t target=pm->create_playlist(name.c_str(),name.size(),pm->get_playlist_count());
            pm->playlist_insert_items(target,0,items,pfc::bit_array_false());
            response["playlist"]=target;response["playlist_guid"]=guidstr(pm->playlist_get_guid(target));
            response["name"]=name;response["count"]=items.get_count();
        }
        else if(op=="play"){
            pendingSeek.reset();std::optional<double> seek;
            if(req.contains("seek_seconds")){seek=req.at("seek_seconds").get<double>();if(!std::isfinite(*seek)||*seek<0)throw std::runtime_error("歌词时间无效");}
            size_t pi=req.at("playlist").get<size_t>(),item=req.value("item",size_t(0));auto pm=playlist_manager::get();if(pi>=pm->get_playlist_count()||item>=pm->playlist_get_item_count(pi)||internal(pi))throw std::runtime_error("歌单或歌曲已变化");
            metadb_handle_ptr h;pm->playlist_get_item_handle(h,pi,item);
            if(seek)pendingSeek=SeekTarget{idof(h),*seek,Clock::now()+std::chrono::seconds(15)};
            select_source(pi);
            if(!enabled){
                remove_owned_queue();invalidate();start_preserving_queue(pi,item);
                nativeCursor={source,idof(h),item};playingRequest=false;return;
            }
            auto owned=pm->find_or_create_playlist(Managed);remove_owned_queue();pm->playlist_clear(owned);metadb_handle_list all;all.add_item(h);
            for(auto& id:round().remaining)if(id!=idof(h)&&handles.count(id))all.add_item(handles[id]);pm->playlist_insert_items(owned,0,all,pfc::bit_array_false());
            pm->playback_order_set_active(0);invalidate();managedRequested=true;start_preserving_queue(owned);
        }
        else if(op=="play_match"){
            auto id=req.at("track_id").get<std::string>();auto sequence=req.at("tracks").get<std::vector<std::string>>();
            auto selected=std::find(sequence.begin(),sequence.end(),id);if(selected==sequence.end())throw std::runtime_error("搜索结果已变化");
            std::optional<double> seek;if(req.contains("seconds")){seek=req.at("seconds").get<double>();if(!std::isfinite(*seek)||*seek<0)throw std::runtime_error("歌词时间无效");}
            metadb_handle_ptr current;auto pc=playback_control::get();
            if(seek&&pc->is_playing()&&pc->get_now_playing(current)&&idof(current)==id){
                pendingSeek=SeekTarget{id,*seek,Clock::now()+std::chrono::seconds(15)};return;
            }
            const bool explicitResume=req.contains("resume")&&req["resume"].is_boolean()&&req["resume"].get<bool>();
            const bool isColdResumeTarget=resumeReady&&lastTrack.is_object()&&lastTrack.contains("id")&&lastTrack["id"].is_string()&&lastTrack["id"].get_ref<const std::string&>()==id;
            if(explicitResume&&isColdResumeTarget&&source_name()==Library&&resume_session(seek))return;
            const bool resumeIntent=explicitResume||(isColdResumeTarget&&sequence.size()==1);
            const bool hasSourceGuid=req.contains("source_guid")&&req["source_guid"].is_string()&&!req["source_guid"].get_ref<const std::string&>().empty();
            if(hasSourceGuid||resumeIntent){
                auto pm=playlist_manager_v5::get();
                const auto target=session_handle(id);
                const size_t hintItem=(req.contains("source_item")&&req["source_item"].is_number_unsigned())?req["source_item"].get<size_t>():~size_t(0);
                auto locate=[&](size_t cand,size_t hint,size_t& outAt)->bool{
                    if(cand>=pm->get_playlist_count()||internal(cand))return false;
                    const size_t count=pm->playlist_get_item_count(cand);
                    if(!count)return false;
                    if(hint<count){
                        metadb_handle_ptr row;pm->playlist_get_item_handle(row,cand,hint);
                        if(row.is_valid()&&(row==target||idof(row)==id)){outAt=hint;return true;}
                    }
                    size_t found=~size_t(0);
                    if(pm->playlist_find_item(cand,target,found)&&found<count){outAt=found;return true;}
                    metadb_handle_list items;pm->playlist_get_all_items(cand,items);
                    for(size_t i=0;i<items.get_count();++i){
                        if(items[i].is_valid()&&idof(items[i])==id){outAt=i;return true;}
                    }
                    return false;
                };
                auto acceptable_playlist=[&](size_t cand){
                    return cand<pm->get_playlist_count()&&!internal(cand)&&
                        (is_real_user_playlist(cand)||pm->playlist_get_item_count(cand)>1||cand==index_of_source());
                };
                size_t resolvedPi=~size_t(0),resolvedAt=~size_t(0);
                if(hasSourceGuid){
                    const size_t origPi=pm->find_playlist_by_guid(parseguid(req.at("source_guid").get<std::string>()));
                    // Managed playback records its staging playlist as the playing location,
                    // and startup cleanup removes staging/temporary playlists before cold-start seek.
                    // The engine's persisted source owns the rest of that round.
                    size_t pi=origPi;
                    if(pi>=pm->get_playlist_count()||internal(pi))pi=index_of_source();
                    if(acceptable_playlist(pi)&&locate(pi,pi==origPi?hintItem:~size_t(0),resolvedAt))resolvedPi=pi;
                }
                if(resolvedPi==~size_t(0)){
                    const size_t srcPi=index_of_source();
                    if(acceptable_playlist(srcPi)&&locate(srcPi,~size_t(0),resolvedAt))resolvedPi=srcPi;
                }
                if(resolvedPi<pm->get_playlist_count()&&!internal(resolvedPi)){
                    json play={{"version",1},{"op","play"},{"playlist",resolvedPi},{"item",resolvedAt}};
                    if(seek)play["seek_seconds"]=*seek;
                    dispatch(play,replyFile,response);return;
                }
                if(isColdResumeTarget&&resume_session(seek))return;
                if(resumeIntent&&sequence.size()==1){
                    for(size_t cand=0;cand<pm->get_playlist_count();++cand){
                        if(is_real_user_playlist(cand)&&locate(cand,~size_t(0),resolvedAt)){
                            json play={{"version",1},{"op","play"},{"playlist",cand},{"item",resolvedAt}};
                            if(seek)play["seek_seconds"]=*seek;
                            dispatch(play,replyFile,response);return;
                        }
                    }
                }
            }
            metadb_handle_list list;
            for(auto& identity:sequence){auto cut=identity.rfind('|');if(cut==std::string::npos)throw std::runtime_error("搜索歌曲标识无效");metadb_handle_ptr handle;metadb::get()->handle_create(handle,make_playable_location(identity.substr(0,cut).c_str(),std::stoul(identity.substr(cut+1))));list.add_item(handle);}
            play_matched_list(list,size_t(selected-sequence.begin()),seek,replyFile,response);
        }
        else if(op=="play_id"){
            auto id=req.at("track_id").get<std::string>();auto pm=playlist_manager::get();
            auto pi=index_of_source();if(pi==~size_t(0))throw std::runtime_error("来源歌单已不存在");
            metadb_handle_list list;pm->playlist_get_all_items(pi,list);size_t at=0;for(;at<list.get_count();++at)if(idof(list[at])==id)break;
            if(at==list.get_count())throw std::runtime_error("歌曲已从歌单移除");
            dispatch({{"version",1},{"op","play"},{"playlist",pi},{"item",at}},replyFile,response);
        }
        else if(op=="previous"){transport(native_ss::Transport::previous);}
        else if(op=="lyrics_offset"){
            if(edition!="full"||!lyricsTrack.is_valid()||req.at("track_id")!=idof(lyricsTrack)||
               profileBlocked||!storeReady)throw std::runtime_error("曲目已改变或配置不可写");
            const auto& value=req.at("offset_ms");
            if(!value.is_number_integer()||value< -10000||value>10000)throw std::runtime_error("无效的歌词偏移");
            const auto id=idof(lyricsTrack);
            lyricsOffsetMs=value.get<int>();
            if(lyricsOffsetMs)lyricsOffsets[id]=lyricsOffsetMs;
            else lyricsOffsets.erase(id);
            reset_lyrics_lookup();
            save();changed=true;
        }
        else if(op=="lyrics_version"){
            if(!desktopLyricsConfig.experimental_lyrics)
                throw std::runtime_error("请先开启逐字歌词与 AI 对齐（实验性）");
            if(edition!="full"||!lyricsTrack.is_valid()||req.at("track_id")!=idof(lyricsTrack)||
               req.at("revision")!=lyricsRevision||profileBlocked||!storeReady)
                throw std::runtime_error("歌词已更新，请重新打开菜单");
            const auto choice=req.at("choice").get<std::string>();
            const auto id=idof(lyricsTrack);
            if(choice=="refresh"){
                if(!desktopLyricsConfig.online_lyrics||!lyrics_lookup_enabled()||lyricsInstrumental)
                    throw std::runtime_error("请先开启联网歌词或恢复自动识别");
                if(extraAbort)extraAbort->abort();
                ++lyricsGeneration;lyricUpgrade.reset();prefetched={};
                if(lyricsLookup.valid()){lyricsLookupPending=true;if(lyricsAbort)lyricsAbort->abort();}
                lyricsSearchRequested=false;lyricsSearchRetry.reset();esLyricStatus.clear();
                lyricsUpgradeSince=Clock::now();
                onlineAttempted=false;refreshVersions=true;lyricSearch={{"state","running"}};
            }else{
                if(choice.empty()){
                    if(lyricCached)lyricChoices[id]="cache";
                    else lyricChoices.erase(id);
                }
                else if(choice=="local"||(lyricCached&&std::any_of(lyricVersions.begin(),lyricVersions.end(),
                    [&](const auto& v){return v.at("id")==choice;})))lyricChoices[id]=choice;
                else throw std::runtime_error("版本不可用");
                prefetched={};
                const auto track=lyricsTrack;remember_lyrics_track(track);
                save();
            }
            changed=true;
        }
        else if(op=="lyrics_policy"){
            if(edition!="full"||!lyricsTrack.is_valid()||req.at("track_id")!=idof(lyricsTrack)||
               profileBlocked||!storeReady)throw std::runtime_error("曲目已改变或配置不可写");
            const auto policy=req.at("policy").get<std::string>();
            const auto id=idof(lyricsTrack);
            if(policy=="auto")lyricsPolicies.erase(id);
            else if(policy=="instrumental"||policy=="hide"||policy=="vocal")lyricsPolicies[id]=policy;
            else throw std::runtime_error("未知歌词选项");
            const auto track=lyricsTrack;
            remember_lyrics_track(track);
            save();changed=true;
        }
        else if(op=="lyrics_document"){
            // Read only the already resolved document. Page long transcripts, never reopen files here.
            if(edition!="full"||!lyricsTrack.is_valid()||req.at("track_id")!=idof(lyricsTrack)||
               req.at("revision")!=lyricsRevision){response["stale"]=true;return;}
            const auto& doc=desktopLyrics->document();
            auto& out=response["lyrics"];
            out={{"synced",doc.synced},{"lines",json::array()}};
            auto index=req.value("offset",size_t(0));
            size_t bytes=0;
            for(;index<doc.lines.size()&&bytes<65536&&out["lines"].size()<512;++index){
                const auto& line=doc.lines[index];
                const double t=doc.synced?(line.start_ms-int64_t(doc.lrc_offset_ms))/1000.0:-1.0;
                out["lines"].push_back({{"t",t},{"text",line.text}});
                if(!line.words.empty()){
                    auto& words=out["lines"].back()["words"]=json::array();
                    for(const auto& word:line.words)
                        words.push_back({word.char_start,word.char_count,
                            (word.start_ms-int64_t(doc.lrc_offset_ms))/1000.0,
                            (word.end_ms-int64_t(doc.lrc_offset_ms))/1000.0});
                    bytes+=line.words.size()*64;
                }
                if(!line.translation.empty())out["lines"].push_back({{"t",t},{"text",line.translation}});
                bytes+=line.text.size()+line.translation.size();
            }
            if(index<doc.lines.size())out["next"]=index;
        }
        else if(op=="lyrics_panel"){response["lyrics_panel"]=lyrics->update(req);}
        else if(op=="reset_layout")native_ss::request_layout_reset();
        else if(op=="native_preferences")native_ss::open_native_preference();
        else if(op=="update_check"){updater->check();}
        else if(op=="update_config")updater->automatic(req.at("automatic").get<bool>());
        else if(op=="update_open"){updater->check();native_ss::open_updates();}
        else if(op=="update_install")updater->begin_update();
        else if(op=="update_download"){
            auto s=updater->status();if(!s.value("available",false))throw std::runtime_error("没有可下载的更新");
            auto url=wide(s["release"].at("url").get<std::string>());if(reinterpret_cast<INT_PTR>(ShellExecuteW(core_api::get_main_window(),L"open",url.c_str(),nullptr,nullptr,SW_SHOWNORMAL))<=32)throw std::runtime_error("无法打开更新下载链接");
        }
        else if(op=="settings")native_ss::open_settings();
        else if(op=="localization"){response["localization"]=localLabels?localLabels->status():json{{"entries",0},{"hook",false}};if(req.contains("text"))response["text"]=localLabels?narrow(localLabels->translate(wide(req.at("text").get<std::string>()))):req.at("text").get<std::string>();}
        else if(op=="recycle_prepare"){
            auto id=req.at("track_id").get<std::string>();auto cut=id.rfind('|');if(cut==std::string::npos)throw std::runtime_error("歌曲标识无效");
            auto uri=id.substr(0,cut);auto subsong=std::stoul(id.substr(cut+1));
            auto info=recycle.prepare(uri,local_path(uri.c_str()),subsong!=0);metadb_handle_ptr current;
            info["playing"]=playback_control::get()->get_now_playing(current)&&uri==current->get_path();response["recycle"]=info;
        }
        else if(op=="recycle_cancel")recycle.cancel();
        else if(op=="recycle_apply"){
            auto token=req.at("token").get<std::string>();auto uri=recycle.validate(token);metadb_handle_ptr current;
            if(playback_control::get()->get_now_playing(current)&&uri==current->get_path())playback_control::get()->stop();
            recycle.apply(token);
            auto pm=playlist_manager::get();pfc::list_t<t_playback_queue_item> queue;pm->queue_get_contents(queue);pfc::bit_array_bittable remove(queue.get_count());
            for(size_t i=0;i<queue.get_count();++i)if(uri==queue[i].m_handle->get_path())remove.set(i,true);
            std::erase_if(queueTail,[&](const auto& h){return uri==h->get_path();});
            pm->queue_remove_mask(remove);pfc::list_t<const char*> paths;paths.add_item(uri.c_str());file_operation_callback::g_on_files_deleted(paths);
            if(index_of_source()!=~size_t(0))refresh();invalidate();rebuild();response["recycled"]=true;
        }
        else if(op=="menu_open"){
            if(!req.value("keep_lyrics",false))lyrics->update({{"visible",false}});
            if(req.value("kind",std::string{})=="main")response["menu"]=nativeMenus.open_main(req.at("root").get<std::string>());
            else{
                if(req.contains("tracks")){response["menu"]=nativeMenus.open_context(selected_handles(req));changed=true;return;}
                metadb_handle_list selected;metadb_handle_ptr h;
                if(req.contains("playlist")){
                    auto p=req.at("playlist").get<size_t>(),i=req.at("item").get<size_t>();auto pm=playlist_manager::get();
                    if(p>=pm->get_playlist_count()||i>=pm->playlist_get_item_count(p))throw std::runtime_error("歌曲已从歌单移除");
                    pm->playlist_get_item_handle(h,p,i);
                }else{
                    auto id=req.at("track_id").get<std::string>();auto cut=id.rfind('|');if(cut==std::string::npos)throw std::runtime_error("歌曲标识无效");
                    metadb::get()->handle_create(h,make_playable_location(id.substr(0,cut).c_str(),std::stoul(id.substr(cut+1))));
                }
                selected.add_item(h);response["menu"]=nativeMenus.open_context(selected);
            }
        }
        else if(op=="menu_execute"){
            auto action=nativeMenus.execute(req.at("token").get<std::string>(),req.at("command").get<unsigned>());
            if(action!=native_ss::Transport::none)transport(action);
        }
        else if(op=="artist_resource"){
            auto name=req.at("name").get<std::string>(),kind=req.at("resource").get<std::string>();auto artists=readjson(root/L"artists.json");
            if(!artists.contains(name)||!artists[name].value("verified",false))throw std::runtime_error("歌手资料尚未确认");
            auto record=artists[name];bool file=kind=="portrait"||kind=="metadata";std::string target;
            if(file){
                fs::path path=kind=="metadata"?root/L"artists.json":fs::path(wide(record.value("portrait",std::string{})));
                if(path.empty()||!fs::is_regular_file(path))throw std::runtime_error("本地图片或资料文件不存在");
                auto base=fs::weakly_canonical(kind=="metadata"?root:root/L"artist-portraits"),resolved=fs::weakly_canonical(path);
                auto relative=resolved.lexically_relative(base);if(relative.empty()||relative.is_absolute()||std::any_of(relative.begin(),relative.end(),[](const fs::path& part){return part==L"..";}))throw std::runtime_error("资料路径不在本地缓存中");
                target=narrow(resolved.wstring());
                if(req.value("open",true)){PIDLIST_ABSOLUTE pidl=nullptr;auto hr=SHParseDisplayName(resolved.c_str(),nullptr,&pidl,0,nullptr);if(SUCCEEDED(hr)){hr=SHOpenFolderAndSelectItems(pidl,0,nullptr,0);CoTaskMemFree(pidl);}if(FAILED(hr))throw std::runtime_error("无法在资源管理器中定位文件");}
            }else{
                target=record.value(kind=="source"?"source":kind=="picture_source"?"portrait_source":"",std::string{});
                bool allowed=false;for(auto prefix:{"https://musicbrainz.org/artist/","https://www.wikidata.org/wiki/","https://commons.wikimedia.org/wiki/","https://open.spotify.com/artist/"})if(target.rfind(prefix,0)==0)allowed=true;
                if(!allowed)throw std::runtime_error("来源地址不可用");
                if(req.value("open",true)&&reinterpret_cast<INT_PTR>(ShellExecuteW(core_api::get_main_window(),L"open",wide(target).c_str(),nullptr,nullptr,SW_SHOWNORMAL))<=32)throw std::runtime_error("无法打开资料来源页面");
            }
            response["resource"]={{"kind",kind},{"target",target},{"file",file}};
        }
        else if(op=="appearance"){
            auto config=ui_config_manager::get();response["dark_mode"]=config->is_dark_mode();response["fonts"]=json::object();
            const std::pair<const char*,GUID> fonts[]={{"default",ui_font_default},{"lists",ui_font_lists},{"playlists",ui_font_playlists},{"tabs",ui_font_tabs},{"statusbar",ui_font_statusbar},{"console",ui_font_console}};
            for(auto& [name,guid]:fonts){LOGFONTW font{};if(GetObjectW(config->query_font(guid),sizeof(font),&font))response["fonts"][name]={{"family",narrow(font.lfFaceName)},{"height",font.lfHeight},{"weight",font.lfWeight}};}
        }
        else if(op=="artist_catalog"){
            metadb_handle_list all;library_manager::get()->get_all_items(all);auto pm=playlist_manager::get();
            for(size_t i=0;i<pm->get_playlist_count();++i)if(!internal(i)){metadb_handle_list list;pm->playlist_get_all_items(i,list);all.add_items(list);}
            std::set<std::string> seen;std::map<std::string,json> artists;titleformat_object::ptr script;titleformat_compiler::get()->compile_safe(script,"[%album artist%]");
            for(auto& handle:all){
                if(!seen.insert(idof(handle)).second)continue;pfc::string8 value;handle->format_title(nullptr,value,script,nullptr);auto name=std::string(value.c_str());if(name.empty()||name=="?")continue;
                auto& artist=artists[name];if(artist.is_null())artist={{"name",name},{"albums",json::array()},{"mbids",json::array()},{"tracks",0}};
                artist["tracks"]=artist["tracks"].get<size_t>()+1;file_info_impl info;if(!handle->get_info(info))continue;
                if(auto album=info.meta_get("ALBUM",0)){auto& albums=artist["albums"];if(std::find(albums.begin(),albums.end(),album)==albums.end())albums.push_back(album);}
                for(size_t j=0;j<info.meta_get_count_by_name("MUSICBRAINZ_ARTISTID");++j){auto id=info.meta_get("MUSICBRAINZ_ARTISTID",j);auto& ids=artist["mbids"];if(id&&std::find(ids.begin(),ids.end(),id)==ids.end())ids.push_back(id);}
            }
            response["artists"]=json::array();for(auto& [name,artist]:artists)response["artists"].push_back(artist);
            response["track_count"]=seen.size();
        }
        else if(op=="diagnostics"){
            response["console"]=json::array();auto lines=fb2k::console_manager::get()->getLines();
            for(size_t i=lines->size()>120?lines->size()-120:0;i<lines->size();++i){fb2k::string::ptr line;if(line &= lines->itemAt(i))response["console"].push_back(line->c_str());}
        }
        else if(op=="outputs"){
            auto manager=output_manager_v2::get();auto config=manager->getCoreConfig();json devices=json::array();
            manager->listDevices([&](const char* name,const GUID& out,const GUID& dev){devices.push_back({{"name",name},{"output_id",guidstr(out)},{"device_id",guidstr(dev)},{"active",out==config.m_output&&dev==config.m_device}});});
            response["devices"]=devices;response["active_output"]=guidstr(config.m_output);response["active_device"]=guidstr(config.m_device);
            response["components"]=json::array();service_enum_t<componentversion> versions;componentversion::ptr version;
            while(versions.next(version)){pfc::string8 name,v,file;version->get_component_name(name);version->get_component_version(v);version->get_file_name(file);response["components"].push_back({{"name",name.c_str()},{"version",v.c_str()},{"file",file.c_str()}});}
        }
        else if(op=="set_output"){
            auto out=parseguid(req.at("output_id").get<std::string>()),dev=parseguid(req.at("device_id").get<std::string>());bool found=false;auto manager=output_manager_v2::get();
            manager->listDevices([&](const char*,const GUID& o,const GUID& d){if(out==o&&dev==d)found=true;});
            if(!found)throw std::runtime_error("该音频输出设备已不可用，请刷新列表");manager->setCoreConfigDevice(out,dev);
        }
        else if(op=="state"){}
        else throw std::runtime_error("未知的随机偏好操作");
        changed=true;
    }
    void collect_scan_results(){
        auto done=scanner->results();
        if(done.empty())return;
        for(auto& r:done){
            bool trackedMatch=false;
            size_t idx=~size_t(0);
            if(auto it=trackIndex.find(r.id);it!=trackIndex.end()&&it->second<tracks.size()){
                idx=it->second;
                trackedMatch=(idx<trackFingerprints.size()&&trackFingerprints[idx]==r.fingerprint);
            }
            bool wasCompleted=false,wasFailed=false;
            if(trackedMatch){
                if(auto cit=cache.find(r.fingerprint);cit!=cache.end()){
                    if(cit->contains("features"))wasCompleted=true;
                    else wasFailed=true;
                }
            }
            if(r.error.empty()){
                if(idx!=~size_t(0))tracks[idx].features=r.features;
                cache[r.fingerprint]={{"features",std::move(r.features)}};
                if(trackedMatch){
                    if(wasFailed&&scanFailed>0)--scanFailed;
                    if(!wasCompleted)++scanCompleted;
                }
            }else{
                cache[r.fingerprint]={{"error",r.error},{"retry_after",epoch()+3600}};
                if(trackedMatch){
                    if(wasCompleted&&scanCompleted>0)--scanCompleted;
                    if(!wasFailed)++scanFailed;
                }
            }
        }
        ++scanRevision;
        featuresDirty=true;changed=true;
    }
    void enqueue_features(Clock::time_point now){
        auto payload=cache.dump(-1,' ',false,json::error_handler_t::replace);
        asyncWriter.enqueue(root/L"features.json",std::move(payload));
        featuresDirty=false;lastFeaturesFlush=now;
    }
    void flush_features(){
        const auto path=root/L"features.json";
        if(!featuresDirty)asyncWriter.flush(path);
        if(featuresDirty||!asyncWriter.last_error(path).empty()){
            enqueue_features(Clock::now());
            asyncWriter.flush(path);
        }
        if(auto failure=asyncWriter.last_error(path);!failure.empty())throw std::runtime_error(failure);
    }
    void queue_scans(){
        if(!fs::exists(root/L"runtime"/L"smartshuffle-analyzer"/L"smartshuffle-analyzer.exe"))return;
        auto enqueue=[&](metadb_handle_ptr h,bool priority){auto fp=fingerprint(h);if(!fp.empty()&&(!cache.contains(fp)||(!cache[fp].contains("features")&&cache[fp].value("retry_after",int64_t(0))<=epoch())))scanner->enqueue({idof(h),fp,h},priority);};
        for(auto it=tracks.rbegin();it!=tracks.rend();++it)enqueue(handles[it->id],true);metadb_handle_list library;library_manager::get()->get_all_items(library);for(auto& h:library)enqueue(h,false);
    }
    json dispatch(const json& req){
        json result;
        dispatch(req,{},result);
        return result;
    }
    void dispatch_theme(const json& req){
        const auto id=req.at("id").get<std::string>();
        if(id==lastRequest){
            // A repeated read can recover an interrupted state.json publication.
            const auto op=req.value("op",std::string{});
            // Reuse the original menu tree and command token, never invoke SDK actions twice.
            if(op=="state"||op=="lyrics_document"||op=="menu_open"){lastStatePayload.clear();changed=true;}
            return;
        }
        lastRequest=id;
        if(!pending_reply({id,{}})){
            error.clear();
            try{dispatch(req,{},response);}
            catch(const std::exception& e){error=e.what();response={{"ok",false},{"message",error},{"error",error}};}
        }
        changed=true;
    }
#include "web_bridge.inl"
    void tick(){
        if(dispatchBusy)return;
        pump_cover_edit();
        if(updater->poll()){changed=true;auto u=updater->status();if(!updateNotified&&u.value("automatic",true)&&u.value("available",false)){updateNotified=true;native_ss::open_updates();}}
        for(auto& result:metadata->results()){
            const auto task=result.value("task",std::string{});
            if(task=="covers"&&result.value("ok",false)&&result.contains("result")){
                const auto& payload=result.at("result");
                if(payload.contains("covers"))for(const auto& row:payload.at("covers")){
                    if(row.contains("cover")&&row.at("cover").is_string()){
                        ++webArtRevision;
                        webLast={};
                        break;
                    }
                }
            }
            if(metadataState[task].value("id",std::string{})==result.value("id",std::string{})){
                metadataState[task]=std::move(result);changed=true;
            }
        }
        if(quitting||inside)return;
        tick_desktop_lyrics();
        if(readerAction.is_null()&&reader.next(readerAction))changed=true;
        auto now=Clock::now();accrue();
        if(historyTarget&&now>=historyDeadline)historyTarget.reset();
        auto pc=playback_control::get();auto pm=playlist_manager::get();
        if(accountingPlaying&&lastTrack.is_object()&&!pendingSeek&&pc->is_playing())lastTrack["seconds"]=pc->playback_get_position();
        if(pendingMode){auto mode=*pendingMode;pendingMode.reset();set_mode(false,mode);}
        refill_priority();
        while(!events.empty()){auto e=events.front();events.pop_front();process_new(std::move(e));}
        if(pendingSeek){
            if(now>pendingSeek->expires)pendingSeek.reset();
            else if(pc->is_playing()&&pc->playback_can_seek()){
                metadb_handle_ptr current;if(pc->get_now_playing(current)&&idof(current)==pendingSeek->id){
                    auto seconds=pendingSeek->seconds,length=pc->playback_get_length();pendingSeek.reset();
                    if(length>0)seconds=std::min(seconds,std::max(0.0,length-.05));
                    pc->playback_seek(seconds);if(pc->is_paused())pc->pause(false);changed=true;
                }
            }
        }
        // on_new_track can precede a decoder failure. Preparing another round
        // requires real elapsed playback, so an entirely bad round cannot loop.
        // A single-track temporary search/route playlist stops cleanly instead of repeating forever.
        const bool starting=transition_active();
        if(!starting&&trackStarting)trackStarting=false;
        const bool singleTemp=tracks.size()<=1&&temporarySources.count(source);
        const bool isRadio=source_name()==Radio;
        if(!starting&&events.empty()){
            if(rebuildDeferred){rebuildDeferred=false;rebuild();}
            if(enabled&&!source.empty()&&round().remaining.empty()&&!tracks.empty()&&!singleTemp&&!isRadio&&pc->is_playing()&&roundAudio[source]){next_round();invalidate();rebuild();}
            if(dirty){dirty=false;if(index_of_source()==~size_t(0)){source.clear();clear_tracks_state();enabled=false;remove_owned_queue();}else{refresh();rebuild();}invalidate();}
        }

        collect_scan_results();
        const bool featuresDue=now-lastFeaturesFlush>=std::chrono::seconds(10);
        if(featuresDirty&&(scanner->pending()==0||featuresDue))enqueue_features(now);
        if(!scanPaused&&now-lastScan>std::chrono::seconds(10)){
            if(now-lastFeaturesFlush>=std::chrono::seconds(10)&&
                !asyncWriter.last_error(root/L"features.json").empty())enqueue_features(now);
            const auto pending=scanner->pending();
            queue_scans();lastScan=now;
            if(scanner->pending()!=pending)changed=true;
        }
        // Native queue is reserved for the user's inserts; our bridge entry is removed
        // whenever a user entry appears, preserving that user's queue priority.
        pfc::list_t<t_playback_queue_item> q;pm->queue_get_contents(q);externalQueue.clear();bool own=false,bridgeUsed=false;
        for(auto& item:q){if(owned_queue(item,bridgeUsed))own=true;else externalQueue.insert(idof(item.m_handle));}
        if(own&&!externalQueue.empty())remove_owned_queue();
        // A manual entry can displace the source bridge and then be removed
        // from either UI without a new-track callback. Reconnect only at rest.
        if(!enabled&&!continuingSource.empty()&&!starting&&events.empty()&&
           !q.get_count()&&pc->is_playing())continue_native_source();
        if(!starting&&events.empty()&&enabled&&pc->is_playing()&&q.get_count()==0&&!source.empty()){
            size_t p=~size_t(0),i=~size_t(0);pm->get_playing_item_location(&p,&i);if(!internal(p)&&!round().remaining.empty())rebuild();
        }
        if(ended){ended=false;if(enabled&&!pc->is_playing()&&!pc->get_stop_after_current()&&!source.empty()){
            // Only account the exact managed tail whose EOF was observed. A later
            // successful start, playlist edit, or new round invalidates this snapshot.
            if(eofManaged&&eofSource==source&&eofRevision==revision&&eofRound==round().number&&eofRemaining==round().remaining&&!eofRemaining.empty()){
                for(auto& id:eofRemaining){if(free_mode())ss::consume_free(round(),id,ss::cooldown_size(tracks.size()));else ss::consume(round(),id);}
                invalidate();error="本轮剩余歌曲无法播放，已标记为失败并停止；可重新开始一轮重试";
            }else if(!round().remaining.empty()){error="播放已结束，剩余进度已保留；可点选下一首或重新开始一轮重试";changed=true;}
            if(round().remaining.empty()&&roundAudio[source]&&!tracks.empty()&&!singleTemp){
                if(isRadio){
                    // Similar-track radio never reshuffles/loops itself: seamlessly return to the
                    // previous real user playlist with its preserved round & preference.
                    return_to_previous_source(true);
                }else{
                    next_round();invalidate();rebuild(false);managedRequested=true;
                    pm->playlist_execute_default_action(pm->find_or_create_playlist(Managed),0);
                }
            }
        }}
        poll_theme_request(now);
        pump_clients(now);pump_preview();poll_apply();poll_library_duplicates();poll_stats();poll_playlist_batch();
        if(web.active()||webWatch||webIndexWork.valid()||!webCovers.empty())web_tick(now);
        if(!transition_active())cleanup_temporary_playlists();
        save_personal();
        pump_store_save(now);
        if(changed||now-lastPublish>std::chrono::seconds(2))publish();
    }
};
std::unique_ptr<Engine> engine;
UINT_PTR timer=0;
class QueueObserver:public playback_queue_callback {void on_changed(t_change_origin origin)override{if(engine)try{engine->queue_changed(origin);}catch(...){}};};
service_factory_single_t<QueueObserver> queueObserver;
void CALLBACK tick_proc(HWND,UINT,UINT_PTR,DWORD){try{if(engine)engine->tick();}catch(const std::exception& e){console::print((std::string("Smart Shuffle: ")+e.what()).c_str());}catch(...){console::print("Smart Shuffle: callback failed");}}
class Lifecycle:public initquit {
    void on_init()override{fb2k::inMainThread([]{try{
        if(native_ss::integration_original()){
            auto root=local_path(core_api::get_profile_path())/L"smartshuffle";
            writejson(root/L"state.json",{{"version",1},{"pid",GetCurrentProcessId()},{"component",SS_VERSION},{"integration_mode","original"},{"enabled",false},{"edition","full"},{"fonts",{{"private_resources",privateFontCount}}}});
            console::print("Smart Shuffle: original interface mode; integration inactive");return;
        }
        engine=std::make_unique<Engine>();timer=SetTimer(nullptr,0,40,tick_proc);console::print("Smart Shuffle " SS_VERSION " loaded (bridge v1)");
    }catch(const std::exception& e){console::print((std::string("Smart Shuffle init: ")+e.what()).c_str());}});}
    void on_quit()override{if(timer){KillTimer(nullptr,timer);timer=0;}engine.reset();}
};
initquit_factory_t<Lifecycle> lifecycle;
const GUID menuGroup={0xe8b61f29,0x598c,0x4a63,{0xa5,0x4c,0xab,0x9f,0x60,0x28,0x82,0xea}};
mainmenu_group_popup_factory group(menuGroup,mainmenu_groups::playback,mainmenu_commands::sort_priority_base,"随机偏好");
class Menu:public mainmenu_commands {
    t_uint32 get_command_count()override{return 17;}
public:
    static GUID command_guid(t_uint32 i){return {0x35f6ca00+i,0x949e,0x4405,{0xbc,0x90,0xc3,0x88,0x46,0x31,0xd2,0xa9}};}
private:
    GUID get_command(t_uint32 i)override{return command_guid(i);}
    void get_name(t_uint32 i,pfc::string_base& out)override{
        if(i==15||i==16){out=i==15?"开关桌面歌词":"锁定／解锁桌面歌词";return;}
        if(i==7){out=native_ss::integration_original()?"一键启用新版界面（重启）":"一键停用改动，切换原版（重启）";return;}
        const char* names[]={"调整随机偏好","智能均衡随机","常听优先","重新开始一轮","暂停或继续音频分析","启用或关闭智能调度","检查更新…",""};
        out=i>=8?shortcutLabels[i-8]:names[i];
    }
    bool get_display(t_uint32 i,pfc::string_base& text,t_uint32& flags)override{
        get_name(i,text);
        bool disabled=!engine&&(i<8||i>=12);
        if(i==7)disabled=!native_ss::integration_available();
        if(engine&&(i==12||i==13))
            disabled=engine->profileBlocked||!engine->personalReady||engine->edition!="full"||
                !native_ss::personal_library_enabled()||engine->current_personal_id().empty();
        flags=disabled?flag_disabled:0;
        if(engine&&(i==15||i==16)){
            if(engine->profileBlocked||!engine->storeReady)flags|=flag_disabled;
            if(i==15?engine->desktopLyricsConfig.enabled:engine->desktopLyricsConfig.locked)flags|=flag_checked;
        }
        return true;
    }
    bool get_description(t_uint32 i,pfc::string_base& out)override{
        out=i>=12?"可在键盘快捷键中绑定。":i>=8?"可在键盘快捷键中绑定。停止时从智能随机待播顺序起播。":"每轮全覆盖，根据听歌频率和音频风格调整出场顺序";
        return true;
    }
    GUID get_parent()override{return menuGroup;}
    void execute(t_uint32 i,ctx_t)override{
        using native_ss::Transport;
        try{
            if(i==7){native_ss::integration_switch();return;}
            if(i==15||i==16){
                if(engine){engine->toggle_desktop_lyrics(i==16);engine->publish();}
                return;
            }
            if(i>=12){
                if(!engine||engine->profileBlocked)return;
                json command={{"version",1}};
                if(i==14)command.update({{"op","shuffle_strategy"},{"strategy",engine->shuffleStrategy=="round"?"free":"round"}});
                else{
                    const auto id=engine->current_personal_id(); // nowId, or the saved resume target
                    if(id.empty())return;
                    command.update({{"op","personal_set"},{"kind",i==12?"favorites":"later"},{"tracks",{id}}});
                }
                engine->dispatch(command);
                if(i!=14)engine->save_personal(true);
                engine->save();engine->publish();return;
            }
            if(i>=8){
                auto action=i==8?Transport::play:i==9?Transport::play_pause:i==10?Transport::next:Transport::previous;
                if(engine){engine->transport(action);engine->publish();}
                else {
                    auto pc=playback_control::get();
                    if(action==Transport::play)pc->play_or_unpause();
                    else if(action==Transport::play_pause)pc->play_or_pause();
                    else if(action==Transport::next)pc->next();
                    else pc->previous();
                }
                return;
            }
            if(!engine)return;
            if(i==0){if(engine->themeVersion.empty())native_ss::open_native_preference();else engine->dispatch({{"version",1},{"op","open"},{"include_queue",true}});}
            else if(i==1||i==2)engine->dispatch({{"version",1},{"op","preset"},{"x",i==1?0:.75},{"y",0}});
            else if(i==3)engine->dispatch({{"version",1},{"op","restart"}});
            else if(i==4)engine->dispatch({{"version",1},{"op","scan_pause"}});
            else if(i==5)engine->dispatch({{"version",1},{"op","enable"},{"enabled",!engine->enabled}});
            else{engine->updater->check();native_ss::open_updates();}
            engine->publish();
        }catch(const std::exception& e){popup_message::g_show(e.what(),"随机偏好");}
    }
};
json shortcut_list(){
    json rows=json::array();
    keyboard_shortcut_manager::ptr manager;
    fb2k::std_api_try_get(manager);
    for(unsigned i=8;i<=14;++i){
        auto binding=[&](bool global)->std::string{
            pfc::string8 description;
            try{
                if(manager.is_valid()&&manager->get_key_description_for_action(Menu::command_guid(i),pfc::guid_null,
                        description,keyboard_shortcut_manager::TYPE_MAIN,global))return description.c_str();
            }catch(...){}
            return {};
        };
        auto global=binding(true),local=binding(false);
        rows.push_back({{"id",i},{"label",shortcutLabels[i-8]},{"key",global.empty()?local:global},
                        {"global_key",global},{"local_key",local}});
    }
    return rows;
}
mainmenu_commands_factory_t<Menu> menus;
}
