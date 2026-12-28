"""Offline AMLL ingestion check and deterministic identity/outro challenge.

Supply a directory containing amll-index.jsonl and its raw TTML files. No
personal library, audio or live provider is needed. The additional eight
seconds in the challenge are synthetic. This is not a service hit rate.
"""
import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import re
import sys
import tempfile
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from analyzer import lyric_sources as source


def run(folder, size):
    index = (folder / "amll-index.jsonl").read_bytes()
    if len(index) > 16 * source.LIMIT:
        raise ValueError("Index too large")
    cases = []
    counts = Counter()
    files = {}
    for row in index.splitlines():
        if not row.strip():
            continue
        counts["entries"] += 1
        try:
            entry = json.loads(row)
            name = entry["rawLyricFile"]
            info = dict(entry["metadata"])
            if not re.fullmatch(r"[\w,-]{1,100}\.ttml", name, re.ASCII):
                raise ValueError("Invalid filename")
            file = folder / name
            if file.resolve().parent != folder or file.stat().st_size > source.LIMIT:
                raise ValueError("Invalid file")
            lyrics, length = source.ttml(file.read_bytes())
        except (KeyError, OSError, TypeError, ValueError, source.ET.ParseError, OverflowError):
            counts["unreadable"] += 1
            continue
        files[name[:13]] = (info, length)
        if not source.timing_profile(lyrics)[1]:
            counts["no_word_timing"] += 1
            continue
        counts["with_word_timing"] += 1
        ids = [x for x in info.get("ncmMusicId", []) if source.local_netease_id({"netease_id": x})]
        if (not ids or not info.get("album") or not info.get("musicName") or not info.get("artists")
                or not 90 <= length <= 480 or not source.ends_at_last_word(lyrics, length, length + 8)):
            continue
        artist = " & ".join(info["artists"])
        title = info["musicName"][0]
        if not source.search_artist(title, artist):
            continue
        cases.append((sha256(name.encode()).hexdigest(), dict(
            title=title, artist=artist, album=info["album"][0], netease_id=ids[0],
            duration=length + 8, online=True, platforms=False), name))

    def read(relative, limit):
        if relative == "metadata/raw-lyrics-index.jsonl":
            return index
        if not re.fullmatch(r"raw-lyrics/[\w,-]{1,100}\.ttml", relative, re.ASCII):
            raise ValueError("Unknown asset")
        file = folder / relative.split("/")[1]
        if file.resolve().parent != folder or file.stat().st_size > limit:
            raise ValueError("Invalid asset")
        return file.read_bytes()

    counts["eligible_for_challenge"] = len(cases)
    with tempfile.TemporaryDirectory() as tmp, patch.object(source, "get_bytes", read), \
            patch.object(source, "search", return_value=[]), \
            patch.object(source, "platform_request", side_effect=RuntimeError("offline")) as provider:
        for key, req, name in sorted(cases)[:size]:
            counts["challenged"] += 1
            for variant, change in (("untagged", dict(netease_id="")), ("tagged", {}),
                                    ("other_version", dict(title=req["title"]+" (Live reprise)")),
                                    ("other_artist", dict(artist=req["artist"]+" & Fixture Other Singer")),
                                    ("wrong_length", dict(duration=req["duration"]-32))):
                result = source.lookup(Path(tmp), dict(req, track_id=key+variant) | change)
                if not result.get("lyrics"):
                    if variant == "tagged":
                        counts["abstained"] += 1
                    continue
                counts[variant] += 1
                if variant == "tagged" and result["version"] != name[:13]:
                    # Multiple edits of a TTML file need not be different
                    # recordings. Require the same ID AND the same ending.
                    info, end = files[result["version"]]
                    same = (req["netease_id"] in info.get("ncmMusicId", [])
                            and abs(end - files[name[:13]][1]) <= .001)
                    counts["equivalent_file" if same else "other_file"] += 1
        provider.assert_not_called()
    print(json.dumps(dict(counts), sort_keys=True))
    if (counts["challenged"] != size or not counts["tagged"] or
            any(counts[k] for k in ("other_version", "other_artist", "wrong_length", "other_file"))):
        raise SystemExit(1)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--sample", type=int, default=128)
    args = parser.parse_args()
    if not 1 <= args.sample <= 1000:
        parser.error("Choose between 1 and 1000 recordings")
    run(args.directory.resolve(), args.sample)
