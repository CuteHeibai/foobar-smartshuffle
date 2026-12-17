#include "async_writer.hpp"

#include <chrono>
#include <future>
#include <iostream>
#include <latch>
#include <semaphore>
#include <system_error>

namespace {
namespace fs = std::filesystem;
using native_ss::io::AsyncWriter;
using native_ss::io::write_atomic_bytes;
using namespace std::chrono_literals;

void check(bool condition, const char* message) {
    if (!condition) throw std::runtime_error(message);
}

std::string read(const fs::path& path) {
    std::ifstream file(path, std::ios::binary);
    check(file.is_open(), "Expected output file is missing");
    return {std::istreambuf_iterator<char>(file), {}};
}

struct TestDirectory {
    fs::path path = fs::temp_directory_path() /
        (L"async-writer-tests-" + std::to_wstring(GetCurrentProcessId()));

    TestDirectory() { check(fs::create_directory(path), "Could not create test directory"); }
    ~TestDirectory() {
        std::error_code error;
        fs::remove_all(path, error);
    }
};

struct WriteGate {
    std::binary_semaphore started{0}, resume{0};

    void block() {
        started.release();
        check(resume.try_acquire_for(5s), "Timed out waiting to release a test write");
    }

    void wait() { check(started.try_acquire_for(5s), "The test write did not start"); }
    void release() { resume.release(); }
};

void burst_coalescing(const fs::path& root) {
    const auto path = root / L"burst.json";
    WriteGate first;
    AsyncWriter writer([&](const fs::path& target, const std::string& bytes) {
        if (bytes == "update 1") first.block();
        write_atomic_bytes(target, bytes);
    });
    writer.enqueue(path, "update 1");
    first.wait();
    for (int update = 2; update <= 50; ++update)
        writer.enqueue(path, "update " + std::to_string(update));
    const auto pending = writer.pending_count();
    first.release();
    writer.flush(path);
    check(pending == 2, "Expected one in-flight write and one coalesced update");
    check(read(path) == "update 50", "Burst must preserve the latest update");
    check(writer.writes_completed() < 50, "Burst must coalesce disk writes");
}

void multi_path_durability(const fs::path& root) {
    AsyncWriter writer;
    const auto first = root / L"first.json", second = root / L"second.json", third = root / L"third.json";
    writer.enqueue(first, "first\r\n");
    writer.enqueue(second, std::string("second\0value", 12));
    writer.enqueue(third, "");
    writer.flush_all();
    check(read(first) == "first\r\n", "First file does not match");
    check(read(second) == std::string("second\0value", 12), "Second file does not match");
    check(read(third).empty(), "Third file must be empty");
    check(writer.pending_count() == 0 && writer.writes_completed() == 3, "All writes must finish");
    for (const auto& file : fs::directory_iterator(root))
        check(file.path().extension() != L".tmp", "Temporary file leaked");
}

void in_flight_barrier(const fs::path& root) {
    const auto path = root / L"barrier.json";
    WriteGate oldWrite, newWrite;
    AsyncWriter writer([&](const fs::path& target, const std::string& bytes) {
        (bytes == "old" ? oldWrite : newWrite).block();
        write_atomic_bytes(target, bytes);
    });
    writer.enqueue(path, "old");
    oldWrite.wait();
    writer.enqueue(path, "new");
    oldWrite.release();
    newWrite.wait();
    const auto stillOld = read(path);
    std::latch flushing(1);
    auto flushed = std::async(std::launch::async, [&] {
        flushing.count_down();
        writer.flush(path);
        return read(path);
    });
    flushing.wait();
    const auto beforeRelease = flushed.wait_for(50ms);
    newWrite.release();
    check(stillOld == "old", "Old generation must finish before the next write");
    check(beforeRelease == std::future_status::timeout, "Flush returned while the new generation was in flight");
    check(flushed.get() == "new", "Flush must wait until the new value is on disk");
}

void error_and_recovery(const fs::path& root) {
    AsyncWriter writer;
    const auto parent = root / L"missing";
    const auto path = parent / L"recover.json";
    writer.enqueue(path, "cannot commit yet");
    writer.flush(path);
    check(!writer.last_error(path).empty(), "Expected a write error for missing parent");

    fs::create_directory(parent);
    writer.enqueue(path, "recovered");
    writer.flush(path);
    check(writer.last_error(path).empty(), "Successful write must clear its previous error");
    check(read(path) == "recovered", "Recovery must commit the new payload");

    const auto blocked = root / L"existing-directory";
    fs::create_directory(blocked);
    writer.enqueue(blocked, "cannot replace a directory");
    writer.flush(blocked);
    check(writer.last_error(blocked).find("Win32 ") != std::string::npos, "Commit error must include Win32 code");
    check(!fs::exists(root / L"existing-directory.tmp"), "Failed commit must clean up its temp file");
    writer.clear_error(blocked);
    check(writer.last_error(blocked).empty(), "Explicit clear must remove the write error");
}

void destructor_drain(const fs::path& root) {
    const auto path = root / L"destructor.json";
    {
        AsyncWriter writer;
        writer.enqueue(path, "committed at shutdown");
    }
    check(read(path) == "committed at shutdown", "Destructor must drain queued writes");
}

void transient_reader(const fs::path& dir) {
    const auto path=dir/L"state.json";
    write_atomic_bytes(path,"old",false);
    HANDLE reader=CreateFileW(path.c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,0,nullptr);
    check(reader!=INVALID_HANDLE_VALUE,"Could not lock snapshot");
    AsyncWriter writer;
    writer.enqueue(path,"reply",false);
    std::this_thread::sleep_for(24ms);
    CloseHandle(reader);
    writer.flush(path);
    check(read(path)=="reply","Lost reply while a theme reader held state.json");
}

void non_writethrough_commit(const fs::path& root) {
    const auto direct = root / L"state-direct.json";
    write_atomic_bytes(direct, "{\"ok\":true}", false);
    check(read(direct) == "{\"ok\":true}", "Non-writethrough atomic write must commit bytes");

    const auto asyncPath = root / L"state-async.json";
    AsyncWriter writer;
    writer.enqueue(asyncPath, "{\"rev\":1}", false);
    writer.enqueue(asyncPath, "{\"rev\":2}", false);
    writer.flush(asyncPath);
    check(writer.last_error(asyncPath).empty(), "Non-writethrough async write must succeed");
    check(read(asyncPath) == "{\"rev\":2}", "Non-writethrough async write must commit latest state");

    const auto lazyPath = root / L"lazy-store.json";
    int calls = 0;
    WriteGate gate;
    AsyncWriter lazyWriter([&](const fs::path& target, const std::string& bytes) {
        if (bytes == "first") gate.block();
        write_atomic_bytes(target, bytes, true);
    });
    lazyWriter.enqueue_lazy(lazyPath, [&] { ++calls; return std::string("first"); });
    gate.wait();
    lazyWriter.enqueue_lazy(lazyPath, [&] { ++calls; return std::string("dropped"); });
    lazyWriter.enqueue_lazy(lazyPath, [&] { ++calls; return std::string("final"); });
    gate.release();
    lazyWriter.flush(lazyPath);
    check(calls == 2, "Superseded lazy producer must be dropped without running");
    check(read(lazyPath) == "final", "Lazy producer must commit latest payload");
}
}

int main() {
    try {
        const TestDirectory directory;
        const struct { const char* name; void (*run)(const fs::path&); } tests[] = {
            {"burst coalescing", burst_coalescing},
            {"multi-path durability", multi_path_durability},
            {"in-flight barrier", in_flight_barrier},
            {"error capture and recovery", error_and_recovery},
            {"destructor drain", destructor_drain},
            {"transient reader", transient_reader},
            {"non-writethrough commit", non_writethrough_commit},
        };
        for (const auto& test : tests) {
            test.run(directory.path);
            std::cout << "PASS " << test.name << '\n';
        }
        std::cout << "7/7 async writer tests passed\n";
    } catch (const std::exception& error) {
        std::cerr << "FAIL " << error.what() << '\n';
        return 1;
    }
}
