#include "dsp_panel.hpp"
#include "backup_manager.hpp"
#include <algorithm>
#include <array>
#include <cctype>
#include <chrono>
#include <functional>
#include <iostream>
#include <random>

namespace panel = native_ss::dsp_panel;
namespace bk = native_ss::backup;
namespace fs = std::filesystem;
using json = nlohmann::json;
#ifdef _FOOBAR2000_H_
static_assert(std::is_same_v<decltype(panel::query_state()), json>);
static_assert(std::is_same_v<decltype(panel::apply_update(std::declval<const json&>())), json>);
#endif

static int g_passed = 0;
static int g_failed = 0;

static void check(bool value, const char* message) {
    if (!value) throw std::runtime_error(message);
}
template<class F> static void rejects(F fn, const char* message) {
    try { fn(); } catch (const std::exception&) { return; }
    throw std::runtime_error(message);
}
static void run_test(const char* name, const std::function<void()>& body) {
    try {
        body();
        ++g_passed;
        std::cout << "PASS " << name << "\n";
    } catch (const std::exception& e) {
        ++g_failed;
        std::cerr << "FAIL " << name << ": " << e.what() << "\n";
    }
}
static fs::path utf8_path(const std::string& text) {
    std::u8string u8(text.begin(), text.end());
    return fs::path(u8);
}

static void dsp_tests() {
    panel::Defaults available{panel::Bytes{0xd0, 7, 0, 0}, panel::Bytes(18, 20)};
    panel::Entry a{panel::Kind::other, {0, 5, 0}, 0}, b{panel::Kind::other, {}, 1};
    panel::Chain chain{a, b};
    auto changed = panel::patch(chain, available, {{"crossfade", {{"duration_ms", 60000}}}});
    check(changed.size()==3 && changed[0]==a && changed[1]==b &&
        changed[2].data==panel::Bytes{0x60,0xea,0,0}, "crossfade LE encoding or chain changed");
    for (const auto& name : panel::preset_names()) {
        auto both = panel::patch(changed, available, {{"equalizer", {{"preset", name}}}});
        auto state = panel::describe(both, available);
        check(state.at("equalizer").at("preset")==name && both.back().data.size()==18, "preset roundtrip");
        check(both[0]==a && both[1]==b && both[2]==changed[2], "unrelated DSP mutated");
    }
    panel::Chain custom{a, {panel::Kind::equalizer, panel::Bytes(18, 17), 2}, b};
    check(panel::describe(custom, available)["equalizer"]["preset"]=="custom", "unknown preset labeled custom");
    check(panel::patch(custom, available, {{"equalizer", {{"enabled", true}}}})==custom, "custom EQ clobbered");
    check(panel::patch(custom, available, {{"equalizer", {{"enabled", false}}}})==chain, "disable reordered others");
    rejects([&]{panel::patch(chain, available, {{"crossfade", {{"duration_ms", 9}}}});}, "invalid duration");
    rejects([&]{panel::patch(chain, available, {{"equalizer", {{"preset", "typo"}}}});}, "invalid preset");
    check(!panel::describe(chain, {})["crossfade"]["available"].get<bool>(), "uninstalled DSP available");
    rejects([&]{panel::patch(chain, {}, {{"crossfade", {{"enabled", true}}}});}, "enabled missing DSP");
    auto malformed = custom;
    malformed[1].data = {41};
    check(!panel::describe(malformed, available)["equalizer"]["available"].get<bool>(), "invalid EQ format");
    rejects([&]{panel::patch(malformed, available, {{"equalizer", {{"preset", "flat"}}}});}, "unsupported EQ overwrote bytes");
    auto repeated = custom;
    repeated.push_back({panel::Kind::equalizer, panel::Bytes(18, 13), 3});
    auto edited = panel::patch(repeated, available, {{"equalizer", {{"preset", "pop"}}}});
    check(edited[1].data.front()==14 && edited[1].data[5]==24 && edited.back()==repeated.back(), "duplicate EQ or dB encoding");
    check(panel::patch(edited, available, {{"equalizer", {{"enabled", false}}}})==chain, "duplicate EQ disable");
    for (auto bad : std::vector<json>{60001, -3, 15.5, "2000", false})
        rejects([&]{panel::patch(chain, available, {{"crossfade", {{"duration_ms", bad}}}});}, "bad crossfade type or bounds");
    check(panel::patch(chain, available, {{"crossfade", {{"duration_ms", 10}}}}).back().data==panel::Bytes{10,0,0,0}, "lower duration boundary");
}

static void dsp_crossfade_and_validation_edges() {
    panel::Defaults available{panel::Bytes{0xd0, 7, 0, 0}, panel::Bytes(18, 20)};
    panel::Entry a{panel::Kind::other, {1, 2, 3}, 0}, b{panel::Kind::other, {9}, 1};
    panel::Chain base{a, b};

    // describe() default duration_ms (2000) & full schema when disabled & available
    auto idle = panel::describe(base, available);
    check(idle.at("crossfade").at("available")==true && idle.at("crossfade").at("enabled")==false &&
          idle.at("crossfade").at("duration_ms")==2000 && !idle.at("crossfade").contains("reason"),
          "disabled crossfade default duration_ms or schema");
    check(idle.at("equalizer").at("available")==true && idle.at("equalizer").at("enabled")==false &&
          idle.at("equalizer").at("preset")=="flat" && !idle.at("equalizer").contains("reason"),
          "disabled equalizer default schema");
    check(idle.at("equalizer").at("presets")==json({"flat","bass_boost","vocal","pop","acg_rock","jazz","classical"}),
          "equalizer presets list mismatch");

    // crossfade enabled: true preserves custom duration, enabled: false preserves custom DSPs
    panel::Chain cf_custom{a, {panel::Kind::crossfade, {0x88, 0x13, 0, 0}, 1}, b}; // 5000 ms
    check(panel::describe(cf_custom, available).at("crossfade").at("duration_ms")==5000, "custom crossfade duration read");
    check(panel::patch(cf_custom, available, {{"crossfade", {{"enabled", true}}}})==cf_custom, "crossfade enabled:true clobbered custom duration");
    check(panel::patch(cf_custom, available, {{"crossfade", {{"enabled", false}}}}) == panel::Chain{a, b}, "crossfade disable mutated custom DSPs");

    // simultaneous crossfade + equalizer patch
    auto both = panel::patch(base, available, {
        {"crossfade", {{"enabled", true}, {"duration_ms", 3500}}},
        {"equalizer", {{"enabled", true}, {"preset", "acg_rock"}}}
    });
    check(both.size()==4 && both[0]==a && both[1]==b, "simultaneous patch reordered other DSPs");
    auto both_desc = panel::describe(both, available);
    check(both_desc.at("crossfade").at("enabled")==true && both_desc.at("crossfade").at("duration_ms")==3500 &&
          both_desc.at("equalizer").at("enabled")==true && both_desc.at("equalizer").at("preset")=="acg_rock",
          "simultaneous crossfade + equalizer state mismatch");

    // empty no-op payloads
    check(panel::patch(base, available, json::object())==base, "empty request mutated chain");
    check(panel::patch(base, available, {{"crossfade", json::object()}, {"equalizer", json::object()}})==base, "empty sub-objects mutated chain");
    check(panel::patch(base, {}, {{"crossfade", json::object()}})==base, "empty sub-object failed on unavailable DSP");

    // duplicate crossfade entries
    panel::Chain dup_cf{a, {panel::Kind::crossfade, {0xe8, 3, 0, 0}, 1}, b, {panel::Kind::crossfade, {0x88, 0x13, 0, 0}, 3}};
    auto dup_edited = panel::patch(dup_cf, available, {{"crossfade", {{"duration_ms", 2500}}}});
    check(dup_edited[1].data==panel::Bytes{0xc4, 0x09, 0, 0} && dup_edited[3]==dup_cf[3], "duplicate crossfade update");
    check(panel::patch(dup_edited, available, {{"crossfade", {{"enabled", false}}}}) == panel::Chain{a, b}, "duplicate crossfade disable");

    // malformed crossfade bytes (size != 4, 0, 9, 60001)
    for (const auto& bad_bytes : std::vector<panel::Bytes>{
             {}, {1, 2, 3}, {1, 2, 3, 4, 5}, {0, 0, 0, 0}, {9, 0, 0, 0}, {0x61, 0xea, 0, 0}}) {
        panel::Chain broken{a, {panel::Kind::crossfade, bad_bytes, 1}};
        auto d = panel::describe(broken, available);
        check(!d.at("crossfade").at("available").get<bool>() && d.at("crossfade").contains("reason"),
              "malformed crossfade reported available");
        rejects([&]{ panel::patch(broken, available, {{"crossfade", {{"duration_ms", 2000}}}}); },
                "malformed crossfade allowed overwrite");
    }

    // reject enabled:false combined with duration_ms or preset
    rejects([&]{ panel::patch(base, available, {{"crossfade", {{"enabled", false}, {"duration_ms", 2000}}}}); },
            "accepted crossfade enabled:false with duration_ms");
    rejects([&]{ panel::patch(base, available, {{"equalizer", {{"enabled", false}, {"preset", "flat"}}}}); },
            "accepted equalizer enabled:false with preset");

    // reject non-object, unknown field, non-string preset, non-bool enabled, unavailable DSP
    for (const auto& bad_req : std::vector<json>{json::array(), "bad", 123, nullptr, true})
        rejects([&]{ panel::patch(base, available, bad_req); }, "accepted non-object DSP request");
    for (const auto& bad_sub : std::vector<json>{json::array(), "bad", 123, nullptr, true}) {
        rejects([&]{ panel::patch(base, available, {{"crossfade", bad_sub}}); }, "accepted non-object crossfade");
        rejects([&]{ panel::patch(base, available, {{"equalizer", bad_sub}}); }, "accepted non-object equalizer");
    }
    rejects([&]{ panel::patch(base, available, {{"crossfade", {{"preset", "flat"}}}}); }, "accepted unknown crossfade field");
    rejects([&]{ panel::patch(base, available, {{"equalizer", {{"duration_ms", 2000}}}}); }, "accepted unknown equalizer field");
    for (const auto& bad_preset : std::vector<json>{123, nullptr, true, json::array(), json::object()})
        rejects([&]{ panel::patch(base, available, {{"equalizer", {{"preset", bad_preset}}}}); }, "accepted non-string preset");
    for (const auto& bad_enabled : std::vector<json>{"true", 1, nullptr, json::array()}) {
        rejects([&]{ panel::patch(base, available, {{"crossfade", {{"enabled", bad_enabled}}}}); }, "accepted non-bool crossfade enabled");
        rejects([&]{ panel::patch(base, available, {{"equalizer", {{"enabled", bad_enabled}}}}); }, "accepted non-bool equalizer enabled");
    }
    rejects([&]{ panel::patch(base, {}, {{"equalizer", {{"preset", "flat"}}}}); }, "patched unavailable equalizer");
    rejects([&]{ panel::patch(base, {}, {{"crossfade", {{"enabled", false}}}}); }, "disabled unavailable crossfade");
}

static std::string read(const fs::path& path) {
    std::ifstream input(path, std::ios::binary);
    if (!input) throw std::runtime_error("fixture missing");
    return {std::istreambuf_iterator<char>(input), {}};
}
static void write_raw(const fs::path& path, const std::string& bytes) {
    std::ofstream output(path, std::ios::binary | std::ios::trunc);
    output.write(bytes.data(), std::streamsize(bytes.size()));
    output.close();
    check(bool(output), "fixture raw write");
}
static void write(const fs::path& path, const json& value) {
    write_raw(path, value.dump(2));
}
struct Fixtures {
    fs::path root;
    Fixtures() {
        root = fs::temp_directory_path()/fs::path(u8"智能随机测试")/std::to_string(std::random_device{}());
        if (!fs::create_directories(root)) throw std::runtime_error("fixture directory collision");
    }
    ~Fixtures() { std::error_code ec; fs::remove_all(root, ec); }
};

static void backup_tests() {
    check(bk::sha256("")=="e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", "SHA empty");
    check(bk::sha256("abc")=="ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", "SHA abc");
    check(bk::sha256(std::string(1000000,'a'))=="cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0", "SHA long");
    Fixtures f;
    auto root=f.root/"profile", dest=f.root/fs::path(u8"备份.json");
    fs::create_directory(root);
    auto populate=[&](std::string id, int count){
        ss::PersonalStore p;
        json t={{"id",id},{"duration",100}};
        p.set("favorites",{t},true,101); p.set("later",{t},true,101);
        p.begin(t,101); p.listen(55); p.finish("played",160);
        write(root/"personal.json",p.dump());
        write(root/"store.json",{{"version",1},{"appearance",id},{"recent",{{"x",{100,count+100}}}},{"lifetime",{{"x",count}}}});
        write(root/"artists.json",{{id,{{"verified",true}}}});
        write(root/"covers.json",{{"version",1},{"albums",json::object()},{"tracks",{{id,{{"cover",id}}}}}});
    };
    populate("first",12);
    auto exported=bk::export_backup(root,dest,200);
    check(exported.at("file_count")==4 && exported.at("created_at")=="1970-01-01T00:03:20Z","export fields");
    auto sentinel=f.root/"other.dat";
    write(sentinel,"sentinel");
    rejects([&]{bk::export_backup(root,sentinel,200);},"unrelated file overwritten");
    check(json::parse(read(sentinel))=="sentinel","unrelated file changed");
    rejects([&]{bk::export_backup(root,root/"personal.json",200);},"active profile overwritten");
    auto bundle=json::parse(read(dest));
    populate("second",5);
    auto before=read(root/"personal.json");
    auto bad=f.root/"bad.json";
    auto invalid=bundle; invalid["files"]["personal.json"]["next_event_id"]=0;
    write(bad,invalid);
    rejects([&]{bk::import_backup(root,bad,"overwrite",250);},"unchecked hash");
    invalid.erase("sha256"); invalid["sha256"]=bk::sha256(invalid.dump()); write(bad,invalid);
    rejects([&]{bk::import_backup(root,bad,"overwrite",250);},"personal dry-run skipped");
    check(read(root/"personal.json")==before && !fs::exists(root/"backups"),"failed validation touched disk");
    auto merged=bk::import_backup(root,dest,"merge",250);
    check(merged["stats"]==json{{"favorites",2},{"later",2},{"history",2}},"merge lost colliding event ids");
    auto snapshot=utf8_path(merged["backup_dir"].get<std::string>());
    check(read(snapshot/"personal.json")==before,"snapshot bytes differ");
    auto store=json::parse(read(root/"store.json"));
    check(store["lifetime"]["x"]==12 && store["recent"]["x"]==json{100,105,112} &&
        store["appearance"]=="second","store merge");
    check(json::parse(read(root/"artists.json")).size()==2 && json::parse(read(root/"covers.json"))["tracks"].size()==2,"cache merge");
    auto again=bk::import_backup(root,dest,"merge",250);
    check(again["stats"]==merged["stats"] && again["backup_dir"]!=merged["backup_dir"],"repeat merge");
#ifdef _WIN32
    auto lock=CreateFileW((root/"store.json").c_str(),GENERIC_READ,FILE_SHARE_READ,nullptr,OPEN_EXISTING,0,nullptr);
    check(lock!=INVALID_HANDLE_VALUE,"fixture lock failed");
    auto prior=read(root/"personal.json");
    rejects([&]{bk::import_backup(root,dest,"overwrite",250);},"replace locked second file succeeded");
    CloseHandle(lock);
    check(read(root/"personal.json")==prior && json::parse(read(root/"store.json"))==store,"partial restore");
#endif
    auto restored=bk::import_backup(root,dest,"overwrite",300);
    check(restored["stats"]["history"]==1 && json::parse(read(root/"store.json"))==bundle["files"]["store.json"],"overwrite");
    fs::remove(root/"artists.json"); fs::remove(root/"covers.json");
    check(bk::export_backup(root,dest,301).at("file_count")==4,"fresh export must include both cache manifests");
    auto fresh=json::parse(read(dest));
    const auto empty_covers=json{{"version",1},{"albums",json::object()},{"tracks",json::object()}};
    check(fresh.at("files").at("artists.json")==json::object() &&
          fresh.at("files").at("covers.json")==empty_covers,"empty cache schema");
    check(!fs::exists(root/"artists.json") && !fs::exists(root/"covers.json"),"export created live cache files");
    bk::import_backup(root,dest,"overwrite",302);
    check(json::parse(read(root/"artists.json"))==json::object() && json::parse(read(root/"covers.json"))==empty_covers,
          "fresh cache manifests did not round trip");
    auto legacy=fresh;
    legacy.at("files").erase("artists.json");
    legacy.at("files").erase("covers.json");
    legacy.at("files").at("store.json")["preference_signals"]=nullptr;
    legacy.erase("sha256");
    legacy["sha256"]=bk::sha256(legacy.dump());
    write(dest,legacy);
    write(root/"artists.json",{{"later",json::object()}});
    bk::import_backup(root,dest,"merge",302);
    check(json::parse(read(root/"artists.json")).contains("later") && json::parse(read(root/"covers.json"))==empty_covers,
          "legacy two-file merge discarded local caches");
    bk::import_backup(root,dest,"overwrite",302);
    check(!fs::exists(root/"artists.json") && !fs::exists(root/"covers.json"),"legacy overwrite kept absent caches");
    check(json::parse(read(root/"store.json")).at("preference_signals").is_null(),"legacy optional settings changed on overwrite");
    const std::string damaged_store="\xEF\xBB\xBF{truncated store\r\n";
    const std::string damaged_personal("personal\0bad",12);
    write_raw(root/"personal.json",damaged_personal);
    write_raw(root/"store.json",damaged_store);
    rejects([&]{bk::import_backup(root,dest,"merge",303);},"merged damaged originals");
    auto recovery=bk::import_backup(root,dest,"overwrite",304);
    auto safety=utf8_path(recovery.at("backup_dir").get<std::string>());
    check(read(safety/"personal.json")==damaged_personal && read(safety/"store.json")==damaged_store,
          "damaged original bytes changed in rollback snapshot");
    check(json::parse(read(root/"store.json"))==legacy.at("files").at("store.json") &&
          json::parse(read(root/"personal.json"))==legacy.at("files").at("personal.json"),"damaged profile not restored");
    // Simulate interruption between profile file replacements, using a real snapshot.
    json present=json::array();
    for(auto name:bk::names) if(fs::exists(snapshot/name)) present.push_back(name);
    write(root/".smartshuffle-restore.json",{{"snapshot",snapshot.filename().string()},{"present",present}});
    write(root/"personal.json",{{"partial",true}});
    bk::recover_interrupted_restore(root);
    check(read(root/"personal.json")==before && read(root/"artists.json")==read(snapshot/"artists.json") &&
        !fs::exists(root/".smartshuffle-restore.json"),"interrupted transaction recovery");
}

static void backup_roundtrip_edges() {
    Fixtures fixture;
    auto root=fixture.root/"profile", bundle=fixture.root/"portable.json";
    fs::create_directory(root);
    ss::PersonalStore p;
    p.begin(json{{"id","track"},{"duration",300}},100);
    p.listen(60);
    auto active_legacy=p.dump();
    active_legacy.at("history")[0].erase("play_uuid");
    write(root/"personal.json",active_legacy);
    write(root/"store.json",json{{"version",1}});
    bk::export_backup(root,bundle,160);
    p.listen(60); p.finish("played",220);
    auto completed_legacy=p.dump();
    completed_legacy.at("history")[0].erase("play_uuid");
    write(root/"personal.json",completed_legacy);
    bk::import_backup(root,bundle,"merge",300);
    auto history=json::parse(read(root/"personal.json")).at("history");
    check(history.size()==1 && history[0]["listened"]==120 &&
          history[0]["outcome"]=="played","active snapshot double-counted");
    bk::import_backup(root,bundle,"overwrite",310);
    bk::import_backup(root,bundle,"merge",320);
    history=json::parse(read(root/"personal.json")).at("history");
    check(history.size()==1 && history[0]["ended_at"]==160,"identical active snapshot changed on restore");
    auto later=completed_legacy;
    write(root/"personal.json",later);
    auto final_bundle=fixture.root/"finished.json";
    bk::export_backup(root,final_bundle,325);
    bk::import_backup(root,bundle,"overwrite",326);
    bk::import_backup(root,final_bundle,"merge",327);
    history=json::parse(read(root/"personal.json")).at("history");
    check(history.size()==1 && history[0]["outcome"]=="played" && history[0]["listened"]==120,
          "finished event failed to reconcile with restored earlier snapshot");
    // Independent event IDs at the same track and start second remain separate.
    later["history"][0]["event_id"]=2;
    later["next_event_id"]=3;
    write(root/"personal.json",later);
    bk::import_backup(root,bundle,"merge",328);
    check(json::parse(read(root/"personal.json")).at("history").size()==2,"distinct play collapsed");
    auto session=root/"playback-session.json";
    write(session,"original resume state");
    rejects([&]{bk::export_backup(root,session,330);},"overwrote live resume data");
    check(json::parse(read(session))=="original resume state","live resume data changed");
    auto snapshot=fs::directory_iterator(root/"backups")->path()/"store.json";
    auto previous=read(snapshot);
    rejects([&]{bk::export_backup(root,snapshot,330);},"overwrote restore snapshot");
    check(read(snapshot)==previous,"snapshot bytes changed");
    json extension=0;
    for(int i=0;i<95;++i) extension=json{{"nest",std::move(extension)}};
    auto store=json{{"version",1},{"extension",extension}};
    write(root/"store.json",store);
    bk::export_backup(root,bundle,330);
    bk::import_backup(root,bundle,"overwrite",340);
    check(json::parse(read(root/"store.json"))==store,"deep store failed to roundtrip");
}

static void backup_sequential_snapshots(bool legacy) {
    Fixtures fixture;
    auto a=fixture.root/"A", b=fixture.root/"B";
    fs::create_directory(a); fs::create_directory(b);
    for(const auto& root:{a,b}) write(root/"store.json",{{"version",1}});
    auto early=fixture.root/"early.json", late=fixture.root/"late.json";
    ss::PersonalStore source, target;
    target.begin({{"id","other"}},90); target.finish("skipped",91);
    write(b/"personal.json",target.dump());
    auto save_source=[&] {
        auto doc=source.dump();
        if(legacy) for(auto& row:doc.at("history")) row.erase("play_uuid");
        write(a/"personal.json",doc);
    };
    source.begin({{"id","track"},{"duration",300}},100);
    source.listen(60); save_source();
    bk::export_backup(a,early,160);
    bk::import_backup(b,early,"merge",170);
    ss::PersonalStore reopened;
    reopened.load(json::parse(read(b/"personal.json")),180);
    write(b/"personal.json",reopened.dump());
    source.listen(60); source.finish("played",220); save_source();
    bk::export_backup(a,late,230);
    for(const auto& bundle:{late,early,late}) {
        bk::import_backup(b,bundle,"merge",240);
        auto rows=json::parse(read(b/"personal.json")).at("history");
        check(rows.size()==2,"updated source snapshot duplicated remapped event");
        check(rows[0].at("event_id")==2 && rows[0].at("listened")==120 &&
              rows[0].at("outcome")=="played" && rows[0].at("ended_at")==220,
              "stale snapshot changed completed event");
    }
}

static void backup_independent_coincident_plays() {
    Fixtures fixture;
    auto bundle=fixture.root/"coincident.json";
    auto a=fixture.root/"A", b=fixture.root/"B";
    for(const auto& root:{a,b}) {
        fs::create_directory(root);
        ss::PersonalStore p;
        p.begin({{"id","same-track"}},100); p.listen(20); p.finish("played",120);
        write(root/"personal.json",p.dump());
        write(root/"store.json",{{"version",1}});
    }
    bk::export_backup(a,bundle,150);
    for(int i=0;i<2;++i) {
        auto reply=bk::import_backup(b,bundle,"merge",160);
        check(reply.at("stats").at("history")==2,"independent simultaneous plays collapsed");
    }
}

static void backup_pre_uuid_normalized_snapshot() {
    Fixtures fixture;
    auto a=fixture.root/"A", b=fixture.root/"B", bundle=fixture.root/"completed.json";
    for(const auto& root:{a,b}) {
        fs::create_directory(root);
        write(root/"store.json",{{"version",1}});
    }
    ss::PersonalStore source;
    source.begin({{"id","track"}},100); source.listen(120); source.finish("played",220);
    auto completed=source.dump();
    completed.at("history")[0].erase("play_uuid");
    auto old=completed;
    auto& event=old.at("history")[0];
    event.update({{"outcome","interrupted"},{"listened",60},{"ended_at",160}});
    // Earlier versions persisted the estimated end without recording its provenance.
    write(a/"personal.json",completed); write(b/"personal.json",old);
    bk::export_backup(a,bundle,230);
    bk::import_backup(b,bundle,"merge",240);
    auto rows=json::parse(read(b/"personal.json")).at("history");
    check(rows.size()==1 && rows[0].at("outcome")=="played" && rows[0].at("listened")==120,
          "old normalized interrupted event duplicated");
}

static void backup_bom_and_uppercase_hash() {
    Fixtures f;
    auto root = f.root / "profile", bundle_path = f.root / "bom-bundle.json";
    fs::create_directory(root);
    const std::string bom = "\xEF\xBB\xBF";
    ss::PersonalStore p;
    p.set("favorites", {json{{"id","t1"},{"title","Song"},{"duration",180}}}, true, 100);
    write_raw(root / "personal.json", bom + p.dump().dump());
    write_raw(root / "store.json", bom + json{{"version", 1}, {"appearance", "dark"}}.dump());
    write_raw(root / "artists.json", bom + json{{"ArtistA", {{"verified", true}}}}.dump());
    write_raw(root / "covers.json", bom + json{{"version", 1}, {"albums", json::object()}, {"tracks", {{"t1", {{"cover", "c.jpg"}}}}}}.dump());

    auto exp = bk::export_backup(root, bundle_path, 200);
    check(exp.at("file_count") == 4, "BOM export file count");

    // Prepend BOM and uppercase the SHA-256 hex digest in the bundle on disk.
    auto b = json::parse(read(bundle_path));
    auto upper = b.at("sha256").get<std::string>();
    for (char& ch : upper) ch = char(std::toupper(static_cast<unsigned char>(ch)));
    b["sha256"] = upper;
    write_raw(bundle_path, bom + b.dump(2));

    auto res = bk::import_backup(root, bundle_path, "overwrite", 250);
    check(res.at("stats").at("favorites") == 1, "BOM + uppercase SHA-256 import failed");
}

static void backup_merge_empty_root() {
    Fixtures f;
    auto src_root = f.root / "src", empty_root = f.root / "empty", bundle = f.root / "export.json";
    fs::create_directory(src_root);
    fs::create_directory(empty_root);
    ss::PersonalStore p;
    json t{{"id", "t1"}, {"title", "First"}, {"duration", 200}};
    p.set("favorites", {t}, true, 100);
    p.set("later", {t}, true, 105);
    p.begin(t, 110); p.listen(70); p.finish("played", 180);
    write(src_root / "personal.json", p.dump());
    write(src_root / "store.json", {{"version", 1}, {"appearance", "dark"}, {"lifetime", {{"t1", 3}}}});
    write(src_root / "artists.json", {{"Artist", {{"verified", true}}}});
    write(src_root / "covers.json", {{"version", 1}, {"albums", json::object()}, {"tracks", {{"t1", {{"cover", "x.png"}}}}}});

    bk::export_backup(src_root, bundle, 200);
    auto merged = bk::import_backup(empty_root, bundle, "merge", 300);
    check(merged.at("stats") == json{{"favorites", 1}, {"later", 1}, {"history", 1}}, "empty root merge stats");
    check(fs::exists(empty_root / "personal.json") && fs::exists(empty_root / "store.json") &&
          fs::exists(empty_root / "artists.json") && fs::exists(empty_root / "covers.json"),
          "empty root merge missing files");
}

static void backup_overwrite_pruning_consistency() {
    Fixtures f;
    auto root = f.root / "profile", bundle = f.root / "old.json";
    fs::create_directory(root);
    constexpr int64_t day = 86400;
    const int64_t exported_at = 1000;
    const int64_t now = 120 * day; // 120 days later; retention cutoff is 90 days

    ss::PersonalStore p;
    json t_old{{"id", "old"}, {"duration", 120}};
    json t_recent{{"id", "recent"}, {"duration", 180}};
    // Build events directly with mixed timestamps (expired finished, expired playing, recent playing, recent finished).
    json doc = {
        {"version", 1},
        {"revision", 5},
        {"next_event_id", 5},
        {"favorites", json::array()},
        {"later", json::array()},
        {"history", {
            {{"id", "recent_fin"}, {"title", ""}, {"artist", ""}, {"album", ""}, {"duration", 180.0},
             {"event_id", 4}, {"started_at", now - 500}, {"ended_at", now - 400}, {"listened", 100.0}, {"outcome", "played"}, {"qualified", true}},
            {{"id", "recent_play"}, {"title", ""}, {"artist", ""}, {"album", ""}, {"duration", 180.0},
             {"event_id", 3}, {"started_at", now - 1000}, {"ended_at", nullptr}, {"listened", 50.0}, {"outcome", "playing"}, {"qualified", false}},
            {{"id", "expired_play"}, {"title", ""}, {"artist", ""}, {"album", ""}, {"duration", 120.0},
             {"event_id", 2}, {"started_at", 200}, {"ended_at", nullptr}, {"listened", 30.0}, {"outcome", "playing"}, {"qualified", false}},
            {{"id", "expired_fin"}, {"title", ""}, {"artist", ""}, {"album", ""}, {"duration", 120.0},
             {"event_id", 1}, {"started_at", 100}, {"ended_at", 160}, {"listened", 60.0}, {"outcome", "played"}, {"qualified", true}}
        }}
    };
    json b = {{"format", "smartshuffle-backup"}, {"version", 1}, {"created_at", bk::utc(exported_at)},
              {"files", {{"personal.json", doc}, {"store.json", {{"version", 1}}}}}};
    b["sha256"] = bk::sha256(b.dump());
    write(bundle, b);

    auto res = bk::import_backup(root, bundle, "overwrite", now);
    auto on_disk = json::parse(read(root / "personal.json"));
    const auto& hist = on_disk.at("history");
    check(res.at("stats").at("history") == 2 && hist.size() == 2,
          "overwrite stats.history disagrees with on-disk pruned personal.json");
    // recent_play (started_at = now - 1000) was playing at exported_at (1000), so snapshot normalized ended_at = max(1000, now - 1000) = now - 1000.
    bool found_recent_play = false;
    for (const auto& ev : hist) {
        if (ev.at("id") == "recent_play") {
            found_recent_play = true;
            check(ev.at("outcome") == "interrupted" && ev.at("ended_at") == now - 1000,
                  "overwrite did not preserve snapshot-normalized ended_at");
        }
    }
    check(found_recent_play, "recent_play missing after overwrite");
}

static void backup_negative_rejections() {
    Fixtures f;
    auto root = f.root / "profile", valid_bundle = f.root / "valid.json";
    fs::create_directory(root);
    ss::PersonalStore p;
    p.set("favorites", {json{{"id", "keep"}, {"duration", 100}}}, true, 100);
    write(root / "personal.json", p.dump());
    write(root / "store.json", {{"version", 1}, {"appearance", "light"}});
    bk::export_backup(root, valid_bundle, 200);

    const auto orig_personal = read(root / "personal.json");
    const auto orig_store = read(root / "store.json");
    const auto base_bundle = json::parse(read(valid_bundle));

    auto verify_untouched = [&] {
        check(read(root / "personal.json") == orig_personal && read(root / "store.json") == orig_store &&
              !fs::exists(root / "backups"), "rejected import modified profile or created backup dir");
    };
    auto make_bundle = [&](json mutated, bool resign = true) {
        auto path = f.root / "candidate.json";
        if (resign) {
            mutated.erase("sha256");
            mutated["sha256"] = bk::sha256(mutated.dump());
        }
        write(path, mutated);
        return path;
    };

    // Invalid mode
    rejects([&]{ bk::import_backup(root, valid_bundle, "replace", 250); }, "invalid mode replace");
    rejects([&]{ bk::import_backup(root, valid_bundle, "", 250); }, "empty mode");
    verify_untouched();

    // Tampered SHA-256
    {
        auto b = base_bundle;
        auto h = b.at("sha256").get<std::string>();
        h[0] = (h[0] == '0') ? '1' : '0';
        b["sha256"] = h;
        auto path = make_bundle(b, false);
        rejects([&]{ bk::import_backup(root, path, "overwrite", 250); }, "tampered sha256");
        verify_untouched();
    }

    // Bad format
    for (const auto& fmt : std::vector<json>{"other", "", 123}) {
        auto b = base_bundle; b["format"] = fmt;
        auto path = make_bundle(b);
        rejects([&]{ bk::import_backup(root, path, "overwrite", 250); }, "bad format");
        verify_untouched();
    }

    // Bad version (0, 2, "1", true)
    for (const auto& ver : std::vector<json>{0, 2, "1", true}) {
        auto b = base_bundle; b["version"] = ver;
        auto path = make_bundle(b);
        rejects([&]{ bk::import_backup(root, path, "overwrite", 250); }, "bad bundle version");
        verify_untouched();
    }

    // Bad created_at
    for (const auto& ts : std::vector<json>{"not-a-date", "2026-02-30T00:00:00Z", "2026-01-01T00:00:00", 12345}) {
        auto b = base_bundle; b["created_at"] = ts;
        auto path = make_bundle(b);
        rejects([&]{ bk::import_backup(root, path, "overwrite", 250); }, "bad created_at");
        verify_untouched();
    }

    // Missing required personal.json or store.json in bundle
    for (const char* missing : {"personal.json", "store.json"}) {
        auto b = base_bundle; b["files"].erase(missing);
        auto path = make_bundle(b);
        rejects([&]{ bk::import_backup(root, path, "overwrite", 250); }, "bundle missing required file");
        verify_untouched();
    }

    // Malformed store.json
    for (const auto& bad_store : std::vector<json>{
             json{{"version", 2}},
             json{{"version", 1}, {"lifetime", {{"x", -1}}}},
             json{{"version", 1}, {"recent", {{"x", {"bad"}}}}},
             json{{"version", 1}, {"rounds", {{"g", {{"number", -1}}}}}}}) {
        auto b = base_bundle; b["files"]["store.json"] = bad_store;
        auto path = make_bundle(b);
        rejects([&]{ bk::import_backup(root, path, "overwrite", 250); }, "malformed store.json");
        verify_untouched();
    }

    // Malformed artists.json
    for (const auto& bad_artists : std::vector<json>{
             json::array(),
             json{{"A", "not-an-object"}},
             json{{"A", {{"verified", "yes"}}}}}) {
        auto b = base_bundle; b["files"]["artists.json"] = bad_artists;
        auto path = make_bundle(b);
        rejects([&]{ bk::import_backup(root, path, "overwrite", 250); }, "malformed artists.json");
        verify_untouched();
    }

    // Malformed covers.json
    for (const auto& bad_covers : std::vector<json>{
             json{{"version", 2}, {"albums", json::object()}, {"tracks", json::object()}},
             json{{"version", 1}, {"albums", json::array()}, {"tracks", json::object()}},
             json{{"version", 1}, {"albums", json::object()}, {"tracks", {{"t", {{"checked_at", "bad"}}}}}}}) {
        auto b = base_bundle; b["files"]["covers.json"] = bad_covers;
        auto path = make_bundle(b);
        rejects([&]{ bk::import_backup(root, path, "overwrite", 250); }, "malformed covers.json");
        verify_untouched();
    }

    // Missing required files in root on export_backup
    {
        auto incomplete = f.root / "incomplete";
        fs::create_directory(incomplete);
        write(incomplete / "store.json", {{"version", 1}});
        rejects([&]{ bk::export_backup(incomplete, f.root / "out1.json", 200); }, "export without personal.json");
        fs::remove(incomplete / "store.json");
        write(incomplete / "personal.json", p.dump());
        rejects([&]{ bk::export_backup(incomplete, f.root / "out2.json", 200); }, "export without store.json");
    }
}

static void backup_merge_tie_breaking_and_dedup() {
    Fixtures f;
    auto local_root = f.root / "local", remote_root = f.root / "remote", bundle = f.root / "remote.json";
    fs::create_directory(local_root);
    fs::create_directory(remote_root);

    // Local personal: favorite t1 (empty title, duration 100, added 150) + later t2 (added 100) + history h1 (listened 40)
    ss::PersonalStore lp;
    lp.set("favorites", {json{{"id", "t1"}, {"title", ""}, {"artist", "LocalArtist"}, {"duration", 100}, {"added_at", 150}}}, true, 150);
    lp.set("later", {json{{"id", "t2"}, {"duration", 90}}}, true, 100);
    lp.begin(json{{"id", "h1"}, {"duration", 200}}, 110); lp.listen(40); lp.finish("played", 200);
    auto local_doc=lp.dump();
    local_doc.at("history")[0].erase("play_uuid"); // pre-UUID duplicate in both snapshots
    write(local_root / "personal.json", local_doc);
    write(local_root / "store.json", {
        {"version", 1},
        {"temporary_sources", {"src_a"}},
        {"lifetime", {{"t1", 5}, {"t2", 2}}},
        {"recent", {{"t1", {100, 200}}}},
        {"rounds", {{"g1", {{"number", 2}, {"last", "local_last"}}}}}
    });
    write(local_root / "artists.json", {
        {"ArtUpgrade", {{"verified", false}, {"portrait", "local_portrait.jpg"}, {"portrait_kind", "photo"}}},
        {"ArtKeepVerified", {{"verified", true}, {"portrait", "verified_portrait.jpg"}}}
    });
    write(local_root / "covers.json", {
        {"version", 1},
        {"albums", {
            {"alb_fill", {{"cover", ""}, {"checked_at", 500.0}}},
            {"alb_newer", {{"cover", "old.jpg"}, {"checked_at", 100.0}}},
            {"alb_empty", {{"cover", ""}, {"checked_at", 300.0}}}
        }},
        {"tracks", json::object()}
    });

    // Remote personal: favorite t1 (title "RemoteTitle", artist "", duration 240, added 120) + t3 (added 200)
    // + duplicate history h1 with higher listened=80
    ss::PersonalStore rp;
    rp.set("favorites", {json{{"id", "t1"}, {"title", "RemoteTitle"}, {"artist", ""}, {"duration", 240}}}, true, 120);
    rp.set("favorites", {json{{"id", "t3"}, {"title", "Third"}, {"duration", 180}}}, true, 200);
    rp.set("later", {json{{"id", "t2"}, {"title", "LaterTitle"}, {"duration", 150}}}, true, 180);
    rp.begin(json{{"id", "h1"}, {"duration", 200}}, 110); rp.listen(80); rp.finish("played", 200);
    auto remote_doc=rp.dump();
    remote_doc.at("history")[0].erase("play_uuid");
    write(remote_root / "personal.json", remote_doc);
    write(remote_root / "store.json", {
        {"version", 1},
        {"temporary_sources", {"src_b", "src_a"}},
        {"lifetime", {{"t1", 3}, {"t2", 9}, {"t3", 4}}},
        {"recent", {{"t1", {150, 200}}, {"t3", {300}}}},
        {"rounds", {{"g1", {{"number", 1}, {"last", "remote_last"}}}, {"g2", {{"number", 1}, {"last", "g2_last"}}}}}
    });
    write(remote_root / "artists.json", {
        {"ArtUpgrade", {{"verified", true}, {"mbid", "1234"}}},
        {"ArtKeepVerified", {{"verified", false}, {"portrait", "unverified_portrait.jpg"}}}
    });
    write(remote_root / "covers.json", {
        {"version", 1},
        {"albums", {
            {"alb_fill", {{"cover", "filled.jpg"}, {"checked_at", 100.0}}},
            {"alb_newer", {{"cover", "new.jpg"}, {"checked_at", 200.0}}},
            {"alb_empty", {{"cover", ""}, {"checked_at", 100.0}}}
        }},
        {"tracks", json::object()}
    });

    bk::export_backup(remote_root, bundle, 300);
    auto merged = bk::import_backup(local_root, bundle, "merge", 350);
    check(merged.at("stats") == json{{"favorites", 2}, {"later", 1}, {"history", 1}}, "dedup counts mismatch");

    auto mp = json::parse(read(local_root / "personal.json"));
    const auto& favs = mp.at("favorites");
    check(favs.size() == 2 && favs[0].at("id") == "t3" && favs[1].at("id") == "t1", "favorites order/dedup");
    check(favs[1].at("title") == "RemoteTitle" && favs[1].at("artist") == "LocalArtist" &&
          favs[1].at("duration") == 240.0 && favs[1].at("added_at") == 150, "favorite metadata/duration merge");
    check(mp.at("later")[0].at("title") == "LaterTitle" && mp.at("later")[0].at("duration") == 150.0, "later merge");
    check(mp.at("history").size() == 1 && mp.at("history")[0].at("listened") == 80.0, "history dedup max listened");

    auto ms = json::parse(read(local_root / "store.json"));
    check(ms.at("lifetime") == json{{"t1", 5}, {"t2", 9}, {"t3", 4}}, "store lifetime max");
    check(ms.at("recent").at("t1") == json{100, 150, 200} && ms.at("recent").at("t3") == json{300}, "store recent union");
    check(ms.at("temporary_sources") == json({"src_a", "src_b"}), "store temporary_sources union");
    check(ms.at("rounds").at("g1").at("last") == "local_last" && ms.at("rounds").at("g2").at("last") == "g2_last", "store rounds merge");

    auto ma = json::parse(read(local_root / "artists.json"));
    check(ma.at("ArtUpgrade").at("verified") == true && ma.at("ArtUpgrade").at("mbid") == "1234" &&
          ma.at("ArtUpgrade").at("portrait") == "local_portrait.jpg" &&
          ma.at("ArtUpgrade").at("portrait_kind") == "photo", "artist upgrade + portrait retention");
    check(ma.at("ArtKeepVerified").at("verified") == true &&
          ma.at("ArtKeepVerified").at("portrait") == "verified_portrait.jpg", "artist verified preserved");

    auto mc = json::parse(read(local_root / "covers.json")).at("albums");
    check(mc.at("alb_fill").at("cover") == "filled.jpg", "non-empty cover should win over empty");
    check(mc.at("alb_newer").at("cover") == "new.jpg", "newer checked_at cover should win");
    check(mc.at("alb_empty").at("checked_at") == 300.0, "newer empty checked_at should remain");
}

static void backup_created_at_pre_1970_consistency() {
    Fixtures f;
    auto merge_root = f.root / "merge_root", overwrite_root = f.root / "overwrite_root", bundle = f.root / "pre1970.json";
    fs::create_directory(merge_root);
    fs::create_directory(overwrite_root);

    json doc = {
        {"version", 1},
        {"revision", 4},
        {"next_event_id", 4},
        {"favorites", {{{"id", "fav1"}, {"title", "Fav"}, {"artist", "Art"}, {"album", ""}, {"duration", 180.0}, {"added_at", 100}}}},
        {"later", {{{"id", "lat1"}, {"title", "Lat"}, {"artist", "Art"}, {"album", ""}, {"duration", 200.0}, {"added_at", 120}}}},
        {"history", {
            {{"id", "playing_500"}, {"title", ""}, {"artist", ""}, {"album", ""}, {"duration", 240.0},
             {"event_id", 3}, {"started_at", 500}, {"ended_at", nullptr}, {"listened", 45.0}, {"outcome", "playing"}, {"qualified", false}},
            {{"id", "played_200"}, {"title", ""}, {"artist", ""}, {"album", ""}, {"duration", 120.0},
             {"event_id", 2}, {"started_at", 200}, {"ended_at", 320}, {"listened", 120.0}, {"outcome", "played"}, {"qualified", true}},
            {{"id", "playing_zero"}, {"title", ""}, {"artist", ""}, {"album", ""}, {"duration", 180.0},
             {"event_id", 1}, {"started_at", 0}, {"ended_at", nullptr}, {"listened", 20.0}, {"outcome", "playing"}, {"qualified", false}}
        }}
    };
    json b = {
        {"format", "smartshuffle-backup"},
        {"version", 1},
        {"created_at", "1969-12-31T23:59:59Z"},
        {"files", {{"personal.json", doc}, {"store.json", {{"version", 1}, {"appearance", "dark"}}}}}
    };
    b["sha256"] = bk::sha256(b.dump());
    write(bundle, b);

    auto merge_res = bk::import_backup(merge_root, bundle, "merge", 1000);
    auto overwrite_res = bk::import_backup(overwrite_root, bundle, "overwrite", 1000);

    check(merge_res.at("ok") == true && merge_res.at("mode") == "merge", "pre-1970 merge import failed");
    check(overwrite_res.at("ok") == true && overwrite_res.at("mode") == "overwrite", "pre-1970 overwrite import failed");
    check(merge_res.at("stats") == json{{"favorites", 1}, {"later", 1}, {"history", 3}}, "pre-1970 merge stats mismatch");
    check(overwrite_res.at("stats") == json{{"favorites", 1}, {"later", 1}, {"history", 3}}, "pre-1970 overwrite stats mismatch");

    auto check_profile = [&](const fs::path& root, const char* label) {
        auto on_disk = json::parse(read(root / "personal.json"));
        const auto& hist = on_disk.at("history");
        check(hist.size() == 3, label);
        bool saw_500 = false, saw_200 = false, saw_0 = false;
        for (const auto& ev : hist) {
            const auto id = ev.at("id").get<std::string>();
            if (id == "playing_500") {
                saw_500 = true;
                check(ev.at("outcome") == "interrupted" && ev.at("ended_at") == 500 && ev.value("estimated_end", false), label);
            } else if (id == "played_200") {
                saw_200 = true;
                check(ev.at("outcome") == "played" && ev.at("ended_at") == 320 && ev.at("listened") == 120.0, label);
            } else if (id == "playing_zero") {
                saw_0 = true;
                check(ev.at("outcome") == "interrupted" && ev.at("ended_at") == 0 && ev.value("estimated_end", false), label);
            }
        }
        check(saw_500 && saw_200 && saw_0, label);
        check(json::parse(read(root / "store.json")).at("appearance") == "dark", label);
    };
    check_profile(merge_root, "pre-1970 merge personal/store mismatch");
    check_profile(overwrite_root, "pre-1970 overwrite personal/store mismatch");
}

static void backup_legacy_independent_short_completion() {
    for (int seconds : {10, 20}) {
        Fixtures f;
        auto a = f.root / "A", b = f.root / "B", bundle = f.root / "export.json";
        ss::PersonalStore source, target;
        json track = {{"id", "same"}, {"duration", 300}};
        auto save_legacy = [](const fs::path& root, const ss::PersonalStore& store) {
            auto doc = store.dump();
            doc.at("history").at(0).erase("play_uuid");
            write(root / "personal.json", doc);
        };
        for (const auto& root : {a, b}) {
            fs::create_directory(root);
            write(root / "store.json", {{"version", 1}});
        }
        target.begin(track, 100);
        target.listen(seconds);
        target.finish("played", 100 + seconds);
        save_legacy(b, target);
        auto original = json::parse(read(b / "personal.json")).at("history").at(0);
        source.begin(track, 100);
        source.listen(60);
        save_legacy(a, source);
        bk::export_backup(a, bundle, 160);
        bk::import_backup(b, bundle, "merge", 300);
        auto history = json::parse(read(b / "personal.json")).at("history");
        check(history.size() == 2 && history[0] == original && !original.at("qualified").get<bool>(),
              "legacy partial absorbed independent short completion");
        auto partial = history.at(1);
        check(partial.at("estimated_end") == true && partial.at("ended_at") == 160 &&
              partial.at("listened") == 60, "missing 60-second partial");

        source.listen(60);
        source.finish("played", 220);
        save_legacy(a, source);
        bk::export_backup(a, bundle, 220);
        bk::import_backup(b, bundle, "merge", 310);
        history = json::parse(read(b / "personal.json")).at("history");
        check(history.size() == 2 && history[0] == original, "completion changed independent play");
        const auto& completed = history.at(1);
        check(completed.at("event_id") == partial.at("event_id") && completed.at("outcome") == "played" &&
              completed.at("ended_at") == 220 && completed.at("listened") == 120 &&
              completed.at("qualified") == true && !completed.contains("estimated_end"),
              "completion did not replace its partial");
    }
}

static void backup_uuid_with_invalid_origin() {
    Fixtures f;
    auto root = f.root / "profile", bundle = f.root / "bundle.json";
    fs::create_directory(root);
    ss::PersonalStore store;
    store.begin({{"id", "track"}}, 100);
    store.finish("played", 120);
    write(root / "personal.json", store.dump());
    write(root / "store.json", {{"version", 1}});
    bk::export_backup(root, bundle, 200);
    auto candidate = json::parse(read(bundle));
    auto& row = candidate.at("files").at("personal.json").at("history").at(0);
    check(row.contains("play_uuid"), "expected modern fixture");
    const auto personal = read(root / "personal.json"), settings = read(root / "store.json");
    for (const auto& invalid : std::vector<json>{0, -1, "1", nullptr}) {
        row["origin_event_id"] = invalid;
        candidate.erase("sha256");
        candidate["sha256"] = bk::sha256(candidate.dump());
        write(bundle, candidate);
        for (const auto* mode : {"merge", "overwrite"}) {
            rejects([&]{ bk::import_backup(root, bundle, mode, 300); }, "accepted invalid origin alongside UUID");
            check(read(root / "personal.json") == personal && read(root / "store.json") == settings &&
                  std::distance(fs::directory_iterator(root), fs::directory_iterator{}) == 2,
                  "invalid origin changed profile bytes or directory entries");
        }
    }
}

static json legacy_play(int seconds, int end = 0) {
    ss::PersonalStore store;
    store.begin({{"id", "same"}, {"duration", 300}}, 100);
    store.listen(seconds);
    if (end) store.finish("played", end);
    auto doc = store.dump();
    doc.at("history").at(0).erase("play_uuid");
    return doc;
}

static void backup_legacy_late_recovery(bool reopen) {
    Fixtures f;
    auto a = f.root / "source", b = f.root / "target", bundle = f.root / "bundle.json";
    for (const auto& root : {a, b}) {
        fs::create_directory(root);
        write(root / "store.json", {{"version", 1}});
    }
    auto partial = legacy_play(60);
    if (reopen) {
        ss::PersonalStore recovered;
        recovered.load(partial, 290);
        partial = recovered.dump();
    }
    write(b / "personal.json", partial);
    auto completion = legacy_play(120, 220);
    write(a / "personal.json", completion);
    bk::export_backup(a, bundle, 230);
    bk::import_backup(b, bundle, "merge", 300);
    auto saved = json::parse(read(b / "personal.json"));
    check(saved.at("history") == completion.at("history") && saved.at("next_event_id") == 2,
          "late recovery split one completed play");
}

static void backup_legacy_stale_relay(bool constrained) {
    Fixtures f;
    auto a = f.root / "source", relay = f.root / "relay", b = f.root / "target";
    auto bundle = f.root / "bundle.json";
    fs::create_directory(a);
    fs::create_directory(relay);
    fs::create_directory(b);
    write(a / "store.json", {{"version", 1}});
    auto transfer = [&](const fs::path& dest, json doc, int at) {
        write(a / "personal.json", doc);
        bk::export_backup(a, bundle, at);
        bk::import_backup(dest, bundle, "merge", 300);
    };
    // The second pair also forces a unique assignment using listened seconds alone.
    transfer(relay, legacy_play(constrained ? 65 : 70), constrained ? 210 : 180);
    transfer(relay, legacy_play(constrained ? 90 : 65), constrained ? 200 : 190);
    transfer(b, legacy_play(100, 220), 230);
    transfer(b, legacy_play(75, 185), 230);
    bk::export_backup(relay, bundle, 310);
    auto composite = json::parse(read(bundle));
    auto& rows = composite.at("files").at("personal.json").at("history");
    check(rows.size() == 2, "relay lost independent partials");
    const auto original = json::parse(read(b / "personal.json"));
    check(original.at("history").size() == 2 && original.at("next_event_id") == 3,
          "missing baseline completions");
    for (int order = 0; order < 2; ++order) {
        write(b / "personal.json", original);
        if (order) {
            std::reverse(rows.begin(), rows.end());
            composite.erase("sha256");
            composite["sha256"] = bk::sha256(composite.dump());
            write(bundle, composite);
        }
        for (int repeat = 0; repeat < 2; ++repeat) {
            bk::import_backup(b, bundle, "merge", 320 + repeat);
            auto saved = json::parse(read(b / "personal.json"));
            check(saved.at("history") == original.at("history") && saved.at("next_event_id") == 3,
                  "stale relay added or changed a completed play");
        }
    }
}

static std::string sha256_test_input(size_t length) {
    std::string input(length, '\0');
    for (size_t i = 0; i < length; ++i) input[i] = static_cast<char>(i % 256);
    return input;
}

static void backup_sha256_padding_vectors() {
    check(bk::sha256(std::string_view{}) ==
          "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", "SHA empty view");
    check(bk::sha256("abc") ==
          "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", "SHA abc");

    // Reference digests from .NET SHA256 for the byte sequence 00, 01, ..., ff, 00, ...
    constexpr std::pair<size_t, std::string_view> vectors[] = {
        {1,   "6e340b9cffb37a989ca544e6bb780a2c78901d3fb33738768511a30617afa01d"},
        {55,  "463eb28e72f82e0a96c0a4cc53690c571281131f672aa229e0d45ae59b598b59"},
        {56,  "da2ae4d6b36748f2a318f23e7ab1dfdf45acdc9d049bd80e59de82a60895f562"},
        {57,  "2fe741af801cc238602ac0ec6a7b0c3a8a87c7fc7d7f02a3fe03d1c12eac4d8f"},
        {63,  "29af2686fd53374a36b0846694cc342177e428d1647515f078784d69cdb9e488"},
        {64,  "fdeab9acf3710362bd2658cdc9a29e8f9c757fcf9811603a8c447cd1d9151108"},
        {65,  "4bfd2c8b6f1eec7a2afeb48b934ee4b2694182027e6d0fc075074f2fabb31781"},
        {119, "da18797ed7c3a777f0847f429724a2d8cd5138e6ed2895c3fa1a6d39d18f7ec6"},
        {120, "f52b23db1fbb6ded89ef42a23ce0c8922c45f25c50b568a93bf1c075420bbb7c"},
        {128, "471fb943aa23c511f6f72f8d1652d9c880cfa392ad80503120547703e56a2be5"},
    };
    for (const auto& [length, expected] : vectors) {
        const auto input = "!" + sha256_test_input(length);
        if (bk::sha256(std::string_view(input).substr(1)) != expected)
            throw std::runtime_error("SHA-256 mismatch at length " + std::to_string(length));
    }
}

static void backup_sha256_4mib_throughput() {
    using clock = std::chrono::steady_clock;
    constexpr size_t mib = 4;
    const auto input = sha256_test_input(mib * 1024 * 1024);
    constexpr std::string_view expected = "2b07811057df887086f06a67edc6ebf911de8b6741156e7a2eb1416a4b8b1b2e";
    check(bk::sha256(input) == expected, "SHA 4 MiB warm-up digest");
    std::array<double, 7> milliseconds{};
    for (auto& elapsed : milliseconds) {
        const auto start = clock::now();
        const auto digest = bk::sha256(input);
        elapsed = std::chrono::duration<double, std::milli>(clock::now() - start).count();
        check(digest == expected, "SHA 4 MiB digest");
    }
    std::sort(milliseconds.begin(), milliseconds.end());
    const auto median = milliseconds[milliseconds.size() / 2];
    std::cout << "BENCH SHA-256 4 MiB: " << median << " ms, " << mib * 1000.0 / median << " MiB/s\n";
}

static void backup_merge_personal_10000_events() {
    using clock = std::chrono::steady_clock;
    constexpr int pairs = 2500;
    constexpr int64_t base = 5'000'000'000;
    constexpr int64_t now = base + 1000;
    auto local = ss::PersonalStore{}.dump();
    auto incoming = local;
    auto expected = local;
    local["revision"] = 12;
    incoming["revision"] = 21;
    expected["revision"] = 22;
    local["next_event_id"] = incoming["next_event_id"] = 2 * pairs + 1;
    expected["next_event_id"] = 3 * pairs + 1;

    auto track = [](const std::string& id) {
        return json{{"id", "file://benchmark/" + id + ".flac"}, {"title", ""}, {"artist", ""},
                    {"album", ""}, {"duration", 120.0}};
    };
    json appended_events = json::array();
    for (int i = 0; i < pairs; ++i) {
        const int id = 2 * i + 1;
        const auto started = base + (i * 13) % 97;
        auto event = track(std::to_string(i));
        event.update({{"event_id", id}, {"started_at", started}, {"ended_at", started + 120},
                      {"outcome", "played"}, {"listened", 80.0}, {"qualified", true}});
        local["history"].push_back(event);
        auto duplicate = event;
        duplicate["event_id"] = id + 1;
        duplicate["origin_event_id"] = id;
        duplicate["listened"] = 90.0;
        incoming["history"].push_back(duplicate);
        event["listened"] = 90.0;
        expected["history"].push_back(event);

        auto local_only = event;
        local_only["id"] = track("local-" + std::to_string(i)).at("id");
        local_only["event_id"] = id + 1;
        local["history"].push_back(local_only);
        expected["history"].push_back(local_only);

        auto incoming_only = event;
        incoming_only["id"] = track("incoming-" + std::to_string(i)).at("id");
        incoming["history"].push_back(incoming_only);
        incoming_only["origin_event_id"] = id;
        incoming_only["event_id"] = 2 * pairs + 1 + i;
        appended_events.push_back(std::move(incoming_only));
    }
    for (auto& event : appended_events) expected["history"].push_back(std::move(event));

    auto reference_sort = [](json& rows, const char* key) {
        std::stable_sort(rows.begin(), rows.end(), [key](const json& a, const json& b) {
            return a.at(key) > b.at(key);
        });
    };
    reference_sort(expected["history"], "started_at");

    for (const auto* key : {"favorites", "later"}) {
        json appended_members = json::array();
        for (int i = 0; i < pairs; ++i) {
            const auto suffix = std::string(key) + "-" + std::to_string(i);
            auto member = track(suffix);
            member["added_at"] = base + (i * 13) % 97;
            member["artist"] = "Local";
            local[key].push_back(member);
            if (i % 2 == 0) {
                auto duplicate = member;
                duplicate["artist"] = "Incoming";
                duplicate["album"] = "Filled";
                duplicate["duration"] = 180.0;
                incoming[key].push_back(duplicate);
                member["album"] = "Filled";
                member["duration"] = 180.0;
            }
            expected[key].push_back(std::move(member));

            if (i % 2 == 0) {
                auto incoming_only = track("incoming-" + suffix);
                incoming_only["added_at"] = base + (i * 13) % 97;
                incoming[key].push_back(incoming_only);
                appended_members.push_back(std::move(incoming_only));
            }
        }
        for (auto& member : appended_members) expected[key].push_back(std::move(member));
        reference_sort(expected[key], "added_at");
    }

    check(bk::merge_personal(local, incoming, now, now) == expected, "10k merge warm-up differs from expected");
    std::array<double, 7> milliseconds{};
    for (auto& elapsed : milliseconds) {
        const auto start = clock::now();
        const auto merged = bk::merge_personal(local, incoming, now, now);
        elapsed = std::chrono::duration<double, std::milli>(clock::now() - start).count();
        check(merged == expected, "10k merge changed deduplication, metadata or stable ordering");
    }
    std::sort(milliseconds.begin(), milliseconds.end());
    std::cout << "BENCH merge_personal 10,000 input events: " << milliseconds[milliseconds.size() / 2] << " ms\n";
}

int main() {
    run_test("dsp_tests", dsp_tests);
    run_test("dsp_crossfade_and_validation_edges", dsp_crossfade_and_validation_edges);
    run_test("backup_tests", backup_tests);
    run_test("backup_roundtrip_edges", backup_roundtrip_edges);
    run_test("backup_sequential_snapshots", [] { backup_sequential_snapshots(false); });
    run_test("backup_sequential_legacy_snapshots", [] { backup_sequential_snapshots(true); });
    run_test("backup_independent_coincident_plays", backup_independent_coincident_plays);
    run_test("backup_pre_uuid_normalized_snapshot", backup_pre_uuid_normalized_snapshot);
    run_test("backup_bom_and_uppercase_hash", backup_bom_and_uppercase_hash);
    run_test("backup_merge_empty_root", backup_merge_empty_root);
    run_test("backup_overwrite_pruning_consistency", backup_overwrite_pruning_consistency);
    run_test("backup_negative_rejections", backup_negative_rejections);
    run_test("backup_merge_tie_breaking_and_dedup", backup_merge_tie_breaking_and_dedup);
    run_test("backup_created_at_pre_1970_consistency", backup_created_at_pre_1970_consistency);
    run_test("backup_legacy_independent_short_completion", backup_legacy_independent_short_completion);
    run_test("backup_uuid_with_invalid_origin", backup_uuid_with_invalid_origin);
    run_test("backup_legacy_raw_late_recovery", [] { backup_legacy_late_recovery(false); });
    run_test("backup_legacy_saved_late_recovery", [] { backup_legacy_late_recovery(true); });
    run_test("backup_legacy_stale_relay", [] { backup_legacy_stale_relay(false); });
    run_test("backup_legacy_constrained_relay", [] { backup_legacy_stale_relay(true); });
    run_test("backup_sha256_padding_vectors", backup_sha256_padding_vectors);
    run_test("backup_sha256_4mib_throughput", backup_sha256_4mib_throughput);
    run_test("backup_merge_personal_10000_events", backup_merge_personal_10000_events);

    if (g_failed != 0) {
        std::cerr << g_failed << " test(s) failed\n";
        return 1;
    }
    std::cout << "All " << g_passed << " DSP and backup tests passed\n";
    return 0;
}
