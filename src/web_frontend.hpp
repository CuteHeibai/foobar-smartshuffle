#pragma once
#include <windows.h>
#include <filesystem>
#include <memory>
#include <string>
#include <vector>

namespace native_ss {
std::vector<BYTE> web_thumbnail(const void* bytes, size_t length);
class WebFrontend {
    struct Session;
    std::shared_ptr<Session> session_;
    std::string error_;
public:
    ~WebFrontend();
    void open(HWND panel, int top, const std::filesystem::path& root);
    void close();
    void ready();
    void tick(HWND panel);
    bool visible() const;
    bool active() const { return session_ != nullptr; }
    const std::string& error() const { return error_; }
    std::wstring receive();
    void post(const std::wstring&);
};
}
