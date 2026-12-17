"""Run from a VS x64 developer prompt. Exercise native methods with SDK stand-ins."""
from pathlib import Path
import subprocess

root = Path(__file__).resolve().parents[1]
out = root / "build" / "windowless-session"
out.mkdir(parents=True, exist_ok=True)
native = (root / "src/native.cpp").read_text(encoding="utf-8-sig")


def section(start, end):
    first = native.index(start)
    return native[first:native.index(end, first)]


def compile_fixture(name, methods, *sources):
    if methods:
        (out / (name + ".inc")).write_text(methods, encoding="utf-8")
    exe = out / (name + ".exe")
    subprocess.run(["cl", "/nologo", "/std:c++20", "/EHsc", "/MD", "/utf-8", "/DNOMINMAX",
                    "/I.", "/I../../src", "/I../../vendor", f"../../tests/{name}.cpp",
                    *sources, "normaliz.lib", f"/Fe:{exe}"], cwd=out, check=True)
    return exe


parser = compile_fixture("desktop_lyrics_tests", "", "/DSS_LYRICS_PARSER_ONLY")
subprocess.run([parser], cwd=out, check=True)

lyrics = compile_fixture("lyrics_dispatch", section("bool lyricsSearchRequested", "std::optional<int64_t> lyricsSeekPosition")
                         + section("bool auto_lyrics_search_enabled()", "bool lyrics_lookup_enabled()")
                         + section("void remember_lyrics_track(", "void tick_lyrics_cover()"))
subprocess.run([lyrics], cwd=out, check=True)

pipeline = (root / "src/lyrics_pipeline.inl").read_text(encoding="utf-8-sig")
prefetch = compile_fixture("lyrics_prefetch",
                          pipeline[pipeline.index("static int lyric_quality("):pipeline.index("void accept_lyric_extra(")]
                          + pipeline[pipeline.index("void tick_lyric_pipeline("):])
subprocess.run([prefetch], cwd=out, check=True)

resume = compile_fixture("session_resume",
                         section("constexpr auto Managed=", "std::wstring wide(").replace("constexpr auto", "static constexpr auto")
                         + section("void restore_session()", "void close_personal(")
                         + section("void start_preserving_queue(", "bool replay_history(")
                         + section("size_t index_of_source() const", "ss::Round& round()")
                         + section("bool is_real_user_playlist(", "void remember_return_source(")
                         + "void load_fields(const json& j){"
                         + section('enabled=j.value("enabled"', 'recent=j.value("recent"') + "}",
                         "../../src/core.cpp")
for mode in ("smart", "native"):
    for source in ("library", "regular"):
        case = out / f"{mode}-{source}"
        case.mkdir(exist_ok=True)
        for phase in ("save", "restore"):
            subprocess.run([resume, phase, mode, source], cwd=case, check=True)
