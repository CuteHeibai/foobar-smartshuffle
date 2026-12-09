"""Host end-to-end test for native Win32 global hotkeys (bridge v1 + WM_HOTKEY + persistence).

Runs ONLY against the disposable test-player/ copy with hidden window (wShowWindow=0),
Null Output, and generated WAV fixtures. Never sends OS-wide keystrokes or steals focus.
"""
import ctypes
from ctypes import wintypes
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

user32 = ctypes.windll.user32
HWND_MESSAGE = wintypes.HWND(-3)
WM_HOTKEY = 0x0312


def find_hotkey_window(pid: int) -> int:
    class_prefix = f"SmartShuffleGlobalHotkeys_{pid}_"
    hwnd = 0
    buf = ctypes.create_unicode_buffer(256)
    while True:
        hwnd = user32.FindWindowExW(HWND_MESSAGE, wintypes.HWND(hwnd), None, None)
        if not hwnd:
            return 0
        out_pid = wintypes.DWORD(0)
        user32.GetWindowThreadProcessId(wintypes.HWND(hwnd), ctypes.byref(out_pid))
        if out_pid.value == pid:
            n = user32.GetClassNameW(wintypes.HWND(hwnd), buf, 256)
            if n and buf.value.startswith(class_prefix):
                return int(hwnd)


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


def make_wavs(folder: Path, count: int, seconds: int = 8):
    if folder.exists():
        shutil.rmtree(folder)
    folder.mkdir(parents=True, exist_ok=True)
    files = []
    for i in range(count):
        p = folder / f"hk_track_{i:02d}.wav"
        with wave.open(str(p), "wb") as audio:
            audio.setparams((1, 2, 8000, 0, "NONE", "not compressed"))
            audio.writeframes(b"\x00\x00" * 8000 * seconds)
        files.append("file://" + str(p))
    return files


def launch_hidden():
    startup = subprocess.STARTUPINFO()
    startup.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    startup.wShowWindow = 0
    return subprocess.Popen([str(ROOT / "test-player/foobar2000.exe")], startupinfo=startup)


def stop_host(proc, b: Bridge, cleanup_playlists: bool = False):
    try:
        subprocess.run([str(ROOT / "test-player/foobar2000.exe"), "/stop"], check=False)
        if cleanup_playlists:
            try:
                fx("cleanup", timeout=8)
            except Exception:
                pass
        subprocess.run([str(ROOT / "test-player/foobar2000.exe"), "/exit"], check=False)
    except Exception:
        pass
    try:
        proc.wait(timeout=20)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait(timeout=5)


def check(cond, msg):
    assert cond, msg
    print("PASS", msg, flush=True)


def main():
    media = ROOT / "build/hotkey-host-fixtures"
    files = make_wavs(media, 4, seconds=8)
    b = Bridge(PROFILE)
    store_path = PROFILE / "smartshuffle/store.json"
    orig_store = store_path.read_bytes() if store_path.exists() else None
    orig_personal_enabled = None

    proc = launch_hidden()
    try:
        st = b.wait(lambda s: s.get("pid") == proc.pid, timeout=25)
        b.request("scan_pause", paused=True)
        orig_personal_enabled = bool(st.get("personal", {}).get("enabled", False))

        # 1. Snapshot exposes global_hotkeys with enabled=true and actions
        gh = st.get("global_hotkeys")
        expected_actions = ["favorite", "later", "play_pause", "next", "previous", "shuffle_strategy",
                            "desktop_lyrics_toggle", "desktop_lyrics_lock"]
        check(isinstance(gh, dict) and isinstance(gh.get("actions"), list)
              and [row["id"] for row in gh["actions"]] == expected_actions,
              "snapshot preserves the original global hotkey order and appends both desktop lyrics actions")

        # 2. Reset restores default favorite=Ctrl+Alt+L
        st_reset = b.request("global_hotkeys", reset=True)
        gh_reset = st_reset["response"]["global_hotkeys"]
        check(gh_reset["enabled"] is True and gh_reset["bindings"]["favorite"] == "Ctrl+Alt+L",
              "global_hotkeys reset restores default Ctrl+Alt+L")
        check(all(gh_reset["bindings"][action] == "" for action in expected_actions[-2:]),
              "desktop lyrics hotkeys have no default bindings")

        # 3. Rebind favorite to obscure combo (Ctrl+Alt+Shift+F11) -> registered=true & persisted
        st_rebind = b.request("global_hotkeys", action="favorite", key="Ctrl+Alt+Shift+F11")
        gh_rebind = st_rebind["response"]["global_hotkeys"]
        fav_row = next(a for a in gh_rebind["actions"] if a["id"] == "favorite")
        check(fav_row["key"] == "Ctrl+Alt+Shift+F11" and fav_row["registered"] is True and fav_row["error"] == "",
              "rebind favorite to Ctrl+Alt+Shift+F11 succeeds with Win32 RegisterHotKey")

        # 4. Reject invalid bare key without losing existing binding
        try:
            st_bad = b.request("global_hotkeys", action="favorite", key="L")
            check(st_bad["response"].get("ok") is False, "invalid bare key L returns ok=false")
        except RuntimeError:
            check(True, "invalid bare key L rejected cleanly")
        st_after_bad = b.request("state")
        check(st_after_bad["global_hotkeys"]["bindings"]["favorite"] == "Ctrl+Alt+Shift+F11",
              "failed rebind preserves previous binding")

        # 5. Play a fixture WAV and test live WM_HOTKEY dispatch on hidden message window
        setup = fx("setup", files=files, name="SmartShuffle hotkey test")
        b.request("play", playlist=setup["playlist"], item=0)
        st_play = b.wait(lambda s: bool(s.get("now_id")), timeout=15)

        hwnd = find_hotkey_window(proc.pid)
        check(hwnd != 0, f"found hidden SmartShuffleGlobalHotkeys message window (0x{hwnd:x})")

        # 5a. With personal disabled, WM_HOTKEY emits error hotkey_notice instead of silently failing
        b.request("personal_config", enabled=False)
        st_dis = b.wait(lambda s: s.get("personal", {}).get("enabled") is False, timeout=10)
        prev_seq = (st_dis.get("hotkey_notice") or {}).get("seq", 0)
        user32.PostMessageW(wintypes.HWND(hwnd), WM_HOTKEY, 1, 0)
        st_err = b.wait(lambda s: (s.get("hotkey_notice") or {}).get("seq", 0) > prev_seq, timeout=10)
        check(st_err["hotkey_notice"]["level"] == "error" and "设置" in st_err["hotkey_notice"]["message"],
              "WM_HOTKEY with personal disabled emits helpful error hotkey_notice")

        # 5b. Enable personal -> WM_HOTKEY toggles favorite ON then OFF
        b.request("personal_config", enabled=True)
        b.wait(lambda s: s.get("personal", {}).get("enabled") is True, timeout=10)
        prev_seq = st_err["hotkey_notice"]["seq"]
        start_fav = bool(b.request("state")["personal"]["now_favorite"])
        user32.PostMessageW(wintypes.HWND(hwnd), WM_HOTKEY, 1, 0)
        st_fav1 = b.wait(lambda s: (s.get("hotkey_notice") or {}).get("seq", 0) > prev_seq, timeout=10)
        check(bool(st_fav1["personal"]["now_favorite"]) == (not start_fav),
              "first WM_HOTKEY toggles current track favorite in background")
        expected_msg1 = "已收藏" if not start_fav else "已取消收藏"
        check(st_fav1["hotkey_notice"]["message"] == expected_msg1,
              f"first WM_HOTKEY emits hotkey_notice '{expected_msg1}'")

        prev_seq2 = st_fav1["hotkey_notice"]["seq"]
        user32.PostMessageW(wintypes.HWND(hwnd), WM_HOTKEY, 1, 0)
        st_fav2 = b.wait(lambda s: (s.get("hotkey_notice") or {}).get("seq", 0) > prev_seq2, timeout=10)
        check(bool(st_fav2["personal"]["now_favorite"]) == start_fav,
              "second WM_HOTKEY toggles favorite back to initial state")

        # 6. Restart test-player and verify custom binding persisted in store.json
        stop_host(proc, b)
        proc = launch_hidden()
        st_restarted = b.wait(lambda s: s.get("pid") == proc.pid, timeout=25)
        check(st_restarted["global_hotkeys"]["bindings"]["favorite"] == "Ctrl+Alt+Shift+F11",
              "custom global_hotkeys binding survives restart via store.json")

        # Restore defaults before clean exit
        b.request("global_hotkeys", reset=True)
        if orig_personal_enabled is not None:
            b.request("personal_config", enabled=orig_personal_enabled)
        stop_host(proc, b, cleanup_playlists=True)
        proc = None
        print("host_global_hotkeys: ALL PASSED", flush=True)
    finally:
        if proc is not None and proc.poll() is None:
            stop_host(proc, b)
        if orig_store is not None:
            store_path.write_bytes(orig_store)
        if media.exists():
            shutil.rmtree(media, ignore_errors=True)


if __name__ == "__main__":
    main()
