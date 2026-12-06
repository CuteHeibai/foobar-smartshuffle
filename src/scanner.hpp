#pragma once
#include <foobar2000/SDK/foobar2000.h>
#include <filesystem>
#include <deque>
#include <mutex>
#include <thread>
#include <condition_variable>
#include <set>
#include <unordered_set>
#include "json.hpp"

namespace native_ss {
struct ScanJob { std::string id, fingerprint; metadb_handle_ptr handle; };
struct ScanResult { std::string id,fingerprint,error; std::vector<double> features; };
class Scanner {
public:
    explicit Scanner(std::filesystem::path root);
    ~Scanner();
    void enqueue(ScanJob job, bool priority=false);
    void pause(bool value);
    std::vector<ScanResult> results();
    size_t pending();
    std::string current();
    // Cancel outstanding work and leave completed results available to drain.
    void stop();
private:
    void run(size_t workerIndex);
    ScanResult analyze(const ScanJob&, size_t workerIndex, abort_callback& abort);
    std::filesystem::path root;
    std::mutex mutex;
    std::condition_variable cv;
    std::deque<ScanJob> jobs;
    std::vector<ScanResult> finished;
    std::unordered_set<std::string> activeFingerprints, queuedFingerprints, finishedFingerprints;
    bool stopping=false,paused=false;
    pfc::event stopEvent;
    std::vector<std::thread> workers;
};
}
