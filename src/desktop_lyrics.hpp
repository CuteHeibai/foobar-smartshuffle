#pragma once

#include "desktop_lyrics_parser.hpp"
#include <functional>
#include <memory>

namespace native_ss::desktop_lyrics {

// Decode the host-provided front cover on a worker. Zero selects the blue fallback.
uint32_t cover_accent(const void* bytes, size_t length);

struct Callbacks {
    std::function<void(const std::string&)> on_transport;
    std::function<void(const Config&)> on_config_changed;
    std::function<void()> on_close_requested;
};

class DesktopLyricsWindow {
public:
    explicit DesktopLyricsWindow(Callbacks callbacks = {}, HWND anchor = nullptr);
    ~DesktopLyricsWindow();
    DesktopLyricsWindow(const DesktopLyricsWindow&) = delete;
    DesktopLyricsWindow& operator=(const DesktopLyricsWindow&) = delete;

    void apply_config(const Config& config);
    void set_document(LyricsDocument document);
    void set_cover_accent(uint32_t color);
    void set_searching(bool searching);
    void set_playback(bool playing, bool paused, int64_t position_ms, bool discontinuous = false);
    bool has_lyrics() const;
    const LyricsDocument& document() const;
    bool needs_profile_watch() const;
    bool take_state_changed();
    nlohmann::json snapshot() const;
    HWND hwnd() const;
    void shutdown();

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

} // namespace native_ss::desktop_lyrics
