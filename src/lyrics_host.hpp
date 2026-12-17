#pragma once
#include <memory>
#include <string_view>
#include "json.hpp"

namespace native_ss {
// Queues ESLyric's own asynchronous search for the current track on the main thread.
bool request_eslyric_search(std::wstring_view title, std::wstring_view artist);

// Construct, update, query, and destroy on foobar2000's main thread.
class LyricsHost {
public:
    LyricsHost();
    ~LyricsHost();
    nlohmann::json update(const nlohmann::json& request);
    nlohmann::json status() const;
    void set_light(bool light);
    LyricsHost(const LyricsHost&) = delete;
    LyricsHost& operator=(const LyricsHost&) = delete;
private:
    class Impl;
    std::unique_ptr<Impl> impl_;
};
}
