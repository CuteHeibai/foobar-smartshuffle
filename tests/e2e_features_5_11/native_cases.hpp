#pragma once

#include <chrono>
#include <cmath>
#include <filesystem>
#include <fstream>
#include <functional>
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>
#include "json.hpp"

namespace e2e {
using json = nlohmann::json;
namespace fs = std::filesystem;

inline void require(bool condition, const char* explanation) {
    if (!condition) throw std::runtime_error(explanation);
}

#define EXPECT(condition) ::e2e::require((condition), #condition)

template<class Action>
void rejects(Action action) {
    try {
        action();
    } catch (const std::exception&) {
        return;
    }
    throw std::runtime_error("operation accepted invalid data");
}

struct Case {
    int tier;
    const char* name;
    std::function<void()> run;
};

inline int run(const std::vector<Case>& cases, int argc, char** argv) {
    if (argc != 2) return 2;
    const std::string tier = argv[1];
    unsigned passed = 0;
    unsigned failed = 0;
    for (const auto& test : cases) {
        if (tier != "All" && tier != std::to_string(test.tier)) continue;
        try {
            test.run();
            std::cout << "PASS " << test.name << '\n';
            ++passed;
        } catch (const std::exception& error) {
            std::cerr << "FAIL " << test.name << " | " << error.what() << '\n';
            ++failed;
        }
    }
    std::cout << "NATIVE SUMMARY " << passed << " passed, " << failed << " failed\n";
    return failed ? 1 : 0;
}

struct FixtureDir {
    fs::path path;

    explicit FixtureDir(std::string_view prefix) {
        const auto nonce = std::chrono::steady_clock::now().time_since_epoch().count();
        path = fs::current_path() / (std::string(prefix) + "-" + std::to_string(nonce));
        require(fs::create_directory(path), "cannot create isolated fixture directory");
    }
    FixtureDir(const FixtureDir&) = delete;
    FixtureDir& operator=(const FixtureDir&) = delete;
    ~FixtureDir() {
        std::error_code error;
        fs::remove_all(path, error);
    }
};

inline void write(const fs::path& path, const std::string& bytes) {
    std::ofstream file(path, std::ios::binary | std::ios::trunc);
    file.write(bytes.data(), bytes.size());
    require(static_cast<bool>(file), "cannot write fixture file");
}

inline std::string read(const fs::path& path) {
    std::ifstream file(path, std::ios::binary);
    require(static_cast<bool>(file), "cannot read fixture file");
    return { std::istreambuf_iterator<char>(file), std::istreambuf_iterator<char>() };
}
}
