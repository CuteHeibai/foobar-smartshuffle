#include "native_cases.hpp"
#include "dsp_panel.hpp"

using namespace e2e;
namespace dsp = native_ss::dsp_panel;
using dsp::Kind;

namespace {
const dsp::Defaults available{{dsp::Bytes{0xe8, 0x03, 0, 0}}, {dsp::preset_bytes("flat")}};
const dsp::Entry custom_first{Kind::other, {0xa8, 0x17, 0x20}, 0};
const dsp::Entry custom_last{Kind::other, {0x78, 0xff}, 3};
const dsp::Entry fade{Kind::crossfade, {0xd0, 0x07, 0, 0}, 1};
const dsp::Entry eq{Kind::equalizer, dsp::preset_bytes("vocal"), 2};
const json preset_list = {"flat", "bass_boost", "vocal", "pop", "acg_rock", "jazz", "classical"};
}

int main(int argc, char** argv) {
    return run({
        {1, "F10 pristine user chain describes an available disabled Crossfader", [] {
            const auto state = dsp::describe({custom_first}, available);
            EXPECT(state.at("crossfade").at("available") == true);
            EXPECT(state.at("crossfade").at("enabled") == false);
        }},
        {1, "F10 Crossfader can be inserted with a requested millisecond duration", [] {
            const auto chain = dsp::patch({custom_first}, available,
                {{"crossfade", {{"enabled", true}, {"duration_ms", 2500}}}});
            const auto state = dsp::describe(chain, available).at("crossfade");
            EXPECT(chain.size() == 2 && chain.front() == custom_first);
            EXPECT(state.at("enabled") == true && state.at("duration_ms") == 2500);
        }},
        {1, "F10 Equalizer presents all seven stable pre-defined preset keys", [] {
            const auto state = dsp::describe({eq}, available).at("equalizer");
            EXPECT(state.at("enabled") == true && state.at("preset") == "vocal");
            EXPECT(state.at("presets") == preset_list);
        }},
        {1, "F10 EQ update switches live chain to jazz and leaves Crossfader duration unchanged", [] {
            const auto chain = dsp::patch({fade, eq}, available, {{"equalizer", {{"preset", "jazz"}}}});
            const auto state = dsp::describe(chain, available);
            EXPECT(chain.front() == fade && chain.at(1).data != eq.data);
            EXPECT(state.at("crossfade").at("duration_ms") == 2000 && state.at("equalizer").at("preset") == "jazz");
        }},
        {1, "F10 disabled Crossfader removes only its preset from an existing chain", [] {
            const auto chain = dsp::patch({custom_first, fade, eq, custom_last}, available,
                {{"crossfade", {{"enabled", false}}}});
            const dsp::Chain expected{custom_first, eq, custom_last};
            EXPECT(chain == expected);
            EXPECT(dsp::describe(chain, available).at("crossfade").at("enabled") == false);
        }},
        {2, "F10 absent builtin modules are reported as unavailable with reason", [] {
            const auto state = dsp::describe({custom_first}, {});
            for (const auto* key : {"crossfade", "equalizer"}) {
                EXPECT(state.at(key).at("available") == false);
                EXPECT(!state.at(key).at("reason").get<std::string>().empty());
            }
        }},
        {2, "F10 malformed Crossfader duration type cannot be applied", [] {
            const dsp::Chain current{custom_first, fade};
            rejects([&] { dsp::patch(current, available,
                {{"crossfade", {{"enabled", true}, {"duration_ms", "2.5"}}}}); });
            EXPECT(current.at(1) == fade);
        }},
        {2, "F10 unknown EQ preset fails before replacing the custom chain", [] {
            const dsp::Chain current{custom_first, eq, custom_last};
            rejects([&] { dsp::patch(current, available, {{"equalizer", {{"preset", "unknown"}}}}); });
            EXPECT(dsp::describe(current, available).at("equalizer").at("preset") == "vocal");
        }},
        {2, "F10 empty patch leaves every existing DSP byte intact", [] {
            const dsp::Chain current{custom_first, fade, eq, custom_last};
            EXPECT(dsp::patch(current, available, json::object()) == current);
        }},
        {2, "F10 no Equalizer component does not prevent a valid Crossfader update", [] {
            const dsp::Defaults partial{available.crossfade, std::nullopt};
            const auto chain = dsp::patch({custom_first}, partial,
                {{"crossfade", {{"enabled", true}, {"duration_ms", 1700}}}});
            const auto state = dsp::describe(chain, partial);
            EXPECT(state.at("crossfade").at("duration_ms") == 1700);
            EXPECT(state.at("equalizer").at("available") == false && chain.front() == custom_first);
        }},
        {2, "F10 crossfade duration_ms enforces 10 to 60000 ms boundaries", [] {
            const dsp::Chain current{custom_first, fade};
            rejects([&] { dsp::patch(current, available, {{"crossfade", {{"enabled", true}, {"duration_ms", 9}}}}); });
            rejects([&] { dsp::patch(current, available, {{"crossfade", {{"enabled", true}, {"duration_ms", 60001}}}}); });
            const auto minChain = dsp::patch(current, available, {{"crossfade", {{"enabled", true}, {"duration_ms", 10}}}});
            EXPECT(dsp::describe(minChain, available).at("crossfade").at("duration_ms") == 10);
            const auto maxChain = dsp::patch(current, available, {{"crossfade", {{"enabled", true}, {"duration_ms", 60000}}}});
            EXPECT(dsp::describe(maxChain, available).at("crossfade").at("duration_ms") == 60000);
        }},
        {2, "F10 disabling DSP alongside parameter update is rejected", [] {
            const dsp::Chain current{custom_first, fade, eq};
            rejects([&] { dsp::patch(current, available, {{"crossfade", {{"enabled", false}, {"duration_ms", 1500}}}}); });
            rejects([&] { dsp::patch(current, available, {{"equalizer", {{"enabled", false}, {"preset", "jazz"}}}}); });
            EXPECT(current.size() == 3);
        }},
        {2, "F10 unknown DSP parameter subfield is rejected without mutating chain", [] {
            const dsp::Chain current{custom_first, fade, eq};
            rejects([&] { dsp::patch(current, available, {{"crossfade", {{"enabled", true}, {"extra", 1}}}}); });
            rejects([&] { dsp::patch(current, available, {{"equalizer", {{"preset", "flat"}, {"gain", 2}}}}); });
        }},
        {2, "F10 custom equalizer curve reports preset as custom while preserving opaque DSPs", [] {
            const dsp::Entry customEq{Kind::equalizer, dsp::Bytes(18, 23), 1};
            const auto state = dsp::describe({custom_first, customEq, custom_last}, available);
            EXPECT(state.at("equalizer").at("available") == true);
            EXPECT(state.at("equalizer").at("enabled") == true);
            EXPECT(state.at("equalizer").at("preset") == "custom");
        }},
        {3, "F10 simultaneous crossfade and EQ patch preserves opaque DSP order and bytes", [] {
            const auto chain = dsp::patch({custom_first, fade, custom_last, eq}, available,
                {{"crossfade", {{"enabled", true}, {"duration_ms", 3100}}},
                    {"equalizer", {{"enabled", true}, {"preset", "classical"}}}});
            const auto state = dsp::describe(chain, available);
            EXPECT(chain.size() == 4 && chain.at(0) == custom_first && chain.at(2) == custom_last);
            EXPECT(state.at("crossfade").at("duration_ms") == 3100);
            EXPECT(state.at("equalizer").at("preset") == "classical");
        }},
        {4, "F10 refresh and select every EQ preset across repeated chain edits", [] {
            dsp::Chain chain{custom_first, fade, custom_last, eq};
            for (int repeat = 0; repeat < 3; ++repeat) {
                for (const auto& selected : preset_list) {
                    chain = dsp::patch(chain, available,
                        {{"equalizer", {{"enabled", true}, {"preset", selected}}}});
                    const auto state = dsp::describe(chain, available);
                    EXPECT(state.at("equalizer").at("preset") == selected);
                    EXPECT(chain.at(0) == custom_first && chain.at(1) == fade && chain.at(2) == custom_last);
                }
            }
        }}
    }, argc, argv);
}
