// Unit test for queued messages. No HWND, OS hook, focus or input is created.
#include <windows.h>
#include <cassert>
#include <cstdio>
#include <string>
#include <cstdint>

namespace {
HOOKPROC callback;
LONG_PTR procedure;
bool live=true;
auto register_fake(int, HOOKPROC handler, HINSTANCE, DWORD) {
    callback=handler;
    return reinterpret_cast<HHOOK>(1);
}
DWORD owner(HWND,DWORD*) {return live?GetCurrentThreadId():0;}
LONG_PTR get_proc(HWND,int) {return procedure;}
}
#define SetWindowsHookExW register_fake
#define UnhookWindowsHookEx(hook) (void)(hook)
#define CallNextHookEx(hook,code,removed,value) 0
#define GetWindowThreadProcessId owner
#define GetWindowLongPtrW get_proc
#define IsWindowVisible(window) FALSE
#include "hover_focus.hpp"
#undef SetWindowsHookExW
#undef UnhookWindowsHookEx
#undef CallNextHookEx
#undef GetWindowThreadProcessId
#undef GetWindowLongPtrW
#undef IsWindowVisible

int main(){
    HoverFocus guard;
    auto dispatch=[](UINT message,WPARAM removed=PM_REMOVE){
        MSG msg{};msg.message=message;msg.hwnd=reinterpret_cast<HWND>(1);
        callback(HC_ACTION,removed,reinterpret_cast<LPARAM>(&msg));
        return msg.message;
    };
    procedure=reinterpret_cast<LONG_PTR>(&owner);
    assert(dispatch(WM_MOUSEWHEEL)==WM_MOUSEWHEEL);
    live=false;
    assert(dispatch(WM_MOUSEWHEEL)==WM_NULL);
    live=true;
    // Find an unallocated region without ever dereferencing it.
    MEMORY_BASIC_INFORMATION memory{};
    uintptr_t cursor=0x10000;
    while(VirtualQuery(reinterpret_cast<void*>(cursor),&memory,sizeof(memory))&&memory.State!=MEM_FREE)
        cursor=reinterpret_cast<uintptr_t>(memory.BaseAddress)+memory.RegionSize;
    assert(memory.State==MEM_FREE);
    procedure=static_cast<LONG_PTR>(cursor);
    assert(dispatch(WM_MOUSEWHEEL)==WM_NULL);
    assert(dispatch(WM_MOUSEWHEEL,PM_NOREMOVE)==WM_MOUSEWHEEL);
    assert(dispatch(WM_KEYDOWN)==WM_KEYDOWN);
    std::puts("PASS wheel guard: live, stale HWND, unmapped target, peek and unrelated messages");
}
