#!/usr/bin/env node
/**
 * Headless render check: visits every view, fails on any console or page error,
 * and asserts the things that have actually broken before.
 *
 *   node scripts/check.mjs            # fail on error
 *   node scripts/check.mjs --shots    # also write screenshots to .shots/
 *
 * Needs a server on :8000 (make serve) and `npm i -D playwright`.
 */
import { chromium } from 'playwright';
import { mkdirSync, readFileSync } from 'fs';

// expected figures come from the checked-in baseline, never from index.json (see CLAUDE.md)
const T = JSON.parse(readFileSync(new URL('../data-baseline.json', import.meta.url))).totals;
const fmt = n => n.toLocaleString('en-US');

const BASE = process.env.CW_BASE || 'http://localhost:8000/index.html';
const SHOTS = process.argv.includes('--shots');
if (SHOTS) mkdirSync('.shots', { recursive: true });

const problems = [];
const checks = [];
function assert(cond, msg) {
  checks.push({ ok: !!cond, msg });
  if (!cond) problems.push('assert: ' + msg);
}

// CW_CHROMIUM lets a CI image or sandbox point at a browser Playwright did not install
const exe = process.env.CW_CHROMIUM;
const browser = await chromium.launch(exe ? { executablePath: exe } : {});

async function page(opts = {}) {
  const p = await browser.newPage({ viewport: opts.vp || { width: 1440, height: 940 } });
  if (opts.dark) await p.emulateMedia({ colorScheme: 'dark' });
  p.on('pageerror', e => problems.push(`pageerror: ${e.message}`));
  p.on('console', m => {
    const t = m.text();
    // a missing favicon is not our problem
    if (m.type() === 'error' && !/favicon|404 \(File not found\)/i.test(t)) {
      problems.push(`console: ${t}`);
    }
  });
  p.on('requestfailed', r => {
    if (!/favicon/.test(r.url())) problems.push(`requestfailed: ${r.url()}`);
  });
  await p.goto(BASE, { waitUntil: 'networkidle' });
  await p.evaluate(() => { try { localStorage.clear(); } catch (e) {} });
  await p.goto(BASE, { waitUntil: 'networkidle' });
  await p.waitForTimeout(1500);
  return p;
}

// ---------- home ----------
{
  const p = await page();
  const figs = await p.$$eval('.fig b', e => e.map(x => x.textContent));
  assert(figs[0] === fmt(T.linked_verses), `home: verses-linked figure is "${figs[0]}", expected ${fmt(T.linked_verses)}`);
  assert(figs[1] === fmt(T.edges), `home: cross-reference figure is "${figs[1]}", expected ${fmt(T.edges)}`);
  assert(await p.isHidden('#trail'), 'home: the verse trail must not show outside the reader');
  if (SHOTS) await p.screenshot({ path: '.shots/home.png', fullPage: false });
  await p.close();
}

// ---------- reader ----------
{
  const p = await page();
  await p.click('.nav button[data-view="read"]');
  await p.waitForTimeout(1200);
  assert((await p.textContent('.ch-h')).trim().length > 0, 'reader: chapter heading is empty');
  const verses = await p.$$('.v');
  assert(verses.length === 31, `reader: Genesis 1 rendered ${verses.length} verses, expected 31`);

  // selecting a verse must populate the reference panel
  const linked = await p.$$('.v.lk');
  assert(linked.length > 0, 'reader: no verse carries cross-references');
  await linked[2].click();
  await p.waitForTimeout(900);
  const refs = await p.$$('.xr');
  assert(refs.length > 0, 'reader: selecting a verse produced no cross-references');
  const quote = await p.textContent('#rquote');
  assert(!/Ã|â€/.test(quote), `reader: mojibake in the verse quote - ${quote.slice(0, 40)}`);

  // place links must exist somewhere with dense geography
  await p.click('.bk[data-b="0"]');
  await p.waitForTimeout(300);
  await p.click('.cp[data-b="0"][data-c="10"]');
  await p.waitForTimeout(1300);
  const pl = await p.$$('.pl');
  assert(pl.length > 10, `reader: Genesis 10 has ${pl.length} place links, expected many`);
  await pl[3].click();
  await p.waitForTimeout(800);
  assert(await p.isVisible('#bub'), 'reader: clicking a place did not open the bubble');
  assert(await p.isVisible('#bgo'), 'reader: the place bubble has no Open map control');
  if (SHOTS) await p.screenshot({ path: '.shots/read.png' });

  // translation menu: one entry per translation in index.json, and choosing one re-renders
  await p.click('#trbtn');
  await p.waitForTimeout(200);
  const items = await p.$$('#trmenu button');
  assert(items.length === T.translations,
         `reader: translation menu lists ${items.length}, expected ${T.translations}`);
  if (SHOTS) await p.screenshot({ path: '.shots/translations.png' });
  const before = await p.textContent('.v');
  await p.click('#trmenu button[data-tr="ylt"]');
  await p.waitForTimeout(1200);
  assert(await p.isHidden('#trmenu'), 'reader: translation menu stayed open after a choice');
  assert((await p.textContent('#trbtn')).trim() === 'YLT', 'reader: pill does not show YLT after choosing it');
  assert((await p.textContent('.v')) !== before, 'reader: verse text did not change with the translation');
  assert((await p.$$('.v')).length > 0, 'reader: no verses after switching translation');
  await p.close();
}

// ---------- web ----------
{
  const p = await page();
  await p.click('.nav button[data-view="web"]');
  await p.waitForTimeout(8000);
  const n = await p.$$eval('#v-web .fig b', e => e.map(x => x.textContent));
  assert(n[0] === '1,189', `web: chapter count is "${n[0]}", expected 1,189`);
  const drawn = await p.evaluate(() => {
    const c = document.getElementById('arc');
    return c && c.width > 0 && c.height > 0;
  });
  assert(drawn, 'web: the arc canvas has no dimensions');
  if (SHOTS) await p.screenshot({ path: '.shots/web.png' });
  await p.close();
}

// ---------- atlas ----------
{
  const p = await page();
  await p.click('.nav button[data-view="atlas"]');
  await p.waitForTimeout(3500);
  const stops = await p.$$('.stp');
  assert(stops.length > 0, 'atlas: opened with no journey selected');
  const sized = await p.evaluate(() => {
    const c = document.getElementById('mapc');
    return c && c.width > 0 && c.height > 0;
  });
  assert(sized, 'atlas: the map canvas has no dimensions (sized before the view was visible?)');
  if (SHOTS) await p.screenshot({ path: '.shots/atlas.png' });
  await p.close();
}

// ---------- journey markers: one per map point ----------
// A revisit (Bethel, 4 and 8), places openBible puts on one coordinate (Rameses and
// Pi-hahiroth), or places that overlap at this zoom (Bethel and Ai) must share one marker
// carrying their ordinals, never stack. So: every waypoint's ordinal is on exactly one
// marker (counted from the data, not the render code), no marker overlaps another, and
// waypoints at an identical coordinate always share a marker.
{
  const p = await page();
  await p.click('.nav button[data-view="atlas"]');
  await p.waitForTimeout(2500);
  const js = await p.evaluate(() => fetch('data/geo/journeys.json').then(r => r.json()));
  for (let i = 0; i < js.length; i++) {
    await p.selectOption('#jsel', String(i));
    await p.waitForTimeout(700);
    const m = await p.evaluate(() => window.__cwAtlas.markers);
    const ords = m.flatMap(x => x.ords).sort((a, b) => a - b);
    const allOnce = ords.length === js[i].w.length && ords.every((o, k) => o === k + 1);
    const points = new Set(js[i].w.map(w => w.c.join(','))).size;
    let overlap = null;
    for (let a = 0; a < m.length && !overlap; a++)
      for (let b = a + 1; b < m.length; b++)
        if (Math.abs(m[a].x - m[b].x) < m[a].hw + m[b].hw && Math.abs(m[a].y - m[b].y) < 13) {
          overlap = [m[a].txt, m[b].txt]; break;
        }
    assert(allOnce && !overlap && m.length <= points,
      `journey "${js[i].n}": ${m.length} markers for ${points} distinct points, ` +
      `ordinals ${allOnce ? 'each once' : JSON.stringify(ords)}` +
      (overlap ? `, markers ${overlap[0]} and ${overlap[1]} overlap` : ''));
  }
  if (SHOTS) await p.screenshot({ path: '.shots/journey.png' });
  await p.close();
}

// ---------- atlas geometry, at two viewports ----------
// Paul's second journey is the densest overlap of route and kingdom labels. Each viewport
// asserts once, so the count stays fixed however many labels are placed.
for (const vp of [{ width: 1440, height: 940 }, { width: 1400, height: 920 }]) {
  const p = await page({ vp });
  const tag = `atlas ${vp.width}x${vp.height}`;
  await p.click('.nav button[data-view="atlas"]');
  await p.waitForTimeout(2500);
  const opt = await p.$$eval('#jsel option', o => (o.find(x => /second journey/i.test(x.textContent)) || {}).value);
  await p.selectOption('#jsel', opt);
  await p.waitForTimeout(1200);
  const g = await p.evaluate(() => {
    const c = document.getElementById('mapc'), A = window.__cwAtlas;
    const crossed = A.kingdomLabels.filter(k => A.routeSegs.some(s => A.segHitsRect(s[0], s[1], k.r)))
      .map(k => k.n);
    return { bitmapH: c.height / devicePixelRatio, shownH: c.clientHeight,
             labels: A.kingdomLabels.length, segs: A.routeSegs.length, crossed };
  });
  // the map box shrinks when the stop strip appears; a stale bitmap renders squashed
  assert(Math.abs(g.bitmapH - g.shownH) <= 1 && g.segs > 0 && g.labels > 0 && !g.crossed.length,
    `${tag}: bitmap ${g.bitmapH}px shown at ${g.shownH}px, ${g.segs} route segments, ` +
    `${g.labels} kingdom labels, crossed by the route: ${JSON.stringify(g.crossed)}`);
  await p.close();
}

// ---------- places ----------
{
  const p = await page();
  await p.click('.nav button[data-view="places"]');
  await p.waitForTimeout(1500);
  const cards = await p.$$('.pcard');
  assert(cards.length > 20, `places: rendered ${cards.length} cards, expected a full first page`);
  await p.fill('#pq', 'kerak');
  await p.waitForTimeout(600);
  const hit = await p.$$eval('.pcard .pn', e => e.map(x => x.textContent));
  assert(hit.some(h => /Moab/.test(h)), 'places: searching a modern site name ("kerak") should find Moab');
  if (SHOTS) await p.screenshot({ path: '.shots/places.png' });
  await p.close();
}

// ---------- names (KJV) ----------
{
  const p = await page();
  await p.click('.nav button[data-view="names"]');
  await p.waitForTimeout(1500);
  const cards = await p.$$('.ncard');
  assert(cards.length > 20, `names: rendered ${cards.length} cards, expected a full first page`);
  if (SHOTS) await p.screenshot({ path: '.shots/names.png' });

  await p.fill('#nq', 'esaias');
  await p.waitForTimeout(400);
  const esa = await p.$$eval('.ncard .pn', e => e.map(x => x.textContent));
  assert(esa.some(h => /Isaiah/.test(h)), 'names: searching KJV spelling "esaias" should find Isaiah');

  await p.fill('#nq', 'david');
  await p.waitForTimeout(400);
  await p.click('.ncard');
  await p.waitForTimeout(1200);
  assert(await p.isVisible('#nm-detail'), 'names: clicking a name card did not open detail view');
  const chainText = await p.textContent('.lin-chain');
  assert(/Adam/.test(chainText) && /Jesse/.test(chainText), `names: David lineage chain missing Adam/Jesse`);
  const refTxt = await p.textContent('.nxr .nxr-x');
  assert(refTxt && refTxt.trim().length > 10 && !/^\u2026$/.test(refTxt.trim()), `names: KJV verse reference text failed to load`);
  const marks = await p.$$('.nxr .nhi');
  assert(marks.length > 0, 'names: KJV verse references did not highlight the name');
  if (SHOTS) await p.screenshot({ path: '.shots/name-detail.png' });

  await p.click('.lin-grp .lchip');
  await p.waitForTimeout(600);
  const nextHead = await p.textContent('.nd-head h2');
  assert(nextHead && nextHead.trim() !== 'David', `names: clicking parent chip did not navigate`);

  await p.click('.nxr');
  await p.waitForTimeout(1200);
  assert(await p.isVisible('#v-read'), 'names: clicking a verse reference did not open the reader');
  await p.close();
}

// ---------- command palette ----------
{
  const p = await page();
  await p.keyboard.press('Control+k');
  await p.waitForTimeout(400);
  assert(await p.isVisible('#palscrim'), 'palette: Ctrl-K did not open search');
  await p.fill('#palq', 'john 3:16');
  await p.waitForTimeout(500);
  const first = await p.textContent('.pr .pr-n');
  assert(/John 3:16/.test(first), `palette: "john 3:16" gave "${first}"`);
  await p.keyboard.press('Enter');
  await p.waitForTimeout(1600);
  assert(/John 3/.test(await p.textContent('.ch-h')), 'palette: Enter did not navigate to the passage');
  const sel = await p.textContent('#rref');
  assert(/John 3:16/.test(sel), `palette: landed without selecting the verse (panel shows "${sel}")`);
  // the side panel updating is not the same as the reader showing you the verse
  const inView = await p.evaluate(() => {
    const el = document.querySelector('.v.on');
    if (!el) return 'nothing selected';
    const r = el.getBoundingClientRect();
    const h = document.getElementById('read').getBoundingClientRect();
    return (r.top >= h.top - 2 && r.bottom <= h.bottom + 2)
      ? true : `verse at y=${Math.round(r.top)}, pane is ${Math.round(h.top)}..${Math.round(h.bottom)}`;
  });
  assert(inView === true, `palette: selected verse was not scrolled into view (${inView})`);
  if (SHOTS) await p.screenshot({ path: '.shots/search.png' });
  await p.close();
}

// ---------- full-text search (ROADMAP item 1's acceptance criteria) ----------
{
  const p = await page();
  let idxBytes = 0;
  p.on('response', async r => {
    if (/\/data\/s\//.test(r.url())) { try { idxBytes += (await r.body()).length; } catch (e) {} }
  });
  const search = async q => {
    await p.keyboard.press('Control+k');
    await p.fill('#palq', q);
    await p.waitForFunction(() => {
      const s = [...document.querySelectorAll('.pal-sec')].map(e => e.textContent).join(' ');
      return s && !/Searching/.test(s);
    }, null, { timeout: 8000 }).catch(() => {});
  };

  // a word: verses come back, the word is highlighted, rarity ranking puts ties in canon order
  await search('beginning');
  const rows = await p.$$eval('.pr.pv', e => e.map(x => x.querySelector('.pr-n').textContent));
  const marks = await p.$$eval('.pr.pv .pr-t mark', e => e.map(x => x.textContent.toLowerCase()));
  assert(rows[0] === 'Genesis 1:1', `search: "beginning" first result is "${rows[0]}", expected Genesis 1:1`);
  assert(rows.length === 20 && marks.length >= 20 && marks.every(m => m.startsWith('beginning')),
    `search: "beginning" gave ${rows.length} rows, ${marks.length} highlights (${marks.slice(0, 3)})`);
  assert(idxBytes > 0 && idxBytes < 150000, `search: one query loaded ${idxBytes} bytes of index, budget is 150 KB`);

  // rarity: a rare word outranks a common one when both match
  await p.keyboard.press('Escape');
  await search('lamb slain');
  const ls = await p.$$eval('.pr.pv .pr-n', e => e.map(x => x.textContent));
  assert(ls.includes('Revelation 5:12'), `search: "lamb slain" missed Revelation 5:12 (${ls.slice(0, 4)})`);

  // a phrase: word order and one-letter words both count
  await p.keyboard.press('Escape');
  await search('"am I"');
  const ph = await p.$$eval('.pr.pv .pr-n', e => e.map(x => x.textContent));
  assert(ph[0] === 'Genesis 4:9', `search: phrase "am I" first result is "${ph[0]}", expected Genesis 4:9`);
  await p.keyboard.press('Escape');
  await search('"I am"');
  const ph2 = await p.$$eval('.pr.pv .pr-n', e => e.map(x => x.textContent));
  assert(ph2.length && !ph2.includes('Genesis 4:9'), `search: phrase "I am" matched "Am I" in Genesis 4:9`);

  // passage lookups stay instant and are not crowded out by word results
  await p.keyboard.press('Escape');
  await search('john 3:16');
  assert(!(await p.$$('.pr.pv')).length, 'search: a passage reference also ran a word search');

  // the omission notes hold no scripture and must not be found
  await p.keyboard.press('Escape');
  await search('manuscripts');
  assert(!(await p.$$('.pr.pv')).length, 'search: found a bracketed omission note as if it were a verse');

  // selecting a result opens that verse in the reader with its cross-references
  await p.keyboard.press('Escape');
  await search('still small voice');
  const hit = await p.$$eval('.pr', e => e.findIndex(x => x.classList.contains('pv')));
  for (let k = 0; k < hit; k++) await p.keyboard.press('ArrowDown');
  await p.keyboard.press('Enter');
  await p.waitForTimeout(1600);
  const rref = await p.textContent('#rref');
  assert(/1 Kings 19:12/.test(rref), `search: Enter on a verse result landed on "${rref}"`);
  const xr = (await p.$$('#rlist .xr')).length;
  assert(xr > 0, 'search: the verse opened without its cross-references');
  if (SHOTS) {
    await search('"in the beginning"');
    await p.screenshot({ path: '.shots/fulltext.png' });
  }
  await p.close();
}

// ---------- threads ----------
{
  const p = await page();
  const open = async q => {
    await p.click('#searchbtn');
    await p.fill('#palq', q);
    await p.waitForTimeout(500);
  };
  const ELL = String.fromCharCode(0x2026), ARR = String.fromCharCode(0x2192);
  await open('Proverbs 1:7');
  await p.keyboard.press('Enter');
  await p.waitForTimeout(1400);
  assert(await p.isVisible('.thb'), 'thread: Proverbs 1:7 shows no Fear God block');
  assert(await p.$('.v.th[data-v="7"]'), 'thread: Proverbs 1:7 is not marked in the text');
  assert(/in the Fear God thread/.test(await p.textContent('#chs')), 'thread: chapter line does not count thread verses');
  assert((await p.$$('.thb .xr')).length > 0, 'thread: Proverbs 1:7 lists no linked thread verses');
  assert(!(await p.textContent('.thb')).includes(ELL), 'thread: linked verse text never loaded');
  const nav = await p.$$('.thb-go');
  const next = (await nav[nav.length - 1].textContent()).replace(ARR, '').trim();
  await nav[nav.length - 1].click();
  await p.waitForTimeout(1400);
  const landed = (await p.textContent('#rref')).trim();
  assert(landed === next, `thread: next went to "${landed}", button said "${next}"`);

  await p.click('.thb-all');
  await p.waitForTimeout(1200);
  assert(/Fear God/.test(await p.textContent('#rref')), 'thread: All did not open the thread list');
  assert(await p.isVisible('.xr.now'), 'thread: the open verse is not highlighted in the list');
  assert((await p.$$('#rlist .xr')).length > 100, 'thread: list is unexpectedly short');
  const texts = await p.$$eval('.xr.now .xr-x', e => e.map(x => x.textContent));
  assert(texts[0] && !texts[0].includes(ELL), 'thread: list text near the open verse never loaded');
  if (SHOTS) await p.screenshot({ path: '.shots/thread.png' });
  await p.click('.thb-back');
  await p.waitForTimeout(300);
  assert(await p.isVisible('.thb'), 'thread: Back did not return to the verse');
  if (SHOTS) await p.screenshot({ path: '.shots/thread-verse.png' });

  await open('fear god');
  const kinds = await p.$$eval('.pr-k', e => e.map(x => x.textContent));
  assert(kinds.includes('Thread'), 'thread: palette does not offer the thread');
  await p.close();
}


// ---------- king david chronology ----------
{
  const p = await page();
  await p.click('#nav button[data-view="david"]');
  await p.waitForSelector('.dv-era-h');
  const eraCount = await p.$$eval('.dv-era', e => e.length);
  assert(eraCount === 9, `david: expected 9 eras, got ${eraCount}`);
  const dcount = await p.textContent('#dcount');
  assert(dcount.includes('48 events'), `david: unexpected count "${dcount}"`);
  if (SHOTS) await p.screenshot({ path: '.shots/david.png' });

  // Filter to an event with a Psalm superscription and open it
  await p.fill('#dq', 'Bathsheba');
  await p.waitForTimeout(150);
  const filteredEvs = await p.$$eval('.dv-ev', e => e.length);
  assert(filteredEvs >= 2, `david: expected >=2 events for "Bathsheba", got ${filteredEvs}`);
  await p.click('.dv-ev:has-text("Nathan")');
  await p.waitForSelector('#dv-detail:not([hidden])');
  await p.waitForFunction((ell) => {
    const xs = [...document.querySelectorAll('#dvrlist .nxr-x')];
    return xs.length >= 2 && xs.every(el => el.textContent.trim().length > 10 && !el.textContent.includes(ell));
  }, '\u2026');
  const refLabels = await p.$$eval('#dvrlist .nxr-r', e => e.map(x => x.textContent));
  assert(refLabels.some(l => l.includes('Psalms 51')), `david: expected Psalms 51 in refs, got ${refLabels.join(', ')}`);

  // Click the Psalm 51 hyperlink and verify reader opens at Psalms 51:1
  await p.click('#dvrlist .nxr:has-text("Psalms 51")');
  await p.waitForSelector('#v-read:not([hidden])');
  await p.waitForFunction(() => document.querySelector('#chh').textContent === 'Psalms 51');
  const selV = await p.$eval('.v.on', el => el.dataset.v);
  assert(selV === '1', `david: expected verse 1 selected in Psalms 51, got ${selV}`);
  await p.close();
}


// ---------- king david 3d lineage ----------
{
  const p = await page();
  await p.click('#nav button[data-view="david"]');
  await p.waitForSelector('#dv-mode button[data-m="lin"]');
  await p.click('#dv-mode button[data-m="lin"]');
  await p.waitForSelector('#dv-lineage:not([hidden])');
  await p.waitForTimeout(350);
  const nonBlank = await p.evaluate(() => {
    const c = document.getElementById('dvl-c');
    if (!c || c.width === 0 || c.height === 0) return false;
    const ctx = c.getContext('2d');
    const data = ctx.getImageData(0, 0, c.width, c.height).data;
    let firstR = data[0], firstG = data[1], firstB = data[2], diff = 0;
    for (let i = 0; i < data.length; i += 16) {
      if (Math.abs(data[i] - firstR) + Math.abs(data[i+1] - firstG) + Math.abs(data[i+2] - firstB) > 20) {
        diff++;
        if (diff > 40) return true;
      }
    }
    return false;
  });
  assert(nonBlank, 'david lineage: 3D canvas rendered blank');
  if (SHOTS) await p.screenshot({ path: '.shots/david-lineage.png' });

  // Search "Jesse", select him, verify detail panel & verse preview, then navigate to reader
  await p.fill('#dvl-q', 'Jesse');
  await p.waitForSelector('#dvl-dd:not([hidden]) button[data-sid]');
  await p.press('#dvl-q', 'Enter');
  await p.waitForSelector('#dvl-panel:not([hidden])');
  const pname = await p.textContent('.dvl-pname');
  assert(pname && pname.includes('Jesse'), `david lineage: expected Jesse in panel, got "${pname}"`);
  await p.waitForFunction(() => {
    const xs = [...document.querySelectorAll('#dvl-refs .nxr-x')];
    return xs.length >= 2 && xs.every(el => el.textContent.trim().length > 10 && !el.textContent.includes('\u2026'));
  });
  await p.click('#dvl-refs .nxr:has-text("1 Samuel 16")');
  await p.waitForSelector('#v-read:not([hidden])');
  await p.waitForFunction(() => document.querySelector('#chh').textContent === '1 Samuel 16');
  await p.close();
}


// ---------- larger tabs at 1000px, custom theme, and notes ----------
{
  // 1. Narrow desktop (1000px): all nav tabs incl. King David & Notes fit without clipping
  const p = await page({ vp: { width: 1000, height: 780 } });
  const navCheck = await p.evaluate(() => {
    const btns = [...document.querySelectorAll('#nav button')];
    const header = document.querySelector('.topin').getBoundingClientRect();
    const ok = btns.every(b => {
      const r = b.getBoundingClientRect();
      return r.width > 20 && r.height >= 34 && r.left >= header.left && r.right <= header.right + 1;
    });
    const david = btns.find(b => b.dataset.view === 'david');
    const fs = david ? parseFloat(getComputedStyle(david).fontSize) : 0;
    return { count: btns.length, ok, hasDavid: !!david, fs };
  });
  assert(navCheck.count === 8 && navCheck.hasDavid && navCheck.ok, `tabs 1000px: nav clipped or missing (${JSON.stringify(navCheck)})`);
  assert(navCheck.fs >= 13, `tabs 1000px: expected larger nav font >=13px, got ${navCheck.fs}`);

  // 2. Custom theme: create, apply, verify CSS var & persistence, then delete
  await p.click('#setbtn');
  await p.waitForSelector('#setpanel:not([hidden])');
  await p.click('#cth-open');
  await p.waitForSelector('#thscrim:not([hidden])');
  await p.fill('#cth-name', 'Test Sepia');
  await p.evaluate(() => {
    const el = document.getElementById('cth-paper');
    el.value = '#e8dfc8';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await p.click('#cth-save');
  await p.waitForSelector('#thscrim', { state: 'hidden' });
  const appliedPaper = await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--paper').trim().toLowerCase());
  assert(appliedPaper === '#e8dfc8', `custom theme: expected --paper #e8dfc8, got ${appliedPaper}`);
  // Delete custom theme
  await p.click('#setbtn');
  await p.click('#cth-open');
  await p.waitForSelector('#cth-del:not([hidden])');
  await p.click('#cth-del');
  await p.click('#thclose');
  const afterDel = await p.evaluate(() => JSON.parse(localStorage.getItem('cw.cthemes') || '[]').length);
  assert(afterDel === 0, `custom theme: expected 0 saved themes after delete, got ${afterDel}`);

  // 3. Notes: add note on Genesis 1:1 -> marker appears -> shows in Notes tab -> persists after reload -> delete
  await p.click('#nav button[data-view="read"]');
  await p.waitForSelector('#body .v[data-v="1"]');
  await p.click('#body .v[data-v="1"]');
  await p.waitForSelector('#vnote:not([hidden])');
  await p.fill('#vnote-ta', 'In the beginning study note');
  await p.dispatchEvent('#vnote-ta', 'blur');
  await p.waitForTimeout(100);
  const hasMarker = await p.$eval('#body .v[data-v="1"]', el => el.classList.contains('noted'));
  assert(hasMarker, 'notes: .noted marker did not appear on Genesis 1:1');
  await p.click('#nav button[data-view="notes"]');
  await p.waitForSelector('#v-notes:not([hidden])');
  const ntText = await p.textContent('#nt-list');
  assert(ntText && ntText.includes('In the beginning study note'), 'notes: saved note not listed in Notes tab');
  // Reload and verify persistence
  await p.reload({ waitUntil: 'networkidle' });
  await p.waitForSelector('#v-notes:not([hidden])');
  const ntTextAfter = await p.textContent('#nt-list');
  assert(ntTextAfter && ntTextAfter.includes('In the beginning study note'), 'notes: note did not persist across reload');
  // Delete note
  await p.click('#nt-list .nt-del');
  await p.waitForTimeout(100);
  const ntCountAfter = await p.textContent('#nt-count');
  assert(ntCountAfter && ntCountAfter.startsWith('0 '), `notes: expected 0 notes after delete, got "${ntCountAfter}"`);
  await p.close();
}


// ---------- pop-out verse note window ----------
{
  const p = await page();
  await p.click('#nav button[data-view="read"]');
  await p.waitForSelector('#body .v[data-v="1"]');

  // 1. Click verse -> pop-out visible with correct ref; close empty -> no note saved
  await p.click('#body .v[data-v="1"]');
  await p.waitForSelector('#npop:not([hidden])');
  const popRef = await p.textContent('#npop-ref');
  assert(popRef === 'Genesis 1:1', `npop: expected "Genesis 1:1", got "${popRef}"`);
  await p.click('#npop-x');
  await p.waitForSelector('#npop', { state: 'hidden' });
  const emptyCount = await p.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('cw.notes') || '{}')).length);
  assert(emptyCount === 0, `npop: closing empty created ${emptyCount} notes`);

  // 2. Click verse, type note -> marker appears, Esc closes, persists after reload, reopen shows text
  await p.click('#body .v[data-v="2"]');
  await p.waitForSelector('#npop:not([hidden])');
  await p.fill('#npop-ta', 'Pop-out note on verse 2');
  await p.waitForTimeout(300);
  const marked2 = await p.$eval('#body .v[data-v="2"]', el => el.classList.contains('noted'));
  assert(marked2, 'npop: .noted marker did not appear on Genesis 1:2');
  await p.keyboard.press('Escape');
  await p.waitForSelector('#npop', { state: 'hidden' });
  await p.reload({ waitUntil: 'networkidle' });
  await p.waitForSelector('#body .v[data-v="2"]');
  const markedAfter = await p.$eval('#body .v[data-v="2"]', el => el.classList.contains('noted'));
  assert(markedAfter, 'npop: .noted marker did not persist after reload');
  await p.click('#body .v[data-v="2"]');
  await p.waitForSelector('#npop:not([hidden])');
  const reloadedVal = await p.inputValue('#npop-ta');
  assert(reloadedVal === 'Pop-out note on verse 2', `npop: expected persisted text, got "${reloadedVal}"`);
  await p.click('#npop-del');
  await p.click('#npop-x');

  // 3. Toggle setting OFF -> clicking verse does not open pop-out
  await p.click('#setbtn');
  await p.waitForSelector('#npopseg');
  await p.click('#npopseg button[data-np="0"]');
  await p.click('#body .v[data-v="1"]');
  await p.waitForTimeout(150);
  const hiddenWhenOff = await p.evaluate(() => document.getElementById('npop').hidden);
  assert(hiddenWhenOff, 'npop: pop-out opened even when setting toggled Off');
  await p.close();

  // 4. Mobile 390px: opens as bottom sheet with zero horizontal scroll
  const mp = await page({ vp: { width: 390, height: 780 } });
  await mp.click('#tabs button[data-view="read"]');
  await mp.waitForSelector('#body .v[data-v="1"]');
  await mp.click('#body .v[data-v="1"]');
  await mp.waitForSelector('#npop.on');
  await mp.waitForTimeout(220);
  const mobCheck = await mp.evaluate(() => {
    const r = document.getElementById('npop').getBoundingClientRect();
    const hScroll = document.documentElement.scrollWidth > document.documentElement.clientWidth;
    return { width: r.width, bottom: r.bottom, vh: window.innerHeight, hScroll };
  });
  assert(!mobCheck.hScroll, 'npop mobile: horizontal scroll at 390px');
  assert(mobCheck.width >= 380 && Math.abs(mobCheck.bottom - mobCheck.vh) <= 2, `npop mobile: expected bottom sheet, got ${JSON.stringify(mobCheck)}`);
  await mp.close();
}

// ---------- dark + mobile ----------
{
  const p = await page({ dark: true });
  const bg = await p.evaluate(() => getComputedStyle(document.body).backgroundColor);
  assert(!/255, 255, 255/.test(bg), `dark: body background is ${bg}, expected a dark token`);
  if (SHOTS) await p.screenshot({ path: '.shots/dark.png' });
  await p.close();
}
{
  const p = await page({ vp: { width: 390, height: 780 } });
  assert(await p.isVisible('.tabs'), 'mobile: the bottom tab bar is not visible at 390px');
  const hamburgers = await p.evaluate(() =>
    [...document.querySelectorAll('.topin .ibtn svg path')]
      .filter(el => (el.getAttribute('d').match(/M2 /g) || []).length >= 3).length);
  assert(hamburgers <= 1, `mobile: ${hamburgers} hamburger-looking icons in the header, expected 1`);
  const scroll = await p.evaluate(() =>
    document.documentElement.scrollWidth > document.documentElement.clientWidth);
  assert(!scroll, 'mobile: the page scrolls horizontally at 390px');
  if (SHOTS) await p.screenshot({ path: '.shots/mobile.png' });
  await p.close();
}

await browser.close();

const failed = checks.filter(c => !c.ok).length;
console.log(`${checks.length - failed}/${checks.length} assertions passed`);
if (problems.length) {
  console.log('\nproblems:');
  for (const p of problems) console.log('  -', p);
  process.exit(1);
}
console.log('no console or page errors across all views');
