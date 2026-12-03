#include "native_cases.hpp"
#include "tag_cover_editor.hpp"

using namespace e2e;
namespace tags = native_ss::tag_cover;

namespace {
std::string file_id(const fs::path& path, unsigned subsong = 0) {
    const auto utf8 = path.u8string();
    return "file://" + std::string(utf8.begin(), utf8.end()) + "|" + std::to_string(subsong);
}

std::string jpeg() {
    return std::string("\xff\xd8\xff\xe0", 4) + std::string("JFIF\0", 5) + std::string("\xff\xd9", 2);
}

std::string png() {
    return std::string("\x89PNG\r\n\x1a\n", 8) + std::string("\0\0\0\rIHDR", 8);
}
}

int main(int argc, char** argv) {
    return run({
        {1, "F9 writable local audio validates using its RawPath identity", [] {
            FixtureDir dir("audio");
            const auto file = dir.path / L"夜曲.flac";
            write(file, "synthetic");
            const auto result = tags::validate_editable_track(file_id(file));
            EXPECT(result.ok && fs::equivalent(result.native_path, file));
        }},
        {1, "F9 all seven requested fields survive canonicalization", [] {
            const auto result = tags::validate_and_normalize_tags({
                {"title", " Glass "}, {"Artist", "Quartet"}, {"ALBUM", "Winter"},
                {"album artist", "Quartet"}, {"genre", "Classical"}, {"date", "2025"}, {"tracknumber", "07"}
            }).fields;
            EXPECT(result.size() == 7);
            EXPECT(result.at("TITLE") == "Glass" && result.at("ALBUM ARTIST") == "Quartet");
            EXPECT(result.at("ARTIST") == "Quartet" && result.at("ALBUM") == "Winter");
            EXPECT(result.at("GENRE") == "Classical" && result.at("DATE") == "2025");
            EXPECT(result.at("TRACKNUMBER") == "07");
        }},
        {1, "F9 valid JPG is read from a disposable fixture without changing bytes", [] {
            FixtureDir dir("jpeg");
            const auto file = dir.path / "art.jpg";
            write(file, jpeg());
            const auto result = tags::validate_and_read_cover_image(file);
            EXPECT(result.format == tags::CoverFormat::Jpeg);
            EXPECT(std::string(result.bytes.begin(), result.bytes.end()) == jpeg());
        }},
        {1, "F9 valid PNG is read from a disposable fixture without changing bytes", [] {
            FixtureDir dir("png");
            const auto file = dir.path / "art.png";
            write(file, png());
            const auto result = tags::validate_and_read_cover_image(file);
            EXPECT(result.format == tags::CoverFormat::Png);
            EXPECT(std::string(result.bytes.begin(), result.bytes.end()) == png());
        }},
        {1, "F9 file localhost percent-encoded URI validates and empty value clears optional tag", [] {
            FixtureDir dir("uri space");
            const auto file = dir.path / "My Track.flac";
            write(file, "synthetic");
            const auto utf8 = file.u8string();
            std::string encoded = "file://localhost/";
            for (unsigned char ch : utf8) {
                if (ch == ' ') encoded += "%20";
                else if (ch == '\\') encoded += '/';
                else encoded.push_back(static_cast<char>(ch));
            }
            const auto track = tags::validate_editable_track(encoded + "|0");
            EXPECT(track.ok && fs::equivalent(track.native_path, file));
            const auto normalized = tags::validate_and_normalize_tags({
                {"title", "Kept Title"}, {"genre", "   "}, {"date", ""}
            }).fields;
            EXPECT(normalized.at("TITLE") == "Kept Title");
            EXPECT(normalized.at("GENRE").empty() && normalized.at("DATE").empty());
        }},
        {2, "F9 remote track identity is refused even when a local path is offered", [] {
            FixtureDir dir("remote");
            const auto file = dir.path / "local.flac";
            write(file, "synthetic");
            const auto result = tags::validate_editable_track("https://example.invalid/live.flac|0", file);
            EXPECT(!result.ok && !result.error.empty());
        }},
        {2, "F9 CUE sheets and nonzero subsongs are rejected before possible writes", [] {
            FixtureDir dir("cue");
            const auto sheet = dir.path / "album.CUE";
            const auto image = dir.path / "image.flac";
            write(sheet, "synthetic");
            write(image, "synthetic");
            EXPECT(!tags::validate_editable_track(file_id(sheet)).ok);
            EXPECT(!tags::validate_editable_track(file_id(image, 2)).ok);
        }},
        {2, "F9 read-only local audio is refused and stays unchanged", [] {
            FixtureDir dir("readonly");
            const auto file = dir.path / "readonly.flac";
            write(file, "synthetic");
            fs::permissions(file, fs::perms::owner_write | fs::perms::group_write | fs::perms::others_write,
                fs::perm_options::remove);
            const auto result = tags::validate_editable_track(file_id(file));
            fs::permissions(file, fs::perms::owner_write, fs::perm_options::add);
            EXPECT(!result.ok && !result.error.empty() && read(file) == "synthetic");
        }},
        {2, "F9 extension alone cannot make arbitrary bytes a cover image", [] {
            FixtureDir dir("invalid-cover");
            const auto file = dir.path / "fake.jpg";
            write(file, "this is plain text");
            rejects([&] { tags::validate_and_read_cover_image(file); });
        }},
        {2, "F9 JPG signature cannot bypass the 20 MiB size bound", [] {
            FixtureDir dir("oversize");
            const auto file = dir.path / "too-big.jpg";
            write(file, jpeg());
            fs::resize_file(file, 20u * 1024u * 1024u + 1);
            rejects([&] { tags::validate_and_read_cover_image(file); });
            EXPECT(fs::file_size(file) == 20971521);
        }},
        {2, "F9 unknown field or nonstring value cannot reach metadata writes", [] {
            rejects([] { tags::validate_and_normalize_tags({{"COMMENT", "unexpected"}}); });
            rejects([] { tags::validate_and_normalize_tags({{"TRACKNUMBER", 7}}); });
        }},
        {2, "F9 empty tags object is rejected before scheduling async writes", [] {
            rejects([] { tags::validate_and_normalize_tags(json::object()); });
        }},
        {2, "F9 missing file and directory targets are refused", [] {
            FixtureDir dir("missing-or-dir");
            const auto missing = tags::validate_editable_track(file_id(dir.path / "does-not-exist.flac"));
            EXPECT(!missing.ok && missing.reason == tags::TrackEditDenyReason::MissingFile);
            const auto directory = tags::validate_editable_track(file_id(dir.path));
            EXPECT(!directory.ok && directory.reason == tags::TrackEditDenyReason::NotRegularFile);
        }},
        {2, "F9 zero-byte cover fails while exact 20 MiB cover passes", [] {
            FixtureDir dir("cover-bounds");
            const auto emptyFile = dir.path / "empty.jpg";
            write(emptyFile, "");
            rejects([&] { tags::validate_and_read_cover_image(emptyFile); });
            const auto exactMax = dir.path / "exact-20mib.jpg";
            write(exactMax, jpeg());
            fs::resize_file(exactMax, 20u * 1024u * 1024u);
            const auto loaded = tags::validate_and_read_cover_image(exactMax);
            EXPECT(loaded.format == tags::CoverFormat::Jpeg);
            EXPECT(loaded.bytes.size() == 20u * 1024u * 1024u);
        }},
        {2, "F9 conflicting duplicate tag keys with different values are rejected", [] {
            rejects([] { tags::validate_and_normalize_tags({{"title", "First"}, {"TITLE", "Second"}}); });
            const auto agreed = tags::validate_and_normalize_tags({{"title", " Same "}, {"TITLE", "Same"}}).fields;
            EXPECT(agreed.at("TITLE") == "Same");
        }},
        {3, "F9 replacing one exact cover removes only the corresponding track cache entry", [] {
            FixtureDir dir("edited-art");
            const auto file = dir.path / "art.jpg";
            const auto manifest = dir.path / "covers.json";
            const auto target = file_id(dir.path / "a.flac");
            const auto other = file_id(dir.path / "b.flac");
            write(file, jpeg());
            const json saved{{"version", 1}, {"tracks", {{target, {{"status", "found"}}},
                {other, {{"status", "found"}}}}}, {"albums", {{"Reference", {{"status", "found"}}}}}};
            write(manifest, saved.dump());
            EXPECT(tags::validate_and_read_cover_image(file).format == tags::CoverFormat::Jpeg);
            EXPECT(tags::invalidate_covers_manifest(manifest, {target}));
            const auto updated = json::parse(read(manifest));
            EXPECT(!updated.at("tracks").contains(target) && updated.at("tracks").at(other) == saved.at("tracks").at(other));
            EXPECT(updated.at("albums") == saved.at("albums"));
        }},
        {4, "F9 replacing one cover in a 200-track archive leaves 199 cache entries intact", [] {
            FixtureDir dir("cover-archive");
            const auto manifest = dir.path / "covers.json";
            json tracks = json::object();
            for (int i = 0; i < 200; ++i) {
                const auto id = file_id(dir.path / (std::to_string(i) + ".flac"));
                tracks[id] = {{"status", "found"}, {"cover", "art-" + std::to_string(i) + ".jpg"}};
            }
            const auto target = file_id(dir.path / "123.flac");
            write(manifest, json{{"version", 1}, {"tracks", tracks}, {"albums", json::object()}}.dump());
            EXPECT(tags::invalidate_covers_manifest(manifest, {target}));
            tracks.erase(target);
            EXPECT(json::parse(read(manifest)).at("tracks") == tracks);
        }}
    }, argc, argv);
}
