"""Read public timing formats and rank recordings locally. Cache only in the profile."""
import base64
import concurrent.futures
from collections import Counter, namedtuple
from functools import lru_cache
import hashlib
import json
import os
import re
import tempfile
import time
import xml.etree.ElementTree as ET
from pathlib import Path

from analyzer.lyrics import LIMIT, norm, search, select, convert, unpack_qrc
from analyzer.lyric_catalog import Catalog
from analyzer.lyric_timing import combine

BASE = "https://raw.githubusercontent.com/amll-dev/amll-ttml-db/main/"
MAX_MS = 24 * 3600000
NETEASE_RESULTS = 30  # One page. Only verified releases enter the three-lyric budget.


def stamp(ms):
    if type(ms) is not int or not 0 <= ms < MAX_MS:
        raise ValueError("invalid time")
    return f"{ms//60000:02}:{ms//1000%60:02}.{ms%1000:03}"


def timed_row(start, end, text, words):
    prefix = "[" + stamp(start) + "]"
    if not words:
        return prefix + text
    if not isinstance(words, list) or len(words)>1024:
        raise ValueError("invalid word list")
    parts = []
    last = start
    for i,w in enumerate(words):
        a = w["start_ms"]
        b = w.get("end_ms")
        if b is None:
            b = words[i+1]["start_ms"] if i+1<len(words) else end
        if b is not None and i+1<len(words):
            # Keep the next onset when adjacent syllables overlap.
            b=min(b,words[i+1]["start_ms"])
        if a<last or (b is not None and b<a):
            raise ValueError("inverted word")
        parts.append("<"+stamp(a)+">"+w["text"])
        if b is not None:
            parts.append("<"+stamp(b)+">")
        last = b if b is not None else a
    return prefix+"".join(parts)


def lyricsfile(raw):
    import yaml
    if not isinstance(raw,str) or len(raw)>LIMIT:
        raise ValueError("invalid YAML size")
    loader=getattr(yaml,"CSafeLoader",yaml.SafeLoader)
    depth=0
    for event in yaml.parse(raw,Loader=loader):
        if getattr(event,'anchor',None) or getattr(event,'tag',None):
            raise ValueError("unexpected YAML reference")
        if isinstance(event,yaml.events.CollectionStartEvent):
            depth+=1
        if isinstance(event,yaml.events.CollectionEndEvent):
            depth-=1
        if depth>12:
            raise ValueError("nested YAML")
    rows=yaml.load(raw,Loader=loader)["lines"]
    if not isinstance(rows,list) or len(rows)>4096:
        raise ValueError("invalid rows")
    result=[]
    for row in rows:
        words=row.get("words")
        text=row["text"]
        if words and "".join(w["text"] for w in words)!=text:
            raise ValueError("text mismatch")
        result.append(timed_row(row["start_ms"],row.get("end_ms"),text,words))
    return "\n".join(result)


def millis(s):
    if s.endswith("ms"):
        return int(s[:-2])
    parts=s.removesuffix("s").split(":")
    if len(parts)>3:
        raise ValueError("unsupported clock format")
    t=0
    for part in parts:
        t=t*60+float(part)
    return round(t*1000)


def ttml(data):
    if len(data)>LIMIT or b"<!DOCTYPE" in data.upper() or b"\0" in data:
        raise ValueError("invalid TTML")
    tree=ET.fromstring(data)
    def attr(e,key):
        return next((v for k,v in e.attrib.items() if k.split("}")[-1]==key),"")
    body=tree.find(".//{*}body")
    if body is None:
        raise ValueError("missing body")
    duration=millis(body.get("dur","0"))/1000
    rows=[]
    translated={}
    for entry in tree.findall(".//{*}translation//{*}text"):
        translated.setdefault(attr(entry,"for"),"".join(entry.itertext()).strip())
    for p in body.findall(".//{*}p"):
        if not p.get("begin"):
            continue
        start=millis(p.get("begin"))
        end=millis(p.get("end")) if p.get("end") else None
        words=[]
        translation=translated.get(attr(p,"key"),"")
        content=p.text or ""
        for span in p:
            role=attr(span,"role")
            text="".join(span.itertext())
            if role=="x-translation":
                translation=translation or text.strip()
            elif role not in ("x-roman","x-bg"):
                content+=text
                if text and span.get("begin"):
                    words.append(dict(start_ms=millis(span.get("begin")),text=text,
                                      end_ms=millis(span.get("end")) if span.get("end") else None))
            tail=span.tail or ""
            content+=tail
            if words and not tail.strip() and "\n" not in tail:
                words[-1]["text"]+=tail
        if not content.strip():
            continue
        if norm("".join(w["text"] for w in words))!=norm(content):
            words=[]
        try:
            rows.append(timed_row(start,end,content.strip(),words))
        except ValueError:
            # An invalid word interval does not invalidate the line start.
            rows.append(timed_row(start,end,content.strip(),[]))
        if translation:
            rows.append("["+stamp(start)+"]"+translation)
    return "\n".join(rows),duration


def get_bytes(relative,limit):
    import requests
    with requests.get(BASE+relative,stream=True,timeout=(3,6),allow_redirects=False) as r:
        if r.status_code!=200:
            raise ValueError("AMLL unavailable")
        buf=bytearray()
        for chunk in r.iter_content(32768):
            buf.extend(chunk)
            if len(buf)>limit:
                raise ValueError("response too large")
        return bytes(buf)


def save(path,data):
    path.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent,delete=False) as tmp:
        tmp.write(data)
    try:
        os.replace(tmp.name,path)
    finally:
        Path(tmp.name).unlink(missing_ok=True)


CREDIT_SEPARATOR=re.compile(r"\s*(?:&|/|,|、|;|×|\s+(?:feat(?:uring)?|ft)\.?\s+)\s*",re.I)
GUEST_SUFFIX=re.compile(r"(.+?)\s*[\[(](?:feat(?:uring)?|ft)\.?\s+([^()\[\]]+)[\])]",re.I)


def artists(s):
    # A featured artist may be present both in TITLE and in a multi-value ARTIST tag.
    return sorted({re.sub(r"\s+\(","(",name) for a in CREDIT_SEPARATOR.split(norm(s)) if (name:=norm(a))})


def outside_cv(value):
    return re.sub(r"\(cv:\s*[ぁ-ヿ一-龥々]{2,18}\)","",norm(value))


def search_artist(title,artist):
    """Allow slash-separated credits without forwarding filenames, paths or URLs."""
    for value in (title,artist):
        if not isinstance(value,str) or not 0<len(value.strip())<=256 or re.search(r'[\x00-\x1f]',value):
            return None
        if "\\" in norm(value) or re.search(r"\S+@\S+\.\w",norm(value)):
            return None
    # Some legitimate song titles repeat a motif separated by colons. Keep
    # drive names, URI schemes, alternate data streams and paths out of queries.
    normalized=outside_cv(title)
    # Conventional East Asian subtitles often have no space after the colon.
    # Do not exempt a drive, URI scheme or another colon inside the subtitle.
    normalized=re.sub(r"(?<=[\u3400-\u9fffぁ-ヿ가-힣)])[:](?=[\u3400-\u9fffぁ-ヿ가-힣])","：",normalized)
    if normalized.count(":")>1 and not re.fullmatch(r"([^\W\d_]{2,16}):\1:",normalized):
        return None
    if ":" in normalized:
        prefix,_,rest=normalized.partition(":")
        if (len(prefix)<2 or prefix in {"file","ftp","https","http","data","mailto","ssh","smb","spotify"}
                or not (rest.startswith(" ") or re.fullmatch(r"([^\W\d_]{2,16}):\1:",normalized))):
            return None
    if "/" in normalized:
        return None
    # A truncated role list is not a usable artist name. Retain the credited
    # ensemble only for this explicit, unterminated character-credit format.
    cast=re.fullmatch(r"([^\[\]/／:：]+?)\s+\[[^\]/／]*\bCV[:：][^\]/／]+\.\.\.",artist,re.I)
    if cast:
        artist=cast[1].strip()
    parts=[part.strip() for part in re.split(r"[/／]",artist)]
    if len(parts)>1:
        if len(parts)>8 or any(not part or part.startswith((".","~")) for part in parts):
            return None
        if re.search(r'\.\w{1,8}$',parts[-1]) or norm(parts[0]) in {"users","home","music","mnt","data","storage","sdcard"}:
            return None
    result=" & ".join(parts)
    if len(result)>256 or re.search(r'[/\\:]',outside_cv(result)):
        return None
    return result


def credits(title,artist):
    title=norm(title)
    guest=GUEST_SUFFIX.fullmatch(title)
    if guest:
        title=guest[1]
        artist+=" & "+guest[2]
    return title,artists(artist)


def recording(value):
    code=norm(value).replace("-","")
    return code if re.fullmatch(r"[a-z]{2}[a-z0-9]{3}\d{7}",code) else ""


@lru_cache(maxsize=1)
def _read_public_index(path,revision):
    """Parse one bounded, immutable revision shared by all three catalog lookups."""
    titles={}
    performers={}
    with path.open("rb") as stream:
        data=stream.read(16*LIMIT+1)
    if len(data)>16*LIMIT:
        return {},{}
    for number,raw in enumerate(data.splitlines()):
        if number>=40000:
            break
        try:
            item=json.loads(raw)
            meta=dict(item["metadata"])
            cast=meta["artists"]
            if not isinstance(cast,list) or not 1<=len(cast)<=32:
                continue
            cast="&".join(cast)
            entry=(number,meta,item.get("rawLyricFile",""))
            for key in artists(cast):
                performers.setdefault(key,[]).append(entry)
            names=meta.get("musicName")
            if isinstance(names,list):
                for key in {credits(s,cast)[0] for s in names[:32] if isinstance(s,str)}:
                    titles.setdefault(key,[]).append(entry)
        except (KeyError,TypeError,ValueError,AttributeError,RecursionError):
            continue
    return titles,performers


def public_index(path):
    info=path.stat()
    if info.st_size>16*LIMIT:
        return {},{}
    return _read_public_index(path,(info.st_ino,info.st_mtime_ns,info.st_size))


def local_netease_id(req):
    value=req.get("netease_id")
    return value if isinstance(value,str) and re.fullmatch("[1-9][0-9]{0,10}",value) else ""


def amll_entries(index,target,req):
    """Look up possible aliases locally. The caller still verifies every release."""
    titles=public_index(index)[0]
    direct=titles.get(target[0],())
    if not (local_netease_id(req) or recording(req.get("isrc"))) or version_note(target[0]):
        return direct
    original,translated=bilingual_parts(req["title"])
    album=norm(req.get("album"))
    keys=[norm(translated)] if original else []
    if album.startswith(target[0]+"("):
        keys.append(album)
    if not keys:
        return direct
    # Album/translation can find a candidate, never establish identity.
    possible={e[0]:e for key in keys for e in titles.get(key,())}
    possible.update((e[0],e) for e in direct)
    return possible.values()


def simplified_han(value):
    """Use the host's script mapping only for a second, credited title."""
    if os.name!="nt" or not re.fullmatch(r"[\u3400-\u9fff]{2,128}",value):
        return value
    import ctypes
    buf=ctypes.create_unicode_buffer(len(value)+1)
    try:
        # LCMAP_SIMPLIFIED_CHINESE, applied in memory only.
        if ctypes.windll.kernel32.LCMapStringEx("zh-CN",0x02000000,value,-1,buf,len(buf),None,None,0):
            return buf.value
    except (AttributeError,OSError,ValueError):
        pass
    return value


def credited_title(req,target,meta,names):
    """Called only after an ID and the complete artist list agree."""
    labels={norm(t) for t in names if isinstance(t,str)}
    left,right=bilingual_parts(req["title"])
    if left and {norm(left),norm(right)}.issubset(labels):
        return True
    album=norm(req.get("album"))
    if not album or album not in map(norm,meta.get("album",[])) or version_note(target[0]):
        return False
    if left and norm(right) in labels:
        local=simplified_han(norm(left))
        return any(simplified_han(t)==local for t in labels)
    # Some singles put a descriptive project credit in the album and
    # catalog title. Do not remove arbitrary parentheticals or mix names.
    return bool(album in labels and not version_note(album) and
                re.fullmatch(re.escape(target[0])+r"\([\u3400-\u9fff《》·]{1,32}(?:同人曲|原创曲|主题曲|印象曲)\)",album))


def fetch_amll(root,req):
    index=root/"amll-index.jsonl"
    if not index.exists() or time.time()-index.stat().st_mtime>86400:
        try:
            data=get_bytes("metadata/raw-lyrics-index.jsonl",16*LIMIT)
            if b'"rawLyricFile"' in data:
                save(index,data)
        except Exception:
            if not index.exists():
                raise
    if index.stat().st_size>16*LIMIT:
        return []
    found=[]
    tentative=[]
    target=credits(req['title'],req['artist'])
    isrc=recording(req.get('isrc'))
    local_id=local_netease_id(req)
    identified=[]
    def defer():
        if req.get("_defer") is not None:
            req["_defer"].append(True)
    for _,meta,name in amll_entries(index,target,req):
        try:
            if not re.fullmatch(r'[\w,-]{1,100}\.ttml',name,re.ASCII):
                continue
            codes={recording(c) for c in meta.get('isrc',[])}-{""}
            if isrc and codes and isrc not in codes:
                continue
            ids=meta.get("ncmMusicId",[])
            ids=[str(x) for x in ids] if isinstance(ids,list) else []
            same=bool(isrc and isrc in codes or local_id and local_id in ids)
            cast="&".join(meta["artists"])
            names=meta["musicName"][:32]
            matches=any(credits(t,cast)==target for t in names)
            if same and not matches and artists(cast)==target[1]:
                matches=credited_title(req,target,meta,names)
            extra=(not matches and not version_note(target[0])
                   and any(norm(t)==target[0] for t in meta["musicName"])
                   and set(target[1]) < set(artists(cast)) and len(artists(cast))<=len(target[1])+2)
            if not matches and not extra:
                continue
            album=norm(req.get('album'))
            qq_ids=meta.get("qqMusicId",[])
            qq_ids=[str(x) for x in qq_ids] if isinstance(qq_ids,list) else []
            if extra:
                if req.get("_verify_text"):
                    tentative.append((name,ids,qq_ids,True))
                else:
                    defer()
                continue
            if not same and album and meta.get('album') and album not in map(norm,meta['album']):
                # Cross-release match only when the concurrently verified recording
                # is explicitly listed in this entry. Never relax an ISRC conflict.
                for provider,links in (("netease",ids),("qq",qq_ids)):
                    job=req.get("_"+provider+"_job")
                    if not job or not links:
                        continue
                    try:
                        status,_,ident=job.result()
                    except Exception:
                        continue
                    if status in ("word","line","no_word") and ident and ident in links:
                        break
                else:
                    if req.get("_verify_text"):
                        tentative.append((name,ids,qq_ids,True))
                    else:
                        defer()
                    continue
            if same:
                identified.append((name,ids,qq_ids,False))
            else:
                found.append((name,ids,qq_ids,False))
        except (KeyError,TypeError,ValueError,AttributeError):
            continue
    results=[]
    candidates={item[0]:item for item in tentative+found+identified}
    for candidate in list(candidates.values())[-2:][::-1]:
        name,ids,qq_ids,verify=candidate
        try:
            raw=get_bytes("raw-lyrics/"+name,LIMIT)
            results.append((raw,name,ids,qq_ids,verify,candidate in identified))
        except Exception:
            continue
    if candidates and not results:
        raise ValueError("AMLL download failed")
    return results


def lr_candidates(req):
    rows=search(req["title"],req["artist"])
    title,people=credits(req["title"],req["artist"])
    second=bilingual_title(req["title"])
    if (len(people)>1 or second) and not any(
            isinstance(r,dict) and r.get("hasWordSync") and isinstance(r.get("trackName"),str)
            and isinstance(r.get("artistName"),str)
            and credits(r["trackName"],r["artistName"])==(title,people) for r in rows):
        try:
            extra=search(second or title,"")
            # A crowded first page must not squeeze out an exact alternate hit.
            rows=sorted(rows[:40]+extra[:40],key=lambda r: not (isinstance(r,dict) and r.get("hasWordSync")))
        except Exception:
            if not rows:
                raise
    return rows[:40]


class PlatformError(Exception):
    pass


def platform_request(action,fields):
    import requests
    if action=="qq_suggest":
        url="https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg"
        args=dict(params={"key":fields["key"],"format":"json"},headers={"Referer":"https://y.qq.com/"})
    elif action.startswith("qq_"):
        search=action=="qq_search"
        method="DoSearchForQQMusicDesktop" if search else "GetPlayLyricInfo"
        module="music.search.SearchCgiService" if search else "music.musichallSong.PlayLyricInfo"
        param=dict(fields,search_type=0,num_per_page=6,page_num=1) if search else dict(fields,qrc=1,crypt=1,trans=0,roma=0,type=-1)
        if action=="qq_detail":
            method,module,param="get_song_detail_yqq","music.pf_song_detail_svr",fields
        elif action=="qq_artist":
            method,module="get_singer_detail_info","music.web_singer_info_svr"
            param=dict(fields,sort=5,sin=0,num=60)
        elif action=="qq_album":
            method,module="GetAlbumSongList","music.musichallAlbum.AlbumSongList"
            param=dict(fields,albumID=0,begin=fields.get("begin",0),num=60,order=2)
        url="https://u.y.qq.com/cgi-bin/musicu.fcg"
        args=dict(json={"req":dict(method=method,module=module,param=param)},headers={"Referer":"https://y.qq.com/"})
    else:
        search=action=="netease_search"
        url="https://music.163.com/api/"+("search/get/web" if search else "song/lyric/v1")
        params=dict(fields,type=1,limit=NETEASE_RESULTS,offset=0) if search else dict(fields,lv=0,yv=0,kv=0,tv=0)
        args=dict(params=params,headers={"Referer":"https://music.163.com/"})
    with requests.request("POST" if "json" in args else "GET",url,timeout=(2,4),stream=True,allow_redirects=False,**args) as r:
        if r.status_code!=200:
            raise PlatformError("http_"+str(r.status_code))
        data=bytearray()
        for chunk in r.iter_content(32768):
            data.extend(chunk)
            if len(data)>LIMIT:
                raise ValueError("oversized provider response")
    result=json.loads(data)
    if action=="qq_suggest":
        if not isinstance(result,dict) or result.get("code")!=0 or result.get("subcode",0)!=0:
            raise PlatformError("service")
        return result.get("data",{})
    if "json" in args:
        if result.get("code")!=0 or result.get("req",{}).get("code")!=0:
            code=result.get("req",{}).get("code") or result.get("code")
            raise PlatformError("service_"+str(code) if isinstance(code,int) else "service")
        return result["req"]["data"]
    if result.get("code")!=200:
        raise PlatformError("service")
    return result


def verify_qq_tags(text,req,detail=None):
    target=credits(req["title"],req["artist"])
    def tags(key,default):
        found={v.strip() for v in re.findall(r"\["+key+r":([^\]\r\n]*)\]",text,re.I) if v.strip()}
        if len(found)>1:
            raise ValueError("conflicting lyric credits")
        return next(iter(found),default)
    title=norm(tags("ti",req["title"]))
    performer=tags("ar",req["artist"])
    note=re.fullmatch(r"(.+?)\s*\((《[^()]+)\)",title)
    if note and not version_note(note[2]):
        title=note[1]
    if detail and detail.get("_roles"):
        if not verified_role_tags(performer,req,detail):
            raise ValueError("other featured vocalist")
        roles=detail["_roles"][1]
        ver=re.fullmatch(r"(.+?) \(([^()]+) ver\.?\) \[([^\[\]]+ remix)\]",norm(req["title"]))
        if (ver and set(artists(ver[2]))==roles and title==ver[1]+" ("+ver[3]+")" and
                all(any(raw.startswith(label+"(cv") for raw in artists(performer)) for label in roles)):
            title=norm(req["title"])
        performer=req["artist"]
    if detail:
        performer=re.sub(r"\s*[\(（][ぁ-ヿー・\s]+[\)）]","",performer)
        bilingual=re.fullmatch(r"(.*?[ぁ-ヾ].*?)\s*[(（]([^()（）]{2,48})[)）]",performer)
        if (bilingual and len(target[1])==1 and
                (norm(bilingual[2]) in detail.get("_credit_names",()) or
                 (not version_note(bilingual[2]) and re.fullmatch(r"[\u3400-\u9fff]{2,12}",bilingual[2]))) and
                artists(bilingual[1])==target[1] and
                artists("&".join(s["name"] for s in detail.get("singer",[])))==target[1]):
            performer=bilingual[1]
        # The catalog may include a matching translated or film subtitle.
        subtitle=norm(detail.get("subtitle"))
        base=norm(detail.get("name"))
        if (detail.get("_verified_title")==req["title"] and
                (title==norm(detail.get("title")) or edition_parts(title)==edition_parts(norm(req["title"]))
                 or (title==base and norm(req["title"])==base+" (cover)"))
                and norm(release_title(req,detail))==norm(req["title"])):
            title=norm(req["title"])
        elif base==norm(req["title"]) and title in {norm(detail.get("title")),f"{base} ({subtitle})"} and not version_note(title):
            title=base
    if credits(title,performer)!=target:
        raise ValueError("other recording or performer")


def solo_header_matches(raw,text,req,detail):
    """An album-wide duet tag may accompany a solo track with its own title card."""
    if not (detail and detail.get("_roles") and req.get("_peers") and
            norm(req.get("album")) and norm(detail.get("album",{}).get("name"))==norm(req["album"])
            and abs(detail["interval"]-req["duration"])<=1):
        return False
    expected,roles=detail["_roles"]
    if len(roles)!=1:
        return False
    title=norm(req["title"])
    base=norm(detail.get("name"))
    if (title!=norm(detail.get("title")) or title!=base+" ("+next(iter(roles))+" ver.)" or
            set(artists(" & ".join(p["name"] for p in detail["singer"])))!=expected):
        return False
    if [norm(t) for t in re.findall(r"\[ti:([^\]\n]+)\]",raw,re.I)]!=[base]:
        return False
    tags=re.findall(r"\[ar:([^\]\n]+)\]",raw,re.I)
    if len(tags)!=1:
        return False
    _,cast,listed,_,generic=role_cast(base,tags[0])
    if not generic or not roles<listed or not expected<cast or len(cast)!=len(expected)+1:
        return False
    rows=text.removeprefix("[offset:0]\n").splitlines()
    if not rows or not re.match(r"^\[(?:\d{1,3}|1\d{3}),",rows[0]):
        return False
    heading=re.sub(r"\(\d+,\d+,\d+\)","",rows[0].partition("]")[2])
    label,_,credited=heading.rpartition(" - ")
    if not (norm(label)==title and verified_role_tags(credited,req,detail) and
            role_cast(base,credited)[2]==roles):
        return False
    body="\n".join(rows[1:])
    sung=whole_vocal(body)
    return len(sung)>=28 and any(whole_vocal(peer)==sung and same_recording_clock(body,peer)
                                 for peer in req["_peers"])


def qq_text(raw,req,detail=None):
    content=raw.decode("utf-8-sig")
    text=convert(raw,"qrc")
    try:
        verify_qq_tags(content,req,detail)
    except ValueError:
        if not solo_header_matches(content,text,req,detail):
            raise
    # QRC sometimes timestamps the complete personnel list as if it were
    # sung. A malformed credit there must not invalidate the actual song.
    lines=text.splitlines()
    def plain(line):
        return re.sub(r"\(\d+,\d+,\d+\)","",line.partition("]")[2]).strip()
    head=1 if lines and lines[0].startswith("[offset:") else 0
    start=head
    if start<len(lines):
        title,separator,cast=plain(lines[start]).rpartition(" - ")
        if separator and edition_parts(norm(title))==edition_parts(norm(req["title"])):
            try:
                verify_qq_tags("[ar:"+cast+"]",req,detail)
            except ValueError:
                pass
            else:
                if cast and "[" not in cast and "]" not in cast:
                    start+=1
    stop=start
    while stop<len(lines) and _PRODUCTION.match(plain(lines[stop])):
        stop+=1
    if (start>head or stop-start>=2) and len(lines)-stop>=2:
        lines=lines[:head]+lines[stop:]
    tail=len(lines)
    while tail>head and _PRODUCTION.match(plain(lines[tail-1])):
        tail-=1
    if len(lines)-tail>=2 and tail>=head+2:
        lines=lines[:tail]
    return "\n".join(lines)


def qq_lines(data,req,detail):
    """Use a verified ordinary LRC payload if the service did not return QRC."""
    value=data.get("lyric")
    if not isinstance(value,str) or not value or len(value)>LIMIT:
        return ""
    value=value.lstrip("\ufeff \t\r\n")
    if not value.startswith("["):
        try:
            value=base64.b64decode(value,validate=True).decode("utf-8-sig")
        except ValueError:
            return ""
    verify_qq_tags(value,req,detail)
    return synced_copy({"lrc":{"lyric":value}},req["duration"])


def version_note(title):
    return re.search(r"\b(?:live|remix|cover|edit|instrumental|version|demo|acoustic|karaoke|tv[ .-]?(?:size|ver)|op|ed|ver|concert|unplugged|short|remaster(?:ed)?|piano)\b|现场|片段|演唱会|伴奏|翻唱|纯音乐|改编",title,re.I)


def qq_ids(values):
    if not isinstance(values,(tuple,list)):
        return set()
    result=set()
    for value in values[:16]:
        if not isinstance(value,str):
            continue
        if re.fullmatch(r"[1-9]\d{0,10}",value):
            result.add(int(value))
        elif re.fullmatch(r"[a-zA-Z0-9]{14}",value):
            result.add(value)
    return result


def linked_qq_rows(ids):
    rows=[]
    for value in ids[:2]:
        key="song_mid" if isinstance(value,str) else "song_id"
        result=platform_request("qq_detail",{key:value})
        detail=result.get("track_info") if isinstance(result,dict) else None
        if not isinstance(detail,dict) or detail.get("mid" if key=="song_mid" else "id")!=value:
            continue
        rows.append(detail)
    return rows


def indexed_qq(folder,req):
    # A previously downloaded catalog can identify the exact recording locally.
    path=folder/"amll-index.jsonl"
    album=norm(req.get("album"))
    code=recording(req.get("isrc"))
    if not album and not code:
        return None
    target=credits(req["title"],req["artist"])
    try:
        entries=public_index(path)[0].get(target[0],())
    except OSError:
        return None
    hits=None
    for _,meta,_ in entries:
        try:
            if not meta.get("qqMusicId"):
                continue
            codes={recording(c) for c in meta.get("isrc",[])}-{""}
            if code and codes:
                if code not in codes:
                    continue
            elif not album or album not in map(norm,meta.get("album",[])):
                continue
            if not any(credits(t,"&".join(meta["artists"]))==target for t in meta["musicName"]):
                continue
            ids=qq_ids(meta["qqMusicId"])
            if ids:
                hits=ids if hits is None else hits&ids
        except (ValueError,TypeError,AttributeError,KeyError):
            continue
    if hits and len(hits)==1:
        return next(iter(hits))
    # Multiple identifiers must pass a separate metadata check. Never take
    # an arbitrary member of the set or fetch more than two detail pages.
    return tuple(sorted(hits,key=str)) if hits and len(hits)==2 else None


def edition_parts(label):
    label=label.replace("[","(").replace("]",")").replace("〜","~")
    label=re.sub(r"\bver\.(?=[)|]|$)","ver",label)
    return " ".join(re.sub(r"\s*(?:\(|\)|\|| - )\s*"," ",label).split())


def release_title(req,row):
    """Reconcile the display subtitle with the unabridged recording name."""
    display,base,wanted=map(norm,(row["title"],row["name"],req["title"]))
    if base==display:
        return row["name"]
    if not base or not display.startswith(base+" ("):
        return None
    if display==wanted or edition_parts(display)==edition_parts(wanted):
        return req["title"]
    # Strip only a catalog translation preceding the *same* version suffix.
    match=re.fullmatch(r" \(([^()|]{1,100})\)(.*)",display[len(base):])
    if not match or version_note(match[1]):
        return None
    if not match[2]:
        return row["name"]
    if (wanted==base+" (cover)" and match[2]==" (cover版)" and
            not version_note(base) and req.get("album") and
            norm(req["album"])==norm(row.get("album",{}).get("name")) and
            abs(row.get("interval",0)-req["duration"])<=1 and
            artists(" & ".join(s["name"] for s in row["singer"]))==artists(req["artist"])):
        return req["title"]
    if wanted.startswith((base+" (",base+" [")) and edition_parts(base+match[2])==edition_parts(wanted):
        return req["title"]
    return None


def same_cover(req,name,cast,album_match,delta):
    """Only omit a local attribution when the performer, album and length agree."""
    if not album_match or delta>1 or artists(cast)!=artists(req["artist"]):
        return False
    hit=re.fullmatch(r"(.+?)\s*\(cover\s+([^()]+)\)(?:\s*\(单曲版\))?",norm(req["title"]))
    if not hit or version_note(hit[2]) or version_note(hit[1]):
        return False
    return norm(name)==hit[1]


def synced_copy(data,duration):
    """Keep only real line timestamps; join translations by time, never by index."""
    def rows(field):
        payload=data.get(field)
        raw=payload.get("lyric") if isinstance(payload,dict) else ""
        if not isinstance(raw,str) or len(raw)>LIMIT:
            return {}
        result={}
        for row in raw.splitlines():
            m=re.fullmatch(r"\[(\d{1,3}):([0-5]\d)(?:[.:](\d{1,3}))?\](.*)",row.strip())
            if not m:
                continue
            ms=60000*int(m[1])+1000*int(m[2])+int((m[3] or "").ljust(3,"0"))
            if ms>(duration+3)*1000 or (result and ms<next(reversed(result))) or len(result)>=512:
                return {}
            line=m[4].strip()
            if result.get(ms):
                if line and result[ms]!=line:
                    return {}
                continue
            if ("\0" in line or re.search(r"<\d+:|\[\d+:",line)
                    or re.fullmatch(r"(纯音乐|純音樂|instrumental)(?:\W*请欣赏)?\W*",line,re.I)):
                return {}
            result[ms]=line
        return result

    original=rows("lrc")
    if sum(bool(v) for v in original.values())<2:
        return ""
    translations=rows("tlyric")
    out=[]
    for ms,line in original.items():
        prefix="["+stamp(ms)+"]"
        out.append(prefix+line)
        other=translations.get(ms)
        if line and other and other!=line:
            out.append(prefix+other)
    return "\n".join(out)


def bilingual_parts(title):
    """Two whole titles in different scripts. Do not strip arrangement labels."""
    if not isinstance(title,str) or len(title)>256 or version_note(title):
        return "",""
    match=re.fullmatch(r"([\u3400-\u9fffぁ-ヿ가-힣][\u3400-\u9fffぁ-ヿ가-힣·・，、,！？!?]{1,})"
                       r"(?:\s*[(（]|\s+(?:[-–—]\s*)?)([A-Za-zÀ-ÖØ-öø-ÿĀ-ž][A-Za-zÀ-ÖØ-öø-ÿĀ-ž0-9'’.,!? -]{2,})"
                       r"([)）]?)",title.strip())
    if not match or bool(match[3])!=bool(re.search(r"[(（]",title)):
        return "",""
    right=match[2].strip()
    if (re.search(r"\b(?:radio|extended|original|mix|dub|ost|feat|ft|reprise|vocal|mono|stereo)\b",right,re.I)
            or match[3] and len(right.split())<2 or right.endswith("-") or sum(ch.isalpha() for ch in right)<3):
        return "",""
    return match[1],right


def bilingual_title(title):
    return bilingual_parts(title)[1]


def catalog_aliases(row):
    # Use explicit catalog metadata only, never fuzzy substrings or first-name matching.
    for field in ("alias","alia","transNames","tns","trans","translatedName"):
        values=row.get(field)
        if isinstance(values,str):
            values=[values]
        if isinstance(values,list):
            for name in values[:8]:
                if isinstance(name,str) and 0<len(name)<=256:
                    yield norm(name)


def same_alias(req,name,cast,album_match,delta,row=None,performers=None):
    if not album_match or delta>1 or version_note(req["title"]) or version_note(name):
        return False
    title,expected=credits(req["title"],req["artist"])
    actual,people=credits(name,cast)
    # A bilingual tag can also be catalogued under the complete original title.
    # Do not combine a shortened title with an artist alias or a partial cast.
    original,translated=bilingual_parts(req["title"])
    if original and actual==norm(original) and actual==norm(name):
        return expected==people
    if title!=actual and actual!=norm(translated) and title not in catalog_aliases(row or {}):
        return False
    if expected==people:
        return True
    if (not performers or len(performers)!=len(expected) or len(people)!=len(expected)
            or len(expected)>8 or actual!=norm(name)):
        return False
    # A catalog alias can explain one artist, never a missing or extra performer.
    candidates=[]
    for performer in performers:
        names={norm(performer["name"]),*catalog_aliases(performer)}
        matches=names.intersection(expected)
        if len(matches)!=1:
            return False
        candidates.extend(matches)
    return sorted(candidates)==expected


def album_key(value):
    # Discs of one soundtrack often put the same subtitle inside parentheses.
    # No version word (live, edit, remaster...) is removed here.
    s=re.sub(r"\s*\[(?:disc|cd)\s*\d{1,2}\]$","",norm(value))
    return re.sub(r"[\s()]","",s)


_SHOW = re.compile(r"(.+?)\s*(?:live|concert)\s*-\s*([^-]+?)\s*-\s*at\s+(.+)")
_SHOW_TITLE = re.compile(r"(.+?)\s+-\s*([^-]+?)\s*-\s*(?:live ver\.?|concert version)")


def concert_anchor(req,labels):
    """Link a translated show only through accepted timed editions of this track."""
    title=_SHOW_TITLE.fullmatch(norm(req["title"]))
    local=_SHOW.fullmatch(norm(req.get("album")))
    if not title or not local or not any(album_key(label)==album_key(req["album"]) for label in labels):
        return None
    same=title[2]==local[2]
    if not same and not any(row and row[1]==norm(req["artist"]) and row[2]==title[2] and
                            album_key(row[3])==album_key(local[3])
                            for row in (_SHOW.fullmatch(norm(label)) for label in labels)):
        return None
    return local[1],local[2],same


def concert_candidate(req,name,cast,album,delta):
    if not (req.get("_concert") and req.get("_check_times") and delta<=1.25):
        return False
    artist,show,literal=req["_concert"]
    title=_SHOW_TITLE.fullmatch(norm(name))
    return (title and title[2]==show and norm(cast)==artist and album_key(album)==album_key(req["album"])
            and (not literal or norm(req["title"])==norm(name)))


def cast_aliases(people):
    return sorted(re.sub(r"^.+?\(cv[. :]+([ぁ-ヿ一-龥々]{2,18})\)$",r"\1",label)
                  for label in people)


def same_edition(req,name,cast,album,delta):
    if not album or delta>1 or album_key(album)!=album_key(req.get("album")):
        return False
    title,artists_wanted=credits(req["title"],req["artist"])
    candidate,credited=credits(name,cast)
    if candidate==title and (artists_wanted==credited or cast_aliases(artists_wanted)==credited):
        return True
    if artists_wanted!=credited:
        return False
    def join(value):
        return re.sub(r"\s*([~()])\s*",r"\1",value.replace("〜","~"))
    def subtitle(value):
        a,sep,b=value.partition(" - ")
        return join(a+" ("+b+")" if sep and b.endswith(")") else value)
    return subtitle(title)==subtitle(candidate)


def same_typography(req,name,cast,album_match,delta):
    if not album_match or delta>1:
        return False
    def canonical(value):
        # Retain all words, including version and performer qualifiers.
        value=re.sub("[‐‑‒–—−]","-",value.replace("〜","~").replace("’","'"))
        return re.sub(r"\s*([~・!?～()\-])\s*",r"\1",value)
    target,people=credits(req["title"],req["artist"])
    other,performers=credits(name,cast)
    if canonical(target)!=canonical(other):
        return False
    if sorted(map(canonical,people))==sorted(map(canonical,performers)):
        return True
    if len(people)!=1 or len(performers)!=1 or version_note(target):
        return False
    # A display name can include the same singer in a second script. Do
    # not discard a role, version, collaborator, or parenthesized band name.
    return parallel_label(people[0],performers[0]) or parallel_label(performers[0],people[0])


# A timed phrase can contain many independently sung units. Count CJK letters
# individually, and a run of Latin letters as one word. Spaces are not notes.
_CJK = r"\u3005\u3007\u3041-\u3096\u30a1-\u30fa\u30fc\u3400-\u9fff\uac00-\ud7a3\uf900-\ufaff\U00020000-\U000323af"
_UNIT = re.compile(rf"[{_CJK}]|[^\W_{_CJK}]+(?:['’][^\W_{_CJK}]+)*")


def word_starts(line, units=None):
    """Mirror the renderer: zero-duration text counts against word coverage."""
    yrc="](" in line
    pattern=r"\((\d{1,9}),(\d{1,9}),\d+\)" if yrc else r"<(\d{1,4}:\d{2}(?:\.\d{1,3})?)>"
    starts=[]
    onset=end=None
    cursor=visible=timed=0
    if not yrc and "<" in line:
        # Enhanced LRC can omit its first word marker. The opening line
        # timestamp then applies to all the text before the first marker.
        tag=re.match(r"^\[(\d{1,4}:\d{2}(?:\.\d{1,3})?)\]",line)
        if tag:
            onset=millis(tag[1])
            cursor=tag.end()
    def segment(stop,until):
        nonlocal timed,visible
        if onset is None:
            return
        part=line[cursor:stop]
        count=sum(c.isalnum() for c in part)
        visible+=count
        if units is not None and count:
            size=len(_UNIT.findall(part))
            units[1]+=size
            if size==1 and (until is None or until>onset):
                units[0]+=1
        if count and (until is None or until>onset):
            starts.append(onset)
            timed+=count
    for token in re.finditer(pattern,line):
        start=int(token[1]) if yrc else max(onset or 0,millis(token[1]))
        segment(token.start(),end if yrc else start)
        onset=start
        end=start+int(token[2]) if yrc else None
        cursor=token.end()
    segment(len(line),end)
    return starts if timed*5>=visible*4 else []


def usable_yrc(line,duration):
    header=re.match(r"^\[(\d{1,9}),(\d{1,9})\]\(",line)
    if not header:
        return False
    first,span=map(int,header.groups())
    deadline=duration*1000+3000
    if span<=0 or first>deadline:
        return False
    previous=first
    for a,b in re.findall(r"\((\d{1,9}),(\d{1,9}),\d+\)",line):
        onset=int(a)
        if onset<previous or onset>first+span or onset+int(b)>deadline:
            return False
        previous=onset
    return True


def prepared_yrc(text,duration,synced=""):
    """Rescue a damaged row only from the same recording and the same timestamp."""
    if not isinstance(text,str) or len(text)>LIMIT or "\0" in text:
        return 0,""
    original={}
    for row in synced.splitlines():
        m=re.fullmatch(r"\[(\d+:\d+\.\d+)\](.*)",row)
        if m:
            original.setdefault(millis(m[1]),[]).append(row)
    valid={}
    repairs=0
    timed=0
    for line in text.splitlines():
        line=line.strip()
        header=re.match(r"^\[(\d{1,9}),\d{1,9}\]\(",line)
        if not header:
            continue
        start=int(header[1])
        if start in valid:
            if valid[start]!=line:
                return 0,""
            continue
        if not usable_yrc(line,duration):
            if start not in original or not original[start][0].partition("]")[2]:
                return 0,""
            repairs+=1
            valid[start]="\n".join(original[start])
            continue
        starts=word_starts(line)
        if len(starts)>1 and starts[-1]-starts[0]>=80:
            timed+=1
        valid[start]=line
    if not timed or repairs>timed:
        return 0,""
    if synced and different_transcripts(text,synced):
        # A valid catalog entry can carry word timing for an unrelated song.
        return 0,""
    # Short previews may omit whole verses. Keep the complete LRC, and
    # upgrade only its verbatim matches at exactly the same audio position.
    nonempty=sum(bool(lines[0].partition("]")[2]) for lines in original.values())
    if nonempty>=5 and 5*len(valid)<4*nonempty:
        # Some releases round LRC and karaoke from different clocks. Accept
        # only a consistent small shift seen on several distinct exact lines.
        active=list(original)
        candidates={}
        anchors=set()
        for i,start in enumerate(active):
            rows=original[start]
            lyric=rows[0].partition("]")[2].strip()
            if not lyric:
                continue
            lower=max(start-250,active[i-1]+250 if i else 0)
            upper=min(start+250,active[i+1]-250 if i+1<len(active) else start+250)
            hits=[]
            for ms,line in valid.items():
                if ms!=start and not lower<=ms<=upper:
                    continue
                if not line.startswith("["+str(ms)+","):
                    continue
                plain=re.sub(r"\(\d+,\d+,\d+\)","",line.partition("]")[2])
                if plain.strip()==lyric and len(set(word_starts(line)))>=2:
                    hits.append((ms,line))
            if len(hits)==1:
                candidates[start]=hits[0]
                anchors.add(lyric)
        shifts=sorted(ms-start for start,(ms,_) in candidates.items())
        consistent=len(anchors)>=3 and shifts[-1]-shifts[0]<=120
        timed=0
        for start,(ms,line) in candidates.items():
            if ms!=start and not consistent:
                continue
            rows=original[start]
            rows[0]=line
            if ms!=start:
                for j in range(1,len(rows)):
                    rows[j]="["+stamp(ms)+"]"+rows[j].partition("]")[2]
            timed+=1
        return timed,"\n".join(line for rows in original.values() for line in rows)
    return timed,"\n".join(valid.values())


def conflicting_recording(req,item):
    desired=recording(req.get("isrc"))
    return bool(desired and any(code!=desired for k in ("isrc","ISRC")
                                if isinstance(item.get(k),str) and (code:=recording(item[k]))))


def individual_onsets(text):
    units=[0,0]
    timing_profile(text,units)
    return units[0]/max(1,units[1])


def sufficient_words(text,duration):
    """Stop looking for another release when timing already spans the recording."""
    units=[0,0]
    span,rows,_,lines=timing_profile(text,units)
    return bool(rows and rows*5>=len(lines)*4 and units[0]==units[1] and
                (duration<45 or rows>=5 and span>=duration*600))


_ROLE = re.compile(r"([^()]{1,48})\(cv[.: ]+([ぁ-ヿ一-龥々]{2,18})\)")
_ROLE_FEAT = re.compile(r"(.+?)\s*\((?:feat|ft)\.?\s*([^()]+\(cv[.: ]+[^()]+\))\)")
_ENSEMBLE = {"日本群星","日本群星(オムニバス)","群星","various artists"}


def role_cast(title,artist):
    """A CV credit can be billed by character or by the actor on an OST."""
    guest=_ROLE_FEAT.fullmatch(norm(title))
    people=artists(artist+(" & "+guest[2] if guest else ""))
    names=set()
    roles=set()
    cast=set()
    compilation=False
    for person in people:
        role=_ROLE.fullmatch(person)
        if role:
            roles.add(role[1].strip())
            cast.add(role[2])
        elif person in _ENSEMBLE:
            compilation=True
        else:
            band=re.fullmatch(r"([^()]+)\(([^()]+)\)",person)
            names.add(band[1] if band and not version_note(band[2]) else person)
    return (guest[1] if guest else norm(title),names|cast,roles,cast,compilation)


def role_link(req,name,cast,same,delta):
    if not req.get("_check_times") or delta>1.25:
        return False
    title,wanted,_,actors,compilation=role_cast(req["title"],req["artist"])
    if not actors or edition_parts(title)!=edition_parts(norm(name)):
        return False
    credited=set(artists(cast))
    return (credited==wanted or
            (compilation and same and delta<=.5 and actors<=credited and
             len(credited-actors)==len(wanted-actors)==1))


def verified_role_tags(performer,req,detail):
    expected,roles=detail["_roles"]
    # A localized spelling of a guest is accepted only with the same full
    # phonetic reading in the verified public metadata and an exact co-credit.
    found=set()
    for credit in artists(performer):
        if credit in _ENSEMBLE:
            continue
        role=_ROLE.fullmatch(credit)
        if role:
            if role[1].strip() not in roles:
                return False
            found.add(role[2])
            continue
        if credit not in expected and len(expected)>1:
            annotated=re.fullmatch(r"[一-龥々]{2,12}(\([ぁ-ヿー ]{4,32}\))",credit)
            if annotated:
                matches={norm(p["name"]) for p in detail["singer"]
                         if norm(p.get("title")).endswith(annotated[1])}
                if len(matches)==1:
                    credit=matches.pop()
        found.add(credit)
    return found==expected


def punctuation_match(req,name,cast,album,delta):
    """Only change punctuation framing the same words, not apostrophes inside words."""
    title,people=credits(req["title"],req["artist"])
    other,credited=credits(name,cast)
    if not people or people!=credited or not album:
        return False
    if delta<=1:
        def unquote(label):
            return re.sub(r"""(?<!\w)['"‘“](\w[\w -]{0,80})['"’”](?!\w)""",r"\1",label)
        if (unquote(title)==unquote(other) and unquote(norm(req.get("album")))==unquote(norm(album))
                and unquote(title) and title!=other):
            return True
    # Some single releases omit the closing Japanese wave dash.
    base=title.replace("〜","~")
    return (delta<=3 and len(base)>=8 and base.count("~")==2 and base.endswith("~")
            and base[:-1]==other.replace("〜","~") and norm(album)==other
            and not version_note(base))


def pressing_length(req,row,rows,delta):
    """Small extra padding must be corroborated by another, different release."""
    if not 3<delta<=min(4,req["duration"]*.021) or version_note(row["name"]):
        return False
    for other in rows[:10]:
        try:
            if (type(other["id"]) is int and other["id"]>0 and other["id"]!=row["id"]
                    and not conflicting_recording(req,other)
                    and norm(other["album"]["name"]) and norm(other["album"]["name"])!=norm(req.get("album"))
                    and credits(other["name"]," & ".join(x["name"] for x in other["artists"]))==
                        credits(req["title"],req["artist"])
                    and abs(other["duration"]-row["duration"])<=60):
                return True
        except (KeyError,TypeError,ValueError,AttributeError,OverflowError):
            continue
    return False


def partial_cast(req,name,cast,delta):
    def aligned(value):
        return re.sub(r"\s*([()])\s*",r"\1",norm(value).replace("〜","~"))
    if delta>.25 or version_note(name) or aligned(name)!=aligned(req["title"]):
        return False
    people=set(artists(req["artist"]))
    other=set(artists(cast))
    if people and people<other and len(other)==len(people)+1:
        return True
    # Compilation metadata can list an ensemble instead of a composer.
    # Require the identical named role, title, album, length AND local text.
    return bool(people.intersection({"various artists","日本群星","群星"}) and
                norm(req.get("album")) in other and
                any("(cv." in role or "(cv:" in role for role in people & other))


def padded_edition(text,peers,duration):
    """Transfer one measured offset, never distribute time over a line."""
    a=edition_clock(text)
    if len(a)<12 or any(not re.match(r"^\[\d+,\d+\]",s) for s in text.splitlines()):
        return ""
    body=text_evidence(timing_profile(text)[3])
    if not body:
        return ""
    for peer in peers[:6]:
        b=edition_clock(peer)
        offsets=sorted(b[k]-t for k,t in a.items() if k in b)
        n=len(offsets)
        if n<12 or n<.8*max(len(a),len(b)):
            continue
        delta=offsets[n//2]
        residual=sorted(abs(t-delta) for t in offsets)
        if not (350<=abs(delta)<=600 and residual[n//2]<=120 and
                residual[int(n*.8)]<=180 and residual[-1]<=300):
            continue
        anchored=[t for k,t in a.items() if k in b]
        reference=text_evidence(timing_profile(peer)[3])
        if (max(anchored)-min(anchored)<.85*(max(a.values())-min(a.values())) or
                (body&reference).total()<.95*max(body.total(),reference.total())):
            continue
        def shifted(m):
            return m[1]+str(int(m[2])+delta)
        result=re.sub(r"(^\[|\()(\d{1,9})(?=,\d+(?:\]|,\d+\)))",shifted,text,flags=re.M)
        if all(usable_yrc(row,duration) for row in result.splitlines()) and same_recording_clock(result,peer):
            return result
    return ""


def platform_lookup(req,source):
    qq=source=="qq"
    query=req.get("_retry_query") or req["title"]+" "+req["artist"]
    known=req.get("_qq_catalog_id") if qq else None
    details={}
    matches=[]
    related=set()
    check_times=set()
    check_text=set()
    padded=set()
    releases={}
    catalog=qq and "_qq_rows" in req
    linked=catalog or isinstance(known,(str,tuple))
    if catalog:
        rows=req["_qq_rows"]
    elif linked:
        rows=linked_qq_rows((known,) if isinstance(known,str) else known)
    elif known:
        rows=[]
        matches=[(False,False,0,known)]
    else:
        result=platform_request(source+"_search",{"query" if qq else "s":query})
        rows=result["body"]["song"].get("list",[]) if qq else result["result"].get("songs",[])
    candidate_limit=120 if catalog else (10 if qq else NETEASE_RESULTS)
    for row in rows[:candidate_limit]:
        try:
            if conflicting_recording(req,row):
                continue
            name=release_title(req,row) if linked else row["title"] if qq else row["name"]
            if not name:
                continue
            performers=row["singer" if qq else "artists"]
            cast=" & ".join(s["name"] for s in performers)
            length=row["interval"] if qq else row["duration"]/1000
            if length<=0:
                continue
            delta=abs(length-req["duration"])
            album=norm(req.get("album"))
            same=bool(album and album==norm(row.get("album",{}).get("name")))
            concert=catalog and concert_candidate(req,name,cast,row.get("album",{}).get("name"),delta)
            exact=credits(name,cast)==credits(req["title"],req["artist"])
            role=catalog and not exact and role_link(req,name,cast,same,delta)
            punctuation=not qq and not exact and punctuation_match(req,name,cast,row.get("album",{}).get("name"),delta)
            same_disc=bool(album and album_key(album)==album_key(row.get("album",{}).get("name")))
            corroborate=not qq and not exact and same_disc and partial_cast(req,name,cast,delta)
            if corroborate and not req.get("_reference"):
                if req.get("_defer") is not None:
                    req["_defer"].append(True)
                continue
            wave=(catalog and req.get("_check_times") and same and
                  norm(name).replace("〜","~")==norm(req["title"]).replace("〜","~") and
                  artists(cast)==artists(req["artist"]))
            if not (concert or role or exact or punctuation or corroborate or wave):
                if not (same_edition(req,name,cast,row.get("album",{}).get("name"),delta) or
                        same_typography(req,name,cast,same,delta) or
                        same_alias(req,name,cast,same_disc,delta,row,performers) or
                        ((not qq or catalog) and same_cover(req,name,cast,same,delta))):
                    continue
            code=recording(req.get("isrc"))
            same_code=bool(code and any(recording(row.get(k))==code for k in ("isrc","ISRC")))
            tolerance=3 if same or same_code or punctuation else 1.25
            if not qq and exact and same and pressing_length(req,row,rows,delta):
                tolerance=4
            if type(row["id"]) is not int or row["id"]<=0:
                continue
            if (not qq and tolerance<delta<=3 and req["duration"]>=90 and
                    not version_note(name) and credits(name,cast)==credits(req["title"],req["artist"])):
                related.add(row["id"])
            elif (delta<=tolerance or (catalog and req.get("_check_times") and
                    delta<=min(5,req["duration"]*.03) and
                    (exact or wave))):
                if catalog and delta>tolerance and same and exact and not version_note(name):
                    padded.add(row["id"])
                if corroborate:
                    check_text.add(row["id"])
                if delta>tolerance or concert or role or (req.get("_suggested") and not same and delta>1):
                    check_times.add(row["id"])
                if linked:
                    details[row["id"]]=dict(row,_verified_title=name,_verified_artist=cast if concert else req["artist"],
                                            _credit_names=req.get("_credit_names",()))
                    if role:
                        _,expected,roles,_,_=role_cast(req["title"],req["artist"])
                        details[row["id"]]["_roles"]=(expected,roles)
                matches.append((not same_code,not same,delta,row["id"]))
                releases[row["id"]]=norm(row.get("album",{}).get("name"))
        except (TypeError,KeyError,AttributeError,OverflowError):
            continue
    retry=None
    if not known and not catalog and not req.get("_retry_query"):
        # Only keywords change. Keep all original credits and the edition for validation.
        primary=CREDIT_SEPARATOR.split(req["artist"],maxsplit=1)[0].strip()
        guest=GUEST_SUFFIX.fullmatch(req["title"])
        title=guest[1].strip() if guest else bilingual_title(req["title"]) or req["title"]
        term=title+" "+primary
        if primary and title and term!=query and search_artist(title,primary):
            retry=term
            if not matches:
                return platform_lookup(dict(req,_retry_query=retry),source)
    status="mismatch" if rows or known else "none"
    options=[]
    verified=""
    # Keep the best verified copy through a later network failure. A short
    # preview is not evidence that the other matching releases are redundant.
    # A tag can promote only an ID already returned and validated above.
    # It is never forwarded as a search term or used to fabricate a result.
    local_id="" if qq else local_netease_id(req)
    ordered=sorted(matches,key=lambda m:(str(m[-1])!=local_id,m))
    ranked=list(dict.fromkeys(item[-1] for item in ordered))
    # Keep the closest verified copy first. Reserve one of the existing
    # requests for a different release before revisiting duplicate editions.
    tried=set(req.get("_tried_ids",()))
    ranked=[i for i in ranked if i not in tried]
    budget=(2 if qq else 3)-len(tried)
    if len(ranked)>budget:
        seen={releases.get(i) for i in ranked[:budget-1]}
        for pos in range(budget,len(ranked)):
            if releases.get(ranked[budget-1]) not in seen:
                break
            other=releases.get(ranked[pos])
            if other and other not in seen:
                ranked.insert(budget-1,ranked.pop(pos))
                break
    # Search other pressings only after a first, unambiguous transcript
    # is available. Their timing must agree on multiple unique lines.
    if ranked:
        ranked.extend(sorted(related-set(ranked)-tried))
    evidence=req.get("_reference")
    agreement={}
    for ident in ranked[:budget]:
        if ident in related and not options:
            continue
        tried.add(ident)
        try:
            data=platform_request(source+"_lyrics",{"songID" if qq else "id":ident})
        except (PlatformError,OSError,ValueError):
            if options:
                retry=None
                break
            raise
        if (not isinstance(data,dict) or conflicting_recording(req,data) or
            (qq and data.get("songID")!=ident) or
            any(str(data[k])!=str(ident) for k in ("songID","songId") if data.get(k) is not None)):
            status="mismatch"
            continue
        if qq:
            detail=details.get(ident)
            verified_req=dict(req,title=detail["_verified_title"],artist=detail["_verified_artist"]) if detail else req
            try:
                if data.get("qrc") not in (1,"1") or not data.get("lyric"):
                    synced=qq_lines(data,verified_req,detail)
                    texts=[]
                else:
                    encoded=data["lyric"]
                    if not isinstance(encoded,str) or len(encoded)>256*1024 or not re.fullmatch("[a-fA-F0-9]+",encoded):
                        status="invalid"
                        continue
                    texts=[qq_text(unpack_qrc(encoded.encode()),verified_req,detail)]
                    synced=""
            except ValueError:
                status="mismatch"
                continue
        else:
            texts=[d.get("lyric") for d in (data.get("yrc"),data.get("klyric")) if isinstance(d,dict)]
            synced=synced_copy(data,req["duration"])
        verified=verified or str(ident)
        # Some releases carry both syllable-level YRC and older karaoke
        # timings. A row-count tie must not prefer groups over actual words.
        copies=[prepared_yrc(item,req["duration"],synced) for item in texts]
        count,text=max(copies,default=(0,""),key=lambda item:item[0])
        if count and len(copies)>1:
            text=max((v for n,v in copies if n==count),key=individual_onsets)
        if personnel_only(text or synced):
            status="no_word"
            continue
        if ident in check_text:
            left=req["_reference"]
            right=text_evidence(timing_profile(text if count else synced)[3])
            if left.total()<64 or (left&right).total()<.90*max(left.total(),right.total()):
                continue
        if ident in related and (not count or not any(same_recording_clock(text,v["lyrics"]) for v in options)):
            continue
        if ident in check_times and (not count or not req["_check_times"](text)):
            if ident not in padded or not count:
                continue
            text=padded_edition(text,req.get("_peers",()),req["duration"])
            if not text:
                continue
        status="no_word"
        if count or synced:
            options.append(dict(id=str(ident),source=source,quality=3 if count else 2,
                                lyrics=text if count else synced))
        if evidence and (count or synced):
            agreement[str(ident)]=compare_text(evidence,text_evidence(timing_profile(text if count else synced)[3]))
        if count and agreement.get(str(ident),0)>=0 and sufficient_words(text,req["duration"]):
            break
    # A precise first query can return only a line-timed single. Try the
    # alternate title on the same request budget, without downloading it twice.
    if (retry and not qq and options and len(tried)<3 and bilingual_title(req["title"])
            and not any(o["quality"]>=3 for o in options)):
        try:
            state,body,other_id=platform_lookup(dict(req,_retry_query=retry,_tried_ids=tried),source)
        except (PlatformError,OSError,ValueError,KeyError,TypeError):
            pass
        else:
            if state=="word" and any(same_recording_clock(body,v["lyrics"]) for v in options):
                options.append(dict(id=other_id,source=source,quality=3,lyrics=body))
    if options:
        ranks=version_ranks(options)
        best=max(options,key=lambda v:(agreement.get(v["id"],0)>=0,ranks[v["id"]]))
        return ("word" if best["quality"]==3 else "line"),best["lyrics"],best["id"]
    if verified:
        return "no_word","",verified
    return status,"",""


def local_vocal_clock(text,lines,starts,identified):
    """Compare ordered vocal onsets, counting each repeat once per occurrence."""
    if (not isinstance(lines,list) or not isinstance(starts,list) or not 4<=len(lines)<=512 or
            len(lines)!=len(starts) or any(type(t) is not int or not 0<=t<MAX_MS for t in starts)
            or any(a>=b for a,b in zip(starts,starts[1:]))):
        return False

    def key(s):
        return "".join(c for c in norm(s) if c.isalnum()) if isinstance(s,str) and not _PRODUCTION.match(s) else ""

    local=[(ms,k) for ms,line in zip(starts,lines) if (k:=key(line))]
    if len(local)<4:
        return False
    seen=set()
    matched=[]
    candidate=at=exact=0
    for row in text.splitlines()[:1024]:
        m=re.fullmatch(r"\[(\d{1,4}:\d{2}\.\d{3})\](.*)",row)
        if not m:
            continue
        ms=millis(m[1])
        if ms in seen:
            continue
        seen.add(ms)
        k=key(re.sub(r"<\d+:\d+\.\d+>","",m[2]).strip())
        if not k:
            continue
        candidate+=1
        while at<len(local) and local[at][0]<ms-600:
            at+=1
        for i in range(at,len(local)):
            t,other=local[i]
            if t>ms+600:
                break
            if k==other:
                exact+=1
            elif not (identified and len(k)==len(other) and len(k)>=16 and
                      sum(a!=b for a,b in zip(k,other))==1):
                continue
            matched.append((ms,abs(t-ms),k))
            at=i+1
            break
    n=len(matched)
    return (n>=4 and n*4>=3*max(candidate,len(local)) and exact*4>=3*n and
            matched[-1][0]-matched[0][0]>=10000 and len({m[2] for m in matched})>=2 and
            sum(len(m[2]) for m in matched)>=28 and sorted(m[1] for m in matched)[n//2]<=350)


def ends_at_last_word(text,length,duration,corroborated=False):
    # Some TTML files declare the end of the lyrics rather than the audio.
    limit=min(120,duration*.45) if corroborated else min(40,duration*.20)
    if not 3<duration-length<=limit:
        return False
    stamps=re.findall(r"<(\d+:\d+\.\d+)>",text)
    return bool(stamps) and max(map(millis,stamps))==round(1000*length)


def artist_anchor(folder,req,include_names=False):
    """Find a public artist link locally, never search by a guessed singer name."""
    index=folder/"amll-index.jsonl"
    people=set(artists(req["artist"]))
    album=norm(req.get("album"))
    best=None
    try:
        if not people:
            return None
        performers=public_index(index)[1]
    except OSError:
        return None
    entries={i:meta for singer in people for i,meta,_ in performers.get(singer,())}
    for i in sorted(entries):
        try:
            meta=entries[i]
            ids=qq_ids(meta.get("qqMusicId"))
            if not ids:
                continue
            cast=meta["artists"]
            if not isinstance(cast,list):
                continue
            common=people.intersection(artists("&".join(cast)))
            if not common:
                continue
            same=bool(album and album in map(norm,meta.get("album",[])))
            if (not same and not req.get("_confirmed_edition") and
                    norm(req["title"]) in map(norm,meta.get("musicName",[]))):
                continue
            priority=(same,len(common),len(cast)==1,len(ids)==1)
            if not best or priority>best[0]:
                best=priority,sorted(ids,key=str)[0],sorted(common)[0],{norm(a) for a in cast[:12]}
        except (TypeError,AttributeError,ValueError,KeyError):
            continue
    return best[1:] if best and include_names else best[1:3] if best else None


def qq_by_artist(folder,req):
    anchor=dict(req,artist=req["_concert"][0]) if req.get("_concert") else req
    link=artist_anchor(folder,anchor,include_names=True)
    catalog=Catalog(folder,platform_request,save,req.get("refresh",False))
    album=album_key(req.get("album"))
    def lookup_rows(options):
        return platform_lookup(dict(req,_qq_rows=options,_qq_catalog_id=None,
                                    _credit_names=link[2] if link else ()),"qq")
    if not link:
        if album and req.get("_check_times"):
            related=catalog.by_album([],album,album_key)
            if related:
                return lookup_rows(related)
        return None
    rows=catalog.by_artist(*link[:2],artists)
    if not rows:
        return None
    catalog.release_id(rows,album,album_key)
    first=lookup_rows(rows)
    if first[0]=="word":
        return first
    # Look up a single release only if the singer's other songs identify
    # its exact album. The name and the local duration stay on this machine.
    other=catalog.by_album(rows,album,album_key)
    known={row["id"] for row in rows}
    unseen=[r for r in other if r["id"] not in known]
    if unseen:
        result=lookup_rows(unseen)
        if result[1]:
            return result
    return first


def suggested_qq(folder,req):
    """Hints are routing information only. Validate full recording metadata and QRC tags."""
    catalog=Catalog(folder,platform_request,save,req.get("refresh",False))
    title,cast,roles,actors,compilation=role_cast(req["title"],req["artist"])
    primary=CREDIT_SEPARATOR.split(req["artist"],maxsplit=1)[0].strip()
    lead=norm(primary).replace(" (","(")
    if actors and lead not in cast and "(" in lead:
        lead=lead.partition("(")[0]
    title_only=compilation or req.get("_title_only")
    terms=[req["title"]] if title_only else [primary]
    if not compilation and not version_note(title) and not _ROLE_FEAT.fullmatch(norm(req["title"])):
        alternate=bilingual_title(req["title"])
        terms.append(alternate if title_only and alternate else req["title"])
    labels={title}|{norm(part) for part in bilingual_parts(req["title"]) if part}
    tried=set()
    for term in dict.fromkeys(terms):
        if not 2<=len(term)<=128 or re.search(r'[/\\:@\x00-\x1f]',norm(term)):
            continue
        results=catalog.suggest(term)
        exact=[]
        singers=set()
        for kind,mid,label,byline in results:
            if kind=="singer":
                if lead and artists(label)==[lead]:
                    singers.add(mid)
                continue
            if norm(label) not in labels:
                continue
            names=set(artists(byline))
            if (names==cast or (compilation and actors and actors<=names) or
                    (not roles and credits(label,byline)==credits(req["title"],req["artist"]))):
                exact.append(mid)
        rows=[]
        if exact:
            for mid in dict.fromkeys(exact):
                if mid not in tried and len(tried)<2:
                    tried.add(mid)
                    rows.extend(catalog.fetch("qq_detail",{"song_mid":mid}))
        elif len(singers)==1 and not title_only and term==primary:
            rows=catalog.artist_tracks(singers.pop(),lead,artists)
        if rows:
            found=platform_lookup(dict(req,_qq_catalog_id=None,_qq_rows=rows,_suggested=True),"qq")
            if found[0] not in ("mismatch","none"):
                return found
        # A valid artist's first page need not include this track. A title
        # hint can still identify the release; never look up that singer twice.
        if len(tried)>=2:
            break
    return None


def has_dense_timing(versions):
    for item in versions:
        if item["quality"]<3:
            continue
        counts=[0,0]
        _,rows,_,lines=timing_profile(item["lyrics"],counts)
        if rows and rows*5>=len(lines)*4 and counts[1] and counts[0]*5>=counts[1]*4:
            return True
    return False


def lookup_provider(req,name,folder):
    marker=folder/"qq-keyword.cooldown"
    keyword=name=="qq" and not req.get("_qq_catalog_id")
    if keyword and not req.get("refresh") and (folder/"qq-catalog-v1").is_dir():
        try:
            if 0<=time.time()-marker.stat().st_mtime<900:
                return "service_2001","",""
        except OSError:
            pass
    try:
        return platform_lookup(req,name)
    except PlatformError as exc:
        if keyword and str(exc)=="service_2001":
            try:
                save(marker,b"")
            except OSError:
                pass
        raise


def provider_result(name,job,folder,req):
    try:
        result=job.result()
    except PlatformError as exc:
        if name!="qq" or str(exc)!="service_2001":
            raise
        result=(str(exc),"","")
    # The parallel AMLL fetch may just have populated the index. Only try
    # an exact catalog ID, never repeat a rejected keyword search.
    if name=="qq" and not req["_qq_catalog_id"] and result[0] in ("service_2001","none","mismatch"):
        ident=indexed_qq(folder,req)
        if ident:
            return platform_lookup(dict(req,_qq_catalog_id=ident),name)
        alternate=qq_by_artist(folder,req)
        if alternate and alternate[0] not in ("none","mismatch"):
            return alternate
    return result


# Only production roles followed by a colon. A colon in ordinary sung
# dialogue is not an excuse to drop an entire line from the evidence.
_PRODUCTION = re.compile(
    r"^\s*(?:(?:[词詞曲]|作[词詞曲]|[编編]曲|翻[译譯]|制作[人]?|[製制]作人|混音[师師]?|"
    r"演唱|[合和]唱(?:指挥)?|[人和]声|原声吉他|[木电]吉他|架子鼓|乐队|指挥|工程师|(?:人声|乐器)?录音[师棚]|母带(?:制作)?|出品|"
    r"(?:语言|[\u3400-\u9fff]{1,4}语)顾问|木管乐器|铜管乐器|[\u3400-\u9fff]{1,8}(?:风笛|琴)(?= +[A-Za-z]))"
    r"(?: *[A-Za-z][a-zA-Z &/-]{0,40})?"
    r"|lyrics?|lyricist|music|composer|arranger|producer|recording studio|mixed by|mastered by)\s*[:：]",re.I)


def personnel_only(text):
    """Reject a timed credits roll, not an instrumental by inference."""
    if not text or ":" not in text and "：" not in text:
        return False
    credits=0
    for line in text.splitlines():
        content=re.sub(r"^\[[^\]]*\]|\(\d+,\d+,\d+\)|<\d+:\d+(?:\.\d+)?>","",line).strip()
        if not content:
            continue
        if not _PRODUCTION.match(content):
            return False
        credits+=1
    return credits>=2


def edition_clock(text):
    """Unique, exact sung lines with real line starts, for local corroboration only."""
    seen=set()
    unique={}
    for row in text.splitlines()[:512]:
        m=re.match(r"^\[(?:(\d{1,4}:\d{2}(?:\.\d{1,3})?)|(\d{1,9}),\d+)\](.*)",row)
        if not m:
            continue
        start=millis(m[1]) if m[1] else int(m[2])
        if start in seen:
            continue
        content=re.sub(r"<\d+:\d+(?:\.\d+)?>|\(\d+,\d+,\d+\)","",m[3]).strip()
        if not content:
            continue
        seen.add(start)
        if _PRODUCTION.match(content):
            continue
        key="".join(c for c in norm(content[:512]) if c.isalnum())
        if len(key)>=3:
            unique[key]=None if key in unique else start
    return {k:v for k,v in unique.items() if v is not None}


def vocal_positions(text):
    """Time anchors on a continuous transcript, independent of how rows are wrapped."""
    parts=[]
    positions=[]
    size=0
    seen=set()
    for row in text.splitlines()[:512]:
        tag=re.match(r"^\[(?:(\d{1,4}:\d{2}(?:\.\d{1,3})?)|(\d{1,9}),\d+)\](.*)",row)
        if not tag:
            continue
        start=millis(tag[1]) if tag[1] else int(tag[2])
        part=re.sub(r"<\d+:\d+(?:\.\d+)?>|\(\d+,\d+,\d+\)","",tag[3]).strip()
        if not part or start in seen:
            continue
        seen.add(start)
        if _PRODUCTION.match(part):
            continue
        word="".join(c for c in norm(part[:512]) if c.isalnum())
        if word:
            positions.append((size,start))
            parts.append(word)
            size+=len(word)
    body="".join(parts)
    return [(body[n:n+5],ms) for n,ms in positions if n+5<=len(body)]


def same_recording_clock(a,b):
    left,right=(text_evidence(timing_profile(s)[3]) for s in (a,b))
    if not left or not right:
        return False
    overlap=(left&right).total()/max(left.total(),right.total())
    if overlap<.75:
        return False
    if overlap>=.8 and shared_clock(edition_clock(a),edition_clock(b)):
        return True
    x,y=map(vocal_positions,(a,b))
    if not x or not y:
        return False
    starts={}
    for key,ms in y:
        starts.setdefault(key,[]).append(ms)
    offsets=[]
    words=set()
    first=last=None
    previous=-1
    for key,ms in x:
        matches=[t for t in starts.get(key,()) if t>previous and abs(t-ms)<=1200]
        if not matches:
            continue
        previous=min(matches,key=lambda t:abs(t-ms))
        offsets.append(abs(ms-previous))
        words.add(key)
        first=ms if first is None else first
        last=ms
    offsets.sort()
    n=len(offsets)
    if len(words)<5 or n*2<min(len(x),len(y)):
        return False
    spans=(x[-1][1]-x[0][1],y[-1][1]-y[0][1])
    if overlap<.80:
        # One live transcript may include a spoken introduction and applause.
        # Insist on many distinct matches throughout the actual performance.
        return (len(words)>=12 and (last-first)>=max(.75*min(spans),.55*max(spans)) and
                offsets[n//2]<=200 and offsets[int(n*.8)]<=350)
    return ((last-first)>=.65*max(spans) and offsets[n//2]<=350 and offsets[int(n*.8)]<=700)


def shared_clock(a,b):
    offsets=sorted(abs(t-b[k]) for k,t in a.items() if k in b)
    return (len(offsets)>=5 and len(offsets)*3>=2*max(len(a),len(b))
            and offsets[len(offsets)//2]<=250 and sum(d<=600 for d in offsets)*5>=4*len(offsets))


def parallel_label(label,short):
    # Require the literal original label in a bilingual display name.
    match=re.fullmatch(r"([a-z][a-z0-9 .!?'’,-]+)\s*\(([\u3400-\u9fffぁ-ヿ가-힣]{2,})\)",label)
    return bool(match and short in (match[1].strip(),match[2]))


def clock_candidate(req,row,delta):
    """Two narrowly defined alternate credits; neither can prove a match by itself."""
    if not delta<=1 or not row.get("hasWordSync") or not row.get("lyricsfile"):
        return False
    name,cast=credits(row["trackName"],row["artistName"])
    title,expected=credits(req["title"],req["artist"])
    album=norm(req.get("album"))
    release=norm(row.get("albumName"))
    if not album or not release or any(map(version_note,(title,name,album,release))):
        return False
    if name==norm(bilingual_title(req["title"])) and set(expected)<set(cast) and len(cast)==len(expected)+1:
        return True
    return ((name==title or parallel_label(name,title))
            and len(cast)==len(expected)==1 and (cast==expected or parallel_label(cast[0],expected[0]))
            and (release==album or parallel_label(release,album)))


def timing_profile(text, units=None):
    """Inspect original rows only, including the untimed verses of a partial version."""
    primary={}
    first,last,count=None,0,0
    for line in text.splitlines():
        tag=re.match(r"^\[(?:(\d{1,9}),\d+|(\d{1,4}:\d{2}(?:\.\d{1,3})?))\](.*)",line)
        if not tag:
            continue
        start=int(tag[1]) if tag[1] else millis(tag[2])
        if start in primary:
            continue
        plain=re.sub(r"\(\d+,\d+,\d+\)|<\d+:\d+(?:\.\d+)?>","",tag[3]).strip()
        if not plain or _PRODUCTION.match(plain):
            continue
        primary[start]=plain
        detail=[0,0] if units is not None else None
        times=word_starts(line,detail)
        if len(times)<2 or times[-1]-times[0]<80:
            continue
        if units is not None:
            units[0]+=detail[0]
            units[1]+=detail[1]
        first=times[0] if first is None else min(first,times[0])
        last=max(last,times[-1])
        count+=1
    if not primary:
        return 0,0,0,[s for row in text.splitlines() if (s:=row.strip()) and not s.startswith("[")]
    return (last-(first or 0),count,max(primary)-min(primary),list(primary.values()))


def text_evidence(lines):
    # Compare short runs of letters locally. Ignore punctuation, spacing,
    # production credits and differences in how a singer's lines were split.
    if not isinstance(lines,list):
        return Counter()
    phrases=[]
    size=0
    if (len(lines)>=3 and isinstance(lines[0],str) and " - " in lines[0] and
            all(isinstance(row,str) and _PRODUCTION.match(row) for row in lines[1:3])):
        lines=lines[1:]
    for raw in lines[:512]:
        if not isinstance(raw,str) or _PRODUCTION.match(raw):
            continue
        part="".join(c for c in norm(raw[:512]) if c.isalnum())
        if part:
            phrases.append(part)
            size+=len(part)
        if size>=8000:
            break
    if len(set(phrases))<4 or size<28:
        return Counter()
    body="".join(phrases)
    return Counter(body[n:n+4] for n in range(len(body)-3))


def compare_text(left,right):
    if not left or not right:
        return 0
    shared=sum((left&right).values())
    fraction=shared/min(left.total(),right.total())
    return 1 if fraction>=.65 else -1 if fraction<.10 else 0


def equivalent_clocks(first, second):
    """Ignore small edition shifts only when the complete sung text and onsets agree."""
    def signature(text):
        lines=[]
        times=[]
        last=None
        for line in text.splitlines():
            header=re.match(r"^\[(\d{1,9}),\d+|\[(\d{1,4}:\d{2}(?:\.\d{1,3})?)\]",line)
            if not header:
                continue
            raw=re.sub(r"\(\d+,\d+,\d+\)|<\d+:\d+(?:\.\d+)?>","",line.partition("]")[2])
            visible="".join(c for c in norm(raw) if c.isalnum())
            if visible:
                start=int(header[1]) if header[1] else millis(header[2])
                if start==last:
                    continue  # translation belonging to the same primary line
                last=start
                lines.append(visible)
                times.append(start)
                times.extend(word_starts(line))
        return lines,times
    a,ta=signature(first)
    b,tb=signature(second)
    return (len(a)>=6 and len(set(a))>=4 and a==b and len(ta)==len(tb) and
            all(abs(x-y)<=300 for x,y in zip(ta,tb)))


VersionRank=namedtuple("VersionRank","trusted complete word sufficient confirmed verified fine exact quality genuine current direct")


def version_ranks(versions,reference=None):
    # A preview can have perfect timing but omit most of the performance.
    # A split bilingual translation must not count as another original verse.
    versions=list(versions)
    units={v["id"]:[0,0] for v in versions}
    profiles={v["id"]:timing_profile(v["lyrics"],units[v["id"]]) for v in versions}
    local=text_evidence(reference)
    evidence={key:text_evidence(p[3]) for key,p in profiles.items()}
    ranks={}
    for v in versions:
        key=v["id"]
        span,rows,extent,lines=profiles[key]
        if v["quality"]<3:
            rows=0
        fragment=any(n>=3 and n*3>rows*4 and
                     ((length-span>=15000 and length*.7>span) or (length>=span*.95 and (n>=2*rows or rows*5<len(lines)*4)))
                     for length,n,_,_ in profiles.values())
        excerpt=any(len(body)>=8 and width>45000 and len(lines)*3<len(body)*2 and
                    (extent<width*.7 or (rows<3 and span<15000))
                    for _,_,width,body in profiles.values())
        # Independent corroboration can disambiguate two verified candidates.
        # Different times or editions from one catalog do not constitute votes.
        own=compare_text(evidence[key],local)
        support=any(other["source"]!=v["source"] and compare_text(evidence[key],evidence[other["id"]])>0
                    for other in versions)
        trusted=(own>=0 or support) and not (not lines and personnel_only(v["lyrics"]))
        individual,total=units[key]
        fine=(individual*100//total if rows and total else 0)
        exact=bool(local and evidence[key]==local)
        # Prefer a nearly fully timed verbatim transcript over a different
        # text with slightly denser timing. A phrase-level copy cannot win.
        verified=exact and fine>=97 and rows*5>=len(lines)*4
        ranks[key]=VersionRank(trusted,not excerpt,rows>0,not fragment,own==1 or support,
                               verified,fine,exact,v["quality"] if rows else min(2,v["quality"]),
                               v["quality"]<3 or rows>0,not v.get("superseded",False),
                               v["source"] in ("qq","netease"))
    return ranks


def whole_vocal(text):
    return "".join(c for c in norm("".join(timing_profile(text)[3])) if c.isalnum())


def confirmed_tie(a,b,ranked,ranks):
    """Corroborate competing transcriptions with a third, independent word clock."""
    def whole(v):
        return whole_vocal(v["lyrics"])
    if a["source"]!=b["source"] or not ranks[a["id"]].word:
        return False
    text=whole(a)
    if len(text)<28 or whole(b)!=text or not same_recording_clock(a["lyrics"],b["lyrics"]):
        return False
    return any(c["source"]!=a["source"] and ranks[c["id"]].word and ranks[c["id"]].fine==100
               and whole(c)==text and same_recording_clock(a["lyrics"],c["lyrics"])
               and same_recording_clock(b["lyrics"],c["lyrics"]) for c in ranked)


def different_transcripts(a,b):
    return compare_text(text_evidence(timing_profile(a)[3]),text_evidence(timing_profile(b)[3]))<0


def refine_timing(out,others,ranks):
    """Only refine automatic playback. A pinned ID always returns its original payload."""
    raw=out['lyrics']
    if "](" not in raw or not 0<ranks[out['id']].fine<100:
        return
    peers=((v['source'],v['lyrics']) for v in others if v["source"]!=out["source"]
           and ranks[v["id"]].trusted and ranks[v["id"]].word and ranks[v["id"]].current
           and same_recording_clock(raw,v["lyrics"]))
    text,used=combine(raw,peers,millis)
    if used and len(text.encode())<=LIMIT:
        out.update(lyrics=text,timing_sources=used)


def credit_link(folder,req,key):
    # Reordered multi-value tags can identify the same cache, but never
    # share a choice or a track between files, subsongs, recordings or albums.
    people=artists(req.get("artist",""))
    if len(people)<2 or not req.get("track_id"):
        return None
    signature=[key[0],people,*key[2:],recording(req.get("isrc")),local_netease_id(req)]
    return folder/"credits-v1"/(hashlib.sha256(json.dumps(signature).encode()).hexdigest()+".ref")


def cached_version(key,value):
    # Corruption in one provider result must not hide an intact manual choice.
    return (isinstance(value,dict) and value.get("id")==key and bool(key)
            and type(value.get("quality")) is int and 1<=value["quality"]<=4
            and isinstance(value.get("source"),str) and isinstance(value.get("version"),str)
            and isinstance(value.get("lyrics"),str) and 0<len(value["lyrics"])<=LIMIT
            and "\0" not in value["lyrics"])


def lookup(root,req):
    req=dict(req)
    reference=req.pop("reference",None)
    reference_ms=req.pop("reference_ms",None)
    folder=root/"lyric-cache-v1"
    key=[norm(req.get(k)) for k in ('title','artist','album')]
    key.append(round(req['duration']*1000))
    key.append(req.get("track_id",""))
    path=folder/(hashlib.sha256(json.dumps(key).encode()).hexdigest()+".json")
    choice=req.get("choice","")
    link=credit_link(folder,req,key)
    if not choice and link and not path.exists():
        try:
            if link.stat().st_size==64:
                name=link.read_text(encoding="ascii")
                if re.fullmatch("[a-f0-9]{64}",name) and (folder/(name+".json")).is_file():
                    path=folder/(name+".json")
        except (OSError,ValueError):
            pass
    # Earlier builds keyed multi-value ARTIST tags by their first value.
    if choice and not path.exists() and req.get("primary_artist"):
        legacy=key.copy()
        legacy[1]=norm(req["primary_artist"])
        old=folder/(hashlib.sha256(json.dumps(legacy).encode()).hexdigest()+".json")
        if old.is_file():
            path=old
    versions={}
    try:
        if path.stat().st_size<=4*LIMIT:
            data=json.loads(path.read_bytes())
            if isinstance(data,dict):
                versions={k:v for k,v in data.items() if cached_version(k,v)}
    except (ValueError,OSError,RecursionError):
        pass
    cached=bool(versions)
    refresh=req.get("refresh",False)
    if not choice and cached and not refresh:
        refresh=time.time()-path.stat().st_mtime>7*86400
    platforms=req.get("platforms") is True
    if platforms and cached and req.get("online") and not choice and not refresh:
        # Revisit partial/phrase-level results once a day, never on every replay.
        age=time.time()-path.stat().st_mtime
        if age>=86400 and not any(v["quality"]>=3 and sufficient_words(v["lyrics"],req["duration"])
                                  for v in versions.values()):
            refresh=True
    if platforms and cached and not choice and not any(v["quality"]>=3 for v in versions.values()):
        # A successful line-only lookup need not repeat a transient platform
        # error on every replay. Pre-platform legacy caches still upgrade at once.
        try:
            recent=0<=time.time()-path.with_suffix(".attempted").stat().st_mtime<600
        except OSError:
            recent=False
        refresh=refresh or (not path.with_suffix(".checked").exists() and not recent)
    # A prefetch or an older build may have cached a different song with
    # matching tags. A strong conflict can trigger one early refresh, not a
    # request on every replay. Never store the transcript or a hash of it.
    ranks=None
    review=path.with_suffix(".reviewed")
    if cached and reference and req.get("online") and not choice and not req.get("refresh"):
        ranks=version_ranks(versions.values(),reference)
        if not any(r.trusted for r in ranks.values()):
            try:
                refresh=not 0<=time.time()-review.stat().st_mtime<86400
            except OSError:
                refresh=True
    pending=path.with_suffix(".pending")
    if cached and not choice and req.get("online") and reference and pending.is_file():
        try:
            refresh=refresh or (pending.stat().st_mtime_ns>=path.stat().st_mtime_ns and
                                pending.stat().st_size==0)
        except OSError:
            pass
    retry=path.with_suffix(".retry")
    # A tag added since the last unsuccessful prefetch is new evidence. Retry
    # once, keeping ordinary offline reads and manually pinned copies untouched.
    identity=path.with_suffix(".identity")
    ids=(local_netease_id(req),recording(req.get("isrc")))
    stamp_id=None
    if req.get("online") and not choice and any(ids):
        stamp_id=hashlib.sha256(json.dumps(ids).encode()).digest()
        if not refresh and ((cached and not has_dense_timing(versions.values())) or
                            (not cached and retry.is_file())):
            try:
                refresh=identity.stat().st_size!=len(stamp_id) or identity.read_bytes()!=stamp_id
            except OSError:
                refresh=True
    if platforms and req.get("online") and not cached and not choice and not refresh:
        # A failed prefetch should not immediately repeat all failed requests
        # when the same recording starts. Manual refresh always bypasses this.
        try:
            info=retry.stat()
            age=time.time()-info.st_mtime
            if info.st_size<=512 and 0<=age<21600:
                recent=json.loads(retry.read_bytes())
                if (isinstance(recent,dict) and recent and
                        all(k in ("qq","netease","amll","lrclib") and isinstance(v,str) and
                            re.fullmatch(r"(?:service(?:_\d+)?|http_\d+|error|none|mismatch|no_word)",v)
                            for k,v in recent.items())):
                    temporary=any(code.startswith(("service","http_","error")) for code in recent.values())
                    retry_ready=(reference and pending.is_file() and pending.stat().st_size==0 and
                                 pending.stat().st_mtime_ns>=info.st_mtime_ns)
                    if not retry_ready and (age<180 or not temporary):
                        return dict(report=recent,versions=[],cached=False)
        except (OSError,ValueError):
            pass
    report={}
    best={}
    refreshed=set()
    def add(text,source,quality,version):
        if not text.strip() or len(text.encode())>LIMIT or "\0" in text or personnel_only(text):
            return
        times=re.findall(r"[\[<](\d+):(\d+)",text)
        if any(int(m)*60+int(s)>req['duration']+3 for m,s in times):
            return
        token=hashlib.sha256((source+text).encode()).hexdigest()[:24]
        if token in refreshed:
            return
        best[source]=max(quality,best.get(source,0))
        report[source]=["none","plain","line","word","word"][best[source]]
        versions[token]=dict(id=token,source=source,quality=quality,version=version,lyrics=text)
        refreshed.add(token)
    instrumental=False
    if req.get("online") and (refresh or not cached or (choice and choice not in versions)):
        artist=search_artist(req.get("title",""),req.get("artist",""))
        if not artist:
            return dict(report={"reason":"metadata"})
        # Keep the original tag in the cache key, including for older manual selections.
        req=dict(req,artist=artist)
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            evidence=text_evidence(reference)
            deferred=[]
            req=dict(req,_qq_catalog_id=indexed_qq(folder,req) if platforms else None,
                     _reference=evidence,_defer=deferred)
            providers={name:pool.submit(lookup_provider,req,name,folder) for name in ("qq","netease") if platforms}
            lr=pool.submit(lr_candidates,req)
            am=pool.submit(fetch_amll,folder,dict(req,_verify_text=bool(evidence),_defer=deferred,
                           _netease_job=providers.get("netease"),_qq_job=providers.get("qq")))
            try:
                rows=lr.result()
                report["lrclib"]="mismatch" if rows else "none"
            except Exception:
                report["lrclib"]="error"
                rows=[]
            def edition_order(row):
                try:
                    same=bool(req.get("album") and norm(row.get("albumName"))==norm(req["album"]))
                    delta=abs(float(row.get("duration"))-req["duration"])
                    return not same,delta,str(row.get("id",""))
                except (AttributeError,ValueError,TypeError,OverflowError):
                    return True,float("inf"),""
            clocks=[]
            release_labels=[]
            alternates=[]
            target=credits(req["title"],req["artist"])
            for row in sorted(rows[:40],key=edition_order):
                try:
                    if conflicting_recording(req,row):
                        continue
                    other,delta,_=edition_order(row)
                    literal=credits(row["trackName"],row["artistName"])==target
                    check_clock=False
                    if not (literal or same_typography(req,row["trackName"],row["artistName"],not other,delta) or
                            same_alias(req,row["trackName"],row["artistName"],not other,delta)):
                        if not clock_candidate(req,row,delta):
                            continue
                        check_clock=True
                    copy=dict(row,trackName=req["title"],artistName=req["artist"])
                    if row.get("hasWordSync") and row.get("lyricsfile"):
                        try:
                            copy["syncedLyrics"]=lyricsfile(row["lyricsfile"])
                        except Exception:
                            pass
                    match=select(req,[copy])
                    if not match:
                        continue
                    instrumental |= match['instrumental']
                    text=match["lyrics"]
                    quality=3 if re.search(r'<\d+:\d+',text) else 2 if copy.get('syncedLyrics') else 1
                    version=str(row.get("id",""))[:32]
                    if check_clock:
                        if quality==3:
                            alternates.append((text,version))
                        continue
                    if literal and delta<=1 and quality>=2:
                        release_labels.append(row.get("albumName"))
                        if not other:
                            clocks.append(edition_clock(text))
                    add(text,"lrclib",quality,version)
                except (ValueError,TypeError,AttributeError,KeyError):
                    continue
            for text,version in alternates:
                clock=edition_clock(text)
                if not instrumental and any(shared_clock(clock,prior) for prior in clocks):
                    add(text,"lrclib",3,version)
            try:
                entries=am.result()
                report["amll"]="mismatch" if entries else "none"
                parsed=[]
                disputed=False
                for raw,name,*links in entries:
                    try:
                        text,length=ttml(raw)
                    except (ValueError,ET.ParseError,TypeError,KeyError,OverflowError):
                        report["amll"]="invalid"
                        continue
                    identified=len(links)>3 and links[3]
                    # The same catalog ID may have incompatible timelines.
                    # An overrun in either copy vetoes an ID-only outro
                    # inference for both, independent of their retrieval order.
                    if identified and length>req["duration"]+3:
                        disputed|=any(millis(t)>(req["duration"]+3)*1000
                                      for t in re.findall(r"<(\d+:\d+\.\d+)>",text))
                    parsed.append((name,links,text,length,identified))
                for name,links,text,length,identified in parsed:
                    # A second pressing can end its TTML at the last sung
                    # syllable. Compare only here, never in a network request.
                    proof=False
                    if evidence:
                        body=text_evidence(timing_profile(text)[3])
                        proof=bool(body and (body&evidence).total()>=.84*max(body.total(),evidence.total()))
                    if len(links)>2 and links[2] and (not proof or not length):
                        continue
                    if length and abs(length-req["duration"])>3:
                        # A long instrumental coda needs an identified recording
                        # AND independent timed lyrics. Never infer a word clock.
                        anchored=local_vocal_clock(text,reference,reference_ms,identified)
                        if not ends_at_last_word(text,length,req["duration"],identified and anchored):
                            if identified and not reference_ms and ends_at_last_word(text,length,req["duration"],True):
                                deferred.append(True)
                            continue
                        proof=proof or anchored
                        if disputed and not proof:
                            continue
                        if not identified and not proof:
                            for name_key,ids in zip(("netease","qq"),links):
                                try:
                                    state,_,ident=providers[name_key].result()
                                except Exception:
                                    continue
                                if state in ("no_word","line","word") and ident and ident in ids:
                                    break
                            else:
                                if not evidence:
                                    deferred.append(True)
                                continue
                    if re.search(r'<\d+:\d+',text):
                        if proof:
                            req["_confirmed_edition"]=True
                        add(text,"amll",4 if re.search(r'^\[([^\]]+)\].*\n\[\1\]',text,re.M) else 3,name[:13])
            except Exception:
                report["amll"]="error"
            for name,job in reversed(list(providers.items())):
                try:
                    query=req
                    if name=="qq":
                        # Only already accepted lyrics can witness a nearby
                        # release. Neither those lyrics nor their timing leave here.
                        peers=[v["lyrics"] for k,v in versions.items() if k in refreshed and v["quality"]>=2
                               and v["source"]!="qq" and compare_text(evidence,text_evidence(timing_profile(v["lyrics"])[3]))>=0]
                        if peers:
                            query=dict(req,_concert=concert_anchor(req,release_labels),_peers=peers[:6],
                                       _check_times=lambda body:any(same_recording_clock(body,p) for p in peers[:6]))
                    report[name],text,version=provider_result(name,job,folder,query)
                    if (name=="qq" and report[name] in ("service_2001","none","mismatch") and
                            query.get("_check_times") and not instrumental and not query.get("_qq_catalog_id") and
                            not (deferred and not evidence) and
                            any(len(edition_clock(p))>=(3 if req["duration"]<45 else 5) for p in peers) and
                            not has_dense_timing(versions.values())):
                        try:
                            # Even a confirmed artist page may omit older releases.
                            if artist_anchor(folder,query):
                                query=dict(query,_title_only=True)
                            suggestion=suggested_qq(folder,query)
                            if suggestion and suggestion[1]:
                                report[name],text,version=suggestion
                        except (OSError,ValueError,TypeError,KeyError,AttributeError,PlatformError):
                            pass
                    if text:
                        add(text,name,2 if report[name]=="line" else 3,version)
                except PlatformError as exc:
                    report[name]=str(exc)
                except (ValueError,KeyError,TypeError,AttributeError):
                    report[name]="invalid"
                except Exception:
                    report[name]="error"
        if stamp_id:
            try:
                save(identity,stamp_id)
            except OSError:
                pass
        if platforms and not versions and not instrumental and not choice and report:
            try:
                save(retry,json.dumps(report).encode())
                if deferred and not evidence:
                    save(pending,b"")
                elif pending.is_file():
                    save(pending,b"1")
            except OSError:
                pass
        if versions:
            current={(versions[token]["source"],versions[token]["version"]) for token in refreshed}
            for token,item in versions.items():
                if token not in refreshed and item["version"] and (item["source"],item["version"]) in current:
                    item["superseded"]=True
            ranks=version_ranks(versions.values(),reference)
            ordered=sorted(versions.values(),key=lambda v:(v['id']==choice,ranks[v['id']]),reverse=True)
            versions={v['id']:v for v in ordered[:6]}
            encoded=json.dumps(versions,ensure_ascii=False).encode()
            if len(encoded)<=4*LIMIT:
                try:
                    save(path,encoded)
                    cached=True
                    if link and not choice:
                        save(link,path.stem.encode("ascii"))
                    # The next track has no local transcript yet. Revisit a
                    # deferred edition once if even one word was grouped.
                    if deferred and not evidence and not any(
                            ranks[token].fine==100 and ranks[token].sufficient for token in versions):
                        save(pending,b"")
                    elif pending.is_file():
                        # The marker never stores a transcript or its fingerprint.
                        save(pending,b"1")
                    if reference and not choice and not any(r.trusted for r in ranks.values()):
                        review.touch()
                    if platforms and all(report.get(n) in ("word","line","none","no_word","mismatch") for n in providers):
                        path.with_suffix(".checked").touch()
                    elif platforms and not any(v["quality"]>=3 for v in versions.values()):
                        path.with_suffix(".attempted").touch()
                except OSError:
                    pass
    if ranks is None or len(ranks)!=len(versions):
        # Trimming a large result set can remove a corroborating copy.
        ranks=version_ranks(versions.values(),reference)
    ranked=sorted(versions.values(),key=lambda v:ranks[v["id"]],reverse=True)
    out=dict(report=report,versions=[{k:v[k] for k in ("source","quality","id","version")} for v in ranked],cached=cached)
    if not ranked:
        return dict(out,instrumental=instrumental)
    winner=versions.get(choice) if choice else ranked[0]
    def ambiguous(other):
        a,b=ranks[winner["id"]],ranks[other["id"]]
        if other["lyrics"]==winner["lyrics"] or a[:5]!=b[:5]:
            return False
        if (not a.confirmed and winner["source"]!=other["source"] and
                different_transcripts(winner["lyrics"],other["lyrics"])):
            return True
        if a!=b:
            return False
        if (winner["source"]==other["source"] and
                (equivalent_clocks(winner["lyrics"],other["lyrics"]) or confirmed_tie(winner,other,ranked,ranks))):
            return False
        return {winner["source"],other["source"]}!={"qq","netease"}
    if not choice and all(personnel_only(v["lyrics"]) for v in ranked):
        report.update({v["source"]:"no_word" for v in ranked})
        return out
    if not choice and (instrumental or not ranks[winner["id"]].trusted or any(ambiguous(v) for v in ranked[1:])):
        report["reason"]="conflict"
        return out
    if winner:
        out.update(winner)
        if not choice:
            refine_timing(out,ranked[1:],ranks)
    return out
