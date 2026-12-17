"""Search accuracy tests use made-up recordings and offline responses only."""
import base64
import json
import os
import tempfile
from pathlib import Path
from unittest import TestCase
from unittest.mock import patch

from analyzer import lyric_sources as sources

TRACK=dict(title="River Path", artist="Horizon", album="Waves", duration=180,
           online=True, platforms=True)
ROW=dict(id=27, name="River Path", duration=180000, artists=[dict(name="Horizon")],
         album=dict(name="Waves"))
WORDS=["Silent morning", "First breeze", "Open sky", "Distant light",
       "Autumn river", "Silver moon", "Faint echo", "Walking home"]
OTHER=["Magnet pole", "Camera lens", "Lucky rabbit", "Reading notes",
       "Book cover", "Running late", "Tour bus", "Found it"]


def lyrics(lines=WORDS,word=True):
    result=[]
    for i,line in enumerate(lines):
        start=(2+i*22)*1000
        if word:
            a,b=line.split(" ",1)
            result.append(f"[{start},2500]({start},400,0){a} ({start+1200},700,0){b}")
        else:
            result.append("["+sources.stamp(start)+"]"+line)
    return "\n".join(result)


class Catalog(TestCase):
    def test_featured_credits_are_canonical_and_still_complete(self):
        target=("river path",["horizon","north"])
        self.assertEqual(sources.credits("River Path (feat. North)","Horizon & North"),target)
        self.assertEqual(sources.credits("River Path","Horizon ft. North"),target)
        self.assertEqual(sources.credits("River Path [featuring North]","Horizon"),target)
        self.assertNotEqual(sources.credits("River Path (Live)","Horizon & North"),target)
        self.assertNotEqual(sources.credits("River Path","Horizon"),target)

    def test_retry_removes_guest_from_query_only_never_from_validation(self):
        request=TRACK|dict(title="River Path (feat. North)")
        good=ROW|dict(id=28,artists=[dict(name="Horizon"),dict(name="North")])
        def reply(action,fields):
            if action=="netease_search":
                return dict(result=dict(songs=[ROW,good] if fields=={"s":"River Path Horizon"} else []))
            self.assertEqual(fields,{"id":28})
            return dict(yrc=dict(lyric=lyrics()))
        with patch.object(sources,"platform_request",side_effect=reply) as calls:
            self.assertEqual(sources.platform_lookup(request,"netease"),("word",lyrics(),"28"))
            self.assertEqual(calls.call_count,3)

    def test_conflicting_recording_codes_and_payload_ids_are_rejected(self):
        req=TRACK|dict(isrc="US-ABC-22-12345")
        for key in ("isrc","ISRC"):
            with patch.object(sources,"platform_request",return_value=dict(result=dict(
                    songs=[ROW|{key:"USABC2212346"}]))) as calls:
                self.assertEqual(sources.platform_lookup(req,"netease")[0],"mismatch")
                calls.assert_called_once()
        for key in ("songId","songID"):
            with patch.object(sources,"platform_request",side_effect=[
                    dict(result=dict(songs=[ROW])),{key:26,"yrc":dict(lyric=lyrics())}]):
                self.assertEqual(sources.platform_lookup(req,"netease")[0],"mismatch")

    def test_best_edition_is_sought_after_a_valid_but_short_preview(self):
        catalog=dict(result=dict(songs=[ROW,ROW|dict(id=28),ROW|dict(id=29)]))
        with patch.object(sources,"platform_request",side_effect=[
                catalog,dict(yrc=dict(lyric=lyrics(WORDS[:3]))),dict(yrc=dict(lyric=lyrics()))]) as calls:
            self.assertEqual(sources.platform_lookup(TRACK,"netease"),("word",lyrics(),"28"))
            self.assertEqual(calls.call_count,3)
        with patch.object(sources,"platform_request",side_effect=[
                catalog,dict(yrc=dict(lyric=lyrics(WORDS[:2]))),sources.PlatformError("http_429")]) as calls:
            self.assertEqual(sources.platform_lookup(TRACK,"netease"),("word",lyrics(WORDS[:2]),"27"))
            self.assertEqual(calls.call_count,3)

    def test_word_time_must_cover_the_visible_words_like_the_player(self):
        damaged="[1000,4000](1000,100,0)a (1100,0,0)broken timing (1900,800,0)b"
        enhanced="[00:01]<00:01>a <00:01.2>broken timing <00:01.2>b<00:02>"
        for row in (damaged,enhanced):
            with self.subTest(row=row):
                self.assertEqual(sources.timing_profile(row)[1],0)
        self.assertEqual(sources.prepared_yrc(damaged,180),(0,""))
        boundary="[1000,4000](1000,120,0)ab (1120,0,0)c (2000,800,0)de"
        self.assertEqual(sources.timing_profile(boundary)[1],1)

    def test_enhanced_lrc_can_take_first_word_time_from_its_line(self):
        line="[00:03.200]First <00:03.500>light<00:04>"
        self.assertEqual(sources.word_starts(line),[3200,3500])
        self.assertEqual(sources.timing_profile(line)[1],1)
        self.assertEqual(sources.word_starts("[00:03.200]First light"),[])
        self.assertEqual(sources.timing_profile("[00:03.200]First <00:01.500>light<00:04>")[1],0)

    def test_word_and_line_transcripts_disagree_inside_one_response(self):
        catalog=dict(result=dict(songs=[ROW]))
        with patch.object(sources,"platform_request",side_effect=[
                catalog,dict(yrc=dict(lyric=lyrics(OTHER)),lrc=dict(lyric=lyrics(word=False))) ]):
            status,text,_=sources.platform_lookup(TRACK,"netease")
            self.assertEqual(status,"line")
            self.assertEqual(text,lyrics(word=False))

    def test_sparse_words_across_the_track_still_try_the_next_edition(self):
        catalog=dict(result=dict(songs=[ROW,ROW|dict(id=28)]))
        mixed="\n".join((original if i in (0,1,4,6,7) else untimed)
                        for i,(original,untimed) in enumerate(zip(lyrics().splitlines(),lyrics(word=False).splitlines())))
        with patch.object(sources,"platform_request",side_effect=[
                catalog,dict(yrc=dict(lyric=mixed),lrc=dict(lyric=lyrics(word=False))),dict(yrc=dict(lyric=lyrics()))]):
            status,text,ident=sources.platform_lookup(TRACK,"netease")
            self.assertEqual((status,ident),("word","28"))
            self.assertEqual(text,lyrics())

    def test_verified_line_copy_from_qq_works_without_qrc(self):
        for raw in (lyrics(word=False),base64.b64encode(lyrics(word=False).encode()).decode()):
            with patch.object(sources,"platform_request",return_value=dict(songID=27,qrc=0,lyric=raw)):
                self.assertEqual(sources.platform_lookup(TRACK|dict(_qq_catalog_id=27),"qq"),
                                 ("line",lyrics(word=False),"27"))
        for bad in ("[ti:River Path (Live)]","[ar:Another performer]"):
            with patch.object(sources,"platform_request",return_value=dict(songID=27,qrc=0,
                           lyric=bad+"\n"+lyrics(word=False))):
                self.assertFalse(sources.platform_lookup(TRACK|dict(_qq_catalog_id=27),"qq")[1])

    def test_qq_rejects_a_different_live_take_and_accepts_split_credits(self):
        req=TRACK|dict(artist="Horizon & North")
        raw="[ti:River Path (feat. North)]\n[ar:Horizon]\n[1000,2500]Sky (1000,400)high(1800,500)"
        self.assertIn("Sky",sources.qq_text(raw.encode(),req))
        with self.assertRaises(ValueError):
            sources.qq_text(raw.replace("feat. North","Live").encode(),req)
        with self.assertRaises(ValueError):
            sources.qq_text(raw.replace("North","South").encode(),req)

    def test_qq_verified_catalog_can_corroborate_an_amll_reissue(self):
        attrs={"artists":["Horizon"],"musicName":["River Path"],"album":["Reissue"],
               "qqMusicId":["27"],"isrc":["USABC2212345"]}
        raw=json.dumps(dict(metadata=list(attrs.items()),rawLyricFile="id-27.ttml")).encode()
        class Job:
            def result(self):return ("word",lyrics(),"27")
        with tempfile.TemporaryDirectory() as d,patch.object(sources,"get_bytes",side_effect=[raw,b"ok"]) as fetch:
            req=TRACK|dict(_qq_job=Job())
            self.assertFalse(sources.fetch_amll(Path(d),req|dict(isrc="USABC2212346")))
            self.assertEqual(len(sources.fetch_amll(Path(d),req)),1)
            self.assertEqual(fetch.call_count,2)


class Priority(TestCase):
    def lookup(self,root,qq,netease,**extra):
        def results(req,name):
            self.assertNotIn("reference",req)
            return qq if name=="qq" else netease
        with patch.object(sources,"fetch_amll",return_value=[]),patch.object(sources,"search",return_value=[]),\
             patch.object(sources,"platform_lookup",side_effect=results):
            return sources.lookup(root,TRACK|extra)

    def test_conflicting_full_texts_need_support_and_a_pin_wins_even_offline(self):
        q=("word",lyrics(OTHER),"21")
        n=("word",lyrics(),"27")
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            ambiguous=self.lookup(root,q,n)
            self.assertNotIn("lyrics",ambiguous)
            self.assertEqual(ambiguous["report"]["reason"],"conflict")
            self.assertEqual(len(ambiguous["versions"]),2)
            for text,provider in [(WORDS,"netease"),(OTHER,"qq")]:
                item=self.lookup(root,q,n,reference=text,online=False)
                self.assertEqual(item.get("source"),provider)
            wrong=next(v["id"] for v in ambiguous["versions"] if v["source"]=="qq")
            self.assertEqual(self.lookup(root,q,n,choice=wrong,reference=WORDS,online=False)["source"],"qq")

    def test_plain_cached_text_also_needs_evidence(self):
        plain=dict(id="old",quality=1,source="lrclib",lyrics="\n".join(OTHER))
        self.assertFalse(sources.version_ranks([plain],WORDS)["old"].trusted)
        self.assertTrue(sources.version_ranks([plain],OTHER)["old"].trusted)

    def test_all_cached_words_conflict_with_current_text_recheck_once(self):
        wrong=("word",lyrics(OTHER),"21")
        good=("word",lyrics(),"27")
        empty=("none","","")
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            cached=self.lookup(root,wrong,empty)
            # An explicit pin and offline mode never perform background retries.
            fixed=self.lookup(root,empty,good,reference=WORDS,choice=cached["id"])
            self.assertEqual(fixed["lyrics"],wrong[1])
            self.assertFalse(fixed["report"])
            offline=self.lookup(root,empty,good,reference=WORDS,online=False)
            self.assertNotIn("lyrics",offline)
            self.assertEqual(offline["report"],{"reason":"conflict"})
            fresh=self.lookup(root,empty,good,reference=WORDS)
            self.assertEqual(fresh.get("lyrics"),good[1])
            self.assertEqual(fresh["report"]["netease"],"word")
            self.assertEqual(self.lookup(root,empty,empty,reference=WORDS)["report"],{})
            self.assertEqual(self.lookup(root,empty,empty,choice=cached["id"],online=False)["lyrics"],wrong[1])

    def test_an_unsuccessful_cache_recheck_does_not_repeat_on_replay(self):
        wrong=("word",lyrics(OTHER),"21")
        good=("word",lyrics(),"27")
        empty=("none","","")
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            self.lookup(root,wrong,empty)
            stale=self.lookup(root,empty,empty,reference=WORDS)
            self.assertEqual(stale["report"].get("qq"),"none")
            self.assertNotIn("lyrics",stale)
            replay=self.lookup(root,empty,good,reference=WORDS)
            self.assertEqual(replay["report"],{"reason":"conflict"})
            self.assertNotIn("lyrics",replay)
            forced=self.lookup(root,empty,good,reference=WORDS,refresh=True)
            self.assertEqual(forced["lyrics"],good[1])

    def test_cache_review_expires_and_ordinary_replay_ranks_only_once(self):
        wrong=("word",lyrics(OTHER),"21")
        good=("word",lyrics(),"27")
        empty=("none","","")
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            self.assertNotIn("lyrics",self.lookup(root,wrong,empty,reference=WORDS))
            marker,=tuple(root.rglob("*.reviewed"))
            self.assertEqual(marker.read_bytes(),b"")
            self.assertEqual(self.lookup(root,empty,good,reference=WORDS)["report"],{"reason":"conflict"})
            os.utime(marker,(1,1))
            self.assertEqual(self.lookup(root,empty,good,reference=WORDS).get("lyrics"),good[1])
            with patch.object(sources,"version_ranks",wraps=sources.version_ranks) as rank:
                self.assertEqual(self.lookup(root,empty,empty,reference=WORDS).get("lyrics"),good[1])
                self.assertEqual(rank.call_count,1)

    def test_reference_is_not_exported_or_kept_in_cache(self):
        tag="SENTINEL-PRIVATE"
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            hit=self.lookup(root,("word",lyrics(OTHER),"21"),("word",lyrics(),"27"),reference=WORDS+[tag])
            self.assertEqual(hit.get("source"),"netease")
            self.assertFalse(any(tag.encode() in f.read_bytes() for f in root.rglob("*") if f.is_file()))

    def test_a_multi_line_preview_does_not_oust_a_complete_lyric(self):
        with tempfile.TemporaryDirectory() as d:
            hit=self.lookup(Path(d),("word",lyrics(WORDS[:3]),"21"),("line",lyrics(word=False),"27"))
            self.assertEqual(hit["source"],"netease")
            self.assertIn("Walking home",hit["lyrics"])

    def test_refresh_prefers_new_verified_timing_without_losing_a_pinned_copy(self):
        with tempfile.TemporaryDirectory() as d:
            opts=("none","","")
            old=self.lookup(Path(d),opts,("word",lyrics(),"27"))
            revised=lyrics().replace("(3200,","(3410,")
            new=self.lookup(Path(d),opts,("word",revised,"27"),refresh=True)
            self.assertEqual(new.get("lyrics"),revised)
            self.assertEqual(self.lookup(Path(d),opts,opts,online=False).get("lyrics"),revised)
            self.assertEqual(self.lookup(Path(d),opts,opts,online=False,choice=old["id"]).get("lyrics"),lyrics())

    def test_service_withdrawal_keeps_verified_words_over_a_new_line_copy(self):
        # A later lookup of the same catalog ID can return only its LRC.
        # Its refreshed line copy should stay selectable without erasing words.
        none=("none","","")
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            old=self.lookup(root,none,("word",lyrics(),"27"),reference=WORDS)
            refreshed=self.lookup(root,none,("line",lyrics(word=False),"27"),reference=WORDS,refresh=True)
            self.assertEqual(refreshed.get("id"),old["id"])
            self.assertEqual(refreshed["report"]["netease"],"line")
            self.assertEqual(self.lookup(root,none,none,reference=WORDS,online=False)["id"],old["id"])
            line=next(v for v in refreshed["versions"] if v["quality"]==2)
            self.assertEqual(self.lookup(root,none,none,choice=line["id"],online=False)["lyrics"],lyrics(word=False))

    def test_new_words_without_useful_time_cannot_replace_full_line_copy(self):
        unhelpful="\n".join(f"[{t},2000]({t},20,0)one ({t+30},800,0)two"
                                      for t in range(1000,150000,18000))
        with tempfile.TemporaryDirectory() as d:
            hit=self.lookup(Path(d),("word",unhelpful,"21"),("line",lyrics(word=False),"27"))
            self.assertEqual(hit["source"],"netease")
