"""The acceptance metric counts recordings, not requests or a single moving row."""
import json
import os
import tempfile
import unittest
from pathlib import Path
from lyric_coverage import audit, manifest, outcome, summarize


class LyricCoverage(unittest.TestCase):
    @unittest.skipUnless(os.name=="nt","Win32 live harness")
    def test_share_violation_publishes_the_same_command_only_once(self):
        from unittest.mock import patch
        from host_lyrics_live import Session
        with tempfile.TemporaryDirectory() as folder:
            session=Session(None,Path(folder))
            with patch("host_lyrics_live.os.replace",side_effect=[PermissionError(),None]) as replace:
                session.send_command({"id":"same-token","op":"sample"})
                self.assertEqual(replace.call_count,2)
                self.assertEqual(replace.call_args_list[0],replace.call_args_list[1])
                self.assertEqual(json.loads((Path(folder)/"command.tmp").read_bytes())["id"],"same-token")
            with patch("host_lyrics_live.os.replace",side_effect=PermissionError()) as replace,patch("time.sleep"):
                with self.assertRaises(PermissionError):
                    session.send_command({"id":"blocked"})
                self.assertLessEqual(replace.call_count,30)

    def test_approved_groups_do_not_overlap_or_silently_expand(self):
        with tempfile.TemporaryDirectory() as d:
            path=Path(d)/"allowlist.json"
            for group in ({},{"control":["a"*64],"sample":["a"*64]},
                          {"sample":[None]},{"sample":["../song"]},{"extra":[]},
                          {"control":[f"{i:064x}" for i in range(13)]},{"sample":[f"{i:064x}" for i in range(101)]}):
                path.write_text(json.dumps(group))
                with self.assertRaises(ValueError):
                    manifest(path)
            path.write_text(json.dumps({"control":["a"*64],"sample":["b"*64]}))
            self.assertEqual(manifest(path),{"a"*64:"control","b"*64:"sample"})

    def test_local_controls_are_played_once_with_both_sources_before_diagnostics(self):
        from lyric_coverage import run_coverage
        from unittest.mock import Mock,patch
        with tempfile.TemporaryDirectory() as folder:
            session=Mock(out=Path(folder),result={})
            session.host.profile=Path(folder)
            tracks=[dict(uri="file://first"),dict(uri="file://second")]
            session.host.fixture.side_effect=[{"playlist":1},{"items":[t["uri"]+"|0" for t in tracks]}]
            def simulate(s,i,t,row):
                self.assertIs(s,session)
                self.assertTrue(s.host.configure.call_args.kwargs["align_lyrics"])
                self.assertTrue(s.host.configure.call_args.kwargs["online_lyrics"])
                self.assertTrue(s.host.configure.call_args.kwargs["experimental_lyrics"])
                self.assertIs(t,tracks[i])
                if i:raise TimeoutError()
                row.update(timed=10,total=11,source="local_ai",motion=True,first_word_s=9.5)
            with patch("lyric_coverage.measure",side_effect=simulate) as run,patch("builtins.print"):
                run_coverage(session,tracks)
            self.assertEqual(run.call_count,2)
            self.assertEqual(session.result["control"]["count"],2)
            self.assertEqual(session.result["control"]["success"],1)
            self.assertEqual(session.result["coverage"][0]["first_word_s"],9.5)
            self.assertNotIn("sample",session.result)

    def test_partial_versions_keep_the_local_timeline_and_require_offline_replay(self):
        from lyric_coverage import verified_merge,needs_alignment_check
        local=[dict(t=x*3,text=f"Part {x}") for x in range(6)]
        merged=[dict(r) for r in local]
        merged[2]["words"]=[[0,5,6.1,6.5],[5,1,7,7.4]]
        source={6100:"[6100,1600](6100,400,0)Part (7000,400,0)2",
                9500:"[9500,1400](9500,500,0)Part (10000,500,0)3"}
        self.assertEqual(verified_merge(source,local,merged),1)
        for wrong in [merged[:-1],merged[:2]+merged[3:],local,
                      merged[:1]+[dict(t=3,text="Wrong")]+merged[2:],
                      merged[:2]+[dict(merged[2],words=[[0,5,6.8,6.9],[5,1,7,7.4]])]+merged[3:]]:
            self.assertEqual(verified_merge(source,local,wrong),0)
        partial=dict(coverage=dict(total=53,timed=5),instrumental=False)
        self.assertTrue(needs_alignment_check(partial))
        self.assertFalse(needs_alignment_check(partial|dict(manual=True)))
        self.assertFalse(needs_alignment_check(partial|dict(instrumental=True)))
        self.assertFalse(needs_alignment_check(partial|dict(coverage=dict(total=53,timed=53))))

    def test_independent_draw_deduplicates_replays_and_excludes_control_recordings(self):
        from lyric_coverage import independent_sample
        def record(i,title=None):
            return dict(token=f"{i:064x}",artist="Singer",title=title or f"Song {i}")
        controls=[record(0)]
        pool=[record(i) for i in range(120)]
        draw=independent_sample(pool,controls,"fixed")
        self.assertEqual((len(draw),len(set(draw))),(100,100))
        self.assertNotIn(record(0)["token"],draw)
        extra=[record(150,"  SONG   0 "),record(151,"ｓｏｎｇ  0")]
        self.assertEqual(draw,independent_sample(extra+pool[::-1]+[pool[2]]*50,controls,"fixed"))
        self.assertNotEqual(draw,independent_sample(pool,controls,"other"))
        self.assertNotEqual(set(draw),set(independent_sample(pool,controls,"other")))
        with self.assertRaises(ValueError):
            independent_sample(pool[:100]+extra,controls,"fixed")
        with self.assertRaises(ValueError):
            independent_sample(pool+[record(3,"Changed metadata")],controls,"fixed")

    def test_the_draw_does_not_exclude_instrumentals_unknown_artists_or_misses(self):
        from lyric_coverage import independent_sample
        pool=[dict(token=f"{i:064x}",artist="",title="") for i in range(100)]
        pool[0].update(title="Instrumental",artist="Singer",instrumental=True)
        pool[1].update(artist="Nobody",title="No match",has_lyrics=False)
        self.assertEqual(set(independent_sample(pool,[],"frozen")),set(r["token"] for r in pool))

    def test_exact_ninety_percent_threshold_and_denominator(self):
        yes=dict(total=50,timed=40,motion=True)
        no=dict(total=12,timed=11,reference=50,motion=False)
        self.assertTrue(summarize([yes]*9+[no])["meets_target"])
        self.assertFalse(summarize([yes]*8+[no]*2)["meets_target"])
        self.assertFalse(summarize([])["meets_target"])

    def test_distinct_visible_boundaries_only(self):
        lines=[
            dict(t=0,text="甲乙",words=[[0,1,0,1],[1,1,1.2,1.5]]),
            dict(t=0,text="translation"),
            dict(t=2,text="one chunk",words=[[0,9,2,3]]),
            dict(t=4,text="Hello ",words=[[0,5,4,5],[5,1,5,5.6]]),
            dict(t=6,text="重复",words=[[0,1,6,6.7],[1,1,6,7]]),
            dict(t=8,text="越界",words=[[0,1,8,8.6],[1,2,9,10]]),
            dict(t=10,text=""),
            dict(t=14,text="末尾"),
        ]
        result=audit(lines,17)
        self.assertEqual((result["timed"],result["total"]),(1,6))
        self.assertEqual(len(result["probes"]),1)

    def test_merged_lines_need_proof_that_the_original_is_still_sung(self):
        reference=[dict(t=2*i,text=text) for i,text in enumerate(("One two","Three four","Five six","Seven eight"))]
        rows=[dict(t=i*4,text=text,words=[[off,count,i*4+k,i*4+k+.8] for k,(off,count) in enumerate(groups)])
              for i,(text,groups) in enumerate([("One two Three four",[(0,3),(4,3),(8,5),(14,4)]),
                                               ("Five six Seven eight",[(0,4),(5,3),(9,5),(15,5)])])]
        correct=audit(rows,10,reference)
        self.assertEqual((correct["total"],correct["reference"],correct["reference_timed"]),(2,4,4))
        self.assertTrue(outcome(correct|dict(motion=True)))
        for changes in [[dict(t=0,text="wrong words")]+reference[1:],
                        [dict(t=r["t"]+15,text=r["text"]) for r in reference],
                        [dict(t=0,text="One two")]*1+[dict(t=2,text="One two")]+reference[2:]]:
            bad=audit(rows,35,changes)
            self.assertFalse(outcome(bad|dict(motion=True)))

    def test_cannot_pass_with_one_aligned_verse_or_no_motion(self):
        base=dict(total=10,timed=8,reference=10,motion=True)
        self.assertTrue(outcome(base))
        for change in [dict(timed=7),dict(timed=0),dict(motion=False),
                       dict(reference=22),dict(total=0),dict(instrumental=True),
                       dict(timed=1,total=1,reference=1),dict(error="timeout")]:
            self.assertFalse(outcome(base|change))
        data=summarize([base,base|dict(instrumental=True),base|dict(error="timeout"),base|dict(motion=False)])
        self.assertEqual(data["count"],4)
        self.assertEqual(data["success"],1)
        self.assertEqual(data["all_percent"],25.0)

    def test_an_inline_translation_counts_only_if_preserved_alongside_the_words(self):
        reference=[dict(t=i*3+.2,text="Song number "+str(i)+" 歌词翻译") for i in range(5)]
        rows=[]
        for i in range(4):
            a=i*3
            rows.extend([dict(t=a,text="Song number "+str(i),words=[[0,5,a,a+.6],[5,7,a+1,a+1.4],[12,1,a+2,a+2.6]]),
                         dict(t=a,text="歌词翻译")])
        self.assertTrue(outcome(audit(rows,20,reference)|dict(motion=True)))
        for change in (rows[::2],[r if i%2==0 else r|dict(text="别的歌词") for i,r in enumerate(rows)]):
            self.assertFalse(outcome(audit(change,20,reference)|dict(motion=True)))

    def test_audit_rejects_unrelated_words_and_zero_length(self):
        for timecodes in [
            [[0,1,1,2],[1,1,2,2]],
            [[0,1,1,1.4],[1,1,5,6]],
            [[0,1,1,1.4],[0,1,1.6,1.8]],
            [[0,1,1,1.4],[1,1,1.5,2.0]],
        ]:
            result=audit([dict(t=1,text="ABCDEFGHI",words=timecodes)],4)
            self.assertEqual(result["timed"],0)
