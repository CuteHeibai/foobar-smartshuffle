#include "autoplaylist_folder.hpp"

#include <cassert>
#include <cstdint>
#include <cstring>
#include <filesystem>
#include <iostream>
#include <string>
#include <vector>

namespace af = native_ss::autoplaylist_folder;
namespace fs = std::filesystem;

static std::vector<uint8_t> make_folders_blob(const std::vector<std::string>& entries) {
    std::vector<uint8_t> out;
    auto push_u32 = [&](uint32_t v) {
        const size_t at = out.size();
        out.resize(at + 4);
        std::memcpy(out.data() + at, &v, 4);
    };
    push_u32(static_cast<uint32_t>(entries.size()));
    for (const auto& e : entries) {
        push_u32(static_cast<uint32_t>(e.size()));
        out.insert(out.end(), e.begin(), e.end());
    }
    return out;
}

static void test_query_and_display_name() {
    const fs::path p1(L"D:/video/music/Ave Mujica/");
    assert(af::normalize_folder_path(p1).wstring() == L"D:\\video\\music\\Ave Mujica");
    assert(af::folder_display_name(p1) == "Ave Mujica");
    assert(af::build_folder_query(p1) == "%path% HAS \"D:\\video\\music\\Ave Mujica\\\"");

    const fs::path rootDrive(L"D:\\");
    assert(af::normalize_folder_path(rootDrive).wstring() == L"D:\\");
    assert(af::build_folder_query(rootDrive) == "%path% HAS \"D:\\\"");
}

static void test_library_roots_matching() {
    auto blob = make_folders_blob({"file://D:\\video\\music\\", "file://E:\\HiRes"});
    auto roots = af::parse_library_folders_blob(blob);
    assert(roots.size() == 2);
    assert(roots[0].wstring() == L"D:\\video\\music");
    assert(roots[1].wstring() == L"E:\\HiRes");

    // Case-insensitive match and proper boundary check (music vs music2)
    assert(af::is_folder_in_roots(fs::path(L"d:\\VIDEO\\Music\\Ave Mujica"), roots) == true);
    assert(af::is_folder_in_roots(fs::path(L"D:\\video\\music"), roots) == true);
    assert(af::is_folder_in_roots(fs::path(L"D:\\video\\music2\\Ave Mujica"), roots) == false);
    assert(af::is_folder_in_roots(fs::path(L"C:\\Users\\Downloads"), roots) == false);

    // Malformed / truncated blob returns cleanly without crashing
    assert(af::parse_library_folders_blob({}).empty());
    assert(af::parse_library_folders_blob({0xFF, 0xFF, 0xFF, 0x7F}).empty());
}

int main() {
    test_query_and_display_name();
    test_library_roots_matching();
    std::cout << "autoplaylist_folder_tests: ALL PASSED\n";
    return 0;
}
