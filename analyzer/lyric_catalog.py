"""Bounded, anonymous QQ catalog lookups. Cache only public recording metadata."""
import hashlib
import json
import re
import time

from analyzer.lyrics import LIMIT, norm


def valid_mid(value):
    return isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9]{14}", value) is not None


def compact_track(row):
    if not isinstance(row, dict) or type(row.get("id")) is not int or row["id"] <= 0:
        return None
    if not isinstance(row.get("singer"), list) or not 1 <= len(row["singer"]) <= 16:
        return None
    album = row.get("album")
    if not isinstance(album, dict):
        return None
    saved = {k: row[k] for k in ("id", "mid", "title", "name", "interval", "isrc", "ISRC", "subtitle") if k in row}
    saved["album"] = {k: album.get(k, "") for k in ("name", "mid")}
    saved["singer"] = []
    for person in row["singer"]:
        if not isinstance(person, dict) or not isinstance(person.get("name"), str):
            return None
        saved["singer"].append({k: person.get(k, "") for k in ("name", "mid", "title")})
    return saved


def suggestion_rows(data):
    if not isinstance(data, dict):
        return []
    result = []
    for kind in ("song", "singer"):
        section = data.get(kind)
        rows = section.get("itemlist") if isinstance(section, dict) else None
        if not isinstance(rows, list):
            continue
        for row in rows[:8]:
            if not isinstance(row, dict) or not valid_mid(row.get("mid")):
                continue
            if not all(isinstance(row.get(k, ""), str) and len(row.get(k, "")) <= 512 for k in ("name", "singer")):
                continue
            if row.get("name"):
                result.append((kind, row["mid"], row["name"], row.get("singer", "")))
    return result


class Catalog:
    """Use the same atomic writer and request limits as the lyric providers."""
    def __init__(self, folder, request, save, force=False):
        self.folder = folder / "qq-catalog-v1"
        self.request = request
        self.save = save
        self.force = force
        self.more = set()

    def suggest(self, term):
        # Hints identify a metadata page only. Never use their IDs as song IDs.
        path = self.folder / "suggest" / (hashlib.sha256(term.encode()).hexdigest() + ".json")
        if not self.force:
            try:
                info = path.stat()
                if info.st_size <= 65536 and 0 <= time.time() - info.st_mtime < 86400:
                    cached = json.loads(path.read_bytes())
                    if isinstance(cached, dict) and set(cached) == {"song", "singer"}:
                        return suggestion_rows(cached)
            except (OSError, ValueError, RecursionError):
                pass
        entries = suggestion_rows(self.request("qq_suggest", {"key": term}))
        compact = {kind: {"itemlist": []} for kind in ("song", "singer")}
        for kind, mid, name, singer in entries:
            compact[kind]["itemlist"].append(dict(mid=mid, name=name, singer=singer))
        try:
            self.save(path, json.dumps(compact, ensure_ascii=False).encode())
        except OSError:
            pass
        return entries

    def fetch(self, action, fields):
        key = hashlib.sha256(json.dumps([action, fields], sort_keys=True).encode()).hexdigest()
        path = self.folder / (key + ".json")
        if not self.force:
            try:
                info = path.stat()
                if info.st_size <= LIMIT and 0 <= time.time() - info.st_mtime < 7 * 86400:
                    rows = json.loads(path.read_bytes())
                    if action == "qq_album" and isinstance(rows, dict):
                        if rows.get("more") is True:
                            self.more.add(fields["albumMid"])
                        rows = rows.get("rows")
                    if isinstance(rows, list) and 0 < len(rows) <= 60 and all(compact_track(x) for x in rows):
                        if action != "qq_detail" or (len(rows) == 1 and
                                rows[0].get("mid" if "song_mid" in fields else "id") == next(iter(fields.values()))):
                            return rows
            except (OSError, ValueError, RecursionError):
                pass
        data = self.request(action, fields)
        if not isinstance(data, dict):
            return []
        if action == "qq_detail":
            row = data.get("track_info")
            if not isinstance(row, dict) or (row.get("mid") if "song_mid" in fields else row.get("id")) != next(iter(fields.values())):
                return []
            rows = [row]
        elif action == "qq_artist":
            owner = data.get("singer_info")
            if not isinstance(owner, dict) or owner.get("mid") != fields["singermid"]:
                return []
            rows = data.get("songlist")
        else:
            if data.get("albumMid") != fields["albumMid"] or not isinstance(data.get("songList"), list):
                return []
            rows = [r.get("songInfo") for r in data["songList"][:60] if isinstance(r, dict)]
            if (not fields.get("begin") and len(rows) == 60 and
                    type(data.get("totalNum")) is int and data["totalNum"] > 60):
                self.more.add(fields["albumMid"])
        if not isinstance(rows, list):
            return []
        clean = [track for row in rows[:60] if (track := compact_track(row))]
        if clean:
            try:
                cached = clean
                if action == "qq_album" and not fields.get("begin") and fields["albumMid"] in self.more:
                    cached = dict(rows=clean, more=True)
                payload = json.dumps(cached, ensure_ascii=False, allow_nan=False).encode()
                if len(payload) <= LIMIT:
                    self.save(path, payload)
            except (OSError, ValueError):
                pass
        return clean

    def by_artist(self, anchor, artist, names):
        key = "song_mid" if isinstance(anchor, str) else "song_id"
        links = self.fetch("qq_detail", {key: anchor})
        ids = {s["mid"] for row in links for s in row["singer"]
               if valid_mid(s["mid"]) and names(s["name"]) == [artist]}
        if len(ids) != 1:
            return []
        return self.artist_tracks(ids.pop(), artist, names)

    def artist_tracks(self, mid, artist, names):
        if not valid_mid(mid):
            return []
        rows = self.fetch("qq_artist", {"singermid": mid})
        return [r for r in rows if any(s["mid"] == mid and names(s["name"]) == [artist] for s in r["singer"])]

    def release_id(self, rows, album, key=norm):
        """Remember one public album ID for later tracks by a different guest."""
        if not album:
            return None
        path = self.folder / "releases" / (hashlib.sha256(album.encode()).hexdigest() + ".json")
        ids = {r["album"]["mid"] for r in rows
               if valid_mid(r["album"]["mid"]) and key(r["album"]["name"]) == album}
        try:
            info = path.stat()
            if info.st_size <= 1024 and 0 <= time.time() - info.st_mtime < 7 * 86400:
                saved = json.loads(path.read_bytes())
                if isinstance(saved, list) and 0 < len(saved) <= 2 and all(valid_mid(i) for i in saved):
                    if not ids or set(saved) == ids:
                        return saved[0] if len(saved) == 1 else None
                    ids.update(saved)
        except (OSError, ValueError, RecursionError):
            pass
        if ids:
            try:
                self.save(path, json.dumps(sorted(ids)[:2]).encode())
            except OSError:
                pass
        return next(iter(ids)) if len(ids) == 1 else None

    def by_album(self, rows, album, key=norm):
        mid = self.release_id(rows, album, key)
        if not mid:
            return []
        songs = self.fetch("qq_album", {"albumMid": mid})
        if mid in self.more:
            # One bounded continuation, also checked and cached per release.
            try:
                songs = songs + self.fetch("qq_album", {"albumMid": mid, "begin": 60})
            except (OSError, ValueError):
                pass
        return [r for r in songs if r["album"]["mid"] == mid and key(r["album"]["name"]) == album]
