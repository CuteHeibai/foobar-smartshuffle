#pragma once
#include "json.hpp"
#include <algorithm>
#include <array>
#include <cstdint>
#include <optional>
#include <stdexcept>
#include <string>
#include <vector>

namespace native_ss::dsp_panel {
using json = nlohmann::json;
using Bytes = std::vector<uint8_t>;
enum class Kind { other, crossfade, equalizer };
inline constexpr size_t inserted = size_t(-1);
struct Entry {
    Kind kind;
    Bytes data;
    size_t original = inserted;
    bool operator==(const Entry&) const = default;
};
using Chain = std::vector<Entry>;
struct Defaults { std::optional<Bytes> crossfade, equalizer; };

inline const auto& preset_names() {
    static const std::array<std::string,7> names{"flat","bass_boost","vocal","pop","acg_rock","jazz","classical"};
    return names;
}
namespace detail {
inline constexpr auto preset_table = [] {
    // Gain (dB) in the host's 18 bands from 55 Hz through 20 kHz.
    constexpr int curves[][18] = {
        {},
        {6,6,5,4,3,2,1,0,0,0,0,0,0,0,0,0,0,0},
        {-3,-3,-2,-2,-1,0,1,2,3,3,4,3,2,1,0,0,-1,-1},
        {6,5,3,0,-2,-4,-4,-6,-3,1,0,0,2,1,2,4,5,6},
        {4,4,3,2,1,0,-1,-2,-1,0,2,3,4,3,2,3,4,3},
        {3,2,2,1,0,0,-1,-1,0,1,2,2,1,1,2,2,3,2},
        {2,2,1,1,0,0,-1,-1,-1,0,0,1,1,2,2,3,3,2}
    };
    std::array<std::array<uint8_t, 18>, 7> table{};
    for (size_t preset = 0; preset < table.size(); ++preset)
        for (size_t band = 0; band < table[preset].size(); ++band)
            table[preset][band] = static_cast<uint8_t>(20 - curves[preset][band]);
    return table;
}();
}

inline Bytes preset_bytes(const std::string& name) {
    const auto& names = preset_names();
    const auto pos = std::find(names.begin(), names.end(), name);
    if (pos==names.end()) throw std::invalid_argument("未知的均衡器预设");
    const auto& bytes = detail::preset_table[static_cast<size_t>(pos - names.begin())];
    return Bytes(bytes.begin(), bytes.end());
}
inline uint32_t duration(const Bytes& data) {
    if (data.size()!=4) return 0;
    return uint32_t(data[0]) | (uint32_t(data[1])<<8) | (uint32_t(data[2])<<16) | (uint32_t(data[3])<<24);
}
inline bool supported(Kind kind, const Bytes& data) {
    if (kind==Kind::crossfade) return duration(data)>=10 && duration(data)<=60000;
    return data.size()==18 && std::all_of(data.begin(),data.end(),[](uint8_t b){ return b<=40; });
}
inline auto find_kind(const Chain& chain, Kind kind) {
    return std::find_if(chain.begin(),chain.end(),[=](const Entry& e){ return e.kind==kind; });
}
inline const char* key_for(Kind kind) { return kind==Kind::crossfade ? "crossfade" : "equalizer"; }
inline json describe(const Chain& chain, const Defaults& defaults) {
    json result=json::object();
    for (auto kind : {Kind::crossfade,Kind::equalizer}) {
        const auto& def = kind==Kind::crossfade ? defaults.crossfade : defaults.equalizer;
        const auto row=find_kind(chain,kind);
        const bool enabled=row!=chain.end();
        const auto* data=enabled ? &row->data : def ? &*def : nullptr;
        const bool ok=def && supported(kind,*def) && data && supported(kind,*data);
        json state={{"available",ok},{"enabled",enabled}};
        if (!ok) state["reason"]=def ? "此 DSP 的配置格式不受支持" : "此 DSP 组件不可用";
        if (kind==Kind::crossfade) state["duration_ms"]=data && supported(kind,*data) ? duration(*data) : 2000;
        else {
            const auto& names = preset_names();
            const char* current = data ? "custom" : "flat";
            if (data) {
                for (size_t i = 0; i < detail::preset_table.size(); ++i) {
                    const auto& preset = detail::preset_table[i];
                    if (std::equal(data->begin(), data->end(), preset.begin(), preset.end())) {
                        current = names[i].c_str();
                        break;
                    }
                }
            }
            state["preset"]=current;
            state["presets"]=names;
        }
        result[key_for(kind)]=std::move(state);
    }
    return result;
}
inline Chain patch(const Chain& chain, const Defaults& defaults, const json& request) {
    if (!request.is_object()) throw std::invalid_argument("DSP 请求格式错误");
    auto next=chain;
    auto state=describe(chain,defaults);
    for (auto kind : {Kind::crossfade,Kind::equalizer}) {
        auto key=key_for(kind);
        if (!request.contains(key)) continue;
        const auto& edit=request.at(key);
        const bool cross=kind==Kind::crossfade;
        const char* parameter=cross ? "duration_ms" : "preset";
        if (!edit.is_object()) throw std::invalid_argument("DSP 参数格式错误");
        for (const auto& [field,_] : edit.items())
            if (field!="enabled" && field!=parameter) throw std::invalid_argument("未知的 DSP 参数");
        if (edit.empty()) continue;
        if (!state.at(key).at("available").get<bool>()) throw std::runtime_error(state.at(key).at("reason").get<std::string>());
        bool enabled=edit.value("enabled",true);
        if (!enabled && edit.contains(parameter)) throw std::invalid_argument("关闭 DSP 时无法同时设置参数");
        if (!enabled) {
            std::erase_if(next,[=](const Entry& row){return row.kind==kind;});
            continue;
        }
        auto row=find_kind(next,kind);
        auto data=row!=next.end() ? row->data : *(cross ? defaults.crossfade : defaults.equalizer);
        if (edit.contains(parameter)) {
            const auto& value=edit.at(parameter);
            if (cross) {
                if (!value.is_number_integer() || value<10 || value>60000) throw std::invalid_argument("交叉渐变时长须为 10–60000 毫秒的整数");
                auto ms=value.get<uint32_t>();
                data={uint8_t(ms),uint8_t(ms>>8),0,0};
            } else data=preset_bytes(value.get<std::string>());
        }
        if (row==next.end()) next.push_back({kind,std::move(data)});
        else next[size_t(row-next.cbegin())].data=std::move(data);
    }
    return next;
}
#if defined(_FOOBAR2000_H_) && defined(FOOBAR2000_HAVE_DSP)
inline constexpr GUID crossfade_id={0xad158637,0x3b75,0x4749,{0xa2,0x85,0x50,0x36,0x2d,0xca,0xf4,0x61}};
inline constexpr GUID equalizer_id={0x82aef845,0xdcc3,0x4da5,{0x9d,0x80,0xe9,0xa9,0x72,0xb2,0x14,0x0d}};
inline Bytes bytes(const dsp_preset& p) {
    auto ptr=static_cast<const uint8_t*>(p.get_data());
    return p.get_data_size() ? Bytes(ptr,ptr+p.get_data_size()) : Bytes{};
}
inline std::optional<Bytes> default_preset(const GUID& id) {
    dsp_preset_impl preset;
    if (!dsp_entry::g_get_default_preset(preset,id) || preset.get_owner()!=id) return {};
    return bytes(preset);
}
inline Chain inspect(const dsp_chain_config& config) {
    Chain rows;
    for (size_t i=0;i<config.get_count();++i) {
        const auto& p=config.get_item(i);
        Kind kind=p.get_owner()==crossfade_id ? Kind::crossfade : p.get_owner()==equalizer_id ? Kind::equalizer : Kind::other;
        rows.push_back({kind,kind==Kind::other ? Bytes{} : bytes(p),i});
    }
    return rows;
}
// SDK calls are main-thread only. Both entry points return the inner "dsp" object.
inline json query_state() {
    dsp_config_manager::ptr manager;
    if (!dsp_config_manager::tryGet(manager)) return describe({},{});
    dsp_chain_config_impl config;
    manager->get_core_settings(config);
    return describe(inspect(config),{default_preset(crossfade_id),default_preset(equalizer_id)});
}
inline json apply_update(const json& request) {
    dsp_config_manager::ptr manager;
    if (!dsp_config_manager::tryGet(manager)) throw std::runtime_error("DSP 管理器不可用");
    dsp_chain_config_impl config;
    manager->get_core_settings(config);
    auto before=inspect(config);
    Defaults defs{default_preset(crossfade_id),default_preset(equalizer_id)};
    auto after=patch(before,defs,request);
    if (before==after) return describe(before,defs);
    // Retain SDK-owned names and opaque payloads in-place, including uninstalled DSPs.
    for (const auto& row : after) {
        if (row.original==inserted) break;
        auto index=row.original;
        if (row.data!=before[index].data) {
            dsp_preset_impl p(config.get_item(index));
            p.set_data(row.data.data(),row.data.size());
            config.replace_item(p,index);
        }
    }
    for (size_t i=before.size();i>0;--i) {
        const auto kind=before[i-1].kind;
        if (kind!=Kind::other && find_kind(after,kind)==after.end()) config.remove_item(i-1);
    }
    for (const auto& row : after) if (row.original==inserted) {
        dsp_preset_impl p;
        p.set_owner(row.kind==Kind::crossfade ? crossfade_id : equalizer_id);
        p.set_data(row.data.data(),row.data.size());
        config.add_item(p);
    }
    manager->set_core_settings(config);
    dsp_chain_config_impl actual;
    manager->get_core_settings(actual);
    return describe(inspect(actual),defs);
}
#endif
}
