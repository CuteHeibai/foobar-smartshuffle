"""Conservative acceptance criteria, shared by live measurements and regression tests."""
from collections import Counter
import hashlib
import json
import re
import time
import unicodedata
from math import isfinite


def independent_sample(eligible,controls,seed):
    """Draw from supplied local metadata only. Never enumerate files or write an allowlist."""
    if not isinstance(seed,str) or not seed.strip():
        raise ValueError("Declare the sampling seed before testing")
    def normalized(text):
        return " ".join(unicodedata.normalize("NFKC",text or "").casefold().split())
    identities={}
    def key(row):
        token=row["token"]
        if not isinstance(token,str) or not re.fullmatch("[0-9a-f]{64}",token):
            raise ValueError("Invalid input digest")
        artist,title=normalized(row.get("artist")),normalized(row.get("title"))
        # Unknown tags must not collapse every unknown track into one recording.
        identity=(artist,title) if artist and title else (token,)
        if identities.setdefault(token,identity)!=identity:
            raise ValueError("Inconsistent metadata for a single recording")
        return identity
    excluded={key(row) for row in controls}
    pool={}
    for row in eligible:
        k=key(row)
        if k not in excluded:
            pool[k]=min(pool.get(k,row["token"]),row["token"])
    if len(pool)<100:
        raise ValueError("Too few distinct recordings for an independent 100-song draw")
    def rank(identity):
        item=json.dumps([seed,identity],ensure_ascii=False,separators=(",",":"))
        return hashlib.sha256(item.encode("utf-8")).digest()
    return [pool[k] for k in sorted(pool,key=rank)[:100]]


def manifest(path):
    # No discovering tracks, paths or selecting substitutes during a run.
    groups=json.loads(path.read_bytes())
    if not isinstance(groups,dict) or set(groups)-{"control","sample"}:
        raise ValueError("Use an explicitly approved coverage manifest")
    tokens={}
    for group,limit in (("control",12),("sample",100)):
        ids=groups.get(group,[])
        if not isinstance(ids,list) or len(ids)>limit:
            raise ValueError("Invalid coverage group")
        for token in ids:
            if not isinstance(token,str) or not re.fullmatch("[0-9a-f]{64}",token) or token in tokens:
                raise ValueError("Duplicate or invalid token")
            tokens[token]=group
    if not tokens:
        raise ValueError("No approved tracks")
    return tokens


def originals(lines):
    original=[]
    for line in lines:
        if original and line["t"]>=0 and original[-1]["t"]==line["t"]:
            continue
        original.append(line)
    return original


def letters_of(text):
    return "".join(c for c in unicodedata.normalize("NFKC",text).casefold() if c.isalnum())


def needs_alignment_check(record):
    cov=record["coverage"]
    return (cov["timed"]<cov["total"] and not record["instrumental"] and not record.get("manual")
            and (not cov["timed"] or 5*cov["timed"]<4*cov["total"] or record.get("cold_ai")))


def verified_merge(source,reference,displayed):
    """A preview must leave every original line intact and supply the exact new onsets."""
    old=originals(reference)
    new=originals(displayed)
    if not old or [(l["t"],l["text"]) for l in new]!=[(l["t"],l["text"]) for l in old]:
        return 0
    matches=0
    for before,after in zip(old,new):
        if before.get("words"):
            if before["words"]!=after.get("words"):
                return 0
            continue
        words=after.get("words")
        if not words:
            continue
        start=round(after["t"]*1000)
        for ms,text in source.items():
            if abs(ms-start)>350:
                continue
            payload=text.partition("]")[2]
            markers=list(re.finditer(r"\((\d+),\d+,\d+\)",payload))
            expected=[]
            for i,m in enumerate(markers):
                token=payload[m.end():markers[i+1].start() if i+1<len(markers) else len(payload)]
                if token:
                    expected.append((token,max(start,int(m[1]))))
            actual=[(after["text"][k:k+n],round(a*1000)) for k,n,a,b in words]
            if len(actual)>1 and actual==expected:
                matches+=1
                break
        else:
            return 0
    return matches


def count_original_timing(reference,stream,duration,displayed):
    # Different sources may join two short lines. Credit both only when each
    # text has its own observed word onsets in the original time window.
    rows=originals(reference)
    # For an inline bilingual reference require that the complete original
    # text survives in the displayed vocal and its simultaneous translation.
    joined={}
    for vocal,translation in zip(displayed,displayed[1:]):
        if vocal["t"]==translation["t"] and vocal.get("words") and not translation.get("words"):
            key=letters_of(vocal["text"]+translation["text"])
            joined.setdefault(key,[]).append((vocal["t"],letters_of(vocal["text"])))
    body="".join(c for c,t in stream)
    floor=matched=total=0
    for i,row in enumerate(rows):
        if not row["text"].strip():
            continue
        total+=1
        wanted=letters_of(row["text"])
        if not wanted or row["t"]<0:
            continue
        for time_at,original in joined.get(wanted,[]):
            if original and abs(time_at-row["t"])<=1.2:
                wanted=original
                break
        end=rows[i+1]["t"] if i+1<len(rows) else duration
        idx=body.find(wanted,floor)
        while idx>=0:
            times=[stamp for _,stamp in stream[idx:idx+len(wanted)]]
            if min(times)>end+1.2:
                break
            if min(times)>=row["t"]-1.2 and max(times)<=end+1.2 and max(times)-min(times)>=.08:
                floor=idx+len(wanted)
                matched+=1
                break
            idx=body.find(wanted,idx+1)
    return total,matched


def audit(lines,duration,reference=None):
    """Inspect the full bridge document, excluding translations and empty rests only."""
    original=originals(lines)
    probes=[]
    stream=[]
    total=timed=0
    for i,line in enumerate(original):
        text=line["text"]
        if not text.strip():
            continue
        total+=1
        start=line["t"]
        end=original[i+1]["t"] if i+1<len(original) else duration
        visible=[]
        last=-1
        limit=0
        for offset,count,a,b in line.get("words",[]):
            if not (isfinite(a) and isfinite(b) and start<=a<=b<=end+.001 and
                    a>=last and limit<=offset<offset+count<=len(text)):
                visible=[]
                break
            limit=offset+count
            last=a
            letters=sum(ch.isalnum() for ch in text[offset:limit])
            if letters and b>a:
                visible.append((a,b,letters))
        if (len(visible)<2 or visible[-1][0]-visible[0][0]<.08 or
            sum(t[2] for t in visible)<.8*sum(ch.isalnum() for ch in text)):
            continue
        timed+=1
        if reference:
            for offset,count,a,b in line["words"]:
                if b>a:
                    stream.extend((c,a) for c in letters_of(text[offset:offset+count]))
        span=visible[-1][0]-visible[0][0]
        if span>=.75 and end<=duration+.5:
            probes.append((visible[0][0],visible[-1][0],len(visible),start))
    stats=dict(total=total,timed=timed,probes=probes)
    if reference:
        stats["reference"],stats["reference_timed"]=count_original_timing(reference,stream,duration,lines)
    return stats


def outcome(record):
    denominator=record.get("total",0)
    reference=record.get("reference",0)
    if reference>denominator and record.get("reference_timed",record.get("timed",0))*5<reference*4:
        return False
    return (not record.get("error") and not record.get("instrumental") and
            record.get("total",0)>=max(record.get("timed",0),2) and record.get("timed",0)*5>=denominator*4 and
            record.get("motion") is True)


def summarize(records):
    passed=[r for r in records if outcome(r)]
    return dict(count=len(records),success=len(passed),
                meets_target=bool(records) and len(passed)*10>=len(records)*9,
                all_percent=round(100*len(passed)/len(records),2) if records else None,
                instrumental=sum(bool(r.get("instrumental")) for r in records),
                motion=sum(r.get("motion") is True for r in records),
                sources=dict(Counter(r.get("source","") for r in passed)),
                errors=sum(bool(r.get("error")) for r in records))


def document(host,state):
    offset=0
    lines=[]
    while True:
        response=host.request("lyrics_document",track_id=state["now_id"],revision=state["lyrics_revision"],
                              offset=offset)["response"]
        if response.get("stale"):
            raise RuntimeError("stale lyrics")
        page=response["lyrics"]
        lines.extend(page["lines"])
        if "next" not in page:
            return lines
        if not offset<page["next"]<20000:
            raise RuntimeError("invalid lyrics pagination")
        offset=page["next"]


def playback_probe(session,probes):
    # Observe actual draw calls twice during uninterrupted playback, not only calculated prefixes.
    for start,last,_,i in sorted(probes,key=lambda p:(min(4,p[1]-p[0]),min(10,p[2])),reverse=True)[:3]:
        session.host.fixture("seek",time=max(0,start-.18))
        deadline=time.monotonic()+min(6,last-start+1)
        first=None
        while time.monotonic()<deadline:
            ui=session.ui()
            if ui["position"]>last+.25:
                break
            ink=ui.get("drawn")
            if not ink or not ui["ready"] or ui["paused"] or abs(ink["at"]-i)>.002:
                continue
            if first is None:
                first=(ui["position"],ink["prefix"])
            elif ui["position"]>first[0]+.24 and ink["prefix"]>first[1]+.16:
                return dict(begin=first,end=[ui["position"],ink["prefix"]],line_time=i)
    return None


def measure(session,index,track,session_record):
    h=session.host
    start=time.monotonic()
    session.play(index)
    changes=[]
    reference=0
    prior=None
    while True:
        state=h.bridge.wait(lambda s:s.get("now_id")==session.ids[index],timeout=4)
        elapsed=round(time.monotonic()-start,3)
        cov=state["lyrics_coverage"]
        source=state["desktop_lyrics"]["source"]
        stage=state["lyrics_search"].get("state")
        ai=state.get("lyrics_alignment","")
        if source and source not in ("local_ai","netease","qq","lrclib","amll"):
            if cov["total"]>reference:
                reference=cov["total"]
                try:
                    prior=document(h,state)
                except RuntimeError:
                    prior=None
        status=[source,stage,ai,cov["timed"],cov["total"]]
        if not changes or changes[-1][1]!=status:
            changes.append([elapsed,status])
        if elapsed>110:
            session_record["error"]="timeout"
            break
        if state.get("lyrics_instrumental"):
            break
        if (not state.get("lyrics_upgrading") and not state.get("lyrics_loading") and
            (stage in ("done","cache","metadata","error") or cov["total"] and cov["timed"]==cov["total"]) and
            (cov["timed"]==cov["total"] and cov["total"] or ai not in ("running","") or elapsed>8 and not ai)):
            break
        time.sleep(.08)
    lines=document(h,state)
    if prior and isinstance(getattr(session,"local_originals",None),dict):
        session.local_originals[index]=prior
    stats=audit(lines,track["duration"],prior)
    stats["reference"]=max(reference,stats.get("reference",0))
    probes=stats.pop("probes")
    session_record.update(**stats,source=source,coverage=cov,ai=ai,elapsed=elapsed,
                          stages=changes,report=state["lyrics_search"],instrumental=state["lyrics_instrumental"])
    session_record["first_word_s"]=next((t for t,st in changes if st[3]>0),None)
    if not state["lyrics_instrumental"] and probes:
        session_record["playback"]=playback_probe(session,probes)
    session_record["motion"]=bool(session_record.get("playback"))


def run_coverage(session,tracks):
    h=session.host
    h.start()
    session.playlist=h.fixture("setup",files=[t["uri"] for t in tracks],name="Mode acceptance coverage")["playlist"]
    session.ids=h.fixture("items",playlist=session.playlist)["items"]
    assert session.ids==[t["uri"]+"|0" for t in tracks]
    h.request("playback_mode",mode="native",order=0)
    h.configure(enabled=True,experimental_lyrics=True,online_lyrics=True,auto_search_eslyric=False,
                align_lyrics=True,karaoke_fill=True,offset_ms=0)
    session.check(not (h.profile/"smartshuffle/lyric-cache-v1").exists(),"no seeded lyrics cache")
    session.ui("open")
    records=session.result["coverage"]=[]
    for index,track in enumerate(tracks):
        row=dict(index=index,group=track.get("group","control"))
        records.append(row)
        try:
            measure(session,index,track,row)
        except (RuntimeError,TimeoutError,AssertionError) as exc:
            row["error"]=type(exc).__name__
        row["passed"]=outcome(row)
        print(index,row["group"],row.get("source"),row.get("timed"),row.get("total"),
              row.get("ai"),row.get("elapsed"),row.get("motion"),row.get("error",""),row["passed"],flush=True)
        (session.out/"coverage.json").write_text(json.dumps(records),encoding="utf-8")
    for group in ("control","sample"):
        batch=[r for r in records if r["group"]==group]
        if batch:
            session.result[group]=summarize(batch)
            print(group,session.result[group],flush=True)
    session.check(len(records)==len(tracks),"every approved recording accounted for")
    if "sample" in session.result:
        session.check(session.result["sample"]["meets_target"],"90% coverage among all randomly selected songs")
