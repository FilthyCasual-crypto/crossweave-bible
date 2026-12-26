#!/usr/bin/env python3
"""Thematic threads: verses joined by what they say, on top of the openBible graph.

Output: app/data/threads.json. A thread is a list of global verse indices, so it is
translation-independent like the graph itself (CLAUDE.md invariant 3), plus the edges of the
openBible graph that run between two of its verses.

Membership is decided here, at build time, never by regex in the browser (same reasoning as
invariant 5). A verse joins "Fear God" one of two ways:

  1. PHRASE - it names God as the object of fear ("fear God", "the fear of the LORD", "fearing
     Jehovah", "God-fearing") in the BSB or the KJV, or in at least two translations. One
     paraphrase alone is not enough: the BBE renders "godliness" and "devout" as "the fear of
     God" throughout, and those verses do not say it anywhere else.
  2. REVIEWED - a person read it. "Those who fear Him" needs its antecedent, and "do not fear
     him" is usually Og or the king of Babylon, so pronoun forms are never matched
     automatically. Add to REVIEWED only after reading the verse in context.

EXCLUDED removes a phrase match that a reader would not count.
"""
import bisect, json, os, re, sys

_ROOT = os.environ.get('CW_ROOT') or os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(_ROOT, 'app', 'data')

_DIVINE = r"(?:God|GOD|LORD|Lord|Almighty|Most High|Holy One|Jehovah|Yahweh|Christ)"
# \s* before the name because the Darby source runs words together ("yourGod", "thatGod").
# The name is case-sensitive on purpose: "fear the gods" (2 Kings 17:35) must not match.
PHRASE = re.compile(
    r"\b[Ff]ear(?:s|ed|ing|eth|est|edst)?\s+"
    r"(?:ye\s+|you\s+)?(?:not\s+)?(?:before\s+|of\s+|for\s+|toward\s+)?"
    r"(?:the\s+name\s+of\s+|the\s+word\s+of\s+)?"
    r"(?:the\s+|thy\s+|your\s+|our\s+|their\s+|his\s+)?(?:Lord\s+)?\s*" + _DIVINE + r"\b"
    r"|\bGod-fear(?:ing|ers?)\b"
)

REVIEWED = """
Exodus 20:20; Deuteronomy 4:10; Deuteronomy 5:29; Deuteronomy 8:6; Deuteronomy 13:4;
Deuteronomy 28:58; 1 Kings 8:40; 1 Kings 8:43; 1 Chronicles 16:25; 1 Chronicles 16:30;
2 Chronicles 6:31; 2 Chronicles 6:33; Nehemiah 1:11; Job 9:35; Job 23:15; Job 37:24;
Psalms 2:11; Psalms 5:7; Psalms 22:25; Psalms 25:14; Psalms 31:19; Psalms 33:18; Psalms 34:7;
Psalms 60:4; Psalms 61:5; Psalms 67:7; Psalms 76:7; Psalms 85:9; Psalms 86:11; Psalms 89:7;
Psalms 90:11; Psalms 96:4; Psalms 96:9; Psalms 103:11; Psalms 103:13; Psalms 103:17;
Psalms 111:5; Psalms 119:38; Psalms 119:63; Psalms 119:74; Psalms 119:79; Psalms 119:120;
Psalms 130:4; Psalms 145:19; Psalms 147:11; Ecclesiastes 3:14; Isaiah 8:13; Isaiah 25:3;
Isaiah 29:13; Isaiah 57:11; Isaiah 59:19; Isaiah 63:17; Jeremiah 2:19; Jeremiah 5:22;
Jeremiah 10:7; Jeremiah 32:39; Jeremiah 32:40; Micah 6:9; Zephaniah 3:7; Malachi 1:6;
Malachi 2:5; Malachi 3:5; Malachi 4:2; Matthew 10:28; Luke 1:50; Luke 12:5; Acts 10:35;
Hebrews 12:28; 1 Peter 1:17; Revelation 11:18; Revelation 15:4; Revelation 19:5
"""

EXCLUDED = """
"""

THREADS = [{
    'id': 'fear-god',
    'n': 'Fear God',
    'd': 'Verses that command, describe, promise or warn about the fear of God.',
    'q': 'fear of god fear of the lord fear the lord god-fearing',
}]


def _refs(blob, bk):
    out = []
    for r in re.split(r'\s*;\s*', blob.strip()):
        if not r:
            continue
        name, cv = r.rsplit(' ', 1)
        ch, v = cv.split(':')
        out.append((bk[name], int(ch), int(v)))
    return out


def build():
    """Return the exact text of threads.json. verify.py compares it against the file."""
    idx = json.load(open(os.path.join(DATA, 'index.json')))
    books = idx['books']
    bk = {b['n']: i for i, b in enumerate(books)}

    def g_of(b, c, v):
        if not (1 <= c <= len(books[b]['c']) and 1 <= v <= books[b]['c'][c - 1]):
            sys.exit(f"threads.py: {books[b]['n']} {c}:{v} does not exist")
        return books[b]['s'] + sum(books[b]['c'][:c - 1]) + v - 1

    count = {}   # g -> set of translations whose text matches
    for tr in idx['trans']:
        for bi, b in enumerate(books):
            text = json.load(open(os.path.join(DATA, tr['id'], f'{bi}.json')))
            g = b['s']
            for chapter in text:
                for verse in chapter:
                    if PHRASE.search(verse):
                        count.setdefault(g, set()).add(tr['id'])
                    g += 1

    members = {g for g, t in count.items() if len(t) >= 2 or t & {'bsb', 'kjv'}}
    members |= {g_of(*r) for r in _refs(REVIEWED, bk)}
    members -= {g_of(*r) for r in _refs(EXCLUDED, bk)}
    verses = sorted(members)

    # edges of the existing graph that run between two members, undirected, strongest vote kept
    links = {}
    for bi, b in enumerate(books):
        x = json.load(open(os.path.join(DATA, 'x', f'{bi}.json')))
        for off, lst in x.items():
            src = b['s'] + int(off)
            if src not in members:
                continue
            for t, span, w in lst:
                for k in range(bisect.bisect_left(verses, t), bisect.bisect_right(verses, t + span)):
                    other = verses[k]
                    if other == src:
                        continue
                    key = (min(src, other), max(src, other))
                    links[key] = max(links.get(key, w), w)

    out = []
    for th in THREADS:
        out.append(dict(th, v=verses, e=[[a, b_, w] for (a, b_), w in sorted(links.items())]))
    return json.dumps({'threads': out}, separators=(',', ':'), ensure_ascii=True, sort_keys=True)


if __name__ == '__main__':
    body = build()
    with open(os.path.join(DATA, 'threads.json'), 'w', encoding='ascii') as f:
        f.write(body)
    d = json.loads(body)['threads'][0]
    print(f"threads.json: {d['n']}: {len(d['v'])} verses, {len(d['e'])} links, {len(body)/1000:.1f} KB")
