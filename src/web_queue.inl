// Included in Engine. The SDK queue and queueTail are one ordered list of
// occurrences. The managed continuation is never exposed to an edit or undo.
std::optional<PriorityList> webUndo;
uint64_t webUndoAt=0,webCountAt=0;
size_t webCount=0;
size_t web_priority_count(){
    if(webCountAt!=webQueueRevision){
        webCount=priority_items().size();
        webCountAt=webQueueRevision;
    }
    return webCount;
}
void web_queue_edit(uint64_t id,const std::string& op,const json& f){
    if(dispatchBusy)throw std::runtime_error("请先完成当前操作");
    const auto action=op=="enqueue"?f.value("position",std::string("next")):
        op=="queue_remove"?std::string("remove"):f.at("action").get<std::string>();
    // Rapid insertions are relative to the live head/tail. Destructive operations
    // and indexed moves must name the revision the user actually saw.
    if(op!="enqueue"||action=="replace"){
        if(!f.contains("queueRevision")||f.at("queueRevision")!=webQueueRevision)
            throw std::runtime_error("待播已更新，请重新选择");
    }
    auto before=priority_items();
    auto after=before;
    size_t first=0,count=0,duplicates=0;
    if(op=="enqueue"){
        if(action!="next"&&action!="end"&&action!="replace")throw std::runtime_error("未知待播位置");
        const auto ids=f.at("tracks").get<std::vector<std::string>>();
        if(ids.empty())throw std::runtime_error("未选择歌曲");
        if(action=="replace")after.clear();
        std::unordered_set<std::string> seen;
        for(const auto& q:after)seen.insert(idof(q.m_handle));
        PriorityList added;
        added.reserve(ids.size());
        for(const auto& track:ids){
            if(!seen.insert(track).second)++duplicates;
            added.push_back({web_handle(track),~size_t(0),~size_t(0)});
        }
        count=added.size();
        first=action=="end"?after.size()+1:1;
        after.insert(action=="end"?after.end():after.begin(),added.begin(),added.end());
    }else if(action=="undo"){
        if(!webUndo||webUndoAt!=webQueueRevision)throw std::runtime_error("待播已更新，无法撤销");
        after=*webUndo;
    }else if(action=="clear"){
        if(before.empty())throw std::runtime_error("优先待播已空");
        after.clear();
    }else if(action=="remove"||action=="move"){
        const auto at=f.at("index").get<size_t>();
        if(at>=before.size()||f.at("track_id")!=idof(before[at].m_handle))
            throw std::runtime_error("待播歌曲已变化");
        after.erase(after.begin()+at);
        if(action=="move"){
            const auto to=f.at("to").get<size_t>();
            if(to>=before.size()||to==at)throw std::runtime_error("无效的待播位置");
            after.insert(after.begin()+to,before[at]);first=to+1;
        }
    }else throw std::runtime_error("未知待播操作");
    set_priority(after,action=="end");
    if(after.empty()&&enabled)rebuild();
    if(action=="undo")webUndo.reset();
    else webUndo=std::move(before);
    webCount=after.size();
    webCountAt=webUndoAt=webQueueRevision;
    webLast={};
    web_reply(id,{{"first",first},{"count",count},{"total",after.size()},{"duplicates",duplicates},
                  {"queueRevision",webQueueRevision}});
}
