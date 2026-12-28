"""Opt-in offline artwork checks in an isolated player. Requires GUI approval."""
from io import BytesIO
import json
import os
from pathlib import Path
import shutil
import subprocess
import time
import uuid

from mutagen.id3 import APIC, ID3, TALB, TIT2, TPE1
from PIL import Image

from host_desktop_lyrics import Host, NULL_OUTPUT, ROOT, isolated_player, private_desktop, stage


def make_fixtures(folder):
    """Exercise a regular jacket, disc-only JPEG and mislabeled disc-only PNG."""
    files = []
    for index, (slot, codec, width) in enumerate(((3, "JPEG", 211), (6, "JPEG", 257), (6, "PNG", 313))):
        output = folder / f"fixture-{index}.mp3"
        subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-f", "lavfi", "-i",
                        "anullsrc=r=44100:cl=stereo", "-t", "3", "-c:a", "libmp3lame", str(output)],
                       check=True, timeout=20, creationflags=subprocess.CREATE_NO_WINDOW)
        tags = ID3(output)
        tags.add(TIT2(encoding=3, text=f"Fixture {index}"))
        tags.add(TALB(encoding=3, text=f"Test album {index}"))
        tags.add(TPE1(encoding=3, text="Fixture artist"))
        art = BytesIO()
        Image.new("RGB", (width, width), (30, 115, 205)).save(art, format=codec)
        tags.add(APIC(encoding=3, mime="image/jpeg", type=slot, data=art.getvalue()))
        tags.save(output)
        files.append((output, width))
    return files


def main():
    assert __debug__
    build = ROOT / "build"
    report = build / "media-recovery" / uuid.uuid4().hex
    report.mkdir(parents=True)
    with isolated_player(build) as player, private_desktop() as desktop:
        profile = stage(player, ROOT / "test-player", "full")
        audio = player / "fixtures"
        audio.mkdir()
        files = make_fixtures(audio)
        # Optional explicit inputs. The test never searches the user's library.
        extra = json.loads(os.environ.get("SS_APPROVED_MEDIA_COPIES", "[]"))
        assert isinstance(extra, list) and len(extra) <= 2
        for index, name in enumerate(extra):
            source = Path(name)
            assert source.is_absolute() and source.is_file() and source.suffix.lower() == ".mp3"
            copy = audio / f"extra-{index}.mp3"
            shutil.copyfile(source, copy)
            files.append((copy, None))
        result = report / "result.json"
        config = dict(count=len(files), output=str(result), ready=str(report / "ready"))
        panel = profile / "verdant/media-recovery.js"
        panel.write_text("var mediaFixture=" + json.dumps(config) + ";\n" +
                         (ROOT / "tests/host_media_recovery.js").read_text(encoding="utf-8"), encoding="utf-8-sig")
        with (profile / "verdant/app.js").open("a", encoding="utf-8") as app:
            app.write("\ninclude('media-recovery.js');\n")
        host = Host(profile, "full", desktop)
        try:
            host.start()
            assert host.request("outputs")["response"]["active_output"].strip("{}").upper() == NULL_OUTPUT
            host.configure(online_lyrics=False, auto_search_eslyric=False, align_lyrics=False)
            host.fixture("setup", name="Media fixture", files=["file://" + str(p) for p, _ in files])
            Path(config["ready"]).touch()
            until = time.monotonic() + 30
            while time.monotonic() < until:
                try:
                    data = json.loads(result.read_text(encoding="utf-8-sig"))
                    break
                except (OSError, ValueError):
                    time.sleep(.1)
            else:
                raise TimeoutError("No fixture panel result")
            print(data, flush=True)
            assert len(data["widths"]) == len(files)
            for width, (_, expected) in zip(data["widths"], files):
                assert width > 0 and (expected is None or width == expected)
            assert data["coverRequests"] == 0 and data["auto"] and data["manual"]
            assert "本地封面" in data["message"] and "歌手查询失败" in data["message"]
        finally:
            host.close()


if __name__ == "__main__":
    main()
