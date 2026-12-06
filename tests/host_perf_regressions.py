"""Host regression tests for backend perf & queue correctness (2.1, 2.4, 2.5, 2.7).

Runs against the disposable test-player/ copy with hidden window and generated WAVs.
"""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time
import uuid
import wave

ROOT = Path(__file__).resolve().parents[1]
PROFILE = ROOT / "test-player/profile"
sys.path.insert(0, str(ROOT / "scripts"))
from bridge import Bridge


def fx(op, timeout=20, **fields):
    q = {"id": uuid.uuid4().hex, "op": op, **fields}
    pending = PROFILE / "fixture-request.json"
    temp = pending.with_suffix(".tmp")
    temp.write_text(json.dumps(q), encoding="utf-8")
    os.replace(temp, pending)
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        try:
            res = json.loads((PROFILE / "fixture-response.json").read_text(encoding="utf-8"))
            if res.get("id") == q["id"]:
                assert res.get("ok"), res
                return res
        except (OSError, ValueError):
            pass
        time.sleep(0.02)
    raise TimeoutError(f"fixture {op} timed out")


def make_wavs(folder: Path, count: int, seconds: int = 12):
    if folder.exists():
        shutil.rmtree(folder)
    folder.mkdir(parents=True, exist_ok=True)
    files = []
    for i in range(count):
        p = folder / f"track_{i:03d}.wav"
        with wave.open(str(p), "wb") as audio:
            audio.setparams((1, 2, 8000, 0, "NONE", "not compressed"))
            audio.writeframes(b"\x00\x00" * 8000 * seconds)
        files.append("file://" + str(p))
    return files


def check(cond, msg):
    assert cond, msg
    print("PASS", msg, flush=True)


def main():
    media = ROOT / "build/perf-regressions-fixtures"
    files = make_wavs(media, 12, seconds=12)
    b = Bridge(PROFILE)

    startup = subprocess.STARTUPINFO()
    startup.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    startup.wShowWindow = 0
    proc = subprocess.Popen([str(ROOT / "test-player/foobar2000.exe")], startupinfo=startup)
    try:
        b.wait(lambda s: s.get("pid") == proc.pid, timeout=25)
        b.request("scan_pause", paused=True)

        setup = fx("setup", files=files, name="SmartShuffle acceptance")
        src_pi = setup["playlist"]
        outside_pi = setup["outside"]

        b.request("enable", enabled=True)
        b.request("shuffle_strategy", strategy="round")
        b.request("play", playlist=src_pi, item=0)
        st = b.wait(lambda s: s.get("now_id") and s.get("source_name") == "SmartShuffle acceptance", timeout=20)

        # --- 2.1: queue_limit truncation and queue_page ---
        st_lim = b.request("state", queue_limit=5)
        check(len(st_lim["remaining"]) == 5 and st_lim["remaining_truncated"] is True,
              "2.1: state truncates remaining to queue_limit and sets remaining_truncated=true")
        page1 = b.request("queue_page", scope="remaining", offset=5, limit=4)
        qp = page1["response"]["queue_page"]
        check(qp["scope"] == "remaining" and qp["offset"] == 5 and len(qp["items"]) == 4
              and qp["total"] == st_lim["remaining_count"] and qp["revision"] == st_lim["revision"],
              "2.1: queue_page returns bounded remaining slice with total and revision")
        b.request("state", queue_limit=50)

        # --- 2.4: Editing an unrelated playlist does NOT bump revision, invalidate preview, or rewrite Managed ---
        b.request("open")
        b.request("preview", x=0.4, y=0.0)
        st_prev = b.wait(lambda s: s.get("preview") and s["preview"].get("token") and not s.get("preview_pending"), timeout=15)
        rev_before = st_prev["revision"]
        tok_before = st_prev["preview"]["token"]
        names_before = fx("status")["names"]
        managed_pi = next(n["index"] for n in names_before if n["name"] == "__smartshuffle__")
        managed_before = fx("items", playlist=managed_pi)["items"]

        # Mutate the UNRELATED outside playlist (remove item 0 and rename it)
        fx("remove", playlist=outside_pi, item=0)
        fx("rename", playlist=outside_pi, name="SmartShuffle external queue")
        time.sleep(0.35)

        st_after = b.request("state")
        managed_after = fx("items", playlist=managed_pi)["items"]
        check(st_after["revision"] == rev_before,
              f"2.4: editing unrelated playlist must not bump revision ({rev_before} -> {st_after['revision']})")
        check(st_after.get("preview") and st_after["preview"].get("token") == tok_before,
              "2.4: editing unrelated playlist must not invalidate preview token")
        check(managed_after == managed_before,
              "2.4: editing unrelated playlist must not rewrite Managed playlist")
        b.request("cancel")

        # --- 2.5: Normal track advance trims only played head and keeps Managed aligned ---
        prev_now = st_after["now_id"]
        prev_rev = st_after["revision"]
        b.request("next")
        st_next = b.wait(lambda s: s.get("now_id") != prev_now and s.get("revision", 0) > prev_rev, timeout=15)
        time.sleep(0.2)
        managed_next = fx("items", playlist=managed_pi)["items"]
        expected_managed = [st_next["now_id"]] + [t["id"] for t in st_next["remaining"]]
        check(managed_next == expected_managed,
              f"2.5: normal advance trims played head so Managed==[now]+remaining (len={len(managed_next)})")

        # Verify manual queue priority still wins over Managed
        manual_target = st_next["remaining"][-1]["id"]
        b.request("queue_add", tracks=[manual_target])
        prev_now2 = st_next["now_id"]
        b.request("next")
        st_manual = b.wait(lambda s: s.get("now_id") == manual_target, timeout=15)
        check(st_manual["now_id"] == manual_target,
              "2.5: manual queue priority still works with diff-based rebuild")

        # --- 2.6: Preview(limit=8) + apply commits full order whose prefix matches previewed 8 tracks ---
        b.request("open")
        b.request("preview", x=0.35, y=0.7)
        st_p = b.wait(lambda s: s.get("preview") and s["preview"].get("token") and not s.get("preview_pending")
                      and abs(s["preview"]["point"]["y"] - 0.7) < 0.01, timeout=15)
        preview_ids = [t["id"] for t in st_p["preview"]["tracks"]]
        check(len(preview_ids) == min(8, st_p["remaining_count"]),
              f"2.6: preview returns first 8 tracks (got {len(preview_ids)})")
        b.request("apply", token=st_p["preview"]["token"])
        st_applied = b.wait(lambda s: s.get("preview") is None and s.get("revision", 0) > st_p["revision"], timeout=15)
        applied_ids = [t["id"] for t in st_applied["remaining"]]
        check(applied_ids[:len(preview_ids)] == preview_ids and st_applied["remaining_count"] == st_p["remaining_count"],
              "2.6: async apply commits full order whose prefix matches previewed 8 tracks")

        # --- 2.7: roundAudio requires >=2s (min(2.0, duration/4)) and queue_add(play=true) keeps queue atomic ---
        b.request("restart")
        prev_r_now = b.request("state")["now_id"]
        b.request("next")
        st_r0 = b.wait(lambda s: s.get("now_id") != prev_r_now, timeout=15)
        check(st_r0.get("round_audio") is False, "2.7: fresh round track starts with round_audio=false")
        time.sleep(0.5)
        st_r_early = b.request("state")
        check(st_r_early.get("round_audio") is False, "2.7: 0.5s playback of 12s track does NOT set round_audio")
        time.sleep(2.0)
        st_r_late = b.request("state")
        check(st_r_late.get("round_audio") is True, "2.7: >=2s playback of 12s track sets round_audio=true")

        play_now_id = st_r_late["remaining"][-1]["id"]
        keep_queued_id = st_r_late["remaining"][-2]["id"]
        b.request("queue_add", tracks=[keep_queued_id], play=False)
        b.request("queue_add", tracks=[play_now_id], play=True)
        st_qa = b.wait(lambda s: s.get("now_id") == play_now_id, timeout=15)
        check(st_qa["now_id"] == play_now_id and any(q["id"] == keep_queued_id for q in st_qa["queue"]),
              "2.7: queue_add(play=true) starts target immediately while preserving prior manual queue")

        # Cleanup
        subprocess.run([str(ROOT / "test-player/foobar2000.exe"), "/stop"], check=True)
        end = time.monotonic() + 5
        while fx("status")["playing"] and time.monotonic() < end:
            time.sleep(0.05)
        fx("cleanup")
    finally:
        subprocess.run([str(ROOT / "test-player/foobar2000.exe"), "/exit"], check=False)
        try:
            proc.wait(timeout=20)
        except subprocess.TimeoutExpired:
            proc.kill()
        if media.exists():
            shutil.rmtree(media, ignore_errors=True)


if __name__ == "__main__":
    main()
