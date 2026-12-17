#pragma once

#include <windows.h>
#include <condition_variable>
#include <cstdint>
#include <deque>
#include <filesystem>
#include <fstream>
#include <functional>
#include <map>
#include <mutex>
#include <optional>
#include <stdexcept>
#include <string>
#include <thread>
#include <utility>

namespace native_ss::io {
inline void write_atomic_bytes(const std::filesystem::path& path, const std::string& bytes, bool writeThrough = true, bool retrySharing = false) {
    auto tmp = path;
    tmp += L".tmp";
    const auto utf8_path = [](const std::filesystem::path& p) {
        const auto utf8 = p.u8string();
        return std::string(utf8.begin(), utf8.end());
    };
    try {
        std::ofstream file(tmp, std::ios::binary | std::ios::trunc);
        file.write(bytes.data(), static_cast<std::streamsize>(bytes.size()));
        file.close();
        if (!file) throw std::runtime_error("无法写入随机偏好状态 " + utf8_path(tmp));
        const DWORD flags = MOVEFILE_REPLACE_EXISTING | (writeThrough ? MOVEFILE_WRITE_THROUGH : 0);
        for(unsigned attempt=0;!MoveFileExW(tmp.c_str(),path.c_str(),flags);++attempt){
            const auto code=GetLastError();
            if(retrySharing && attempt<5 &&
               (code==ERROR_ACCESS_DENIED||code==ERROR_SHARING_VIOLATION||code==ERROR_LOCK_VIOLATION)){
                Sleep(4u<<attempt);
                continue;
            }
            throw std::runtime_error("无法提交随机偏好状态 " + utf8_path(path) +
                " (Win32 " + std::to_string(code) + ")");
        }
    } catch (...) {
        DeleteFileW(tmp.c_str());
        throw;
    }
}

class AsyncWriter {
public:
    using Write = std::function<void(const std::filesystem::path&, const std::string&)>;

    explicit AsyncWriter(Write write = {})
        : write_(std::move(write)), worker_([this] { run(); }) {}

    ~AsyncWriter() {
        {
            std::lock_guard lock(mutex_);
            stopping_ = true;
        }
        workReady_.notify_one();
        worker_.join();
    }

    void enqueue(const std::filesystem::path& path, std::string payload, bool writeThrough = true) {
        {
            std::lock_guard lock(mutex_);
            const auto entry = paths_.try_emplace(path).first;
            auto& state = entry->second;
            if (!state.queued && !state.producer) ready_.push_back(entry);
            state.producer = {};
            state.queued = std::move(payload);
            state.writeThrough = writeThrough;
            ++state.generation;
        }
        workReady_.notify_one();
    }

    // Serializes on the background worker thread; superseded producers are dropped without running.
    void enqueue_lazy(const std::filesystem::path& path, std::function<std::string()> producer, bool writeThrough = true) {
        {
            std::lock_guard lock(mutex_);
            const auto entry = paths_.try_emplace(path).first;
            auto& state = entry->second;
            if (!state.queued && !state.producer) ready_.push_back(entry);
            state.queued.reset();
            state.producer = std::move(producer);
            state.writeThrough = writeThrough;
            ++state.generation;
        }
        workReady_.notify_one();
    }

    // A coalesced write settles every generation it supersedes, including on failure.
    void flush(const std::filesystem::path& path) {
        std::unique_lock lock(mutex_);
        const auto entry = paths_.find(path);
        if (entry == paths_.end()) return;
        const auto& state = entry->second;
        const auto generation = state.generation;
        writeFinished_.wait(lock, [&] { return state.finished >= generation; });
    }

    void flush_all() {
        std::unique_lock lock(mutex_);
        writeFinished_.wait(lock, [&] { return ready_.empty() && !writing_; });
    }

    std::size_t pending_count() const {
        std::lock_guard lock(mutex_);
        return ready_.size() + std::size_t(writing_);
    }

    // Counts successful commits.
    uint64_t writes_completed() const {
        std::lock_guard lock(mutex_);
        return writesCompleted_;
    }

    std::string last_error(const std::filesystem::path& path) const {
        std::lock_guard lock(mutex_);
        const auto entry = paths_.find(path);
        return entry == paths_.end() ? std::string{} : entry->second.error;
    }

    void clear_error(const std::filesystem::path& path) {
        std::lock_guard lock(mutex_);
        const auto entry = paths_.find(path);
        if (entry != paths_.end()) entry->second.error.clear();
    }

private:
    struct PathState {
        uint64_t generation = 0, finished = 0;
        std::optional<std::string> queued;
        std::function<std::string()> producer;
        bool writeThrough = true;
        std::string error;
    };
    using Paths = std::map<std::filesystem::path, PathState>;

    void run() {
        SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_BELOW_NORMAL);
        std::unique_lock lock(mutex_);
        for (;;) {
            workReady_.wait(lock, [&] { return stopping_ || !ready_.empty(); });
            if (ready_.empty()) return;

            auto& [path, state] = *ready_.front();
            ready_.pop_front();
            std::optional<std::string> payload = std::move(state.queued);
            auto producer = std::move(state.producer);
            const bool writeThrough = state.writeThrough;
            state.queued.reset();
            state.producer = {};
            const auto generation = state.generation;
            writing_ = true;
            lock.unlock();

            std::string error;
            try {
                const std::string bytes = producer ? producer() : std::move(*payload);
                if (write_) write_(path, bytes);
                else write_atomic_bytes(path, bytes, writeThrough, !writeThrough);
            }
            catch (const std::exception& e) { error = e.what(); }
            catch (...) { error = "后台文件写入失败"; }

            lock.lock();
            if (error.empty()) ++writesCompleted_;
            state.error = std::move(error);
            state.finished = generation;
            writing_ = false;
            writeFinished_.notify_all();
        }
    }

    Write write_;
    mutable std::mutex mutex_;
    std::condition_variable workReady_, writeFinished_;
    Paths paths_;
    std::deque<Paths::iterator> ready_;
    bool stopping_ = false, writing_ = false;
    uint64_t writesCompleted_ = 0;
    std::thread worker_;
};
}
