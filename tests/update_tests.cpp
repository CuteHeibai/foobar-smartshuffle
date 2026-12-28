#include "updater.hpp"
#include "dialog_geometry.hpp"
#include <winioctl.h>
#include <cstddef>
#include <iostream>
#include <stdexcept>
using nlohmann::json;
int checks=0;
void check(bool ok,const char* name){if(!ok)throw std::runtime_error(name);++checks;std::cout<<"PASS "<<name<<'\n';}
json release(std::string version,bool draft=false){std::string prefix="https://github.com/CuteHeibai/foobar-smartshuffle/releases/";json r={{"tag_name","v"+version},{"draft",draft},{"prerelease",true},{"html_url",prefix+"tag/v"+version},{"assets",json::array()}};for(auto edition:{"full","core"}){auto name="foobar-smartshuffle-"+std::string(edition)+"-"+version+".zip";r["assets"].push_back({{"name",name},{"state","uploaded"},{"size",100},{"browser_download_url",prefix+"download/v"+version+"/"+name}});}return r;}
void check_release_edges(){
    using namespace native_ss;
    for(auto tag:{"v", "v1..2", "v1.2", "v1.2.3.4", "vv1.2.3", "v+1.2.3",
                  " v1.2.3", "v1.2.3 ", "v123456789.0.0", "v1.2.3+build"}){
        check(!release_version(tag),tag);
    }
    const auto releases=json::array({release("4.0.0-rc.1"),release("3.0.0",true),release("2.0.0")});
    const auto selected=select_release(releases,"1.0.0","core");
    check(selected.at("version")=="2.0.0"&&selected.at("prerelease")==true,
          "Suffixed prerelease tags and drafts are skipped while published numeric test releases remain eligible");

    auto newer=release("3.0.0");
    newer["assets"].erase(1);
    auto matching=release("2.0.0");
    check(select_release(json::array({newer,matching}),"1.0.0","core").at("asset")
          =="foobar-smartshuffle-core-2.0.0.zip","A full-only release does not hide an older matching core asset");
    matching["assets"].insert(matching["assets"].begin(),nullptr);
    check(select_release(json::array({matching}),"1.0.0","core").at("asset")
          =="foobar-smartshuffle-core-2.0.0.zip","A malformed asset does not hide a matching sibling asset");
}

void create_directory_junction(const std::filesystem::path& link,const std::filesystem::path& target){
    struct MountPointData {
        DWORD tag;
        WORD length,reserved,substituteOffset,substituteLength,printOffset,printLength;
        wchar_t names[2*MAX_PATH];
    } data{};
    const auto print=target.wstring();
    const auto substitute=L"\\??\\"+print;
    if(substitute.size()+print.size()+2>std::size(data.names))throw std::runtime_error("Junction fixture path too long");
    data.tag=IO_REPARSE_TAG_MOUNT_POINT;
    data.substituteLength=WORD(substitute.size()*sizeof(wchar_t));
    data.printOffset=WORD(data.substituteLength+sizeof(wchar_t));
    data.printLength=WORD(print.size()*sizeof(wchar_t));
    data.length=WORD(offsetof(MountPointData,names)-8+data.printOffset+data.printLength+sizeof(wchar_t));
    std::copy(substitute.begin(),substitute.end(),data.names);
    std::copy(print.begin(),print.end(),data.names+data.printOffset/sizeof(wchar_t));
    std::filesystem::create_directory(link);
    const auto directory=CreateFileW(link.c_str(),GENERIC_WRITE,0,nullptr,OPEN_EXISTING,
        FILE_FLAG_OPEN_REPARSE_POINT|FILE_FLAG_BACKUP_SEMANTICS,nullptr);
    if(directory==INVALID_HANDLE_VALUE)throw std::runtime_error("Cannot open junction fixture directory");
    DWORD written=0;
    const auto ok=DeviceIoControl(directory,FSCTL_SET_REPARSE_POINT,&data,DWORD(8+data.length),nullptr,0,&written,nullptr);
    const auto error=GetLastError();
    CloseHandle(directory);
    if(!ok)throw std::runtime_error("Cannot create directory junction ("+std::to_string(error)+")");
}

void check_stale_jobs(){
    namespace fs=std::filesystem;
    using namespace std::chrono_literals;
    const auto fixture=fs::temp_directory_path()/
        (L"smartshuffle-update-tests-"+std::to_wstring(GetCurrentProcessId())+L"-"+std::to_wstring(GetTickCount64()));
    if(!fs::create_directory(fixture))throw std::runtime_error("Cannot create update cleanup fixture");
    struct Fixture {
        const fs::path& path;
        ~Fixture(){std::error_code error;fs::remove_all(path,error);}
    } removeFixture{fixture};
    const auto updates=fixture/L"updates";
    const auto stale=updates/L"stale";
    const auto active=updates/L"Active";
    const auto recent=updates/L"recent";
    const auto ordinaryFile=updates/L"ordinary.txt";
    const auto oldTime=fs::file_time_type::clock::now()-24h*8;
    native_ss::cleanup_stale_update_jobs(updates,{});
    check(!fs::exists(updates),"Cleanup leaves a missing updates directory alone");
    fs::create_directories(stale/L"helper");
    fs::create_directory(active);
    fs::create_directory(recent);
    std::ofstream(stale/L"helper"/L"job.json")<<"{}";
    std::ofstream(ordinaryFile)<<"keep";
    fs::last_write_time(stale,oldTime);
    fs::last_write_time(active,oldTime);
    fs::last_write_time(ordinaryFile,oldTime);
    native_ss::cleanup_stale_update_jobs(updates,updates/L"." / L"active");
    check(!fs::exists(stale),"Cleanup recursively removes stale job directories");
    check(fs::is_directory(active),"Cleanup preserves an old active job with equivalent Windows path spelling");
    check(fs::is_directory(recent),"Cleanup preserves recent jobs");
    check(fs::is_regular_file(ordinaryFile),"Cleanup only removes directories");

    const auto outside=fixture/L"outside";
    const auto outsideJob=outside/L"job";
    fs::create_directories(outsideJob);
    fs::last_write_time(outsideJob,oldTime);
    fs::last_write_time(outside,oldTime);
    const auto linkedJob=updates/L"linked";
    create_directory_junction(linkedJob,outside);
    native_ss::cleanup_stale_update_jobs(updates,active);
    const auto attributes=GetFileAttributesW(linkedJob.c_str());
    check(attributes!=INVALID_FILE_ATTRIBUTES&&(attributes&FILE_ATTRIBUTE_REPARSE_POINT)&&fs::is_directory(outsideJob),
          "Cleanup preserves linked jobs and their targets");
    native_ss::cleanup_stale_update_jobs(linkedJob,{},0s);
    check(fs::is_directory(outsideJob),"Cleanup skips a reparse-point updates directory");
    const auto nestedJob=outsideJob/L"nested";
    fs::create_directory(nestedJob);
    fs::last_write_time(nestedJob,oldTime);
    native_ss::cleanup_stale_update_jobs(linkedJob/L"job",{},0s);
    check(fs::is_directory(nestedJob),"Cleanup skips an updates directory reached through a junction");
    fs::remove(linkedJob);
}

void check_download_recovery(json artifact){
    namespace fs=std::filesystem;
    using namespace native_ss;
    using namespace std::chrono_literals;
    const auto updates=fs::temp_directory_path()/(L"ss-update-retry-"+std::to_wstring(GetCurrentProcessId())+L"-"+std::to_wstring(GetTickCount64()));
    if(!fs::create_directory(updates))throw std::runtime_error("Cannot create update retry fixture");
    struct Fixture{fs::path path;~Fixture(){std::error_code ec;fs::remove_all(path,ec);}} removeFixture{updates};
    const auto old=updates/L"100-101", job=updates/L"102-103", other=updates/L"104-105";
    fs::create_directory(old);fs::create_directory(job);fs::create_directory(other);
    const auto part=old/L"package.zip.part", archive=job/L"package.zip";
    artifact["size"]=3;artifact["sha256"]="ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    auto progress=std::make_shared<UpdateProgress>();
    std::ofstream(part)<<"abc";
    HANDLE reader=CreateFileW(part.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,0,nullptr);
    if(reader==INVALID_HANDLE_VALUE)throw std::runtime_error("Cannot hold test package open");
    auto held=std::async(std::launch::async,[reader]{Sleep(180);CloseHandle(reader);});
    finalize_update_file(part,old/L"package.zip",progress);
    held.get();
    check(fs::exists(old/L"package.zip"),"A short sharing violation during final rename recovers without a new download");
    fs::rename(old/L"package.zip",part);
    fs::create_directory(updates/L"outside");std::ofstream(updates/L"outside"/L"package.zip.part")<<"abc";
    const auto junction=updates/L"300-301";create_directory_junction(junction,updates/L"outside");
    std::ofstream(part)<<"abd";std::ofstream(other/L"package.zip.part")<<"ab";
    check(!reuse_update_package(artifact,job,progress)&&!fs::exists(archive)&&!fs::exists(job/L"package.zip.part"),
          "Corrupt, short, unrelated and linked prior files cannot become the new package");
    fs::remove(junction);
    std::ofstream(part)<<"abc";progress->cancel=true;
    bool cancelled=false;try{reuse_update_package(artifact,job,progress);}catch(const std::runtime_error&){cancelled=true;}
    check(cancelled&&!fs::exists(archive),"Cancelling a cache check never commits a package");
    progress->cancel=false;
    bool rejected=false;try{download_update_artifact(artifact,"core",job,progress);}catch(const std::runtime_error&){rejected=true;}
    check(rejected&&!fs::exists(archive),"Edition validation happens before any cache reuse");
    check(reuse_update_package(artifact,job,progress)&&progress->bytes==3&&fs::is_regular_file(part)&&
          update_file_hash(archive)==artifact["sha256"].get<std::string>()&&!fs::equivalent(part,archive),
          "A complete partial file is copied and reverified against the current release without modifying the old job");
    fs::remove(part);fs::remove(other/L"package.zip.part");
    check(reuse_update_package(artifact,other,progress)&&fs::is_regular_file(other/L"package.zip"),
          "Retry after an installer start failure can reuse a complete archive");
}

void check_check_cancellation(){
    using namespace native_ss;
    auto token=std::make_shared<CheckCancel>();
    token->session=WinHttpOpen(L"smartshuffle-update-tests",WINHTTP_ACCESS_TYPE_NO_PROXY,nullptr,nullptr,WINHTTP_FLAG_ASYNC);
    check(token->session!=nullptr,"Create an idle WinHTTP session for the cancellation test");
    token->cancel();
    check(token->cancelled()&&token->session==nullptr,"Cancellation releases an idle session and sets the token");
    token->cancel();
    check(token->cancelled()&&token->session==nullptr,"An already cancelled token can be cancelled again");
    const auto releases=github_releases(token);
    check(releases.is_array()&&releases.empty()&&token->session==nullptr,
          "Pre-cancelled release checks return without opening a new session");
}

int main(int argc,char**){
 try{
  using namespace native_ss;
  check(installation_edition(json::object(),true)=="full"&&installation_edition(json::object(),false)=="core"&&installation_edition(json{{"edition","core"}},true)=="core","Legacy themes infer full edition while explicit core manifests keep their choice");
  check(newer_version("v1.0.10","1.0.9"),"Versions compare numerically, not lexically");
  check(!newer_version("v1.0.5","1.0.5")&&!newer_version("v1.0.4","1.0.5"),"Same and older releases never prompt a downgrade");
  check(!newer_version("garbage","1.0.5")&&!newer_version("1.0.5-extra","1.0.5"),"Unsupported version tags are ignored");
  auto list=json::array({release("1.0.7",true),release("1.0.6"),release("1.0.5")});
  auto full=select_release(list,"1.0.5","full"),core=select_release(list,"1.0.5","core");
  check(full.at("version")=="1.0.6"&&full.at("asset").get<std::string>().find("full-")!=std::string::npos,"Full edition picks its own published package, including test releases");
  list[1]["assets"][0]["digest"]="sha256:"+std::string(64,'a');
  auto verified=select_release(list,"1.0.5","full");
  check(verified.value("sha256",std::string{})==std::string(64,'a')&&verified.value("size",0)==100,"Published SHA-256 and byte size accompany the selected update");
  list[1]["assets"][0]["digest"]="sha256:invalid";
  check(select_release(list,"1.0.5","full").value("sha256",std::string{}).empty(),"Malformed digest is never treated as a verified package");
  check(core.at("version")=="1.0.6"&&core.at("asset").get<std::string>().find("core-")!=std::string::npos,"Core edition never downloads a theme package");
  list[1]["assets"][1]["state"]="new";
  check(select_release(list,"1.0.5","core").is_null(),"Incomplete uploads are skipped");
  list[1]["assets"][0]["browser_download_url"]="https://example.com/malicious.zip";
  check(select_release(list,"1.0.5","full").is_null(),"Download links must belong to this repository and version");
  check(select_release(json::object(),"1.0.5","full").is_null(),"Malformed release lists cannot supply an update");
  check(select_release(json::array({release("2.0.0"),release("1.9.9")}),"1.0.5","core")["version"]=="2.0.0","Unordered responses still select the highest complete release");
  check_release_edges();
  check_stale_jobs();
  check_download_recovery(verified);
  check_check_cancellation();
  validate_update_artifact(verified,"full");
  for(auto key:{"sha256","url","size","asset"}){auto bad=verified;if(std::string(key)=="size")bad[key]=0;else bad[key]="invalid";bool rejected=false;try{validate_update_artifact(bad,"full");}catch(...){rejected=true;}check(rejected,"Unverified or mismatched update metadata is rejected before writing files");}
  {UpdateHash hash;hash.add("abc",3);check(hash.finish()=="ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad","Windows streaming SHA-256 matches a known reference vector");}
  for(auto systemDpi:{96,120,144,192})for(auto height:{480,600,680,720}){int dpi=dialog_dpi(600,height,systemDpi,false);auto px=[dpi](int v){return v*dpi/96;};int grid=std::max(px(80),std::min({px(236),600-px(160),height-px(472)}));check(px(328)+grid+px(30)<=height-px(98),"Constrained DPI layout keeps axis labels above the preset buttons");}
  if(argc>1){auto live=github_releases();check(live.is_array()&&!live.empty(),"Live GitHub HTTPS response contains published releases");}
 }catch(const std::exception& e){std::cerr<<"FAIL "<<e.what()<<'\n';return 1;}
 std::cout<<checks<<" update and layout checks passed\n";
}
