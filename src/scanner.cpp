#include "scanner.hpp"
#include "metadata_worker.hpp"
#include <fstream>
#include <algorithm>
#include <cmath>
#include <string_view>

namespace native_ss {
namespace {
bool is_scan_file(std::wstring_view name, std::wstring_view stem, std::wstring_view extension) {
    if (!name.starts_with(stem) || !name.ends_with(extension)) return false;
    name.remove_prefix(stem.size());
    name.remove_suffix(extension.size());
    if (name.empty()) return true; // Legacy single-worker file.
    if (name.front() != L'-' || name.size() == 1) return false;
    name.remove_prefix(1);
    return std::all_of(name.begin(), name.end(), [](wchar_t c) { return c >= L'0' && c <= L'9'; });
}

void clean_stale_scan_files(const std::filesystem::path& root) {
    std::error_code error;
    for (std::filesystem::directory_iterator it(root,error), end; !error && it != end; it.increment(error)) {
        const auto name = it->path().filename().wstring();
        if (is_scan_file(name,L"scan-sample",L".wav") || is_scan_file(name,L"scan-result",L".json"))
            DeleteFileW(it->path().c_str());
    }
}

void clear_scan_file(const std::filesystem::path& path) {
    if (DeleteFileW(path.c_str())) return;
    const auto code = GetLastError();
    if (code != ERROR_FILE_NOT_FOUND)
        throw std::runtime_error("无法清理音频分析临时文件 (Win32 " + std::to_string(code) + ")");
}

struct ScanFiles {
    std::filesystem::path wav, output;
    ~ScanFiles() {
        DeleteFileW(wav.c_str());
        DeleteFileW(output.c_str());
    }
};
}

Scanner::Scanner(std::filesystem::path p):root(std::move(p)) {
    clean_stale_scan_files(root);
    constexpr size_t workerCount = 2;
    workers.reserve(workerCount);
    try {
        for (size_t i = 0; i < workerCount; ++i) workers.emplace_back([this,i]{run(i);});
    } catch (...) {
        stop();
        throw;
    }
}
Scanner::~Scanner(){ stop(); }
void Scanner::stop() {
    {
        std::lock_guard lock(mutex);
        if (stopping) return;
        stopping = true;
    }
    stopEvent.set_state(true);
    cv.notify_all();
    for (auto& worker : workers) worker.join();
}
void Scanner::pause(bool value) {
    {
        std::lock_guard lock(mutex);
        paused = value;
    }
    if (!value) cv.notify_all();
}
void Scanner::enqueue(ScanJob j,bool priority){
    {
        std::lock_guard lock(mutex);
        if (stopping || activeFingerprints.contains(j.fingerprint) || finishedFingerprints.contains(j.fingerprint))
            return;
        if (queuedFingerprints.contains(j.fingerprint)) {
            if (priority && !jobs.empty() && jobs.front().fingerprint != j.fingerprint) {
                const auto queued = std::find_if(jobs.begin(),jobs.end(),[&](const ScanJob& job){return job.fingerprint==j.fingerprint;});
                if (queued != jobs.end() && queued != jobs.begin()) {
                    auto promoted = std::move(*queued);
                    jobs.erase(queued);
                    jobs.push_front(std::move(promoted));
                }
            }
            return;
        }
        queuedFingerprints.insert(j.fingerprint);
        if (priority) jobs.push_front(std::move(j));
        else jobs.push_back(std::move(j));
    }
    cv.notify_one();
}
size_t Scanner::pending(){std::lock_guard lock(mutex);return jobs.size()+activeFingerprints.size();}
std::string Scanner::current(){std::lock_guard lock(mutex);return activeFingerprints.empty()?std::string{}:*activeFingerprints.begin();}
std::vector<ScanResult> Scanner::results(){std::lock_guard lock(mutex);std::vector<ScanResult> ret;ret.swap(finished);finishedFingerprints.clear();return ret;}
void Scanner::run(size_t workerIndex){
    const auto com = CoInitializeEx(nullptr,COINIT_MULTITHREADED);
    SetThreadPriority(GetCurrentThread(),THREAD_PRIORITY_BELOW_NORMAL);
    abort_callback_usehandle abort(stopEvent.get_handle());
    for (;;) {
        ScanJob job;
        {
            std::unique_lock lock(mutex);
            cv.wait(lock,[&]{return stopping||(!paused&&!jobs.empty());});
            if (stopping) break;
            job=std::move(jobs.front());
            jobs.pop_front();
            queuedFingerprints.erase(job.fingerprint);
            activeFingerprints.insert(job.fingerprint);
        }
        auto result=analyze(job,workerIndex,abort);
        {
            std::lock_guard lock(mutex);
            activeFingerprints.erase(job.fingerprint);
            if (!stopping || result.error.empty()) {
                finishedFingerprints.insert(result.fingerprint);
                finished.push_back(std::move(result));
            }
        }
    }
    if (SUCCEEDED(com)) CoUninitialize();
}
static void put32(std::ofstream& f,uint32_t v){f.write(reinterpret_cast<const char*>(&v),4);}
static void put16(std::ofstream& f,uint16_t v){f.write(reinterpret_cast<const char*>(&v),2);}
ScanResult Scanner::analyze(const ScanJob& job,size_t workerIndex,abort_callback& abort){
    ScanResult result{job.id,job.fingerprint};
    const auto index=std::to_wstring(workerIndex);
    const ScanFiles files{root/(L"scan-sample-"+index+L".wav"),root/(L"scan-result-"+index+L".json")};
    const auto& [wav,output]=files;
    try {
        clear_scan_file(wav);
        clear_scan_file(output);
        auto exe=root/L"runtime"/L"smartshuffle-analyzer"/L"smartshuffle-analyzer.exe";
        if(!std::filesystem::exists(exe))throw std::runtime_error("本地音频分析工具未安装");
        service_ptr_t<input_decoder> decoder;
        input_entry::g_open_for_decoding(decoder,{},job.handle->get_path(),abort);
        const auto sub=job.handle->get_subsong_index();
        file_info_impl info;decoder->get_info(sub,info,abort);
        double length=info.get_length();
        if(!(length>0 && std::isfinite(length)))throw std::runtime_error("不支持未知长度的音频");
        decoder->initialize(sub,input_flag_no_looping,abort);
        std::vector<std::pair<double,double>> ranges;
        for(double p:{.2,.5,.8}){
            double start=std::max(0.0,std::min(length-20,length*p-10)),end=std::min(length,start+20);
            if(!ranges.empty()&&start<=ranges.back().second)ranges.back().second=std::max(ranges.back().second,end);
            else ranges.push_back({start,end});
        }
        if(!decoder->can_seek()){ranges={{0,std::min(60.0,length)}};}
        std::vector<float> samples; unsigned sampleRate=0;
        for(auto range:ranges){
            if(decoder->can_seek())decoder->seek(range.first,abort);
            double elapsed=0;
            while(elapsed<range.second-range.first){
                abort.check();audio_chunk_impl chunk;
                if(!decoder->run(chunk,abort))break;
                unsigned rate=chunk.get_srate(),channels=chunk.get_channel_count();
                if(!rate||!channels)continue;
                if(!sampleRate)sampleRate=rate;
                if(sampleRate!=rate)throw std::runtime_error("音频采样率在曲目内变化");
                auto count=std::min<size_t>(chunk.get_sample_count(),size_t(std::ceil((range.second-range.first-elapsed)*rate)));
                const auto data=chunk.get_data();
                for(size_t i=0;i<count;++i){double v=0;for(unsigned c=0;c<channels;++c)v+=data[i*channels+c];samples.push_back(float(v/channels));}
                elapsed+=double(count)/rate;
            }
        }
        if(samples.empty())throw std::runtime_error("未解码到音频样本");
        {std::ofstream f(wav,std::ios::binary|std::ios::trunc);uint32_t bytes=uint32_t(samples.size()*4);
         f.write("RIFF",4);put32(f,36+bytes);f.write("WAVEfmt ",8);put32(f,16);put16(f,3);put16(f,1);put32(f,sampleRate);put32(f,sampleRate*4);put16(f,4);put16(f,32);f.write("data",4);put32(f,bytes);f.write(reinterpret_cast<const char*>(samples.data()),bytes);f.close();if(!f)throw std::runtime_error("无法写入分析样本");}
        abort.check();
        std::wstring command=L"\""+exe.wstring()+L"\" --input \""+wav.wstring()+L"\" --output \""+output.wstring()+L"\"";
        PROCESS_INFORMATION pi{};
        if (!create_analyzer_process(exe, command, root, pi)) {
            throw std::runtime_error("无法启动本地分析工具");
        }
        CloseHandle(pi.hThread);
        pfc::winHandle process(pi.hProcess);
        const HANDLE events[]{process.Get(),abort.get_abort_event()};
        const auto wait=WaitForMultipleObjects(2,events,FALSE,180000);
        if(wait!=WAIT_OBJECT_0){
            if(TerminateProcess(process.Get(),1))WaitForSingleObject(process.Get(),INFINITE);
            if(wait==WAIT_OBJECT_0+1)throw std::runtime_error("扫描已停止");
            if(wait==WAIT_TIMEOUT)throw std::runtime_error("音频分析超时");
            throw std::runtime_error("无法等待本地分析工具退出");
        }
        DWORD code=0;
        if(!GetExitCodeProcess(process.Get(),&code))throw std::runtime_error("无法读取本地分析工具退出状态");
        std::ifstream f(output);nlohmann::json j;f>>j;
        if(code||!j.value("ok",false))throw std::runtime_error(j.value("error",std::string("音频分析失败")));
        result.features=j.at("features").get<std::vector<double>>();
        if(result.features.size()!=65||!std::all_of(result.features.begin(),result.features.end(),[](double v){return std::isfinite(v);}))throw std::runtime_error("无效的音频分析特征");
    }catch(const std::exception& ex){result.error=ex.what();}catch(...){result.error="解码或分析失败";}
    return result;
}
}
