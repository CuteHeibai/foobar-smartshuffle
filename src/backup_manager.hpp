#pragma once
#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#if !defined(_WINDOWS_) && !defined(_WINSOCKAPI_) && !defined(_WINSOCK2API_)
#include <winsock2.h>
#endif
#include <windows.h>
#include <commdlg.h>
#pragma comment(lib,"comdlg32.lib")
#endif
#include "personal_store.hpp"
#include <array>
#include <bit>
#include <chrono>
#include <cstring>
#include <ctime>
#include <filesystem>
#include <fstream>
#include <functional>
#include <map>
#include <mutex>
#include <optional>
#include <set>
#include <string_view>
#include <tuple>
#include <unordered_map>

namespace native_ss::backup {
namespace fs = std::filesystem;
using json = nlohmann::json;
inline constexpr std::array<const char*,4> names{"personal.json","store.json","artists.json","covers.json"};
inline constexpr size_t file_limit = 64ull*1024*1024, bundle_limit = 4*file_limit+4096;
inline std::mutex transaction_mutex;

// FIPS 180-4, SHA-256 compression for one complete block.
inline void compress_block(std::array<uint32_t,8>& h,const uint8_t block[64]) {
    static constexpr uint32_t k[64]={
        0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
        0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
        0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
        0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
        0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
        0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
        0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
        0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2};
    uint32_t w[64];
    for(size_t i=0;i<16;++i){
        const auto* word=block+4*i;
        w[i]=(uint32_t(word[0])<<24)|(uint32_t(word[1])<<16)|(uint32_t(word[2])<<8)|uint32_t(word[3]);
    }
    for(int i=16;i<64;++i){
        auto x=w[i-15],y=w[i-2];
        w[i]=w[i-16]+(std::rotr(x,7)^std::rotr(x,18)^(x>>3))+w[i-7]+(std::rotr(y,17)^std::rotr(y,19)^(y>>10));
    }
    auto [a,b,c,d,e,f,g,last]=h;
    for(int i=0;i<64;++i){
        auto t=last+(std::rotr(e,6)^std::rotr(e,11)^std::rotr(e,25))+((e&f)^(~e&g))+k[i]+w[i];
        auto u=(std::rotr(a,2)^std::rotr(a,13)^std::rotr(a,22))+((a&b)^(a&c)^(b&c));
        last=g; g=f; f=e; e=d+t; d=c; c=b; b=a; a=t+u;
    }
    std::array<uint32_t,8> delta{a,b,c,d,e,f,g,last};
    for(size_t i=0;i<8;++i) h[i]+=delta[i];
}
inline std::string sha256(std::string_view input) {
    std::array<uint32_t,8> h{0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19};
    const auto* bytes=reinterpret_cast<const uint8_t*>(input.data());
    const size_t remaining=input.size()%64;
    const size_t full_bytes=input.size()-remaining;
    for(size_t offset=0;offset<full_bytes;offset+=64) compress_block(h,bytes+offset);

    alignas(8) uint8_t tail[128]{};
    if(remaining!=0) std::memcpy(tail,bytes+full_bytes,remaining);
    tail[remaining]=0x80;
    const size_t tail_size=remaining<56 ? 64 : 128;
    const uint64_t bits=uint64_t(input.size())*8;
    for(size_t i=0;i<8;++i) tail[tail_size-1-i]=uint8_t(bits>>(8*i));
    compress_block(h,tail);
    if(tail_size==128) compress_block(h,tail+64);

    std::string output;
    output.reserve(64);
    for(auto v:h) for(int shift=28;shift>=0;shift-=4) output+="0123456789abcdef"[(v>>shift)&15];
    return output;
}
inline void require(bool value,const char* why) { if (!value) throw std::invalid_argument(why); }
inline std::string utc(int64_t now) {
    std::time_t t=static_cast<std::time_t>(now);
    std::tm tm{};
#ifdef _WIN32
    require(gmtime_s(&tm,&t)==0,"时间超出范围");
#else
    require(gmtime_r(&t,&tm)!=nullptr,"时间超出范围");
#endif
    char text[32]{};
    require(std::strftime(text,sizeof(text),"%Y-%m-%dT%H:%M:%SZ",&tm)==20,"时间超出范围");
    return text;
}
inline bool valid_stamp(const std::string& stamp) {
    if (stamp.size()!=20 || stamp[4]!='-' || stamp[7]!='-' || stamp[10]!='T' || stamp[13]!=':' || stamp[16]!=':' || stamp[19]!='Z') return false;
    for(size_t i=0;i<20;i++) {
        if(i==4||i==7||i==10||i==13||i==16||i==19) continue;
        if(stamp[i]<'0'||stamp[i]>'9') return false;
    }
    const auto n=[&](size_t at,size_t length){return std::stoi(stamp.substr(at,length));};
    return std::chrono::year_month_day(std::chrono::year(n(0,4)),std::chrono::month(n(5,2)),std::chrono::day(n(8,2))).ok()
        && n(11,2)<24 && n(14,2)<60 && n(17,2)<60;
}
inline std::string utf8(const fs::path& path) {
    auto bytes=path.u8string(); return {bytes.begin(),bytes.end()};
}
inline std::string read_bytes(const fs::path& path,size_t limit) {
    std::ifstream in(path,std::ios::binary|std::ios::ate);
    if(!in) throw std::runtime_error("无法读取 "+utf8(path));
    auto n=in.tellg();
    require(n>=0 && uint64_t(n)<=limit,"文件过大或不可读取");
    std::string bytes(size_t(n),'\0');
    in.seekg(0); in.read(bytes.data(),n);
    require(bool(in) && in.peek()==std::char_traits<char>::eof(),"文件在读取时发生变化");
    return bytes;
}
inline json parse(const std::string& bytes,int max_depth=96) {
    std::string_view view(bytes);
    if(view.starts_with("\xEF\xBB\xBF")) view.remove_prefix(3);
    return json::parse(view.begin(),view.end(),[max_depth](int depth,json::parse_event_t,json&){
        require(depth<=max_depth,"JSON 嵌套过深"); return true;
    });
}
inline void check_target(const fs::path& p) {
    auto status=fs::symlink_status(p);
    require(!fs::exists(status)||fs::is_regular_file(status),"目标不是普通文件");
#ifdef _WIN32
    auto attr=GetFileAttributesW(p.c_str());
    require(attr==INVALID_FILE_ATTRIBUTES || !(attr&FILE_ATTRIBUTE_REPARSE_POINT),"拒绝重解析点目标");
#endif
}
inline fs::path unique_dir(const fs::path& parent,const std::string& prefix) {
    for(unsigned i=0;;++i){
        auto path=parent/(prefix+(i ? "-"+std::to_string(i) : ""));
        if(fs::create_directory(path)) return path;
    }
}
inline void put(const fs::path& p,const std::string& bytes) {
    std::ofstream out(p,std::ios::binary|std::ios::trunc);
    out.write(bytes.data(),std::streamsize(bytes.size())); out.close();
    if(!out) throw std::runtime_error("写入失败 "+utf8(p));
}
inline void replace(const fs::path& from,const fs::path& to) {
#ifdef _WIN32
    if(!MoveFileExW(from.c_str(),to.c_str(),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH))
        throw std::system_error(GetLastError(),std::system_category(),"替换文件失败");
#else
    fs::rename(from,to);
#endif
}
struct Scratch {
    fs::path path;
    explicit Scratch(const fs::path& parent):path(unique_dir(parent,".smartshuffle-stage")) {}
    ~Scratch(){ std::error_code ec; fs::remove_all(path,ec); }
};
inline void atomic_write(const fs::path& path,const std::string& bytes) {
    check_target(path);
    Scratch stage(fs::absolute(path).parent_path());
    auto tmp=stage.path/"pending";
    put(tmp,bytes); replace(tmp,path);
}
inline void check_fields(const json& obj,std::initializer_list<const char*> keys,json::value_t type) {
    for(auto key:keys) if(obj.contains(key)) require(obj.at(key).type()==type,"备份字段类型无效");
}
inline void validate_map(const json& map) {
    require(map.is_object(),"索引必须是对象");
    for(const auto& record:map) require(record.is_object(),"索引记录必须是对象");
}
inline void text_array(const json& a) {
    require(a.is_array(),"需要字符串数组");
    for(const auto& x:a) require(x.is_string(),"需要字符串数组");
}
inline bool nonnegative_integer(const json& j) { return j.is_number_integer() && !(j<0); }
inline void validate_files(const json& files,int64_t now) {
    require(files.is_object() && files.contains(names[0]) && files.contains(names[1]),"缺少个人数据或设置");
    for(const auto& [key,val]:files.items()) {
        require(std::find(names.begin(),names.end(),key)!=names.end(),"备份包含未知文件");
        require(val.is_object() && val.dump().size()<=file_limit,"备份数据格式或大小无效");
    }
    ss::PersonalStore dry;
    dry.load(files.at(names[0]),now);
    const auto& s=files.at(names[1]);
    require(s.contains("version") && s["version"].is_number_integer() && s["version"]==1,"不支持的设置版本");
    using T=json::value_t;
    check_fields(s,{"enabled","scanPaused"},T::boolean);
    check_fields(s,{"appearance","shuffle_strategy","source","return_source","return_source_name"},T::string);
    check_fields(s,{"rounds","round_audio","lifetime","recent"},T::object);
    if(s.contains("layout_reset")) require(nonnegative_integer(s["layout_reset"]),"无效的布局版本");
    if(s.contains("temporary_sources")) text_array(s["temporary_sources"]);
    if(auto signals=s.find("preference_signals");signals!=s.end() && !signals->is_null()){
        require(signals->is_object(),"无效的偏好信号");
        check_fields(*signals,{"favorites","listening"},T::boolean);
    }
    if(s.contains("round_audio")) for(const auto& v:s["round_audio"]) require(v.is_boolean(),"无效的轮次状态");
    if(s.contains("rounds")) for(const auto& r:s["rounds"]){
        require(r.is_object(),"无效的轮次");
        if(r.contains("number")) require(nonnegative_integer(r["number"]),"无效的轮次编号");
        check_fields(r,{"last"},T::string);
        for(auto key:{"remaining","seen"}) if(r.contains(key)) text_array(r[key]);
        if(r.contains("preference")){
            const auto& pref=r["preference"];
            require(pref.is_object(),"无效的偏好");
            for(auto key:{"x","y"}) if(pref.contains(key)) require(pref[key].is_number(),"无效的偏好坐标");
        }
    }
    if(s.contains("lifetime")) for(const auto& n:s["lifetime"]) require(n.is_number() && n>=0,"无效的播放计数");
    if(s.contains("recent")) for(const auto& times:s["recent"]){
        require(times.is_array(),"无效的播放时间列表");
        for(const auto& t:times) require(nonnegative_integer(t) && t<=INT64_MAX,"无效的播放时间");
    }
    if(files.contains(names[2])){
        const auto& artists=files[names[2]]; validate_map(artists);
        for(const auto& record:artists){
            check_fields(record,{"verified"},T::boolean);
            check_fields(record,{"portrait"},T::string);
        }
    }
    if(files.contains(names[3])){
        const auto& cover=files[names[3]];
        require(cover.at("version").is_number_integer() && cover.at("version")==1,"不支持的封面索引版本");
        for(auto key:{"albums","tracks"}){
            validate_map(cover.at(key));
            for(const auto& row:cover.at(key)){
                check_fields(row,{"cover"},T::string);
                if(row.contains("checked_at")) require(row.at("checked_at").is_number(),"无效的封面查询时间");
            }
        }
    }
}
inline int64_t stamp_seconds(const std::string& s) {
    using namespace std::chrono;
    auto n=[&](size_t at,size_t len){return std::stoi(s.substr(at,len));};
    auto date=year(n(0,4))/month(n(5,2))/day(n(8,2));
    return duration_cast<seconds>(sys_days(date).time_since_epoch()).count()+3600*n(11,2)+60*n(14,2)+n(17,2);
}
inline void sort_rows_by_timestamp(json& rows,const char* key) {
    std::vector<std::pair<int64_t,size_t>> order;
    order.reserve(rows.size());
    for(size_t i=0;i<rows.size();++i) order.emplace_back(rows[i].at(key).get<int64_t>(),i);
    std::sort(order.begin(),order.end(),[](const auto& a,const auto& b){
        if(a.first!=b.first) return a.first>b.first;
        return a.second<b.second;
    });
    auto sorted=json::array();
    sorted.get_ref<json::array_t&>().reserve(order.size());
    for(const auto& entry:order) sorted.push_back(std::move(rows[entry.second]));
    rows=std::move(sorted);
}
inline json merge_personal(json local,const json& incoming,int64_t now,int64_t exported) {
    // Normalize live events at the snapshot's own time so importing it again
    // tomorrow still recognizes the same interrupted listening event.
    ss::PersonalStore left,right;
    left.load(local,now); right.load(incoming,(std::max)(int64_t(0),exported));
    local=left.dump(); auto source=right.dump();
    for(auto key:{"favorites","later"}){
        auto& rows=local.at(key);
        const auto& incoming_rows=source.at(key);
        std::unordered_map<std::string,size_t> index;
        index.reserve(rows.size()+incoming_rows.size());
        for(size_t i=0;i<rows.size();++i) index.try_emplace(rows[i].at("id").get_ref<const std::string&>(),i);
        for(const auto& item:incoming_rows){
            auto [it,fresh]=index.try_emplace(item.at("id").get_ref<const std::string&>(),rows.size());
            if(fresh) { rows.push_back(item); continue; }
            auto& kept=rows[it->second];
            json other=item;
            if(other.at("added_at")>kept.at("added_at")) other.swap(kept);
            for(auto field:{"artist","album","title"}) if(kept[field]=="") kept[field]=other[field];
            if(other["duration"]>kept["duration"]) kept["duration"]=other["duration"];
        }
        sort_rows_by_timestamp(rows,"added_at");
    }
    auto& history=local.at("history");
    // Modern plays carry their UUID through every profile. For old files keep
    // the pre-import sequence number when the destination assigns a new one.
    using Identity=std::tuple<std::string,uint64_t,std::string,int64_t>;
    auto identity=[](const json& row)->Identity {
        auto uuid=row.value("play_uuid",std::string{});
        uint64_t origin=uuid.empty() ? row.value("origin_event_id",row.at("event_id").get<uint64_t>()) : 0;
        return {std::move(uuid),origin,row.at("id").get<std::string>(),row.at("started_at").get<int64_t>()};
    };
    // Recovery stamps a live row at load time, possibly after its real finish.
    // Keep the time bound between snapshots and for older unmarked interruptions.
    auto legacy_prefix=[](const json& earlier,const json& later){
        if(earlier.at("listened")>later.at("listened")) return false;
        if(earlier.value("estimated_end",false))
            return !later.value("estimated_end",false) || earlier.at("ended_at")<=later.at("ended_at");
        return earlier.at("outcome")=="interrupted" && later.at("outcome")!="interrupted" &&
               earlier.at("ended_at")<=later.at("ended_at");
    };
    const auto& events=source.at("history");
    struct Group { std::vector<size_t> local, incoming; };
    std::map<Identity,Group> groups;
    for(size_t i=0;i<history.size();++i) groups[identity(history[i])].local.push_back(i);
    for(size_t i=0;i<events.size();++i) groups[identity(events[i])].incoming.push_back(i);
    constexpr size_t none=SIZE_MAX;
    std::vector<size_t> match(events.size(),none), owner(history.size(),none);
    std::vector<size_t> visited(history.size(),none), predecessor(history.size());
    auto exact=[](const json& a,const json& b){
        return a.contains("play_uuid") || (a.at("ended_at")==b.at("ended_at") &&
               a.at("outcome")==b.at("outcome") && a.value("estimated_end",false)==b.value("estimated_end",false));
    };
    for(auto& [key,group]:groups){
        if(group.local.empty()) continue;
        std::sort(group.incoming.begin(),group.incoming.end(),[&](size_t a,size_t b){
            return events[a].at("event_id")<events[b].at("event_id");
        });
        for(auto s:group.incoming){
            for(auto d:group.local) if(owner[d]==none && exact(events[s],history[d])){
                match[s]=d; owner[d]=s; break;
            }
        }
        // A flexible partial can claim the only compatible row for another.
        // Find an alternating path to a free row before deciding to append.
        for(auto start:group.incoming){
            if(match[start]!=none) continue;
            std::vector<size_t> queue{start};
            for(size_t head=0;head<queue.size() && match[start]==none;++head){
                auto s=queue[head];
                for(auto d:group.local){
                    if(visited[d]==start) continue;
                    if(!exact(events[s],history[d]) && !legacy_prefix(events[s],history[d]) &&
                       !legacy_prefix(history[d],events[s])) continue;
                    visited[d]=start;
                    predecessor[d]=s;
                    if(owner[d]!=none){ queue.push_back(owner[d]); continue; }
                    while(d!=none){
                        auto incoming_index=predecessor[d];
                        owner[d]=incoming_index;
                        std::swap(d,match[incoming_index]);
                    }
                    break;
                }
            }
        }
    }
    auto next=local.at("next_event_id").get<uint64_t>();
    for(size_t i=0;i<events.size();++i){
        auto event=events[i];
        const bool modern=event.contains("play_uuid");
        if(match[i]!=none){
            auto& row=history[match[i]];
            const auto seconds=(std::max)(row.at("listened").get<double>(),event.at("listened").get<double>());
            auto rank=[](const json& item){
                return std::pair{!item.value("estimated_end",false),item.at("ended_at").get<int64_t>()};
            };
            if(rank(event)>rank(row) || (!modern && legacy_prefix(row,event))){
                event["event_id"]=row.at("event_id");
                if(row.contains("origin_event_id")) event["origin_event_id"]=row.at("origin_event_id");
                row=std::move(event);
            }
            row["listened"]=seconds;
        } else {
            require(next<UINT64_MAX,"个人历史编号已耗尽");
            if(!modern) event["origin_event_id"]=std::get<1>(identity(event));
            event["event_id"]=next++; history.push_back(std::move(event));
        }
    }
    sort_rows_by_timestamp(history,"started_at");
    local["next_event_id"]=next;
    auto revision=(std::max)(left.revision(),right.revision());
    require(revision<UINT64_MAX,"个人资料版本已耗尽"); local["revision"]=revision+1;
    ss::PersonalStore final; final.load(local,now);
    return final.dump();
}
inline json merge_store(json local,const json& source) {
    for(const auto& [key,value]:source.items()) if(!local.contains(key)) local[key]=value;
    for(auto key:{"rounds","round_audio","preference_signals"}) if(source.contains(key)){
        auto& dest=local[key];
        for(const auto& [id,val]:source.at(key).items()) if(!dest.contains(id)) dest[id]=val;
    }
    if(source.contains("temporary_sources")){
        auto ids=local.at("temporary_sources").get<std::set<std::string>>();
        for(const auto& id:source.at("temporary_sources")) ids.insert(id.get<std::string>());
        local["temporary_sources"]=ids;
    }
    if(source.contains("lifetime")) for(const auto& [id,val]:source.at("lifetime").items()){
        auto& counters=local.at("lifetime");
        if(!counters.contains(id) || val>counters.at(id)) counters[id]=val;
    }
    if(source.contains("recent")) for(const auto& [id,val]:source.at("recent").items()){
        auto& recent=local.at("recent");
        std::set<int64_t> times=val.get<std::set<int64_t>>();
        if(recent.contains(id)) for(const auto& t:recent[id]) times.insert(t.get<int64_t>());
        recent[id]=times;
    }
    return local;
}
inline json merge(const json& local,const json& incoming,int64_t now,int64_t exported) {
    auto out=local;
    out[names[0]]=merge_personal(local.at(names[0]),incoming.at(names[0]),now,exported);
    out[names[1]]=merge_store(local.at(names[1]),incoming.at(names[1]));
    if(incoming.contains(names[2])){
        if(!out.contains(names[2])) out[names[2]]=json::object();
        auto& artists=out.at(names[2]);
        for(const auto& [id,row]:incoming.at(names[2]).items()){
            if(!artists.contains(id)) { artists[id]=row; continue; }
            auto& old=artists[id];
            if(!old.value("verified",false) && row.value("verified",false)){
                auto selected=row;
                if(selected.value("portrait",std::string{}).empty() && !old.value("portrait",std::string{}).empty())
                    for(const auto& [k,v]:old.items()) if(k=="portrait"||k.starts_with("portrait_")) selected[k]=v;
                old=std::move(selected);
            }
        }
    }
    if(incoming.contains(names[3])){
        const auto& cover=incoming.at(names[3]);
        if(!out.contains(names[3])) out[names[3]]=cover;
        else for(auto key:{"tracks","albums"}){
            auto& dest=out.at(names[3]).at(key);
            for(const auto& [id,row]:cover.at(key).items()){
                if(!dest.contains(id)){ dest[id]=row; continue; }
                const auto rank=[](const json& item){
                    return std::pair{!item.value("cover",std::string{}).empty(),item.value("checked_at",0.0)};
                };
                if(rank(row)>rank(dest[id])) dest[id]=row;
            }
        }
    }
    return out;
}
using Originals=std::map<std::string,std::string>;
inline Originals read_originals(const fs::path& root) {
    Originals files;
    for(auto name:names) {
        auto p=root/name;
        check_target(p);
        if(fs::exists(p)) files.emplace(name,read_bytes(p,file_limit));
    }
    return files;
}
inline json parsed(const Originals& files){
    auto docs=json::object();
    for(const auto& [name,bytes]:files) docs[name]=parse(bytes);
    return docs;
}
inline constexpr char journal_name[]=".smartshuffle-restore.json";
inline json export_backup(const fs::path& root,const fs::path& path,int64_t now) {
    std::lock_guard guard(transaction_mutex);
    require(!path.empty(),"需要备份路径");
    auto target=fs::weakly_canonical(fs::absolute(path));
    require(!fs::exists(root/journal_name),"请先恢复中断的备份事务");
    // Reserve this name even on a case-insensitive volume when the file is absent.
    auto leaf=target.filename().wstring();
    for(auto& ch:leaf) if(ch>=L'A' && ch<=L'Z') ch+=L'a'-L'A';
    require(leaf!=L".smartshuffle-restore.json","不能覆盖恢复事务记录");
    if(fs::exists(target))
        require(leaf.ends_with(L".json") || leaf.ends_with(L".ssbackup"),"只能替换 JSON 或 Smart Shuffle 备份文件");
    // Playback state, bridge replies and rollback snapshots also live under root.
    // Compare directory identities so junctions, aliases and case variations agree.
    for(auto dir=target.parent_path();!dir.empty();dir=dir.parent_path()){
        require(!fs::exists(dir) || !fs::equivalent(dir,root),"请选择活动配置目录之外的备份位置");
        if(dir==dir.root_path()) break;
    }
    auto files=parsed(read_originals(root));
    if(!files.contains("artists.json")) files["artists.json"]=json::object();
    if(!files.contains("covers.json"))
        files["covers.json"]={{"version",1},{"albums",json::object()},{"tracks",json::object()}};
    validate_files(files,now);
    auto stamp=utc(now);
    json bundle={{"format","smartshuffle-backup"},{"version",1},{"created_at",stamp},{"files",std::move(files)}};
    auto hash=sha256(bundle.dump()); bundle["sha256"]=hash;
    auto count=bundle["files"].size();
    atomic_write(path,bundle.dump());
    return {{"ok",true},{"path",utf8(path)},{"created_at",stamp},{"file_count",count},{"sha256",hash}};
}
inline void safe_directory(const fs::path& dir) {
    require(fs::is_directory(fs::symlink_status(dir)),"备份目录无效");
#ifdef _WIN32
    auto flags=GetFileAttributesW(dir.c_str());
    require(flags!=INVALID_FILE_ATTRIBUTES && !(flags&FILE_ATTRIBUTE_REPARSE_POINT),"备份目录不可使用重解析点");
#endif
}
// Call once before the Engine's first profile read. A marker exists only between
// a complete pre-restore snapshot and the successful commit of all live files.
inline void recover_interrupted_restore(const fs::path& root) {
    std::lock_guard guard(transaction_mutex);
    auto marker=root/journal_name;
    check_target(marker);
    if(!fs::exists(marker)) return;
    safe_directory(root);
    auto info=parse(read_bytes(marker,4096));
    auto folder=info.at("snapshot").get<std::string>();
    require(folder.size()>=18 && folder.size()<=40 &&
        folder.find_first_not_of("0123456789TZ-")==std::string::npos,"恢复记录目录无效");
    auto base=root/"backups",snapshot=base/folder;
    safe_directory(base); safe_directory(snapshot);
    auto original=read_originals(snapshot);
    json present=json::array();
    for(auto name:names) if(original.contains(name)) present.push_back(name);
    require(info.at("present")==present,"恢复记录与原始快照不一致");
    for(auto name:names) {
        auto dest=root/name;
        check_target(dest);
        if(!original.contains(name)) fs::remove(dest);
        else if(!fs::exists(dest) || read_bytes(dest,file_limit)!=original.at(name)) atomic_write(dest,original.at(name));
    }
    fs::remove(marker);
}
// A running engine drains its writers and supplies any unsaved merge inputs here.
// The original disk bytes remain the source for rollback and the safety snapshot.
inline json import_backup(const fs::path& root,const fs::path& path,const std::string& mode,int64_t now,
                          const std::function<json()>& prepare_profile={}) {
    std::lock_guard guard(transaction_mutex);
    require(mode=="merge" || mode=="overwrite","未知恢复模式");
    // The bundle adds the outer document and files map to each profile document.
    auto bundle=parse(read_bytes(path,bundle_limit),98);
    require(bundle.is_object() && bundle.size()==5 && bundle.at("format")=="smartshuffle-backup" &&
        bundle.at("version").is_number_integer() && bundle.at("version")==1,"备份版本或格式错误");
    auto hash=bundle.at("sha256").get<std::string>(); bundle.erase("sha256");
    require(hash.size()==64,"备份校验和不匹配");
    for(auto& ch:hash){
        if(ch>='A' && ch<='F') ch=char(ch-'A'+'a');
        else require((ch>='0' && ch<='9') || (ch>='a' && ch<='f'),"备份校验和不匹配");
    }
    require(hash==sha256(bundle.dump()),"备份校验和不匹配");
    auto created=bundle.at("created_at").get<std::string>();
    require(valid_stamp(created),"备份时间无效");
    auto result=std::move(bundle.at("files"));
    validate_files(result,now);
    safe_directory(root);
    auto marker=root/journal_name;
    check_target(marker);
    require(!fs::exists(marker),"请先恢复中断的备份事务");
    auto pending=prepare_profile ? prepare_profile() : json::object();
    auto before=read_originals(root);
    if(mode=="merge"){
        auto local=parsed(before);
        if(!local.contains(names[0])) local[names[0]]=ss::PersonalStore().dump();
        if(!local.contains(names[1])) local[names[1]]={{"version",1}};
        validate_files(local,now);
        if(!pending.empty()){
            local.update(pending);
            validate_files(local,now);
        }
        result=merge(local,result,now,stamp_seconds(created));
        validate_files(result,now);
    }
    if(mode=="overwrite"){
        ss::PersonalStore snapshot;
        snapshot.load(result.at(names[0]),(std::max)(int64_t(0),stamp_seconds(created)));
        result[names[0]]=snapshot.dump();
    }
    ss::PersonalStore dry; dry.load(result.at(names[0]),now);
    if(mode=="overwrite") result[names[0]]=dry.dump();
    const auto state=dry.summary("");
    auto stamp=utc(now),folder=stamp;
    std::erase(folder,':');
    auto base=root/"backups";
    if(!fs::exists(base)) fs::create_directory(base);
    safe_directory(base);
    Scratch stage(root);
    for(auto name:names) if(result.contains(name)) put(stage.path/name,result.at(name).dump());
    auto snapshot=unique_dir(base,folder);
    try {
        for(const auto& [name,bytes]:before) put(snapshot/name,bytes);
    } catch(...) {
        std::error_code ec; fs::remove_all(snapshot,ec); throw;
    }
    // Finish allocating all response data before the first live file changes.
    json reply={{"ok",true},{"mode",mode},{"restored_at",stamp},{"backup_dir",utf8(snapshot)},
        {"stats",{{"favorites",state.at("favorites_count")},{"later",state.at("later_count")},{"history",state.at("history_count")}}}};
    json present=json::array();
    for(auto name:names) if(before.contains(name)) present.push_back(name);
    atomic_write(marker,json{{"snapshot",utf8(snapshot.filename())},{"present",present}}.dump());
    size_t done=0;
    try {
        for(;done<names.size();++done) {
            auto name=names[done]; auto dest=root/name;
            if(result.contains(name)) replace(stage.path/name,dest);
            else if(before.contains(name)) fs::remove(dest);
        }
        fs::remove(marker);
    } catch(...) {
        auto failure=std::current_exception();
        bool restored=true;
        while(done>0) {
            auto name=names[--done];
            try {
                if(before.contains(name)) atomic_write(root/name,before.at(name));
                else fs::remove(root/name);
            } catch(...) { restored=false; }
        }
        if(!restored) throw std::runtime_error("回滚未能完成，原始数据备份位于 "+utf8(snapshot));
        fs::remove(marker);
        std::rethrow_exception(failure);
    }
    return reply;
}
#ifdef _WIN32
inline std::optional<fs::path> browse(HWND owner,bool save) {
    std::vector<wchar_t> buffer(32768);
    if(save) wcscpy_s(buffer.data(),buffer.size(),L"smartshuffle-backup.json");
    OPENFILENAMEW dialog{};
    dialog.lStructSize=sizeof(dialog); dialog.hwndOwner=owner;
    dialog.lpstrFilter=L"Smart Shuffle 备份 (*.json)\0*.json\0\0"; dialog.lpstrDefExt=L"json";
    dialog.lpstrFile=buffer.data(); dialog.nMaxFile=DWORD(buffer.size());
    dialog.Flags=OFN_PATHMUSTEXIST|OFN_NOCHANGEDIR|OFN_HIDEREADONLY|(save?OFN_OVERWRITEPROMPT:OFN_FILEMUSTEXIST);
    if(save ? GetSaveFileNameW(&dialog) : GetOpenFileNameW(&dialog)) return fs::path(buffer.data());
    if(auto err=CommDlgExtendedError()) throw std::system_error(err,std::system_category(),"备份文件选择失败");
    return std::nullopt;
}
inline auto browse_backup_export_dialog(HWND owner){ return browse(owner,true); }
inline auto browse_backup_import_dialog(HWND owner){ return browse(owner,false); }
#endif
}
