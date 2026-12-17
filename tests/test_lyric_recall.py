"""Recover valid same-recording variants without trusting the top search hit."""
import json
import tempfile
from pathlib import Path
from unittest import TestCase
from unittest.mock import patch

from analyzer import lyric_sources as ls


TRACK=dict(title="Test",artist="Demo",album="B",duration=120,online=True,platforms=True)
TIMED="[1000,2000](1000,300,0)One (2000,300,0)Two"
ROW=dict(id=50,name="Test",duration=120000,artists=[dict(name="Demo")],album=dict(name="B"))
XML=b'<tt xmlns="http://www.w3.org/ns/ttml"><body dur="120s"><p begin="1s" end="3s"><span begin="1s" end="1.6s">One </span><span begin="2s" end="3s">Two</span></p></body></tt>'


class Recall(TestCase):
    def test_song_and_artist_variants_need_independent_evidence(self):
        track=TRACK|dict(title="青い空 〜帰路〜",artist="ひかり")
        row=ROW|dict(name="青い空～帰路～",artists=[dict(name="ひかり")])
        def attempt(**changes):
            with patch.object(ls,"platform_request",side_effect=[
                dict(result=dict(songs=[row|changes])),dict(yrc=dict(lyric=TIMED))]) as call:
                return ls.platform_lookup(track,"netease"),call.call_count
        self.assertEqual(attempt()[0][0],"word")
        for change in (dict(name="青い空"),dict(name="青い空 ～帰路～ (live)"),
                       dict(album=dict(name="Other")),dict(artists=[dict(name="あかり")]),dict(duration=121800)):
            self.assertEqual(attempt(**change)[1],1)

    def test_credit_retry_is_bounded_and_still_checks_every_performer(self):
        req=TRACK|dict(artist="Demo & Guest")
        def request(method,fields):
            if method=="netease_search":
                if fields=={"s":"Test Demo & Guest"}:return dict(result=dict(songs=[]))
                if fields=={"s":"Test Demo"}:
                    return dict(result=dict(songs=[ROW,ROW|dict(id=51,artists=[dict(name="Guest"),dict(name="Demo")])]))
            if method=="netease_lyrics" and fields=={"id":51}:return dict(yrc=dict(lyric=TIMED))
            raise AssertionError((method,fields))
        with patch.object(ls,"platform_request",side_effect=request) as call:
            self.assertEqual(ls.platform_lookup(req,"netease"),("word",TIMED,"51"))
            self.assertEqual(call.call_count,3)
        with patch.object(ls,"platform_request",side_effect=ls.PlatformError("service_2001")) as call:
            with self.assertRaises(ls.PlatformError):ls.platform_lookup(req,"qq")
            call.assert_called_once()

    def test_later_matching_catalog_copy_can_have_full_karaoke(self):
        # Distinct releases, same credited performers and measured duration.
        rows=[ROW|dict(id=n) for n in range(60,67)]
        def lookup(method,fields):
            if method=="netease_search":
                return dict(result=dict(songs=rows))
            if fields["id"]==62:
                return dict(yrc=dict(lyric=TIMED))
            return dict(lrc=dict(lyric="[00:01]One two\n[00:08]Three four"))
        with patch.object(ls,"platform_request",side_effect=lookup) as calls:
            self.assertEqual(ls.platform_lookup(TRACK,"netease"),("word",TIMED,"62"))
            self.assertEqual(calls.call_count,4)
        rows[2]["name"]="Test (Live)"
        with patch.object(ls,"platform_request",side_effect=lookup) as calls:
            self.assertEqual(ls.platform_lookup(TRACK,"netease")[0],"line")
            self.assertEqual(calls.call_count,4)

    def test_stop_on_a_provider_error_without_losing_a_verified_line_version(self):
        payload=dict(lrc=dict(lyric="[00:01]One two\n[00:08]Three four"))
        hits=dict(result=dict(songs=[ROW|dict(id=i) for i in range(11,15)]))
        with patch.object(ls,"platform_request",side_effect=[hits,payload,ls.PlatformError("http_429")]) as call:
            code,text,ident=ls.platform_lookup(TRACK,"netease")
            self.assertEqual((code,ident),("line","11"))
            self.assertIn("Three four",text)
            self.assertEqual(call.call_count,3)

    def test_karaoke_and_timed_copy_with_an_empty_trailing_mark(self):
        data=dict(klyric=dict(lyric="[1000,2000](1000,300,0)One (2000,300,0)Two(2300,0,0)"))
        with patch.object(ls,"platform_request",side_effect=[dict(result=dict(songs=[ROW])),data]):
            code,text,_=ls.platform_lookup(TRACK,"netease")
            self.assertEqual(code,"word")
            self.assertIn("Two",text)

    def test_one_text_token_does_not_hide_a_real_line_alternative(self):
        payload=dict(yrc=dict(lyric="[1000,2000](1000,500,0)One(1500,0,0)"),
                     lrc=dict(lyric="[00:01]One\n[00:05]Two"))
        with patch.object(ls,"platform_request",side_effect=[dict(result=dict(songs=[ROW])),payload]):
            self.assertEqual(ls.platform_lookup(TRACK,"netease")[0],"line")
        versions=[dict(id="first",quality=3,source="qq",lyrics="[1000,3000](1000,600,0)One(1660,0,0)"),
                  dict(id="second",quality=3,source="lrclib",lyrics="[00:01]<00:01>A <00:02>B<00:03>")]
        ranks=ls.version_ranks(versions)
        self.assertGreater(ranks["second"],ranks["first"])

    def test_timing_count_matters_when_both_cover_whole_song(self):
        def version(key,quality,source,times):
            return dict(id=key,source=source,quality=quality,
                lyrics="\n".join(f"[{n},2000]({n},300,0)A ({n+600},400,0)B" for n in times))
        short=version("short",4,"amll",[1000,42000,104000])
        full=version("full",3,"netease",[1000,20000,39000,58000,79000,93000,104000])
        ranks=ls.version_ranks([short,full])
        self.assertGreater(ranks["full"],ranks["short"])

    def test_amll_cross_album_requires_identical_catalog_recording(self):
        def lookup(link,code=None,artist="Demo",length=120):
            meta={"artists":[artist],"musicName":["Test"],"album":["Other"],"ncmMusicId":[link],"isrc":["USABC1234567"]}
            raw=json.dumps(dict(metadata=list(meta.items()),rawLyricFile="123.ttml")).encode()
            def request(method,fields):
                if method=="netease_search":return dict(result=dict(songs=[ROW]))
                if method=="netease_lyrics":return dict(lrc=dict(lyric="[00:01]One Two\n[00:12]Final"))
                if method=="qq_search":return dict(body=dict(song=dict(list=[])))
                raise AssertionError(method)
            with tempfile.TemporaryDirectory() as d,patch.object(ls,"get_bytes",side_effect=[raw,XML.replace(b"120s",str(length).encode()+b"s")]),patch.object(ls,"platform_request",side_effect=request),patch.object(ls,"search",return_value=[]):
                return ls.lookup(Path(d),dict(TRACK,isrc=code))
        self.assertEqual(lookup("50").get("source"),"amll")
        self.assertNotEqual(lookup("51").get("source"),"amll")
        self.assertNotEqual(lookup("50","USABC1234568").get("source"),"amll")
        self.assertNotEqual(lookup("50",artist="Other").get("source"),"amll")
        self.assertNotEqual(lookup("50",length=160).get("source"),"amll")

    def test_recover_amll_outro_with_verified_qq_recording(self):
        def run(qq_id,checked="21"):
            raw=json.dumps(dict(metadata=[["musicName",["Test"]],["artists",["Demo"]],["album",["B"]],
                                ["qqMusicId",[qq_id]]],rawLyricFile="123.ttml")).encode()
            xml=XML.replace(b"120s",b"100s").replace(b'3s"',b'100s"')
            def lookup(req,source):
                return ("word",TIMED,checked) if source=="qq" else ("mismatch","","")
            with tempfile.TemporaryDirectory() as d,patch.object(ls,"get_bytes",side_effect=[raw,xml]),patch.object(ls,"platform_lookup",side_effect=lookup),patch.object(ls,"search",return_value=[]):
                return ls.lookup(Path(d),TRACK)["report"]["amll"]
        self.assertEqual(run("21"),"word")
        self.assertNotEqual(run("22"),"word")
        self.assertNotEqual(run("21",""),"word")

    def test_cannot_trade_all_verses_for_one_excerpt(self):
        short="[30000,2000](30000,600,0)A (31000,300,0)B"
        whole="\n".join(f"[{i//60:02d}:{i%60:02d}]Line {i}" for i in range(5,115,5))
        def lookup(req,source):
            return ("word",short,"31") if source=="qq" else ("line",whole,"33")
        with tempfile.TemporaryDirectory() as d,patch.object(ls,"platform_lookup",side_effect=lookup),patch.object(ls,"fetch_amll",return_value=[]),patch.object(ls,"search",return_value=[]):
            hit=ls.lookup(Path(d),TRACK)
            self.assertEqual(hit["source"],"netease")
            self.assertEqual(len(hit["versions"]),2)
            choice=next(v["id"] for v in hit["versions"] if v["source"]=="qq")
            self.assertEqual(ls.lookup(Path(d),dict(TRACK,choice=choice,online=False))["lyrics"],short)

    def test_duplicates_and_invalid_word_row_keep_safe_line_fallback(self):
        entry=dict(yrc=dict(lyric="[1000,2500](700,300,0)A(1700,500,0)B"),
                   lrc=dict(lyric="[00:01]\n[00:01]A B\n[00:01]A B\n[00:07]C D"))
        with patch.object(ls,"platform_request",side_effect=[dict(result=dict(songs=[ROW])),entry]):
            state,text,ident=ls.platform_lookup(TRACK,"netease")
            self.assertEqual(state,"line")
            self.assertEqual(text,"[00:01.000]A B\n[00:07.000]C D")
        entry["lrc"]["lyric"]="[00:01]A B\n[00:01]K L\n[00:07]C D"
        self.assertFalse(ls.synced_copy(entry,120))

    def test_keep_good_rows_and_use_the_exact_untimed_line_for_a_bad_row(self):
        header=dict(result=dict(songs=[ROW]))
        lines=[TIMED,"[4000,2300](3700,300,0)Old(5500,350,0)Text",
               "[8000,3000](8100,330,0)Go (9400,480,0)Home"]
        data=dict(yrc=dict(lyric="\n".join(lines)),
                  lrc=dict(lyric="[00:01]One Two\n[00:04]Three Four\n[00:08]Go Home"))
        with patch.object(ls,"platform_request",side_effect=[header,data]):
            state,text,_=ls.platform_lookup(TRACK,"netease")
            self.assertEqual(state,"word")
            self.assertEqual(text,"\n".join([TIMED,"[00:04.000]Three Four",lines[-1]]))
        data["lrc"]["lyric"]=data["lrc"]["lyric"].replace("00:04","00:06")
        with patch.object(ls,"platform_request",side_effect=[header,data]):
            self.assertEqual(ls.platform_lookup(TRACK,"netease")[0],"line")

    def test_legacy_copy_can_have_the_complete_timeline(self):
        more=TIMED+"\n[6000,1900](6000,320,0)Go (6800,700,0)Home"
        data=dict(yrc=dict(lyric=TIMED),klyric=dict(lyric=more))
        with patch.object(ls,"platform_request",side_effect=[dict(result=dict(songs=[ROW])),data]):
            self.assertEqual(ls.platform_lookup(TRACK,"netease")[1],more)

    def test_preview_cannot_mask_the_same_recordings_full_transcript(self):
        data=dict(yrc=dict(lyric=TIMED),lrc=dict(lyric="[00:01]One Two\n[00:12]Three\n[00:33]Four\n[00:54]Five\n[01:32]Last"))
        with patch.object(ls,"platform_request",side_effect=[dict(result=dict(songs=[ROW])),data]):
            code,text,_=ls.platform_lookup(TRACK,"netease")
            self.assertIn("Last",text)
            self.assertIn(TIMED,text)
            self.assertEqual(code,"word")
        data["yrc"]["lyric"]=TIMED.replace("Two","Wrong")
        with patch.object(ls,"platform_request",side_effect=[dict(result=dict(songs=[ROW])),data]):
            code,text,_=ls.platform_lookup(TRACK,"netease")
            self.assertEqual(code,"line")
            self.assertNotIn("Wrong",text)

    def test_one_broken_ttml_word_does_not_destroy_other_lines(self):
        xml=XML.replace(b"</body>",b'<p begin="10s" end="14s"><span begin="10s" end="9s">Three </span><span begin="12s" end="13s">Four</span></p></body>')
        text,_=ls.ttml(xml)
        self.assertIn("<00:02.000>Two",text)
        self.assertIn("[00:10.000]Three Four",text)
        self.assertNotIn("<00:09.000>",text)

    def test_avoid_dropping_real_punctuation_in_qrc(self):
        raw=b"[1000,4000]Go (1000,600)(on) (2000,600)! (4000,300)"
        self.assertEqual(ls.convert(raw,"qrc"),"[1000,4000](1000,600,0)Go (2000,600,0)(on) (4000,300,0)! ")
