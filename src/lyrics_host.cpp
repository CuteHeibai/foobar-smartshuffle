#include <foobar2000/SDK/foobar2000.h>
#include <foobar2000/SDK/ui_element.h>
#include <foobar2000/SDK/configStore.h>
#include <oleauto.h>
#include <wrl/client.h>
#include "lyrics_host.hpp"
#include "eslyric_font.hpp"
#include <algorithm>
#include <array>
#include <cstdint>
#include <limits>
#include <fstream>
#include <vector>
#include <stdexcept>
#include <string>

#pragma comment(lib, "oleaut32.lib")

namespace native_ss {
namespace {
bool in_this_process(HWND window) {
    DWORD process = 0;
    return window && IsWindow(window) && GetWindowThreadProcessId(window, &process)
        && process == GetCurrentProcessId();
}
HWND parent_from_json(const nlohmann::json& request) {
    const auto& value = request.at("parent");
    if (!value.is_number_integer() || (value.is_number_integer() && !value.is_number_unsigned() && value.get<int64_t>() < 0))
        throw std::runtime_error("歌词面板父窗口句柄无效");
    const auto raw = value.get<uint64_t>();
    if (raw == 0 || raw > std::numeric_limits<uintptr_t>::max())
        throw std::runtime_error("歌词面板父窗口句柄无效");
    const auto parent = reinterpret_cast<HWND>(static_cast<uintptr_t>(raw));
    if (!in_this_process(parent)) throw std::runtime_error("歌词面板必须属于当前 foobar2000 进程");
    return parent;
}
int dimension(const nlohmann::json& request, const char* key, bool nonnegative) {
    const auto& value = request.at(key);
    if (!value.is_number_integer()) throw std::runtime_error("歌词面板位置与尺寸必须为整数");
    if (value.is_number_unsigned() && value.get<uint64_t>() > static_cast<uint64_t>(std::numeric_limits<int>::max()))
        throw std::runtime_error("歌词面板位置或尺寸超出范围");
    const auto raw = value.get<int64_t>();
    if (raw < (nonnegative ? 0 : std::numeric_limits<int>::min()) || raw > std::numeric_limits<int>::max())
        throw std::runtime_error("歌词面板位置或尺寸超出范围");
    return static_cast<int>(raw);
}
bool eslyric_name(const char* name) {
    std::string normalized = name;
    for (char& c : normalized) if (c >= 'A' && c <= 'Z') c = static_cast<char>(c - 'A' + 'a');
    return normalized == "eslyric";
}
UINT window_dpi(HWND window) {
    // The shipped SDK targets an older _WIN32_WINNT. Resolve the modern API
    // without changing its compatibility macros for the entire component.
    using get_dpi = UINT (WINAPI*)(HWND);
    const auto user32 = GetModuleHandleW(L"user32.dll");
    const auto query = user32 ? reinterpret_cast<get_dpi>(GetProcAddress(user32, "GetDpiForWindow")) : nullptr;
    if (query) { const UINT dpi = query(window); if (dpi) return dpi; }
    const auto dc = GetDC(window);
    if (!dc) return 96;
    const int dpi = GetDeviceCaps(dc, LOGPIXELSY);
    ReleaseDC(window, dc);
    return dpi > 0 ? static_cast<UINT>(dpi) : 96;
}
}

bool request_eslyric_search(std::wstring_view title, std::wstring_view artist) {
    if (title.empty()) return false;
    const auto module = GetModuleHandleW(L"foo_uie_eslyric.dll");
    if (!module) return false;

    // ESLyric exposes registration-free COM when its public title field is evaluated.
    titleformat_object::ptr exposeApi;
    titleformat_compiler::get()->compile_safe(exposeApi, "%esl_expose_api%");
    pfc::string8 exposed;
    if (!playback_control::get()->playback_format_title(nullptr, exposed, exposeApi, nullptr,
            play_control::display_level_basic) || exposed != "1") return false;

    HANDLE context = INVALID_HANDLE_VALUE;
    ULONG_PTR cookie = 0;
    bool activated = false;
    pfc::onLeaving restore_context([&] {
        if (activated) DeactivateActCtx(0, cookie);
        if (context != INVALID_HANDLE_VALUE) ReleaseActCtx(context);
    });
    Microsoft::WRL::ComPtr<IDispatch> control;
    const auto connect = [&] {
        CLSID classId{};
        return SUCCEEDED(CLSIDFromProgID(L"eslyric", &classId)) &&
            SUCCEEDED(CoCreateInstance(classId, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&control)));
    };
    if (!connect()) {
        // The legacy script-control marker exposes ESLyric before the caller's context is active.
        ACTCTXW manifest{sizeof(manifest)};
        manifest.dwFlags = ACTCTX_FLAG_HMODULE_VALID | ACTCTX_FLAG_RESOURCE_NAME_VALID;
        manifest.hModule = module;
        manifest.lpResourceName = ISOLATIONAWARE_MANIFEST_RESOURCE_ID;
        context = CreateActCtxW(&manifest);
        if (context == INVALID_HANDLE_VALUE) return false;
        activated = ActivateActCtx(context, &cookie) != FALSE;
        if (!activated || !connect()) return false;
    }

    wchar_t method[] = L"RequestLyric";
    LPOLESTR name = method;
    DISPID id;
    if (FAILED(control->GetIDsOfNames(IID_NULL, &name, 1, LOCALE_USER_DEFAULT, &id))) return false;
    // IDispatch receives the public (title, artist) parameters in reverse order.
    VARIANT arguments[2]{};
    arguments[0].vt = arguments[1].vt = VT_BSTR;
    arguments[0].bstrVal = SysAllocStringLen(artist.data(), static_cast<UINT>(artist.size()));
    arguments[1].bstrVal = SysAllocStringLen(title.data(), static_cast<UINT>(title.size()));
    bool requested = false;
    if (arguments[0].bstrVal && arguments[1].bstrVal) {
        DISPPARAMS params{arguments, nullptr, 2, 0};
        requested = SUCCEEDED(control->Invoke(id, IID_NULL, LOCALE_USER_DEFAULT, DISPATCH_METHOD, &params, nullptr, nullptr, nullptr));
    }
    for (auto& argument : arguments) VariantClear(&argument);
    return requested;
}

class LyricsHost::Impl : public ui_element_instance_callback_receiver {
public:
    ~Impl() { release(); }
    void set_light(bool light, const nlohmann::json* request=nullptr) {
        const auto color=[&](const char* key, COLORREF fallback)->COLORREF{
            if(!request||!request->contains(key))return fallback;
            const auto& value=request->at(key);
            if(!value.is_number_integer()||value<0||value>0xffffff)throw std::runtime_error("无效的歌词颜色");
            const auto rgb=value.get<unsigned>();
            return RGB(rgb>>16,rgb>>8,rgb);
        };
        const auto base=color("panel_base",light?RGB(255,255,255):RGB(30,30,33));
        const auto ink=color("panel_ink",light?RGB(90,90,95):RGB(194,197,205));
        const auto accent=color("panel_highlight",light?RGB(10,110,240):RGB(152,210,255));
        if(light_==light&&(!request||(base_==base&&ink_==ink&&accent_==accent)))return;
        light_=light;base_=base;ink_=ink;accent_=accent;
        if(healthy()){
            instance_->notify(ui_element_notify_colors_changed,0,nullptr,0);
            if(IsWindow(window_)&&IsWindowVisible(window_))
                RedrawWindow(window_,nullptr,nullptr,RDW_ERASE|RDW_INVALIDATE|RDW_ALLCHILDREN);
        }
    }

    nlohmann::json update(const nlohmann::json& request) {
        if (!core_api::is_main_thread())
            return {{"ready", false}, {"visible", false}, {"error", "歌词面板更新必须在 foobar2000 主线程执行"}};
        try {
            if (!healthy() && instance_.is_valid()) release();
            if (!request.is_object()) throw std::runtime_error("歌词面板请求必须为对象");
            const bool show = request.at("visible").get<bool>();
            // Cleanup/hide can be sent during panel unload without a parent handle.
            if (!show && !request.contains("parent")) {
                set_visible(false);
                error_.clear();
                return status();
            }
            const auto parent = parent_from_json(request);
            if (!show) {
                if (parent_ && parent_ != parent) release();
                set_visible(false);
                error_.clear();
                return status();
            }
            const int x = dimension(request, "x", false), y = dimension(request, "y", false);
            const int width = dimension(request, "w", true), height = dimension(request, "h", true);
            if (parent_ && parent_ != parent) release();
            if (width == 0 || height == 0) {
                set_visible(false);
                error_.clear();
                return status();
            }
            const auto font_size = request.contains("font_size") ? dimension(request, "font_size", true) : 0;
            if (font_size > 100) throw std::runtime_error("歌词字号超出范围");
            // A fullscreen panel has its own dark backdrop, independent of the library theme.
            const auto appearance = request.value("appearance", std::string{});
            if (appearance == "light" || appearance == "dark") set_light(appearance == "light",&request);
            parent_ = parent;
            ensure_font(font_size);
            if (instance_.is_empty()) create();
            if (!healthy()) throw std::runtime_error("ESLyric 未创建有效的歌词子窗口");
            apply_fullscreen_font(font_size);
            const std::array next_bounds{x, y, width, height};
            const bool positionChanged = bounds_ != next_bounds;
            const bool windowVisible = (GetWindowLongPtrW(window_, GWL_STYLE) & WS_VISIBLE) != 0;
            if (positionChanged) {
                UINT flags = SWP_NOACTIVATE | SWP_NOZORDER | SWP_NOCOPYBITS;
                if (!windowVisible) flags |= SWP_NOREDRAW;
                if (!SetWindowPos(window_, nullptr, x, y, width, height, flags))
                    throw std::runtime_error("无法调整歌词面板大小");
                bounds_ = next_bounds;
            }
            apply_window_region(request, windowVisible);
            set_visible(true);
            if (positionChanged)
                RedrawWindow(window_, nullptr, nullptr, RDW_INVALIDATE | RDW_ALLCHILDREN);
            error_.clear();
        } catch (const std::exception& e) {
            error_ = e.what();
            if (!healthy()) release();
        } catch (...) {
            error_ = "ESLyric 面板初始化失败";
            if (!healthy()) release();
        }
        return status();
    }

    nlohmann::json status() {
        // Window destruction also destroys its child HWND. Release the remaining
        // service resources on the next main-thread status/update poll.
        if (core_api::is_main_thread() && instance_.is_valid() && !healthy()) {
            release();
            error_ = "歌词面板父窗口或子窗口已销毁";
        }
        const bool ready = healthy();
        return {{"ready", ready}, {"visible", ready && visible_ && IsWindowVisible(window_) != FALSE},
            {"region_clip", true}, {"clipped", clipped_}, {"font_size", font_size_},
            {"fullscreen_font_configured", !original_font_.empty()},
            {"error", error_},{"appearance",light_?"light":"dark"},{"configuration_yahei_ui",cfgYahei_},
            {"configuration_inter",cfgInter_},{"configuration_segoe_ui",cfgSegoe_},{"configuration_simsun",cfgSimsun_}};
    }

    bool query_color(const GUID& which, t_ui_color& result) override {
        if (which == ui_color_background) result = base_;
        else if (which == ui_color_text) result = ink_;
        else if (which == ui_color_highlight) result = accent_;
        else if (which == ui_color_selection) result = light_?RGB(214,228,252):RGB(34,48,72);
        else if (which == ui_color_darkmode) result = light_?RGB(255,255,255):0;
        else return false;
        return true;
    }
    t_ui_font query_font_ex(const GUID&) override { return font_; }
    bool is_elem_visible(ui_element_instance::ptr item) override {
        if (instance_.is_valid() && item.get_ptr() != instance_.get_ptr()) return false;
        return visible_ && in_this_process(parent_) && IsWindowVisible(parent_) != FALSE;
    }
    bool request_activation(ui_element_instance::ptr item) override {
        // Do not expose a different page, move focus, or show any unrelated window.
        return item.get_ptr() == instance_.get_ptr() && healthy() && visible_
            && IsWindowVisible(window_) != FALSE;
    }

private:
    HWND parent_ = nullptr, window_ = nullptr;
    HFONT font_ = nullptr;
    UINT dpi_ = 0;
    int font_size_ = 0, configured_size_ = 0;
    bool clipped_ = false;
    std::array<int, 4> bounds_{};
    std::array<int, 4> lastRegionBounds_{};
    std::vector<std::array<int, 4>> lastExclusions_;
    bool visible_ = false;
    bool light_ = false;
    COLORREF base_=RGB(30,30,33),ink_=RGB(194,197,205),accent_=RGB(152,210,255);
    bool cfgYahei_ = false, cfgInter_ = false, cfgSegoe_ = false, cfgSimsun_ = false;
    std::string error_;
    std::string lastConfiguration_;
    std::string original_font_;
    ui_element::ptr element_;
    ui_element_instance::ptr instance_;

    void refresh_font_flags(const ui_element_config::ptr& configuration = {}) noexcept {
        try {
            const auto cfg = configuration.is_valid() ? configuration : instance_->get_configuration();
            const std::string_view data = cfg.is_valid() && cfg->get_data_size()
                ? std::string_view(static_cast<const char*>(cfg->get_data()), cfg->get_data_size())
                : std::string_view{};
            cfgYahei_ = data.find("Microsoft YaHei UI") != std::string_view::npos;
            cfgInter_ = data.find("Inter") != std::string_view::npos;
            cfgSegoe_ = data.find("Segoe UI") != std::string_view::npos;
            cfgSimsun_ = data.find("SimSun") != std::string_view::npos;
        } catch (...) {
            cfgYahei_ = cfgInter_ = cfgSegoe_ = cfgSimsun_ = false;
        }
    }
    bool healthy() const {
        return instance_.is_valid() && in_this_process(parent_) && in_this_process(window_)
            && GetParent(window_) == parent_ && (GetWindowLongPtrW(window_, GWL_STYLE) & WS_CHILD) != 0;
    }
    void ensure_font(int fullscreen_size) {
        const UINT effective = window_dpi(parent_);
        if (font_ && dpi_ == effective && font_size_ == fullscreen_size) return;
        const int height = fullscreen_size ? fullscreen_size : MulDiv(16, static_cast<int>(effective), 96);
        const auto replacement = CreateFontW(-height, 0, 0, 0,
            FW_NORMAL, FALSE, FALSE, FALSE, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS,
            CLIP_DEFAULT_PRECIS, fullscreen_size ? ANTIALIASED_QUALITY : CLEARTYPE_QUALITY,
            DEFAULT_PITCH | FF_DONTCARE, L"Microsoft YaHei UI");
        if (!replacement) throw std::runtime_error("无法创建歌词面板字体");
        const auto old = font_;
        font_ = replacement;
        dpi_ = effective;
        font_size_ = fullscreen_size;
        // Both old and new font handles remain valid throughout notification.
        try { if (instance_.is_valid()) instance_->notify(ui_element_notify_font_changed, 0, nullptr, 0); }
        catch (...) { if (old) DeleteObject(old); throw; }
        if (old) DeleteObject(old);
    }
    void apply_fullscreen_font(int size) {
        if (size == configured_size_) return;
        const auto config = instance_->get_configuration();
        const std::string_view data(static_cast<const char*>(config->get_data()), config->get_data_size());
        const auto field = eslyric_find_font(data);
        if (!field) return;
        auto restore = original_font_;
        std::string replacement;
        if (size) {
            if (restore.empty()) restore = data.substr(field->start, field->end - field->start);
            const auto enlarged = eslyric_fullscreen_font(*field, static_cast<unsigned>((size * 5 + 1) / 2));
            if (!enlarged) return;
            replacement = *enlarged;
        } else if (!restore.empty()) {
            replacement = restore;
        } else {
            return;
        }
        const auto updated = eslyric_replace_font(data, *field, replacement);
        instance_->set_configuration(ui_element_config::g_create(element_->get_guid(), updated.data(), updated.size()));
        original_font_ = size ? std::move(restore) : std::string{};
        configured_size_ = size;
        if (const auto child = instance_->get_wnd(); child != window_) {
            window_ = child;
            bounds_ = {};
            lastRegionBounds_ = {};
            lastExclusions_.clear();
            clipped_ = false;
            if (healthy() && (GetWindowLongPtrW(window_, GWL_STYLE) & WS_VISIBLE) != 0)
                ShowWindow(window_, SW_HIDE);
        }
        if (!healthy()) throw std::runtime_error("ESLyric 字体更新后未返回有效窗口");
        refresh_font_flags();
    }
    void apply_window_region(const nlohmann::json& request, bool redraw) {
        const auto [x, y, width, height] = bounds_;
        std::vector<std::array<int, 4>> exclusions;
        if (const auto input = request.find("exclude"); input != request.end()) {
            if (!input->is_array() || input->size() > 8) throw std::runtime_error("歌词遮挡区域无效");
            exclusions.reserve(input->size());
            for (const auto& exclude : *input) {
                const int64_t left = int64_t(dimension(exclude, "x", false)) - x;
                const int64_t top = int64_t(dimension(exclude, "y", false)) - y;
                const int64_t right = left + dimension(exclude, "w", true);
                const int64_t bottom = top + dimension(exclude, "h", true);
                const int l = static_cast<int>(std::clamp<int64_t>(left, 0, width));
                const int t = static_cast<int>(std::clamp<int64_t>(top, 0, height));
                const int r = static_cast<int>(std::clamp<int64_t>(right, 0, width));
                const int b = static_cast<int>(std::clamp<int64_t>(bottom, 0, height));
                if (l < r && t < b) exclusions.push_back({l, t, r, b});
            }
        }
        std::sort(exclusions.begin(), exclusions.end());
        exclusions.erase(std::unique(exclusions.begin(), exclusions.end()), exclusions.end());
        if (exclusions == lastExclusions_ && bounds_ == lastRegionBounds_) return;

        using Region = std::unique_ptr<std::remove_pointer_t<HRGN>, decltype(&DeleteObject)>;
        Region region(nullptr, DeleteObject);
        if (!exclusions.empty()) {
            region.reset(CreateRectRgn(0, 0, width, height));
            if (!region) throw std::runtime_error("无法计算歌词窗口可见区域");
            for (const auto& [l, t, r, b] : exclusions) {
                Region cut(CreateRectRgn(l, t, r, b), DeleteObject);
                if (!cut || CombineRgn(region.get(), region.get(), cut.get(), RGN_DIFF) == ERROR)
                    throw std::runtime_error("无法计算歌词窗口可见区域");
            }
        }
        if (region || clipped_) {
            if (!SetWindowRgn(window_, region.get(), redraw ? TRUE : FALSE))
                throw std::runtime_error("无法更新歌词窗口可见区域");
            clipped_ = bool(region);
            region.release(); // SetWindowRgn takes ownership.
        }
        // Track the applied region separately so a failed request can retry after a resize.
        lastRegionBounds_ = bounds_;
        lastExclusions_ = std::move(exclusions);
    }
    void create() {
        service_enum_t<ui_element> entries;
        ui_element::ptr candidate;
        while (entries.next(candidate)) {
            pfc::string8 name;
            candidate->get_name(name);
            if (eslyric_name(name.c_str())) { element_ = candidate; break; }
        }
        if (element_.is_empty()) throw std::runtime_error("未找到 ESLyric UI 元素，请安装并启用 foo_uie_eslyric");
        auto config = element_->get_default_configuration();
        if (config.is_empty()) throw std::runtime_error("ESLyric 未提供默认面板配置");
        auto store=fb2k::configStore::get();
        auto saved=store->getConfigBlob("smartshuffle.lyrics.panel.config");
        if(!saved->size())saved=store->getConfigBlob("ui.elem.36A795A3-110B-4398-995A-84CEA2B13427.config");
        if(saved->size())config=ui_element_config::g_create(element_->get_guid(),saved->data(),saved->size());
        visible_ = true;
        instance_ = element_->instantiate(parent_, config, ui_element_instance_callback_get_ptr());
        if (instance_.is_empty()) throw std::runtime_error("ESLyric 未返回面板实例");
        window_ = instance_->get_wnd();
        if (window_ && (GetWindowLongPtrW(window_, GWL_STYLE) & WS_VISIBLE) != 0)
            ShowWindow(window_, SW_HIDE);
        if(window_){
            SetWindowLongPtrW(window_,GWL_STYLE,GetWindowLongPtrW(window_,GWL_STYLE)&~WS_BORDER);
            SetWindowLongPtrW(window_,GWL_EXSTYLE,GetWindowLongPtrW(window_,GWL_EXSTYLE)&~(WS_EX_CLIENTEDGE|WS_EX_STATICEDGE));
        }
        if (!healthy()) throw std::runtime_error("ESLyric 未将歌词窗口创建在请求的主题面板内");
        instance_->notify(ui_element_notify_colors_changed, 0, nullptr, 0);
        instance_->notify(ui_element_notify_font_changed, 0, nullptr, 0);
        refresh_font_flags();
        // Force an initial visibility notification through set_visible().
        visible_ = false;
    }
    void set_visible(bool visible) {
        const bool changed = visible_ != visible;
        visible_ = visible;
        if (!healthy()) return;
        const bool windowVisible = (GetWindowLongPtrW(window_, GWL_STYLE) & WS_VISIBLE) != 0;
        if (!visible && (changed || windowVisible)) persist_configuration();
        if (changed) instance_->notify(ui_element_notify_visibility_changed, visible ? 1 : 0, nullptr, 0);
        if (((GetWindowLongPtrW(window_, GWL_STYLE) & WS_VISIBLE) != 0) != visible)
            ShowWindow(window_, visible ? SW_SHOWNOACTIVATE : SW_HIDE);
    }
    void persist_configuration() noexcept {
        if(instance_.is_empty())return;
        try{
            const auto cfg=instance_->get_configuration();
            if(cfg.is_empty())return;
            refresh_font_flags(cfg);
            std::string data(static_cast<const char*>(cfg->get_data()),cfg->get_data_size());
            if (!original_font_.empty()) {
                const auto field = eslyric_find_font(data);
                if (!field) return;
                data = eslyric_replace_font(data, *field, original_font_);
            }
            if(data!=lastConfiguration_){fb2k::configStore::get()->setConfigBlob("smartshuffle.lyrics.panel.config",data.data(),data.size());lastConfiguration_=std::move(data);}
        }catch(...){}
    }
    void release() noexcept {
        persist_configuration();
        visible_ = false;
        // SDK explicitly permits destroying the instance window before releasing
        // its service. Keep callback and font valid for WM_DESTROY and its destructor.
        if (window_ && in_this_process(window_) && GetParent(window_) == parent_)
            DestroyWindow(window_);
        window_ = nullptr;
        instance_.release();
        element_.release();
        ui_element_instance_callback_release();
        if (font_) DeleteObject(font_);
        font_ = nullptr;
        dpi_ = 0;
        font_size_ = configured_size_ = 0;
        cfgYahei_ = cfgInter_ = cfgSegoe_ = cfgSimsun_ = false;
        original_font_.clear();
        bounds_ = {};
        lastRegionBounds_ = {};
        lastExclusions_.clear();
        clipped_ = false;
        parent_ = nullptr;
    }
};

LyricsHost::LyricsHost() : impl_(std::make_unique<Impl>()) {}
LyricsHost::~LyricsHost() = default;
nlohmann::json LyricsHost::update(const nlohmann::json& request) { return impl_->update(request); }
nlohmann::json LyricsHost::status() const { return impl_->status(); }
void LyricsHost::set_light(bool light) { impl_->set_light(light); }
}
