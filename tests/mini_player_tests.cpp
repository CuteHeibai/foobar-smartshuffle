#include "mini_player.hpp"
#include "dsp_panel.hpp"
#include <array>
#include <cassert>
#include <iostream>
#include <limits>
#include <string_view>

struct Placement {
    unsigned flags, show;
    std::array<int, 4> normal;
    bool operator==(const Placement&) const = default;
};

#ifdef _WIN32
static void compact_bounds_tests() {
    using native_ss::mini_player::detail::compact_bounds;
    const auto check = [](const RECT& live, const RECT& work, UINT dpi,
                          int x, int y, int width, int height) {
        const auto actual = compact_bounds(live, work, dpi);
        assert(actual.x == x && actual.y == y);
        assert(actual.width == width && actual.height == height);
    };

    const RECT work{-1920, -1080, 0, -40};
    const RECT lowerRight{-200, -80, 500, 520};
    check(lowerRight, work, 120, -475, -170, 475, 130);
    check(lowerRight, work, 144, -570, -196, 570, 156);
    check(lowerRight, work, 192, -760, -248, 760, 208);
    check({-2000, -1200, -1200, -400}, work, 96, -1920, -1080, 380, 104);
    check({-1234, -700, -500, -200}, work, 110, -1234, -700, 435, 119);

    check(lowerRight, {-450, -90, -449, -88}, 192, -450, -90, 1, 2);
    check(lowerRight, {-450, -90, -449, -88}, (std::numeric_limits<UINT>::max)(),
          -450, -90, 1, 2);
    check(lowerRight, {-450, -90, -450, -90}, 192, -450, -90, 0, 0);
    check(lowerRight, {-450, -90, -500, -100}, 192, -450, -90, 0, 0);
    check(lowerRight, work, 0, -380, -144, 380, 104);

    constexpr LONG low = (std::numeric_limits<LONG>::min)();
    constexpr LONG high = (std::numeric_limits<LONG>::max)();
    check({high, high, high, high}, {low, low, high, high}, 96,
          high - 380, high - 104, 380, 104);
    check({high, high, high, high}, {low, low, high, high}, (std::numeric_limits<UINT>::max)(),
          0, 0, high, high);
}

static void restore_placement_tests() {
    using namespace native_ss::mini_player;
    const WINDOWPLACEMENT compact{sizeof(WINDOWPLACEMENT), 0, SW_SHOWNORMAL,
                                 {-1, -1}, {-1, -1}, {-1000, -900, -620, -796}};
    for (UINT show : {UINT(SW_SHOWMAXIMIZED), UINT(SW_SHOWMINIMIZED)}) {
        const WINDOWPLACEMENT original{sizeof(WINDOWPLACEMENT),
            show == SW_SHOWMINIMIZED ? WPF_RESTORETOMAXIMIZED : 0u, show,
            {-1600, -1000}, {-1920, -1080}, {-1820, -1000, -620, -200}};
        auto state = transition(State<WINDOWPLACEMENT>{}, original, true, true, false);
        state = transition(state, compact, false, true, true);

        assert(state.original && state.original_topmost && state.always_on_top);
        const auto& saved = *state.original;
        assert(saved.length == original.length && saved.flags == original.flags && saved.showCmd == show);
        assert(saved.ptMinPosition.x == -1600 && saved.ptMinPosition.y == -1000);
        assert(saved.ptMaxPosition.x == -1920 && saved.ptMaxPosition.y == -1080);
        assert(saved.rcNormalPosition.left == -1820 && saved.rcNormalPosition.top == -1000);
        assert(saved.rcNormalPosition.right == -620 && saved.rcNormalPosition.bottom == -200);
        assert(!transition(state, compact, true, false, {}).original);
    }
}
#endif

static void dsp_preset_tests() {
    using namespace native_ss::dsp_panel;
    const std::array<std::string, 7> names{"flat", "bass_boost", "vocal", "pop", "acg_rock", "jazz", "classical"};
    const std::array<std::array<uint8_t, 18>, 7> expected{{
        {20,20,20,20,20,20,20,20,20,20,20,20,20,20,20,20,20,20},
        {14,14,15,16,17,18,19,20,20,20,20,20,20,20,20,20,20,20},
        {23,23,22,22,21,20,19,18,17,17,16,17,18,19,20,20,21,21},
        {14,15,17,20,22,24,24,26,23,19,20,20,18,19,18,16,15,14},
        {16,16,17,18,19,20,21,22,21,20,18,17,16,17,18,17,16,17},
        {17,18,18,19,20,20,21,21,20,19,18,18,19,19,18,18,17,18},
        {18,18,19,19,20,20,21,21,21,20,20,19,19,18,18,17,17,18}
    }};
    const auto flat = preset_bytes("flat");
    for (size_t i = 0; i < names.size(); ++i) {
        const auto bytes = preset_bytes(names[i]);
        assert(std::equal(bytes.begin(), bytes.end(), expected[i].begin(), expected[i].end()));
        const auto active = describe({{Kind::equalizer, bytes}}, {{}, flat}).at("equalizer");
        const auto inactive = describe({}, {{}, bytes}).at("equalizer");
        assert(active.at("available") == true && active.at("enabled") == true && active.at("preset") == names[i]);
        assert(inactive.at("available") == true && inactive.at("enabled") == false && inactive.at("preset") == names[i]);
        assert(active.at("presets") == json(names));
    }
    auto custom = flat;
    custom.back() = 21;
    assert(describe({{Kind::equalizer, custom}}, {{}, flat}).at("equalizer").at("preset") == "custom");
    custom = flat;
    custom.pop_back();
    assert(describe({{Kind::equalizer, custom}}, {{}, flat}).at("equalizer").at("preset") == "custom");
    custom = flat;
    custom.push_back(20);
    assert(describe({{Kind::equalizer, custom}}, {{}, flat}).at("equalizer").at("preset") == "custom");
    assert(describe({}, {}).at("equalizer").at("preset") == "flat");
    try {
        (void)preset_bytes("unknown");
        assert(false);
    } catch (const std::invalid_argument& e) {
        assert(std::string_view(e.what()) == "未知的均衡器预设");
    }
}

int main() {
    using namespace native_ss::mini_player;
    State<Placement> state;
    const Placement compact{0, 1, {4, 8, 364, 104}};
    for (bool wasTopmost : {false, true}) {
        const Placement original = wasTopmost ? Placement{2, 3, {-1500, 80, -503, 948}}
                                              : Placement{4, 1, {35, 97, 823, 799}};
        state = transition(state, original, wasTopmost, true,
                           wasTopmost ? std::optional<bool>(true) : std::nullopt);
        assert(state.enabled && state.original == original && state.original_topmost == wasTopmost);
        assert(state.always_on_top == wasTopmost);
        for (bool pin : {true, false}) {
            state = transition(state, compact, !wasTopmost, true, pin);
            state = transition(state, compact, !wasTopmost, true, std::nullopt);
            assert(state.enabled && state.always_on_top == pin);
            assert(state.original == original && state.original_topmost == wasTopmost);
        }
        for (int exit = 0; exit < 2; ++exit) {
            state = transition(state, compact, true, false, true);
            assert(!state.enabled && !state.always_on_top && !state.original && !state.original_topmost);
        }
    }
#ifdef _WIN32
    compact_bounds_tests();
    restore_placement_tests();
#endif
    dsp_preset_tests();
    std::cout << "Mini player placement, pin, repeated cycles and DSP presets passed\n";
}
