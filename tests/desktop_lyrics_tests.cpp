#include "desktop_lyrics_parser.hpp"
#ifndef SS_LYRICS_PARSER_ONLY
#include "desktop_lyrics.hpp"
#endif
#include <cassert>
#include <cmath>
#include <iostream>

namespace dl = native_ss::desktop_lyrics;
namespace fs = std::filesystem;
using nlohmann::json;

static void config_tests() {
    auto c = dl::load_config(json::object());
    assert(!c.enabled && !c.locked && c.font_bold && c.karaoke_fill);
    assert(c.mode == "bilingual" && c.color_preset == "apple_blue" && c.font_size == 28);
    assert(c.width == 760 && c.opacity == .95 && !c.x && !c.y);
    dl::apply_patch(c, {{"mode","single"},{"font_size",90},{"offset_ms",-20000},{"opacity",0.1},
                        {"width",2000},{"x",-80},{"y",17},{"enabled",true}});
    assert(c.font_size == 56 && c.offset_ms == -10000 && c.opacity == .3 && c.width == 1400);
    auto saved = dl::save_config(c);
    assert(dl::save_config(dl::load_config(saved)) == saved);
    const auto restored = dl::load_config({{"enabled",true},{"mode","invalid"},{"width",600},
                                           {"opacity",nullptr},{"future_option",17}});
    assert(restored.enabled && restored.mode == "bilingual" && restored.width == 600 && restored.opacity == .95);
    for (const auto& bad : {json{{"enabled",false},{"mode","unknown"}}, json{{"font_bold",1}},
                            json{{"font_size",12.3}},json{{"color_preset",false}},
                            json{{"opacity",NAN}},json{{"x",false}},json{{"reset_position",0}},json::array()}) {
        bool rejected = false;
        try { dl::apply_patch(c,bad); } catch (const std::invalid_argument&) { rejected = true; }
        assert(rejected && dl::save_config(c) == saved);
    }
    dl::apply_patch(c, {{"width",UINT64_MAX},{"font_size",INT64_MIN},{"x",nullptr},{"future_option",true}});
    assert(c.width == 1400 && c.font_size == 18 && !c.x && c.y == 17);
    dl::apply_patch(c, {{"reset_position",true}});
    assert(!c.x && !c.y);
}

static void parser_tests() {
    assert(dl::decode_text_bytes("\xef\xbb\xbf日") == "日");
    assert(dl::decode_text_bytes(std::string("\xff\xfe\xe5\x65\x3c\xd8\xb5\xdf",8)) == "日🎵");
    assert(dl::decode_text_bytes(std::string("\xfe\xff\x65\xe5",4)) == "日");
    assert(dl::decode_text_bytes("\xd6\xd0\xce\xc4",936) == "中文");
    auto doc = dl::parse_lrc("[ar:A]\r\n[offset:+100]\n[00:01.00][00:06.5]A\n"
                             "[00:01.000]译文\n[00:03.0]<00:03.0>🎵<00:04.50>日本<00:05.0>\n",8000);
    assert(doc.synced && doc.has_translation && doc.lrc_offset_ms == 100 && doc.lines.size() == 3);
    assert(doc.lines[0].end_ms == 3000 && doc.lines[1].text == "🎵日本" && doc.lines[2].text == "A");
    auto& words = doc.lines[1].words;
    assert(words.size() == 2 && words[0].char_count == 1 && words[1].char_start == 1);
    assert(words[1].char_count == 2 && words[1].end_ms == 5000);
    assert(dl::evaluate_at(doc,899).active_index == -1);
    auto frame = dl::evaluate_at(doc,900);
    assert(frame.active_index == 0 && frame.translation_line == "译文" && frame.next_line == "🎵日本");
    assert(std::abs(dl::evaluate_at(doc,1900).progress - .5) < 1e-8);
    assert(std::abs(dl::evaluate_at(doc,4400,250).progress - 2./3.) < 1e-8);
    assert(dl::evaluate_at(doc,9000).progress == 1.);
    auto plain = dl::parse_lrc("第一行\r\n第二行");
    assert(!plain.synced && dl::evaluate_at(plain,70000).current_line == "第一行");
    assert(dl::evaluate_at(plain,70000).progress == 0.);
    assert(dl::parse_lrc("[ar: A]\n[offset:-100]\n\t").lines.empty());
    const auto repeated = dl::parse_lrc("[00:01][00:12]<00:01>A<00:02>B<00:03>\r[00:04]\r"
                                        "[00:08.005]Back\r[00:01]AB\r[00:01]译\r");
    assert(repeated.has_translation && repeated.lines.size() == 4);
    assert(repeated.lines[0].translation == "译" && repeated.lines[2].start_ms == 8005);
    assert(repeated.lines[3].words[1].start_ms == 13000 && repeated.lines[3].words[1].end_ms == 14000);
    assert(dl::evaluate_at(repeated,4500).current_line.empty());
    assert(dl::evaluate_at(repeated,13500).progress == .75);
    const auto shifted = dl::parse_lrc("[offset:-250]\n[00:02]First\n[00:06]Last", 7000);
    assert(dl::evaluate_at(shifted,2249).active_index == -1);
    assert(dl::evaluate_at(shifted,2250).current_line == "First");
    assert(dl::evaluate_at(shifted,6750).progress == .5);
    const auto long_phrase = dl::parse_lrc("[00:01]<00:01>甲<00:11>乙");
    assert(dl::evaluate_at(long_phrase,6000).progress == .25);
    assert(dl::evaluate_at(long_phrase,13000).progress == .75);
}

static void resolver_tests() {
    auto base = fs::temp_directory_path() / ("ss-lyrics-" + std::to_string(GetCurrentProcessId()) +
                                             "-" + std::to_string(GetTickCount64()));
    assert(fs::create_directory(base));
    auto dir = base / L"lyrics";
    fs::create_directory(dir);
    auto audio = base / L"music.wav";
    std::string artist = "歌手", title = "でも";
    std::ofstream(dir / L"歌手 - て\u3099も.lrc") << "profile";
    auto resolve = [&](std::vector<std::string> embedded) {
        return dl::resolve_local_lyrics(audio, dir, artist, title, embedded);
    };
    std::ofstream(dir / L"でも.lrc") << "lower priority exact profile filename";
    assert(resolve({}).source == "profile_lyrics" && resolve({}).lines.at(0).text == "profile");
    auto tagged = resolve({"[ar:No words]", "tag"});
    assert(tagged.source == "embedded" && tagged.lines.at(0).text == "tag");
    int metadata_reads=0;
    auto load_tags = [&]{
        ++metadata_reads;
        return std::vector<std::string>{"Full metadata"};
    };
    auto read_after_cache = [&](std::vector<std::string> embedded){
        return dl::resolve_local_lyrics(audio, dir, artist, title, embedded, 0, load_tags);
    };
    assert(read_after_cache({"Cached metadata"}).lines.at(0).text == "Cached metadata");
    assert(metadata_reads == 0);
    assert(read_after_cache({}).lines.at(0).text == "Full metadata");
    assert(metadata_reads == 1);
    assert(dl::resolve_local_lyrics(audio, dir, artist, title, {}, 0, load_tags, []{return true;}).lines.empty());
    assert(metadata_reads == 1);
    std::ofstream(base / L"music.txt") << "txt";
    assert(resolve({"tag"}).source == "sidecar_txt" && resolve({"tag"}).lines.at(0).text == "txt");
    assert(read_after_cache({}).source == "sidecar_txt" && metadata_reads == 1);
    std::ofstream(base / L"music.lrc") << "lrc";
    assert(resolve({"tag"}).source == "sidecar_lrc" && resolve({"tag"}).lines.at(0).text == "lrc");
    fs::resize_file(base / L"music.lrc", 2 * 1024 * 1024);
    assert(resolve({"tag"}).source == "sidecar_txt");
    auto subdir = dir / L"て\u3099も";
    assert(fs::create_directory(subdir));
    std::ofstream(subdir / L"新曲.lrc") << "nested";
    assert(dl::resolve_local_lyrics({},dir,"でも","新曲",{}).lines.at(0).text == "nested");
    const auto unsafe = dl::resolve_local_lyrics({}, dir, ".. ", "music", {});
    assert(unsafe.lines.empty() && unsafe.source.empty());
    auto unavailable_dir = dl::resolve_local_lyrics({}, base / L"music.lrc", artist, title, {});
    assert(unavailable_dir.lines.empty() && unavailable_dir.source.empty());
    fs::remove_all(base); // This process exclusively created the test directory and every file in it.
}

#ifndef SS_LYRICS_PARSER_ONLY
static void window_tests() {
    DWORD warmed_gdi_objects=0;
    for (int i = 0; i < 3; ++i) {
        dl::DesktopLyricsWindow window;
        auto c = dl::default_config();
        window.set_document(dl::parse_lrc("[00:00]原文\n[00:00]译文\n[00:04]下一行"));
        window.set_playback(true,true,1000);
        c.enabled = true;
        const HWND previously_active = GetActiveWindow();
        window.apply_config(c);
        HWND hwnd = window.hwnd();
        assert(IsWindowVisible(hwnd) && window.snapshot().at("translation_line") == "译文");
        window.set_playback(true,true,4500);
        assert(window.snapshot().at("current_line") == "原文");
        assert(GetActiveWindow() == previously_active);
        const LONG_PTR required = WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_LAYERED | WS_EX_TOPMOST;
        assert((GetWindowLongPtrW(hwnd,GWL_EXSTYLE) & required) == required);
        assert(SendMessageW(hwnd,WM_MOUSEACTIVATE,0,0) == MA_NOACTIVATE);
        assert(SendMessageW(hwnd,WM_NCHITTEST,0,0) == HTCLIENT);
        c.locked = true;
        window.apply_config(c);
        assert(GetWindowLongPtrW(hwnd,GWL_EXSTYLE) & WS_EX_TRANSPARENT);
        assert(SendMessageW(hwnd,WM_NCHITTEST,0,0) == HTTRANSPARENT);
        c.locked = false;
        c.width = 420;
        c.x = 100000;
        c.y = 100000;
        window.apply_config(c);
        assert(!(GetWindowLongPtrW(hwnd,GWL_EXSTYLE) & WS_EX_TRANSPARENT));
        RECT bounds{};
        GetWindowRect(hwnd,&bounds);
        MONITORINFO mon{sizeof(mon)};
        assert(GetMonitorInfoW(MonitorFromWindow(hwnd,MONITOR_DEFAULTTONEAREST),&mon));
        assert(bounds.left >= mon.rcWork.left && bounds.top >= mon.rcWork.top &&
               bounds.right <= mon.rcWork.right && bounds.bottom <= mon.rcWork.bottom);
        window.set_playback(false,false,0);
        assert(!IsWindowVisible(hwnd));
        window.set_playback(true,true,4500,true);
        assert(IsWindowVisible(hwnd) && window.snapshot().at("current_line") == "下一行");
        wchar_t class_name[128]{};
        assert(GetClassNameW(hwnd,class_name,128) != 0);
        const auto module = reinterpret_cast<HINSTANCE>(GetClassLongPtrW(hwnd,GCLP_HMODULE));
        window.shutdown();
        assert(!IsWindow(hwnd));
        WNDCLASSEXW window_class{sizeof(window_class)};
        assert(!GetClassInfoExW(module,class_name,&window_class));
        const DWORD gdi_objects = GetGuiResources(GetCurrentProcess(),GR_GDIOBJECTS);
        if(i==0)warmed_gdi_objects=gdi_objects;
        else assert(gdi_objects<=warmed_gdi_objects);
    }
    std::cout << "Desktop lyrics Win32 lifecycle checks passed\n";
}
#endif

#ifdef SS_LYRICS_PARSER_ONLY
int main() {
#else
int main(int argc,char** argv) {
#endif
    config_tests();
    parser_tests();
    resolver_tests();
#ifndef SS_LYRICS_PARSER_ONLY
    if (argc == 2 && std::string_view(argv[1]) == "--window") window_tests();
#endif
    std::cout << "Desktop lyrics tests passed\n";
}
