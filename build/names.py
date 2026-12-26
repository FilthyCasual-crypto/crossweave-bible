import json, os, re, collections

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'sources')
OUT = os.path.join(ROOT, 'app')

IDX = json.load(open(os.path.join(OUT, 'data/index.json')))
BOOKS = IDX['books']

# TIPNR 3-letter book codes in canonical order (matches index.json 0..65)
TIPNR_BOOKS = [
    'Gen','Exo','Lev','Num','Deu','Jos','Jdg','Rut','1Sa','2Sa','1Ki','2Ki','1Ch','2Ch',
    'Ezr','Neh','Est','Job','Psa','Pro','Ecc','Sng','Isa','Jer','Lam','Ezk','Dan','Hos',
    'Jol','Amo','Oba','Jon','Mic','Nam','Hab','Zep','Hag','Zec','Mal','Mat','Mrk','Luk',
    'Jhn','Act','Rom','1Co','2Co','Gal','Eph','Php','Col','1Th','2Th','1Ti','2Ti','Tit',
    'Phm','Heb','Jas','1Pe','2Pe','1Jn','2Jn','3Jn','Jud','Rev'
]
BMAP = {c: i for i, c in enumerate(TIPNR_BOOKS)}

def gidx(b, ch, v):
    if v == 0:
        v = 1  # Psalm superscriptions (Psa.3.0) map to verse 1 in KJV
    s = BOOKS[b]['s']
    for i in range(ch - 1):
        s += BOOKS[b]['c'][i]
    return s + v - 1

REF_RX = re.compile(r'(?<!LXX\s)\b([1-3]?[A-Za-z]{2,3})\.(\d+)\.(\d+)')
REL_MARK_RX = re.compile(r'\(([?adf]+)\)')
TAG_RX = re.compile(r'<[^>]+>')

def clean_surface_names(raw_str):
    """Split comma-separated KJV variants and strip TIPNR markup (/ : ())."""
    out = []
    for part in raw_str.split(','):
        s = part.strip()
        if not s:
            continue
        # Handle "Queen( of Sheba)" -> "Queen of Sheba", "Asherah( poles)" -> "Asherah"
        if '( of ' in s:
            s = s.replace('( of ', ' of ').replace(')', '')
        else:
            s = re.sub(r'\s*\([^)]*\)', '', s)
        s = s.replace('/–', '-').replace('/-', '-').replace('/', '')
        s = s.replace('–', '-').rstrip(':').strip()
        s = re.sub(r'\s+', ' ', s)
        if s and s not in ('[ ]', '[]'):
            out.append(s)
    return out

def parse_kjv_names(tr_col):
    """Extract KJV surface name(s) from TIPNR's Translated name column.
    Returns (names_list, omitted_in_kjv).
    """
    tr = tr_col.strip()
    if not tr:
        return [], False
    if '=' not in tr:
        return clean_surface_names(tr), False

    parts = [p.strip() for p in tr.split(';') if p.strip()]
    kjv_names = []
    omitted = False
    esv_fallback = []
    has_kjv_tag = False

    for p in parts:
        if '=' not in p:
            esv_fallback.extend(clean_surface_names(p))
            continue
        name_part, tags_part = p.split('=', 1)
        name_part = name_part.strip()
        tags = {t.strip().upper() for t in re.split(r'[,\s]+', tags_part) if t.strip()}
        if 'KJV' in tags or ('TR' in tags and 'ESV' not in tags and 'NIV' not in tags):
            has_kjv_tag = True
            if name_part in ('[ ]', '[]', ''):
                omitted = True
            else:
                kjv_names.extend(clean_surface_names(name_part))
        elif 'ESV' in tags and name_part not in ('[ ]', '[]', ''):
            esv_fallback.extend(clean_surface_names(name_part))

    if has_kjv_tag:
        if kjv_names:
            return kjv_names, False
        return [], omitted
    return esv_fallback, False

def clean_rel_token(tok):
    """Parse a TIPNR lineage token like 'Zerah@Gen.38.30-Mat(a)' -> (uid, flags)."""
    tok = tok.strip()
    if not tok:
        return None, ''
    flags = ''.join(REL_MARK_RX.findall(tok))
    uid = REL_MARK_RX.sub('', tok).strip()
    if not uid or '@' not in uid:
        return None, flags
    return uid, flags

def parse_tipnr(path):
    lines = open(path, encoding='utf-8-sig').read().splitlines()
    records = []
    cur = []
    started = False
    for l in lines:
        if l.startswith('$========== '):
            if cur:
                records.append(cur)
            cur = [l]
            started = True
        elif started:
            # Stop collecting if we hit the trailing notes section at EOF
            if l.startswith('‖====') or l.startswith('NOTES'):
                if cur:
                    records.append(cur)
                cur = []
                started = False
                continue
            cur.append(l)
    if cur:
        records.append(cur)
    return records

TYPE_CODE = {
    'Male': 'm',
    'Female': 'f',
    'Group': 'g',
    'Supernatural': 's',
}

records = parse_tipnr(os.path.join(SRC, 'tipnr.txt'))

# First pass: collect raw entries keyed by UID
raw = {}
order = []

for rec in records:
    hdr = rec[0].split('\t')[0].strip()
    if len(rec) < 2:
        continue
    cols = rec[1].split('\t')
    uid_full = cols[0].strip()
    if '@' not in uid_full:
        continue
    uid = uid_full.split('=')[0].strip()
    rtype = cols[8].strip() if len(cols) > 8 else ''

    is_person = (hdr == '$========== PERSON(s)')
    is_super = (hdr == '$========== OTHER' and rtype == 'Supernatural')
    if not (is_person or is_super):
        continue

    tcode = TYPE_CODE.get(rtype, 'm' if is_person else 's')
    desc = cols[1].strip() if len(cols) > 1 else ''
    tribe = cols[6].strip() if (is_person and len(cols) > 6) else ''
    if tribe in ('>', '-', ''):
        tribe = ''

    # Lineage columns (only valid on PERSON(s) schema)
    fa_tok, mo_tok = None, None
    sib_toks, sp_toks, ch_toks = [], [], []
    if is_person:
        par = cols[2].strip() if len(cols) > 2 else ''
        if '+' in par:
            f_raw, m_raw = par.split('+', 1)
            fa_tok = clean_rel_token(f_raw)
            mo_tok = clean_rel_token(m_raw)
        elif par:
            fa_tok = clean_rel_token(par)
        for ci, dest in ((3, sib_toks), (4, sp_toks), (5, ch_toks)):
            val = cols[ci].strip() if len(cols) > ci else ''
            if not val:
                continue
            for item in val.split(','):
                u, fl = clean_rel_token(item)
                if u and 'f' not in fl:  # skip (f) founder-of-place links
                    dest.append((u, fl))

    # Brief summary from @Brief= or #Summary
    brief = ''
    summary = cols[7].strip().lstrip('#').strip() if len(cols) > 7 else ''
    summary = TAG_RX.sub('', summary).strip()

    # Sub-records: gather KJV names and verse indices
    primary_counts = collections.Counter()
    group_counts = collections.Counter()
    verses = set()

    for l in rec[2:]:
        if l.startswith('@Brief='):
            b = l.split('=', 1)[1].strip()
            if b:
                brief = TAG_RX.sub('', b).strip()
            continue
        if not l.startswith('–'):
            continue
        sc = l.split('\t')
        kind = sc[0].strip()
        if kind in ('– Total', '– LXX addition'):
            continue
        tr_col = sc[3] if len(sc) > 3 else ''
        refs_col = sc[4] if len(sc) > 4 else ''

        knames, omitted = parse_kjv_names(tr_col)
        if omitted:
            continue

        # Parse verse refs on this sub-record (skip LXX-prefixed refs)
        sub_verses = set()
        for chunk in refs_col.split(';'):
            chunk = chunk.strip()
            if not chunk or chunk.startswith('LXX'):
                continue
            for m in REF_RX.finditer(chunk):
                bk = BMAP.get(m.group(1))
                if bk is None:
                    continue
                ch_n, v_n = int(m.group(2)), int(m.group(3))
                if ch_n < 1 or ch_n > len(BOOKS[bk]['c']):
                    continue
                if v_n > BOOKS[bk]['c'][ch_n - 1]:
                    continue
                sub_verses.add(gidx(bk, ch_n, v_n))

        if not sub_verses:
            continue

        is_group_line = (kind == '– Group')
        # For individual people, don't mix gentilic group refs (e.g. "Christian", "Israelites")
        # into the person's personal verse list; keep them for Group entities.
        if is_group_line and tcode != 'g':
            for kn in knames:
                group_counts[kn] += len(sub_verses)
            continue

        verses.update(sub_verses)
        for kn in knames:
            # Prefer proper names (skip lowercase descriptive glosses like "his father")
            if kn and kn[0].isupper():
                primary_counts[kn] += len(sub_verses)

    if not verses:
        continue

    # Pick primary KJV display name
    fallback_name = uid.split('@')[0].replace('_', ' ')
    is_unnamed = fallback_name.startswith('Unnamed#')
    if primary_counts:
        ranked = [name for name, _ in primary_counts.most_common()]
        # Prefer first non-gentilic form for individual people (e.g. "Israel" over "Israelite")
        if tcode != 'g' and len(ranked) > 1 and ranked[0].endswith('ite'):
            for i_r, cand in enumerate(ranked):
                if not cand.endswith('ite'):
                    ranked.insert(0, ranked.pop(i_r))
                    break
        disp = ranked[0]
        seen_l = {disp.lower()}
        aka = []
        for x in ranked[1:]:
            if x.lower() not in seen_l:
                seen_l.add(x.lower())
                aka.append(x)
    else:
        disp = fallback_name
        aka = []

    raw[uid] = {
        'uid': uid,
        'n': disp,
        'a': aka,
        't': tcode,
        'd': desc,
        'tr': tribe,
        's': brief or summary,
        'fa': fa_tok,
        'mo': mo_tok,
        'sp': sp_toks,
        'sb': sib_toks,
        'ch': ch_toks,
        'v': sorted(verses),
        'unnamed': is_unnamed,
    }
    if not is_unnamed:
        order.append(uid)

# Collapse synthetic Unnamed#N ancestor chains so real ancestors stay linked directly
def resolve_parent(tok):
    if not tok or not tok[0]:
        return None
    u, fl = tok
    bridged = False
    seen = set()
    while u in raw and raw[u]['unnamed'] and u not in seen:
        seen.add(u)
        bridged = True
        nxt = raw[u]['fa']
        if not nxt or not nxt[0]:
            return None
        u = nxt[0]
    if u not in uid_to_idx:
        return None
    idx = uid_to_idx[u]
    if bridged or 'a' in fl:
        return [idx, 'a']
    return idx

# Sort entries by verse count descending, then name ascending
order.sort(key=lambda u: (-len(raw[u]['v']), raw[u]['n'].lower(), u))
uid_to_idx = {u: i for i, u in enumerate(order)}

def resolve_rel_list(toks):
    seen = set()
    out = []
    for u, fl in toks:
        if u in raw and raw[u]['unnamed']:
            # follow offspring chain through synthetic Unnamed#N nodes
            q = [u]
            vseen = set()
            while q:
                cur_u = q.pop(0)
                if cur_u in vseen: continue
                vseen.add(cur_u)
                if cur_u in uid_to_idx:
                    idx = uid_to_idx[cur_u]
                    if idx not in seen:
                        seen.add(idx); out.append(idx)
                elif cur_u in raw and raw[cur_u]['unnamed']:
                    for cu, _ in raw[cur_u]['ch']:
                        q.append(cu)
            continue
        idx = uid_to_idx.get(u)
        if idx is not None and idx not in seen:
            seen.add(idx)
            out.append(idx)
    return out

people = []
has_lineage = 0
for u in order:
    e = raw[u]
    rec = {
        'n': e['n'],
        't': e['t'],
        'v': e['v'],
    }
    if e['a']:
        rec['a'] = e['a']
    if e['d']:
        rec['d'] = e['d']
    if e['tr']:
        rec['tr'] = e['tr']
    if e['s']:
        rec['s'] = e['s']

    lin = False
    fa_val = resolve_parent(e['fa'])
    if fa_val is not None:
        rec['fa'] = fa_val
        lin = True
    mo_val = resolve_parent(e['mo'])
    if mo_val is not None:
        rec['mo'] = mo_val
        lin = True

    sp = resolve_rel_list(e['sp'])
    sb = resolve_rel_list(e['sb'])
    ch = resolve_rel_list(e['ch'])
    if sp:
        rec['sp'] = sp; lin = True
    if sb:
        rec['sb'] = sb; lin = True
    if ch:
        rec['ch'] = ch; lin = True

    if lin:
        has_lineage += 1
    people.append(rec)

out_path = os.path.join(OUT, 'data/names.json')
json.dump({'p': people}, open(out_path, 'w', encoding='utf-8'), separators=(',', ':'), ensure_ascii=False)
sz = os.path.getsize(out_path)
tcounts = collections.Counter(p['t'] for p in people)
print(f"names.json: {len(people):,} names  ({has_lineage:,} with lineage)  "
      f"types={dict(tcounts)}  refs={sum(len(p['v']) for p in people):,}  {sz/1024:.1f} KB")
