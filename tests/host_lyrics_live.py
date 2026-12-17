"""Opt-in live acceptance for public or explicitly allowlisted local controls in the isolated full host."""
import argparse
import hashlib
import json
import os
import re
from pathlib import Path
import shutil
import subprocess
import time
import uuid

from host_desktop_lyrics import Host, ROOT, isolated_player, private_desktop, stage, verify_null_output, write_json

BUILD = ROOT/"build"
CONTROLS = [("晴天","周杰伦",269,"叶惠美"),("十年","陈奕迅",205,"黑白灰")]


DAILY=Path(r"C:\Program Files\foobar2000\profile")


def same_highlight(a,b):
    # PlaybackTime can differ by a few ulps after two seeks to the same sample.
    return (a["line"]==b["line"] and abs(a["position"]-b["position"])<1e-6 and
            a["prefix"] is not None and b["prefix"] is not None and abs(a["prefix"]-b["prefix"])<1e-6)


def audio_hash(path):
    with path.open("rb") as audio:
        return hashlib.file_digest(audio,"sha256").hexdigest()


def local_files(profile,coverage=False):
    # Each session's allowlist stays in the ignored build directory. Never discover extra tracks on retry.
    if coverage:
        from lyric_coverage import manifest
        tokens=manifest(BUILD/"lyrics-live/coverage-allowlist.json")
        allowed=list(tokens)
    else:
        allowed=json.loads((BUILD/"lyrics-live/allowlist.json").read_bytes())
        if not 1<=len(allowed)<=12 or len(set(allowed))!=len(allowed):
            raise ValueError("Expect 1-12 reviewed controls")
    rows=json.loads((DAILY/"smartshuffle/personal.json").read_bytes())["history"]
    recent={hashlib.sha256(r["id"].encode()).hexdigest():r for r in sorted(rows,key=lambda x:x["started_at"])}
    result=[]
    for token in allowed:
        r=recent[token]
        key=r["id"]
        assert key.startswith("file://") and key.endswith("|0")
        path=Path(key[7:-2])
        assert path.suffix.lower() in (".mp3",".flac") and path.is_file() and path.is_absolute()
        if coverage and (not re.fullmatch(r"[A-Za-z]:",path.drive) or path.resolve()!=path):
            raise ValueError("Only reviewed local files are allowed")
        before=audio_hash(path)
        name=f'{r["artist"]} - {r["title"]}.lrc'
        profile_file=DAILY/"lyrics"/name
        imported=False
        if (Path(name).name==name and profile_file.is_file() and
            profile_file.resolve().parent==DAILY/"lyrics" and profile_file.stat().st_size<=1048576):
            shutil.copyfile(profile_file,profile/"lyrics"/name)
            imported=True
        result.append(dict(uri=key[:-2],path=path,title=r["title"],artist=r["artist"],original=before,imported=imported,duration=r["duration"]))
        if coverage:
            result[-1].update(group=tokens[token],token=token)
    return result


def prepare(player,out,local=False,coverage=False):
    profile=stage(player,ROOT/"test-player","full")
    runtime=profile/"smartshuffle/runtime/smartshuffle-analyzer"
    shutil.copytree(BUILD/"analyzer/smartshuffle-analyzer",runtime)
    # Compare with the current build, not an earlier everyday install. Retain the
    # exact payload hashes for the post-test deployment check, before instrumentation.
    manifest={}
    sources={"verdant":ROOT/"theme/verdant",
             "user-components-x64/foo_smartshuffle/foo_smartshuffle.dll":BUILD/"foo_smartshuffle.dll",
             "smartshuffle/runtime/smartshuffle-analyzer":BUILD/"analyzer/smartshuffle-analyzer"}
    for name,original in sources.items():
        files=original.rglob("*") if original.is_dir() else [original]
        for path in files:
            if not path.is_file():continue
            rel=Path(name)/path.relative_to(original)
            digest=audio_hash(path)
            assert audio_hash(profile/rel)==digest, path.name
            manifest[str(rel)]=digest
    write_json(out/"tested.json",manifest)
    print("Manifest OK",len(manifest),flush=True)
    # Test instrumentation only in this private instance.
    js=profile/"verdant/lyrics-live.js"
    js.write_text("var LIVE_OUT="+json.dumps(str(out)+"\\")+";\n"+
                  (ROOT/"tests/host_lyrics_live.js").read_text(encoding="utf-8-sig"),encoding="utf-8-sig")
    with (profile/"verdant/app.js").open("a",encoding="utf-8") as f:
        f.write("\ninclude('lyrics-live.js');\n")
    if local:return profile,local_files(profile,coverage)
    files=[]
    for i,(title,artist,duration,album) in enumerate(CONTROLS):
        path=player/f"control-{i}.flac"
        subprocess.run([ROOT/".venv/Scripts/python.exe","-B","-c", """
import sys,soundfile
path,title,artist,duration,album=sys.argv[1:]
with soundfile.SoundFile(path,'w',8000,1,subtype='PCM_16') as f:
    f.title=title
    f.artist=artist
    f.album=album
    f.buffer_write(bytes(16000*int(duration)),dtype='int16')
""",path,title,artist,str(duration),album],check=True)
        files.append("file://"+str(path))
    return profile,files


class Session:
    def __init__(self,host,out):
        self.host,self.out=host,out
        self.result={"checks":[],"steps":[],"searches":[]}

    def check(self,ok,label):
        self.result["checks"].append(dict(passed=bool(ok),label=label))
        print("PASS" if ok else "FAIL",label,flush=True)

    def send_command(self,request):
        write_json(self.out/"command.tmp",request)
        # JSplitter polls command.json. Windows may deny the atomic rename
        # during a read. Retain the same token throughout, including retries.
        for attempt in range(25):
            try:
                os.replace(self.out/"command.tmp",self.out/"command.json")
                return
            except PermissionError:
                if attempt==24:
                    raise
                time.sleep(.02)

    def ui(self,op="sample",**values):
        token=uuid.uuid4().hex
        request=dict(id=token,pid=self.host.process.pid,op=op,**values)
        self.send_command(request)
        deadline=time.monotonic()+12
        while time.monotonic()<deadline:
            try:
                ans=json.loads((self.out/"reply.json").read_text(encoding="utf-8-sig"))
                if ans.get("id")==token:
                    self.result["steps"].append(dict(op=op,**values,response=ans))
                    if "error" in ans:
                        raise RuntimeError(ans["error"])
                    return ans
            except (ValueError,OSError):
                pass
            time.sleep(.04)
        raise TimeoutError(op)

    def play(self,index):
        self.host.request("play",playlist=self.playlist,item=index)
        self.host.bridge.wait(lambda s:s.get("now_id")==self.ids[index])

    def search(self,index,tag,refresh=False):
        start=time.monotonic()
        if refresh:
            self.ui("details")
            time.sleep(.22)
            self.ui("menu",label="重新搜索歌词")
        else:
            self.play(index)
        states=[]
        while True:
            s=self.host.bridge.wait(lambda state:state.get("now_id")==self.ids[index],timeout=3)
            if s.get("now_id")==self.ids[index]:
                r=s.get("lyrics_search",{})
                event=(r.get("state"),s["desktop_lyrics"]["source"],s["lyrics_coverage"]["timed"])
                if not states or event!=states[-1][1]:
                    states.append((round(time.monotonic()-start,2),event))
                if event[0] in ("done","error","metadata","cache") and not s.get("lyrics_upgrading"):
                    if not refresh or any(st[1][0]=="running" for st in states):
                        break
            if time.monotonic()-start>35:
                break
            time.sleep(.04)
        rec=dict(tag=tag,elapsed=round(time.monotonic()-start,2),states=states,
                 report=s["lyrics_search"],coverage=s["lyrics_coverage"],source=s["desktop_lyrics"]["source"],
                 candidates=[(v["source"],v["quality"]) for v in s["lyrics_versions"]])
        self.result["searches"].append(rec)
        print(json.dumps(rec,ensure_ascii=True),flush=True)
        time.sleep(.8)
        self.ui(shot=tag)
        self.ui("details")
        time.sleep(.25)
        self.ui("menu",label="逐字覆盖与来源")
        time.sleep(.3)
        menu=self.ui(shot=tag+"-sources")["popup"]
        self.check(any("网易云" in t for t in menu) and any("QQ 音乐" in t for t in menu),tag+" provider menu")
        self.ui("close")
        time.sleep(.2)
        return s

    def timing(self,s,tag):
        h=self.host
        rev=s["lyrics_revision"]
        doc=h.request("lyrics_document",track_id=s["now_id"],revision=rev)["response"]["lyrics"]
        rows=[l for l in doc["lines"] if len(l.get("words",[]))>=4]
        self.check(len(rows)>10,tag+" multiple timed lines")
        if not rows:return
        row=next((l for l in rows if l["t"]>20 and l["words"][-1][2]-l["words"][0][2]>3),rows[-1])
        a,b=row["words"][0][2],row["words"][-1][2]
        self.ui("control",button="play")
        h.wait_paused(True)
        def seek(t,shot):
            self.ui("seek",at=t)
            time.sleep(.42)
            return self.ui(shot=shot)
        left=seek(a+.15,tag+"-start")
        right=seek(b-.1,tag+"-end")
        self.check(abs(left["position"]-a-.15)<.45 and abs(right["position"]-b+.1)<.45,tag+" seek by dragging")
        self.check(left["line"]==right["line"] and left["prefix"] is not None and
                   right["prefix"] is not None and right["prefix"]>left["prefix"],tag+" actual theme word progression")
        reverse=seek(a+.15,tag+"-reverse")
        self.check(same_highlight(reverse,left),tag+" reverse seek")
        paused=self.ui()
        self.check(paused["paused"] and paused["position"]==reverse["position"] and paused["prefix"]==reverse["prefix"],tag+" pause")
        self.ui("control",button="play")
        h.wait_paused(False)
        time.sleep(1)
        later=self.ui(shot=tag+"-moving")
        self.check(later["position"]>paused["position"]+.5 and later["prefix"]!=paused["prefix"],tag+" playback animation")
        self.ui("control",button="fullscreen")
        time.sleep(.6)
        full=self.ui(shot=tag+"-full")
        self.check(full["full"] and full["fsView"]=="lyrics" and full["timed"]>0,tag+" fullscreen")
        if full["full"]:self.ui("control",button="fullscreen")
        time.sleep(.5)
        self.ui("details")
        time.sleep(.25)
        self.ui("menu",label="本曲时间")
        time.sleep(.25)
        self.ui("menu",label="提前 0.1 秒")
        h.bridge.wait(lambda s:s.get("lyrics_offset_ms")==100,timeout=5)
        self.check(True,tag+" offset +100ms")

    def run(self,files):
        h=self.host
        h.start()
        self.playlist=h.fixture("setup",files=files,name="Live controls")["playlist"]
        self.ids=h.fixture("items",playlist=self.playlist)["items"]
        h.request("playback_mode",mode="native",order=0)
        h.configure(enabled=True,experimental_lyrics=True,online_lyrics=True,auto_search_eslyric=False,align_lyrics=False,karaoke_fill=True)
        self.check(not (h.profile/"smartshuffle/lyric-cache-v1").exists(),"empty cache")
        self.ui("open")
        tested=[]
        for i in range(2):
            tag=f"cold-{i}"
            state=self.search(i,tag)
            self.check(state["lyrics_search"].get("state")=="done",tag+" automatic search finished")
            self.check(state["lyrics_coverage"]["timed"]>0,tag+" automatic word timing")
            if not state["lyrics_coverage"]["timed"] and i==0:
                state=self.search(i,"manual-0",True)
            if state["lyrics_coverage"]["timed"]:
                from lyric_coverage import audit,document,playback_probe,outcome
                tested.append(i)
                metrics=audit(document(h,state),CONTROLS[i][2])
                probe=playback_probe(self,metrics.pop("probes"))
                metrics.update(motion=bool(probe),playback=probe,source=state["desktop_lyrics"]["source"])
                self.result.setdefault("coverage",[]).append(metrics)
                print("Whole document",i,metrics,flush=True)
                self.check(outcome(metrics),tag+" at least 80% of lines and moving glyphs during playback")
                self.timing(state,tag)
        if not tested:return
        i=tested[0]
        self.play(1-i)
        self.play(i)
        time.sleep(1.5)
        snap=self.ui(shot="switched")
        self.check(snap["ready"] and snap["timed"]>0 and h.bridge.state()["now_id"]==self.ids[i],"rapid switch back")
        h.configure(online_lyrics=False)
        pid=h.process.pid
        h.close()
        verify_null_output(h.profile/"config.sqlite")
        s=h.start()
        self.check(s["pid"]!=pid and not s["desktop_lyrics"]["online_lyrics"],"offline restart")
        self.ui("open")
        state=self.search(i,"restart")
        self.check(state["lyrics_search"].get("state")=="cache" and state["lyrics_coverage"]["timed"]>0,"offline cached word timing")
        self.check(state["lyrics_offset_ms"]==100,"track offset persisted")


    def audit_rows(self,s,record,prior=None):
        # Compare source rows with the native document. Retain counts, never the raw lyrics.
        source=s["desktop_lyrics"]["source"]
        if source not in ("netease","qq"):return
        wanted={v["id"] for v in s["lyrics_versions"] if v["source"]==source}
        if len(wanted)!=1:return
        from lyric_coverage import document,verified_merge
        rows=document(self.host,s)
        displayed={round(line["t"]*1000) for line in rows}
        for f in (self.host.profile/"smartshuffle/lyric-cache-v1").glob("*.json"):
            cache=json.loads(f.read_bytes())
            key=next(iter(wanted))
            if key not in cache:continue
            lines=cache[key]["lyrics"].splitlines()
            source_rows={int(m[1]):line for line in lines if (m:=re.match(r"^\[(\d+),\d+\]",line))}
            if not source_rows and cache[key]["quality"]==2:
                for line in lines:
                    match=re.match(r"^\[(\d+):(\d{2})\.(\d{3})\]",line)
                    if match:
                        minute,second,ms=map(int,match.groups())
                        source_rows.setdefault(60000*minute+1000*second+ms,line)
            missing=source_rows.keys()-displayed
            empty_tail={ms for ms,line in source_rows.items() if re.search(r"\(\d+,\d+,\d+\)$",line)}
            record["rows"]=dict(input=len(source_rows),shown=len(displayed),lost=len(missing),
                                empty_tail=len(empty_tail),exact_match=missing==empty_tail,
                                first_ms=min(displayed,default=None),last_ms=max(displayed,default=None))
            if missing and prior and cache[key]["quality"]>=3:
                count=verified_merge(source_rows,prior,rows)
                if count:
                    record["rows"].update(merged=count)
                    self.check(True,f"{source} retains original transcript and {count} verified added timings")
                    return
            print("Row audit",record["rows"],flush=True)
            self.check(bool(source_rows) and not missing,f"{source} retains all {len(source_rows)} timestamped lines")
            return

    def pick_candidate(self,version,tag):
        self.ui("details")
        time.sleep(.3)
        self.ui("menu",label="歌词版本")
        time.sleep(.35)
        menu=self.ui(shot=tag)["popup"]
        label=next(t for t in menu if t.endswith((version["version"] or version["id"])[-6:]))
        self.ui("menu",label=label)
        s=self.host.bridge.wait(lambda s:s["lyrics_choice"]==version["id"] and s["lyrics_coverage"]["timed"]>0
                                and s["desktop_lyrics"]["source"]==version["source"])
        time.sleep(.7)
        return s

    def test_conflict(self,s,tag,record):
        record["manual"]=[]
        for v in sorted(s["lyrics_versions"],key=lambda v:v["source"]=="netease"):
            if v["quality"]<3:continue
            suffix=tag+"-"+v["source"]
            fresh=self.pick_candidate(v,suffix+"-versions")
            sample=dict(source=v["source"],coverage=fresh["lyrics_coverage"])
            record["manual"].append(sample)
            print(suffix,sample,flush=True)
            self.audit_rows(fresh,sample)
            self.progress(fresh,suffix,sample)

    def rendered_coverage(self,state,duration,reference,prior=None):
        from lyric_coverage import audit,document,outcome,playback_probe
        result=audit(document(self.host,state),duration,prior)
        probes=result.pop("probes")
        moving=playback_probe(self,probes) if probes and not state["lyrics_instrumental"] else None
        result.update(reference=max(reference,result.get("reference",0)),source=state["desktop_lyrics"]["source"],
                      instrumental=state["lyrics_instrumental"],motion=bool(moving),playback=moving)
        result["passed"]=outcome(result)
        print("Rendered",result["source"],result["timed"],result["total"],bool(moving),result["passed"],flush=True)
        return result

    def local_run(self,tracks):
        # First test the actual cold path. Replaying with one feature at a time
        # diagnoses the source of the result but cannot establish first-play success.
        from lyric_coverage import run_coverage,needs_alignment_check
        self.local_originals={}
        run_coverage(self,tracks)
        host=self.host
        host.configure(align_lyrics=False,offset_ms=200)
        results=self.result["local"]=[]
        for index,t in enumerate(tracks):
            tag=f"local-{index:02d}"
            start=time.monotonic()
            self.play(index)
            trace=[]
            reference=0
            prior=None
            while time.monotonic()-start<40:
                s=host.bridge.wait(lambda state:state.get("now_id")==self.ids[index],timeout=3)
                status=s["lyrics_search"].get("state")
                cov=s["lyrics_coverage"]
                src=s["desktop_lyrics"]["source"]
                if src and src not in ("local_ai","netease","qq","lrclib","amll"):
                    if cov["total"]>reference:
                        from lyric_coverage import document
                        reference=cov["total"]
                        try:
                            prior=document(host,s)
                        except RuntimeError:
                            prior=None
                now=(status,src,cov["timed"])
                if not trace or trace[-1][1]!=now:trace.append((round(time.monotonic()-start,2),now))
                if (status in ("done","error","cache","metadata") or s["lyrics_instrumental"] or
                    (status is None and cov["timed"]>0 and not s["lyrics_loading"])) and not s["lyrics_upgrading"]:break
                time.sleep(.07)
            record=dict(index=index,title=t["title"],artist=t["artist"],imported=t["imported"],elapsed=round(time.monotonic()-start,2),
                        stages=trace,source=src,coverage=cov,report=s["lyrics_search"],
                        versions=[v["source"] for v in s["lyrics_versions"]],instrumental=s["lyrics_instrumental"])
            results.append(record)
            print(tag,record["elapsed"],src,cov,json.dumps(record["report"]),flush=True)
            time.sleep(.6)
            ui=self.ui()
            if not ui["ready"]:
                time.sleep(.8)
                ui=self.ui()
            record["visible"]=ui["timed"]
            prior=prior or self.local_originals.get(index)
            record["cold_ai"]=self.result["coverage"][index].get("coverage",{}).get("ai",0)
            self.audit_rows(s,record,prior)
            record["rendered"]=self.rendered_coverage(s,t["duration"],reference,prior)
            self.check(ui["timed"]>=cov["timed"] and ui["source"]==src,tag+" native to theme")
            if cov["timed"]:
                try:
                    self.progress(s,tag,record)
                except (AssertionError,TimeoutError,RuntimeError) as e:
                    self.check(False,tag+" progress "+str(e)[:120])
                    self.ui("open")
            self.ui("details")
            time.sleep(.25)
            self.ui("menu",label="逐字覆盖与来源")
            time.sleep(.28)
            menu=self.ui(shot=tag+"-details")["popup"]
            self.check(any("网易云" in v for v in menu) and any("QQ 音乐" in v for v in menu),tag+" menu")
            self.ui("close")
            time.sleep(.12)
            if record["report"].get("reason")=="conflict":self.test_conflict(s,tag,record)
            write_json(self.out/"results.json",self.result)

        available=[r for r in results if (r["coverage"]["timed"] or r.get("manual")) and r["versions"]]
        if available:
            record=max(available,key=lambda r:(r["rendered"]["passed"],not needs_alignment_check(r)))
            i=record["index"]
            self.play(i)
            s=host.bridge.wait(lambda s:s["lyrics_coverage"]["timed"]>0 and s["lyrics_cached"] and not s["lyrics_upgrading"])
            time.sleep(.6)
            fresh=self.search(i,"refresh",True)
            self.check(fresh["lyrics_coverage"]["timed"]>0 and fresh["lyrics_search"].get("state")=="done",
                       "manual refresh keeps usable timing")
            version=next((v for v in fresh["lyrics_versions"] if v["source"]==fresh["desktop_lyrics"]["source"]),fresh["lyrics_versions"][0])
            self.pick_candidate(version,"versions")
            self.check(True,"pin chosen version")
            self.play((i+1)%len(tracks))
            self.play(i)
            host.bridge.wait(lambda s:s["lyrics_choice"]==version["id"] and s["lyrics_coverage"]["timed"]>0)
            self.check(True,"pin after switch" if len(tracks)>1 else "pin after replay")
            host.configure(online_lyrics=False)
            pid=host.process.pid
            host.close()
            verify_null_output(host.profile/"config.sqlite")
            restarted=host.start()
            self.check(pid!=restarted["pid"] and not restarted["desktop_lyrics"]["online_lyrics"],"restart offline")
            self.ui("open")
            s=self.search(i,"offline",False)
            self.check(s["lyrics_choice"]==version["id"] and s["lyrics_coverage"]["timed"]>0 and
                       s["lyrics_search"].get("state")=="cache","pin after offline restart")
        misses=[r for r in results if needs_alignment_check(r)]
        if misses:
            host.configure(online_lyrics=False,align_lyrics=True)
        for rec in misses:
            i=rec["index"]
            self.play(i)
            start=time.monotonic()
            while time.monotonic()-start<120:
                s=host.bridge.wait(lambda state:state.get("now_id")==self.ids[i],timeout=3)
                if s["lyrics_alignment"] not in ("","running") or (time.monotonic()-start>6 and not s["lyrics_loading"] and s["lyrics_alignment"]=="" and not s["lyrics_coverage"]["total"]):break
                time.sleep(.25)
            rec["ai"]=dict(elapsed=round(time.monotonic()-start,2),state=s["lyrics_alignment"],coverage=s["lyrics_coverage"])
            print("Local alignment",i,rec["ai"],flush=True)
            time.sleep(.5)
            self.ui("details")
            time.sleep(.3)
            self.ui(shot=f"ai-{i}-status")
            self.ui("close")
            if s["lyrics_coverage"]["ai"]:
                time.sleep(.6)
                rec["ai"]["digest"]=self.timing_digest(s)
                rec["ai"]["rendered"]=self.rendered_coverage(s,tracks[i]["duration"],max(rec["coverage"]["total"],rec["rendered"]["reference"]),self.local_originals.get(i))
                self.progress(s,f"ai-{i}",rec["ai"])
                self.check(rec["ai"].get("motion") is True,f"AI {i} rendered timing")
            write_json(self.out/"results.json",self.result)

        from lyric_coverage import summarize
        self.result["online"]=summarize([r["rendered"] for r in results])
        self.result["combined"]=summarize([r.get("ai",{}).get("rendered",r["rendered"]) for r in results])
        print("Online then optional offline alignment",self.result["online"],self.result["combined"],flush=True)
        self.replay_alignment([r for r in misses if r["ai"].get("digest")])

    def timing_digest(self,state):
        doc=self.host.request("lyrics_document",track_id=state["now_id"],revision=state["lyrics_revision"])["response"]["lyrics"]
        times=[(line["t"],line.get("words",[])) for line in doc["lines"]]
        return hashlib.sha256(json.dumps(times).encode()).hexdigest()

    def replay_alignment(self,records):
        if not records:return
        host=self.host
        def snapshot():
            folder=host.profile/"smartshuffle/lyric-cache-v1/alignment"
            return {p.name:(p.stat().st_mtime_ns,audio_hash(p)) for p in folder.glob("*.json")}
        baseline=snapshot()
        self.check(len(baseline)>=len(records),"local timings stored")
        pid=host.process.pid
        host.close()
        verify_null_output(host.profile/"config.sqlite")
        restarted=host.start()
        config=restarted["desktop_lyrics"]
        self.check(restarted["pid"]!=pid and config["align_lyrics"] and not config["online_lyrics"],
                   "AI restart remains offline")
        self.ui("open")
        for row in records:
            i=row["index"]
            start=time.monotonic()
            self.play(i)
            state=host.bridge.wait(lambda s:s.get("now_id")==self.ids[i] and s["lyrics_coverage"]["ai"]>0,timeout=60)
            elapsed=round(time.monotonic()-start,2)
            same=self.timing_digest(state)==row["ai"]["digest"]
            self.check(same and state["lyrics_coverage"]==row["ai"]["coverage"],f"AI {i} same word times on replay")
            time.sleep(.7)
            view=self.ui(shot=f"ai-{i}-replay")
            self.check(view["ready"] and view["timed"]>=state["lyrics_coverage"]["ai"],f"AI {i} visible on replay")
            row["ai"]["replay"]=dict(elapsed=elapsed,same=same)
            print("Offline replay",i,elapsed,"s",flush=True)
        self.check(snapshot()==baseline,"replay did not rewrite cached timing")

    def progress(self,state,tag,record):
        h=self.host
        doc=h.request("lyrics_document",track_id=state["now_id"],revision=state["lyrics_revision"])["response"]["lyrics"]
        rows=[l for l in doc["lines"] if len(l.get("words",[]))>=2 and l["words"][-1][2]-l["words"][0][2]>1]
        if not rows:
            record["motion"]="no sustained timed row"
            return
        row=next((l for l in rows if 35<l["t"]<160 and len(l["words"])>4),rows[len(rows)//2])
        a,b=row["words"][0][2],row["words"][-1][2]
        self.ui("control",button="play")
        h.wait_paused(True)
        def go(t,suffix):
            self.ui("seek",at=t)
            time.sleep(.38)
            return self.ui(shot=tag+"-"+suffix)
        first=go(a-.05,"first")
        second=go(b-.26,"second")
        back=go(a-.05,"back")
        self.ui("control",button="play")
        h.wait_paused(False)
        time.sleep(.8)
        moving=self.ui()
        ok=first["prefix"] is not None and second["prefix"] is not None and first["line"]==second["line"] and second["prefix"]>first["prefix"]
        record["motion"]=ok
        self.check(ok,tag+" visible timing advances")
        self.check(same_highlight(first,back),tag+" reverse seek")
        self.check(moving["position"]>back["position"]+.35,tag+" resumed")
        if not self.result.get("fullscreen_checked"):
            self.ui("control",button="fullscreen")
            time.sleep(.6)
            full=self.ui(shot=tag+"-fullscreen")
            self.check(full["full"] and full["fsView"]=="lyrics" and full["timed"]>0,"fullscreen with local track")
            if full["full"]:self.ui("control",button="fullscreen")
            self.result["fullscreen_checked"]=True
            time.sleep(.4)


def main():
    parser=argparse.ArgumentParser()
    mode=parser.add_mutually_exclusive_group()
    mode.add_argument("--local",action="store_true")
    mode.add_argument("--coverage",action="store_true",help="Fixed allowlist, actual rendered word motion and line coverage")
    args=parser.parse_args()
    if args.coverage:
        from lyric_coverage import manifest,run_coverage
        manifest(BUILD/"lyrics-live/coverage-allowlist.json")
    out=BUILD/"lyrics-live"/uuid.uuid4().hex
    out.mkdir(parents=True)
    print(out,flush=True)
    with isolated_player(BUILD) as player, private_desktop() as desktop:
        profile,tracks=prepare(player,out,args.local or args.coverage,args.coverage)
        host=Host(profile,"full",desktop)
        session=Session(host,out)
        try:
            if args.coverage:run_coverage(session,tracks)
            elif args.local:session.local_run(tracks)
            else:session.run(tracks)
        except Exception as exc:
            session.result["failure"]=str(exc)
            raise
        finally:
            try:host.close()
            finally:
                if args.local or args.coverage:session.check(all(audio_hash(t["path"])==t["original"] for t in tracks),"audio files unchanged")
                write_json(out/"results.json",session.result)
        assert all(row["passed"] for row in session.result["checks"]), "See results.json"


if __name__=="__main__":
    main()
