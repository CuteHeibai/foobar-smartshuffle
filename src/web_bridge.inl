// Included in Engine. WebView events only enqueue messages; SDK calls run from tick.
struct WebWatch final : library_callback_dynamic_impl_base, playlist_callback_impl_base {
    uint64_t stamp=1;
    WebWatch():playlist_callback_impl_base(playlist_callback::flag_on_items_added|
        playlist_callback::flag_on_items_removed|playlist_callback::flag_on_items_reordered|
        playlist_callback::flag_on_items_modified|playlist_callback::flag_on_playlist_created|
        playlist_callback::flag_on_playlists_removed|playlist_callback::flag_on_playlist_renamed|
        playlist_callback::flag_on_playlists_reorder) {}
    void on_items_added(metadb_handle_list_cref) override {++stamp;}
    void on_items_removed(metadb_handle_list_cref) override {++stamp;}
    void on_items_modified(metadb_handle_list_cref) override {++stamp;}
    void touch(size_t i) {
        pfc::string8 name;playlist_manager::get()->playlist_get_name(i,name);
        if(name!=Managed&&!temporary_source_name(name))++stamp;
    }
    void on_items_added(size_t i,size_t,metadb_handle_list_cref,const bit_array&) override {touch(i);}
    void on_items_removed(size_t i,const bit_array&,size_t,size_t) override {touch(i);}
    void on_items_reordered(size_t i,const size_t*,size_t) override {touch(i);}
    void on_items_modified(size_t i,const bit_array&) override {touch(i);}
    void on_playlist_created(size_t,const char*,size_t) override {++stamp;}
    void on_playlists_removed(const bit_array&,size_t,size_t) override {++stamp;}
    void on_playlists_reorder(const size_t*,size_t) override {++stamp;}
    void on_playlist_renamed(size_t,const char*,size_t) override {++stamp;}
};
struct WebIndex {
    uint64_t session=0,stamp=0;
    std::unordered_map<std::string,metadb_handle_ptr> handles;
    std::vector<json> rows;
};
struct WebCover {
    uint64_t session,id;
    std::future<std::string> work;
};
native_ss::WebFrontend web;
std::unique_ptr<WebWatch> webWatch;
uint64_t webSession=0,webQueueRevision=1,webArtRevision=1;
bool webReduce=false,webImmersive=false;
std::string webDestination;
std::optional<uint64_t> webPreview;
Clock::time_point webLast{};
std::future<WebIndex> webIndexWork;
WebIndex webIndex;
std::vector<WebCover> webCovers;
std::unordered_set<std::string> webListed;

HWND web_panel() const {return reinterpret_cast<HWND>(static_cast<uintptr_t>(themeWindow));}
void web_cancel_preview(){
    if(webPreview&&preview&&preview->seed==*webPreview&&!applyRequest)dispatch({{"op","cancel"},{"version",1}});
    webPreview.reset();
}
void web_close(){
    webDestination.clear();
    webImmersive=false;
    web.close();
    hoverFocus.set_surface(web_panel());
    web_cancel_preview();
    webWatch.reset();
    webListed.clear();
    webIndex={};
    changed=true;
}
void web_post(const json& packet){
    web.post(wide(packet.dump(-1,' ',false,json::error_handler_t::replace)));
}
void web_reply(uint64_t id,const json& result){
    if(result.is_object()&&!result.value("ok",true)){
        web_post({{"version",1},{"id",id},{"ok",false},{"message",result.value("message","状态已变化，请重试")}});
    }else web_post({{"version",1},{"id",id},{"ok",true},{"result",result}});
}
static json web_track(const metadb_handle_ptr& h){
    metadb_info_container::ptr cached;
    std::string title,artist,album,albumArtist;
    double duration=0;
    if(h->get_info_ref(cached)){
        const auto& info=cached->info();
        const auto get=[&](const char* k){auto v=info.meta_get(k,0);return v?std::string(v):std::string{};};
        title=get("TITLE");artist=get("ARTIST");album=get("ALBUM");albumArtist=get("ALBUM ARTIST");
        duration=info.get_length();
    }
    if(title.empty())title=narrow(fs::path(wide(h->get_path())).stem().wstring());
    return {{"id",idof(h)},{"title",title},{"album",album},{"artist",artist},{"albumArtist",albumArtist},
        {"duration",std::isfinite(duration)&&duration>0?duration:0}};
}
void web_publish(){
    auto pc=playback_control::get();
    auto pm=playlist_manager_v5::get();
    json lists=json::array();
    for(size_t i=0;i<pm->get_playlist_count();++i){
        if(!is_real_user_playlist(i))continue;
        pfc::string8 name;pm->playlist_get_name(i,name);
        lists.push_back({{"name",name.c_str()},{"guid",guidstr(pm->playlist_get_guid(i))},
            {"count",pm->playlist_get_item_count(i)},{"reorderable",playlist_reorderable(i)},
            {"writable",playlist_writable(i)},{"automatic",autoplaylist_manager::get()->is_client_present(i)}});
    }
    metadb_handle_ptr h;
    json current=nullptr;
    if(pc->get_now_playing(h)){
        current=web_track(h); current["duration"]=pc->playback_get_length_ex();
    }else if(transition_active())return; // The decoder is changing tracks. Do not dismiss the lyrics screen.
    else if(resumeReady)current=lastTrack;
    if(current.is_object())webListed.insert(current.at("id").get<std::string>());
    json p=nullptr;
    if(webPreview&&preview&&preview->seed==*webPreview){
        p=preview_json();p["source"]=preview->source;
        for(const auto& row:p.at("tracks"))webListed.insert(row.at("id").get<std::string>());
    }
    json s={{"current",current},{"playing",pc->is_playing()},{"paused",pc->is_paused()},
        {"position",pc->is_playing()?pc->playback_get_position():current.is_object()?current.value("seconds",0.):0.},
        {"seekable",pc->is_playing()&&pc->playback_can_seek()},{"volume",pc->get_volume()},
        {"source",source},{"source_name",source_name()},{"point",source.empty()?ss::Point{}:round().preference},
        {"revision",revision},{"queueRevision",webQueueRevision},{"personalRevision",personal.revision()},
        {"artRevision",webArtRevision},{"lyricsRevision",lyricsRevision},{"catalogRevision",webWatch->stamp},{"enabled",enabled},
        {"playlists",std::move(lists)},{"appearance",themeAppearance},{"reduce",webReduce},
        {"tools",true},{"immersive",webImmersive},{"miniPlayer",miniPlayer.enabled()},
        {"priorityCount",web_priority_count()},{"canUndoQueue",webUndo&&webUndoAt==webQueueRevision},
        {"nativeOrder",pm->playback_order_get_active()},{"strategy",shuffleStrategy},
        {"desktopLyrics",desktopLyricsConfig.enabled},{"desktopLocked",desktopLyricsConfig.locked},
        {"inLater",personalReady&&current.is_object()&&personal.contains("later",current.at("id").get_ref<const std::string&>())},
        {"preview",std::move(p)},{"preview_pending",previewDirty||previewWork.valid()}};
    size_t pi=~size_t(0),item=~size_t(0);
    if(pm->get_playing_item_location(&pi,&item)&&pi<pm->get_playlist_count()&&
       guidstr(pm->playlist_get_guid(pi))==source&&item<pm->playlist_get_item_count(pi))
        s["sourceItem"]=item;
    web_post({{"version",1},{"state",std::move(s)}});
}
void web_index(){
    if(webIndexWork.valid()||webIndex.stamp==webWatch->stamp)return;
    webIndexWork=std::async(std::launch::async,[lists=library_sources(true),stamp=webWatch->stamp,
        session=webSession,life=alive]{
        WebIndex index;index.stamp=stamp;index.session=session;
        for(auto& list:lists)for(const auto& h:*list){
            if(!life->load())return WebIndex{};
            if(index.handles.emplace(idof(h),h).second)index.rows.push_back(web_track(h));
        }
        return index;
    });
}
metadb_handle_ptr web_handle(const std::string& id){
    if(auto it=webIndex.handles.find(id);it!=webIndex.handles.end())return it->second;
    if(webListed.count(id))return handle_id(id);
    throw std::runtime_error("曲目已变化，请稍后再试");
}
// Read the existing metadata helper's versioned map only on a cover worker.
// The page cannot supply a file path. Legacy manifests use Path rather than RawPath.
struct WebArtCache {
    std::mutex mutex;
    fs::file_time_type modified{};
    json tracks;
    std::vector<BYTE> image(const fs::path& root,const std::string& raw,const std::string& legacy){
        const auto manifest=root/L"covers.json";
        fs::path file;
        {
            std::lock_guard<std::mutex> lock(mutex);
            auto stamp=fs::last_write_time(manifest);
            if(!tracks.is_object()||modified!=stamp){
                if(fs::file_size(manifest)>64*1024*1024)return {};
                auto data=readjson(manifest,true);
                if(data.value("version",0)!=1||!data.at("tracks").is_object())return {};
                tracks=std::move(data.at("tracks"));
                modified=stamp;
            }
            auto item=tracks.find(raw);
            if(item==tracks.end())item=tracks.find(legacy);
            if(item==tracks.end()||!item->contains("cover"))return {};
            file=wide(item->at("cover").get<std::string>());
        }
        const auto folder=root/L"album-covers";
        const auto stem=file.stem().wstring(),ext=file.extension().wstring();
        if(file.parent_path()!=folder||stem.size()!=64||stem.find_first_not_of(L"0123456789abcdef")!=std::wstring::npos||
           (ext!=L".jpg"&&ext!=L".png"&&ext!=L".gif"&&ext!=L".webp")||
           (GetFileAttributesW(folder.c_str())&FILE_ATTRIBUTE_REPARSE_POINT)||
           (GetFileAttributesW(file.c_str())&FILE_ATTRIBUTE_REPARSE_POINT))return {};
        auto size=fs::file_size(file);
        if(size<12||size>24*1024*1024)return {};
        std::vector<BYTE> bytes(static_cast<size_t>(size));
        std::ifstream stream(file,std::ios::binary);
        if(!stream.read(reinterpret_cast<char*>(bytes.data()),static_cast<std::streamsize>(size)))return {};
        return native_ss::web_thumbnail(bytes.data(),bytes.size());
    }
};
std::shared_ptr<WebArtCache> webArtCache=std::make_shared<WebArtCache>();
void web_cover(uint64_t id,const std::string& track){
    auto h=web_handle(track);
    if(webCovers.size()>=8 || filesystem::g_is_remote(h->get_path())){web_reply(id,"");return;}
    webCovers.push_back({webSession,id,std::async(std::launch::async,[h,aborter=&coverAbort,cache=webArtCache,base=root]()->std::string{
        std::vector<BYTE> thumbnail;
        try{
            metadb_handle_list list;list.add_item(h);
            pfc::list_t<GUID> ids;ids.add_item(album_art_ids::cover_front);
            auto reader=album_art_manager_v2::get()->open(list,ids,*aborter);
            auto data=reader->query(album_art_ids::cover_front,*aborter);
            thumbnail=native_ss::web_thumbnail(data->get_ptr(),data->get_size());
        }catch(...){}
        if(thumbnail.empty()&&!aborter->is_aborting()){
            try{
                const auto path=local_path(h->get_path());
                // Some MP3 writers use APIC type 6 for the jacket. Never use a shared disc image.
                if(_wcsicmp(path.extension().c_str(),L".mp3")==0){
                    try{
                        auto reader=album_art_extractor::g_open(file_ptr(),h->get_path(),*aborter);
                        auto art=reader->query(album_art_ids::disc,*aborter);
                        thumbnail=native_ss::web_thumbnail(art->get_ptr(),art->get_size());
                    }catch(...){}
                }
                if(thumbnail.empty()&&!aborter->is_aborting())
                    thumbnail=cache->image(base,idof(h),narrow(path.wstring())+"|"+std::to_string(h->get_subsong_index()));
            }catch(...){}
        }
        if(thumbnail.empty())return {};
        pfc::string8 value;pfc::base64_encode(value,thumbnail.data(),thumbnail.size());
        return std::string("data:image/jpeg;base64,")+value.c_str();
    })});
}
json web_page(const std::string& op,const json& fields){
    const auto off=fields.at("offset").get<size_t>();
    const auto stamp=webWatch->stamp;
    if(fields.contains("revision")&&fields.at("revision")!=stamp)throw std::runtime_error("曲库已更新");
    json items=json::array();
    size_t total=0;
    if(op=="library"){
        web_index();
        if(webIndex.stamp!=stamp)return {{"loading",true}};
        total=webIndex.rows.size();
        for(auto i=off;i<total&&items.size()<256;++i)items.push_back(webIndex.rows[i]);
    }else if(op=="list"){
        const auto pi=edit_playlist_guid(fields.at("guid").get<std::string>());
        auto pm=playlist_manager::get();total=pm->playlist_get_item_count(pi);
        for(auto i=off;i<total&&items.size()<100;++i){
            metadb_handle_ptr h;
            if(!pm->playlist_get_item_handle(h,pi,i))throw std::runtime_error("歌单已变化");
            items.push_back(web_track(h));
        }
    }else{
        json page;
        if(op=="history"||op=="favorites"){
            if(!personalReady)throw std::runtime_error("个人音乐记录不可用");
            page=personal.page(op,off,100);
        }else{
            std::string scope=op=="priority"?"priority":enabled?"remaining":"native";
            json reply;
            dispatch({{"version",1},{"op","queue_page"},{"scope",scope},{"offset",off},{"limit",100}}, {}, reply);
            page=std::move(reply.at("queue_page"));
        }
        items=std::move(page.at("items"));
        total=page.at("total").get<size_t>();
    }
    if(op!="library")for(auto& row:items)webListed.insert(row.at("id").get<std::string>());
    return {{"items",std::move(items)},{"total",total},{"revision",stamp}};
}
#include "web_tools.inl"
#include "web_queue.inl"
// Rebuild allowed commands from individual fields. Never forward a page's arbitrary v1 object.
void web_request(uint64_t id,const std::string& op,const json& f){
    if(op=="ready"){web.ready();hoverFocus.set_surface(nullptr);web_reply(id,nullptr);webLast={};changed=true;return;}
    if(!web.visible())throw std::runtime_error("界面尚未就绪");
    if(op=="close"){web_reply(id,nullptr);web_close();return;}
    if(op=="immersive"){
        webImmersive=f.at("enabled").get<bool>();
        changed=true;webLast={};web_reply(id,nullptr);return;
    }
    if(op=="playlist_action"){web_playlist_action(id,f);return;}
    if(web_tools_request(id,op,f))return;
    if(op=="enqueue"||op=="queue_edit"||op=="queue_remove"){
        web_queue_edit(id,op,f);return;
    }
    if(op=="art"){web_cover(id,f.at("track_id").get<std::string>());return;}
    if(op=="library"||op=="list"||op=="favorites"||op=="history"||op=="priority"||op=="upcoming"){
        web_reply(id,web_page(op,f));return;
    }
    if(op=="lyrics"){
        json reply=json::object();
        if(!nowId.empty()&&f.at("track_id")==nowId&&f.at("revision")==lyricsRevision)
            dispatch({{"version",1},{"op","lyrics_document"},{"track_id",nowId},{"revision",lyricsRevision},
                {"offset",f.at("offset").get<size_t>()}}, {}, reply);
        web_reply(id,reply.value("lyrics",json{{"synced",false},{"lines",json::array()}}));
        return;
    }
    json cmd={{"version",1},{"op",op}};
    auto pc=playback_control::get();
    if(op=="volume"){
        pc->set_volume(std::clamp(f.at("value").get<float>(),-100.f,0.f));
        webLast={};web_reply(id,nullptr);return;
    }else if(op=="seek"){
        metadb_handle_ptr h;
        if(!pc->get_now_playing(h)||f.at("track_id")!=idof(h)||!pc->playback_can_seek())
            throw std::runtime_error("当前歌曲无法定位");
        pc->playback_seek(std::clamp(f.at("seconds").get<double>(),0.,std::max(0.,pc->playback_get_length_ex())));
        webLast={};web_reply(id,nullptr);return;
    }else if(op=="play_order"){
        if(!f.at("order").is_number_integer())throw std::runtime_error("播放模式无效");
        const auto order=f.at("order").get<int64_t>();
        if(order<0||order>2)throw std::runtime_error("播放模式无效");
        cmd["op"]="playback_mode";cmd["mode"]="native";cmd["order"]=order;
    }else if(op=="strategy"){
        cmd["op"]="shuffle_strategy";cmd["strategy"]=f.at("value").get<std::string>();
    }else if(op=="desktop_lyrics"){
        cmd["enabled"]=f.at("enabled").get<bool>();
    }else if(op=="play_similar"){
        const auto track=f.at("track_id").get<std::string>();
        web_handle(track);
        cmd["track_id"]=track;
    }else if(op=="later_selection"){
        const auto ids=f.at("tracks").get<std::vector<std::string>>();
        if(ids.empty()||ids.size()>1024)throw std::runtime_error("请选择 1 至 1024 首歌曲");
        for(const auto& track:ids)web_handle(track);
        cmd["op"]="personal_set";cmd["kind"]="later";cmd["tracks"]=ids;cmd["value"]=f.at("value").get<bool>();
    }else if(op=="listen_later"){
        const auto track=f.at("track_id").get<std::string>();
        web_handle(track);
        cmd["op"]="personal_set";cmd["kind"]="later";
        cmd["tracks"]=json::array({track});cmd["value"]=f.at("value").get<bool>();
    }else if(op=="mode"){
        cmd["op"]="playback_mode";cmd["mode"]=f.at("enabled").get<bool>()?"smart":"native";cmd["order"]=0;
    }else if(op=="appearance"){
        cmd["op"]="theme_appearance";cmd["appearance"]=f.at("mode");
    }else if(op=="play_playlist"){
        cmd["playlist_guid"]=f.at("guid");
    }else if(op=="catalog_play"){
        // The page sends a revision and the selected occurrence, never the entire library.
        const auto item=f.at("index").get<size_t>();
        if(webIndex.stamp!=webWatch->stamp||webIndex.stamp!=f.at("revision").get<uint64_t>()||
           item>=webIndex.rows.size()||webIndex.rows[item].at("id")!=f.at("track_id"))
            throw std::runtime_error("曲库已变化，请重新选择");
        metadb_handle_list all;
        for(const auto& row:webIndex.rows)all.add_item(webIndex.handles.at(row.at("id").get_ref<const std::string&>()));
        play_matched_list(all,item,std::nullopt,{},cmd);
        webLast={};web_reply(id,cmd);return;
    }else if(op=="play"||op=="favorite"){
        const auto ids=f.at("tracks").get<std::vector<std::string>>();
        if(ids.empty())throw std::runtime_error("未选择歌曲");
        for(const auto& track:ids)web_handle(track);
        if(op=="play"){
            const auto guid=f.value("guid",std::string{});
            if(!guid.empty()){
                const auto pi=edit_playlist_guid(guid),at=f.at("index").get<size_t>();
                metadb_handle_ptr h;
                auto pm=playlist_manager::get();
                if(at>=pm->playlist_get_item_count(pi)||!pm->playlist_get_item_handle(h,pi,at)||f.at("track_id")!=idof(h))
                    throw std::runtime_error("歌单已变化，请重新选择");
                cmd["playlist"]=pi;cmd["item"]=at;
            }else{
                cmd["op"]="play_match";cmd["tracks"]=ids;cmd["track_id"]=f.at("track_id");
            }
        }else{
            cmd["op"]="personal_set";cmd["kind"]="favorites";cmd["value"]=f.at("value").get<bool>();cmd["tracks"]=ids;
        }
    }else if(op=="reorder"){
        cmd["op"]="track_reorder";cmd["playlist_guid"]=f.at("guid");
        cmd["order"]=f.at("order");cmd["expected"]=f.at("expected");
    }else if(op=="play_upcoming"){
        // A repeated track can occur more than once. Use the exact row from this
        // source, including temporary album or search playlists hidden from the UI.
        if(enabled||source.empty()||f.at("source")!=source||f.at("revision")!=revision||
           f.at("catalogRevision")!=webWatch->stamp)throw std::runtime_error("待播列表已变化");
        const size_t pi=index_of_source(),at=f.at("item").get<size_t>();
        auto pm=playlist_manager::get();
        metadb_handle_ptr h;
        if(pi>=pm->get_playlist_count()||at>=pm->playlist_get_item_count(pi)||
           !pm->playlist_get_item_handle(h,pi,at)||f.at("track_id")!=idof(h))
            throw std::runtime_error("待播歌曲已变化");
        cmd["op"]="play";cmd["playlist"]=pi;cmd["item"]=at;
    }else if(op=="play_id"){
        cmd["track_id"]=f.at("track_id");
    }else if(op=="queue_play"){
        if(f.contains("queueRevision")&&f.at("queueRevision")!=webQueueRevision)
            throw std::runtime_error("优先待播已变化，请重新选择");
        cmd["index"]=f.at("index");cmd["track_id"]=f.at("track_id");cmd["scope"]="priority";
    }else if(op=="preview"){
        if(applyRequest||autoApply)throw std::runtime_error("正在应用上次预览");
        const bool fresh=!webPreview||!preview||*webPreview!=preview->seed;
        make_preview({{"x",f.at("x")},{"y",f.at("y")},{"include_queue",f.at("include_queue")}},fresh);
        webPreview=preview->seed;webLast={};web_reply(id,nullptr);return;
    }else if(op=="cancel"){
        web_cancel_preview();webLast={};web_reply(id,nullptr);return;
    }else if(op=="apply"){
        if(!webPreview||!preview||*webPreview!=preview->seed||f.at("source")!=source||f.at("revision")!=revision)
            throw std::runtime_error("播放状态已变化，请核对新顺序");
        cmd["token"]=f.at("token");
        cmd["id"]="web-"+std::to_string(webSession)+"-"+std::to_string(id);
    }else if(op!="play_pause"&&op!="previous"&&op!="next"){
        throw std::runtime_error("不支持的界面操作");
    }
    json reply;
    dispatch(cmd,{},reply);
    webLast={};
    if(op=="apply"&&applyRequest&&cmd.at("id")==applyRequest->id){
        applyRequest->webSession=webSession;applyRequest->webId=id;
    }else web_reply(id,reply);
}
void web_tick(Clock::time_point now){
    if(webIndexWork.valid()&&webIndexWork.wait_for(std::chrono::seconds(0))==std::future_status::ready){
        auto result=webIndexWork.get();
        if(web.active()&&result.session==webSession)webIndex=std::move(result);
    }
    for(auto it=webCovers.begin();it!=webCovers.end();){
        if(it->work.wait_for(std::chrono::seconds(0))!=std::future_status::ready){++it;continue;}
        auto data=it->work.get();
        if(web.visible()&&it->session==webSession)web_reply(it->id,data);
        it=webCovers.erase(it);
    }
    if(!web.active())return;
    web.tick(web_panel());
    if(!web.active()){
        hoverFocus.set_surface(web_panel());
        web_cancel_preview();webWatch.reset();webIndex={};webListed.clear();changed=true;return;
    }
    for(int n=0;n<6&&web.active();++n){
        const auto packet=web.receive();
        if(packet.empty())break;
        uint64_t id=0;
        try{
            const auto req=json::parse(narrow(packet));
            id=req.at("id").get<uint64_t>();
            if(!id||req.at("version")!=1||!req.at("fields").is_object())throw std::runtime_error("界面协议不兼容");
            web_request(id,req.at("op").get<std::string>(),req.at("fields"));
        }catch(const std::exception& e){
            web_reply(id,{{"ok",false},{"message",e.what()}});
        }
    }
    if(web.visible()&&now-webLast>=std::chrono::milliseconds(250)){webLast=now;web_publish();}
}
