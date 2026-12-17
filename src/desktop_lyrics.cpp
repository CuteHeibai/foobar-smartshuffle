#include "desktop_lyrics.hpp"

#include <windowsx.h>
#include <gdiplus.h>
#include <shlwapi.h>
#pragma comment(lib, "shlwapi.lib")
#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <utility>
#include <vector>

namespace native_ss::desktop_lyrics {
namespace {
using namespace Gdiplus;
using Clock = std::chrono::steady_clock;
constexpr UINT_PTR frame_timer = 1;
constexpr UINT reflow_message = WM_APP + 1;
constexpr DWORD window_style = WS_EX_TOPMOST | WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;
bool key_held(int key) { return (GetAsyncKeyState(key) & 0x8000) != 0; }

class DpiScope {
public:
    DpiScope() : previous_(SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2)) {}
    ~DpiScope() { if (previous_) SetThreadDpiAwarenessContext(previous_); }
private:
    DPI_AWARENESS_CONTEXT previous_;
};

class Surface {
public:
    ~Surface() { reset(); }

    void reset() {
        if (previous_) SelectObject(dc_, previous_);
        if (bitmap_) DeleteObject(bitmap_);
        if (dc_) DeleteDC(dc_);
        dc_ = nullptr;
        previous_ = nullptr;
        bitmap_ = nullptr;
        pixels_ = nullptr;
        size_ = {};
    }

    bool resize(int width, int height) {
        if (dc_ && size_.cx == width && size_.cy == height) return true;
        reset();
        BITMAPINFO info{};
        info.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
        info.bmiHeader.biWidth = width;
        info.bmiHeader.biHeight = -height;
        info.bmiHeader.biPlanes = 1;
        info.bmiHeader.biBitCount = 32;
        info.bmiHeader.biCompression = BI_RGB;
        dc_ = CreateCompatibleDC(nullptr);
        if (dc_) bitmap_ = CreateDIBSection(dc_, &info, DIB_RGB_COLORS, &pixels_, nullptr, 0);
        if (bitmap_) previous_ = SelectObject(dc_, bitmap_);
        if (!previous_ || previous_ == HGDI_ERROR) {
            previous_ = nullptr;
            reset();
            return false;
        }
        size_ = {width, height};
        return true;
    }

    bool paint(HWND window, const RECT& rect, BYTE opacity, const auto& draw) {
        if (!resize(rect.right - rect.left, rect.bottom - rect.top)) return false;
        {
            Bitmap bitmap(size_.cx, size_.cy, size_.cx * 4, PixelFormat32bppPARGB, static_cast<BYTE*>(pixels_));
            Graphics canvas(&bitmap);
            canvas.SetSmoothingMode(SmoothingModeAntiAlias);
            canvas.SetPixelOffsetMode(PixelOffsetModeHalf);
            canvas.SetTextRenderingHint(TextRenderingHintAntiAliasGridFit);
            draw(canvas);
        }
        POINT destination{rect.left, rect.top}, source{};
        BLENDFUNCTION blend{AC_SRC_OVER, 0, opacity, AC_SRC_ALPHA};
        return UpdateLayeredWindow(window, nullptr, &destination, &size_, dc_, &source, 0, &blend, ULW_ALPHA) != FALSE;
    }

private:
    HDC dc_{};
    HGDIOBJ previous_{};
    HBITMAP bitmap_{};
    void* pixels_{};
    SIZE size_{};
};

struct Spring {
    double value = 0;
    double velocity = 0;
    double target = 0;
    Clock::time_point sampled = Clock::now();

    void snap(double to, Clock::time_point now) { value = target = to; velocity = 0; sampled = now; }
    bool active() const { return value != target || velocity != 0; }
    void advance(Clock::time_point now, double omega, double damping) {
        const double elapsed = std::chrono::duration<double>(now - sampled).count();
        sampled = now;
        if (!active() || elapsed <= 0) return;
        const double decay = omega * damping;
        const double angular = omega * std::sqrt(1 - damping * damping);
        const double exponential = std::exp(-decay * elapsed);
        const double cosine = std::cos(angular * elapsed);
        const double sine = std::sin(angular * elapsed) / angular;
        const double displacement = value - target;
        value = target + exponential * (displacement * cosine + (velocity + decay * displacement) * sine);
        velocity = exponential * (velocity * cosine - (decay * velocity + omega * omega * displacement) * sine);
        if (std::abs(value - target) < .003 && std::abs(velocity) < .09) snap(target, now);
    }
};

BYTE alpha(int maximum, double fraction) {
    return static_cast<BYTE>(std::lround(maximum * std::clamp(fraction, 0.0, 1.0)));
}

std::wstring wide(std::string_view text) {
    if (text.empty()) return {};
    const int length = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text.data(), int(text.size()), nullptr, 0);
    if (!length) return {};
    std::wstring output(length, 0);
    MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text.data(), int(text.size()), output.data(), length);
    return output;
}

const wchar_t* lyric_font(std::wstring_view line) {
    for (wchar_t c : line) if (c >= 0x3040 && c <= 0x30ff) return L"Yu Gothic UI";
    for (wchar_t c : line) if (c >= 0xac00 && c <= 0xd7af) return L"Malgun Gothic";
    for (wchar_t c : line) if (c >= 0x2e80 && c <= 0x9fff) return L"Microsoft YaHei UI";
    return L"Segoe UI";
}

constexpr std::array presets{"apple_blue", "apple_white", "cover", "gold", "mint", "netease_red"};
constexpr std::array<ARGB, presets.size()> accents{0xff74bdff, 0xffffffff, 0xff74bdff, 0xffffc46b, 0xff73e2c1, 0xffff6f79};
constexpr std::array modes{"bilingual", "double", "single"};
constexpr std::array mode_labels{L"双语", L"双行", L"单行"};

std::size_t option_index(const auto& options, std::string_view value) {
    const auto match = std::find(options.begin(), options.end(), value);
    return match == options.end() ? 0 : static_cast<std::size_t>(match - options.begin());
}

void round_rect(GraphicsPath& path, RectF rect, float radius) {
    const float d = radius * 2;
    path.AddArc(rect.X, rect.Y, d, d, 180, 90);
    path.AddArc(rect.GetRight() - d, rect.Y, d, d, 270, 90);
    path.AddArc(rect.GetRight() - d, rect.GetBottom() - d, d, d, 0, 90);
    path.AddArc(rect.X, rect.GetBottom() - d, d, d, 90, 90);
    path.CloseFigure();
}

struct TextShape {
    GraphicsPath path;
    RectF bounds;
    std::vector<std::pair<double, double>> word_edges;

    void build(Graphics& canvas, std::string_view utf8, const RectF& box, float size, bool bold,
               const LyricsDocument& doc, int line_index) {
        path.Reset();
        bounds = {};
        word_edges.clear();
        auto text = wide(utf8);
        if (text.empty()) return;
        // The overlay shows one ellipsized row, so there is no need to shape a full oversized tag.
        if (text.size() > 512) {
            text.resize(IS_HIGH_SURROGATE(text[511]) ? 511 : 512);
            text += L'…';
        }
        FontFamily preferred(lyric_font(text));
        const auto* family = preferred.GetLastStatus() == Ok ? &preferred : FontFamily::GenericSansSerif();
        const int style = bold && family->IsStyleAvailable(FontStyleBold) ? FontStyleBold : FontStyleRegular;
        StringFormat format(StringFormat::GenericTypographic());
        format.SetAlignment(StringAlignmentCenter);
        format.SetLineAlignment(StringAlignmentCenter);
        format.SetFormatFlags(StringFormatFlagsNoWrap | StringFormatFlagsMeasureTrailingSpaces);
        format.SetTrimming(StringTrimmingEllipsisCharacter);
        // Fit once per row. Preserve a readable minimum and let GDI+ ellipsize extreme tags.
        Font preferred_size(family, size, style, UnitPixel);
        RectF extent;
        if (canvas.MeasureString(text.data(), static_cast<INT>(text.size()), &preferred_size,
                                 PointF{}, &format, &extent) == Ok && extent.Width > box.Width) {
            size *= std::max(.72f, box.Width / extent.Width);
        }
        path.AddString(text.data(), static_cast<int>(text.size()), family, style, size, box, &format);
        path.GetBounds(&bounds);
        if (line_index < 0 || bounds.Width <= 0) return;
        const auto& words = doc.lines[static_cast<std::size_t>(line_index)].words;
        if (words.empty()) return;

        // Map enhanced LRC character boundaries to the actual text advances (e.g. "i" and "W").
        std::vector<INT> offsets{0};
        for (std::size_t at = 0; at < text.size();) {
            at += IS_HIGH_SURROGATE(text[at]) && at + 1 < text.size() ? 2 : 1;
            offsets.push_back(static_cast<INT>(at));
        }
        const auto count = static_cast<double>(offsets.size() - 1);
        Font font(family, size, style, UnitPixel);
        PointF origin;
        RectF measured;
        StringFormat advance_format(StringFormat::GenericTypographic());
        advance_format.SetFormatFlags(StringFormatFlagsNoWrap | StringFormatFlagsMeasureTrailingSpaces);
        canvas.MeasureString(text.data(), static_cast<INT>(text.size()), &font, origin, &advance_format, &measured);
        const double visible_width = std::min<double>(box.Width, measured.Width);
        if (visible_width <= 0) return;
        word_edges.emplace_back(0.0, 0.0);
        for (const auto& word : words) {
            const auto end = static_cast<std::size_t>(word.char_start) + word.char_count;
            if (!end || end >= offsets.size() - 1) break;
            canvas.MeasureString(text.data(), offsets[end], &font, origin, &advance_format, &measured);
            const double edge = std::clamp(measured.Width / visible_width, word_edges.back().second, 1.0);
            word_edges.emplace_back(static_cast<double>(end) / count, edge);
            if (edge >= 1) break;
        }
        word_edges.emplace_back(1.0, 1.0);
    }

    double fill(double progress) const {
        if (word_edges.empty()) return progress;
        const auto next = std::upper_bound(word_edges.begin(), word_edges.end(), progress,
            [](double position, const auto& edge) { return position < edge.first; });
        if (next == word_edges.end()) return 1;
        const auto before = std::prev(next);
        const double part = (progress - before->first) / (next->first - before->first);
        return std::lerp(before->second, next->second, part);
    }

    void draw(Graphics& canvas, float scale, float shift, double opacity, ARGB accent,
              double fill_fraction, bool secondary, bool gradient_fill = false) {
        if (bounds.Width <= 0 || opacity <= .002) return;
        const auto old = canvas.Save();
        canvas.TranslateTransform(0, shift + scale * 1.4f);
        Pen shadow(Color(alpha(104, opacity), 0, 0, 0), scale * 3.8f);
        shadow.SetLineJoin(LineJoinRound);
        canvas.DrawPath(&shadow, &path);
        canvas.TranslateTransform(0, -scale * 1.4f);
        Pen outline(Color(alpha(220, opacity), 18, 19, 22), scale * (secondary ? 1.9f : 2.5f));
        outline.SetLineJoin(LineJoinRound);
        canvas.DrawPath(&outline, &path);
        SolidBrush text(Color(alpha(secondary ? 215 : 238, opacity), 239, 244, 252));
        canvas.FillPath(&text, &path);
        if (fill_fraction > 0 && !secondary) {
            const auto tint = Color(accent);
            const Color start(alpha(255, opacity), tint.GetR(), tint.GetG(), tint.GetB());
            auto light = [](BYTE channel) { return static_cast<BYTE>(channel + (255 - channel) / 3); };
            const Color finish(alpha(255, opacity), light(tint.GetR()), light(tint.GetG()), light(tint.GetB()));
            canvas.SetClip(RectF(bounds.X, bounds.Y - 1, bounds.Width * static_cast<float>(fill_fraction),
                                 bounds.Height + 2), CombineModeIntersect);
            if (gradient_fill) {
                LinearGradientBrush gradient(PointF(bounds.X, 0), PointF(bounds.GetRight(), 0), start, finish);
                canvas.FillPath(&gradient, &path);
            } else {
                SolidBrush highlight(start);
                canvas.FillPath(&highlight, &path);
            }
        }
        canvas.Restore(old);
    }
};

enum class Action { previous, play, next, mode, smaller, larger, color, earlier, later, lock, close };
struct Control { Action action; float width; const wchar_t* label; };
constexpr std::array controls{
    Control{Action::previous, 28, nullptr}, Control{Action::play, 32, nullptr},
    Control{Action::next, 28, nullptr}, Control{Action::mode, 44, nullptr},
    Control{Action::smaller, 30, L"A−"}, Control{Action::larger, 30, L"A+"},
    Control{Action::color, 26, nullptr}, Control{Action::earlier, 44, L"−0.1s"},
    Control{Action::later, 44, L"+0.1s"}, Control{Action::lock, 28, nullptr},
    Control{Action::close, 28, nullptr},
};
constexpr float controls_width = 362;
} // namespace

uint32_t cover_accent(const void* bytes, size_t length) {
    if (!bytes || !length || length > 24 * 1024 * 1024) return 0;
    GdiplusStartupInput input;
    ULONG_PTR token{};
    if (GdiplusStartup(&token, &input, nullptr) != Ok) return 0;
    struct Session { ULONG_PTR token; ~Session() { GdiplusShutdown(token); } } session{token};
    auto release = [](IStream* s) { s->Release(); };
    std::unique_ptr<IStream, decltype(release)> stream(
        SHCreateMemStream(static_cast<const BYTE*>(bytes), static_cast<UINT>(length)), release);
    if (!stream) return 0;
    Bitmap cover(stream.get());
    if (cover.GetLastStatus() != Ok || uint64_t(cover.GetWidth()) * cover.GetHeight() > 32000000) return 0;
    Bitmap sample(16, 16);
    {
        Graphics g(&sample);
        g.SetInterpolationMode(InterpolationModeNearestNeighbor);
        if (g.DrawImage(&cover, 0, 0, 16, 16) != Ok) return 0;
    }
    // Stronger colors outweigh white borders, lettering and dark neutral backgrounds.
    double r = 0, g = 0, b = 0;
    for (int y = 0; y < 16; ++y) for (int x = 0; x < 16; ++x) {
        Color pixel;
        if (sample.GetPixel(x, y, &pixel) != Ok || pixel.GetA() < 32) continue;
        const auto [lo, hi] = std::minmax({pixel.GetR(), pixel.GetG(), pixel.GetB()});
        const double weight = (hi - lo) * (hi - lo);
        r += weight * pixel.GetR();
        g += weight * pixel.GetG();
        b += weight * pixel.GetB();
    }
    const double low = std::min({r, g, b}), high = std::max({r, g, b});
    if (high - low <= .1 * high) return 0;
    auto channel = [&](double value) { return static_cast<BYTE>(132 + 123 * (value - low) / (high - low)); };
    return Color(255, channel(r), channel(g), channel(b)).GetValue();
}

struct DesktopLyricsWindow::Impl {
    explicit Impl(Callbacks handlers, HWND anchor_window)
        : callbacks(std::move(handlers)), anchor(anchor_window) {}

    Callbacks callbacks;
    HWND anchor{};
    HWND window{};
    HINSTANCE instance{};
    std::wstring class_name;
    ULONG_PTR gdiplus{};
    Surface surface;
    Config config = default_config();
    LyricsDocument document;
    Clock::time_point search_until{};
    uint32_t cover_color{};
    ARGB accent_color() const {
        if (config.color_preset == "cover" && cover_color) return cover_color;
        return accents[option_index(presets, config.color_preset)];
    }
    RECT bounds{};
    UINT dpi = 96;
    bool visible = false, attempted = false, timer = false, dirty = true, state_changed = false;
    bool playing = false, paused = false, animations = true, tracking_mouse = false;
    bool hover_escape_held = false, hover_cancelled = false;
    int64_t position_ms = 0;
    Clock::time_point sampled = Clock::now();
    int line_index = -1, outgoing = -1;
    Spring hover, line;
    int hovered_control = -1, pressed_control = -1;

    struct LineShapes {
        int index = -2;
        TextShape primary, secondary;
    };
    std::unique_ptr<LineShapes> current_shapes, old_shapes;

    struct PaintState {
        int index, outgoing, karaoke, line_t, hover_t;
        bool operator==(const PaintState&) const = default;
    };
    std::optional<PaintState> painted;
    enum class Gesture { move, left, right };
    struct Drag {
        Gesture gesture;
        POINT cursor;
        RECT starting;
        Config preview;
        UINT dpi;
        HMONITOR monitor;
        bool moved = false, escape_held = false, enter_held = false;
    };
    std::optional<Drag> drag;

    static LRESULT CALLBACK window_proc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) noexcept {
        auto* self = reinterpret_cast<Impl*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
        if (msg == WM_NCCREATE) {
            self = static_cast<Impl*>(reinterpret_cast<CREATESTRUCTW*>(lp)->lpCreateParams);
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(self));
            self->window = hwnd;
        }
        if (msg == WM_NCDESTROY) {
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
            if (self) self->window = nullptr;
            return DefWindowProcW(hwnd, msg, wp, lp);
        }
        if (self) {
            try { return self->handle(msg, wp, lp); }
            catch (...) { self->dirty = true; return 0; }
        }
        return DefWindowProcW(hwnd, msg, wp, lp);
    }

    float scale() const { return dpi / 96.0f; }

    MONITORINFO work_area(const Config& placement) const {
        RECT reference{};
        if (anchor) GetWindowRect(anchor, &reference);
        const POINT point{placement.x.value_or(reference.left), placement.y.value_or(reference.top)};
        const auto monitor = drag ? drag->monitor : placement.x || placement.y
            ? MonitorFromPoint(point, MONITOR_DEFAULTTONEAREST)
            : MonitorFromWindow(anchor, MONITOR_DEFAULTTOPRIMARY);
        MONITORINFO info{sizeof(info)};
        if (!GetMonitorInfoW(monitor, &info)) SystemParametersInfoW(SPI_GETWORKAREA, 0, &info.rcWork, 0);
        if (IsRectEmpty(&info.rcWork)) info.rcWork = {0, 0, 1, 1};
        return info;
    }

    void motion_policy() {
        BOOL enabled = TRUE;
        SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, &enabled, 0);
        animations = enabled != FALSE;
    }

    bool create_window() {
        if (window) return true;
        if (attempted) return false;
        attempted = true;
        if (!gdiplus) {
            GdiplusStartupInput input;
            if (GdiplusStartup(&gdiplus, &input, nullptr) != Ok) return false;
        }
        if (class_name.empty()) {
            GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
                reinterpret_cast<LPCWSTR>(&window_proc), &instance);
            std::wstring name = L"SmartShuffleDesktopLyrics_" + std::to_wstring(reinterpret_cast<uintptr_t>(this));
            WNDCLASSEXW wc{sizeof(wc)};
            wc.lpfnWndProc = window_proc;
            wc.hInstance = instance;
            wc.hCursor = LoadCursor(nullptr, IDC_ARROW);
            wc.lpszClassName = name.c_str();
            if (!RegisterClassExW(&wc)) return false;
            class_name = std::move(name);
        }
        DpiScope dpi_context;
        const auto work = work_area(config).rcWork;
        const DWORD extended = window_style | (config.locked ? WS_EX_TRANSPARENT : 0);
        current_shapes = std::make_unique<LineShapes>();
        old_shapes = std::make_unique<LineShapes>();
        const HWND created = CreateWindowExW(extended, class_name.c_str(), L"Smart Shuffle · 桌面歌词",
            WS_POPUP, work.left, work.top, 1, 1, nullptr, nullptr, instance, this);
        if (!created) return false;
        if (const UINT actual = GetDpiForWindow(created)) dpi = actual;
        motion_policy();
        reflow();
        return true;
    }

    void reflow() {
        if (!window) return;
        DpiScope dpi_context;
        const Config& placement = drag ? drag->preview : config;
        const auto work = work_area(placement).rcWork;
        const LONG width = std::clamp<LONG>(MulDiv(placement.width, dpi, 96), 1L, std::max(1L, work.right - work.left));
        const int text_height = config.font_size * (config.mode == "single" ? 19 : 33) / 10;
        const LONG height = std::clamp<LONG>(MulDiv(58 + text_height, dpi, 96), 1L, std::max(1L, work.bottom - work.top));
        const LONG left = std::clamp<LONG>(placement.x.value_or(work.left + (work.right - work.left - width) / 2),
                                          work.left, work.right - width);
        const LONG top = std::clamp<LONG>(placement.y.value_or(work.bottom - height - MulDiv(54, dpi, 96)),
                                         work.top, work.bottom - height);
        const RECT next{left, top, left + width, top + height};
        if (EqualRect(&next, &bounds)) return;
        if (width != bounds.right - bounds.left || height != bounds.bottom - bounds.top) invalidate_shapes();
        bounds = next;
        SetWindowPos(window, HWND_TOPMOST, left, top, width, height, SWP_NOACTIVATE | SWP_NOOWNERZORDER);
        dirty = true;
    }

    void invalidate_shapes() {
        if (current_shapes) current_shapes->index = -2;
        if (old_shapes) old_shapes->index = -2;
        dirty = true;
    }

    void manage_timer(bool wanted) {
        if (window && wanted != timer) {
            if (wanted) timer = SetTimer(window, frame_timer, 33, nullptr) != 0;
            else { KillTimer(window, frame_timer); timer = false; }
        }
    }

    int64_t position(Clock::time_point now) const {
        if (playing && !paused) return position_ms + std::chrono::duration_cast<std::chrono::milliseconds>(now - sampled).count();
        return position_ms;
    }

    void apply(const Config& next) {
        if (drag) finish_drag(false, false);
        pressed_control = hovered_control = -1;
        if (next.locked || !next.enabled) {
            hover.snap(0, Clock::now());
            if (GetCapture() == window && window) ReleaseCapture();
        }
        config = next;
        if (!config.enabled || !config.auto_search_eslyric) search_until = {};
        attempted = false;
        if (window) {
            const LONG_PTR extended = window_style | (config.locked ? WS_EX_TRANSPARENT : 0);
            if (GetWindowLongPtrW(window, GWL_EXSTYLE) != extended) {
                SetWindowLongPtrW(window, GWL_EXSTYLE, extended);
                SetWindowPos(window, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED);
            }
            reflow();
        }
        invalidate_shapes();
        refresh(true);
    }

    void set_document(LyricsDocument next) {
        if (document == next) return;
        document = std::move(next);
        search_until = {};
        line_index = outgoing = -1;
        attempted = false;
        invalidate_shapes();
        state_changed = true;
        refresh(true);
    }

    void set_playback(bool active, bool is_paused, int64_t time, bool discontinuous) {
        const bool changed = playing != active || paused != is_paused;
        playing = active;
        if (!active) search_until = {};
        paused = is_paused;
        // The host may still report drained audio after a pause. Only a seek can move a paused frame.
        if (!paused || changed || discontinuous) {
            position_ms = std::max<int64_t>(0, time);
            sampled = Clock::now();
        }
        const bool cancelled_hover = cancel_hover_on_escape();
        if (changed || discontinuous || cancelled_hover || (!timer && visible)) {
            dirty = dirty || changed;
            refresh(discontinuous || paused);
        }
    }

    void hide() {
        if (!visible) return;
        if (drag) finish_drag(false, false);
        pressed_control = hovered_control = -1;
        if (GetCapture() == window) ReleaseCapture();
        hover.snap(0, Clock::now());
        if (tracking_mouse) {
            TRACKMOUSEEVENT event{sizeof(event), TME_CANCEL | TME_LEAVE, window, 0};
            TrackMouseEvent(&event);
        }
        tracking_mouse = false;
        hover_cancelled = false;
        manage_timer(false);
        ShowWindow(window, SW_HIDE);
        visible = false;
        state_changed = true;
        surface.reset();
        painted.reset();
    }

    RectF control_bounds(std::size_t index) const {
        const float width = static_cast<float>(bounds.right - bounds.left);
        const float unit = std::min(scale(), width / (controls_width + 30));
        float x = (width - controls_width * unit) * .5f;
        for (std::size_t i = 0; i < index; ++i) x += controls[i].width * unit;
        return {x, 12 * scale(), controls[index].width * unit, 27 * scale()};
    }

    int control_at(POINT point) const {
        if (hover.value < .25 || hover_cancelled || config.locked) return -1;
        for (std::size_t i = 0; i < controls.size(); ++i) {
            if (control_bounds(i).Contains(static_cast<float>(point.x), static_cast<float>(point.y))) return static_cast<int>(i);
        }
        return -1;
    }

    void draw_controls(Graphics& canvas, double opacity) const {
        const auto left = control_bounds(0);
        const auto right = control_bounds(controls.size() - 1);
        const float pad = 5 * scale();
        const RectF panel{left.X - pad, left.Y - 2 * scale(),
                          right.GetRight() - left.X + pad * 2, left.Height + 4 * scale()};
        GraphicsPath capsule;
        round_rect(capsule, panel, panel.Height * .5f);
        SolidBrush capsule_fill(Color(alpha(138, opacity), 12, 15, 21));
        canvas.FillPath(&capsule_fill, &capsule);
        const auto accent = Color(accent_color());
        FontFamily family(L"Microsoft YaHei UI");
        const auto* label_family = family.GetLastStatus() == Ok ? &family : FontFamily::GenericSansSerif();
        Font font(label_family, 12 * scale(), FontStyleRegular, UnitPixel);
        StringFormat format;
        format.SetAlignment(StringAlignmentCenter);
        format.SetLineAlignment(StringAlignmentCenter);
        SolidBrush foreground(Color(alpha(248, opacity), 248, 249, 252));
        Pen stroke(Color(alpha(248, opacity), 248, 249, 252), 1.4f * scale());
        stroke.SetStartCap(LineCapRound);
        stroke.SetEndCap(LineCapRound);
        for (std::size_t i = 0; i < controls.size(); ++i) {
            const auto box = control_bounds(i);
            const auto action = controls[i].action;
            if (static_cast<int>(i) == hovered_control || static_cast<int>(i) == pressed_control) {
                GraphicsPath highlight;
                round_rect(highlight, RectF(box.X + 1, box.Y, box.Width - 2, box.Height), box.Height * .35f);
                SolidBrush fill(Color(alpha(static_cast<int>(i) == pressed_control ? 61 : 36, opacity), 255, 255, 255));
                canvas.FillPath(&fill, &highlight);
            }
            const auto label = action == Action::mode ? mode_labels[option_index(modes, config.mode)] : controls[i].label;
            if (label) {
                canvas.DrawString(label, -1, &font, box, &format, &foreground);
                continue;
            }
            const float x = box.X + box.Width * .5f, y = box.Y + box.Height * .5f, s = scale();
            if (action == Action::color) {
                SolidBrush swatch(Color(alpha(255, opacity), accent.GetR(), accent.GetG(), accent.GetB()));
                canvas.FillEllipse(&swatch, x - 5 * s, y - 5 * s, 10 * s, 10 * s);
            } else if (action == Action::lock) {
                canvas.DrawArc(&stroke, x - 3 * s, y - 7 * s, 6 * s, 8 * s, 180, 180);
                canvas.DrawRectangle(&stroke, x - 5 * s, y - 1 * s, 10 * s, 7 * s);
            } else if (action == Action::close) {
                canvas.DrawLine(&stroke, x - 4 * s, y - 4 * s, x + 4 * s, y + 4 * s);
                canvas.DrawLine(&stroke, x - 4 * s, y + 4 * s, x + 4 * s, y - 4 * s);
            } else if (action == Action::play && !paused) {
                for (float offset : {-2.5f, 2.5f}) canvas.DrawLine(&stroke, x + offset * s, y - 5 * s, x + offset * s, y + 5 * s);
            } else {
                const float direction = action == Action::previous ? -1.f : 1.f;
                const PointF points[]{{x - 4 * s * direction, y - 5 * s},
                    {x + 4 * s * direction, y}, {x - 4 * s * direction, y + 5 * s}};
                canvas.FillPolygon(&foreground, points, 3);
                if (action != Action::play) canvas.DrawLine(&stroke, x + 5 * s * direction, y - 5 * s,
                                                            x + 5 * s * direction, y + 5 * s);
            }
        }
    }

    void prepare_shapes(Graphics& canvas, LineShapes& shapes, int index, std::string_view primary,
                        std::string_view translation, std::string_view next) {
        if (index == shapes.index) return;
        shapes.index = index;
        const float s = scale(), font_px = config.font_size * dpi / 72.f;
        const float width = static_cast<float>(bounds.right - bounds.left);
        const RectF main_box(10 * s, 43 * s, std::max(1.f, width - 20 * s), font_px * 1.38f);
        const RectF second_box(main_box.X, main_box.GetBottom(), main_box.Width, font_px);
        shapes.primary.build(canvas, primary, main_box, font_px, config.font_bold, document, index);
        const auto secondary = config.mode == "single" ? std::string_view{} :
            config.mode == "bilingual" && !translation.empty() ? translation : next;
        shapes.secondary.build(canvas, secondary, second_box, font_px * .75f, false, document, -1);
    }

    bool paint(const auto& lyrics_frame, const PaintState& state, double progress) {
        const bool drawn = surface.paint(window, bounds, alpha(255, config.opacity), [&](Graphics& canvas) {
            // Nonzero backing alpha keeps the unlocked transparent area hittable for the toolbar and drag.
            canvas.Clear(Color(config.locked ? 0 : 3, 0, 0, 0));
            const float width = static_cast<float>(bounds.right - bounds.left);
            const float height = static_cast<float>(bounds.bottom - bounds.top), s = scale();
            const double hud = std::clamp(hover.value, 0.0, 1.0);
            if (hud > .002) {
                const auto base = canvas.Save();
                const float shrink = static_cast<float>(std::clamp(.98 + .02 * hover.value, .98, 1.003));
                canvas.TranslateTransform(width * (1 - shrink) * .5f, height * (1 - shrink) * .5f);
                canvas.ScaleTransform(shrink, shrink);
                const RectF box(3 * s, 3 * s, width - 6 * s, height - 6 * s);
                if (box.Width > 0 && box.Height > 0) {
                    GraphicsPath panel;
                    round_rect(panel, box, std::min({18 * s, box.Width * .5f, box.Height * .5f}));
                    SolidBrush glass(Color(alpha(189, hud), 24, 26, 30));
                    Pen rim(Color(alpha(36, hud), 255, 255, 255), s);
                    canvas.FillPath(&glass, &panel);
                    canvas.DrawPath(&rim, &panel);
                }
                draw_controls(canvas, hud);
                canvas.Restore(base);
            }
            const auto tint = accent_color();
            if (document.lines.empty()) {
                TextShape status;
                status.build(canvas, "正在查找歌词…", RectF(0, 43*s, width, height-43*s),
                             20*s, false, document, -1);
                status.draw(canvas, s, 0, 1, tint, 0, true);
                return;
            }
            const bool gradient = config.experimental_lyrics && config.karaoke_fill && document.synced;
            const double t = std::clamp(line.value, 0.0, 1.0);
            if (outgoing >= 0) {
                const auto index = static_cast<std::size_t>(outgoing);
                const auto& previous = document.lines[index];
                const auto next = index + 1 < document.lines.size() ? std::string_view(document.lines[index + 1].text) : std::string_view{};
                prepare_shapes(canvas, *old_shapes, outgoing, previous.text, previous.translation, next);
                const auto shift = static_cast<float>(-7 * t * s);
                old_shapes->primary.draw(canvas, s, shift, 1 - t, tint, 1, false, gradient);
                old_shapes->secondary.draw(canvas, s, shift, 1 - t, tint, 0, true);
            }
            prepare_shapes(canvas, *current_shapes, lyrics_frame.active_index, lyrics_frame.current_line,
                           lyrics_frame.translation_line, lyrics_frame.next_line);
            const float shift = static_cast<float>(7 * (1 - t) * s);
            current_shapes->primary.draw(canvas, s, shift, t, tint, current_shapes->primary.fill(progress), false, gradient);
            current_shapes->secondary.draw(canvas, s, shift, t, tint, 0, true);
        });
        if (drawn) { painted = state; dirty = false; }
        return drawn;
    }

    void refresh(bool snap_line = false) {
        const bool searching = document.lines.empty() && Clock::now() < search_until;
        if (!config.enabled || !playing || (document.lines.empty() && !searching)) { hide(); return; }
        if (!create_window()) return;
        const auto now = Clock::now();
        const auto lyrics_frame = evaluate_at(document, position(now)+(playing&&!paused?70:0), config.offset_ms);
        if (line_index != lyrics_frame.active_index) {
            const bool advance = animations && !snap_line && !paused && visible && line_index >= 0 &&
                                 lyrics_frame.active_index == line_index + 1;
            outgoing = advance ? line_index : -1;
            line.snap(advance ? .45 : 1, now);
            line.target = 1;
            line_index = lyrics_frame.active_index;
            state_changed = true;
        }
        if (snap_line || !animations) {
            line.snap(1, now);
            outgoing = -1;
        } else {
            line.advance(now, 40, .95);
            if (!line.active()) outgoing = -1;
        }
        if (animations) hover.advance(now, 27, .82); else hover.snap(hover.target, now);
        const bool timed = lyrics_frame.active_index>=0 && !document.lines[lyrics_frame.active_index].words.empty();
        const double progress = config.experimental_lyrics && config.karaoke_fill && timed ? lyrics_frame.progress : 1;
        const PaintState state{line_index, outgoing, static_cast<int>(std::round(progress * (bounds.right - bounds.left))),
            static_cast<int>(std::round(line.value * 512)), static_cast<int>(std::round(hover.value * 512))};
        if (dirty || !painted || *painted != state) {
            if (!paint(lyrics_frame, state, progress) && !visible) return;
        }
        if (!visible) {
            ShowWindow(window, SW_SHOWNOACTIVATE);
            visible = true;
            state_changed = true;
        }
        const bool timed_lyrics = !paused && document.synced &&
            (line_index + 1 < static_cast<int>(document.lines.size()) || progress < 1);
        manage_timer(searching || timed_lyrics || hover.active() || line.active() || drag.has_value());
    }

    void request_config(Config next) {
        if (callbacks.on_config_changed) callbacks.on_config_changed(next);
        else apply(next);
    }

    void execute(Action action) {
        if (action == Action::previous || action == Action::play || action == Action::next) {
            if (callbacks.on_transport) callbacks.on_transport(action == Action::play ? "play_pause" :
                action == Action::previous ? "previous" : "next");
            return;
        }
        if (action == Action::close && callbacks.on_close_requested) { callbacks.on_close_requested(); return; }
        auto next = config;
        switch (action) {
        case Action::mode: next.mode = modes[(option_index(modes, config.mode) + 1) % modes.size()]; break;
        case Action::smaller: next.font_size = std::max(18, config.font_size - 2); break;
        case Action::larger: next.font_size = std::min(56, config.font_size + 2); break;
        case Action::color: next.color_preset = presets[(option_index(presets, config.color_preset) + 1) % presets.size()]; break;
        case Action::earlier: next.offset_ms = std::max(-10000, config.offset_ms - 100); break;
        case Action::later: next.offset_ms = std::min(10000, config.offset_ms + 100); break;
        case Action::lock: next.locked = true; break;
        case Action::close: next.enabled = false; break;
        default: return;
        }
        request_config(std::move(next));
    }

    Gesture gesture_at(POINT point) const {
        const LONG border = MulDiv(9, dpi, 96);
        if (point.x <= border) return Gesture::left;
        if (point.x >= bounds.right - bounds.left - border) return Gesture::right;
        return Gesture::move;
    }

    void pointer_down(POINT point) {
        if (config.locked) return;
        pressed_control = control_at(point);
        SetCapture(window);
        if (pressed_control < 0) {
            const auto gesture = gesture_at(point);
            ClientToScreen(window, &point);
            drag.emplace(Drag{gesture, point, bounds, config, dpi, MonitorFromPoint(point, MONITOR_DEFAULTTONEAREST)});
            drag->escape_held = key_held(VK_ESCAPE);
            drag->enter_held = key_held(VK_RETURN);
        }
        dirty = true;
        refresh();
    }

    void pointer_move(POINT point) {
        if (config.locked) return;
        if (drag) {
            ClientToScreen(window, &point);
            auto& pointer = *drag;
            const auto dx = point.x - pointer.cursor.x, dy = point.y - pointer.cursor.y;
            if (!pointer.moved && std::abs(dx) < 2 && std::abs(dy) < 2) return;
            pointer.moved = true;
            pointer.monitor = MonitorFromPoint(point, MONITOR_DEFAULTTONEAREST);
            pointer.preview.x = pointer.starting.left;
            pointer.preview.y = pointer.starting.top;
            if (pointer.gesture == Gesture::move) {
                *pointer.preview.x += dx;
                *pointer.preview.y += dy;
            } else {
                const bool left_edge = pointer.gesture == Gesture::left;
                pointer.preview.width = std::clamp(config.width + MulDiv(left_edge ? -dx : dx, 96, pointer.dpi), 420, 1400);
                if (left_edge) pointer.preview.x = pointer.starting.right - MulDiv(pointer.preview.width, dpi, 96);
            }
            reflow();
        } else if (!tracking_mouse) {
            TRACKMOUSEEVENT event{sizeof(event), TME_LEAVE, window, 0};
            tracking_mouse = TrackMouseEvent(&event) != FALSE;
            hover_escape_held = key_held(VK_ESCAPE);
        }
        const auto hit = drag ? -1 : control_at(point);
        dirty = dirty || hovered_control != hit;
        hovered_control = hit;
        if (hover.target != 1 && !hover_cancelled) {
            const auto now = Clock::now();
            hover.advance(now, 27, .82);
            hover.target = 1;
        }
        refresh();
    }

    bool cancel_hover_on_escape() {
        if (!visible || config.locked || !tracking_mouse || drag || hover.target == 0 || pressed_control >= 0)
            return false;
        const bool escape = key_held(VK_ESCAPE);
        if (std::exchange(hover_escape_held, escape) || !escape) return false;
        hover.advance(Clock::now(), 27, .82);
        hover.target = 0;
        hover_cancelled = true;
        hovered_control = -1;
        return true;
    }

    void finish_drag(bool commit, bool repaint = true) {
        if (!drag) return;
        auto next = std::move(drag->preview);
        const bool moved = drag->moved;
        drag.reset();
        if (GetCapture() == window) ReleaseCapture();
        if (commit && moved) {
            next.x = bounds.left;
            next.y = bounds.top;
            try { request_config(std::move(next)); }
            catch (...) { reflow(); throw; }
        } else {
            reflow();
        }
        if (repaint) refresh();
    }

    LRESULT handle(UINT msg, WPARAM wp, LPARAM lp) {
        const POINT point{GET_X_LPARAM(lp), GET_Y_LPARAM(lp)};
        switch (msg) {
        case WM_MOUSEACTIVATE: return MA_NOACTIVATE;
        case WM_NCHITTEST: return config.locked ? HTTRANSPARENT : HTCLIENT;
        case WM_ERASEBKGND: return 1;
        case WM_PAINT: ValidateRect(window, nullptr); return 0;
        case WM_SETCURSOR: {
            POINT cursor{};
            GetCursorPos(&cursor);
            ScreenToClient(window, &cursor);
            const auto edge = drag ? drag->gesture : gesture_at(cursor);
            const auto id = edge != Gesture::move ? IDC_SIZEWE : control_at(cursor) >= 0 ? IDC_HAND : IDC_ARROW;
            SetCursor(LoadCursor(nullptr, id));
            return TRUE;
        }
        case WM_MOUSEMOVE: pointer_move(point); return 0;
        case WM_MOUSELEAVE:
            tracking_mouse = false;
            hover_cancelled = false;
            if (!drag) {
                const auto now = Clock::now();
                hover.advance(now, 27, .82);
                hover.target = 0;
                hovered_control = -1;
                dirty = true;
                refresh();
            }
            return 0;
        case WM_LBUTTONDOWN: pointer_down(point); return 0;
        case WM_LBUTTONUP:
            if (drag) {
                finish_drag(true);
            } else if (pressed_control >= 0) {
                const auto pressed = std::exchange(pressed_control, -1);
                if (GetCapture() == window) ReleaseCapture();
                if (pressed == control_at(point)) execute(controls[static_cast<std::size_t>(pressed)].action);
                dirty = true;
                refresh();
            }
            return 0;
        case WM_CANCELMODE:
            if (GetCapture() == window) ReleaseCapture();
            [[fallthrough]];
        case WM_CAPTURECHANGED:
            // Finish before releasing capture so the notification cannot undo an accepted drag.
            finish_drag(false);
            if (pressed_control >= 0) { pressed_control = -1; dirty = true; refresh(); }
            return 0;
        case WM_KEYDOWN:
            if (config.locked) return 0;
            if (drag && (wp == VK_ESCAPE || wp == VK_RETURN)) { finish_drag(wp == VK_RETURN); return 0; }
            if (wp == VK_ESCAPE) { execute(Action::close); return 0; }
            break;
        case WM_TIMER:
            if (wp == frame_timer) {
                // The window stays non-activating, so check cancel/apply only during our own pointer capture.
                if (drag && GetCapture() == window) {
                    const bool escape = key_held(VK_ESCAPE), enter = key_held(VK_RETURN);
                    const bool cancel = !std::exchange(drag->escape_held, escape) && escape;
                    const bool accept = !std::exchange(drag->enter_held, enter) && enter;
                    if (cancel || accept) { finish_drag(!cancel); return 0; }
                }
                refresh();
                return 0;
            }
            break;
        case WM_DPICHANGED:
            dpi = HIWORD(wp);
            invalidate_shapes();
            PostMessageW(window, reflow_message, 0, 0);
            return 0;
        case WM_SETTINGCHANGE:
            motion_policy();
            [[fallthrough]];
        case WM_DISPLAYCHANGE:
        case reflow_message:
            reflow();
            refresh();
            return 0;
        case WM_CLOSE:
            if (!config.locked) execute(Action::close);
            return 0;
        }
        return DefWindowProcW(window, msg, wp, lp);
    }

    void shutdown() {
        hide();
        if (window) DestroyWindow(window);
        if (!class_name.empty()) { UnregisterClassW(class_name.c_str(), instance); class_name.clear(); }
        surface.reset();
        current_shapes.reset();
        old_shapes.reset();
        if (gdiplus) GdiplusShutdown(std::exchange(gdiplus, 0));
        attempted = false;
    }
};

DesktopLyricsWindow::DesktopLyricsWindow(Callbacks callbacks, HWND anchor)
    : impl_(std::make_unique<Impl>(std::move(callbacks), anchor)) {}

DesktopLyricsWindow::~DesktopLyricsWindow() { shutdown(); }

void DesktopLyricsWindow::set_cover_accent(uint32_t color) {
    if (impl_->cover_color == color) return;
    impl_->cover_color = color;
    impl_->dirty = true;
    impl_->refresh();
}

void DesktopLyricsWindow::set_searching(bool searching) {
    if (searching && impl_->config.enabled && impl_->playing && impl_->document.lines.empty())
        impl_->search_until = Clock::now() + std::chrono::milliseconds(2400);
    else if (impl_->search_until != Clock::time_point{}) impl_->search_until = {};
    else return;
    impl_->dirty = true;
    impl_->refresh();
}

void DesktopLyricsWindow::apply_config(const Config& config) { impl_->apply(config); }
void DesktopLyricsWindow::set_document(LyricsDocument document) { impl_->set_document(std::move(document)); }
void DesktopLyricsWindow::set_playback(bool playing, bool paused, int64_t position_ms, bool discontinuous) {
    impl_->set_playback(playing, paused, position_ms, discontinuous);
}
bool DesktopLyricsWindow::has_lyrics() const { return !impl_->document.lines.empty(); }
const LyricsDocument& DesktopLyricsWindow::document() const { return impl_->document; }
bool DesktopLyricsWindow::needs_profile_watch() const {
    return !has_lyrics() || impl_->document.source == "profile_lyrics";
}
bool DesktopLyricsWindow::take_state_changed() { return std::exchange(impl_->state_changed, false); }
HWND DesktopLyricsWindow::hwnd() const { return impl_->window; }
void DesktopLyricsWindow::shutdown() { impl_->shutdown(); }

nlohmann::json DesktopLyricsWindow::snapshot() const {
    const auto& ui = *impl_;
    const auto frame = evaluate_at(ui.document, ui.position(Clock::now()), ui.config.offset_ms);
    auto state = save_config(ui.config);
    state.update({{"visible", ui.visible}, {"has_lyrics", has_lyrics()}, {"source", ui.document.source},
                  {"current_line", frame.current_line}, {"translation_line", frame.translation_line}});
    return state;
}

} // namespace native_ss::desktop_lyrics
