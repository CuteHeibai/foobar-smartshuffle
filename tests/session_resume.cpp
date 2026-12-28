#include "core.hpp"
#include <chrono>
#include <deque>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <optional>

using json=nlohmann::json;
using Clock=std::chrono::steady_clock;
namespace fs=std::filesystem;
namespace pfc {
    using string8=std::string;
    template<class T> struct list_t : std::vector<T> {
        size_t get_count() const {return this->size();}
    };
    struct bit_array_false {};
}
struct metadb_handle_ptr : std::string {
    using std::string::string;
    bool is_valid() const { return !empty(); }
};
const metadb_handle_ptr target="file://fixture.cue|2", other="file://fixture.cue|1";
std::string idof(const metadb_handle_ptr& h){return h;}
std::string parseguid(std::string value){return value;}
struct metadb_handle_list : std::vector<metadb_handle_ptr> {
    size_t get_count() const {return size();}
    void add_item(metadb_handle_ptr h){push_back(h);}
};
struct t_playback_queue_item {metadb_handle_ptr m_handle; size_t m_playlist=SIZE_MAX,m_item=SIZE_MAX;};
struct playlist_manager {
    static playlist_manager* get(){static playlist_manager pm;return &pm;}
    std::vector<t_playback_queue_item> queue;
    size_t queue_get_count(){return queue.size();}
    void queue_get_contents(std::vector<t_playback_queue_item>& q){q=queue;}
    void queue_add_item(metadb_handle_ptr h){queue.push_back({h});}
    void queue_flush(){queue.clear();}
    void queue_add_item_playlist(size_t p,size_t i){queue.push_back({rows.at(p).at(i),p,i});}
    std::vector<std::string> guids={"regular","library"};
    std::vector<metadb_handle_list> rows{{{target,other,target}},{{other,target}}};
    size_t playing=SIZE_MAX, index=SIZE_MAX;
    size_t get_playlist_count(){return rows.size();}
    size_t find_playlist_by_guid(std::string id){
        for(size_t i=0;i<guids.size();++i)if(guids[i]==id)return i;
        return SIZE_MAX;
    }
    bool playlist_get_name(size_t p,std::string& s){
        s=guids.at(p)=="library"?"__smartshuffle_library__":"Regular";return true;
    }
    size_t playlist_get_item_count(size_t p){return rows.at(p).size();}
    void playlist_get_item_handle(metadb_handle_ptr& h,size_t p,size_t i){h=rows.at(p).at(i);}
    bool playlist_find_item(size_t,const metadb_handle_ptr&,size_t&){return false;} // force id fallback
    void playlist_get_all_items(size_t p,metadb_handle_list& list){list=rows.at(p);}
    size_t find_or_create_playlist(const char*){throw std::runtime_error("unexpected managed fallback");}
    void playlist_insert_items(size_t,size_t,metadb_handle_list,pfc::bit_array_false){}
    void playlist_execute_default_action(size_t p,size_t i){queue_flush();playing=p;index=i;}
};
using playlist_manager_v5=playlist_manager;
json readjson(fs::path path){return json::parse(std::ifstream(path));}
void writejson(fs::path path,const json& j){std::ofstream(path)<<j.dump(2);}
struct Fixture {
    fs::path root=".";
    std::string source,error,shuffleStrategy,returnSource,returnSourceName;
    bool enabled=false,resumeReady=false,managedRequested=false;
    json lastTrack;
    static constexpr size_t queueWindow=2; // small substitute for the SDK's bounded queue
    std::deque<metadb_handle_ptr> queueTail;
    std::map<std::string,ss::Round> rounds;
    struct SeekTarget {std::string id;double seconds;Clock::time_point expires;};
    std::optional<SeekTarget> pendingSeek;
    metadb_handle_ptr session_handle(std::string id){return metadb_handle_ptr(id.c_str());}
    bool owned_queue(const t_playback_queue_item&,bool&){return false;}
    #include "session_resume.inc"
};
int main(int argc,char** argv){
    if(argc!=4)return 2;
    Fixture f;
    auto& pm=*playlist_manager::get();
    std::string mode=argv[2],source=argv[3];
    if(std::string(argv[1])=="save"){
        f.enabled=mode=="smart";
        f.source=source;
        f.rounds[source]={7,{}, {other}, {target},target};
        f.lastTrack={{"id",std::string(target)},{"playlist","regular"},{"item",2},{"seconds",12.25}};
        pm.queue_add_item(other);
        pm.queue_add_item(target);
        f.queueTail.push_back(other);
        f.queueTail.push_back(target);
        f.save_session();
        writejson("store.json",{{"enabled",f.enabled},{"source",source},{"rounds",f.rounds}});
        return !f.error.empty();
    }
    // Playlist indices changed between launches.
    std::swap(pm.guids[0],pm.guids[1]);
    std::swap(pm.rows[0],pm.rows[1]);
    f.load_fields(readjson("store.json"));
    f.restore_session();
    if(!f.error.empty() || !f.resume_session())return 3;
    if(f.enabled!=(mode=="smart") || f.source!=source || pm.guids.at(pm.playing)!=source ||
       pm.index!=(source=="library"?1:2) || pm.rows.at(pm.playing).at(pm.index)!=target ||
       !f.pendingSeek || f.pendingSeek->id!=target || f.pendingSeek->seconds!=12.25 ||
       pm.queue.size()!=2 || pm.queue[0].m_handle!=other || pm.queue[1].m_handle!=target ||
       f.queueTail.size()!=2 || f.queueTail[0]!=other || f.queueTail[1]!=target ||
       json(f.rounds)!=readjson("store.json").at("rounds"))return 4;
    std::cout<<mode<<" "<<source<<" restart passed\n";
}
