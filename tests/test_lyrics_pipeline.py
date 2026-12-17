import unittest
import zlib
from unittest.mock import patch
from analyzer import lyrics as ly

class Pipeline(unittest.TestCase):
    track = dict(title="Moon", artist="A", album="B", duration=180)
    row = dict(trackName="Moon", artistName="A", albumName="B", duration=180,
               syncedLyrics="[00:01]Moon", instrumental=False)

    def test_match(self):
        for bad in [dict(trackName="Moon (Live)"), dict(artistName="X"), dict(duration=191)]:
            self.assertFalse(ly.select(self.track, [self.row | bad]))
        self.assertFalse(ly.select(self.track,[self.row,self.row | dict(syncedLyrics="[00:01]Wrong")]))
        self.assertTrue(ly.select(self.track,[self.row])["lyrics"])
        self.assertTrue(ly.select(self.track,[self.row | dict(instrumental=True,syncedLyrics=None)])["instrumental"])
        self.assertFalse(ly.select(self.track,[self.row|dict(duration=0)]))

    def test_timing(self):
        k="[1000,3500]<0,500,0>月<2200,300,0>光"
        q='<Lyric_1 LyricContent="[1000,3500]月(1000,500)光(3200,300)"/>'
        expected="[1000,3500](1000,500,0)月(3200,300,0)光"
        self.assertEqual(ly.convert(k.encode(),"krc"),expected)
        self.assertEqual(ly.convert(q.encode(),"qrc"),expected)
        raw=zlib.compress(k.encode())
        self.assertEqual(ly.convert(b"krc1"+bytes(v^ly.KRC[i%16] for i,v in enumerate(raw)),"krc"),expected)
        with self.assertRaises(ValueError):
            ly.inflate(zlib.compress(b"x"*2000000))

    def test_qrc_binary(self):
        from Crypto.Cipher import DES3
        def swap(b):
            return b"".join(b[i:i+4][::-1] for i in range(0,len(b),4))
        data = zlib.compress("[100,400]歌(100,400)".encode())
        data += bytes(-len(data)%8)
        cipher=DES3.new(swap(b"!@#)(*$%123ZXC!@!@#)(NHL"),DES3.MODE_ECB)
        blob=swap(cipher.encrypt(swap(data)))
        self.assertEqual(ly.convert(blob.hex().encode(),"qrc"),"[100,400](100,400,0)歌")
        self.assertEqual(ly.convert(ly.qmc(b"[offset:0]\n"+blob),"qrc"),"[100,400](100,400,0)歌")

    def test_alignment(self):
        words=[("月",1,1.5,.98),("光",3,3.4,.99)]
        self.assertEqual(ly.align(["月光"],words), "[1000,2400](1000,500,0)月(3000,400,0)光")
        self.assertFalse(ly.align(["错的歌词"],words))
        self.assertFalse(ly.align(["月光"],[]))

    def test_ai_stays_local(self):
        with patch.object(ly,"transcribe",return_value=([("月",1,1.5,.98),("光",3,3.4,.99)],None)), patch.object(ly,"search") as lookup:
            req=dict(audio=str(ly.Path.cwd()/"test.wav"),lines=["月光"],ai=True,online=False)
            self.assertIn("(3000,400,0)",ly.execute(req)["lyrics"])
            lookup.assert_not_called()

    def test_timed_search(self):
        with patch.object(ly,"search",return_value=[self.row|dict(syncedLyrics="[00:01]<00:01>Moon<00:02>")]) as lookup:
            got=ly.execute(dict(self.track,online=True,audio="private.flac"))
            lookup.assert_called_once_with("Moon","A")
            self.assertIn("<00:01>",got["lyrics"])

    def test_match_per_line(self):
        words=[("月",1,1.5,.98),("光",3,3.4,.99),("wrong",6,7,.7)]
        with patch.object(ly,"transcribe",return_value=(words,None)):
            req=dict(audio=str(ly.Path.cwd()/"test.wav"),lines=["月光","not this"],windows=[[900,4000],[4000,8000]],ai=True)
            self.assertIn("(3000,400,0)",ly.execute(req)["lyrics"])
            req["windows"]=[[10000,12000],[12000,15000]]
            self.assertFalse(ly.execute(req)["lyrics"])

    def test_visible_timing(self):
        self.assertFalse(ly.align_timed(["One two"],[[0,4000]],[("One two",1,3,.95)]))
        words=[("One",.2,.6,.9),("two",2,2.7,.95)]
        self.assertIn("(2000,700,0)",ly.align_timed(["One (two)"],[[0,4000]],words))
        self.assertFalse(ly.align_timed(["One two"],[[1000,4000]],[("One",.69,.71,.98),("two",.8,.9,.95)]))

    def test_guide_requires_matching_audio_and_valid_boundaries(self):
        # One wrong recognition must not discard a whole line with good timing evidence.
        words=[("明日",1,1.3,.91),("を",1.4,1.6,.81),("見て",2,2.3,.85),("る",2.5,2.8,.8)]
        parts=[("明日",0,320,.9),("を",320,550,.8),("見て",950,1300,.88),("よ",1540,1890,.4)]
        def run(tokens,asr=words):
            return ly.align_timed(["明日を見てよ"],[[1000,3000]],asr,lambda *args:tokens)
        self.assertEqual(run(parts),"[1000,1890](1000,320,0)明日(1320,230,0)を(1950,350,0)見て(2540,350,0)よ")
        self.assertFalse(run(parts,[]))
        self.assertFalse(run(parts,[("other",1.4,1.7,.9),("song",1.8,2.4,.9)]))
        self.assertFalse(run([(t,a,b,.04) for t,a,b,p in parts]))
        self.assertFalse(run(parts[:-1]+[("よ",1500,3200,.9)]))
        self.assertFalse(run([("明日を見てよ",0,1900,.99)]))
        self.assertFalse(run(parts[:-1]+[("な",1540,1890,.9)]))

    def test_alignment_cache_expires_on_audio_text_or_timing_changes(self):
        import tempfile
        from pathlib import Path
        with tempfile.TemporaryDirectory() as day:
            root=Path(day)
            path=root/"synthetic.fixture"
            path.write_bytes(b"demo")
            words=[("月",1,1.5,.98),("光",3,3.4,.99)]
            req=dict(audio=str(path),lines=["月光"],windows=[[900,4000]],ai=True)
            with patch.object(ly,"transcribe",return_value=(words,None)) as asr:
                cold=ly.execute(req,root)
                self.assertIn("(3000,400,0)",cold["lyrics"])
                warm=ly.execute(req,root)
                self.assertEqual(warm["lyrics"],cold["lyrics"])
                self.assertTrue(warm.get("cached"))
                self.assertEqual(asr.call_count,1)
                self.assertFalse(ly.execute(dict(req,lines=["错的"]),root)["lyrics"])
                self.assertFalse(ly.execute(dict(req,windows=[[910,4000]]),root).get("cached"))
                path.write_bytes(b"else")
                self.assertFalse(ly.execute(req,root).get("cached"))
                self.assertEqual(asr.call_count,4)
                path.write_bytes(b"demo")
                for p in (root/"lyric-cache-v1"/"alignment").glob("*.json"):
                    p.write_text("bad cache",encoding="utf8")
                self.assertEqual(ly.execute(req,root)["lyrics"],cold["lyrics"])
                self.assertEqual(asr.call_count,5)

    def test_recognition_skips_instrumental_gaps_and_preserves_song_clock(self):
        from types import SimpleNamespace
        class Recognizer:
            def transcribe(self,block,**options):
                # Outside the vocal sections our synthetic signal is silent.
                token=next((v for v in block[:16000] if v),None)
                if token is None:return [],SimpleNamespace(language="en")
                hit=SimpleNamespace(word=token,start=.4,end=.8,probability=.99)
                return [SimpleNamespace(no_speech_prob=.1,words=[hit])],SimpleNamespace(language="en")
        samples=bytearray(16000*50)
        samples[16000*15+6400]=1
        samples[16000*33+6400]=2
        words,lang=ly.recognize(Recognizer(),samples,None,[[15300,18000],[18000,23000],[33200,36000]])
        self.assertEqual([r[0] for r in words],[1,2])
        self.assertAlmostEqual(words[0][1],15.4)
        self.assertAlmostEqual(words[1][2],33.8)
        self.assertEqual(lang,"en")

    def test_qrcjson(self):
        self.assertEqual(ly.convert(b'{"lyric":"[100,400]a(100,100)b(300,100)"}',"qrcjson"),
                         "[100,400](100,100,0)a(300,100,0)b")
        with self.assertRaises(ValueError):
            ly.convert(b'{"lyric":null}',"qrcjson")

    def test_voice_only(self):
        with patch.object(ly,"detect_voice",return_value=False):
            result=ly.execute(dict(audio=str(ly.Path.cwd()/"test.wav"),ai=True))
            self.assertEqual(result["status"],"no_voice")
            self.assertNotIn("instrumental",result)

    def test_no_upload(self):
        with patch.object(ly,"search") as search:
            self.assertFalse(ly.execute(dict(self.track,online=False)))
            self.assertFalse(ly.execute(dict(self.track,online=True,title=r"C:\private\song.wav")))
            search.assert_not_called()
