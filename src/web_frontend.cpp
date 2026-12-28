#include "web_frontend.hpp"
#include <algorithm>
#include <wrl.h>
#include <WebView2.h>
#include <WebView2EnvironmentOptions.h>
#include <deque>
#include <stdexcept>
#include <shlwapi.h>
#include <wincodec.h>
#pragma comment(lib,"windowscodecs.lib")

namespace native_ss {
using Microsoft::WRL::ComPtr;
using Microsoft::WRL::Callback;
namespace fs = std::filesystem;
static constexpr wchar_t home[] = L"https://smartshuffle.invalid/index.html";

// On a cover worker only. A private in-memory stream keeps the original file untouched.
std::vector<BYTE> web_thumbnail(const void* bytes, size_t length) {
    if (!bytes || length < 12 || length > 24*1024*1024) return {};
    const HRESULT init = CoInitializeEx(nullptr,COINIT_MULTITHREADED);
    if (FAILED(init) && init!=RPC_E_CHANGED_MODE) return {};
    struct Apartment { bool release; ~Apartment(){ if(release) CoUninitialize(); } } apt{SUCCEEDED(init)};
    ComPtr<IWICImagingFactory> factory;
    ComPtr<IStream> input, output;
    ComPtr<IWICBitmapDecoder> decoder;
    ComPtr<IWICBitmapFrameDecode> frame;
    ComPtr<IWICBitmapScaler> scaler;
    ComPtr<IWICFormatConverter> rgb;
    ComPtr<IWICBitmapEncoder> encoder;
    ComPtr<IWICBitmapFrameEncode> target;
    input.Attach(SHCreateMemStream(static_cast<const BYTE*>(bytes),static_cast<UINT>(length)));
    UINT w=0,h=0;
    if (!input || FAILED(CoCreateInstance(CLSID_WICImagingFactory,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&factory))) ||
        FAILED(factory->CreateDecoderFromStream(input.Get(),nullptr,WICDecodeMetadataCacheOnDemand,&decoder)) ||
        FAILED(decoder->GetFrame(0,&frame)) || FAILED(frame->GetSize(&w,&h)) ||
        !w || !h || uint64_t(w)*h>64000000) return {};
    auto edge=std::max(w,h);
    if (edge>768) {
        w=std::max(1u,UINT(uint64_t(w)*768/edge));
        h=std::max(1u,UINT(uint64_t(h)*768/edge));
    }
    auto fmt=GUID_WICPixelFormat24bppBGR;
    if (FAILED(factory->CreateBitmapScaler(&scaler)) ||
        FAILED(scaler->Initialize(frame.Get(),w,h,WICBitmapInterpolationModeFant)) ||
        FAILED(factory->CreateFormatConverter(&rgb)) ||
        FAILED(rgb->Initialize(scaler.Get(),fmt,WICBitmapDitherTypeNone,nullptr,0,WICBitmapPaletteTypeCustom)) ||
        FAILED(CreateStreamOnHGlobal(nullptr,TRUE,&output)) ||
        FAILED(factory->CreateEncoder(GUID_ContainerFormatJpeg,nullptr,&encoder)) ||
        FAILED(encoder->Initialize(output.Get(),WICBitmapEncoderNoCache)) ||
        FAILED(encoder->CreateNewFrame(&target,nullptr)) || FAILED(target->Initialize(nullptr)) ||
        FAILED(target->SetSize(w,h)) || FAILED(target->SetPixelFormat(&fmt)) ||
        FAILED(target->WriteSource(rgb.Get(),nullptr)) || FAILED(target->Commit()) || FAILED(encoder->Commit())) return {};
    STATSTG stat{};
    if (FAILED(output->Stat(&stat,STATFLAG_NONAME)) || stat.cbSize.QuadPart>360*1024 ||
        FAILED(output->Seek({},STREAM_SEEK_SET,nullptr))) return {};
    std::vector<BYTE> data(stat.cbSize.LowPart);
    ULONG actual=0;
    if (FAILED(output->Read(data.data(),stat.cbSize.LowPart,&actual)) || actual!=data.size()) return {};
    return data;
}

struct WebFrontend::Session : std::enable_shared_from_this<Session> {
    HWND panel{};
    int top{};
    RECT bounds{};
    ULONGLONG deadline = GetTickCount64() + 18000;
    fs::path folder, cache;
    ComPtr<ICoreWebView2Controller> controller;
    ComPtr<ICoreWebView2> web;
    bool started = false, failed = false;
    std::deque<std::wstring> inbox;
    ~Session() {
        if (controller) controller->Close();
        if (IsWindow(panel)) InvalidateRect(panel, nullptr, FALSE);
    }
    void resize() {
        RECT rect{};
        if (!GetClientRect(panel, &rect)) { failed = true; return; }
        rect.top = (std::min)(LONG(top), rect.bottom);
#ifdef SS_WEB_TEST
        if (narrowFrame) { rect.right=918; rect.bottom=rect.top+714; }
#endif
        if (!EqualRect(&rect, &bounds)) {
            bounds = rect;
            if (FAILED(controller->put_Bounds(bounds))) failed = true;
        }
    }
    bool setup(ICoreWebView2Controller* c) {
        controller = c;
        if (FAILED(c->put_IsVisible(FALSE)) || FAILED(c->get_CoreWebView2(&web))) return false;
        resize();
        ComPtr<ICoreWebView2Settings> settings;
        ComPtr<ICoreWebView2_3> local;
        if (FAILED(web->get_Settings(&settings)) || FAILED(web.As(&local))) return false;
        settings->put_AreDevToolsEnabled(FALSE);
        settings->put_AreDefaultContextMenusEnabled(FALSE);
        settings->put_AreHostObjectsAllowed(FALSE);
        settings->put_AreDefaultScriptDialogsEnabled(FALSE);
        settings->put_IsStatusBarEnabled(FALSE);
        settings->put_IsZoomControlEnabled(FALSE);
        ComPtr<ICoreWebView2Settings3> keys;
        if (SUCCEEDED(settings.As(&keys))) keys->put_AreBrowserAcceleratorKeysEnabled(FALSE);
        ComPtr<ICoreWebView2Controller4> drops;
        if (SUCCEEDED(controller.As(&drops))) drops->put_AllowExternalDrop(FALSE);
        if (FAILED(local->SetVirtualHostNameToFolderMapping(L"smartshuffle.invalid",folder.c_str(),
                COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_DENY))) return false;
        EventRegistrationToken token{};
        if (FAILED(web->add_NavigationStarting(Callback<ICoreWebView2NavigationStartingEventHandler>(
            [](ICoreWebView2*,ICoreWebView2NavigationStartingEventArgs* args) -> HRESULT {
                LPWSTR url = nullptr;
                args->get_Uri(&url);
                const bool allow = url && wcscmp(url,home)==0;
                CoTaskMemFree(url);
                return args->put_Cancel(!allow);
            }).Get(), &token))) return false;
        if (FAILED(web->add_NewWindowRequested(Callback<ICoreWebView2NewWindowRequestedEventHandler>(
            [](ICoreWebView2*,ICoreWebView2NewWindowRequestedEventArgs* args) -> HRESULT {
                return args->put_Handled(TRUE);
            }).Get(), &token))) return false;
        if (FAILED(web->add_PermissionRequested(Callback<ICoreWebView2PermissionRequestedEventHandler>(
            [](ICoreWebView2*,ICoreWebView2PermissionRequestedEventArgs* args) -> HRESULT {
                return args->put_State(COREWEBVIEW2_PERMISSION_STATE_DENY);
            }).Get(), &token))) return false;
        auto weak = weak_from_this();
        if (FAILED(web->add_ProcessFailed(Callback<ICoreWebView2ProcessFailedEventHandler>(
            [weak](ICoreWebView2*,ICoreWebView2ProcessFailedEventArgs*) -> HRESULT {
                if (auto self = weak.lock()) self->failed = true;
                return S_OK;
            }).Get(), &token))) return false;
        auto messages = Callback<ICoreWebView2WebMessageReceivedEventHandler>(
            [weak](ICoreWebView2*, ICoreWebView2WebMessageReceivedEventArgs* args) -> HRESULT {
                const auto self = weak.lock();
                if (!self || self->inbox.size() >= 48) return S_OK;
                LPWSTR url = nullptr, message = nullptr;
                args->get_Source(&url);
                if (url && wcscmp(url,home)==0 && SUCCEEDED(args->TryGetWebMessageAsString(&message)) && message) {
                    try {
#ifdef SS_WEB_TEST
                        if (wcscmp(message, L"capture-fixture")==0) self->capture();
                        else if (wcscmp(message,L"resize-fixture")==0) self->narrowFrame=true;
                        else
#endif
                        if (wcsnlen(message, 2097153) <= 2097152) self->inbox.emplace_back(message);
                    } catch (...) { self->failed = true; }
                }
                CoTaskMemFree(url);
                CoTaskMemFree(message);
                return S_OK;
            });
        if (FAILED(web->add_WebMessageReceived(messages.Get(), &token))) return false;
        return SUCCEEDED(web->Navigate(home));
    }
#ifdef SS_WEB_TEST
    // Isolated fixture build only. No capture API is exposed by the shipping component.
    unsigned frame = 0;
    bool narrowFrame = false;
    void capture() {
        const auto path = folder / (std::to_wstring(++frame) + L".png");
        ComPtr<IStream> stream;
        if (FAILED(SHCreateStreamOnFileEx(path.c_str(),STGM_WRITE|STGM_CREATE|STGM_SHARE_EXCLUSIVE,
                FILE_ATTRIBUTE_NORMAL,TRUE,nullptr,&stream))) return;
        web->CapturePreview(COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,stream.Get(),
            Callback<ICoreWebView2CapturePreviewCompletedHandler>(
                [stream,weak=weak_from_this()](HRESULT status) -> HRESULT {
                    if (auto self=weak.lock(); self && SUCCEEDED(status))
                        self->web->PostWebMessageAsString(L"frame-saved");
                    return S_OK;
                }).Get());
    }
#endif
    void begin() {
        const auto weak = weak_from_this();
        auto handler = Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
            [weak](HRESULT status, ICoreWebView2Environment* env) -> HRESULT {
                auto self = weak.lock();
                if (!self) return S_OK;
                auto done = Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
                    [weak](HRESULT result, ICoreWebView2Controller* controller) -> HRESULT {
                        if (auto view = weak.lock()) {
                            view->failed = FAILED(result) || !controller || !view->setup(controller);
                        } else if (controller) controller->Close();
                        return S_OK;
                    });
                if (FAILED(status) || !env || FAILED(env->CreateCoreWebView2Controller(self->panel,done.Get())))
                    self->failed = true;
                return S_OK;
            });
        // This player owns a private WebView2 profile. Grayscale glyph masks keep
        // dark/light edges neutral on fractional-DPI displays and during transitions.
        auto options=Microsoft::WRL::Make<CoreWebView2EnvironmentOptions>();
        if (options) options->put_AdditionalBrowserArguments(L"--disable-lcd-text");
        if (FAILED(CreateCoreWebView2EnvironmentWithOptions(nullptr,cache.c_str(),options.Get(),handler.Get())))
            failed = true;
    }
};

WebFrontend::~WebFrontend() = default;
void WebFrontend::open(HWND panel, int top, const fs::path& root) {
    DWORD pid{};
    if (!panel || !IsWindow(panel) || GetWindowThreadProcessId(panel,&pid)!=GetCurrentThreadId() ||
            pid!=GetCurrentProcessId()) throw std::runtime_error("请等待经典界面加载完成");
    auto folder = root.parent_path()/L"verdant"/L"web";
    if (!fs::is_regular_file(folder/L"index.html")) throw std::runtime_error("缺少新版界面文件，请重新构建完整版");
    if (session_) return;
    error_.clear();
    session_ = std::make_shared<Session>();
    session_->panel = panel;
    session_->top = std::clamp(top, 0, 320);
    session_->folder = folder;
    session_->cache = root/L"webview2-cache";
    session_->begin();
}
void WebFrontend::close() { session_.reset(); error_.clear(); }
void WebFrontend::ready() {
    if (!session_ || !session_->controller) return;
    session_->started = true;
    if (FAILED(session_->controller->put_IsVisible(TRUE))) session_->failed = true;
}
bool WebFrontend::visible() const { return session_ && session_->started; }
void WebFrontend::tick(HWND panel) {
    if (!session_) return;
    if (session_->panel!=panel || !IsWindow(panel)) { close(); return; }
    if (session_->controller) session_->resize();
    if (session_->failed || (!session_->started && GetTickCount64() > session_->deadline)) {
        close();
        error_="新版界面加载失败，已返回经典界面。请检查 WebView2 运行时。";
    }
}
std::wstring WebFrontend::receive() {
    if (!session_ || session_->inbox.empty()) return {};
    auto value = std::move(session_->inbox.front());
    session_->inbox.pop_front();
    return value;
}
void WebFrontend::post(const std::wstring& value) {
    if (session_ && session_->web && FAILED(session_->web->PostWebMessageAsJson(value.c_str()))) session_->failed = true;
}
}
