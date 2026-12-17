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
import time
import unicodedata
import uuid
import wave
import _winapi

from fixture_eslyric import stage_offline_eslyric

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from bridge import Bridge

NULL_OUTPUT = "EEEB07DE-C2C8-44C2-985C-C85856D96DA1"
MAIN_CLASSES = {
    "full": "{E7076D1C-A7BF-4f39-B771-BCBE88F2A2A8}",  # Columns UI
    "core": "{97E27FAA-C0B3-4b8e-A693-ED7881E99FC1}",  # Default UI
}
LEGACY_SETTINGS = {"favorites": False, "listening": True}
ESLYRIC_TRACKS = ("SS fixture has lyrics", "SS fixture no match", "SS fixture missing lyrics",
                  "SS fixture empty lyrics", "SS fixture blank timestamps", "SS fixture switched early",
                  "SS fixture associated lyrics")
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


@contextmanager
def isolated_player(build):
    # Windows Firewall keys its per-app decision to the executable path.
    # Exclusive creation leaves concurrent runs and crash leftovers untouched.
    if build.resolve() != build:
        raise ValueError("Expected an absolute, resolved build directory")
    player = build / "isolated-acceptance-player"
    player.mkdir()
    identity = player.stat()
    try:
        yield player
    finally:
        if player.resolve() != player or not os.path.samestat(identity, player.stat()):
            raise RuntimeError("Refusing to clean a replaced player directory")
        shutil.rmtree(player)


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


def write_embedded_flac(path, lyric=b"[re:Generated test fixture]\n" * 1000 + b"[00:00.00]Embedded first line\n"):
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
    tags=[b"LYRICS="+lyric]
    if path.stem in ("cached-upgrade","cached-preferred","cached-conflict","saved-preferred"):
        tags.extend([b"TITLE=Test",b"ARTIST=Demo",b"ALBUM=B"])
    comments = len(vendor).to_bytes(4,"little")+vendor+len(tags).to_bytes(4,"little")
    comments += b"".join(len(tag).to_bytes(4,"little")+tag for tag in tags)
    path.write_bytes(b"fLaC\x00\x00\x00\x22" + stream_info +
                     b"\x84" + len(comments).to_bytes(3, "big") + comments + frames)


def make_wav(path):
    with wave.open(str(path), "wb") as audio:
        audio.setparams((1, 2, 8000, 0, "NONE", "not compressed"))
        audio.writeframes(b"\0\0" * 8000 * 60)


def make_tracks(folder):
    folder.mkdir()
    sidecar, late = (folder / "Desktop lyrics bilingual.wav", folder / "でも....wav")
    for path in (sidecar, late):
        make_wav(path)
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
        self.ui.GetWindowTextW.argtypes = (wintypes.HWND, wintypes.LPWSTR, ctypes.c_int)
        self.ui.GetWindowTextW.restype = ctypes.c_int
        self.ui.SendMessageTimeoutW.argtypes = (wintypes.HWND, wintypes.UINT, wintypes.WPARAM,
                                              wintypes.LPARAM, wintypes.UINT, wintypes.UINT,
                                              ctypes.POINTER(ctypes.c_size_t))
        self.ui.SendMessageTimeoutW.restype = wintypes.LPARAM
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
            windows = []
            hwnd = None
            while (hwnd := self.ui.FindWindowExW(None, hwnd, None, None)):
                pid = wintypes.DWORD()
                self.ui.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
                if pid.value != self.process.pid:
                    continue
                title = ctypes.create_unicode_buffer(512)
                name = ctypes.create_unicode_buffer(256)
                self.ui.GetWindowTextW(hwnd, title, len(title))
                self.ui.GetClassNameW(hwnd, name, len(name))
                if name.value == "#32770":
                    child = None
                    while (child := self.ui.FindWindowExW(hwnd, child, "Static", None)):
                        message = ctypes.create_unicode_buffer(1024)
                        if self.ui.SendMessageTimeoutW(child, 0x000D, len(message), ctypes.addressof(message),
                                                      2, 200, ctypes.byref(ctypes.c_size_t())) and message.value:
                            windows.append(message.value)
                windows.append(f"{name.value}: {title.value}")
            raise TimeoutError(f"{self.edition} fixture host did not publish state "
                               f"(exit status: {self.process.poll()}, windows: {windows})") from error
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
          and defaults["auto_search_eslyric"] is False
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
                   "auto_search_eslyric": True,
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
    expected = {**preferences, "enabled": True, "locked": True, "x": None, "y": None,
                "experimental_lyrics": False, "online_lyrics": False, "align_lyrics": False}
    check(saved["desktop_lyrics"] == expected and saved["preference_signals"] == LEGACY_SETTINGS,
          "Settings write through to store.json while preserving existing bridge preferences")

    pid = host.process.pid
    host.close()
    state = host.start()
    check(state["pid"] != pid and all(state["desktop_lyrics"][k] == v for k, v in expected.items())
          and state["desktop_lyrics"]["visible"] is False and state["preference_signals"] == LEGACY_SETTINGS,
          "Clean restart restores desktop lyrics and legacy preferences before any playback")
    verify_null_output(host.profile / "config.sqlite")


def run_eslyric(host, folder):
    # Populate the profile cache with generated data before launching, never enable networking.
    import hashlib
    example=folder/"cached-upgrade.flac"
    identity="file://"+str(example)+"|0"
    root=host.profile/"smartshuffle"
    settings=json.loads((root/"store.json").read_text(encoding="utf-8-sig"))
    preferred=folder/"cached-preferred.flac"
    conflict=folder/"cached-conflict.flac"
    settings["lyric_choices"]={"file://"+str(p)+"|0":"cache" for p in (example,preferred,conflict)}
    settings["desktop_lyrics"]={"align_lyrics":True,"karaoke_fill":True}
    write_json(root/"store.json",settings)
    folder_cache=root/"lyric-cache-v1"
    folder_cache.mkdir()
    key=hashlib.sha256(json.dumps(["test","demo","b",16000,identity]).encode()).hexdigest()
    choices={}
    for src,quality,ms in [("amll",4,1500),("lrclib",3,2000)]:
        text=f"[00:00]<00:00>One <00:01><00:0{ms//1000}.{ms%1000:03}>Two<00:03>"
        if quality==4:text+="\n[00:00]译文"
        ident=hashlib.sha256((src+text).encode()).hexdigest()[:24]
        choices[ident]=dict(id=ident,source=src,quality=quality,version="123",lyrics=text)
    write_json(folder_cache/(key+".json"),choices)
    original=["Never too late","Time is running","Up in the sky","Hear the birds","Open doors"]
    embedded="\n".join(f"[00:{t:02d}]{s}" for t,s in zip((0,3,6,9,12),original))
    found=embedded.replace("[00:03]","[00:03.350]")
    other="\n".join(f"[00:{t:02d}]{s}" for t,s in zip((0,3,6,9,12),
        ["Flash of light","Purple river","Wake up now","Green leaves","Moving slowly"]))
    for track,docs in [(preferred,[("netease",found)]),(conflict,[("qq",other),("netease",found)])]:
        ref="file://"+str(track)+"|0"
        digest=hashlib.sha256(json.dumps(["test","demo","b",16000,ref]).encode()).hexdigest()
        pool={}
        for src,line_text in docs:
            token=hashlib.sha256((src+line_text).encode()).hexdigest()[:24]
            pool[token]=dict(id=token,source=src,quality=2,version="42",lyrics=line_text)
        write_json(folder_cache/(digest+".json"),pool)
    state = host.start()
    cfg=state["desktop_lyrics"]
    assert cfg["auto_search_eslyric"] is False
    check(not cfg["experimental_lyrics"] and cfg["align_lyrics"] and cfg["karaoke_fill"],
          "Legacy preferences survive with the experiment off")
    eslyric_prefs = host.fixture("eslyric_preferences")
    assert eslyric_prefs.get("auto_save") and eslyric_prefs.get("playback_search_disabled"), eslyric_prefs
    folder.mkdir()
    tracks = []
    for index, title in enumerate(ESLYRIC_TRACKS):
        if index in (2, 6):
            track = folder / f"{title}.flac"
            write_embedded_flac(track, b"None")
        else:
            track = folder / f"{title}.wav"
            make_wav(track)
        tracks.append(track)
    tracks[0].with_suffix(".lrc").write_text("[00:08.00]<00:08>Existing <00:09>lyrics<00:10>\n[00:08]译文\n", encoding="utf-8")
    for suffix, text in (("krc","[0,5000]<0,500,0>One<2500,500,0>Two"),
                         ("qrc","[0,5000]One(0,500)Two(2500,500)")):
        audio=folder/f"timed-{suffix}.wav"
        make_wav(audio)
        audio.with_suffix("."+suffix).write_text(text,encoding="utf-8")
        tracks.append(audio)
    speech = ROOT / "build/fixture-media/ss-ai-local-01.wav"
    if speech.is_file():
        local=folder/"timed-speech.wav"
        shutil.copyfile(speech,local)
        local.with_suffix(".lrc").write_text("[00:00]The sun is shining.\n[00:00]译文\n[00:02]Deliberate mismatch\n[00:03.75]We walk together by the river.",encoding="utf-8")
        tracks.append(local)
    for track in (folder/"saved-preferred.flac",preferred,conflict):
        write_embedded_flac(track,embedded.encode())
        tracks.append(track)
    write_embedded_flac(example,b"[00:00]One Two\n[00:02]Next")
    tracks.append(example)
    lyrics = host.profile / "lyrics"
    (lyrics / f"{tracks[3].stem}.lrc").touch()
    (lyrics / f"{tracks[4].stem}.lrc").write_text("[ar:Fixture]\n[00:00]\n[00:05]　\n", encoding="utf-8")
    playlist = host.fixture("setup", files=[f"file://{path}" for path in tracks],
                            name="Mode acceptance ESLyric")["playlist"]
    ids = host.fixture("items", playlist=playlist)["items"]
    host.request("playback_mode", mode="native", order=0)

    play_times = {}
    def play(index):
        play_times[index] = time.monotonic()
        host.request("play", playlist=playlist, item=index)
        host.bridge.wait(lambda state: state.get("now_id") == ids[index])

    def requested():
        return host.fixture("eslyric_trace")["titles"]

    def verify_saved(index, *, visible=True):
        try:
            host.wait_lyrics(visible=visible, has_lyrics=True, source="profile_lyrics")
            assert (lyrics / f"{tracks[index].stem}.lrc").is_file()
            print(f"Track {index}: play to local resolution {time.monotonic()-play_times[index]:.3f}s", flush=True)
            state = host.request("state")
            doc = host.request("lyrics_document", track_id=ids[index],
                               revision=state["lyrics_revision"])["response"]["lyrics"]
            assert doc["synced"] and doc["lines"][0]["text"] == f"Offline fixture {tracks[index].stem}"
            if visible:
                host.fixture("seek", time=0)
                host.wait_lyrics(current_line=f"Offline fixture {tracks[index].stem}")
        except AssertionError:
            print(host.fixture("eslyric_trace")["log"], flush=True)
            raise

    host.configure(enabled=True)
    play(6)
    host.wait_lyrics(has_lyrics=False, visible=False)
    (lyrics / f"{tracks[6].stem}.lrc").write_text("[00:00]Saved association fixture\n", encoding="utf-8")
    host.wait_lyrics(visible=True, has_lyrics=True, source="profile_lyrics", current_line="Saved association fixture")
    host.request("lyrics_offset",track_id=ids[6],offset_ms=250)
    host.wait_lyrics(has_lyrics=True,source="profile_lyrics")
    state=host.request("state")
    assert state["lyrics_offset_ms"]==250
    doc=host.request("lyrics_document",track_id=ids[6],revision=state["lyrics_revision"])["response"]["lyrics"]
    assert doc["lines"][0]["t"]==-0.25
    host.request("lyrics_policy",track_id=ids[6],policy="instrumental")
    host.wait_lyrics(has_lyrics=False,visible=False)
    assert host.request("state")["lyrics_instrumental"]
    host.request("lyrics_policy",track_id=ids[6],policy="auto")
    host.wait_lyrics(has_lyrics=True,visible=True,source="profile_lyrics")
    check(not requested(), "A manual association's saved LRC replaces the empty embedded tag during playback")

    play(2)
    time.sleep(2.5)
    check(not requested(), "Automatic search is off for profiles without the preference")

    play(0)
    host.configure(auto_search_eslyric=True)
    host.wait_lyrics(has_lyrics=True, current_line="")
    time.sleep(2.5)
    check(not requested(), "Existing lyrics suppress external searches before the first line")
    state=host.request("state")
    lines=host.request("lyrics_document",track_id=ids[0],revision=state["lyrics_revision"])["response"]["lyrics"]["lines"]
    check([line["text"] for line in lines]==["Existing lyrics","译文"] and all("words" not in line for line in lines)
          and state["lyrics_coverage"]["timed"]==0 and not state["lyrics_alignment"],
          "Line mode preserves enhanced LRC and translation without word timing or AI")

    play(5)
    play(1)
    host.wait_lyrics(has_lyrics=False, visible=False)
    deadline = time.monotonic() + 12
    while time.monotonic() < deadline and not requested():
        time.sleep(.1)
    check(requested() == [tracks[1].stem], "Switching immediately only searches for the current track")
    host.configure(enabled=False)
    host.configure(auto_search_eslyric=False)
    host.configure(auto_search_eslyric=True)
    time.sleep(2.5)
    check(requested() == [tracks[1].stem], "A failed match does not repeat during the same playback")

    play(2)
    verify_saved(2, visible=False)
    check(True, "An embedded None triggers ESLyric and saves the LRC with the overlay closed")
    host.configure(enabled=True)
    verify_saved(2)
    check(True, "Opening desktop lyrics displays ESLyric's saved line")

    play(3)
    verify_saved(3)
    check(requested() == [track.stem for track in tracks[1:4]],
          "An empty file triggers one search and ESLyric saves its replacement during playback")

    assert host.fixture("eslyric_disable_local_source")["source_change_queued"]
    host.fixture("eslyric_sources_apply")
    play(4)
    verify_saved(4)
    check(requested() == [track.stem for track in tracks[1:5]],
          "A timestamp-only LRC is replaced when ESLyric's Local File source is disabled")

    play(2)
    verify_saved(2)
    time.sleep(2.5)
    check(requested() == [track.stem for track in tracks[1:5]], "Replay reads the saved LRC without another search")
    host.configure(auto_search_eslyric=False,align_lyrics=False)
    play(len(tracks)-1)
    host.wait_lyrics(has_lyrics=True,source="embedded")
    state=host.request("state")
    rejected=host.bridge.request("lyrics_version",track_id=identity,revision=state["lyrics_revision"],choice="refresh")
    check(not rejected["response"]["ok"] and "实验性" in rejected["response"]["message"]
          and not state["lyrics_versions"] and not state["lyrics_search"],"Line mode ignores version cache and rejects direct refresh")
    host.configure(experimental_lyrics=True)
    host.wait_lyrics(has_lyrics=True,source="amll")
    for index,source in [(7,"sidecar_krc"),(8,"sidecar_qrc")]:
        play(index)
        host.wait_lyrics(has_lyrics=True,source=source)
        state=host.request("state")
        doc=host.request("lyrics_document",track_id=ids[index],revision=state["lyrics_revision"])["response"]["lyrics"]
        check(doc["lines"][0]["words"][1][2]==2.5,source+" reaches the bridge")
    if speech.is_file():
        host.configure(align_lyrics=True)
        play(9)
        host.fixture("pause",paused=True)
        host.wait_lyrics(has_lyrics=True,source="local_ai")
        report=host.request("state")
        check(report["lyrics_alignment"]=="partial" and report["lyrics_coverage"]=={"ai":2,"total":3,"timed":2},
              "AI reports only the lines that actually have word timing")
        state=host.request("state")
        lines=host.request("lyrics_document",track_id=ids[9],revision=state["lyrics_revision"])["response"]["lyrics"]["lines"]
        check(lines[0]["words"] and lines[1]["text"]=="译文" and "words" not in lines[2] and lines[3]["words"],
              "Bilingual partial alignment retains translation and unmatched line")
        cfg=host.configure(experimental_lyrics=False)
        host.wait_lyrics(has_lyrics=True,source="sidecar_lrc")
        state=host.request("state")
        check(cfg["align_lyrics"] and not state["lyrics_alignment"] and state["lyrics_coverage"]["timed"]==0
              and host.fixture("status")["paused"],"Disabling while paused drops AI timing but retains preferences")
        host.configure(experimental_lyrics=True)
        host.wait_lyrics(has_lyrics=True,source="local_ai")
        play(1)
        host.bridge.wait(lambda s:s.get("lyrics_alignment")=="no_voice")
        state=host.request("state")
        check(not state["lyrics_instrumental"],"Silence does not permanently mark the track instrumental")
        host.configure(align_lyrics=False)
    for idx in (len(tracks)-3,len(tracks)-2):
        play(idx)
        host.fixture("pause",paused=True)
        host.wait_lyrics(has_lyrics=True,source="netease")
        held=host.request("state")
        doc=host.request("lyrics_document",track_id=ids[idx],revision=held["lyrics_revision"])["response"]["lyrics"]
        check(held["lyrics_search"]["state"]=="cache" and not held["lyrics_choice"] and
              held["lyrics_selected"] and len(doc["lines"])==5 and doc["lines"][1]["t"]==3.35,
              "Cached search wins line-timing tie" if idx==len(tracks)-3 else
              "Local transcript disambiguates conflicting search versions")
        host.request("lyrics_version",track_id=ids[idx],revision=held["lyrics_revision"],choice="local")
        host.wait_lyrics(has_lyrics=True,source="embedded")
        check(host.request("state")["lyrics_choice"]=="local","Local-only still overrides the searched draft")
    assert ids[-1]==identity
    play(len(tracks)-1)
    host.wait_lyrics(has_lyrics=True,source="amll")
    state=host.request("state")
    assert state["lyrics_search"]["state"]=="cache" and state["lyrics_quality"]>=3
    check(state["lyrics_cached"] and len(state["lyrics_versions"])==2,"Offline upgrade replaces line timing with TTML")
    target=next(k for k,v in choices.items() if v["source"]=="lrclib")
    host.request("lyrics_version",track_id=identity,revision=state["lyrics_revision"],choice=target)
    host.wait_lyrics(has_lyrics=True,source="lrclib")
    state=host.request("state")
    doc=host.request("lyrics_document",track_id=identity,revision=state["lyrics_revision"])["response"]["lyrics"]
    check(doc["lines"][0]["words"][1][2]==2,"Manual version pin overrides auto ranking")
    cache_before=(folder_cache/(key+".json")).read_bytes()
    host.configure(experimental_lyrics=False)
    host.wait_lyrics(has_lyrics=True,source="embedded")
    state=host.request("state")
    check(not state["lyrics_choice"] and not state["lyrics_versions"] and state["lyrics_coverage"]["timed"]==0
          and (folder_cache/(key+".json")).read_bytes()==cache_before,"Disabled experiment leaves the pinned cache intact")
    host.configure(experimental_lyrics=True)
    host.wait_lyrics(has_lyrics=True,source="lrclib")
    state=host.request("state")
    check(state["lyrics_choice"]==target,"Re-enabling restores the previous pin")
    host.request("lyrics_version",track_id=identity,revision=state["lyrics_revision"],choice="local")
    host.wait_lyrics(has_lyrics=True,source="embedded")
    check(host.request("state")["lyrics_choice"]=="local","Local original can be restored")
    # Keep every provider offline. Simulate a later save over an existing line-timed file.
    tracks[0].with_suffix(".lrc").write_text("[00:08.00]Existing lyrics\n",encoding="utf-8")
    host.configure(auto_search_eslyric=False,align_lyrics=False)
    play(0)
    host.wait_lyrics(has_lyrics=True,source="sidecar_lrc")
    qq=lyrics/(tracks[0].stem+".qrcjson")
    write_json(qq,{"lyric":"[0,4000]One (0,400)Two(1700,600)"})
    host.wait_lyrics(has_lyrics=True,source="qq_qrc")
    report=host.request("state")
    check(report["lyrics_coverage"]["timed"]==1 and report["lyrics_eslyric"]=="word","QRCJSON upgrades existing sidecar")
    write_json(lyrics/(tracks[0].stem+".yrcjson"),{"yrc":{"lyric":"[0,4000](0,400,0)One (1800,600,0)Two"},
                                                  "ytlrc":{"lyric":"[00:00]Translation"}})
    host.wait_lyrics(has_lyrics=True,source="netease_yrc")
    report=host.request("state")
    doc=host.request("lyrics_document",track_id=ids[0],revision=report["lyrics_revision"])["response"]["lyrics"]
    check(doc["lines"][0]["words"][1][2]==1.8 and doc["lines"][1]["text"]=="Translation","YRCJSON timing and translation reach theme")
    host.request("lyrics_version",track_id=ids[0],revision=report["lyrics_revision"],choice="local")
    host.wait_lyrics(has_lyrics=True,source="sidecar_lrc")
    check(host.request("state")["lyrics_coverage"]["timed"]==0,"Local-only restores original after provider upgrades")
    host.configure(experimental_lyrics=False,align_lyrics=True,karaoke_fill=False)
    host.wait_lyrics(has_lyrics=True,source="sidecar_lrc")
    check(host.request("state")["lyrics_coverage"]["timed"]==0,"Line mode ignores provider sidecars and enhanced timing")
    # Ordinary line mode may adopt an already saved search without enabling
    # direct lookups or alignment. A different recording must not win by name.
    idx=len(tracks)-4
    saved_file=lyrics/"Demo - Test.lrc"
    saved_file.write_text(other,encoding="utf-8")
    trace=requested()
    host.configure(auto_search_eslyric=True)
    play(idx)
    host.fixture("pause",paused=True)
    host.wait_lyrics(has_lyrics=True,source="embedded")
    saved_file.write_text(found,encoding="utf-8")
    host.wait_lyrics(has_lyrics=True,source="profile_lyrics")
    held=host.request("state")
    doc=host.request("lyrics_document",track_id=ids[idx],revision=held["lyrics_revision"])["response"]["lyrics"]
    check(not held["lyrics_search"] and not held["lyrics_alignment"] and not held["lyrics_coverage"]["timed"] and
          len(doc["lines"])==5 and doc["lines"][1]["t"]==3.35 and trace==requested(),
          "Ordinary display accepts only a matching saved search without new requests")
    play(0)
    play(idx)
    host.wait_lyrics(has_lyrics=True,source="profile_lyrics")
    check(trace==requested(),"Verified saved line timing wins on replay")
    host.configure(auto_search_eslyric=False)
    host.close()
    cfg=host.start()["desktop_lyrics"]
    check(not cfg["experimental_lyrics"] and cfg["align_lyrics"] and not cfg["karaoke_fill"],
          "Restart preserves disabled experiment and individual preferences")


def provider_probe(build,seed):
    """Two fixed public controls. Keep the host offline and feed it actual analyzer results."""
    controls=[("晴天","周杰伦",269,"叶惠美","qq"),("十年","陈奕迅",205,"黑白灰","netease")]
    with isolated_player(build) as player,private_desktop() as desktop:
        profile=stage(player,seed,"full")
        stage_offline_eslyric(profile,seed,[])
        root=profile/"smartshuffle"
        shutil.copytree(build/"analyzer/smartshuffle-analyzer",root/"runtime/smartshuffle-analyzer")
        sample=player/"controls"
        sample.mkdir()
        tracks=[]
        for i,(title,artist,duration,album,provider) in enumerate(controls):
            path=sample/f"test-{i}.flac"
            tracks.append("file://"+str(path))
            subprocess.run([ROOT/".venv/Scripts/python.exe","-B","-c", """
import sys,json,soundfile
from pathlib import Path
from unittest.mock import patch
from analyzer import lyric_sources as ls
path,title,artist,duration,album,provider,root=sys.argv[1:]
with soundfile.SoundFile(path,'w',8000,1,subtype='PCM_16') as f:
    f.title=title
    f.artist=artist
    f.album=album
    f.buffer_write(bytes(16000*int(duration)),dtype='int16')
root=Path(root)
if provider=='qq':
    # Only the public metadata and ID verified during the catalog test.
    folder=root/'lyric-cache-v1'
    folder.mkdir(exist_ok=True)
    item={'metadata':[['musicName',[title]],['artists',[artist]],['album',[album]],['qqMusicId',['97773']]]}
    (folder/'amll-index.jsonl').write_text(json.dumps(item),encoding='utf-8')
req=dict(artist=artist,title=title,duration=int(duration),album=album,platforms=True,online=True,track_id='file://'+path+'|0')
real=ls.platform_lookup
def only_control(job,name):
    if name!=provider:return "none","",""
    return real(job,name)
with patch.object(ls,'search',return_value=[]),patch.object(ls,'fetch_amll',return_value=[]),patch.object(ls,'platform_lookup',side_effect=only_control):
    result=ls.lookup(root,req)
    print(provider,result.get('source'),result.get('report'),len(result.get('lyrics','').splitlines()),flush=True)
    assert result.get('source')==provider
""",path,title,artist,str(duration),album,provider,root],cwd=ROOT,check=True)
        store=json.loads((root/"store.json").read_bytes())
        store["lyric_choices"]={p+"|0":"cache" for p in tracks}
        write_json(root/"store.json",store)
        host=Host(profile,"full",desktop)
        try:
            host.start()
            host.fixture("eslyric_preferences")
            pl=host.fixture("setup",files=tracks,name="Direct controls")["playlist"]
            host.request("playback_mode",mode="native",order=0)
            host.configure(experimental_lyrics=True,auto_search_eslyric=False,online_lyrics=False,align_lyrics=False)
            for i,control in enumerate(controls):
                host.request("play",playlist=pl,item=i)
                report=host.bridge.wait(lambda s:s["desktop_lyrics"].get("source")==control[-1],timeout=15)
                cov=report["lyrics_coverage"]
                print(control[-1],cov,flush=True)
                assert cov["timed"]>=20 and report["lyrics_quality"]>=3
                doc=host.request("lyrics_document",track_id=report["now_id"],revision=report["lyrics_revision"])["response"]["lyrics"]
                check(any(len(row.get("words",[]))>=3 for row in doc["lines"]),"Real word timestamps in bridge: "+control[-1])
        finally:
            host.close()


def script_probe(build,seed):
    """Opt-in public controls. Only copy one provider, never the daily config or library."""
    controls=[("晴天","周杰伦"),("十年","陈奕迅")]
    for provider in ("qqmusic_ex","netease_ex","netease"):
        with isolated_player(build) as player,private_desktop() as desktop:
            profile=stage(player,seed,"full")
            stage_offline_eslyric(profile,seed,[])
            scripts=profile/"eslyric-data/scripts"
            base=seed/"profile/eslyric-data/scripts"
            for part in ("lib","parser"):
                shutil.copytree(base/part,scripts/part)
            src=(base/"searcher"/(provider+".js")).read_text(encoding="utf-8-sig")
            marker='console.log("Smart Shuffle offline fixture invoked: " + '
            # Mark only stages and response codes. No lyric text, identifiers or paths.
            src=src.replace("export function getLyrics(meta, man) {",
                'export function getLyrics(meta, man) {\n'+marker+'"start");\n'
                'if(![["晴天","周杰伦"],["十年","陈奕迅"]].some(p=>p[0]===meta.title&&p[1]===meta.artist))return;')
            src=src.replace("(err, res, body) => {","(err, res, body) => {\n"+
                            marker+'("http="+(err?"error":res.statusCode)));')
            src=src.replace("meta.duration | 0","0")
            src=src.replace("let obj = JSON.parse(body)", "let obj = JSON.parse(body);\n"+
                            marker+'("code="+obj.code+" data="+Object.keys(obj.data||{}).slice(0,6).join(",")));')
            src=src.replace("const title = procKeywords(meta.rawTitle)",marker+'("raw="+(meta.rawTitle===meta.title&&meta.rawArtist===meta.artist)));\n    const title = procKeywords(meta.rawTitle)')
            src=src.replace("man.addLyric(","{"+marker+'"candidate");} man.addLyric(')
            src=src.replace("let candicates = parseSearchResults(body)","let candicates = parseSearchResults(body);\n"+
                            marker+'("hits="+candicates.length));')
            src=src.replace("if (stageSongList.length > 0)",marker+'("hits="+stageSongList.length));\n    if (stageSongList.length > 0)')
            if provider=="qqmusic_ex":
                parser=(base/"parser/qrcjson.js").read_text(encoding="utf-8-sig")
                (scripts/"lib/probe_parser.js").write_text(parser,encoding="utf-8")
                src='import {parseLyric as ssDecodeQQ} from "probe_parser.js"\n'+src
                src+='\n'+(ROOT/"scripts/eslyric/qq_candidate.js").read_text(encoding="utf-8")
                src=src.replace('lyricMeta.lyricText = JSON.stringify(lyricObj)',"""
                lyricMeta.lyricText = JSON.stringify(lyricObj)
                const probe={lyricText:JSON.stringify(lyricObj)}
                ssDecodeQQ(probe)
                const ok=ssQQMatches(meta,probe.lyricText)
                console.log("Smart Shuffle offline fixture invoked: "+(ok?"match":"rejected"))
                if(!ok)return
                """)
                src=src.replace("queryLyricV2(meta, man, stageSongList)","return")
            (scripts/"searcher/smart_shuffle_offline.js").write_text(src,encoding="utf-8")
            folder=build/"fixture-media"/("provider-"+uuid.uuid4().hex)
            folder.mkdir(parents=True)
            paths=[]
            for title,artist in controls:
                path=folder/(title+".flac")
                # Long generated silence keeps legitimate timestamps within the host's duration guard.
                subprocess.run([ROOT/".venv/Scripts/python.exe","-B","-c",
                    "import soundfile as sf,sys; f=sf.SoundFile(sys.argv[1],'w',8000,1,subtype='PCM_16'); "
                    "f.title=sys.argv[2]; f.artist=sys.argv[3]; f.buffer_write(bytes(8000*2*420),dtype='int16'); f.close()",
                    path,title,artist],check=True)
                paths.append("file://"+str(path))
            host=Host(profile,"full",desktop)
            try:
                host.start()
                host.fixture("eslyric_preferences")
                pl=host.fixture("setup",files=paths,name="Provider check")["playlist"]
                host.request("playback_mode",mode="native",order=0)
                host.configure(experimental_lyrics=True,auto_search_eslyric=True,online_lyrics=False,align_lyrics=False)
                for i,(title,artist) in enumerate(controls):
                    before=len(host.fixture("eslyric_trace")["titles"])
                    old=set((profile/"lyrics").iterdir())
                    host.request("play",playlist=pl,item=i)
                    time.sleep(1)
                    host.fixture("pause",paused=True)
                    time.sleep(12)
                    trace=host.fixture("eslyric_trace")
                    events=trace["titles"][before:]
                    state=host.request("state")
                    saved=set((profile/"lyrics").iterdir())-old
                    import re
                    for p in saved:
                        content=p.read_bytes().decode("utf-8-sig",errors="replace").replace("\x00","")
                        print("saved",p.stem==artist+" - "+title,"words",len(re.findall(r"<\d+:\d+",content)),
                              "lines",len(re.findall(r"\[\d+:\d+",content)),"ar exact","[ar:"+artist+"]" in content,
                              "ti exact","[ti:"+title+"]" in content,flush=True)
                        print("summary",ascii(p.stem),ascii(re.findall(r"\[ti:([^\]]{1,60})\]",content)[:1]),
                              "json",content.startswith("{"),"enhanced",len(re.findall(r"\(\d+,\d+,",content)),flush=True)
                    print(provider,i,events[:28],state.get("lyrics_eslyric"),state.get("lyrics_coverage"),
                          [(p.suffix,p.stat().st_size) for p in saved],flush=True)
                    if not events:
                        print("plugin diagnostics", [line[:140] for line in trace["log"] if "error" in line.lower()][:3],flush=True)
            finally:
                host.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--edition", required=True, choices=("full", "core"))
    parser.add_argument("--stage-only", action="store_true", help="Verify staging without launching a player")
    parser.add_argument("--eslyric", action="store_true", help="Exercise ESLyric with one offline lyrics provider")
    parser.add_argument("--provider-probe",action="store_true",help="Online test with two fixed public controls")
    parser.add_argument("--script-probe",action="store_true",help="Diagnose legacy ESLyric scripts on the same public controls")
    args = parser.parse_args()
    if args.eslyric and args.edition != "full":
        parser.error("--eslyric requires the full edition")
    build = (ROOT / "build").resolve()
    assert build.parent == ROOT, "Scratch host must remain under the project's build directory"
    seed = ROOT / "test-player" if args.edition == "full" else build / "core-player"
    if args.provider_probe or args.script_probe:
        if not args.eslyric or args.stage_only:
            parser.error("--provider-probe requires --eslyric and an isolated launch")
        return script_probe(build,seed) if args.script_probe else provider_probe(build,seed)
    with isolated_player(build) as player:
        profile = stage(player, seed, args.edition)
        if args.eslyric:
            stage_offline_eslyric(profile, seed, ESLYRIC_TRACKS[2:5])
            shutil.copytree(build/"analyzer/smartshuffle-analyzer",profile/"smartshuffle/runtime/smartshuffle-analyzer")
        if args.stage_only:
            check(True, f"Staged {args.edition} portable player with Null Output")
            return
        media = (build / "fixture-media").resolve()
        assert media == build / "fixture-media", "Generated WAVs must remain in the project fixture directory"
        media.mkdir(exist_ok=True)
        fixture_dir = media / f"desktop-lyrics-{args.edition}-{uuid.uuid4().hex}"
        tracks = None if args.eslyric else make_tracks(fixture_dir)
        print(f"Generated audio fixtures: {fixture_dir}", flush=True)
        with private_desktop() as desktop:
            host = Host(profile, args.edition, desktop)
            try:
                if args.eslyric:
                    run_eslyric(host, fixture_dir)
                else:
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
