#pragma once

#include "json.hpp"

#include <algorithm>
#include <array>
#include <atomic>
#include <cctype>
#include <cstdint>
#include <functional>
#include <map>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#endif

namespace native_ss::hotkeys {

constexpr uint32_t kModAlt = 0x0001u;
constexpr uint32_t kModCtrl = 0x0002u;
constexpr uint32_t kModShift = 0x0004u;
constexpr uint32_t kModWin = 0x0008u;

struct ActionDef {
    const char* id;
    const char* label;
    const char* default_key;
};

inline constexpr std::array<ActionDef, 8> kActions = {{
    {"favorite", "收藏或取消收藏当前曲", "Ctrl+Alt+L"},
    {"later", "加入或移出稍后听", ""},
    {"play_pause", "播放 / 暂停", ""},
    {"next", "下一首", ""},
    {"previous", "上一首", ""},
    {"shuffle_strategy", "切换整轮 / 自由偏好", ""},
    {"desktop_lyrics_toggle", "开关桌面歌词", ""},
    {"desktop_lyrics_lock", "锁定 / 解锁桌面歌词", ""},
}};

inline bool is_known_action(std::string_view id) {
    for (const auto& a : kActions) {
        if (id == a.id) return true;
    }
    return false;
}

struct KeyCombo {
    uint32_t mods = 0;
    uint32_t vk = 0;

    bool empty() const { return vk == 0; }
    bool operator==(const KeyCombo& other) const = default;
    bool operator<(const KeyCombo& other) const {
        return std::tie(mods, vk) < std::tie(other.mods, other.vk);
    }
};

namespace detail {

inline std::string trim_copy(std::string_view sv) {
    size_t start = 0;
    while (start < sv.size() && std::isspace(static_cast<unsigned char>(sv[start]))) ++start;
    size_t end = sv.size();
    while (end > start && std::isspace(static_cast<unsigned char>(sv[end - 1]))) --end;
    return std::string(sv.substr(start, end - start));
}

inline std::string lower_copy(std::string_view sv) {
    std::string out(sv.size(), '\0');
    for (size_t i = 0; i < sv.size(); ++i) {
        out[i] = static_cast<char>(std::tolower(static_cast<unsigned char>(sv[i])));
    }
    return out;
}

inline bool is_function_vk(uint32_t vk) { return vk >= 0x70u && vk <= 0x87u; }
inline bool is_media_vk(uint32_t vk) { return vk >= 0xADu && vk <= 0xB3u; }

inline std::optional<uint32_t> parse_key_token(std::string_view raw) {
    const auto tok = lower_copy(raw);
    if (tok.empty()) return std::nullopt;
    if (tok.size() == 1) {
        const unsigned char c = static_cast<unsigned char>(tok[0]);
        if (c >= 'a' && c <= 'z') return static_cast<uint32_t>('A' + (c - 'a'));
        if (c >= '0' && c <= '9') return static_cast<uint32_t>(c);
        switch (c) {
            case '-': return 0xBDu;
            case '=': return 0xBBu;
            case '[': return 0xDBu;
            case ']': return 0xDDu;
            case ';': return 0xBAu;
            case '\'': return 0xDEu;
            case ',': return 0xBCu;
            case '.': return 0xBEu;
            case '/': return 0xBFu;
            case '\\': return 0xDCu;
            case '`': return 0xC0u;
            default: break;
        }
    }
    if (tok[0] == 'f' && tok.size() >= 2 && tok.size() <= 3 &&
        std::all_of(tok.begin() + 1, tok.end(), [](unsigned char c) { return std::isdigit(c) != 0; })) {
        const int n = std::stoi(tok.substr(1));
        if (n >= 1 && n <= 24) return static_cast<uint32_t>(0x70 + (n - 1));
    }
    if (tok.rfind("num", 0) == 0 && tok.size() == 4 && std::isdigit(static_cast<unsigned char>(tok[3]))) {
        return static_cast<uint32_t>(0x60 + (tok[3] - '0'));
    }
    if (tok == "up") return 0x26u;
    if (tok == "down") return 0x28u;
    if (tok == "left") return 0x25u;
    if (tok == "right") return 0x27u;
    if (tok == "space") return 0x20u;
    if (tok == "enter" || tok == "return") return 0x0Du;
    if (tok == "tab") return 0x09u;
    if (tok == "home") return 0x24u;
    if (tok == "end") return 0x23u;
    if (tok == "pageup" || tok == "pgup") return 0x21u;
    if (tok == "pagedown" || tok == "pgdn") return 0x22u;
    if (tok == "insert" || tok == "ins") return 0x2Du;
    if (tok == "delete" || tok == "del") return 0x2Eu;
    if (tok == "minus") return 0xBDu;
    if (tok == "equal" || tok == "plus") return 0xBBu;
    if (tok == "numadd") return 0x6Bu;
    if (tok == "numsub") return 0x6Du;
    if (tok == "nummul") return 0x6Au;
    if (tok == "numdiv") return 0x6Fu;
    if (tok == "mediaplaypause" || tok == "playpause") return 0xB3u;
    if (tok == "medianexttrack" || tok == "medianext") return 0xB0u;
    if (tok == "mediaprevtrack" || tok == "mediaprev" || tok == "mediaprevioustrack") return 0xB1u;
    if (tok == "mediastop") return 0xB2u;
    if (tok == "volumeup") return 0xAFu;
    if (tok == "volumedown") return 0xAEu;
    if (tok == "volumemute") return 0xADu;
    return std::nullopt;
}

inline std::string format_vk_name(uint32_t vk) {
    if (vk >= 'A' && vk <= 'Z') return std::string(1, static_cast<char>(vk));
    if (vk >= '0' && vk <= '9') return std::string(1, static_cast<char>(vk));
    if (vk >= 0x70u && vk <= 0x87u) return "F" + std::to_string(vk - 0x70u + 1u);
    if (vk >= 0x60u && vk <= 0x69u) return "Num" + std::to_string(vk - 0x60u);
    switch (vk) {
        case 0x26u: return "Up";
        case 0x28u: return "Down";
        case 0x25u: return "Left";
        case 0x27u: return "Right";
        case 0x20u: return "Space";
        case 0x0Du: return "Enter";
        case 0x09u: return "Tab";
        case 0x24u: return "Home";
        case 0x23u: return "End";
        case 0x21u: return "PageUp";
        case 0x22u: return "PageDown";
        case 0x2Du: return "Insert";
        case 0x2Eu: return "Delete";
        case 0xBDu: return "-";
        case 0xBBu: return "=";
        case 0xDBu: return "[";
        case 0xDDu: return "]";
        case 0xBAu: return ";";
        case 0xDEu: return "'";
        case 0xBCu: return ",";
        case 0xBEu: return ".";
        case 0xBFu: return "/";
        case 0xDCu: return "\\";
        case 0xC0u: return "`";
        case 0x6Bu: return "NumAdd";
        case 0x6Du: return "NumSub";
        case 0x6Au: return "NumMul";
        case 0x6Fu: return "NumDiv";
        case 0xB3u: return "MediaPlayPause";
        case 0xB0u: return "MediaNextTrack";
        case 0xB1u: return "MediaPrevTrack";
        case 0xB2u: return "MediaStop";
        case 0xAFu: return "VolumeUp";
        case 0xAEu: return "VolumeDown";
        case 0xADu: return "VolumeMute";
        default: return {};
    }
}

}  // namespace detail

inline std::optional<KeyCombo> parse_hotkey(std::string_view input) {
    const std::string trimmed = detail::trim_copy(input);
    if (trimmed.empty()) return KeyCombo{};

    KeyCombo combo{};
    size_t pos = 0;
    while (pos <= trimmed.size()) {
        size_t next = trimmed.find('+', pos);
        if (next == std::string::npos) next = trimmed.size();
        const std::string part = detail::trim_copy(std::string_view(trimmed).substr(pos, next - pos));
        pos = next + 1;
        if (part.empty()) return std::nullopt;
        const std::string low = detail::lower_copy(part);
        if (low == "ctrl" || low == "control") {
            combo.mods |= kModCtrl;
        } else if (low == "alt") {
            combo.mods |= kModAlt;
        } else if (low == "shift") {
            combo.mods |= kModShift;
        } else if (low == "win" || low == "super" || low == "meta") {
            combo.mods |= kModWin;
        } else {
            if (combo.vk != 0) return std::nullopt;
            const auto vk = detail::parse_key_token(part);
            if (!vk) return std::nullopt;
            combo.vk = *vk;
        }
    }
    if (combo.vk == 0) return std::nullopt;
    const bool has_primary_mod = (combo.mods & (kModCtrl | kModAlt | kModWin)) != 0;
    if (!has_primary_mod && !detail::is_function_vk(combo.vk) && !detail::is_media_vk(combo.vk)) {
        return std::nullopt;
    }
    return combo;
}

inline std::string format_hotkey(const KeyCombo& combo) {
    if (combo.vk == 0) return {};
    const std::string key = detail::format_vk_name(combo.vk);
    if (key.empty()) return {};
    std::string out;
    if (combo.mods & kModCtrl) out += "Ctrl+";
    if (combo.mods & kModAlt) out += "Alt+";
    if (combo.mods & kModShift) out += "Shift+";
    if (combo.mods & kModWin) out += "Win+";
    out += key;
    return out;
}

struct Config {
    bool enabled = true;
    std::map<std::string, std::string> bindings;
};

inline Config default_config() {
    Config cfg;
    cfg.enabled = true;
    for (const auto& a : kActions) {
        cfg.bindings[a.id] = a.default_key;
    }
    return cfg;
}

inline Config load_config(const nlohmann::json& storeDoc) {
    Config cfg = default_config();
    if (!storeDoc.is_object()) return cfg;
    const auto it = storeDoc.find("global_hotkeys");
    if (it == storeDoc.end() || !it->is_object()) return cfg;
    const auto& obj = *it;
    if (auto en = obj.find("enabled"); en != obj.end() && en->is_boolean()) {
        cfg.enabled = en->get<bool>();
    }
    if (auto bind = obj.find("bindings"); bind != obj.end() && bind->is_object()) {
        for (const auto& a : kActions) {
            cfg.bindings[a.id].clear();
            if (auto b = bind->find(a.id); b != bind->end() && b->is_string()) {
                const auto parsed = parse_hotkey(b->get<std::string>());
                if (parsed) cfg.bindings[a.id] = format_hotkey(*parsed);
            }
        }
    }
    return cfg;
}

inline nlohmann::json save_config(const Config& cfg) {
    nlohmann::json bindings = nlohmann::json::object();
    for (const auto& a : kActions) {
        auto it = cfg.bindings.find(a.id);
        bindings[a.id] = it != cfg.bindings.end() ? it->second : std::string{};
    }
    return {{"enabled", cfg.enabled}, {"bindings", std::move(bindings)}};
}

struct Status {
    std::string key;
    bool registered = false;
    std::string error;
};

#ifdef _WIN32

class GlobalHotkeys {
public:
    using Callback = std::function<void(const std::string&)>;

    explicit GlobalHotkeys(Callback onTrigger = {})
        : onTrigger_(std::move(onTrigger)) {}

    ~GlobalHotkeys() { shutdown(); }

    GlobalHotkeys(const GlobalHotkeys&) = delete;
    GlobalHotkeys& operator=(const GlobalHotkeys&) = delete;

    void set_callback(Callback cb) { onTrigger_ = std::move(cb); }

    void shutdown() {
        unregister_all();
        if (hwnd_) {
            DestroyWindow(hwnd_);
            hwnd_ = nullptr;
        }
        if (classAtom_) {
            UnregisterClassW(className_.c_str(), instance_);
            classAtom_ = 0;
            className_.clear();
        }
    }

    void apply(const Config& cfg) {
        unregister_all();
        config_ = cfg;
        statuses_.clear();
        idToAction_.clear();
        for (const auto& a : kActions) {
            auto it = config_.bindings.find(a.id);
            std::string key = it != config_.bindings.end() ? it->second : std::string{};
            config_.bindings[a.id] = key;
            statuses_[a.id] = Status{key, false, {}};
        }
        if (!config_.enabled) return;

        bool anyBound = false;
        for (const auto& a : kActions) {
            if (!config_.bindings[a.id].empty()) {
                anyBound = true;
                break;
            }
        }
        if (!anyBound) return;

        if (!ensure_window()) {
            for (const auto& a : kActions) {
                if (!config_.bindings[a.id].empty()) {
                    statuses_[a.id].error = "无法创建全局快捷键监听窗口";
                }
            }
            return;
        }

        std::map<KeyCombo, std::string> seen;
        int nextId = 1;
        for (const auto& a : kActions) {
            const std::string& raw = config_.bindings[a.id];
            if (raw.empty()) continue;
            const auto parsed = parse_hotkey(raw);
            if (!parsed || parsed->empty()) {
                statuses_[a.id].error = "快捷键格式无效";
                continue;
            }
            const std::string canonical = format_hotkey(*parsed);
            config_.bindings[a.id] = canonical;
            statuses_[a.id].key = canonical;

            if (auto dup = seen.find(*parsed); dup != seen.end()) {
                statuses_[a.id].error = "与另一项全局快捷键重复";
                continue;
            }
            seen.emplace(*parsed, a.id);

            const int hotkeyId = nextId++;
            const UINT mods = static_cast<UINT>(parsed->mods) | MOD_NOREPEAT;
            if (RegisterHotKey(hwnd_, hotkeyId, mods, static_cast<UINT>(parsed->vk))) {
                registeredIds_.push_back(hotkeyId);
                idToAction_[hotkeyId] = a.id;
                statuses_[a.id].registered = true;
                statuses_[a.id].error.clear();
            } else {
                const DWORD err = GetLastError();
                if (err == ERROR_HOTKEY_ALREADY_REGISTERED) {
                    statuses_[a.id].error = "快捷键已被其他程序占用";
                } else {
                    statuses_[a.id].error = "系统注册全局快捷键失败（错误 " + std::to_string(err) + "）";
                }
            }
        }
    }

    const Config& config() const { return config_; }

    Status status(const std::string& action) const {
        if (auto it = statuses_.find(action); it != statuses_.end()) return it->second;
        return {};
    }

    nlohmann::json snapshot() const {
        nlohmann::json bindings = nlohmann::json::object();
        nlohmann::json actions = nlohmann::json::array();
        for (const auto& a : kActions) {
            auto stIt = statuses_.find(a.id);
            const Status st = stIt != statuses_.end() ? stIt->second : Status{};
            bindings[a.id] = st.key;
            actions.push_back({
                {"id", a.id},
                {"label", a.label},
                {"key", st.key},
                {"registered", st.registered},
                {"error", st.error},
            });
        }
        return {
            {"enabled", config_.enabled},
            {"bindings", std::move(bindings)},
            {"actions", std::move(actions)},
        };
    }

    HWND window() const { return hwnd_; }

    int registered_id_for(std::string_view action) const {
        for (const auto& [id, name] : idToAction_) {
            if (name == action) return id;
        }
        return 0;
    }

private:
    void unregister_all() {
        if (hwnd_) {
            for (int id : registeredIds_) {
                UnregisterHotKey(hwnd_, id);
            }
        }
        registeredIds_.clear();
        idToAction_.clear();
    }

    bool ensure_window() {
        if (hwnd_) return true;
        static std::atomic<uint64_t> counter{0};
        instance_ = GetModuleHandleW(nullptr);
        className_ = L"SmartShuffleGlobalHotkeys_" + std::to_wstring(GetCurrentProcessId()) +
                     L"_" + std::to_wstring(++counter);
        WNDCLASSEXW wc{};
        wc.cbSize = sizeof(wc);
        wc.lpfnWndProc = &GlobalHotkeys::wnd_proc;
        wc.hInstance = instance_;
        wc.lpszClassName = className_.c_str();
        classAtom_ = RegisterClassExW(&wc);
        if (!classAtom_) {
            className_.clear();
            return false;
        }
        hwnd_ = CreateWindowExW(
            0, className_.c_str(), L"", 0, 0, 0, 0, 0,
            HWND_MESSAGE, nullptr, instance_, this);
        if (!hwnd_) {
            UnregisterClassW(className_.c_str(), instance_);
            classAtom_ = 0;
            className_.clear();
            return false;
        }
        return true;
    }

    static LRESULT CALLBACK wnd_proc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
        if (msg == WM_NCCREATE) {
            auto* cs = reinterpret_cast<CREATESTRUCTW*>(lp);
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(cs->lpCreateParams));
            return TRUE;
        }
        auto* self = reinterpret_cast<GlobalHotkeys*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
        if (msg == WM_HOTKEY && self) {
            const int id = static_cast<int>(wp);
            if (auto it = self->idToAction_.find(id); it != self->idToAction_.end()) {
                const std::string action = it->second;
                if (self->onTrigger_) self->onTrigger_(action);
                return 0;
            }
        }
        return DefWindowProcW(hwnd, msg, wp, lp);
    }

    Callback onTrigger_;
    Config config_ = default_config();
    std::map<std::string, Status> statuses_;
    std::map<int, std::string> idToAction_;
    std::vector<int> registeredIds_;
    HINSTANCE instance_ = nullptr;
    ATOM classAtom_ = 0;
    std::wstring className_;
    HWND hwnd_ = nullptr;
};

#endif  // _WIN32

}  // namespace native_ss::hotkeys
