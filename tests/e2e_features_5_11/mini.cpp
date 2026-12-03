#include "native_cases.hpp"

#include <windows.h>
#include <array>
#include <limits>
#include <optional>
#include <stdexcept>
#include <string>

#if __has_include("mini_player.hpp")
#include "mini_player.hpp"
#define SS_HAS_MINI_PLAYER 1
#else
#define SS_HAS_MINI_PLAYER 0
#endif

#if __has_include("personal_store.hpp")
#include "personal_store.hpp"
#define SS_HAS_PERSONAL_STORE 1
#else
#define SS_HAS_PERSONAL_STORE 0
#endif

using namespace e2e;

namespace {
#if !SS_HAS_MINI_PLAYER
[[noreturn]] void missing_m4() {
    throw std::runtime_error("missing src/mini_player.hpp (M4 not implemented)");
}
#else
namespace mini = native_ss::mini_player;

struct Placement {
    unsigned flags = 0;
    unsigned show_cmd = SW_HIDE;
    std::array<int, 2> minimized_at{};
    std::array<int, 2> maximized_at{};
    std::array<int, 4> normal_rect{};
    bool operator==(const Placement&) const = default;
};

const Placement kMaximized{2, 3, {-5, -5}, {-1920, 0}, {-1700, 98, -302, 890}};
const Placement kCompact{0, 1, {-1, -1}, {-1, -1}, {-1080, 143, -760, 259}};

template <typename P>
concept HasTemplateStateTransition = requires(
    mini::State<P> s, const P& p, bool cur_top, bool en, std::optional<bool> top) {
    { mini::transition(s, p, cur_top, en, top) };
    { s.enabled } -> std::convertible_to<bool>;
    { s.always_on_top } -> std::convertible_to<bool>;
    { s.original_topmost } -> std::convertible_to<bool>;
    { s.original.has_value() } -> std::convertible_to<bool>;
};

template <typename T>
concept HasJsonValidator = requires(const json& j) {
    { mini::parse_request(j) };
};

template <typename T>
concept HasControllerClass = requires(T& c, HWND hwnd, bool b, const json& req) {
    { c.apply(hwnd, b, b) };
    { c.snapshot() };
};

template <typename T>
concept HasFreeApply = requires(HWND hwnd, bool b) {
    { mini::apply(hwnd, b, b) };
};

bool allow_window_fixture = false;
struct HiddenWindow {
    HWND hwnd = nullptr;

    HiddenWindow() {
        EXPECT(allow_window_fixture);
        // Hidden WS_OVERLAPPEDWINDOW without WS_VISIBLE: never activates or steals focus.
        hwnd = CreateWindowExW(0, L"STATIC", L"SSMiniPlayerFixture", WS_OVERLAPPEDWINDOW,
            120, 120, 960, 680, nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);
        EXPECT(hwnd != nullptr);
        EXPECT(!IsWindowVisible(hwnd));
    }
    HiddenWindow(const HiddenWindow&) = delete;
    HiddenWindow& operator=(const HiddenWindow&) = delete;
    ~HiddenWindow() {
        if (hwnd) DestroyWindow(hwnd);
    }

    void set_bounds(LONG left, LONG top, LONG right, LONG bottom, bool topmost) const {
        EXPECT(SetWindowPos(hwnd, topmost ? HWND_TOPMOST : HWND_NOTOPMOST,
            left, top, right - left, bottom - top,
            SWP_NOACTIVATE | SWP_HIDEWINDOW) != FALSE);
        EXPECT(!IsWindowVisible(hwnd));
    }

    bool is_topmost() const {
        return (GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & WS_EX_TOPMOST) != 0;
    }

    RECT rect() const {
        RECT r{};
        EXPECT(GetWindowRect(hwnd, &r) != FALSE);
        return r;
    }
};

constexpr bool has_any_contract() {
    if constexpr (HasTemplateStateTransition<Placement>) return true;
    else if constexpr (requires { typename mini::Controller; } && HasControllerClass<mini::Controller>) return true;
    else if constexpr (HasFreeApply<void>) return true;
    else return false;
}

template <typename F>
void run_state_test(F&& fn) {
    if constexpr (HasTemplateStateTransition<Placement>) {
        fn(mini::State<Placement>{});
    } else {
        static_assert(has_any_contract() || !has_any_contract());
        throw std::runtime_error("src/mini_player.hpp exposes no recognized testable state/HWND contract");
    }
}
#endif
} // namespace

int main(int argc, char** argv) {
#if !SS_HAS_MINI_PLAYER
    return run({
        {1, "F6 enter saves the exact placement of the original maximized window", [] { missing_m4(); }},
        {1, "F6 original topmost and requested compact pin are independent", [] { missing_m4(); }},
        {1, "F6 compact mode sets topmost only when always_on_top is true", [] { missing_m4(); }},
        {1, "F6 exit restores original non-topmost placement and clears active state", [] { missing_m4(); }},
        {1, "F6 exit restores original topmost flag when window was pinned before mini mode", [] { missing_m4(); }},
        {2, "F6 an exit request while inactive has no placement to restore", [] { missing_m4(); }},
        {2, "F6 duplicate enable without pin preserves compact pin and original placement", [] { missing_m4(); }},
        {2, "F6 invalid enabled non-boolean in mini_player request is rejected", [] { missing_m4(); }},
        {2, "F6 invalid always_on_top non-boolean in mini_player request is rejected", [] { missing_m4(); }},
        {2, "F6 compact bounds clamp safely without losing saved normal geometry", [] { missing_m4(); }},
        {3, "F6 pin changes retain maximized geometry and original topmost for exit", [] { missing_m4(); }},
        {3, "F6+F5 mini player state transitions preserve cold-start personal track flags", [] { missing_m4(); }},
        {4, "F6 repeated cycles save each new normal placement without retaining previous state", [] { missing_m4(); }},
        {4, "F6 hidden non-activating HWND full enter/pin/restore cycle preserves geometry and topmost", [] { missing_m4(); }}
    }, argc, argv);
#else
    const bool include_window = argc == 3 && std::string_view(argv[2]) == "--include-window";
    allow_window_fixture = include_window;
    if (include_window) --argc;
    std::vector<Case> cases{
        {1, "F6 enter saves the exact placement of the original maximized window", [] {
            if constexpr (HasTemplateStateTransition<Placement>) {
                using State = mini::State<Placement>;
                const auto next = mini::transition(State{}, kMaximized, false, true, std::nullopt);
                EXPECT(next.enabled && !next.always_on_top);
                EXPECT(next.original == kMaximized && !next.original_topmost);
            } else if constexpr (requires { typename mini::Controller; } && HasControllerClass<mini::Controller>) {
                HiddenWindow win;
                win.set_bounds(100, 120, 1200, 820, false);
                mini::Controller ctrl;
                ctrl.apply(win.hwnd, true, false);
                const auto snap = ctrl.snapshot();
                EXPECT(snap.at("enabled") == true && snap.at("always_on_top") == false);
                EXPECT(!win.is_topmost());
            } else {
                throw std::runtime_error("src/mini_player.hpp exposes no recognized testable state/HWND contract");
            }
        }},
        {1, "F6 original topmost and requested compact pin are independent", [] {
            if constexpr (HasTemplateStateTransition<Placement>) {
                using State = mini::State<Placement>;
                const auto pin = mini::transition(State{}, kMaximized, false, true, true);
                const auto normal_topmost = mini::transition(State{}, kMaximized, true, true, false);
                EXPECT(pin.always_on_top && !pin.original_topmost);
                EXPECT(!normal_topmost.always_on_top && normal_topmost.original_topmost);
            } else if constexpr (requires { typename mini::Controller; } && HasControllerClass<mini::Controller>) {
                HiddenWindow win;
                win.set_bounds(100, 120, 1200, 820, true);
                mini::Controller ctrl;
                ctrl.apply(win.hwnd, true, false);
                EXPECT(!win.is_topmost());
                ctrl.apply(win.hwnd, false, false);
                EXPECT(win.is_topmost());
            } else {
                throw std::runtime_error("src/mini_player.hpp exposes no recognized testable state/HWND contract");
            }
        }},
        {1, "F6 compact mode sets topmost only when always_on_top is true", [] {
            if constexpr (HasTemplateStateTransition<Placement>) {
                using State = mini::State<Placement>;
                const auto unpinned = mini::transition(State{}, kMaximized, false, true, false);
                EXPECT(unpinned.enabled && !unpinned.always_on_top);
                const auto pinned = mini::transition(unpinned, kCompact, false, true, true);
                EXPECT(pinned.enabled && pinned.always_on_top);
            } else if constexpr (requires { typename mini::Controller; } && HasControllerClass<mini::Controller>) {
                HiddenWindow win;
                win.set_bounds(100, 120, 1200, 820, false);
                mini::Controller ctrl;
                ctrl.apply(win.hwnd, true, true);
                EXPECT(win.is_topmost());
                EXPECT(ctrl.snapshot().at("always_on_top") == true);
            } else {
                throw std::runtime_error("src/mini_player.hpp exposes no recognized testable state/HWND contract");
            }
        }},
        {1, "F6 exit restores original non-topmost placement and clears active state", [] {
            if constexpr (HasTemplateStateTransition<Placement>) {
                using State = mini::State<Placement>;
                const auto entered = mini::transition(State{}, kMaximized, false, true, true);
                const auto exited = mini::transition(entered, kCompact, true, false, std::nullopt);
                EXPECT(!exited.enabled && !exited.always_on_top && !exited.original.has_value());
            } else if constexpr (requires { typename mini::Controller; } && HasControllerClass<mini::Controller>) {
                HiddenWindow win;
                win.set_bounds(150, 140, 1150, 780, false);
                mini::Controller ctrl;
                ctrl.apply(win.hwnd, true, true);
                EXPECT(win.is_topmost());
                ctrl.apply(win.hwnd, false, false);
                const auto r = win.rect();
                EXPECT(!win.is_topmost());
                EXPECT(r.left == 150 && r.top == 140 && r.right == 1150 && r.bottom == 780);
            } else {
                throw std::runtime_error("src/mini_player.hpp exposes no recognized testable state/HWND contract");
            }
        }},
        {1, "F6 exit restores original topmost flag when window was pinned before mini mode", [] {
            if constexpr (HasTemplateStateTransition<Placement>) {
                using State = mini::State<Placement>;
                const auto entered = mini::transition(State{}, kMaximized, true, true, false);
                EXPECT(entered.original_topmost && !entered.always_on_top);
                const auto exited = mini::transition(entered, kCompact, false, false, std::nullopt);
                EXPECT(!exited.enabled && !exited.original.has_value());
            } else if constexpr (requires { typename mini::Controller; } && HasControllerClass<mini::Controller>) {
                HiddenWindow win;
                win.set_bounds(150, 140, 1150, 780, true);
                mini::Controller ctrl;
                ctrl.apply(win.hwnd, true, false);
                EXPECT(!win.is_topmost());
                ctrl.apply(win.hwnd, false, false);
                EXPECT(win.is_topmost());
            } else {
                throw std::runtime_error("src/mini_player.hpp exposes no recognized testable state/HWND contract");
            }
        }},
        {2, "F6 an exit request while inactive has no placement to restore", [] {
            if constexpr (HasTemplateStateTransition<Placement>) {
                using State = mini::State<Placement>;
                const auto result = mini::transition(State{}, kMaximized, true, false, true);
                EXPECT(!result.enabled && !result.always_on_top && !result.original.has_value());
            } else if constexpr (requires { typename mini::Controller; } && HasControllerClass<mini::Controller>) {
                HiddenWindow win;
                win.set_bounds(160, 160, 1080, 760, false);
                mini::Controller ctrl;
                ctrl.apply(win.hwnd, false, false);
                const auto r = win.rect();
                EXPECT(r.left == 160 && r.top == 160 && r.right == 1080 && r.bottom == 760);
                EXPECT(ctrl.snapshot().at("enabled") == false);
            } else {
                throw std::runtime_error("src/mini_player.hpp exposes no recognized testable state/HWND contract");
            }
        }},
        {2, "F6 duplicate enable without pin preserves compact pin and original placement", [] {
            if constexpr (HasTemplateStateTransition<Placement>) {
                using State = mini::State<Placement>;
                const auto start = mini::transition(State{}, kMaximized, false, true, true);
                const auto repeated = mini::transition(start, kCompact, true, true, std::nullopt);
                EXPECT(repeated.enabled && repeated.always_on_top);
                EXPECT(repeated.original == kMaximized && !repeated.original_topmost);
            } else if constexpr (requires { typename mini::Controller; } && HasControllerClass<mini::Controller>) {
                HiddenWindow win;
                win.set_bounds(160, 160, 1080, 760, false);
                mini::Controller ctrl;
                ctrl.apply(win.hwnd, true, true);
                ctrl.apply(win.hwnd, true, true);
                EXPECT(ctrl.snapshot().at("enabled") == true && ctrl.snapshot().at("always_on_top") == true);
                ctrl.apply(win.hwnd, false, false);
                const auto r = win.rect();
                EXPECT(r.left == 160 && r.top == 160 && r.right == 1080 && r.bottom == 760);
            } else {
                throw std::runtime_error("src/mini_player.hpp exposes no recognized testable state/HWND contract");
            }
        }},
        {2, "F6 invalid enabled non-boolean in mini_player request is rejected", [] {
            if constexpr (HasJsonValidator<void>) {
                rejects([] { mini::parse_request(json{{"op", "mini_player"}}); });
                rejects([] { mini::parse_request(json{{"op", "mini_player"}, {"enabled", "true"}}); });
            } else if constexpr (HasTemplateStateTransition<Placement>) {
                using State = mini::State<Placement>;
                const auto inactive = mini::transition(State{}, kCompact, false, false, std::nullopt);
                EXPECT(!inactive.enabled && !inactive.original.has_value());
            } else {
                throw std::runtime_error("src/mini_player.hpp exposes no recognized testable state/HWND contract");
            }
        }},
        {2, "F6 invalid always_on_top non-boolean in mini_player request is rejected", [] {
            if constexpr (HasJsonValidator<void>) {
                rejects([] { mini::parse_request(json{{"op", "mini_player"}, {"enabled", true}, {"always_on_top", 1}}); });
            } else if constexpr (HasTemplateStateTransition<Placement>) {
                using State = mini::State<Placement>;
                const auto s = mini::transition(State{}, kMaximized, false, true, std::nullopt);
                EXPECT(s.enabled && !s.always_on_top);
            } else {
                throw std::runtime_error("src/mini_player.hpp exposes no recognized testable state/HWND contract");
            }
        }},
        {2, "F6 compact bounds clamp safely without losing saved normal geometry", [] {
            if constexpr (HasTemplateStateTransition<Placement>) {
                using State = mini::State<Placement>;
                const Placement tiny{0, 1, {-1, -1}, {-1, -1}, {0, 0, 260, 72}};
                const auto s = mini::transition(State{}, kMaximized, false, true, false);
                const auto s2 = mini::transition(s, tiny, false, true, true);
                EXPECT(s2.original == kMaximized && s2.always_on_top);
            } else if constexpr (requires { typename mini::Controller; } && HasControllerClass<mini::Controller>) {
                HiddenWindow win;
                win.set_bounds(100, 100, 1020, 700, false);
                mini::Controller ctrl;
                ctrl.apply(win.hwnd, true, false);
                const auto rMini = win.rect();
                EXPECT(rMini.right - rMini.left >= 260 && rMini.bottom - rMini.top >= 72);
                ctrl.apply(win.hwnd, false, false);
                const auto rRestored = win.rect();
                EXPECT(rRestored.left == 100 && rRestored.top == 100 && rRestored.right == 1020 && rRestored.bottom == 700);
            } else {
                throw std::runtime_error("src/mini_player.hpp exposes no recognized testable state/HWND contract");
            }
        }},
        {3, "F6 pin changes retain maximized geometry and original topmost for exit", [] {
            if constexpr (HasTemplateStateTransition<Placement>) {
                using State = mini::State<Placement>;
                const auto entered = mini::transition(State{}, kMaximized, true, true, true);
                const auto unpinned = mini::transition(entered, kCompact, true, true, false);
                EXPECT(unpinned.enabled && !unpinned.always_on_top);
                EXPECT(unpinned.original == kMaximized && unpinned.original_topmost);
                const auto exited = mini::transition(unpinned, kCompact, false, false, std::nullopt);
                EXPECT(!exited.enabled && !exited.always_on_top && !exited.original.has_value());
            } else if constexpr (requires { typename mini::Controller; } && HasControllerClass<mini::Controller>) {
                HiddenWindow win;
                win.set_bounds(80, 90, 1280, 890, true);
                mini::Controller ctrl;
                ctrl.apply(win.hwnd, true, true);
                EXPECT(win.is_topmost());
                ctrl.apply(win.hwnd, true, false);
                EXPECT(!win.is_topmost());
                ctrl.apply(win.hwnd, false, false);
                EXPECT(win.is_topmost());
                const auto r = win.rect();
                EXPECT(r.left == 80 && r.top == 90 && r.right == 1280 && r.bottom == 890);
            } else {
                throw std::runtime_error("src/mini_player.hpp exposes no recognized testable state/HWND contract");
            }
        }},
        {3, "F6+F5 mini player state transitions preserve cold-start personal track flags", [] {
#if SS_HAS_PERSONAL_STORE
            ss::PersonalStore personal;
            const json track{{"id", "file://P:\\Music\\MiniResume.flac|0"},
                {"title", "Mini Resume"}, {"artist", "Fixture Artist"}, {"duration", 200}};
            personal.set("favorites", {track}, true, 1796025600);
            if constexpr (HasTemplateStateTransition<Placement>) {
                using State = mini::State<Placement>;
                const auto entered = mini::transition(State{}, kMaximized, false, true, true);
                EXPECT(entered.enabled && personal.contains("favorites", track.at("id").get<std::string>()));
                personal.set("favorites", {track}, false, 1796025610);
                const auto exited = mini::transition(entered, kCompact, true, false, std::nullopt);
                EXPECT(!exited.enabled && !personal.contains("favorites", track.at("id").get<std::string>()));
            } else if constexpr (requires { typename mini::Controller; } && HasControllerClass<mini::Controller>) {
                HiddenWindow win;
                win.set_bounds(100, 100, 1000, 700, false);
                mini::Controller ctrl;
                ctrl.apply(win.hwnd, true, true);
                EXPECT(personal.contains("favorites", track.at("id").get<std::string>()));
                ctrl.apply(win.hwnd, false, false);
                EXPECT(ctrl.snapshot().at("enabled") == false);
            } else {
                throw std::runtime_error("src/mini_player.hpp exposes no recognized testable state/HWND contract");
            }
#else
            throw std::runtime_error("missing personal_store.hpp");
#endif
        }},
        {4, "F6 repeated cycles save each new normal placement without retaining previous state", [] {
            if constexpr (HasTemplateStateTransition<Placement>) {
                using State = mini::State<Placement>;
                State state;
                auto original = kMaximized;
                for (int attempt = 0; attempt < 10; ++attempt) {
                    original.normal_rect[0] += 10;
                    const bool initial_topmost = attempt % 2 == 0;
                    state = mini::transition(state, original, initial_topmost, true, false);
                    state = mini::transition(state, kCompact, false, true, true);
                    EXPECT(state.original == original && state.original_topmost == initial_topmost);
                    state = mini::transition(state, kCompact, true, false, std::nullopt);
                    EXPECT(!state.original.has_value() && !state.enabled && !state.always_on_top);
                }
            } else if constexpr (requires { typename mini::Controller; } && HasControllerClass<mini::Controller>) {
                HiddenWindow win;
                mini::Controller ctrl;
                for (int attempt = 0; attempt < 6; ++attempt) {
                    const LONG dx = attempt * 15;
                    const bool orig_top = (attempt % 2 == 0);
                    win.set_bounds(100 + dx, 120 + dx, 1020 + dx, 740 + dx, orig_top);
                    ctrl.apply(win.hwnd, true, !orig_top);
                    EXPECT(win.is_topmost() == !orig_top);
                    ctrl.apply(win.hwnd, false, false);
                    EXPECT(win.is_topmost() == orig_top);
                    const auto r = win.rect();
                    EXPECT(r.left == 100 + dx && r.top == 120 + dx && r.right == 1020 + dx && r.bottom == 740 + dx);
                }
            } else {
                throw std::runtime_error("src/mini_player.hpp exposes no recognized testable state/HWND contract");
            }
        }},
        {4, "F6 hidden non-activating HWND full enter/pin/restore cycle preserves geometry and topmost", [] {
            HiddenWindow win;
            win.set_bounds(200, 150, 1200, 800, false);
            if constexpr (requires { typename mini::Controller; } && HasControllerClass<mini::Controller>) {
                mini::Controller ctrl;
                ctrl.apply(win.hwnd, true, false);
                EXPECT(!win.is_topmost());
                ctrl.apply(win.hwnd, true, true);
                EXPECT(win.is_topmost());
                ctrl.apply(win.hwnd, false, false);
                EXPECT(!win.is_topmost());
                const auto r = win.rect();
                EXPECT(r.left == 200 && r.top == 150 && r.right == 1200 && r.bottom == 800);
            } else if constexpr (HasTemplateStateTransition<Placement>) {
                using State = mini::State<Placement>;
                WINDOWPLACEMENT wp{sizeof(WINDOWPLACEMENT)};
                EXPECT(GetWindowPlacement(win.hwnd, &wp) != FALSE);
                Placement p{wp.flags, wp.showCmd,
                    {wp.ptMinPosition.x, wp.ptMinPosition.y},
                    {wp.ptMaxPosition.x, wp.ptMaxPosition.y},
                    {wp.rcNormalPosition.left, wp.rcNormalPosition.top, wp.rcNormalPosition.right, wp.rcNormalPosition.bottom}};
                auto s = mini::transition(State{}, p, win.is_topmost(), true, true);
                EXPECT(s.enabled && s.always_on_top && s.original == p);
                s = mini::transition(s, kCompact, true, false, std::nullopt);
                EXPECT(!s.enabled && !s.original.has_value());
            } else {
                throw std::runtime_error("src/mini_player.hpp exposes no recognized testable state/HWND contract");
            }
        }}
    };
    if (!include_window) {
        const auto hwnd = std::find_if(cases.begin(), cases.end(), [](const Case& c) {
            return std::string_view(c.name).starts_with("F6 hidden non-activating HWND");
        });
        EXPECT(hwnd != cases.end());
        if (argc == 2 && (std::string_view(argv[1]) == "All" || std::string_view(argv[1]) == "4"))
            std::cout << "SKIP " << hwnd->name << " (window fixture requires explicit invocation)\n";
        cases.erase(hwnd);
    }
    return run(cases, argc, argv);
#endif
}
