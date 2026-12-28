// Engine methods. Only the main thread touches the queue, SDK handles or the UI.
metadb_handle_ptr upcoming_lyric_track(){
    pfc::list_t<t_playback_queue_item> queue;
    playlist_manager::get()->queue_get_contents(queue);
    if(queue.get_count())return queue[0].m_handle;
    if(enabled&&!source.empty()&&!transition_active()){
        const auto& ids=round().remaining;
        if(!ids.empty()){
            auto it=handles.find(ids.front());
            if(it!=handles.end())return it->second;
        }
    }
    return {};
}

static int lyric_quality(const dl::LyricsDocument& doc){
    if(doc.lines.empty())return 0;
    if(!doc.synced)return 1;
    if(!doc.coverage().timed)return 2;
    return doc.has_translation?4:3;
}

static bool searched_lyrics(const dl::LyricsDocument& doc){
    return doc.source=="lrclib"||doc.source=="amll"||doc.source=="qq"||doc.source=="netease";
}

static bool better_lyrics(const dl::LyricsDocument& doc,const dl::LyricsDocument& old,bool new_selection=false){
    const auto next=doc.coverage(),prev=old.coverage();
    if(!next.total)return false;
    if(!prev.total)return true;
    if(old.synced&&dl::timed_excerpt(next,prev)&&dl::matching_vocals(doc,old).empty())return false;
    if(next.timed&&prev.timed){
        if(dl::timed_excerpt(prev,next)&&next.timed>=2*prev.timed&&next.timed*2>=next.total)return true;
        if(next.timed<prev.timed&&next.timed*prev.total<prev.timed*next.total)return false;
        if(next.timed>prev.timed&&next.timed*prev.total>prev.timed*next.total)return true;
        if(next.timed==prev.timed&&next.ai!=prev.ai)return next.ai<prev.ai;
    }
    if(doc.synced==old.synced&&bool(next.timed)==bool(prev.timed)&&
       searched_lyrics(doc)!=searched_lyrics(old)){
        // Favor the verified search winner in automatic mode. It cannot demote
        // authored word times, and a file watcher must not switch it back.
        return searched_lyrics(doc)&&next.timed*prev.total>=prev.timed*next.total;
    }
    if(new_selection&&searched_lyrics(doc)&&searched_lyrics(old)&&
       lyric_quality(doc)==lyric_quality(old)&&next.timed*prev.total>=prev.timed*next.total)return true;
    return lyric_quality(doc)>lyric_quality(old);
}

bool allow_alignment() const {return lyricChoice.empty()||lyricChoice=="cache";}
bool should_lookup_versions() const {
    if(refreshVersions)return true;
    if(lyricChoice=="local")return false;
    if(!lyricChoice.empty()&&lyricChoice!="cache")return true;
    return (desktopLyricsConfig.online_lyrics||lyricChoice=="cache")&&
        (lyricsMissingSince||desktopLyrics->has_lyrics());
}

void accept_lyric_extra(LyricExtra data,bool ready=false){
    if(!lyricsTrack.is_valid()||data.id!=idof(lyricsTrack))return;
    if(!ready&&!data.report.empty())lyricSearch=data.report;
    if(!ready&&data.doc.source!="local_ai"&&data.status.empty()){
        lyricVersions=data.versions;lyricCached=data.cached;
        if(lyricCached&&lyricChoice.empty()&&storeReady&&!profileBlocked){
            lyricChoices[data.id]="cache";lyricChoice="cache";save();
        }
    }
    if(data.report.empty())alignmentStatus=data.status;
    changed=true;
    if(data.instrumental&&lyricsPolicy=="auto"&&!desktopLyrics->has_lyrics()){
        lyricsInstrumental=true;
        lyricsMissingSince.reset();
        desktopLyrics->set_searching(false);
        ++lyricsRevision;
        return;
    }
    auto& doc=data.doc;
    if(doc.lines.empty())return;
    if(doc.source!="local_ai"){
        const auto& old=desktopLyrics->document();
        const bool pinned=!allow_alignment();
        if(pinned&&data.selected!=lyricChoice)return;
        if(!pinned&&(!dl::enrich_lyrics(doc,old,lyricsOffsetMs)||!better_lyrics(doc,old,!data.selected.empty()&&data.selected!=lyricSelected)))return;
        if(!pinned&&!ready&&old.synced&&old.lines.size()&& !playback_control::get()->is_paused()){
            const auto ms=lyrics_milliseconds(playback_control::get()->playback_get_position());
            const auto at=ms+old.lrc_offset_ms+desktopLyricsConfig.offset_ms;
            auto next=std::upper_bound(old.lines.begin(),old.lines.end(),at,
                [](int64_t t,const auto& line){return t<line.start_ms;});
            if(next!=old.lines.end()&&next!=old.lines.begin()&&next->start_ms-at<=8000){
                upgradeAt=ms+next->start_ms-at;
                upgradeDeadline=Clock::now()+std::chrono::milliseconds(next->start_ms-at+250);
                lyricUpgrade=std::move(data);return;
            }
        }
        dl::keep_translations(doc,old,lyricsOffsetMs);
        lyricSelected=data.selected;
        const auto coverage=doc.coverage();
        alignmentStatus=coverage.ai?(coverage.timed==coverage.total?"aligned":"partial"):"";
        alignmentAttempted=false;
        if(coverage.timed)lyricsUpgradeSince.reset();
    }
    if(doc.source=="local_ai"&&desktopLyrics->document().synced){
        auto merged=desktopLyrics->document();
        if(!dl::apply_alignment(merged,std::move(doc),data.boundaries,lyricsOffsetMs)){
            alignmentStatus="unmatched";return;
        }
        const auto coverage=merged.coverage();
        alignmentStatus=coverage.timed<coverage.total?"partial":"aligned";
        merged.source="local_ai";
        desktopLyrics->set_document(std::move(merged));
        ++lyricsRevision;
        return;
    }
    if(doc.source=="local_ai"){
        for(auto& l:doc.lines)l.ai_timed=l.has_word_timing();
        const auto coverage=doc.coverage();
        if(!coverage.ai){alignmentStatus="unmatched";return;}
        alignmentStatus=coverage.ai<coverage.total?"partial":"aligned";
    }
    doc.lrc_offset_ms=static_cast<int>(std::clamp<int64_t>(
        int64_t(doc.lrc_offset_ms)+lyricsOffsetMs,INT_MIN,INT_MAX));
    desktopLyrics->set_document(std::move(doc));
    if(!desktopLyrics->document().coverage().timed&&!lyricsUpgradeSince)lyricsUpgradeSince=Clock::now();
    lyricsMissingSince.reset();
    ++lyricsRevision;
}

void start_lyric_extra(const metadb_handle_ptr& h,bool next,bool ai){
    const auto id=idof(h);
    metadb_info_container::ptr cached;
    if(!next&&!ai){lyricSearch={{"state","metadata"}};changed=true;}
    if(!h->get_info_ref(cached))return;
    const auto& info=cached->info();
    json request={{"task","lyrics"},{"duration",info.get_length()}};
    if(ai){
        if(h->get_subsong_index()!=0||info.get_length()<=0||info.get_length()>600)return;
        auto path=local_path(h->get_path());
        if(!local_lyrics_path(path))return;
        const auto& doc=desktopLyrics->document();
        if(doc.lines.size()>512)return;
        json lines=json::array();
        size_t bytes=0;
        for(const auto& line:doc.lines){
            bytes+=line.text.size();
            if(bytes>20000)return;
            if(!line.text.empty()&&!line.has_word_timing()){
                lines.push_back(line.text);
                if(doc.synced){
                    auto offset=int64_t(doc.lrc_offset_ms)-lyricsOffsetMs;
                    request["windows"].push_back({line.start_ms-offset,line.end_ms-offset});
                }
            }
        }
        if(!doc.lines.empty()&&lines.empty())return;
        request["lines"]=std::move(lines);
        request["audio"]=narrow(path.wstring());
        request["ai"]=true;
        alignmentStatus="running";
    }else{
        const auto title=info.meta_get("TITLE",0),artist=info.meta_get("ARTIST",0);
        if(!title||!artist||!*title||!*artist||info.get_length()<=0)return;
        const auto policy=lyricsPolicies.value(id,std::string("auto"));
        if(policy=="hide"||policy=="instrumental"||
           (policy!="vocal"&&dl::detail::instrumental_title(title)))return;
        const auto choice=lyricChoices.value(id,std::string{});
        if(choice=="local"&&!refreshVersions)return;
        request["lookup"]=true;
        request["choice"]=choice=="local"||choice=="cache"?"":choice;
        request["refresh"]=!next&&refreshVersions;
        request["track_id"]=id;
        if(!next)refreshVersions=false;
        request["title"]=title;
        std::string credits=artist;
        for(t_size i=1;i<info.meta_get_count_by_name("ARTIST");++i)
            if(auto name=info.meta_get("ARTIST",i);name&&*name)credits+=" & "+std::string(name);
        request["artist"]=credits;
        if(credits!=artist)request["primary_artist"]=artist;
        if(auto code=info.meta_get("ISRC",0))request["isrc"]=code;
        // Local evidence for a public TTML index entry. Never send this tag
        // as a query or use it alone to choose a recording.
        if(info.meta_get_count_by_name("NETEASE_MUSIC_ID")==1){
            if(auto raw=info.meta_get("NETEASE_MUSIC_ID",0)){
                std::string number(raw);
                if(!number.empty()&&number.size()<=11&&number.front()!='0'&&
                   number.find_first_not_of("0123456789")==std::string::npos)
                    request["netease_id"]=number;
            }
        }
        if(!next)lyricSearch={{"state","running"}};
        if(auto album=info.meta_get("ALBUM",0))request["album"]=album;
        // Local evidence for the analyzer only. It is stripped before network
        // providers see a request and is never a search term or a cache key.
        if(!next&&allow_alignment()){
            const auto& current=desktopLyrics->document();
            if(!searched_lyrics(current)&&current.source!="local_ai"){
                json reference=json::array(),starts=json::array();
                const auto embeddedOffset=int64_t(current.lrc_offset_ms)-lyricsOffsetMs;
                size_t bytes=0;
                for(const auto& line:current.lines){
                    if(line.text.empty())continue;
                    if((bytes+=line.text.size())>20000||reference.size()>=512)break;
                    reference.push_back(line.text);
                    if(current.synced)starts.push_back(line.start_ms-embeddedOffset);
                }
                if(reference.size()>=4){
                    request["reference"]=std::move(reference);
                    if(current.synced)request["reference_ms"]=std::move(starts);
                }
            }
        }
        request["online"]=desktopLyricsConfig.online_lyrics;
        request["platforms"]=desktopLyricsConfig.online_lyrics;
    }
    extraAbort=std::make_shared<abort_callback_impl>();
    extraGeneration=lyricsGeneration;
    extraRevision=lyricsRevision;
    extraIsNext=next;extraIsAI=ai;
    if(!next)changed=true;
    lyricExtra=std::async(std::launch::async,[request=std::move(request),id,dir=root,abort=extraAbort,ai]{
        LyricExtra out;
        out.id=id;
        try{
            auto result=native_ss::MetadataWorker::lyric_job(dir,request,[&]{return abort->is_aborting();});
            out.versions=result.value("versions",json::array());
            out.cached=result.value("cached",false);
            if(!ai){
                out.report=result.value("report",json::object());
                out.report["state"]=out.report.empty()&&out.cached?"cache":"done";
            }
            out.selected=result.value("id",std::string{});
            out.instrumental=result.value("instrumental",false);
            auto text=result.value("lyrics",std::string{});
            if(!text.empty()&&text.size()<=dl::detail::max_lyrics_bytes){
                out.doc=dl::parse_lrc(text,lyrics_milliseconds(request.at("duration").get<double>()));
                out.doc.source=result.value("source",std::string{});
            }
            if(ai&&result.contains("boundaries")&&result["boundaries"].is_array()&&result["boundaries"].size()<=512)
                out.boundaries=result["boundaries"].get<std::vector<std::pair<int64_t,int64_t>>>();
            if(ai)out.status=result.value("status",!out.doc.coverage().timed?
                std::string(result.value("voice",false)?"unmatched":"no_voice"):std::string("aligned"));
        }catch(const std::exception&){
            out.status="unavailable";
            if(!ai)out.report={{"state","error"}};
        }
        return out;
    });
}

bool wait_for_lyric_boundary(){
    if(!lyricUpgrade)return false;
    if(Clock::now()<upgradeDeadline&&!playback_control::get()->is_paused()&&lyrics_milliseconds(playback_control::get()->playback_get_position())<upgradeAt)
        return true;
    auto data=std::move(*lyricUpgrade);
    lyricUpgrade.reset();
    accept_lyric_extra(std::move(data),true);
    return false;
}

void tick_lyric_pipeline(bool active){
    // Drain cancelled futures, but never publish results or schedule work in line mode.
    active=active&&desktopLyricsConfig.experimental_lyrics;
    if(lyricExtra.valid()){
        if(lyricExtra.wait_for(std::chrono::seconds(0))!=std::future_status::ready)return;
        auto result=lyricExtra.get();
        extraAbort.reset();
        changed=true;
        if(active&&extraGeneration==lyricsGeneration){
            if(extraIsNext)prefetched=std::move(result);
            // A late ESLyric save can change revision without changing track.
            // Online results compete by quality, AI belongs to the exact input revision.
            else if(!extraIsAI||extraRevision==lyricsRevision)accept_lyric_extra(std::move(result));
            else {alignmentAttempted=false;alignmentStatus.clear();}
        }
    }
    if(!active||edition!="full"||lyricsLookupPending||lyricsLookup.valid()||transition_active())return;
    if(wait_for_lyric_boundary())return;
    if(!onlineAttempted&&!lyricsInstrumental&&(lyricsMissingSince||desktopLyrics->has_lyrics())){
        onlineAttempted=true;
        if(!should_lookup_versions())return;
        // Prefetch never sees the playing track's transcript. A lone cached
        // result can still belong to another recording, so check it too.
        if(prefetched.id==idof(lyricsTrack)&&(!prefetched.doc.lines.empty()||prefetched.instrumental)&&
           !(prefetched.cached&&desktopLyrics->has_lyrics()&&allow_alignment())){
            accept_lyric_extra(std::exchange(prefetched,LyricExtra{}));
        }else{
            if(prefetched.id==idof(lyricsTrack))prefetched={};
            start_lyric_extra(lyricsTrack,false,false);
        }
        return;
    }
    if(desktopLyricsConfig.align_lyrics&&!alignmentAttempted&&!lyricsInstrumental&&allow_alignment()&&
       (desktopLyrics->has_lyrics()||(lyricsMissingSince&&Clock::now()-*lyricsMissingSince>std::chrono::seconds(2)))){
        alignmentAttempted=true;
        start_lyric_extra(lyricsTrack,false,true);
        return;
    }
    if(!desktopLyricsConfig.online_lyrics||Clock::now()<nextLyricProbe)return;
    nextLyricProbe=Clock::now()+std::chrono::seconds(3);
    auto next=upcoming_lyric_track();
    if(!next.is_valid()||next==lyricsTrack||prefetchId==idof(next))return;
    prefetchId=idof(next);
    start_lyric_extra(next,true,false);
}
