// Check of the viewer in headless Chromium at two window sizes.
// Usage: bash <run-look.sh> look_viewer.js <viewer html> <out folder>
// Writes screenshots and prints: console errors, page overflow, cut-off elements, values that the page shows.
const { chromium } = require('playwright');
const path = require('path');

(async () => {
  const [html, out] = process.argv.slice(2);
  const browser = await chromium.launch({ headless: true });
  const problems = [];
  for (const [w, h] of [[1920, 1080], [1366, 768]]) {
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    const errors = [];
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', e => errors.push(String(e)));
    page.on('request', r => { if (!r.url().startsWith('file:')) errors.push('network request: ' + r.url()); });
    await page.goto('file:///' + html.replace(/\\/g, '/'));
    await page.waitForFunction(() => window.twin && window.twin.D);
    const tag = w + 'x' + h;
    await page.screenshot({ path: path.join(out, 'viewer-' + tag + '-1-start.png') });
    // click a zone in the picture (the middle of the largest zone top)
    const zi = await page.evaluate(() => window.twin.D.zones.findIndex(z => z.name.indexOf('VAV-20b') >= 0));
    await page.evaluate(i => window.twin.select(i), zi);
    await page.screenshot({ path: path.join(out, 'viewer-' + tag + '-2-zone.png') });
    const zoneText = await page.evaluate(() => document.getElementById('zone').innerText.slice(0, 700));
    // real click test: click the canvas in the middle and read which zone the page selected
    const box = await page.locator('#view').boundingBox();
    await page.mouse.click(box.x + box.width * 0.62, box.y + box.height * 0.45);
    const clicked = await page.evaluate(() => window.twin.st.zi >= 0 ? window.twin.D.zones[window.twin.st.zi].name : 'none');
    for (const mode of ['ts', 'td', 'fm', 'fs']) {
      await page.selectOption('#color', mode);
      if (mode === 'td' || mode === 'fm') await page.screenshot({ path: path.join(out, 'viewer-' + tag + '-3-color-' + mode + '.png') });
    }
    await page.evaluate(() => { const t = document.getElementById('time'); t.value = 1500; t.dispatchEvent(new Event('input')); });
    const whenText = await page.evaluate(() => document.getElementById('when').textContent);
    await page.click('.tabs button[data-t=check]');
    await page.screenshot({ path: path.join(out, 'viewer-' + tag + '-4-check.png') });
    const checkText = await page.evaluate(() => ({ therms: document.getElementById('check').innerText.includes('therms'), label: document.querySelector('label[for=color]').textContent, oldSpelling: /colour|grey/i.test(document.body.innerText) }));
    await page.click('.tabs button[data-t=whatif]');
    await page.screenshot({ path: path.join(out, 'viewer-' + tag + '-5-whatif.png') });
    const verdict = await page.evaluate(() => { const v = document.querySelector('#whatif .verdict'); return v ? v.textContent : 'NO VERDICT'; });
    const whatText = await page.evaluate(() => document.getElementById('whatif').innerText.slice(0, 900));
    await page.click('.tabs button[data-t=zone]');
    const layout = await page.evaluate(() => {
      const de = document.documentElement, bad = [];
      for (const el of document.querySelectorAll('#bar *, header *, .tabs *, #legend, #legend *')) {
        const r = el.getBoundingClientRect();
        if (r.width && (r.right > window.innerWidth + 1 || r.bottom > window.innerHeight + 1 || r.left < -1)) bad.push(el.id || el.tagName + ':' + (el.textContent || '').slice(0, 30));
      }
      const pane = document.querySelector('.pane.on');
      return { pageScrollsSideways: de.scrollWidth > window.innerWidth, pageScrollsDown: de.scrollHeight > window.innerHeight, cutOff: bad,
               zonePaneScrolls: pane.scrollHeight > pane.clientHeight + 1, paneSidewaysScroll: pane.scrollWidth > pane.clientWidth + 1,
               smallestFontPx: Math.min(...Array.from(document.querySelectorAll('body *')).filter(e => e.children.length === 0 && e.textContent.trim()).map(e => parseFloat(getComputedStyle(e).fontSize))) };
    });
    console.log(tag, JSON.stringify({ errors, layout, clicked, whenText, checkText, verdict }));
    if (w === 1920) { console.log('ZONE PANEL:', zoneText.replace(/\n+/g, ' | ')); console.log('WHAT-IF PANEL:', whatText.replace(/\n+/g, ' | ')); }
    if (errors.length || layout.pageScrollsSideways || layout.pageScrollsDown || layout.cutOff.length || layout.paneSidewaysScroll) problems.push(tag);
    await page.close();
  }
  await browser.close();
  console.log(problems.length ? 'PROBLEMS at ' + problems.join(', ') : 'VIEWER CHECK PASS');
})();
