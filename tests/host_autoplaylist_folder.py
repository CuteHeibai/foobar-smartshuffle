"""Host end-to-end test for op=autoplaylist_folder (new & in-place conversion).

Runs ONLY against the disposable test-player/ copy with hidden window (wShowWindow=0),
Null Output, and generated WAV fixtures.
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


def make_wavs(folder: Path, count: int, seconds: int = 2):
    if folder.exists():
        shutil.rmtree(folder)
    folder.mkdir(parents=True, exist_ok=True)
    files = []
    for i in range(count):
        p = folder / f"ap_track_{i:02d}.wav"
        with wave.open(str(p), "wb") as audio:
            audio.setparams((1, 2, 8000, 0, "NONE", "not compressed"))
            audio.writeframes(b"\x00\x00" * 8000 * seconds)
        files.append("file://" + str(p))
    return files


def check(cond, msg):
    assert cond, msg
    print("PASS", msg, flush=True)


def main():
    folder = ROOT / "build/autoplaylist-fixture/SmartFolderTest"
    files = make_wavs(folder, 3)
    b = Bridge(PROFILE)

    startup = subprocess.STARTUPINFO()
    startup.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    startup.wShowWindow = 0
    proc = subprocess.Popen([str(ROOT / "test-player/foobar2000.exe")], startupinfo=startup)
    created_indices = []
    try:
        b.wait(lambda s: s.get("pid") == proc.pid, timeout=25)
        b.request("scan_pause", paused=True)

        # 1. Create a brand new folder Autoplaylist
        st_new = b.request("autoplaylist_folder", path=str(folder))
        resp = st_new["response"]
        check(resp["ok"] is True and resp["name"] == "SmartFolderTest",
              "autoplaylist_folder creates new playlist named after folder")
        expected_query = f'%path% HAS "{folder}\\"'
        check(resp["query"] == expected_query, f"query matches {expected_query}")
        pl_entry = next(p for p in st_new["playlists"] if p["guid"] == resp["guid"])
        check(pl_entry["autoplaylist"] is True and pl_entry["writable"] is False,
              "snapshot reports autoplaylist=true, writable=false for created smart playlist")
        created_indices.append(resp["guid"])

        # 2. Convert an existing static playlist in-place preserving GUID and name
        setup = fx("setup", files=files[:1], name="SmartShuffle acceptance")
        st_before = b.request("state")
        static_pl = next(p for p in st_before["playlists"] if p["name"] == "SmartShuffle acceptance")
        check(static_pl["autoplaylist"] is False and static_pl["writable"] is True,
              "fixture playlist starts as static writable playlist")

        st_conv = b.request("autoplaylist_folder", path=str(folder), playlist_guid=static_pl["guid"])
        conv_resp = st_conv["response"]
        check(conv_resp["guid"] == static_pl["guid"] and conv_resp["name"] == "SmartShuffle acceptance",
              "in-place conversion preserves playlist GUID and custom name")
        pl_after = next(p for p in st_conv["playlists"] if p["guid"] == static_pl["guid"])
        check(pl_after["autoplaylist"] is True and pl_after["writable"] is False,
              "converted playlist is now a native Autoplaylist")

        # 3. Re-pointing an existing Autoplaylist succeeds cleanly
        st_repoint = b.request("autoplaylist_folder", path=str(folder.parent), playlist_guid=static_pl["guid"])
        check(st_repoint["response"]["ok"] is True and st_repoint["response"]["guid"] == static_pl["guid"],
              "re-pointing an existing Autoplaylist succeeds without error")

        # Clean up created playlist via fixture cleanup (and remove SmartFolderTest)
        fx("cleanup")
        print("host_autoplaylist_folder: ALL PASSED", flush=True)
    finally:
        subprocess.run([str(ROOT / "test-player/foobar2000.exe"), "/exit"], check=False)
        try:
            proc.wait(timeout=20)
        except subprocess.TimeoutExpired:
            proc.kill()
        # Clean up test playlist artifact from test-player/profile if any
        if folder.parent.exists():
            shutil.rmtree(folder.parent, ignore_errors=True)


if __name__ == "__main__":
    main()
