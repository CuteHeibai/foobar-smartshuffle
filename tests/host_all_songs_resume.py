"""Restart disposable full hosts on a private desktop. Requires launch approval."""
import json
import uuid
from host_desktop_lyrics import ROOT, Host, isolated_player, make_wav, private_desktop, stage

LIB = "__smartshuffle_library__"
REG = "Mode acceptance Regular"
NULL = "{EEEB07DE-C2C8-44C2-985C-C85856D96DA1}"


def ids(state, key):
    return [row["id"] for row in state[key]]


def snapshot(host, report, phase):
    s = host.request("state")
    status = host.fixture("status")
    data = {k: s[k] for k in ("pid", "source", "source_name", "enabled", "native_order",
                                "now_id", "round", "seek_pending", "resume")}
    data.update(queue=ids(s, "queue"), remaining=ids(s, "remaining"),
                position=status["position"], playing_playlist=status["playing_playlist"])
    report[phase] = data
    return data


def exercise(h, files, mode, source, queued, report):
    smart = mode == "smart"
    h.start()
    assert h.request("outputs")["response"]["active_output"] == NULL
    h.request("playback_mode", **({"mode": mode} if smart else {"mode": mode, "order": 0}))
    other = REG if source == LIB else LIB
    # Mirror playSongsRow: populate the full collection, then send play(index,item).
    lists = {LIB: files[:5], REG: [files[1], files[5], files[6]]}
    alt = h.fixture("setup", files=lists[other], name=other)["playlist"]
    alt_ids = h.fixture("items", playlist=alt)["items"]
    pi = h.fixture("setup", files=lists[source], name=source)["playlist"]
    rows = h.fixture("items", playlist=pi)["items"]
    item = 1 if source == LIB else 0
    target = rows[item]
    assert target in alt_ids
    h.request("play", playlist=pi, item=0 if queued else item)
    wait = h.bridge.wait
    wait(lambda s: s["source_name"] == source and s["now_id"] == (rows[0] if queued else target))
    if queued:
        h.fixture("queue", playlist=alt, item=alt_ids.index(target))
        h.request("next")
        wait(lambda s: s["now_id"] == target)
    h.fixture("seek", time=8)
    wait(lambda s: s["now_id"] == target and target not in ids(s, "remaining") if smart else s["now_id"] == target)
    queue = [path + "|0" for path in files[7:]]
    h.request("queue_add", tracks=queue)
    before = snapshot(h, report, "before")
    assert before["source_name"] == source and before["queue"] == queue and before["position"] >= 7.9
    h.close()
    saved = json.loads((h.profile / "smartshuffle/playback-session.json").read_bytes())
    report["saved"] = saved
    assert saved["track"]["id"] == target and saved["queue"] == queue
    assert abs(saved["track"]["seconds"] - before["position"]) < 2
    h.start()
    assert h.request("outputs")["response"]["active_output"] == NULL
    cold = snapshot(h, report, "cold")
    assert cold["resume"]["id"] == target and cold["pid"] != before["pid"]
    h.request("play_pause")
    wait(lambda s: s["now_id"] == target and not s["seek_pending"], timeout=6)
    resumed = snapshot(h, report, "resumed")
    for s in (cold, resumed):
        for key in ("source", "source_name", "enabled", "native_order", "round", "remaining", "queue"):
            assert s[key] == before[key], (key, before[key], s[key])
    assert resumed["enabled"] == smart and (smart or resumed["native_order"] == 0)
    assert abs(resumed["position"] - saved["track"]["seconds"]) < 2
    # Remove only the synthetic manual queue so Next exercises the source directly.
    h.fixture("clear_queue")
    wait(lambda s: not s["queue"])
    expected = before["remaining"][0] if smart else rows[item+1]
    h.request("next")
    wait(lambda s: s["now_id"] and s["now_id"] != target, timeout=6)
    after = snapshot(h, report, "next")
    assert after["source"] == before["source"] and after["now_id"] == expected, (expected, after["now_id"])
    if smart:
        assert after["remaining"] == before["remaining"][1:] and after["round"] == before["round"]


def main():
    build = (ROOT / "build").resolve()
    assert build.parent == ROOT and __debug__
    media = build / "fixture-media" / ("resume-" + uuid.uuid4().hex)
    assert media.resolve() == media
    media.mkdir(parents=True)
    files = []
    for i in range(9):
        path = media / f"fixture-{i}.wav"
        make_wav(path)
        files.append("file://" + str(path))
    results = {}
    output = media / "results.json"
    print(output, flush=True)
    with private_desktop() as desktop:
        for mode in ("smart", "native"):
            for source, queued in ((LIB, False), (REG, False), (LIB, True)):
                name = f"{mode} {source} queued={queued}"
                report = results[name] = {}
                with isolated_player(build) as player:
                    h = Host(stage(player, ROOT / "test-player", "full"), "full", desktop)
                    try:
                        exercise(h, files, mode, source, queued, report)
                        report["ok"] = True
                        print("PASS", name, flush=True)
                    except Exception as exc:
                        import traceback
                        report["error"] = traceback.format_exc()
                        print("FAIL", name, repr(exc), report["error"].splitlines()[-2], flush=True)
                        if h.process and h.process.poll() is None:
                            snapshot(h, report, "failed")
                    finally:
                        h.close()
                        output.write_text(json.dumps(results, indent=2), encoding="utf-8")
    assert all(r.get("ok") for r in results.values()), output


if __name__ == "__main__":
    main()
