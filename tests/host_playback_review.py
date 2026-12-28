"""Isolated SDK and panel review. Only generated audio and Null Output. Requires host approval."""
import json
import os
import shutil
import time
import uuid
from pathlib import Path

from io import BytesIO

from mutagen.id3 import APIC, TALB, TIT2, TPE1
from PIL import Image, ImageChops
from mutagen.wave import WAVE

from host_desktop_lyrics import Host, ROOT, isolated_player, make_wav, private_desktop, stage, write_json

BUILD = ROOT / "build"


def main():
    assert __debug__
    out = BUILD / "playback-review" / uuid.uuid4().hex
    out.mkdir(parents=True)
    print(out, flush=True)
    files = []
    # A known non-black gradient exercises actual masked art and the blurred stage, not just a placeholder.
    art=BytesIO()
    pattern=Image.new("RGB",(256,256))
    pattern.putdata([(48+x//2,68+y//3,212-(x+y)//4) for y in range(256) for x in range(256)])
    pattern.save(art,format="PNG")
    for name in ["First movement", "Second movement", "Third movement", "AIZO", "Amore",
                 "A very long title for the playback bar 轻轻越过山谷 · 终章与返场曲目 Long title at the end of the night"]:
        p = out / (name + ".wav")
        make_wav(p)
        # Only our generated WAVs receive local fixture tags.
        wav = WAVE(p)
        wav.add_tags()
        title = name if len(files)!=1 else name+" · 交响组曲 现场录音 第三乐章 · Night train (2026 concert performance)"
        wav.tags.add(TIT2(encoding=3, text=title))
        wav.tags.add(TPE1(encoding=3, text="Fixture ensemble"))
        wav.tags.add(TALB(encoding=3, text="Concert" if len(files)<3 else "Recordings"))
        if len(files)>=3:
            wav.tags.add(APIC(encoding=3,mime="image/png",type=3,desc="Cover",data=art.getvalue()))
        wav.save()
        p.with_suffix(".lrc").write_text("".join(f"[00:{i:02d}.00]Line {i} across the water\n[00:{i:02d}.00]测试歌词第 {i} 行\n" for i in range(0, 60, 3)), encoding="utf-8-sig")
        files.append("file://" + str(p))
    log, errors = [], []

    def check(ok, name):
        print("PASS" if ok else "FAIL", name, flush=True)
        if not ok:
            errors.append(name)

    with isolated_player(BUILD) as player, private_desktop() as desktop:
        profile = stage(player, ROOT / "test-player", "full")
        shutil.copytree(BUILD / "analyzer/smartshuffle-analyzer", profile / "smartshuffle/runtime/smartshuffle-analyzer")
        script = profile / "verdant/playback-review.js"
        script.write_text("var REVIEW_ROOT=" + json.dumps(str(out) + os.sep) + ";\n" +
                          (ROOT / "tests/host_playback_review.js").read_text(encoding="utf-8-sig"), encoding="utf-8-sig")
        with (profile / "verdant/app.js").open("a", encoding="utf-8") as f:
            f.write("\ninclude('playback-review.js');\n")
        h = Host(profile, "full", desktop)

        def panel(action, **args):
            key = uuid.uuid4().hex
            write_json(out / "job.tmp", dict(key=key, action=action, **args))
            os.replace(out / "job.tmp", out / "job.json")
            result = out / (key + ".json")
            start = time.monotonic()
            while time.monotonic()-start < 14:
                try:
                    r = json.loads(result.read_text(encoding="utf-8-sig"))
                except (ValueError, OSError):
                    time.sleep(.04)
                    continue
                assert not r.get("error"), r
                log.append([action, r])
                return r
            raise TimeoutError(action)

        def motion(name):
            if name in ("albums","stats"):
                panel("prepareTrace", name=name)
                time.sleep(.34)
            if name not in ("enter","exit"):
                panel("trace", name=name)
                time.sleep(1.8 if name=="marquee" else .54)
            result=panel("flushTrace")
            frames=result["frames"]
            print("TRACE",name,len(frames),[f["ms"] for f in frames],flush=True)
            check(frames and result["settled"],name+" recorded host paints and settled")
            if not frames:
                return
            clear=True
            for frame in frames:
                with Image.open(out/(frame["name"]+".png")) as image:
                    lit=image.convert("L")
                    clear &= lit.resize((1,lit.height)).getextrema()[0]>4
                    if name=="marquee":
                        clear &= lit.getextrema()[0]>3
            check(clear,name+" no blank bands in captured frames")
            if name in ("enter","exit"):
                check(frames[-1]["full"]==(name=="enter") and (frames[-1]["w"]>base["w"] if name=="enter"
                      else abs(frames[-1]["w"]-base["w"])<24),name+" actual window size and mode")
            elif name=="marquee":
                check(len({f["offset"] for f in frames if f["offset"] is not None})>=4,"title moves on the host clock")
            elif name in ("stats","albums"):
                check(any(0<f["fade"]<1 for f in frames) and not any(f["oldLayer"] for f in frames),
                      name+" real fade without outgoing bitmap")
                def main_pixels(frame):
                    with Image.open(out/(frame["name"]+".png")) as image:
                        return image.crop(result["main"]).convert("RGB")
                end=main_pixels(frames[-1])
                peak=max(high for f in frames for _,high in ImageChops.difference(main_pixels(f),end).getextrema())
                check(peak<=46,f"{name} all live frames within tint range (peak {peak})")
            elif name=="reduced":
                check(result["stage"]=="default" and all(f["t"]==1 for f in frames),"reduced motion skips cover movement")
            else:
                target="lyrics" if name=="reverse" else name
                check(any(0<f["t"]<1 for f in frames) and result["stage"]==target and frames[-1]["t"]==1,
                      name+" observed moving cover and destination")
                positions=[f["box"]["x"] for f in frames]
                directions=[b>a for a,b in zip(positions,positions[1:]) if b!=a]
                turns=sum(a!=b for a,b in zip(directions,directions[1:]))
                check(directions and turns==int(name=="reverse") and all(f["art"] for f in frames),
                      name+" continuous motion with expected direction changes and artwork")
                if name=="reverse":
                    check(0<result.get("at",0)<1 and all(result["before"][k]==result["after"][k] for k in ("x","y","size")),
                          "reverse continues at current cover position")

        def snap(name):
            time.sleep(.3)
            s = h.request("state")
            log.append((name, {k: s.get(k) for k in ("enabled","source","source_name","now_id","queue","native_next","remaining","return_source","native_order")}))
            return s

        def names(s, key):
            return [r["id"] for r in s[key]]

        def wait_track(expected):
            return h.bridge.wait(lambda s: s["now_id"] == expected, timeout=5)

        try:
            h.start()
            assert h.request("outputs")["response"]["active_output"].strip("{}").upper() == "EEEB07DE-C2C8-44C2-985C-C85856D96DA1"
            h.configure(online_lyrics=False, auto_search_eslyric=False, align_lyrics=False)
            other = h.fixture("setup", files=files[3:], name="Local results")["playlist"]
            src = h.fixture("setup", files=files[:3], name="Girls Band Cry")["playlist"]
            a,b,c = h.fixture("items",playlist=src)["items"]
            x,y,long_id = h.fixture("items",playlist=other)["items"]
            for mode in ("native","smart"):
                h.fixture("clear_queue")
                h.request("playback_mode", **({"mode":"native","order":0} if mode=="native" else {"mode":"smart"}))
                h.request("play",playlist=src,item=0)
                wait_track(a)
                state = snap(mode)
                key = "native_next" if mode=="native" else "remaining"
                next_id = names(state,key)[0]
                check(mode!="native" or next_id==b, "sequential successor")
                h.request("queue_add",tracks=[x])
                q = snap("append")
                check(q["source"]==state["source"] and q["now_id"]==a and names(q,"queue")==[x], mode+" append preserves source and playback")
                h.request("next")
                wait_track(x)
                mid = snap("priority playing")
                check(mid["source"]==state["source"] and names(mid,key)[:1]==[next_id],mode+" next display during priority")
                h.request("next")
                after = snap("back to playlist")
                check(after["now_id"]==next_id and after["source"]==state["source"],mode+" actual return to successor")
                h.request("queue_add",tracks=[x])
                h.request("queue_add",tracks=[y],position="next")
                insert = snap("insert")
                check(names(insert,"queue")==[y,x] and insert["now_id"]==next_id,mode+" insert ahead without interrupting")
                h.request("play",playlist=src,item=0)
                wait_track(a)
                check(names(snap("direct play with queued items"),"queue")==[y,x],mode+" explicit play retains queued items")
                h.fixture("clear_queue")
                h.request("play_match",tracks=[y],track_id=y)
                wait_track(y)
                temp = snap("temporary")
                check(temp["source_name"]=="__verdant_np__" and y not in names(temp,key),mode+" temporary single does not predict itself")
                check((temp.get("return_source") or {}).get("guid")==state["source"],mode+" return available")
                if temp.get("return_source"):
                    h.request("return_source",play=False)
                    returned=snap("return")
                    check(returned["source"]==state["source"] and returned["now_id"]==y,mode+" restore without interrupting")
                    h.request("next")
                    resumed=snap("resume")
                    check(resumed["now_id"] in names(returned,key)[:1] and resumed["source"]==state["source"],mode+" restored next plays displayed track")
            # A song played in a temporary list may already be next in the original round.
            h.request("play",playlist=src,item=0)
            wait_track(a)
            h.request("restart")
            todo=names(snap("fresh smart round"),"remaining")
            assert len(todo)==2 and a not in todo
            h.request("play_match",tracks=[todo[0]],track_id=todo[0])
            wait_track(todo[0])
            h.request("return_source",play=False)
            back=snap("same song in restored smart round")
            check(names(back,"remaining")==todo[1:] and back["now_id"]==todo[0],
                  "smart return counts current song once without skipping the rest")
            h.request("next")
            check(snap("smart after overlap")["now_id"]==todo[1],"smart next after overlapping search result")

            # The last native position must differ from the track chosen in smart mode.
            h.request("playback_mode",mode="native",order=0)
            h.request("play",playlist=src,item=0)
            wait_track(a)
            h.request("playback_mode",mode="smart")
            h.request("play",playlist=src,item=1)
            wait_track(b)
            h.request("playback_mode",mode="native",order=0)
            h.request("queue_add",tracks=[x])
            h.request("next")
            wait_track(x)
            check(names(snap("native mode after smart"),"native_next")[:1]==[c],
                  "native preview uses latest source position after smart mode and priority")
            h.request("next")
            check(snap("after switched priority")["now_id"]==c,"switched native order resumes after current song")

            for clear in (False,True):
                h.request("play",playlist=src,item=0)
                wait_track(a)
                h.request("play_match",tracks=[x,y],track_id=x)
                wait_track(x)
                if not clear:
                    h.request("queue_add",tracks=[long_id])
                h.request("return_source",play=False)
                if clear:
                    h.request("queue_add",tracks=[long_id])
                    h.request("queue_clear",scope="priority")
                else:
                    h.request("queue_remove",scope="priority",index=0,track_id=long_id)
                back=snap("cancel last priority")
                check(not back["queue"] and back["now_id"]==x and names(back,"native_next")[:1]==[b],
                      "cancel last priority retains native preview")
                if clear:
                    h.fixture("seek",time=59.5)
                    time.sleep(1.2)
                else:
                    h.request("next")
                check(snap("native after cancellation")["now_id"]==b,
                      "native resumes original playlist after "+("clear and EOF" if clear else "remove and Next"))

            h.request("play",playlist=src,item=0)
            wait_track(a)
            h.request("queue_add",tracks=[long_id])
            panel("openPlaylist",pl=other)
            for attempt in range(12):
                time.sleep(.2)
                if panel("playPlaylistRow",pl=other,item=0)["clicked"]:
                    break
            else:
                raise AssertionError("other playlist row not rendered")
            time.sleep(.45)
            direct=snap("native playlist row play")
            check(direct["source_name"]=="Local results" and direct["now_id"]==x and names(direct,"queue")==[long_id],
                  "native playlist row changes source and keeps priority")
            h.fixture("clear_queue")
            h.request("play",playlist=src,item=0)
            wait_track(a)
            panel("search",query="Amore")
            time.sleep(1)
            info=panel("read")
            check(info["matches"]==1,"Amore search")
            check(panel("replace",query="AIZO")["query"]=="AIZO","Ctrl+A replacement")
            panel("menu", choice="tail")
            time.sleep(.4)
            check(panel("queueShot",name="manual-tail")["next"]==x,"search menu tail displays expected next")
            panel("search",query="Amore")
            time.sleep(.4)
            panel("menu",choice="front")
            time.sleep(.4)
            check(panel("queueShot",name="manual-front")["next"]==y,"search menu next precedes tail")
            for expected in (y,x,b):
                h.request("next")
                wait_track(expected)
                check(snap("menu sequence")["source_name"]=="Girls Band Cry","menu next preserves source")
            panel("search",query="cancel-this")
            cancelled=panel("cancel")
            check(not cancelled["busy"] and not cancelled["query"],"cancel stops search")
            panel("search",query="unmatched-zz987654")
            start=time.monotonic()
            while panel("read")["busy"] and time.monotonic()-start<12:
                time.sleep(.15)
            check(time.monotonic()-start<12,"unknown query terminates")
            panel("search",query="AIZO")
            time.sleep(.7)
            panel("double")
            wait_track(x)
            check(snap("double")["source_name"]=="Girls Band Cry","search row double click plays now and keeps source")
            h.request("next")
            wait_track(c)
            panel("search",query="irrelevant-xx777",stall=True)
            start=time.monotonic()
            while panel("read")["busy"] and time.monotonic()-start<11:
                time.sleep(.2)
            recovered=panel("retry")
            check(recovered["held"] and recovered["retrying"] and "超时" in recovered["previous"],"withheld search result times out; Enter ignores late reply")
            start=time.monotonic()
            while panel("read")["busy"] and time.monotonic()-start<9:
                time.sleep(.2)
            retried=panel("read")
            check(not retried["issue"] and not retried["busy"],"retry completes")
            panel("search",query="Amore")
            time.sleep(.65)
            panel("playSearch")
            time.sleep(.5)
            actual=snap("UI search playback")
            check(actual["now_id"]==y and actual["source_name"]=="__verdant_np__","actual search result starts playback")
            single=panel("queueShot",name="single")
            check(not single["next"] and single["back"],"temporary single UI shows return and no self next")
            h.request("playback_mode",mode="native",order=2)
            time.sleep(.4)
            check(panel("queueShot",name="repeat-one")["back"],"single repeat keeps return button")
            h.request("playback_mode",mode="native",order=1)
            time.sleep(.4)
            loop=panel("queueShot",name="loop")
            check(loop["next"]==y and loop["repeat"],"intentional playlist repeat labelled")
            h.request("playback_mode",mode="native",order=0)
            time.sleep(.35)
            panel("returnClick")
            time.sleep(.5)
            returned=snap("clicked return")
            check(returned["source_name"]=="Girls Band Cry" and returned["now_id"]==y,"temporary list return button keeps playing")
            h.request("play",playlist=other,item=2)
            wait_track(long_id)
            time.sleep(.6)
            frames=panel("frames")
            check(frames["drawer"]>=272 and not frames["settings"] and not frames["stats"],"compact drawer releases data pages")
            check(frames["marquee"],"long title active")
            check(frames["albums"]>=2,"album transition uses populated catalog")
            check(frames["gap"]>=0 and frames["seek"]>=65,"compact transport hit targets and rail")
            check(frames["still"],"reduced motion navigation")
            for name in ("title-1","title-2","title-3","title-merged","entry-0","entry-1","entry-2"):
                with Image.open(out/(name+".png")) as image:
                    im=image.convert("RGB")
                    rows=im.resize((1,im.height))
                    check(min(max(rows.getpixel((0,j))) for j in range(im.height))>4,name+" no empty horizontal bands")
                    if name.startswith("title-"):
                        check(im.convert("L").getextrema()[0]>3,name+" light scene has no black patch")
            for first,mid in (("albums","transition"),("overview","overview-mid")):
                with Image.open(out/(first+".png")) as ref, Image.open(out/(mid+".png")) as step:
                    change=ImageChops.difference(ref.convert("RGB"),step.convert("RGB"))
                    check(max(high for low,high in change.getextrema())<=46,mid+" only a light tint, no outgoing layer")
            h.request("queue_add",tracks=[b,x])
            time.sleep(.5)
            for w,height in ((720,540),(1265,800)):
                panel("resize",width=w,height=height)
                time.sleep(.55)
                dims=panel("window",width=w)
                check(dims["first"]==b and dims["text"]>=160 and dims["clear"],"long priority title and separate remove/menu "+str(w))
                if w==720:
                    time.sleep(.68)
                    peek=panel("peek")
                    check(peek["complete"] and peek["cleared"],"full queue title on dwell, clears at menu")
                panel("openStats",width=w)
                time.sleep(.45)
                ready=panel("loadedStats",width=w)
                check(ready["loaded"] and ready["rows"]>0,"real stats state "+str(w))
                with Image.open(out/f"window-overview-{w}.png") as ref, Image.open(out/f"window-mid-{w}.png") as step:
                    change=ImageChops.difference(ref.convert("RGB"),step.convert("RGB"))
                    check(max(high for low,high in change.getextrema())<=46,"populated overview transition "+str(w))
                check(abs(dims["w"]-w)<24 and abs(dims["h"]-height)<32 and dims["q"]>=270 and dims["seek"]>=65,
                      "actual window "+str(dims))
                if w==1265:
                    motion("stats")
                for days,following in ([(30,7),(7,90),(90,None)] if w==1265 else [(30,None)]):
                    for _ in range(25):
                        time.sleep(.12)
                        period=panel("statsPeriod",width=w,next=following)
                        if period["ready"]:
                            break
                    check(period["ready"] and period["dates"]==period["filter"] and period["days"]==period["cells"]==days
                          and abs(period["hours"]-period["seconds"])<.01,"overview period "+str(days)+" days at "+str(w))
            motion("albums")
            motion("marquee")
            h.fixture("clear_queue")
            base=panel("actual")
            time.sleep(.7)
            motion("enter")
            full=panel("actualFull")
            check(full["full"] and full["w"]>base["w"] and full["h"]>base["h"],"isolated window enters fullscreen")
            with Image.open(out/"stage-background.png") as bg:
                bottom=bg.crop((0,bg.height-1,bg.width,bg.height)).convert("RGB")
                check(bg.size==(full["w"],full["h"]) and bg.convert("RGBA").getchannel("A").getextrema()==(255,255)
                      and bottom.convert("L").getextrema()[0]>4,"full-size opaque background including the last pixel row")
            for name in ("default","lyrics","reverse","reduced"):
                motion(name)
            check(panel("lyricStall")["retry"],"simulated lyric stall exposes retry")
            time.sleep(.65)
            restored=panel("lyricsBack")
            check(restored["ready"] and not restored["retry"],"fullscreen retry fetches offline document and removes hitbox")
            panel("leaveFull")
            time.sleep(.7)
            motion("exit")
            panel("mini")
            h.bridge.wait(lambda s:s["mini_player"]["enabled"],timeout=6)
            time.sleep(.7)
            r=panel("miniControls")
            check(r["mini"] and r["rail"]>=16 and r["volume"],"mini seek target")
            h.bridge.wait(lambda s:s["mini_player"]["always_on_top"],timeout=6)
            check(abs(h.fixture("status")["position"]-36)<3,"mini seek drag and pin")
            old=panel("move")
            time.sleep(.3)
            moved=panel("position")
            check((moved["x"],moved["y"])!=(old["x"],old["y"]) and moved["pinned"],"mini moves and stays pinned")
            panel("restore")
            h.bridge.wait(lambda s:not s["mini_player"]["enabled"],timeout=6)
            check(h.fixture("items",playlist=src)["items"]==[a,b,c],"original playlist unmodified")
        finally:
            write_json(out/"report.json",dict(log=log,errors=errors))
            h.close()
    assert not errors,errors


if __name__=="__main__":
    main()
