"""After approval only. Portable offline player, generated silence and a private desktop."""
from collections import Counter
import hashlib
import json
import os
import time
import uuid

from host_desktop_lyrics import Host, NULL_OUTPUT, ROOT, isolated_player, make_wav, private_desktop, stage, write_json


def ids(state, field="queue"):
    return [t["id"] for t in state[field]]


def main():
    if not __debug__:
        raise RuntimeError("Assertions are required")
    base = ROOT.parent.parent if ROOT.parent.name == "build" and not (ROOT / "test-player").exists() else ROOT
    out = base / "build/playlist-queue" / uuid.uuid4().hex
    out.mkdir(parents=True)
    print("Results", out, flush=True)
    files = []
    for i in range(16):
        file = out / f"Queue {i:02d}.wav"
        make_wav(file)
        files.append("file://" + str(file))
    with isolated_player(base / "build") as player, private_desktop() as desktop:
        profile = stage(player, base / "test-player", "full")
        dll = profile / "user-components-x64/foo_smartshuffle/foo_smartshuffle.dll"
        print("Candidate", hashlib.sha256(dll.read_bytes()).hexdigest(), flush=True)
        with (profile / "verdant/app.js").open("a", encoding="utf8") as stream:
            stream.write("\nvar QUEUE_TEST=" + json.dumps(str(out) + os.sep) + ";\n")
            stream.write((ROOT / "tests/host_playlist_queue.js").read_text("utf-8-sig"))
        host = Host(profile, "full", desktop)

        def panel(op="state", **fields):
            key = uuid.uuid4().hex
            write_json(out / "request.tmp", dict(key=key, op=op, **fields))
            os.replace(out / "request.tmp", out / "job.json")
            deadline = time.monotonic() + 8
            while time.monotonic() < deadline:
                try:
                    value = json.loads((out / (key + ".json")).read_text("utf-8-sig"))
                except (OSError, ValueError):
                    time.sleep(.03)
                    continue
                assert not value.get("error"), value
                return value
            raise TimeoutError(op)

        def playlist(name, tracks):
            pl = host.fixture("setup", files=tracks, name=name)["playlist"]
            rows = host.fixture("items", playlist=pl)["items"]
            guid = next(p["guid"] for p in host.request("state")["playlists"] if p["index"] == pl)
            return pl, guid, rows

        def advance(want, enabled):
            host.request("next")
            got = host.bridge.wait(lambda s: s["now_id"] == want, timeout=5)
            assert got["source"] == source and got["enabled"] == enabled
            return got

        def preview_ui(open_dialog=True):
            if open_dialog:
                panel("prefs")
            deadline = time.monotonic() + 6
            while time.monotonic() < deadline:
                seen = panel("prefState")
                if seen["ready"]:
                    assert "include-queue" not in seen["actions"], "Obsolete queue checkbox is still active"
                    return seen["preview"]
            raise AssertionError(("preview not ready", seen["modal"], seen["message"]))

        def wait_preview(**fields):
            host.request("preview", **fields)
            return host.bridge.wait(lambda s: (s.get("preview") or {}).get("token") and not s.get("preview_pending"), timeout=6)["preview"]

        def unchanged(before, after):
            for key in ("source", "enabled", "round", "now_id", "remaining", "point"):
                assert before[key] == after[key], key

        try:
            host.start()
            assert host.request("outputs")["response"]["active_output"].strip("{}").upper() == NULL_OUTPUT
            host.configure(online_lyrics=False, auto_search_eslyric=False, align_lyrics=False)
            empty, blank, _ = playlist("Empty", [])
            extra, other, tail = playlist("First pick", files[14:])
            target, guid, batch = playlist("Add this playlist", files[4:14] + files[5:6])
            src, source, origin = playlist("Keep playing from here", files[:4])
            host.request("playback_mode", mode="smart")
            host.request("play", playlist=src, item=0)
            host.bridge.wait(lambda s: s["now_id"] == origin[0] and s["enabled"], timeout=5)
            host.request("queue_add", tracks=tail[:1])
            before = host.request("state")
            after = host.request("queue_add_playlists", playlist_guids=[guid], queue_order="follow", position="tail")
            unchanged(before, after)
            queued = ids(after)
            print("Smart mode", after["enabled"], "inserted in original order", queued[1:] == batch, flush=True)
            assert queued[0] == tail[0] and Counter(queued[1:]) == Counter(batch)
            assert after["response"].get("queue_order") == "smart" and queued[1:] != batch
            initial = preview_ui()
            panel("drag")
            proposed = preview_ui(False)
            assert proposed["token"] != initial["token"] and proposed["point"]["x"] > .6
            shown = ids(proposed, "tracks")
            print("Queue entries in the 8-track preference preview", len([x for x in shown if x in queued]), flush=True)
            assert len(shown) == 8 and all(x in queued for x in shown), "Preview ignores the queued playlist"
            assert proposed["include_queue"] and proposed["queue_count"] == len(queued)
            assert ids(host.request("state")) == queued
            panel("check", save="preference-queue")
            panel("prefAction", action="apply")
            changed = host.bridge.wait(lambda s: not s.get("preview") and s["point"] == proposed["point"], timeout=6)
            assert changed["now_id"] == before["now_id"] and changed["source"] == source
            assert ids(changed)[:8] == shown and ids(changed) != queued and Counter(ids(changed)) == Counter(queued)
            queued, before = ids(changed), changed
            assert panel("live")["physical"] == queued
            print("PASS default includes existing queue, drag preview == SDK order; source, current and repeats preserved", flush=True)
            for song in queued:
                advance(song, True)
            advance(ids(before, "remaining")[0], True)
            print("PASS every queued item played in applied order and returned to original smart round", flush=True)
            host.request("playback_mode", mode="native", order=0)
            host.request("play", playlist=src, item=0)
            host.bridge.wait(lambda s: s["now_id"] == origin[0] and not s["enabled"], timeout=5)
            before = host.request("queue_add", tracks=tail[:1])
            after = host.request("queue_add_playlists", playlist_guids=[guid, guid], queue_order="follow", position="next")
            unchanged(before, after)
            assert ids(after) == batch + tail[:1] and after["response"]["queue_order"] == "native"
            for song in ids(after):
                advance(song, False)
            advance(origin[1], False)
            print("PASS native batch plays next, old pick follows, then original second item", flush=True)
            before = host.request("queue_add_playlists", playlist_guids=[other, guid, other])
            assert ids(before) == tail + batch
            for args in (dict(playlist_guids=[blank]), dict(playlist_guids=[guid, str(uuid.uuid4())]),
                         dict(playlist_guids=[guid], queue_order="invalid"), dict(playlist_guids=[other], position="invalid")):
                result = host.bridge.request("queue_add_playlists", **args)
                assert not result["response"]["ok"] and ids(result) == ids(before)
            print("PASS legacy FIFO, duplicate GUID, empty, missing and invalid requests", flush=True)
            def show(width=1320, height=820, current=target):
                panel("show", pl=current, width=width, height=height)
                time.sleep(.32)
                status = panel("check", save=f"header-{width}")
                assert not status["commands"]
                a = status["header"]
                if current == empty:
                    assert not a
                    return
                assert a["guid"] == guid and status["focus"] >= 3, status
                assert a["x1"] <= a["options"]["x0"] < a["options"]["x1"] < a["queue"]["x0"]
                assert a["queue"]["x1"] <= status["sort"]["x0"] and status["sort"]["x1"] < width

            def confirm_queue(expected, mode, size, label):
                deadline = time.monotonic() + 6
                while time.monotonic() < deadline:
                    result = panel()
                    if result.get("queue") == size and result["note"] and label in result["note"]:
                        break
                assert result["commands"] == ["queue_add_playlists"] and result["right"], result
                assert label in result["note"] and str(size) in result["note"], result
                current = host.request("state")
                unchanged(expected, current)
                assert len(ids(current)) == size and current["enabled"] == mode
                return ids(current)

            host.fixture("clear_queue")
            show(920, 680, empty)
            for width, height in ((720, 590), (1040, 710), (1554, 960)):
                show(width, height)
                assert not panel("cancel")["commands"]
                assert not panel("options")["commands"]
                dropdown = panel("check", save=f"dropdown-{width}")
                assert sum("队尾" in t or "下一首" in t for t in dropdown["menu"]) == 4
                assert abs(dropdown["menuX"]-dropdown["header"]["x0"]) <= 2, dropdown
                assert not panel("escape")["menu"]
            print("PASS empty list, three sizes, split target cancellation and Escape", flush=True)
            before = host.request("state")
            panel("add")
            assert confirm_queue(before, False, len(batch), "按顺序") == batch
            host.fixture("clear_queue")
            show()
            panel("options")
            panel("choose", position="next", order="smart")
            mixed = confirm_queue(before, False, len(batch), "智能随机")
            assert Counter(mixed) == Counter(batch) and mixed != batch
            host.fixture("clear_queue")
            host.request("playback_mode", mode="smart")
            before = host.request("state")
            for op in ("add", "context", "options"):
                show()
                panel(op, pl=target)
                if op == "context":
                    panel("choose", label="将歌单排到待播队尾")
                if op == "options":
                    panel("choose", position="tail", order="native")
                queued = confirm_queue(before, True, len(batch), "按顺序" if op == "options" else "智能随机")
                assert Counter(queued) == Counter(batch) and (queued == batch) == (op == "options")
                panel("check", save="queue-"+op)
                host.fixture("clear_queue")
            print("PASS actual header, sidebar and overrides preserve source, mode and smart progress", flush=True)
            show()
            panel("options")
            panel("choose", label="智能随机播放本歌单")
            host.bridge.wait(lambda s: s["source"] == guid and s["enabled"] and s["now_id"] in batch, timeout=5)
            panel("play")
            host.bridge.wait(lambda s: s["source"] == guid and not s["enabled"] and s["now_id"] == batch[0], timeout=5)
            print("PASS direct smart and sequential playback remain available", flush=True)
            host.request("playback_mode", mode="smart")
            before = host.request("state")
            after = host.request("queue_add_playlists", playlist_guids=[guid], queue_order="follow", position="next")
            unchanged(before, after)
            assert ids(after)[0] != before["now_id"] and Counter(ids(after)) == Counter(batch)
            host.fixture("clear_queue")
            locked, large, expected = playlist("Locked batch", files * 32)
            panel("lock", pl=locked)
            before = host.request("state")
            start = time.monotonic()
            after = host.request("queue_add_playlists", playlist_guids=[large], queue_order="smart", position="tail")
            elapsed = time.monotonic()-start
            unchanged(before, after)
            assert Counter(ids(after)) == Counter(expected) and len(ids(after)) == 512
            assert len(set(ids(after)[:16])) == 16
            assert host.fixture("items", playlist=locked)["items"] == expected
            print("PASS same playlist avoids immediate repeat, locked 512 entries preserved, ms", round(elapsed*1000), flush=True)
            # A change to the tail outside the SDK window invalidates the exact preview.
            stale = wait_preview(include_queue=True, x=-.78, y=.3)
            appended = host.request("queue_add", tracks=tail[:1])
            bad = host.bridge.request("apply", token=stale["token"])
            assert not bad["response"]["ok"] and bad["response"]["code"] == "stale_preview"
            assert ids(bad) == ids(appended) and bad["point"] == before["point"]
            host.request("cancel")
            after = host.request("queue_remove", scope="priority", index=512, track_id=tail[0])
            show(720, 590)
            selected = preview_ui()
            assert selected["include_queue"] and selected["queue_count"] == 512
            panel("check", save="preference-narrow")
            panel("prefAction", action="explore")
            plan = preview_ui(False)
            assert plan["include_queue"] and plan["point"]["x"] == -.75
            assert plan["token"] != selected["token"] and plan["queue_count"] == len(expected)
            assert ids(host.request("state")) == ids(after)
            panel("prefAction", action="apply")
            fixed = host.bridge.wait(lambda s: not s.get("preview") and s["point"] == plan["point"], timeout=6)
            assert ids(fixed)[:8] == ids(plan,"tracks") and ids(fixed) != ids(after)
            assert Counter(ids(fixed)) == Counter(expected)
            assert panel("live")["physical"] == ids(fixed)[:256]
            print("PASS stale tail rejected, no checkbox, narrow preset also reorders the whole queue", flush=True)
            default = preview_ui()
            assert default["include_queue"]
            panel("prefAction", action="cancel")
            cancelled = host.bridge.wait(lambda s: not s.get("preview"), timeout=5)
            assert ids(cancelled) == ids(fixed) and cancelled["point"] == fixed["point"]
            legacy = wait_preview(x=.37, y=-.2)
            assert not legacy["include_queue"]
            host.request("cancel")
            large_plan = wait_preview(include_queue=True, x=.81, y=-.2)
            after = host.request("apply", token=large_plan["token"])
            assert ids(after)[:8] == ids(large_plan,"tracks") and ids(after) != ids(fixed)
            assert after["source"] == fixed["source"] and after["point"] == large_plan["point"]
            assert Counter(ids(after)) == Counter(expected) and panel("live")["physical"] == ids(after)[:256]
            print("PASS cancel, legacy, full async apply and physical 256 + buffered 256", flush=True)
            full = ids(after)
            assert after["queue_buffered"] == 256
            assert all(row["title"] and row["title"] != row["id"] for row in after["queue"][256:]), "Missing buffered titles"
            page = host.request("queue_page", scope="priority", offset=245, limit=40)["response"]["queue_page"]
            assert ids(page, "items") == full[245:285]
            # Advance once and verify that the next buffered entry was handed to the SDK.
            host.request("next")
            host.bridge.wait(lambda s: s["now_id"] == full[0] and len(s["queue"]) == 511, timeout=5)
            advanced = host.request("state")
            assert ids(advanced) == full[1:] and advanced["queue_buffered"] == 255
            assert panel("live")["physical"] == full[1:257]
            appended = host.request("queue_add", tracks=tail)
            sequence = full[1:] + tail
            assert ids(appended) == sequence
            removed = host.request("queue_remove", scope="priority", index=300, track_id=sequence[300])
            sequence.pop(300)
            assert ids(removed) == sequence
            order = list(range(len(sequence)))
            order[0], order[420] = order[420], order[0]
            reordered = host.request("queue_reorder", scope="priority", expected=sequence, order=order)
            sequence = [sequence[i] for i in order]
            assert ids(reordered) == sequence
            # Move the actual last song to the front, play it and preserve the rest.
            picked = sequence.pop()
            host.request("queue_play", index=len(sequence), track_id=picked)
            host.bridge.wait(lambda s: s["now_id"] == picked and len(s["queue"]) == len(sequence), timeout=5)
            assert ids(host.request("state")) == sequence
            cleared = host.request("queue_clear", scope="priority")
            assert not ids(cleared) and not cleared["queue_buffered"]
            time.sleep(.25)
            assert not ids(host.request("state"))
            print("PASS queue across SDK boundary, refill, append, remove, reorder, last pick, clear", flush=True)
            # Match the reported queue/source sizes using generated silence, never user files.
            # Distinct RawPaths but one shared fixture payload on NTFS.
            for i in range(len(files), 98):
                file = out / f"Queue {i:02d}.wav"
                os.link(out / "Queue 00.wav", file)
                files.append("file://" + str(file))
            target, guid, batch = playlist("Eighty-one picks", files[17:])
            src, source, origin = playlist("Original seventeen", files[:17])
            host.request("play", playlist=src, item=0)
            before = host.bridge.wait(lambda s: s["now_id"] == origin[0] and s["source"] == source
                                      and s["remaining_count"] == 16, timeout=5)
            assert not before["queue"]
            show(1554, 960, target)
            panel("add")
            queued = confirm_queue(before, True, 81, "智能随机")
            panel("footerPrefs")
            initial = preview_ui(False)
            assert initial["include_queue"] and initial["queue_count"] == 81
            panel("drag")
            plan = preview_ui(False)
            assert plan["token"] != initial["token"] and plan["point"]["x"] > .6
            panel("check", save="preference-81")
            panel("prefAction", action="apply")
            applied = host.bridge.wait(lambda s: not s.get("preview") and s["point"] == plan["point"], timeout=6)
            order = ids(applied)
            assert Counter(order) == Counter(queued) and order != queued and order[:8] == ids(plan, "tracks")
            assert applied["source"] == source and applied["now_id"] == origin[0] and applied["remaining_count"] == 16
            assert panel("live")["physical"] == order
            deadline = time.monotonic()+5
            while time.monotonic() < deadline:
                ui = panel("shownQueue")
                if not ui["modal"] and ui["priority"] and ui["priority"][0] == order[0]:
                    break
            assert ui["priority"] and ui["priority"] == order[:len(ui["priority"])] and not ui["modal"]
            assert "重排 81 项待播" in ui["note"], ui["note"]
            panel("check", save="applied-81")
            for song in ids(plan, "tracks"):
                advance(song, True)
            assert ids(host.request("state")) == order[8:]
            print("PASS 81 queued + 16 remaining, header -> footer -> drag -> apply -> right pane and SDK -> eight real advances", flush=True)
            # The current track now belongs to the inserted playlist, not to the
            # source. A second adjustment must use only still-pending items.
            host.request("shuffle_strategy", strategy="free")
            follow_up = wait_preview(include_queue=True, x=-.69, y=.24)
            updated = host.request("apply", token=follow_up["token"])
            assert updated["source"] == source and updated["now_id"] == order[7]
            assert ids(updated)[:8] == ids(follow_up, "tracks")
            assert Counter(ids(updated)) == Counter(order[8:])
            advance(ids(updated)[0], True)
            stale = wait_preview(include_queue=True, x=.33, y=-.54)
            after_skip = advance(ids(updated)[1], True)
            refused = host.bridge.request("apply", token=stale["token"])
            assert refused["response"]["code"] == "stale_preview"
            assert ids(refused) == ids(after_skip) and refused["point"] == updated["point"]
            host.request("cancel")
            host.request("queue_clear", scope="priority")
            source_only = wait_preview(include_queue=True, x=.15, y=-.2)
            assert source_only["queue_count"] == 0 and ids(source_only, "tracks")
            assert set(ids(source_only, "tracks")).issubset(set(origin))
            host.request("cancel")
            print("PASS free preference during queued playback, no replay, stale skip rejected, empty queue fallback", flush=True)
        finally:
            host.close()


if __name__ == "__main__":
    main()
