// tools/test-audit-section-page-start-2026-12-03.js - Detailed Audit Report layout (Matt 2026-11-11: "new sections should start on a new page").
// SYNTHETIC project with three libraries, headless bundled Chromium. Run: CH_TMP_ROOT=<short scratch> node tools/test-audit-section-page-start-2026-12-03.js
//   1. Every numbered top-level section title ("N. <title>": each library chapter, the Opportunities Summary, Control Sequences) is the
//      first element of its page. Appendix A has a large title and is the first element of its page.
//   2. A sub-section heading (N.1, N.2, N.3 and the equipment-group and Lighting headings) is never the last block on a page.
// Base code (8e0fdef5): the second and third chapter start under the findings of the chapter before them, so 1 fails.
'use strict';
const path = require('path');
const { pathToFileURL } = require('url');
const ROOT = process.env.APP_ROOT || path.join(__dirname, '..');
const { launchBrowser } = require(path.join(ROOT, 'tools', 'launch-browser.js'));
let fails = 0;
const ok = (c, m) => {
  console.log((c ? 'PASS ' : 'FAIL ') + m);
  if (!c) fails++;
};

(async () => {
  const ctx = await launchBrowser('a36-sectionstart');
  try {
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    await page.route(/supabase|\.netlify|netlify\.app/, (r) => r.abort());
    await page.goto(pathToFileURL(path.join(ROOT, 'energy-department.html')).href);
    await page.waitForFunction(() => typeof generateASHRAE36AuditHTML === 'function' && window.DB && DB.isReady(), null, { timeout: 30000 });

    const layout = await page.evaluate(async () => {
      const PID = 900002;
      const ahu = (id, b, name, p) => ({ id, building: b, category: 'ahu', equipName: name, location: '', controllerType: 'Sample Controller', points: p });
      const vav = (id, b, name, p) => ({ id, building: b, category: 'vav', equipName: name, location: '', controllerType: 'Sample Controller', points: p });
      const full = { 'Supply Air Temp': '55.2 °F', 'Return Air Temp': '72.1 °F', 'Duct Static Pressure': '1.1 in H2O', 'Outside Air Temp': '61 °F' };
      const noRat = { 'Supply Air Temp': '56.0 °F', 'Duct Static Pressure': '1.0 in H2O' };
      const zone = { 'Zone Temp': '72.4 °F', 'Zone Cooling Setpoint': '74', 'Zone Heating Setpoint': '70' };
      const libs = ['Alpha Library', 'Beta Library', 'Gamma Library', 'Delta Library'];
      const rows = [];
      libs.forEach((lib, k) => {
        rows.push(ahu('a' + k, lib, 'AHU-' + (k + 1), k % 2 ? full : noRat));
        rows.push(vav('v' + k + '1', lib, 'VAV-' + k + '01', zone));
        rows.push(vav('v' + k + '2', lib, 'VAV-' + k + '02', { 'Zone Temp': '71.9 °F' }));
        rows.push({ id: 'e' + k, building: lib, category: 'ef', equipName: 'EF-' + (k + 1), location: '', points: { 'Fan Status': 'On' } });
      });
      projects.push({ id: PID, name: 'Synthetic Library District', client: 'Synthetic Library District', type: 'K-12', start: '2025-01-01' });
      await sset('en_eqmatrix_' + PID, { rows: rows, importedAt: null, buildings: libs });
      await sset('en_audit_' + PID, { findings: [], edits: {}, evidence: {} });
      const data = collectASHRAE36Data(PID, '2026-12-03', null);
      const html = generateASHRAE36AuditHTML(data, { cover: true, executive: true, costEstimate: true, building: true, setpointReview: true, pointInventory: true, detailed: true });
      showReportOverlay(html, 'Synthetic');
      const pages = Array.from(document.querySelectorAll('#reportPages .rpt-page'));
      const h1s = [];
      const lastHeadings = [];
      const isHeading = (el) => el.tagName === 'H2' || (el.tagName === 'DIV' && !el.firstElementChild && /font-size:\s*14px;\s*font-weight:\s*700/.test(el.getAttribute('style') || ''));
      pages.forEach((p, pi) => {
        const body = p.querySelector('.rpt-body');
        if (!body) return;
        body.querySelectorAll('h1').forEach((h) => h1s.push({ page: pi + 1, text: h.textContent.trim(), first: body.children[0] === h || (!!body.children[0] && body.children[0].firstElementChild === h) }));
        // the last block of the page: the footnote of the starred opportunities does not count
        const kids = Array.from(body.children).filter((c) => c.textContent.trim() && !/^\* Not an ASHRAE 36 item/.test(c.textContent.trim()));
        const last = kids[kids.length - 1];
        if (last && isHeading(last)) lastHeadings.push({ page: pi + 1, text: last.textContent.trim() });
      });
      return { pageCount: pages.length, h1s, lastHeadings };
    });

    const numbered = layout.h1s.filter((x) => /^\d+\. /.test(x.text));
    const libTitles = numbered.filter((x) => /Library$/.test(x.text));
    ok(libTitles.length === 4, '4 library chapters are numbered sections (' + libTitles.map((x) => x.text + ' p' + x.page).join(', ') + ')');
    ok(numbered.some((x) => /Opportunities Summary/.test(x.text)) && numbered.some((x) => /Control Sequences/.test(x.text)), 'the Opportunities Summary and Control Sequences are numbered sections');
    const notFirst = numbered.filter((x) => !x.first);
    ok(notFirst.length === 0, '1: every numbered section title is the first element of its page (' + (notFirst.map((x) => x.text + ' p' + x.page).join(', ') || 'all ' + numbered.length) + ')');
    const appendix = layout.h1s.filter((x) => /^Appendix /.test(x.text));
    ok(appendix.every((x) => x.first || layout.h1s.filter((y) => y.page === x.page && /^Appendix /.test(y.text))[0] === x), '1: an appendix title starts its page or follows the title of the same appendix');
    ok(layout.lastHeadings.length === 0, '2: no sub-section heading is the last block of a page (' + (layout.lastHeadings.map((x) => 'p' + x.page + ' ' + x.text).join(', ') || layout.pageCount + ' pages') + ')');
    ok(errs.length === 0, 'no page errors ' + errs.slice(0, 2).join('; '));
  } finally {
    await ctx.close();
  }
  console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
