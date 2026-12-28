"""Run only inside host_web_frontend's already staged, offline fixture player."""

import json

from host_desktop_lyrics import NULL_OUTPUT, ROOT, check


def run_queue_lifecycle(host, files):
    """Verify real decoder transitions and clean restarts on the same private desktop."""
    assert __debug__ and host.profile.resolve() == ROOT / "build/isolated-acceptance-player/profile"
    assert len(files) == 12 and all(uri.startswith("file://") and uri.endswith(".wav") for uri in files)

    def state():
        s = host.request("state")
        assert s["pid"] == host.process.pid
        return s

    def null_output():
        assert host.request("outputs")["response"]["active_output"].strip("{}").upper() == NULL_OUTPUT

    def priority(s):
        return [row["id"] for row in s["queue"]]

    def wait_for_track(expected, previous=None):
        # Reject the first wrong successor, even if a later track would match.
        try:
            s = host.bridge.wait(
                lambda r: r.get("pid") == host.process.pid and r.get("now_id") and
                (r["now_id"] == expected if previous is None else r["now_id"] != previous),
                timeout=9,
            )
        except TimeoutError as exc:
            raise AssertionError(("No track transition", previous, expected, state()["now_id"])) from exc
        assert s["now_id"] == expected, ("Wrong EOF successor", previous, expected, s["now_id"])
        host.wait_paused(False)
        return s

    null_output()
    assert not state()["web_frontend"]["active"]
    host.request("playback_mode", mode="native", order=0)
    host.request("queue_clear", scope="priority")
    extra = host.fixture("setup", name="Queue lifecycle requests", files=files[8:10])["playlist"]
    src = host.fixture("setup", name="Queue lifecycle source", files=files[5:8])["playlist"]
    x, y = host.fixture("items", playlist=extra)["items"]
    a, b, c = host.fixture("items", playlist=src)["items"]
    assert len({a, b, c, x, y}) == 5
    host.request("play", playlist=src, item=0)
    guid = wait_for_track(a)["source"]
    assert guid and not state()["enabled"]
    host.request("queue_add", tracks=[y], position="end")
    host.request("queue_add", tracks=[x], position="next")
    before = state()
    check(before["now_id"] == a and priority(before) == [x, y],
          "enqueue next before tail leaves the current track playing")

    for playing, expected, remaining in ((a, x, [y]), (x, y, []), (y, b, [])):
        assert state()["now_id"] == playing
        # All samples are 60 seconds. No Next command is issued here.
        host.fixture("seek", time=59.3)
        wait_for_track(expected, previous=playing)
        s = state()
        assert s["source"] == guid and s["native_order"] == 0 and not s["enabled"]
        assert priority(s) == remaining, ("Unexpected queue after EOF", expected, priority(s))
    check([row["id"] for row in s["native_next"]] == [c],
          "three natural endings play both priority requests, then the original playlist successor")

    def restart(expected):
        old_pid = host.process.pid
        host.close()
        path = host.profile / "smartshuffle/playback-session.json"
        saved = json.loads(path.read_text(encoding="utf-8-sig"))
        assert saved["queue"] == expected and saved["track"]["id"] == b
        cold = host.start()
        assert cold["pid"] == host.process.pid and cold["pid"] != old_pid
        null_output()
        for snapshot in (cold, state()):
            restored = snapshot["now_id"] or (snapshot.get("resume") or {}).get("id")
            assert restored == b and snapshot["source"] == guid
            assert priority(snapshot) == expected, ("Restored queue", priority(snapshot), expected)
        assert host.fixture("status")["queue"] == len(expected)

    repeated = [x, y, x]
    host.request("queue_add", tracks=repeated, position="end")
    assert priority(state()) == repeated
    restart(repeated)
    check(True, "clean restart preserves the original source, resume track and duplicate queue order")
    host.request("queue_clear", scope="priority")
    assert not priority(state())
    restart([])
    check(True, "cleared priority queue stays empty after a second clean restart")

    temporary = host.fixture("setup", name="__verdant_np__", files=[files[i] for i in (5, 6, 5, 7)])["playlist"]
    host.request("play", playlist=temporary, item=1)
    guid = wait_for_track(b)["source"]
    restart([])
    current = state()
    assert current["source_name"] == "__verdant_np__"
    restored = next(p["index"] for p in host.fixture("status")["names"] if p["name"] == "__verdant_np__")
    assert host.fixture("items", playlist=restored)["items"] == [a, b, a, c]
    host.request("play_start")
    wait_for_track(b)
    host.bridge.wait(lambda r: r.get("pid") == host.process.pid and not r.get("seek_pending"), timeout=10)
    host.fixture("seek", time=59.3)
    wait_for_track(a, b)
    check(True, "temporary source, duplicate order and next item survive cold restart")
