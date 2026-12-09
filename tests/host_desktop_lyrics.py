"""Desktop lyrics acceptance in a fresh, hidden portable host with Null Output.

Run from the repository with ``python -B tests/host_desktop_lyrics.py --edition full``
or ``--edition core``. Both launch foobar2000.exe twice. ``--stage-only`` checks
the isolated inputs without launching anything. The seed installations are read-only.
Generated audio fixtures are retained under ``build/fixture-media``.
"""
import argparse
from contextlib import closing, contextmanager
import ctypes
from ctypes import wintypes
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
import unicodedata
import uuid
import wave
import _winapi

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from bridge import Bridge

NULL_OUTPUT = "EEEB07DE-C2C8-44C2-985C-C85856D96DA1"
MAIN_CLASSES = {
    "full": "{E7076D1C-A7BF-4f39-B771-BCBE88F2A2A8}",  # Columns UI
    "core": "{97E27FAA-C0B3-4b8e-A693-ED7881E99FC1}",  # Default UI
}
LEGACY_SETTINGS = {"favorites": False, "listening": True}
WM_CLOSE, WM_HOTKEY = 0x0010, 0x0312
WS_EX_TRANSPARENT = 0x00000020
OVERLAY_STYLES = 0x00080000 | 0x00000008 | 0x00000080 | 0x08000000


class StartupInfo(ctypes.Structure):
    _fields_ = [
        ("cb", wintypes.DWORD), ("reserved", wintypes.LPWSTR), ("desktop", wintypes.LPWSTR),
        ("title", wintypes.LPWSTR), ("x", wintypes.DWORD), ("y", wintypes.DWORD),
        ("width", wintypes.DWORD), ("height", wintypes.DWORD), ("chars_x", wintypes.DWORD),
        ("chars_y", wintypes.DWORD), ("fill", wintypes.DWORD), ("flags", wintypes.DWORD),
        ("show", wintypes.WORD), ("reserved_bytes", wintypes.WORD), ("reserved_data", ctypes.c_void_p),
        ("stdin", wintypes.HANDLE), ("stdout", wintypes.HANDLE), ("stderr", wintypes.HANDLE),
    ]


class ProcessInfo(ctypes.Structure):
    _fields_ = [("process", wintypes.HANDLE), ("thread", wintypes.HANDLE),
                ("pid", wintypes.DWORD), ("tid", wintypes.DWORD)]


@contextmanager
def private_desktop():
    """Neither foobar nor its always-on-top lyrics window shows on the user's desktop."""
    ui = ctypes.WinDLL("user32", use_last_error=True)
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    ui.GetThreadDesktop.argtypes = (wintypes.DWORD,)
    ui.GetThreadDesktop.restype = wintypes.HANDLE
    ui.CreateDesktopW.argtypes = (wintypes.LPCWSTR, wintypes.LPCWSTR, ctypes.c_void_p,
                                  wintypes.DWORD, wintypes.DWORD, ctypes.c_void_p)
    ui.CreateDesktopW.restype = wintypes.HANDLE
    ui.SetThreadDesktop.argtypes = ui.CloseDesktop.argtypes = (wintypes.HANDLE,)
    previous = ui.GetThreadDesktop(kernel.GetCurrentThreadId())
    if not previous:
        raise ctypes.WinError(ctypes.get_last_error())
    name = f"SmartShuffleLyricsTest-{uuid.uuid4().hex}"
    rights = 0x0001 | 0x0002 | 0x0040 | 0x0080  # read objects, create windows, enumerate, write objects
    desktop = ui.CreateDesktopW(name, None, None, 0, rights, None)
    if not desktop:
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        if not ui.SetThreadDesktop(desktop):
            raise ctypes.WinError(ctypes.get_last_error())
        try:
            yield name
        finally:
            if not ui.SetThreadDesktop(previous):
                raise ctypes.WinError(ctypes.get_last_error())
    finally:
        ui.CloseDesktop(desktop)


class PrivateDesktopProcess:
    def __init__(self, player, desktop):
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        create = kernel.CreateProcessW
        create.argtypes = (wintypes.LPCWSTR, wintypes.LPWSTR, ctypes.c_void_p, ctypes.c_void_p, wintypes.BOOL,
                           wintypes.DWORD, ctypes.c_void_p, wintypes.LPCWSTR,
                           ctypes.POINTER(StartupInfo), ctypes.POINTER(ProcessInfo))
        create.restype = wintypes.BOOL
        startup = StartupInfo(cb=ctypes.sizeof(StartupInfo), desktop=desktop,
                              flags=subprocess.STARTF_USESHOWWINDOW, show=subprocess.SW_HIDE)
        info = ProcessInfo()
        if not create(str(player / "foobar2000.exe"), None, None, None, False,
                      subprocess.DETACHED_PROCESS, None, str(player), ctypes.byref(startup), ctypes.byref(info)):
            raise ctypes.WinError(ctypes.get_last_error())
        _winapi.CloseHandle(info.thread)
        self.handle, self.pid = info.process, info.pid

    def poll(self):
        if _winapi.WaitForSingleObject(self.handle, 0) == _winapi.WAIT_TIMEOUT:
            return None
        return _winapi.GetExitCodeProcess(self.handle)

    def wait(self, timeout):
        if _winapi.WaitForSingleObject(self.handle, round(timeout * 1000)) == _winapi.WAIT_TIMEOUT:
            raise subprocess.TimeoutExpired("isolated foobar2000.exe", timeout)
        return _winapi.GetExitCodeProcess(self.handle)

    def kill(self):
        _winapi.TerminateProcess(self.handle, 1)

    def release(self):
        _winapi.CloseHandle(self.handle)


def check(value, description):
    assert value, description
    print("PASS", description, flush=True)


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")


def verify_null_output(path):
    with closing(sqlite3.connect(f"{path.as_uri()}?mode=ro", uri=True)) as db:
        row = db.execute("SELECT value FROM configStrings WHERE name='core.output.mode'").fetchone()
    assert row and row[0].strip("{}").upper() == NULL_OUTPUT, "Fixture host requires Null Output"


def stage(player, seed, edition):
    assert (seed / "portable_mode_enabled").is_file(), "Expected a portable test-player seed"
    profile = player / "profile"
    store = profile / "smartshuffle"
    store.mkdir(parents=True)
    (profile / "lyrics").mkdir()

    for path in [seed / "foobar2000.exe", *seed.glob("*.dll")]:
        shutil.copyfile(path, player / path.name)
    (player / "portable_mode_enabled").touch()
    for name in ("components", "runtime"):
        shutil.copytree(seed / name, player / name)

    config = profile / "config.sqlite"
    shutil.copyfile(seed / "profile/config.sqlite", config)
    verify_null_output(config)
    write_json(store / "installation.json", {"edition": edition})
    write_json(store / "updates.json", {"automatic": False})
    write_json(store / "store.json", {"version": 1, "enabled": True, "scanPaused": True,
                                      "preference_signals": LEGACY_SETTINGS,
                                      "global_hotkeys": {"enabled": False, "bindings": {}}})
    user_components = profile / "user-components-x64"
    for component in ("foo_smartshuffle", "foo_ssfixture"):
        destination = user_components / component
        destination.mkdir(parents=True)
        dll = f"{component}.dll"
        shutil.copyfile(ROOT / "build" / dll, destination / dll)

    if edition == "full":
        shutil.copytree(ROOT / "theme/verdant", profile / "verdant")
        configuration = profile / "configuration"
        configuration.mkdir()
        for component in ("foo_ui_columns", "foo_uie_jsplitter", "foo_ui_wizard"):
            shutil.copytree(seed / "profile/user-components-x64" / component, user_components / component)
            shutil.copyfile(seed / "profile/configuration" / f"{component}.dll.cfg",
                            configuration / f"{component}.dll.cfg")
    return profile


def write_embedded_flac(path):
    # Sixteen one-second FLAC frames of generated silence (8 kHz, mono, 16 bit).
    frames = bytes.fromhex(
        "fff87408001f3fbc00000079f8 fff87408011f3fd7000000e4f9"
        " fff87408021f3f6a000000c3ff fff87408031f3f010000005efe"
        " fff87408041f3f17000000e18b fff87408051f3f7c0000007c8a"
        " fff87408061f3fc10000005b8c fff87408071f3faa000000c68d"
        " fff87408081f3fed000000a563 fff87408091f3f860000003862"
        " fff874080a1f3f3b0000001f64 fff874080b1f3f500000008265"
        " fff874080c1f3f460000003d10 fff874080d1f3f2d000000a011"
        " fff874080e1f3f900000008717 fff874080f1f3ffb0000001a16")
    stream_info = bytes.fromhex("1f401f4000000d00000d01f400f00001f40000000000000000000000000000000000")
    vendor = b"Smart Shuffle test fixture"
    tag = b"LYRICS=" + b"[re:Generated test fixture]\n" * 1000 + b"[00:00.00]Embedded first line\n"
    comments = len(vendor).to_bytes(4, "little") + vendor + (1).to_bytes(4, "little") + len(tag).to_bytes(4, "little") + tag
    path.write_bytes(b"fLaC\x00\x00\x00\x22" + stream_info +
                     b"\x84" + len(comments).to_bytes(3, "big") + comments + frames)


def make_tracks(folder):
    folder.mkdir()
    sidecar, late = (folder / "Desktop lyrics bilingual.wav", folder / "でも.wav")
    for path in (sidecar, late):
        with wave.open(str(path), "wb") as audio:
            audio.setparams((1, 2, 8000, 0, "NONE", "not compressed"))
            audio.writeframes(b"\0\0" * 8000 * 60)
    sidecar.with_suffix(".lrc").write_text(
        "[00:00.00]First line\n[00:00.00]第一句\n"
        "[00:12.00]<00:12.00>Second <00:13.00>line\n[00:12.00]第二句\n"
        "[00:24.00]Third line\n", encoding="utf-8-sig")
    sidecar.with_suffix(".txt").write_text("Lower priority sidecar", encoding="utf-8")
    embedded = folder / "Desktop lyrics embedded.flac"
    write_embedded_flac(embedded)
    return [sidecar, embedded, late]


class Host:
    def __init__(self, profile, edition, desktop):
        self.profile = profile
        self.edition = edition
        self.desktop = desktop
        self.bridge = Bridge(profile)
        self.process = None

        self.ui = ctypes.WinDLL("user32", use_last_error=True)
        self.ui.FindWindowExW.argtypes = (wintypes.HWND, wintypes.HWND, wintypes.LPCWSTR, wintypes.LPCWSTR)
        self.ui.FindWindowExW.restype = wintypes.HWND
        self.ui.GetWindowThreadProcessId.argtypes = (wintypes.HWND, ctypes.POINTER(wintypes.DWORD))
        self.ui.GetWindowThreadProcessId.restype = wintypes.DWORD
        self.ui.GetClassNameW.argtypes = (wintypes.HWND, wintypes.LPWSTR, ctypes.c_int)
        self.ui.GetClassNameW.restype = ctypes.c_int
        self.ui.IsWindowVisible.argtypes = (wintypes.HWND,)
        self.ui.IsWindowVisible.restype = wintypes.BOOL
        self.ui.GetWindowLongW.argtypes = (wintypes.HWND, ctypes.c_int)
        self.ui.GetWindowLongW.restype = wintypes.LONG
        self.ui.PostMessageW.argtypes = (wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM)
        self.ui.PostMessageW.restype = wintypes.BOOL

    def window(self, *, prefix="", class_name=None, message_only=False):
        hwnd = None
        parent = wintypes.HWND(-3) if message_only else None  # HWND_MESSAGE
        while True:
            hwnd = self.ui.FindWindowExW(parent, hwnd, class_name, None)
            if not hwnd:
                return None
            pid = wintypes.DWORD()
            self.ui.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
            if pid.value == self.process.pid:
                name = ctypes.create_unicode_buffer(256)
                if self.ui.GetClassNameW(hwnd, name, len(name)) and name.value.startswith(prefix):
                    return hwnd

    def start(self):
        self.process = PrivateDesktopProcess(self.profile.parent, self.desktop)

        try:
            state = self.bridge.wait(lambda s: s.get("pid") == self.process.pid, timeout=25)
        except TimeoutError as error:
            raise TimeoutError(f"{self.edition} fixture host did not publish state (exit status: {self.process.poll()})") from error
        hwnd = self.window(class_name=MAIN_CLASSES[self.edition])
        assert hwnd, f"Expected {self.edition} main window on the isolated desktop"
        return state

    def close(self):
        if self.process is None:
            return
        process = self.process
        try:
            status = process.poll()
            if status is not None:
                assert status == 0, f"Fixture host exited with code {status}"
                return
            hwnd = self.window(class_name=MAIN_CLASSES[self.edition])
            assert hwnd and self.ui.PostMessageW(hwnd, WM_CLOSE, 0, 0), "Could not close the fixture main window"
            assert process.wait(timeout=12) == 0, "Fixture host did not exit cleanly"
        finally:
            try:
                if process.poll() is None:
                    process.kill()
                    process.wait(timeout=5)
            finally:
                process.release()
                self.process = None

    def fixture(self, op, **fields):
        request_id = uuid.uuid4().hex
        request = self.profile / "fixture-request.json"
        temporary = request.with_suffix(".tmp")
        write_json(temporary, {"id": request_id, "op": op, **fields})
        os.replace(temporary, request)
        until = time.monotonic() + 10
        try:
            while time.monotonic() < until:
                try:
                    reply = json.loads((self.profile / "fixture-response.json").read_text(encoding="utf-8"))
                except (OSError, ValueError):
                    time.sleep(.04)
                    continue
                if reply.get("id") == request_id:
                    assert reply.get("ok"), reply
                    return reply
                time.sleep(.04)
            raise TimeoutError(f"Fixture command timed out: {op}")
        finally:
            request.unlink(missing_ok=True)

    def request(self, op, **fields):
        result = self.bridge.request(op, **fields)
        assert result["response"]["ok"], result["response"]
        return result

    def configure(self, **fields):
        return self.request("desktop_lyrics", **fields)["response"]["desktop_lyrics"]

    def wait_lyrics(self, **expected):
        try:
            return self.bridge.wait(lambda s: all(s["desktop_lyrics"].get(k) == v for k, v in expected.items()))
        except TimeoutError as error:
            raise AssertionError(f"Expected {expected}, got {self.bridge.state().get('desktop_lyrics')}") from error

    def wait_paused(self, paused):
        deadline = time.monotonic() + 3
        while time.monotonic() < deadline:
            state = self.fixture("status")
            if state["playing"] and state["paused"] == paused:
                return state
        raise AssertionError(f"SDK playback never reached paused={paused}: {state}")

    def verify_overlay(self, *, visible, locked=False):
        hwnd = self.window(prefix="SmartShuffleDesktopLyrics_")
        if not visible:
            assert not hwnd or not self.ui.IsWindowVisible(hwnd), "Lyrics overlay is still visible"
            return
        assert hwnd and self.ui.IsWindowVisible(hwnd), "Lyrics overlay is not visible"
        styles = self.ui.GetWindowLongW(hwnd, -20)  # GWL_EXSTYLE
        assert styles & OVERLAY_STYLES == OVERLAY_STYLES, f"Unexpected lyric window styles: 0x{styles:x}"
        assert bool(styles & WS_EX_TRANSPARENT) == locked, "Native click-through style does not match the lock"


def run(host, tracks):
    state = host.start()
    check(state["version"] == 1 and state["edition"] == host.edition, f"Bridge v1 reports the {host.edition} edition")
    if host.edition == "full":
        check(host.bridge.wait(lambda s: bool(s.get("theme", {}).get("version"))), "Verdant connects in the full host")
    defaults = state["desktop_lyrics"]
    check(defaults["enabled"] is False and defaults["locked"] is False and defaults["visible"] is False
          and defaults["mode"] == "bilingual" and defaults["color_preset"] == "apple_blue"
          and state["preference_signals"] == LEGACY_SETTINGS, "Legacy store keeps settings and applies desktop lyrics defaults")

    playlist = host.fixture("setup", files=["file://" + str(p) for p in tracks],
                            name="Mode acceptance desktop lyrics")["playlist"]
    ids = host.fixture("items", playlist=playlist)["items"]
    host.request("playback_mode", mode="native", order=0)
    host.request("play", playlist=playlist, item=0)
    host.bridge.wait(lambda s: s.get("now_id") == ids[0])
    host.wait_lyrics(enabled=False, visible=False)
    host.verify_overlay(visible=False)
    check(host.configure(enabled=True)["enabled"] is True, "Desktop lyrics bridge command enables lyrics during playback")
    host.wait_lyrics(visible=True, has_lyrics=True, source="sidecar_lrc", current_line="First line", translation_line="第一句")
    host.verify_overlay(visible=True)
    print("PASS Playback resolves bilingual LRC ahead of same-stem TXT and shows a non-activating layered overlay", flush=True)

    host.fixture("seek", time=13.0)
    host.wait_lyrics(current_line="Second line", translation_line="第二句")
    host.fixture("pause", paused=True)
    host.wait_paused(True)
    host.wait_lyrics(visible=True, current_line="Second line", translation_line="第二句")
    host.fixture("seek", time=11.75)
    host.wait_lyrics(current_line="First line", translation_line="第一句")
    time.sleep(.5)
    check(host.fixture("status")["paused"], "Seeking while paused refreshes both lyrics without resuming playback")
    check(host.bridge.state()["desktop_lyrics"]["current_line"] == "First line",
          "The overlay stays on the seeked line while paused near the next timestamp")
    host.fixture("pause", paused=False)
    check(host.wait_paused(False)["playing"], "SDK playback resumes after paused seek")
    host.wait_lyrics(current_line="Second line", translation_line="第二句")

    profile_lyrics = host.profile / "lyrics"
    (profile_lyrics / (tracks[1].stem + ".lrc")).write_text("[00:00.00]Lower priority profile lyrics\n", encoding="utf-8")
    host.request("play", playlist=playlist, item=1)
    host.bridge.wait(lambda s: s.get("now_id") == ids[1])
    host.wait_lyrics(visible=True, has_lyrics=True, source="embedded", current_line="Embedded first line")
    check(True, "Embedded FLAC lyrics take precedence over an available profile LRC")

    host.request("play", playlist=playlist, item=2)
    host.bridge.wait(lambda s: s.get("now_id") == ids[2] and s["desktop_lyrics"]["has_lyrics"] is False)
    host.wait_lyrics(visible=False, current_line="", translation_line="")
    host.verify_overlay(visible=False)
    late = profile_lyrics / (unicodedata.normalize("NFD", tracks[2].stem) + ".lrc")
    pending = late.with_suffix(".tmp")
    pending.write_text("[00:00.00]Late profile lyrics\n", encoding="utf-8")
    os.replace(pending, late)
    host.wait_lyrics(visible=True, has_lyrics=True, source="profile_lyrics", current_line="Late profile lyrics")
    check(host.fixture("status")["playing"], "Track switch clears stale lyrics and a late NFD profile LRC loads during playback")
    with late.open("a", encoding="utf-8") as completed:
        completed.write("[00:16.00]Appended profile lyrics\n")
    host.fixture("seek", time=17.0)
    host.wait_lyrics(visible=True, source="profile_lyrics", current_line="Appended profile lyrics")
    check(True, "A later write to the loaded profile lyrics refreshes the active timestamp")

    clamped = {"font_size": 56, "width": 420, "opacity": 1.0, "offset_ms": -10000}
    result = host.configure(font_size=100, width=100, opacity=2, offset_ms=-20000)
    check(all(result[k] == v for k, v in clamped.items()), "Desktop lyrics bridge clamps numeric preferences")
    invalid = host.bridge.request("desktop_lyrics", enabled=False, font_bold="false")
    check(invalid["response"]["ok"] is False and invalid["desktop_lyrics"]["enabled"] is True,
          "Invalid bridge settings are rejected without applying valid fields from the same patch")
    preferences = {"mode": "single", "font_size": 35, "font_bold": False, "color_preset": "mint",
                   "karaoke_fill": False, "opacity": .88, "offset_ms": 500, "width": 830}
    result = host.configure(**preferences)
    check(all(result[k] == v for k, v in preferences.items()), "Incremental bridge reply returns the applied preferences")

    # Post only to the test component's own PID-specific message window. No key synthesis.
    actions = {"desktop_lyrics_toggle": "Ctrl+Alt+Shift+F9", "desktop_lyrics_lock": "Ctrl+Alt+Shift+F10"}
    keys = host.request("global_hotkeys", enabled=True, bindings=actions)["response"]["global_hotkeys"]["actions"]
    assert {row["id"] for row in keys if row["registered"]} == set(actions), keys
    hwnd = host.window(prefix=f"SmartShuffleGlobalHotkeys_{host.process.pid}_", message_only=True)
    assert hwnd, "Fixture hotkey message window did not register"
    for identifier, action, settings in ((2, "desktop_lyrics_lock", {"locked": True, "visible": True}),
                                         (1, "desktop_lyrics_toggle", {"enabled": False, "visible": False}),
                                         (1, "desktop_lyrics_toggle", {"enabled": True, "visible": True}),
                                         (2, "desktop_lyrics_lock", {"locked": False, "visible": True})):
        assert host.ui.PostMessageW(hwnd, WM_HOTKEY, identifier, 0), "Could not post fixture hotkey"
        state = host.wait_lyrics(**settings)
        assert state["hotkey_notice"]["action"] == action, state["hotkey_notice"]
        host.verify_overlay(visible=settings["visible"], locked=state["desktop_lyrics"]["locked"])
    host.request("global_hotkeys", enabled=False)
    check(True, "Native hotkeys toggle visibility and click-through without OS keyboard input")

    host.fixture("seek", time=59.5)
    host.wait_lyrics(enabled=True, visible=False, has_lyrics=False, current_line="")
    host.verify_overlay(visible=False)
    check(not host.fixture("status")["playing"], "Natural EOF stops playback and hides the lyrics overlay")
    host.configure(locked=True, reset_position=True)
    saved = json.loads((host.profile / "smartshuffle/store.json").read_text(encoding="utf-8-sig"))
    expected = {**preferences, "enabled": True, "locked": True, "x": None, "y": None}
    check(saved["desktop_lyrics"] == expected and saved["preference_signals"] == LEGACY_SETTINGS,
          "Settings write through to store.json while preserving existing bridge preferences")

    pid = host.process.pid
    host.close()
    state = host.start()
    check(state["pid"] != pid and all(state["desktop_lyrics"][k] == v for k, v in expected.items())
          and state["desktop_lyrics"]["visible"] is False and state["preference_signals"] == LEGACY_SETTINGS,
          "Clean restart restores desktop lyrics and legacy preferences before any playback")
    verify_null_output(host.profile / "config.sqlite")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--edition", required=True, choices=("full", "core"))
    parser.add_argument("--stage-only", action="store_true", help="Verify staging without launching a player")
    args = parser.parse_args()
    build = (ROOT / "build").resolve()
    assert build.parent == ROOT, "Scratch host must remain under the project's build directory"
    seed = ROOT / "test-player" if args.edition == "full" else build / "core-player"
    with tempfile.TemporaryDirectory(prefix=f"desktop-lyrics-host-{args.edition}-", dir=build) as scratch:
        player = Path(scratch)
        profile = stage(player, seed, args.edition)
        if args.stage_only:
            check(True, f"Staged {args.edition} portable player with Null Output")
            return
        media = (build / "fixture-media").resolve()
        assert media == build / "fixture-media", "Generated WAVs must remain in the project fixture directory"
        media.mkdir(exist_ok=True)
        fixture_dir = media / f"desktop-lyrics-{args.edition}-{uuid.uuid4().hex}"
        tracks = make_tracks(fixture_dir)
        print(f"Generated audio fixtures: {fixture_dir}", flush=True)
        with private_desktop() as desktop:
            host = Host(profile, args.edition, desktop)
            try:
                run(host, tracks)
            except BaseException:
                try:
                    host.close()
                except (AssertionError, subprocess.SubprocessError) as error:
                    print(f"Fixture shutdown failed: {error}", file=sys.stderr, flush=True)
                raise
            else:
                host.close()
    print(f"host_desktop_lyrics ({args.edition}): ALL PASSED", flush=True)


if __name__ == "__main__":
    main()
