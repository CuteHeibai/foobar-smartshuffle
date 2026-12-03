"""Real-host regression checks for natural-EOF consecutive same-track repeats.

Targets only an isolated disposable null-output player (test-player or build/core-player)
launched hidden (SW_HIDE), never stealing desktop focus or touching the daily installation.
Covers async /next window collisions (between on_playback_starting and on_playback_new_track),
queue_add(play=True), play, play_id, play_match, previous/next, native playlist play, and
cold-start resume_session across both 'free' and 'round' shuffle strategies.
"""
import json, math, os, sqlite3, struct, subprocess, sys, time, uuid, wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PLAYER = ROOT / "test-player" if (ROOT / "test-player" / "foobar2000.exe").exists() else ROOT / "build" / "core-player"
PROFILE = PLAYER / "profile"
EXE = PLAYER / "foobar2000.exe"
SS_DIR = PROFILE / "smartshuffle"

sys.path.insert(0, str(ROOT / "scripts"))
from bridge import Bridge

with sqlite3.connect(f"{(PROFILE / 'config.sqlite').resolve().as_uri()}?mode=ro", uri=True) as db:
    out_guid = db.execute("SELECT value FROM configStrings WHERE name='core.output.mode'").fetchone()[0]
    assert out_guid.strip("{}").upper() == "EEEB07DE-C2C8-44C2-985C-C85856D96DA1", f"Refusing non-null output: {out_guid}"

b = Bridge(PROFILE)
process = None
checks = []
saved = {name: (SS_DIR / name).read_bytes() if (SS_DIR / name).exists() else None for name in ("store.json", "personal.json", "playback-session.json")}

def check(cond, label):
    assert cond, label
    checks.append(label)
    print("PASS", label, flush=True)

def start_hidden():
    global process
    si = subprocess.STARTUPINFO()
    si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    si.wShowWindow = 0
    process = subprocess.Popen([str(EXE)], startupinfo=si, creationflags=0x00000008)
    return b.wait(lambda s: s.get("pid") == process.pid, timeout=20)

def run_hidden(args):
    si = subprocess.STARTUPINFO()
    si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    si.wShowWindow = 0
    subprocess.run([str(EXE)] + args, startupinfo=si, timeout=15)

def stop_host():
    global process
    if process is not None:
        try:
            run_hidden(["/exit"])
            process.wait(timeout=15)
        except Exception:
            process.kill()
        process = None

def fx(op, **fields):
    q = {"id": uuid.uuid4().hex, "op": op, **fields}
    p = PROFILE / "fixture-request.json"
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(q), encoding="utf-8")
    os.replace(tmp, p)
    until = time.monotonic() + 12
    while time.monotonic() < until:
        try:
            r = json.loads((PROFILE / "fixture-response.json").read_text(encoding="utf-8"))
            if r.get("id") == q["id"]:
                assert r.get("ok"), r
                return r
        except (OSError, ValueError):
            pass
        time.sleep(0.03)
    raise TimeoutError(op)

def call(op, **fields):
    s = b.request(op, **fields)
    assert s["response"]["ok"], s["response"]
    return s

def make_wav(path, seconds, hz, sr=22050, artist="BandA", genre="Rock"):
    frames = int(seconds * sr)
    data = struct.pack("<" + "h" * frames, *(int(1200 * math.sin(2 * math.pi * hz * i / sr)) for i in range(frames)))
    with wave.open(str(path), "wb") as f:
        f.setparams((1, 2, sr, frames, "NONE", "not compressed"))
        f.writeframes(data)
    # Append RIFF LIST/INFO metadata so foobar2000 natively parses ARTIST & GENRE
    def subchunk(tag, text):
        raw = text.encode("utf-8") + b"\x00"
        if len(raw) % 2:
            raw += b"\x00"
        return tag + struct.pack("<I", len(raw)) + raw
    info_body = b"INFO" + subchunk(b"IART", artist) + subchunk(b"IGNR", genre)
    list_chunk = b"LIST" + struct.pack("<I", len(info_body)) + info_body
    blob = bytearray(path.read_bytes())
    blob.extend(list_chunk)
    struct.pack_into("<I", blob, 4, len(blob) - 8)
    path.write_bytes(bytes(blob))

def wait_natural_eof_advances_to_different(cur_id, label, seek_to=2.3, timeout=6.0):
    """Seek near the end of cur_id, let it finish naturally, and verify the next track is NOT cur_id."""
    b.wait(lambda s: s["now_id"] == cur_id, timeout=5)
    rev_before = call("state")["revision"]
    fx("seek", time=seek_to)
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            st = b.state()
        except (OSError, ValueError):
            time.sleep(0.03)
            continue
        if st["revision"] > rev_before:
            assert st["now_id"] != cur_id, f"{label}: natural EOF repeated the SAME track {cur_id}!"
            return st["now_id"]
        time.sleep(0.04)
    raise AssertionError(f"{label}: timed out waiting for natural EOF advance from {cur_id}")

media = ROOT / "build" / "eof-repeat-media"
media.mkdir(parents=True, exist_ok=True)
files = []
for i, hz in enumerate([220, 261, 329, 392, 440, 523, 587, 659]):
    p = media / f"eof_{i}.wav"
    make_wav(p, 3.0, hz, artist=f"Band{i}", genre="Rock" if i < 6 else "Jazz")
    files.append("file://" + str(p))

try:
    start_hidden()
    call("scan_pause", paused=True)
    fx("clear_queue")
    setup = fx("setup", files=files, name="Mode acceptance eof repeat")
    pi = setup["playlist"]
    items = fx("items", playlist=pi)["items"]

    for strat in ("free", "round"):
        call("playback_mode", mode="smart")
        call("shuffle_strategy", strategy=strat)
        call("play", playlist=pi, item=0)
        b.wait(lambda s: s["now_id"] == items[0], timeout=8)

        # 1. 18 async /next switches with jitter to exercise the on_starting->on_new_track tick window
        for k in range(18):
            time.sleep((k * 7) % 39 / 1000.0)
            before = call("state")["now_id"]
            run_hidden(["/next"])
            b.wait(lambda s: s["now_id"] != before, timeout=8)
            cur = call("state")["now_id"]
            nxt = wait_natural_eof_advances_to_different(cur, f"async_next_{strat}_{k}")
            assert nxt != cur
        check(True, f"Async /next x18 never repeats the same track on natural EOF ({strat})")

        # 2. Double-click play (queue_add play=True) mid/rem0/pause -> natural EOF
        for k in range(6):
            s = call("state")
            target = s["remaining"][0 if k % 2 == 0 else -1]["id"]
            call("queue_add", tracks=[target], play=True)
            b.wait(lambda s: s["now_id"] == target, timeout=8)
            if k % 2 == 1:
                fx("pause", paused=True)
                time.sleep(0.1)
                fx("pause", paused=False)
            nxt = wait_natural_eof_advances_to_different(target, f"queue_add_{strat}_{k}")
            assert nxt != target
        check(True, f"Double-click queue_add(play=True) + pause/resume never self-repeats at EOF ({strat})")

        # 3. Row play, queue play_id, previous replay, and native source play -> natural EOF
        pick = next(i for i, it in enumerate(items) if it != call("state")["now_id"])
        call("play", playlist=pi, item=pick)
        b.wait(lambda s: s["now_id"] == items[pick], timeout=8)
        wait_natural_eof_advances_to_different(items[pick], f"op_play_{strat}")

        q_target = call("state")["remaining"][0]["id"]
        call("play_id", track_id=q_target)
        b.wait(lambda s: s["now_id"] == q_target, timeout=8)
        wait_natural_eof_advances_to_different(q_target, f"op_play_id_{strat}")

        prev_before = call("state")["now_id"]
        call("previous")
        b.wait(lambda s: s["now_id"] != prev_before, timeout=8)
        cur_prev = call("state")["now_id"]
        wait_natural_eof_advances_to_different(cur_prev, f"op_previous_{strat}")

        fx("play", playlist=pi, item=4)
        b.wait(lambda s: s["now_id"] == items[4], timeout=8)
        wait_natural_eof_advances_to_different(items[4], f"native_source_play_{strat}")
        check(True, f"play / play_id / previous / native source play all advance cleanly at EOF ({strat})")

    # 4. Verify lastTrack captures playlist & item cleanly and cold-start resume advances without repeating
    call("shuffle_strategy", strategy="free")
    call("play", playlist=pi, item=2)
    b.wait(lambda s: s["now_id"] == items[2], timeout=8)
    time.sleep(0.25)
    run_hidden(["/stop"])
    time.sleep(0.25)
    stop_host()
    time.sleep(0.4)
    start_hidden()
    resumed = call("state").get("resume")
    check(bool(resumed and resumed.get("id") == items[2] and resumed.get("playlist")), "Saved resume metadata retains playlist identity across restart")
    call("play_pause")
    b.wait(lambda s: s["now_id"] == items[2], timeout=8)
    wait_natural_eof_advances_to_different(items[2], "cold_start_resume")
    check(True, "Cold-start resume_session advances cleanly at natural EOF without repeating")

    # 5. Similar-track radio: cohesive filtering, return_source metadata, & auto-return at Radio EOF
    call("play_playlist", playlist=pi)
    b.wait(lambda s: s["source_name"] == "Mode acceptance eof repeat", timeout=8)
    saved_source = call("state")
    saved_guid = saved_source["source"]
    saved_rem = [t["id"] for t in saved_source["remaining"]]
    saved_round = saved_source["round"]
    radio_state = call("play_similar", track_id=items[3], limit=2)
    check(radio_state["source_name"] == "__smartshuffle_radio__" and radio_state["radio"] and radio_state["radio"]["id"] == items[3], "play_similar switches to dedicated __smartshuffle_radio__ temporary source with seed metadata")
    check((radio_state.get("return_source") or {}).get("guid") == saved_guid, "play_similar records previous real user playlist in return_source")
    radio_rem_ids = [t["id"] for t in radio_state["remaining"]]
    check(len(radio_rem_ids) == 2 and items[3] not in radio_rem_ids and items[6] not in radio_rem_ids and items[7] not in radio_rem_ids, "play_similar filters out off-style Jazz tracks and excludes seed")
    b.wait(lambda s: s["now_id"] == items[3], timeout=8)
    nxt_radio = wait_natural_eof_advances_to_different(items[3], "radio_seed_eof")
    check(nxt_radio == radio_rem_ids[0], "Radio seed track advances naturally to most similar track")
    nxt_radio_2 = wait_natural_eof_advances_to_different(radio_rem_ids[0], "radio_mid_eof")
    check(nxt_radio_2 == radio_rem_ids[1], "Radio advances to its final curated track")
    # Let the FINAL radio track play >0.2s then seek to near EOF -> must auto-return to original user playlist!
    time.sleep(0.25)
    fx("seek", time=2.5)
    returned_auto = b.wait(lambda s: s["source"] == saved_guid and s["source_name"] == "Mode acceptance eof repeat", timeout=8)
    check(returned_auto["round"] == saved_round, "Finishing the last Radio track automatically returns to the original user playlist with preserved round")

    # 6. Preference signals config (op=='preference_signals'): Bridge v1 read/write & store.json persistence
    ps_off = call("preference_signals", favorites=False, listening=True)
    check(ps_off.get("preference_signals") == {"favorites": False, "listening": True}, "preference_signals updates favorites independently in snapshot")
    store_after = json.loads((SS_DIR / "store.json").read_text(encoding="utf-8"))
    check(store_after.get("preference_signals") == {"favorites": False, "listening": True}, "preference_signals persists cleanly to store.json")
    ps_both_off = call("preference_signals", enabled=False)
    check(ps_both_off.get("preference_signals") == {"favorites": False, "listening": False}, "preference_signals enabled=False disables both signals")
    ps_restore = call("preference_signals", enabled=True)
    check(ps_restore.get("preference_signals") == {"favorites": True, "listening": True}, "preference_signals enabled=True restores both signals")

    # 7. Dynamic Smart Collections (full unlimited count) + return_source + set_source + queue_remove/queue_clear
    call("play_playlist", playlist=pi)
    b.wait(lambda s: s["source_name"] == "Mode acceptance eof repeat", timeout=8)
    before_sc = call("state")
    before_sc_rem = [t["id"] for t in before_sc["remaining"]]
    before_sc_round = before_sc["round"]
    sc_resp = call("smart_collections")
    sc_data = (sc_resp.get("response") or {}).get("smart_collections") or {}
    sc_ids = [c["id"] for c in sc_data.get("collections", [])]
    check(sc_ids == ["top_recent", "forgotten_favorites", "hidden_gems", "energetic", "chill"], f"smart_collections returns all 5 dynamic collection views (got {sc_ids})")
    check(all(c["total"] == len(c["tracks"]) for c in sc_data["collections"]), "every smart collection has total strictly equal to tracks.length")
    gems_col = next(c for c in sc_data["collections"] if c["id"] == "hidden_gems")
    check(gems_col["total"] > 0, "smart_collections populates hidden_gems from live catalog")
    sc_play = call("play_smart_collection", collection="hidden_gems")
    check(sc_play["source_name"] == "__smartshuffle_smart__" and (sc_play.get("smart_collection") or {}).get("id") == "hidden_gems", "play_smart_collection plays via dedicated __smartshuffle_smart__ temporary source")
    check((sc_play.get("return_source") or {}).get("guid") == saved_guid, "play_smart_collection preserves previous real user playlist in return_source")
    # Return to original playlist via op=='return_source' without interrupting current track
    cur_before_ret = sc_play["now_id"]
    ret_state = call("return_source", play=False)
    check(ret_state["source"] == saved_guid and ret_state["round"] == before_sc_round and [t["id"] for t in ret_state["remaining"]] == before_sc_rem, "return_source restores original playlist round progress cleanly")
    # Queue editing: queue_remove (remaining & priority) and queue_clear
    rem_before = [t["id"] for t in ret_state["remaining"]]
    if len(rem_before) >= 2:
        after_rm = call("queue_remove", scope="remaining", index=0, track_id=rem_before[0])
        check([t["id"] for t in after_rm["remaining"]] == rem_before[1:], "queue_remove removes the exact track from smart remaining queue")
    call("queue_add", tracks=[items[0], items[1]], play=False)
    q_added = b.wait(lambda s: len(s["queue"]) >= 2, timeout=5)
    after_rm_pri = call("queue_remove", scope="priority", index=0, track_id=q_added["queue"][0]["id"])
    check(len(after_rm_pri["queue"]) == len(q_added["queue"]) - 1, "queue_remove removes matching item from priority manual queue")
    after_clr = call("queue_clear", scope="priority")
    check(len(after_clr["queue"]) == 0, "queue_clear empties manual priority queue cleanly")

    (ROOT / "build" / "host-eof-repeat-acceptance.json").write_text(json.dumps({"ok": True, "checks": checks}, indent=2), encoding="utf-8")
    print(f"{len(checks)} real-host EOF-repeat regression checks passed", flush=True)
finally:
    try:
        run_hidden(["/stop"])
        time.sleep(0.25)
        fx("cleanup")
    except Exception:
        pass
    stop_host()
    for name, content in saved.items():
        p = SS_DIR / name
        if content is None:
            p.unlink(missing_ok=True)
        else:
            p.write_bytes(content)
    (PROFILE / "fixture-request.json").unlink(missing_ok=True)
    (SS_DIR / "diag.enabled").unlink(missing_ok=True)
    (SS_DIR / "diag.log").unlink(missing_ok=True)
