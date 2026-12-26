#!/usr/bin/env node
/**
 * Render source PNGs in assets/ for @capacitor/assets from the Crossweave
 * interwoven-arcs emblem (matching app/index.html and crossweave.svg).
 */
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'fs';

const OUT = new URL('../assets/', import.meta.url);
mkdirSync(OUT, { recursive: true });

const LIGHT = { bg: '#F4F2ED', rubric: '#A32520', accent: '#2E4A5C' };
const DARK  = { bg: '#121210', rubric: '#E07A6E', accent: '#8FB4C8' };

function emblemSVG(colors, sizePx) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${sizePx}" height="${sizePx}">
  <g fill="none" stroke-width="1.95" stroke-linecap="round">
    <path d="M3 20c4-10 14-10 18 0" stroke="${colors.rubric}"/>
    <path d="M3 4c4 10 14 10 18 0" stroke="${colors.accent}"/>
    <circle cx="12" cy="12" r="1.8" fill="${colors.rubric}" stroke="none"/>
  </g>
</svg>`;
}

// Keep canonical vector source alongside generated PNGs
writeFileSync(
  new URL('icon.svg', OUT),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="1024" height="1024">
  <rect width="24" height="24" fill="${LIGHT.bg}"/>
  <g fill="none" stroke-width="1.95" stroke-linecap="round" transform="translate(3.6 3.6) scale(0.7)">
    <path d="M3 20c4-10 14-10 18 0" stroke="${LIGHT.rubric}"/>
    <path d="M3 4c4 10 14 10 18 0" stroke="${LIGHT.accent}"/>
    <circle cx="12" cy="12" r="1.8" fill="${LIGHT.rubric}" stroke="none"/>
  </g>
</svg>\n`
);

const exe = process.env.CW_CHROMIUM;
const browser = await chromium.launch(exe ? { executablePath: exe } : {});

async function renderPng(filename, size, bg, colors, emblemScale, omitBackground = false) {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  const iconPx = Math.round(size * emblemScale);
  const bgStyle = bg ? `background:${bg};` : 'background:transparent;';
  const content = colors ? emblemSVG(colors, iconPx) : '';
  await page.setContent(`<!DOCTYPE html>
<html><body style="margin:0;width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center;${bgStyle}">
${content}
</body></html>`);
  await page.screenshot({ path: new URL(filename, OUT).pathname, omitBackground });
  await page.close();
}

await renderPng('icon-only.png',       1024, LIGHT.bg, LIGHT, 0.70, false);
await renderPng('icon-foreground.png', 1024, null,     LIGHT, 0.52, true);
await renderPng('icon-background.png', 1024, LIGHT.bg, null,  0,    false);
await renderPng('splash.png',          2732, LIGHT.bg, LIGHT, 0.17, false);
await renderPng('splash-dark.png',     2732, DARK.bg,  DARK,  0.17, false);

await browser.close();
console.log('generated assets/icon-*.png and assets/splash*.png');
