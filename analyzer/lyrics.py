"""Bounded lyric decoding and local alignment. Only search() uses the network."""
import difflib
import hashlib
from functools import lru_cache
import html
import json
import math
import re
import unicodedata
import zlib
from pathlib import Path

LIMIT = 1024 * 1024
KRC = bytes.fromhex("404761775E3274475136312DCE D26E69")


def inflate(raw):
    decoder = zlib.decompressobj()
    result = decoder.decompress(raw, LIMIT + 1)
    if len(result) > LIMIT or not decoder.eof:
        raise ValueError("Invalid lyric stream")
    return result


# QMC1's fixed mask is symmetric around byte 64. Compare format notes in docs/development.md.
_QMC = bytes.fromhex("c34ad6ca9067f752d8a166629f5b0900c35e95239f13117ed8923fbc90bb740e"
                     "c347743d90aa3f51d8f411849fde951dc3c609d59ffa66f9d8f0f7a090a1d6f3c3")
_QMC += _QMC[63:0:-1]


def qmc(data):
    return bytes(v ^ _QMC[(i if i <= 32767 else i % 32767) % 128] for i,v in enumerate(data))


def unpack_qrc(raw):
    from Crypto.Cipher import DES3
    def swap(data):
        # QRC serializes each half-block in little endian order.
        buf=bytearray(len(data))
        for k in range(4):
            buf[k::4]=data[3-k::4]
        return bytes(buf)
    if re.fullmatch(rb"[A-Fa-f0-9]+",raw.strip()):
        raw=bytes.fromhex(raw.decode())
    elif len(raw)%8==3:
        raw=qmc(raw)[11:]
    if not raw or len(raw)%8:
        raise ValueError("Invalid QRC length")
    cipher=DES3.new(swap(b"!@#)(*$%123ZXC!@!@#)(NHL"),DES3.MODE_ECB)
    try:
        return inflate(swap(cipher.decrypt(swap(raw))))
    except (zlib.error,ValueError):
        from analyzer.qrc_codec import decode
        return inflate(decode(raw))


def convert(raw, kind):
    """Normalize relative KRC and absolute QRC syllables to the native timebase."""
    if kind=="qrcjson":
        obj=json.loads(raw)
        content=obj.get("lyric") if isinstance(obj,dict) else None
        if not isinstance(content,str) or not content or len(content)>LIMIT:
            raise ValueError("Invalid QRCJSON")
        return convert(content.encode(),"qrc")
    if raw.startswith(b'krc1'):
        raw = inflate(bytes(v ^ KRC[i % 16] for i, v in enumerate(raw[4:])))
    if kind=="qrc" and not raw.removeprefix(bytes.fromhex("efbbbf")).lstrip().startswith((b"[",b"<")):
        raw=unpack_qrc(raw)
    text = raw.decode("utf-8-sig")
    if kind == "qrc":
        # QRC may contain a literal quote followed by its own timing token.
        # Only the attribute terminator ends the track, not a sung quote.
        start = text.find('LyricContent="')
        if start >= 0:
            start += len('LyricContent="')
            end = re.compile(r'"(?=\s*(?:/?>|[A-Za-z_][\w.-]*\s*=|\Z))').search(text,start)
            if end is None or text.find('LyricContent="',start,end.start()) >= 0:
                raise ValueError("Invalid QRC lyric attribute")
            text = html.unescape(text[start:end.start()])
    out = []
    for row in text.splitlines():
        if re.fullmatch(r'\[offset:[+-]?\d+\]', row.strip()):
            out.append(row.strip())
            continue
        header = re.match(r'\s*\[(\d{1,9}),(\d{1,9})\]', row)
        if not header:
            continue
        base, span = map(int, header.groups())
        pattern = (r'<(\d{1,9}),(\d{1,9}),\d+>([^<]+)' if kind == 'krc'
                   else r'\((\d{1,9}),(\d{1,9})\)')
        tokens = []
        pos = header.end()
        for m in re.compile(pattern).finditer(row,pos):
            if kind == 'krc':
                if m.start()!=pos:
                    break
                a, d, word = m.groups()
                start = base + int(a)
            else:
                # QRC puts timestamps after the text. Parentheses in the
                # vocal (e.g. a short response) are not timing separators.
                word=row[pos:m.start()]
                if not word:
                    break
                a, d = m.groups()
                start = int(a)
            tokens.append(f"({start},{int(d)},0){word}")
            pos = m.end()
        if tokens and not row[pos:].strip():
            out.append(f"[{base},{span}]" + "".join(tokens))
    return "\n".join(out)


def norm(value):
    return " ".join(unicodedata.normalize("NFKC", value or "").casefold().split())


def select(track, rows):
    # Exact artist/title including live, remix and vocal qualifiers are mandatory.
    candidates = {}
    for row in rows[:40]:
        if not isinstance(row, dict):
            continue
        if not all(isinstance(row.get(k),str) for k in ("trackName","artistName")):
            continue
        if norm(row["trackName"]) != norm(track["title"]) or norm(row["artistName"]) != norm(track["artist"]):
            continue
        try:
            delta = abs(float(row["duration"]) - track["duration"])
        except (KeyError, ValueError, TypeError, OverflowError):
            continue
        if not math.isfinite(delta) or delta > 3:
            continue
        album = norm(track.get("album"))
        album_match = album and isinstance(row.get("albumName"),str) and album == norm(row["albumName"])
        score = 70 + (20 if delta <= 1 else 16) + (10 if album_match else 0)
        if score < 90:
            continue
        lyrics = row.get("syncedLyrics") or row.get("plainLyrics") or ""
        if not isinstance(lyrics,str) or len(lyrics.encode()) > LIMIT:
            continue
        instrumental = row.get("instrumental") is True
        if instrumental == bool(lyrics.strip()):
            continue
        stamps = re.findall(r'\[(\d{1,5}):(\d{2})(?:\.\d+)?\]', lyrics)
        if any(int(m)*60+int(s)>track["duration"]+3 for m,s in stamps):
            continue
        if re.search(r'<\d+:\d+',lyrics):
            score += 6
        elif row.get('syncedLyrics'):
            score += 3
        key = (instrumental, lyrics.strip())
        candidates[key] = max(candidates.get(key,0),score)
    ranked = sorted(candidates,key=candidates.get,reverse=True)
    if not ranked or (len(ranked)>1 and candidates[ranked[0]]-candidates[ranked[1]]<5):
        return {}
    instrumental, lyrics = ranked[0]
    return dict(lyrics=lyrics,instrumental=instrumental,source="lrclib")


def search(title, artist):
    import requests
    with requests.get("https://lrclib.net/api/search", params=dict(track_name=title,artist_name=artist or None),
                      headers={"User-Agent":"foobar-smartshuffle/1 (lyrics search)"}, timeout=(8,7),
                      stream=True, allow_redirects=False) as response:
        if response.status_code != 200:
            raise ValueError("LRCLIB unavailable")
        data = bytearray()
        for chunk in response.iter_content(32768):
            data.extend(chunk)
            if len(data)>4*LIMIT:
                raise ValueError("oversized lyric response")
        rows = json.loads(data)
        return rows if isinstance(rows,list) else []


def align(lines, words):
    """Require complete lexical matches. Never distribute a line uniformly."""
    def clean(s):
        return "".join(c for c in norm(s) if c.isalnum())
    transcript, bounds = [], {}
    for word,start,end,confidence in words:
        token = clean(word)
        if not token or end <= start:
            continue
        bounds[len(transcript)] = (len(token),round(start*1000),round(end*1000),confidence)
        transcript.extend(token)
    text = "".join(map(clean,lines))
    if not text or not transcript or max(len(text),len(transcript))>6000:
        return ""
    match = difflib.SequenceMatcher(None,text,"".join(transcript),autojunk=False)
    links = {a+i:b+i for a,b,n in match.get_matching_blocks() for i in range(n)}
    result, pos = [], 0
    for line in lines:
        indices = [i for i,ch in enumerate(line) if clean(ch)]
        if not indices:
            continue
        if len(indices)!=len(clean(line)):
            return ""
        syllables, i = [], 0
        while i < len(indices):
            j = links.get(pos+i)
            if j not in bounds:
                return ""
            length,start,end,confidence = bounds[j]
            if confidence<.45 or i+length>len(indices) or links.get(pos+i+length-1)!=j+length-1:
                return ""
            if not i:
                base = start
            part = line[indices[i] if i else 0:indices[i+length] if i+length<len(indices) else len(line)]
            syllables.append(f"({start},{end-start},0){part}")
            i += length
        result.append(f"[{base},{end-base}]"+"".join(syllables))
        pos+=len(indices)
    return "\n".join(result)


@lru_cache(maxsize=1)
def japanese_tokenizer():
    from sudachipy import dictionary
    dic=dictionary.Dictionary(dict="small")
    return dic.tokenizer() if hasattr(dic,"tokenizer") else dic.create()


@lru_cache(maxsize=2048)
def reading(text,language):
    """Phonetic evidence for an existing line only; never a recording identity."""
    if language=="ja":
        import jaconv
        return tuple(jaconv.kata2hira("".join(t.reading_form() for t in japanese_tokenizer().tokenize(text))))
    from pypinyin import lazy_pinyin
    return tuple(lazy_pinyin(text,errors=lambda run:list(run)))


def corroborated_pronunciation(target,transcript):
    if not re.search(r"[一-鿿ぁ-ヿ]",target) or len(transcript)>200:
        return False
    language="ja" if re.search(r"[ぁ-ヿ]",target+transcript) else "zh"
    try:
        expected,heard=reading(target,language),reading(transcript,language)
    except (ImportError,OSError,ValueError,RuntimeError):
        return False
    if min(len(expected),len(heard))<4:
        return False
    match=difflib.SequenceMatcher(None,expected,heard,autojunk=False)
    n=sum(block.size for block in match.get_matching_blocks())
    return n>=4 and n>=.72*len(expected) and n>=.6*len(heard)


def guided_line(line, start, end, local, guide):
    """Retime known text only where independent recognition corroborates the line."""
    if guide is None or not 600 <= end-start <= 12000 or len(line)>160 or start<0:
        return ""
    def clean(s):
        return "".join(c for c in norm(s) if c.isalnum())
    target=clean(line)
    heard=[clean(w) for w,_,_,p in local if p>=.2 and clean(w)]
    if len(heard)<2 or not 3<=len(target)<=120:
        return ""
    transcript="".join(heard)
    blocks=difflib.SequenceMatcher(None,target,transcript,autojunk=False).get_matching_blocks()
    matched=sum(m.size for m in blocks)
    phonetic=matched<3 or matched*2<len(target) or matched*3<len(transcript)
    if phonetic and not corroborated_pronunciation(target,transcript):
        return ""

    return aligned_intervals(line,start,end,guide(line,start,end),.48 if phonetic else .35)


def aligned_intervals(line,start,end,parts,threshold,minimum=3):
    def clean(s):
        return "".join(c for c in norm(s) if c.isalnum())
    if not parts or "".join(p[0] for p in parts)!=line:
        return ""
    if not all(0<=p<=1 for _,_,_,p in parts) or sum(p for _,_,_,p in parts)<threshold*len(parts):
        return ""
    # A tokenizer can emit punctuation or several glyphs at the same instant.
    # Attach these to an actual acoustic interval, never invent equal durations.
    intervals=[]
    pending=""
    previous=weak_run=0
    for text,a,b,p in parts:
        if not previous<=a<=b<=end-start:
            return ""
        previous=b
        if b-a<40:
            pending+=text
            continue
        # An almost identical chorus may have a different second half.
        # Strong opening tokens must not conceal an unsupported phrase.
        if clean(text):
            weak_run=weak_run+1 if p<.065 else 0
            if weak_run>=4:
                return ""
        intervals.append([pending+text,a,b])
        pending=""
    if len(intervals)<minimum or intervals[-1][1]-intervals[0][1]<(400 if minimum>=3 else 260):
        return ""
    if sum(bool(clean(t)) for t,_,_ in intervals)<minimum:
        return ""
    intervals[-1][0]+=pending
    first=intervals[0][1]
    tokens="".join(f"({start+a},{b-a},0){text}" for text,a,b in intervals)
    return f"[{start+first},{intervals[-1][2]-first}]"+tokens


def contrast_windows(i,lines,windows,anchors):
    """Choose distinct vocal phrases of similar duration, excluding near-repeats."""
    def unrelated(a,b):
        def clean(s):
            return "".join(c for c in norm(s) if c.isalnum())
        match=difflib.SequenceMatcher(None,clean(lines[a]),clean(lines[b]),autojunk=False)
        return match.quick_ratio()<.40 or match.ratio()<.40

    start,end=windows[i]
    span=end-start
    candidates=[j for j in anchors if (windows[j][0]>=end or windows[j][1]<=start)
                and .48*span<=windows[j][1]-windows[j][0]<=2.10*span]
    result=[]
    for j in sorted(candidates,key=lambda j:abs(windows[j][1]-windows[j][0]-span)):
        if unrelated(i,j) and all(unrelated(j,other) for other in result):
            result.append(j)
            if len(result)==2:
                break
    return result


def agrees_in_context(i,lines,windows,guide,evidence):
    """Confirm the same word positions when the model hears adjacent lyrics."""
    a,b=windows[i]
    left=right=i
    if i and 0<=a-windows[i-1][1]<=500 and 0<=windows[i-1][0] and a-windows[i-1][0]<=6600:
        left-=1
    if i+1<len(windows) and 0<=windows[i+1][0]-b<=500 and windows[i+1][1]-windows[left][0]<=16200:
        right+=1
    if left==right:
        return False
    text=" ".join(lines[left:right+1])
    if len(text)>480:
        return False
    start=windows[left][0]
    parts=guide(text,start,windows[right][1])
    if not parts or "".join(w for w,*_ in parts)!=text:
        return False
    # A tokenizer may include the separating space in the first token.
    pos=-sum(len(s)+1 for s in lines[left:i])
    agreed=score=0
    for word,x,y,p in parts:
        after=pos+len(word)
        if after>0 and pos<len(lines[i]) and y>x and 0<=p<=1:
            at=max(0,pos)
            if at in evidence and not word[:at-pos].strip():
                score+=p
                agreed+=abs(start+x-a-evidence[at][0])<200
        pos=after
    return agreed>=max(2,len(evidence)*.6) and score>=.18*len(evidence)


def contrast_supported(i,lines,windows,guide,parts,controls,*,context_verified=False):
    """Compare identical text against different audio, token for token."""
    evidence={}
    pos=visible=0
    for word,a,b,p in parts:
        if any(c.isalnum() for c in word):
            visible+=1
            if b-a>=40:
                evidence[pos]=(a,p)
        pos+=len(word)
    n=len(evidence)
    if n<2 or n*2<visible:
        return False
    gains=[0.]*n
    minimum=4.
    excess=0.
    for j in controls:
        other=guide(lines[i],*windows[j])
        if [w[0] for w in other]!=[w[0] for w in parts]:
            return False
        pos=k=0
        total=0.
        for word,_,_,q in other:
            if not 0<=q<=1:
                return False
            if pos in evidence:
                p=evidence[pos][1]
                # Bound a single rare token's contribution.
                value=max(-4,min(4,math.log((p+.002)/(q+.002))))
                total+=value
                gains[k]+=value
                excess+=p-q
                k+=1
            pos+=len(word)
        minimum=min(minimum,total/n)
    count=len(controls)
    gain=sum(gains)/(n*count)
    excess/=n*count
    votes=sum(g>=.60*count for g in gains)
    score=sum(p for _,p in evidence.values())/n
    if context_verified:
        # Two overlapping passes already agree on the word positions. An
        # independent crop must still distinguish this audio from other vocals.
        return gain>.50 and minimum>.25 and excess>.02 and votes>=max(2,n*.25)
    if count==1:
        return n>=3 and gain>1.0 and score>=.35 and excess>.18 and votes>=max(3,n*.4)
    if (n>=3 and gain>=1.0 and minimum>.62 and excess>.10 and votes>=max(3,n*.36)
            and sum(p>=.17 for _,p in evidence.values())>=2):
        return True
    return (gain>.72 and minimum>.38 and votes>=max(2,n*.33) and score>.13
            and agrees_in_context(i,lines,windows,guide,evidence))


def recover_anchored(lines,windows,rows,guide):
    """Test unresolved lines only after this recording has independent matches."""
    if guide is None or len(lines)!=len(windows) or len(rows)<max(3,len(lines)*.10):
        return
    anchors=[i for i in rows if 650<=windows[i][1]-windows[i][0]<=10000 and len(lines[i])<=160]
    if len({norm(lines[i]) for i in anchors})<3:
        return
    budget=96
    for i,text in enumerate(lines):
        if i in rows:
            continue
        start,end=windows[i]
        if not (0<=start and 600<=end-start<=12000 and 2<=len(text)<=160):
            continue
        if re.search(r"^(作[词詞曲]|編曲|编曲|歌手|制作|翻译|演唱|混音|lyrics|composer|music)\s*[:：]",text,re.I):
            continue
        controls=contrast_windows(i,lines,windows,anchors)
        if not controls:
            continue
        if budget<=0:
            break
        budget-=1
        parts=guide(text,start,end)
        timed=aligned_intervals(text,start,end,parts,0.,minimum=2)
        if timed and contrast_supported(i,lines,windows,guide,parts,controls):
            rows[i]=timed


def repeat_shift(samples,a,b,start,end):
    """Find a repeated recording, never infer its rhythm from line length."""
    import numpy as np
    if not (0<=a<b<=len(samples)//16 and 850<=b-a<=11000 and abs(a-start)>b-a):
        return None
    # Waveform correlation gives the delay even if the LRC boundaries differ.
    origin=max(0,start-300)
    ref=samples[a*16:b*16]
    block=samples[origin*16:min(end+150,start+1000+b-a)*16]
    if len(block)<len(ref) or not np.isfinite(ref).all() or not np.isfinite(block).all():
        return None
    ref=np.diff(ref)
    block=np.diff(block)
    size=1<<(len(block)+len(ref)-2).bit_length()
    corr=np.fft.irfft(np.fft.rfft(block,size)*np.fft.rfft(ref[::-1],size),size)
    corr=corr[len(ref)-1:len(block)]
    energy=np.concatenate(([0.],np.cumsum(block*block,dtype=np.float64)))
    power=energy[len(ref):]-energy[:-len(ref)]
    norm=np.sqrt(np.maximum(1e-12,power*np.dot(ref,ref)))
    pos=int(np.argmax(corr/norm))
    target=block[pos:pos+len(ref)]
    # Each third must agree. Reject silence, a shared opening beat, or a
    # coincidental match to just one section of the backing track.
    if corr[pos]<.79*norm[pos]:
        return None
    for x,y in zip(np.array_split(ref,3),np.array_split(target,3)):
        if np.mean(x*x)<1e-8 or np.dot(x,y)<.65*np.linalg.norm(x)*np.linalg.norm(y):
            return None
    delay=origin+round(pos/16)-a
    return delay if start-300<=a+delay and b+delay<=end+150 else None


def restore_repeats(lines,windows,rows,samples):
    if samples is None or not rows:
        return
    anchors={}
    for i,timed in rows.items():
        anchors.setdefault(lines[i],[]).append(timed)
    remaining=64
    for i,(line,(start,end)) in enumerate(zip(lines,windows)):
        if i in rows or not line or len(line)>160:
            continue
        for timed in anchors.get(line,())[:2]:
            if not remaining:
                return
            remaining-=1
            header=re.match(r"\[(\d+),(\d+)\]",timed)
            if not header:
                continue
            a,span=map(int,header.groups())
            delta=repeat_shift(samples,a,a+span,start,end)
            if delta is None:
                continue
            body=re.sub(r"\((\d+),(\d+),0\)",lambda m:f"({int(m[1])+delta},{m[2]},0)",timed[header.end():])
            rows[i]=f"[{a+delta},{span}]"+body
            break


def consistent_view(views):
    # A word at the edge of a breath may be assigned zero duration in one
    # view. Compare character positions, never just the token count.
    ranked=sorted(views,key=lambda view:-view[0])
    for j,(score,first,timed,tokens) in enumerate(ranked):
        if score<.30:
            break
        for _,onset,_,other in ranked[j+1:]:
            if abs(first-onset)>200:
                continue
            same=sum(key in other and abs(t-other[key])<=200 for key,t in tokens.items())
            if same>=max(3,.70*max(len(tokens),len(other))):
                return first,timed
    return None


def phrase_views(lines,windows,guide):
    """Measure an interior line in several overlapping audio windows."""
    views={}
    budget=96
    spans=((left,left+size) for size in (5,4) for left in range(len(lines)-size+1))
    for left,right in spans:
        if budget<=0:
            break
        if right-left==4 and all(consistent_view(views.get(j,())) for j in range(left+1,right-1)):
            continue
        start,end=windows[left][0],windows[right-1][1]
        if start<0 or not 2000<=end-start<=21000:
            continue
        source=lines[left:right]
        text=" ".join(source)
        if len(text)>480 or any(not s or len(s)>160 for s in source):
            continue
        budget-=1
        parts=guide(text,start,end)
        if not parts or "".join(w for w,*_ in parts)!=text:
            continue
        # Discard both edges. Alignment at the very start and end of the
        # input can be forced there by the decoder itself.
        pos=len(source[0])+1
        for i in range(left+1,right-1):
            stops=pos+len(lines[i])
            tokens=[]
            at=0
            for word,x,y,p in parts:
                after=at+len(word)
                if after>pos and at<stops and at>=pos-1 and after<=stops+1:
                    tokens.append((word[max(0,pos-at):stops-at],start+x,start+y,p))
                at=after
            pos=stops+1
            if not tokens or "".join(t[0] for t in tokens)!=lines[i]:
                continue
            active=[v for v in tokens if v[2]-v[1]>=40 and any(c.isalnum() for c in v[0])]
            if len(active)<3:
                continue
            confidence=sum(v[3] for v in active)/len(active)
            if confidence<.22:
                continue
            first,last=tokens[0][1],tokens[-1][2]
            a,b=windows[i]
            if not (-750<=first-a<=1900 and first<=b-250 and last<=b+1900 and last>first):
                continue
            timed=aligned_intervals(lines[i],0,end,tokens,0.)
            if not timed:
                continue
            first=int(timed[1:timed.index(",")])
            if not (-750<=first-a<=1900 and first<=b-250):
                continue
            positions={}
            offset=0
            for word,x,y,_ in tokens:
                if y-x>=40 and any(c.isalnum() for c in word):
                    positions[offset]=x
                offset+=len(word)
            views.setdefault(i,[]).append((confidence,first,timed,positions))
    return views


def recover_runs(lines,windows,rows,guide,anchors,boundaries):
    """Correct local drift only for contiguous, independently corroborated lines."""
    if guide is None or len(lines)<7 or len(rows)==len(lines) or len(anchors)<max(3,len(lines)*.1):
        return
    if len({norm(lines[i]) for i in anchors})<3:
        return
    proposals={}
    for i,views in phrase_views(lines,windows,guide).items():
        measured=consistent_view(views)
        if measured:
            first,timed=measured
            if i not in rows:
                span=int(timed[timed.index(",")+1:timed.index("]")])
                revised=list(windows)
                revised[i]=(max(0,first-100),min(first+span+140,windows[-1][1]))
                controls=contrast_windows(i,lines,revised,sorted(anchors))
                if not controls:
                    continue
                parts=guide(lines[i],*revised[i])
                if ("".join(w for w,*_ in parts)!=lines[i] or not all(0<=p<=1 for *_,p in parts)
                    or not contrast_supported(i,lines,revised,guide,parts,controls,context_verified=True)):
                    continue
            proposals[i]=(first,first-windows[i][0],timed)
    runs=[]
    for i,(start,delta,_) in sorted(proposals.items()):
        if (not runs or i!=runs[-1][-1]+1 or windows[i][0]!=windows[i-1][1] or
                start-proposals[i-1][0]<300 or abs(delta-proposals[i-1][1])>650):
            runs.append([])
        runs[-1].append(i)
    for run in runs:
        if len(run)<3 or not any(i in rows for i in run):
            continue
        # Never replace a section that already has measured onsets for
        # every line. A later boundary could otherwise clip its last word.
        if all(i in rows for i in run):
            continue
        for i in run:
            first,_,timed=proposals[i]
            boundaries.append([windows[i][0],first])
            rows[i]=timed


def reject_conflicting_phrases(lines,windows,rows,guide,exact):
    """Veto a doubtful forced alignment, never replace text with a different verse."""
    if not rows or not guide or len(lines)<2:
        return
    def letters(s):
        return "".join(c for c in norm(s) if c.isalnum())
    keys=[letters(s) if len(s)<=160 else "" for s in lines]
    candidates=list(dict.fromkeys(lines))
    keys_by_text=dict(zip(lines,keys))
    eligible=[i for i in sorted(rows) if 5<=len(keys[i])<=120 and
              0<=windows[i][0] and 600<=windows[i][1]-windows[i][0]<=12000]
    budget=96
    @lru_cache(maxsize=192)
    def measure(s,i):
        nonlocal budget
        if budget<=0:
            return [],[]
        budget-=1
        parts=guide(s,*windows[i])
        if "".join(t for t,*_ in parts)!=s or any(not 0<=p<=1 for *_,p in parts):
            return [],[]
        # Compare differing spellings by character, identical repetitions by token.
        scores=[]
        tokens=[]
        for t,a,b,p in parts:
            n=len(letters(t))
            if n:
                scores.extend([math.log(p+.01)]*n)
                tokens.append(p)
        if len(scores)!=len(keys_by_text[s]) or len(tokens)<3:
            return [],[]
        return scores,tokens

    def contradictory(i):
        text=lines[i]
        key=keys[i]
        peers=[k for k in eligible if k!=i and lines[k]==text]
        if peers:
            _,p=measure(text,i)
            for j in sorted(peers,key=lambda k:abs(k-i))[:3]:
                _,q=measure(text,j)
                if not p or len(p)!=len(q):
                    continue
                gains=[math.log((y+.005)/(x+.005)) for x,y in zip(p,q)]
                # Louder choruses are natural. Require multiple individual words
                # to disappear, as well as a fourfold likelihood gap overall.
                lost=sum(g>1.5 and y>.25 and x<.16 for x,y,g in zip(p,q,gains))
                if lost>=2 and sum(gains)>len(p)*math.log(4):
                    return True
        similar=[]
        for other in candidates:
            alt=keys_by_text[other]
            if alt==key or not 5<=len(alt)<=120 or 4*min(len(key),len(alt))<3*max(len(key),len(alt)):
                continue
            match=difflib.SequenceMatcher(None,key,alt,autojunk=False)
            if match.quick_ratio()>=.5 and match.ratio()>=.5:
                similar.append((match.ratio(),other,match))
        for _,other,match in sorted(similar,key=lambda item:-item[0])[:2]:
            a,_=measure(text,i)
            b,_=measure(other,i)
            if not a or not b or sum(b)/len(b)-sum(a)/len(a)<math.log(1.3):
                continue
            left,right=[],[]
            for op,x,y,u,v in match.get_opcodes():
                if op!="equal":
                    left.extend(a[x:y])
                    right.extend(b[u:v])
            if not left or not right:
                continue
            # A shortened line alone is not evidence of a different take.
            if len(a)!=len(b) and sum(right)/len(right)<math.log(.35):
                continue
            if sum(right)/len(right)-sum(left)/len(left)>=math.log(2):
                return True
        return False

    for i in eligible:
        if budget<=0:
            break
        if i not in exact and contradictory(i):
            del rows[i]


def align_timed(lines, windows, words, guide=None, boundaries=None):
    # Match locally so a missed verse cannot shift a later chorus.
    if len(lines)!=len(windows):
        return ""
    rows={}
    exact=set()
    for index,(line,(start,end)) in enumerate(zip(lines,windows)):
        if not line or end<=start:
            continue
        local=[w for w in words if start-350<=round(w[1]*1000)<end and round(w[2]*1000)<=end+200]
        if not local or len(local)>160 or len(line)>512:
            continue
        timed=align([line],local)
        if timed:
            exact.add(index)
        else:
            timed=guided_line(line,start,end,local,guide)
        if timed:
            # Ignore single chunks and tokens entirely outside the displayed line.
            spans=[(int(a),int(d)) for a,d in re.findall(r"\((\d+),(\d+),0\)",timed)]
            active={max(a,start) for a,d in spans if min(a+d,end)>max(a,start)}
            if len(active)>=2:
                rows[index]=timed
    anchors=set(rows)
    recover_anchored(lines,windows,rows,guide)
    if boundaries is not None:
        recover_runs(lines,windows,rows,guide,anchors,boundaries)
    restore_repeats(lines,windows,rows,getattr(guide,"samples",None))
    reject_conflicting_phrases(lines,windows,rows,guide,exact)
    if boundaries:
        retained={windows[i][0] for i in rows}
        boundaries[:]=[pair for pair in boundaries if pair[0] in retained]
    return "\n".join(rows[i] for i in sorted(rows))


def detect_voice(audio):
    # Sample across the track. A negative VAD is not a permanent instrumental flag.
    import soundfile as sf
    import soxr
    from faster_whisper.vad import get_speech_timestamps
    with sf.SoundFile(audio) as source:
        if not 0<source.samplerate<=384000 or not 0<source.channels<=8:
            raise ValueError("Unsupported audio")
        n = source.samplerate * 8
        for position in {int(max(0,source.frames-n)*p) for p in (.2,.5,.8)}:
            source.seek(position)
            block=source.read(n,dtype="float32",always_2d=True)
            if len(block) and get_speech_timestamps(soxr.resample(block.mean(axis=1),source.samplerate,16000)):
                return True
    return False


def recognize(model,samples,language,windows):
    # A long instrumental intro can consume the entire language-detection
    # window. Keep independent vocal sections in song coordinates.
    timed=bool(windows)
    length=len(samples)//16
    sections=[]
    for start,end in windows or ():
        start,end=max(0,start),min(length,end)
        if end<=start:
            continue
        if sections and start-sections[-1][1]<8000:
            sections[-1][1]=max(sections[-1][1],end)
        else:
            sections.append([start,end])
    ranges=[(0,length)]
    if sections and sections[0][0]>=10000 and len(sections)<=16:
        # Retain boundary context, in half-second blocks.
        ranges=[(start//500*500,min(length,((end+749)//500)*500)) for start,end in sections]
    words=[]
    detected=language
    for begin,end in ranges:
        segments,info=model.transcribe(samples[begin*16:end*16],beam_size=2 if timed else 1,
                                      temperature=0.0,word_timestamps=True,
                                      language=language,vad_filter=not timed,
                                      condition_on_previous_text=False,
                                      hallucination_silence_threshold=2.5 if timed else None)
        offset=begin/1000
        for segment in segments:
            if segment.no_speech_prob>=.5 or not segment.words:
                continue
            detected=detected or info.language
            words.extend((w.word,w.start+offset,w.end+offset,w.probability) for w in segment.words)
    return words,detected


def guide_words(model,tokenizer,encode_window,length,text,start,end):
    """Preserve English word boundaries and retain short pick-ups before an LRC cue."""
    if start<0 or min(length,end)-start<600 or end-start>22000:
        return []
    english=tokenizer.language_code=="en"
    left=max(0,start-320) if english else start
    prompt=" "+text if english else text
    tokens=tokenizer.encode(prompt)
    if not 2<=len(tokens)<=192:
        return []
    encoded,frames=encode_window(left,end)
    result=model.find_alignment(tokenizer,[tokens],encoded,frames)[0]
    if "".join(p["word"] for p in result)!=prompt:
        return []
    parts=[]
    trim=int(english)
    for p in result:
        word=p["word"][trim:]
        trim=0
        if word:
            parts.append((word,max(0,round(p["start"]*1000)+left-start),
                          max(0,round(p["end"]*1000)+left-start),float(p["probability"])))
    return parts


def transcribe(audio, language=None, windows=None):
    # Resolve only a complete local snapshot. Never download weights during playback.
    import os
    from faster_whisper import WhisperModel
    cache = Path(os.environ.get("HF_HOME", Path.home()/".cache"/"huggingface"))
    snapshots = cache/"hub"/"models--Systran--faster-whisper-tiny"/"snapshots"
    folder = next(p for p in snapshots.iterdir() if all((p/n).is_file()
                  for n in ("model.bin","config.json","tokenizer.json","vocabulary.txt")))
    model = WhisperModel(str(folder), device="cpu", compute_type="int8", cpu_threads=2,
                         local_files_only=True)
    import soundfile as sf
    import soxr
    with sf.SoundFile(audio) as source:
        if not 0 < source.frames <= 600*source.samplerate or source.channels > 8 or source.samplerate>384000:
            raise ValueError("Unsupported audio")
        import numpy as np
        samples = np.concatenate([soxr.resample(block.mean(axis=1),source.samplerate,16000)
                                  for block in source.blocks(blocksize=source.samplerate*10,
                                                             always_2d=True,dtype="float32")])
    # Speech-only VAD may discard an entire vocal track. For timestamped lyrics,
    # use the supplied windows, and require agreement with an unprompted pass.
    words,detected=recognize(model,samples,language,windows)
    if not windows or not words:
        return words,None

    from faster_whisper.tokenizer import Tokenizer
    from faster_whisper.audio import pad_or_trim
    tokenizer=Tokenizer(model.hf_tokenizer,model.model.is_multilingual,
                        task="transcribe",language=detected)

    @lru_cache(maxsize=12)
    def encode_window(start,end):
        clip=samples[start*16:end*16]
        features=pad_or_trim(model.feature_extractor(clip))
        return model.encode(features),len(clip)//160

    @lru_cache(maxsize=512)
    def guide(text,start,end):
        return guide_words(model,tokenizer,encode_window,len(samples)//16,text,start,end)
    guide.samples=samples
    return words,guide


def alignment_path(root,audio,lines,windows):
    # The digest binds a result to the exact audio and lyric revision. Offsets are
    # applied by the host, not baked into local timings. Bump for model changes.
    if root is None or not windows or not audio.is_absolute():
        return None
    try:
        if not audio.is_file() or audio.stat().st_size>256*1024*1024:
            return None
        with audio.open("rb") as stream:
            digest=hashlib.file_digest(stream,"sha256")
        digest.update(json.dumps(["tiny-int8-v9",lines,windows],ensure_ascii=False).encode())
        return root/"lyric-cache-v1"/"alignment"/(digest.hexdigest()+".json")
    except OSError:
        return None


def alignment_hash(text,boundaries):
    data=json.dumps([text,boundaries],ensure_ascii=False).encode()
    return hashlib.sha256(data).hexdigest()


def cached_alignment(path):
    if path is not None:
        try:
            with path.open("rb") as stream:
                data=stream.read(LIMIT+1)
            if len(data)<=LIMIT:
                row=json.loads(data)
                if isinstance(row,dict) and isinstance(row.get("lyrics"),str) and row["lyrics"]:
                    text=row["lyrics"]
                    boundaries=row.get("boundaries",[])
                    if isinstance(boundaries,list) and row.get("hash")==alignment_hash(text,boundaries):
                        return text,boundaries
        except (OSError,ValueError,RecursionError):
            pass
    return ""


def remember_alignment(path,text,boundaries):
    if path is None or not text:
        return
    from analyzer.lyric_sources import save
    data=json.dumps(dict(lyrics=text,boundaries=boundaries,hash=alignment_hash(text,boundaries)),ensure_ascii=False).encode()
    if len(data)<=LIMIT:
        try:
            save(path,data)
        except OSError:
            pass  # A read-only profile must not discard completed work.


def execute(req,root=None):
    audio = Path(req['audio']) if req.get('audio') else None
    if req.get("qq_file"):
        path=Path(req["qq_file"])
        kind=path.suffix.lower()[1:]
        if kind not in ("qrc","qrcjson") or not path.is_absolute() or path.is_symlink():
            return {}
        try:
            with path.open("rb") as stream:
                data=stream.read(LIMIT+1)
            if len(data)<=LIMIT:
                return dict(lyrics=convert(data,kind),source="qq_qrc")
        except (ValueError,OSError,zlib.error,RecursionError):
            pass
        return {}
    if audio and not req.get("ai") and audio.is_absolute() and audio.suffix:
        for ext in ('krc','qrc','qrcjson'):
            path=audio.with_suffix('.'+ext)
            try:
                if not path.is_file() or path.is_symlink() or path.stat().st_size>LIMIT:
                    continue
                with path.open('rb') as f:
                    raw=f.read(LIMIT+1)
                if len(raw)<=LIMIT:
                    text=convert(raw,ext)
                    if text:
                        return dict(lyrics=text,source='sidecar_'+ext)
            except (ValueError,OSError,zlib.error,RecursionError):
                continue
    result={}
    if req.get("ai") and audio:
        try:
            if not req.get("lines"):
                return dict(status="voice" if detect_voice(audio) else "no_voice")
            lines=req["lines"]
            windows=req.get("windows")
            path=alignment_path(root,audio,lines,windows)
            cached=cached_alignment(path)
            if cached:
                return dict(lyrics=cached[0],boundaries=cached[1],source="local_ai",voice=True,cached=True)
            # Kana and Hangul disambiguate songs with long instrumental intros.
            script="".join(lines) if windows else ""
            language=None
            for code,pattern in (("ja",r"[ぁ-ヿ]"),("ko",r"[가-힣]"),("zh",r"[一-鿿]")):
                if len(re.findall(pattern,script))>=8:
                    language=code
                    break
            words,guide=transcribe(audio,language,windows)
            boundaries=[]
            text=align_timed(lines,windows,words,guide,boundaries) if windows else align(lines,words)
            remember_alignment(path,text,boundaries)
            return dict(lyrics=text,boundaries=boundaries,source="local_ai",voice=bool(words))
        except Exception:
            return dict(status="model_unavailable")
    fields=[req.get(k,'').strip() for k in ('title','artist')]
    if req.get("online") and req.get("duration",0)>0 and all(
            0<len(s)<=256 and not re.search(r'[/\\:\x00-\x1f]',s) for s in fields):
        try:
            result=select(req,search(*fields))
        except Exception:
            pass
    return result
