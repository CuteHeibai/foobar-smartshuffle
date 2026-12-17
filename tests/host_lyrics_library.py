"""Check an approved local inventory in a disposable foobar2000, always offline.

The per-run plan and catalog stay under the ignored build/ directory. This test
never writes to the daily profile, its media or its playback configuration.
"""
from pathlib import Path
import hashlib
import json
import shutil
import time

from host_desktop_lyrics import Host, isolated_player, private_desktop, stage, write_json

ROOT = Path(__file__).resolve().parents[1]
BUILD = ROOT / "build"
DAILY = Path(r"C:\Program Files\foobar2000\profile")
NULL_OUTPUT = "{EEEB07DE-C2C8-44C2-985C-C85856D96DA1}"


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def read_plan():
    plan = json.loads((BUILD / "lyrics-library-acceptance.json").read_bytes())
    run = BUILD / plan["directory"]
    if run.resolve().parent != BUILD or run != run.resolve() or not run.name.startswith("lyrics-library-"):
        raise ValueError("Unexpected inventory path")
    catalog = run / "catalog.json"
    if catalog.resolve() != catalog or digest(catalog) != plan["catalog_sha256"]:
        raise ValueError("Inventory changed")
    tracks = json.loads(catalog.read_bytes())
    if not tracks or len({r["id"] for r in tracks}) != len(tracks):
        raise ValueError("An explicit unique track list is required")
    for row in tracks:
        path = Path(row["path"])
        if not path.is_absolute() or path.resolve() != path or row["id"] != "file://" + str(path) + "|0":
            raise ValueError("Unexpected media ID")
        if (path.stat().st_size, path.stat().st_mtime_ns) != (row["size"], row["mtime"]):
            raise ValueError("Audio changed since inventory")
    return plan, run, tracks


def import_library(profile):
    for name in ("library-v2.0", "metadb.sqlite"):
        source = DAILY / name
        paths = source.rglob("*") if source.is_dir() else [source]
        for p in paths:
            if p.resolve() != p or p.name.endswith(("-wal", "-journal")):
                raise ValueError("Media database busy or redirected")
            if not p.is_file():
                continue
            dest = profile / p.relative_to(DAILY)
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(p, dest)
            if digest(p) != digest(dest):
                raise ValueError("Media database changed")


def verify_ids(host, tracks, run):
    active = host.request("outputs")["response"]["active_output"]
    assert active.upper() == NULL_OUTPUT
    expected = {t["id"] for t in tracks}
    until = time.monotonic() + 40
    while True:
        actual = set(host.fixture("library_items")["items"])
        if actual == expected or time.monotonic() >= until:
            break
        time.sleep(.4)
    result = dict(expected=len(expected), library=len(actual), common=len(actual & expected),
                  missing=len(expected - actual), added=len(actual - expected), null_output=True)
    write_json(run / "sdk-inventory.json", result)
    print("SDK inventory", result, flush=True)
    assert actual == expected, "Unexpected SDK inventory"


def file_manifest(folder):
    if not folder.is_dir() or folder.resolve() != folder:
        raise ValueError("Missing or redirected cache")
    files = {}
    for path in folder.rglob("*"):
        if path.resolve() != path:
            raise ValueError("Redirected cache item")
        if path.is_file():
            files[path.relative_to(folder).as_posix()] = digest(path)
    return files


def prepare_cache(profile, run, plan, tracks):
    import re

    if not all(re.fullmatch(r"[a-zA-Z0-9_-]+", plan[k]) for k in ("case", "cache")):
        raise ValueError("Invalid case name")
    sample = run / f"expected-{plan['case']}.json"
    if sample.resolve() != sample or digest(sample) != plan["expected_sha256"]:
        raise ValueError("Unverified expectation file")
    expected = json.loads(sample.read_bytes())
    selected = []
    for case in expected:
        index = case["index"]
        assert 1 <= index <= len(tracks) and tracks[index - 1]["index"] == index
        selected.append(tracks[index - 1])
    assert selected and len({r["id"] for r in selected}) == len(selected)
    source = run / plan["cache"] / "lyric-cache-v1"
    assert file_manifest(source) == plan["files"]
    root = profile / "smartshuffle"
    copied = root / "lyric-cache-v1"
    shutil.copytree(source, copied)
    assert file_manifest(copied) == plan["files"]
    for path in (DAILY / "lyrics").glob("*"):
        if path.suffix.lower() not in (".lrc", ".txt", ".krc", ".qrc", ".qrcjson") or not path.is_file():
            continue
        assert path.resolve() == path
        target = profile / "lyrics" / path.name
        shutil.copyfile(path, target)
        assert digest(path) == digest(target)
    runtime = root / "runtime/smartshuffle-analyzer"
    shutil.copytree(BUILD / "analyzer/smartshuffle-analyzer", runtime)
    assert file_manifest(runtime) == file_manifest(DAILY / "smartshuffle/runtime/smartshuffle-analyzer")
    native = Path("user-components-x64/foo_smartshuffle/foo_smartshuffle.dll")
    assert digest(profile / native) == digest(DAILY / native)
    # No theme lookups, online providers, ESLyric or background library analysis.
    (profile / "verdant/app.js").write_text("// Native cache verification only.\n", encoding="utf-8-sig")
    cfg = json.loads((root / "store.json").read_bytes())
    cfg["lyric_choices"] = {t["id"]: "cache" for t in selected}
    cfg["desktop_lyrics"] = dict(experimental_lyrics=True, online_lyrics=False, align_lyrics=False,
                                 auto_search_eslyric=False, karaoke_fill=True, offset_ms=0)
    write_json(root / "store.json", cfg)
    return selected, expected


def word_signature(host, state):
    rows = []
    cursor = 0
    while True:
        data = host.request("lyrics_document", track_id=state["now_id"], revision=state["lyrics_revision"],
                            offset=cursor)["response"]
        assert not data.get("stale")
        page = data["lyrics"]
        for line in page["lines"]:
            if not line.get("words"):
                continue
            words = [[a, n, round(s * 1000), round(e * 1000)] for a, n, s, e in line["words"]]
            rows.append([line["text"], round(line["t"] * 1000), words])
        if "next" not in page:
            break
        assert cursor < page["next"] < 20000
        cursor = page["next"]
    raw = json.dumps(rows, ensure_ascii=False, separators=(",", ":")).encode()
    return hashlib.sha256(raw).hexdigest(), sum(len(l[2]) for l in rows)


def verify_cache(host, selected, expected, run, label):
    ids = [t["id"] for t in selected]
    playlist = host.fixture("setup", files=[i[:-2] for i in ids], name="Mode acceptance offline cache")["playlist"]
    assert host.fixture("items", playlist=playlist)["items"] == ids
    host.request("playback_mode", mode="native", order=0)
    host.configure(enabled=True, experimental_lyrics=True, online_lyrics=False, auto_search_eslyric=False,
                   align_lyrics=False, karaoke_fill=True, offset_ms=0)
    results = []
    for pos, (uid, case) in enumerate(zip(ids, expected)):
        host.configure(align_lyrics=False)
        host.request("play", playlist=playlist, item=pos)
        host.bridge.wait(lambda s: s.get("now_id") == uid, timeout=10)
        host.fixture("pause", paused=True)
        host.wait_paused(True)
        if case["use_ai"]:
            host.configure(align_lyrics=True)
        started = time.monotonic()
        while True:
            state = host.bridge.state()
            assert state.get("now_id") == uid
            assert not state["desktop_lyrics"]["online_lyrics"]
            done = state["lyrics_coverage"] == case["coverage"]
            if done and not state["lyrics_loading"] and not state["lyrics_upgrading"]:
                break
            if time.monotonic() - started > 15:
                break
            time.sleep(.08)
        signature, segments = word_signature(host, state)
        passed = done and signature == case["signature"] and segments == case["words"]
        row = dict(index=case["index"], ok=passed, coverage=state["lyrics_coverage"],
                   search=state["lyrics_search"].get("state"), alignment=state["lyrics_alignment"],
                   signature=signature, segments=segments, elapsed=round(time.monotonic()-started, 3))
        results.append(row)
        write_json(run / f"sdk-cache-{label}.json", results)
        if not passed or (pos+1) % 10 == 0:
            print("Cache probe", pos+1, "of", len(ids), case["index"], passed, row["coverage"], flush=True)
    failures = [row["index"] for row in results if not row["ok"]]
    print("Compared", len(ids), "tracks and", sum(r["segments"] for r in results), "word spans", flush=True)
    assert not failures, f"Offline cache mismatch at indexes {failures}"


def main():
    plan, run, tracks = read_plan()
    assert plan["mode"] in ("inventory", "cache")
    edition = "full" if plan["mode"] == "cache" else "core"
    with isolated_player(BUILD) as player, private_desktop() as desktop:
        profile = stage(player, ROOT / "test-player", edition)
        import_library(profile)
        if edition == "full":
            selected, expected = prepare_cache(profile, run, plan, tracks)
        host = Host(profile, edition, desktop)
        try:
            state = host.start()
            assert not state["desktop_lyrics"]["online_lyrics"]
            verify_ids(host, tracks, run)
            if edition == "full":
                verify_cache(host, selected, expected, run, plan["case"])
        finally:
            host.close()
    read_plan()
    print("Isolated inventory and unchanged media attributes verified", flush=True)


if __name__ == "__main__":
    main()
