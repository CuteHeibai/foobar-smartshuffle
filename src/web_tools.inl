// Included in Engine. Keep the WebView alive while navigating utilities.
// Only route typed operations. Paths and general-purpose bridge commands are never accepted.
std::string webMenuToken,webMenuTrack;
void web_playlist_action(uint64_t id,const json& f){
    if(dispatchBusy)throw std::runtime_error("请先完成当前操作");
    auto pm=playlist_manager_v5::get();
    const auto action=f.at("action").get<std::string>();
    json response={{"ok",true}};
    auto call=[&](json req){req["version"]=1;dispatch(req,{},response);};
    if(action=="enqueue"){
        auto guids=f.at("guids").get<std::vector<std::string>>();
        start_playlist_batch({{"playlist_guids",guids},{"position",f.at("position")},{"queue_order",f.at("order")}},
            {"web-lists-"+std::to_string(webSession)+"-"+std::to_string(id),{},webSession,id},response);
        if(playlistQueueRequest)return;
    }else{
        const auto guid=f.at("guid").get<std::string>();
        const auto pi=edit_playlist_guid(guid);
        if(action=="source")call({{"op","set_source"},{"playlist_guid",guid},{"play",false}});
        else if(action=="copy"||action=="move"||action=="remove"){
            const auto tracks=f.at("tracks").get<std::vector<std::string>>();
            for(const auto& track:tracks)web_handle(track);
            json req={{"op",action=="remove"?"tracks_remove":"tracks_transfer"},{"tracks",tracks},
                {"move",action=="move"},{"target_guid",guid}};
            if(action!="copy"){
                req["playlist_guid"]=action=="move"?f.at("from").get<std::string>():guid;
                req["items"]=f.at("items");
            }
            call(req);
        }else if(action=="files"||action=="directory"){
            if(!playlist_writable(pi))throw std::runtime_error("歌单不可编辑");
            pm->set_active_playlist(pi);
            if(!(action=="files"?standard_commands::main_add_files():standard_commands::main_add_directory()))
                throw std::runtime_error("无法打开添加窗口");
        }else if(action=="folder")call({{"op","autoplaylist_folder"},{"playlist_guid",guid},{"browse",true}});
        else if(action=="rename"||action=="duplicate"){
            const auto name=f.at("name").get<std::string>();
            if(name.empty()||name.size()>512||name.find_first_of("\n\r\t")!=std::string::npos||
               name.find(char(0))!=std::string::npos||name==Managed||name=="__verdant_np__"||name==Library||
               name==Artist||name==Album||name==Radio||name==SmartCollection||pm->find_playlist(name.c_str())!=~size_t(0))
                throw std::runtime_error("名称无效或已存在");
            if(action=="rename"){
                if(!pm->playlist_rename(pi,name.c_str(),name.size()))throw std::runtime_error("歌单拒绝重命名");
            }else{
                metadb_handle_list items;pm->playlist_get_all_items(pi,items);
                const auto dest=pm->create_playlist(name.c_str(),name.size(),pm->get_playlist_count());
                if(dest>=pm->get_playlist_count())throw std::runtime_error("无法创建副本");
                pm->playlist_insert_items(dest,0,items,pfc::bit_array_false());
                if(pm->playlist_get_item_count(dest)!=items.get_count()){
                    pm->remove_playlist(dest);throw std::runtime_error("复制失败");
                }
                response["guid"]=guidstr(pm->playlist_get_guid(dest));
            }
        }else if(action=="delete"){
            pfc::string8 name;pm->playlist_get_name(pi,name);
            if(guid==source||f.at("confirm")!=name.c_str()||f.at("count")!=pm->playlist_get_item_count(pi)||
               !pm->remove_playlist(pi))throw std::runtime_error("播放来源或已变化的歌单无法删除");
        }else throw std::runtime_error("不支持的歌单操作");
    }
    webLast={};changed=true;web_reply(id,response);
}
uint64_t webMenuSession=0;

bool web_tools_request(uint64_t id,const std::string& op,const json& f){
    if(op!="tool_read"&&op!="tool_change"&&op!="tool_menu_execute")return false;
    if(dispatchBusy)throw std::runtime_error("请先完成当前操作");
    const std::string key=op=="tool_menu_execute"?"":f.at("key").get<std::string>();
    auto call=[&](json cmd){
        cmd["version"]=1;
        json response;
        dispatch(cmd,{},response);
        return response;
    };
    if(op=="tool_read"){
        if(key=="stats"||key=="settings:duplicates"){
            ReplyTarget target{"web-tool-"+std::to_string(webSession)+"-"+std::to_string(id),{},webSession,id};
            if(key=="stats")
                start_stats({{"from",f.at("from")},{"to",f.at("to")},{"limit",25},{"order","plays"}},target);
            else start_library_duplicates(target);
            return true;
        }
        json result=json::object();
        if(key=="selection"||key=="selection_flags"){
            const auto ids=f.at("tracks").get<std::vector<std::string>>();
            if(ids.empty()||ids.size()>1024)throw std::runtime_error("请选择 1 至 1024 首歌曲");
            metadb_handle_list selected;
            bool later=true,liked=true;
            for(const auto& track:ids){
                selected.add_item(web_handle(track));
                if(key=="selection_flags"){
                    later=later&&personalReady&&personal.contains("later",track);
                    liked=liked&&personalReady&&personal.contains("favorites",track);
                }
            }
            if(key=="selection_flags") result={{"later",later},{"liked",liked}};
            else{
                webMenuToken.clear();webMenuTrack.clear();
                result=nativeMenus.open_context(selected);
                size_t tagged=0;
                for(auto& h:selected){
                    metadb_info_container::ptr cached;
                    if(h->get_info_ref(cached)&&cached->info().get_replaygain().is_track_gain_present())++tagged;
                }
                result["tagged"]=tagged;
                webMenuSession=webSession;
                webMenuToken=result.at("token").get<std::string>();
            }
        }else if(key=="settings:playback"){
            t_replaygain_config rg;replaygain_manager::get()->get_core_settings(rg);
            using RG=t_replaygain_config;
            const bool gain=rg.m_processing_mode==RG::processing_mode_gain||rg.m_processing_mode==RG::processing_mode_gain_and_peak;
            result["gain"]=!gain||rg.m_source_mode==RG::source_mode_none?"off":
                rg.m_source_mode==RG::source_mode_track?"track":rg.m_source_mode==RG::source_mode_album?"album":"order";
            result["devices"]=call({{"op","outputs"}}).at("devices");
            try{result["dsp"]=native_ss::dsp_panel::query_state();}
            catch(...){result["dsp"]=native_ss::dsp_panel::describe({},{});}
        }else if(key=="settings:desktop_lyrics"){
            result=dl::save_config(desktopLyricsConfig);
            result["has_lyrics"]=desktopLyrics->has_lyrics();
        }else if(key=="settings:shortcuts"){
            result=globalHotkeys.snapshot();
        }else if(key=="settings:personal"){
            result={{"personal",native_ss::personal_library_enabled()},{"history",native_ss::listening_stats_enabled()},
                    {"favorites",sigFavorites},{"listening",sigListening}};
        }else if(key=="settings:advanced"){
            result={{"paused",scanPaused},{"completed",scanCompleted},{"pending",scanner?scanner->pending():0}};
        }else if(key=="settings:updates"){
            result=updater?updater->status():json::object();
        }else if(key=="settings:appearance"){
            result={{"reduce",webReduce}};
        }else if(key=="later"){
            if(!personalReady)throw std::runtime_error("个人音乐记录不可用");
            result=personal.page("later",f.value("offset",size_t(0)),50);
            for(const auto& row:result.at("items"))webListed.insert(row.at("id").get<std::string>());
        }else if(key.rfind("menu:",0)==0||key=="track"){
            webMenuToken.clear();webMenuTrack.clear();
            if(key=="track"){
                const auto current=current_personal_id();
                if(current.empty()||f.at("track_id")!=current)throw std::runtime_error("当前歌曲已变化");
                metadb_handle_list selected;selected.add_item(web_handle(current));
                result=nativeMenus.open_context(selected);
                webMenuTrack=current;
            }else{
                // MenuBridge resolves the six known menu roots and creates a fresh token.
                result=nativeMenus.open_main(key.substr(5));
            }
            webMenuSession=webSession;
            webMenuToken=result.at("token").get<std::string>();
        }else throw std::runtime_error("此页面不可用");
        web_reply(id,result);
        return true;
    }
    json cmd;
    if(op=="tool_change"){
        if(key=="gain"){
            auto manager=replaygain_manager::get();
            t_replaygain_config config;manager->get_core_settings(config);
            using RG=t_replaygain_config;
            const auto mode=f.at("mode").get<std::string>();
            if(mode=="off"){config.m_source_mode=RG::source_mode_none;config.m_processing_mode=RG::processing_mode_none;}
            else{
                if(mode=="track")config.m_source_mode=RG::source_mode_track;
                else if(mode=="album")config.m_source_mode=RG::source_mode_album;
                else if(mode=="order")config.m_source_mode=RG::source_mode_byPlaybackOrder;
                else throw std::runtime_error("不支持的音量均衡模式");
                config.m_processing_mode=RG::processing_mode_gain_and_peak;
            }
            manager->set_core_settings(config);
            web_reply(id,{{"ok",true}});return true;
        }else if(key=="scan_gain"){
            // Only the host's per-file scanner is allowed here. No automatic tag writes.
            metadb_handle_list list;
            const auto scope=f.at("scope").get<std::string>();
            if(scope=="library")library_manager::get()->get_all_items(list);
            else if(scope=="selection"){
                const auto ids=f.at("tracks").get<std::vector<std::string>>();
                if(ids.empty()||ids.size()>1024)throw std::runtime_error("请选择 1 至 1024 首歌曲");
                for(const auto& id:ids)list.add_item(web_handle(id));
            }else throw std::runtime_error("未指定扫描范围");
            if(!list.get_count())throw std::runtime_error("没有可扫描的歌曲");
            native_ss::MenuBridge scannerMenu;
            const auto menu=scannerMenu.open_context(list);
            const auto findScan=[](auto&& self,const json& nodes)->unsigned{
                for(const auto& n:nodes){
                    if(n.value("disabled",false))continue;
                    if(n.contains("children")){if(auto id=self(self,n.at("children")))return id;}
                    auto label=n.value("label",std::string{});
                    label=label.substr(0,label.find('\t'));
                    label.erase(std::remove(label.begin(),label.end(),'&'),label.end());
                    if(label=="Scan per-file track gain"||label=="扫描每个文件的音轨增益"||label=="逐个扫描音轨增益")
                        return n.value("command",0u);
                }
                return 0;
            };
            const auto command=findScan(findScan,menu.at("items"));
            if(!command)throw std::runtime_error("未找到逐曲扫描命令，请检查 foobar2000 的 ReplayGain 扫描组件");
            DialogGuard guard(dispatchBusy);
            scannerMenu.execute(menu.at("token").get<std::string>(),command);
            web_reply(id,{{"ok",true}});return true;
        }else if(key=="output"){
            cmd={{"op","set_output"},{"output_id",f.at("output_id")},{"device_id",f.at("device_id")}};
        }else if(key=="crossfade"||key=="equalizer"){
            json entry={{"enabled",f.at("enabled").get<bool>()}};
            if(entry["enabled"].get<bool>()){
                if(key=="crossfade")entry["duration_ms"]=f.at("duration_ms").get<int>();
                else entry["preset"]=f.at("preset").get<std::string>();
            }
            cmd={{"op","dsp_update"},{key,entry}};
        }else if(key=="lyrics"){
            static const std::unordered_set<std::string> options={"enabled","locked","font_bold","karaoke_fill",
                "font_size","width","mode","color_preset","opacity","offset_ms","reset_position","online_lyrics",
                "auto_search_eslyric","align_lyrics","experimental_lyrics"};
            const auto option=f.at("option").get<std::string>();
            if(!options.count(option))throw std::runtime_error("未知歌词设置");
            cmd={{"op","desktop_lyrics"},{option,f.at("value")}};
        }else if(key=="personal"||key=="history"){
            cmd={{"op",key=="personal"?"personal_config":"listening_stats_config"},{"enabled",f.at("value").get<bool>()}};
        }else if(key=="favorites"||key=="listening"){
            cmd={{"op","preference_signals"},{key,f.at("value").get<bool>()}};
        }else if(key=="reduce"){
            webReduce=f.at("value").get<bool>();changed=true;webLast={};
            web_reply(id,{{"reduce",webReduce}});return true;
        }else if(key=="shortcuts"){
            cmd={{"op","global_hotkeys"},{"enabled",f.at("value").get<bool>()}};
        }else if(key=="shortcut"){
            cmd={{"op","global_hotkeys"},{"action",f.at("action").get<std::string>()},{"key",f.at("value").get<std::string>()}};
        }else if(key=="scan"){
            cmd={{"op","scan_pause"},{"paused",f.at("value").get<bool>()}};
        }else if(key=="automatic"){
            cmd={{"op","update_config"},{"automatic",f.at("value").get<bool>()}};
        }else if(key=="settings"||key=="open_shortcuts"||key=="update_check"||key=="update_install"){
            cmd={{"op",key}};
        }else if(key=="export"||key=="merge"||key=="overwrite"){
            cmd={{"op",key=="export"?"backup_export":"backup_import"},{"mode",key},{"browse",true}};
        }else if(key=="mini"){
            cmd={{"op","mini_player"},{"enabled",f.at("enabled").get<bool>()}};
            if(f.contains("pin"))cmd["always_on_top"]=f.at("pin").get<bool>();
        }else if(key=="collection"){
            cmd={{"op","play_smart_collection"},{"collection",f.at("collection").get<std::string>()}};
        }else if(key=="later_play"){
            const auto track=f.at("track_id").get<std::string>();
            if(!personalReady||!personal.contains("later",track))throw std::runtime_error("稍后听列表已变化");
            web_handle(track);
            cmd={{"op","play_match"},{"tracks",json::array({track})},{"track_id",track}};
        }else if(key=="folder"){
            cmd={{"op","autoplaylist_folder"},{"browse",true}};
        }else if(key=="playlist"){
            const auto name=f.at("name").get<std::string>();
            if(name.empty()||name.size()>512||name.find_first_of("\n\r\t")!=std::string::npos||
               name.find(char(0))!=std::string::npos||name==Managed||name=="__verdant_np__"||name==Library||
               name==Artist||name==Album||name==Radio||name==SmartCollection)
                throw std::runtime_error("请换一个歌单名称");
            auto pm=playlist_manager_v5::get();
            if(pm->find_playlist(name.c_str())!=~size_t(0))throw std::runtime_error("已有同名歌单");
            const auto pi=pm->create_playlist(name.c_str(),name.size(),pm->get_playlist_count());
            if(pi>=pm->get_playlist_count())throw std::runtime_error("无法创建歌单");
            changed=true;webLast={};web_reply(id,{{"name",name},{"guid",guidstr(pm->playlist_get_guid(pi))}});return true;
        }else throw std::runtime_error("此操作不可用");
    }else{
        if(webMenuSession!=webSession||webMenuToken.empty()||f.at("token")!=webMenuToken||
           !f.at("command").is_number_unsigned()||f.at("command")>0xffffffffu||
           (!webMenuTrack.empty()&&current_personal_id()!=webMenuTrack))
            throw std::runtime_error("菜单已变化，请重新打开");
        cmd={{"op","menu_execute"},{"token",webMenuToken},{"command",f.at("command")}};
        webMenuToken.clear();
    }
    const auto result=call(std::move(cmd));
    webLast={};
    web_reply(id,result);
    return true;
}
