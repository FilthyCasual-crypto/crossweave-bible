#!/usr/bin/env python3
"""Data-integrity and source-hygiene checks. Cheap; run before every commit."""
import json, os, sys, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP = os.path.join(ROOT, 'app')
fails = []


def check(cond, msg):
    if not cond:
        fails.append(msg)
    return cond


# Expectations live in data-baseline.json, NOT in index.json: the build writes index.json
# itself, so checking the data against it can never catch upstream drift.
BASE = json.load(open(os.path.join(ROOT, 'data-baseline.json')))
T = BASE['totals']
REBASE = "If upstream changed, re-baseline deliberately (see CLAUDE.md), do not edit this number to match."

idx = json.load(open(os.path.join(APP, 'data/index.json')))
books = idx['books']

check(len(books) == T['books'], f"expected {T['books']} books, found {len(books)}")
check(idx['totalVerses'] == T['verses'], f"versification changed: {idx['totalVerses']} != {T['verses']}")
check(len(idx['trans']) == T['translations'],
      f"{len(idx['trans'])} translations, baseline expects {T['translations']}")
check(sum(idx['linked']) == T['linked_verses'],
      f"{sum(idx['linked'])} verses carry cross-references, baseline expects {T['linked_verses']}. " + REBASE)

# book offsets must be contiguous and sum to the total
run = 0
for i, b in enumerate(books):
    check(b['s'] == run, f"book {i} ({b['n']}) start offset {b['s']} != {run}")
    run += sum(b['c'])
check(run == idx['totalVerses'], f"chapter lengths sum to {run}, not {idx['totalVerses']}")

# every translation complete, and every book the right shape
for tr in idx['trans']:
    for bi, b in enumerate(books):
        p = os.path.join(APP, 'data', tr['id'], f'{bi}.json')
        if not check(os.path.exists(p), f"{tr['id']}: missing book {bi}"):
            continue
        t = json.load(open(p))
        if not check(len(t) == len(b['c']), f"{tr['id']} {b['n']}: {len(t)} chapters, expected {len(b['c'])}"):
            continue
        for ci, n in enumerate(b['c']):
            check(len(t[ci]) == n, f"{tr['id']} {b['n']} {ci+1}: {len(t[ci])} verses, expected {n}")

# cross-reference graph: present, in range, well-formed
edges = 0
for bi, b in enumerate(books):
    p = os.path.join(APP, 'data/x', f'{bi}.json')
    if not check(os.path.exists(p), f"missing cross-references for book {bi}"):
        continue
    x = json.load(open(p))
    n = sum(b['c'])
    for off, lst in x.items():
        check(0 <= int(off) < n, f"book {bi}: offset {off} outside book")
        for e in lst:
            check(len(e) == 3, f"book {bi} offset {off}: malformed edge {e}")
            check(0 <= e[0] < idx['totalVerses'], f"book {bi} offset {off}: target {e[0]} out of range")
            edges += 1
check(edges == T['edges'],
      f"counted {edges} cross-references, baseline expects {T['edges']}. " + REBASE)
# a different failure from drift: a partial build leaves index.json describing other data
check(edges == idx['totalEdges'], f"index.json disagrees with the data it describes: "
                                  f"counted {edges} edges, index.json claims {idx['totalEdges']}")

arcs = json.load(open(os.path.join(APP, 'data/arcs.json')))
check(len(arcs['a']) == T['chapter_links'],
      f"{len(arcs['a'])} chapter links, baseline expects {T['chapter_links']}. " + REBASE)

# geo layer
for f in ('arcs.json', 'geo/base.json', 'geo/places.json', 'geo/kingdoms.json', 'geo/journeys.json'):
    check(os.path.exists(os.path.join(APP, 'data', f)), f"missing data/{f}")

places = json.load(open(os.path.join(APP, 'data/geo/places.json')))['places']
check(len(places) == T['places'], f"{len(places)} places, baseline expects {T['places']}. " + REBASE)
for pid, pl in places.items():
    check(isinstance(pl.get('c'), list) and len(pl['c']) == 2, f"place {pid} has no coordinate pair")
    # these were once patched into the JSON instead of emitted by geo.py, so a rebuild
    # silently dropped them and took the gazetteer sort and map thinning with them
    check(isinstance(pl.get('v'), int), f"place {pid} ({pl.get('n')}) has no verse count")
    check(pl.get('id') == pid, f"place {pid} id field does not match its key")
    check(pl.get('forms'), f"place {pid} ({pl.get('n')}) has no surface forms")

kings = json.load(open(os.path.join(APP, 'data/geo/kingdoms.json')))
check(len(kings) == T['kingdoms'],
      f"{len(kings)} kingdom extents, baseline expects {T['kingdoms']}; Moab was once lost this way")
for k in kings:
    check(k.get('n') and k.get('p'), f"kingdom {k.get('id')} missing name or period")
    check(len(k.get('poly') or []) >= 4, f"kingdom {k.get('id')} polygon too small")

# journey stops must point at real places
jr = json.load(open(os.path.join(APP, 'data/geo/journeys.json')))
check(len(jr) == T['journeys'], f"{len(jr)} journeys, baseline expects {T['journeys']}")
_bk = {b['n']: i for i, b in enumerate(books)}
def _ref_key(r):
    name, cv = r.rsplit(' ', 1); ch, v = cv.split(':')
    return (_bk[name], int(ch), int(v))
for j in jr:
    for w in j['w']:
        check(w['p'] in places, f"journey {j['id']}: stop {w['p']} not in gazetteer")
    # stops resolve by walking forward through the passage; a verse that goes backwards means
    # a return visit got its first-mention verse (or the wrong same-named place) again
    keys = [_ref_key(w['r']) for w in j['w']]
    for k in range(1, len(keys)):
        check(keys[k] >= keys[k-1], f"journey {j['id']}: stop {k+1} {j['w'][k]['n']} "
                                    f"({j['w'][k]['r']}) comes before stop {k} ({j['w'][k-1]['r']})")

# span files cover every translation and book
for tr in idx['trans']:
    for bi in range(66):
        check(os.path.exists(os.path.join(APP, 'data/geo', f"{tr['id']}-{bi}.json")),
              f"missing place spans for {tr['id']} book {bi}")

# full-text search index: present for every translation, and not stale. Rebuilding it in
# memory and comparing is the only check that catches "text rebuilt, search.py not re-run",
# which would otherwise ship results that point at the wrong verses with no error anywhere.
sys.path.insert(0, os.path.join(os.path.dirname(APP), 'build'))
import search as _search
_mp = os.path.join(APP, 'data/s/meta.json')
if check(os.path.exists(_mp), "missing data/s/meta.json - run build/search.py"):
    _meta = json.load(open(_mp))
    check(_meta['stop'] == _search.STOP, "data/s/meta.json stoplist differs from build/search.py - rebuild")
    for tr in idx['trans']:
        t = tr['id']
        _d = os.path.join(APP, 'data/s', t)
        if not check(os.path.isdir(_d) and t in _meta['shards'], f"search: no index for {t} - run build/search.py"):
            continue
        _want = _search.shards_of(_search.index(t)[0])
        _have = sorted(f[:-5] for f in os.listdir(_d) if f.endswith('.json'))
        check(_have == sorted(_want) == _meta['shards'][t],
              f"search {t}: shard files, meta.json and a fresh build disagree on the shard list - rebuild")
        _stale = [k for k in _want if k in _have and
                  open(os.path.join(_d, k + '.json'), encoding='ascii').read() != _search.body(_want[k])]
        check(not _stale, f"search {t}: {len(_stale)} shards are stale against the text "
                          f"(e.g. {_stale[:3]}) - run build/search.py")

# threads: not stale, and the verses the thread exists for are in it while the look-alikes
# (fear of a person, "fear other gods") are not. Membership is by phrase + a reviewed list, so
# a careless regex edit moves it silently.
import threads as _threads
_tp = os.path.join(APP, 'data/threads.json')
if check(os.path.exists(_tp), "missing data/threads.json - run build/threads.py"):
    _tbody = open(_tp, encoding='ascii').read()
    check(_tbody == _threads.build(), "data/threads.json is stale against the text or graph - run build/threads.py")
    _fg = next(t for t in json.loads(_tbody)['threads'] if t['id'] == 'fear-god')
    def _g(r):
        b, c, v = _ref_key(r)
        return books[b]['s'] + sum(books[b]['c'][:c-1]) + v - 1
    _have_th = set(_fg['v'])
    for r in ('Ecclesiastes 12:13', 'Proverbs 1:7', 'Psalms 111:10', 'Job 28:28', 'Deuteronomy 10:12',
              'Luke 12:5', 'Acts 10:2', 'Romans 3:18', '1 Peter 2:17', 'Revelation 14:7'):
        check(_g(r) in _have_th, f"fear-god thread lost {r}")
    for r in ('Numbers 21:34', 'Joshua 4:14', '1 Chronicles 14:17', '2 Kings 17:35', 'Matthew 14:5'):
        check(_g(r) not in _have_th, f"fear-god thread wrongly includes {r}")
    check(_fg['v'] == sorted(set(_fg['v'])), "fear-god thread is not in canon order")
    check(all(a in _have_th and b in _have_th and a < b for a, b, w in _fg['e']),
          "fear-god link joins a verse outside the thread")

# names layer (KJV names & lineage)
_np = os.path.join(APP, 'data/names.json')
names_list = []
if check(os.path.exists(_np), "missing data/names.json - run build/names.py"):
    names_list = json.load(open(_np))['p']
    check(len(names_list) > 3000, f"expected >3000 names, found {len(names_list)}")
    for ni, nm in enumerate(names_list):
        check(bool(nm.get('n')), f"name {ni} missing display name")
        check(isinstance(nm.get('v'), list) and len(nm['v']) > 0, f"name {ni} ({nm.get('n')}) has no verse refs")
        for gv in nm.get('v', []):
            check(0 <= gv < idx['totalVerses'], f"name {ni} ({nm.get('n')}): verse {gv} out of range")
        for rk in ('fa', 'mo'):
            rv = nm.get(rk)
            if rv is not None:
                ri = rv[0] if isinstance(rv, list) else rv
                check(0 <= ri < len(names_list), f"name {ni}: {rk} index {ri} out of range")
        for rk in ('sp', 'sb', 'ch'):
            for ri in nm.get(rk, []):
                check(0 <= ri < len(names_list), f"name {ni}: {rk} index {ri} out of range")


# King David chronology
david_path = os.path.join(APP, 'data', 'david.json')
check(os.path.exists(david_path), 'missing data/david.json')
david_events = 0
if os.path.exists(david_path):
    dv = json.load(open(david_path, encoding='utf-8'))
    check(isinstance(dv.get('eras'), list) and len(dv['eras']) >= 5, 'david.json missing eras')
    for era in dv.get('eras', []):
        for ev in era.get('events', []):
            david_events += 1
            check(ev.get('refs'), f"david.json event {ev.get('id')} has no refs")
            for r in ev.get('refs', []):
                bi, ch, vs, ve = r['b'], r['c'], r['v'], r['e']
                check(0 <= bi < len(books), f"david.json bad book {bi} in {ev.get('id')}")
                if 0 <= bi < len(books):
                    ch_counts = books[bi]['c']
                    check(1 <= ch <= len(ch_counts), f"david.json bad chapter {r.get('l')}")
                    if 1 <= ch <= len(ch_counts):
                        clen = ch_counts[ch - 1]
                        check(1 <= vs <= ve <= clen, f"david.json bad verse range {r.get('l')} (max {clen})")
            for pid in ev.get('p', []):
                check(pid in places, f"david.json unknown place {pid} in {ev.get('id')}")


# King David 3D lineage
dvl_path = os.path.join(APP, 'data', 'david-lineage.json')
check(os.path.exists(dvl_path), 'missing data/david-lineage.json')
dvl_people = 0
if os.path.exists(dvl_path):
    dvl = json.load(open(dvl_path, encoding='utf-8'))
    plist = dvl.get('people', [])
    dvl_people = len(plist)
    check(dvl_people >= 100, f'david-lineage.json too small: {dvl_people}')
    by_id = {}
    for p in plist:
        pid = p.get('id')
        check(pid and pid not in by_id, f'david-lineage.json duplicate/empty id {pid}')
        by_id[pid] = p
    check(dvl.get('root') in by_id, 'david-lineage.json root missing')
    for p in plist:
        for par in p.get('p', []):
            check(par in by_id, f"david-lineage.json missing parent {par} on {p['id']}")
        for sp in p.get('sp', []):
            check(sp in by_id, f"david-lineage.json missing spouse {sp} on {p['id']}")
        check(p.get('refs'), f"david-lineage.json person {p['id']} has no refs")
        for r in p.get('refs', []):
            bi, ch, vs, ve = r['b'], r['c'], r['v'], r['e']
            check(0 <= bi < len(books), f"david-lineage.json bad book {bi} on {p['id']}")
            if 0 <= bi < len(books):
                ch_counts = books[bi]['c']
                check(1 <= ch <= len(ch_counts), f"david-lineage.json bad chapter {r.get('l')}")
                if 1 <= ch <= len(ch_counts):
                    clen = ch_counts[ch - 1]
                    check(1 <= vs <= ve <= clen, f"david-lineage.json bad verse range {r.get('l')}")
        if 'ni' in p:
            check(0 <= p['ni'] < len(names_list), f"david-lineage.json bad names index {p['ni']} on {p['id']}")
    # Cycle detection (3-color DFS)
    col = {}
    def _has_cycle(uid):
        c = col.get(uid, 0)
        if c == 1:
            return True
        if c == 2:
            return False
        col[uid] = 1
        for par in by_id[uid].get('p', []):
            if par in by_id and _has_cycle(par):
                return True
        col[uid] = 2
        return False
    for pid in by_id:
        check(not _has_cycle(pid), f'david-lineage.json cycle detected at {pid}')

# the ASCII rule - see CLAUDE.md invariant 2
html = open(os.path.join(APP, 'index.html'), encoding='utf-8').read()
bad = sorted({c for c in html if ord(c) > 127})
check(not bad, f"index.html must stay pure ASCII; found {bad!r} "
               "(use HTML entities in markup, \\uXXXX escapes in script)")

# INVARIANT 4 (CLAUDE.md): a hand-drawn kingdom extent must never render solid. An empty
# dash array on the "containing polity" branch is exactly how that regressed once
# (setLineDash(here?[]:[4,5])). This is a tripwire for a careless edit, not a proof: it flags
# any ternary that yields an empty array, in either branch, whether passed to setLineDash
# directly or through a variable. A determined rewrite gets past any grep; the real guard is
# the comment at the call site plus review. The file has no legitimate `cond ? [] : x`, so a
# hit here means look, not necessarily wrong - if it is legitimate, say why in a comment and
# narrow this pattern rather than deleting it.
_dense = re.sub(r'\s+', '', html)
_solid = re.findall(r'.{0,40}(?:\?\[\]:|\?[^;:?]*:\[\][);,])', _dense)
check(not _solid,
      f"invariant 4: a ternary yields an empty dash array, which draws an approximate kingdom "
      f"solid - solid is reserved for openBible sourced boundaries: {_solid}")

# a literal \uXXXX escape inside markup renders as text, not a character
head = html.split('<script>')[0]
stray = re.findall(r'\\u[0-9A-Fa-f]{4}', head)
check(not stray, f"literal {stray} in markup - use an HTML entity there, not a JS escape")

if fails:
    print(f"FAIL ({len(fails)})")
    for f in fails[:40]:
        print('  -', f)
    if len(fails) > 40:
        print(f'  ... and {len(fails)-40} more')
    sys.exit(1)

print(f"ok  {len(books)} books  {idx['totalVerses']:,} verses  {edges:,} cross-references  "
      f"{len(places):,} places  {len(names_list):,} names  {len(jr)} journeys  {david_events} david events  {dvl_people} lineage people  {len(idx['trans'])} translations  ASCII clean")
