#include "tag_cover_editor.hpp"

#include <chrono>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <functional>
#include <iostream>
#include <memory>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

#ifdef _WIN32
#include <windows.h>
#include "metadata_worker.hpp"
#endif

namespace fs = std::filesystem;
using nlohmann::json;
using namespace native_ss::tag_cover;

namespace {

int g_passed = 0;
int g_failed = 0;

void expect(bool cond, const std::string& msg) {
    if (!cond) throw std::runtime_error(msg);
}

template <typename Fn>
void expect_throws(Fn&& fn, const std::string& msg) {
    bool threw = false;
    try {
        fn();
    } catch (const std::exception& e) {
        threw = true;
        expect(!std::string(e.what()).empty(), msg + " (empty error message)");
    }
    expect(threw, msg + " (did not throw)");
}

template <typename Fn>
void expect_runtime_error(Fn&& fn, std::string_view expected, const std::string& context) {
    try {
        fn();
    } catch (const std::runtime_error& e) {
        expect(e.what() == expected, context + " (unexpected error: " + e.what() + ")");
        return;
    }
    throw std::runtime_error(context + " (did not throw)");
}

void test(const char* name, const std::function<void()>& body) {
    try {
        body();
        ++g_passed;
        std::cout << "PASS " << name << '\n';
    } catch (const std::exception& e) {
        ++g_failed;
        std::cerr << "FAIL " << name << ": " << e.what() << '\n';
    }
}

struct TempDir {
    fs::path path;
    TempDir() {
        const auto tick = std::chrono::steady_clock::now().time_since_epoch().count();
        path = fs::temp_directory_path() / ("ss_tag_cover_tests_" + std::to_string(tick));
        fs::create_directories(path);
    }
    ~TempDir() {
        std::error_code ec;
        for (auto it = fs::recursive_directory_iterator(path, ec);
             it != fs::recursive_directory_iterator(); ++it) {
#ifdef _WIN32
            SetFileAttributesW(it->path().c_str(), FILE_ATTRIBUTE_NORMAL);
#endif
            fs::permissions(it->path(), fs::perms::owner_all, fs::perm_options::add, ec);
        }
        fs::remove_all(path, ec);
    }
};

void write_bytes(const fs::path& p, const std::vector<uint8_t>& bytes) {
    std::ofstream out(p, std::ios::binary | std::ios::trunc);
    if (!out) throw std::runtime_error("failed to create test file");
    if (!bytes.empty()) {
        out.write(reinterpret_cast<const char*>(bytes.data()), static_cast<std::streamsize>(bytes.size()));
    }
    out.flush();
    if (!out) throw std::runtime_error("failed to write test file");
}

void write_text(const fs::path& p, const std::string& text) {
    std::ofstream out(p, std::ios::binary | std::ios::trunc);
    if (!out) throw std::runtime_error("failed to create test text file");
    out.write(text.data(), static_cast<std::streamsize>(text.size()));
    out.flush();
    if (!out) throw std::runtime_error("failed to write test text file");
}

} // namespace

int main() {
    test("parse_track_id handles pipes in path and rejects malformed ids", [] {
        auto ok1 = parse_track_id("file://D:\\Music\\a|b\\song.flac|0");
        expect(ok1.uri == "file://D:\\Music\\a|b\\song.flac" && ok1.subsong == 0, "pipe in folder");

        auto ok2 = parse_track_id("file://D:/Music/song.flac|42");
        expect(ok2.uri == "file://D:/Music/song.flac" && ok2.subsong == 42, "subsong 42");

        expect_throws([] { parse_track_id("file://D:/song.flac"); }, "missing pipe");
        expect_throws([] { parse_track_id("|0"); }, "empty uri");
        expect_throws([] { parse_track_id("file://D:/song.flac|"); }, "empty subsong");
        expect_throws([] { parse_track_id("file://D:/song.flac|-1"); }, "negative subsong");
        expect_throws([] { parse_track_id("file://D:/song.flac|abc"); }, "non-digit subsong");
        expect_throws([] { parse_track_id("file://D:/song.flac|4294967296"); }, "subsong overflow");
    });

    test("validate_editable_track accepts local writable file including CJK path and file:/// URI", [] {
        TempDir dir;
        const fs::path song = dir.path / L"测试曲目_空の箱.flac";
        write_bytes(song, {'f', 'L', 'a', 'C', 0, 0, 0, 0});

        const std::string utf8_path = detail::path_to_utf8(song);
        auto res1 = validate_editable_track("file://" + utf8_path + "|0");
        expect(res1.ok, "file:// native path should pass: " + res1.error);
        expect(res1.reason == TrackEditDenyReason::None, "reason none");

        std::string slash_path = utf8_path;
        std::replace(slash_path.begin(), slash_path.end(), '\\', '/');
        auto res2 = validate_editable_track("file:///" + slash_path + "|0");
        expect(res2.ok, "file:/// slash path should pass: " + res2.error);

        // Percent-encoded file://, file:///, and file://localhost/ URIs
        const fs::path pct_song = dir.path / L"My Song #1 & 测试.mp3";
        write_bytes(pct_song, {'I', 'D', '3', 3, 0});
        std::string dir_slash = detail::path_to_utf8(dir.path);
        std::replace(dir_slash.begin(), dir_slash.end(), '\\', '/');
        const std::string encoded_name = "My%20Song%20%231%20%26%20%E6%B5%8B%E8%AF%95.mp3";

        auto res_pct1 = validate_editable_track("file://" + dir_slash + "/" + encoded_name + "|0");
        expect(res_pct1.ok, "percent-encoded file:// URI should resolve: " + res_pct1.error);
        expect(res_pct1.native_path == pct_song, "decoded native_path matches");

        auto res_pct2 = validate_editable_track("file:///" + dir_slash + "/" + encoded_name + "|0");
        expect(res_pct2.ok, "percent-encoded file:/// URI should resolve: " + res_pct2.error);

        auto res_pct3 = validate_editable_track("file://localhost/" + dir_slash + "/" + encoded_name + "|0");
        expect(res_pct3.ok, "percent-encoded file://localhost/ URI should resolve: " + res_pct3.error);

        // Bare non-URI Windows path containing literal '%20' must NOT be percent-decoded
        const fs::path literal_pct = dir.path / L"100%20Pure.mp3";
        write_bytes(literal_pct, {'I', 'D', '3', 3, 0});
        auto res_bare = validate_editable_track(detail::path_to_utf8(literal_pct) + "|0");
        expect(res_bare.ok, "bare Windows path with literal %20 should pass: " + res_bare.error);
        expect(res_bare.native_path == literal_pct, "bare path must stay literal");
    });

    test("validate_editable_track rejects remote streams, virtual schemes, CUE, subsong, missing, directory, and read-only", [] {
        for (const char* uri : {
                "http://stream.example.com/live.mp3|0",
                "https://stream.example.com/live.aac|0",
                "HTTPS://stream.example.com/live.aac|0",
                "mms://stream.example.com/radio|0",
                "mmsh://stream.example.com/radio|0",
                "rtsp://stream.example.com/radio|0",
                "rtp://239.0.0.1:5000|0",
                "udp://239.0.0.1:5000|0",
                "icyx://stream.example.com/live|0",
                "ftp://files.example.com/song.mp3|0",
                "ftps://files.example.com/song.mp3|0",
                "smb://nas/music/song.flac|0"
            }) {
            auto r = validate_editable_track(uri);
            expect(!r.ok && r.reason == TrackEditDenyReason::RemoteUrl, std::string("expected RemoteUrl for ") + uri);
            expect(!r.error.empty(), "remote error must be descriptive");
        }

        for (const char* uri : {
                "unpack://zip|file://D:/archive.zip|track.flac|0",
                "cdda://0001|0",
                "cdda://0001|2"
            }) {
            auto r = validate_editable_track(uri);
            expect(!r.ok && r.reason == TrackEditDenyReason::NonLocalScheme, std::string("expected NonLocalScheme for ") + uri);
            expect(!r.error.empty(), "non-local error must be descriptive");
        }

        TempDir dir;
        const fs::path cue = dir.path / "album.cue";
        write_text(cue, "FILE \"album.flac\" WAVE\n");
        const fs::path cue_upper = dir.path / "ALBUM2.CUE";
        write_text(cue_upper, "FILE \"album.flac\" WAVE\n");
        const fs::path multi = dir.path / "image.flac";
        write_bytes(multi, {'f', 'L', 'a', 'C'});

        auto r_cue0 = validate_editable_track("file://" + detail::path_to_utf8(cue) + "|0");
        expect(!r_cue0.ok && r_cue0.reason == TrackEditDenyReason::CueOrSubsong, "cue subsong 0 rejected");
        expect(!r_cue0.error.empty(), "cue error descriptive");

        auto r_cue1 = validate_editable_track("file://" + detail::path_to_utf8(cue_upper) + "|1");
        expect(!r_cue1.ok && r_cue1.reason == TrackEditDenyReason::CueOrSubsong, "CUE subsong 1 rejected");

        auto r_sub = validate_editable_track("file://" + detail::path_to_utf8(multi) + "|2");
        expect(!r_sub.ok && r_sub.reason == TrackEditDenyReason::CueOrSubsong, "non-zero subsong rejected");
        expect(!r_sub.error.empty(), "subsong error descriptive");

        const fs::path missing = dir.path / "does_not_exist.mp3";
        auto r_missing = validate_editable_track("file://" + detail::path_to_utf8(missing) + "|0");
        expect(!r_missing.ok && r_missing.reason == TrackEditDenyReason::MissingFile, "missing file rejected");
        expect(!r_missing.error.empty(), "missing error descriptive");

        auto r_dir = validate_editable_track("file://" + detail::path_to_utf8(dir.path) + "|0");
        expect(!r_dir.ok && r_dir.reason == TrackEditDenyReason::NotRegularFile, "directory rejected");
        expect(!r_dir.error.empty(), "directory error descriptive");

        const fs::path ro = dir.path / "readonly.mp3";
        write_bytes(ro, {'I', 'D', '3', 3, 0});
#ifdef _WIN32
        expect(SetFileAttributesW(ro.c_str(), FILE_ATTRIBUTE_READONLY) != 0, "set FILE_ATTRIBUTE_READONLY");
#else
        fs::permissions(ro, fs::perms::owner_write, fs::perm_options::remove);
#endif
        auto r_ro = validate_editable_track("file://" + detail::path_to_utf8(ro) + "|0");
        expect(!r_ro.ok && r_ro.reason == TrackEditDenyReason::ReadOnly, "read-only file rejected");
        expect(!r_ro.error.empty(), "read-only error descriptive");
    });

    test("validate_and_normalize_tags accepts 7 whitelisted fields, normalizes keys/values, allows empty clear, rejects invalid", [] {
        json all7 = {
            {"  title ", "  空の箱\r\n  "},
            {"Artist", "トゲナシトゲアリ"},
            {"album", "棘アリ"},
            {" album_artist ", "  MyGO / Toge  "},
            {"gEnRe", std::string("Rock\0Pop", 8)},
            {"date", "2024"},
            {"tracknumber", ""}
        };
        auto norm = validate_and_normalize_tags(all7);
        expect(norm.fields.size() == 7, "all 7 fields normalized");
        expect(norm.fields.at("TITLE") == "空の箱", "title trimmed and CR/LF stripped");
        expect(norm.fields.at("ARTIST") == "トゲナシトゲアリ", "artist");
        expect(norm.fields.at("ALBUM") == "棘アリ", "album");
        expect(norm.fields.at("ALBUM ARTIST") == "MyGO / Toge", "album_artist collapsed to ALBUM ARTIST");
        expect(norm.fields.at("GENRE") == "RockPop", "embedded NUL stripped");
        expect(norm.fields.at("DATE") == "2024", "date");
        expect(norm.fields.at("TRACKNUMBER") == "", "empty string allowed to clear field");

        // Embedded ASCII control chars (0x00..0x1F except \n, plus 0x7F DEL) stripped while \n & UTF-8 preserved
        auto ctrl_norm = validate_and_normalize_tags(json{
            {"TITLE", std::string("Line1\0\x01\x07\x1F\x7F\r\nLine2\t!", 19)},
            {"ARTIST", "歌手\x7F名"}
        });
        expect(ctrl_norm.fields.at("TITLE") == "Line1\nLine2!", "control chars and DEL stripped while \\n preserved");
        expect(ctrl_norm.fields.at("ARTIST") == "歌手名", "DEL stripped without corrupting UTF-8");

        // Same canonical value across duplicate aliases is allowed; conflicting values are rejected
        auto dup_ok = validate_and_normalize_tags(json{{"title", "Same"}, {"TITLE", "  Same  "}});
        expect(dup_ok.fields.at("TITLE") == "Same", "matching duplicate aliases allowed");
        expect_throws([] { validate_and_normalize_tags(json{{"title", "A"}, {"TITLE", "B"}}); }, "conflicting duplicate aliases");

        // Unknown / forbidden fields
        for (const char* bad_key : {"COMMENT", "LYRICS", "REPLAYGAIN_TRACK_GAIN", "ALBUMARTIST", "TRACK_NUMBER", ""}) {
            expect_throws([&] { validate_and_normalize_tags(json{{bad_key, "val"}}); }, std::string("unknown field ") + bad_key);
        }

        // Empty object, non-object, non-string values
        expect_throws([] { validate_and_normalize_tags(json::object()); }, "empty tags object");
        expect_throws([] { validate_and_normalize_tags(json::array({"TITLE"})); }, "array instead of object");
        expect_throws([] { validate_and_normalize_tags(json{{"TITLE", 123}}); }, "number value");
        expect_throws([] { validate_and_normalize_tags(json{{"TITLE", nullptr}}); }, "null value");
        expect_throws([] { validate_and_normalize_tags(json{{"TITLE", true}}); }, "bool value");
        expect_throws([] { validate_and_normalize_tags(json{{"TITLE", std::string(kMaxTagValueBytes + 1, 'a')}}); }, "oversized value");
    });

    test("validate_and_read_cover_image validates JPG/PNG magic bytes and 20MB bounds", [] {
        TempDir dir;

        // Valid JPEG
        const fs::path jpg = dir.path / "cover.jpg";
        write_bytes(jpg, {0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10});
        auto c_jpg = validate_and_read_cover_image(jpg);
        expect(c_jpg.format == CoverFormat::Jpeg && c_jpg.bytes.size() == 6, "valid JPEG");

        // Valid PNG even with .jpg extension (magic header check)
        const fs::path png_as_jpg = dir.path / "actually_png.jpg";
        write_bytes(png_as_jpg, {0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00});
        auto c_png = validate_and_read_cover_image(png_as_jpg);
        expect(c_png.format == CoverFormat::Png && c_png.bytes.size() == 9, "valid PNG");

        // Invalid formats disguised as .jpg / .png
        const fs::path txt = dir.path / "fake.jpg";
        write_text(txt, "not an image");
        expect_throws([&] { validate_and_read_cover_image(txt); }, "plain text disguised as jpg");

        const fs::path bmp = dir.path / "bmp.png";
        write_bytes(bmp, {0x42, 0x4D, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00});
        expect_throws([&] { validate_and_read_cover_image(bmp); }, "BMP rejected");

        const fs::path gif = dir.path / "gif.png";
        write_bytes(gif, {'G', 'I', 'F', '8', '9', 'a', 1, 0});
        expect_throws([&] { validate_and_read_cover_image(gif); }, "GIF rejected");

        const fs::path webp = dir.path / "webp.jpg";
        write_bytes(webp, {'R', 'I', 'F', 'F', 0, 0, 0, 0, 'W', 'E', 'B', 'P'});
        expect_throws([&] { validate_and_read_cover_image(webp); }, "WebP rejected");

        const fs::path trunc = dir.path / "trunc.jpg";
        write_bytes(trunc, {0xFF, 0xD8});
        expect_throws([&] { validate_and_read_cover_image(trunc); }, "truncated JPEG header");

        // Empty 0-byte file
        const fs::path empty = dir.path / "empty.png";
        write_bytes(empty, {});
        expect_throws([&] { validate_and_read_cover_image(empty); }, "0-byte cover");

        // Missing file & directory
        expect_throws([&] { validate_and_read_cover_image(dir.path / "missing.jpg"); }, "missing cover");
        expect_throws([&] { validate_and_read_cover_image(dir.path); }, "directory cover");
        expect_throws([] { validate_and_read_cover_image(fs::path{}); }, "empty path");

        // Exact 20 MB boundary passes; 20 MB + 1 rejected
        const fs::path exact20 = dir.path / "exact_20mb.jpg";
        std::vector<uint8_t> buf20(kMaxCoverBytes, 0x11);
        buf20[0] = 0xFF; buf20[1] = 0xD8; buf20[2] = 0xFF;
        write_bytes(exact20, buf20);
        auto c20 = validate_and_read_cover_image(exact20);
        expect(c20.format == CoverFormat::Jpeg && c20.bytes.size() == kMaxCoverBytes, "exact 20MB passes");

        const fs::path over20 = dir.path / "over_20mb.jpg";
        buf20.push_back(0x00);
        write_bytes(over20, buf20);
        expect_throws([&] { validate_and_read_cover_image(over20); }, "20MB + 1 rejected");
    });

    test("cover validation and loading agree on signature boundaries and ignore extensions", [] {
        TempDir dir;
        struct Fixture {
            const char* name;
            std::vector<uint8_t> bytes;
            CoverFormat format = CoverFormat::Unknown;
        };
        const Fixture fixtures[] = {
            {"empty.png", {}},
            {"one.jpg", {0xFF}},
            {"partial-png.png", {0x89, 'P', 'N'}},
            {"partial-webp.webp", {'R', 'I', 'F', 'F', 0x12, 0, 0, 0, 'W', 'E', 'B'}},
            {"jpeg.png", {0xFF, 0xD8, 0xFF}, CoverFormat::Jpeg},
            {"png.jpg", {0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n'}, CoverFormat::Png},
            {"webp.png", {'R', 'I', 'F', 'F', 0x12, 0, 0, 0, 'W', 'E', 'B', 'P'}},
            {"gif.jpg", {'G', 'I', 'F', '8', '9', 'a'}},
        };
        for (const auto& fixture : fixtures) {
            const auto path = dir.path / fixture.name;
            write_bytes(path, fixture.bytes);
            if (fixture.format == CoverFormat::Unknown) {
                const char* error = fixture.bytes.empty()
                    ? "封面图片文件为空"
                    : "仅支持有效的 JPG 或 PNG 图片文件";
                expect_runtime_error([&] { validate_cover_image(path); }, error, fixture.name);
                expect_runtime_error([&] { validate_and_read_cover_image(path); }, error, fixture.name);
                continue;
            }
            expect(validate_cover_image(path) == fixture.format, fixture.name);
            const auto loaded = validate_and_read_cover_image(path);
            expect(loaded.format == fixture.format && loaded.bytes == fixture.bytes, fixture.name);
        }
    });

#ifdef _WIN32
    test("cover validation reads only the header even when the rest of the file is locked", [] {
        TempDir dir;
        const auto path = dir.path / "locked-body.jpg";
        write_bytes(path, {0xFF, 0xD8, 0xFF});
        fs::resize_file(path, kMaxCoverBytes);
        const HANDLE file = CreateFileW(path.c_str(), GENERIC_READ | GENERIC_WRITE,
            FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
        expect(file != INVALID_HANDLE_VALUE, "open fixture for byte-range lock");
        const std::unique_ptr<void, decltype(&CloseHandle)> close_file(file, CloseHandle);
        OVERLAPPED lock{};
        lock.Offset = 16;
        expect(LockFileEx(file, LOCKFILE_EXCLUSIVE_LOCK | LOCKFILE_FAIL_IMMEDIATELY,
            0, static_cast<DWORD>(kMaxCoverBytes - lock.Offset), 0, &lock) != 0, "lock bytes after header");
        expect_runtime_error([&] { validate_and_read_cover_image(path); }, "读取封面图片文件失败", "full read hits lock");
        expect(validate_cover_image(path) == CoverFormat::Jpeg, "header is readable");
    });
#endif

    test("oversized cover is rejected by size before reading its image bytes", [] {
        TempDir dir;
        const auto path = dir.path / "oversize.jpg";
        write_bytes(path, {0xFF, 0xD8, 0xFF});
        fs::resize_file(path, kMaxCoverBytes + 1);
#ifdef _WIN32
        const HANDLE file = CreateFileW(path.c_str(), GENERIC_READ, 0,
            nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
        expect(file != INVALID_HANDLE_VALUE, "open fixture without read sharing");
        const std::unique_ptr<void, decltype(&CloseHandle)> close_file(file, CloseHandle);
#endif
        constexpr auto error = "封面图片大小不能超过 20 MB";
        expect_runtime_error([&] { validate_cover_image(path); }, error, "validate oversized cover");
        expect_runtime_error([&] { validate_and_read_cover_image(path); }, error, "load oversized cover");
    });

    test("non-ASCII tags survive JSON roundtrip, aliases, and raw byte limits", [] {
        const std::string title = "夜曲🎵\nCafe\xCC\x81";
        const auto tags = json::parse(json{
            {"\tTiTlE ", " \n夜曲🎵\r\nCafe\xCC\x81\x7F\t "},
            {"title", title},
            {" __album__\tArtist_ ", "　宇多田ヒカル "}
        }.dump());
        const auto normalized = validate_and_normalize_tags(tags);
        expect(normalized.fields.size() == 2 && normalized.fields.at("TITLE") == title,
            "combining marks and emoji survive cleanup and duplicate aliases");
        expect(normalized.fields.at("ALBUM ARTIST") == "　宇多田ヒカル ", "non-ASCII spaces are preserved");
        expect(validate_and_normalize_tags(json::parse(json(normalized.fields).dump())).fields == normalized.fields,
            "all normalized bytes survive JSON roundtrip");

        const std::string max_title = std::string(kMaxTagValueBytes - 4, 'x') + "🎵";
        expect(validate_and_normalize_tags(json{{"title", max_title}}).fields.at("TITLE") == max_title,
            "multibyte value at the byte limit is preserved");
        expect_runtime_error([&] { validate_and_normalize_tags(json{{"title", max_title + " "}}); },
            "标签值长度超出限制", "raw bytes before trimming determine the limit");
        expect_runtime_error([] { validate_and_normalize_tags(json{{"ＴＩＴＬＥ", "夜曲"}}); },
            "不支持编辑标签字段：ＴＩＴＬＥ", "non-ASCII keys are not ASCII aliases");
    });

    test("invalidate_covers_manifest removes both track_id and native_path keys while preserving unrelated entries", [] {
        TempDir dir;
        const fs::path manifest = dir.path / "covers.json";
        json initial = {
            {"version", 1},
            {"albums", {{"other_album", {{"cover", "D:\\covers\\other.jpg"}}}}},
            {"tracks", {
                {"file://D:\\Music\\song.flac|0", {{"cover", "D:\\covers\\old1.jpg"}}},
                {"D:\\Music\\song.flac|0", {{"cover", "D:\\covers\\old1.jpg"}}},
                {"D:\\Music\\keep.flac|0", {{"cover", "D:\\covers\\keep.jpg"}}}
            }}
        };
        write_text(manifest, "\xEF\xBB\xBF" + initial.dump(2));

        bool changed = invalidate_covers_manifest(
            manifest, {"file://D:\\Music\\song.flac|0", "D:\\Music\\song.flac|0"});
        expect(changed, "manifest should report modification");

        std::ifstream in(manifest, std::ios::binary);
        json after = json::parse(in);
        expect(after.at("version") == 1, "version preserved");
        expect(after.at("albums").contains("other_album"), "albums preserved");
        expect(!after.at("tracks").contains("file://D:\\Music\\song.flac|0"), "track_id key removed");
        expect(!after.at("tracks").contains("D:\\Music\\song.flac|0"), "native path key removed");
        expect(after.at("tracks").contains("D:\\Music\\keep.flac|0"), "unrelated track preserved");

        expect(!invalidate_covers_manifest(manifest, {"D:\\Music\\nonexistent.flac|0"}), "no-op returns false");
        expect(!invalidate_covers_manifest(dir.path / "missing.json", {"a|0"}), "missing manifest returns false");
        write_text(dir.path / "bad.json", "{not valid json");
        expect_throws([&] { invalidate_covers_manifest(dir.path / "bad.json", {"a|0"}); }, "corrupt manifest cannot confirm invalidation");
    });

    test("blocked cache replacement reports an error and preserves the existing entry", [] {
        TempDir dir;
        const auto manifest = dir.path / "covers.json";
        const std::string original = R"({"tracks":{"edited|0":{"cover":"old.jpg"}}})";
        write_text(manifest, original);
#ifdef _WIN32
        const auto reader = CreateFileW(manifest.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
        expect(reader != INVALID_HANDLE_VALUE, "hold manifest without delete sharing");
        expect_throws([&] { invalidate_covers_manifest(manifest, {"edited|0"}); }, "blocked atomic replacement");
        const auto reply = cover_cache_reply(manifest, "edited|0", {"edited|0"});
        CloseHandle(reader);
        expect(!reply.at("ok") && reply.at("audio_committed") && reply.at("updated_track_id") == "edited|0", "partial completion preserves track identity");
        expect(!reply.at("error").get<std::string>().empty(), "partial completion explains cache failure");
        std::ifstream in(manifest, std::ios::binary);
        expect(std::string(std::istreambuf_iterator<char>(in), {}) == original, "original manifest preserved");
        expect(std::distance(fs::directory_iterator(dir.path), fs::directory_iterator{}) == 1, "failed replacement releases its temporary");
#endif
    });

    test("invalidating cache leaves unrelated files at a previous temporary name intact", [] {
        TempDir dir;
        const auto manifest = dir.path / "covers.json", other = dir.path / "unrelated.txt";
        write_text(manifest, R"({"tracks":{"edited|0":{}}})");
        write_text(other, "unrelated");
        fs::create_hard_link(other, dir.path / "covers.json.tmp");
        expect(invalidate_covers_manifest(manifest, {"edited|0"}), "update manifest safely");
        std::ifstream in(other, std::ios::binary);
        expect(std::string(std::istreambuf_iterator<char>(in), {}) == "unrelated", "temporary cannot truncate another file");
    });

#ifdef _WIN32
    test("metadata worker serializes cover writes while the caller remains free", [] {
        using namespace std::chrono_literals;
        TempDir dir;
        std::promise<void> entered, release;
        auto gate = release.get_future();
        auto ready = entered.get_future();
        const auto caller = std::this_thread::get_id();
        native_ss::MetadataWorker worker(dir.path);
        auto first = worker.enqueue_cover_edit([&]() -> json {
            entered.set_value();
            if (gate.wait_for(2s) != std::future_status::ready) throw std::runtime_error("edit timed out");
            return std::this_thread::get_id() != caller;
        });
        expect(ready.wait_for(2s) == std::future_status::ready, "worker entered blocked edit");
        auto second = worker.enqueue_cover_edit([]() -> json { return 2; });
        expect(second.wait_for(50ms) == std::future_status::timeout, "later edit must wait");
        release.set_value();
        expect(first.get() == true && second.get() == 2, "queued writes complete off thread in order");
    });
#endif
    std::cout << "Summary: " << g_passed << " passed, " << g_failed << " failed.\n";
    return g_failed == 0 ? 0 : 1;
}
