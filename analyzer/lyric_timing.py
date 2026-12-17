"""Read finer, measured boundaries without rewriting the provider cache."""
from collections import defaultdict, namedtuple
import re

_YRC = re.compile(r"\((\d{1,9}),(\d{1,9}),(\d{1,4})\)")
_LRC = re.compile(r"<(\d{1,4}:\d{2}\.\d{1,3})>")
_GROUP = re.compile(r"[\u3041-\u3096\u30a1-\u30fa\u3400-\u9fff\uac00-\ud7a3]{2,6}")
Segment = namedtuple("Segment", "offset text start end raw_start raw_end flags")


def segments(line, millis):
    """Only count well-formed spans, never derive a duration from the length of text."""
    if len(line)>16384:
        return []
    yrc = bool(re.match(r"^\[\d{1,9},\d{1,9}\]\(",line))
    if not yrc and not re.match(r"^\[\d{1,4}:\d{2}\.\d{1,3}\]<",line):
        return []
    tags = list((_YRC if yrc else _LRC).finditer(line))
    out = []
    offset = 0
    for n,tag in enumerate(tags):
        nxt = tags[n+1] if n+1<len(tags) else None
        limit = nxt.start() if nxt else len(line)
        piece = line[tag.end():limit]
        if not piece:
            continue
        if yrc:
            start = int(tag[1])
            end = start+int(tag[2])
        elif nxt:
            start, end = millis(tag[1]), millis(nxt[1])
        else:
            return []
        if (out and start<out[-1].end) or end<start:
            return []
        out.append(Segment(offset,piece,start,end,tag.start(),limit,tag[3] if yrc else None))
        offset += len(piece)
    return out


def measured_cuts(target, other):
    # A peer must spell the exact same line, with one adjacent span per
    # glyph. Correct only a small constant lead/lag, never stretch a word.
    subset = [w for w in other if target.offset<=w.offset<target.offset+len(target.text)]
    if len(subset)!=len(target.text) or "".join(w.text for w in subset)!=target.text:
        return ()
    delta = target.start-subset[0].start
    if abs(delta)>350 or abs(subset[-1].end+delta-target.end)>80:
        return ()
    if any(abs(a.end-b.start)>50 for a,b in zip(subset,subset[1:])):
        return ()
    cuts = tuple(w.start+delta for w in subset[1:])
    points = (target.start,*cuts,target.end)
    if any(e-s<40 for s,e in zip(points,points[1:])) or any(w.end-w.start<40 for w in subset):
        return ()
    return cuts


def split_tag(target, cuts):
    points = (target.start,*cuts,target.end)
    return "".join(f"({s},{e-s},{target.flags}){c}" for c,s,e in zip(target.text,points,points[1:]))


def combine(text, peers, millis):
    """Return a display copy and the providers that supplied extra onsets."""
    index = defaultdict(list)
    for provider,raw in peers:
        for line in raw.splitlines()[:512]:
            row = segments(line,millis)
            if row:
                index["".join(w.text for w in row)].append((provider,row))
    if not index:
        return text,[]
    result = text.splitlines(keepends=True)
    used = set()
    for n,line in enumerate(result[:512]):
        if "](" not in line or not _GROUP.search(line):
            continue
        row = segments(line.rstrip("\r\n"),millis)
        options = index.get("".join(w.text for w in row),())
        for word in reversed(row):
            if word.flags is None or not _GROUP.fullmatch(word.text):
                continue
            choices = [(source,cuts) for source,other in options
                       if abs(other[0].start-row[0].start)<=350 and (cuts:=measured_cuts(word,other))]
            if not choices:
                continue
            provider,cuts = choices[0]
            if any(abs(a-b)>60 for _,other in choices[1:] for a,b in zip(cuts,other)):
                continue
            result[n] = result[n][:word.raw_start]+split_tag(word,cuts)+result[n][word.raw_end:]
            used.add(provider)
    return "".join(result),sorted(used)
