#include "hotkeys.hpp"

#include <cassert>
#include <iostream>
#include <string>
#include <string_view>
#include <vector>

namespace hk = native_ss::hotkeys;

static void test_parse_and_format() {
    auto empty = hk::parse_hotkey("   ");
    assert(empty.has_value() && empty->empty());
    assert(hk::format_hotkey(*empty).empty());

    auto def = hk::parse_hotkey("ctrl + alt + l");
    assert(def.has_value());
    assert(def->mods == (hk::kModCtrl | hk::kModAlt));
    assert(def->vk == 'L');
    assert(hk::format_hotkey(*def) == "Ctrl+Alt+L");

    auto ctrlL = hk::parse_hotkey("Ctrl+L");
    assert(ctrlL.has_value());
    assert(ctrlL->mods == hk::kModCtrl);
    assert(ctrlL->vk == 'L');
    assert(hk::format_hotkey(*ctrlL) == "Ctrl+L");

    auto arrow = hk::parse_hotkey("shift+ctrl+right");
    assert(arrow.has_value());
    assert(hk::format_hotkey(*arrow) == "Ctrl+Shift+Right");

    auto fnKey = hk::parse_hotkey("F9");
    assert(fnKey.has_value());
    assert(fnKey->mods == 0 && fnKey->vk == 0x78u);
    assert(hk::format_hotkey(*fnKey) == "F9");

    auto media = hk::parse_hotkey("MediaPlayPause");
    assert(media.has_value());
    assert(media->mods == 0 && media->vk == 0xB3u);
    assert(hk::format_hotkey(*media) == "MediaPlayPause");

    // Unmodified or shift-only typing keys must be rejected so global hotkeys cannot break typing.
    assert(!hk::parse_hotkey("L").has_value());
    assert(!hk::parse_hotkey("Shift+L").has_value());
    assert(!hk::parse_hotkey("Space").has_value());
    assert(!hk::parse_hotkey("Ctrl+").has_value());
    assert(!hk::parse_hotkey("Ctrl+Alt").has_value());
    assert(!hk::parse_hotkey("Ctrl+A+B").has_value());
    assert(!hk::parse_hotkey("Ctrl+UnknownKey").has_value());
}

static void test_store_compat() {
    // Legacy store.json without global_hotkeys gets default enabled=true and favorite=Ctrl+Alt+L.
    nlohmann::json legacy = {{"version", 1}, {"enabled", true}};
    auto cfg = hk::load_config(legacy);
    assert(cfg.enabled == true);
    assert(cfg.bindings["favorite"] == "Ctrl+Alt+L");
    assert(cfg.bindings["later"].empty());
    assert(cfg.bindings["play_pause"].empty());

    // Explicit user clear of favorite must stay empty across save/load.
    cfg.bindings["favorite"].clear();
    cfg.bindings["play_pause"] = "Ctrl+Alt+P";
    cfg.enabled = false;
    nlohmann::json saved = {{"version", 1}, {"global_hotkeys", hk::save_config(cfg)}};
    auto reloaded = hk::load_config(saved);
    assert(reloaded.enabled == false);
    assert(reloaded.bindings["favorite"].empty());
    assert(reloaded.bindings["play_pause"] == "Ctrl+Alt+P");
}

static void test_win32_registration_conflict_and_dispatch() {
#ifdef _WIN32
    std::vector<std::string> fired;
    hk::GlobalHotkeys mgr([&](const std::string& action) { fired.push_back(action); });

    // Use obscure high-modifier function combos so we never collide with any running desktop app.
    hk::Config cfg = hk::default_config();
    cfg.bindings["favorite"] = "Ctrl+Alt+Shift+F11";
    cfg.bindings["later"] = "Ctrl+Alt+Shift+F12";
    mgr.apply(cfg);

    assert(mgr.window() != nullptr);
    assert(mgr.status("favorite").registered == true);
    assert(mgr.status("favorite").error.empty());
    assert(mgr.status("later").registered == true);

    // Simulate OS WM_HOTKEY dispatch on the message window (no synthetic OS keystrokes).
    const int favId = mgr.registered_id_for("favorite");
    const int laterId = mgr.registered_id_for("later");
    assert(favId > 0 && laterId > 0 && favId != laterId);
    SendMessageW(mgr.window(), WM_HOTKEY, static_cast<WPARAM>(favId), 0);
    SendMessageW(mgr.window(), WM_HOTKEY, static_cast<WPARAM>(laterId), 0);
    assert(fired.size() == 2);
    assert(fired[0] == "favorite");
    assert(fired[1] == "later");

    // Duplicate combo across two actions: first registers, second reports duplicate error.
    cfg.bindings["play_pause"] = "Ctrl+Alt+Shift+F11";
    mgr.apply(cfg);
    assert(mgr.status("favorite").registered == true);
    assert(mgr.status("play_pause").registered == false);
    assert(!mgr.status("play_pause").error.empty());

    // Live OS conflict: a second GlobalHotkeys instance attempting the same combo must report occupied.
    {
        hk::GlobalHotkeys other;
        hk::Config otherCfg = hk::default_config();
        otherCfg.bindings["favorite"] = "Ctrl+Alt+Shift+F11";
        other.apply(otherCfg);
        assert(other.status("favorite").registered == false);
        assert(other.status("favorite").error == "快捷键已被其他程序占用");
    }

    // Snapshot structure check.
    auto snap = mgr.snapshot();
    assert(snap.at("enabled") == true);
    assert(snap.at("bindings").at("favorite") == "Ctrl+Alt+Shift+F11");
    assert(snap.at("actions").size() == hk::kActions.size());

    // Disabling must unregister so another owner can claim the combo immediately.
    cfg.enabled = false;
    mgr.apply(cfg);
    assert(mgr.status("favorite").registered == false);
    {
        hk::GlobalHotkeys other;
        hk::Config otherCfg = hk::default_config();
        otherCfg.bindings["favorite"] = "Ctrl+Alt+Shift+F11";
        other.apply(otherCfg);
        assert(other.status("favorite").registered == true);
        assert(other.status("favorite").error.empty());
    }

    // Re-enabling after other destructs must succeed (verifying destructor released the hotkey).
    cfg.enabled = true;
    cfg.bindings["play_pause"].clear();
    mgr.apply(cfg);
    assert(mgr.status("favorite").registered == true);
    mgr.shutdown();
    assert(mgr.window() == nullptr);
#endif
}

int main(int argc, char** argv) {
    test_parse_and_format();
    test_store_compat();
    if (argc == 2 && std::string_view(argv[1]) == "--windowless") {
        std::cout << "hotkeys_tests: parsing and store checks passed\n";
        return 0;
    }
    test_win32_registration_conflict_and_dispatch();
    std::cout << "hotkeys_tests: ALL PASSED\n";
    return 0;
}
