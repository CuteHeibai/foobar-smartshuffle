#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>

#pragma comment(lib, "user32.lib")

#include "metadata_worker.hpp"

#include <iostream>
#include <memory>
#include <semaphore>
#include <string_view>

namespace {
namespace fs = std::filesystem;
using nlohmann::json;
using native_ss::MetadataWorker;
using namespace std::chrono_literals;
using Clock = std::chrono::steady_clock;
using Handle = std::unique_ptr<void, decltype(&CloseHandle)>;

void check(bool condition, const char* message) {
    if (!condition) throw std::runtime_error(message);
}

void write_bytes(const fs::path& path, std::string_view bytes) {
    std::ofstream file(path, std::ios::binary);
    file << bytes;
    file.close();
    check(static_cast<bool>(file), "could not write fixture");
}

fs::path current_exe() {
    std::wstring path(32768, L'\0');
    const auto length = GetModuleFileNameW(nullptr, path.data(), static_cast<DWORD>(path.size()));
    check(length > 0 && length < path.size(), "could not locate test executable");
    path.resize(length);
    return path;
}

struct TestDirectory {
    fs::path path;

    explicit TestDirectory(const wchar_t* name, bool analyzer = true)
        : path(fs::temp_directory_path() /
            (L"metadata worker " + std::to_wstring(GetCurrentProcessId()) + L" " + name)) {
        check(fs::create_directory(path), "could not create fixture directory");
        if (analyzer) {
            const auto runtime = path / L"runtime" / L"smartshuffle-analyzer";
            fs::create_directories(runtime);
            fs::copy_file(current_exe(), runtime / L"smartshuffle-analyzer.exe");
        }
    }

    ~TestDirectory() {
        std::error_code error;
        fs::remove_all(path, error);
    }
};

struct ChildGate {
    std::string name;
    Handle started{nullptr, CloseHandle};
    Handle release{nullptr, CloseHandle};

    explicit ChildGate(const char* label)
        : name("Local\\metadata-worker-test-" + std::to_string(GetCurrentProcessId()) + "-" + label),
          started(CreateEventA(nullptr, TRUE, FALSE, (name + "-started").c_str()), CloseHandle),
          release(CreateEventA(nullptr, TRUE, FALSE, (name + "-release").c_str()), CloseHandle) {
        check(started && release, "could not create child events");
    }

    void wait_started() const {
        check(WaitForSingleObject(started.get(), 3000) == WAIT_OBJECT_0, "child did not start");
    }

    void resume() const {
        check(SetEvent(release.get()) != 0, "could not release child");
    }
};

json request(const char* task, const char* id, const char* mode = "", const ChildGate* gate = nullptr) {
    json job = {{"task", task}, {"id", id}, {"mode", mode}};
    if (gate) job["gate"] = gate->name;
    return job;
}

int run_analyzer_fixture(const fs::path& input, const fs::path& output) {
    json job;
    {
        std::ifstream file(input, std::ios::binary);
        file >> job;
    }
    const auto mode = job.at("mode").get<std::string>();
    if (mode == "missing") return 0;
    if (mode == "empty" || mode == "broken" || mode == "trailing" || mode == "wrong-schema") {
        if (mode == "empty") write_bytes(output, "");
        if (mode == "broken") write_bytes(output, "{");
        if (mode == "trailing") write_bytes(output, R"({"ok":true,"result":{}} trailing)");
        if (mode == "wrong-schema") write_bytes(output, R"({"ok":true})");
        return 0;
    }
    if (mode == "remote-error") {
        write_bytes(output, R"({"ok":false,"error":"fixture error"})");
        return 1;
    }
    if (job.contains("gate")) {
        const auto name = job.at("gate").get<std::string>();
        Handle started(OpenEventA(SYNCHRONIZE | EVENT_MODIFY_STATE, FALSE, (name + "-started").c_str()), CloseHandle);
        Handle release(OpenEventA(SYNCHRONIZE, FALSE, (name + "-release").c_str()), CloseHandle);
        check(started && release, "could not open child events");
        if (mode != "retry" || WaitForSingleObject(started.get(), 0) == WAIT_TIMEOUT) {
            check(SetEvent(started.get()) != 0, "could not signal child start");
            check(WaitForSingleObject(release.get(), 8000) == WAIT_OBJECT_0, "child was not released");
        }
    }
    json response = {{"ok", true}, {"result", {
        {"input", input.filename().string()}, {"output", output.filename().string()}
    }}};
    if (mode == "startup") {
        STARTUPINFOW startup{};
        startup.cb = sizeof(startup);
        GetStartupInfoW(&startup);
        const auto stdInput = GetStdHandle(STD_INPUT_HANDLE);
        const auto stdOutput = GetStdHandle(STD_OUTPUT_HANDLE);
        const auto stdError = GetStdHandle(STD_ERROR_HANDLE);
        char byte = 'x';
        DWORD count = 0;
        response["result"]["hidden"] =
            (startup.dwFlags & STARTF_USESHOWWINDOW) != 0 && startup.wShowWindow == SW_HIDE;
        response["result"]["visible_console"] = IsWindowVisible(GetConsoleWindow()) != FALSE;
        response["result"]["below_normal"] = GetPriorityClass(GetCurrentProcess()) == BELOW_NORMAL_PRIORITY_CLASS;
        response["result"]["nul_stdio"] =
            (startup.dwFlags & STARTF_USESTDHANDLES) != 0 &&
            GetFileType(stdInput) == FILE_TYPE_CHAR && GetFileType(stdOutput) == FILE_TYPE_CHAR &&
            GetFileType(stdError) == FILE_TYPE_CHAR &&
            ReadFile(stdInput, &byte, 1, &count, nullptr) != 0 && count == 0 &&
            WriteFile(stdOutput, &byte, 1, &count, nullptr) != 0 && count == 1 &&
            WriteFile(stdError, &byte, 1, &count, nullptr) != 0 && count == 1;
    }
    write_bytes(output, response.dump());
    return 0;
}

std::vector<json> wait_results(MetadataWorker& worker, size_t count) {
    std::vector<json> results;
    const auto deadline = Clock::now() + 3s;
    while (results.size() < count && Clock::now() < deadline) {
        for (auto& result : worker.results()) results.push_back(std::move(result));
        if (results.size() < count) std::this_thread::sleep_for(1ms);
    }
    check(results.size() == count, "worker returned an unexpected number of results");
    return results;
}

std::vector<std::string> successful_ids(const std::vector<json>& results) {
    std::vector<std::string> ids;
    for (const auto& result : results) {
        check(result.at("ok") == true && result.at("pending") == false, "expected a successful completion");
        ids.push_back(result.at("id").get<std::string>());
    }
    return ids;
}

std::vector<std::string> job_files(const fs::path& root) {
    std::vector<std::string> files;
    for (const auto& entry : fs::directory_iterator(root)) {
        const auto name = entry.path().filename().string();
        if ((name.starts_with("metadata-job") || name.starts_with("metadata-result")) &&
            name.ends_with(".json")) files.push_back(name);
    }
    return files;
}

unsigned long long sequence_of(std::string_view filename, std::string_view prefix) {
    check(filename.starts_with(prefix) && filename.ends_with(".json"), "expected sequenced job filename");
    const auto digits = filename.substr(prefix.size(), filename.size() - prefix.size() - 5);
    check(!digits.empty() && digits.find_first_not_of("0123456789") == std::string_view::npos,
        "job sequence was not numeric");
    return std::stoull(std::string(digits));
}

void wake_and_shutdown() {
    TestDirectory dir(L"idle", false);
    auto worker = std::make_unique<MetadataWorker>(dir.path);
    auto warmup = worker->enqueue_cover_edit([] { return json(nullptr); });
    check(warmup.wait_for(1s) == std::future_status::ready, "worker did not start");
    auto fastest = 100000us;
    for (int i = 0; i < 4; ++i) {
        std::this_thread::sleep_for(1ms);
        const auto before = Clock::now();
        auto result = worker->enqueue_cover_edit([] { return json(Clock::now().time_since_epoch().count()); });
        check(result.wait_for(100ms) == std::future_status::ready, "idle worker did not wake within 100ms");
        const auto elapsed = Clock::duration(result.get().get<Clock::rep>()) - before.time_since_epoch();
        fastest = std::min(fastest, std::chrono::duration_cast<std::chrono::microseconds>(elapsed));
    }
    check(fastest < 20ms, "idle cover edit appears to wait for a polling tick");
    const auto before = Clock::now();
    worker->enqueue(request("search", "wake"));
    const auto result = wait_results(*worker, 1).front();
    check(result.at("id") == "wake" && Clock::now() - before < 100ms, "idle metadata enqueue did not wake promptly");
    std::this_thread::sleep_for(1ms);
    const auto shutdown = Clock::now();
    worker.reset();
    const auto elapsed = Clock::now() - shutdown;
    check(elapsed < 100ms, "idle destructor exceeded 100ms");
    std::cout << "  fastest idle wakeup " << fastest.count() << " us, idle shutdown "
              << std::chrono::duration_cast<std::chrono::microseconds>(elapsed).count() << " us\n";
}

void deduplicate_queued_searches() {
    TestDirectory dir(L"dedup");
    ChildGate gate("dedup");
    MetadataWorker worker(dir.path);
    worker.enqueue(request("other", "block", "block", &gate));
    gate.wait_started();
    worker.enqueue(request("search", "old-search"));
    worker.enqueue(request("artist_auto", "old-artist"));
    worker.enqueue(request("search", "new-search"));
    worker.enqueue(request("artist_auto", "new-artist"));
    worker.enqueue(request("covers", "drained"));
    gate.resume();
    check(successful_ids(wait_results(worker, 4)) ==
        std::vector<std::string>{"block", "new-artist", "new-search", "drained"}, "older queued jobs were not replaced");
    check(job_files(dir.path).empty(), "deduplicated jobs leaked temporary files");
}

void analyzer_starts_hidden_with_nul_stdio() {
    TestDirectory dir(L"hidden startup");
    MetadataWorker worker(dir.path);
    worker.enqueue(request("search", "startup", "startup"));
    const auto completion = wait_results(worker, 1).front();
    check(completion.at("ok") == true, "startup fixture failed");
    const auto& startup = completion.at("result");
    check(startup.at("hidden") == true, "child startup did not request SW_HIDE");
    check(startup.at("nul_stdio") == true, "child standard handles were not redirected to NUL");
    check(startup.at("visible_console") == false, "child had a visible console window");
    check(startup.at("below_normal") == true, "child did not retain below-normal priority");
}

void coalesce_identical_pending_background_jobs() {
    TestDirectory dir(L"background dedup");
    ChildGate gate("background-dedup");
    MetadataWorker worker(dir.path);
    worker.enqueue(request("other", "block", "block", &gate));
    gate.wait_started();

    auto cover = request("covers", "old-cover");
    cover["rows"] = {{{"id", "track-1"}}};
    auto different = request("covers", "different-cover");
    different["rows"] = {{{"id", "track-2"}}};
    worker.enqueue(cover);
    worker.enqueue(different);
    cover["id"] = "new-cover";
    worker.enqueue(cover);
    worker.enqueue(cover);

    auto artist = request("artist_auto", "old-artist");
    artist["name"] = "Artist";
    worker.enqueue(artist);
    artist["id"] = "new-artist";
    worker.enqueue(artist);
    worker.enqueue(artist);
    worker.enqueue(request("covers", "drained"));
    gate.resume();

    check(successful_ids(wait_results(worker, 5)) ==
        std::vector<std::string>{"block", "new-artist", "new-cover", "different-cover", "drained"},
        "identical pending jobs did not coalesce with the newest request ID");
}

bool rejects_second_edit(MetadataWorker& worker) {
    try {
        worker.enqueue_cover_edit([] { return json(false); });
    } catch (const std::runtime_error& error) {
        return std::string_view(error.what()) == "已有封面正在保存";
    }
    return false;
}

void cover_edits_wait_and_reject_overlap() {
    TestDirectory dir(L"cover-edit");
    ChildGate gate("cover-edit");
    std::binary_semaphore editStarted{0}, editRelease{0};
    MetadataWorker worker(dir.path);
    worker.enqueue(request("covers", "first-cover", "block", &gate));
    gate.wait_started();
    worker.enqueue(request("covers", "second-cover"));
    auto first = worker.enqueue_cover_edit([&] {
        editStarted.release();
        check(editRelease.try_acquire_for(3s), "cover edit was not released");
        return json(true);
    });
    check(first.wait_for(0ms) == std::future_status::timeout, "cover edit ran before the active cover");
    check(rejects_second_edit(worker), "second edit must be rejected while the first is queued");
    gate.resume();
    check(editStarted.try_acquire_for(3s), "cover edit did not start after covers drained");
    const auto completed = worker.results();
    auto queued = worker.enqueue_cover_edit([] { return json(2); });
    const bool rejected = rejects_second_edit(worker);
    editRelease.release();
    check(successful_ids(completed) == std::vector<std::string>{"first-cover", "second-cover"},
        "cover edit started before queued covers were complete");
    check(rejected, "third edit must be rejected while a follow-up edit is already queued");
    check(first.wait_for(1s) == std::future_status::ready && first.get() == true, "cover edit failed");
    check(queued.wait_for(1s) == std::future_status::ready && queued.get() == 2, "queued cover edit failed");
}

void interrupted_cover_retries_with_fresh_files() {
    TestDirectory dir(L"yield");
    ChildGate gate("yield");
    MetadataWorker worker(dir.path);
    worker.enqueue(request("covers", "cover", "retry", &gate));
    gate.wait_started();
    const auto firstFiles = job_files(dir.path);
    check(firstFiles.size() == 1, "expected the first cover input file");
    worker.enqueue(request("search", "foreground"));
    const auto results = wait_results(worker, 2);
    check(successful_ids(results) == std::vector<std::string>{"foreground", "cover"},
        "foreground job did not interrupt and retry the cover");
    const auto firstSequence = sequence_of(firstFiles.front(), "metadata-job-");
    const auto foreground = sequence_of(results[0].at("result").at("input").get<std::string>(), "metadata-job-");
    const auto retry = sequence_of(results[1].at("result").at("input").get<std::string>(), "metadata-job-");
    check(firstSequence < foreground && foreground < retry, "attempts did not use fresh monotonic sequences");
    check(sequence_of(results[1].at("result").at("output").get<std::string>(), "metadata-result-") == retry,
        "job and result filenames did not share a sequence");
    check(job_files(dir.path).empty(), "interruption leaked temporary files");
}

void interrupted_cover_coalesces_with_pending_duplicate() {
    TestDirectory dir(L"yield with duplicate");
    ChildGate coverGate("yield-duplicate");
    ChildGate foregroundGate("yield-foreground");
    MetadataWorker worker(dir.path);
    auto cover = request("covers", "old-cover", "retry", &coverGate);
    worker.enqueue(cover);
    coverGate.wait_started();

    cover["id"] = "new-cover";
    worker.enqueue(cover);
    worker.enqueue(request("search", "foreground", "block", &foregroundGate));
    foregroundGate.wait_started();
    auto drained = worker.enqueue_cover_edit([] { return json(true); });
    foregroundGate.resume();
    check(drained.wait_for(3s) == std::future_status::ready && drained.get() == true, "covers did not drain");
    check(successful_ids(worker.results()) == std::vector<std::string>{"foreground", "new-cover"},
        "interrupted cover retried despite an identical pending job");
}

void cleans_stale_files_without_touching_active_jobs() {
    TestDirectory dir(L"stale");
    write_bytes(dir.path / L"metadata-job.json", "old");
    write_bytes(dir.path / L"metadata-result-12.json", "old");
    write_bytes(dir.path / L"metadata-result-keep.txt", "unrelated");
    ChildGate gate("stale");
    auto worker = std::make_unique<MetadataWorker>(dir.path);
    worker->enqueue(request("other", "active", "block", &gate));
    gate.wait_started();
    const auto active = job_files(dir.path);
    check(active.size() == 1, "startup did not remove stale job and result files");
    {
        MetadataWorker replacement(dir.path);
        auto ready = replacement.enqueue_cover_edit([] { return json(nullptr); });
        check(ready.wait_for(1s) == std::future_status::ready, "replacement worker did not start");
    }
    check(job_files(dir.path) == active, "overlapping worker cleanup removed an active job");
    gate.resume();
    check(successful_ids(wait_results(*worker, 1)) == std::vector<std::string>{"active"}, "active job failed");
    check(job_files(dir.path).empty(), "active job leaked temporary files");
    write_bytes(dir.path / L"metadata-job-21.json", "left behind after startup");
    worker.reset();
    check(job_files(dir.path).empty(), "shutdown did not remove stale files");
    check(fs::exists(dir.path / L"metadata-result-keep.txt"), "cleanup removed an unrelated file");
}

void missing_executable_returns_error() {
    TestDirectory dir(L"no analyzer", false);
    MetadataWorker worker(dir.path);
    worker.enqueue(request("search", "missing"));
    const auto result = wait_results(worker, 1).front();
    check(result.at("ok") == false && !result.at("error").get<std::string>().empty(), "missing analyzer error was empty");
    check(job_files(dir.path).empty(), "missing executable leaked temporary files");
}

void invalid_output_returns_readable_error() {
    TestDirectory dir(L"invalid result");
    MetadataWorker worker(dir.path);
    for (const char* mode : {"missing", "empty", "broken", "trailing", "wrong-schema"}) {
        worker.enqueue(request("search", mode, mode));
        const auto result = wait_results(worker, 1).front();
        check(result.at("ok") == false && result.at("error") == "搜索工具返回结果无效", mode);
        check(job_files(dir.path).empty(), "invalid output leaked temporary files");
    }
    worker.enqueue(request("search", "remote-error", "remote-error"));
    const auto failure = wait_results(worker, 1).front();
    check(failure.at("ok") == false && failure.at("error") == "fixture error", "analyzer error was lost");
    check(job_files(dir.path).empty(), "analyzer error leaked temporary files");
}

void active_child_shutdown_is_bounded() {
    TestDirectory dir(L"shutdown");
    ChildGate gate("shutdown");
    auto worker = std::make_unique<MetadataWorker>(dir.path);
    worker->enqueue(request("covers", "shutdown", "block", &gate));
    gate.wait_started();
    const auto before = Clock::now();
    worker.reset();
    const auto elapsed = Clock::now() - before;
    check(elapsed < 2500ms, "active child delayed shutdown beyond the cancellation budget");
    check(job_files(dir.path).empty(), "shutdown leaked temporary files");
    std::cout << "  active child shutdown "
              << std::chrono::duration_cast<std::chrono::milliseconds>(elapsed).count() << " ms\n";
}
}

int wmain(int argc, wchar_t** argv) {
    if (argc == 6 && std::wstring_view(argv[1]) == L"--metadata" &&
        std::wstring_view(argv[2]) == L"--input" && std::wstring_view(argv[4]) == L"--output") {
        try {
            return run_analyzer_fixture(argv[3], argv[5]);
        } catch (const std::exception&) {
            return 2;
        }
    }
    const std::pair<const char*, void(*)()> tests[] = {
        {"idle wakeup and shutdown", wake_and_shutdown},
        {"queued search and artist deduplication", deduplicate_queued_searches},
        {"hidden analyzer startup with NUL stdio", analyzer_starts_hidden_with_nul_stdio},
        {"identical pending background job coalescing", coalesce_identical_pending_background_jobs},
        {"cover edit ordering and exclusivity", cover_edits_wait_and_reject_overlap},
        {"cover interruption and fresh files", interrupted_cover_retries_with_fresh_files},
        {"interrupted cover with a pending duplicate", interrupted_cover_coalesces_with_pending_duplicate},
        {"stale files and overlapping workers", cleans_stale_files_without_touching_active_jobs},
        {"missing executable", missing_executable_returns_error},
        {"invalid analyzer output", invalid_output_returns_readable_error},
        {"bounded active child shutdown", active_child_shutdown_is_bounded}
    };
    int failed = 0;
    for (const auto& [name, test] : tests) {
        try {
            test();
            std::cout << "PASS " << name << '\n';
        } catch (const std::exception& error) {
            ++failed;
            std::cerr << "FAIL " << name << " (" << error.what() << ")\n";
        }
    }
    return failed ? 1 : 0;
}
