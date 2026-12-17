// Disposable-host fixture only. Never included in the user installation or delivery payload.
#include <foobar2000/SDK/foobar2000.h>
#include <foobar2000/SDK/console_manager.h>
#include "json.hpp"
#include <filesystem>
#include <fstream>
#include <map>
DECLARE_COMPONENT_VERSION("Smart Shuffle acceptance fixture","1.0.0","Disposable test-player only")
VALIDATE_COMPONENT_FILENAME("foo_ssfixture.dll")
namespace {
using json=nlohmann::json;namespace fs=std::filesystem;
fs::path root;UINT_PTR timer;std::string last;
HWND languageDialog=nullptr;
preferences_page_instance::ptr eslyricSources;
class SettingsCallback:public preferences_page_callback {public:void on_state_changed()override{}};
std::wstring wide(const std::string& s){int n=MultiByteToWideChar(CP_UTF8,0,s.c_str(),-1,nullptr,0);std::wstring r(n,0);MultiByteToWideChar(CP_UTF8,0,s.c_str(),-1,r.data(),n);r.pop_back();return r;}
COLORREF sample_background(HWND w, UINT message) {
    auto dc=GetDC(w), mem=CreateCompatibleDC(dc);
    auto bitmap=CreateCompatibleBitmap(dc,8,8);
    auto old=SelectObject(mem,bitmap);
    SetPixel(mem,2,2,RGB(255,0,255));
    SendMessageW(w,message,reinterpret_cast<WPARAM>(mem),PRF_CLIENT);
    auto color=GetPixel(mem,2,2);
    SelectObject(mem,old);DeleteObject(bitmap);DeleteDC(mem);ReleaseDC(w,dc);
    return color;
}
void CALLBACK run(HWND,UINT,UINT_PTR,DWORD){try{
    std::ifstream f(root/L"fixture-request.json");if(!f)return;json q;f>>q;f.close();auto id=q.at("id").get<std::string>();if(id==last)return;last=id;
    auto pm=playlist_manager::get();json r={{"id",id},{"ok",true}};std::string op=q.at("op");
    if(op=="setup"){
        auto files=q.at("files").get<std::vector<std::string>>();auto name=q.value("name",std::string("SmartShuffle acceptance"));auto pi=pm->find_or_create_playlist(name.c_str());pm->playlist_clear(pi);metadb_handle_list items;
        for(auto& path:files){metadb_handle_ptr h;metadb::get()->handle_create(h,make_playable_location(path.c_str(),0));items.add_item(h);}
        pm->playlist_insert_items(pi,0,items,pfc::bit_array_false());pm->set_active_playlist(pi);playback_control::get()->set_volume(-60);r["playlist"]=pi;
        auto outside=pm->find_or_create_playlist("SmartShuffle external queue");pm->playlist_clear(outside);pm->playlist_insert_items(outside,0,items,pfc::bit_array_false());r["outside"]=outside;
    }else if(op=="setup_auto"){
        auto name=q.at("name").get<std::string>();if(name.rfind("Mode acceptance ",0)!=0)throw std::runtime_error("Fixture playlist name required");
        // This mutating request must not replay after a fixture host restart.
        fs::remove(root/L"fixture-request.json");auto pi=pm->find_or_create_playlist(name.c_str());
        if(!autoplaylist_manager::get()->is_client_present(pi))autoplaylist_manager::get()->add_client_simple("ALL","",pi,0);
        pm->set_active_playlist(pi);r["playlist"]=pi;
    }else if(op=="library_items"){
        metadb_handle_list list;library_manager::get()->get_all_items(list);r["items"]=json::array();
        for(auto& item:list)r["items"].push_back(std::string(item->get_path())+"|"+std::to_string(item->get_subsong_index()));
    }else if(op=="play"){pm->playlist_execute_default_action(q.at("playlist").get<size_t>(),q.at("item").get<size_t>());}
    else if(op=="queue"){pm->queue_add_item_playlist(q.at("playlist").get<size_t>(),q.at("item").get<size_t>());}
    else if(op=="rename"){auto name=q.at("name").get<std::string>();pm->playlist_rename(q.at("playlist").get<size_t>(),name.c_str(),name.size());}
    else if(op=="remove"){auto pi=q.at("playlist").get<size_t>(),at=q.at("item").get<size_t>();pfc::bit_array_bittable mask(pm->playlist_get_item_count(pi));mask.set(at,true);pm->playlist_remove_items(pi,mask);}
    else if(op=="seek"){playback_control::get()->playback_seek(q.at("time").get<double>());}
    else if(op=="pause"){playback_control::get()->pause(q.at("paused").get<bool>());}
    else if(op=="clear_queue"){pm->queue_flush();}
    else if(op=="cleanup"){
        if(playback_control::get()->is_playing())throw std::runtime_error("Stop disposable test playback before cleanup");
        pm->queue_flush();r["removed"]=json::array();
        for(size_t i=pm->get_playlist_count();i-->0;){pfc::string8 name;pm->playlist_get_name(i,name);std::string n=name.c_str();
            if(n.rfind("Mode acceptance ",0)==0||n.rfind("Recycle acceptance ",0)==0||n.rfind("Failed prefix ",0)==0||n.rfind("All failed ",0)==0||n=="SmartShuffle acceptance"||n=="SmartShuffle renamed"||n=="SmartShuffle external queue"||n=="SmartShuffle CUE acceptance"){
                if(pm->remove_playlist(i))r["removed"].push_back(n);
            }
        }
    }
    else if(op=="focus"){pm->playlist_set_focus_item(q.at("playlist").get<size_t>(),q.at("item").get<size_t>());}
    else if(op=="integration_menu"){
        const GUID command={0x35f6ca07,0x949e,0x4405,{0xbc,0x90,0xc3,0x88,0x46,0x31,0xd2,0xa9}};
        service_enum_t<mainmenu_commands> commands;mainmenu_commands::ptr item;bool found=false;
        while(commands.next(item))for(t_uint32 i=0;i<item->get_command_count();++i)if(item->get_command(i)==command){
            pfc::string8 text;t_uint32 flags=0;item->get_display(i,text,flags);r["name"]=text.c_str();r["disabled"]=(flags&mainmenu_commands::flag_disabled)!=0;found=true;
            if(q.value("execute",false)){fs::remove(root/L"fixture-request.json");item->execute(i,nullptr);}
        }
        r["found"]=found;
    }
    else if(op=="settings"){
        service_enum_t<preferences_page> pages;preferences_page::ptr base;preferences_page_v3::ptr page;bool found=false;
        while(pages.next(base))if((page &= base)&&std::string(page->get_name())=="智能随机"){
            found=true;auto callback=fb2k::service_new<SettingsCallback>();auto instance=page->instantiate(core_api::get_main_window(),callback);
            r["state"]=instance->get_state();r["window"]=IsWindow(instance->get_wnd())!=FALSE;
            r["background"]=sample_background(instance->get_wnd(),WM_ERASEBKGND);
            r["host_dark"]=ui_config_manager::g_is_dark_mode();
            auto personal=GetDlgItem(instance->get_wnd(),1004);r["personal_control"]=personal!=nullptr;
            if(personal){
                r["personal_checked"]=SendMessageW(personal,BM_GETCHECK,0,0)==BST_CHECKED;
                if(q.contains("personal_enabled")){
                    SendMessageW(personal,BM_SETCHECK,q.at("personal_enabled").get<bool>()?BST_CHECKED:BST_UNCHECKED,0);
                    r["personal_draft_state"]=instance->get_state();
                    if(q.value("apply",true))instance->apply();
                    r["personal_applied_state"]=instance->get_state();
                }
            }
            if(q.value("reset",false)){instance->reset();r["draft_state"]=instance->get_state();instance->apply();r["applied_state"]=instance->get_state();}
            DestroyWindow(instance->get_wnd());instance.release();break;
        }
        r["found"]=found;
    }
    else if(op=="panel"){
        struct Find {HWND w=nullptr;std::wstring title;};Find found;found.title=q.value("kind",std::string{})=="update"?L"Smart Shuffle · 更新":L"Smart Shuffle · 随机偏好";
        EnumThreadWindows(GetCurrentThreadId(),[](HWND w,LPARAM p)->BOOL{auto f=reinterpret_cast<Find*>(p);wchar_t cls[128]{},title[256]{};GetClassNameW(w,cls,128);GetWindowTextW(w,title,256);if(std::wstring(cls)==L"SmartShufflePanel"&&std::wstring(title)==f->title){f->w=w;return FALSE;}return TRUE;},reinterpret_cast<LPARAM>(&found));
        r["exists"]=IsWindow(found.w)!=FALSE;
        if(found.w){ShowWindow(found.w,SW_HIDE);r["apply_enabled"]=IsWindowEnabled(GetDlgItem(found.w,IDOK))!=FALSE;r["automatic"]=SendMessageW(GetDlgItem(found.w,1103),BM_GETCHECK,0,0)==BST_CHECKED;
            wchar_t label[128]{};GetWindowTextW(GetDlgItem(found.w,1102),label,128);pfc::stringcvt::string_utf8_from_wide text(label);r["update_label"]=text.get_ptr();r["update_enabled"]=IsWindowEnabled(GetDlgItem(found.w,1102))!=FALSE;
            RECT rect{};GetClientRect(found.w,&rect);r["width"]=rect.right;r["height"]=rect.bottom;
            if(q.value("render",false)){auto dc=GetDC(found.w),mem=CreateCompatibleDC(dc);auto bitmap=CreateCompatibleBitmap(dc,rect.right,rect.bottom);auto old=SelectObject(mem,bitmap);SendMessageW(found.w,WM_PRINTCLIENT,reinterpret_cast<WPARAM>(mem),PRF_CLIENT);auto color=GetPixel(mem,2,2);r["background"]=color;r["rendered"]=color==RGB(255,255,255)||color==RGB(22,23,26);SelectObject(mem,old);DeleteObject(bitmap);DeleteDC(mem);ReleaseDC(found.w,dc);}
            if(q.contains("command"))SendMessageW(found.w,WM_COMMAND,q.at("command").get<int>(),0);
        }
    }
    else if(op=="items"){
        metadb_handle_list list;pm->playlist_get_all_items(q.at("playlist").get<size_t>(),list);r["items"]=json::array();
        for(auto& h:list)r["items"].push_back(std::string(h->get_path())+"|"+std::to_string(h->get_subsong_index()));
    }
    else if(op=="eslyric_trace"){
        constexpr std::string_view marker="Smart Shuffle offline fixture invoked: ";
        r["titles"]=json::array();
        r["log"]=json::array();
        const auto lines=console::getLines();
        for(const auto& entry:lines->softTyped<fb2k::string>()){
            const std::string_view line=entry->c_str();
            const auto start=line.find(marker);
            if(start!=line.npos)r["titles"].push_back(line.substr(start+marker.size()));
            if(line.starts_with("[ESLyric]")||line.starts_with("[eslyric]")||start!=line.npos)r["log"].push_back(line);
        }
    }
    else if(op=="eslyric_sources_apply"){
        if(eslyricSources.is_empty())throw std::runtime_error("Expected the disposable ESLyric source page");
        eslyricSources->apply();
        DestroyWindow(eslyricSources->get_wnd());
        eslyricSources.release();
    }
    else if(op=="eslyric_preferences"||op=="eslyric_disable_local_source"){
        const bool settingSource=op=="eslyric_disable_local_source";
        service_enum_t<preferences_page> pages;
        preferences_page::ptr base;
        while(pages.next(base)){
            const std::string_view name=base->get_name();
            const bool sources=name=="歌词来源"||name=="Lyric Sources";
            const bool saving=name=="保存设置"||name=="Save Settings";
            const bool options=name=="歌词选项"||name=="Lyric Options";
            if(settingSource?!sources:!saving&&!options)continue;
            preferences_page_v3::ptr page;
            if(!(page &= base))continue;
            auto callback=fb2k::service_new<SettingsCallback>();
            auto instance=page->instantiate(core_api::get_main_window(),callback);
            const HWND window=instance->get_wnd();
            if(sources){
                const HWND list=GetDlgItem(window,1008);
                const HWND header=FindWindowExW(list,nullptr,L"SysHeader32",nullptr);
                RECT bounds{};
                GetClientRect(header,&bounds);
                if(bounds.bottom>0){
                    // ESLyric 1.0.6.7 lists Local File third in a fresh profile.
                    const int rowHeight=bounds.bottom;
                    const auto point=MAKELPARAM(rowHeight/2,3*rowHeight+rowHeight/2);
                    SendMessageW(list,WM_LBUTTONDOWN,MK_LBUTTON,point);
                    SendMessageW(list,WM_LBUTTONUP,0,point);
                    // The list posts the toggle. Apply from the next SDK fixture request.
                    eslyricSources=instance;
                    r["source_change_queued"]=true;
                    break;
                }
            }else if(options){
                const HWND onPlayback=GetDlgItem(window,1005);
                if(onPlayback&&SendMessageW(onPlayback,BM_GETCHECK,0,0)==BST_CHECKED){
                    SendMessageW(onPlayback,BM_CLICK,0,0);
                }
                instance->apply();
                r["playback_search_disabled"]=onPlayback&&SendMessageW(onPlayback,BM_GETCHECK,0,0)==BST_UNCHECKED;
            }else{
                const HWND mode=GetDlgItem(window,1009);
                for(int index=0;index<SendMessageW(mode,CB_GETCOUNT,0,0);++index){
                    const auto length=SendMessageW(mode,CB_GETLBTEXTLEN,index,0);
                    if(length<0)continue;
                    std::wstring label(static_cast<size_t>(length)+1,L'\0');
                    SendMessageW(mode,CB_GETLBTEXT,index,reinterpret_cast<LPARAM>(label.data()));
                    label.resize(length);
                    if(label!=L"加载后自动保存"&&label!=L"Auto-save on load")continue;
                    SendMessageW(mode,CB_SETCURSEL,index,0);
                    SendMessageW(window,WM_COMMAND,MAKEWPARAM(1009,CBN_SELCHANGE),reinterpret_cast<LPARAM>(mode));
                    instance->apply();
                    r["auto_save"]=true;
                    break;
                }
            }
            DestroyWindow(window);
        }
    }
    else if(op=="window"){
        auto action=q.value("action",std::string("status"));
        if(action!="status"){
            CLSID clsid{};if(FAILED(CLSIDFromProgID(L"UIWizard",&clsid)))throw std::runtime_error("UIWizard not registered");
            IDispatch* object=nullptr;if(FAILED(CoCreateInstance(clsid,nullptr,CLSCTX_INPROC_SERVER,IID_IDispatch,reinterpret_cast<void**>(&object))))throw std::runtime_error("UIWizard COM unavailable");
            const std::map<std::string,std::wstring> methods={{"max",L"ToggleMaximize"},{"min",L"WindowMinimize"},{"restore",L"WindowRestore"},{"unmax",L"ExitMaximize"},{"resize",L"SetWindowSize"},{"move",L"SetWindowPosition"}};
            auto name=methods.at(action);LPOLESTR names=name.data();DISPID id{};HRESULT hr=object->GetIDsOfNames(IID_NULL,&names,1,LOCALE_USER_DEFAULT,&id);
            VARIANT values[2]{};DISPPARAMS args{};
            if(action=="resize"||action=="move"){
                values[0].vt=values[1].vt=VT_I4;
                values[0].lVal=q.at(action=="resize"?"h":"y").get<int>();values[1].lVal=q.at(action=="resize"?"w":"x").get<int>();
                args.rgvarg=values;args.cArgs=2;
            }
            if(SUCCEEDED(hr))hr=object->Invoke(id,IID_NULL,LOCALE_USER_DEFAULT,DISPATCH_METHOD,&args,nullptr,nullptr,nullptr);object->Release();
            if(FAILED(hr))throw std::runtime_error("UIWizard action failed");
        }
        auto hwnd=core_api::get_main_window();RECT bounds{};GetWindowRect(hwnd,&bounds);
        r["maximized"]=IsZoomed(hwnd)!=FALSE;r["minimized"]=IsIconic(hwnd)!=FALSE;r["x"]=bounds.left;r["y"]=bounds.top;r["w"]=bounds.right-bounds.left;r["h"]=bounds.bottom-bounds.top;
        MONITORINFO monitor{sizeof(monitor)};
        if(GetMonitorInfoW(MonitorFromWindow(hwnd,MONITOR_DEFAULTTONEAREST),&monitor)){
            r["work_left"]=monitor.rcWork.left;r["work_top"]=monitor.rcWork.top;
            r["work_width"]=monitor.rcWork.right-monitor.rcWork.left;r["work_height"]=monitor.rcWork.bottom-monitor.rcWork.top;
        }
    }
    else if(op=="cue"){
        auto path=q.at("path").get<std::string>();service_ptr_t<input_decoder> d;input_entry::g_open_for_decoding(d,{},path.c_str(),fb2k::noAbort);
        auto pi=pm->find_or_create_playlist("SmartShuffle CUE acceptance");pm->playlist_clear(pi);metadb_handle_list items;
        playlist_loader::g_path_to_handles_simple(path.c_str(),items,fb2k::noAbort);r["ids"]=json::array();for(auto& h:items)r["ids"].push_back(std::string(h->get_path())+"|"+std::to_string(h->get_subsong_index()));
        pm->playlist_insert_items(pi,0,items,pfc::bit_array_false());r["playlist"]=pi;r["tracks"]=items.get_count();
    }
    else if(op=="language_setup"){
        if(languageDialog)DestroyWindow(languageDialog);
        struct Template {DLGTEMPLATE dialog;WORD menu,windowClass,title;} layout{};layout.dialog.style=WS_POPUP|DS_CONTROL;layout.dialog.cx=240;layout.dialog.cy=100;
        languageDialog=CreateDialogIndirectParamW(core_api::get_my_instance(),&layout.dialog,core_api::get_main_window(),[](HWND,UINT,WPARAM,LPARAM)->INT_PTR{return FALSE;},0);
        if(!languageDialog)throw std::runtime_error("Fixture dialog creation failed");
        CreateWindowExW(0,L"Static",L"Font family",WS_CHILD,0,0,100,20,languageDialog,reinterpret_cast<HMENU>(101),nullptr,nullptr);
        CreateWindowExW(0,L"Button",L"&Apply",WS_CHILD,0,25,100,20,languageDialog,reinterpret_cast<HMENU>(102),nullptr,nullptr);
        CreateWindowExW(0,L"Edit",L"Font family",WS_CHILD,0,50,100,20,languageDialog,reinterpret_cast<HMENU>(103),nullptr,nullptr);
        SetWindowTextW(languageDialog,L"JSplitter Configuration");r["created"]=true;
    }else if(op=="language_status"){
        auto get=[](HWND w){wchar_t text[1024]{};GetWindowTextW(w,text,1024);int n=WideCharToMultiByte(CP_UTF8,0,text,-1,nullptr,0,nullptr,nullptr);std::string out(n,0);WideCharToMultiByte(CP_UTF8,0,text,-1,out.data(),n,nullptr,nullptr);out.pop_back();return out;};
        r["title"]=get(languageDialog);r["label"]=get(GetDlgItem(languageDialog,101));r["button"]=get(GetDlgItem(languageDialog,102));r["edit"]=get(GetDlgItem(languageDialog,103));
        DestroyWindow(languageDialog);languageDialog=nullptr;
    }
    else if(op=="status"){
        r["paused"]=playback_control::get()->is_paused();
        r["playing"]=playback_control::get()->is_playing();r["position"]=playback_control::get()->playback_get_position();r["playing_playlist"]=pm->get_playing_playlist();r["queue"]=pm->queue_get_count();r["names"]=json::array();
        for(size_t i=0;i<pm->get_playlist_count();++i){pfc::string8 n;pm->playlist_get_name(i,n);r["names"].push_back({{"index",i},{"name",n.c_str()},{"count",pm->playlist_get_item_count(i)},{"lock_mask",pm->playlist_lock_get_filter_mask(i)},{"auto",autoplaylist_manager::get()->is_client_present(i)}});}
    }
    std::ofstream out(root/L"fixture-response.json",std::ios::trunc);out<<r.dump();
}catch(const std::exception& e){std::ofstream out(root/L"fixture-response.json",std::ios::trunc);out<<json({{"id",last},{"ok",false},{"error",e.what()}}).dump();}}
class Life:public initquit{
 void on_init()override{pfc::string8 p;filesystem::g_get_native_path(core_api::get_profile_path(),p);root=wide(p.c_str());timer=SetTimer(nullptr,0,100,run);}
 void on_quit()override{
    KillTimer(nullptr,timer);
    if(eslyricSources.is_valid()){
        DestroyWindow(eslyricSources->get_wnd());
        eslyricSources.release();
    }
 }
};initquit_factory_t<Life> life;
}
