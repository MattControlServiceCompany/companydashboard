// tools/test-quarterly-text-outline-2026-12-20.js - quarterly report with NO presented record: all text at 10 pt or more, never shrunk to fit; contents page on page 2;
// numbered sections, lettered appendices (backlog e75fad0a, Matt 2026-12-18 rules). SYNTHETIC data (tools/lib/report-outline-fixtures.js), headless bundled Chromium, no network.
// Rules checked:
//   1. Text size: in the html of a report with no presented record (_rptQuarterReportHTML) no text (HTML or SVG chart label) has a computed size under RPT_MIN_TEXT_PX (13.34 px = 10 pt).
//   2. Fit: no table cell text is cut off or wider than its cell, no table passes the page margin, no page body runs into the page footer.
//   3. Flow: a table taller than a page (many buildings) continues on the next page with its head row repeated; a unit of 2 or more row groups splits between groups (_rptQSplitTable).
//   4. Outline: the contents page is page 2 (over 5 pages), sections are numbered 1, 2 ... and appendices lettered A, B ... (_rptFinishPages).
//   5. Frozen: a presented record (d.printed) keeps its html byte for byte (the same hash values as tools/test-report-outline-2026-12-18.js) and has no baked 10 pt floor.
//   6. The 10 pt floor of _rptApplyMinFontFloor is strict on request: a '.rpt-mp-dense' cell is raised to 10 pt with { strict: true } and to 9 pt without it.
// Run: CH_TMP_ROOT=<scratch> node tools/test-quarterly-text-outline-2026-12-20.js   (exit 0 = all pass)
'use strict';
const path = require('path');
const { pathToFileURL } = require('url');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..');
const { launchBrowser } = require(path.join(ROOT, 'tools', 'launch-browser.js'));
const FIX = require('./lib/report-outline-fixtures.js');
let fails = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (!c) fails++;
};
// The same pins as tools/test-report-outline-2026-12-18.js (presented synthetic reports before the change).
// 2026-12-25: the fixture holds January to September; both values were computed with the code of v2026.12.24.509 (before the change of the closing lines).
const GOLD = { q3Presented: '34a87b2f9845d', q1Presented: '1f221d2f66c1b3' };

const BROWSER_HELPERS = `
window.__hash = function (str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
};
// Puts the html in the page like the preview and measures it.
window.__measure = function (html) {
  const host = document.createElement('div');
  host.id = 'reportPages';
  host.innerHTML = html;
  document.body.appendChild(host);
  try {
    const pages = Array.from(host.querySelectorAll('.rpt-page'));
    const small = [];
    let minPx = 1e9;
    host.querySelectorAll('*').forEach((el) => {
      let hasText = false;
      for (const n of el.childNodes) if (n.nodeType === 3 && n.textContent.trim()) { hasText = true; break; }
      if (!hasText) return;
      const px = parseFloat(getComputedStyle(el).fontSize);
      if (px < minPx) minPx = px;
      if (px < RPT_MIN_TEXT_PX - 0.01) small.push(px.toFixed(2) + ' ' + el.textContent.trim().slice(0, 24));
    });
    const cut = [];
    const margin = [];
    const footer = [];
    pages.forEach((pg, i) => {
      const pr = pg.getBoundingClientRect();
      pg.querySelectorAll('td,th').forEach((c) => {
        const cr = c.getBoundingClientRect();
        const r = document.createRange();
        r.selectNodeContents(c);
        const rr = r.getBoundingClientRect();
        if (rr.width && (rr.right > cr.right + 0.5 || rr.left < cr.left - 0.5)) cut.push('p' + (i + 1) + ' ' + c.textContent.trim().slice(0, 16));
      });
      pg.querySelectorAll('table').forEach((tb) => {
        const tr = tb.getBoundingClientRect();
        if (tr.right > pr.right - 20 || tr.left < pr.left + 20) margin.push('p' + (i + 1));
      });
      let bottom = 0;
      pg.querySelectorAll('.rpt-body table, .rpt-body p, .rpt-body h2, .rpt-body h3, .rpt-body svg').forEach((e) => {
        const b = e.getBoundingClientRect();
        if (b.height > 0 && b.bottom - pr.top > bottom) bottom = b.bottom - pr.top;
      });
      if (bottom > 905) footer.push('p' + (i + 1) + ' ' + Math.round(bottom));
    });
    const titles = pages.map((p) => ((p.querySelector('.rpt-pg-title') || {}).textContent || '').trim());
    const tocIdx = pages.map((p, i) => (p.getAttribute('data-section') === 'toc' ? i : -1)).filter((i) => i >= 0);
    return { pages: pages.length, minPx, small, cut, margin, footer, titles, tocIdx };
  } finally {
    host.remove();
  }
};
`;

(async () => {
  const ctx = await launchBrowser('quarterly-text-outline');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof _rptQuarterReportHTML === 'function' && typeof _rptQSplitTable === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });
    await page.addScriptTag({ content: BROWSER_HELPERS + '\n' + FIX.quarterly });

    // ---- 1 to 4: a report with no presented record, 6 buildings and 40 buildings ----
    const res = await page.evaluate(() => {
      const out = {};
      for (const count of [6, 40]) {
        const f = __qFixture();
        if (count > 6) {
          const proto = f.d.buildings[0];
          f.d.buildings = [];
          for (let i = 0; i < count; i++) f.d.buildings.push(Object.assign({}, proto, { id: 'Site ' + (i + 1), name: 'Site ' + (i + 1) }));
        }
        const html = generateReportHTML(f.d, f.on);
        out['n' + count] = __measure(html);
        out['n' + count].html = html.length;
        out['n' + count].appLabels = (html.match(/rpt-pg-title" data-rpt-h="app">\s*<span class="rpt-no">Appendix [A-Z]\./g) || []).length;
        out['n' + count].secLabels = (html.match(/<span class="rpt-no">\d+\.<\/span>/g) || []).length;
        out['n' + count].flagFloor = /font-size:\s*13\.34px\s*!important/.test(html);
      }
      return out;
    });
    for (const k of ['n6', 'n40']) {
      const r = res[k];
      ok(r.pages > 5, k + ': the report has more than 5 pages (' + r.pages + ')');
      ok(r.small.length === 0 && r.minPx >= 13.33, k + ': no text under 10 pt (smallest ' + (r.minPx * 0.75).toFixed(2) + ' pt)' + (r.small.length ? ' ' + r.small.slice(0, 5).join(' | ') : ''));
      ok(r.cut.length === 0, k + ': no cell text cut or wider than its cell' + (r.cut.length ? ' ' + r.cut.slice(0, 5).join(' | ') : ''));
      ok(r.margin.length === 0, k + ': no table passes the page margin' + (r.margin.length ? ' ' + r.margin.join(',') : ''));
      ok(r.footer.length === 0, k + ': no page body runs into the footer' + (r.footer.length ? ' ' + r.footer.join(',') : ''));
      ok(r.tocIdx.length >= 1 && r.tocIdx[0] === 1, k + ': the contents page is page 2 (index ' + r.tocIdx.join(',') + ')');
      ok(r.secLabels > 0 && r.appLabels >= 1, k + ': sections numbered (' + r.secLabels + ') and appendices lettered (' + r.appLabels + ')');
      ok(r.flagFloor, k + ': the 10 pt floor is written into the pages (inline size)');
    }
    const cont = (r) => r.titles.filter((t) => /Savings Performance \(continued\)/.test(t)).length;
    ok(cont(res.n40) > cont(res.n6), '3. 40 buildings: the Savings Performance table runs onto more pages than 6 buildings (' + cont(res.n40) + ' vs ' + cont(res.n6) + ' continued pages)');
    ok(res.n40.pages > res.n6.pages, '3. 40 buildings print more pages than 6 (' + res.n40.pages + ' vs ' + res.n6.pages + ')');

    // ---- 3. _rptQSplitTable ----
    const split = await page.evaluate(() => {
      const row = (n, extra) => '<tr' + (extra || '') + '><td>' + n + '</td></tr>';
      const two = (n) => '<tr><td rowspan="2">B' + n + '</td></tr><tr><td>x</td></tr>';
      const html = '<h2>Head</h2><table class="rpt-table"><colgroup><col></colgroup><thead><tr><th>H</th></tr></thead><tbody>' + two(1) + two(2) + two(3) + row('T', ' class="rpt-tot"') + '</tbody></table><p>after</p>';
      const t = _rptQSplitTable(html);
      const rowsOf = (s) => (s.match(/<tr[\s>]/g) || []).length;
      return {
        groups: t && t.groups,
        part: t && rowsOf(t.build(2)),
        partHasHead: t && /<thead>/.test(t.build(2)),
        rest: t && rowsOf(t.rest(2, '<h2>Head (continued)</h2>')),
        restHead: t && /^<h2>Head \(continued\)<\/h2>/.test(t.rest(2, '<h2>Head (continued)</h2>')),
        restKeepsTotal: t && /<td>T<\/td>/.test(t.rest(2, '')) && !/<td>T<\/td>/.test(t.build(2)),
        restAfter: t && /<p>after<\/p>$/.test(t.rest(2, '')),
        oneGroup: _rptQSplitTable('<table><thead><tr><th>H</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>'),
        none: _rptQSplitTable('<p>text</p>'),
      };
    });
    ok(split.groups === 3, '3. three row groups (rowspan rows stay together, the total row stays with the group before it): ' + split.groups);
    ok(split.part === 1 + 4 && split.partHasHead, '3. the first part holds the head row and 2 groups (' + split.part + ' rows incl. head)');
    ok(split.rest === 1 + 2 + 1 && split.restHead && split.restKeepsTotal && split.restAfter, '3. the rest repeats the head row, takes the last group and the total row, and keeps the text after the table');
    ok(split.oneGroup === null && split.none === null, '3. a table of one row group, and a unit with no table, do not split');

    // ---- 5. frozen: a presented record keeps its html byte for byte ----
    const frozen = await page.evaluate(() => {
      const f = __qFixture();
      const q3 = generateReportHTML(Object.assign({}, f.d, { printed: {}, printedLayout: 'quarterly-2026-11' }), f.on);
      let q1;
      try {
        q1 = generateReportHTML(Object.assign({}, f.d, { printed: {} }), f.on);
      } catch (e) {
        q1 = 'ERROR ' + e.message;
      }
      return { q3: __hash(q3), q1: __hash(q1), q3Floor: /!important/.test(q3), q1Floor: /font-size:\s*13\.34px\s*!important/.test(q1), q3Toc: /data-section="toc"/.test(q3) };
    });
    ok(frozen.q3 === GOLD.q3Presented, '5. presented Q3 html is byte-equal to before (hash ' + frozen.q3 + ')');
    ok(frozen.q1 === GOLD.q1Presented, '5. presented Q1/Q2 html is byte-equal to before (hash ' + frozen.q1 + ')');
    ok(!frozen.q3Floor && !frozen.q1Floor && !frozen.q3Toc, '5. a presented report has no baked 10 pt floor and no contents page');

    // ---- 6. strict floor of _rptApplyMinFontFloor ----
    const floor = await page.evaluate(() => {
      const host = document.createElement('div');
      host.innerHTML = '<table class="rpt-mp-dense"><tbody><tr><td id="c1" style="font-size:9px">x</td></tr></tbody></table><p id="c2" style="font-size:9px">y</p>';
      document.body.appendChild(host);
      _rptApplyMinFontFloor(host);
      const plain = parseFloat(getComputedStyle(host.querySelector('#c1')).fontSize);
      host.querySelector('#c1').style.fontSize = '9px';
      _rptApplyMinFontFloor(host, { strict: true });
      const strict = parseFloat(getComputedStyle(host.querySelector('#c1')).fontSize);
      const para = parseFloat(getComputedStyle(host.querySelector('#c2')).fontSize);
      host.remove();
      return { plain, strict, para, min: RPT_MIN_TEXT_PX, dense: RPT_MULTIPAGE_TABLE_MIN_PX };
    });
    ok(Math.abs(floor.plain - floor.dense) < 0.01, '6. a dense cell floors at 9 pt without strict (' + floor.plain + ' px)');
    ok(Math.abs(floor.strict - floor.min) < 0.01 && Math.abs(floor.para - floor.min) < 0.01, '6. strict floors a dense cell and a paragraph at 10 pt (' + floor.strict + ' px)');
    // ---- 7. dense tables at 10 pt in every report with no presented record; a presented report keeps 9 pt ----
    const wood = await page.evaluate(() => {
      const html = '<div class="rpt-page"><table class="rpt-mp-dense"><tbody><tr><td id="w1" style="font-size:9px">x</td></tr></tbody></table></div>';
      const size = (strictOn) => {
        window._currentReportData = strictOn ? { project: {} } : { project: {}, printed: { cells: {} } };
        showReportOverlay(html, 'x');
        const px = parseFloat(getComputedStyle(document.querySelector('#reportPages #w1')).fontSize);
        closeReportOverlay();
        return px;
      };
      return { wood: size(true), other: size(false), min: RPT_MIN_TEXT_PX, dense: RPT_MULTIPAGE_TABLE_MIN_PX };
    });
    ok(Math.abs(wood.wood - wood.min) < 0.01 && Math.abs(wood.other - wood.dense) < 0.01, '7. dense table cell, no presented record: ' + wood.wood + ' px (10 pt); a presented report keeps ' + wood.other + ' px');
    ok(errs.length === 0, 'no page error (' + errs.slice(0, 2).join(' | ') + ')');
  } finally {
    await ctx.close();
  }
  console.log(fails ? fails + ' FAILED' : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
