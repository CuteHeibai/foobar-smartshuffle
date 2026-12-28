"""After launch approval only. Disposable desktop, generated WAV, Null Output, offline."""
import hashlib
import json
import os
import time
import uuid

from host_desktop_lyrics import Host, NULL_OUTPUT, ROOT, isolated_player, make_wav, private_desktop, stage, write_json


def main():
    if not __debug__:
        raise RuntimeError("Tests require assertions")
    fixture_root = ROOT
    if ROOT.parent.name == "build" and not (ROOT / "test-player").exists():
        fixture_root = ROOT.parent.parent
    build = fixture_root / "build"
    out = build / "menu-recovery" / uuid.uuid4().hex
    out.mkdir(parents=True)
    print("Results", out, flush=True)
    track = out / "Test.wav"
    make_wav(track)
    with isolated_player(build) as player, private_desktop() as desktop:
        profile = stage(player, fixture_root / "test-player", "full")
        dll = profile / "user-components-x64/foo_smartshuffle/foo_smartshuffle.dll"
        print("Candidate", hashlib.sha256(dll.read_bytes()).hexdigest(), flush=True)
        theme = profile / "verdant"
        script = theme / "data/smartshuffle.js"
        data = script.read_text("utf-8-sig")
        target = "utils.WriteTextFile(SS_ROOT+'request.json'"
        assert data.count(target) == 1
        script.write_text(data.replace(target, "menuProbeWrite(SS_ROOT+'request.json'"), encoding="utf-8-sig")
        with (theme / "app.js").open("a", encoding="utf-8") as stream:
            stream.write("\nvar MENU_TEST=" + json.dumps(str(out) + os.sep) + ";\n")
            stream.write((ROOT / "tests/host_menu_recovery.js").read_text("utf-8-sig"))
        host = Host(profile, "full", desktop)

        def panel(op="state", *, allow_wait=False, **fields):
            key = uuid.uuid4().hex
            write_json(out / "request.tmp", dict(key=key, op=op, **fields))
            os.replace(out / "request.tmp", out / "job.json")
            deadline = time.monotonic() + 6
            while time.monotonic() < deadline:
                try:
                    value = json.loads((out / (key + ".json")).read_text("utf-8-sig"))
                except (OSError, ValueError):
                    time.sleep(.015)
                    continue
                assert "error" not in value, (op, value)
                if allow_wait:
                    for message in (value["errorText"], value["toast"]):
                        assert not message or "播放或暂停" in message, value
                else:
                    assert not value["errorText"] and "组件尚未" not in (value["toast"] or ""), value
                return value
            raise TimeoutError(op)

        def result(expect=True):
            deadline = time.monotonic() + 6
            while time.monotonic() < deadline:
                info = panel()
                if not info["waiting"]:
                    assert info["open"] and not info["timer"] and bool(info["token"]) == expect, info
                    return info
            raise TimeoutError(info)

        try:
            host.start()
            assert host.request("outputs")["response"]["active_output"].strip("{}").upper() == NULL_OUTPUT
            host.configure(online_lyrics=False, auto_search_eslyric=False, align_lyrics=False)
            host.request("personal_config", enabled=True)
            pl = host.fixture("setup", files=["file://" + str(track)] * 512, name="Menu test")["playlist"]
            host.request("play", playlist=pl, item=0)
            state = host.bridge.wait(lambda s: s.get("now_id"), timeout=6)
            panel("setup", pl=pl)
            time.sleep(.45)
            roots = ["file", "edit", "view", "playback", "library", "help"]
            elapsed = []
            for name in roots * 3:
                panel("open", roots=[name])
                info = result()
                assert info["root"] == name and len(info["ids"]) == 1, info
                elapsed.append(info["ms"])
            panel("save")
            print("PASS 18 top menus, callback ms", elapsed, flush=True)
            panel("open", roots=["file", "edit", "view", "playback"])
            info = result()
            assert info["root"] == "playback", info
            assert not panel("escape")["open"]
            panel("open", roots=["edit"], drop=1)
            info = result()
            assert len(info["ids"]) == 2 and len(set(info["ids"])) == 1, info
            print("PASS quick switches and one lost request", info["ms"], flush=True)
            panel("escape")
            opened = panel("open", track=True, drop=2)
            assert any("复制歌曲" in label for label in opened["labels"]), opened
            info = result(False)
            assert len(info["ids"]) == 2 and any("重试" in label for label in info["labels"]), info
            panel("retry")
            info = result()
            assert info["context"] and info["count"] == 1 and info["ids"][-1] != info["ids"][0], info
            panel("save")
            panel("escape")
            panel("open", roots=["file"], drop=2)
            closed = panel("escape")
            assert not closed["open"] and not closed["timer"] and not closed["waiting"], closed
            panel("open", track=True, all=True)
            info = result()
            assert info["context"] and info["count"] == 512, info
            print("PASS 512 selected playlist entries, callback ms", info["ms"], flush=True)
            panel("escape")
            # Exercise actual panel reads through the same bridge as the SDK menu.
            for read in ("personal_flags", "accessibility"):
                for losses in (1, 2):
                    panel("open", roots=["file"], read=read, losses=losses)
                    info = result()
                    assert info["root"] == "file" and len(info["ids"]) == 1 and info["ms"] < 4000, info
                    assert len(info["reads"]) == 2 and len(set(info["reads"])) == 1, info
                    if read == "personal_flags":
                        assert not info["flagsBusy"] and info["flagsFresh"] == (losses == 1), info
                    print("PASS menu after", read, "losses", losses, "callback ms", info["ms"], flush=True)
                    panel("escape")
            # Revisit visible rows after the cooldown and after the original 6 s warning threshold.
            deadline = time.monotonic() + 7
            while time.monotonic() < deadline:
                info = panel()
                if info["flagsFresh"] and not info["flagsBusy"]:
                    break
                time.sleep(.1)
            assert info["flagsFresh"] and not info["flagsBusy"], info
            panel("open", track=True)
            assert result()["context"]
            panel("escape")
            print("PASS membership recovered, next context menu available", flush=True)
            # A slow action must keep its place until it is actually acknowledged.
            panel("pause")
            host.wait_paused(True)
            panel("open", roots=["playback"])
            info = result(False)
            assert not info["ids"] and any("上一项操作" in s for s in info["labels"]), info
            deadline = time.monotonic() + 4
            while time.monotonic() < deadline:
                info = panel(allow_wait=True)
                if info["errorText"]:
                    break
                time.sleep(.08)
            assert info["held"] and info["pauseWrites"] == 1 and info["errorText"] == info["toast"], info
            assert "播放或暂停" in info["errorText"] and not info["ids"], info
            host.wait_paused(True)
            released = panel("release")
            assert not released["held"] and not any("正在等待" in s for s in released["labels"]), released
            assert any("超时" in s and "重试" in s for s in released["labels"]), released
            panel("retry")
            assert result()["root"] == "playback"
            panel("escape")
            # A fresh accessibility snapshot may still own request.json. Request
            # resume exactly once and check the write count after SDK playback resumes.
            panel("resume")
            host.wait_paused(False)
            resumed = panel()
            assert resumed["pauseWrites"] == 2 and not resumed["errorText"], resumed
            print("PASS delayed pause acknowledgement, one pause, warning cleared, retry and resume", flush=True)
            final = host.request("state")
            assert final["source"] == state["source"] and final["now_id"] == state["now_id"]
            print("PASS local actions, timeout, click retry, Escape, playing source unchanged", flush=True)
        finally:
            host.close()


if __name__ == "__main__":
    main()
