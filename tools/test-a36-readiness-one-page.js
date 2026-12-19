// tools/test-a36-readiness-one-page.js - the Detailed Audit Report prints the Building Readiness table on ONE page when the measured rows, the head, the caption and the legend fit the page.
// SYNTHETIC project (fake library names), headless bundled Chromium (never Edge). Run: CH_TMP_ROOT=<scratch> node tools/test-a36-readiness-one-page.js
//   1. 10 libraries: one page, titled "Building Readiness" with no "(1 of N)", all 10 rows, the total row and the legend on it, nothing under the footer zone.
//   2. 40 libraries: the table splits into parts "(1 of N)" ... "(N of N)", every library once, the total row and the legend on the LAST part only, no row under the footer zone.
'use strict';
const path = require('path');
const { pathToFileURL } = require('url');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..');
const { launchBrowser } = require(path.join(ROOT, 'tools', 'launch-browser.js'));
// At the 10 pt text of every client report (Matt 2026-12-18) a page holds about 10 library rows; 13 rows run to a second page.
const ONE_PAGE_COUNT = 10;
let fails = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (!c) fails++;
};

(async () => {
  const ctx = await launchBrowser('a36-readiness-one-page', { viewport: { width: 1920, height: 1080 } });
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof generateASHRAE36AuditHTML === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });

    for (const count of [ONE_PAGE_COUNT, 40]) {
      const res = await page.evaluate(async (count) => {
        const PID = 910000 + count;
        const full = { 'Supply Air Temp': '55.2 °F', 'Return Air Temp': '72.1 °F', 'Duct Static Pressure': '1.1 in H2O', 'Outside Air Temp': '61 °F' };
        const zone = { 'Zone Temp': '72.4 °F', 'Zone Cooling Setpoint': '74', 'Zone Heating Setpoint': '70' };
        const rows = [];
        const names = [];
        for (let i = 1; i <= count; i++) {
          // every third name wraps to two lines, like the real table
          const name = 'Sample ' + (i % 3 === 0 ? 'Resource ' : '') + 'Library ' + i;
          names.push(name);
          rows.push({ id: 'a' + i, building: name, category: 'ahu', equipName: 'AHU-1', location: '', controllerType: 'Sample Controller', points: i % 2 ? full : { 'Supply Air Temp': '56.0 °F' } });
          rows.push({ id: 'v' + i, building: name, category: 'vav', equipName: 'VAV-101', location: '', controllerType: 'Sample Controller', points: zone });
        }
        projects.push({ id: PID, name: 'Synthetic Library District', client: 'Synthetic Library District', type: 'K-12', start: '2025-01-01' });
        await sset('en_eqmatrix_' + PID, { rows: rows, importedAt: null, buildings: names });
        await sset('en_audit_' + PID, { findings: [], edits: {}, evidence: {} });
        const data = collectASHRAE36Data(PID, '2026-12-07', null);
        const html = generateASHRAE36AuditHTML(data, { cover: true, executive: true, costEstimate: true, building: true, setpointReview: true, detailed: true });
        showReportOverlay(html, 'Synthetic Audit Report');
        const parts = [];
        document.querySelectorAll('#reportPages .rpt-page').forEach((p) => {
          const h = p.querySelector('h1');
          if (!h || !/(Building|Library) Readiness/.test(h.innerText)) return;
          const pr = p.getBoundingClientRect();
          const zoneTop = pr.top + pr.height - parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--rpt-ftr-h'));
          const trs = Array.from(p.querySelectorAll('tbody tr'));
          const legend = Array.from(p.querySelectorAll('div')).find((d) => /^Score is Control Service Company/.test(d.innerText.trim()) && !d.querySelector('div'));
          const lowest = Math.max.apply(null, trs.map((r) => r.getBoundingClientRect().bottom).concat(legend ? [legend.getBoundingClientRect().bottom] : []));
          parts.push({
            title: h.innerText.trim().replace(/\s+/g, ' '),
            rows: trs.length,
            hasTotal: !!p.querySelector('tr.a36-readiness-total'),
            hasLegend: !!legend,
            clearance: Math.round(zoneTop - lowest),
            names: trs.filter((r) => !r.classList.contains('a36-readiness-total')).map((r) => r.cells[0].innerText.trim()),
          });
        });
        return { parts: parts, names: names };
      }, count);
      const libs = [].concat.apply([], res.parts.map((p) => p.names));
      ok(res.parts.length > 0, count + ' libraries: Readiness page found');
      ok(res.parts.every((p) => p.clearance >= 0), count + ' libraries: no row or legend line enters the footer zone (clearances ' + res.parts.map((p) => p.clearance).join(', ') + ' px)');
      ok(libs.length === count && new Set(libs).size === count, count + ' libraries: every library prints once (' + libs.length + ')');
      const last = res.parts[res.parts.length - 1];
      ok(res.parts.slice(0, -1).every((p) => !p.hasTotal && !p.hasLegend), count + ' libraries: the total row and the legend are on the last part only');
      ok(last.hasTotal && last.hasLegend, count + ' libraries: the last part has the total row and the legend');
      if (count === ONE_PAGE_COUNT) {
        ok(res.parts.length === 1, ONE_PAGE_COUNT + ' libraries: ONE page (' + res.parts.length + ')');
        ok(!/\(\d+ of \d+\)/.test(res.parts[0].title), ONE_PAGE_COUNT + ' libraries: the title has no "(N of M)" (' + res.parts[0].title + ')');
      } else {
        ok(res.parts.length > 1, count + ' libraries: the table splits (' + res.parts.length + ' parts)');
        ok(res.parts.every((p, i) => p.title.replace(/\s/g, ' ').endsWith('(' + (i + 1) + ' of ' + res.parts.length + ')')), count + ' libraries: parts are numbered 1 of N to N of N');
      }
    }
    ok(errs.length === 0, 'no page errors ' + errs.slice(0, 2).join('|'));
  } finally {
    await ctx.close();
  }
  console.log(fails ? 'FAILED ' + fails : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
