"""Known-text alignment needs acoustic evidence; never turn guessed durations into karaoke."""
import unittest
import numpy as np

from analyzer import lyrics as ly


class Alignment(unittest.TestCase):
    def test_short_english_phrases_have_leading_audio_and_keep_original_text(self):
        from types import SimpleNamespace
        def align(language,text,begin):
            tokenized=[]
            tokenizer=SimpleNamespace(language_code=language,encode=lambda s:tokenized.append(s) or [1,2,3])
            def fake(_,tokens,encoded,frames):
                left,right=encoded
                self.assertEqual(left,max(0,begin-320) if language=="en" else begin)
                self.assertEqual(right,3100)
                return [[dict(word=s,start=a,end=b,probability=.9) for s,a,b in
                         ((tokenized[0][:-3],.17,.53),(tokenized[0][-3:],.65,1.05))]]
            result=ly.guide_words(SimpleNamespace(find_alignment=fake),tokenizer,lambda a,b:((a,b),100),
                                  10000,text,begin,3100)
            self.assertEqual("".join(r[0] for r in result),text)
            return tokenized[0],[(w[1],w[2]) for w in result]
        self.assertEqual(align("en","Night sky",1000),(" Night sky",[(0,210),(330,730)]))
        self.assertEqual(align("en","Night sky",100),(" Night sky",[(70,430),(550,950)]))
        self.assertEqual(align("ja","夜空の星",1000),("夜空の星",[(170,530),(650,1050)]))

    def test_do_not_publish_a_truncated_window_list(self):
        self.assertFalse(ly.align_timed(["hello there","the end"],[[0,1200]],
                         [("hello",.1,.4,.9),("there",.7,.9,.9)]))

    def test_two_independent_contexts_can_recover_a_continuous_late_verse(self):
        import tempfile
        from pathlib import Path
        from unittest.mock import patch
        lines=["星河岸","春风来","北极光","听雨声","长街灯","甲乙六","云深处","落日时","白露霜","海浪声"]
        windows=[[2000*i,2000*i+2000] for i in range(len(lines))]
        words=[(c,i*2+j*.37,i*2+j*.37+.26,.95) for i in (0,3,8) for j,c in enumerate(lines[i])]
        def run(mode="normal",heard=words):
            def guide(text,a,b):
                if text in lines:
                    position=lines.index(text)
                    # Only the corrected audio window agrees with the lyric.
                    score=.45 if mode!="unrelated" and a//2000==position and a%2000>=500 else .03
                    return [(ch,k*380,k*380+280,score) for k,ch in enumerate(text)]
                if len(text.split())!=(4 if mode=="four" else 5):
                    return []
                tokens=[]
                for k,line in enumerate(text.split()):
                    shift=740
                    if mode=="unstable":
                        shift=[110,430,750][(a//2000)%3]
                    if mode=="one" and line!=lines[5]:
                        shift=-1500
                    if k:
                        tokens.append((" ",k*2000-50,k*2000,.2))
                    for j,c in enumerate(line):
                        begin=k*2000+shift+[0,350,880][j]
                        tokens.append((c,begin,begin+240,.03 if mode=="weak" else .76))
                return tokens
            with tempfile.TemporaryDirectory() as d,patch.object(ly,"transcribe",return_value=(heard,guide)) as decode:
                root=Path(d)
                audio=root/"fixture.flac"
                audio.write_bytes(b"mock recording")
                req=dict(audio=str(audio),ai=True,windows=windows,lines=lines)
                result=ly.execute(req,root)
                replay=ly.execute(req,root)
                self.assertEqual(result.get("boundaries",[]),replay.get("boundaries",[]))
                if result.get("lyrics"):
                    self.assertTrue(replay.get("cached"))
                self.assertEqual(decode.call_count,1 if result.get("lyrics") else 2)
                return result
        hit=run()
        self.assertIn([10000,10740],hit.get("boundaries",[]))
        self.assertIn("(11090,240,0)乙",hit["lyrics"])
        self.assertFalse(run("unstable").get("boundaries"))
        self.assertIn([10000,10740],run("four").get("boundaries",[]))
        complete=[(c,i*2+j*.37,i*2+j*.37+.26,.95) for i in range(1,9) for j,c in enumerate(lines[i])]
        self.assertFalse(run(heard=complete).get("boundaries"))
        self.assertFalse(run("unrelated").get("boundaries"))
        self.assertFalse(run("one").get("boundaries"))
        self.assertFalse(run("weak").get("boundaries"))
        self.assertFalse(run(heard=words[:3]).get("boundaries"))

    def test_japanese_reading_confirms_mixed_spellings(self):
        text="青空に歌声"
        parts=[("青空",0,400,.75),("に",400,620,.7),("歌",620,1390,.71),("声",1390,1720,.85)]
        words=[("あおぞら",1.0,1.4,.81),("に",1.4,1.62,.9),("うた",1.62,2.39,.91),("ごえ",2.39,2.72,.9)]
        def align(heard,tokens=parts):
            return ly.align_timed([text],[[1000,3000]],heard,lambda *a:tokens)
        self.assertIn("(1620,770,0)歌",align(words))
        self.assertFalse(align([("あした",1.1,1.4,.9),("の",1.4,1.5,.9),("こころ",1.5,2.2,.8)]))
        self.assertFalse(align([(s,a,b,.01) for s,a,b,p in words]))
        self.assertFalse(align(words,[(s,a,b,.03) for s,a,b,p in parts]))

    def test_japanese_kana_and_chinese_homophones_are_not_identity_keys(self):
        for heard in ("高架船橋","架空天空"):
            self.assertFalse(ly.align_timed(["歌曲开始"],[[0,2300]],[(c,i*.3,i*.3+.25,.98) for i,c in enumerate(heard)],
                lambda *_:[(c,i*300,i*300+250,.9) for i,c in enumerate("歌曲开始")]))

    def test_token_at_rest_without_further_words_is_not_coverage(self):
        self.assertFalse(ly.align_timed(["Hey!"],[[500,1900]],[("Hey",.65,1,.92),("!",1.1,1.3,.98)]))
        fake=ly.guided_line("One two!",1000,3100,[("one",1.1,1.6,.85),("two",2,2.3,.8)],
                            lambda *_:[("One ",20,600,.93),("two",650,1400,.95),("!",1420,2000,.89)])
        self.assertNotIn("(2420,",fake)

    def test_repeated_line_uses_audio_evidence_not_a_copy_or_uniform_grid(self):
        # Match the same non-uniform phrase at a new acoustic onset.
        rng=np.random.default_rng(40)
        voice=rng.normal(0,.15,24000).astype("float32")
        silent=np.zeros(8*16000,"float32")
        a=1000
        target=5020
        line="one two three"
        words=[("one",1.,1.25,.96),("two",1.32,1.57,.95),("three",1.92,2.5,.89)]
        origins=[[a,3000],[4800,6880]]
        def align(clip,repeat=line):
            samples=silent.copy()
            samples[a*16:a*16+len(voice)]=voice
            samples[target*16:target*16+len(clip)]=clip
            guide=lambda *_:[]
            guide.samples=samples
            return ly.align_timed([line,repeat],origins,words,guide)
        match=align(voice*.45)
        self.assertIn("(5020,250,0)one ",match)
        self.assertIn("(5940,580,0)three",match)
        for bad in (silent[:24000],rng.normal(0,.15,24000),voice[::-1]):
            self.assertEqual(len(align(bad).splitlines()),1)
        self.assertEqual(len(align(voice,"not the same").splitlines()),1)

    def test_low_recall_needs_an_independent_recording_and_a_contrast(self):
        lines=["Listen here","In the sky","Follow me","Walk along the river"]
        windows=[[i*3000,i*3000+3000] for i in range(4)]
        words=[]
        for i,line in enumerate(lines[:3]):
            words.extend((w,i*3+j*.5,i*3+.4+j*.5,.95) for j,w in enumerate(line.split()))
        # The first pass has no reliable spelling on the last line.
        parts=["Walk ","along ","the ","river"]
        def run(actual,other,transcript=words,positions=(120,850,1350,1980),text=lines):
            def guide(line,a,b):
                if line!=text[-1]:return []
                return [(p,t,t+300,actual if a==9000 else other) for p,t in zip(parts,positions)]
            return ly.align_timed(text,windows,transcript,guide)
        recovered=run(.73,.04)
        self.assertIn("(9120,300,0)Walk (9850,300,0)along ",recovered)
        self.assertEqual(len(recovered.splitlines()),4)
        # Avoid matching an unrelated label, a repeated hallucination, a single
        # anchor, a missing model score, or timings that have collapsed.
        self.assertNotIn("Walk ",run(.73,.65))
        self.assertNotIn("Walk ",run(.09,.002))
        self.assertNotIn("Walk ",run(.8,.02,words[:2]))
        self.assertNotIn("Walk ",run(.8,.01,[]))
        self.assertNotIn("Walk ",run(.8,.01,positions=(1,1,1,1)))
        self.assertNotIn("Walk ",run(.73,.04,text=lines[:3]+["Different song"]))

    def test_recovery_requires_distributed_acoustic_evidence_in_two_windows(self):
        lines=["Night rain","Autumn breeze","Birds sing","Follow the river"]
        windows=[[3000*i,3000*i+3000] for i in range(4)]
        anchors={i:"timed" for i in range(3)}
        def run(score,other,context=0,shift=0):
            def guide(text,start,end):
                if text.endswith(" "+lines[3]) and context:
                    return [("Birds sing ",100,2500,.8)]+[(w,a+3000+shift,b+3000+shift,context)
                            for w,a,b in (("Follow ",0,480),("the ",650,1000),("river",1590,2330))]
                p=score if start==9000 else other[start//3000]
                return [("Follow ",0,480,p),("the ",650,1000,p),("river",1590,2330,p)]
            result=anchors.copy()
            ly.recover_anchored(lines,windows,result,guide)
            return result.get(3,"")
        self.assertIn("(9650,350,0)the ",run(.29,[.04,.03,.02]))
        self.assertEqual(run(.29,[.04,.28,.3]),"")
        self.assertEqual(run(.14,[.06]*3),"")
        self.assertIn("(10590,740,0)river",run(.14,[.06]*3,.48,60))
        self.assertEqual(run(.14,[.06]*3,.48,500),"")
        self.assertEqual(run(.08,[.004]*3),"")
        self.assertEqual(run(.56,[.5]*3,.6,0),"")

    def test_other_chorus_must_win_on_the_changed_words_not_just_the_common_hook(self):
        lines=["夕阳染红了远处的山峰","夕阳染红了远处的天空"]
        windows=[[0,3500],[3500,7000]]
        def check(first,second,exact=()):
            def guide(text,a,b):
                p=first if text==lines[0] else second
                return [(c,i*270,i*270+250,v) for i,(c,v) in enumerate(zip(text,p))]
            rows={0:"test"}
            ly.reject_conflicting_phrases(lines,windows,rows,guide,exact)
            return 0 in rows
        self.assertFalse(check([.8]*8+[.02,.01],[.75]*8+[.83,.9]))
        self.assertTrue(check([.8]*8+[.02,.01],[.75]*8+[.83,.9],exact={0}))
        self.assertTrue(check([.1]*8+[.3,.4],[.9]*8+[.28,.34]))
        self.assertTrue(check([.7]*10,[.68]*10))

    def test_unsupported_repetition_needs_more_than_one_bad_word(self):
        line="风吹过天边"
        def check(probs):
            def guide(text,a,b):
                return [(c,i*320,i*320+310,p) for i,(c,p) in enumerate(zip(text,probs if a==0 else [.84]*5))]
            rows={0:"left",1:"right"}
            ly.reject_conflicting_phrases([line,line],[[0,2100],[3200,5250]],rows,guide,set())
            self.assertIn(1,rows)
            return 0 in rows
        self.assertFalse(check([.74,.004,.012,.11,.7]))
        self.assertTrue(check([.78,.66,.003,.73,.8]))
        self.assertTrue(check([.48,.43,.32,.42,.5]))

    def test_a_confident_first_half_cannot_mask_a_missing_phrase(self):
        text="春天回来了大海在远方"
        parts=[(c,i*290,280+i*290,p) for i,(c,p) in enumerate(zip(text,[.8,.9,.85,.6,.5,.01,.03,.04,.01,.35]))]
        self.assertFalse(ly.aligned_intervals(text,0,3200,parts,.35))
        self.assertTrue(ly.aligned_intervals(text,0,3200,[(w,a,b,max(.25,p)) for w,a,b,p in parts],.35))

    def test_repeated_chorus_is_not_an_independent_negative_window(self):
        lines=["Falling into the light","Fall into the light","Fall into the night","Falling into the night"]
        rows={0:"a",1:"b",2:"c"}
        def guide(_,a,b):
            p=.85 if a==9000 else .01
            return [(s,i*400,i*400+350,p) for i,s in enumerate(("Falling ","into ","the ","night"))]
        ly.recover_anchored(lines,[[i*3000,i*3000+3000] for i in range(4)],rows,guide)
        self.assertNotIn(3,rows)

    def test_homophones_are_only_used_when_audio_and_original_agree(self):
        text="夏天的星空"
        heard=[(c,.5+.31*i,.8+.31*i,.86) for i,c in enumerate("下添的心空")]
        parts=[(c,310*i,310*i+300,.71) for i,c in enumerate(text)]
        self.assertIn("(1430,300,0)星",ly.align_timed([text],[[500,2400]],heard,lambda *_:parts))
        self.assertFalse(ly.align_timed([text],[[500,2400]],heard,lambda *_:[]))
        self.assertFalse(ly.align_timed([text],[[500,2400]],heard,lambda *_:[(c,a,b,.01) for c,a,b,p in parts]))
