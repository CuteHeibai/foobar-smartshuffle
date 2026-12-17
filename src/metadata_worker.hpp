#pragma once

#include <windows.h>

#include "json.hpp"
#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <filesystem>
#include <fstream>
#include <functional>
#include <future>
#include <map>
#include <memory>
#include <mutex>
#include <stdexcept>
#include <string>
#include <thread>
#include <utility>
#include <vector>

namespace native_ss {
inline BOOL create_analyzer_process(const std::filesystem::path& exe, std::wstring& command,
    const std::filesystem::path& root, PROCESS_INFORMATION& process) {
    STARTUPINFOW si{};
    si.cb = sizeof(si);
    si.dwFlags = STARTF_USESHOWWINDOW;
    si.wShowWindow = SW_HIDE;

    SECURITY_ATTRIBUTES security{};
    security.nLength = sizeof(security);
    security.bInheritHandle = TRUE;
    const auto handle = CreateFileW(L"NUL", GENERIC_READ | GENERIC_WRITE,
        FILE_SHARE_READ | FILE_SHARE_WRITE, &security, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    const std::unique_ptr<void, decltype(&CloseHandle)> nul(
        handle == INVALID_HANDLE_VALUE ? nullptr : handle, CloseHandle);
    if (nul) {
        si.dwFlags |= STARTF_USESTDHANDLES;
        si.hStdInput = nul.get();
        si.hStdOutput = nul.get();
        si.hStdError = nul.get();
    }
    return CreateProcessW(exe.c_str(), command.data(), nullptr, nullptr, nul ? TRUE : FALSE,
        CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS, nullptr, root.c_str(), &si, &process);
}

// All network, dictionary work and local indexing happens outside the UI thread.
class MetadataWorker {
    using json = nlohmann::json;
    using Clock = std::chrono::steady_clock;

    std::filesystem::path root;
    std::mutex mutex;
    std::condition_variable cv;
    std::deque<json> pending;
    std::packaged_task<json()> pendingCoverEdit;
    std::vector<json> completed;
    std::atomic_bool stopping = false;
    std::atomic_bool yieldCover = false;
    bool covering = false;
    bool coverEditRunning = false;
    std::thread worker;

public:
    explicit MetadataWorker(std::filesystem::path p)
        : root(std::move(p)), worker([this] { run(); }) {}

    ~MetadataWorker() {
        {
            std::lock_guard lock(mutex);
            stopping = true;
        }
        cv.notify_all();
        if (worker.joinable()) worker.join();
    }

    std::future<json> enqueue_cover_edit(std::function<json()> edit) {
        std::packaged_task<json()> task([this, edit = std::move(edit)] {
            // Clear the active flag before the packaged task makes its future ready.
            struct EditFinished {
                MetadataWorker& worker;
                ~EditFinished() {
                    std::lock_guard lock(worker.mutex);
                    worker.coverEditRunning = false;
                }
            } finished{*this};
            return edit();
        });
        auto result = task.get_future();
        {
            std::lock_guard lock(mutex);
            if (pendingCoverEdit.valid()) throw std::runtime_error("已有封面正在保存");
            pendingCoverEdit = std::move(task);
        }
        cv.notify_one();
        return result;
    }

    void enqueue(json request) {
        const auto task = task_of(request);
        {
            std::lock_guard lock(mutex);
            if (task == "search" || task == "artist_auto") {
                std::erase_if(pending, [&](const json& job) { return task_of(job) == task; });
            }
            if (task == "covers") {
                const auto existing = find_pending_cover(request);
                if (existing != pending.end()) {
                    // Keep the queue position and complete the newest bridge request.
                    *existing = std::move(request);
                    return;
                }
                pending.push_back(std::move(request));
            } else {
                pending.push_front(std::move(request));
                if (covering) yieldCover = true;
            }
        }
        cv.notify_one();
    }

    std::vector<json> results() {
        std::lock_guard lock(mutex);
        std::vector<json> out;
        out.swap(completed);
        return out;
    }

private:
    static std::string task_of(const json& request) {
        return request.value("task", std::string{});
    }

    std::deque<json>::iterator find_pending_cover(const json& request) {
        const auto fields = request.size() - request.contains("id");
        return std::find_if(pending.begin(), pending.end(), [&](const json& job) {
            if (job.size() - job.contains("id") != fields) return false;
            for (auto field = request.begin(); field != request.end(); ++field) {
                if (field.key() == "id") continue;
                const auto value = job.find(field.key());
                if (value == job.end() || *value != *field) return false;
            }
            return true;
        });
    }

    struct TempRoot {
        const std::filesystem::path& path;

        explicit TempRoot(const std::filesystem::path& root) : path(root) {
            std::lock_guard lock(sweepMutex);
            // The host can start a replacement before joining the previous worker.
            if (activeRoots[path]++ == 0) sweep(path);
        }

        ~TempRoot() {
            std::lock_guard lock(sweepMutex);
            auto active = activeRoots.find(path);
            if (--active->second == 0) {
                sweep(path);
                activeRoots.erase(active);
            }
        }

        TempRoot(const TempRoot&) = delete;
        TempRoot& operator=(const TempRoot&) = delete;

    private:
        inline static std::mutex sweepMutex;
        inline static std::map<std::filesystem::path, std::size_t> activeRoots;

        static void sweep(const std::filesystem::path& root) {
            std::error_code error;
            const std::filesystem::directory_iterator end;
            for (std::filesystem::directory_iterator it(root, error); !error && it != end; it.increment(error)) {
                const auto name = it->path().filename().native();
                if (name.ends_with(L".json") &&
                    (name.starts_with(L"metadata-job") || name.starts_with(L"metadata-result"))) {
                    std::error_code fileError;
                    if (it->is_regular_file(fileError)) std::filesystem::remove(it->path(), fileError);
                }
            }
        }
    };

    struct JobFiles {
        std::filesystem::path input, output;

        explicit JobFiles(const std::filesystem::path& root) {
            do {
                const auto suffix = std::to_wstring(nextSequence.fetch_add(1, std::memory_order_relaxed)) + L".json";
                input = root / (L"metadata-job-" + suffix);
                output = root / (L"metadata-result-" + suffix);
            } while (std::filesystem::exists(input) || std::filesystem::exists(output));
        }

        ~JobFiles() {
            std::error_code error;
            std::filesystem::remove(input, error);
            std::filesystem::remove(output, error);
        }

        JobFiles(const JobFiles&) = delete;
        JobFiles& operator=(const JobFiles&) = delete;

    private:
        // Later worker instances must not reuse names left by an interrupted analyzer.
        inline static std::atomic_uint64_t nextSequence{
            static_cast<std::uint64_t>(Clock::now().time_since_epoch().count())};
    };

    static bool stop_analyzer(HANDLE process) {
        if (!TerminateProcess(process, 1)) return WaitForSingleObject(process, 0) == WAIT_OBJECT_0;
        return WaitForSingleObject(process, 2000) == WAIT_OBJECT_0;
    }

    bool wait_for_analyzer(HANDLE process, bool canYield, const std::function<bool()>& cancel) const {
        const auto deadline = Clock::now() + std::chrono::minutes(4);
        for (;;) {
            const auto status = WaitForSingleObject(process, 40);
            if (status == WAIT_OBJECT_0) return true;
            if (status != WAIT_TIMEOUT) {
                stop_analyzer(process);
                throw std::runtime_error("无法等待搜索工具");
            }
            if (stopping || (cancel && cancel()) || Clock::now() >= deadline) {
                stop_analyzer(process);
                throw std::runtime_error("搜索任务已停止或超时");
            }
            if (canYield && yieldCover) {
                if (!stop_analyzer(process)) throw std::runtime_error("无法停止搜索工具");
                return false;
            }
        }
    }

    static json read_result(const std::filesystem::path& output, DWORD exitCode) {
        constexpr auto invalid = "搜索工具返回结果无效";
        std::ifstream file(output, std::ios::binary);
        if (!file.is_open()) throw std::runtime_error(invalid);
        auto data = json::parse(file, nullptr, false);
        if (file.bad() || !data.is_object() || !data.contains("ok") || !data["ok"].is_boolean()) {
            throw std::runtime_error(invalid);
        }
        if (exitCode != 0 || data["ok"] == false) {
            const auto error = data.find("error");
            if (error != data.end() && error->is_string() && !error->get_ref<const std::string&>().empty()) {
                throw std::runtime_error(error->get_ref<const std::string&>());
            }
            throw std::runtime_error("搜索或联网核验失败");
        }
        auto result = data.find("result");
        if (result == data.end()) throw std::runtime_error(invalid);
        return std::move(*result);
    }

    // An isolated lyric request runs on its own future so transcription never queues
    // ahead of a library query. Share the job-file guard, shutdown and timeout logic.
    MetadataWorker(std::filesystem::path p, std::nullptr_t) : root(std::move(p)) {}
public:
    static json lyric_job(const std::filesystem::path& path, const json& request, const std::function<bool()>& cancel) {
        MetadataWorker runner(path,nullptr);
        TempRoot guard(path);
        json result;
        if(cancel())return json::object();
        runner.run_job(request,false,result,cancel);
        return std::move(result.at("result"));
    }
private:
    bool run_job(const json& request, bool canYield, json& result, const std::function<bool()>& cancel={}) const {
        const auto exe = root / L"runtime" / L"smartshuffle-analyzer" / L"smartshuffle-analyzer.exe";
        if (!std::filesystem::exists(exe)) throw std::runtime_error("本地搜索工具未安装");
        const JobFiles files(root);
        {
            std::ofstream file(files.input, std::ios::binary);
            file << request.dump();
            file.close();
            if (!file) throw std::runtime_error("无法保存搜索请求");
        }
        auto command = L"\"" + exe.wstring() + L"\" --metadata --input \"" + files.input.wstring() +
            L"\" --output \"" + files.output.wstring() + L"\"";
        PROCESS_INFORMATION pi{};
        if (!create_analyzer_process(exe, command, root, pi)) {
            throw std::runtime_error("无法启动搜索工具");
        }
        const std::unique_ptr<void, decltype(&CloseHandle)> process(pi.hProcess, CloseHandle);
        CloseHandle(pi.hThread);
        if (!wait_for_analyzer(process.get(), canYield, cancel)) return false;
        DWORD exitCode = 0;
        if (!GetExitCodeProcess(process.get(), &exitCode)) throw std::runtime_error("无法读取搜索工具退出状态");
        result["result"] = read_result(files.output, exitCode);
        result["ok"] = true;
        return true;
    }

    void run() {
        SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_BELOW_NORMAL);
        const TempRoot tempRoot(root);
        for (;;) {
            json request;
            bool canYield = false;
            std::packaged_task<json()> coverEdit;
            {
                std::unique_lock lock(mutex);
                cv.wait(lock, [this] { return stopping || !pending.empty() || pendingCoverEdit.valid(); });
                if (stopping) return;
                auto next = pending.begin();
                if (pendingCoverEdit.valid()) {
                    // Batches already computed from missing art must finish before invalidation.
                    next = std::find_if(next, pending.end(), [](const json& job) { return task_of(job) == "covers"; });
                    if (next == pending.end()) {
                        coverEditRunning = true;
                        coverEdit = std::move(pendingCoverEdit);
                    }
                }
                if (next != pending.end()) {
                    request = std::move(*next);
                    pending.erase(next);
                    canYield = task_of(request) == "covers";
                    covering = canYield;
                    yieldCover = false;
                }
            }
            if (coverEdit.valid()) {
                coverEdit();
                continue;
            }

            json result = {{"id", request.value("id", std::string{})}, {"task", task_of(request)}, {"pending", false}};
            bool interrupted = false;
            try {
                interrupted = !run_job(request, canYield, result);
            } catch (const std::exception& error) {
                result["ok"] = false;
                result["error"] = error.what();
            }
            {
                std::lock_guard lock(mutex);
                covering = false;
                if (interrupted) {
                    if (!stopping && find_pending_cover(request) == pending.end()) {
                        pending.push_back(std::move(request));
                    }
                } else {
                    completed.push_back(std::move(result));
                }
            }
        }
    }
};
}
