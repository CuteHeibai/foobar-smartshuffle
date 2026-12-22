"""Run after host approval. Generated WAVs, isolated desktop and Null Output only."""
import hashlib
import json
import re
import os
import time
import uuid

from host_desktop_lyrics import Host, ROOT, isolated_player, make_wav, private_desktop, stage, write_json


def main():
    if not __debug__:
        raise RuntimeError("Tests require assertions")
    # Nested release worktrees share the same disposable executable path.
    fixture_root = ROOT
    if ROOT.parent.name == "build" and not (ROOT / "test-player").exists():
        fixture_root = ROOT.parent.parent
    build = fixture_root / "build"
    out = build / "playlist-transfer" / uuid.uuid4().hex
    out.mkdir(parents=True)
    print("Results", out, flush=True)
    files = []
    for i in range(5):
        file = out / f"Track {i}.wav"
        make_wav(file)
        files.append("file://" + str(file))

    with isolated_player(build) as player, private_desktop() as desktop:
        profile = stage(player, fixture_root / "test-player", "full")
        version = re.search(r'#define SS_VERSION "([0-9.]+)"', (ROOT / "src/version.hpp").read_text()).group(1)
        dll = profile / "user-components-x64/foo_smartshuffle/foo_smartshuffle.dll"
        print("Candidate", version, hashlib.sha256(dll.read_bytes()).hexdigest(), flush=True)
        theme = profile / "verdant"
        # Simulate modifier keys and text paste in the staged panel. Row geometry,
        # input callbacks, the actual bridge and the SDK lists stay active.
        for name in ("app.js", "data/selection_host.js", "data/playlist_edit.js"):
            script = theme / name
            data = script.read_text("utf-8-sig")
            for key in (16, 17):
                data = data.replace(f"utils.IsKeyPressed({key})", f"transferFixtureKey({key})")
            data = data.replace("utils.GetClipboardText", "transferFixtureText")
            script.write_text(data, encoding="utf-8-sig")
        with (theme / "app.js").open("a", encoding="utf-8") as stream:
            stream.write("\nvar TRANSFER_TEST=" + json.dumps(str(out)+os.sep) + ";\n")
            stream.write((ROOT / "tests/host_playlist_transfer.js").read_text("utf-8-sig"))
        host = Host(profile, "full", desktop)

        def panel(op="state", **fields):
            key = uuid.uuid4().hex
            write_json(out / "request.tmp", dict(key=key, op=op, **fields))
            os.replace(out / "request.tmp", out / "job.json")
            end = time.monotonic() + 10
            while time.monotonic() < end:
                try:
                    value = json.loads((out / (key + ".json")).read_text("utf-8-sig"))
                except (OSError, ValueError):
                    time.sleep(.03)
                    continue
                assert "error" not in value, (op, value)
                return value
            raise TimeoutError(op)

        def items(pl):
            return host.fixture("items", playlist=pl)["items"]

        def settled(left, right, active):
            for _ in range(40):
                info = panel()
                if not info["pending"]:
                    break
            assert not info["pending"] and info["active"] == active, info
            assert items(src) == left and items(dst) == right, (info, items(src), items(dst))
            state = host.request("state")
            assert state["source"] == source and state["now_id"] == a, info
            return info

        try:
            host.start()
            assert host.request("outputs")["response"]["active_output"].strip("{}").upper() == "EEEB07DE-C2C8-44C2-985C-C85856D96DA1"
            host.configure(online_lyrics=False, auto_search_eslyric=False, align_lyrics=False)
            blank = host.fixture("setup", files=[], name="Empty destination")["playlist"]
            locked = host.fixture("setup", files=files[4:], name="Locked destination")["playlist"]
            dst = host.fixture("setup", files=files[4:], name="Transfer destination")["playlist"]
            src = host.fixture("setup", files=files[:4]+[files[1]], name="Transfer source")["playlist"]
            a, b, c, d, repeat = items(src)
            assert b == repeat and len(set((a, b, c, d))) == 4
            x, = items(dst)
            host.request("playback_mode", mode="native", order=0)
            host.request("play", playlist=src, item=0)
            state = host.bridge.wait(lambda s: s["now_id"] == a, timeout=6)
            source = next(row["guid"] for row in state["playlists"] if row["index"] == src)
            assert state["source"] == source and state["component"] == version
            panel("open", pl=src)
            time.sleep(.4)
            panel("hover-copy")
            for _ in range(80):
                if panel()["menuReady"]:
                    break
            one = panel("finish-copy")
            assert one["clipboard"] == 1 and not one["cut"], one
            assert not settled([a,b,c,d,b], [x], src)["transfers"]
            print("PASS the same click point still copies after native commands load", flush=True)
            assert panel("select", items=[3, 1])["selection"] == [1, 3]
            copied = panel("track-menu", item=1, cut=False)
            assert copied["clipboard"] == 2 and not copied["cut"], copied
            cut = panel("track-menu", item=3, cut=True)
            assert cut["clipboard"] == 2 and cut["cut"], cut
            assert not panel("key", keycode=27)["clipboard"]
            assert not settled([a,b,c,d,b], [x], src)["transfers"]
            print("PASS copy and cut are ready on right click before the plugin menu reply", flush=True)
            panel("lift", item=1)
            time.sleep(.3)
            panel("drop", pl=dst, shift=False)
            settled([a,b,c,d,b], [x,b,d], src)
            print("PASS multi-select drag copies in display order", flush=True)
            panel("select", items=[4])
            panel("lift", item=4)
            time.sleep(.3)
            panel("drop", pl=dst, shift=True)
            settled([a,b,c,d], [x,b,d,b], src)
            print("PASS Shift moves only the selected occurrence", flush=True)
            panel("select", items=[2])
            assert panel("key", keycode=88)["clipboard"] == 1
            settled([a,b,c,d], [x,b,d,b], src)
            assert not panel("key", keycode=27)["clipboard"]
            settled([a,b,c,d], [x,b,d,b], src)
            print("PASS cut is deferred and Esc cancels", flush=True)
            panel("select", items=[2])
            panel("key", keycode=88)
            panel("paste-menu", pl=dst)
            assert not settled([a,b,d], [x,b,d,b,c], src)["clipboard"]
            print("PASS sidebar paste consumes one cut without navigating", flush=True)
            panel("select", items=[1])
            panel("key", keycode=67)
            panel("open", pl=dst)
            panel("key", keycode=86)
            assert settled([a,b,d], [x,b,d,b,c,b], dst)["clipboard"] == 1
            print("PASS keyboard copy and paste retain the playing track and source", flush=True)
            left, right = [a,b,d], [x,b,d,b,c,b]
            panel("open", pl=src)
            panel("lock", pl=locked)
            state = host.request("state")
            lock_info = next(row for row in state["playlists"] if row["index"] == locked)
            assert not lock_info["writable"] and not lock_info["autoplaylist"], lock_info
            count = panel()["transfers"]
            for cause in ("escape", "blur", "lost-button", "outside"):
                panel("lift", item=1)
                time.sleep(.25)
                panel("drop", pl=dst, shift=True, cancel=cause)
                assert settled(left, right, src)["transfers"] == count, cause
                print("PASS cancelled drag", cause, flush=True)
            panel("lift", item=1)
            time.sleep(.25)
            panel("drop", pl=locked, shift=False, blocked=True)
            panel("select", items=[2])
            assert panel("key", keycode=88)["cut"]
            panel("paste-menu", pl=locked, blocked=True)
            panel("open", pl=locked)
            assert panel("key", keycode=86)["cut"]
            assert settled(left, right, locked)["transfers"] == count
            assert items(locked) == [x]
            print("PASS locked destination rejects drop, menu and paste and keeps cut", flush=True)
            panel("open", pl=blank)
            assert items(blank) == []
            assert panel("edit-search")["cut"]
            assert settled(left, right, blank)["transfers"] == count and items(blank) == []
            print("PASS Ctrl+A/V, X/C and text paste never submit a track transfer in search", flush=True)
            panel("reject-paste", pl=blank)
            info = settled(left, right, blank)
            count += 1
            assert info["cut"] and info["transfers"] == count and items(blank) == []
            panel("unlock", pl=blank)
            host.request("state")
            print("PASS SDK rejection after paste submission leaves source and cut intact", flush=True)
            panel("paste-menu", pl=blank, blank=True)
            info = settled([a,b], right, blank)
            assert not info["clipboard"] and info["transfers"] == count+1
            assert items(blank) == [d] and items(locked) == [x]
            print("PASS blank area paste consumes cut after retry on an empty playlist", flush=True)
            panel("open", pl=locked)
            panel("select", items=[0])
            assert not panel("key", keycode=88)["cut"]
            panel("lift", item=0)
            time.sleep(.25)
            panel("drop", pl=dst, shift=True, blocked=True)
            assert settled([a,b], right, locked)["transfers"] == count+1
            panel("lift", item=0)
            time.sleep(.25)
            panel("drop", pl=dst, shift=False)
            assert settled([a,b], right+[x], locked)["transfers"] == count+2
            assert items(locked) == [x]
            print("PASS locked source permits copy and rejects cut/Shift-move", flush=True)
            host.fixture("remove", playlist=blank, item=0)
            assert items(blank) == []
            panel("open", pl=src)
            panel("lift", item=1)
            time.sleep(.25)
            info = panel()
            if blank not in info["visible"]:
                start = info["scroll"]
                panel("edge")
                for _ in range(30):
                    info = panel()
                    if blank in info["visible"] and not info["scroll"]:
                        break
                assert blank in info["visible"] and info["scroll"] < start, info
                print("PASS held row scrolls the sidebar to an offscreen playlist", flush=True)
            panel("drop", pl=blank, shift=False)
            settled([a,b], right+[x], src)
            assert items(blank) == [b]
            print("PASS drop on an empty playlist creates the first entry", flush=True)
            host.request("next")
            host.bridge.wait(lambda s: s["now_id"] == b and s["source"] == source, timeout=5)
            print("PASS next remains a successor of the original playlist", flush=True)
        finally:
            host.close()


if __name__ == "__main__":
    main()
