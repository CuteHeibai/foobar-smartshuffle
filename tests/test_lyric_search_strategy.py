"""Synthetic recordings for search recall, identity and word-level cache decisions."""
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch, MagicMock

from analyzer import lyric_sources as sources
from analyzer import lyrics

TRACK = dict(title="Night Sky", artist="Demo", album="Paper Boats", duration=120,
             online=True, platforms=True, track_id="fixture|0")
TEXT = ["看见天空", "小河向东", "晨风吹过", "夜色很深", "一张纸船", "走过桥边", "远处灯火", "安静回家"]
SONG = dict(name="Night Sky", artists=[dict(name="Demo")],
            album=dict(name="Paper Boats"), duration=120000, id=41)


def timeline(offset=0, group=1, lines=TEXT):
    result = []
    for i, text in enumerate(lines):
        start = 2500 + 14500*i + offset
        words = "".join(f"({start+j*250},{group*250},0){text[j:j+group]}"
                        for j in range(0, len(text), group))
        result.append(f"[{start},1000]{words}")
    return "\n".join(result)


def lr_row(offset=0, number=101, group=1, lines=TEXT):
    contents = []
    for i, text in enumerate(lines):
        start = 2500 + 14500*i + offset
        words = [dict(text=text[j:j+group], start_ms=start+j*250, end_ms=start+(j+group)*250)
                 for j in range(0, len(text), group)]
        contents.append(dict(start_ms=start, end_ms=start+1000, text=text, words=words))
    return dict(id=number, trackName="Night Sky", artistName="Demo", albumName="Paper Boats",
                duration=120, hasWordSync=True, lyricsfile=json.dumps(dict(lines=contents)))


class SearchStrategy(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)

    def lr(self, rows, **change):
        with patch.object(sources, "fetch_amll", return_value=[]), \
             patch.object(sources, "search", return_value=rows):
            return sources.lookup(self.root, dict(TRACK, **{"platforms":False, **change}))

    def test_slow_connection_still_receives_the_real_payload_with_finite_timeouts(self):
        def delayed(url, *, timeout, **kwargs):
            if timeout[0] < 6.5:
                raise TimeoutError("simulated connection establishment")
            self.assertLessEqual(sum(timeout), 18)
            self.assertFalse(kwargs["allow_redirects"])
            self.assertEqual(kwargs["params"], {"track_name":"Night Sky", "artist_name":"Demo"})
            response = MagicMock()
            response.__enter__.return_value = response
            response.status_code = 200
            response.iter_content.return_value = [b'[{"id": 43}]']
            return response
        with patch("requests.get", side_effect=delayed):
            try:
                data = lyrics.search("Night Sky", "Demo")
            except TimeoutError:
                data = []
        self.assertEqual(data, [{"id":43}])

    def test_parallel_editions_with_same_text_and_close_clocks_are_not_a_conflict(self):
        first = lr_row(0, 1)
        second = dict(lr_row(120, 2), albumName="Anthology")
        result = self.lr([second, first])
        self.assertEqual(result.get("version"), "1")
        self.assertEqual(len(result["versions"]), 2)
        self.assertEqual(self.lr([], online=False).get("version"), "1")
        chosen = next(v["id"] for v in result["versions"] if v["version"] == "2")
        self.assertEqual(self.lr([], choice=chosen, online=False).get("version"), "2")

    def test_different_edits_with_the_same_lyrics_are_ambiguous(self):
        result = self.lr([lr_row(0, 1), lr_row(2800, 2)])
        self.assertEqual(result["report"].get("reason"), "conflict")
        self.assertNotIn("lyrics", result)

    def test_word_level_wins_over_phrase_groups_in_both_orders(self):
        exact, phrase = lr_row(0, 1), lr_row(0, 2, group=2)
        for index, order in enumerate(([exact, phrase], [phrase, exact])):
            hit = self.lr(order, track_id=str(index))
            self.assertEqual(hit.get("version"), "1")
            self.assertEqual(hit["lyrics"].count("<"), 64)

    def test_phrase_only_edition_does_not_stop_the_catalog_search(self):
        responses = [dict(result=dict(songs=[SONG, dict(SONG, id=42)])),
                     dict(yrc=dict(lyric=timeline(group=2))), dict(yrc=dict(lyric=timeline()))]
        with patch.object(sources, "platform_request", side_effect=responses):
            hit = sources.platform_lookup(TRACK, "netease")
        self.assertEqual(hit, ("word", timeline(), "42"))

    def test_more_complete_words_outrank_translation_even_after_80_percent(self):
        partial = timeline().splitlines()
        partial[1] = timeline(group=2).splitlines()[1]
        partial = "\n".join(partial)
        fine = dict(id="right", source="netease", lyrics=timeline(), quality=3)
        translated = dict(id="grouped", source="amll", lyrics=partial, quality=4)
        ranks = sources.version_ranks([translated, fine])
        self.assertGreater(ranks["right"], ranks["grouped"])

    def test_word_starts_must_cover_each_visible_unit_to_stop_early(self):
        mixed = timeline().splitlines()
        mixed[2] = timeline(group=2).splitlines()[2]
        self.assertFalse(sources.sufficient_words("\n".join(mixed), 120))
        self.assertTrue(sources.sufficient_words(timeline(), 120))

    def test_word_edition_can_follow_a_duplicate_release_in_another_album(self):
        rows = [dict(SONG, id=n) for n in range(41, 44)]
        rows += [dict(SONG, id=44, album=dict(name="Singles"))]
        lines = dict(lrc=dict(lyric="[00:02.50]First line\n[00:05]Next line"))
        responses = [dict(result=dict(songs=rows)), lines, lines, dict(yrc=dict(lyric=timeline()))]
        seen = []
        def search(action, fields):
            if action == "netease_search":
                return responses[0]
            seen.append(fields["id"])
            return responses[-1] if fields["id"] == 44 else lines
        with patch.object(sources, "platform_request", side_effect=search):
            got = sources.platform_lookup(TRACK, "netease")
        self.assertEqual(got, ("word", timeline(), "44"))
        self.assertEqual(seen[0], 41)
        self.assertLessEqual(len(seen), 3)

    def test_alias_needs_the_same_edition_and_all_artists(self):
        item = dict(SONG, name="夜空", transNames=["Night Sky"],
                    artists=[dict(name="デモ", alias=["Demo"])])
        def fetch(**changes):
            with patch.object(sources, "platform_request", side_effect=[
                    dict(result=dict(songs=[dict(item, **changes)])), dict(yrc=dict(lyric=timeline()))]):
                return sources.platform_lookup(TRACK, "netease")[0]
        self.assertEqual(fetch(), "word")
        for altered in (dict(name="夜空 (Live)"), dict(name="夜空 - Acoustic"),
                        dict(album=dict(name="Different")), dict(duration=122500),
                        dict(artists=[dict(name="Other")]),
                        dict(artists=item["artists"]+[dict(name="Unexpected")])):
            self.assertEqual(fetch(**altered), "mismatch")

    def test_confirmed_recording_handles_integer_duration_and_reissue(self):
        code = "USABC1234567"
        req = dict(TRACK, isrc=code)
        row = dict(SONG, duration=122150, album=dict(name="Singles"), isrc=code)
        for variant, expected in ((row, "word"), (dict(row, isrc="USABC7654321"), "mismatch"),
                                  (dict(row, duration=130000), "mismatch"),
                                  (dict(row, name="Night Sky (Demo)"), "mismatch")):
            with patch.object(sources, "platform_request", side_effect=[
                    dict(result=dict(songs=[variant])), dict(yrc=dict(lyric=timeline()))]):
                self.assertEqual(sources.platform_lookup(req, "netease")[0], expected)

    def test_original_title_of_a_bilingual_single_needs_full_credits_album_and_clock(self):
        request = dict(TRACK, title="夜空 Night Sky", artist="Demo & Guest")
        returned = dict(SONG, name="夜空", artists=[dict(name="Guest"), dict(name="Demo")])
        for change in ({}, dict(artists=SONG["artists"]), dict(duration=123000),
                       dict(name="夜空 Live"), dict(album=dict(name="Else")), dict(name="夜")):
            def service(action, fields):
                if action == "netease_search":
                    return dict(result=dict(songs=[returned | change]))
                return dict(yrc=dict(lyric=timeline()))
            with self.subTest(change=change), patch.object(sources, "platform_request", side_effect=service):
                status = sources.platform_lookup(request, "netease")[0]
                self.assertEqual(status, "mismatch" if change else "word")

    def test_bilingual_title_fallback_keeps_identity_filters(self):
        request = dict(TRACK, title="夜空 Night Sky", artist="Demo/Guest")
        returned = dict(SONG, artists=[dict(name="Guest"), dict(name="Demo")])
        def require_variant(row):
            terms = []
            def catalog(action, fields):
                if action == "netease_search":
                    terms.append(fields["s"])
                    return dict(result=dict(songs=[row] if fields["s"] == "Night Sky Demo" else []))
                return dict(yrc=dict(lyric=timeline()))
            with patch.object(sources, "platform_request", side_effect=catalog):
                result = sources.lookup(self.root, dict(request, online=False))
                self.assertFalse(result.get("lyrics"))
                result = sources.platform_lookup(dict(request, artist="Demo & Guest"), "netease")
            self.assertLessEqual(len(terms), 2)
            return result[0]
        self.assertEqual(require_variant(returned), "word")
        for wrong in (dict(returned, artists=SONG["artists"]), dict(returned, duration=123000),
                      dict(returned, name="Night Sky - Live"), dict(returned, album=dict(name="Else"))):
            self.assertNotEqual(require_variant(wrong), "word")

    def test_safe_colon_title_and_private_paths(self):
        with patch.object(sources, "search", return_value=[dict(lr_row(), trackName="Re:Re:")]), \
             patch.object(sources, "fetch_amll", return_value=[]):
            self.assertEqual(sources.lookup(self.root, dict(TRACK, title="Re:Re:", platforms=False)).get("quality"), 3)
        for invalid in ("f:secret", "https:example", "file:abc", "C：\\private", "c:/x", "dir/file", "../user"):
            self.assertIsNone(sources.search_artist(invalid, "Demo"))

    def test_lrclib_mixed_title_agrees_on_album_and_singers(self):
        supplied = dict(lr_row(), artistName="Guest, Demo")
        params = dict(title="夜空 Night Sky", artist="Demo/Guest")
        self.assertEqual(self.lr([supplied], **params).get("quality"), 3)
        self.assertNotIn("lyrics", self.lr([dict(supplied, albumName="Different")],
                                             track_id="other|0", **params))

    def test_public_index_can_end_at_the_last_sung_word(self):
        def attempt(number, reference, artists=("Demo",), title="Night Sky", end=105, album="Anthology"):
            attr = dict(musicName=[title], artists=list(artists), album=[album])
            entry = json.dumps(dict(metadata=list(attr.items()), rawLyricFile="copy.ttml")).encode()
            lines = []
            for i, text in enumerate(TEXT):
                start = 6 + 14*i
                last = end if i == len(TEXT)-1 else start+1
                marks = "".join(f'<span begin="{start+j*.2}s" end="{start+(j+1)*.2 if j<3 else last}s">{ch}</span>'
                                for j, ch in enumerate(text))
                lines.append(f'<p begin="{start}s" end="{last}s">{marks}</p>')
            xml = (f'<tt xmlns="http://www.w3.org/ns/ttml"><body dur="{end}s">'+"".join(lines)+"</body></tt>").encode()
            with patch.object(sources, "get_bytes", side_effect=[entry, xml]), \
                 patch.object(sources, "search", return_value=[]), \
                 patch.object(sources, "platform_lookup", return_value=("none", "", "")):
                req = dict(TRACK, track_id=number, reference=reference)
                return sources.lookup(self.root / number, req)
        self.assertEqual(attempt("complete", TEXT).get("source"), "amll")
        self.assertEqual(attempt("extra", TEXT, artists=("Demo", "Guests")).get("source"), "amll")
        for i, params in enumerate((dict(reference=TEXT[:3]), dict(artists=["Other"]),
                                    dict(reference=["different words"]*10), dict(title="Night Sky (Live)"),
                                    dict(end=155), dict(end=98, reference=[]))):
            self.assertNotIn("lyrics", attempt(str(i), **{"reference":TEXT, **params}))

    @patch.object(sources,"suggested_qq",return_value=None)
    def test_line_only_cache_survives_errors_but_does_not_freeze_low_detail(self,_suggestion):
        low = ("word", timeline(group=2), "41")
        good = ("word", timeline(), "42")
        def run(candidate, **kwargs):
            def fetch(req, provider):
                return candidate if provider == "netease" else ("none", "", "")
            with patch.object(sources, "platform_lookup", side_effect=fetch), \
                 patch.object(sources, "fetch_amll", return_value=[]), \
                 patch.object(sources, "search", return_value=[]):
                return sources.lookup(self.root, dict(TRACK, **kwargs))
        original = run(low)
        self.assertEqual(run(good)["id"], original["id"])
        for path in self.root.rglob("*"):
            if path.is_file():
                import time
                age = time.time() - 36*3600
                os.utime(path, (age,age))
        self.assertEqual(run(good, online=False)["id"], original["id"])
        upgraded = run(good)
        self.assertEqual(upgraded["lyrics"], timeline())
        self.assertEqual(run(low, choice=original["id"], online=False)["lyrics"], timeline(group=2))
        self.assertEqual(run(low)["lyrics"], timeline())

    def test_incomplete_service_reply_does_not_repeat_on_every_prefetch(self):
        with patch.object(sources, "search", side_effect=TimeoutError), \
             patch.object(sources, "fetch_amll", return_value=[]), \
             patch.object(sources, "platform_lookup", side_effect=sources.PlatformError("service_2001")) as provider:
            first = sources.lookup(self.root, TRACK)
            self.assertFalse(first.get("lyrics"))
            again = sources.lookup(self.root, TRACK)
            self.assertEqual(provider.call_count, 2)
            self.assertEqual(again["report"].get("qq"), "service_2001")
            self.assertNotIn("lyrics", again)
            sources.lookup(self.root, dict(TRACK, refresh=True))
            self.assertEqual(provider.call_count, 4)
            sources.lookup(self.root, dict(TRACK, track_id="different|0"))
            self.assertEqual(provider.call_count, 6)

    def test_bilingual_retry_queries_only_the_recorded_title_and_artist(self):
        req = dict(TRACK, title="夜空 Night Sky", artist="Demo/Guest", platforms=False)
        seen = []
        def service(title, artist):
            seen.append((title, artist))
            if title == "Night Sky":
                return [dict(lr_row(), artistName="Guest, Demo")]
            return []
        with patch.object(sources, "fetch_amll", return_value=[]), \
             patch.object(sources, "search", side_effect=service):
            hit = sources.lookup(self.root, req)
        self.assertEqual(hit.get("quality"), 3)
        self.assertEqual(seen, [("夜空 Night Sky", "Demo & Guest"), ("Night Sky", "")])

    def test_explicit_reissue_cannot_suppress_a_missing_time_gap(self):
        preview = "\n".join(timeline().splitlines()[::2])
        lines = "\n".join("["+sources.stamp(2560+i*14500)+"]"+s for i, s in enumerate(TEXT))
        rows, merged = sources.prepared_yrc(preview, 120, lines)
        self.assertEqual(rows, 4)
        self.assertEqual(len(merged.splitlines()), 8)
        self.assertIn("(2500,250,0)", merged)
        wrong = lines.replace(TEXT[0], "别的歌词")
        self.assertNotIn("(2500,250,0)", sources.prepared_yrc(preview,120,wrong)[1])

    def test_translations_do_not_create_spurious_onsets_or_conflicts(self):
        one, two = timeline(), timeline()
        for i, word in enumerate(TEXT):
            stamp = sources.stamp(2500+i*14500)
            one = one.replace(word[-1]+"\n", word[-1]+f"\n[{stamp}]Version A\n", 1)
            two = two.replace(word[-1]+"\n", word[-1]+f"\n[{stamp}]Variant B\n", 1)
        self.assertTrue(sources.equivalent_clocks(one, two))
        self.assertFalse(sources.equivalent_clocks(one, timeline(offset=900)))

    def test_complete_known_transcript_beats_incomplete_bilingual_edition(self):
        verified = dict(id="match", source="qq", quality=3, lyrics=timeline())
        altered = ["又见天空"] + TEXT[1:-1] + ["安静回去"]
        other = dict(id="dub", source="amll", quality=4, lyrics=timeline(lines=altered))
        ranks = sources.version_ranks([other,verified], TEXT)
        self.assertGreater(ranks["match"], ranks["dub"])
        self.assertGreater(sources.version_ranks([other,verified])["dub"],
                           sources.version_ranks([other,verified])["match"])

    def test_alt_singer_credit_and_unicode_title_are_supported_without_dropping_a_duet(self):
        base = dict(TRACK, artist="Demo (春月)", title="Night – Sky")
        edition = dict(SONG, name="Night - Sky")
        def fetch(artist, **changes):
            def service(action, fields):
                if action == "netease_search":
                    return dict(result=dict(songs=[dict(edition, **changes)]))
                return dict(yrc=dict(lyric=timeline()))
            with patch.object(sources, "platform_request", side_effect=service):
                return sources.platform_lookup(dict(base, artist=artist), "netease")[0]
        self.assertEqual(fetch("Demo (春月)"), "word")
        self.assertEqual(fetch("Demo (春月) & Guest"), "mismatch")
        self.assertEqual(fetch("Demo (feat. Guest)"), "mismatch")
        self.assertEqual(fetch("Demo (春月)", album=dict(name="Another album")), "mismatch")
        self.assertEqual(fetch("Demo (春月)", name="Night - Sky (Live)"), "mismatch")

    def test_private_data_never_becomes_a_fallback_term(self):
        for private in ("https://invalid", "Demo\\Music", "C:private", "//Server/Track",
                        "file:private", "D：／user／file", "user@example.org", "Music/secret.flac"):
            with self.subTest(private=private):
                self.assertIsNone(sources.search_artist("Night Sky", private))
                self.assertIsNone(sources.search_artist(private, "Demo"))

    def test_unreadable_catalog_alias_does_not_drop_the_real_release(self):
        with patch.object(sources, "platform_request", side_effect=[
                dict(result=dict(songs=[dict(SONG, name="Other", alias=[None, {}, 3]), SONG])),
                dict(yrc=dict(lyric=timeline()))]):
            self.assertEqual(sources.platform_lookup(TRACK, "netease"), ("word", timeline(), "41"))

    @patch.object(sources,"suggested_qq",return_value=None)
    def test_live_prefetch_cannot_hide_a_full_transcript_on_first_use(self,_suggestion):
        index = json.dumps(dict(metadata=[["musicName",["Night Sky"]],["artists",["Demo"]],
                                         ["album",["Anthology"]]],rawLyricFile="alternate.ttml")).encode()
        plain = "\n".join(f"[{sources.stamp(i*14500+2500)}]{text}" for i,text in enumerate(TEXT))
        raw = "".join(f'<p begin="{2+i*14}s" end="{4+i*14}s"><span begin="{2+i*14}s">{text[:2]}</span>'
                      f'<span begin="{3+i*14}s">{text[2:]}</span></p>' for i,text in enumerate(TEXT))
        xml = ('<tt xmlns="http://www.w3.org/ns/ttml"><body dur="120s">'+raw+'</body></tt>').encode()
        with patch.object(sources, "search",return_value=[]), \
             patch.object(sources, "platform_lookup", side_effect=lambda req,who:("line",plain,"41") if who=="netease" else ("none","","")), \
             patch.object(sources,"get_bytes",side_effect=[index,xml]) as data:
            self.assertEqual(sources.lookup(self.root, TRACK).get("quality"),2)
            live = sources.lookup(self.root, dict(TRACK,reference=TEXT))
            self.assertEqual(live.get("source"),"amll")
            self.assertEqual(sources.lookup(self.root, dict(TRACK,reference=TEXT))["id"],live["id"])
            self.assertEqual(data.call_count,2)

    def test_small_version_variations_keep_edition_guards(self):
        self.assertIsNone(sources.search_artist("C: Demo", "Singer"))
        self.assertIsNotNone(sources.search_artist("Track name: The return", "Singer"))
        self.assertIsNotNone(sources.search_artist("Night Sky", "Evening Quartet [Actor(CV：Guest)..."))
        self.assertEqual(sources.search_artist("Night Sky", "Evening Quartet [Actor(CV：Guest)..."),
                         "Evening Quartet")

    def test_production_roles_do_not_outvote_the_actual_vocals(self):
        credits = ["词：小林", "原声吉他 Acoustic Guitar: Duo", "合唱 Choir：Solo",
                   "作曲 Composer: Someone", "制作人 Producer: Artist",
                   "母带制作 Mastering Engineer: Engineer", "录音棚 Recording Studio: Demo"]
        self.assertEqual(sources.text_evidence(credits+TEXT+credits), sources.text_evidence(TEXT))
        text = ["Sing: just a song", "Holiday: summer", "风声: 一年", "Every street is quiet"]
        self.assertNotEqual(sources.text_evidence(text), sources.text_evidence([]))
        short = dict(id="s",source="qq",quality=3,lyrics=timeline())
        long = dict(id="l",source="lrclib",quality=2,lyrics="\n".join(
            f"[{sources.stamp(2000+j*4500)}]{row}" for j,row in enumerate(credits+TEXT+credits)))
        ranks = sources.version_ranks([short,long], credits+TEXT+credits)
        self.assertTrue(ranks["s"].complete)
        self.assertGreater(ranks["s"],ranks["l"])

    def test_parallel_title_and_album_must_share_real_verbatim_singing_clocks(self):
        original = dict(id=1, trackName="夜空", artistName="小船", albumName="小船", duration=120,
                        syncedLyrics="\n".join(f"[{sources.stamp(2470+j*14500)}]{row}" for j,row in enumerate(TEXT)))
        variant = dict(lr_row(),trackName="Night sky (夜空)",artistName="Boat (小船)",albumName="Boat (小船)")
        def attempt(n, candidates):
            return self.lr(candidates,title="夜空",artist="小船",album="小船",track_id=str(n))
        for j,order in enumerate(([original,variant],[variant,original])):
            self.assertEqual(attempt(j,order).get("quality"),3)
        for j,bad in enumerate((dict(variant,trackName="Live (夜空)"),dict(variant,artistName="Boat (别人)"),
                                dict(variant,albumName="Concert"),dict(variant,duration=121.02),
                                dict(variant,lyricsfile=lr_row(1400)["lyricsfile"]),
                                dict(variant,lyricsfile=lr_row(lines=[x[::-1] for x in TEXT])["lyricsfile"]))):
            self.assertEqual(attempt(j+10,[bad,original]).get("quality"),2)
        self.assertNotIn("lyrics",attempt(20,[variant]))

    def test_extra_credit_requires_the_verified_bilingual_edition_and_its_clock(self):
        original = dict(id=4, trackName="夜空 Night Sky", artistName="Demo", albumName="Paper Boats", duration=120,
                        syncedLyrics="\n".join(f"[{sources.stamp(2440+j*14500)}]{row}" for j,row in enumerate(TEXT)))
        version = dict(lr_row(), artistName="Demo & Singer", albumName="Different script")
        def attempt(n,alt,base=original):
            return self.lr([alt,base],title=original["trackName"],track_id=str(n))
        self.assertEqual(attempt(1,version).get("quality"),3)
        for i,bad in enumerate((dict(version,artistName="Singer"),dict(version,trackName="Night Sky Live"),
                                dict(version,artistName="Demo & Singer & Choir"),
                                dict(version,lyricsfile=lr_row(2400)["lyricsfile"]),
                                dict(version,albumName="Live in concert"),dict(version,duration=121.2))):
            self.assertEqual(attempt(i+6,bad).get("quality"),2)
        self.assertNotIn("lyrics",attempt(19,version,{}))
        self.assertNotIn("lyrics",attempt(20,version,dict(original,instrumental=True,syncedLyrics="")))

    def test_multiple_qq_links_require_detail_checks_before_requesting_lyrics(self):
        linked = dict(metadata=[["artists",["Demo"]],["musicName",["Night Sky"]],
                       ["album",["Paper Boats"]],["qqMusicId",["22","23"]]],rawLyricFile="x.ttml")
        (self.root/"amll-index.jsonl").write_text(json.dumps(linked), encoding="utf-8")
        seen = []
        def provider(action, values):
            seen.append((action,values))
            if action=="qq_detail":
                number=values["song_id"]
                row=dict(id=number,name="Night Sky",title="Night Sky",interval=120,album=SONG["album"],
                         singer=[dict(name="Demo" if number==23 else "Another")])
                return dict(track_info=row)
            if action=="qq_lyrics" and values["songID"]==23:
                return dict(songID=23,qrc=1,lyric="0000")
            raise AssertionError((action,values))
        ident=sources.indexed_qq(self.root,TRACK)
        with patch.object(sources,"platform_request",side_effect=provider), \
             patch.object(sources,"unpack_qrc",return_value=b"[ti:Night Sky]\n[ar:Demo]\n[1000,2000]a(1000,500)b(1500,500)"):
            self.assertTrue(ident)
            self.assertEqual(sources.platform_lookup(dict(TRACK,_qq_catalog_id=ident),"qq")[2],"23")
        self.assertEqual([s for s in seen if s[0]=="qq_lyrics"],[("qq_lyrics",{"songID":23})])
        self.assertIsNone(sources.indexed_qq(self.root,dict(TRACK,album="Other")))

    def test_qq_detail_substitutions_and_conflicting_recording_codes_are_rejected(self):
        req = dict(TRACK,isrc="XY1234567890",_qq_catalog_id=(22,23))
        for change in (dict(id=44),dict(isrc="ZH1234567890"),dict(title="Night Sky (Live)"),
                       dict(title="Another title"),dict(interval=40),dict(name="Another title")):
            def inconsistent(action, values):
                self.assertEqual(action,"qq_detail")
                row=dict(id=values["song_id"],name="Night Sky",title="Night Sky",interval=120,
                         singer=SONG["artists"],album=SONG["album"])
                return dict(track_info=dict(row,**change))
            with patch.object(sources,"platform_request",side_effect=inconsistent) as public:
                self.assertFalse(sources.platform_lookup(req,"qq")[1])
                self.assertTrue(all(c.args[0]=="qq_detail" for c in public.call_args_list))

    def test_qq_link_can_have_verified_spelling_and_whole_second_duration(self):
        mid="003mH7Lh0sJGq9"
        req=dict(TRACK,title="空(そら)へ",_qq_catalog_id=mid)
        detail=dict(id=50,mid=mid,name="空 (そら) へ",title="空 (そら) へ",
                    interval=120,album=SONG["album"],singer=SONG["artists"])
        def obtain(song):
            with patch.object(sources,"platform_request",side_effect=[dict(track_info=song),dict(songID=50,qrc=1,lyric="0000")]), \
                 patch.object(sources,"unpack_qrc",return_value="[ti:空 (そら) へ]\n[ar:Demo]\n[1000,2000]a(1000,500)b(1500,500)".encode()):
                return sources.platform_lookup(req,"qq")[0]
        self.assertEqual(obtain(detail),"word")
        self.assertEqual(obtain(dict(detail,album=dict(name="Different"))),"mismatch")

    def test_broken_qq_credit_does_not_invalidate_the_sung_recording(self):
        raw=("[ti:Night Sky]\n[ar:Demo]\n[0,500]Night Sky - Demo(0,500)\n"
             "[500,150]词：(500,100)Staff(651,1)\n[700,200]编曲：Group(700,100)\n"
             "[1000,2000]a(1000,500)b(1500,500)\n[5000,2000]c(5000,500)d(5500,500)").encode()
        check=sources.qq_text(raw,TRACK)
        self.assertEqual(sources.prepared_yrc(check,120)[0],2)
        self.assertNotIn("Staff",check)
        self.assertIn("Singer",sources.qq_text(raw.replace("词：".encode(),b"Singer: "),TRACK))
        self.assertFalse(sources.prepared_yrc(sources.qq_text(raw.replace(b"1500,500",b"900,500"),TRACK),120)[0])

    def catalog_route(self, row, *, album=False, page_id=None, request=None, anchor_name="Demo",
                      page_artist=None, owner="Demo", artist_id="S1234567890123", saved=None):
        # Only a *different* recording by the singer is in the public index.
        index = self.root/"lyric-cache-v1"/"amll-index.jsonl"
        index.parent.mkdir(exist_ok=True,parents=True)
        index.write_text(json.dumps({"metadata":[["musicName", ["Earlier"]],
                                                 ["artists", [anchor_name]],["album", ["First"]],
                                                 ["qqMusicId", ["120"]]], "rawLyricFile":"a.ttml"}))
        performer={"name":owner,"mid":artist_id}
        release={"name":"Paper Boats","mid":"A1234567890123"}
        sibling=dict(id=51,name="Sibling",title="Sibling",interval=120,album=release,singer=[performer])
        data=dict(sibling,id=53,name="Night Sky",title="Night Sky")
        data.update(row)
        calls=[] if saved is None else saved
        def serve(op,args):
            calls.append((op,args))
            if op=="netease_search":return dict(result=dict(songs=[]))
            if op=="qq_search":raise sources.PlatformError("service_2001")
            if op=="qq_detail" and args=={"song_id":120}:
                return {"track_info":dict(sibling,id=120,name="Earlier",title="Earlier")}
            if op=="qq_artist" and args=={"singermid":artist_id}:
                return dict(singer_info=page_artist or performer, songlist=([sibling] if album else [sibling]*12+[data]))
            if op=="qq_album" and args=={"albumMid":release["mid"]}:
                return dict(albumMid=page_id or release["mid"],songList=[dict(songInfo=data)])
            if op=="qq_lyrics" and args=={"songID":53}:
                return {"qrc":1,"songID":53,"lyric":"0000"}
            raise AssertionError((op,args))
        with patch.object(sources,"platform_request",side_effect=serve), \
             patch.object(sources,"search",return_value=[]), \
             patch.object(sources,"get_bytes",side_effect=AssertionError("index is local")), \
             patch.object(sources,"unpack_qrc",return_value=b"[ti:Night Sky]\n[ar:Demo]\n[1000,2000]a(1000,500)b(1500,500)"):
            return sources.lookup(self.root,dict(TRACK,**(request or {}))),calls

    def test_artist_catalog_recovers_when_keyword_search_is_unavailable(self):
        hit,calls=self.catalog_route({})
        self.assertEqual((hit.get("source"),hit.get("version")),("qq","53"))
        self.assertEqual([op for op,_ in calls if op.startswith("qq_")],
                         ["qq_search","qq_detail","qq_artist","qq_lyrics"])
        self.assertNotIn("Paper Boats",str(calls))
        self.assertNotIn("fixture",str(calls))

    def test_artist_catalog_uses_one_verified_album_and_reuses_it_for_the_next_recording(self):
        hit,calls=self.catalog_route({},album=True)
        self.assertEqual(hit.get("version"),"53")
        self.assertEqual([args for op,args in calls if op=="qq_album"],[{"albumMid":"A1234567890123"}])
        other,again=self.catalog_route({},album=True,request=dict(track_id="again|1"))
        self.assertEqual(other.get("version"),"53")
        self.assertFalse(set(op for op,_ in again)&{"qq_artist","qq_album","qq_detail","qq_search"})
        with patch.object(sources,"platform_request") as net:
            self.assertEqual(sources.lookup(self.root,dict(TRACK,online=False)).get("version"),"53")
            net.assert_not_called()

    def test_artist_catalog_rejects_misleading_links_and_album_ids(self):
        variants=[dict(owner="Different"),dict(anchor_name="Different"),
                  dict(page_artist=dict(name="Demo",mid="X1234567890123")),
                  dict(artist_id="../wrong"),dict(album=True,page_id="Y1234567890123")]
        for i,fields in enumerate(variants):
            self.root=self.root/str(i)
            result,calls=self.catalog_route({},**fields)
            self.assertNotIn("lyrics",result)
            self.assertNotIn("qq_lyrics",dict(calls))
        for i,change in enumerate([dict(title="Night Sky (Live)"),dict(name="Wrong",title="Wrong"),
                                   dict(singer=[dict(name="Different")]),dict(interval=106)]):
            self.root=self.root/("v"+str(i))
            result,calls=self.catalog_route(change)
            self.assertNotIn("lyrics",result)
            self.assertNotIn("qq_lyrics",dict(calls))

    def test_artist_catalog_never_handles_rejected_http_responses_as_empty_search(self):
        with patch.object(sources,"platform_request",side_effect=sources.PlatformError("http_403")) as network, \
             patch.object(sources,"search",return_value=[]), patch.object(sources,"fetch_amll",return_value=[]):
            hit=sources.lookup(self.root,TRACK)
        self.assertEqual(hit["report"]["qq"],"http_403")
        self.assertEqual(len(network.call_args_list),2)

    def test_qq_bilingual_artist_credits_and_explicit_edition(self):
        req=dict(TRACK,title="晴天 (Album ver.)",artist="サンプル")
        detail=dict(id=11,name="晴天",title=req["title"],interval=120,
                    singer=[dict(name=req["artist"])],album=SONG["album"])
        def attempt(credit,row=detail):
            blob=f"[ti:{req['title']}]\n[ar:{credit}]\n[1000,1000]声(1000,500)音(1500,500)".encode()
            with patch.object(sources,"platform_request",return_value=dict(qrc=1,lyric="0000",songID=11)), \
                 patch.object(sources,"unpack_qrc",return_value=blob):
                return sources.platform_lookup(dict(req,_qq_rows=[row]),"qq")[0]
        self.assertEqual(attempt("サンプル (样本乐队)"),"word")
        for alt in ("サンプル (翻唱)","サンプル/嘉宾","其他 (样本乐队)","サンプル (另一个人 & 嘉宾)"):
            self.assertNotEqual(attempt(alt),"word")
        self.assertNotEqual(attempt("サンプル",dict(detail,title="晴天 (Live)")),"word")
        with self.assertRaises(ValueError):
            sources.verify_qq_tags("[ar:サンプル (样本乐队)]",req)

    def test_ending_credit_roll_never_inflates_qq_coverage(self):
        lines=("[ti:Night Sky]\n[ar:Demo]\n[1000,2000]a(1000,500)b(1500,500)\n"
               "[5000,2000]c(5000,500)d(5500,500)\n[8000,200]音乐里：故事(8000,100)\n"
               "[9000,200]木吉他 Acoustic Guitar：Player(9000,100)\n[9500,200]混音师 Mixing Engineer: DJ(9500,100)")
        result=sources.qq_text(lines.encode(),TRACK)
        self.assertNotIn("Guitar",result)
        self.assertIn("故事",result)
        self.assertIn("DJ",sources.qq_text(lines.replace("木吉他","舞台").encode(),TRACK))

    def test_live_release_matches_punctuation_not_a_discarded_version(self):
        title="Road - Band (Live at Park edit)"
        other="Road (Band（Live at Park edit）)"
        req=dict(TRACK,title=title,album="Anime Soundtrack [Disc 1]")
        row=dict(SONG,name=other,album=dict(name="Anime (Soundtrack)"))
        def attempt(r):
            with patch.object(sources,"platform_request",side_effect=[
                    dict(result=dict(songs=[r])),dict(yrc=dict(lyric=timeline()))]):
                return sources.platform_lookup(req,"netease")[0]
        self.assertEqual(attempt(row),"word")
        for bad in (dict(row,name="Road (Band)"),dict(row,name=other.replace("Park","Town")),
                    dict(row,album=dict(name="Anime (Soundtrack Live)")),dict(row,duration=121100)):
            self.assertNotEqual(attempt(bad),"word")

    def test_role_credits_require_all_actual_actors_same_album_and_title(self):
        req=dict(TRACK,artist="Group, 海(cv.甲子) & 星(CV：乙子)")
        row=dict(SONG,artists=[dict(name=a) for a in ("Group","甲子","乙子")])
        def attempt(change):
            with patch.object(sources,"platform_request",side_effect=lambda op,kw:
                    dict(result=dict(songs=[dict(row,**change)])) if op.endswith("search") else dict(yrc=dict(lyric=timeline()))):
                return sources.platform_lookup(req,"netease")[0]
        self.assertEqual(attempt({}),"word")
        for wrong in (dict(name="Night Sky (TV Size)"),dict(album=dict(name="Other")),
                      dict(artists=row["artists"][:-1]),dict(artists=row["artists"]+[dict(name="Guest")])):
            self.assertNotEqual(attempt(wrong),"word")
        self.assertEqual(sources.search_artist("Song (feat.海(CV：甲子))","Group"),"Group")
        self.assertIsNone(sources.search_artist("Song (feat.海(CV：C:private))","Group"))
        self.assertEqual(sources.search_artist("Song",req["artist"]),req["artist"])
        self.assertEqual(sources.artists("DA×DB"),sources.artists("DA & DB"))

    def test_provider_centiseconds_after_colon_are_line_times_only(self):
        source={"lrc":{"lyric":"[00:01:17]first\n[00:03:08]second"},
                "tlyric":{"lyric":"[00:03.08]译文"}}
        self.assertEqual(sources.synced_copy(source,120),
                         "[00:01.170]first\n[00:03.080]second\n[00:03.080]译文")
        source["lrc"]["lyric"]="[00:01:17]first\n[00:03:08]second\n[20:03:12]outside"
        self.assertEqual(sources.synced_copy(source,120),"")

    def test_qq_multiple_title_suffixes_preserve_the_performance(self):
        req=dict(TRACK,title="Day (Opening)")
        def check(title,desired="Day (Opening)"):
            row=dict(id=15,name="Day",title=title,singer=SONG['artists'],interval=120,album=SONG['album'])
            with patch.object(sources,"platform_request",return_value=dict(songID=15,lyric="0000",qrc=1)), \
                 patch.object(sources,"unpack_qrc",return_value=f"[ar:Demo]\n[ti:{title}]\n[1000,2000]a(1000,500)b(1500,500)".encode()):
                return sources.platform_lookup(dict(req,title=desired,_qq_rows=[row]),"qq")[0]
        self.assertEqual(check("Day (白昼) (Opening)"),"word")
        self.assertEqual(check("Day (Band|Live at Park edit)","Day - Band (Live at Park edit)"),"word")
        for other in ("Day (白昼) (Ending)", "Day (Live) (Opening)", "Day (Opening) (Remix)", "Day (Cover)"):
            self.assertNotEqual(check(other),"word")
        self.assertNotEqual(check("Day (TV size)", "Day"),"word")
        self.assertNotEqual(check("Day (Band|Live at Town edit)", "Day - Band (Live at Park edit)"),"word")

    def test_mild_reissue_length_variance_requires_a_matching_recording_clock(self):
        # Two near-identical releases. The first is exact but has line timing only.
        row=dict(SONG,id=66,album=dict(name="Single"),duration=118300)
        lrc="\n".join(f"[{sources.stamp(2540+n*14500)}]{s}" for n,s in enumerate(TEXT))
        def check(alternate,peers=(SONG,),edition=row):
            def reply(action,args):
                if action=="netease_search":return dict(result=dict(songs=[*peers,edition]))
                return dict(lrc=dict(lyric=lrc)) if args["id"]==41 else dict(yrc=dict(lyric=alternate))
            with patch.object(sources,"platform_request",side_effect=reply):
                return sources.platform_lookup(TRACK,"netease")[0]
        self.assertEqual(check(timeline()),"word")
        self.assertEqual(check(timeline(1400)),"line")
        self.assertEqual(check(timeline(lines=[s[::-1] for s in TEXT])),"line")
        self.assertNotEqual(check(timeline(),peers=()),"word")
        self.assertEqual(check(timeline(),edition=dict(row,duration=108000)),"line")
        self.assertEqual(check(timeline(),edition=dict(row,name="Night Sky (TV size)")),"line")

    def test_artist_catalog_shifted_duration_needs_corresponding_verses(self):
        def attempt(identity,reference,**change):
            original=dict(id=9,trackName="Night Sky",artistName="Demo",albumName="Paper Boats",duration=120,
                          syncedLyrics=reference)
            sibling=dict(id=53,name="Night Sky",title="Night Sky",singer=SONG["artists"],
                         album={"name":"Single"},interval=118)
            singer=dict(name="Demo",mid="A1234567890123")
            sibling["singer"]=[singer]
            sibling.update(change)
            album=self.root/"lyric-cache-v1"
            album.mkdir(exist_ok=True)
            (album/"amll-index.jsonl").write_text(json.dumps({"metadata":[["musicName",["Previous"]],
                         ["artists",["Demo"]],["qqMusicId",["130"]]],"rawLyricFile":"earlier.ttml"}))
            def ask(op,args):
                if op=="qq_search":raise sources.PlatformError("service_2001")
                if op=="qq_detail":return {"track_info":dict(sibling,id=130,title="Previous",name="Previous")}
                if op=="qq_artist":return dict(singer_info=singer,songlist=[sibling])
                if op=="qq_lyrics":return dict(qrc=1,lyric="0000",songID=53)
                return dict(result=dict(songs=[]))
            qrc="\n".join(f"[{2500+i*14500},1000]"+"".join(
                    f"{c}({2500+i*14500+j*250},250)" for j,c in enumerate(s)) for i,s in enumerate(TEXT))
            with patch.object(sources,"platform_request",side_effect=ask), \
                 patch.object(sources,"search",return_value=[original]), \
                 patch.object(sources,"unpack_qrc",return_value=qrc.encode()):
                return sources.lookup(self.root,dict(TRACK,track_id=identity,refresh=True)).get("source")
        ref=lambda delay:"\n".join(f"[{sources.stamp(2530+j*14500+delay)}]{line}" for j,line in enumerate(TEXT))
        self.assertEqual(attempt("a",ref(0)),"qq")
        self.assertEqual(attempt("b",ref(2400)),"lrclib")
        self.assertEqual(attempt("c",ref(0),title="Night Sky (Live)"),"lrclib")
        self.assertEqual(attempt("d",ref(0),interval=100),"lrclib")

    def test_split_verse_clock_requires_same_text_across_the_song(self):
        def lrc(offset=0,changed=False):
            lines=[]
            for i,s in enumerate(TEXT):
                p=s+"站在路口"
                if changed and i>=3:p="另一首歌舞"
                lines.append(f"[{sources.stamp(2450+i*14500+offset)}]{p}")
            return "\n".join(lines)
        whole=timeline(lines=[s+"站在路口" for s in TEXT])
        split=whole.replace("(3500,250,0)站","[3500,1000](3500,250,0)站")
        self.assertTrue(sources.same_recording_clock(whole,lrc()))
        self.assertFalse(sources.same_recording_clock(whole,lrc(1800)))
        self.assertFalse(sources.same_recording_clock(whole,lrc(changed=True)))
        self.assertTrue(sources.same_recording_clock(
            split.replace("[3500,1000]","\n[3500,1000]"),lrc()))

    def test_voice_role_artist_can_append_a_verified_romanization(self):
        req=dict(TRACK,artist="デモ")
        detail=dict(singer=[dict(name="デモ")],name="Night Sky",title="Night Sky",
                    _credit_names={"demo project"})
        sources.verify_qq_tags("[ar:デモ (DEMO PROJECT)]",req,detail)
        for alt in ("デモ (OTHER PROJECT)","デモ (Cover)","デモ/Guest"):
            with self.assertRaises(ValueError):
                sources.verify_qq_tags(f"[ar:{alt}]",req,detail)

    def test_translated_concert_requires_the_same_show_and_sung_clock(self):
        request=dict(TRACK, title="Orange Sky -Starlight- Concert version", artist="Ship",
                     album="小船LIVE-星光- at Town Hall")
        byline=dict(name="小船",mid="A1234567890123")
        local=dict(lr_row(),trackName=request["title"],artistName=request["artist"],albumName=request["album"],
                   hasWordSync=False,syncedLyrics="\n".join(
                       f"[{sources.stamp(2510+j*14500)}]{line}" for j,line in enumerate(TEXT)))
        local.pop("lyricsfile")
        translated=dict(local,id=333,albumName="Ship Concert-Starlight- at Town Hall")
        root=self.root/"lyric-cache-v1"
        root.mkdir()
        (root/"amll-index.jsonl").write_text(json.dumps(dict(metadata=[["artists",["小船"]],
            ["musicName",["Earlier"]],["qqMusicId",["22"]]],rawLyricFile="old.ttml")))
        def attempt(i, *, album=request["album"], name="橙色天空 -星光- Live ver.", length=120, delay=0, label=translated):
            candidate=dict(id=39,name=name,title=name,interval=length,singer=[byline],
                           album=dict(name=album,mid="D1234567890123"))
            def api(op,kw):
                if op=="qq_search":raise sources.PlatformError("service_2001")
                if op=="qq_detail":return {"track_info":dict(candidate,id=22,title="Earlier",name="Earlier")}
                if op=="qq_artist":return dict(singer_info=byline,songlist=[candidate])
                if op=="qq_album":return dict(albumMid="D1234567890123",songList=[])
                if op=="qq_lyrics":return dict(qrc=1,songID=39,lyric="0000")
                return dict(result=dict(songs=[]))
            qrc=f"[ar:小船]\n[ti:{name}]\n"+"\n".join(
                f"[{2500+i*14500+delay},1000]"+"".join(
                 f"{c}({2500+i*14500+j*250+delay},250)" for j,c in enumerate(s)) for i,s in enumerate(TEXT))
            with patch.object(sources,"platform_request",side_effect=api), \
                 patch.object(sources,"search",return_value=[local,label]), \
                 patch.object(sources,"unpack_qrc",return_value=qrc.encode()):
                return sources.lookup(self.root,dict(request,track_id=str(i),refresh=True)).get("source")
        self.assertEqual(attempt(1),"qq")
        for i,wrong in enumerate((dict(album="小船LIVE-星光- at Other Hall"),dict(name="橙色天空"),
                                  dict(name="橙色天空 -月光- Live ver."),dict(delay=2300),
                                  dict(length=114),dict(label=dict(translated,albumName="Ship Concert-Starlight- at Ocean Hall")))):
            self.assertNotEqual(attempt(20+i,**wrong),"qq")

    def test_verified_title_pipe_delimiters_do_not_drop_a_performer(self):
        title="Group (Evening(Alt))"
        req=dict(TRACK,title=title)
        detail=dict(title="Group (晚霞) (Evening|Alt)",name="Group",singer=SONG["artists"],_verified_title=title)
        sources.verify_qq_tags("[ti:Group (Evening|Alt)]",req,detail)
        with self.assertRaises(ValueError):
            sources.verify_qq_tags("[ti:Group (Evening|Other)]",req,detail)

    def test_translated_cover_suffix_needs_literal_cover_album_and_duration(self):
        req=dict(TRACK,title="Night Sky (Cover)")
        song=dict(name="Night Sky",title="Night Sky (夜空) (COVER版)",interval=120,
                  album=SONG["album"],singer=SONG["artists"])
        self.assertEqual(sources.release_title(req,song),req["title"])
        sources.verify_qq_tags("[ti:Night Sky]",req,dict(song,_verified_title=req["title"]))
        for change in (dict(title="Night Sky (夜空)"),dict(title="Night Sky (Live) (COVER版)"),
                       dict(interval=118),dict(album=dict(name="Sun")),dict(singer=[dict(name="Other")])):
            alt=dict(song,**change)
            self.assertNotEqual(sources.release_title(req,alt),req["title"])
            with self.assertRaises(ValueError):
                sources.verify_qq_tags("[ti:Night Sky]",req,dict(alt,_verified_title=req["title"]))

    def test_qrc_header_is_metadata_even_when_only_one_credit_follows_it(self):
        text="[ti:Night Sky]\n[ar:Demo]\n[0,900]Night Sky - Demo(0,900)\n[900,1000]词：Other(900,1000)\n"
        song="[2100,800]看(2100,400)你(2500,400)\n[3500,800]唱(3500,400)歌(3900,400)"
        expected=sources.qq_text(song.encode(),TRACK)
        self.assertEqual(sources.qq_text((text+song).encode(),TRACK),expected)
        self.assertIn("Night Sky - the world",sources.qq_text((text.replace(" - Demo"," - the world")+song).encode(),TRACK))

    def test_verified_period_and_fullwidth_waves_do_not_change_the_edition(self):
        for title,other in (("Night Sky (ED long ver.)","Night Sky (ED long ver)"),
                            ("花 ～風～ (edit)","花 〜風〜 (edit)")):
            req=dict(TRACK,title=title)
            detail=dict(SONG,title=other,name=other.split(" (")[0],singer=SONG["artists"],_verified_title=title)
            self.assertEqual(sources.release_title(req,detail),title)
            sources.verify_qq_tags("[ti:"+other+"]",req,detail)
            with self.assertRaises(ValueError):
                sources.verify_qq_tags("[ti:"+other+" (Live)]",req,detail)

    def test_catalog_reuses_a_various_artists_disc_only_for_a_verified_song(self):
        singer=dict(name="Guest",mid="G1234567890123")
        release=dict(name="Paper Boats",mid="A1234567890123")
        self.catalog_route({},album=True)
        calls=[]
        row=dict(id=818,name="Second",title="Second",singer=[singer],interval=120,album=release)
        def lookup(op,fields):
            calls.append((op,fields))
            if op=="qq_album":
                return dict(albumMid=release["mid"],songList=[dict(songInfo=row)])
            if op=="qq_lyrics":
                return dict(songID=818,qrc=1,lyric="0000")
            raise AssertionError((op,fields))
        req=dict(TRACK,artist="Guest",title="Second",album="Paper Boats [Disc 2]",refresh=True,
                 _check_times=lambda s:True)
        with patch.object(sources,"platform_request",side_effect=lookup), \
             patch.object(sources,"unpack_qrc",return_value=b"[ti:Second]\n[ar:Guest]\n[1000,2000]a(1000,500)b(1500,500)"):
            def hit(**kw):
                return sources.qq_by_artist(self.root/"lyric-cache-v1",dict(req,**kw))
            result=hit()
            self.assertEqual(result and result[2],"818")
            self.assertEqual([k for k,_ in calls],["qq_album","qq_lyrics"])
            self.assertNotIn("Paper Boats",str(calls))
            calls.clear()
            for args in [dict(artist="Wrong"),dict(album="Paper Boats Live"),dict(duration=140),
                         dict(title="Second (Remix)")]:
                match=hit(**args)
                self.assertFalse(match and match[1])
            self.assertNotIn("qq_lyrics",dict(calls))

    def test_catalog_reads_at_most_one_continuation_of_the_same_album(self):
        from analyzer.lyric_catalog import Catalog
        release=dict(name="Paper Boats",mid="A1234567890123")
        row=dict(id=818,name="Second",title="Second",singer=[dict(name="Guest")],interval=120,album=release)
        pages=[]
        def lookup(op,args):
            pages.append(dict(args))
            self.assertEqual(op,"qq_album")
            if args.get("begin")==60:
                return dict(albumMid=release["mid"],totalNum=225,songList=[dict(songInfo=row)])
            return dict(albumMid=release["mid"],totalNum=225,
                        songList=[dict(songInfo=dict(row,id=i+1)) for i in range(60)])
        catalog=Catalog(self.root,lookup,sources.save)
        self.assertIn(818,[x["id"] for x in catalog.by_album([row],"paper boats")])
        self.assertEqual(pages,[{"albumMid":release["mid"]},{"albumMid":release["mid"],"begin":60}])
        catalog.by_album([row],"paper boats")
        self.assertEqual(len(pages),2)

    def test_quoted_title_needs_same_artist_title_album_and_duration(self):
        req=dict(TRACK,title="Don't say 'yes'",album="Don't say yes")
        result=dict(SONG,name='Don\'t say "yes"',album=dict(name='Don\'t say "yes"'))
        def attempt(**kwargs):
            data=[dict(result=dict(songs=[dict(result,**kwargs)])),dict(yrc={"lyric":timeline()})]
            with patch.object(sources,"platform_request",side_effect=data):
                return sources.platform_lookup(req,"netease")[0]
        self.assertEqual(attempt(),"word")
        for fields in (dict(name='Dont say "yes"'),dict(duration=121600),dict(album=dict(name="Live")),
                       dict(artists=[dict(name="Artist")]),dict(name="Don't say yes (Cover)")):
            self.assertNotEqual(attempt(**fields),"word")

    def test_one_missing_performer_requires_a_verbatim_local_transcript(self):
        body=[s+"看夜空掉下一朵花" for s in TEXT]
        row=dict(SONG,artists=[dict(name="Demo"),dict(name="Guest")])
        def attempt(reference,**kwargs):
            def network(op,fields):
                self.assertTrue(set(fields)<=set(("s","id","query","songID")))
                if op=="netease_search":return dict(result=dict(songs=[dict(row,**kwargs)]))
                if op=="netease_lyrics":return dict(yrc=dict(lyric=timeline(lines=body).replace(",1000]",",3000]")))
                raise sources.PlatformError("none")
            with patch.object(sources,"platform_request",side_effect=network), \
                 patch.object(sources,"fetch_amll",return_value=[]),patch.object(sources,"search",return_value=[]):
                return sources.lookup(self.root,dict(TRACK,reference=reference,refresh=True,
                                      track_id=str(hash(str((reference,kwargs)))))).get("source")
        self.assertEqual(attempt(body),"netease")
        for alt in (None,body[:4],["错了另一首歌换首歌了"]*8):
            self.assertIsNone(attempt(alt))
        for change in (dict(album=dict(name="Wrong")),dict(duration=121500),dict(name="Night Sky (Live)"),
                       dict(artists=[dict(name="Other"),dict(name="Guest")])):
            self.assertIsNone(attempt(body,**change))

    def test_consistent_pressing_lengths_can_confirm_small_padding_not_another_edition(self):
        cut=dict(SONG,duration=196180)
        second=dict(cut,id=42,duration=196194,album=dict(name="Other"))
        def attempt(track,editions):
            def run(op,args):
                return dict(result=dict(songs=editions)) if op=="netease_search" else dict(lrc=dict(
                    lyric="\n".join("["+sources.stamp(2500+14000*i)+"]"+s for i,s in enumerate(TEXT))))
            with patch.object(sources,"platform_request",side_effect=run):
                return sources.platform_lookup(track,"netease")[0]
        req=dict(TRACK,duration=200)
        self.assertEqual(attempt(req,[cut,second]),"line")
        for cases in ([cut],[second,second],[cut,dict(second,id=41)],[cut,dict(second,duration=196410)],
                      [cut,dict(second,name="Night Sky (Edit)")],[cut,dict(second,artists=[dict(name="Other")])]):
            self.assertNotEqual(attempt(req,cases),"line")
        self.assertNotEqual(attempt(dict(req,duration=201),[cut,second]),"line")

    def test_cross_release_wave_punctuation_does_not_remove_subtitles(self):
        req=dict(TRACK,title="Music Night ～晴れた夜～",duration=200)
        def check(name,album):
            row=dict(SONG,name=name,duration=197100,album=dict(name=album))
            with patch.object(sources,"platform_request",side_effect=[dict(result=dict(songs=[row])),
                              dict(yrc=dict(lyric=timeline()))]):
                return sources.platform_lookup(req,"netease")[0]
        self.assertEqual(check("Music Night 〜晴れた夜","Music Night 〜晴れた夜"),"word")
        self.assertNotEqual(check("Music Night 〜違う夜","Music Night 〜違う夜"),"word")
        self.assertNotEqual(check("Music Night 〜晴れた夜","Other Album"),"word")

    def test_clock_can_distinguish_a_long_live_intro_from_a_different_performance(self):
        song=[s+"見上げた空" for s in TEXT+["听见风声","雨后的街","繁星无数","明天见吧","明天还来","我在桥边"]]
        full=timeline(lines=song)
        lines=["[00:00.50]欢迎来到这里准备开始今天的节目请大家挥动手里的灯光"]+[
            f"[{sources.stamp(2530+14500*j)}]{s}" for j,s in enumerate(song)]+["[03:40.00]谢谢大家我们下次再见"]
        self.assertTrue(sources.same_recording_clock(full,"\n".join(lines)))
        self.assertFalse(sources.same_recording_clock(timeline(1100,lines=song),"\n".join(lines)))

    def test_full_independent_timing_can_break_a_tie_between_translated_copies(self):
        def attempt(confirmation,shift):
            path=self.root/"lyric-cache-v1"
            path.mkdir(exist_ok=True)
            k=[sources.norm(TRACK[n]) for n in ("title","artist","album")]+[120000,TRACK["track_id"]]
            token=sources.hashlib.sha256(json.dumps(k).encode()).hexdigest()
            one=timeline()
            other=timeline().replace("[2500,1000]","[2500,1420]").replace("(3250,250,0)空","(3620,250,0)空")
            choices={"a":dict(id="a",source="amll",quality=4,lyrics=one,version="first"),
                     "b":dict(id="b",source="amll",quality=4,lyrics=other,version="second")}
            if confirmation:
                choices["c"]=dict(id="c",source="qq",quality=3,lyrics=timeline(shift),version="third")
            (path/(token+".json")).write_text(json.dumps(choices))
            return sources.lookup(self.root,dict(TRACK,online=False))
        self.assertIn("lyrics",attempt(True,30))
        self.assertNotIn("lyrics",attempt(False,0))
        self.assertNotIn("lyrics",attempt(True,1400))

    def test_complete_local_text_beats_a_slightly_finer_copy_with_foreign_lines(self):
        # Both have >= 97% independently timed units. The exact one wins
        # because the other invents a sung phrase and doubles up verse lines.
        body=[s+"路口窗前走过好多人影子很长" for s in TEXT]
        def clock(lines):
            return timeline(lines=lines).replace(",1000]",",7200]")
        correct=clock(body).replace("(2500,250,0)看(2750,250,0)见","(2500,500,0)看见")
        newer=clock([body[0]+"回头"]+body[1:])
        def order(lyric):
            versions=[dict(id="same",quality=3,source="qq",lyrics=lyric),
                      dict(id="other",quality=3,source="netease",lyrics=newer)]
            return sources.version_ranks(versions,["Night Sky - Demo","作曲：Writer","词：Writer"]+body)
        rank=order(correct)
        self.assertGreater(rank["same"],rank["other"])
        words=timeline(group=2,lines=body).replace(",1000]",",7200]")
        rank=order(words)
        self.assertLess(rank["same"],rank["other"])

    def test_public_catalog_is_parsed_once_per_revision_including_invalid_rows(self):
        def entry(name,artist,song):
            return json.dumps(dict(metadata=[["artists",[artist]],["musicName",[name]],
                ["album",[TRACK["album"]]],["qqMusicId",[str(song)]]],rawLyricFile="record.ttml"))
        index=self.root/"amll-index.jsonl"
        index.write_text("\n".join(["{bad",entry("Night Sky","Demo",25),entry("Second","Demo",42)]))
        with patch.object(sources.json,"loads",wraps=json.loads) as loads, \
             patch.object(sources,"get_bytes",return_value=b"ttml"):
            self.assertEqual(sources.indexed_qq(self.root,TRACK),25)
            self.assertEqual(sources.artist_anchor(self.root,dict(TRACK,title="Third"))[1],"demo")
            self.assertEqual(len(sources.fetch_amll(self.root,TRACK)),1)
            self.assertEqual(loads.call_count,3)
            index.write_text(entry("Night Sky","Demo",70))
            self.assertEqual(sources.indexed_qq(self.root,TRACK),70)
            self.assertIsNone(sources.indexed_qq(self.root,dict(TRACK,title="Second")))
            self.assertEqual(loads.call_count,4)

    @staticmethod
    def qrc_body(name,credits,delay=0):
        return (f"[ti:{name}]\n[ar:{credits}]\n"+"\n".join(
            f"[{2500+i*14500+delay},1000]"+"".join(
                f"{c}({2500+i*14500+j*250+delay},250)" for j,c in enumerate(s)) for i,s in enumerate(TEXT))).encode()

    def lookup_hint(self, *, tag="1", artist="Demo", title="Night Sky", detail=None, by_artist=False,
                    suggested="Demo", key="A1234567890123", lyric_artist=None, lyric_title=None,
                    delay=0, denied=False, secret="do-not-upload", refresh=False, online=True):
        calls=[]
        master=dict(mid="A1234567890123",id=73,name="Night Sky",title="Night Sky",interval=120,
                    singer=[dict(name="Demo",mid="B1234567890123")],album=dict(name="Paper Boats",mid="R1234567890123"))
        master.update(detail or {})
        lrc="\n".join("["+sources.stamp(2510+j*14500)+"]"+line for j,line in enumerate(TEXT))
        def service(op,params):
            calls.append((op,params))
            if op=="qq_search":raise sources.PlatformError("http_403" if denied else "service_2001")
            if op=="netease_search":return {"result":{"songs":[]}}
            if op=="qq_suggest":
                if by_artist:
                    return dict(singer=dict(itemlist=[dict(mid="B1234567890123",name=suggested)]))
                return dict(song=dict(itemlist=[dict(mid="M1234567890123",name="Night Sky",singer="Another"),
                                                dict(mid=key,name="Night Sky",singer=suggested)]))
            if op=="qq_detail" and params=={"song_mid":key}:return dict(track_info=master)
            if op=="qq_artist" and params=={"singermid":"B1234567890123"}:
                return dict(singer_info=dict(mid="B1234567890123",name=suggested),songlist=[master])
            if op=="qq_lyrics" and params=={"songID":73}:return dict(songID=73,qrc=1,lyric="0000")
            raise AssertionError((op,params))
        req=dict(TRACK,title=title,artist=artist,track_id=tag+secret,online=online,refresh=refresh,
                 reference=TEXT,isrc="XX1234567890")
        peer=dict(trackName=title,artistName=artist,albumName=TRACK["album"],id=33,duration=120,syncedLyrics=lrc)
        with patch.object(sources,"platform_request",side_effect=service), \
             patch.object(sources,"fetch_amll",return_value=[]),patch.object(sources,"search",return_value=[peer]), \
             patch.object(sources,"unpack_qrc",return_value=self.qrc_body(lyric_title or title,lyric_artist or artist,delay)):
            return sources.lookup(self.root,req),calls

    def test_suggestions_are_never_song_ids_without_detail_validation(self):
        hit,actions=self.lookup_hint()
        self.assertEqual((hit.get("source"),hit.get("version")),("qq","73"))
        self.assertEqual([args for name,args in actions if name=="qq_detail"],[{"song_mid":"A1234567890123"}])
        self.assertEqual([args for name,args in actions if name=="qq_suggest"],[{"key":"Demo"}])
        for secret in ("Paper Boats","do-not-upload","XX1234567890","看见天空"):
            self.assertNotIn(secret,str(actions))
        again,actions=self.lookup_hint(tag="another")
        self.assertEqual(again.get("source"),"qq")
        self.assertFalse({"qq_suggest","qq_detail"}&set(dict(actions)))
        for i,changes in enumerate([dict(detail=dict(mid="X1234567890123")),dict(detail=dict(interval=98)),
                  dict(detail=dict(isrc="XY1234567890")),dict(detail=dict(title="Night Sky (Cover)")),
                  dict(detail=dict(singer=[dict(name="Another")])),dict(key="../other"),dict(suggested="Other")]):
            wrong,calls=self.lookup_hint(tag=str(20+i),refresh=True,**changes)
            self.assertNotIn("qq_lyrics",dict(calls))
            self.assertNotEqual(wrong.get("source"),"qq")
        for options in [dict(denied=True,refresh=True),dict(online=False)]:
            _,calls=self.lookup_hint(tag="empty",**options)
            self.assertNotIn("qq_suggest",dict(calls))

    def test_public_suggestions_are_read_only_limited_and_anonymous(self):
        with patch("requests.request") as request:
            reply=request.return_value.__enter__.return_value
            reply.status_code=200
            reply.iter_content.return_value=[b'{"code":0,"subcode":0,"data":{"song":{"itemlist":[]}}}']
            self.assertEqual(sources.platform_request("qq_suggest",dict(key="Demo")),{"song":{"itemlist":[]}})
            args,kwargs=request.call_args
            self.assertEqual(args,("GET","https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg"))
            self.assertEqual(kwargs["params"],{"key":"Demo","format":"json"})
            self.assertFalse(kwargs["allow_redirects"])
            self.assertFalse(set(kwargs["headers"])&{"Cookie","Authorization"})
            reply.iter_content.return_value=[b"x"*(sources.LIMIT+1)]
            with self.assertRaises(ValueError):
                sources.platform_request("qq_suggest",dict(key="Demo"))

    def test_role_credit_link_requires_each_singer_and_independent_clock(self):
        role="あさ(cv.小島月)"
        req=dict(artist="Demo (Band), "+role,by_artist=True,lyric_artist="Demo/"+role,
                 detail=dict(singer=[dict(name="Demo",mid="B1234567890123"),dict(name="小島月")]))
        result,calls=self.lookup_hint(**req)
        self.assertEqual(result.get("source"),"qq")
        self.assertIn("qq_artist",dict(calls))
        for i,change in enumerate([dict(delay=2300),dict(lyric_artist="Demo/Other"),
                                  dict(detail=dict(singer=[dict(name="Demo",mid="B1234567890123")])),
                                  dict(detail=dict(title="Night Sky (Live)"))]):
            wrong,_=self.lookup_hint(**dict(req,tag=str(i+51),refresh=True,**change))
            self.assertNotEqual(wrong.get("source"),"qq")

    def test_tagged_guest_reading_requires_matching_public_billing_and_kana(self):
        singer=[dict(name="Demo"),dict(name="早見花",title="早見花 (はやみ はな)")]
        req=dict(title="Night Sky(feat.朝(CV：早見花))",suggested="Demo/早見花",
                 detail=dict(singer=singer),lyric_title="Night Sky",lyric_artist="Demo/早见花 (はやみ はな)")
        self.assertEqual(self.lookup_hint(**req)[0].get("source"),"qq")
        for i,alt in enumerate([dict(lyric_artist="Demo/早见花 (はやみ ゆめ)"),
                    dict(lyric_artist="Demo/早见花"),dict(lyric_artist="Other/早见花 (はやみ はな)"),
                    dict(delay=2000),dict(detail=dict(singer=[dict(name="Demo")]))]):
            self.assertNotEqual(self.lookup_hint(**dict(req,tag=str(i+81),refresh=True,**alt))[0].get("source"),"qq")

    def test_compilation_role_needs_album_and_original_credits_in_file(self):
        actor="花(cv.春野空)"
        req=dict(artist="日本群星&Writer&"+actor,suggested="Music Studio/春野空",
                 detail=dict(singer=[dict(name="Music Studio"),dict(name="春野空")]),
                 lyric_artist="日本群星 (オムニバス)/Writer/"+actor)
        self.assertEqual(self.lookup_hint(**req)[0].get("source"),"qq")
        for i,alt in enumerate([dict(lyric_artist="Other/"+actor),dict(delay=2200),
                               dict(detail=dict(singer=[dict(name="Another")]))]):
            self.assertNotEqual(self.lookup_hint(**dict(req,tag=str(i+91),refresh=True,**alt))[0].get("source"),"qq")

    def test_qrc_literal_quotes_cannot_cut_the_rest_of_the_song_or_merge_a_second_language(self):
        body=('[100,800]我(100,400)说(500,400)\n[1200,500]"(1200,20)走(1220,450)"(1670,30)\n'
              '[1800,700]今(1800,300)天(2100,400)\n[2600,1000]回(2600,500)家(3100,500)')
        doc='<Lyric_1 LyricContent="'+body+'"/>\n<Lyric_2 LyricContent="[1200,600]Other(1200,600)"/>'
        parsed=lyrics.convert(doc.encode(),"qrc")
        self.assertIn('[1200,500](1200,20,0)"(1220,450,0)走(1670,30,0)"',parsed)
        self.assertIn('[2600,1000]',parsed)
        self.assertNotIn("Other",parsed)
        self.assertEqual(parsed,lyrics.convert(doc.replace(']"(',']&quot;(').encode(),"qrc"))

    def test_remix_suffix_preserves_every_named_version_component(self):
        req=dict(TRACK,title="空 (朝&夜 ver.) [Star Remix]")
        detail=dict(name="空",title="空 (Sky) (朝&夜 ver.|Star Remix)")
        self.assertEqual(sources.release_title(req,detail),req["title"])
        for change in ("空 (Sky) (夜 ver.|Star Remix)","空 (Sky) (朝&夜 ver.|Live)","空 (朝&夜 ver.)"):
            self.assertNotEqual(sources.release_title(req,dict(detail,title=change)),req["title"])

    def test_role_list_in_remix_title_may_only_be_omitted_for_the_identical_duet(self):
        singer=[dict(name="Demo",mid="B1234567890123"),dict(name="春野空"),dict(name="冬野空")]
        args=dict(artist="Demo (Band), 朝(cv.春野空) & 夜(cv.冬野空)",title="空 (朝&夜 ver.) [Star Remix]",
                  detail=dict(singer=singer,name="空 (朝&夜 ver.)",title="空 (朝&夜 ver.) (Sky) (Star Remix)"),
                  by_artist=True,lyric_title="空 (Star Remix)",lyric_artist="Demo/朝(cv.春野空)/夜(cv.冬野空)")
        self.assertEqual(self.lookup_hint(**args)[0].get("source"),"qq")
        for i,alt in enumerate([dict(lyric_artist="Demo/朝(cv.春野空)"),dict(lyric_title="空 (Other Remix)"),
                                dict(lyric_title="空 (他 ver.) (Star Remix)"),dict(delay=2500)]):
            self.assertNotEqual(self.lookup_hint(**dict(args,tag=str(i+120),refresh=True,**alt))[0].get("source"),"qq")

    def test_padding_needs_stable_drift_and_a_song_wide_unambiguous_clock(self):
        song=TEXT+["又见云霞","飞向远方","新的那天","风吹依旧","等你回来","一起唱歌"]
        raw=timeline(lines=song)
        def peer(shift=470,noise=0,short=False):
            return "\n".join(f"[{sources.stamp(2500+i*14500-shift+(noise if i%2 else 0))}]{s}"
                             for i,s in enumerate(song[:8] if short else song))
        req=dict(TRACK,duration=205,_check_times=lambda _:False,_peers=[peer()])
        release=dict(id=52,name=TRACK["title"],title=TRACK["title"],singer=SONG["artists"],
                     interval=201,album=SONG["album"])
        blob="\n".join(f"[{2500+i*14500},1000]"+"".join(
                 f"{c}({2500+i*14500+j*250},250)" for j,c in enumerate(s)) for i,s in enumerate(song))
        def check(ref,**updates):
            edition=dict(req,_qq_rows=[dict(release,**updates)],_peers=[ref])
            with patch.object(sources,"platform_request",return_value=dict(qrc=1,lyric="0000",songID=52)), \
                 patch.object(sources,"unpack_qrc",return_value=blob.encode()):
                return sources.platform_lookup(edition,"qq")
        self.assertEqual(check(peer())[1],timeline(-470,lines=song))
        for ref in [peer(shift=1100),peer(noise=520),peer(short=True),peer().replace("天","变")]:
            self.assertNotEqual(check(ref)[0],"word")
        for change in (dict(album=dict(name="Different")),dict(interval=194),dict(title="Night Sky (Acoustic)")):
            self.assertNotEqual(check(peer(),**change)[0],"word")

    def test_stale_album_credits_need_exact_solo_header_text_and_clock(self):
        actor="あさ(cv.小島月)"
        title="Night Sky (あさ ver.)"
        detail=dict(name="Night Sky",title=title,singer=[dict(name="Demo",mid="B1234567890123"),dict(name="小島月")])
        raw=self.qrc_body("Night Sky","日本群星 (オムニバス)/Demo/"+actor+"/よる(cv.山田星)").decode()
        header="[0,1000]Night Sky (あさ ver.) - Demo/"+actor+"(0,1000)\n"
        blob=raw.replace("[2500,",header+"[2500,")
        ref="\n".join(f"[{sources.stamp(2500+i*14500)}]{s}" for i,s in enumerate(TEXT))
        row=dict(detail,album=SONG["album"],interval=120,id=81)
        def match(body,**kwargs):
            req=dict(TRACK,artist="Demo (Band), "+actor,title=title,_qq_rows=[row],_peers=[ref],
                     _check_times=lambda x:sources.same_recording_clock(x,ref))
            with patch.object(sources,"platform_request",return_value=dict(qrc=1,lyric="0000",songID=81)), \
                 patch.object(sources,"unpack_qrc",return_value=body.encode()):
                return sources.platform_lookup(dict(req,**kwargs),"qq")[0]
        self.assertEqual(match(blob),"word")
        self.assertEqual(match("[offset:0]\n"+blob),"word")
        for bad in (raw,blob.replace("あさ ver.","よる ver."),blob.replace("Demo/","Other/"),
                    blob.replace("]看","]天"),blob.replace("[ti:Night Sky]","[ti:Other]")):
            self.assertNotEqual(match(bad),"word")
        self.assertNotEqual(match(blob,_check_times=lambda _:False),"word")
        self.assertNotEqual(match(blob,album="Other"),"word")

    def test_short_recording_can_find_an_artist_without_a_previous_album_play(self):
        t=dict(TRACK,title="Night Sky (short ver.)",duration=29)
        byline=dict(name="Demo",mid="A1234567890123")
        line="\n".join(f"[{sources.stamp(i*6200+1200)}]{s}" for i,s in enumerate(TEXT[:4]))
        peer=dict(trackName=t["title"],artistName=t["artist"],albumName=t["album"],duration=29,id=3,syncedLyrics=line)
        take=dict(name="Night Sky",title=t["title"],singer=[byline],id=563,interval=29,album=SONG["album"])
        def catalog(op,args):
            if op=="qq_search":raise sources.PlatformError("service_2001")
            if op=="netease_search":return dict(result=dict(songs=[]))
            if op=="qq_suggest":return dict(singer=dict(itemlist=[byline]))
            if op=="qq_artist":return dict(singer_info=byline,songlist=[take])
            if op=="qq_lyrics":return dict(qrc=1,songID=563,lyric="0000")
            raise AssertionError(op)
        data=("[ti:"+t["title"]+"]\n[ar:Demo]\n"+"\n".join(
            f"[{1200+i*6200},1000]"+"".join(f"{c}({1200+i*6200+j*250},250)" for j,c in enumerate(s))
            for i,s in enumerate(TEXT[:4]))).encode()
        with patch.object(sources,"platform_request",side_effect=catalog), \
             patch.object(sources,"fetch_amll",return_value=[]),patch.object(sources,"search",return_value=[peer]), \
             patch.object(sources,"unpack_qrc",return_value=data):
            self.assertEqual(sources.lookup(self.root,t).get("source"),"qq")
            take["title"]="Night Sky (Instrumental)"
            self.assertNotEqual(sources.lookup(self.root,dict(t,refresh=True,track_id="other")).get("source"),"qq")

    def test_deferred_performer_is_retried_once_when_local_words_arrive(self):
        body=[s+"看夜空掉下一朵花" for s in TEXT]
        row=dict(SONG,artists=[dict(name="Demo"),dict(name="Guest")])
        def catalog(op,args):
            if op=="qq_search":raise sources.PlatformError("service_2001")
            if op=="netease_search":return dict(result=dict(songs=[row]))
            if op=="netease_lyrics":return dict(yrc=dict(lyric=timeline(lines=body).replace(",1000]",",3000]")))
            raise AssertionError(op)
        with patch.object(sources,"platform_request",side_effect=catalog) as api, \
             patch.object(sources,"fetch_amll",return_value=[]),patch.object(sources,"search",return_value=[]):
            self.assertFalse(sources.lookup(self.root,TRACK).get("lyrics"))
            n=api.call_count
            self.assertFalse(sources.lookup(self.root,TRACK).get("lyrics"))
            self.assertEqual(api.call_count,n)
            self.assertEqual(sources.lookup(self.root,dict(TRACK,reference=body)).get("source"),"netease")
            n=api.call_count
            self.assertEqual(sources.lookup(self.root,dict(TRACK,reference=body)).get("source"),"netease")
            self.assertEqual(api.call_count,n)
            for path in self.root.rglob("*.retry"):
                self.assertNotIn(body[0].encode(),path.read_bytes())

    def test_one_conclusive_empty_search_and_one_offline_read_do_not_loop(self):
        with patch.object(sources,"fetch_amll",return_value=[]),patch.object(sources,"search",return_value=[]), \
             patch.object(sources,"platform_lookup",return_value=("none","","")) as call:
            first=sources.lookup(self.root,TRACK)
            self.assertFalse(first.get("lyrics"))
            self.assertFalse(sources.lookup(self.root,TRACK).get("lyrics"))
            self.assertEqual(call.call_count,2)
            sources.lookup(self.root,dict(TRACK,online=False,refresh=True))
            self.assertEqual(call.call_count,2)
            sources.lookup(self.root,dict(TRACK,refresh=True))
            self.assertEqual(call.call_count,4)

    def test_only_lr_line_cache_backs_off_after_transient_catalog_errors(self):
        peer=dict(lr_row(),hasWordSync=False,syncedLyrics="\n".join(f"[{sources.stamp(2000+i*14000)}]{s}"
                                                                  for i,s in enumerate(TEXT)))
        with patch.object(sources,"fetch_amll",return_value=[]),patch.object(sources,"search",return_value=[peer]), \
             patch.object(sources,"platform_lookup",side_effect=sources.PlatformError("http_503")) as call:
            line=sources.lookup(self.root,TRACK)
            self.assertEqual(line.get("quality"),2)
            self.assertEqual(sources.lookup(self.root,TRACK)["id"],line["id"])
            self.assertEqual(call.call_count,2)
            self.assertEqual(sources.lookup(self.root,dict(TRACK,refresh=True))["id"],line["id"])
            self.assertEqual(call.call_count,4)

    def test_almost_complete_prefetch_still_checks_deferred_finer_edition_once(self):
        almost = timeline().replace("(2500,250,0)看(2750,250,0)见", "(2500,500,0)看见")
        fine = sources.lyricsfile(lr_row()["lyricsfile"])
        def alternate(folder, req):
            if not req.get("_verify_text"):
                req["_defer"].append(True)
                return []
            return [(b"fixture", "finer.ttml", [], [], True)]
        with patch.object(sources, "search", return_value=[]) as web, \
             patch.object(sources, "platform_lookup", side_effect=lambda req, who:
                          ("word", almost, "41") if who=="netease" else ("none", "", "")), \
             patch.object(sources, "fetch_amll", side_effect=alternate), \
             patch.object(sources, "ttml", return_value=(fine, 120)):
            self.assertEqual(sources.lookup(self.root, TRACK)["lyrics"], almost)
            req = dict(TRACK, reference=TEXT)
            for _ in range(2):
                self.assertEqual(sources.lookup(self.root, req)["lyrics"], fine)
            self.assertEqual(web.call_count, 2)

    def test_prefetched_last_sung_timestamp_can_be_checked_against_live_text(self):
        almost = timeline().replace("(2500,250,0)看(2750,250,0)见", "(2500,500,0)看见")
        fine = sources.lyricsfile(lr_row()["lyricsfile"])
        with patch.object(sources, "search", return_value=[]), \
             patch.object(sources, "platform_lookup", side_effect=lambda req, who:
                          ("word", almost, "41") if who=="netease" else ("none", "", "")), \
             patch.object(sources, "fetch_amll", return_value=[(b"fixture", "early.ttml", ["42"], [])]), \
             patch.object(sources, "ttml", return_value=(fine, 105)):
            self.assertEqual(sources.lookup(self.root, TRACK)["lyrics"], almost)
            self.assertEqual(sources.lookup(self.root, dict(TRACK, reference=TEXT))["lyrics"], fine)

    def test_automatic_timing_can_use_a_measured_inner_onset_without_replacing_the_source(self):
        main = timeline().replace("(2500,250,0)看(2750,250,0)见", "(2500,500,0)看见")
        other = lr_row(-140)
        body = json.loads(other["lyricsfile"])
        head = body["lines"][0]["words"]
        head[0]["end_ms"] = head[1]["start_ms"] = 2540  # 180ms, not half the group
        for line in body["lines"][1:3]:
            line["words"][:2] = [dict(text=line["text"][:2], start_ms=line["start_ms"], end_ms=line["start_ms"]+500)]
        other["lyricsfile"] = json.dumps(body)
        expected = main.replace("(2500,500,0)看见", "(2500,180,0)看(2680,320,0)见")
        with patch.object(sources, "fetch_amll", return_value=[]), \
             patch.object(sources, "search", return_value=[other]), \
             patch.object(sources, "platform_lookup", side_effect=lambda req, who:
                          ("word", main, "41") if who=="netease" else ("none", "", "")):
            live = sources.lookup(self.root, TRACK)
        self.assertEqual(live["source"], "netease")
        self.assertEqual(live["lyrics"], expected)
        self.assertEqual(live["timing_sources"], ["lrclib"])
        no_network = dict(TRACK, online=False)
        self.assertEqual(sources.lookup(self.root, no_network)["lyrics"], expected)
        chosen = sources.lookup(self.root, dict(no_network, choice=live["id"]))
        self.assertEqual(chosen["lyrics"], main)
        self.assertNotIn("timing_sources", chosen)
        stored = json.loads(next((self.root / "lyric-cache-v1").glob("*.json")).read_bytes())
        self.assertEqual(stored[live["id"]]["lyrics"], main)

    def test_finer_peers_cannot_invent_timing_or_override_a_disagreement(self):
        main = timeline().replace("(2500,250,0)看(2750,250,0)见", "(2500,500,0)看见")
        def take(*texts):
            primary = dict(id="raw", source="qq", quality=3, lyrics=main)
            copies = [dict(id=str(i), source=src, quality=3, lyrics=text)
                      for i, (src,text) in enumerate(texts)]
            ranks = sources.version_ranks([primary, *copies], TEXT)
            out = dict(primary)
            sources.refine_timing(out, copies, ranks)
            return out["lyrics"]
        wrong = timeline().replace("天空", "陌路").replace("见", "错")
        self.assertEqual(take(("netease", wrong)), main)
        self.assertEqual(take(("qq", timeline())), main)
        self.assertEqual(take(("amll", timeline(3000))), main)
        self.assertEqual(take(("amll", timeline().replace("(2750,250,0)", "(2999,1,0)"))), main)
        conflict = timeline().replace("(2500,250,0)看(2750,250,0)见", "(2500,120,0)看(2620,380,0)见")
        self.assertEqual(take(("amll", timeline()), ("netease", conflict)), main)
        self.assertEqual(take(("netease", timeline())), timeline())

    def test_a_late_reissue_can_win_without_more_downloads(self):
        same = [dict(SONG, id=i) for i in (41,42,43)]
        unrelated = [dict(SONG, id=900+i, name=f"Other {i}") for i in range(18)]
        later = dict(SONG, id=58, duration=120300, album={"name":"Another pressing"})
        ids = []
        def fetch(op, fields):
            if op == "netease_search":
                return {"result":{"songs":same+unrelated+[later]}}
            ids.append(fields["id"])
            return {"yrc":{"lyric":timeline()}} if ids[-1]==58 else {"lrc":{"lyric":"[00:10]line only"}}
        with patch.object(sources, "platform_request", side_effect=fetch):
            self.assertEqual(sources.platform_lookup(TRACK, "netease"), ("word", timeline(), "58"))
        self.assertEqual(ids, [41,42,58])


    def test_same_release_prefers_independent_onsets_over_grouped_yrc(self):
        data = dict(yrc=dict(lyric=timeline(group=2)), klyric=dict(lyric=timeline()))
        with patch.object(sources, "platform_request", side_effect=[dict(result=dict(songs=[SONG])),data]):
            self.assertEqual(sources.platform_lookup(TRACK,"netease"),("word",timeline(),"41"))

    def test_second_title_can_upgrade_a_verified_line_without_repeating_an_id(self):
        track = dict(TRACK, title="夜空 Night Sky")
        primary = dict(SONG,name=track["title"])
        other = dict(SONG,id=56)
        text = "\n".join("["+sources.stamp(2500+i*14500)+"]"+s for i,s in enumerate(TEXT))
        def attempt(change):
            actions=[]
            def api(op,params):
                actions.append(params)
                if op=="netease_search":
                    return dict(result=dict(songs=[primary] if len(actions)==1 else [primary,other|change]))
                if params["id"]==41:return {"lrc":{"lyric":text}}
                return {"yrc":{"lyric":timeline()}}
            with patch.object(sources,"platform_request",side_effect=api):
                return sources.platform_lookup(track,"netease"),actions
        hit,calls=attempt({})
        self.assertEqual(hit,("word",timeline(),"56"))
        self.assertEqual(calls,[{"s":"夜空 Night Sky Demo"},{"id":41},{"s":"Night Sky Demo"},{"id":56}])
        for edit in [dict(duration=123000),dict(name="Night Sky - Live"),
                     dict(artists=[dict(name="Another")]),dict(album=dict(name="Other"))]:
            self.assertEqual(attempt(edit)[0],("line",text,"41"))

    def test_local_disc_and_verified_partial_credit_need_consistent_words(self):
        body=[s+"仰头看夜空与风里的星光" for s in TEXT]
        req=dict(TRACK,title="夜空 (青い空)",album="夜空 原声集 [Disc 1]",
                 _reference=sources.text_evidence(body))
        row=dict(SONG, name="夜空（青い空）",album=dict(name="夜空 (原声集)"),
                 artists=[dict(name="Demo"),dict(name="Band")])
        def fetch(t,**changes):
            with patch.object(sources,"platform_request",side_effect=[
                    dict(result=dict(songs=[row|changes])),
                    dict(yrc=dict(lyric=timeline(lines=body).replace(",1000]",",3500]")))]):
                return sources.platform_lookup(t,"netease")[0]
        self.assertEqual(fetch(req),"word")
        for t in [dict(req,_reference=None),dict(req,_reference=sources.text_evidence(TEXT)),
                  dict(req,title="夜空 (Live)"),dict(req,album="夜空"),dict(req,artist="Other")]:
            self.assertNotEqual(fetch(t),"word")
        self.assertNotEqual(fetch(req,duration=120900),"word")

    def test_bilingual_alias_handles_punctuation_and_single_latin_word_only_with_strict_identity(self):
        for title,short in [("月之歌 — Luna","Luna"), ("琴弦呀，琴弦 O Strings, My Strings","琴弦呀，琴弦"),
                            ("星之诗 Étoiles du soir","Étoiles du soir"),("星之诗（Star Song）","Star Song")]:
            req=dict(TRACK,title=title)
            for artist,same,delta,expected in [("Demo",True,.8,True),("Other",True,.8,False),
                                               ("Demo",True,1.2,False),("Demo",False,0,False)]:
                with self.subTest(title=title,artist=artist,same=same,delta=delta):
                    self.assertEqual(sources.same_alias(req,short,artist,same,delta),expected)
        for title in ("夜空 Night Sky (Live)","夜空 Instrumental","夜空 Radio Edit","夜空 (Piano Version)","夜空 Remix"):
            self.assertFalse(sources.same_alias(dict(TRACK,title=title),"夜空","Demo",True,.2))

    def test_qq_artist_first_page_does_not_mask_title_result_or_request_singer_twice(self):
        master=dict(mid="A1234567890123",id=73,name="Night Sky",title="Night Sky",interval=120,
                    singer=[dict(name="Demo",mid="B1234567890123")],album={"name":"Paper Boats"})
        calls=[]
        def api(op,fields):
            calls.append((op,fields))
            if op=="qq_suggest":
                if fields["key"]=="Demo":
                    return dict(singer=dict(itemlist=[dict(mid="B1234567890123",name="Demo")]))
                return dict(song=dict(itemlist=[dict(mid=master["mid"],name="Night Sky",singer="Demo")]))
            if op=="qq_artist":
                return dict(singer_info=master["singer"][0],
                            songlist=[dict(master,id=74,name="Different",title="Different")])
            if op=="qq_detail":return dict(track_info=master)
            if op=="qq_lyrics":return dict(qrc=1,lyric="0000",songID=73)
            raise AssertionError(op)
        with patch.object(sources,"platform_request",side_effect=api), \
             patch.object(sources,"unpack_qrc",return_value=self.qrc_body("Night Sky","Demo")):
            result=sources.suggested_qq(self.root,dict(TRACK,_check_times=lambda text:True))
        self.assertEqual(result[0],"word")
        self.assertEqual([a for op,a in calls if op=="qq_suggest"],[{"key":"Demo"},{"key":"Night Sky"}])
        self.assertEqual([a for op,a in calls if op=="qq_lyrics"],[{"songID":73}])

    def test_catalog_artist_link_with_no_recording_still_tries_verified_title(self):
        peer=dict(trackName="Night Sky",artistName="Demo",albumName="Paper Boats",id=101,duration=120,
                  syncedLyrics="\n".join("["+sources.stamp(2500+i*14500)+"]"+s for i,s in enumerate(TEXT)))
        with patch.object(sources,"artist_anchor",return_value=("123","demo",set())), \
             patch.object(sources,"platform_lookup",side_effect=lambda r,n:("service_2001" if n=="qq" else "none","","")), \
             patch.object(sources,"qq_by_artist",return_value=("mismatch","","")), \
             patch.object(sources,"suggested_qq",return_value=("word",timeline(),"71")) as hints, \
             patch.object(sources,"fetch_amll",return_value=[]),patch.object(sources,"search",return_value=[peer]):
            self.assertEqual(sources.lookup(self.root,TRACK)["source"],"qq")
            hints.assert_called_once()

    def test_personnel_only_timing_rejected_in_live_and_legacy_cache_but_manual_pin_survives(self):
        lines=["指挥Conductor:Someone","乐队Orchestra:Ensemble","录音棚Recording Studio:Hall",
               "工程师ProTools Operator:Somebody","混音Mixing Engineer:Engineer","母带Mastering Engineer:Name"]
        text=timeline(lines=lines).replace(",1000]",",10000]")
        with patch.object(sources,"platform_request",side_effect=[dict(result=dict(songs=[SONG])),
                      dict(yrc=dict(lyric=text))]):
            self.assertNotEqual(sources.platform_lookup(TRACK,"netease")[0],"word")
        with patch.object(sources,"fetch_amll",return_value=[]),patch.object(sources,"search",return_value=[]), \
             patch.object(sources,"platform_lookup",side_effect=lambda t,n:("word",timeline(),"43") if n=="netease" else ("none","","")):
            first=sources.lookup(self.root,TRACK)
        path=next((self.root/"lyric-cache-v1").glob("*.json"))
        records=json.loads(path.read_bytes())
        records[first["id"]]["lyrics"]=text
        path.write_text(json.dumps(records),encoding="utf-8")
        self.assertNotIn("lyrics",sources.lookup(self.root,dict(TRACK,online=False)))
        self.assertEqual(sources.lookup(self.root,dict(TRACK,online=False,choice=first["id"]))["lyrics"],text)

    def test_album_and_cast_reordered_cache_never_shares_a_user_choice_or_wrong_recording(self):
        song=dict(lr_row(),artistName="Guest, Demo")
        first=self.lr([song],artist="Demo/Guest",track_id="copy|1",isrc="AA1234567890")
        self.assertEqual(first["quality"],3)
        query=dict(TRACK,artist="Guest & Demo",isrc="AA1234567890",track_id="copy|1",online=False)
        self.assertEqual(sources.lookup(self.root,query).get("lyrics"),first["lyrics"])
        for change in [dict(track_id="copy|0"),dict(artist="Demo"),dict(duration=121),
                       dict(title="Night Sky (Live)"),dict(isrc="AA1234567891"),dict(album="Else")]:
            self.assertNotIn("lyrics",sources.lookup(self.root,query|change))


    def amll_probe(self, *, attributes=None, name="fixture.ttml", end=106, **changes):
        metadata=dict(musicName=["夜空","Night Sky"],artists=["Demo"],album=["Paper Boats"],
                      ncmMusicId=["954321"],isrc=["XA1234567890"])
        metadata.update(attributes or {})
        raw=json.dumps(dict(metadata=list(metadata.items()),rawLyricFile=name)).encode()
        text="\n".join(f"[{sources.stamp(i*14000+2000)}]<{sources.stamp(i*14000+2000)}>one "
                       f"<{sources.stamp(i*14000+2500)}>two{i}<{sources.stamp(end*1000 if i==7 else i*14000+3000)}>"
                       for i in range(8))
        with patch.object(sources,"get_bytes",side_effect=[raw,b"fixture"]) as fetch, \
             patch.object(sources,"search",return_value=[]) as lr, \
             patch.object(sources,"platform_request",return_value={"result":{"songs":[]}}) as web, \
             patch.object(sources,"ttml",return_value=(text,end)):
            req=dict(TRACK,title="夜空 Night Sky",netease_id="954321",platforms=False)
            ans=sources.lookup(self.root/str(len(list(self.root.iterdir()))),req|changes)
            self.assertNotIn("954321",str([fetch.call_args_list,lr.call_args_list,web.call_args_list]))
            return ans

    def test_catalog_rejoins_two_declared_titles_with_an_exact_recording_and_a_short_outro(self):
        self.assertEqual(self.amll_probe().get("source"),"amll")
        self.assertEqual(self.amll_probe(netease_id="",isrc="XA-123-45-67890").get("source"),"amll")
        for change in [dict(netease_id=""),dict(netease_id="0"),dict(netease_id="954322"),
                       dict(netease_id="954321/secret"),dict(isrc="XA1234567891"),dict(duration=99),
                       dict(duration=160),dict(title="夜空 Night Sky (Live)"),dict(artist="Demo & Guest"),
                       dict(attributes={"musicName":["Night Sky","月光"]}),dict(attributes={"artists":["Other"]})]:
            with self.subTest(change=change):
                self.assertNotIn("lyrics",self.amll_probe(**change))

    def test_full_title_uses_the_tag_only_locally_and_preserves_arrangement(self):
        attrs=dict(musicName=["Night Sky"])
        self.assertEqual(self.amll_probe(title="Night Sky",attributes=attrs).get("source"),"amll")
        self.assertNotIn("lyrics",self.amll_probe(title="Night Sky",attributes=attrs,netease_id="0"))
        self.assertNotIn("lyrics",self.amll_probe(title="Night Sky",attributes=attrs,name="../skip.ttml"))
        self.assertEqual(self.amll_probe(title="Night Sky",attributes=attrs,name="123-43,57-name.ttml").get("source"),"amll")

    def test_east_asian_colon_is_not_a_drive_or_url_and_nested_schemes_still_fail(self):
        self.assertEqual(sources.search_artist("月之曲（其一）：花开 Song (I): Blossom","Demo"),"Demo")
        for name in ("月夜：C:private","月夜：file:private","月夜：星 C:private","月夜：星 data:private",
                     "C：花开","月夜：星/后","月夜：星\\后","https：隐私","月夜：星 http:site"):
            self.assertIsNone(sources.search_artist(name,"Demo"))


    def test_new_local_identity_revisits_a_cached_miss_once_even_with_an_unexpired_retry(self):
        with patch.object(sources,"platform_lookup",return_value=("none","","")), \
             patch.object(sources,"fetch_amll",return_value=[]) as amll, \
             patch.object(sources,"search",return_value=[]):
            sources.lookup(self.root,TRACK)
            sources.lookup(self.root,TRACK)
            self.assertEqual(amll.call_count,1)
            tagged=TRACK|dict(netease_id="987654")
            sources.lookup(self.root,dict(tagged,online=False))
            self.assertEqual(amll.call_count,1)
            sources.lookup(self.root,tagged)
            sources.lookup(self.root,tagged)
            self.assertEqual(amll.call_count,2)
            sources.lookup(self.root,dict(tagged,refresh=True))
            self.assertEqual(amll.call_count,3)

    def test_bad_cached_sibling_and_alias_pointer_cannot_break_a_usable_recording(self):
        first=self.lr([dict(lr_row(),artistName="Demo, Guest")],artist="Guest/Demo")
        path=next((self.root/"lyric-cache-v1").glob("*.json"))
        records=json.loads(path.read_bytes())
        records["broken"]=dict(quality="3",lyrics=None)
        path.write_text(json.dumps(records),encoding="utf-8")
        offline=dict(TRACK,artist="Guest/Demo",online=False,platforms=False)
        self.assertEqual(sources.lookup(self.root,offline)["id"],first["id"])
        link=next((self.root/"lyric-cache-v1"/"credits-v1").glob("*.ref"))
        link.write_text("../"+path.stem[:61])
        self.assertNotIn("lyrics",sources.lookup(self.root,dict(offline,artist="Demo & Guest")))

    def test_short_outro_identity_never_overrides_a_trusted_conflicting_transcript(self):
        lyrics=["风吹草低月光里的渔船靠岸了","雨声连绵花香陪着帆船回家",
                "来日方长阳光照耀我的心间","一闪一闪夏日夜里的萤火虫"]
        self.assertNotIn("lyrics",self.amll_probe(reference=lyrics))


    def test_returned_recording_id_prioritizes_a_verified_release_not_a_wrong_artist(self):
        def attempt(other):
            ids=[]
            def api(op,fields):
                if op=="netease_search":
                    return dict(result=dict(songs=[SONG,dict(SONG,id=52,duration=120350)|other]))
                ids.append(fields["id"])
                return dict(yrc=dict(lyric=timeline()))
            with patch.object(sources,"platform_request",side_effect=api):
                sources.platform_lookup(dict(TRACK,netease_id="52"),"netease")
            return ids
        self.assertEqual(attempt({}),[52])
        for change in [dict(artists=[{"name":"Another"}]),dict(name="Night Sky (Live)"),dict(duration=134000)]:
            self.assertEqual(attempt(change),[41])

    def test_correct_clock_but_wrong_words_do_not_end_the_search(self):
        wrong=["大海湖水","冰心一片","河流入海","彩虹高悬","梦里黄花","天边明月","蓝色雨衣","故乡山野"]
        bad=timeline(lines=wrong)
        with patch.object(sources,"platform_request",side_effect=[
            dict(result=dict(songs=[SONG,dict(SONG,id=42,duration=120300)])),
            dict(yrc=dict(lyric=bad)),dict(yrc=dict(lyric=timeline()))]) as api:
            result=sources.platform_lookup(dict(TRACK,_reference=sources.text_evidence(TEXT)),"netease")
        self.assertEqual(result[2],"42")
        self.assertEqual(api.call_count,3)

    def test_lyric_failure_does_not_start_a_new_keyword_search(self):
        req=dict(TRACK,title="夜空 Night Sky")
        row=dict(SONG,name=req["title"])
        with patch.object(sources,"platform_request",side_effect=[
            dict(result=dict(songs=[row,dict(row,id=42)])),dict(lrc=dict(lyric="[00:01]One\n[00:10]Two")),
            sources.PlatformError("http_429")]) as api:
            self.assertEqual(sources.platform_lookup(req,"netease")[0],"line")
        self.assertEqual(api.call_count,3)


    def test_conflicting_clocks_for_one_tag_cannot_validate_a_shorter_cut_by_outro(self):
        # Both releases claim the same ID. One still has sung words after
        # the local recording ends, so the shorter file cannot infer an outro.
        index=b"\n".join(json.dumps(dict(metadata=[["artists",["Demo"]],["album",["Paper Boats"]],
                        ["musicName",["Night Sky"]],["ncmMusicId",["91"]]],
                        rawLyricFile=name)).encode() for name in ["older.ttml","newer.ttml"])
        def parse(raw):
            end=146 if raw==b"newer" else 103
            text=f"[00:08.00]<00:08.00>one <00:08.50>two<{sources.stamp(1000*end)}>"
            return text,end
        for i,order in enumerate(((b"older",b"newer"),(b"newer",b"older"))):
            with patch.object(sources,"get_bytes",side_effect=[index,*order]), \
                 patch.object(sources,"ttml",side_effect=parse),patch.object(sources,"search",return_value=[]):
                result=sources.lookup(self.root/str(i),dict(TRACK,platforms=False,netease_id="91"))
                self.assertNotIn("lyrics",result)

    def test_catalog_single_subtitle_requires_the_exact_album_cast_and_recording(self):
        title="夜晚的风"
        label=title+"（故事集原创同人曲）"
        meta=dict(musicName=[label],album=[label],artists=["Demo","Guest"])
        req=dict(title=title,album=label,artist="Guest & Demo",attributes=meta)
        self.assertEqual(self.amll_probe(**req).get("source"),"amll")
        for change in (dict(netease_id=""),dict(artist="Demo"),dict(album="Other"),
                       dict(title="夜晚"),dict(attributes=meta|dict(album=["Other"])),
                       dict(attributes=meta|dict(musicName=["夜晚的风（Live）"])),
                       dict(title="夜晚的风 Remix"),dict(isrc="XA1234567891")):
            self.assertNotIn("lyrics",self.amll_probe(**(req|change)))
        for note in ("Live", "伴奏", "Demo", "翻唱", "Acoustic Mix", "钢琴版", "第二乐章"):
            full=title+"（"+note+"）"
            changed=meta|dict(musicName=[full],album=[full])
            self.assertNotIn("lyrics",self.amll_probe(**(req|dict(album=full,attributes=changed))))

    @unittest.skipUnless(os.name=="nt","Windows script conversion")
    def test_bilingual_alternate_script_needs_full_translation_and_recording(self):
        names=["遠方的島","A Distant Island"]
        req=dict(title="远方的岛 A Distant Island",attributes=dict(musicName=names))
        self.assertEqual(self.amll_probe(**req).get("source"),"amll")
        for change in (dict(netease_id=""),dict(title="远方的山 A Distant Island"),
                       dict(title="远方的岛 A Distant Island (Live)"),dict(title="远方的岛 Other Island"),
                       dict(artist="Demo & Guest"),dict(album="Other"),dict(attributes=dict(musicName=names[1:]))):
            self.assertNotIn("lyrics",self.amll_probe(**(req|change)))

    def test_extended_outro_needs_both_song_identity_and_local_vocal_anchors(self):
        req=dict(duration=172,reference=["one two"+str(i) for i in range(8)],
                 reference_ms=[2200,16200,30200,44200,58200,72200,86200,100200])
        self.assertEqual(self.amll_probe(**req).get("source"),"amll")
        for change in (dict(reference_ms=[]),dict(reference_ms=[5300+14000*i for i in range(8)]),
                       dict(reference_ms=[True]*8),dict(reference_ms=[2200,"",None,[],{},0,0,0]),
                       dict(reference=["one two0"]*8),dict(reference=TEXT),dict(netease_id=""),
                       dict(reference_ms=list(reversed(req["reference_ms"]))),dict(duration=400)):
            self.assertNotIn("lyrics",self.amll_probe(**(req|change)))

    def test_music_staff_not_confused_with_vocal_text_or_used_as_match_evidence(self):
        staff=["指挥 Conductor：A Person","乐队 Orchestra：Ensemble",
               "合唱指挥 Choir Conductor：B Person","语言顾问 Language Coach：C Person",
               "木管乐器 Woodwinds：D Person"]
        self.assertEqual(sources.text_evidence(staff+TEXT),sources.text_evidence(TEXT))
        self.assertTrue(sources.personnel_only("\n".join(staff)))
        self.assertFalse(sources.personnel_only("\n".join(staff+["君の声：まだ聞こえる"])))

    def test_netease_requests_one_broader_page_using_only_public_tags(self):
        response = MagicMock()
        response.__enter__.return_value = response
        response.status_code = 200
        response.iter_content.return_value = [b'{"code":200,"result":{"songs":[]}}']
        with patch("requests.request", return_value=response) as web:
            sources.platform_lookup(TRACK, "netease")
        web.assert_called_once()
        self.assertEqual(web.call_args.kwargs["params"],
                         dict(s="Night Sky Demo", type=1, offset=0, limit=30))
