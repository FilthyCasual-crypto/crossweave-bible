#!/usr/bin/env node
/**
 * Generate Google Play Store graphics into store-assets/google-play/:
 *   - feature-graphic-1024x500.png
 *   - 01-reader-crossrefs.png .. 05-dark-mode-reader.png (1080x1920 phone screenshots)
 *
 * Requires a static server serving app/ (default: http://127.0.0.1:8019/index.html
 * or set CW_BASE).
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'fs';

const BASE = process.env.CW_BASE || 'http://127.0.0.1:8019/index.html';
const OUT = new URL('../store-assets/google-play/', import.meta.url);
mkdirSync(OUT, { recursive: true });

const exe = process.env.CW_CHROMIUM;
const browser = await chromium.launch(exe ? { executablePath: exe } : {});

// 1. Play Store Feature Graphic (1024x500)
{
  const p = await browser.newPage({ viewport: { width: 1024, height: 500 }, deviceScaleFactor: 1 });
  await p.setContent(`<!DOCTYPE html>
<html>
<head>
<style>
  *{box-sizing:border-box}
  body{
    margin:0;width:1024px;height:500px;background:#F4F2ED;color:#1C1B19;
    font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;
    display:flex;align-items:center;justify-content:center;position:relative;overflow:hidden;
  }
  .bg-arcs{position:absolute;inset:0;opacity:.14;pointer-events:none}
  .wrap{
    position:relative;z-index:2;display:flex;align-items:center;gap:44px;
    padding:40px 56px;max-width:980px;
  }
  .badge{
    width:154px;height:154px;border-radius:34px;background:#FFFEFB;
    border:1.5px solid #DDD9CE;box-shadow:0 12px 34px rgba(28,27,25,.10);
    display:flex;align-items:center;justify-content:center;flex:0 0 auto;
  }
  .text h1{
    font-family:Georgia,"Times New Roman",serif;font-size:66px;font-weight:700;
    margin:0 0 10px;line-height:1;letter-spacing:-.015em;
  }
  .text h1 em{font-style:normal;color:#A32520}
  .text p{
    font-family:Georgia,"Times New Roman",serif;font-size:23px;line-height:1.45;
    color:#4A4740;margin:0 0 22px;max-width:620px;
  }
  .pills{display:flex;flex-wrap:nowrap;gap:8px}
  .pill{
    font-size:12px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;
    padding:6px 11px;border-radius:4px;background:#FFFEFB;border:1px solid #DDD9CE;
    color:#2E4A5C;white-space:nowrap;
  }
  .pill.r{color:#A32520;border-color:rgba(163,37,32,.28);background:rgba(163,37,32,.07)}
</style>
</head>
<body>
  <svg class="bg-arcs" viewBox="0 0 1024 500" fill="none">
    <path d="M60 500 C 260 120, 764 120, 964 500" stroke="#A32520" stroke-width="2.5"/>
    <path d="M140 500 C 310 180, 714 180, 884 500" stroke="#2E4A5C" stroke-width="2"/>
    <path d="M-40 500 C 220 40, 804 40, 1064 500" stroke="#A32520" stroke-width="1.5"/>
    <path d="M220 500 C 360 250, 664 250, 804 500" stroke="#2E4A5C" stroke-width="1.5"/>
    <path d="M90 500 C 240 280, 480 280, 620 500" stroke="#2E4A5C" stroke-width="1.5"/>
    <path d="M400 500 C 540 260, 790 260, 930 500" stroke="#A32520" stroke-width="1.5"/>
  </svg>
  <div class="wrap">
    <div class="badge">
      <svg viewBox="0 0 24 24" width="102" height="102" fill="none" stroke-width="1.95" stroke-linecap="round">
        <path d="M3 20c4-10 14-10 18 0" stroke="#A32520"/>
        <path d="M3 4c4 10 14 10 18 0" stroke="#2E4A5C"/>
        <circle cx="12" cy="12" r="1.8" fill="#A32520" stroke="none"/>
      </svg>
    </div>
    <div class="text">
      <h1>Cross<em>weave</em></h1>
      <p>Hyperlinked Bible reader with cross-references, atlas, journeys, and lineage &mdash; 100% offline.</p>
      <div class="pills">
        <span class="pill r">455,832 Cross-References</span>
        <span class="pill">1,335 Mapped Places</span>
        <span class="pill">7 Translations</span>
        <span class="pill">Free &middot; Offline</span>
      </div>
    </div>
  </div>
</body>
</html>`);
  await p.screenshot({ path: new URL('feature-graphic-1024x500.png', OUT).pathname });
  await p.close();
}

async function mobilePage(dark = false) {
  const p = await browser.newPage({
    viewport: { width: 360, height: 640 },
    deviceScaleFactor: 3, // -> 1080x1920 crisp portrait phone screenshots
  });
  if (dark) await p.emulateMedia({ colorScheme: 'dark' });
  await p.goto(BASE, { waitUntil: 'networkidle' });
  await p.evaluate(() => { try { localStorage.clear(); } catch (e) {} });
  await p.goto(BASE, { waitUntil: 'networkidle' });
  await p.waitForTimeout(1000);
  return p;
}

// 2. Screenshot 1: Reader with John 3:16 cross-references sheet
{
  const p = await mobilePage(false);
  await p.click('#searchbtn');
  await p.fill('#palq', 'john 3:16');
  await p.waitForTimeout(400);
  await p.keyboard.press('Enter');
  await p.waitForTimeout(1400);
  await p.screenshot({ path: new URL('01-reader-crossrefs.png', OUT).pathname });
  await p.close();
}

// 3. Screenshot 2: The Web whole-canon arc diagram
{
  const p = await mobilePage(false);
  await p.click('#tabs button[data-view="web"]');
  await p.waitForTimeout(6000);
  await p.screenshot({ path: new URL('02-web-arcs.png', OUT).pathname });
  await p.close();
}

// 4. Screenshot 3: The Atlas journey view
{
  const p = await mobilePage(false);
  await p.click('#tabs button[data-view="atlas"]');
  await p.waitForTimeout(2800);
  const opt = await p.$$eval('#jsel option', o => (o.find(x => /second journey/i.test(x.textContent)) || {}).value);
  if (opt) await p.selectOption('#jsel', opt);
  await p.waitForTimeout(1200);
  await p.screenshot({ path: new URL('03-atlas-journey.png', OUT).pathname });
  await p.close();
}

// 5. Screenshot 4: KJV Names & Lineage (David)
{
  const p = await mobilePage(false);
  await p.click('#tabs button[data-view="names"]');
  await p.waitForTimeout(1200);
  await p.fill('#nq', 'david');
  await p.waitForTimeout(400);
  await p.click('.ncard');
  await p.waitForTimeout(1200);
  await p.screenshot({ path: new URL('04-names-lineage.png', OUT).pathname });
  await p.close();
}

// 6. Screenshot 5: Dark mode Reader (Genesis 10 with place links)
{
  const p = await mobilePage(true);
  await p.click('#searchbtn');
  await p.fill('#palq', 'genesis 10');
  await p.waitForTimeout(400);
  await p.keyboard.press('Enter');
  await p.waitForTimeout(1400);
  // close bottom sheet so the dark scripture text + place links shine
  if (await p.isVisible('#rclose')) await p.click('#rclose');
  await p.waitForTimeout(300);
  await p.screenshot({ path: new URL('05-dark-mode-reader.png', OUT).pathname });
  await p.close();
}

await browser.close();
console.log('generated Google Play Store feature graphic + 5 phone screenshots in store-assets/google-play/');
