#pragma once
#include <optional>

namespace native_ss::mini_player {
template<class Placement> struct State {
    bool enabled = false;
    bool always_on_top = false;
    std::optional<Placement> original;
    bool original_topmost = false;
};

template<class Placement>
State<Placement> transition(const State<Placement>& current, const Placement& live,
                            bool live_topmost, bool enabled, std::optional<bool> always_on_top) {
    if (!enabled) return {};
    if (!current.enabled) return {true, always_on_top.value_or(false), live, live_topmost};
    auto next = current;
    next.always_on_top = always_on_top.value_or(current.always_on_top);
    return next;
}
}

#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#ifdef _MSC_VER
#pragma comment(lib, "gdi32.lib")
#endif
#include <algorithm>
#include <cstdint>
#include <limits>
#include <system_error>
#include "json.hpp"

namespace native_ss::mini_player {
struct Request { bool enabled; std::optional<bool> pin; };
inline Request parse_request(const nlohmann::json& request) {
    Request result{request.at("enabled").get<bool>(), {}};
    if (request.contains("always_on_top")) result.pin = request.at("always_on_top").get<bool>();
    return result;
}

inline void check_window_call(BOOL success, const char* operation) {
    if (!success) throw std::system_error(GetLastError(), std::system_category(), operation);
}

inline UINT window_dpi(HWND hwnd) {
    using GetDpi = UINT (WINAPI*)(HWND);
    static const auto getDpi = reinterpret_cast<GetDpi>(
        GetProcAddress(GetModuleHandleW(L"user32.dll"), "GetDpiForWindow"));
    if (getDpi) if (auto dpi = getDpi(hwnd)) return dpi;
    HDC dc = GetDC(hwnd);
    if (!dc) return 96;
    const int dpi = GetDeviceCaps(dc, LOGPIXELSX);
    ReleaseDC(hwnd, dc);
    return dpi > 0 ? dpi : 96;
}

namespace detail {
struct CompactBounds { int x, y, width, height; };
struct CompactAxis { int origin, size; };

inline CompactAxis compact_axis(LONG anchor, LONG first, LONG last, int logical_size, UINT dpi) {
    constexpr int base_dpi = 96;
    const auto scaled = (int64_t{logical_size} * (dpi ? dpi : base_dpi) + base_dpi / 2) / base_dpi;
    const auto available = (std::max)(int64_t{0}, int64_t{last} - first);
    const auto size = (std::min)({scaled, available, int64_t{(std::numeric_limits<int>::max)()}});
    const auto origin = std::clamp(int64_t{anchor}, int64_t{first}, first + available - size);
    return {static_cast<int>(origin), static_cast<int>(size)};
}

inline CompactBounds compact_bounds(const RECT& live, const RECT& work, UINT dpi) {
    const auto horizontal = compact_axis(live.left, work.left, work.right, 380, dpi);
    const auto vertical = compact_axis(live.top, work.top, work.bottom, 104, dpi);
    return {horizontal.origin, vertical.origin, horizontal.size, vertical.size};
}
}

// Apply geometry only on entry. Pin changes and restoration preserve the live rectangle.
inline void apply(HWND hwnd, bool compact, bool pin) {
    int x = 0, y = 0, width = 0, height = 0;
    UINT flags = SWP_NOACTIVATE | SWP_NOOWNERZORDER;
    if (compact) {
        if (IsZoomed(hwnd) || IsIconic(hwnd)) {
            WINDOWPLACEMENT normal{sizeof(normal)};
            check_window_call(GetWindowPlacement(hwnd, &normal), "GetWindowPlacement");
            normal.flags = 0;
            normal.showCmd = IsWindowVisible(hwnd) ? SW_SHOWNOACTIVATE : SW_HIDE;
            check_window_call(SetWindowPlacement(hwnd, &normal), "SetWindowPlacement");
        }
        // Measure in screen coordinates after restoring the window and its DPI.
        MONITORINFO monitor{sizeof(monitor)};
        check_window_call(GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &monitor), "GetMonitorInfo");
        RECT live{};
        check_window_call(GetWindowRect(hwnd, &live), "GetWindowRect");
        const auto bounds = detail::compact_bounds(live, monitor.rcWork, window_dpi(hwnd));
        x = bounds.x;
        y = bounds.y;
        width = bounds.width;
        height = bounds.height;
    } else flags |= SWP_NOMOVE | SWP_NOSIZE;
    check_window_call(SetWindowPos(hwnd, pin ? HWND_TOPMOST : HWND_NOTOPMOST, x, y, width, height, flags), "SetWindowPos");
}

class Controller {
    State<WINDOWPLACEMENT> state;
public:
    bool enabled() const { return state.enabled; }
    nlohmann::json snapshot() const {
        return {{"enabled", state.enabled}, {"always_on_top", state.always_on_top}};
    }
    void apply(HWND hwnd, bool enabled, std::optional<bool> pin) {
        if (!state.enabled && !enabled) return;
        WINDOWPLACEMENT live{sizeof(live)};
        check_window_call(GetWindowPlacement(hwnd, &live), "GetWindowPlacement");
        SetLastError(ERROR_SUCCESS);
        auto style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        if (!style && GetLastError()) check_window_call(FALSE, "GetWindowLongPtr");
        const bool pinned = (style & WS_EX_TOPMOST) != 0;
        auto next = transition(state, live, pinned, enabled, pin);
        try {
            if (!enabled) check_window_call(SetWindowPlacement(hwnd, &*state.original), "SetWindowPlacement");
            mini_player::apply(hwnd, enabled && !state.enabled, enabled ? next.always_on_top : state.original_topmost);
        } catch (...) {
            if (!state.enabled && !SetWindowPlacement(hwnd, &live)) state = next; // Keep the original for a retry.
            throw;
        }
        state = next;
    }
};
}
#endif
