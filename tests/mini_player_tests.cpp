#include "mini_player.hpp"
#include <array>
#include <cassert>
#include <iostream>

struct Placement {
    unsigned flags, show;
    std::array<int, 4> normal;
    bool operator==(const Placement&) const = default;
};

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
    std::cout << "Mini player placement, pin and repeated cycles passed\n";
}
