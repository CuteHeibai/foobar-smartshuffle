#include "native_cases.hpp"
#include "async_writer.hpp"
#include "backup_manager.hpp"
#include "listening_stats.hpp"
#include "personal_store.hpp"
#include "stats_analytics.hpp"
#include "tag_cover_editor.hpp"

#include <array>
#include <windows.h>
#include <bcrypt.h>
#include <map>
#include <set>

using namespace e2e;
namespace backup = native_ss::backup;

namespace {
constexpr int64_t now = 1796025600;
const std::array<std::string_view, 4> names{"personal.json", "store.json", "artists.json", "covers.json"};

std::string reference_sha256(std::string bytes) {
    BCRYPT_ALG_HANDLE sha256 = nullptr;
    EXPECT(BCryptOpenAlgorithmProvider(&sha256, BCRYPT_SHA256_ALGORITHM, nullptr, 0) >= 0);
    std::array<unsigned char, 32> digest{};
    const auto status = BCryptHash(sha256, nullptr, 0, reinterpret_cast<PUCHAR>(bytes.data()),
        static_cast<ULONG>(bytes.size()), digest.data(), static_cast<ULONG>(digest.size()));
    BCryptCloseAlgorithmProvider(sha256, 0);
    EXPECT(status >= 0);
    std::string hex;
    for (unsigned char byte : digest) {
        hex += "0123456789abcdef"[byte >> 4];
        hex += "0123456789abcdef"[byte & 0xf];
    }
    return hex;
}

json track(const std::string& label) {
    return {{"id", "file://P:\\Music\\" + label + ".flac|0"},
        {"title", label}, {"artist", "Fixture Artist"}, {"album", "Fixture Album"}, {"duration", 180}};
}

void record(ss::PersonalStore& store, const std::string& label, int64_t start) {
    store.begin(track(label), start);
    store.listen(100);
    store.finish("completed", start + 100);
}

void seed(const fs::path& root, const std::string& label, const json& common_history) {
    fs::create_directory(root);
    ss::PersonalStore personal;
    personal.load(common_history, now);
    personal.set("favorites", {track("Same"), track(label)}, true, now - 3600);
    personal.set("later", {track(label)}, true, now - 3600);
    record(personal, label, now - (label == "Source" ? 8000 : 7000));
    write(root / "personal.json", personal.dump().dump(2));
    write(root / "store.json", json{{"version", 1}, {"enabled", label == "Source"},
        {"shuffle_strategy", label == "Source" ? "free" : "round"},
        {"lifetime", {{track(label).at("id").get<std::string>(), 100}}},
        {"recent", json::object()}, {"rounds", json::object()}}.dump(2));
    write(root / "artists.json", json{{label, {{"name", label}, {"verified", false}}}}.dump(2));
    write(root / "covers.json", json{{"version", 1}, {"tracks", json::object()},
        {"albums", {{label, {{"status", "not_found"}}}}}}.dump(2));
}

using Profile = std::map<std::string_view, json>;
Profile profile(const fs::path& root) {
    Profile data;
    for (const auto& name : names) data.emplace(name, json::parse(read(root / name)));
    return data;
}

struct BackupFixture {
    FixtureDir temp{"backup-profile"};
    fs::path source = temp.path / "source";
    fs::path target = temp.path / "target";
    fs::path bundle = temp.path / "portable.ssbackup";

    BackupFixture() {
        // Both profiles inherited the same event before diverging.
        ss::PersonalStore common;
        record(common, "Same", now - 9000);
        seed(source, "Source", common.dump());
        seed(target, "Destination", common.dump());
    }

    json write_bundle() { return backup::export_backup(source, bundle, now); }

    json restore(std::string mode) { return backup::import_backup(target, bundle, mode, now + 20); }

    void change_bundle(const std::function<void(json&)>& change) const {
        auto data = json::parse(read(bundle));
        change(data);
        write(bundle, data.dump());
    }
};

// Run the production dispatch branch with real profile files. Only the engine
// state, SDK-facing operations and the normal save/reload hooks are doubled.
struct BackupEngine {
    fs::path root;
    native_ss::io::AsyncWriter asyncWriter;
    ss::PersonalStore personal;
    json store{{"version",1}}, response;
    std::string personalError,lastBackupAt,lastBackupPath,lastRestoreAt;
    bool profileBlocked=false,storeReady=true,personalReady=true,dispatchBusy=false,personalDirty=true;
    unsigned drained=0;

    explicit BackupEngine(fs::path dir):root(std::move(dir)){
        if(fs::exists(root/"personal.json"))personal.load(readjson(root/"personal.json",true),now);
        if(fs::exists(root/"store.json"))store=readjson(root/"store.json",true);
    }
    int64_t epoch() const { return now; }
    std::wstring wide(const std::string& path){ return fs::u8path(path).wstring(); }
    std::optional<fs::path> backup_dialog(bool){ throw std::logic_error("unexpected dialog"); }
    json readjson(const fs::path& path,bool){ return json::parse(read(path)); }
    void load_store(const json& value,bool){ store=value; }
    json store_document() const { return store; }
    void finish_personal_write(bool wait){ EXPECT(wait); ++drained; }
    void quiesce_metadata(){}
    void accrue(bool persist=true){ if(persist)save(true); }
    void save(bool){ write(root/"store.json",store.dump()); }
    void save_personal(bool){ write(root/"personal.json",personal.dump().dump()); personalDirty=false; }
    void reload_after_restore(){}
    void publish(){}
    json export_profile_backup(const fs::path& from,const fs::path& dest,int64_t time){
        return backup::export_backup(from,dest,time);
    }
#include "backup_dispatch.inc"
    void restore(const fs::path& path,const char* mode){
        dispatch({{"op","backup_import"},{"path",backup::utf8(path)},{"mode",mode}});
    }
};
}

int main(int argc, char** argv) {
    // The all-tier runner hands this run's real import result to the windowless VM.
    const bool emit_replay = argc == 3 && std::string_view(argv[2]) == "--write-favorite-replay";
    if (emit_replay) --argc;
    return run({
        {1, "F11 export includes all four profile files with a versioned checksum envelope", [] {
            BackupFixture data;
            const auto export_result = data.write_bundle();
            const auto bundle = json::parse(read(data.bundle));
            EXPECT(export_result.at("ok") == true && export_result.at("file_count") == 4);
            EXPECT(bundle.at("format") == "smartshuffle-backup" && bundle.at("version") == 1);
            EXPECT(bundle.at("created_at") == "2026-11-30T08:00:00Z");
            EXPECT(bundle.at("created_at") == export_result.at("created_at"));
            auto payload = bundle;
            payload.erase("sha256");
            EXPECT(bundle.at("sha256") == reference_sha256(payload.dump()));
            EXPECT(bundle.at("sha256") == export_result.at("sha256"));
            for (const auto& key : names) EXPECT(bundle.at("files").contains(key));
        }},
        {1, "F11 overwrite restores all four contents into an independent profile", [] {
            BackupFixture data;
            const auto source = profile(data.source);
            data.write_bundle();
            const auto result = data.restore("overwrite");
            EXPECT(result.at("ok") == true && result.at("mode") == "overwrite");
            EXPECT(profile(data.target) == source);
        }},
        {1, "F11 successful overwrite first preserves all four destination documents", [] {
            BackupFixture data;
            const auto original = profile(data.target);
            data.write_bundle();
            const auto result = data.restore("overwrite");
            const auto safety = fs::u8path(result.at("backup_dir").get<std::string>());
            EXPECT(fs::equivalent(safety.parent_path(), data.target / "backups"));
            EXPECT(profile(safety) == original);
        }},
        {1, "F11 merge preserves local and imported members while deduplicating same favorite", [] {
            BackupFixture data;
            data.write_bundle();
            const auto result = data.restore("merge");
            EXPECT(result.at("ok") == true && result.at("mode") == "merge");
            EXPECT(result.at("stats").at("favorites") == 3 && result.at("stats").at("later") == 2);
            ss::PersonalStore reloaded;
            reloaded.load(profile(data.target).at("personal.json"), now + 20);
            for (const auto* label : {"Same", "Source", "Destination"})
                EXPECT(reloaded.contains("favorites", track(label).at("id").get<std::string>()));
        }},
        {1, "F11 merged listening history reloads with distinct event IDs and one common listen", [] {
            BackupFixture data;
            data.write_bundle();
            const auto result = data.restore("merge");
            EXPECT(result.at("stats").at("history") == 3);
            ss::PersonalStore reloaded;
            reloaded.load(profile(data.target).at("personal.json"), now + 20);
            const auto items = reloaded.page("history", 0, 10).at("items");
            EXPECT(items.size() == 3);
            std::set<uint64_t> events;
            for (const auto& row : items) events.insert(row.at("event_id").get<uint64_t>());
            EXPECT(events.size() == 3);
        }},
        {2, "F11 checksum mismatch rejects restoration before any document changes", [] {
            BackupFixture data;
            const auto original = profile(data.target);
            data.write_bundle();
            data.change_bundle([](json& bundle) { bundle["sha256"] = std::string(64, '0'); });
            rejects([&] { data.restore("overwrite"); });
            EXPECT(profile(data.target) == original && !fs::exists(data.target / "backups"));
        }},
        {2, "F11 dispatch rejects corrupt backups without creating files or replacing post-load edits", [] {
            BackupFixture data;
            data.write_bundle();
            data.change_bundle([](json& bundle){ bundle["sha256"]=std::string(64,'0'); });
            for(auto mode:{"overwrite","merge"}) for(bool empty:{false,true}){
                auto dir=data.temp.path/(std::string(mode)+(empty?"-empty":"-updated"));
                if(empty)fs::create_directory(dir);
                else fs::copy(data.target,dir,fs::copy_options::recursive);
                BackupEngine engine(dir);
                if(!empty){
                    ss::PersonalStore newer;
                    newer.set("favorites",{track("After load")},true,now);
                    write(dir/"personal.json",newer.dump().dump(2));
                    write(dir/"store.json",R"({"version":1, "appearance":"dark"})");
                }
                const auto before=backup::read_originals(dir);
                try { engine.restore(data.bundle,mode); throw std::logic_error("corrupt backup accepted"); }
                catch(const std::invalid_argument& e){ EXPECT(std::string(e.what())=="备份校验和不匹配"); }
                EXPECT(engine.drained==0 && backup::read_originals(dir)==before);
                EXPECT(!fs::exists(dir/"backups") && !fs::exists(dir/backup::journal_name));
            }
        }},
        {2, "F11 dispatch preserves pending favorites and settings through a rejected then successful merge", [] {
            BackupFixture data;
            BackupEngine engine(data.target);
            const auto before=backup::read_originals(data.target);
            engine.personal.set("favorites",{track("Pending")},true,now);
            engine.store["appearance"]="dark";
            data.write_bundle();
            data.change_bundle([](json& bundle){
                bundle["files"]["personal.json"]["revision"]=UINT64_MAX;
                bundle.erase("sha256");
                bundle["sha256"]=reference_sha256(bundle.dump());
            });
            rejects([&]{ engine.restore(data.bundle,"merge"); });
            EXPECT(engine.drained==1 && backup::read_originals(data.target)==before);
            EXPECT(!fs::exists(data.target/"backups") && !fs::exists(data.target/backup::journal_name));
            data.write_bundle();
            engine.restore(data.bundle,"merge");
            EXPECT(engine.response.at("ok")==true && engine.drained==2);
            const auto snapshot=fs::u8path(engine.response.at("backup_dir").get<std::string>());
            EXPECT(backup::read_originals(snapshot)==before);
            BackupEngine reloaded(data.target);
            for(auto label:{"Pending","Destination","Source"})
                EXPECT(reloaded.personal.contains("favorites",track(label).at("id").get<std::string>()));
            EXPECT(reloaded.store.at("appearance")=="dark");
        }},
        {2, "F11 overwrite retains damaged disk originals after a healthy profile load", [] {
            BackupFixture data;
            const auto loaded = profile(data.target);
            ss::PersonalStore active;
            active.load(loaded.at("personal.json"), now);
            EXPECT(active.contains("favorites", track("Destination").at("id").get<std::string>()));
            const std::string bad_personal("runtime\0damage", 14);
            const std::string bad_store = "\xEF\xBB\xBF{broken settings\r\n";
            write(data.target / "personal.json", bad_personal);
            write(data.target / "store.json", bad_store);
            data.write_bundle();
            data.change_bundle([](json& bundle) { bundle["sha256"] = std::string(64, '0'); });
            rejects([&] { data.restore("overwrite"); });
            EXPECT(read(data.target / "personal.json") == bad_personal && read(data.target / "store.json") == bad_store);
            data.write_bundle();
            const auto result = data.restore("overwrite");
            const auto snapshot = fs::u8path(result.at("backup_dir").get<std::string>());
            EXPECT(read(snapshot / "personal.json") == bad_personal && read(snapshot / "store.json") == bad_store);
            EXPECT(profile(data.target) == profile(data.source));
        }},
        {2, "F11 unsupported format version leaves destination untouched", [] {
            BackupFixture data;
            const auto original = profile(data.target);
            data.write_bundle();
            data.change_bundle([](json& bundle) { bundle["version"] = 2; });
            rejects([&] { data.restore("overwrite"); });
            EXPECT(profile(data.target) == original);
        }},
        {2, "F11 missing payload document does not restore a partial profile", [] {
            BackupFixture data;
            std::map<std::string_view, std::string> original;
            for (const auto name : names) original[name] = read(data.target / name);
            for (const auto* required : {"personal.json", "store.json"}) {
                data.write_bundle();
                data.change_bundle([&](json& bundle) {
                    EXPECT(bundle.at("files").erase(required) == 1);
                    bundle.erase("sha256");
                    const auto hash = reference_sha256(bundle.dump());
                    bundle["sha256"] = hash;
                });
                std::string error;
                try { data.restore("merge"); }
                catch (const std::exception& rejected) { error = rejected.what(); }
                EXPECT(error == "缺少个人数据或设置");
                for (const auto name : names) EXPECT(read(data.target / name) == original.at(name));
                EXPECT(!fs::exists(data.target / "backups"));
            }
        }},
        {2, "F11 truncated backup JSON fails without touching destination", [] {
            BackupFixture data;
            const auto original = profile(data.target);
            data.write_bundle();
            const auto bytes = read(data.bundle);
            write(data.bundle, bytes.substr(0, bytes.size() / 2));
            rejects([&] { data.restore("merge"); });
            EXPECT(profile(data.target) == original);
        }},
        {2, "F11 independently signed but invalid personal schema cannot replace current profile", [] {
            BackupFixture data;
            const auto original = profile(data.target);
            data.write_bundle();
            data.change_bundle([](json& bundle) {
                auto& payload = bundle.at("files").at("personal.json");
                payload = payload.is_string() ? json("[]") : json::array();
                bundle.erase("sha256");
                const auto checksum = reference_sha256(bundle.dump());
                bundle["sha256"] = checksum;
            });
            rejects([&] { data.restore("overwrite"); });
            EXPECT(profile(data.target) == original && !fs::exists(data.target / "backups"));
        }},
        {2, "F11 unknown restore mode cannot silently overwrite the destination", [] {
            BackupFixture data;
            const auto original = profile(data.target);
            data.write_bundle();
            rejects([&] { data.restore("replace"); });
            EXPECT(profile(data.target) == original);
        }},
        {2, "F11 two independently recorded plays with identical timing remain distinct through merge", [] {
            BackupFixture data;
            const auto same_track = track("Coincident").at("id");
            for (const auto& root : {data.source, data.target}) {
                ss::PersonalStore personal;
                personal.load(profile(root).at("personal.json"), now);
                record(personal, "Coincident", now - 4000);
                write(root / "personal.json", personal.dump().dump());
            }
            data.write_bundle();
            EXPECT(data.restore("merge").at("stats").at("history") == 5);
            ss::PersonalStore restored;
            restored.load(profile(data.target).at("personal.json"), now + 20);
            std::set<uint64_t> event_ids;
            for (const auto& row : restored.history()) {
                if (row.at("id") == same_track)
                    event_ids.insert(row.at("event_id").get<uint64_t>());
            }
            EXPECT(event_ids.size() == 2);
        }},
        {2, "F11 recover_interrupted_restore rolls back partial commit using journal marker", [] {
            BackupFixture data;
            const auto original = profile(data.target);
            const auto snapDir = data.target / "backups" / "2026-11-30T080000Z";
            fs::create_directories(snapDir);
            json present = json::array();
            for (const auto& name : names) {
                write(snapDir / name, read(data.target / name));
                present.push_back(std::string(name));
            }
            write(data.target / backup::journal_name,
                json{{"snapshot", "2026-11-30T080000Z"}, {"present", present}}.dump());
            write(data.target / "personal.json", "{\"corrupted\":true}");
            write(data.target / "store.json", "{\"version\":99}");
            backup::recover_interrupted_restore(data.target);
            EXPECT(!fs::exists(data.target / backup::journal_name));
            EXPECT(profile(data.target) == original);
        }},
        {2, "F11 exporting backup inside active profile directory is rejected", [] {
            BackupFixture data;
            rejects([&] { backup::export_backup(data.source, data.source / "inside.json", now); });
            fs::create_directories(data.source / "nested");
            rejects([&] { backup::export_backup(data.source, data.source / "nested" / "inside.json", now); });
        }},
        {2, "F11 UTF-8 BOM prefixed profile JSON documents export and restore cleanly", [] {
            BackupFixture data;
            const auto expected = profile(data.source);
            for (const auto* name : {"personal.json", "store.json"}) {
                write(data.source / name, std::string("\xEF\xBB\xBF") + read(data.source / name));
            }
            data.write_bundle();
            EXPECT(data.restore("overwrite").at("ok") == true);
            EXPECT(profile(data.target) == expected);
        }},
        {3, "F11 merge and re-export carry local settings plus both metadata sources", [] {
            BackupFixture data;
            data.write_bundle();
            data.restore("merge");
            const auto merged = profile(data.target);
            EXPECT(merged.at("store.json").at("shuffle_strategy") == "round");
            EXPECT(merged.at("artists.json").contains("Source") && merged.at("artists.json").contains("Destination"));
            EXPECT(merged.at("covers.json").at("albums").contains("Source"));
            EXPECT(merged.at("covers.json").at("albums").contains("Destination"));
            const auto followup = data.temp.path / "merged.ssbak";
            EXPECT(backup::export_backup(data.target, followup, now + 30).at("file_count") == 4);
            backup::import_backup(data.source, followup, "overwrite", now + 35);
            EXPECT(profile(data.source) == merged);
        }},
        {3, "F11+F8 restored history changes real listening analytics without doubling the common event", [] {
            BackupFixture data;
            auto recap = [&](const fs::path& root) {
                ss::PersonalStore reloaded;
                reloaded.load(profile(root).at("personal.json"), now + 20);
                const auto history = reloaded.page("history", 0, 10).at("items").get<std::vector<json>>();
                return ss::compute_listening_analytics(history, now + 20);
            };
            EXPECT(recap(data.target).total_seconds == 200);
            data.write_bundle();
            EXPECT(data.restore("merge").at("stats").at("history") == 3);
            const auto overview = recap(data.target);
            EXPECT(overview.total_seconds == 300);
            EXPECT(overview.top_artists.at(0).artist == "Fixture Artist");
            EXPECT(overview.top_artists.at(0).seconds == 300);
        }},
        {3, "F11+F8 play_uuid deduplicates partial and terminal events across repeated merges", [] {
            BackupFixture data;
            const auto sharedId = track("UuidTrack").at("id").get<std::string>();
            const std::string sharedUuid = "0123456789abcdef0123456789abcdef";
            auto injectUuid = [&](const fs::path& root, double listened, bool estimated, int64_t ended) {
                auto p = profile(root).at("personal.json");
                const uint64_t nextId = p.at("next_event_id").get<uint64_t>();
                p["next_event_id"] = nextId + 1;
                p["history"].push_back({{"event_id", nextId}, {"play_uuid", sharedUuid},
                    {"id", sharedId}, {"title", "UuidTrack"}, {"artist", "UUID Artist"},
                    {"album", "Fixture Album"}, {"duration", 180}, {"started_at", now - 3000},
                    {"ended_at", ended}, {"listened", listened},
                    {"outcome", estimated ? "interrupted" : "completed"},
                    {"qualified", listened >= 30}, {"estimated_end", estimated}});
                write(root / "personal.json", p.dump());
            };
            injectUuid(data.target, 45.0, true, now - 2955);
            injectUuid(data.source, 140.0, false, now - 2860);
            data.write_bundle();
            const auto merged = data.restore("merge");
            EXPECT(merged.at("stats").at("history") == 4);
            ss::PersonalStore reloaded;
            reloaded.load(profile(data.target).at("personal.json"), now + 20);
            const auto history = reloaded.page("history", 0, 20).at("items").get<std::vector<json>>();
            size_t uuidCount = 0;
            double uuidListened = 0;
            for (const auto& row : history) {
                if (row.value("play_uuid", std::string{}) == sharedUuid) {
                    ++uuidCount;
                    uuidListened = row.at("listened").get<double>();
                }
            }
            EXPECT(uuidCount == 1 && uuidListened == 140.0);
            const auto recap = ss::compute_listening_analytics(history, now + 20);
            EXPECT(recap.total_seconds == 440.0);
        }},
        {3, "F7+F11 merge restore adds an unheard alternate to the duplicate catalog", [] {
            BackupFixture data;
            auto alternate = track("Destination");
            alternate["id"] = "file://P:\\Music\\Portable.mp3|0";
            ss::PersonalStore imported;
            imported.load(profile(data.source).at("personal.json"), now);
            EXPECT(imported.set("favorites", {alternate}, true, now));
            write(data.source / "personal.json", imported.dump().dump());
            auto scan = [&] {
                ss::PersonalStore local;
                local.load(profile(data.target).at("personal.json"), now + 20);
                std::vector<ss::DuplicateCandidate> catalog;
                for (const auto& row : local.favorites()) {
                    const auto id = row.at("id").get<std::string>();
                    auto path = id.substr(0, id.rfind('|'));
                    catalog.push_back({id, path, row.at("title"), row.at("artist"),
                        path.ends_with(".mp3") ? "MP3" : "FLAC", row.at("duration"), 0});
                }
                return ss::find_duplicate_groups(catalog);
            };
            EXPECT(scan().total_groups == 0);
            data.write_bundle();
            EXPECT(data.restore("merge").at("stats").at("favorites") == 4);
            const auto report = scan();
            EXPECT(report.total_groups == 1 && report.total_duplicates == 1);
            std::set<std::string> found;
            for (const auto& item : report.groups.front().items) found.insert(item.track_id);
            const std::set<std::string> expected{track("Destination").at("id"), alternate.at("id")};
            EXPECT(found == expected);
        }},
        {3, "F11 restored membership and import reply for the current-track shortcut replay", [emit_replay] {
            BackupFixture data;
            const auto selected = track("Source");
            const auto id = selected.at("id").get<std::string>();
            ss::PersonalStore personal;
            personal.load(profile(data.target).at("personal.json"), now);
            EXPECT(personal.summary(id).at("now_favorite") == false);
            const auto before = personal.summary(id);
            data.write_bundle();
            auto imported = data.restore("merge");
            EXPECT(imported.at("stats").at("favorites") == 3);
            personal.load(profile(data.target).at("personal.json"), now + 20);
            EXPECT(personal.summary(id).at("now_favorite") == true);
            if (emit_replay) {
                // Rebase only the machine-specific parent onto the VM's virtual profile.
                auto folder = fs::u8path(imported.at("backup_dir").get<std::string>()).filename().string();
                imported["backup_dir"] = "P:\\Fixture\\backups\\" + folder;
                json ids = json::array();
                for (const auto& member : personal.favorites()) ids.push_back(member.at("id"));
                write("favorite-restore.json", json{{"track", selected}, {"before", before},
                    {"personal", personal.summary(id)}, {"members", ids}, {"response", imported}}.dump(2));
            }
            EXPECT(personal.set("favorites", {selected}, false, now + 21));
            EXPECT(personal.summary(id).at("now_favorite") == false);
            EXPECT(personal.page("favorites", 0, 10).at("total") == 2);
            EXPECT(personal.contains("favorites", track("Destination").at("id").get<std::string>()));
        }},
        {3, "F9+F11 cover invalidation survives export and overwrite of a restored profile", [] {
            BackupFixture data;
            const auto edited = track("Source").at("id").get<std::string>();
            const auto neighbor = track("Same").at("id").get<std::string>();
            auto covers = profile(data.source).at("covers.json");
            covers["tracks"] = {{edited, {{"status", "found"}, {"cover", "old.jpg"}}},
                {neighbor, {{"status", "found"}, {"cover", "neighbor.jpg"}}}};
            write(data.source / "covers.json", covers.dump());
            data.write_bundle();
            EXPECT(data.restore("overwrite").at("ok") == true);
            EXPECT(profile(data.target).at("covers.json") == covers);

            const auto replacement = data.temp.path / "replacement.jpg";
            write(replacement, std::string("\xff\xd8\xff\xe0", 4) + std::string("JFIF\0", 5));
            EXPECT(native_ss::tag_cover::validate_and_read_cover_image(replacement).format ==
                native_ss::tag_cover::CoverFormat::Jpeg);
            EXPECT(native_ss::tag_cover::invalidate_covers_manifest(data.target / "covers.json", {edited}));
            const auto updated_bundle = data.temp.path / "cover-updated.ssbackup";
            EXPECT(backup::export_backup(data.target, updated_bundle, now + 30).at("ok") == true);
            EXPECT(backup::import_backup(data.source, updated_bundle, "overwrite", now + 35).at("ok") == true);
            covers.at("tracks").erase(edited);
            EXPECT(profile(data.source).at("covers.json") == covers);
        }},
        {4, "F5+F11+F8 favorite and listening changes survive a two-profile backup round trip", [] {
            BackupFixture data;
            const auto selected = track("Source");
            const auto id = selected.at("id").get<std::string>();
            ss::PersonalStore portable;
            portable.load(profile(data.source).at("personal.json"), now);
            EXPECT(portable.summary(id).at("now_favorite") == true);
            EXPECT(portable.set("favorites", {selected}, false, now));
            write(data.source / "personal.json", portable.dump().dump());
            data.write_bundle();
            EXPECT(data.restore("overwrite").at("stats").at("history") == 2);

            ss::PersonalStore target;
            target.load(profile(data.target).at("personal.json"), now + 20);
            EXPECT(target.summary(id).at("now_favorite") == false);
            EXPECT(ss::compute_listening_analytics(target.history(), now + 20).total_seconds == 200);
            EXPECT(target.set("favorites", {selected}, true, now + 21));
            record(target, "Source", now + 30);
            write(data.target / "personal.json", target.dump().dump());
            const auto return_bundle = data.temp.path / "return.ssbackup";
            EXPECT(backup::export_backup(data.target, return_bundle, now + 131).at("ok") == true);
            EXPECT(backup::import_backup(data.source, return_bundle, "overwrite", now + 132).at("ok") == true);

            portable.load(profile(data.source).at("personal.json"), now + 132);
            EXPECT(portable.summary(id).at("now_favorite") == true);
            EXPECT(portable.summary(id).at("history_count") == 3);
            const auto recap = ss::compute_listening_analytics(portable.history(), now + 132);
            EXPECT(recap.total_seconds == 300 && recap.top_artists.front().seconds == 300);
            EXPECT(portable.page("history", 0, 1).at("items").front().at("id") == id);
        }},
        {4, "F11+F7+F8 portable restore merges physical copies and recomputes recap from reloaded plays", [] {
            BackupFixture data;
            auto sourceProfile = profile(data.source);
            ss::PersonalStore source;
            source.load(sourceProfile.at("personal.json"), now);
            auto alternate = track("Same");
            alternate["id"] = "file://P:\\Music\\Same portable.mp3|0";
            source.begin(alternate, now - 5000);
            source.listen(125);
            source.finish("completed", now - 4875);
            write(data.source / "personal.json", source.dump().dump());
            data.write_bundle();
            EXPECT(data.restore("merge").at("stats").at("history") == 4);
            ss::PersonalStore reloaded;
            reloaded.load(profile(data.target).at("personal.json"), now + 20);
            const auto history = reloaded.page("history", 0, 10).at("items").get<std::vector<json>>();
            std::vector<ss::DuplicateCandidate> copies;
            for (const auto& event : history) {
                const auto id = event.at("id").get<std::string>();
                const auto path = id.substr(0, id.rfind('|'));
                copies.push_back({id, path, event.at("title").get<std::string>(),
                    event.at("artist").get<std::string>(), path.ends_with(".mp3") ? "MP3" : "FLAC",
                    event.at("duration").get<double>(), 1});
            }
            const auto groups = ss::duplicate_report_json(ss::find_duplicate_groups(copies));
            EXPECT(groups.at("total_groups") == 1 && groups.at("total_duplicates") == 1);
            const auto& group = groups.at("groups").front();
            EXPECT(group.at("title") == "Same");
            const auto& items = group.at("items");
            EXPECT(std::any_of(items.begin(), items.end(), [&](const json& item) {
                return item.at("track_id") == alternate.at("id");
            }));
            auto ranking = [&](bool merge) {
                return ss::listening_stats(history, std::set<std::string>{}, "2026-11-27", "2026-12-02",
                    "plays", false, 0, 20, ss::LocalListeningDay{}, merge, now + 20);
            };
            EXPECT(ranking(false).at("total") == 4);
            const auto merged = ranking(true);
            EXPECT(merged.at("total") == 3);
            EXPECT(merged.at("rows").front().at("title") == "Same");
            EXPECT(merged.at("rows").front().at("plays") == 2);
            const auto& recap = merged.at("overview");
            EXPECT(recap.at("total_seconds") == 425);
            EXPECT(recap.at("top_artists").front().at("seconds") == 425);
        }},
        {4, "F11+F9+F7+F8 edit a restored copy then listen to the duplicate found under its new title", [] {
            BackupFixture data;
            const auto target_id = track("Source").at("id").get<std::string>();
            const auto reference_id = track("Same").at("id").get<std::string>();
            auto covers = profile(data.source).at("covers.json");
            covers["tracks"] = {{target_id, {{"status", "found"}}}, {reference_id, {{"status", "not_found"}}}};
            write(data.source / "covers.json", covers.dump());
            data.write_bundle();
            EXPECT(data.restore("overwrite").at("stats").at("history") == 2);
            ss::PersonalStore restored;
            restored.load(profile(data.target).at("personal.json"), now + 20);
            std::vector<ss::DuplicateCandidate> copies;
            for (const auto& member : restored.favorites()) {
                const auto id = member.at("id").get<std::string>();
                copies.push_back({id, id.substr(0, id.rfind('|')), member.at("title"), member.at("artist"),
                    "FLAC", member.at("duration"), 1});
            }
            EXPECT(copies.size() == 2 && ss::find_duplicate_groups(copies).groups.empty());
            auto edited = std::find_if(copies.begin(), copies.end(),
                [&](const auto& copy) { return copy.track_id == target_id; });
            EXPECT(edited != copies.end());
            auto reference = std::find_if(copies.begin(), copies.end(),
                [&](const auto& copy) { return copy.track_id == reference_id; });
            EXPECT(reference != copies.end());
            const auto tags = native_ss::tag_cover::validate_and_normalize_tags({
                {"title", " " + reference->title + " "}, {"artist", reference->artist}}).fields;
            edited->title = tags.at("TITLE");
            edited->artist = tags.at("ARTIST");
            const auto manifest = data.target / "covers.json";
            EXPECT(json::parse(read(manifest)) == covers);
            EXPECT(native_ss::tag_cover::invalidate_covers_manifest(manifest, {edited->track_id}));
            covers.at("tracks").erase(target_id);
            EXPECT(json::parse(read(manifest)) == covers);

            const auto report = ss::duplicate_report_json(ss::find_duplicate_groups(copies));
            EXPECT(report.at("total_groups") == 1 && report.at("total_duplicates") == 1);
            const auto& group = report.at("groups").front();
            const auto& items = group.at("items");
            auto located = std::find_if(items.begin(), items.end(),
                [&](const json& item) { return item.at("track_id") == target_id; });
            EXPECT(located != items.end() && group.at("title") == "Same");
            restored.begin({{"id", located->at("track_id")}, {"title", group.at("title")},
                {"artist", group.at("artist")}, {"duration", located->at("duration")}}, now + 21);
            restored.listen(73);
            restored.finish("completed", now + 94);
            const auto stats = ss::listening_stats(restored.history(), std::set<std::string>{},
                "2026-11-27", "2026-12-02", "plays", false, 0, 20, ss::LocalListeningDay{}, true, now + 95);
            EXPECT(stats.at("total") == 1 && stats.at("rows").front().at("title") == "Same" && stats.at("rows").front().at("plays") == 3);
            const auto& recap = stats.at("overview");
            EXPECT(recap.at("total_seconds") == 273 && recap.at("top_artists").front().at("seconds") == 273);
            EXPECT(recap.at("top_artists").front().at("artist") == "Fixture Artist");
        }},
        {4, "F11+F8 repeated portable imports preserve local listening progress in the recap", [] {
            BackupFixture data;
            data.write_bundle();
            data.restore("merge");
            ss::PersonalStore local;
            local.load(profile(data.target).at("personal.json"), now + 20);
            EXPECT(ss::compute_listening_analytics(local.history(), now + 20).total_seconds == 300);
            auto added = track("Local encore");
            added["artist"] = "Local soloist";
            local.begin(added, now + 21);
            local.listen(80);
            local.finish("completed", now + 101);
            write(data.target / "personal.json", local.dump().dump());
            const auto first = profile(data.target);
            for (int repeat = 1; repeat <= 4; ++repeat) {
                const auto time = now + 101 + repeat;
                const auto result = backup::import_backup(data.target, data.bundle, "merge", time);
                EXPECT(result.at("stats").at("favorites") == 3);
                EXPECT(result.at("stats").at("later") == 2);
                EXPECT(result.at("stats").at("history") == 4);
                const auto next = profile(data.target);
                for (const auto* collection : {"favorites", "later", "history"})
                    EXPECT(next.at("personal.json").at(collection) == first.at("personal.json").at(collection));
                local.load(next.at("personal.json"), time);
                const auto recap = ss::compute_listening_analytics(local.history(), time);
                EXPECT(recap.total_seconds == 380 && recap.top_artists.size() == 2);
                EXPECT(recap.top_artists[0].seconds == 300 && recap.top_artists[1].artist == "Local soloist");
                EXPECT(recap.top_artists[1].seconds == 80);
            }
        }}
    }, argc, argv);
}
