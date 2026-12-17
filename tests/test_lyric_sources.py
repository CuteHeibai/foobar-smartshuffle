import tempfile, unittest
from pathlib import Path
from unittest.mock import patch
from analyzer import lyric_sources as ls

TRACK=dict(title='Test',artist='Demo',album='B',duration=120,online=True)
ROW=dict(trackName='Test',artistName='Demo',albumName='B',duration=120,hasWordSync=True,
         syncedLyrics='[00:01]A B',lyricsfile="""lines:
- text: A B
  start_ms: 1000
  end_ms: 4000
  words:
  - {text: 'A ', start_ms: 1000, end_ms: 1500}
  - {text: B, start_ms: 3000}
""")
XML=b'''<tt xmlns="http://www.w3.org/ns/ttml" xmlns:m="urn:test">
<body dur="2:00.000"><div><p begin="1.0s" end="4s"><span begin="1s" end="1.5s">A</span> <span begin="3s" end="4s">B</span><span m:role="x-translation">translated</span></p></div></body></tt>'''

class Sources(unittest.TestCase):
    def test_lrclib(self):
        text=ls.lyricsfile(ROW['lyricsfile'])
        self.assertIn('<00:01.500><00:03.000>',text)
        self.assertIn('A ',text)
        with self.assertRaises(ValueError):ls.lyricsfile('lines: &x [*x]')
    def test_ttml(self):
        text,duration=ls.ttml(XML)
        self.assertEqual(duration,120)
        self.assertIn('translated',text)
        self.assertIn('<00:03.000>B',text)
        self.assertIn('A ',text)
        with self.assertRaises(ValueError):ls.ttml(b'<!DOCTYPE tt><tt/>')
    def test_catalog_and_cache_identity(self):
        raw=b'{"metadata":[["artists",["Demo"]],["musicName",["Test"]]],"rawLyricFile":"123-test.ttml"}'
        with tempfile.TemporaryDirectory() as day,patch.object(ls,"get_bytes",side_effect=[raw,XML]) as fetch,patch.object(ls,"search",return_value=[]):
            root=Path(day)
            item=ls.lookup(root,dict(TRACK,track_id="path|0"))
            self.assertEqual(item["source"],"amll")
            self.assertEqual(fetch.call_args.args[0],"raw-lyrics/123-test.ttml")
            other=ls.lookup(root,dict(TRACK,track_id="path|1",online=False))
            self.assertFalse(other.get("lyrics"))
            self.assertEqual(fetch.call_count,2)

    def test_versions(self):
        with tempfile.TemporaryDirectory() as day, patch.object(ls,'fetch_amll',return_value=[(XML,'123.ttml')]),patch.object(ls,'search',return_value=[ROW]) as query:
            root=Path(day)
            got=ls.lookup(root,TRACK)
            self.assertEqual(got['source'],'amll')
            self.assertEqual(len(got['versions']),2)
            self.assertTrue(ls.lookup(root,TRACK)['cached'])
            query.assert_called_once()
            choice=next(x['id'] for x in got['versions'] if x['source']=='lrclib')
            saved=ls.lookup(root,dict(TRACK,choice=choice,online=False))
            self.assertEqual(saved['source'],'lrclib')
            self.assertIn('<00:03.000>',saved['lyrics'])
            self.assertNotIn('lyrics',ls.lookup(root,dict(TRACK,title='Test (Live)',online=False)))
            query.assert_called_once()
    def test_conflicting_versions(self):
        with tempfile.TemporaryDirectory() as day,patch.object(ls,'fetch_amll',return_value=[]),patch.object(ls,'search',return_value=[ROW,dict(ROW,lyricsfile=ROW['lyricsfile'].replace('3000','3100'))]):
            got=ls.lookup(Path(day),TRACK)
            self.assertFalse(got.get('lyrics'))
            self.assertEqual(len(got['versions']),2)


    def test_credit_fallback(self):
        req=dict(TRACK,artist='Guest & Demo')
        hit=dict(ROW,artistName='Demo, Guest')
        with tempfile.TemporaryDirectory() as day,patch.object(ls,'fetch_amll',return_value=[]),patch.object(ls,'search',side_effect=[[],[hit,dict(hit,trackName='Test (Live)')]]):
            got=ls.lookup(Path(day),req)
            self.assertEqual(got['quality'],3)
            self.assertEqual(got['report']['lrclib'],'word')
            self.assertEqual(len(got['versions']),1)

    def test_overlap_and_bad_neighbor(self):
        overlap=XML.replace(b'1.5s',b'3.1s')
        with tempfile.TemporaryDirectory() as day,patch.object(ls,'fetch_amll',return_value=[(b'invalid','bad'),(overlap,'ok')]),patch.object(ls,'search',side_effect=TimeoutError):
            got=ls.lookup(Path(day),TRACK)
            self.assertEqual(got['report'],dict(amll='word',lrclib='error'))
            self.assertIn('<00:03.000>B',got['lyrics'])

    def test_reason(self):
        with tempfile.TemporaryDirectory() as day,patch.object(ls,'fetch_amll',return_value=[]),patch.object(ls,'search',return_value=[dict(ROW,trackName='Test (Live)')]):
            got=ls.lookup(Path(day),TRACK)
            self.assertEqual(got['report'],dict(amll='none',lrclib='mismatch'))
            self.assertNotIn('lyrics',got)

    def test_recording_id_matches_reissue_only(self):
        raw=b'{"metadata":[["isrc",["USABC1234567"]],["album",["Other"]],["artists",["Demo"]],["musicName",["Test"]]],"rawLyricFile":"123.ttml"}'
        with tempfile.TemporaryDirectory() as day,patch.object(ls,'get_bytes',side_effect=[raw,XML]),patch.object(ls,'search',return_value=[]):
            root=Path(day)
            self.assertFalse(ls.lookup(root,dict(TRACK,isrc='USABC1234568')).get('lyrics'))
            self.assertEqual(ls.lookup(root,dict(TRACK,isrc='US-ABC-12-34567'))['source'],'amll')

    def test_legacy_pin(self):
        with tempfile.TemporaryDirectory() as day,patch.object(ls,'fetch_amll',return_value=[]),patch.object(ls,'search',return_value=[ROW]):
            old=ls.lookup(Path(day),TRACK)
            pin=dict(TRACK,online=False,choice=old['id'],artist='Demo & Guest',primary_artist='Demo')
            self.assertEqual(ls.lookup(Path(day),pin)['lyrics'],old['lyrics'])

    def test_direct_sources(self):
        q=dict(id=17,title='Test',name='Test',singer=[dict(name='Demo')],interval=120,album=dict(name="B"))
        song=dict(id=42,name="Test",artists=[dict(name="Demo")],album=dict(name="B"),duration=120000)
        catalog=dict(body=dict(song=dict(list=[dict(q,title="Test (Live)"),dict(q,interval=54),q])))
        yrc="[1000,2000](1000,400,0)One (2000,500,0)two"
        with patch.object(ls,"platform_request",side_effect=[catalog,dict(songID=17,lyric="0000",qrc=1)] ) as call,patch.object(ls,"unpack_qrc",return_value=b"[ti:Test]\n[ar:Demo]\n[1000,2000]One (1000,400)two(2000,500)"):
            self.assertEqual(ls.platform_lookup(TRACK,"qq"),("word",yrc,"17"))
            self.assertEqual(call.call_args.args[1],{"songID":17})
        with patch.object(ls,"platform_request",side_effect=[dict(result=dict(songs=[song])),dict(yrc=dict(lyric=yrc))]):
            self.assertEqual(ls.platform_lookup(TRACK,"netease"),("word",yrc,"42"))
        with patch.object(ls,"platform_request",return_value=dict(result=dict(songs=[dict(song,name="Test (Live)")]))) as call:
            self.assertEqual(ls.platform_lookup(TRACK,"netease")[0],"mismatch")
            call.assert_called_once()

    def test_direct_report_and_legacy_refresh(self):
        with tempfile.TemporaryDirectory() as day,patch.object(ls,'fetch_amll',return_value=[]),patch.object(ls,'search',return_value=[dict(ROW,hasWordSync=False)]),patch.object(ls,'platform_lookup') as query:
            root=Path(day)
            ls.lookup(root,TRACK)
            query.assert_not_called()
            def response(req,source):
                if source=="qq":return "word","[1000,3000](1000,500,0)A (3000,500,0)B","1"
                return "mismatch","",""
            query.side_effect=response
            req=dict(TRACK,platforms=True)
            result=ls.lookup(root,req)
            self.assertEqual(result["source"],"qq")
            self.assertEqual(result["report"]["netease"],"mismatch")
            self.assertEqual(ls.lookup(root,req)["source"],"qq")
            self.assertEqual(query.call_count,2)
            self.assertFalse(ls.lookup(root,dict(req,title=r"C:\\secret.wav")).get('lyrics'))
            self.assertEqual(query.call_count,2)

    def test_platform_ambiguity(self):
        with patch.object(ls,'platform_request',return_value=dict(result=dict(songs=[]))):
            self.assertEqual(ls.platform_lookup(TRACK,"netease")[0],"none")
        with self.assertRaises(ValueError):
            ls.qq_text(b'[ti:Test (Live)]\n[ar:Demo]\n[100,50]x(100,20)',TRACK)

    def test_multi_artist_search_and_private_paths(self):
        req=dict(TRACK,artist='Demo/Guest')
        hit=dict(ROW,artistName='Guest & Demo')
        with tempfile.TemporaryDirectory() as day,patch.object(ls,'fetch_amll',return_value=[]),patch.object(ls,'search',return_value=[hit]) as search:
            result=ls.lookup(Path(day),req)
            self.assertEqual(result.get("source"),"lrclib")
            self.assertEqual(search.call_args.args,('Test','Demo & Guest'))
            for value in ["//pc/share","../file","Music/private.flac","C:/user/track","file:///x","artist//two","demo\ntrack","/Music/path"]:
                self.assertEqual(ls.lookup(Path(day),dict(req,artist=value))["report"],{"reason":"metadata"})
            self.assertEqual(search.call_count,1)

    def test_direct_timing_preferred_over_community_copy_and_cache(self):
        yrc="[1000,3000](1000,600,0)A (2900,500,0)B"
        def candidate(req,source):
            return ("word",yrc,"1") if source=="netease" else ("none","","")
        with tempfile.TemporaryDirectory() as day,patch.object(ls,'fetch_amll',return_value=[]),patch.object(ls,'search',return_value=[ROW]),patch.object(ls,"platform_lookup",side_effect=candidate):
            root=Path(day)
            got=ls.lookup(root,dict(TRACK,platforms=True))
            self.assertEqual(got.get("source"),"netease")
            self.assertEqual(len(got["versions"]),2)
            self.assertEqual(ls.lookup(root,dict(TRACK,online=False))["source"],"netease")
            pin=next(v['id'] for v in got["versions"] if v["source"]=="lrclib")
            self.assertEqual(ls.lookup(root,dict(TRACK,online=False,choice=pin))["source"],"lrclib")

    def test_first_search_uses_new_catalog_on_qq_failure(self):
        raw=b'{"metadata":[["artists",["Demo"]],["musicName",["Test"]],["album",["B"]],["qqMusicId",["42"]]],"rawLyricFile":"123.ttml"}'
        def request(method,fields):
            if method=="qq_search":raise ls.PlatformError("service_2001")
            if method=="qq_lyrics" and fields=={"songID":42}:return dict(songID=42,qrc=1,lyric="0000")
            if method=="netease_search":return dict(result=dict(songs=[]))
            raise AssertionError(method)
        with tempfile.TemporaryDirectory() as day,patch.object(ls,"platform_request",side_effect=request),patch.object(ls,"search",return_value=[]),patch.object(ls,"get_bytes",side_effect=[raw,b'bad']),patch.object(ls,"unpack_qrc",return_value=b"[ti:Test]\n[ar:Demo]\n[1000,2000]One (1000,400)two(2000,500)"):
            result=ls.lookup(Path(day),dict(TRACK,platforms=True))
            self.assertEqual(result.get("source"),"qq")
            self.assertEqual(result["report"]["qq"],"word")
            self.assertEqual(ls.lookup(Path(day),dict(TRACK,platforms=True,album='Other'))['report']['qq'],'service_2001')

    def test_cold_catalog_can_recover_empty_qq_search(self):
        raw=b'{"metadata":[["artists",["Demo"]],["musicName",["Test"]],["album",["B"]],["qqMusicId",["42"]]],"rawLyricFile":"123.ttml"}'
        def request(method,fields):
            if method=="qq_search":return dict(body=dict(song=dict(list=[])))
            if method=="qq_lyrics" and fields=={"songID":42}:return dict(songID=42,qrc=1,lyric="0000")
            if method=="netease_search":return dict(result=dict(songs=[]))
            raise AssertionError(method)
        with tempfile.TemporaryDirectory() as day,patch.object(ls,"platform_request",side_effect=request),patch.object(ls,"search",return_value=[]),patch.object(ls,"get_bytes",side_effect=[raw,b'bad']),patch.object(ls,"unpack_qrc",return_value=b"[ti:Test]\n[ar:Demo]\n[1000,2000]One (1000,400)two(2000,500)"):
            result=ls.lookup(Path(day),dict(TRACK,platforms=True))
            self.assertEqual(result.get("source"),"qq")

    def test_verified_qq_mid_and_subtitle(self):
        mid="003mH7Lh0sJGq9"
        raw=b'{"metadata":[["artists",["Demo"]],["musicName",["Test"]],["album",["B"]],["qqMusicId",["003mH7Lh0sJGq9"]]],"rawLyricFile":"123.ttml"}'
        with tempfile.TemporaryDirectory() as day:
            root=Path(day)
            (root/"amll-index.jsonl").write_bytes(raw+b"\n"+raw.replace(b'["003mH7Lh0sJGq9"]',b'["003mH7Lh0sJGq9","004xyz00000000"]'))
            self.assertEqual(ls.indexed_qq(root,TRACK),mid)
        track=dict(mid=mid,id=16,name="Test",title="Test",subtitle="Translation",singer=[dict(name="Demo")],interval=120,album=dict(name='B'))
        req=dict(TRACK,_qq_catalog_id=mid)
        body="[ti:Test (Translation)]\n[ar:Demo (デモ)]\n[1000,2000]One (1000,400)two(2000,500)"
        for change in ({},{"interval":78},{"mid":"wrong"},{"title":"Test (Live)"},{"singer":[dict(name="Other")]}):
            with patch.object(ls,"platform_request",side_effect=[dict(track_info=track|change),dict(songID=16,lyric="0000",qrc=1)]),patch.object(ls,"unpack_qrc",return_value=body.encode()):
                self.assertEqual(ls.platform_lookup(req,"qq")[0],"mismatch" if change else "word")
        with self.assertRaises(ValueError):
            ls.qq_text(body.encode(),TRACK)

    def test_trailing_music_needs_matching_recording_id(self):
        # Some TTML body durations are the last sung timestamp, not the audio length.
        xml=XML.replace(b'2:00.000',b'1:40.000').replace(b'4s',b'100s')
        raw=b'{"metadata":[["artists",["Demo"]],["musicName",["Test"]],["album",["B"]],["ncmMusicId",["123"]]],"rawLyricFile":"123.ttml"}'
        def request(method,fields):
            if method=="netease_search":
                return dict(result=dict(songs=[dict(id=123,name="Test",artists=[dict(name="Demo")],duration=120000,album=dict(name="B"))]))
            if method=="netease_lyrics":return {}
            return dict(body=dict(song=dict(list=[])))
        for idx,text,ok in [(raw,xml,True),(raw.replace(b'"123"',b'"777"'),xml,False),
                            (raw,xml.replace(b'100s',b'90s'),False),(raw,xml.replace(b'1:40',b'2:40'),False)]:
            with tempfile.TemporaryDirectory() as day,patch.object(ls,"platform_request",side_effect=request),patch.object(ls,"get_bytes",side_effect=[idx,text]),patch.object(ls,"search",return_value=[]):
                result=ls.lookup(Path(day),dict(TRACK,platforms=True))
                self.assertEqual(result.get("source"),"amll" if ok else None)

    def test_verified_cover_recovers_synced_original_and_translation(self):
        r=dict(TRACK,title="Moon（Cover Original）(单曲版)",artist="Artist (Alias)",platforms=True)
        candidate=dict(id=81,name="Moon",artists=[dict(name="Artist（Alias）")],album=dict(name="B"),duration=120050)
        lyric=dict(lrc=dict(lyric='{"t":0}\n[00:01.20]First\n[00:04.55]Second\n[00:10.00]'),
                   tlyric=dict(lyric='[00:01.200]翻译\n[00:05]Unmatched'))
        def server(method,fields):
            if method=="qq_search":raise ls.PlatformError("service_2001")
            if method=="netease_search":return dict(result=dict(songs=[candidate]))
            if method=="netease_lyrics" and fields=={"id":81}:return lyric
            raise AssertionError(method)
        with tempfile.TemporaryDirectory() as day,patch.object(ls,"platform_request",side_effect=server),patch.object(ls,"fetch_amll",return_value=[]),patch.object(ls,"search",return_value=[]):
            root=Path(day)
            hit=ls.lookup(root,r)
            self.assertEqual(hit.get("source"),"netease")
            self.assertEqual(hit["quality"],2)
            self.assertEqual(hit["report"]["netease"],"line")
            self.assertEqual(hit["lyrics"],"[00:01.200]First\n[00:01.200]翻译\n[00:04.550]Second\n[00:10.000]")
            self.assertEqual(ls.lookup(root,dict(r,online=False))["lyrics"],hit["lyrics"])
            self.assertEqual(ls.lookup(root,r)["report"],{})
            self.assertEqual(ls.lookup(root,dict(r,refresh=True))["report"]["qq"],"service_2001")

    def test_cover_cannot_cross_performers_albums_or_versions(self):
        r=dict(TRACK,title="Moon (Cover Original) (单曲版)",artist="Artist (Alias)")
        base=dict(id=81,name="Moon",artists=[dict(name="Artist（Alias）")],album=dict(name="B"),duration=120050)
        for change in [dict(name="Moon (Live)"),dict(name="Moon (Cover Other)"),dict(album=dict(name="Other")),
                       dict(artists=[dict(name="Original")]),dict(duration=122000)]:
            with patch.object(ls,"platform_request",return_value=dict(result=dict(songs=[base|change]))) as server:
                self.assertEqual(ls.platform_lookup(r,"netease")[0],"mismatch")
                server.assert_called_once()

    def test_line_fallback_checks_timeline_and_instrumental(self):
        row=dict(id=17,name='Test',artists=[dict(name='Demo')],duration=120000)
        for body in ['[00:00]纯音乐，请欣赏\n[00:01]Instrumental','[00:10]X\n[04:10]Y',
                     '[00:01]Only one','[00:01]\n[00:03]', '[00:03]A\n[00:01]B']:
            with patch.object(ls,"platform_request",side_effect=[dict(result=dict(songs=[row])),dict(lrc=dict(lyric=body))]):
                self.assertEqual(ls.platform_lookup(TRACK,"netease")[0],"no_word")

    def test_truncated_platform_copy_loses_live_and_cached_but_can_be_pinned(self):
        def document(ends):
            return "\n".join(f"[{ms},2000]({ms},300,0)A ({ms+600},400,0)B" for ms in ends)
        short=document([1000,20000,40000,50000])
        full=document([1000,20000,40000,50000,70000,85000,100000,116000])
        def lookup(req,source):
            return ("word",short,"31") if source=="qq" else ("word",full,"33")
        with tempfile.TemporaryDirectory() as day,patch.object(ls,'fetch_amll',return_value=[]),patch.object(ls,'search',return_value=[]),patch.object(ls,'platform_lookup',side_effect=lookup):
            root=Path(day)
            req=dict(TRACK,platforms=True)
            got=ls.lookup(root,req)
            self.assertEqual(got.get('source'),'netease')
            self.assertEqual(got.get('lyrics'),full)
            self.assertEqual(ls.lookup(root,dict(req,online=False))['lyrics'],full)
            pin=next(v['id'] for v in got['versions'] if v['source']=='qq')
            self.assertEqual(ls.lookup(root,dict(req,online=False,choice=pin))['lyrics'],short)

    def test_fragment_does_not_outrank_a_full_community_timeline(self):
        short="[50000,2000](50000,300,0)A (51600,300,0)B"
        whole="\n".join(f"[01:{n:02d}]<01:{n:02d}>A <01:{n:02d}.500>B" for n in (1,13,25,37,49))
        with tempfile.TemporaryDirectory() as day,patch.object(ls,'fetch_amll',return_value=[]),patch.object(ls,'search',return_value=[dict(ROW,hasWordSync=False,syncedLyrics=whole)]),patch.object(ls,'platform_lookup',side_effect=lambda req,s:("word",short,"1") if s=="netease" else ("none","","")):
            self.assertEqual(ls.lookup(Path(day),dict(TRACK,platforms=True)).get("source"),"lrclib")

    def test_cloud_block(self):
        from analyzer.qrc_codec import decode
        self.assertEqual(decode(bytes(8)).hex(),"d4f80aa34ca0b59c")

    def test_indexed_qq_id(self):
        raw=b'{"metadata":[["artists",["Demo"]],["musicName",["Test"]],["album",["B"]],["qqMusicId",["42"]]],"rawLyricFile":"123.ttml"}'
        with tempfile.TemporaryDirectory() as day:
            root=Path(day)
            (root/"amll-index.jsonl").write_bytes(raw)
            self.assertEqual(ls.indexed_qq(root,TRACK),42)
            self.assertIsNone(ls.indexed_qq(root,dict(TRACK,artist="Other")))
            self.assertIsNone(ls.indexed_qq(root,dict(TRACK,title="Test (Live)")))
            self.assertIsNone(ls.indexed_qq(root,dict(TRACK,album="Other")))
